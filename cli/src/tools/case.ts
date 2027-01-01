import { realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { AgentRuns } from '../agents/runs.js';
import type { Brain } from '../brain/brain.js';
import { type CaseReport, LIMITS, runCase } from '../case/case.js';
import { type Copies, type LooksCase, PLAN_LIMITS, runLooksCase } from '../case/looks-case.js';
import { type CopyRun, type Prove, proveAll } from '../case/prove.js';
import { COPIES } from '../case/try-plans.js';
import { reportText } from '../case/report.js';
import { standing, stateOf, takeSnapshot } from '../case/snapshot.js';
import { inspectorOf, notReady } from '../inspectors/index.js';
import { pageAddress, refusedFolder } from '../inspectors/runner.js';
import type { InspectorResult } from '../inspectors/types.js';
import { commitFiles } from '../run/commit-files.js';
import { shortId } from '../run/ids.js';
import { type LiveRun, PHASES, type RunPlan } from '../run/types.js';
import { COUNT_MINUTES, RUN_MINUTES } from '../run/vm.js';
import { unreadCode } from '../run/unread-code.js';
import { vmMinutes } from '../run/vm-times.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import { failed } from './fs.js';
import { appName } from '../run/started-app.js';
import { COMMAND, findStarts, type Starts, startsOf, tryPlans, vmSaid } from './on-copy.js';
import { oneLine, projectRoot, resolvePath, tidy } from './paths.js';
import { VM_SIZE } from './run.js';
import type { Tool, ToolContext } from './types.js';

const TRADES: readonly Inspector[] = ['kerckhoffs', 'erlang', 'itten'];
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

// Which model looks through the code, or why none does.
function looker(ctx: ToolContext) {
  const same = ctx.agents?.same?.(true);
  if (same?.kind === 'brain') return { brain: same.brain, name: same.name };
  return { noBrain: same?.kind === 'talks-only' ? `${same.name} is only used to talk` : same?.kind === 'agent' ? 'the model you talk with has no way yet to use these tools' : 'no model is connected' };
}

// How the app in this folder starts, as it stands, uncommitted work included; or why no copy of it can be.
async function startsIn(target: string, scope: string, given: string | undefined, givenStarts: Record<string, string>, ctx: ToolContext): Promise<(Pick<Starts, 'provings' | 'noProof'> & Partial<Pick<Starts, 'skipped'>> & { rel?: string }) | { error: string }> {
  const adapter = inspectorOf('kerckhoffs')!;
  const found = await ctx.inspectors!.found(adapter.id);
  if (found?.status !== 'found') return { provings: [], noProof: notReady(adapter, found) };
  const at = await standing(target, { home: ctx.home, signal: ctx.signal });
  if ('error' in at) return at;
  const files = (at.files ?? commitFiles(at.root, at.head))?.files ?? [];
  const starts = await findStarts({ ...at, target, project: realpathSync.native(projectRoot(target)), scope, binary: found.path!, ...(given !== undefined ? { given } : {}), givenStarts, mostlyUnread: unreadCode(files, at.rel)?.mostly === true }, ctx);
  return 'error' in starts ? starts : { ...starts, rel: at.rel };
}

// A check whose app did not start, kept for as long as Trimates runs: the answer to what starts it needs only the
// proof, on the board and the stories that are there. state: the folder as that check read it.
// name: the model that wrote what is kept, and would write the requests for it.
type Kept = { copies: CopyRun[]; state: string } & ({ report: CaseReport } | { looks: LooksCase; name: string });
const waiting = new WeakMap<AgentRuns, Map<string, Kept>>();

export const checkApp: Tool = {
  asksFirst: true,
  spec: {
    name: 'check_app',
    description:
      "Check the user's whole app and report what is wrong, the worst first: Trimates runs all its checks for security (Kerckhoffs), load (Erlang) and design (Itten) on a copy of the folder as it stands, uncommitted work included, and the user's model reads the code three times beside them. Use it when the user wants their app or project checked. Works with or without git. The security reports are then tried on a copy of the app, started in a fresh VM on this Mac when it can run one, and so is what the model noted, so what is seen there is proved. Nothing in the folder changes. The user is asked once, every time.",
    parameters: {
      type: 'object',
      properties: {
        request: { type: 'string', description: 'What the user asked for, in their own words.' },
        leave_out: { type: 'array', items: { type: 'string', enum: [...TRADES] }, description: 'Only when the user narrowed the request in their own words: the ones they do not want. Left out, all three take part.' },
        target: { type: 'string', description: 'The folder to check, any on this computer, only when the user named it. Default: the working directory.' },
        start: { type: 'string', description: 'The one command that starts the app, only as the user gave it, after a check asked for it. Otherwise leave it out: Trimates finds it.' },
        starts: { type: 'object', additionalProperties: { type: 'string' }, description: 'When the folder holds several apps: the start command the user gave for each, by the app\'s folder from the top of the repository ("." for the top).' },
        url: { type: 'string', description: "For itten's checks: the address of the app's page on this computer, when its dev server is already running." },
      },
    },
  },
  label: () => ({ verb: 'Checked', target: 'the app' }),
  async run(input, ctx) {
    const fail = (why: string) => failed('Checked', 'the app', why);
    const { inspectors, permit } = ctx;
    if (!inspectors) return fail('Inspectors are not available here.');
    if (!permit) return fail("Checking the app needs the user's yes, and there is no one to ask here.");
    const asked = resolvePath(str(input.target) ?? '.', ctx);
    if (!statSync(asked, { throwIfNoEntry: false })?.isDirectory()) return fail(`No such folder: ${tidy(asked, ctx.home)}`);
    // Where a link leads is what the yes is for, and what the refusals look at.
    const target = realpathSync.native(asked);
    const refused = refusedFolder(target, ctx.home);
    if (refused) return fail(`${refused[0]!.toUpperCase()}${refused.slice(1)}.`);
    if (permit.rules.mode === 'read-only') return fail('Checking the app makes a copy of it and records that in its .git, which read-only mode does not allow. run_inspector reads the project in place.');
    const leaveOut = TRADES.filter((t) => Array.isArray(input.leave_out) && input.leave_out.includes(t));
    const taking = TRADES.filter((t) => !leaveOut.includes(t));
    if (!taking.length) return fail('All three were left out, so there is nothing to check.');
    const { brain, name, noBrain } = looker(ctx);
    const scope = oneLine(target);
    const minutes = LIMITS.ms / 60_000;

    const given = str(input.start);
    if (given !== undefined && !COMMAND.test(given)) return fail('start is one command on one line, of printable characters, at most 300.');
    const givenStarts = startsOf(input.starts);
    if (typeof givenStarts === 'string') return fail(givenStarts);
    const starts = taking.includes('kerckhoffs') ? await startsIn(target, scope, given, givenStarts, ctx) : { provings: [], noProof: 'the security check was left out' };
    if ('error' in starts) return fail(starts.error);
    const kept = given !== undefined || Object.keys(givenStarts).length ? waiting.get(inspectors.runs)?.get(target) : undefined;
    const before = kept && (!('looks' in kept) || (brain && kept.name === name)) && kept.state === (await stateOf(target, { home: ctx.home, signal: ctx.signal })) ? kept : undefined;
    // Of several apps, those that answered the first time are not started again.
    const did = new Set((before?.copies ?? []).flatMap((c) => (c.started && c.app ? [c.app] : [])));
    const provings = starts.provings.filter((p) => !(p.app && did.has(appName(p.app.dir))));
    const vm = vmSaid(provings, RUN_MINUTES, 'the folder as it stands');
    const timed = vmMinutes(inspectors.trimatesHome);
    const noCopy = starts.noProof ?? 'Trimates found no app to start';

    const page = input.url === undefined ? undefined : pageAddress(str(input.url));
    if (page && 'error' in page) return fail(`Trimates cannot load that page: ${page.error}.`);
    if (before && !provings.length) return fail(`The app was not started: ${noCopy}.`);
    // Erlang's reports about rows are counted where the copy has a Postgres of its own.
    const rows = taking.includes('erlang') && provings.some((p) => p.recipe?.services?.includes('postgres'));
    const fills = rows ? "; there it fills the tables of the copy's own database with copies of their rows and counts what each request reads, or holds a table for a minute to see whether a request gives up" : '';
    const signs = "; where the app has a sign-up it makes two made-up accounts there, or uses a sign-in the project's seed has written down";
    const vmCosts = `${timed ? `about ${timed.minutes} minutes` : `at most ${RUN_MINUTES} minutes`} for ${provings.length > 1 ? 'each' : 'the'} VM${rows ? `, and at most ${COUNT_MINUTES} more to count rows` : ''}`;
    const more = `, and as much for each of at most ${COPIES} more that try what was noted`;
    const decision = await permit.ask(before ? {
      title: `Start ${scope}`,
      command: vm.commands.join('\n'),
      cwd: '',
      tier: 2,
      facts: [
        ['Reads', 'a copy of the folder, which has not changed since the check; what that check found is kept'],
        ['Runs', `${vm.runs}${vm.besides}${signs}${fills}`],
        ...(vm.starts.length ? [['Starts', vm.starts.join('; ')] as [string, string]] : []),
        ['Sends', name && before && 'looks' in before ? `what was noted, and the code that is about, to ${name}, which writes the requests that try it` : provings.some((p) => p.model) && name ? `nothing to read; ${name} is only asked when it does not start, as said above` : 'nothing'],
        ['Changes', 'nothing in your files; git records the copy in .git until it ends'],
        ['Costs', [`no tokens for reading; ${'looks' in before ? `at most ${PLAN_LIMITS.tokens.toLocaleString('en-US')} to write requests; ` : ''}${vmCosts}${'looks' in before ? more : ''}, with ${VM_SIZE} while it runs`, ...(vm.more ? [vm.more] : [])].join('; ')],
      ],
      reason: vm.why,
    } : {
      title: `Check ${scope}`,
      command: [`check ${scope}`, ...vm.commands].join('\n'),
      cwd: '',
      tier: 2,
      facts: [
        ['Reads', 'a copy of the folder as it stands, uncommitted work included; files named as credentials are never shown to a model'],
        ['Runs', `${taking.map((t) => INSPECTORS[t].name).join(', ')}, read-only${page ? `; it opens ${oneLine(page.url)}` : ''}${provings.length ? `; then ${vm.runs}${vm.besides}${signs}${fills}; a VM starts only once the security check${rows ? ', or the load check about rows,' : ''} reports something${name ? `, or later, when ${name} has written requests that try what it noted, which go to at most ${COPIES} more VMs like it; with neither, none starts` : ''}` : "; none of your app's own code"}`],
        ...(vm.starts.length ? [['Starts', vm.starts.join('; ')] as [string, string]] : []),
        ...(provings.length || !taking.includes('kerckhoffs') ? [] : [["Can't", `try what the security check finds on a running app: ${noCopy}`] as [string, string]]),
        ['Sends', name ? `code from the folder to ${name}, the model you are talking with` : `nothing: ${noBrain}`],
        ['Changes', 'nothing in your files; git records the copy in .git until the check ends'],
        ['Costs', [name ? `at most ${LIMITS.tokens.toLocaleString('en-US')} tokens and ${minutes} minutes of reading${provings.length ? `, and ${PLAN_LIMITS.tokens.toLocaleString('en-US')} tokens to write requests` : ''}` : 'no tokens', ...(provings.length ? [`${vmCosts}${name ? more : ''}, beside the reading, with ${VM_SIZE} while it runs`, ...(vm.more ? [vm.more] : [])] : [])].join('; ')],
      ],
      ...(provings.length ? { reason: vm.why } : {}),
    });
    if (decision === 'no') {
      permit.declined();
      return { output: 'The user said no to checking the app. Stop here and wait for them to say what to do instead.', isError: true, failed: true, verb: 'Declined', target: 'checking the app', summary: 'You said no', detail: [] };
    }

    // Read on both sides of the copy: a file saved in between would belong to neither.
    const state = await stateOf(target, { home: ctx.home, signal: ctx.signal });
    const id = shortId();
    const snapshot = await takeSnapshot(target, id, { home: ctx.home, signal: ctx.signal });
    if ('error' in snapshot) return fail(`The app was not checked: ${snapshot.error}.`);
    const same = state !== undefined && state === (await stateOf(target, { home: ctx.home, signal: ctx.signal }));
    if (before && (!same || state !== before.state)) {
      await snapshot.remove();
      return fail('The folder changed while the copy was made, so what the check found may no longer hold. Check the app again.');
    }
    const plan: RunPlan = { id, scope, parts: (before ? (['kerckhoffs'] as const) : taking).map((inspector) => ({ inspector, reads: snapshot.base })), phases: provings.length ? PHASES : PHASES.filter((p) => p !== 'prove') };
    // Two things go on at once: the reading, and the copy.
    let reading = '';
    let copying: string | undefined;
    const show = (step: string) => ctx.progress?.({ run: { plan, phase: 'read', parts: taking.map((inspector) => ({ inspector, state: 'reading' as const })), step } satisfies LiveRun });
    const tell = () => show([reading, copying && `on the copy: ${copying}`].filter(Boolean).join('; '));
    let copies: Promise<unknown> = Promise.resolve();
    try {
      const inspect = async (inspector: Inspector, folder = snapshot.at): Promise<InspectorResult | { cannot: string }> => {
        const adapter = inspectorOf(inspector)!;
        const found = await inspectors.found(adapter.id);
        if (found?.status !== 'found') return { cannot: notReady(adapter, found) };
        if (adapter.input === 'page' && !page) return { cannot: 'it checks a page your dev server is serving, and no address was given' };
        const wt = snapshot.worktree;
        return inspectors.runs.inspect(
          {
            adapter,
            path: found.path!,
            target: folder,
            ...(adapter.input === 'page' ? { url: page!.url } : wt ? { worktree: { path: wt.path, gitDir: wt.gitDir, commonDir: wt.commonDir } } : {}),
            env: ctx.env,
            home: ctx.home,
            trimatesHome: inspectors.trimatesHome,
            timeoutMs: inspectors.timeoutMs,
            signal: ctx.signal,
          },
          scope,
          undefined,
          'checking the app',
        ).done;
      };
      let made: ReturnType<NonNullable<typeof snapshot.commit>> | undefined;
      const committed = async () => {
        const at = await (made ??= snapshot.commit!());
        if ('error' in at) return at;
        for (const p of provings) {
          p.base = at.wt.head;
          p.step = (step) => {
            copying = step;
            tell();
          };
        }
        return at;
      };
      const until = <T>(all: Promise<T>): Promise<T> => ((copies = Promise.allSettled([copies, all])), all);
      const prove: Prove = async (result, about, counting) => {
        const none = (reason: string) => ({ tried: result.findings.map((finding, at) => ({ at, finding, state: 'not-tried' as const, reason, on: [] })), copies: [], ask: [], said: [], partial: [], probes: [], ...(counting ? { counted: counting.findings.map((_, at) => ({ at, state: 'not-tried' as const, reason, on: [] })) } : {}) });
        const at = await committed();
        if ('error' in at) return none(at.error);
        for (const p of provings) p.places = result.places ?? [];
        return until(proveAll(result.findings, result.located ?? [], provings, at.wt, join(at.wt.path, at.rel), at.rel, ctx, about, counting, result.routes ?? []));
      };
      const send: Copies['send'] = async (plans, routes, proving, name, checks) => {
        const at = await committed();
        if ('error' in at) throw new Error(at.error);
        const r = await until(tryPlans(plans, routes, checks.flatMap((c) => c.result.located ?? []), proving, at.wt, join(at.wt.path, at.rel), at.rel, name, ctx));
        return { ...r, ...(r.ask ? { ask: `What command starts ${proving.app?.label ?? 'your app'}?` } : {}) };
      };
      const routesIn: Copies['routesIn'] = async (dir) => {
        const r = await inspect('kerckhoffs', join(snapshot.at, relative(starts.rel ?? '', dir)));
        return 'cannot' in r ? undefined : r.routes;
      };
      const request = str(input.request);
      const dir = join(inspectors.trimatesHome, 'runs', id);
      const said = (step: string) => {
        reading = step;
        tell();
      };
      const how = (brain: Brain): Copies => ({ prove, brain, name: name!, signal: ctx.signal, said, at: snapshot.at, provings, rel: starts.rel ?? '', skipped: (starts.skipped ?? []).map((s) => s.dir), routesIn, send });
      const common = { snapshot, inspect, rows, leaveOut, ...(request ? { request } : {}), env: ctx.env, signal: ctx.signal, said };
      const done: { looks: LooksCase; name: string } | { report: CaseReport } = before
        ? 'looks' in before
          ? { looks: await before.looks.again!(how(brain!)), name: name! }
          : { report: await before.report.again!(prove) }
        : brain
          ? { looks: await runLooksCase({ ...common, brain, name: name!, dir, copies: provings.length ? how(brain) : { cannot: noCopy }, shownAs: (path) => tidy(path, ctx.home) }), name: name! }
          : { report: await runCase({ ...common, prove: provings.length ? prove : { cannot: noCopy }, noBrain: noBrain!, boardFile: join(dir, 'board.jsonl') }) };
      const checks = 'looks' in done ? done.looks.checks : done.report;
      const keep = waiting.get(inspectors.runs) ?? new Map<string, Kept>();
      waiting.set(inspectors.runs, keep);
      if (('looks' in done ? done.looks : done.report).again && same) keep.set(target, { ...done, copies: [...(checks.copy?.copies ?? []), ...('looks' in done ? done.looks.copies : [])], state: state! });
      else keep.delete(target);
      const text = 'looks' in done ? done.looks.text : reportText(done.report);
      if (ctx.signal.aborted) return { ...fail('The check was stopped.'), detail: text.split('\n') };
      const told = 'looks' in done ? done.looks.report.groups.length : 0;
      return { output: text, verb: 'Checked', target: scope, summary: 'looks' in done ? `${told} ${told === 1 ? 'problem' : 'problems'}` : 'by the checks alone', detail: text.split('\n') };
    } finally {
      // Whatever broke off in between, the VM is gone before the copy it came from is.
      await copies;
      await snapshot.remove();
    }
  },
};

export const CASE_TOOLS: Tool[] = [checkApp];
