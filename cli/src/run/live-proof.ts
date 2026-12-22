import { shapeSecret } from '../inspectors/kerckhoffs.js';
import { readFinding } from '../inspectors/report.js';
import type { Finding } from '../inspectors/types.js';
import type { ProofState, ProvedFinding } from './types.js';

// Checks whose live probe needs no route and no signed-in caller: response headers on the app's own
// pages. Only these can be ruled out, and only for a finding on no route. Every other live check depends
// on which routes were probed and as whom, which the report does not say finding by finding.
const ROUTE_FREE = new Set(['csp-missing', 'csp-unsafe', 'frame-ancestors', 'nosniff', 'referrer-policy', 'stack-headers']);
// Kerckhoffs 0.7.0's LIVE_CHECKS (checks/live.js): the checks it can see on a running app at all.
export const LIVE = new Set(['served-dotfiles', 'object-ownership', 'unauthenticated-write', 'mass-assignment', 'client-derived-value', 'input-bounds', 'ssrf', 'csrf', ...ROUTE_FREE, 'cookie-flags', 'auth-rate-limit', 'limiter-spoofable-key', 'cors-origin', 'error-detail']);

// place: rule, file and line as the Mac's run writes them, to find the same finding by; finding is what is shown.
type Entry = { finding: Finding; place: Pick<Finding, 'rule' | 'file' | 'line'>; detection: string[]; routes: string[] };

// The report came out of a VM that ran someone else's code: its free text is cut short before any pattern runs on
// it, and loses what is not printable before it is hidden, so a secret split by an invisible character is whole
// again when the hiding sees it.
const MAX_TEXT = 4000;
const MAX_LIST = 50;
const printable = (s: string) => s.slice(0, MAX_TEXT).replace(/[^\x20-\x7e]/g, '');
const clean = (s: string, text: (s: string) => string, max = 300) => text(printable(s)).slice(0, max);
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined);
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

// text: how this Mac's run made each text of its findings fit to show, so one found in both compares equal.
function entryOf(v: unknown, text: (s: string) => string): Entry | undefined {
  const read = readFinding(v, shapeSecret);
  const finding = read && { ...read, rule: clean(read.rule, text, MAX_TEXT), file: clean(read.file, text, MAX_TEXT), message: clean(read.message, text, MAX_TEXT), ...(read.snippet ? { snippet: clean(read.snippet, text, MAX_TEXT) } : {}) };
  const detection = strings(record(v).detection);
  if (!finding || !detection?.length) return undefined;
  const eps = record(record(v).where).endpoints;
  const routes = Array.isArray(eps) ? eps.slice(0, MAX_LIST).flatMap((e) => (typeof record(e).method === 'string' && typeof record(e).route === 'string' ? [`${clean(record(e).method as string, text, 20)} ${clean(record(e).route as string, text)}`] : [])) : [];
  return { finding, place: { rule: text(read.rule.slice(0, MAX_TEXT)), file: text(read.file.slice(0, MAX_TEXT)), line: read.line }, detection, routes };
}

const onlyLive = (e: Entry) => e.detection.every((d) => d === 'live');
const samePlace = (a: Entry['place'], b: Finding) => a.rule === b.rule && a.file === b.file && a.line === b.line;

// Kerckhoffs ran in the VM on the same commit, its static checks and its live probe together, and wrote one
// report: a static finding the probe confirmed carries detection "live", and what the probe saw on its own
// is a finding of its own. The findings are the static run's on this Mac, since the copy lacks the history
// and the .env files; each is looked up in that report by check and place.
type Live = { entries: Entry[]; partial?: string; unread: number; requests: number; notes: string[] };

// One live report as Kerckhoffs in the VM wrote it, read as far as it can be relied on.
function readLive(reportJson: string, probeExit: number | null, text: (s: string) => string): Live | { error: string } {
  if (probeExit === null) return { error: 'Kerckhoffs did not run in the VM' };
  if (probeExit !== 0 && probeExit !== 1 && probeExit !== 2 && probeExit !== 3) return { error: `Kerckhoffs failed in the VM (exit ${probeExit})` };
  let r: Record<string, unknown>;
  try {
    r = record(JSON.parse(reportJson));
  } catch {
    return { error: 'the live report is not JSON' };
  }
  if (r.schema !== 'report/1' || !Array.isArray(r.findings)) return { error: 'the live report is not report/1' };
  const reason = typeof r.reason === 'string' ? clean(r.reason, text, 1000) : undefined;
  if (r.status === 'refused' || probeExit === 2) return { error: `Kerckhoffs refused the live probe: ${reason ?? 'no reason given'}` };
  if (r.status !== 'complete' && r.status !== 'partial') return { error: 'the live report has no status' };
  const live = record(record(r.kerckhoffs).live);
  if (!Object.keys(live).length) return { error: 'the live report says no probe was sent' };
  const entries: Entry[] = [];
  let unread = 0;
  for (const v of r.findings) {
    const e = entryOf(v, text);
    if (e) entries.push(e);
    else unread++;
  }
  return {
    entries,
    unread,
    requests: typeof live.requests === 'number' ? live.requests : 0,
    notes: (strings(live.notes) ?? []).slice(0, MAX_LIST).map((n) => clean(n, text, 500)),
    ...(r.status === 'partial' || probeExit === 3 ? { partial: reason ?? 'not everything could be probed' } : {}),
  };
}

