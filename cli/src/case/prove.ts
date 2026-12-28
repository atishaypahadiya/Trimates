import { posix } from 'node:path';
import type { Finding, InspectorResult, Located } from '../inspectors/types.js';
import { partResult } from '../run/proof.js';
import { otherApp, type ProbeRow, seenLive } from '../run/live-proof.js';
import { appName } from '../run/started-app.js';
import type { ProvedFinding, RunWorktree } from '../run/types.js';
import { type Proving, proveOnCopy, shareOut, shownAsOnMac } from '../tools/on-copy.js';
import type { ToolContext } from '../tools/types.js';

// What became of one report on the running copy. at: its place among the reports that were tried; without one, it is
// something only the running copy showed. on: the routes it was seen on. copy: which copy it was tried on.
export type Tried = { at?: number; copy?: number; finding: Finding; state: 'seen' | 'not-seen' | 'not-tried'; reason?: string; on: string[] };
// One copy of the app: how it was started, whether it answered, and how long it took from first to last.
export type CopyRun = { app?: string; start: string; started: boolean; ms: number; why?: string; reports: number[] };
// What the probe did on one copy. gap, lacking: why its not seeing something there proves nothing. elsewhere: why a
// file is not of the app that was started. copy: its place among the copies.
export type ProbeRun = { dir: string; rows: ProbeRow[]; gap?: string; lacking?: string; elsewhere?: (file: string) => string | undefined; copy?: number };
export type CopyProof = { tried: Tried[]; copies: CopyRun[]; ask: string[]; said: string[]; partial: string[]; probes: ProbeRun[] };
// about: with no report to try, the file of the problem the model asked about, which says which app to start.
export type Prove = (result: InspectorResult, about?: string) => Promise<CopyProof>;

type Numbered = ProvedFinding & { at?: number };
const STATE = { proved: 'seen', 'not-reproducible': 'not-seen', 'couldnt-test': 'not-tried' } as const;

// Every report of Kerckhoffs tried on a copy of the app, each app in a VM of its own, one after another: what start_run
// does before any fix.
export async function proveAll(reports: Finding[], located: Located[], provings: Proving[], wt: RunWorktree, folder: string, rel: string, ctx: ToolContext, about?: string): Promise<CopyProof> {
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
  for (const p of order) {
    const mine: Numbered[] = groups ? (groups.get(p.app!.dir) ?? []) : findings;
    const app = several ? { app: appName(p.app!.dir) } : {};
    if (ctx.signal.aborted) {
      tell(mine.map((f) => ({ ...f, proof: { state: 'couldnt-test', reason: 'the check was stopped first' } })));
      continue;
    }
    const began = Date.now();
    const proved = await proveOnCopy({ ...read, findings: mine }, located, p, wt, folder, rel, ctx);
    const where = proved.report ? seenLive(proved.report, proved.part.findings, shownAsOnMac(folder, located, proved.report, ctx.env)) : [];
    tell(proved.part.findings, (i) => where[i]?.where ?? [], out.copies.length);
    out.copies.push({ ...app, start: p.start, started: proved.report !== undefined, ms: Date.now() - began, ...(proved.part.unproved ? { why: proved.part.unproved } : {}), reports: mine.map((f) => f.at!) });
    if (proved.probe) {
      const { scope, ...probe } = proved.probe;
      out.probes.push({ dir: p.app?.dir ?? '', ...probe, ...(proved.lacking ? { lacking: proved.lacking } : {}), elsewhere: (file) => otherApp({ file }, scope), copy: out.copies.length - 1 });
    }
    if (proved.ask) out.ask.push(several ? `What command starts ${app.app}?` : 'What command starts your app?');
    if (p.said) out.said.push(p.said);
    if (proved.part.partial) out.partial.push(`${app.app ? `${app.app}: ` : ''}${proved.part.partial}`);
    for (const t of p.app?.talksTo ?? []) if (provings.some((o) => o.app?.dir === t)) out.partial.push(`${appName(p.app!.dir)} calls ${appName(t)}, which was not running beside it`);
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
  if (row?.outcome === 'seen') {
    const is = copy.tried.find((t) => t.state === 'seen' && t.finding.rule === rule && (t.on.includes(route) || t.finding.routes?.includes(route) || t.finding.file === route) && t.copy === p.copy);
    if (!is) return no('the probe saw something there, and its report does not say what', p);
    // Seen, and left to a person by the probe itself: no answer either way.
    return is.finding.severity === 'info' ? no(`the probe leaves it to a person: ${is.finding.message}`, p) : { state: 'seen', is, ...at };
  }
  if (p.gap) return no(p.gap, p);
  if (!row) return no(`the probe did not run ${rule} on ${route}`, p);
  if (row.outcome !== 'not-seen') return no(row.reason ?? 'the probe could not tell', p);
  return p.lacking ? no(`the app answered in the VM, but ${p.lacking}, so not seeing it there proves nothing`, p) : { state: 'not-seen', ...at };
}

// A finding only the running copy showed is on a route, and names no file.
export const onRoute = (f: Finding) => (posix.isAbsolute(f.file) || / \//.test(f.file) ? f.file : (f.routes?.[0] ?? f.file));
