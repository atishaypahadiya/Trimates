import { lstatSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inspectorOf } from '../inspectors/index.js';
import { pageAddress, refusedFolder } from '../inspectors/runner.js';
import { countOf, countsText, type InspectorAdapter, type InspectorResult } from '../inspectors/types.js';
import { shortId } from '../run/ids.js';
import { partResult, STATIC_REASON } from '../run/proof.js';
import { committedGaps, probeRepo } from '../run/repo.js';
import { type LivePart, type Phase, PHASES, type PartResult, type RunPart, type RunPlan, type RunWorktree } from '../run/types.js';
import { addRunWorktree, pruneRunWorktrees, removeRunWorktree } from '../run/worktree.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import { failed } from './fs.js';
import { findingsForModel, PAGE_REACH } from './inspect.js';
import { holdsSecrets, oneLine, projectRoot, resolvePath, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

const DECLINED = 'The user said no to the run. Stop here and wait for them to say what to do instead.';
// Where the checkout goes, as the person reads it; its own folder's name is made when the run starts.
const RUNS = '~/Library/Caches/Trimates/runs';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const lexists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const inside = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);
const short = (head: string) => head.slice(0, 7);
const names = (list: string[]) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

// One inspector the run asked for: what it runs and on what, or why it cannot.
type Part = { inspector: Inspector; adapter: InspectorAdapter; path?: string; page?: { url: string; port: number }; cannot?: string };

async function partsFor(requested: Inspector[], url: string | undefined, ctx: ToolContext): Promise<Part[]> {
  return Promise.all(
    requested.map(async (inspector): Promise<Part> => {
      const adapter = inspectorOf(inspector)!;
      const found = await ctx.inspectors!.found(adapter.id);
      if (found?.status !== 'found') return { inspector, adapter, cannot: found?.status === 'hung' ? `${adapter.binary} is on PATH but did not answer --version` : `${adapter.name} is not installed (${adapter.install})` };
      if (adapter.input !== 'page') return { inspector, adapter, path: found.path };
      const page = pageAddress(url);
      if ('error' in page) return { inspector, adapter, cannot: url ? `${adapter.name} cannot load ${oneLine(url).slice(0, 200)}: ${page.error}` : `${adapter.name} checks a page your dev server is serving on this computer, and no address was given` };
      return { inspector, adapter, path: found.path, page };
    }),
  );
}

