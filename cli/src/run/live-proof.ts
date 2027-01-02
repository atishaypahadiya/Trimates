import { answerSaid } from './answered.js';
import { type AppScope, appName } from './started-app.js';
import { shapeSecret } from '../inspectors/kerckhoffs.js';
import { readFinding } from '../inspectors/report.js';
import { type Finding, SEVERITIES, type Severity } from '../inspectors/types.js';
import { type Beside, type Changes, type Checked, checkedOf, judgeControl, MAX_ENDPOINTS, type Plan, policyCheck, POLICY_RULES } from './control.js';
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
export const LIVE = new Set(['served-dotfiles', 'object-ownership', 'unauthenticated-write', 'mass-assignment', 'client-derived-value', 'input-bounds', 'ssrf', 'csrf', ...ROUTE_FREE, 'cookie-flags', 'auth-rate-limit', 'limiter-spoofable-key', 'cors-origin', 'error-detail', 'unsafe-url-scheme', 'redirect-filter']);

// cut: the report names an endpoint that could not be read or kept, so routes is not every one.
// place: rule, file and line as the Mac's run writes them, to find the same finding by; finding is what is shown.
type Entry = { finding: Finding; place: Pick<Finding, 'rule' | 'file' | 'line'>; detection: string[]; routes: string[]; cut?: true; several?: true };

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

const MORE_PLACES = / The same is so at \d+ more places?: /;

// text: how this Mac's run made each text of its findings fit to show, so one found in both compares equal.
function entryOf(v: unknown, text: (s: string) => string): Entry | undefined {
  const read = readFinding(v, shapeSecret);
  const finding = read && { ...read, rule: clean(read.rule, text, MAX_TEXT), file: clean(read.file, text, MAX_TEXT), message: clean(read.message, text, MAX_TEXT), ...(read.snippet ? { snippet: clean(read.snippet, text, MAX_TEXT) } : {}) };
  const detection = strings(record(v).detection);
  if (!finding || !detection?.length) return undefined;
  const { endpoints: eps, locations: at } = record(record(v).where);
  const routes = Array.isArray(eps) ? eps.slice(0, MAX_ENDPOINTS).flatMap((e) => (typeof record(e).method === 'string' && typeof record(e).route === 'string' && (record(e).route as string).length <= MAX_ROUTE ? [`${clean(record(e).method as string, text, 20)} ${clean(record(e).route as string, text)}`] : [])) : [];
  return { finding, place: { rule: text(read.rule.slice(0, MAX_TEXT)), file: text(read.file.slice(0, MAX_TEXT)), line: read.line }, detection, routes, ...((Array.isArray(eps) ? routes.length < eps.length : eps !== undefined) ? { cut: true as const } : {}), ...(Array.isArray(at) && at.length > 1 || MORE_PLACES.test(read.message) ? { several: true as const } : {}) };
}

// What the probe did from the app's own machine, asked again from another address of the VM. A finding without this was
// seen from both, or needs no second asking.
const BESIDE = {
  own: "on the copy this worked only from the app's own machine, and from another address it did nothing",
  last: 'on the copy the app listens only on its own machine and takes the last address in the header, which a proxy there adds, so what a caller wrote in front of it did nothing',
  unknown: "on the copy this worked from the app's own machine, and Trimates can't tell whether it works for any caller",
};
export const besideOf = (v: unknown): keyof typeof BESIDE | undefined => {
  const b = record(record(record(v).kerckhoffs).live).beside;
  return b === undefined ? undefined : b === 'own' || b === 'last' ? b : 'unknown';
};

const onlyLive = (e: Entry) => e.detection.every((d) => d === 'live');
const samePlace = (a: Entry['place'], b: Finding) => a.rule === b.rule && a.file === b.file && a.line === b.line;

