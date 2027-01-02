#!/usr/bin/env node
// Runs Kerckhoffs's checks on a directory of the owner's own code and writes
// one report/1.
//
// Usage: node bin/kerckhoffs.js <dir> [flags], or --version alone. The
//   flags and the usage line are in lib/options.js. The report goes to
//   --out's file, or dist/reports/<dir name>/report.json. A flag may come
//   before or after <dir>. Every form is run by scripts/cli-test.js; the
//   whole contract is docs/CONTRACT.md.
// Scope: kerckhoffs.config.json at <dir> may exclude paths that are not part
//   of the app, such as test fixtures and generated output:
//     { "exclude": ["fixtures/", "dist/"] }
//   Paths are relative to <dir>; a directory excludes everything under it.
//   Every report names the config and each excluded path (run.scope); a
//   config that cannot be read refuses the scan. See lib/scope.js and
//   schema/config.schema.json.
// Exit codes, shared by every specialist: 0 complete with no failing
// findings, 1 failing findings (whether or not the report is also partial),
// 2 refused, 3 partial with no failing findings (a file could not be read,
// or a check stopped, so the silence vouches for nothing; the report's
// reason names each), 64 bad usage (EX_USAGE in sysexits.h), an --out that
// cannot be written included, 70 an internal failure outside the checks
// (EX_SOFTWARE), 75 reserved for "temporarily
// blocked, nothing judged" (EX_TEMPFAIL), which Kerckhoffs never exits with.
// Precedence 70, 1, 75, 3, 0. Errors and warnings fail a run; info findings
// are reported and never move the exit code.

