import { realpathSync, statSync } from 'node:fs';
import { INSPECTORS, inspectorOf, notReady } from '../inspectors/index.js';
import { overrideVar } from '../inspectors/locate.js';
import { readyChromium } from './chromium.js';
import { pageAddress, refusedFolder } from '../inspectors/runner.js';
import { bySeverity, countsText, type Finding, type InspectorAdapter, type InspectorResult } from '../inspectors/types.js';
import { routesSaid } from '../run/control.js';
import { failed } from './fs.js';
import { holdsSecrets, oneLine, projectRoot, resolvePath, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';
import { capital, checkNamed, theCheck } from '../ui/theme.js';

// The most findings the model is sent one by one; the rest go as a count, and all of them stay a Ctrl+O away.
export const MODEL_FINDINGS = 40;
const MESSAGE_CHARS = 300;
const DECLINED = 'The user said no to running the check. Stop here and wait for them to say what to do instead.';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const real = (p: string) => {
  try {
    return realpathSync.native(p);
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
    const state = f?.status === 'found' ? `ready${f.version ? `, ${f.version}` : ''}${f.source === 'override' ? ` (from ${overrideVar(i)})` : ''}` : capital(notReady(i, f));
    return `- ${i.id}: ${checkNamed(i)}. ${i.description} ${state}.`;
  }).join('\n');
}

const declinedOutcome = (ctx: ToolContext, adapter: InspectorAdapter): ToolOutcome => {
  ctx.permit!.declined();
  return { output: DECLINED, isError: true, failed: true, verb: 'Declined', target: `running ${adapter.name}`, summary: 'You said no', detail: [] };
};

export const PAGE_REACH = (port: number | string) =>
  `The browser could reach port ${port} on this computer and nothing else, so anything the page loads from another address (web fonts, scripts from a CDN, an API on another port) was blocked; a finding about a missing font or image may come from that.`;

// Whether a page may be inspected. The browser reaches one port on this computer and the fence holds the rest,
// but which port is the model's choice, and it can come from something it read: any service listening there
// gets the browser's requests. So every mode asks, auto too, as web_fetch does for an address on this
// computer, unless the person said not to for that address this session.
async function pagePermitted(adapter: InspectorAdapter, page: { url: string; port: number }, ours: boolean, project: string, ctx: ToolContext): Promise<true | ToolOutcome> {
  if (!ctx.permit) return failed('Ran', adapter.name, `Running ${checkNamed(adapter)} needs the user's yes, and there is no one to ask here.`);
  // Scheme, name and the port in use, written out: URL's host leaves a default port out, which would let a yes
  // to http://localhost (80) answer for https://localhost (443).
  const u = new URL(page.url);
  const address = `${u.protocol}//${u.hostname}:${page.port}`;
  const key = `${adapter.id} ${address}`;
  if (ctx.permit.rules.hasInspector(key)) return true;
  const decision = await ctx.permit.ask({
    title: `Run ${checkNamed(adapter)}, read-only, on ${oneLine(page.url)}`,
    command: `${adapter.binary} ${oneLine(page.url)}`,
    cwd: '',
    tier: 2,
    reason: [
      ours || holdsSecrets(real(project), ctx.home) ? '' : `Its settings come from a folder outside ${oneLine(tidy(project, ctx.home))}, the project Trimates was started in.`,
      `Trimates opens the page in a headless browser and measures it, and changes no file. The browser can reach port ${page.port} on this computer and nothing else.`,
    ]
      .filter(Boolean)
      .join(' '),
    always: `Yes, and don't ask again for ${checkNamed(adapter)} on ${oneLine(address)} in this session`,
  });
  if (decision === 'no') return declinedOutcome(ctx, adapter);
  if (decision === 'always') ctx.permit.rules.addInspector(key);
  return true;
}

// Whether the scan may go ahead. An offline inspector reads and changes nothing outside the fence, so inside the
// project Trimates was started in it runs in every mode, read-only too. Anywhere else asks first, set_workdir
// or not, as does an inspector that reaches the network. Started in the home folder or above, nothing is the
// project, and every scan asks.
async function permitted(adapter: InspectorAdapter, target: string, root: string, ctx: ToolContext, page?: { url: string; port: number }): Promise<true | ToolOutcome> {
  const project = projectRoot(root);
  const ours = !holdsSecrets(real(project), ctx.home) && inside(real(target), real(project));
  if (page) return pagePermitted(adapter, page, ours, project, ctx);
  if (adapter.offline && ours) return true;
  if (!ctx.permit) return failed('Ran', adapter.name, `Running ${checkNamed(adapter)} there needs the user's yes, and there is no one to ask here.`);
  const decision = await ctx.permit.ask({
    title: `Run ${checkNamed(adapter)}, read-only, in ${oneLine(tidy(target, ctx.home))}`,
    command: `${adapter.binary} ${oneLine(tidy(target, ctx.home))}`,
    cwd: '',
    tier: 2,
    reason: [
      ours ? '' : holdsSecrets(real(project), ctx.home) ? '' : `That folder is outside ${oneLine(tidy(project, ctx.home))}, the project Trimates was started in.`,
      `Trimates reads it${adapter.readsSecrets ? ', its .env files included,' : ''} and changes nothing.`,
      adapter.offline ? '' : 'It reaches the network.',
    ]
      .filter(Boolean)
      .join(' '),
  });
  if (decision === 'no') return declinedOutcome(ctx, adapter);
  return true;
}

const place = (f: Finding) => (f.line ? `${f.file}:${f.line}` : f.file);
const clip = (s: string) => (s.length > MESSAGE_CHARS ? `${s.slice(0, MESSAGE_CHARS - 1)}…` : s);

