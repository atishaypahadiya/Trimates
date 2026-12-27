import { posix } from 'node:path';
import type { Finding, InspectorResult, Located } from '../inspectors/types.js';
import { partResult } from '../run/proof.js';
import { seenLive } from '../run/live-proof.js';
import { appName } from '../run/started-app.js';
import type { ProvedFinding, RunWorktree } from '../run/types.js';
import { type Proving, proveOnCopy, shareOut, shownAsOnMac } from '../tools/on-copy.js';
import type { ToolContext } from '../tools/types.js';

// What became of one report on the running copy. at: its place among the reports that were tried; without one, it is
// something only the running copy showed. on: the routes it was seen on.
export type Tried = { at?: number; finding: Finding; state: 'seen' | 'not-seen' | 'not-tried'; reason?: string; on: string[] };
// One copy of the app: how it was started, whether it answered, and how long it took from first to last.
export type CopyRun = { app?: string; start: string; started: boolean; ms: number; why?: string; reports: number[] };
export type CopyProof = { tried: Tried[]; copies: CopyRun[]; ask: string[]; said: string[]; partial: string[] };
export type Prove = (result: InspectorResult) => Promise<CopyProof>;

type Numbered = ProvedFinding & { at?: number };
const STATE = { proved: 'seen', 'not-reproducible': 'not-seen', 'couldnt-test': 'not-tried' } as const;

// Every report of Kerckhoffs tried on a copy of the app, each app in a VM of its own, one after another: what start_run
// does before any fix.
export async function proveAll(reports: Finding[], located: Located[], provings: Proving[], wt: RunWorktree, folder: string, rel: string, ctx: ToolContext): Promise<CopyProof> {
  const out: CopyProof = { tried: [], copies: [], ask: [], said: [], partial: [] };
  const read = partResult('kerckhoffs', { status: 'findings', counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, findings: reports, ms: 0, raw: [] });
  const findings: Numbered[] = read.findings.map((f, at) => ({ ...f, at }));
  if (!findings.length || !provings.length) return out;
  const tell = (list: Numbered[], on: (i: number) => string[] = () => []) =>
    list.forEach(({ at, inspector: _i, proof, seen, app: _a, fix: _f, ...finding }, i) => out.tried.push({ ...(at === undefined ? {} : { at }), finding, state: STATE[proof.state], ...('reason' in proof && proof.reason ? { reason: proof.reason } : 'dev' in proof ? { reason: 'on a dev server' } : {}), on: seen?.length ? seen : on(i) }));

  const several = provings.length > 1;
  const { groups, nowhere, order } = several ? shareOut(findings, provings, rel) : { groups: undefined, nowhere: [], order: provings };
  tell(nowhere);
  for (const p of order) {
    const mine: Numbered[] = groups?.get(p.app!.dir) ?? findings;
    const app = several ? { app: appName(p.app!.dir) } : {};
    if (ctx.signal.aborted) {
      tell(mine.map((f) => ({ ...f, proof: { state: 'couldnt-test', reason: 'the check was stopped first' } })));
      continue;
    }
    const began = Date.now();
    const proved = await proveOnCopy({ ...read, findings: mine }, located, p, wt, folder, rel, ctx);
    const where = proved.report ? seenLive(proved.report, proved.part.findings, shownAsOnMac(folder, located, proved.report, ctx.env)) : [];
    tell(proved.part.findings, (i) => where[i]?.where ?? []);
    out.copies.push({ ...app, start: p.start, started: proved.report !== undefined, ms: Date.now() - began, ...(proved.part.unproved ? { why: proved.part.unproved } : {}), reports: mine.map((f) => f.at!) });
    if (proved.ask) out.ask.push(several ? `What command starts ${app.app}?` : 'What command starts your app?');
    if (p.said) out.said.push(p.said);
    if (proved.part.partial) out.partial.push(`${app.app ? `${app.app}: ` : ''}${proved.part.partial}`);
    for (const t of p.app?.talksTo ?? []) if (provings.some((o) => o.app?.dir === t)) out.partial.push(`${appName(p.app!.dir)} calls ${appName(t)}, which was not running beside it`);
  }
  return out;
}

// A finding only the running copy showed is on a route, and names no file.
export const onRoute = (f: Finding) => (posix.isAbsolute(f.file) || / \//.test(f.file) ? f.file : (f.routes?.[0] ?? f.file));
