import { realpathSync, statSync } from 'node:fs';
import { INSPECTORS, inspectorOf } from '../inspectors/index.js';
import { refusedFolder } from '../inspectors/runner.js';
import { bySeverity, countsText, type Finding, type InspectorAdapter, type InspectorResult } from '../inspectors/types.js';
import { failed } from './fs.js';
import { holdsSecrets, oneLine, projectRoot, resolvePath, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

// The most findings the model is sent one by one; the rest go as a count, and all of them stay a Ctrl+O away.
export const MODEL_FINDINGS = 40;
const MESSAGE_CHARS = 300;
const DECLINED = 'The user said no to running the inspector. Stop here and wait for them to say what to do instead.';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const inside = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);

// Each inspector, what it is for, and whether it is on this Mac, for a call that names none or one unknown.
async function roster(ctx: ToolContext): Promise<string> {
  const found = await Promise.all(INSPECTORS.map((i) => ctx.inspectors?.found(i.id)));
  return INSPECTORS.map((i, n) => {
    const f = found[n];
    const state = f?.status === 'found' ? `installed${f.version ? `, ${f.version}` : ''}` : f?.status === 'hung' ? 'installed, but it did not answer --version' : `not installed (${i.install})`;
    return `- ${i.id}: ${i.name}, ${i.kind}. ${i.description} ${state}.`;
  }).join('\n');
}

// Whether the scan may go ahead. An offline inspector reads and changes nothing outside the fence, so inside the
// project Trimates was started in it runs in every mode, read-only too. Anywhere else asks first, set_workdir
// or not, as does an inspector that reaches the network. Started in the home folder or above, nothing is the
// project, and every scan asks.
async function permitted(adapter: InspectorAdapter, target: string, root: string, ctx: ToolContext): Promise<true | ToolOutcome> {
  const project = projectRoot(root);
  const ours = !holdsSecrets(real(project), ctx.home) && inside(real(target), real(project));
  if (adapter.offline && ours) return true;
  if (!ctx.permit) return failed('Ran', adapter.name, `Running ${adapter.name} there needs the user's yes, and there is no one to ask here.`);
  const decision = await ctx.permit.ask({
    title: `Run ${adapter.name} (read-only) in ${oneLine(tidy(target, ctx.home))}`,
    command: `${adapter.binary} ${oneLine(tidy(target, ctx.home))}`,
    cwd: '',
    tier: 2,
    reason: [
      ours ? '' : holdsSecrets(real(project), ctx.home) ? '' : `That folder is outside ${oneLine(tidy(project, ctx.home))}, the project Trimates was started in.`,
      `${adapter.name} reads it${adapter.readsSecrets ? ', its .env files included,' : ''} and changes nothing.`,
      adapter.offline ? '' : 'It reaches the network.',
    ]
      .filter(Boolean)
      .join(' '),
  });
  if (decision === 'no') {
    ctx.permit.declined();
    return { output: DECLINED, isError: true, failed: true, verb: 'Declined', target: `running ${adapter.name}`, summary: 'You said no', detail: [] };
  }
  return true;
}

const place = (f: Finding) => (f.line ? `${f.file}:${f.line}` : f.file);
const clip = (s: string) => (s.length > MESSAGE_CHARS ? `${s.slice(0, MESSAGE_CHARS - 1)}…` : s);

// What the model hears: the totals, then the most severe findings one per line, then how many more.
export function findingsForModel(name: string, where: string, r: InspectorResult): string {
  const head = `${name} scanned ${where}, read-only, in ${seconds(r.ms)}: ${countsText(r.counts)}.`;
  const partial = r.partial ? `\nNot everything could be checked, so silence is not a clean bill: ${r.partial}` : '';
  if (!r.findings.length) return head + partial;
  const sorted = bySeverity(r.findings);
  const listed = sorted.slice(0, MODEL_FINDINGS).map((f) => `${f.severity} ${f.rule} ${place(f)}: ${clip(f.message)}`);
  const more = sorted.length > MODEL_FINDINGS ? `\n[${sorted.length - MODEL_FINDINGS} more findings, less severe, are not listed here; the user can open every one with Ctrl+O]` : '';
  return `${head}${partial}\nFindings, most severe first:\n${listed.join('\n')}${more}`;
}

