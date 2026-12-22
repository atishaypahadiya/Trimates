import { shapeSecret } from '../inspectors/kerckhoffs.js';
import { readFinding } from '../inspectors/report.js';
import { reportText } from '../inspectors/runner.js';
import type { Finding } from '../inspectors/types.js';
import type { ProofState, ProvedFinding } from './types.js';

// Checks whose live probe needs no route and no signed-in caller: response headers on the app's own
// pages. Only these can be ruled out, and only for a finding on no route. Every other live check depends
// on which routes were probed and as whom, which the report does not say finding by finding.
const ROUTE_FREE = new Set(['csp-missing', 'csp-unsafe', 'frame-ancestors', 'nosniff', 'referrer-policy', 'stack-headers']);
// Kerckhoffs 0.7.0's LIVE_CHECKS (checks/live.js): the checks it can see on a running app at all.
export const LIVE = new Set(['served-dotfiles', 'object-ownership', 'unauthenticated-write', 'mass-assignment', 'client-derived-value', 'input-bounds', 'ssrf', 'csrf', ...ROUTE_FREE, 'cookie-flags', 'auth-rate-limit', 'limiter-spoofable-key', 'cors-origin', 'error-detail']);

type Entry = { finding: Finding; detection: string[]; routes: string[] };

// The report came out of a VM that ran someone else's code: its free text is cleaned before it is shown or said.
const clean = (s: string, max = 300) => s.replace(/[^\x20-\x7e]/g, '').slice(0, max);
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined);
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

// Each text of a finding as the static run's were made on this Mac, so one found in both compares equal.
function entryOf(v: unknown, env: NodeJS.ProcessEnv): Entry | undefined {
  const read = readFinding(v, shapeSecret);
  const text = (s: string) => reportText(s, env);
  const finding = read && { ...read, rule: text(read.rule), file: text(read.file), message: text(read.message), ...(read.snippet ? { snippet: text(read.snippet) } : {}) };
  const detection = strings(record(v).detection);
  if (!finding || !detection?.length) return undefined;
  const eps = record(record(v).where).endpoints;
  const routes = Array.isArray(eps) ? eps.flatMap((e) => (typeof record(e).method === 'string' && typeof record(e).route === 'string' ? [`${clean(record(e).method as string, 20)} ${clean(record(e).route as string)}`] : [])) : [];
  return { finding, detection, routes };
}

const onlyLive = (e: Entry) => e.detection.every((d) => d === 'live');
const samePlace = (a: Finding, b: Finding) => a.rule === b.rule && a.file === b.file && a.line === b.line;

// Kerckhoffs ran in the VM on the same commit, its static checks and its live probe together, and wrote one
// report: a static finding the probe confirmed carries detection "live", and what the probe saw on its own
// is a finding of its own. The findings are the static run's on this Mac, since the copy lacks the history
// and the .env files; each is looked up in that report by check and place.
export function proveLive(reportJson: string, probeExit: number | null, host: Finding[], env: NodeJS.ProcessEnv): { findings: ProvedFinding[]; partial?: string } | { error: string } {
  if (probeExit === null) return { error: 'Kerckhoffs did not run in the VM' };
  if (probeExit !== 0 && probeExit !== 1 && probeExit !== 2 && probeExit !== 3) return { error: `Kerckhoffs failed in the VM (exit ${probeExit})` };
  let r: Record<string, unknown>;
  try {
    r = record(JSON.parse(reportJson));
  } catch {
    return { error: 'the live report is not JSON' };
  }
  if (r.schema !== 'report/1' || !Array.isArray(r.findings)) return { error: 'the live report is not report/1' };
  const reason = typeof r.reason === 'string' ? clean(r.reason, 1000) : undefined;
  if (r.status === 'refused' || probeExit === 2) return { error: `Kerckhoffs refused the live probe: ${reason ?? 'no reason given'}` };
  if (r.status !== 'complete' && r.status !== 'partial') return { error: 'the live report has no status' };
  const live = record(record(r.kerckhoffs).live);
  if (!Object.keys(live).length) return { error: 'the live report says no probe was sent' };
  const requests = typeof live.requests === 'number' ? live.requests : 0;
  const notes = (strings(live.notes) ?? []).map((n) => clean(n, 500));

  const entries: Entry[] = [];
  let unread = 0;
  for (const v of r.findings) {
    const e = entryOf(v, env);
    if (e) entries.push(e);
    else unread++;
  }
  const partial = r.status === 'partial' || probeExit === 3 ? (reason ?? 'not everything could be probed') : undefined;

  const proofOf = (h: Finding): ProofState => {
    const own = entries.find((e) => !onlyLive(e) && samePlace(e.finding, h));
    if (!own) return { state: 'couldnt-test', reason: 'the copy in the VM has no git history or .env files, and Kerckhoffs did not find it there' };
    if (own.detection.includes('live')) return { state: 'proved' };
    if (!own.routes.length && entries.some((e) => onlyLive(e) && e.finding.rule === h.rule)) return { state: 'proved' };
    if (own.routes.length) return { state: 'couldnt-test', reason: `it is on ${own.routes[0]}, and Kerckhoffs' live report does not say that route was probed without gaps` };
    if (!LIVE.has(h.rule)) return { state: 'couldnt-test', reason: `Kerckhoffs has no live probe for ${h.rule}` };
    if (!ROUTE_FREE.has(h.rule)) return { state: 'couldnt-test', reason: `Kerckhoffs has no live probe for ${h.rule} that needs no route or signed-in caller` };
    if (partial) return { state: 'couldnt-test', reason: `the live probe was partial: ${partial}` };
    if (!requests) return { state: 'couldnt-test', reason: 'the live probe sent no request' };
    const skipped = notes.find((n) => n.includes(h.rule));
    if (skipped) return { state: 'couldnt-test', reason: `the live probe did not run it: ${skipped}` };
    return { state: 'not-reproducible' };
  };

  const findings: ProvedFinding[] = [
    ...host.map((h) => ({ ...h, inspector: 'kerckhoffs' as const, proof: proofOf(h) })),
    ...entries.filter((e) => onlyLive(e) && LIVE.has(e.finding.rule)).map((e) => ({ ...e.finding, inspector: 'kerckhoffs' as const, proof: { state: 'proved' as const } })),
  ];
  const said = [...(partial ? [partial] : []), ...(unread ? [`${unread} finding${unread === 1 ? '' : 's'} in the live report could not be read`] : [])];
  return { findings, ...(said.length ? { partial: said.join('; ') } : {}) };
}