import { readFileSync, statSync, realpathSync, accessSync, constants, writeFileSync } from 'node:fs';
import { resolve, relative, basename, join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { report, write } from '../core/report.js';
import { describe, takeSkipped } from '../lib/isolate.js';
import { CHECKING, checkIsLate, giveTime, inCheck, memory, NoRoom, noRoom } from '../lib/room.js';
import { letGo } from '../lib/app/values.js';
import { readScope, currentScan, enter, leave, resume } from '../lib/scope.js';
import { walk } from '../lib/env.js';
import { atEach, heed } from '../lib/word.js';
import { apps } from '../lib/app/index.js';
import { assure } from '../lib/app/weigh.js';
import { turnDown } from '../lib/turned-down.js';
import { atStake } from '../lib/stake.js';
import { ownComputer } from '../lib/own-computer.js';
import { unused } from '../lib/unused.js';
import { gathered } from '../lib/gathered.js';
import { LARGEST } from '../lib/flow.js';
import { readJs } from '../lib/routes.js';
import { gather } from '../lib/app/notes.js';
import { aside, takeProved, together } from '../lib/quiet.js';
import { parseTarget, resolveLoopback } from '../lib/live.js';
import { USAGE, parseArgs } from '../lib/options.js';
import { notACopy } from '../lib/copy.js';
import { briefFor } from '../lib/brief.js';
import { connect, parseDatabaseUrl } from '../lib/pgwire.js';
import { factsOf, probe as liveProbe, routeTable } from '../checks/live.js';
import { MOST, taken, written } from '../lib/handed.js';
import { probe as liveDbProbe, settle, contradictionKey } from '../checks/live-db.js';
import * as secretPublicPrefix from '../checks/secret-public-prefix.js';
import * as secretInBundle from '../checks/secret-in-bundle.js';
import * as rlsDisabled from '../checks/rls-disabled.js';
import * as rlsPermissive from '../checks/rls-permissive.js';
import * as publicKeyOpenTable from '../checks/public-key-open-table.js';
import * as firebaseOpenRules from '../checks/firebase-open-rules.js';
import * as firebaseRulesPermissive from '../checks/firebase-rules-permissive.js';
import * as serviceKeyInRequest from '../checks/service-key-in-request.js';
import * as objectOwnership from '../checks/object-ownership.js';
import * as unauthenticatedWrite from '../checks/unauthenticated-write.js';
import * as unauthenticatedRead from '../checks/unauthenticated-read.js';
import * as passwordHashSent from '../checks/password-hash-sent.js';
import * as mailRelay from '../checks/mail-relay.js';
import * as routeCallers from '../checks/route-callers.js';
import * as signInUnproven from '../checks/sign-in-unproven.js';
import * as clientOnlyAuth from '../checks/client-only-auth.js';
import * as jwtUnverified from '../checks/jwt-unverified.js';
import * as denyByDefault from '../checks/deny-by-default.js';
import * as secretInRepo from '../checks/secret-in-repo.js';
import * as secretFallback from '../checks/secret-fallback.js';
import * as secretInUrl from '../checks/secret-in-url.js';
import * as piiInUrl from '../checks/pii-in-url.js';
import * as googleApiKey from '../checks/google-api-key.js';
import * as dockerfile from '../checks/dockerfile.js';
import * as secretInHistory from '../checks/secret-in-history.js';
import * as massAssignment from '../checks/mass-assignment.js';
import * as clientDerivedValue from '../checks/client-derived-value.js';
import * as inputBounds from '../checks/input-bounds.js';
import * as flowOrder from '../checks/flow-order.js';
import * as ssrf from '../checks/ssrf.js';
import * as csrf from '../checks/csrf.js';
import * as securityHeaders from '../checks/security-headers.js';
import * as cookieFlags from '../checks/cookie-flags.js';
import * as rateLimits from '../checks/rate-limits.js';
import { nameGuards } from '../lib/before.js';
import { sayDone } from '../lib/settled.js';
import { tellThere } from '../lib/stands-there.js';
import { jsFiles } from '../lib/routes.js';
import * as injection from '../checks/injection.js';
import * as dependencies from '../checks/dependencies.js';
import * as corsOrigin from '../checks/cors-origin.js';
import * as errorsAndLogs from '../checks/errors-and-logs.js';
import * as liveKeyInTests from '../checks/live-key-in-tests.js';
import * as knownVulnDependency from '../checks/known-vuln-dependency.js';
import * as dependencyAdvisory from '../checks/dependency-advisory.js';
import * as authConfig from '../checks/auth-config.js';
import * as views from '../checks/views.js';
import * as functions from '../checks/functions.js';
import * as privilegeColumns from '../checks/privilege-columns.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SPECIALIST = 'kerckhoffs';
export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
// Each module runs one or more checks: CHECKS when it has several, else CHECK.
export const CHECKS = [rlsDisabled, rlsPermissive, publicKeyOpenTable, firebaseOpenRules, firebaseRulesPermissive, secretInBundle, secretPublicPrefix, googleApiKey, serviceKeyInRequest, objectOwnership, unauthenticatedWrite, unauthenticatedRead, passwordHashSent, mailRelay, signInUnproven, clientOnlyAuth, jwtUnverified, denyByDefault, secretInRepo, secretInHistory, secretFallback, secretInUrl, piiInUrl, dockerfile, massAssignment, clientDerivedValue, inputBounds, flowOrder, ssrf, csrf, securityHeaders, cookieFlags, rateLimits, injection, dependencies, corsOrigin, errorsAndLogs, liveKeyInTests, knownVulnDependency, dependencyAdvisory, authConfig, views, functions, privilegeColumns, routeCallers];
const namesOf = (c) => c.CHECKS ?? [c.CHECK];

// What the report names as its subject: the path relative to the working
// directory, so a report never carries the owner's home directory.
const subjectOf = (dir) => { const r = relative(process.cwd(), dir); return r === '' ? '.' : isAbsolute(r) ? basename(dir) : r; };

// The most routes kerckhoffs.routes lists, in the route table's order, so a
// report stays small on an app with thousands of generated routes; the rest
// are not listed. A caller asks far fewer of them (Trimates asks at most 60).
const ROUTES_LISTED = 500;
const tooLong = (root, table) => [...new Set(table.filter((r) => !r.app).map((r) => r.file))].filter((file) => readJs(root, file, [])?.text.length > LARGEST);
// Of a project that another run followed: what that one says of it is in its own report.
const NOTHING = { used: [], routes: [], unread: [], judged: false };
const LEFT_LISTED = 5000;

// `only` limits the run to the named checks (the fixture test scans each
// check's pair with that check alone); by default every check runs.
// The root is resolved with realpath once, so a symlink at or above it is
// followed; checks then refuse symlinks only below it.
// A check returns { findings, run, incomplete? }: any incomplete entry makes
// the report partial, with the entries as its reason. Checks isolate errors
// per file (lib/isolate.js); an error that still escapes a check stops that
// check only: the report is partial, naming the check, and the others run.
// `modules` replaces the list of check modules (for the controls), and
// `measured: false` leaves out lib/turned-down.js, so a test sees what a check
// read and not how often it was right.

export function scan(dir, { started = new Date(), only = null, modules = CHECKS, live = null, liveDb = null, refuse = null, measured = true, reading = null, apart = false, places = false, handOver = null, facts = null } = {}) {
  const given = resolve(dir);
  const base = { specialist: SPECIALIST, version: VERSION, subject: subjectOf(given), started };
  let root;
  try {
    root = realpathSync(given);
    if (!statSync(root).isDirectory()) throw new Error('not a directory');
  } catch (e) {
    return report({ ...base, status: 'refused', reason: `${subjectOf(given)} cannot be read as a directory (${e.code ?? e.message})` });
  }
  if (refuse) return report({ ...base, status: 'refused', reason: refuse });
  const scope = reading?.scope ?? readScope(root);
  if (scope.error) return report({ ...base, status: 'refused', reason: `${scope.error}; what is in scope is unknown, so nothing was scanned` });
  const findings = [];
  const incomplete = [];
  const left = { said: [], routes: [] };
  const run = { scope: { config: scope.config, exclude: scope.exclude, notes: scope.notes }, checks: {} };
  const asked = reading?.scan.asked ?? new Map();
  if (reading) resume(reading.scan);
  else {
    enter(root, scope.exclude, scope.word, asked);
    takeSkipped();
    takeProved();
  }
  // The steps after the checks go on with this scan: a new one would follow the whole project again.
  const own = currentScan();
  const known = [];
  let read = 0;
  let followed = false;
  try {
    read = walk(root).length;
    const asRead = places ? { places: [], gaps: [] } : null;
    runChecks(root, { only, modules, findings, incomplete, run, started, asRead, apart: !!live });
    // The routes the code shows, for a caller that checks the running app (Trimates compares each one's
    // ordinary answer before and after a fix). A file it could not read is a gap a check already said.
    const routes = new Map();
    const lost = [];
    const nowhere = [];
    const table = facts ? facts.routes : routeTable(root, [], known, lost, nowhere);
    atEach(findings, known);
    if (asRead) { atEach(asRead.places, known); run.asRead = asRead; }
    if (facts) known.push(...facts.routes);
    else known.push(...apps(root).routes.map((r) => ({ method: r.method, path: r.path, file: r.file, line: r.line, admins: r.trace.admins })));
    for (const r of table) if (!routes.has(`${r.method} ${r.path}`)) routes.set(`${r.method} ${r.path}`, { method: r.method, path: r.path, signedIn: r.signedIn, ...(r.behind ? { behind: r.behind } : {}) });
    // Said by checks, and here none of them ran.
    if (apart) for (const file of facts ? facts.large : tooLong(root, table)) incomplete.push(`${file}: too large to follow, so what its routes answer with was not judged`);
    const seen = facts ? NOTHING : apps(root);
    followed = facts ? facts.reading.followed : seen.used.length > 0;
    const all = seen.routes;
    if (facts) { left.said.push(...facts.reading.left.said); left.routes.push(...facts.reading.left.routes); }
    for (const why of ['time the run was given', 'memory there is']) {
      const past = all.filter((r) => r.trace.spent?.endsWith(`past the ${why}`));
      if (!past.length) continue;
      left.said.push(`${past.length} of ${all.length} routes were not followed to their end, since they were past the ${why}`);
      left.routes.push(...past.map((r) => (r.method && r.path ? { method: r.method, path: r.path } : null)));
    }
    incomplete.push(...left.said);
    const short = Object.values(run.checks).flatMap((c) => c?.short ?? []);
    let partly = short.length;
    const inPart = short.map((why) => ({ why, at: [] }));
    // deny-by-default says what of the apps was read in part. Without it, it is still to be said.
    if (facts ? facts.reading.short : seen.judged) {
      const { places, notes, inPart: all } = facts ? facts.reading.short : seen.short();
      inPart.push(...all);
      run.scope.notes = [...run.scope.notes, ...(run.checks['deny-by-default'] ? [] : facts ? facts.reading.notes : seen.notes)];
      partly += places;
      short.push(...notes);
    }
    if (partly) { run.scope.notes = [...run.scope.notes, ...short]; run.scope.partly = partly; run.scope.short = short; run.scope.inPart = inPart; }
    if (live) run.memory = memory();
    run.routes = [...routes.values()].slice(0, ROUTES_LISTED);
    if (routes.size > ROUTES_LISTED) run.routesTotal = routes.size;
    // Written in the code beside those: at an address that was not worked out,
    // or for any method or path, so there is no one address to list.
    const rest = new Set([...known.filter((r) => !routes.has(`${r.method} ${r.path}`) && !(r.method === 'ALL' && routes.has(`GET ${r.path}`))), ...nowhere, ...seen.unread].map((r) => `${r.file}:${r.line}:${r.method}`)).size;
    if (rest) run.routesApart = rest;
    if (facts?.reading.routesApart) run.routesApart = facts.reading.routesApart;
    // Only where an app is followed is it known where the reading of a route stopped.
    const ends = new Map();
    for (const r of seen.routes) { const at = `${r.method} ${r.path}`; ends.set(at, Math.max(ends.get(at) ?? 0, r.trace.spent || r.trace.opaque ? 2 : r.trace.cut ? 1 : 0)); }
    const traced = [...routes.keys()].filter((at) => ends.has(at)).map((at) => ends.get(at));
    if (facts?.reading.routesFollowed) run.routesFollowed = facts.reading.routesFollowed;
    if (traced.length) run.routesFollowed = { of: traced.length, toTheEnd: traced.filter((n) => n < 2).length, withDoubt: traced.filter((n) => n === 1).length };
    // Written in the code, and at no address a caller could ask.
    const unplaced = facts ? facts.reading.unplaced : [...lost.map(({ method, path, file, line, why }) => ({ method, path, file, line, why })), ...nowhere];
    if (unplaced.length) run.unplaced = unplaced.slice(0, ROUTES_LISTED);
    if (handOver) handOver(written(root, { ...factsOf(root, true), large: tooLong(root, table), reading: { followed, left, short: seen.judged ? seen.short() : null, notes: seen.notes, routesApart: run.routesApart ?? 0, routesFollowed: run.routesFollowed ?? null, unplaced: unplaced.slice(0, ROUTES_LISTED) } }, VERSION));
    const proven = takeProved();
    if (proven.length) run.proved = proven;
  } finally { leave(); }
  // Binary files met while sweeping the tree: skipped and said, not a gap.
  // One a targeted reader also met is a gap, said there and not here.
  const skipped = takeSkipped().filter((n) => !incomplete.some((g) => g.startsWith(`${n.slice(0, n.indexOf(': skipped, '))}: not read`)));
  if (skipped.length) { run.scope.notes = [...run.scope.notes, ...skipped]; run.scope.skipped = skipped.length; }
  // A run that read no file judged nothing, so its silence is partial, never
  // complete: an empty directory, or one whose every file is excluded. With
  // --live, the probes were still sent, and their observations stand.
  if (!read && !live) incomplete.push(`no file in ${subjectOf(given)} was read: the directory is empty, or every file in it is excluded or under node_modules or .git`);
  if (live) {
    const seen = only ? live.findings.filter((f) => only.includes(f.check)) : live.findings;
    if (apart) findings.push(...seen); else mergeLive(findings, seen, live.answersAt);
    run.live = { target: live.target, requests: live.requests, notes: live.notes, probed: live.probed ?? [], ...(apart ? { apart, answersAt: linesOfSeen(live) } : {}) };
    incomplete.push(...live.gaps);
    if (live.left) { left.said.push(live.left.said); left.routes.push(...live.left.routes); }
  }
  if (liveDb) {
    const contradicted = mergeLiveDb(findings, only ? liveDb.findings.filter((f) => only.includes(f.check)) : liveDb.findings, liveDb);
    run.liveDb = { target: liveDb.target, attempts: liveDb.attempts, skipped: liveDb.skipped, contradicted, notes: liveDb.notes };
    incomplete.push(...liveDb.gaps);
  }
  if (measured) {
    for (const f of findings) turnDown(f, root);
    resume(own);
    try { findings.splice(0, findings.length, ...lower(root, findings)); } finally { leave(); }
  } else if (live) findings.splice(0, findings.length, ...together(findings));
  const word = [];
  resume(own);
  try { if (measured) nameGuards(root, findings); heed(findings, known, word); } finally { leave(); }
  if (word.length) run.scope.notes = [...run.scope.notes, ...word];
  // A run of some checks answers for those: each says what it left. Where only
  // Express and Next.js are read, so does every other run.
  const noted = only || !followed ? findings : gather(findings);
  // One made here of what several checks left is at a place of its own, which none of them gave.
  if (run.asRead) run.asRead.places.push(...noted.filter((f) => !findings.includes(f)).map(placeOf));
  if (measured && noted !== findings) { resume(own); try { tellThere(root, jsFiles(root), noted); } finally { leave(); } }
  if (measured) { resume(own); try { sayDone(root, noted); } finally { leave(); } }
  // What a probe saw is proved place by place.
  const said = measured && !live && !liveDb ? gathered(noted) : noted;
  // A route at no known address cannot be told from the others by whoever reads this, so then the list is not whole.
  if (left.said.length) {
    const named = new Map(left.routes.filter(Boolean).map((r) => [`${r.method} ${r.path}`, r]));
    run.left = { only: left.routes.every(Boolean) && named.size <= LEFT_LISTED && incomplete.every((g) => left.said.includes(g)), routes: [...named.values()].slice(0, LEFT_LISTED) };
  }
  // Checks that share a reader report the same gaps; each is said once.
  if (incomplete.length) return report({ ...base, status: 'partial', reason: `not everything could be read: ${[...new Set(incomplete)].join('; ')}`, findings: said, run });
  return report({ ...base, findings: said, run });
}

// What the project as a whole says of a report that its check could not know.
function lower(root, findings) {
  const nobody = unused(root);
  const stake = atStake(root);
  const owner = ownComputer(root);
  for (const f of findings) {
    if (f.severity === 'info' || f.detection.includes('live')) continue;
    const why = nobody(f);
    if (why) aside(f, why);
    // csp-missing|<project>|...
    else if (f.check === 'csp-missing' && !stake(f.fingerprint.split('|')[1])) aside(f, 'nobody was seen to sign in there, and nothing that its pages change or drive, so a script that got in would find little to take');
    else if (owner(f)) aside(f, 'the app refuses each request that was not sent to localhost, so who calls it is whoever runs it');
  }
  return together(findings);
}

// A live finding on the same check and endpoint as a static one is that
// finding, confirmed (finding/1: detection is not part of the fingerprint):
// it keeps the static fingerprint and location, gains "live" and the
// requests, and the more severe of the two severities. Others are added.
// answersAt, of the routes that were followed, names the lines each one answers
// from: error text is found in the code at the line that sends it, once for
// every route whose errors end there.
const RANK = { info: 0, warning: 1, error: 2 };
// A finding known by the line it is at gains the routes it was seen on.
const name = (f, lf) => { const had = f.where.endpoints ?? []; f.where = { ...f.where, endpoints: [...had, ...lf.where.endpoints.filter((e) => !had.some((h) => h.method === e.method && h.route === e.route))] }; };
// What mergeLive needs beside the findings, where somebody else does the joining.
const linesOfSeen = (live) => Object.fromEntries([...new Set(live.findings.flatMap((f) => (f.where.endpoints ?? []).map((e) => `${e.method} ${e.route}`)))].filter((at) => live.answersAt.has(at)).map((at) => [at, [...(live.answersAt.get(at) ?? [])]]));
export function mergeLive(findings, live, answersAt = new Map()) {
  for (const lf of live) {
    // Not seen from where a caller would be, it confirms nothing that was read.
    if (lf.kerckhoffs.live.beside) { findings.push(lf); continue; }
    const eps = (lf.where.endpoints ?? []).map((e) => `${e.method} ${e.route}`);
    const f = eps.length ? findings.find((x) => x.check === lf.check && (x.where.endpoints ?? []).some((e) => eps.includes(`${e.method} ${e.route}`)))
      ?? (lf.check === 'error-detail' ? findings.find((x) => x.check === lf.check && x.detection.includes('static') && x.where.locations?.some((l) => eps.some((e) => answersAt.get(e)?.has(`${l.file}:${l.line}`)))) : null) : null;
    if (f?.kerckhoffs?.live && lf.severity !== 'info' && eps.every((e) => answersAt.has(e))) {
      f.message = `${f.message} The same on ${eps.join(', ')}.`;
      name(f, lf);
      f.kerckhoffs.live = { ...f.kerckhoffs.live, requests: [...f.kerckhoffs.live.requests, ...lf.kerckhoffs.live.requests] };
      continue;
    }
    if (!f || lf.severity === 'info') { findings.push(lf); continue; }
    f.detection = [...new Set([...f.detection, 'live'])];
    if (!f.where.endpoints) name(f, lf);
    if (RANK[lf.severity] > RANK[f.severity]) f.severity = lf.severity;
    if (f.kerckhoffs?.byHand) assure(f);
    f.message = `${f.message} Confirmed live: ${lf.message}`;
    f.kerckhoffs = { ...(f.kerckhoffs ?? {}), live: lf.kerckhoffs.live };
  }
}

// A finding the database shows on the same check and resource as a static
// one is that finding, read live: it keeps its fingerprint, severity and
// location, and gains "live" and what the database answered. A finding only
// the database shows is added. A static error or warning it shows none of
// gains what probe read of its resource, and no "live": nothing was found
// live. settle() decides each, and alone may contradict one. The resource is
// a function, or a table and command. Returns every contradiction.
const resourceOf = (f) => JSON.stringify([f.check, f.kerckhoffs?.supabase, f.kerckhoffs?.function ?? null, f.kerckhoffs?.table ?? null, f.kerckhoffs?.commands ?? null]);
export function mergeLiveDb(findings, live, { read = new Map(), attempts = null, skipped = [] } = {}) {
  const contradicted = [];
  const add = (f, why) => { if (why) contradicted.push({ check: f.check, fingerprint: f.fingerprint, why }); };
  for (const lf of live) {
    const f = findings.find((x) => resourceOf(x) === resourceOf(lf) && x.detection.includes('static'));
    if (!f) { settle(lf, { attempts, skipped }); findings.push(lf); continue; }
    f.detection = [...new Set([...f.detection, 'live'])];
    f.kerckhoffs = { ...f.kerckhoffs, liveDb: lf.kerckhoffs.liveDb };
    add(f, settle(f, { merged: lf, attempts, skipped }));
  }
  for (const f of findings) {
    const entry = f.detection.includes('static') && !f.kerckhoffs?.liveDb ? read.get(contradictionKey(f)) : null;
    if (!entry) continue;
    f.kerckhoffs = { ...f.kerckhoffs, liveDb: { catalogue: entry.catalogue, attempts: [] } };
    add(f, settle(f, { entry, attempts, skipped }));
  }
  return contradicted;
}

// Live mode: the probes, then the static scan they merge into. The target is
// checked before anything is sent: a URL that is not http(s) on loopback is
// refused (exit 2). parseTarget's usage errors are the CLI's to report (64).
export async function scanLive(dir, url, opts = {}) {
  return scanWithLive(dir, { ...opts, liveUrl: url, liveDb: false });
}

// --live-db: the database at KERCKHOFFS_LIVE_DATABASE_URL, and --live too
// when liveUrl is given. Both targets are checked before either is sent
// anything, so a refused one means nothing was sent to the other.
export const LIVE_DB_VAR = 'KERCKHOFFS_LIVE_DATABASE_URL';
export async function scanLiveDb(dir, { liveUrl = null, ...opts } = {}) {
  return scanWithLive(dir, { ...opts, liveUrl, liveDb: true });
}

// Startup settings, so the server bounds every statement on the connection,
// catalogue reads included, and not only the client's own timeout.
const LIVE_DB_LIMITS = { statement_timeout: '5s', lock_timeout: '2s' };

async function scanWithLive(dir, { started = new Date(), only = null, modules = CHECKS, env = process.env, resolver, liveUrl = null, liveDb = false, measured, requestsOnly = false, copy = null, copyAt, interfaces, unfollowed, handed = null } = {}) {
  if (copy !== null) {
    const not = liveUrl === null ? 'it is given without --live' : notACopy(copy, copyAt);
    if (not) return scan(dir, { started, refuse: `--in-copy: ${not}; nothing was sent` });
  }
  let t = null;
  if (liveUrl !== null) {
    t = parseTarget(liveUrl);
    if (t.usage) throw new Error(t.usage);
    if (t.refuse) return scan(dir, { started, refuse: t.refuse });
    try { await resolveLoopback(t.target.host, resolver); } catch (e) { return scan(dir, { started, refuse: `--live ${t.target.hostHeader}: ${e.message}; Kerckhoffs sends requests only to the owner's app on this machine, and nothing was sent` }); }
  }
  let d = null;
  const raw = env[LIVE_DB_VAR] ?? '';
  if (liveDb) {
    d = parseDatabaseUrl(raw);
    if (d.usage) throw new Error(`${LIVE_DB_VAR}: ${d.usage}`);
    if (d.refuse) return scan(dir, { started, refuse: `--live-db: ${d.refuse}` });
    try { await resolveLoopback(d.target.host, resolver); } catch (e) { return scan(dir, { started, refuse: `--live-db: the database host ${d.target.where} is not loopback (${e.message}); Kerckhoffs reads only the owner's database on this machine, and nothing was sent` }); }
  }
  let root;
  try { root = realpathSync(resolve(dir)); } catch { return scan(dir, { started }); }
  const scope = readScope(root);
  if (scope.error) return scan(dir, { started });
  const { brief, gaps: briefGaps } = briefFor(root, '.');
  // The report after the probe goes on with the same scan: to follow a large project a second time takes as long
  // again, and the memory of both.
  enter(root, scope.exclude, scope.word);
  const reading = { scan: currentScan(), scope };
  takeSkipped();
  takeProved();
  let live = null;
  let fromDb = null;
  let facts = null;
  try {
    if (d) fromDb = await readDatabase(root, raw, d.target, { brief, only, resolver });
    if (t && !fromDb?.refuse) {
      const given = handed === null ? null : taken(root, handed, VERSION);
      facts = given?.facts ?? null;
      const r = await liveProbe(root, { ...(facts ? { facts } : {}), target: t.target, live: brief?.live ?? null, env, only, resolver, copy: copy !== null, ...(interfaces ? { interfaces } : {}), ...(unfollowed ? { unfollowed } : {}) });
      live = { ...r, target: t.target.href, notes: [...briefGaps.map((g) => `live: ${g}`), ...(given?.why ? [`live: the routes were followed here, since what was handed over of them was not used: ${given.why}`] : []), ...r.notes] };
    }
  } finally { leave(); }
  if (fromDb?.refuse) return scan(dir, { started, refuse: fromDb.refuse });
  return scan(dir, { started, only, modules: requestsOnly ? [] : modules, live, liveDb: fromDb, measured, reading, apart: requestsOnly, facts });
}

// What checks/live-db.js reads over one connection. A database that can't be
// reached, signed in to or read is a gap: the static findings stand, and
// none is marked live. Every message is scrubbed of the password in each
// form the URL can hold it, on top of lib/pgwire.js's own scrubbing.
async function readDatabase(root, raw, target, { brief, only, resolver }) {
  const scrub = (s) => target.secrets.reduce((m, p) => m.split(p).join('***'), String(s));
  const empty = { target: target.url, findings: [], attempts: [], skipped: [], read: new Map(), notes: [], gaps: [] };
  let db;
  try {
    db = await connect(raw, { resolver, options: LIVE_DB_LIMITS });
  } catch (e) {
    if (e.refuse) return { refuse: `--live-db: ${scrub(e.message)}` };
    return { ...empty, gaps: [`--live-db: nothing in the database at ${target.where} was read, so no finding is marked live (${scrub(e.message)})`] };
  }
  try {
    const r = await liveDbProbe(root, { db, brief, only });
    return { ...empty, ...r, target: target.url, notes: r.notes.map(scrub), gaps: r.gaps.map(scrub) };
  } catch (e) {
    return { ...empty, gaps: [`--live-db: reading the database at ${target.where} stopped (${scrub(describe(e))}), so nothing it would have shown is reported and no finding is marked live`] };
  } finally {
    await db.close();
  }
}

// Each check gets the root and the scan's start time (rules that compare
// with the time, such as Firebase's test mode, are judged at that moment).
const placeOf = ({ check, severity, fingerprint, where, detection }) => ({ check, severity, fingerprint, where, detection });
function runChecks(root, { only, modules, findings, incomplete, run, started, asRead, apart }) {
  for (const c of only ? modules.filter((x) => namesOf(x).some((n) => only.includes(n))) : modules) {
    let r;
    try {
      r = inCheck(() => {
        if (checkIsLate()) throw new NoRoom('there was no time left for it');
        if (noRoom(CHECKING, letGo)) throw new NoRoom('there was no memory left for it');
        return c.run(root, { started, only });
      });
    } catch (e) {
      if (e instanceof NoRoom) letGo();
      const why = `${namesOf(c).join('+')}: stopped by an error outside any one file, so nothing it would have found is reported (${describe(e)})`;
      incomplete.push(why);
      asRead?.gaps.push(why);
      continue;
    }
    // What is seen live is joined place by place, and that may be done elsewhere: before reports are made one, or lowered.
    if (asRead) asRead.places.push(...r.findings.map(placeOf));
    // A copy has no history, so what was not read of it is missing nothing there.
    if (asRead && !namesOf(c).includes('secret-in-history')) asRead.gaps.push(...(r.incomplete ?? []));
    // What is seen live is joined place by place, so those under one doubt are made one after that.
    const found = apart ? r.findings : together(r.findings);
    findings.push(...(only ? found.filter((f) => only.includes(f.check)) : found));
    run.checks[namesOf(c).join('+')] = r.run;
    incomplete.push(...(r.incomplete ?? []));
  }
}

// The exit code for a report: info findings never fail a run. 70 is not a
// report's: it is exited with when no report can be relied on.
export const failing = (r) => r.findings.filter((f) => f.severity !== 'info');
export const exitCode = (r) => (r.status === 'refused' ? 2 : failing(r).length ? 1 : r.status === 'partial' ? 3 : 0);

// The commit of this checkout, from git, and whether tracked files differ
// from it: 'kerckhoffs 0.5.0 <sha>', with ' (uncommitted changes)' after it
// when they do, or 'commit unknown' outside a git checkout. Only --version
// runs git; a scan never starts a process.
// A copy that is not its own checkout (the Agent Skill, installed into
// another project's repository) must not name that repository's commit:
// git is trusted only when its top level is this folder, or when this folder
// is packages/kerckhoffs in the Trimates monorepo, where only edits under it
// count. gh skill install records where a skill came from in SKILL.md's
// metadata (github-repo, and github-ref: the tag or commit installed), and
// the line gives that.
export const MONOREPO_PATH = 'packages/kerckhoffs';
export function versionLine(root = ROOT) {
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  let commit = null;
  try {
    const top = realpathSync(git('rev-parse', '--show-toplevel'));
    const own = realpathSync(root);
    if (own === top || own === join(top, MONOREPO_PATH)) {
      const sha = git('rev-parse', '--verify', 'HEAD');
      commit = git('status', '--porcelain', '--untracked-files=no', '--', '.') ? `${sha} (uncommitted changes)` : sha;
    }
  } catch { /* not a git checkout, or no git */ }
  if (!commit) {
    const bundled = bundledFrom(root);
    const skill = bundled ? null : installedFrom(root);
    commit = bundled ? `${bundled.commit} (bundled from ${bundled.repo})` : skill ? `${skill.ref} (skill installed from ${skill.repo})` : 'commit unknown';
  }
  return `${SPECIALIST} ${version} ${commit}`;
}

// What Trimates wrote into a copy it bundled into its npm package, bundled.json: the repository and the commit
// the files were exported from with git archive. Read only where git names no commit, and taken only in the
// shape Trimates writes it. { repo, commit }, or null.
export function bundledFrom(root = ROOT) {
  let b;
  try { b = JSON.parse(readFileSync(join(root, 'bundled.json'), 'utf8')); } catch { return null; }
  const ok = b && typeof b.commit === 'string' && /^[0-9a-f]{40}$/.test(b.commit) && typeof b.repo === 'string' && /^https:\/\/[\w.-]+(\/[\w.-]+)*$/.test(b.repo) && b.repo.length <= 200;
  return ok ? { repo: b.repo, commit: b.commit } : null;
}

// What gh skill install wrote into SKILL.md's frontmatter: { repo, ref }, or null.
export function installedFrom(root = ROOT) {
  let text;
  try { text = readFileSync(join(root, 'SKILL.md'), 'utf8'); } catch { return null; }
  const head = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '';
  const get = (k) => head.match(new RegExp(`^\\s+${k}:\\s*["']?([^"'\\n]+)`, 'm'))?.[1]?.trim();
  const ref = get('github-ref'), repo = get('github-repo');
  return ref && repo ? { repo, ref } : null;
}

// Run as the command by any path to this file. Node resolves symlinks for
// the main module, so import.meta.url is always the real path, while argv[1]
// is the path as invoked: a symlinked checkout, a symlink to the file, or the
// bin link npm link and a global install make. Comparing real paths runs the
// command through each of them, where comparing argv[1] as given ran
// nothing and exited 0.
// Why --out cannot be written, or null. Checked before the scan and without
// creating anything, so a bad path costs no work and leaves nothing behind;
// a write that still fails after the scan is an internal failure (70).
export function unwritable(file) {
  const at = resolve(file);
  const found = (p) => { try { return statSync(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; } };
  const shown = (p) => relative(process.cwd(), p) || '.';
  try {
    const st = found(at);
    if (st?.isDirectory()) return 'a directory, not a file (EISDIR)';
    if (st) { try { accessSync(at, constants.W_OK); return null; } catch (e) { return `the file cannot be written (${e.code})`; } }
    let dir = dirname(at);
    while (!found(dir)) dir = dirname(dir);
    if (!statSync(dir).isDirectory()) return `the directory cannot be created, ${shown(dir)} is a file (ENOTDIR)`;
    try { accessSync(dir, constants.W_OK | constants.X_OK); return null; } catch (e) { return `the directory cannot be written (${e.code})`; }
  } catch (e) { return `the path cannot be reached (${e.code ?? e.message})`; }
}

const invoked = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && invoked()) {
  // 70 (EX_SOFTWARE): a failure outside the checks, a bug in the command
  // itself or a report that cannot be written once the scan is done. A
  // check that throws never
  // reaches here: it is contained, and the report is partial and names it.
  const internal = (e, during = 'the run') => { console.error(`kerckhoffs: internal failure during ${during} (${describe(e)}), so no report can be relied on`); process.exit(70); };
  process.on('uncaughtException', internal);
  process.on('unhandledRejection', internal);
  const { alone, dir, given, unknown } = parseArgs(process.argv.slice(2));
  if (alone === '--version') {
    console.log(versionLine());
    process.exit(0);
  }
  const hasOut = given.has('--out');
  const out = hasOut ? given.get('--out') : null;
  const hasLive = given.has('--live');
  const liveUrl = hasLive ? given.get('--live') : null;
  const usage = (why) => { console.error(USAGE); if (why) console.error(why); process.exit(64); };
  if (!dir || (hasOut && (!out || out.startsWith('--'))) || unknown) usage();
  if (hasLive && parseTarget(liveUrl).usage) usage(parseTarget(liveUrl).usage);
  const copy = given.has('--in-copy') ? given.get('--in-copy') ?? '' : null;
  const unfollowed = given.has('--unfollowed-writes') ? given.get('--unfollowed-writes') : undefined;
  if (given.has('--unfollowed-writes') && (!['leave', 'only'].includes(unfollowed) || copy === null)) usage('--unfollowed-writes takes leave or only, and needs --in-copy');
  const liveDb = given.has('--live-db');
  const handOver = given.has('--hand-over') ? given.get('--hand-over') : null;
  const handedAt = given.has('--handed') ? given.get('--handed') : null;
  if (given.has('--hand-over') && (!handOver || handOver.startsWith('--') || hasLive || liveDb)) usage('--hand-over takes a file, and is for a run that sends nothing');
  // What may be sent is judged there for a copy alone.
  if (given.has('--handed') && (!handedAt || handedAt.startsWith('--') || copy === null || !given.has('--requests-only'))) usage('--handed takes a file, and needs --in-copy and --requests-only');
  const requestsOnly = given.has('--requests-only');
  const places = given.has('--places');
  if (places && (hasLive || liveDb)) usage('--places is for a run that sends nothing');
  if (requestsOnly && (!hasLive || liveDb)) usage('--requests-only needs --live, and goes with no --live-db');
  if (liveDb && !process.env[LIVE_DB_VAR]) usage(`--live-db needs ${LIVE_DB_VAR} set to the postgres:// URL of the owner's database on this machine`);
  if (liveDb && parseDatabaseUrl(process.env[LIVE_DB_VAR]).usage) usage(`${LIVE_DB_VAR}: ${parseDatabaseUrl(process.env[LIVE_DB_VAR]).usage}`);
  const time = given.has('--time') ? given.get('--time') : null;
  if (time !== null && !(/^\d{2,5}$/.test(time ?? '') && Number(time) >= 10 && Number(time) <= 86400)) usage('--time takes whole seconds, from 10 to 86400');
  // Since the process started, as whoever waits for it counts.
  if (time !== null) giveTime(Number(time), 0, requestsOnly);
  const outProblem = hasOut && unwritable(out);
  if (outProblem) { console.error(`--out ${out}: ${outProblem}`); process.exit(64); }
  const handProblem = handOver && unwritable(handOver);
  if (handProblem) { console.error(`--hand-over ${handOver}: ${handProblem}`); process.exit(64); }
  let handed = null;
  if (handedAt) try { handed = statSync(handedAt).size > MOST ? '' : readFileSync(handedAt, 'utf8'); } catch (e) { console.error(`--handed ${handedAt}: it cannot be read (${e.code ?? e.message})`); process.exit(64); }
  const toFile = (text) => { if (text === null) console.error(`--hand-over ${handOver}: not written, since it would be larger than ${MOST / 2 ** 20} MB`); else writeFileSync(handOver, text, { mode: 0o600 }); };
  const path = out ?? join(ROOT, 'dist', 'reports', basename(resolve(dir)) || 'root', 'report.json');
  let r;
  try { r = liveDb ? await scanLiveDb(dir, { liveUrl, copy, unfollowed }) : hasLive || copy !== null ? await scanWithLive(dir, { liveUrl, copy, requestsOnly, unfollowed, handed }) : scan(dir, { places, handOver: handOver && toFile }); } catch (e) { internal(e, 'the scan'); }
  try { write(path, r); } catch (e) { internal(e, `writing the report to ${relative(process.cwd(), path) || path}`); }
  // Piped into head: it closes early, and the report is already on disk.
  process.stdout.on('error', (e) => (e.code === 'EPIPE' ? process.exit(exitCode(r)) : internal(e, 'writing the output')));
  for (const f of r.findings) {
    const loc = f.where.locations?.[0];
    console.log(`${f.severity.padEnd(7)} ${f.check}  ${loc ? `${loc.file}:${loc.line ?? ''}` : ''}  ${f.message}`);
  }
  const info = r.findings.length - failing(r).length;
  // Conditions that could not be evaluated, counted whatever their
  // severity: "nothing found" and "nothing found, 3 unchecked" differ.
  const unverified = r.findings.filter((f) => f.kerckhoffs?.unverified).length;
  const skipped = r.kerckhoffs?.scope?.skipped ?? 0;
  const { partly = 0, short = [] } = r.kerckhoffs?.scope ?? {};
  if (partly) console.log(`\nRead in part, so something there may have been missed:\n${short.map((n) => `  ${n}`).join('\n')}\n`);
  console.log(`${r.status}${partly ? `, ${partly} place${partly === 1 ? '' : 's'} read in part` : ''}: ${r.findings.length} finding(s)${info ? `, ${info} of them info, which do not fail the run` : ''}${unverified ? `; ${unverified} can't be verified, a policy condition Kerckhoffs can't evaluate` : ''}${skipped ? `; ${skipped} binary file(s) skipped, named in the report` : ''}${r.reason ? ` (${r.reason})` : ''}. Report: ${relative(process.cwd(), path)}`);
  // A pipe on macOS is written later, and exit() drops what still waits.
  process.stdout.write('', () => process.exit(exitCode(r)));
}
