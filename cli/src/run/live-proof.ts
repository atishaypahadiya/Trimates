import { answerSaid } from './answered.js';
import { type AppScope, appName } from './started-app.js';
import { shapeSecret } from '../inspectors/kerckhoffs.js';
import { readFinding } from '../inspectors/report.js';
import { type Finding, SEVERITIES, type Severity } from '../inspectors/types.js';
import { type Changes, type Checked, checkedOf, judgeControl, MAX_ENDPOINTS, type Plan, policyCheck, POLICY_RULES } from './control.js';
import type { Load, Use } from './page-loads.js';
import type { Production } from './production-headers.js';
import type { ProofState, ProvedFinding } from './types.js';

// Checks whose live probe needs no route and no signed-in caller: response headers on the app's own
// pages. Only these can be ruled out, and only for a finding on no route. Every other live check depends
// on which routes were probed and as whom, which the report does not say finding by finding.
export const ROUTE_FREE = new Set(['csp-missing', 'csp-unsafe', 'frame-ancestors', 'nosniff', 'referrer-policy', 'stack-headers']);
// Checks whose answer a dev server shapes on its own: headers, CORS, error pages, rate limits, dotfiles served
// from the project folder, cookies over plain http. One seen only live, on a dev server, says so.
const DEV_SHAPED = new Set([...ROUTE_FREE, 'cors-origin', 'error-detail', 'auth-rate-limit', 'limiter-spoofable-key', 'served-dotfiles', 'cookie-flags']);
// Kerckhoffs 0.7.1's LIVE_CHECKS (checks/live.js): the checks it can see on a running app at all.
export const LIVE = new Set(['served-dotfiles', 'object-ownership', 'unauthenticated-write', 'mass-assignment', 'client-derived-value', 'input-bounds', 'ssrf', 'csrf', ...ROUTE_FREE, 'cookie-flags', 'auth-rate-limit', 'limiter-spoofable-key', 'cors-origin', 'error-detail']);

// cut: the report names an endpoint that could not be read or kept, so routes is not every one.
// place: rule, file and line as the Mac's run writes them, to find the same finding by; finding is what is shown.
type Entry = { finding: Finding; place: Pick<Finding, 'rule' | 'file' | 'line'>; detection: string[]; routes: string[]; cut?: true };

// The report came out of a VM that ran someone else's code: its free text is cut short before any pattern runs on
// it, and loses what is not printable before it is hidden, so a secret split by an invisible character is whole
// again when the hiding sees it.
const MAX_TEXT = 4000;
const MAX_LIST = 50;
// Longer than any route Trimates sends a request to, so one past it is counted as cut and never handed to the hiding.
const MAX_ROUTE = 300;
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
  const routes = Array.isArray(eps) ? eps.slice(0, MAX_ENDPOINTS).flatMap((e) => (typeof record(e).method === 'string' && typeof record(e).route === 'string' && (record(e).route as string).length <= MAX_ROUTE ? [`${clean(record(e).method as string, text, 20)} ${clean(record(e).route as string, text)}`] : [])) : [];
  return { finding, place: { rule: text(read.rule.slice(0, MAX_TEXT)), file: text(read.file.slice(0, MAX_TEXT)), line: read.line }, detection, routes, ...((Array.isArray(eps) ? routes.length < eps.length : eps !== undefined) ? { cut: true as const } : {}) };
}

const onlyLive = (e: Entry) => e.detection.every((d) => d === 'live');
const samePlace = (a: Entry['place'], b: Finding) => a.rule === b.rule && a.file === b.file && a.line === b.line;
const oneOf = (a: Entry['place'], b: Finding) => samePlace(a, b) || !!b.places?.some((p) => samePlace(a, { ...b, ...p, line: p.line }));