// What the model hears: the totals, what was left out, then the most severe findings one per line, then how
// many more.
export function findingsForModel(name: string, where: string, r: InspectorResult, notes: string[] = []): string {
  const head = `${name}: Trimates checked ${where}, read-only, in ${seconds(r.ms)}: ${countsText(r.counts)}.${r.routesSeen !== undefined ? ` ${routesSaid(r.routesSeen, r.routesFollowed, r.routesApart)}` : ''}${notes.map((n) => `\n${n}`).join('')}`;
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
      "Run one of Trimates' three checks and get its findings; none changes a file. To the user, Trimates is the one who checks; the names are only labels. kerckhoffs is the security check, run on a project folder: secrets committed to the repo, row-level security left off, cross-site request forgery, permissive storage rules and the like. It runs offline. itten is the design check, run on a page the user's dev server is serving on this computer (give url): content that sticks out of the page, spacing and type off the scale, lines too long, at phone, tablet and desktop widths. erlang is the load check, run on a Node.js service's folder: calls with no timeout, unbounded queries, a query per item, pools and limits that break under load. It reads the source and runs nothing, offline; it sends no traffic. Call it with no inspector named to list them and see which are installed.",
    parameters: {
      type: 'object',
      properties: {
        inspector: { type: 'string', enum: INSPECTORS.map((i) => i.id), description: 'Which check to run.' },
        url: { type: 'string', description: 'For itten, required: the address of the page on this computer, such as http://localhost:5173/. The dev server must already be running.' },
        cwd: { type: 'string', description: 'Folder to work from. Default: the working directory.' },
        target: { type: 'string', description: "Relative to cwd, default cwd itself: for kerckhoffs and erlang the folder to scan; for itten the project folder, whose itten.system.json it uses if there is one." },
      },
    },
  },
  label: (input) => ({ verb: input.inspector === undefined ? 'Listed' : 'Ran', target: inspectorOf(input.inspector)?.name ?? (input.inspector === undefined ? 'the checks' : 'a check') }),
  async run(input, ctx): Promise<ToolOutcome> {
    if (!ctx.inspectors) return failed('Ran', 'a check', 'The checks are not available here.');
    if (input.inspector === undefined) {
      const list = await roster(ctx);
      return { output: `The checks Trimates has:\n${list}`, verb: 'Listed', target: 'the checks', summary: `${INSPECTORS.length} ${INSPECTORS.length === 1 ? 'check' : 'checks'}`, detail: list.split('\n') };
    }
    const adapter = inspectorOf(input.inspector);
    if (!adapter) return { ...failed('Ran', 'a check', `There is no check called ${String(input.inspector)}. The checks Trimates has:\n${await roster(ctx)}`), summary: `no check called ${String(input.inspector)}` };
    const found = await ctx.inspectors.found(adapter.id);
    if (found?.status !== 'found') {
      return { ...failed('Ran', adapter.name, `${capital(notReady(adapter, found))}.`), summary: found?.status === 'hung' ? 'did not answer' : 'cannot be run' };
    }
    const url = str(input.url);
    const isPage = adapter.input === 'page';
    if (!isPage && url) return failed('Ran', adapter.name, `${capital(theCheck(adapter))} reads a folder, not a page: give target, and leave url out.`);
    const page = isPage ? pageAddress(url) : undefined;
    if (page && 'error' in page) return { ...failed('Ran', adapter.name, `${capital(theCheck(adapter))} cannot run: ${page.error}.`), summary: url ? 'not a page on this computer' : 'no address given' };
    const cwd = resolvePath(str(input.cwd) ?? '.', ctx);
    const target = resolvePath(str(input.target) ?? '.', { ...ctx, cwd });
    let folder = false;
    try {
      folder = statSync(target).isDirectory();
    } catch {}
    if (!folder) return failed('Ran', adapter.name, `No such folder: ${tidy(target, ctx.home)}`);
    const refused = refusedFolder(real(target), ctx.home);
    if (refused) return failed('Ran', adapter.name, `${refused[0]!.toUpperCase()}${refused.slice(1)}.`);

    const yes = await permitted(adapter, target, ctx.inspectors.root, ctx, page);
    if (yes !== true) return yes;
    if (adapter.id === 'itten') {
      const ready = await readyChromium(ctx, found.path);
      if (ready !== true) return { ...failed('Ran', adapter.name, ready.error), summary: ready.summary };
    }

    const where = page ? page.url : tidy(target, ctx.home);
    const { run, done } = ctx.inspectors.runs.inspect({ adapter, path: found.path, target: real(target), ...(page ? { url: page.url } : {}), env: ctx.env, home: ctx.home, trimatesHome: ctx.inspectors.trimatesHome, timeoutMs: ctx.inspectors.timeoutMs, signal: ctx.signal }, where);
    const r = await done;
    const took = seconds(r.ms);
    const base = { verb: 'Ran', target: adapter.name, inspector: adapter.id, detail: r.raw };
    if (r.status === 'error') {
      const summary = r.ended === 'stopped' ? `stopped after ${took}` : r.ended === 'timedOut' ? `timed out after ${took}` : `failed · ${took}`;
      const by = r.ended === 'stopped' && !ctx.signal.aborted && run.status === 'stopped' ? `The user stopped ${adapter.name} after ${took}.` : (r.error ?? `${capital(theCheck(adapter))} failed.`);
      return { ...base, output: by, isError: true, failed: true, summary };
    }
    return {
      ...base,
      output: findingsForModel(adapter.name, where, r, [
        ...(adapter.scope ? [adapter.scope] : []),
        ...(page ? [PAGE_REACH(page.port)] : []),
      ]),
      summary: `${countsText(r.counts)}${r.partial ? ' · partial' : ''} · ${took}`,
      findings: bySeverity(r.findings),
    };
  },
};

export const INSPECTOR_TOOLS = [runInspector];