// The one question a run asks, every run and in every mode: it writes git's record of the checkout to the
// repository's .git, and an Itten in it opens a page at an address the model chose.
async function consent(parts: Part[], scope: string, head: string | undefined, root: string, ctx: ToolContext): Promise<'yes' | ToolOutcome> {
  const reading = parts.filter((p) => !p.cannot && !p.page).map((p) => p.adapter.name);
  const page = parts.find((p) => !p.cannot && p.page);
  const decision = await ctx.permit!.ask({
    title: `Start a report-only run on ${oneLine(scope)}`,
    command: [...(head && reading.length ? [`git worktree add --detach --lock ${RUNS}/… ${short(head)}`] : []), `${parts.filter((p) => !p.cannot).map((p) => p.adapter.binary).join(', ')} (read-only)`].join('\n'),
    cwd: oneLine(tidy(root, ctx.home)),
    tier: 2,
    reason: [
      head && reading.length
        ? `The run makes a temporary git worktree of the last commit, ${short(head)}, recorded under .git/worktrees, with git's hooks and filters off, and removes it when the run ends. ${names(reading)} ${reading.length === 1 ? 'reads' : 'read'} it and change${reading.length === 1 ? 's' : ''} nothing.`
        : '',
      page ? `${page.adapter.name} opens ${oneLine(page.page!.url)} in a headless browser, which can reach port ${page.page!.port} on this computer and nothing else.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  });
  if (decision !== 'no') return 'yes';
  ctx.permit!.declined();
  return { output: DECLINED, isError: true, failed: true, verb: 'Declined', target: 'a report-only run', summary: 'You said no', detail: [] };
}

function inspectIn(part: Part, folder: string, wt: RunWorktree | undefined, shown: string, ctx: ToolContext): Promise<InspectorResult> {
  const { done } = ctx.inspectors!.runs.inspect(
    {
      adapter: part.adapter,
      path: part.path!,
      target: folder,
      ...(part.page ? { url: part.page.url } : {}),
      ...(wt && !part.page ? { worktree: { path: wt.path, gitDir: wt.gitDir, commonDir: wt.commonDir } } : {}),
      env: ctx.env,
      home: ctx.home,
      trimatesHome: ctx.inspectors!.trimatesHome,
      timeoutMs: ctx.inspectors!.timeoutMs,
      signal: ctx.signal,
    },
    shown,
  );
  return done;
}

// What the model hears: what the run read and left out, each part as run_inspector would say it, then that
// nothing was proved, so it does not report a static finding as confirmed.
function forModel(plan: RunPlan, parts: PartResult[], said: Map<Inspector, string>, notes: string[]): string {
  return [
    `Report-only run on ${plan.scope}, read-only.${plan.leftOut ? ` Left out: ${plan.leftOut}.` : ''}`,
    ...parts.map((p) => (p.couldntTest ? `${INSPECTORS[p.inspector].name} couldn't test: ${p.couldntTest}` : said.get(p.inspector)!)),
    ...(parts.some((p) => !p.couldntTest && p.findings.length) ? [`No finding was proved or ruled out: ${STATIC_REASON}. Each is "couldn't test"; say so when you report them.`] : []),
    ...notes,
  ].join('\n\n');
}

export const startRun: Tool = {
  spec: {
    name: 'start_run',
    description:
      "Start a report-only run on the project: the inspectors you choose read a clean checkout of its last commit, side by side, and the user gets one report. Nothing in the project changes. It asks the user first, every time, since git records the checkout in the project's .git until the run ends. Use it when the user wants their app or project checked; use run_inspector for one quick scan, or a folder that is not in a git repository. kerckhoffs is security and erlang is load, on the code; itten is design, on a page the user's dev server is already serving on this computer (give url). No finding is proved yet: proving needs a running copy of the app, which comes later.",
    parameters: {
      type: 'object',
      properties: {
        inspectors: { type: 'array', items: { type: 'string', enum: Object.keys(INSPECTORS) }, description: 'Which inspectors the request needs, at least one.' },
        url: { type: 'string', description: 'For itten: the address of the page on this computer, such as http://localhost:5173/. The dev server must already be running.' },
        target: { type: 'string', description: 'The folder to run on, inside the folder Trimates was started in; relative to the working directory. Default: the working directory.' },
      },
      required: ['inspectors'],
    },
  },
  label: () => ({ verb: 'Ran', target: 'a report-only run' }),
  async run(input, ctx): Promise<ToolOutcome> {
    const fail = (message: string) => failed('Ran', 'a report-only run', message);
    if (!ctx.inspectors) return fail('Inspectors are not available here.');
    const asked = Array.isArray(input.inspectors) ? input.inspectors : [];
    const requested = [...new Set(asked.filter((i): i is Inspector => typeof i === 'string' && Object.hasOwn(INSPECTORS, i)))];
    if (!requested.length || requested.length !== new Set(asked).size) return fail(`Name the inspectors to run, from ${Object.keys(INSPECTORS).join(', ')}.`);

    const target = real(resolvePath(str(input.target) ?? '.', ctx));
    let folder = false;
    try {
      folder = statSync(target).isDirectory();
    } catch {}
    if (!folder) return fail(`No such folder: ${tidy(target, ctx.home)}`);
    const refused = refusedFolder(target, ctx.home);
    if (refused) return fail(`${refused[0]!.toUpperCase()}${refused.slice(1)}.`);
    // The folder Trimates was started in, not the repository around it: a run on more of a monorepo starts
    // Trimates at its root.
    const started = real(ctx.inspectors.root);
    if (holdsSecrets(started, ctx.home)) return fail('A run reads only the folder Trimates was started in, and it was started in the home folder. Start Trimates in a project folder; for another folder, use run_inspector, which asks first.');
    if (!inside(target, started)) return fail(`A run reads only the folder Trimates was started in, ${tidy(started, ctx.home)}. To run on more of the repository, start Trimates at its root; for another folder, use run_inspector, which asks first.`);
    const project = real(projectRoot(started));
    if (!ctx.permit) return fail("A run needs the user's yes, and there is no one to ask here.");
    if (ctx.permit.rules.mode === 'read-only') return fail('A run records a temporary checkout in the project\'s .git, which read-only mode does not allow. run_inspector reads the project in place; or the user can leave read-only mode with shift+tab.');

    const parts = await partsFor(requested, str(input.url), ctx);
    const runnable = parts.filter((p) => !p.cannot);
    if (!runnable.length) return fail(`No inspector could run. ${parts.map((p) => `${p.cannot}.`).join(' ')}`);
    const checkout = runnable.some((p) => !p.page);

    let repo: { root: string; head: string; rel: string; dirty: boolean } | undefined;
    if (checkout) {
      const state = probeRepo(target, ctx.home);
      if (state.kind === 'none') return fail(`${tidy(target, ctx.home)} is not in a git repository, so there is no commit to check out. run_inspector reads a folder in place.`);
      if (state.kind === 'unsafe') return fail(`Trimates will not check out this repository: ${state.why}.`);
      if (state.head === null) return fail('This repository has no commits yet, so there is nothing to check out.');
      repo = { root: real(state.root), head: state.head, rel: relative(real(state.root), target), dirty: state.dirty };
    }

    const scope = tidy(target, ctx.home);
    const id = shortId();
    const reads = (p: Part): string => (p.page ? `the page at ${p.page.url}` : `the code at ${short(repo!.head)}`);
    const plan: RunPlan = {
      id,
      scope,
      parts: parts.map((p): RunPart => ({ inspector: p.inspector, ...(p.cannot ? {} : { reads: reads(p) }) })),
      phases: PHASES,
    };
    const leftOut = [...(repo?.dirty ? [`uncommitted changes, since the code is read at ${short(repo.head)}`] : []), ...(repo ? committedGaps(repo.root, repo.head, repo.rel) : [])];
    if (leftOut.length) plan.leftOut = leftOut.join('; ');

    const yes = await consent(parts, scope, repo?.head, repo?.root ?? project, ctx);
    if (yes !== 'yes') return yes;
    const live = new Map<Inspector, LivePart>(parts.map((p) => [p.inspector, p.cannot ? { inspector: p.inspector, state: 'done', result: { inspector: p.inspector, findings: [], couldntTest: p.cannot } } : { inspector: p.inspector, state: 'waiting' }]));
    const tell = (phase: Phase) => ctx.progress?.({ run: { plan, phase, parts: [...live.values()] } });
    tell('plan');

    // What went wrong around the parts, for the person on the screen; the model is told to pass it on.
    const shown: string[] = [];
    let wt: RunWorktree | undefined;
    if (repo) {
      await pruneRunWorktrees(repo.root, { home: ctx.home, signal: ctx.signal });
      const made = await addRunWorktree(repo.root, repo.head, id, { home: ctx.home, signal: ctx.signal });
      if ('error' in made) return { ...fail(`Trimates could not make the run's checkout: ${made.error}`), summary: "could not make the run's checkout" };
      wt = made;
    }
    const results = new Map<Inspector, PartResult>();
    const said = new Map<Inspector, string>();
    // The folder is real in the working tree, but the commit can hold a link in its place that leads anywhere.
    const inCheckout = wt && real(join(wt.path, repo!.rel));
    const top = wt && real(wt.path);
    // Not there at all; a link that leads nowhere is there, and leads out.
    const missing = wt !== undefined && !lexists(join(wt.path, repo!.rel));
    const astray = !missing && inCheckout !== undefined && !inside(inCheckout, top!);
    // A link to another folder of the project would be read under the name asked for.
    const elsewhere = !missing && !astray && inCheckout !== undefined && inCheckout !== join(top!, repo!.rel) ? relative(top!, inCheckout) : undefined;
    try {
      await Promise.all(
        runnable.map(async (p) => {
          const not = p.page
            ? undefined
            : missing
              ? `${repo!.rel} is not in the last commit, ${short(repo!.head)}, so there is nothing of it to read. Commit it, or use run_inspector to read it as it is now`
              : astray
                ? 'the folder to inspect leads out of the run’s checkout in the last commit'
                : elsewhere !== undefined
                  ? `${repo!.rel} is a link to ${elsewhere || 'the top of the project'} in the last commit. Start the run on ${elsewhere || 'the project'}`
                  : undefined;
          if (not) {
            results.set(p.inspector, { inspector: p.inspector, findings: [], couldntTest: not });
            live.set(p.inspector, { inspector: p.inspector, state: 'done', result: results.get(p.inspector)! });
            tell('read');
            return;
          }
          const folder = p.page || !wt ? target : inCheckout!;
          const where = p.page ? p.page.url : `${scope} at ${short(repo!.head)}`;
          live.set(p.inspector, { inspector: p.inspector, state: 'reading' });
          tell('read');
          const r = await inspectIn(p, folder, wt, where, ctx);
          results.set(p.inspector, partResult(p.inspector, r));
          live.set(p.inspector, { inspector: p.inspector, state: 'done', result: results.get(p.inspector)! });
          tell('read');
          if (r.status !== 'error') said.set(p.inspector, findingsForModel(p.adapter.name, where, r, [...(p.adapter.scope ? [p.adapter.scope] : []), ...(p.page ? [PAGE_REACH(p.page.port)] : [])]));
        }),
      );
    } finally {
      if (wt) {
        const removed = await removeRunWorktree(wt, { home: ctx.home });
        if ('error' in removed) shown.push(`Trimates could not remove the run's checkout at ${tidy(wt.path, ctx.home)}: ${removed.error}. It is under ${RUNS}.`);
      }
    }

    const done: PartResult[] = parts.map((p) => results.get(p.inspector) ?? { inspector: p.inspector, findings: [], couldntTest: p.cannot ?? `${p.adapter.name} did not run.` });
    for (const r of done) live.set(r.inspector, { inspector: r.inspector, state: 'done', result: r });
    tell('prove');
    const found = done.flatMap((p) => (p.couldntTest ? [] : p.findings));
    const stopped = ctx.signal.aborted;
    return {
      output: forModel(plan, done, said, shown.map((n) => `${n} Tell the user.`)),
      ...(stopped ? { isError: true, failed: true } : {}),
      verb: 'Ran',
      target: 'a report-only run',
      summary: stopped ? 'stopped' : countsText(countOf(found)),
      detail: shown,
      run: { plan, parts: done, ...(shown.length ? { notes: shown } : {}) },
    };
  },
};

export const RUN_TOOLS = [startRun];
