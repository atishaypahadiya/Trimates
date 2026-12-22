import type { ToolCall, ToolSpec } from '../brain/brain.js';
import type { Finding } from '../inspectors/types.js';
import type { PartResult, RunPlan } from '../run/types.js';
import { scrub } from '../term/errors.js';
import { failed, FS_TOOLS } from './fs.js';
import { COMMAND_TOOLS } from './commands.js';
import { WEB_TOOLS } from './web.js';
import { AGENT_TOOLS } from './agent.js';
import { INSPECTOR_TOOLS } from './inspect.js';
import { MERGE_TOOLS } from './merge.js';
import { RUN_TOOLS } from './run.js';
import { forModel } from './truncate.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

export const TOOLS: Tool[] = [...FS_TOOLS, ...COMMAND_TOOLS, ...WEB_TOOLS, ...AGENT_TOOLS, ...INSPECTOR_TOOLS, ...RUN_TOOLS, ...MERGE_TOOLS];
export const TOOL_SPECS: ToolSpec[] = TOOLS.map((t) => t.spec);
// What Ctrl+O can open of one result; the model gets far less (src/tools/truncate.ts).
const SCREEN_LINES = 2000;

export function toolLabel(call: ToolCall, ctx: ToolContext): { verb: string; target: string } {
  const tool = TOOLS.find((t) => t.spec.name === call.name);
  try {
    return tool ? tool.label(call.input, ctx) : { verb: 'Called', target: call.name };
  } catch {
    return { verb: 'Called', target: call.name };
  }
}

// Runs one call. Everything it returns, to the model and to the screen, has been through the same scrub as
// the logs, and what goes to the model is cut to size.
export async function runTool(call: ToolCall, ctx: ToolContext): Promise<{ outcome: ToolOutcome; forModel: string }> {
  const tool = TOOLS.find((t) => t.spec.name === call.name);
  const clean = (t: string) => scrub(t, ctx.env);
  const cleanFinding = <F extends Finding>(f: F): F => ({ ...f, rule: clean(f.rule), file: clean(f.file), message: clean(f.message), ...(f.snippet ? { snippet: clean(f.snippet) } : {}) });
  const cleanPlan = (plan: RunPlan): RunPlan => ({ ...plan, scope: clean(plan.scope), parts: plan.parts.map((p) => ({ ...p, ...(p.reads ? { reads: clean(p.reads) } : {}) })), ...(plan.leftOut ? { leftOut: clean(plan.leftOut) } : {}) });
  const cleanPart = (p: PartResult): PartResult => ({ ...p, findings: p.findings.map(cleanFinding), ...(p.couldntTest ? { couldntTest: clean(p.couldntTest) } : {}), ...(p.partial ? { partial: clean(p.partial) } : {}), ...(p.unproved ? { unproved: clean(p.unproved) } : {}) });
  // What it tells the screen as it goes is scrubbed as its outcome is.
  const told = ctx.progress;
  const inner: ToolContext = told ? { ...ctx, progress: (u) => told({ run: { ...u.run, plan: cleanPlan(u.run.plan), parts: u.run.parts.map((p) => (p.state === 'done' ? { ...p, result: cleanPart(p.result) } : p)) } }) } : ctx;
  let outcome: ToolOutcome;
  try {
    outcome = tool ? await tool.run(call.input, inner) : failed('Called', call.name, `There is no tool named ${call.name}.`);
  } catch (error) {
    outcome = failed(toolLabel(call, ctx).verb, toolLabel(call, ctx).target, `The tool failed: ${(error as Error).message}`);
  }
  const detail = outcome.detail.slice(0, SCREEN_LINES).map(clean);
  if (outcome.detail.length > SCREEN_LINES) detail.push(`[${outcome.detail.length - SCREEN_LINES} more lines not shown]`);
  const findings = outcome.findings?.map(cleanFinding);
  // The rest of a run's outcome is Trimates' own counts, flags and VM names, kept as they are.
  const run = outcome.run && {
    ...outcome.run,
    plan: cleanPlan(outcome.run.plan),
    parts: outcome.run.parts.map(cleanPart),
    ...(outcome.run.notes ? { notes: outcome.run.notes.map(clean) } : {}),
  };
  const safe: ToolOutcome = { ...outcome, output: clean(outcome.output), target: clean(outcome.target), summary: clean(outcome.summary), detail, ...(findings ? { findings } : {}), ...(run ? { run } : {}) };
  return { outcome: safe, forModel: forModel(safe.output) };
}
