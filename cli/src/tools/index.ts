import type { ToolCall, ToolSpec } from '../brain/brain.js';
import { cleanPages, type DesignSaid, type Finding, namedPlaces, type ToldEdit } from '../inspectors/types.js';
import type { PartResult, RunPlan } from '../run/types.js';
import { scrub } from '../term/errors.js';
import { failed, FS_TOOLS } from './fs.js';
import { cleanParts } from '../inspectors/report.js';
import { COMMAND_TOOLS } from './commands.js';
import { WEB_TOOLS } from './web.js';
import { AGENT_IDS, type AgentId } from '../agents/agents.js';
import { AGENT_TOOLS, askDescription } from './agent.js';
import { INSPECTOR_TOOLS } from './inspect.js';
import { MERGE_TOOLS } from './merge.js';
import { RUN_TOOLS } from './run.js';
import { RUN_RECORD_TOOLS } from './runs.js';
import { forModel } from './truncate.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

export const TOOLS: Tool[] = [...FS_TOOLS, ...COMMAND_TOOLS, ...WEB_TOOLS, ...AGENT_TOOLS, ...INSPECTOR_TOOLS, ...RUN_TOOLS, ...RUN_RECORD_TOOLS, ...MERGE_TOOLS];
export const TOOL_SPECS: ToolSpec[] = TOOLS.map((t) => t.spec);

// The specs with every agent that is off left out, from what they say and the agents they take.
export function toolSpecs(off?: (id: AgentId) => string | undefined): ToolSpec[] {
  const on = AGENT_IDS.filter((id) => !off?.(id));
  if (on.length === AGENT_IDS.length) return TOOL_SPECS;
  return TOOL_SPECS.map((s) => {
    const props = (s.parameters as { properties?: Record<string, { enum?: unknown[] }> }).properties;
    const agent = props?.agent;
    const parameters = agent?.enum ? { ...s.parameters, properties: { ...props, agent: { ...agent, enum: agent.enum.filter((v) => on.includes(v as AgentId)) } } } : s.parameters;
    return { ...s, ...(s.name === 'ask_coding_agent' ? { description: askDescription(on) } : {}), parameters };
  });
}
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

// A call the model wrote as text is asked about first, whatever the tool and the mode: the model may not have
// meant it as a call. Undefined once the person says yes.
async function askFirst(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome | undefined> {
  const { verb, target } = toolLabel(call, ctx);
  if (!ctx.permit) return failed(verb, target, 'The model wrote this call as text, and there is no one here to ask whether to run it.');
  // Each field as the tool will get it: a label is the model's own words and may not say what runs.
  const command = Object.entries(call.input)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('\n');
  const decision = await ctx.permit.ask({ title: `The model wrote a call to ${call.name} as text. Run it?`, command: command || '(no input)', cwd: ctx.cwd, tier: 2 });
  if (decision !== 'no') return undefined;
  ctx.permit.declined();
  return { output: 'The user said no to running the call you wrote as text. Stop here and wait for them to say what to do instead.', isError: true, failed: true, verb: 'Declined', target: `${verb} ${target}`, summary: 'You said no', detail: [] };
}

// Runs one call. Everything it returns, to the model and to the screen, has been through the same scrub as
// the logs, and what goes to the model is cut to size.
export async function runTool(call: ToolCall, ctx: ToolContext): Promise<{ outcome: ToolOutcome; forModel: string }> {
  const tool = TOOLS.find((t) => t.spec.name === call.name);
  const clean = (t: string) => scrub(t, ctx.env);
  // The edits, and an offer whole, are for the run that applies them: the screen shows none, and a saved conversation keeps none.
  // Those of a design finding no run applies, so the person is told them, as words and never as edits.
  const cleanTold = (list: ToldEdit[] | undefined) => list?.map((e) => ({ ...e, file: clean(e.file), from: clean(e.from), to: clean(e.to) }));
  const cleanDesign = ({ edits, offered, ...d }: DesignSaid): DesignSaid => ({ ...d, head: clean(d.head), change: clean(d.change), pages: d.pages.map(clean), ...(edits ? { edits: cleanTold(edits)! } : {}), ...(offered ? { offered: cleanTold(offered)! } : {}), ...(d.rest ? { rest: clean(d.rest) } : {}), ...(d.unready ? { unready: clean(d.unready) } : {}), ...namedPlaces(d, clean) });
  const cleanFinding = <F extends Finding>({ ready: _, offer: _o, work: _w, ...f }: F): Omit<F, 'ready' | 'offer' | 'work'> => ({ ...f, rule: clean(f.rule), file: clean(f.file), message: clean(f.message), ...cleanParts(f, clean), ...(f.snippet ? { snippet: clean(f.snippet) } : {}), ...(f.design ? { design: cleanDesign(f.design) } : {}) });
  const cleanPlan = (plan: RunPlan): RunPlan => ({ ...plan, scope: clean(plan.scope), parts: plan.parts.map((p) => ({ ...p, ...(p.reads ? { reads: clean(p.reads) } : {}) })), ...(plan.leftOut ? { leftOut: clean(plan.leftOut) } : {}) });
  const cleanPart = (p: PartResult): PartResult => ({ ...p, findings: p.findings.map(cleanFinding), ...(p.couldntTest ? { couldntTest: clean(p.couldntTest) } : {}), ...(p.partial ? { partial: clean(p.partial) } : {}), ...(p.pages ? { pages: cleanPages(p.pages, clean) } : {}), ...(p.unproved ? { unproved: clean(p.unproved) } : {}), ...(p.unfinished ? { unfinished: clean(p.unfinished) } : {}) });
  // What it tells the screen as it goes is scrubbed as its outcome is.
  const told = ctx.progress;
  const inner: ToolContext = told ? { ...ctx, progress: (u) => told({ run: { ...u.run, plan: cleanPlan(u.run.plan), parts: u.run.parts.map((p) => (p.state === 'done' ? { ...p, result: cleanPart(p.result) } : p)) } }) } : ctx;
  let outcome: ToolOutcome;
  try {
    const refused = tool && inner.fromText && !tool.asksFirst ? await askFirst(call, inner) : undefined;
    outcome = refused ?? (tool ? await tool.run(call.input, inner) : failed('Called', call.name, `There is no tool named ${call.name}.`));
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
  const diff = outcome.diff?.map((d) => ({ path: clean(d.path), hunks: d.hunks.map((h) => ({ ...h, lines: h.lines.map((l) => ({ ...l, text: clean(l.text) })) })) }));
  const safe: ToolOutcome = { ...outcome, output: clean(outcome.output), target: clean(outcome.target), summary: clean(outcome.summary), detail, ...(findings ? { findings } : {}), ...(run ? { run } : {}), ...(diff ? { diff } : {}) };
  return { outcome: safe, forModel: forModel(safe.output) };
}