// Kerckhoffs ran in the VM on the same commit, its static checks and its live probe together, and wrote one
// report: a static finding the probe confirmed carries detection "live", and what the probe saw on its own
// is a finding of its own. The findings are the static run's on this Mac, since the copy lacks the history
// and the .env files; each is looked up in that report by check and place.
// probed: each check and route the probe ran (Kerckhoffs 0.7.1), absent from an older Kerckhoffs.
type Probed = { check: string; route: string; at?: string; answered?: number; noToken?: true; outcome: 'seen' | 'not-seen' | 'skipped' | 'unclear'; reason?: string };
type Live = { entries: Entry[]; near: { finding: Finding; from: keyof typeof BESIDE }[]; partial?: string; unread: number; requests: number; notes: string[]; unjoined?: string; probed?: Probed[]; lost: number; left?: Set<string> };
const OUTCOMES = new Set(['seen', 'not-seen', 'skipped', 'unclear']);

// One live report as Kerckhoffs in the VM wrote it, read as far as it can be relied on.
function readLive(reportJson: string, probeExit: number | null, text: (s: string) => string): Live | { error: string } {
  if (probeExit === null) return { error: 'the security check (Kerckhoffs) did not run in the VM' };
  if (probeExit !== 0 && probeExit !== 1 && probeExit !== 2 && probeExit !== 3) return { error: `the security check (Kerckhoffs) failed in the VM (exit ${probeExit})` };
  let r: Record<string, unknown>;
  try {
    r = record(JSON.parse(reportJson));
  } catch {
    return { error: 'the live report is not JSON' };
  }
  if (r.schema !== 'report/1' || !Array.isArray(r.findings)) return { error: 'the live report is not report/1' };
  const reason = typeof r.reason === 'string' ? clean(r.reason, text, 1000) : undefined;
  if (r.status === 'refused' || probeExit === 2) return { error: `the security check (Kerckhoffs) refused the live probe: ${reason ?? 'no reason given'}` };
  if (r.status !== 'complete' && r.status !== 'partial') return { error: 'the live report has no status' };
  const live = record(record(r.kerckhoffs).live);
  if (!Object.keys(live).length) return { error: 'the live report says no probe was sent' };
  const entries: Entry[] = [];
  // Kept out of what was seen, so that it proves no other report and counts for no fix.
  const near: Live['near'] = [];
  let unread = 0;
  for (const v of r.findings) {
    const e = entryOf(v, text);
    const from = besideOf(v);
    if (e && from) near.push({ finding: e.finding, from });
    else if (e) entries.push(e);
    else unread++;
  }
  const probed = Array.isArray(live.probed)
    ? live.probed.slice(0, 5000).flatMap((v): Probed[] => {
        const p = record(v);
        if (typeof p.check !== 'string' || typeof p.method !== 'string' || typeof p.route !== 'string' || !OUTCOMES.has(p.outcome as string)) return [];
        return [{ check: clean(p.check, text, 60), route: `${clean(p.method, text, 10)} ${clean(p.route, text)}`, outcome: p.outcome as Probed['outcome'], ...(typeof p.answered === 'number' ? { answered: p.answered } : {}), ...(p.lacked === 'form-token' ? { noToken: true as const } : {}), ...(typeof p.at === 'string' ? { at: clean(p.at, text) } : {}), ...(typeof p.reason === 'string' ? { reason: clean(p.reason, text, 400) } : {}) }];
      })
    : undefined;
  return {
    entries,
    near,
    unread,
    ...(probed ? { probed } : {}),
    lost: probed ? (live.probed as unknown[]).length - probed.length : 0,
    requests: typeof live.requests === 'number' ? live.requests : 0,
    ...(typeof live.unjoined === 'string' ? { unjoined: live.unjoined === 'commit' ? 'Git could not list the files of the commit' : 'the security check of this Mac did not say where its findings are' } : {}),
    notes: (strings(live.notes) ?? []).slice(0, MAX_LIST).map((n) => clean(n, text, 500)),
    ...(r.status === 'partial' || probeExit === 3 ? { partial: reason || 'not everything could be probed', ...leftOf(r, text) } : {}),
  };
}