// Why the probe cannot vouch that it would have seen rule, or undefined when it can.
function gapFor(rule: string, live: Live): string | undefined {
  if (live.partial) return `the live probe was partial: ${live.partial}`;
  if (live.unread) return `${live.unread} finding${live.unread === 1 ? '' : 's'} in the live report could not be read`;
  if (!live.requests) return 'the live probe sent no request';
  const skipped = live.notes.find((n) => n.includes(rule));
  return skipped ? `the live probe did not run it: ${skipped}` : undefined;
}

export function proveLive(reportJson: string, probeExit: number | null, host: Finding[], text: (s: string) => string): { findings: ProvedFinding[]; partial?: string } | { error: string } {
  const read = readLive(reportJson, probeExit, text);
  if ('error' in read) return read;
  const { entries, partial, unread } = read;

  const proofOf = (h: Finding): ProofState => {
    const own = entries.find((e) => !onlyLive(e) && samePlace(e.place, h));
    if (!own) return { state: 'couldnt-test', reason: 'the copy in the VM has no git history or .env files, and Kerckhoffs did not find it there' };
    if (own.detection.includes('live')) return { state: 'proved' };
    if (!own.routes.length && entries.some((e) => onlyLive(e) && e.finding.rule === h.rule)) return { state: 'proved' };
    if (own.routes.length) return { state: 'couldnt-test', reason: `it is on ${own.routes[0]}, and Kerckhoffs' live report does not say that route was probed without gaps` };
    if (!LIVE.has(h.rule)) return { state: 'couldnt-test', reason: `Kerckhoffs has no live probe for ${h.rule}` };
    if (!ROUTE_FREE.has(h.rule)) return { state: 'couldnt-test', reason: `Kerckhoffs has no live probe for ${h.rule} that needs no route or signed-in caller` };
    const gap = gapFor(h.rule, read);
    return gap ? { state: 'couldnt-test', reason: gap } : { state: 'not-reproducible' };
  };

  const findings: ProvedFinding[] = [
    ...host.map((h) => ({ ...h, inspector: 'kerckhoffs' as const, proof: proofOf(h) })),
    ...entries.filter((e) => onlyLive(e) && LIVE.has(e.finding.rule)).map((e) => ({ ...e.finding, inspector: 'kerckhoffs' as const, proof: { state: 'proved' as const } })),
  ];
  const said = [...(partial ? [partial] : []), ...(unread ? [`${unread} finding${unread === 1 ? '' : 's'} in the live report could not be read`] : [])];
  return { findings, ...(said.length ? { partial: said.join('; ') } : {}) };
}

export type Reproof = { state: 'fixed' } | { state: 'still'; reason: string } | { state: 'unsure'; reason: string };

// Each finding proved before a fix, tried again on the fixed copy: still seen live where it was seen before,
// not seen by a probe that ran that check without gaps (fixed), or neither, with why. Where it was seen comes
// from the report that proved it, so a finding the fix moved to another route is not taken for fixed.
export function reproveLive(before: string, after: string, afterExit: number | null, targets: Finding[], text: (s: string) => string): Reproof[] | { error: string } {
  const was = readLive(before, 0, text);
  if ('error' in was) return { error: `the report that proved them could not be read again: ${was.error}` };
  const now = readLive(after, afterExit, text);
  if ('error' in now) return now;
  const seenLive = (e: Entry) => e.detection.includes('live');
  return targets.map((t): Reproof => {
    const own = was.entries.find((e) => !onlyLive(e) && samePlace(e.place, t));
    const alone = was.entries.find((e) => onlyLive(e) && e.place.rule === t.rule && e.place.file === t.file);
    const where = own && seenLive(own) ? own.routes : own && was.entries.some((e) => onlyLive(e) && e.place.rule === t.rule) ? [] : alone ? alone.routes : undefined;
    if (!where) return { state: 'unsure', reason: 'the report that proved it does not say where the live probe saw it' };
    const still = now.entries.find((e) => seenLive(e) && e.place.rule === t.rule && (!where.length || e.routes.some((r) => where.includes(r))));
    if (still) return { state: 'still', reason: `the live probe still sees it${still.routes.length ? ` on ${still.routes[0]}` : ''}` };
    // A fix can move what it fixes: the same check seen on a route where the probe never saw it before.
    const before = new Set(was.entries.filter((e) => seenLive(e) && e.place.rule === t.rule).flatMap((e) => e.routes));
    const moved = now.entries.find((e) => seenLive(e) && e.place.rule === t.rule && e.routes.some((r) => !before.has(r)));
    if (moved) return { state: 'still', reason: `the live probe now sees it on ${moved.routes.find((r) => !before.has(r))}, where it did not before` };
    const gap = gapFor(t.rule, now);
    return gap ? { state: 'unsure', reason: gap } : { state: 'fixed' };
  });
}
