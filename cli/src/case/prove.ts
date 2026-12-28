import { posix } from 'node:path';
import type { Finding, InspectorResult, Located } from '../inspectors/types.js';
import { partResult } from '../run/proof.js';
import { otherApp, type ProbeRow, seenLive } from '../run/live-proof.js';
import { appName } from '../run/started-app.js';
import type { ProvedFinding, RunWorktree } from '../run/types.js';
import { type Proving, proveOnCopy, shareOut, shownAsOnMac, standInSaid } from '../tools/on-copy.js';
import type { ToolContext } from '../tools/types.js';
import { accountsFor, accountsSaid, betterAuthAt, type AccountsMade } from '../run/accounts.js';
import { commitFiles } from '../run/commit-files.js';
import { byHand, type Held } from '../run/full-strength.js';
import { behindSignIn, type Counted, judgeCount, routesToAsk, waitsForQueries } from '../run/count.js';

// What became of one report on the running copy. at: its place among the reports that were tried; without one, it is
// something only the running copy showed. on: the routes it was seen on. copy: which copy it was tried on.
export type Tried = { at?: number; copy?: number; finding: Finding; state: 'seen' | 'not-seen' | 'not-tried'; reason?: string; on: string[] };
// One copy of the app: how it was started, whether it answered, and how long it took from first to last.
// invented: the settings whose values Trimates made up. log: the file on this Mac that holds what it printed as it
// failed to start.
// signedIn: who could sign in to it, and what was tried as them; accounts: the same as numbers, for tried.json.
export type CopyRun = { signedIn?: string; accounts?: AccountsMade; app?: string; start: string; started: boolean; ms: number; why?: string; reports: number[]; invented?: string[]; log?: string };
// What the probe did on one copy. gap, lacking: why its not seeing something there proves nothing. elsewhere: why a
// file is not of the app that was started. held: why what it saw, or did not, may be the copy's own doing. copy: its place among the copies.
export type ProbeRun = { dir: string; rows: ProbeRow[]; gap?: string; lacking?: string; held?: Held; elsewhere?: (file: string) => string | undefined; copy?: number };
export type CopyProof = { tried: Tried[]; copies: CopyRun[]; ask: string[]; said: string[]; partial: string[]; probes: ProbeRun[]; counted?: CountedReport[] };
// What the counting said of one of Erlang's reports, by its place among those that could be counted.
export type CountedReport = { at: number; copy?: number; state: Tried['state']; reason: string; on: string[] };
// Erlang's reports that rows can show, and the routes the app has, for the same copy to be asked with more of them.
export type Counting = { findings: Finding[]; routes: string[] };
// about: with no report to try, the file of the problem the model asked about, which says which app to start.
export type Prove = (result: InspectorResult, about?: string, counting?: Counting) => Promise<CopyProof>;

type Numbered = ProvedFinding & { at?: number };
const STATE = { proved: 'seen', 'not-reproducible': 'not-seen', 'couldnt-test': 'not-tried' } as const;