// The routes a report is partial for, when it says that they are all it lacks; without a list that can be relied on, it
// is partial for everything.
function leftOf(r: Record<string, unknown>, text: (s: string) => string): { left?: Set<string> } {
  const { only, routes } = record(record(r.kerckhoffs).left);
  if (only !== true || !Array.isArray(routes) || !routes.length || routes.length > 5000) return {};
  const names = routes.map((v) => record(v)).map(({ method, path }) => (typeof method === 'string' && /^[A-Z]{1,10}$/.test(method) && typeof path === 'string' && path.startsWith('/') && path.length <= MAX_ROUTE ? `${method} ${clean(path, text)}` : ''));
  return names.every(Boolean) ? { left: new Set(names) } : {};
}
const isLeft = (live: Live, route: string) => live.left !== undefined && (live.left.has(route) || live.left.has(`ALL ${route.slice(route.indexOf(' ') + 1)}`));

// Why the probe cannot vouch that it would have seen rule, or undefined when it can. on: the routes it is asked of; for
// none, a route left unread could be where it is.
function gapOf(live: Live, on: string[] = []): string | undefined {
  const left = on.find((r) => isLeft(live, r));
  if (left) return `there was no time or memory left for ${left}`;
  if (live.partial && !(live.left && on.length)) return `the live probe was partial: ${live.partial}`;
  if (live.unread) return `${live.unread} finding${live.unread === 1 ? '' : 's'} in the live report could not be read`;
  // Which check a lost line was of is not known, so none can be told to have seen nothing.
  if (live.lost) return `${live.lost} ${live.lost === 1 ? 'line' : 'lines'} of what the live probe ran could not be read`;
  return live.requests ? undefined : 'the live probe sent no request';
}

function gapFor(rule: string, live: Live, on: string[] = []): string | undefined {
  const gap = gapOf(live, on);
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
  // What was left is told route by route below.
  const gap = gapOf(live.left ? { ...live, partial: undefined } : live) ?? (live.probed ? undefined : 'the live report does not say which checks ran');
  const rows = (live.probed ?? []).map(({ check, ...p }): ProbeRow => {
    const missed = p.outcome === 'not-seen' && !gap ? gapFor(check, live, [p.route]) : undefined;
    return { ...p, rule: check, ...(missed ? { outcome: 'skipped' as const, reason: missed } : {}) };
  });
  return { rows, ...(gap ? { gap } : {}) };
}

// How a stranger fared at the routes that write: told whether or not any of them has a report, since a route that
// turns everybody away has none. writes: what was sent in the copy beside the probe.
export type Strangers = { tried: number; refused: number; open: number; noToken?: number; same403?: true };
type Sent = { seen: { route: string; as: string }[]; sent: { route: string; as?: string; refused?: true }[] };
export function strangersAt(reportJson: string, probeExit: number | null, writes?: Sent): Strangers | undefined {
  const live = readLive(reportJson, probeExit, (s) => s);
  if ('error' in live || live.unread || live.lost) return undefined;
  type How = 'refused' | 'open' | 'token' | 'unclear';
  const at = new Map<string, How>();
  const put = (route: string, how: How) => { const had = at.get(route); at.set(route, !had || had === how ? how : had === 'open' || how === 'open' ? 'open' : [had, how].includes('token') && [had, how].includes('unclear') ? 'token' : 'unclear'); };
  for (const p of live.probed ?? []) if (p.check === 'unauthenticated-write' && p.outcome !== 'skipped') put(p.route, p.outcome === 'seen' ? 'open' : p.noToken ? 'token' : p.outcome === 'not-seen' && (p.answered === 401 || p.answered === 403) ? 'refused' : 'unclear');
  for (const w of writes?.seen ?? []) if (w.as === 'a stranger') put(w.route, 'open');
  for (const w of writes?.sent ?? []) if (w.as === 'a stranger' && !writes!.seen.some((x) => x.as === w.as && x.route === w.route)) put(w.route, w.refused ? 'refused' : 'unclear');
  const how = [...at.values()];
  // One guard before every route may turn away for something else, such as where a request comes from, in the same way.
  const answers = (live.probed ?? []).filter((p) => p.check === 'unauthenticated-write' && p.outcome !== 'skipped').map((p) => p.answered);
  const same403 = at.size > 1 && answers.length > 0 && answers.every((a) => a === 403) && how.every((h) => h === 'refused');
  return at.size ? { tried: at.size, refused: how.filter((h) => h === 'refused').length, open: how.filter((h) => h === 'open').length, ...(how.includes('token') ? { noToken: how.filter((h) => h === 'token').length } : {}), ...(same403 ? { same403 } : {}) } : undefined;
}
export function strangersSaid({ tried, refused, open, noToken = 0, same403 }: Strangers): string {
  const of = `${tried} ${tried === 1 ? 'route that writes was' : 'routes that write were'} tried without an account`;
  if (same403) return `${of}, and all ${tried} were turned away with the same 403, which doesn't say whether it was for the missing sign-in`;
  if (refused === tried) return `${of}, and ${tried === 1 ? 'it' : `all ${tried}`} refused`;
  const token = "refused for the missing form token, so the sign-in wasn't tried";
  if (noToken === tried) return `${of}, and ${tried === 1 ? 'it was' : `all ${tried} were`} ${token}`;
  const unclear = tried - refused - open - noToken;
  return `${of}: ${[refused && `${refused} refused`, open && `${open} let it write`, noToken && `${noToken} ${token}`, unclear && `${unclear} gave no clear answer`].filter(Boolean).join(', ')}`;
}