export const runInspector: Tool = {
  spec: {
    name: 'run_inspector',
    description:
      "Run one of Trimates' inspectors on a project folder and get its findings. kerckhoffs is the security inspector: secrets committed to the repo, row-level security left off, cross-site request forgery, permissive storage rules and the like. It runs on this computer, offline, and changes no file. Call it with no inspector to list them and see which are installed.",
    parameters: {
      type: 'object',
      properties: {
        inspector: { type: 'string', enum: INSPECTORS.map((i) => i.id), description: 'Which inspector to run.' },
        cwd: { type: 'string', description: 'Folder to work from. Default: the working directory.' },
        target: { type: 'string', description: 'Folder to inspect, relative to cwd. Default: cwd itself.' },
      },
    },
  },
  label: (input) => ({ verb: input.inspector === undefined ? 'Listed' : 'Ran', target: inspectorOf(input.inspector)?.name ?? (input.inspector === undefined ? 'inspectors' : 'an inspector') }),
  async run(input, ctx): Promise<ToolOutcome> {
    if (!ctx.inspectors) return failed('Ran', 'an inspector', 'Inspectors are not available here.');
    if (input.inspector === undefined) {
      const list = await roster(ctx);
      return { output: `The inspectors:\n${list}`, verb: 'Listed', target: 'inspectors', summary: `${INSPECTORS.length} ${INSPECTORS.length === 1 ? 'inspector' : 'inspectors'}`, detail: list.split('\n') };
    }
    const adapter = inspectorOf(input.inspector);
    if (!adapter) return { ...failed('Ran', 'an inspector', `There is no inspector called ${String(input.inspector)}. The inspectors:\n${await roster(ctx)}`), summary: `no inspector called ${String(input.inspector)}` };
    const found = await ctx.inspectors.found(adapter.id);
    if (found?.status !== 'found') {
      const why = found?.status === 'hung' ? `${adapter.binary} is on PATH but did not answer --version.` : `${adapter.name} is not installed: there is no ${adapter.binary} on PATH. To install it: ${adapter.install}`;
      return { ...failed('Ran', adapter.name, why), summary: found?.status === 'hung' ? 'did not answer' : 'not installed' };
    }
    const cwd = resolvePath(str(input.cwd) ?? '.', ctx);
    const target = resolvePath(str(input.target) ?? '.', { ...ctx, cwd });
    let folder = false;
    try {
      folder = statSync(target).isDirectory();
    } catch {}
    if (!folder) return failed('Ran', adapter.name, `No such folder: ${tidy(target, ctx.home)}`);
    const refused = refusedFolder(real(target), ctx.home);
    if (refused) return failed('Ran', adapter.name, `${refused[0]!.toUpperCase()}${refused.slice(1)}.`);

    const yes = await permitted(adapter, target, ctx.inspectors.root, ctx);
    if (yes !== true) return yes;

    const where = tidy(target, ctx.home);
    const { run, done } = ctx.inspectors.runs.inspect({ adapter, path: found.path, target: real(target), env: ctx.env, home: ctx.home, trimatesHome: ctx.inspectors.trimatesHome, timeoutMs: ctx.inspectors.timeoutMs, signal: ctx.signal }, where);
    const r = await done;
    const took = seconds(r.ms);
    const base = { verb: 'Ran', target: adapter.name, inspector: adapter.id, detail: r.raw };
    if (r.status === 'error') {
      const summary = r.ended === 'stopped' ? `stopped after ${took}` : r.ended === 'timedOut' ? `timed out after ${took}` : `failed · ${took}`;
      const by = r.ended === 'stopped' && !ctx.signal.aborted && run.status === 'stopped' ? `The user stopped ${adapter.name} after ${took}.` : (r.error ?? `${adapter.name} failed.`);
      return { ...base, output: by, isError: true, failed: true, summary };
    }
    return {
      ...base,
      output: findingsForModel(adapter.name, where, r),
      summary: `${countsText(r.counts)}${r.partial ? ' · partial' : ''} · ${took}`,
      findings: bySeverity(r.findings),
    };
  },
};

export const INSPECTOR_TOOLS = [runInspector];