// Kerckhoffs ran in the VM on the same commit, its static checks and its live probe together, and wrote one
// report: a static finding the probe confirmed carries detection "live", and what the probe saw on its own
// is a finding of its own. The findings are the static run's on this Mac, since the copy lacks the history
// and the .env files; each is looked up in that report by check and place.
// probed: each check and route the probe ran (Kerckhoffs 0.7.1), absent from an older Kerckhoffs.
type Probed = { check: string; route: string; outcome: 'seen' | 'not-seen' | 'skipped' | 'unclear'; reason?: string };
type Live = { entries: Entry[]; partial?: string; unread: number; requests: number; notes: string[]; probed?: Probed[]; lost: number };
const OUTCOMES = new Set(['seen', 'not-seen', 'skipped', 'unclear']);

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
  const probed = Array.isArray(live.probed)
    ? live.probed.slice(0, 5000).flatMap((v): Probed[] => {
        const p = record(v);
        if (typeof p.check !== 'string' || typeof p.method !== 'string' || typeof p.route !== 'string' || !OUTCOMES.has(p.outcome as string)) return [];
        return [{ check: clean(p.check, text, 60), route: `${clean(p.method, text, 10)} ${clean(p.route, text)}`, outcome: p.outcome as Probed['outcome'], ...(typeof p.reason === 'string' ? { reason: clean(p.reason, text, 200) } : {}) }];
      })
    : undefined;
  return {
    entries,
    unread,
    ...(probed ? { probed } : {}),
    lost: probed ? (live.probed as unknown[]).length - probed.length : 0,
    requests: typeof live.requests === 'number' ? live.requests : 0,
    notes: (strings(live.notes) ?? []).slice(0, MAX_LIST).map((n) => clean(n, text, 500)),
    ...(r.status === 'partial' || probeExit === 3 ? { partial: reason || 'not everything could be probed' } : {}),
  };
}

// Why the probe cannot vouch that it would have seen rule, or undefined when it can.
function gapOf(live: Live): string | undefined {
  if (live.partial) return `the live probe was partial: ${live.partial}`;
  if (live.unread) return `${live.unread} finding${live.unread === 1 ? '' : 's'} in the live report could not be read`;
  // Which check a lost line was of is not known, so none can be told to have seen nothing.
  if (live.lost) return `${live.lost} ${live.lost === 1 ? 'line' : 'lines'} of what the live probe ran could not be read`;
  return live.requests ? undefined : 'the live probe sent no request';
}

function gapFor(rule: string, live: Live): string | undefined {
  const gap = gapOf(live);
  if (gap) return gap;
  const skipped = live.notes.find((n) => n.includes(rule));
  return skipped ? `the live probe did not run it: ${skipped}` : undefined;
}

// Files a host applies to what it serves, which the app's own server in the VM never reads.
const HOST_FILE = /(?:^|\/)(?:_headers|vercel\.json|netlify\.toml|firebase\.json)$/;
// A header report that any one answer can refute: the header is sent nowhere, or this one is on every response.
const ON_EVERY_ANSWER = /\b(?:sets|send) no [\w-]+|\bon every response\b/;
const NO_POLICY = /\b(?:sets|send) no Content-Security-Policy\b/;
// Why the probe seeing nothing says nothing of this header report: it asked something else.
function unasked(h: Finding): string | undefined {
  const at = `${h.file}${h.line ? `:${h.line}` : ''}`;
  if (HOST_FILE.test(h.file)) return `${at} is read by the host, and the VM starts the app without it`;
  if (h.rule === 'csp-missing' && !NO_POLICY.test(h.message)) return 'the live probe sees only whether the pages it asked for have a policy, not what this report says of one';
  if (ROUTE_FREE.has(h.rule) && !ON_EVERY_ANSWER.test(h.message)) return `the live probe saw only the answers it asked for, and this report is of what ${at} sends, which may be on others`;
  return undefined;
}

// What the probe did for each check on each route. gap: why its not seeing something proves nothing anywhere.
export type ProbeRow = { rule: string; route: string; outcome: Probed['outcome']; reason?: string };
export function probeRows(reportJson: string, text: (s: string) => string, probeExit: number | null): { rows: ProbeRow[]; gap?: string } {
  const live = readLive(reportJson, probeExit, text);
  if ('error' in live) return { rows: [], gap: live.error };
  const gap = gapOf(live) ?? (live.probed ? undefined : 'the Kerckhoffs in the VM does not say which checks it ran');
  const rows = (live.probed ?? []).map(({ check, ...p }): ProbeRow => {
    const missed = p.outcome === 'not-seen' && !gap ? gapFor(check, live) : undefined;
    return { ...p, rule: check, ...(missed ? { outcome: 'skipped' as const, reason: missed } : {}) };
  });
  return { rows, ...(gap ? { gap } : {}) };
}

// Why the probe did not look for rule itself: a finding is ruled out only by a check that ran, on every route it
// was tried on, and saw nothing.
function notRun(rule: string, live: Live): string | undefined {
  if (!live.probed) return 'the Kerckhoffs in the VM does not say which checks it ran';
  const tried = live.probed.filter((p) => p.check === rule);
  if (!tried.length) return `the live probe did not run ${rule}`;
  const unsure = tried.find((p) => p.outcome !== 'not-seen');
  return unsure && `the live probe did not judge ${rule} on ${unsure.route}${unsure.reason ? `: ${unsure.reason}` : ''}`;
}