// Why the probe did not look for rule itself: a finding is ruled out only by a check that ran, on every route it
// was tried on, and saw nothing.
function notRun(rule: string, live: Live): string | undefined {
  if (!live.probed) return 'the live report does not say which checks ran';
  const tried = live.probed.filter((p) => p.check === rule);
  if (!tried.length) return `the live probe did not run ${rule}`;
  const unsure = tried.find((p) => p.outcome !== 'not-seen');
  return unsure && `the live probe did not judge ${rule} on ${unsure.route}${unsure.reason ? `: ${unsure.reason}` : ''}`;
}

// A redirect is tried by the line that sends it: one route may have more than one, and one may be on more than one route.
const BY_LINE = new Set(['unsafe-url-scheme', 'redirect-filter']);
export const DOES_NOT = "tried on the copy: it doesn't";
function onRedirect(h: Finding, live: Live): string {
  const rows = (live.probed ?? []).filter((p) => p.check === h.rule && p.at === `${h.file}:${h.line}`);
  const gap = gapOf(live, rows.map((p) => p.route));
  if (gap) return gap;
  const open = rows.find((p) => p.outcome !== 'not-seen');
  if (open) return open.outcome === 'seen' ? `the live probe saw it on ${open.route}` : `${open.route} was ${open.outcome === 'skipped' ? 'not asked' : 'asked, and that settled nothing'}${open.reason ? `: ${open.reason}` : ''}`;
  if (rows.length) return `${rows[0]!.reason ?? DOES_NOT} (${rows.map((p) => p.route).join(', ')})`;
  return h.rule === 'redirect-filter' || /\bredirects\b/.test(h.message) ? 'Trimates tries a redirect only where the code it read takes the address from the request and a route leads there' : 'it is a link or an address in a page, and Trimates tries only redirects that the server sends';
}

// Why a finding on routes of its own stays open: what came of each, the first that was not judged before the rest.
function onRoute(rule: string, routes: string[], live: Live): string {
  const gap = gapOf(live, routes);
  if (gap) return gap;
  if (!live.probed) return 'the live report does not say which checks ran';
  if (!LIVE.has(rule)) return `Trimates has no live probe for ${rule}`;
  for (const route of routes) {
    const row = live.probed.find((p) => p.check === rule && p.route === route);
    if (!row) return `the live probe did not ask ${route} for this`;
    if (row.outcome === 'seen') return `the live probe saw the like on ${route}, and its report does not say that it is this one`;
    if (row.outcome !== 'not-seen') return `the live probe did not judge it on ${route}${row.reason ? `: ${row.reason}` : ''}`;
  }
  return `the live probe asked ${routes[0]} and did not see it, which does not rule it out`;
}