// Every report of Kerckhoffs tried on a copy of the app, each app in a VM of its own, one after another: what start_run
// does before any fix.
export async function proveAll(reports: Finding[], located: Located[], provings: Proving[], wt: RunWorktree, folder: string, rel: string, ctx: ToolContext, about?: string, counting?: Counting, routes: string[] = []): Promise<CopyProof> {
  const out: CopyProof = { tried: [], copies: [], ask: [], said: [], partial: [], probes: [] };
  const read = partResult('kerckhoffs', { status: 'findings', counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, findings: reports, ms: 0, raw: [] });
  const findings: Numbered[] = read.findings.map((f, at) => ({ ...f, at }));
  if ((!findings.length && about === undefined) || !provings.length) return out;
  const tell = (list: Numbered[], on: (i: number) => string[] = () => [], copy?: number) =>
    list.forEach(({ at, inspector: _i, proof, seen, app: _a, fix: _f, ...finding }, i) => out.tried.push({ ...(at === undefined ? {} : { at }), ...(copy === undefined ? {} : { copy }), finding, state: STATE[proof.state], ...('reason' in proof && proof.reason ? { reason: proof.reason } : 'dev' in proof ? { reason: 'on a dev server' } : {}), on: seen?.length ? seen : on(i) }));

  // One app of several, tried alone the second time, is still named.
  const several = provings.length > 1 || provings[0]!.app?.label !== undefined;
  // With no report, a stand-in for the file asked about finds its app, and is tried nowhere itself.
  const asked = { rule: '', severity: 'info' as const, message: '', inspector: 'kerckhoffs' as const, proof: { state: 'couldnt-test' as const, reason: '' }, file: about ?? '' };
  const { groups, nowhere, order } = !several ? { groups: undefined, nowhere: [], order: provings } : findings.length ? shareOut(findings, provings, rel) : { groups: new Map<string, Numbered[]>(), nowhere: [], order: shareOut([asked], provings, rel).order };
  tell(nowhere);
  const counts: { counted?: Counted; held: Held; copy: number; elsewhere?: ProbeRun['elsewhere']; why?: string }[] = [];
  const committed = commitFiles(wt.path, wt.head);
  const files = committed?.files ?? [];
  const betterAuth = committed ? betterAuthAt(committed) : [];
  for (const p of order) {
    const at = p.app?.dir ?? rel;
    const people = accountsFor(routes, files.filter((f) => !at || f.startsWith(`${at}/`)), betterAuth);
    const mine: Numbered[] = groups ? (groups.get(p.app!.dir) ?? []) : findings;
    const app = several ? { app: appName(p.app!.dir) } : {};
    if (ctx.signal.aborted) {
      tell(mine.map((f) => ({ ...f, proof: { state: 'couldnt-test', reason: 'the check was stopped first' } })));
      continue;
    }
    const began = Date.now();
    const proved = await proveOnCopy({ ...read, findings: mine }, located, p, wt, folder, rel, ctx, undefined, counting?.findings.length ? { routes: routesToAsk(counting.findings, counting.routes), ...(counting.findings.some(waitsForQueries) ? { slow: true as const } : {}) } : undefined, people);
    const signedIn = proved.report ? accountsSaid(proved.accounts, proved.probe?.rows ?? []) : undefined;
    const where = proved.report ? seenLive(proved.report, proved.part.findings, shownAsOnMac(folder, located, proved.report, ctx.env)) : [];
    tell(proved.part.findings, (i) => where[i]?.where ?? [], out.copies.length);
    out.copies.push({ ...(signedIn ? { signedIn } : {}), ...(proved.accounts ? { accounts: proved.accounts } : {}), ...app, start: p.start, started: proved.report !== undefined, ms: Date.now() - began, ...(proved.part.unproved ? { why: proved.part.unproved } : {}), reports: mine.map((f) => f.at!), ...(proved.report !== undefined && p.invented?.length ? { invented: p.invented } : {}), ...(proved.report === undefined && p.startLog ? { log: p.startLog } : {}) });
    if (proved.probe) {
      const { scope, ...probe } = proved.probe;
      const { held } = probe;
      out.probes.push({ dir: p.app?.dir ?? '', ...probe, ...(proved.lacking ? { lacking: proved.lacking } : {}), elsewhere: (file) => otherApp({ file }, scope), copy: out.copies.length - 1 });
      if (counting?.findings.length) {
        counts.push({ ...(proved.count ? { counted: proved.count } : { why: p.recipe?.services?.includes('postgres') ? 'the VM sent no counts back' : 'rows are counted only on a Postgres of its own, and the app was given none' }), held, copy: out.copies.length - 1, elsewhere: (file) => otherApp({ file }, scope) });
        const [shut, all] = proved.count ? [behindSignIn(proved.count), proved.count.routes.length] : [0, 0];
        if (shut) out.partial.push(`${app.app ? `${app.app}: ` : ''}${shut} of the ${all} routes asked with more rows turned Trimates away for want of a sign-in, so nothing was counted there`);
      }
    }
    if (proved.ask) out.ask.push(several ? `What command starts ${app.app}?` : 'What command starts your app?');
    if (p.said) out.said.push(p.said);
    out.said.push(...standInSaid(p));
    if (proved.part.partial) out.partial.push(`${app.app ? `${app.app}: ` : ''}${proved.part.partial}`);
    for (const t of p.app?.talksTo ?? []) if (provings.some((o) => o.app?.dir === t)) out.partial.push(`${appName(p.app!.dir)} calls ${appName(t)}, which was not running beside it`);
  }
  if (counting?.findings.length) {
    out.counted = counting.findings.map((f, at) => {
      const c = counts.find((x) => !x.elsewhere!(f.file));
      if (!c) return { at, state: 'not-tried', reason: counts.length ? counts[0]!.elsewhere!(f.file)! : (out.copies.find((x) => x.why)?.why ?? 'no copy of the app answered'), on: [] };
      const mine = counting.findings.filter((o) => !c.elsewhere!(o.file));
      const said = c.counted ? judgeCount(f, mine, c.counted) : { state: 'not-tried' as const, reason: c.why!, on: [] };
      const why = said.state === 'not-tried' ? undefined : c.held(f.rule, said.on, said.state === 'seen');
      return { at, copy: c.copy, ...(why ? { state: 'not-tried' as const, reason: byHand(said.state === 'seen', why), on: [] } : said) };
    });
  }
  return out;
}