// Why a finding cannot be judged by what the started app sent: it is in another app, or which app was started is
// not known. A live finding is the started app's by being seen there.
function otherApp(h: Finding, scope: AppScope): string | undefined {
  const owner = scope.ownerOf(h.file);
  if (typeof scope.started !== 'string') return `Trimates can’t tell which app this run started (${scope.started.why}), so it can’t say whether ${appName(owner)} was running`;
  if (owner === scope.started) return undefined;
  if (scope.answered && scope.answered.kind !== 'server') return `what answered in this run was ${answerSaid(scope.answered)}, not ${appName(owner)}`;
  return `this run started ${appName(scope.started)}, not ${appName(owner)}`;
}

// Kerckhoffs' own words for a header that a web server's configuration in the project names. A header set in the app's
// code is another matter: the VM runs that code.
const SET_IN_FRONT = /This is not counted as a problem: (\S*(?:Caddyfile[^\s/]*|\.conf(?:\.template)?):\d+) sets one,/;

// A finding the probe saw only live, on a dev server: ruled out when the live site's own configuration sends the
// header on every route it was seen on and the static run found nothing missing there; otherwise said to be
// seen on the dev server, when that is all that showed it. A server that is not a dev server may be the live
// site itself, which reads no host's header file, so what it lacked stands.
function onlyLiveProof(e: Entry, host: Finding[], production: Production | undefined): ProofState {
  const by = (e.routes.length ? e.routes : ['GET /']).map((r) => production?.hostSends?.(e.finding.rule, r));
  if (by.every(Boolean) && !host.some((h) => h.rule === e.finding.rule)) return { state: 'not-reproducible', reason: `${by[0]}, where this app is deployed, sends this header itself` };
  if (!production?.dev) return { state: 'proved' };
  if (!host.some((h) => h.rule === e.finding.rule)) {
    const at = (e.routes.length ? e.routes : ['GET /']).map((r) => production.sends(e.finding.rule, r));
    if (at.every(Boolean)) return { state: 'not-reproducible', reason: `your live site already sends this (${at[0]}); only the dev server doesn't` };
  }
  return DEV_SHAPED.has(e.finding.rule) ? { state: 'proved', dev: true } : { state: 'proved' };
}

// A finding Kerckhoffs left to a person is a problem once the running app shows it, at the severity it was seen at.
export function noLongerInDoubt<F extends Finding>(f: F, seenAt: Severity): Omit<F, 'look'> {
  if (f.look !== 'by-hand') return f;
  const { look: _, ...rest } = f;
  return { ...rest, severity: seenAt, message: f.message.replace(/^Check by hand: /, '').replace(/ This is not counted as a problem: [^]*$/, '') };
}