// Why a finding cannot be judged by what the started app sent: it is in another app, or which app was started is
// not known. A live finding is the started app's by being seen there.
export function otherApp(h: Pick<Finding, 'file'>, scope: AppScope): string | undefined {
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
  // What was seen here says nothing of the other places under the same doubt, and they stay named.
  const others = / The same is so at \d+ more places?: [^]*$/.exec(f.message)?.[0];
  return { ...rest, severity: seenAt, message: `${f.message.replace(/^Check by hand: /, '').replace(/ This is not counted as a problem: [^]*$/, '')}${others ? `${others} Each of those is still to be looked at by itself.` : ''}` };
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
    const elsewhere = otherApp(h, scope);
    if (elsewhere) return { state: 'couldnt-test', reason: elsewhere };
    const own = entries.find((e) => !onlyLive(e) && samePlace(e.place, h));
    if (!own && read.unjoined) return { state: 'couldnt-test', reason: `${read.unjoined}, so what the copy showed could not be matched to it` };
    if (!own) return { state: 'couldnt-test', reason: 'the copy in the VM has no git history or .env files, and Trimates did not find it there' };
    if (own.detection.includes('live')) {
      levelOf.set(h, own.finding.severity);
      return { state: 'proved' };
    }
    const live = entries.filter((e) => onlyLive(e) && e.finding.rule === h.rule);
    // A header is the whole app's, whatever line of it lacks one. Any other report is of its own place, and what was seen
    // on a route that is not known to lead there may come from another.
    if (!own.routes.length && live.length && ROUTE_FREE.has(h.rule)) {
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
    if (BY_LINE.has(h.rule)) return { state: 'couldnt-test', reason: onRedirect(h, read) };
    const here = live.filter((e) => h.line !== undefined && samePlace(e.place, h));
    if (here.length) {
      here.forEach((e) => confirming.add(e));
      seenOf.set(h, [...new Set(here.flatMap((e) => e.routes))]);
      levelOf.set(h, here.map((e) => e.finding.severity).sort((x, y) => SEVERITIES.indexOf(x) - SEVERITIES.indexOf(y))[0]!);
      return { state: 'proved' };
    }
    if (!own.routes.length && live.length) return { state: 'couldnt-test', reason: `Trimates saw this on ${live.flatMap((e) => e.routes)[0] ?? 'the running app'}, and the report doesn't say that it comes from this place` };
    if (own.routes.length) return { state: 'couldnt-test', reason: onRoute(h.rule, own.routes, read) };
    if (!LIVE.has(h.rule)) return { state: 'couldnt-test', reason: `Trimates has no live probe for ${h.rule}` };
    if (!ROUTE_FREE.has(h.rule)) return { state: 'couldnt-test', reason: `Trimates has no live probe for ${h.rule} that needs no route or signed-in caller` };
    const gap = gapFor(h.rule, read) ?? notRun(h.rule, read) ?? unasked(h);
    return gap ? { state: 'couldnt-test', reason: gap } : { state: 'not-reproducible' };
  };

  // One report that names no route and one sighting of the same kind may well be one fault, and a person is not to read it
  // twice. A sighting that names its own place in the code is never joined: that place would be lost, and it is where the
  // fault is. What is proved is that the app does it on that route. The report keeps its line, by which it is known from run
  // to run and where a fix begins, and says that the line may not be the one behind it.
  const inOne = (h: Finding): ProvedFinding | undefined => {
    const loose = (x: Finding) => x.rule === h.rule && !otherApp(x, scope) && entries.some((e) => !onlyLive(e) && !e.detection.includes('live') && !e.routes.length && samePlace(e.place, x));
    if (ROUTE_FREE.has(h.rule) || BY_LINE.has(h.rule) || !LIVE.has(h.rule) || !loose(h) || host.filter(loose).length > 1) return undefined;
    const sightings = entries.filter((e) => onlyLive(e) && e.finding.rule === h.rule);
    const seen = sightings.find((e) => e.place.line === undefined && e.routes.includes(e.place.file));
    if (!seen || sightings.some((e) => host.some((x) => samePlace(e.place, x)))) return undefined;
    const proof = onlyLiveProof(seen, host, production);
    if (proof.state !== 'proved') return undefined;
    confirming.add(seen);
    const { look: _, joined: _j, ...rest } = h;
    const severity = [h.severity, seen.finding.severity].sort((x, y) => SEVERITIES.indexOf(x) - SEVERITIES.indexOf(y))[0]!;
    const on = seen.routes[0]!;
    const several = entries.some((e) => !onlyLive(e) && e.several && samePlace(e.place, h));
    return { ...rest, severity, message: `Seen on ${on}: ${seen.finding.message} Trimates read ${several ? 'this line and others' : 'this line'} for it, and can't tell whether the fault on ${on} comes from ${several ? 'one of them' : 'here'}: ${h.message}`, inspector: 'kerckhoffs', proof, seen: seen.routes };
  };

  const fromHost = host.map((h): ProvedFinding => {
    const one = inOne(h);
    if (one) return one;
    const proof = proofOf(h);
    const seen = seenOf.get(h);
    return { ...(proof.state === 'proved' ? noLongerInDoubt(h, levelOf.get(h)!) : h), inspector: 'kerckhoffs', proof, ...(seen?.length ? { seen } : {}) };
  });
  // Joined to another app's code, a sighting is still the started app's: its route is known, and that place is not its own.
  const told = (e: Entry): Finding => {
    if (onlyLive(e) || !otherApp(e.finding, scope)) return e.finding;
    const { line: _l, snippet: _s, ...rest } = e.finding;
    return { ...rest, file: e.routes[0] ?? 'the running app', message: e.finding.message.split(' Confirmed live: ').at(-1)! };
  };
  const findings: ProvedFinding[] = [
    ...fromHost,
    // Seen at a place of the code that no report here starts at, as one of several under one doubt: it is told by itself.
    ...entries.filter((e) => e.detection.includes('live') && (onlyLive(e) || !host.some((h) => samePlace(e.place, h))) && LIVE.has(e.finding.rule) && !confirming.has(e)).map((e) => ({ ...told(e), inspector: 'kerckhoffs' as const, proof: onlyLiveProof(e, host, production) })),
    ...read.near.map(({ finding, from }) => ({ ...finding, inspector: 'kerckhoffs' as const, proof: { state: 'couldnt-test' as const, reason: BESIDE[from] } })),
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
  const own = was.entries.find((e) => !onlyLive(e) && samePlace(e.place, t));
  // One line may answer at several addresses, each seen by itself: what was said of it tells them apart, and where it
  // does not, a fix is to hold at all of them.
  const here = was.entries.filter((e) => onlyLive(e) && samePlace(e.place, t));
  const said = here.filter((e) => e.finding.message === t.message);
  const alone = said.length ? said : here;
  // A static finding the probe proved by seeing its check live elsewhere is on the routes it saw it on.
  const sameCheck = was.entries.filter((e) => onlyLive(e) && e.place.rule === t.rule);
  const from = own && seenLive(own) ? [own] : own && sameCheck.length ? sameCheck : alone;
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
export function reproveLive(before: string | (SeenLive | undefined)[], after: string, afterExit: number | null, targets: Finding[], text: (s: string) => string, control?: { plans: (Plan | undefined)[]; changes: Changes | undefined; may?: Beside[]; loads?: Load[]; uses?: Use[]; unread?: string[] }): Reproof[] | { error: string } {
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
    const judged = judgeControl(plan, control!.changes, control!.loads, control!.may);
    if (judged) return judged;
    if (!now.probed) return { state: 'unsure', reason: 'the live report does not say which checks ran on which routes, so not seeing it there proves nothing' };
    for (const r of plan.routes) {
      // One route can be tried more than once: what any try saw comes first.
      const tries = now.probed.filter((x) => x.check === t.rule && x.route === r);
      const p = tries.find((x) => x.outcome === 'seen') ?? tries.find((x) => x.outcome !== 'not-seen') ?? tries[0];
      if (!p) return { state: 'unsure', reason: `the live probe did not run ${t.rule} on ${r}` };
      if (p.outcome === 'seen') return { state: 'still', reason: `the live probe still sees it on ${r}` };
      if (p.outcome !== 'not-seen') return { state: 'unsure', reason: `the live probe did not judge ${t.rule} on ${r}${p.reason ? `: ${p.reason}` : ''}` };
    }
    const gap = gapFor(t.rule, now, plan.routes);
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