// What the probe did about one kind of problem on one route, for a try the model asked for. The answer is read from
// what the probe had sent by itself: nothing is sent for a try, so nothing a model writes can become a request.
export type Answered = { state: 'seen'; is: Tried; copy?: number } | { state: 'not-seen'; copy?: number } | { state: 'not-tried'; reason: string; copy?: number };
export function probeSaid(copy: CopyProof, rule: string, route: string, file: string): Answered {
  const no = (reason: string, p?: ProbeRun): Answered => ({ state: 'not-tried', reason, ...(p?.copy === undefined ? {} : { copy: p.copy }) });
  if (!copy.probes.length) return no(copy.copies.find((c) => c.why)?.why ?? 'no copy of the app answered');
  const p = copy.probes.find((x) => !x.elsewhere?.(file));
  if (!p) return no(copy.probes[0]!.elsewhere!(file)!);
  const at = p.copy === undefined ? {} : { copy: p.copy };
  const rows = p.rows.filter((r) => r.rule === rule && r.route === route);
  // One route can be tried more than once: what any try saw comes first, then what could not be judged.
  const row = rows.find((r) => r.outcome === 'seen') ?? rows.find((r) => r.outcome !== 'not-seen') ?? rows[0];
  const why = p.held?.(rule, [route], row?.outcome === 'seen');
  if (row?.outcome === 'seen') {
    const is = copy.tried.find((t) => t.state === 'seen' && t.finding.rule === rule && (t.on.includes(route) || t.finding.routes?.includes(route) || t.finding.file === route) && t.copy === p.copy);
    if (!is) return no(why ? byHand(true, why) : 'the probe saw something there, and its report does not say what', p);
    // Seen, and left to a person by the probe itself: no answer either way.
    return is.finding.severity === 'info' ? no(`the probe leaves it to a person: ${is.finding.message}`, p) : { state: 'seen', is, ...at };
  }
  if (p.gap) return no(p.gap, p);
  if (!row) return no(`the probe did not run ${rule} on ${route}`, p);
  if (row.outcome !== 'not-seen') return no(row.reason ?? 'the probe could not tell', p);
  if (why) return no(byHand(false, why), p);
  return p.lacking ? no(`the app answered in the VM, but ${p.lacking}, so not seeing it there proves nothing`, p) : { state: 'not-seen', ...at };
}

// A finding only the running copy showed is on a route, and names no file.
export const onRoute = (f: Finding) => (posix.isAbsolute(f.file) || / \//.test(f.file) ? f.file : (f.routes?.[0] ?? f.file));