export function proveLive(reportJson: string, probeExit: number | null, host: Finding[], text: (s: string) => string, scope: AppScope, production?: Production): { findings: ProvedFinding[]; partial?: string } | { error: string } {
  const read = readLive(reportJson, probeExit, text);
  if ('error' in read) return read;
  const { entries, partial, unread } = read;

  // The live findings that confirm a static one are that finding, seen live: they are not counted again.
  const confirming = new Set<Entry>();
  const seenOf = new Map<Finding, string[]>();
  const levelOf = new Map<Finding, Severity>();
  const proofOf = (h: Finding): ProofState => {
    // Of a fault in many places, the one the probe saw in the app it asked speaks for them.
    const owns = entries.filter((e) => !onlyLive(e) && oneOf(e.place, h));
    const own = owns.find((e) => e.detection.includes('live') && !otherApp({ ...h, file: e.place.file }, scope)) ?? owns.find((e) => samePlace(e.place, h)) ?? owns[0];
    const elsewhere = otherApp(own ? { ...h, file: own.place.file } : h, scope);
    if (elsewhere) return { state: 'couldnt-test', reason: elsewhere };
    if (!own) return { state: 'couldnt-test', reason: 'the copy in the VM has no git history or .env files, and Kerckhoffs did not find it there' };
    if (own.detection.includes('live')) {
      levelOf.set(h, own.finding.severity);
      return { state: 'proved' };
    }
    const live = entries.filter((e) => onlyLive(e) && e.finding.rule === h.rule);
    if (!own.routes.length && live.length) {
      // Seen live or not, it is one finding: what keeps this one from being proved holds for them too.
      const same = () => live.forEach((e) => confirming.add(e));
      const front = SET_IN_FRONT.exec(h.message)?.[1];
      if (front) return same(), { state: 'couldnt-test', reason: `${front} may set this header in front of the app, and the VM starts the app alone` };
      const at = live.flatMap((e) => (e.routes.length ? e.routes : ['GET /'])).map((r) => production?.sends(h.rule, r));
      if (at.every(Boolean)) return same(), { state: 'couldnt-test', reason: `your live site sends this header by ${at[0]}, which the server in the VM doesn't apply` };
      same();
      seenOf.set(h, [...new Set(live.flatMap((e) => e.routes))]);
      levelOf.set(h, live.map((e) => e.finding.severity).sort((x, y) => SEVERITIES.indexOf(x) - SEVERITIES.indexOf(y))[0]!);
      return { state: 'proved' };
    }
    if (own.routes.length) return { state: 'couldnt-test', reason: `it is on ${own.routes[0]}, and Kerckhoffs' live report does not say that route was probed without gaps` };
    if (!LIVE.has(h.rule)) return { state: 'couldnt-test', reason: `Kerckhoffs has no live probe for ${h.rule}` };
    if (!ROUTE_FREE.has(h.rule)) return { state: 'couldnt-test', reason: `Kerckhoffs has no live probe for ${h.rule} that needs no route or signed-in caller` };
    // Not seen in this app says nothing of a place in another.
    const beyond = (h.places ?? []).flatMap((p) => otherApp({ ...h, file: p.file }, scope) ?? [])[0];
    const gap = beyond ?? gapFor(h.rule, read) ?? notRun(h.rule, read) ?? unasked(h);
    return gap ? { state: 'couldnt-test', reason: gap } : { state: 'not-reproducible' };
  };

  const fromHost = host.map((h): ProvedFinding => {
    const proof = proofOf(h);
    const seen = seenOf.get(h);
    return { ...(proof.state === 'proved' ? noLongerInDoubt(h, levelOf.get(h)!) : h), inspector: 'kerckhoffs', proof, ...(seen?.length ? { seen } : {}) };
  });
  const findings: ProvedFinding[] = [
    ...fromHost,
    ...entries.filter((e) => onlyLive(e) && LIVE.has(e.finding.rule) && !confirming.has(e)).map((e) => ({ ...e.finding, inspector: 'kerckhoffs' as const, proof: onlyLiveProof(e, host, production) })),
  ];
  const said = [...(partial ? [partial] : []), ...(unread ? [`${unread} finding${unread === 1 ? '' : 's'} in the live report could not be read`] : [])];
  return { findings, ...(said.length ? { partial: said.join('; ') } : {}) };
}

// Broken: the probe no longer sees it, but a route it touched no longer answers as it did; the reason is
// Trimates' own words. Fixed carries what was checked.
export type Reproof = { state: 'fixed'; checked: Checked } | { state: 'still'; reason: string } | { state: 'unsure'; reason: string } | { state: 'broken'; reason: string };

// Where the report that proved each finding saw it live: its routes, [] when it was proved by a finding of
// the same check on no route, or undefined when the report does not say, or not all of them.
function provedAt(was: Live, t: Finding): string[] | undefined {
  const seenLive = (e: Entry) => e.detection.includes('live');
  const owns = was.entries.filter((e) => !onlyLive(e) && oneOf(e.place, t));
  const own = owns.find((e) => samePlace(e.place, t)) ?? owns[0];
  const alone = was.entries.find((e) => onlyLive(e) && e.place.rule === t.rule && e.place.file === t.file);
  // A static finding the probe proved by seeing its check live elsewhere is on the routes it saw it on.
  const sameCheck = was.entries.filter((e) => onlyLive(e) && e.place.rule === t.rule);
  const from = owns.some(seenLive) ? owns.filter(seenLive) : own && sameCheck.length ? sameCheck : alone ? [alone] : [];
  return !from.length || from.some((e) => e.cut) ? undefined : [...new Set(from.flatMap((e) => e.routes))];
}

export function routesProved(before: string, targets: Finding[], text: (s: string) => string): (string[] | undefined)[] {
  const was = readLive(before, 0, text);
  return 'error' in was ? targets.map(() => undefined) : targets.map((t) => provedAt(was, t));
}

// All a reproof needs of the report that proved a finding: where it was proved, and every route its check was
// seen on. A run keeps this in its record instead of the report, so a continued run reproves without the VM's text.
export type SeenLive = { where?: string[]; seen: string[] };
const seenOn = (was: Live, rule: string) => [...new Set(was.entries.filter((e) => e.detection.includes('live') && e.place.rule === rule).flatMap((e) => e.routes))];

export function seenLive(before: string, targets: Finding[], text: (s: string) => string): (SeenLive | undefined)[] {
  const was = readLive(before, 0, text);
  if ('error' in was) return targets.map(() => undefined);
  return targets.map((t) => {
    const where = provedAt(was, t);
    return { ...(where ? { where } : {}), seen: seenOn(was, t.rule) };
  });
}

// Each finding proved before a fix, tried again on the fixed copy: still seen live where it was seen before;
// broken when a route it owns no longer answers an ordinary request as it did; fixed only when the probe ran
// its check on each route it was on and saw nothing there, and its own routes' ordinary answers held; unsure
// otherwise, with why. Where it was seen comes from the report that proved it, so a finding the fix moved to
// another route is not taken for fixed. plans[i] says what checks targets[i]; with none, it is never fixed.
// Every other route is judged by the fix loop, for the whole round.
// before: the report that proved targets, or what a run's record kept of it, one for each target.
export function reproveLive(before: string | (SeenLive | undefined)[], after: string, afterExit: number | null, targets: Finding[], text: (s: string) => string, control?: { plans: (Plan | undefined)[]; changes: Changes | undefined; loads?: Load[]; uses?: Use[]; unread?: string[] }): Reproof[] | { error: string } {
  const was = typeof before === 'string' ? readLive(before, 0, text) : undefined;
  const kept = typeof before === 'string' ? [] : before;
  if (was && 'error' in was) return { error: `the report that proved them could not be read again: ${was.error}` };
  const now = readLive(after, afterExit, text);
  if ('error' in now) return now;
  const seenLive = (e: Entry) => e.detection.includes('live');
  return targets.map((t, i): Reproof => {
    const where = was ? provedAt(was, t) : kept[i]?.where;
    if (!where) return { state: 'unsure', reason: 'the report that proved it does not say every place the live probe saw it' };
    const still = now.entries.find((e) => seenLive(e) && e.place.rule === t.rule && (!where.length || e.routes.some((r) => where.includes(r))));
    if (still) return { state: 'still', reason: `the live probe still sees it${still.routes.length ? ` on ${still.routes[0]}` : ''}` };
    // A fix can move what it fixes: the same check seen on a route where the probe never saw it before.
    const before = new Set(was ? seenOn(was, t.rule) : (kept[i]?.seen ?? []));
    const moved = now.entries.find((e) => seenLive(e) && e.place.rule === t.rule && e.routes.some((r) => !before.has(r)));
    if (moved) return { state: 'still', reason: `the live probe now sees it on ${moved.routes.find((r) => !before.has(r))}, where it did not before` };
    const plan = control?.plans[i];
    if (!plan) return { state: 'unsure', reason: 'nothing recorded how its routes answered before the fix, so Trimates could not tell whether the app still works' };
    const judged = judgeControl(plan, control!.changes, control!.loads);
    if (judged) return judged;
    if (!now.probed) return { state: 'unsure', reason: 'the Kerckhoffs in the VM does not say which checks it ran on which routes, so not seeing it there proves nothing' };
    for (const r of plan.routes) {
      // One route can be tried more than once: what any try saw comes first.
      const tries = now.probed.filter((x) => x.check === t.rule && x.route === r);
      const p = tries.find((x) => x.outcome === 'seen') ?? tries.find((x) => x.outcome !== 'not-seen') ?? tries[0];
      if (!p) return { state: 'unsure', reason: `the live probe did not run ${t.rule} on ${r}` };
      if (p.outcome === 'seen') return { state: 'still', reason: `the live probe still sees it on ${r}` };
      if (p.outcome !== 'not-seen') return { state: 'unsure', reason: `the live probe did not judge ${t.rule} on ${r}${p.reason ? `: ${p.reason}` : ''}` };
    }
    const gap = gapFor(t.rule, now);
    if (gap) return { state: 'unsure', reason: gap };
    // Held, with what the person must still check: hosts the app ships that the new policy blocks, used in a way
    // Trimates could not tell, and, for a policy for the whole app, why not everything it ships was read.
    // Only a policy blocks loads, so the hosts go to the round's policy findings; to every finding only when the
    // round has none, since then something else changed the policy and that must still be said.
    const policy = POLICY_RULES.has(t.rule) || !targets.some((x) => POLICY_RULES.has(x.rule));
    // A policy fix written loosely enough to keep something working, as the VM's control read the policies
    // before and after: Kerckhoffs' csp-unsafe sees only inline script, never 'unsafe-eval'.
    const check = policy ? policyCheck(control!.changes, { ...(control!.loads ? { loads: control!.loads } : {}), ...(control!.uses ? { uses: control!.uses } : {}), ...(POLICY_RULES.has(t.rule) && control!.unread ? { unread: control!.unread } : {}) }) : undefined;
    return { state: 'fixed', checked: checkedOf(plan, control!.changes!, check) };
  });
}
