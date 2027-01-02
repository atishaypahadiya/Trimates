// Unit cases for what the L07 fixture does not cover: other ways of
// importing and configuring each client, the shapes a fix must handle, and
// controls for per-file isolation; and for n-plus-one and per-row-writes,
// the handlers and shapes the L01 fixtures do not cover. Each case writes a
// small subject to dist/unit/<case>/ and scans it with the checks it is
// about (no-timeout unless it says otherwise).
//
// Usage: node scripts/unit-test.js           exit 0 when every case holds

import { writeFileSync, mkdirSync, rmSync, readFileSync, cpSync, existsSync, symlinkSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { CHECKS as EVERY_CHECK, namesOf, scan } from '../lib/erlang.js';
import { harmOf, KINDS } from '../lib/harm.js';
import { apply, syntaxErrors, fileOf } from '../lib/fix.js';
import { describe, Plain } from '../lib/isolate.js';
import * as TJ from '../lib/trace-judge.js';
import * as TIMING from '../lib/timing.js';
const { declaredWaits } = TIMING;
import * as LOCK from '../lib/itten-lock.js';
import * as GUARD from '../lib/load-guard.js';
import { warmupFor, FALLBACK_WARMUP } from '../lib/scope.js';
import { scenario } from '../lib/k6-scenario.js';
import { scenario as k6Scenario } from '../lib/k6-scenario.js';
import { score, passed as pairPasses } from '../core/fixture-score.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'unit');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

rmSync(OUT, { recursive: true, force: true });
let n = 0;
function subject(files) {
  const dir = join(OUT, String(++n).padStart(2, '0'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
const scanOf = (dir, only = ['no-timeout'], weigh = false) => scan(dir, { only, weigh });
const summary = (r) => r.findings.map((f) => `${f.severity} ${f.where.locations[0].file}:${f.where.locations[0].line} ${f.erlang.fix.kind}`).join('; ') || 'none';

// expect: a list of [severity, file, line, fix kind] in report order, or [].
function expectFindings(name, files, expect, only) {
  const r = scanOf(subject(files), only);
  const got = r.findings.map((f) => [f.severity, f.where.locations[0].file, f.where.locations[0].line, f.erlang.fix.kind]);
  ok(name, r.status === 'complete' && JSON.stringify(got) === JSON.stringify(expect), `${r.status}; got ${summary(r)}`);
  return r;
}

// An auto fix must apply, parse, and leave nothing reported.
function expectAutoFixHolds(name, files, only) {
  const dir = subject(files);
  const before = scanOf(dir, only);
  const f = before.findings[0];
  if (!f || f.erlang.fix.kind !== 'auto') { ok(name, false, `no auto fix: ${summary(before)}`); return; }
  const fixed = `${dir}-fixed`;
  cpSync(dir, fixed, { recursive: true });
  apply(fixed, [f.erlang.fix]);
  const file = fileOf(f.erlang.fix.edits[0]);
  const text = readFileSync(join(fixed, file), 'utf8');
  const after = scanOf(fixed, only);
  ok(name, !syntaxErrors(file, text).length && after.status === 'complete' && after.findings.length === 0, `${text.trim().split('\n').find((l) => /timeout|signal|Many\(/.test(l))?.trim()}; after: ${summary(after)}`);
}

console.log('Clients and how they are imported');
expectFindings('CommonJS require of axios: axios.get with no timeout is an error', {
  'a.js': "const axios = require('axios');\nmodule.exports = (u) => axios.get(u);\n",
}, [['error', 'a.js', 2, 'auto']]);
expectFindings('A named import of Pool from pg, with no config: an error with an auto fix', {
  'db.js': "import { Pool } from 'pg';\nexport const pool = new Pool();\n",
}, [['error', 'db.js', 2, 'auto']]);
expectFindings('fetch imported from undici is checked like the global', {
  'u.js': "import { fetch } from 'undici';\nexport const f = (u) => fetch(u);\n",
}, [['error', 'u.js', 2, 'auto']]);
expectFindings('A function named fetch imported from the project is not a network call', {
  'my.js': 'export function fetch(k) { return k; }\n',
  'use.js': "import { fetch } from './my.js';\nexport const g = () => fetch('k');\n",
}, []);
expectFindings('fetch(new Request(url, { signal: AbortSignal.timeout(ms) })) is bounded', {
  'r.js': 'export const f = (u) => fetch(new Request(u, { signal: AbortSignal.timeout(1000) }));\n',
}, []);
expectFindings('An options object declared elsewhere in the module, with a signal, is followed', {
  'o.js': 'const opts = { signal: AbortSignal.timeout(1000) };\nexport const f = (u) => fetch(u, opts);\n',
}, []);
expectFindings('An options object changed after it is declared cannot be judged: info', {
  'm.js': 'export function f(u, s) {\n  const opts = {};\n  opts.signal = s;\n  return fetch(u, opts);\n}\n',
}, [['info', 'm.js', 4, 'guided']]);

console.log('\nDefaults and instances');
expectFindings('axios.defaults.timeout set anywhere bounds the default instance', {
  'setup.js': "import axios from 'axios';\naxios.defaults.timeout = 5000;\n",
  'use.js': "import axios from 'axios';\nexport const f = (u) => axios.get(u);\n",
}, []);
expectFindings('instance.defaults.timeout bounds that instance', {
  'c.js': "import axios from 'axios';\nexport const api = axios.create({ baseURL: 'x' });\napi.defaults.timeout = 2000;\nexport const f = () => api.get('/y');\n",
}, []);
expectFindings('An explicit timeout: 0 on axios is no timeout; the fix is guided, not an edit over the owner\'s value', {
  'z.js': "import axios from 'axios';\nexport const f = (u) => axios.get(u, { timeout: 0 });\n",
}, [['error', 'z.js', 2, 'guided']]);
expectFindings('A got instance extended from one with a request timeout is bounded', {
  'g.js': "import got from 'got';\nconst a = got.extend({ timeout: { request: 1000 } });\nconst b = a.extend({ prefixUrl: 'x' });\nexport const f = () => b.get('y');\n",
}, []);
expectFindings('An axios instance no call uses is not reported', {
  'i.js': "import axios from 'axios';\nexport const unused = axios.create({ baseURL: 'x' });\n",
}, []);

console.log('\nnode:http, and fetch inside helpers');
expectFindings('http.request with req.setTimeout on the request is bounded', {
  'h.js': "import http from 'node:http';\nexport function f(u) {\n  const req = http.request(u);\n  req.setTimeout(1000, () => req.destroy());\n  return req;\n}\n",
}, []);
expectFindings('req.setTimeout(ms) with no callback and no handler only emits an event: a warning, auto-fixed', {
  'h.js': "import https from 'node:https';\nexport function f(url) {\n  const req = https.get(url);\n  req.setTimeout(1000);\n  return req;\n}\n",
}, [['warning', 'h.js', 3, 'auto']]);
expectFindings('A timeout option with a named handler function that destroys the request is bounded', {
  'h.js': "import http from 'node:http';\nfunction giveUp() { this.destroy(); }\nexport const f = (url) => http.get(url, { timeout: 500 }).on('timeout', giveUp);\n",
}, []);
expectAutoFixHolds('A timeout option and no handler: a destroying handler is chained on the call', { 'h.js': "import http from 'node:http';\nexport const f = (url) => http.get(url, { timeout: 500 });\n" });
expectFindings('https.get(url) on a parameter named for a URL, with no options: an error', {
  'h.js': "import https from 'node:https';\nexport const f = (targetUrl, cb) => https.get(targetUrl, cb);\n",
}, [['error', 'h.js', 2, 'guided']]);
expectFindings('https.get(x) where x is a parameter that could be options: info, not a guess', {
  'h.js': "import https from 'node:https';\nexport const f = (x, cb) => https.get(x, cb);\n",
}, [['info', 'h.js', 2, 'guided']]);
expectFindings('A helper whose signal is a parameter: judged at each caller; shorthand { signal } is followed', {
  'h.js': 'export function get(u, signal) {\n  return fetch(u, { signal });\n}\n',
  'a.js': "import { get } from './h.js';\nexport const bad = () => get('x');\nexport const good = () => get('y', AbortSignal.timeout(1000));\n",
}, [['error', 'a.js', 2, 'guided']]);
expectFindings('A helper whose signal comes from a parameter, and nothing calls it: info', {
  'h.js': 'export function get(u, options) {\n  return fetch(u, options);\n}\n',
}, [['info', 'h.js', 2, 'guided']]);

console.log('\nFix shapes');
expectAutoFixHolds('fetch(u, {}): the empty options become { signal }', { 'a.js': 'export const f = (u) => fetch(u, {});\n' });
expectAutoFixHolds('fetch(u, { method }) inline: signal added first, same line', { 'a.js': "export const f = (u) => fetch(u, { method: 'GET' });\n" });
expectAutoFixHolds('axios.post(u, data): the config argument is appended', { 'a.js': "import axios from 'axios';\nexport const f = (u, d) => axios.post(u, d);\n" });
expectAutoFixHolds('new Pool({ ... }) over several lines: the settings go on a line of their own', { 'a.js': "import pg from 'pg';\nexport const p = new pg.Pool({\n  max: 2,\n});\n" });
expectAutoFixHolds('axios.create() with no config gets one', { 'a.js': "import axios from 'axios';\nconst api = axios.create();\nexport const f = () => api.get('/x');\n" });
expectFindings('fetch(u,) with a trailing comma: guided, not edited', { 'a.js': 'export const f = (u) => fetch(u,);\n' }, [['error', 'a.js', 1, 'guided']]);
{
  let threw = '';
  try { apply(OUT, [{ kind: 'guided', locations: [{ file: 'a.js', line: 1 }], note: 'x' }]); } catch (e) { threw = e.message; }
  ok('apply refuses a guided fix', /only auto fixes/.test(threw));
  try { threw = ''; apply(OUT, [{ kind: 'auto', edits: [{ file: 'dist/a.js', line: 1, column: 1, length: 0, replace: 'x' }] }]); } catch (e) { threw = e.message; }
  ok('apply refuses an edit to build output', /build output/.test(threw));
}

console.log('\nITTEN\'s timing lock (honoured, never written)');
{
  const dir = join(OUT, 'itten-locks');
  rmSync(dir, { recursive: true, force: true });
  const env = { ITTEN_LOCK_DIR: dir, XDG_STATE_HOME: '/nowhere', HOME: '/nowhere' };
  ok('lockDir: $ITTEN_LOCK_DIR first, then $XDG_STATE_HOME/itten/locks, then $HOME/.local/state/itten/locks', LOCK.lockDir(env) === dir && LOCK.lockDir({ XDG_STATE_HOME: '/x', HOME: '/h' }) === '/x/itten/locks' && LOCK.lockDir({ HOME: '/h' }) === '/h/.local/state/itten/locks');
  ok('a missing directory means no locks', LOCK.locks({ env }).length === 0);
  mkdirSync(dir, { recursive: true });
  const now = Date.parse('2026-11-19T12:00:00Z');
  const lock = (o) => JSON.stringify({ format: LOCK.FORMAT, pid: 4242, phase: 'benchmark', taken: '2026-11-19T11:59:00Z', expires: '2026-11-19T12:10:00Z', project: 'shop', ...o });
  const files = {
    'timing-1.json': lock({}),
    'timing-2.json': lock({ pid: 999999 }),
    'timing-3.json': lock({ expires: '2026-11-19T12:00:00Z' }),
    'timing-4.json': '{ not json',
    'timing-5.json': lock({ format: 'itten-timing-lock/2' }),
    'timing-x.json': lock({}),
    'other.json': lock({}),
  };
  for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
  const before = Object.fromEntries(Object.keys(files).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
  const isAlive = (pid) => pid === 4242;
  const seen = Object.fromEntries(LOCK.locks({ env, now, isAlive }).map((l) => [l.file.split('/').pop(), l.state]));
  ok('only timing-<digits>.json are locks', Object.keys(seen).sort().join() === 'timing-1.json,timing-2.json,timing-3.json,timing-4.json,timing-5.json', JSON.stringify(seen));
  ok('active: parses, the format matches, the pid is alive, now before expires', seen['timing-1.json'] === 'active');
  ok('stale: the pid is dead', seen['timing-2.json'] === 'stale');
  ok('stale: now at expires', seen['timing-3.json'] === 'stale');
  ok('a file that cannot be parsed counts as active', seen['timing-4.json'] === 'active');
  ok('a lock in another format, live pid, future expiry, counts as active (docs/decisions.md, Q5)', seen['timing-5.json'] === 'active');
  ok('describe names the file, phase, project, pid and expiry', /timing-1\.json: Itten benchmark run of shop, pid 4242, until 2026-11-19T12:10:00Z/.test(LOCK.describe(LOCK.active({ env, now, isAlive })[0])));
  const t0 = Date.now();
  const lines = [];
  const waitLog = join(OUT, 'lock-waits.jsonl');
  rmSync(waitLog, { force: true });
  const held = await LOCK.waitForNoLock({ env, now, isAlive, limitMs: 1500, log: (l) => lines.push(l), logFile: waitLog, label: 'unit' });
  const rec = existsSync(waitLog) ? JSON.parse(readFileSync(waitLog, 'utf8').trim().split('\n').at(-1)) : null;
  ok('a wait is logged with the lock\'s phase, taken and expires, then how long it lasted and the total; one JSON line per wait', /^lock-wait: unit: waiting on Itten's lock: phase \S+, taken \S+, expires \S+/.test(lines[0] ?? '') && /waited \d+\.\d s .*limit reached; total waited by this process \d+\.\d s/.test(lines.at(-1) ?? '') && rec?.outcome === 'limit reached' && rec.ms >= 1000 && rec.segments.length >= 1 && 'phase' in rec.segments[0] && 'expires' in rec.segments[0], lines.join(' | '));
  ok('waitForNoLock rereads until its limit, then returns the active lock', !!held && Date.now() - t0 >= 1400, `${Date.now() - t0} ms`);
  ok('nothing in the lock directory is written or deleted', Object.entries(before).every(([f, t]) => existsSync(join(dir, f)) && readFileSync(join(dir, f), 'utf8') === t) && readdirSync(dir).length === Object.keys(files).length);
  for (const f of ['timing-1.json', 'timing-4.json', 'timing-5.json']) rmSync(join(dir, f));
  ok('with only stale and non-lock files left, nothing is active', (await LOCK.waitForNoLock({ env, now, isAlive, limitMs: 0, log: () => {} })) === null);
  // A running Lima VM is waited on like a lock (the owner, 20 November 2026).
  const vmLines = [];
  const vmLog = join(dir, 'vm-waits.jsonl');
  let vmChecks = 0;
  const vmHeld = await LOCK.waitForNoLock({ env, now, isAlive, vms: () => (++vmChecks < 3 ? ['bench-vm'] : []), limitMs: 10_000, log: (l) => vmLines.push(l), logFile: vmLog, label: 'unit-vm' });
  ok('a running Lima VM is waited on, the wait logged with its name, and the wait ends when it stops', vmHeld === null && vmChecks === 3 && /waiting on a running Lima VM, bench-vm \(limactl list\)/.test(vmLines.join('\n')) && /"phase":"Lima VM bench-vm"/.test(readFileSync(vmLog, 'utf8')), vmLines.join('\n'));
  ok('  describe names the VM', LOCK.describe(LOCK.active({ env, now, isAlive, vms: () => ['bench-vm'] }).find((l) => l.vm)) === 'Lima VM bench-vm is running (limactl list)');
  ok('  a caller with its own env and no vms sees no VMs (limactl not consulted)', LOCK.active({ env, now, isAlive }).every((l) => !l.vm));
  rmSync(dir, { recursive: true, force: true });
}

console.log('\nThe load guard: loopback only, within caps');
{
  const refused = (f) => { try { f(); return false; } catch (e) { return e instanceof GUARD.Refused; } };
  ok('checkTarget: a twin on 127.0.0.1 with a port is loaded', GUARD.checkTarget('http://127.0.0.1:41234/orders/1').port === '41234');
  const base = 'http://127.0.0.1:41234';
  const sc = (path, background) => () => scenario({ base, step: { id: 's', path, rate: 1, seconds: 1, ...(background ? { background: { path: background, rate: 1 } } : {}) }, summaryFile: 'x.json', vus: 10 });
  ok('scenario: a path on the twin is written into the script', sc('/orders/1')().includes('http://127.0.0.1:41234/orders/1'));
  ok('scenario: a path that resolves to another host is refused, not only a base that does', refused(sc('//example.com/x')) && refused(sc('http://example.com/x')) && refused(sc('/\\example.com/x')) && refused(sc('orders')));
  ok('scenario: a background path to another host is refused too', refused(sc('/orders/1', '//example.com/x')) && !refused(sc('/orders/1', '/health')));
  ok('checkTarget: ::1 and localhost are loopback too', !refused(() => GUARD.checkTarget('http://[::1]:8080/')) && !refused(() => GUARD.checkTarget('http://localhost:8080/')));
  ok('checkTarget: any other host is refused, with no override', ['http://10.0.0.5:80/', 'http://example.com:80/', 'http://127.0.0.2:80/', 'http://0.0.0.0:80/', 'http://169.254.169.254:80/'].every((u) => refused(() => GUARD.checkTarget(u))));
  ok('checkTarget: https, and a URL with no port, are refused', refused(() => GUARD.checkTarget('https://127.0.0.1:443/')) && refused(() => GUARD.checkTarget('http://127.0.0.1/')));
  ok('profile: CI=true is ci, anything else local', GUARD.profile({ CI: 'true' }) === 'ci' && GUARD.profile({}) === 'local');
  ok('profile: ci-long only in CI and only when asked; the same rate and step caps, a longer run', GUARD.profile({ CI: 'true', ERLANG_LOAD_PROFILE: 'ci-long' }) === 'ci-long' && GUARD.profile({ ERLANG_LOAD_PROFILE: 'ci-long' }) === 'local' && GUARD.CAPS['ci-long'].rate === GUARD.CAPS.ci.rate && GUARD.CAPS['ci-long'].stepSeconds === GUARD.CAPS.ci.stepSeconds && GUARD.CAPS['ci-long'].runSeconds > GUARD.CAPS.ci.runSeconds);
  ok('checkStep: within the local caps', !refused(() => GUARD.checkStep({ id: 's', rate: 150, seconds: 20 }, GUARD.CAPS.local)));
  ok('checkStep: over the local rate or step length is refused; CI allows more', refused(() => GUARD.checkStep({ id: 's', rate: 300, seconds: 10 }, GUARD.CAPS.local)) && refused(() => GUARD.checkStep({ id: 's', rate: 50, seconds: 30 }, GUARD.CAPS.local)) && !refused(() => GUARD.checkStep({ id: 's', rate: 300, seconds: 30 }, GUARD.CAPS.ci)));
  ok('checkStep: a rate or length that is not positive is refused', refused(() => GUARD.checkStep({ id: 's', rate: 0, seconds: 10 }, GUARD.CAPS.ci)) && refused(() => GUARD.checkStep({ id: 's', rate: 10 }, GUARD.CAPS.ci)));
  ok('checkRun: both twins, every repeat: 2 x 3 x 35 s = 210 s', GUARD.checkRun({ steps: [{ id: 'a', rate: 50, seconds: 15 }, { id: 'b', rate: 150, seconds: 20 }] }, GUARD.CAPS.local) === 210);
  ok('checkRun: over the run cap is refused', refused(() => GUARD.checkRun({ repeats: 10, steps: [{ id: 'a', rate: 50, seconds: 20 }, { id: 'b', rate: 50, seconds: 20 }] }, GUARD.CAPS.local)));
  const text = k6Scenario({ base: 'http://127.0.0.1:5000', step: { id: 'past', method: 'GET', path: '/orders/1', rate: 150, seconds: 20, okMs: 500, timeoutMs: 5000 }, summaryFile: '/x/s.json', vus: 400 });
  const slow = scenario({ base, step: { id: 's', path: '/a', rate: 20, seconds: 10, background: { path: '/b', rate: 0.25 } }, summaryFile: 's.json', vus: 50 });
  ok('k6 scenario: a rate under one a second is one request per its interval, since k6 takes whole numbers only (0.25 a second: 1 every 4,000 ms)', /background: \{ executor: 'constant-arrival-rate', exec: 'background', rate: 1, timeUnit: '4000ms'/.test(slow) && /step: \{ executor: 'constant-arrival-rate', rate: 20, timeUnit: '1s'/.test(slow), slow.split('\n').filter((l) => /executor/.test(l)).join(' '));
  ok('k6 scenario: an open model at the step\'s rate, to the twin only', text.includes("executor: 'constant-arrival-rate', rate: 150") && text.includes("duration: '20s'") && text.includes('"http://127.0.0.1:5000/orders/1"') && text.includes('maxVUs: 400'));
  ok('k6 scenario: a target that is not loopback is refused before any script is written', refused(() => k6Scenario({ base: 'http://203.0.113.9:80', step: { id: 'x', path: '/', rate: 1, seconds: 1 }, summaryFile: 'x', vus: 1 })));
}

console.log('\nThe load judge (shedding), on recorded runs');
{
  const form = join(OUT, 'load-l12');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'load']) cpSync(join(ROOT, 'fixtures', 'L12-no-load-shedding', d), join(form, d), { recursive: true });
  const out = join(form, 'out');
  // A step's record: ok, late, refused and failed out of rate x seconds.
  const step = (id, rate, seconds, [okN, late, refused, failed], env = { load1: 0.5 }) => ({ id, method: 'GET', path: '/orders/1', route: '/orders/:id', rate, seconds, interrupted: false, counts: { requests: okN + late + refused + failed, ok: okN, late, refused, failed, dropped: 0 }, served: { medMs: 100, p90Ms: 150, p99Ms: late ? 2100 : 180, maxMs: 2200 }, refusals: refused ? { medMs: 2, p90Ms: 3, p99Ms: 4, maxMs: 9 } : null, samples: [], environment: { before: { load1: env.load1, cpus: 8 }, after: { load1: env.load1, cpus: 8, cooledAfterS: env.cooled === false ? null : 5 } } });
  const run = (twins) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', k6: 'k6 v2.3.0', fixture: 'L12', form: 'express', repeats: twins }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: r.stdout + r.stderr, planted: existsSync(join(out, 'planted', 'report.json')) ? JSON.parse(readFileSync(join(out, 'planted', 'report.json'), 'utf8')) : null };
  };
  const queued = (k, env) => ({ planted: { steps: [step('below', 50, 15, [745, 0, 0, 5], env), step('past', 150, 20, [30 + k, 1960, 0, 1010 - k], env)] }, clean: { steps: [step('below', 50, 15, [750, 0, 0, 0], env), step('past', 150, 20, [1990 - k, 0, 1010 + k, 0], env)] } });
  const good = run([0, 3, 7, 11, 15].map((k) => queued(k)));
  const f = good.planted?.findings[0];
  ok('shedding: the queueing twin is reported, the capped twin is not', good.code === 0 && /PASS  L12 express load planted: 1\/1/.test(good.text) && /PASS  L12 express load clean: 0/.test(good.text), good.text.trim());
  ok('  the capped twin\'s refusals past the knee are declared (cleanFailures on the step), and its control step is checked', /^PASS  L12 express load acceptance: the clean twin fails no request  \(1 step\(s\), 5 repeat\(s\); not checked, failures declared in load.json: past\)/m.test(good.text), good.text.trim());
  const shedBelow = run([0, 3, 7, 11, 15].map((k) => { const q = queued(k); q.clean.steps[0] = step('below', 50, 15, [748, 0, 2, 0]); return q; }));
  ok('  a capped twin that refuses below the knee fails the form', shedBelow.code === 1 && /^FAIL  L12 express load acceptance: the clean twin fails no request  \(failed or refused: step below in 5 of 5/m.test(shedBelow.text), shedBelow.text.trim());
  ok('  linked to the static finding by symbol, with load in its detection and its fingerprint unchanged', !!f && f.detection.includes('static') && f.detection.includes('load') && f.fingerprint === scan(join(form, 'planted')).findings.find((s) => s.check === 'no-load-shedding')?.fingerprint, f && JSON.stringify(f.detection));
  ok('  the measured shares are in erlang.load, never in the fingerprint', !!f && f.erlang.load.samples.length === 5 && f.erlang.load.timing.reliable === true && !/\d\.\d/.test(f.fingerprint), f?.fingerprint);
  // The relative timing rule (Q8): five pairs, all, none, or a mix.
  const busy = run([0, 3, 6, 9, 12].map((k) => queued(k, { load1: 6 })));
  ok('relative rule: on a busy machine, five pairs that all show the gap: a failing finding, the load averages recorded only', busy.code === 0 && /PASS  L12 express load planted: 1\/1/.test(busy.text) && /load before 6\/8 CPUs/.test(busy.text), busy.text);
  const wide = run([0, 100, 200, 300, 400].map((k) => queued(k)));
  ok('  a spread of 51% with every pair over the bar: a failing finding (spread recorded, not consulted)', wide.code === 0 && /PASS  L12 express load planted: 1\/1/.test(wide.text) && /spread 5\d\.\d%/.test(wide.text), wide.text);
  const hot = run([0, 3, 6, 9, 12].map((k) => queued(k, { load1: 0.5, cooled: false })));
  ok('  a load average that never cooled is recorded, not a gate', hot.code === 0 && /never cooled/.test(hot.text), hot.text);
  const onePair = run([0, 3, 6, 9, 12].map((k) => { const q = queued(k); if (k === 9) q.planted = queued(k).clean; return q; }));
  ok('  a pair that does not show the gap: info, timing unreliable, 4 of 5, and the form is UNRELIABLE (exit 3), never a pass', onePair.code === 3 && /UNRELIABLE  L12 express load planted: .*4 of 5 repeats cleared the threshold/.test(onePair.text) && !/^PASS  L12 express load planted/m.test(onePair.text), onePair.text);
  const three = run([0, 7, 15].map((k) => queued(k)));
  ok('  three pairs are too few: UNRELIABLE, fewer than 5', three.code === 3 && /3 repeat\(s\), fewer than 5/.test(three.text), three.text);
  const same = run([0, 3, 6, 9, 12].map((k) => { const q = queued(k); return { planted: q.clean, clean: q.clean }; }));
  ok('  the control: no pair shows the gap: no finding, the defect missed, no clean false positive', same.code === 1 && /missed no-load-shedding step past/.test(same.text) && /PASS  L12 express load clean: 0/.test(same.text), same.text.trim());
  const broken = run([0, 3, 7, 11, 15].map((k) => { const q = queued(k); q.clean.steps[0] = step('below', 50, 15, [300, 450, 0, 0]); return q; }));
  ok('shedding: a twin that is late below the knee stops the judge: the form is wrong', broken.code !== 0 && /below the knee: the fixture or its load form is wrong/.test(broken.text), broken.text.trim().slice(0, 300));
  rmSync(form, { recursive: true, force: true });
}

console.log('\nThe load judge (compare), on recorded runs');
{
  const form = join(OUT, 'load-l08');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'load']) cpSync(join(ROOT, 'fixtures', 'L08-pool-exhaustion', d), join(form, d), { recursive: true });
  const out = join(form, 'out');
  const step = (id, route, failed, k = 0) => ({ id, method: id === 'getOrder' ? 'GET' : 'POST', path: '/x', route, rate: 20, seconds: 10, interrupted: false, counts: { requests: 200, ok: 200 - failed - k, late: k, refused: 0, failed, dropped: 0 }, served: { medMs: 510, p90Ms: 600, p99Ms: 900, maxMs: 1000 }, refusals: null, samples: [], environment: { before: { load1: 0.5, cpus: 8 }, after: { load1: 0.5, cpus: 8, cooledAfterS: 5 } } });
  const run = (planted, clean) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', fixture: 'L08', form: 'fastify', repeats: [0, 1, 2].map((k) => ({ planted: { steps: planted(k) }, clean: { steps: clean(k) } })) }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const held = (k) => [step('getOrder', '/orders/:id', 0), step('payOrder', '/orders/:id/pay', 100 + k), step('shipOrder', '/orders/:id/ship', 98 + k)];
  const released = () => [step('getOrder', '/orders/:id', 0), step('payOrder', '/orders/:id/pay', 0), step('shipOrder', '/orders/:id/ship', 0)];
  const good = run(held, released);
  ok('compare: requests failing to get a connection, on the two routes that call out, in the planted twin only', good.code === 0 && /planted: 2\/2/.test(good.text) && /clean: 0/.test(good.text), good.text);
  const alike = run(released, released);
  ok('  the control: twins that both release in time give nothing, and both defects are missed', alike.code === 1 && /missed pool-exhaustion step payOrder; missed pool-exhaustion step shipOrder/.test(alike.text), alike.text);
  const busyStep = (id, route, failed) => { const s = step(id, route, failed); s.environment = { before: { load1: 6, cpus: 8 }, after: { load1: 6, cpus: 8, cooledAfterS: null } }; return s; };
  const busy = run((k) => [busyStep('getOrder', '/orders/:id', 0), busyStep('payOrder', '/orders/:id/pay', 100 + k * 9), busyStep('shipOrder', '/orders/:id/ship', 98 + k * 9)], () => released().map((s) => busyStep(s.id, s.route, 0)));
  ok('compare: a share of failed requests is exempt from the timing rule: on a busy machine, with an 18% spread, still failing findings (exit 0)', busy.code === 0 && /planted: 2\/2/.test(busy.text) && /exempt from the timing rule/.test(busy.text), busy.text);
  // A count's repeats agree on the verdict (0.2.1): a mix fails the form and
  // lists each repeat's count. A timed mix stays info (the relative rule).
  ok('  count agreement: repeats that all clear, or none, print no agreement line', !/count agreement/.test(good.text) && !/count agreement/.test(alike.text), good.text);
  const mixed = run((k) => [step('getOrder', '/orders/:id', 0), step('payOrder', '/orders/:id/pay', k === 1 ? 0 : 100 + k), step('shipOrder', '/orders/:id/ship', 98 + k)], released);
  ok('  a planted count that clears in 2 of 3 repeats: found on its median, and the form fails with each repeat\'s count', mixed.code === 1 && /planted: 2\/2/.test(mixed.text) && /^FAIL  L08 fastify load count agreement  \(planted step payOrder \(failed, needs [\d.]+x and [\d.]+\): 2 of 3 repeats clear the bar; this twin \[0\.5,0,0\.51\] against the other twin's \[0,0,0\]; a count does not depend on the machine/m.test(mixed.text), mixed.text);
  const mixedDecoy = run((k) => [step('getOrder', '/orders/:id', k === 2 ? 90 : 0), ...held(k).slice(1)], released);
  ok('  a decoy count that clears in 1 of 3 repeats is outvoted on the median, and still fails the form', mixedDecoy.code === 1 && !/decoy reported/.test(mixedDecoy.text) && /^FAIL  L08 fastify load count agreement  \(planted step getOrder \(failed, .*1 of 3 repeats clear the bar; this twin \[0,0,0\.45\]/m.test(mixedDecoy.text), mixedDecoy.text);
  const decoy = run((k) => [step('getOrder', '/orders/:id', 90 + k), ...held(k).slice(1)], released);
  ok('  a decoy step that fails in the planted twin only is a false positive', decoy.code === 1 && /decoy reported: pool-exhaustion STB-09 getOrder/.test(decoy.text), decoy.text);
  rmSync(form, { recursive: true, force: true });
}
{
  // L09: a cheap route's late share while a heavy one runs beside it; the
  // finding is about the heavy route.
  const form = join(OUT, 'load-l09');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'load']) cpSync(join(ROOT, 'fixtures', 'L09-blocking-work', d), join(form, d), { recursive: true });
  // These cases exercise the judge's late-share margins and a background
  // declared for the planted twin, on the export step as the form had it
  // through 0.3.0 (2 exports a second, judged on the avatars' late share).
  // The form as it is now is judged further down.
  {
    const at = join(form, 'load', 'load.json');
    const spec = JSON.parse(readFileSync(at, 'utf8'));
    const e = spec.steps.find((x) => x.id === 'export');
    Object.assign(e, { metric: 'late-share', floor: 0.3, cleanMax: 0.05, plantedBackgroundFailures: 'Blocking work: at 2 a second the planted twin\'s own exports queue past k6\'s timeout.', background: { ...e.background, rate: 2 } });
    delete e.measure;
    writeFileSync(at, JSON.stringify(spec, null, 2));
  }
  const out = join(form, 'out');
  // signup is judged on the event loop's longest stretch (loop.maxMs): about
  // 175 ms where the hashing runs on the main thread, 4 ms where it does not.
  const step = (id, late) => ({ id, method: 'GET', path: '/avatars/1', route: '/avatars/:id', rate: 20, seconds: 10, interrupted: false, ...(id === 'signup' ? { loop: { maxMs: late > 20 ? 170 + (late % 10) : 4, meanMs: 1 } } : {}), counts: { requests: 200, ok: 200 - late, late, refused: 0, failed: 0, dropped: 0 }, served: { medMs: 5, p90Ms: 9, p99Ms: 20, maxMs: 30 }, refusals: null, samples: [], environment: { before: { load1: 0.5, cpus: 8 }, after: { load1: 0.5, cpus: 8, cooledAfterS: 5 } } });
  const run = (planted) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    const clean = () => ['signup', 'login', 'export', 'codes'].map((id) => step(id, 4));
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', fixture: 'L09', form: 'express', repeats: [0, 1, 2, 3, 4].map((k) => ({ planted: { steps: planted(k) }, clean: { steps: clean() } })) }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim(), report: JSON.parse(readFileSync(join(out, 'planted', 'report.json'), 'utf8')) };
  };
  const good = run((k) => [step('signup', 180 + k), step('login', 190 + k), step('export', 150 + k), step('codes', 4)]);
  const routes = good.report.findings.filter((f) => f.severity !== 'info').map((f) => f.where.endpoints?.[0]?.route ?? f.erlang?.route ?? JSON.stringify(f.where)).join(' ');
  ok('compare with a background: the loop held while signup runs, avatars late while login and export run, reported on those routes, not on /avatars', good.code === 0 && !/avatars/.test(routes), `${good.text}\n${routes}`);
  const alike = run(() => ['signup', 'login', 'export', 'codes'].map((id) => step(id, 4)));
  ok('  the control: twins whose avatars are never late give nothing, and the three defects are missed', alike.code === 1 && /0\/3/.test(alike.text), alike.text);
  const near = run((k) => [step('signup', 180 + k), step('login', 190 + k), step('export', 150 + k), step('codes', 40)]);
  ok('  decoy margin: a decoy step late 0.2 of the time, under the 0.3 floor but over half of it and over half the ratio, is not reported yet fails the form', near.code === 1 && /^DECOY  L09 express load planted step codes \(late-share\): .*OVER on the median/m.test(near.text) && /^FAIL  L09 express load decoy margin/m.test(near.text) && !/decoy reported/.test(near.text), near.text);
  ok('  with every decoy under half way, the margin lines pass', /^DECOY  L09 express load clean step codes \(late-share\): \[0\.02,/m.test(good.text) && !/OVER/.test(good.text), good.text);
  // Planted margin: export late 0.75 of the time keeps it (0.6 is twice the
  // 0.3 floor); late 0.5 clears the bar, is found, and fails the margin.
  ok('  planted margin: defects clearing every condition by 2x print PLANTED lines and pass', /^PLANTED  L09 express load planted step export \(late-share\): \[0\.75,/m.test(good.text) && !/SHORT/.test(good.text), good.text);
  const thin = run((k) => [step('signup', 180 + k), step('login', 190 + k), step('export', 100), step('codes', 4)]);
  ok('  a planted share of 0.5, over the 0.3 bar but under twice it, is found and fails the planted margin (exit 1)', thin.code === 1 && /^PASS  L09 express load planted: 3\/3/m.test(thin.text) && /^PLANTED  L09 express load planted step export \(late-share\): \[0\.5,.*twice the floor 0\.6.*SHORT on the median/m.test(thin.text) && /^FAIL  L09 express load planted margin/m.test(thin.text), thin.text);
  // The median rule (the owner, 20 November 2026): one pair past the margin
  // but inside the bar is an OUTLIER, printed, not failed.
  const onePlanted = run((k) => [step('signup', 180 + k), step('login', 190 + k), step('export', k === 2 ? 100 : 150 + k), step('codes', 4)]);
  ok('  one planted pair at 0.5 (over the bar, under the margin), the others 0.75: an OUTLIER with its load averages, not failed', onePlanted.code === 0 && /^OUTLIER  L09 express load planted step export \(late-share\): short of the planted margin but clearing the bar \(not failed\): pair 3: 0\.5 against 0\.02; load /m.test(onePlanted.text) && !/SHORT|BELOW/.test(onePlanted.text), onePlanted.text);
  const oneDecoy = run((k) => [step('signup', 180 + k), step('login', 190 + k), step('export', 150 + k), step('codes', k === 1 ? 40 : 4)]);
  ok('  one decoy pair late 0.2 (past half the floor, under the bar), the others 0.02: an OUTLIER, not failed', oneDecoy.code === 0 && /^OUTLIER  L09 express load planted step codes \(late-share\): past the decoy margin but inside the bar \(not failed\): pair 2: 0\.2 against 0\.02/m.test(oneDecoy.text) && !/OVER|REACHED/.test(oneDecoy.text), oneDecoy.text);
  // The planted twin answers every request (the owner, 20 November 2026),
  // unless load.json says why failures belong to the step or the form.
  const failing = (st, n) => ({ ...st, counts: { ...st.counts, ok: st.counts.ok - n, failed: n } });
  const fellOver = run((k) => [step('signup', 180 + k), step('login', 190 + k), failing(step('export', 150 + k), k === 2 ? 14 : 0), step('codes', 4)]);
  ok('  a planted step that failed requests in one repeat, with no plantedFailures: the form fails, naming the repeat', fellOver.code === 1 && /^FAIL  L09 express load acceptance: the planted twin fails no request  \(failed or refused: step export in 1 of 5 repeat\(s\): repeat 3 14 of 200/m.test(fellOver.text), fellOver.text);
  const declared = run((k) => [step('signup', 180 + k), failing(step('login', 190 + k), 1), step('export', 150 + k), step('codes', 4)]);
  ok('  failures on a step whose load.json gives plantedFailures (L09 login, a request held past k6\'s timeout): not checked, the form passes', declared.code === 0 && /^PASS  L09 express load acceptance: the planted twin fails no request  \(3 step\(s\), 5 repeat\(s\); not checked, failures declared in load.json: login; background failures declared: export\)/m.test(declared.text), declared.text);
  // The clean twin answers too, and so does a step's background (0.2.1): the
  // trace stops on any status of 400 or over, and so does the load judge.
  const runClean = (clean) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', fixture: 'L09', form: 'express', repeats: [0, 1, 2, 3, 4].map((k) => ({ planted: { steps: [step('signup', 180 + k), step('login', 190 + k), step('export', 150 + k), step('codes', 4)] }, clean: { steps: clean(k) } })) }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const cleanSteps = () => ['signup', 'login', 'export', 'codes'].map((id) => step(id, 4));
  const cleanErrors = runClean((k) => cleanSteps().map((s) => (s.id === 'export' && k === 1 ? failing(s, 3) : s)));
  ok('  a clean twin that failed requests in one repeat: the form fails, naming the step and the repeat', cleanErrors.code === 1 && /^FAIL  L09 express load acceptance: the clean twin fails no request  \(failed or refused: step export in 1 of 5 repeat\(s\): repeat 2 3 of 200; a clean twin that answers errors/m.test(cleanErrors.text) && /^PASS  L09 express load acceptance: the planted twin fails no request/m.test(cleanErrors.text), cleanErrors.text);
  const cleanLogin = runClean((k) => cleanSteps().map((s) => (s.id === 'login' && k === 0 ? failing(s, 1) : s)));
  ok('  plantedFailures on a step covers the planted twin only: the clean twin failing there fails the form', cleanLogin.code === 1 && /^FAIL  L09 express load acceptance: the clean twin fails no request  \(failed or refused: step login in 1 of 5/m.test(cleanLogin.text), cleanLogin.text);
  const background = runClean((k) => cleanSteps().map((s) => (s.id === 'signup' && k === 4 ? { ...s, counts: { ...s.counts, backgroundFailed: 7 } } : s)));
  ok('  a background request answered with an error counts as the step\'s: the form fails, saying how many', background.code === 1 && /^FAIL  L09 express load acceptance: the clean twin fails no request  \(failed or refused: step signup in 1 of 5 repeat\(s\): repeat 5 0 of 200, and 7 of its background's/m.test(background.text), background.text);
  const bgOf = (st, n) => ({ ...st, counts: { ...st.counts, backgroundFailed: n } });
  const exportQueue = run((k) => [step('signup', 180 + k), step('login', 190 + k), bgOf(step('export', 150 + k), k === 2 ? 2 : 1), step('codes', 4)]);
  ok('  background failures a step declares for the planted twin (L09 export, its own exports queueing past k6\'s timeout): not counted, the form passes', exportQueue.code === 0 && /^PASS  L09 express load acceptance: the planted twin fails no request  \(3 step\(s\), 5 repeat\(s\); not checked, failures declared in load.json: login; background failures declared: export\)/m.test(exportQueue.text), exportQueue.text);
  const exportClean = runClean((k) => cleanSteps().map((s) => (s.id === 'export' && k === 0 ? bgOf(s, 1) : s)));
  ok('  the declaration covers the planted twin only: the clean twin\'s background failing on that step fails the form', exportClean.code === 1 && /^FAIL  L09 express load acceptance: the clean twin fails no request  \(failed or refused: step export in 1 of 5 repeat\(s\): repeat 1 0 of 200, and 1 of its background's/m.test(exportClean.text), exportClean.text);
  const exportOwn = run((k) => [step('signup', 180 + k), step('login', 190 + k), failing(bgOf(step('export', 150 + k), 1), k === 0 ? 2 : 0), step('codes', 4)]);
  ok('  and only the background: the step\'s own requests failing still fail the form', exportOwn.code === 1 && /^FAIL  L09 express load acceptance: the planted twin fails no request  \(failed or refused: step export in 1 of 5 repeat\(s\): repeat 1 2 of 200;/m.test(exportOwn.text), exportOwn.text);
  ok('  twins that answer every request pass both acceptance lines', /^PASS  L09 express load acceptance: the planted twin fails no request/m.test(good.text) && /^PASS  L09 express load acceptance: the clean twin fails no request  \(4 step\(s\), 5 repeat\(s\)\)/m.test(good.text), good.text);
  const decoyBar = run((k) => [step('signup', 180 + k), step('login', 190 + k), step('export', 150 + k), step('codes', k === 1 ? 80 : 4)]);
  ok('  one decoy pair late 0.4, past the judge\'s bar: fails outright', decoyBar.code === 1 && /REACHED THE BAR in pair\(s\) 2/.test(decoyBar.text) && /^FAIL  L09 express load decoy margin/m.test(decoyBar.text), decoyBar.text);
  rmSync(form, { recursive: true, force: true });
  // The form as it is: export once every 4 s, judged on the loop's longest
  // stretch like signup, at 3x and 200 ms. On CI the planted twin's gzipSync
  // holds the loop about 670 ms and the clean twin's main thread 20 to 25 ms
  // (run 48569336262).
  for (const d of ['planted', 'clean', 'load']) cpSync(join(ROOT, 'fixtures', 'L09-blocking-work', d), join(form, d), { recursive: true });
  const real = JSON.parse(readFileSync(join(form, 'load', 'load.json'), 'utf8')).steps.find((x) => x.id === 'export');
  ok('L09\'s export step: one export every 4 s, judged on the loop\'s longest stretch at 200 ms, the clean twin held to 100 ms, no failures declared', real.background.rate === 0.25 && real.metric === 'loop-max' && real.floor === 200 && real.cleanMax === 100 && real.measure.includes('loop') && real.plantedBackgroundFailures === undefined, JSON.stringify(real));
  const held = (st, ms) => ({ ...st, loop: { maxMs: ms, meanMs: 1 } });
  const now = (exportPlanted, exportClean = () => 21) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', fixture: 'L09', form: 'express', repeats: [0, 1, 2, 3, 4].map((k) => ({
      planted: { steps: [step('signup', 180 + k), step('login', 190 + k), held(step('export', 30), exportPlanted(k)), step('codes', 4)] },
      clean: { steps: [step('signup', 4), step('login', 4), held(step('export', 0), exportClean(k)), step('codes', 4)] },
    })) }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const found = now((k) => 665 + k);
  ok('  the planted loop held 665 ms an export against 21 ms: found, the margin kept, though the avatars are late only 0.15 of the time', found.code === 0 && /^PASS  L09 express load planted: 3\/3/m.test(found.text) && /^PLANTED  L09 express load planted step export \(loop-max\): \[665,/m.test(found.text) && !/SHORT|OVER/.test(found.text), found.text);
  const thinNow = now(() => 300);
  ok('  held 300 ms, over the 200 ms bar but under twice it: found, and the planted margin fails', thinNow.code === 1 && /^PASS  L09 express load planted: 3\/3/m.test(thinNow.text) && /^PLANTED  L09 express load planted step export \(loop-max\): \[300,.*twice the floor 400.*SHORT on the median/m.test(thinNow.text), thinNow.text);
  // CI run 49994917511: one clean pair stalled at 157 ms among 20s, the planted twin at 660 to 673 ms.
  const stalled = now((k) => [660.0786, 664.2729, 672.6615, 664.7972, 668.4672][k], (k) => [157.0243, 19.5789, 21.1845, 22.4297, 21.3156][k]);
  ok('  one clean pair stalled at 157 ms among 20s: the median, 21 ms, is under the 100 ms bar, the form passes and the pair is named', stalled.code === 0 && /^PASS  L09 express load acceptance: step export, the clean twin's ms, the event loop's longest stretch at most 100 on the median of its pairs  \(clean \[157\.0243,19\.5789,21\.1845,22\.4297,21\.3156\], median 21\.3156; over the bar in pair\(s\) 1\)/m.test(stalled.text) && /^OUTLIER  L09 express load clean step export \(loop-max\): pair 1: 157\.0243, over the clean twin's bar 100; the bar is on the median, 21\.3156/m.test(stalled.text) && /^PASS  L09 express load acceptance: step export, the planted twin's ms, the event loop's longest stretch at least 5 times the clean twin's median in every pair/m.test(stalled.text), stalled.text);
  const cleanHeld = now((k) => 665 + k, (k) => (k < 3 ? 120 + k : 21));
  ok('  the clean twin\'s loop held over 100 ms on the median (120, 121, 122, 21, 21): the form fails on the acceptance line', cleanHeld.code === 1 && /^FAIL  L09 express load acceptance: step export, the clean twin's ms, the event loop's longest stretch at most 100 on the median of its pairs  \(clean \[120,121,122,21,21\], median 120; over the bar in pair\(s\) 1, 2, 3\)/m.test(cleanHeld.text), cleanHeld.text);
  const close = now((k) => (k === 2 ? 400 : 665), () => 90);
  ok('  one planted pair at 400 ms against a clean median of 90, under 5 times it though over the judge\'s 3x: the form fails, the pair named', close.code === 1 && /^FAIL  L09 express load acceptance: step export, the planted twin's ms, the event loop's longest stretch at least 5 times the clean twin's median in every pair  \(planted \[665,665,400,665,665\] against 5 times 90; short in pair\(s\) 3\)/m.test(close.text), close.text);
  rmSync(form, { recursive: true, force: true });
}

console.log('\nThe load judge (heap slope), on recorded runs');
{
  // L05: the heap after a full collection against responses answered, every
  // 2 s through a step; the slope per request, twin against twin.
  const form = join(OUT, 'load-l05');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'load']) cpSync(join(ROOT, 'fixtures', 'L05-memory-growth', d), join(form, d), { recursive: true });
  const out = join(form, 'out');
  const spec = JSON.parse(readFileSync(join(form, 'load', 'load.json'), 'utf8'));
  // A step whose heap grows by perReq bytes a response, plus a wobble.
  const step = ({ id, method = 'GET', path, route }, perReq, k) => ({ id, method, path, route, rate: 100, seconds: 15, interrupted: false, counts: { requests: 1500, ok: 1500, late: 0, refused: 0, failed: 0, dropped: 0 }, served: { medMs: 2, p90Ms: 3, p99Ms: 5, maxMs: 9 }, refusals: null, samples: [], environment: { before: { load1: 6, cpus: 8 }, after: { load1: 6, cpus: 8, cooledAfterS: 5 } }, heap: { points: Array.from({ length: 8 }, (_, j) => ({ t: 2 * j, answered: 200 * j, heapUsed: 9e6 + (perReq.per ?? perReq) * 200 * j + (perReq.noise ? NOISE[j] * perReq.noise : ((j * 7919 + k * 31) % 5) * 300) })) } });
  // Noise with no trend over the step (for fits of low R²), times perReq.noise.
  const NOISE = [0, 9, 2, 7, 1, 8, 3, 6];
  const run = (planted, clean, n = 5) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    const twin = (per, k) => ({ steps: spec.steps.filter((s) => s.metric).map((s) => step(s, per(s.id, k), k)) });
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', fixture: 'L05', form: 'express', repeats: Array.from({ length: n }, (_, k) => ({ planted: twin(planted, k), clean: twin(clean, k) })) }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const clean = (id) => ({ searchProducts: 0, suggest: 200, createOrder: 110, orderLines: 0, placeCart: 0 })[id];
  const planted = (id, k) => ({ searchProducts: 370 + k, suggest: 200, createOrder: 186, orderLines: 0, placeCart: 2400 + 10 * k })[id];
  const good = run(planted, clean);
  ok('heap slope: the cache and the idempotency store are reported on a busy machine (per pair, the relative rule; the load average recorded only); the decoys are not', good.code === 0 && /PASS  L05 express load planted: 2\/2/.test(good.text) && /PASS  L05 express load clean: 0/.test(good.text), good.text);
  ok('  the expected miss (createOrder, about 1.7 times the clean twin) is not reported and does not fail the form', /EXPECTED  L05 express load planted: memory-growth STB-05 step createOrder, below the detection floor .*not found, as documented/.test(good.text), good.text);
  const wide = run((id, k) => (id === 'placeCart' ? 1500 + 400 * k : planted(id, k)), clean);
  ok('  slopes that spread 70% over the pairs, every pair over the bar: still reported (the spread recorded, not consulted)', wide.code === 0 && /PASS  L05 express load planted: 2\/2/.test(wide.text), wide.text);
  const onePair = run((id, k) => (id === 'searchProducts' && k === 3 ? 0 : planted(id, k)), clean);
  ok('  a pair whose slope does not clear: info, timing unreliable, 4 of 5, never a pass; that pair is below the judge\'s bar, so the planted margin fails too (exit 1)', onePair.code === 1 && /UNRELIABLE  L05 express load planted: memory-growth STB-05 step searchProducts: timing unreliable .*4 of 5 repeats cleared/.test(onePair.text) && /^PLANTED  L05 express load planted step searchProducts \(heap-slope\): .*BELOW THE BAR in pair\(s\) 4/m.test(onePair.text), onePair.text);
  // Heap slopes are under both margin tests, on the median (the owner, 20
  // November 2026).
  ok('  heap slope: PLANTED lines for both defects, DECOY lines for the decoy routes, EXPECTED-MISS for createOrder', /^PLANTED  L05 express load planted step placeCart \(heap-slope\)/m.test(good.text) && /^DECOY  L05 express load planted step suggest \(heap-slope\)/m.test(good.text) && /^DECOY  L05 express load clean step placeCart \(heap-slope\)/m.test(good.text) && /^EXPECTED-MISS  L05 express load planted step createOrder/m.test(good.text), good.text);
  const nearSuggest = run((id, k) => (id === 'suggest' ? 330 : planted(id, k)), clean);
  ok('  a decoy slope 1.65 times the clean twin\'s in every pair (under the 3x bar, over half of it): over on the median, the form fails with nothing reported', nearSuggest.code === 1 && /^DECOY  L05 express load planted step suggest \(heap-slope\): .*OVER on the median/m.test(nearSuggest.text) && /^PASS  L05 express load planted: 2\/2/m.test(nearSuggest.text), nearSuggest.text);
  const thinSlope = run(planted, (id) => (id === 'searchProducts' ? 100 : clean(id)));
  ok('  a planted slope 3.7 times the clean twin\'s (over the 3x bar, under 6x): short on the median, the form fails', thinSlope.code === 1 && /^PLANTED  L05 express load planted step searchProducts \(heap-slope\): .*SHORT on the median/m.test(thinSlope.text), thinSlope.text);
  // Fit quality (the owner, 20 November 2026): a pair counts only with a fit
  // of R² 0.5 or better, planted and decoy rows alike.
  const noisyDecoy = run((id, k) => (id === 'orderLines' && k === 4 ? { per: 130, noise: 40000 } : planted(id, k)), clean);
  ok('  R² 0.5: a decoy pair whose slope clears the bar on a fit of R² 0.32 (noise) does not reach it: an OUTLIER, the form passes', noisyDecoy.code === 0 && /^OUTLIER  L05 express load planted step orderLines \(heap-slope\): past the decoy margin but inside the bar \(not failed\): pair 5/m.test(noisyDecoy.text) && !/REACHED/.test(noisyDecoy.text), noisyDecoy.text);
  const noisyPlanted = run((id, k) => (id === 'placeCart' ? { per: 2400, noise: 700000 } : planted(id, k)), clean);
  ok('  R² 0.5: a planted slope 2,400 B/request fitted at R² under 0.5 in every pair is not found (missed)', noisyPlanted.code === 1 && /missed memory-growth step placeCart/.test(noisyPlanted.text), noisyPlanted.text);
  const noisyOne = run((id, k) => (id === 'placeCart' && k === 2 ? { per: 2400, noise: 700000 } : planted(id, k)), clean);
  ok('  R² 0.5: one planted pair fitted under 0.5: info, timing unreliable, 4 of 5, and below the bar for the planted margin', noisyOne.code === 1 && /UNRELIABLE  L05 express load planted: memory-growth STB-05 step placeCart: timing unreliable .*4 of 5 repeats cleared/.test(noisyOne.text) && /BELOW THE BAR in pair\(s\) 3/.test(noisyOne.text), noisyOne.text);
  const three = run(planted, clean, 3);
  ok('  three pairs are too few: unreliable, fewer than 5', three.code === 3 && /3 repeat\(s\), fewer than 5/.test(three.text), three.text);
  const same = run(clean, clean);
  ok('  the control: twins that keep alike give no finding, and both defects are missed', same.code === 1 && /missed memory-growth step searchProducts/.test(same.text) && /missed memory-growth step placeCart/.test(same.text), same.text);
  rmSync(form, { recursive: true, force: true });
}

console.log('\nAn internal failure exits 70');
{
  const out = join(OUT, 'crash');
  rmSync(out, { recursive: true, force: true });
  for (const t of ['planted', 'clean']) { mkdirSync(join(out, t), { recursive: true }); writeFileSync(join(out, t, 'raw.json'), '{'); }
  writeFileSync(join(out, 'raw.json'), '{');
  for (const [label, judge, form] of [['trace judge', 'trace', 'L05-memory-growth'], ['load judge', 'load', 'L05-memory-growth']]) {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', judge, 'judge.js'), join(ROOT, 'fixtures', form), out], { encoding: 'utf8' });
    ok(`${label}: a raw.json that cannot be parsed is a crash: exit 70, not 1`, r.status === 70 && new RegExp(`^${label}: internal failure \\(exit 70\\)`, 'm').test(r.stderr), `exit ${r.status}: ${r.stderr.trim().split('\n')[0]}`);
  }
  rmSync(out, { recursive: true, force: true });
  // A module that throws while it loads: each entry (bin/erlang.js and both
  // judges, which import nothing statically) exits 70, not Node's 1.
  const boot = join(OUT, 'boot');
  rmSync(boot, { recursive: true, force: true });
  for (const [label, entry, real] of [['erlang', 'bin/erlang.js', 'lib/erlang.js'], ['trace judge', 'scripts/trace/judge.js', 'scripts/trace/judge-main.js'], ['load judge', 'scripts/load/judge.js', 'scripts/load/judge-main.js']]) {
    for (const f of [entry, real]) mkdirSync(dirname(join(boot, f)), { recursive: true });
    cpSync(join(ROOT, entry), join(boot, entry));
    writeFileSync(join(boot, real), "throw new Error('broken while loading');\n");
    const r = spawnSync(process.execPath, [join(boot, entry), 'x', 'y'], { encoding: 'utf8' });
    ok(`${entry}: a module that throws while loading exits 70, internal failure`, r.status === 70 && new RegExp(`^${label}: internal failure \\(exit 70\\): Error: broken while loading`).test(r.stderr), `exit ${r.status}: ${r.stderr.trim().split('\n')[0]}`);
  }
  rmSync(boot, { recursive: true, force: true });
}

console.log('\nAbsolute waits: the delay the code declares, not a clock');
{
  // Attempts at 0, 1,003 and 2,005 ms (a busy machine's clock); a 2,000 ms
  // request deadline set with each attempt; a fixed 1,000 ms wait declared.
  const at = [0, 1003.4, 2005.1];
  const deadlines = at.map((a) => ({ ms: 2000, at: a + 0.2 }));
  // A wait that ran: stamped as fired when its delay was up.
  const wait = (ms, set, firedAt = set + ms) => ({ ms, at: set, fired: firedAt });
  const fixed = declaredWaits(at, [...deadlines, wait(1000, 2.1), wait(1000, 1004.9)]);
  ok('a fixed wait is read as declared, 1,000 ms each gap, whatever the clock measured', JSON.stringify(fixed) === '[1000,1000]', JSON.stringify(fixed));
  const jitter = declaredWaits(at, [...deadlines, wait(1.13, 0.9), wait(0, 500), wait(731.2, 1004.9)]);
  ok('  a jittered wait, a draw of 1.13 ms included, is read as drawn; a 0 ms timer is not a wait', JSON.stringify(jitter) === '[1.13,731.2]', JSON.stringify(jitter));
  ok('  a gap with no timer that fired in it is null (not judged: info)', JSON.stringify(declaredWaits(at, deadlines)) === '[null,null]');
  ok('  no timers recorded at all is null', declaredWaits(at, undefined) === null);
  // The four waits that read "wait not observed" on 9 December 2026: each
  // fired just over 1 ms before its set time plus its delay, as Node's
  // millisecond timer clock allows, so the sum fell after the next attempt.
  for (const [next, set, ms] of [[363.17 - 101.10, 0.49, 262.66], [48.24 - 0.12, 0.42, 48.74], [34.846, 0.971, 34.882], [56.25 - 0.17, 0.42, 56.71]]) {
    const got = declaredWaits([0, next], [{ ms: 2000, at: 0.2 }, wait(ms, set, next - 0.3)]);
    ok(`  a ${ms} ms wait that fired before the next attempt at ${next.toFixed(2)} ms is that gap's wait, though set time plus delay is ${(set + ms - next).toFixed(2)} ms after it`, set + ms > next + 1 && JSON.stringify(got) === `[${ms}]`, JSON.stringify(got));
  }
  ok('  control: a timer that had not fired by the next attempt is not the gap\'s wait', JSON.stringify(declaredWaits([0, 50], [{ ms: 49, at: 0.5 }, wait(49, 0.6, 50.4)])) === '[null]');
}

{
  const { waitVerdict } = TIMING;
  const run = (attempts, timers) => ({ attempts, timers });
  const deadline = (a) => ({ ms: 2000, at: a + 0.2 });
  const wait = (ms, set, firedAt = set + ms) => ({ ms, at: set, fired: firedAt });
  const fixed = waitVerdict([run([0, 1001, 2002], [deadline(0), wait(1000, 0.5), deadline(1001), wait(1000, 1001.5)]), run([0, 1003], [wait(1000, 1)])], 20);
  ok('waits: three declared 1,000 ms waits across runs are fixed', fixed.kind === 'fixed' && fixed.waits.join() === '1000,1000,1000', JSON.stringify(fixed));
  const spaced = waitVerdict([run([0, 1001, 2002], [deadline(0), wait(1000, 0.5), deadline(1001)])], 20);
  ok('  attempts 1 s apart with no timer seen in one gap: unobserved (info), not clean', spaced.kind === 'unobserved' && spaced.unseen.length === 1 && Math.round(spaced.unseen[0].gap) === 1001, JSON.stringify(spaced));
  const jit = waitVerdict([run([0, 120, 600], [wait(118.2, 0.5), wait(477.9, 121)])], 20);
  const early = waitVerdict([run([0, 262.07, 700], [deadline(0), wait(262.66, 0.49, 261.8), deadline(262.07), wait(436, 263, 699.2)])], 20);
  ok('  a jittered wait that fired over 1 ms early is still seen: varied, no "wait not observed"', early.kind === 'varied' && early.waits.join() === '262.66,436', JSON.stringify(early));
  const atOnce = waitVerdict([run([0, 1.2, 2.1, 3.3], [deadline(0), deadline(1.2), deadline(2.1), deadline(3.3)])], 20);
  ok('  a twin that retries at once sets no wait: every gap under 20 ms, nothing unobserved', atOnce.kind === 'varied' && atOnce.gaps.every((g) => g.gap < 20 && g.wait === null), JSON.stringify(atOnce));
  ok('  jittered waits are varied (nothing reported)', jit.kind === 'varied');
  let threw = false; try { waitVerdict([run([0, 1000], undefined)], 20); } catch { threw = true; }
  ok('  a run with no timers recorded is a harness fault (throws), not a verdict', threw);
}
{
  // The harness's timer recording (scripts/trace/timers.js), in a fresh
  // process: each way of waiting is recorded with the delay asked for.
  const code = `
    const T = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'trace', 'timers.js')).href)});
    T.install(); T.start();
    const tp = await import('node:timers/promises');
    const { setTimeout: cb } = await import('node:timers');
    await tp.setTimeout(31);
    await tp.scheduler.wait(32);
    await new Promise((ok) => cb(ok, 33));
    await new Promise((ok) => setTimeout(ok, 34));
    const never = setTimeout(() => {}, 60000); clearTimeout(never);
    const after = T.nowMs();
    console.log(JSON.stringify(T.take().map((t) => [t.ms, t.via, t.at, t.fired ?? null, after])));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  const got = r.status === 0 ? JSON.parse(r.stdout) : null;
  const has = (ms, via) => got?.some(([m, v]) => m === ms && v === via);
  ok('timers: node:timers/promises setTimeout and scheduler.wait, node:timers setTimeout and the global setTimeout are each recorded with their declared delay',
    has(31, 'timers/promises setTimeout') && has(32, 'scheduler.wait') && has(33, 'setTimeout') && has(34, 'setTimeout'), r.stdout.trim() || r.stderr.trim());
  const ran = (got ?? []).filter(([ms]) => ms < 60000);
  ok('  each timer that ran is stamped when it fired: after it was set, and before the code waiting on it went on',
    ran.length === 4 && ran.every(([, , set, fired, after]) => Number.isFinite(fired) && fired >= set && fired <= after) && ran.every(([, , , fired], k) => k === 0 || fired >= ran[k - 1][3]), r.stdout.trim());
  ok('  a timer that never fired (cleared) carries no firing stamp', (got ?? []).some(([ms, , , fired]) => ms === 60000 && fired === null), r.stdout.trim());
}

console.log('\nA child process\'s output is read once its pipes have closed');
{
  // The child exits at once and leaves a process of its own holding the same
  // stderr, which writes only once a flag file exists; the flag is made when
  // the child's 'exit' fires. So the last line always comes after 'exit' and
  // before 'close', whatever the machine is doing: no sleep decides it.
  const { spawn } = await import('node:child_process');
  const { closed } = await import('../lib/child.js');
  const dir = join(OUT, 'child');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const run = async (name, done) => {
    const flag = join(dir, name);
    const late = `const fs = require('node:fs'); const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(flag)})) { clearInterval(t); process.stderr.write('the last line\\n'); } }, 10);`;
    const parent = `process.stderr.write('the first line\\n'); require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(late)}], { stdio: ['ignore', 'ignore', 'inherit'] }).unref();`;
    const child = spawn(process.execPath, ['-e', parent], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', () => writeFileSync(flag, ''));
    const code = await done(child);
    return { code, stderr };
  };
  const got = await run('close', closed);
  ok('closed(): the exit code, and output written after the process exited is all there', got.code === 0 && got.stderr === 'the first line\nthe last line\n', JSON.stringify(got));
  const early = await run('exit', (child) => new Promise((done) => child.on('exit', done)));
  ok('  control: read on \'exit\', as the load harness did through 0.3.0, the last line is missing', early.code === 0 && !early.stderr.includes('the last line'), JSON.stringify(early));
  writeFileSync(join(dir, 'exit'), '');
}
{
  // No script or library reads a child process's output on 'exit'. Every
  // 'exit' handler in scripts/ and lib/ must be one of these two, both in
  // scripts/trace/run.js and both on the twin's server process, whose stdout
  // and stderr go to a log file by descriptor and never through a pipe:
  //   child.on('exit', (code) => { exited = code ?? 'signal'; });
  //     notes that the twin has ended, while the harness waits for it to listen
  //   child.once('exit', ok);   (inside the "stop:" the same function returns)
  //     waits for the twin to end after SIGTERM
  // This file is not searched: it holds the pattern itself and the control
  // above, which reads on 'exit' on purpose.
  const ALLOWED = {
    'scripts/trace/run.js': ["child.on('exit', (code) => { exited = code ?? 'signal'; });", "child.once('exit', ok);"],
  };
  const HANDLER = /\.(?:on|once|addListener|prependListener|prependOnceListener)\(\s*(['"`])exit\1/g;
  const SELF = 'scripts/unit-test.js';
  const files = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const at = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(at); } else if (/\.(?:js|mjs|cjs)$/.test(e.name) && at !== SELF) files.push(at);
    }
  };
  walk('scripts');
  walk('lib');
  const seen = [];
  const strays = [];
  for (const file of files) {
    readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((line, k) => {
      for (const m of line.matchAll(HANDLER)) {
        const from = line.lastIndexOf('child', m.index);
        const allowed = (ALLOWED[file] ?? []).find((text) => from >= 0 && line.startsWith(text, from));
        if (allowed) seen.push(`${file}: ${allowed}`); else strays.push(`${file}:${k + 1}`);
      }
    });
  }
  const want = Object.entries(ALLOWED).flatMap(([file, texts]) => texts.map((text) => `${file}: ${text}`));
  ok(`no 'exit' handler in scripts/ or lib/ but the two on the twin's server process (${files.length} files searched): a child's output is read on 'close'`, strays.length === 0, strays.join(', '));
  ok('  each allowed handler is still there, once: an allowlist entry that matches nothing is stale', JSON.stringify(seen.sort()) === JSON.stringify(want.sort()), JSON.stringify(seen));
  const probe = (line) => [...line.matchAll(HANDLER)].length;
  ok('  control: the pattern sees on, once and a template-quoted name, and not a comment about \'close\', not \'exit\'', probe("k6.on('exit', done)") === 1 && probe('proc.once("exit", f)') === 1 && probe('x.on(`exit`, f)') === 1 && probe("// 'close', not 'exit': the output") === 0 && probe("child.on('close', f)") === 0);
}

console.log('\nA step\'s background requests, one by one');
{
  const { backgroundOutcomes } = await import('../lib/k6-scenario.js');
  // k6's console file, as k6 v2 writes it: logfmt, the message a quoted string.
  const line = (o) => `time="2026-12-10T06:01:51-08:00" level=info msg=${JSON.stringify(JSON.stringify(o))}`;
  const s0 = 1796911311718;
  const text = [
    line({ erlangBackground: 'start', n: 0, at: s0 + 2, scenarioStart: s0 }),
    line({ erlangBackground: 'end', n: 0, at: s0 + 11, status: 200, error: null, errorCode: null }),
    line({ erlangBackground: 'start', n: 1, at: s0 + 501, scenarioStart: s0 }),
    line({ erlangBackground: 'end', n: 1, at: s0 + 504, status: 0, error: 'EOF', errorCode: 1000 }),
    line({ erlangBackground: 'start', n: 2, at: s0 + 1001, scenarioStart: s0 }),
    line({ erlangBackground: 'start', n: 3, at: s0 + 1501, scenarioStart: s0 }),
    line({ erlangBackground: 'end', n: 2, at: s0 + 11001, status: 0, error: 'request timeout', errorCode: 1050 }),
    line({ erlangBackground: 'start', n: 4, at: s0 + 1900, scenarioStart: s0 }),
    line({ erlangBackground: 'end', n: 4, at: s0 + 2300, status: 200, error: null, errorCode: null }),
    line({ erlangBackground: 'start', n: 5, at: s0 + 1950, scenarioStart: s0 }),
    line({ erlangBackground: 'end', n: 5, at: s0 + 1990, status: 500, error: null, errorCode: 1500 }),
    'time="2026-12-10T06:01:52-08:00" level=info msg="something a twin never logs here"',
  ].join('\n');
  const got = backgroundOutcomes(text, 2);
  ok('each request has its start, end, status and k6\'s error text: ok, a reset, a timeout, a 500', JSON.stringify(got.map((r) => [r.n, r.startMs, r.endMs, r.status, r.outcome])) === JSON.stringify([[0, 2, 11, 200, 'ok'], [1, 501, 504, 0, 'error: EOF'], [2, 1001, 11001, 0, 'timeout'], [3, 1501, null, null, 'cut off'], [4, 1900, 2300, 200, 'ok'], [5, 1950, 1990, 500, 'status 500']]), JSON.stringify(got));
  ok('  a request with no end line was cut off; one that ended after the step\'s 2 s was in flight at its end and still answered', got[3].cutOff && got[3].inFlightAtStepEnd && !got[4].cutOff && got[4].inFlightAtStepEnd && !got[0].inFlightAtStepEnd && got[2].inFlightAtStepEnd, JSON.stringify(got));
  ok('  no console file, or no background line in it: no requests', backgroundOutcomes('', 2).length === 0);
}

console.log('\nMeasured and declared values; the release gate\'s comparison');
{
  const { text, measured: m, declared: d } = await import('../lib/values.js');
  const inner = text`${m('ms', 12.4, '12')} ms`;
  const t = text`GET /x {cached} took ${inner} and ${m('ms', 3)} more, under ${d('barMs', 20)} ms`;
  ok('values: the message shows each value; the template names it; repeated names are numbered; literal braces are doubled',
    t.message === 'GET /x {cached} took 12 ms and 3 more, under 20 ms' && t.template === 'GET /x {{cached}} took {ms} ms and {ms2} more, under {barMs} ms' && JSON.stringify(t.values) === '{"measured":{"ms":12.4,"ms2":3},"declared":{"barMs":20}}', JSON.stringify(t));
  const dir = join(OUT, 'compare');
  const write = (run, findings) => { mkdirSync(join(dir, run, 'F', 'planted'), { recursive: true }); writeFileSync(join(dir, run, 'F', 'planted', 'report.json'), JSON.stringify({ schema: 'report/1', started: run, findings })); };
  const f = (ms, { bar = 20, severity = 'warning', template } = {}) => {
    const x = text`took ${m('ms', ms)} ms, over ${d('barMs', bar)} ms`;
    return { check: 'c', severity, fingerprint: 'c|x', measured: ['message', 'erlang.values.measured', 'erlang.trace.samples'], message: x.message, erlang: { values: x.values, template: template ?? x.template, trace: { judge: 'timing', samples: [ms, ms + 1] } } };
  };
  const cmp = (a, b) => { rmSync(dir, { recursive: true, force: true }); write('a', a); write('b', b); const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'compare-reports.js'), join(dir, 'a'), join(dir, 'b')], { encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };
  ok('compare: findings that differ only in what each lists as measured (its message\'s numbers, measured values, evidence) are identical', cmp([f(31)], [f(47)]).code === 0);
  const declared = cmp([f(31)], [f(31, { bar: 25 })]);
  ok('  a declared value that differs is a difference', declared.code === 1 && /erlang\.values\.declared\.barMs/.test(declared.text), declared.text);
  const template = cmp([f(31)], [f(31, { template: 'took {ms} ms, far over {barMs} ms' })]);
  ok('  a message template that differs is a difference', template.code === 1 && /erlang\.template/.test(template.text), template.text);
  ok('  a severity that differs, or a finding in one run only, is a difference', cmp([f(31)], [f(31, { severity: 'info' })]).code === 1 && cmp([f(31)], []).code === 1);
  const bare = (msg) => ({ check: 'c', severity: 'error', fingerprint: 'c|y', measured: ['message'], message: msg });
  ok('  with no template, "message" in measured compares the message with its numbers masked (finding/1)', cmp([bare('3 attempts in 1,002 ms')], [bare('4 attempts in 998 ms')]).code === 0 && cmp([bare('3 attempts in 1,002 ms')], [bare('3 tries in 1,002 ms')]).code === 1);
  // A report's own measured run-level paths (erlang.measured): two runs
  // whose warm-up times differ are identical; a warm-up status that differs,
  // not listed, is a difference.
  const withWarmup = (run, ms, status = 200) => { mkdirSync(join(dir, run, 'F', 'clean'), { recursive: true }); writeFileSync(join(dir, run, 'F', 'clean', 'report.json'), JSON.stringify({ schema: 'report/1', started: run, findings: [], erlang: { measured: ['erlang.trace.warmup.runs[].ms'], trace: { warmup: { path: '/w', runs: ms.map((x) => ({ status, ms: x })) } } } })); };
  const cmpWarmup = (a, b, statusB = 200) => { rmSync(dir, { recursive: true, force: true }); withWarmup('a', a); withWarmup('b', b, statusB); const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'compare-reports.js'), join(dir, 'a'), join(dir, 'b')], { encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };
  const warm = cmpWarmup([11.4, 10.6, 9.7], [16.9, 15.8, 19.0]);
  ok('  a report\'s measured run-level paths (warm-up times in erlang.measured) are dropped: runs that differ only there are identical', warm.code === 0 && /^IDENTICAL/m.test(warm.text), warm.text);
  const warmStatus = cmpWarmup([11.4, 10.6, 9.7], [11.4, 10.6, 9.7], 404);
  ok('  a run-level field not listed as measured (the warm-up\'s status) is still compared', warmStatus.code === 1 && /erlang\.trace\.warmup\.runs\[0\]\.status/.test(warmStatus.text), warmStatus.text);
  rmSync(dir, { recursive: true, force: true });
}

console.log('\nThe release gate\'s rows: planted, decoys, and "timing unreliable" infos');
{
  // L11's trace form: three planted rows (fixtures/L11-cold-start/trace/trace.json).
  const dir = join(OUT, 'gate');
  const spec = JSON.parse(readFileSync(join(ROOT, 'fixtures', 'L11-cold-start', 'trace', 'trace.json'), 'utf8'));
  const finding = (method, route, severity, reliable = severity !== 'info') => ({ check: 'cold-start', rules: ['STB-10'], severity, fingerprint: `cold-start|${route}`, where: { endpoints: [{ method, route }] }, message: `${method} ${route}`, measured: ['erlang.trace.timing'], erlang: { trace: { judge: 'starts', timing: { reliable } } } });
  const planted = (over = {}) => spec.defects.map((d) => over[d.route] === undefined ? finding(d.method, d.route, 'warning') : over[d.route]).filter(Boolean);
  // runs: [{ planted: [...], clean: [...] }], one per run.
  const gate = (runs, env = {}) => {
    rmSync(dir, { recursive: true, force: true });
    runs.forEach((x, k) => { for (const twin of ['planted', 'clean']) { mkdirSync(join(dir, `run${k + 1}`, 'L11-cold-start', twin), { recursive: true }); writeFileSync(join(dir, `run${k + 1}`, 'L11-cold-start', twin, 'report.json'), JSON.stringify({ schema: 'report/1', started: `run${k + 1}`, findings: x[twin] })); } });
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'compare-reports.js'), ...runs.map((_, k) => join(dir, `run${k + 1}`))], { encoding: 'utf8', env: { ...process.env, ...env } });
    return { code: r.status, text: r.stdout + r.stderr };
  };
  const five = (f) => [0, 1, 2, 3, 4].map(f);
  {
    // A commit from before a row was planted, judged with a later branch checked out.
    const later = spec.defects.at(-1);
    const older = join(OUT, 'gate-commit', 'fixtures');
    mkdirSync(join(older, 'L11-cold-start', 'trace'), { recursive: true });
    writeFileSync(join(older, 'L11-cold-start', 'trace', 'trace.json'), JSON.stringify({ ...spec, defects: spec.defects.slice(0, -1) }));
    const runs = five(() => ({ planted: planted({ [later.route]: null }), clean: [] }));
    const tree = gate(runs);
    const commit = gate(runs, { ERLANG_FIXTURES_DIR: older });
    ok('gate: reports are held to the rows of the specs ERLANG_FIXTURES_DIR names (the judged commit\'s), so a row planted later is not missing from them', tree.code === 1 && /PLANTED-MISSING/.test(tree.text) && commit.code === 0 && !/PLANTED-MISSING/.test(commit.text), `working tree: exit ${tree.code}; commit's specs: exit ${commit.code}`);
  }
  const prices = finding('GET', '/prices/:id', 'info', false);
  const orders = finding('POST', '/orders', 'info', false);
  const all = gate(five(() => ({ planted: planted(), clean: [] })));
  ok('gate: five runs, every planted row a warning, nothing on a clean row: holds', all.code === 0 && /UNRELIABLE-COUNT  0 /.test(all.text) && /^IDENTICAL  2 report/m.test(all.text), all.text);
  const one = gate(five((k) => ({ planted: planted(), clean: k === 2 ? [prices] : [] })));
  ok('  an info "timing unreliable" on a clean row in one run: no difference; counted and printed with its row and run', one.code === 0 && /^UNRELIABLE-INFO  L11-cold-start\/clean\/report\.json: cold-start STB-10 GET \/prices\/:id in .*run3 /m.test(one.text) && /UNRELIABLE-COUNT  1 /.test(one.text), one.text);
  const decoyPlanted = gate(five((k) => ({ planted: k === 1 ? [...planted(), orders] : planted(), clean: [] })));
  ok('  the same on a decoy row of the planted twin: no difference', decoyPlanted.code === 0 && /UNRELIABLE-INFO  L11-cold-start\/planted\/report\.json: cold-start STB-10 POST \/orders/.test(decoyPlanted.text), decoyPlanted.text);
  const twice = gate(five((k) => ({ planted: planted(), clean: k === 1 || k === 3 ? [prices] : [] })));
  ok('  the same row in two of the five runs: fails', twice.code === 1 && /^UNRELIABLE-REPEATED  L11-cold-start\/clean\/report\.json: cold-start STB-10 GET \/prices\/:id: "timing unreliable" in 2 runs/m.test(twice.text), twice.text);
  const three = gate(five((k) => ({ planted: k === 4 ? [...planted(), orders] : planted(), clean: k === 4 ? [prices, finding('GET', '/checkout/countries', 'info', false)] : [] })));
  ok('  three in one run, on different rows: fails (at most two a run)', three.code === 1 && /^UNRELIABLE-RUN  .*run5: 3 "timing unreliable" infos/m.test(three.text) && !/^UNRELIABLE-REPEATED/m.test(three.text), three.text);
  const two = gate(five((k) => ({ planted: k === 4 ? [...planted(), orders] : planted(), clean: k === 4 ? [prices] : [] })));
  ok('  two in one run, on different rows: holds', two.code === 0, two.text);
  // "Wait not observed" (retry-policy, RTY-03) is not set aside (it was in
  // 0.2.2 only): since a wait is matched on its timer's firing, the info
  // means a gap with no timer, and one run having it is a difference.
  const wait = { check: 'retry-policy', rules: ['RTY-03'], severity: 'info', fingerprint: 'retry-policy|POST /orders|RTY-03|fraud.test|trace', where: { endpoints: [{ method: 'POST', route: '/orders' }] }, message: 'Wait not observed', measured: ['message', 'erlang.trace.gaps'], erlang: { unresolved: true, trace: { judge: 'attempts', gaps: [262.1] } } };
  const waitOnce = gate(five((k) => ({ planted: planted(), clean: k === 2 ? [wait] : [] })));
  ok('  an info "wait not observed" in one of the five runs: the reports differ, the gate fails', waitOnce.code === 1 && /1 of 2 report\(s\) differ/.test(waitOnce.text) && !/WAIT-/.test(waitOnce.text), waitOnce.text);
  const waitAll = gate(five(() => ({ planted: planted(), clean: [wait] })));
  ok('  control: the same info in all five runs matches exactly: holds', waitAll.code === 0, waitAll.text);
  const plantedInfo = gate(five((k) => ({ planted: planted(k === 0 ? { '/regions/:postcode': finding('GET', '/regions/:postcode', 'info', false) } : {}), clean: [] })));
  ok('  a planted row reading "timing unreliable" in one run: fails', plantedInfo.code === 1 && /^PLANTED-UNRELIABLE  L11-cold-start\/planted\/report\.json: cold-start STB-10 GET \/regions\/:postcode reads "timing unreliable" in .*run1/m.test(plantedInfo.text), plantedInfo.text);
  const missing = gate(five((k) => ({ planted: planted(k === 3 ? { '/checkout/countries': null } : {}), clean: [] })));
  ok('  a planted row missing in one run: fails', missing.code === 1 && /^PLANTED-MISSING  L11-cold-start\/planted\/report\.json: cold-start STB-10 GET \/checkout\/countries has no error or warning in .*run4/m.test(missing.text), missing.text);
  const reported = gate(five((k) => ({ planted: planted(), clean: k === 0 ? [finding('GET', '/prices/:id', 'warning')] : [] })));
  ok('  a clean row reported as a warning in one run: fails', reported.code === 1 && /^DECOY-REPORTED  L11-cold-start\/clean\/report\.json: cold-start STB-10 GET \/prices\/:id is a warning in .*run1, a row with nothing planted/m.test(reported.text), reported.text);
  const fp = gate(five((k) => ({ planted: planted(k === 2 ? { '/regions/:postcode': { ...finding('GET', '/regions/:postcode', 'warning'), fingerprint: 'cold-start|other' } } : {}), clean: [] })));
  ok('  a planted row whose fingerprint differs in one run: fails as a difference', fp.code === 1 && /^DIFFERS  L11-cold-start\/planted\/report\.json/m.test(fp.text) && /fingerprint/.test(fp.text), fp.text);
  const info = gate(five((k) => ({ planted: planted(), clean: k === 2 ? [{ ...prices, erlang: { trace: { judge: 'starts', timing: { reliable: true } } } }] : [] })));
  ok('  an info on a clean row that is not "timing unreliable" is still a difference', info.code === 1 && /^DIFFERS  L11-cold-start\/clean\/report\.json/m.test(info.text), info.text);
  rmSync(dir, { recursive: true, force: true });
}

console.log('\nLoad and headroom modes start (no module-order error)');
{
  // run.js dispatches load and headroom mode part way through the module, so
  // anything those modes read must be initialised by then (CI run
  // 44745932286: every load job stopped at "Cannot access 'TIMED_FORM'
  // before initialization"). With a stand-in k6 and no database server,
  // each mode must get as far as its first database call.
  const dir = join(OUT, 'mode-start');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'k6'), '#!/bin/sh\necho "k6 v0.0.0 (stand-in)"\n', { mode: 0o755 });
  writeFileSync(join(dir, 'pw'), 'x\n');
  for (const mode of ['--load', '--headroom']) {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'trace', 'run.js'), mode, 'fixtures/L09-blocking-work', join(dir, 'out'), join(dir, 'node_modules')], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, ERLANG_K6: join(dir, 'k6'), ERLANG_TRACE_CONTAINER: 'erlang-no-such-container', ERLANG_TRACE_PORT: '1', ERLANG_TRACE_APP_PASSWORD_FILE: join(dir, 'pw') } });
    const text = r.stdout + r.stderr;
    ok(`${mode} mode reaches its first database call, with no error from module order`, !/before initialization|is not defined/.test(text) && /psql/.test(text), text.slice(-600));
  }
}

console.log('\nHeadroom: the clean twin under 0.2 busy at every step');
{
  const out = join(OUT, 'headroom');
  const run = (busy) => {
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'headroom.json'), JSON.stringify({ fixture: 'L09', form: 'express', twin: 'clean', n: 10, warm: 3, rows: [{ step: 'avatars', method: 'GET', path: '/avatars/1', rate: 20, ms: 0.5, background: { method: 'GET', path: '/export', rate: 6, ms: (busy - 0.01) * 1000 / 6 }, busy }] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'headroom', 'judge.js'), 'fixtures/L09-blocking-work', out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const ok19 = run(0.19);
  ok('headroom: a clean twin busy 0.19 of the time at the step\'s rate passes, with the rate x ms line', ok19.code === 0 && /^HEADROOM  L09 express clean avatars: 20\/s x 0\.50 ms \(GET \/avatars\/1\) \+ 6\/s x .* = busy 0\.190 \(median of 1; max 0\.190\)$/m.test(ok19.text), ok19.text);
  const over = run(0.21);
  ok('  busy 0.21 fails the form (exit 1), naming the step', over.code === 1 && /busy 0\.210 \(median of 1; max 0\.210\): median over 0\.2/.test(over.text) && /^FAIL  L09 express headroom/m.test(over.text), over.text);
  {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'headroom.json'), JSON.stringify({ fixture: 'L05', form: 'express', twin: 'clean', n: 10, warm: 3, rows: [{ step: 'searchWarm', judged: false, method: 'GET', path: '/search', rate: 100, ms: 2.04, background: null, busy: 0.204 }, { step: 'searchProducts', judged: true, method: 'GET', path: '/search', rate: 100, ms: 1.12, background: null, busy: 0.112 }] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'headroom', 'judge.js'), 'fixtures/L05-memory-growth', out], { encoding: 'utf8' });
    const text = r.stdout + r.stderr;
    ok('  an unjudged step (a warm-up) over 0.2 is printed with its figures and does not fail the form', r.status === 0 && /searchWarm: 100\/s x 2\.04 ms .* = busy 0\.204 \(median of 1; max 0\.204\) \(unjudged step: printed, not failed\)/.test(text) && /^PASS  L05 express headroom: .* at most 0\.112 of the time at any judged step's rate/m.test(text), text);
  }
  // The median rule (the owner, 20 November 2026): ten measurements a step.
  const each = (busyEach) => {
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const sorted = [...busyEach].sort((a, b) => a - b);
    const busy = (sorted[4] + sorted[5]) / 2;
    writeFileSync(join(out, 'headroom.json'), JSON.stringify({ fixture: 'L09', form: 'express', twin: 'clean', n: 10, warm: 3, rows: [{ step: 'codes', judged: true, method: 'POST', path: '/codes', rate: 20, ms: busy * 50, background: null, busy, busyEach, each: busyEach.map((b) => ({ ms: b * 50, gcMs: b > 0.2 ? 30 : 0, gcs: b > 0.2 ? 1 : 0 })) }] }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'headroom', 'judge.js'), 'fixtures/L09-blocking-work', out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const stall = each([0.05, 0.05, 0.06, 0.05, 0.25, 0.05, 0.06, 0.05, 0.05, 0.05]);
  ok('  one measurement over 0.2 but under 0.3, the median 0.05: passes, the measurement printed with its collections', stall.code === 0 && /busy 0\.050 \(median of 10; max 0\.250\); collections 1, 30\.00 ms/.test(stall.text) && /codes measurements: busy \[.*0\.25.*\]; ms .*; collection ms \[0,0,0,0,30,/.test(stall.text), stall.text);
  const single = each([0.05, 0.05, 0.06, 0.05, 0.42, 0.05, 0.06, 0.05, 0.05, 0.05]);
  ok('  one measurement over 0.3, the median 0.05: an OUTLIER with its collection time, not failed', single.code === 0 && /^OUTLIER  L09 express clean codes: measurement 5 of 10 busy 0\.420, over 0\.3 once \(not failed; 2 or more fail\): 21 ms, of it 30 ms in 1 collection\(s\)/m.test(single.text), single.text);
  const twoOver = each([0.05, 0.31, 0.06, 0.05, 0.42, 0.05, 0.06, 0.05, 0.05, 0.05]);
  ok('  two measurements over 0.3 fail outright, though the median is 0.05', twoOver.code === 1 && /: 2 measurements over 0\.3/.test(twoOver.text) && !/^OUTLIER/m.test(twoOver.text), twoOver.text);
  const median = each([0.21, 0.22, 0.21, 0.19, 0.22, 0.21, 0.2, 0.22, 0.21, 0.21]);
  ok('  a median over 0.2 with no measurement over 0.3 fails', median.code === 1 && /: median over 0\.2$/m.test(median.text), median.text);
  rmSync(out, { recursive: true, force: true });
}

console.log('\nThe trace judge (memory), with no twin to compare against');
{
  // L05's trace form: each soak's heap after a full collection at each count;
  // a slope of KEPT_BYTES (512) a request or more with R² 0.9 or better is
  // reported, judged on the twin alone. Recorded shape; the numbers are those
  // of a local run and of CI run 44666936253's two noisy decoys.
  const form = join(OUT, 'trace-l05');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'trace']) cpSync(join(ROOT, 'fixtures', 'L05-memory-growth', d), join(form, d), { recursive: true });
  const out = join(form, 'out');
  const spec = JSON.parse(readFileSync(join(form, 'trace', 'trace.json'), 'utf8'));
  // A soak whose heap rises by perReq a request from its first count on,
  // with a wobble of `noise` bytes in a pattern that leaves the slope as it
  // is and lowers only the fit (six counts a soak).
  const WOBBLE = [0, 1, -1, -1, -1, -1, 1];
  const soak = (r, perReq, noise = 0) => ({ id: r.id, method: r.method, route: r.route ?? r.path, points: [0, ...r.counts].map((n, k) => ({ requests: n, heapUsed: 10_000_000 + perReq * n + noise * (WOBBLE[k] ?? 0), collected: true, answered: n })) });
  const run = (per) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) {
      mkdirSync(join(out, t), { recursive: true });
      writeFileSync(join(out, t, 'raw.json'), JSON.stringify({ image: null, started: '2026-11-19T00:00:00Z', environment: { before: { load1: 6, cpus: 8 }, after: { load1: 6, cpus: 8 } }, fixture: 'L05', form: 'express', twin: t, seed: {}, scales: { 1: { n: 1, tables: {}, requests: [], pages: [], soaks: spec.soaks.map((r) => soak(r, ...per(t, r.id))) } } }));
    }
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'trace', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  // [bytes a request, wobble]: the local run (searchProducts 5,232, placeCart
  // 1,587, createOrder 83, all with R² 0.97 or better; the clean twin's
  // bounded suggestion cache 37 with R² 0.96), CI's two decoys (planted
  // /suggest 45 bytes a request at R² 0.22, clean /orders/:id/lines 97 at
  // 0.06), and a large slope on a poor fit (900 bytes a request, R² about 0.5).
  const local = (t, id) => (t === 'planted' ? { searchProducts: [5232, 5_000], suggest: [45, 14_500], createOrder: [83, 600], orderLines: [900, 60_000], placeCart: [1587, 5_000] } : { searchProducts: [8, 1_000], suggest: [37, 1_000], createOrder: [17, 1_000], orderLines: [97, 26_000], placeCart: [1, 1_000] })[id];
  const good = run(local);
  ok('memory: both real leaks reported, each twin judged alone; neither decoy, and nothing in the clean twin', good.code === 0 && /PASS  L05 express planted: 2\/2/.test(good.text) && /PASS  L05 express clean: 0/.test(good.text), good.text);
  ok('  the slope and its fit are printed for every soak, both twins; the two CI decoys fit under 0.9', /SOAK  L05 express planted suggest: 45\.0 B\/request, R² 0\.[0-8]\d \(/.test(good.text) && /SOAK  L05 express clean orderLines: 97\.0 B\/request, R² 0\.[0-8]\d \(/.test(good.text), good.text);
  ok('  a slope on a poor fit does not count, however large (900 bytes a request)', /SOAK  L05 express planted orderLines: 900\.0 B\/request, R² 0\.[0-8]\d \(6 points\)$/m.test(good.text), good.text);
  ok('  the real leaks fit at 0.9 or better and are reported', /SOAK  L05 express planted searchProducts: 5232\.0 B\/request, R² (0\.9\d|1\.00) \(6 points\), reported/.test(good.text) && /SOAK  L05 express planted placeCart: 1587\.0 B\/request, R² (0\.9\d|1\.00) \(6 points\), reported/.test(good.text), good.text);
  ok('  createOrder (83 bytes an order) stays the documented expected miss', /EXPECTED  L05 express planted: memory-growth STB-05 POST \/orders, below the detection floor .*not found, as documented/.test(good.text), good.text);
  const steady = run((t, id) => (t === 'clean' && id === 'suggest' ? [700] : local(t, id)));
  ok('  the same rule in the clean twin: a steady 700 bytes a request is reported there too', steady.code === 1 && /reported: memory-growth STB-05/.test(steady.text), steady.text);
  const same = run((t, id) => local('clean', id));
  ok('  the control: twins that keep alike give no finding, and both defects are missed', same.code === 1 && /missed memory-growth STB-05 GET \/search/.test(same.text) && /missed memory-growth STB-05 POST \/checkout/.test(same.text), same.text);
  rmSync(form, { recursive: true, force: true });
}

console.log('\nThe load judge: a static info left unresolved takes the load verdict');
{
  const form = join(OUT, 'load-l10');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'load']) cpSync(join(ROOT, 'fixtures', 'L10-no-cache', d), join(form, d), { recursive: true });
  const out = join(form, 'out');
  const ids = [['orderTotals', '/stats'], ['orderLines', '/orders/:id/lines'], ['quote', '/checkout/quote'], ['categoryCount', '/stats/categories/:id'], ['customerOrders', '/stats/customers/:id'], ['refundTotals', '/stats/refunds'], ['exportReady', '/exports/:id/ready']];
  const step = (id, route, perRequest) => ({ id, method: 'GET', path: '/x', route, rate: 10, seconds: 10, interrupted: false, counts: { requests: 101, ok: 101, late: 0, refused: 0, failed: 0, dropped: 0 }, statements: { calls: Math.round(perRequest * 101) }, served: { medMs: 2, p90Ms: 3, p99Ms: 5, maxMs: 9 }, refusals: null, samples: [], environment: { before: { load1: 1.9, cpus: 2 }, after: { load1: 0.9, cpus: 2, cooledAfterS: 30 } } });
  const run = (planted) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) mkdirSync(join(out, t), { recursive: true });
    const clean = { orderTotals: 0.0099, orderLines: 2, quote: 2 };
    writeFileSync(join(out, 'raw.json'), JSON.stringify({ profile: 'ci', fixture: 'L10', form: 'express', repeats: [0, 1, 2].map(() => ({ planted: { steps: ids.map(([id, r]) => step(id, r, planted[id] ?? 1)) }, clean: { steps: ids.map(([id, r]) => step(id, r, clean[id] ?? 1)) } })) }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'load', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: r.stdout + r.stderr };
  };
  const good = run({ orderTotals: 1, orderLines: 6, quote: 3 });
  ok('L10: /stats, info statically (freshness unknown), is a warning once the load run counts a statement per request against the cached twin', good.code === 0 && /PASS  L10 express load planted: 3\/3/.test(good.text), good.text.split('\n').slice(0, 3).join('\n'));
  const cached = run({ orderTotals: 0.0099, orderLines: 6, quote: 3 });
  ok('  the control: a planted twin that caches /stats too leaves the static finding at info, and the defect is missed', cached.code === 1 && /missed no-cache step orderTotals/.test(cached.text), cached.text.split('\n')[0]);
  rmSync(form, { recursive: true, force: true });
}

console.log('\nThe warm-up before a start (cold-start)');
{
  const dir = join(OUT, 'warmup');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  ok('warm-up: none configured is the 404 fallback, which says so', JSON.stringify(warmupFor(null, dir)) === JSON.stringify({ source: 'fallback', method: 'GET', path: FALLBACK_WARMUP }));
  writeFileSync(join(dir, 'erlang.config.json'), JSON.stringify({ warmup: { path: '/health' } }));
  ok('  erlang.config.json "warmup" is used, GET by default', JSON.stringify(warmupFor(null, dir)) === JSON.stringify({ source: 'erlang.config.json', method: 'GET', path: '/health' }));
  ok('  a trace form\'s own warm-up route comes first', warmupFor({ path: '/__trace/warm' }, dir).source === 'trace.json');
  const bad = (cfg) => { writeFileSync(join(dir, 'erlang.config.json'), JSON.stringify(cfg)); try { warmupFor(null, dir); return false; } catch (e) { return /does not match/.test(e.message); } };
  ok('  a warm-up that is not a path on the app, or that could change something, is refused', bad({ warmup: { path: '//elsewhere/x' } }) && bad({ warmup: { path: 'health' } }) && bad({ warmup: { path: '/health', method: 'POST' } }) && bad({ warmup: {} }));
  writeFileSync(join(dir, 'erlang.config.json'), JSON.stringify({ warmup: { method: 'HEAD', path: '/health' } }));
  ok('  the static scan accepts a config with a warm-up', !scan(dir).reason && !scan(dir).findings.some((f) => /config/i.test(f.message ?? '')), JSON.stringify(scan(dir).reason ?? null));
  rmSync(dir, { recursive: true, force: true });
}

console.log('\nTimed trace forms: unreliable is never a pass');
{
  // L11 (judge "starts", with a warm-up): each route's first-request extra
  // against the cheapest route's in the same process, five starts. Recorded
  // shape, synthetic numbers.
  const form = join(OUT, 'trace-l11');
  rmSync(form, { recursive: true, force: true });
  for (const d of ['planted', 'clean', 'trace']) cpSync(join(ROOT, 'fixtures', 'L11-cold-start', d), join(form, d), { recursive: true });
  const out = join(form, 'out');
  const routes = [['region', 'GET', '/regions/P123', '/regions/:postcode'], ['countries', 'GET', '/checkout/countries', '/checkout/countries'], ['invoicePdf', 'GET', '/invoices/1.pdf', '/invoices/:id.pdf'], ['price', 'GET', '/prices/1', '/prices/:id'], ['createOrder', 'POST', '/orders', '/orders']];
  const cold = { region: 300, countries: 115, invoicePdf: 230 };
  const raw = (twin, env, notCold = () => false) => ({ image: null, started: '2026-11-19T00:00:00Z', environment: env, fixture: 'L11', form: 'express', twin, seed: {}, scales: { 1: { n: 1, tables: {}, requests: [], pages: [],
    // Each start: a warm-up, then every route's first request in one process;
    // the extra is first minus the later median (1 ms), the baseline the
    // cheapest route's extra in that start.
    warmup: { source: 'fallback', method: 'GET', path: '/__erlang/warm-up-not-found', runs: [0, 1, 2, 3, 4].map(() => ({ status: 404, ms: 9 })) },
    starts: routes.map(([id, method, path, route]) => ({ id, method, path, route, samples: [0, 1, 2, 3, 4].map((k) => { const firstMs = (twin === 'planted' && cold[id] && !notCold(id, k) ? cold[id] : 5) + k; return { start: k, position: (routes.findIndex((r) => r[0] === id) - k + 5) % 5, warmupMs: 4 + k, firstMs, laterMs: [1, 1.1, 0.9, 1, 1.2], extraMs: firstMs - 1, baselineMs: 4 + k, baselineOf: 'warm-up' }; }) })) } } });
  const run = (env, notCold = () => false) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) { mkdirSync(join(out, t), { recursive: true }); writeFileSync(join(out, t, 'raw.json'), JSON.stringify(raw(t, env, notCold))); }
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'trace', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const calm = run({ before: { load1: 0.5, cpus: 8 }, after: { load1: 0.5, cpus: 8 } });
  ok('starts on a calm machine: the three cold routes are failing findings, and the form passes (exit 0)', calm.code === 0 && /^PASS  L11 express planted: 3\/3/m.test(calm.text), calm.text);
  ok('  the report says which warm-up ran: the 404 fallback (a GET and a JSON POST to a random path), which warms the framework and its body parser but not the database driver', /^WARM-UP  L11 express planted: fallback, GET then POST with a small JSON body to \/__erlang\/warm-up-not-found and a random suffix, a path that does not exist \(the GET answered 404\): warms the framework and its body parser, not the database driver/m.test(calm.text) && /a 404: they warm the framework and its body parser, not the database driver/.test(calm.text + readFileSync(join(out, 'planted', 'report.json'), 'utf8')) && JSON.parse(readFileSync(join(out, 'planted', 'report.json'), 'utf8')).erlang.trace.warmup.source === 'fallback', calm.text);
  ok('  after the 404 fallback, the baseline is the 404 request\'s own time, and the finding says so', /against \d+ ms for the warm-up request itself, in the same process after requests to a path that does not exist \(GET, then POST with a small JSON body/.test(JSON.stringify(readdirSync(out).flatMap((t) => (existsSync(join(out, t, 'report.json')) ? [readFileSync(join(out, t, 'report.json'), 'utf8')] : [])))), calm.text);
  const busy = run({ before: { load1: 6, cpus: 8 }, after: { load1: 6, cpus: 8 } });
  ok('  the same run on a busy machine: still failing findings, the load averages recorded only (the relative rule)', busy.code === 0 && /^PASS  L11 express planted: 3\/3/m.test(busy.text), busy.text);
  const mixed = run({ before: { load1: 0.5, cpus: 8 }, after: { load1: 0.5, cpus: 8 } }, (id, k) => id === 'region' && k === 2);
  ok('  a start where a cold route did not clear: UNRELIABLE with samples and why, and short of the planted margin (exit 1), never SKIP or PASS', mixed.code === 1 && /^FAIL  L11 express planted: planted margin/m.test(mixed.text) && /^UNRELIABLE  L11 express planted: cold-start STB-10 GET \/regions\/:postcode: timing unreliable \(samples .*4 of 5 repeats cleared the threshold/m.test(mixed.text) && !/^PASS  L11 express planted/m.test(mixed.text), mixed.text);
  // Decoy margin: the clean twin's price at 10 ms over the baseline in one
  // start (half the 20 ms bar: kept), then at 12 (over half, and over half
  // the 3x ratio: the form fails, though nothing is reported).
  const nudge = (extra, at = [2]) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) {
      const r = raw(t, { before: { load1: 0.5, cpus: 8 }, after: { load1: 0.5, cpus: 8 } });
      if (t === 'clean') for (const i of at) { const q = r.scales[1].starts.find((x) => x.id === 'price').samples[i]; q.extraMs = q.baselineMs + extra; q.firstMs = q.extraMs + 1; }
      mkdirSync(join(out, t), { recursive: true });
      writeFileSync(join(out, t, 'raw.json'), JSON.stringify(r));
    }
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'trace', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  const half = nudge(10);
  ok('  decoy margin: a clean decoy 10 ms over the baseline, half the bar, keeps its margin', half.code === 0 && /^DECOY  L11 express clean GET \/prices\/:id: ms over the baseline \[0,0,10,0,0\]/m.test(half.text) && !/OVER/.test(half.text), half.text);
  // Planted margin: the planted region route 30 ms over the baseline in one
  // start (over the 20 ms bar, under twice it: found, and the form fails),
  // then 60 (twice the bar and over twice the 3x ratio: kept).
  const planted = (extra, at = [2]) => {
    rmSync(out, { recursive: true, force: true });
    for (const t of ['planted', 'clean']) {
      const r = raw(t, { before: { load1: 0.5, cpus: 8 }, after: { load1: 0.5, cpus: 8 } });
      if (t === 'planted') for (const i of at) { const q = r.scales[1].starts.find((x) => x.id === 'region').samples[i]; q.extraMs = q.baselineMs + extra; q.firstMs = q.extraMs + 1; }
      mkdirSync(join(out, t), { recursive: true });
      writeFileSync(join(out, t, 'raw.json'), JSON.stringify(r));
    }
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'trace', 'judge.js'), form, out], { encoding: 'utf8' });
    return { code: r.status, text: (r.stdout + r.stderr).trim() };
  };
  // The median rule (the owner, 20 November 2026): one sample past the
  // margin but inside the bar is an outlier, printed, not failed; the median
  // past the margin fails; one sample past the judge's bar fails.
  const short = planted(30);
  ok('  planted margin: one start 30 ms over the baseline (over the 20 ms bar, under twice it) is an OUTLIER, printed with its diagnostics, not failed', short.code === 0 && /^PASS  L11 express planted: 3\/3/m.test(short.text) && /^OUTLIER  L11 express planted GET \/regions\/:postcode: sample 3 short of the planted margin but clearing the bar \(not failed\): .*"load1":.*"laterMedianMs":1,"gcs":.*"db":/m.test(short.text) && !/planted margin/.test(short.text.split('\n').filter((l) => l.startsWith('FAIL')).join('\n')), short.text);
  const shortMedian = planted(30, [0, 1, 2]);
  ok('  three starts of five 30 ms over the baseline: short on the median, the form fails', shortMedian.code === 1 && /^PLANTED  L11 express planted GET \/regions\/:postcode: .*SHORT on the median/m.test(shortMedian.text) && /^FAIL  L11 express planted: planted margin  \(GET \/regions\/:postcode: the median cleared its bar by less than 2x\)/m.test(shortMedian.text), shortMedian.text);
  const below = planted(10);
  ok('  one start 10 ms over the baseline, under the judge\'s bar: fails outright, whatever the median', below.code === 1 && /BELOW THE BAR in sample\(s\) 3/.test(below.text) && /^FAIL  L11 express planted: planted margin  \(GET \/regions\/:postcode: 1 sample\(s\) below the judge's bar\)/m.test(below.text), below.text);
  const wide = planted(60);
  ok('  at 60 ms over the baseline every condition clears by 2x, and the form passes', wide.code === 0 && /^PLANTED  L11 express planted GET \/regions\/:postcode: ms over the baseline \[\d+,\d+,60,/m.test(wide.text) && !/SHORT|OUTLIER/.test(wide.text), wide.text);
  const over = nudge(12);
  ok('  decoy margin: one start 12 ms over the baseline (over half the bar and half the ratio, inside the bar) is an OUTLIER, not failed', over.code === 0 && /^OUTLIER  L11 express clean GET \/prices\/:id: sample 3 past the decoy margin but inside the bar \(not failed\)/m.test(over.text) && /^PASS  L11 express clean: 0 error/m.test(over.text), over.text);
  const overMedian = nudge(12, [0, 1, 2]);
  ok('  three starts of five 12 ms over the baseline: over on the median, the form fails with nothing reported', overMedian.code === 1 && /^FAIL  L11 express clean: decoy margin  \(GET \/prices\/:id: the median reached half the bar on every condition\)/m.test(overMedian.text) && /^PASS  L11 express clean: 0 error/m.test(overMedian.text), overMedian.text);
  const reached = nudge(25);
  ok('  one start 25 ms over the baseline, past the judge\'s bar: fails outright', reached.code === 1 && /REACHED THE BAR in sample\(s\) 3/.test(reached.text) && /^FAIL  L11 express clean: decoy margin  \(GET \/prices\/:id: 1 sample\(s\) reached the judge's bar\)/m.test(reached.text), reached.text);
  rmSync(form, { recursive: true, force: true });
}

console.log('\nThe edit unit (shared with Itten and Kerckhoffs)');
{
  const dir = join(OUT, 'edit-unit');
  const fresh = (files) => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); } };
  const read = (f) => readFileSync(join(dir, f), 'utf8');
  const refused = (what, files, edits, re) => { fresh(files); let threw = ''; try { apply(dir, [{ kind: 'auto', edits }]); } catch (e) { threw = e.message; } ok(`apply refuses ${what}`, re.test(threw) && Object.entries(files).every(([f, t]) => read(f) === t), threw || 'it did not throw'); };
  // Columns and lengths in UTF-16 code units: the emoji before the edit is
  // two units, the é one.
  fresh({ 'a.js': "const s = '😀é'; f(x);\n" });
  apply(dir, [{ kind: 'auto', edits: [{ file: 'a.js', line: 1, column: 20, length: 1, replace: 'y' }] }]);
  ok('a column counts UTF-16 code units (an emoji is two)', read('a.js') === "const s = '😀é'; f(y);\n", read('a.js'));
  fresh({ 'a.js': "const s = '😀';\n" });
  apply(dir, [{ kind: 'auto', edits: [{ file: 'a.js', line: 1, column: 12, length: 2, replace: 'ok' }] }]);
  ok('a length counts UTF-16 code units', read('a.js') === "const s = 'ok';\n", read('a.js'));
  fresh({ 'a.js': 'a();\r\nb();\r\n' });
  apply(dir, [{ kind: 'auto', edits: [{ file: 'a.js', line: 2, column: 1, length: 1, replace: 'c' }] }]);
  ok('lines are 1-based, CRLF files included', read('a.js') === 'a();\r\nc();\r\n', JSON.stringify(read('a.js')));
  fresh({ 'a.js': 'a();\n' });
  apply(dir, [{ kind: 'auto', edits: [{ create: 'db/002_index.sql', content: 'create index on t (a);\n' }] }]);
  ok('{ create, content } makes a file, and its directories', read('db/002_index.sql') === 'create index on t (a);\n');
  apply(dir, [{ kind: 'auto', edits: [{ remove: 'a.js' }] }]);
  ok('{ remove } deletes a file', !existsSync(join(dir, 'a.js')));
  refused('a create of a file that exists', { 'a.js': 'a();\n' }, [{ create: 'a.js', content: 'b();\n' }], /already exists/);
  refused('a remove of a file that does not exist', { 'a.js': 'a();\n' }, [{ remove: 'b.js' }], /does not exist/);
  refused('an edit to a file that does not exist (create makes files)', { 'a.js': 'a();\n' }, [{ file: 'b.js', line: 1, column: 1, length: 0, replace: 'x' }], /does not exist; a new file is made with \{ create, content \}/);
  refused('a path outside the project root', { 'a.js': 'a();\n' }, [{ file: '../a.js', line: 1, column: 1, length: 0, replace: 'x' }], /not a path relative to the project root/);
  refused('an absolute path', { 'a.js': 'a();\n' }, [{ file: join(dir, 'a.js'), line: 1, column: 1, length: 0, replace: 'x' }], /not a path relative to the project root/);
  refused('a line past the end', { 'a.js': 'a();\n' }, [{ file: 'a.js', line: 3, column: 1, length: 0, replace: 'x' }], /not 3/);
  refused('a column past the end of its line', { 'a.js': 'a();\nb();\n' }, [{ file: 'a.js', line: 1, column: 6, length: 0, replace: 'x' }], /no column 6/);
  refused('a length past the end of the file', { 'a.js': 'a();\n' }, [{ file: 'a.js', line: 1, column: 1, length: 9, replace: 'x' }], /past the end/);
  refused('a 0-based line or column', { 'a.js': 'a();\n' }, [{ file: 'a.js', line: 0, column: 0, length: 0, replace: 'x' }], /malformed/);
  refused('a file both edited and removed, changing nothing', { 'a.js': 'a();\n', 'b.js': 'b();\n' }, [{ file: 'b.js', line: 1, column: 1, length: 1, replace: 'c' }, { file: 'a.js', line: 1, column: 1, length: 0, replace: 'x' }, { remove: 'a.js' }], /edited and removed/);
  // Symbolic links: a directory link out of the root, a file link, and a
  // dangling link where a file would be created.
  const outside = join(OUT, 'edit-unit-outside');
  rmSync(outside, { recursive: true, force: true }); mkdirSync(outside, { recursive: true }); writeFileSync(join(outside, 'x.js'), 'x();\n');
  const linked = (what, make, edits, re) => { fresh({ 'a.js': 'a();\n' }); make(); let threw = ''; try { apply(dir, [{ kind: 'auto', edits }]); } catch (e) { threw = e.message; } ok(`apply refuses ${what}`, re.test(threw) && readFileSync(join(outside, 'x.js'), 'utf8') === 'x();\n' && !existsSync(join(outside, 'new.sql')), threw || 'it did not throw'); };
  linked('a create through a directory link out of the root', () => symlinkSync(outside, join(dir, 'db'), 'dir'), [{ create: 'db/new.sql', content: 'x' }], /outside the project root/);
  linked('an edit through a directory link out of the root', () => symlinkSync(outside, join(dir, 'db'), 'dir'), [{ file: 'db/x.js', line: 1, column: 1, length: 1, replace: 'y' }], /outside the project root/);
  linked('a remove through a directory link out of the root', () => symlinkSync(outside, join(dir, 'db'), 'dir'), [{ remove: 'db/x.js' }], /outside the project root/);
  linked('a create over a dangling link', () => symlinkSync(join(outside, 'new.sql'), join(dir, 'new.sql')), [{ create: 'new.sql', content: 'x' }], /symbolic link|outside the project root/);
  linked('an edit of a file that is a link', () => symlinkSync(join(dir, 'a.js'), join(dir, 'b.js')), [{ file: 'b.js', line: 1, column: 1, length: 1, replace: 'y' }], /symbolic link/);
  rmSync(outside, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
}

console.log('\nn-plus-one and per-row-writes: handlers, versions and shapes');
{
  const DB = ['n-plus-one', 'per-row-writes'];
  const lineOf = (text, needle) => text.split('\n').findIndex((l) => l.includes(needle)) + 1;
  const PRISMA = "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n";
  const P7 = JSON.stringify({ dependencies: { '@prisma/client': '7.10.1' } });
  const P8 = JSON.stringify({ dependencies: { '@prisma/client': '8.0.0' } });
  const express = (body) => `import express from 'express';\nimport { prisma } from './db.js';\nconst app = express();\n${body}`;

  const next = "import { prisma } from '../../../../db.js';\nexport async function GET(request, { params }) {\n  const items = await prisma.lineItem.findMany({ where: { orderId: Number(params.id) } });\n  for (const item of items) item.product = await prisma.product.findUnique({ where: { id: item.productId } });\n  return Response.json(items);\n}\n";
  const r1 = expectFindings('Next.js app route: an awaited findUnique per item is an error, with the route from the folders', {
    'db.js': PRISMA, 'package.json': P7, 'app/orders/[id]/items/route.ts': next,
  }, [['error', 'app/orders/[id]/items/route.ts', 4, 'guided']], DB);
  ok('  its endpoint is GET /orders/:id/items', JSON.stringify(r1.findings[0]?.where.endpoints) === JSON.stringify([{ method: 'GET', route: '/orders/:id/items' }]), JSON.stringify(r1.findings[0]?.where.endpoints));

  const server = "import http from 'node:http';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nhttp.createServer(async (req, res) => {\n  const { rows } = await pool.query('select id from orders limit 50');\n  for (const o of rows) await pool.query('select * from items where order_id = $1', [o.id]);\n  res.end();\n}).listen(3000);\n";
  const r2 = expectFindings('node:http request handler: a pg query per row is an error, with no endpoint', { 'server.js': server }, [['error', 'server.js', 6, 'guided']], DB);
  ok('  no endpoint, since node:http has no route', !r2.findings[0]?.where.endpoints);

  const job = "import { prisma } from './db.js';\nexport async function nightly() {\n  const orders = await prisma.order.findMany();\n  for (const o of orders) await prisma.customer.findUnique({ where: { id: o.customerId } });\n}\n";
  const r3 = expectFindings('No handler found anywhere: the finding is info, and says why', { 'db.js': PRISMA, 'package.json': P7, 'jobs.js': job }, [['info', 'jobs.js', 4, 'guided']], DB);
  ok('  it is marked unresolved and names erlang.config.json', r3.findings[0]?.erlang.unresolved === true && /erlang\.config\.json/.test(r3.findings[0]?.message ?? ''));
  const r4 = expectFindings('The same function named as a handler in erlang.config.json: an error, at its method and route', {
    'db.js': PRISMA, 'package.json': P7, 'jobs.js': job,
    'erlang.config.json': JSON.stringify({ handlers: [{ file: 'jobs.js', function: 'nightly', method: 'RUN', route: 'nightly-totals' }] }),
  }, [['error', 'jobs.js', 4, 'guided']], DB);
  ok('  its endpoint is the brief\'s', JSON.stringify(r4.findings[0]?.where.endpoints) === JSON.stringify([{ method: 'RUN', route: 'nightly-totals' }]));
  const r5 = expectFindings('A brief entry that names no function is a note, not an error', {
    'db.js': PRISMA, 'jobs.js': job, 'erlang.config.json': JSON.stringify({ handlers: [{ file: 'jobs.js', function: 'hourly' }] }),
  }, [['info', 'jobs.js', 4, 'guided']], DB);
  ok('  the note names the entry', JSON.stringify(r5.erlang?.checks?.['n-plus-one+per-row-writes']?.notes ?? []).includes('hourly'), JSON.stringify(r5.erlang?.checks?.['n-plus-one+per-row-writes']?.notes));

  const together = express("app.get('/orders', async (req, res) => {\n  const orders = await prisma.order.findMany({ take: 50 });\n  res.json(await Promise.all(orders.map((o) => prisma.customer.findUnique({ where: { id: o.customerId } }))));\n});\n");
  expectFindings('Prisma 7: findUnique per item, started together, is one query and not reported', { 'db.js': PRISMA, 'package.json': P7, 'app.js': together }, [], DB);
  const r6 = expectFindings('Prisma 8 (from package.json): the same code is an error, since 8 drops the batching', { 'db.js': PRISMA, 'package.json': P8, 'app.js': together }, [['error', 'app.js', 6, 'guided']], DB);
  ok('  the message says Prisma 8 does not batch', /Prisma 8\.0\.0 does not batch/.test(r6.findings[0]?.message ?? ''), r6.findings[0]?.message);
  expectFindings('Prisma 8 from package-lock.json wins over a 7 range in package.json', {
    'db.js': PRISMA, 'package.json': P7, 'package-lock.json': JSON.stringify({ packages: { 'node_modules/@prisma/client': { version: '8.0.1' } } }), 'app.js': together,
  }, [['error', 'app.js', 6, 'guided']], DB);
  const awaitFirst = express("app.get('/orders', async (req, res) => {\n  const orders = await prisma.order.findMany({ take: 50 });\n  res.json(await Promise.all(orders.map(async (o) => {\n    const fx = await fetch(`https://fx.internal/${o.currency}`, { signal: AbortSignal.timeout(1000) });\n    return { fx: await fx.json(), customer: await prisma.customer.findUnique({ where: { id: o.customerId } }) };\n  })));\n});\n");
  expectFindings('An unrelated await before findUnique in the callback: info, since the calls may not start together', { 'db.js': PRISMA, 'package.json': P7, 'app.js': awaitFirst }, [['info', 'app.js', 8, 'guided']], DB);

  const counts = express("app.post('/events', async (req, res) => {\n  for (const key of ['a', 'b', 'c']) await prisma.setting.findUnique({ where: { key } });\n  for (let i = 0; i < 1000; i++) await prisma.event.create({ data: { n: i } });\n  res.end();\n});\n");
  const r7 = expectFindings('A fixed list of three is not reported; a loop to 1000 in a handler is', { 'db.js': PRISMA, 'package.json': P7, 'app.js': counts }, [['warning', 'app.js', 6, 'guided']], DB);
  ok('  the list is a fixed count of 1000', r7.findings[0]?.erlang.over === 'fixed count' && /1000 iterations/.test(r7.findings[0]?.message ?? ''));

  const passed = "import Fastify from 'fastify';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nasync function productOf(item) {\n  return (await pool.query('select * from products where id = $1', [item.productId])).rows[0];\n}\nconst app = Fastify();\napp.get('/orders/:id/items', async function items(request) {\n  const { rows } = await pool.query('select * from line_items where order_id = $1', [request.params.id]);\n  return Promise.all(rows.map(productOf));\n});\n";
  const r8 = expectFindings('A helper passed by name to map: reported at the map, with the query in the helper', { 'app.js': passed }, [['error', 'app.js', 10, 'guided']], DB);
  ok('  both places are named', JSON.stringify(r8.findings[0]?.where.locations.map((l) => l.line)) === JSON.stringify([10, 5]));

  const tx = express("app.post('/import', async (req, res) => {\n  await prisma.$transaction(async (tx) => {\n    for (const row of req.body.rows) await tx.order.create({ data: row });\n  });\n  res.end();\n});\n");
  expectFindings('The client an interactive $transaction passes in is Prisma too: create per row, auto', { 'db.js': PRISMA, 'package.json': P7, 'app.js': tx }, [['warning', 'app.js', 6, 'auto']], DB);
  expectAutoFixHolds('  its createMany fix holds', { 'db.js': PRISMA, 'package.json': P7, 'app.js': tx }, DB);
  const nested = express("app.post('/import', async (req, res) => {\n  for (const o of req.body.orders) await prisma.order.create({ data: { total: o.total, items: { create: o.items } } });\n  res.end();\n});\n");
  expectFindings('A create with a nested write is not turned into createMany, which cannot nest: guided', { 'db.js': PRISMA, 'package.json': P7, 'app.js': nested }, [['warning', 'app.js', 5, 'guided']], DB);
  const differ = express("app.put('/prices', async (req, res) => {\n  for (const p of req.body.prices) await prisma.product.update({ where: { id: p.id }, data: { price: p.price } });\n  res.end();\n});\n");
  expectFindings('An update whose data differs per row cannot be one updateMany: guided', { 'db.js': PRISMA, 'package.json': P7, 'app.js': differ }, [['warning', 'app.js', 5, 'guided']], DB);
  const del = express("app.post('/logout-all', async (req, res) => {\n  for (const id of req.body.sessions) await prisma.session.delete({ where: { id } });\n  res.end();\n});\n");
  expectAutoFixHolds('delete per id in a for loop: one deleteMany, and the fix holds', { 'db.js': PRISMA, 'package.json': P7, 'app.js': del }, DB);
  const sqlFor = "import Fastify from 'fastify';\nimport pg from 'pg';\nimport { sqlFor } from './sql.js';\nconst pool = new pg.Pool();\nconst app = Fastify();\napp.post('/counts', async function counts(request) {\n  for (const t of request.body.tables) await pool.query(sqlFor(t));\n});\n";
  expectFindings('A pg statement built at run time: read or write is unknown, so info under n-plus-one', { 'app.js': sqlFor }, [['info', 'app.js', 7, 'guided']], DB);
}

console.log('\nunbounded-query: sinks, caps and statements');
{
  const UQ = ['unbounded-query'];
  const PRISMA = "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n";
  const next = "import { prisma } from '../../db.js';\nexport async function GET() {\n  const events = await prisma.event.findMany();\n  return Response.json(events);\n}\n";
  expectFindings('Next.js route returning Response.json(rows) of a findMany with no take: error', { 'db.js': PRISMA, 'app/events/route.ts': next }, [['error', 'app/events/route.ts', 3, 'guided']], UQ);
  const http = "import http from 'node:http';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nhttp.createServer(async (req, res) => {\n  const { rows } = await pool.query('select * from events');\n  res.end(JSON.stringify(rows));\n}).listen(3000);\n";
  expectFindings('node:http: rows written with res.end(JSON.stringify(rows)): error', { 'server.js': http }, [['error', 'server.js', 5, 'guided']], UQ);
  {
    const DZ = "import Fastify from 'fastify';\nimport { drizzle } from 'drizzle-orm/node-postgres';\nimport { desc, eq } from 'drizzle-orm';\nimport { pgTable, serial, integer, text } from 'drizzle-orm/pg-core';\nconst notes = pgTable('notes', { id: serial('id').primaryKey(), kind: integer('kind'), text: text('text') });\nconst db = drizzle(process.env.DATABASE_URL);\nconst app = Fastify();\napp.post('/notes', async (q) => db.insert(notes).values(q.body));\n";
    const PR = `import Fastify from 'fastify';\n${PRISMA.replace('export ', '')}const app = Fastify();\n`;
    const offered = (name, head, body, want, route = '/notes') => {
      const files = { 'app.js': `${head}app.get('${route}', async (request, reply) => {\n${body}\n});\n` };
      const r = scanOf(subject(files), UQ);
      const f = r.findings[0];
      const o = f?.erlang.offer;
      if (!want) return ok(`no offer: ${name}`, r.status === 'complete' && f?.erlang.fix.kind === 'guided' && !o, `${summary(r)} ${JSON.stringify(o)}`);
      if (!o) return ok(`an offer: ${name}`, false, `${r.status} ${summary(r)}`);
      const dir = subject(files);
      apply(dir, [{ kind: 'auto', edits: o.edits }]);
      const text = readFileSync(join(dir, 'app.js'), 'utf8');
      const after = scanOf(dir, UQ);
      ok(`an offer that ends the list: ${name}`, f.erlang.fix.kind === 'guided' && text.includes(want) && !syntaxErrors('app.js', text).length && after.status === 'complete' && !after.findings.length && /^GET \/notes ends at the first 200 rows/.test(o.note), `${o.note}; after: ${summary(after)}`);
    };
    const ordered = 'await db.select().from(notes).orderBy(desc(notes.id))';
    offered('drizzle, on a page', DZ, `  const rows = ${ordered};\n  return reply.view('notes', { notes: rows });`, 'orderBy(desc(notes.id)).limit(200)');
    offered('drizzle, one step a line', DZ, `  const rows = await db\n    .select()\n    .from(notes)\n    .orderBy(desc(notes.id));\n  return rows;`, '    .orderBy(desc(notes.id))\n    .limit(200);');
    offered('prisma', PR, "  return prisma.note.findMany({ orderBy: { id: 'desc' } });", "{ take: 200, orderBy: { id: 'desc' } }");
    offered('a page of something else, to choose from', DZ, `  const rows = ${ordered};\n  return reply.view('invite', { token: request.params.token, notes: rows });`, null, '/invites/:token');
    offered('a form that is filled in with one', DZ, `  const rows = ${ordered};\n  return reply.view('new', { notes: rows });`, null, '/letters/new');
    offered('no order', DZ, '  return await db.select().from(notes);', null);
    offered('the rows are counted too', DZ, `  const rows = ${ordered};\n  return reply.view('notes', { notes: rows, total: rows.length });`, null);
    offered('the rows are added up', DZ, `  const rows = ${ordered};\n  return { rows, sum: total(rows) };`, null);
    offered('the rows are looked through', DZ, `  const rows = ${ordered};\n  const mine = rows.filter((r) => r.kind === 1);\n  return { rows, mine };`, null);
  }
  const fastify = (body) => `import Fastify from 'fastify';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nconst app = Fastify();\n${body}`;
  expectFindings('A LIMIT interpolated from the query string with no cap: error, auto', { 'app.js': fastify("app.get('/e', async function e(request) {\n  return (await pool.query(`select * from events limit ${request.query.n}`)).rows;\n});\n") }, [['error', 'app.js', 6, 'auto']], UQ);
  expectAutoFixHolds('  the cap applied to the interpolated value holds', { 'app.js': fastify("app.get('/e', async function e(request) {\n  return (await pool.query(`select * from events limit ${request.query.n}`)).rows;\n});\n") }, UQ);
  expectFindings('A page size through a helper that clamps with a comparison is capped', { 'app.js': fastify("const pageOf = (n) => (Number(n) > 100 ? 100 : Number(n) || 20);\napp.get('/e', async function e(request) {\n  return (await pool.query('select * from events limit $1', [pageOf(request.query.n)])).rows;\n});\n") }, [], UQ);
  expectFindings('A page size behind a conditional cap is capped', { 'app.js': fastify("app.get('/e', async function e(request) {\n  const n = Number(request.query.n);\n  const size = n > 100 ? 100 : n;\n  return (await pool.query('select * from events limit $1', [size])).rows;\n});\n") }, [], UQ);
  expectFindings('FETCH FIRST 20 ROWS ONLY is a limit', { 'app.js': fastify("app.get('/e', async function e() {\n  return (await pool.query('select * from events order by id fetch first 20 rows only')).rows;\n});\n") }, [], UQ);
  expectFindings('json_agg packs every row into one: its rows[0] sent is every row, an error', { 'app.js': fastify("app.get('/e', async function e() {\n  return (await pool.query('select json_agg(e) as all from events e')).rows[0];\n});\n") }, [['error', 'app.js', 6, 'guided']], UQ);
  expectFindings('count(*) with GROUP BY returns a row per group: reported', { 'app.js': fastify("app.get('/e', async function e() {\n  return (await pool.query('select kind, count(*) from events group by kind')).rows;\n});\n") }, [['error', 'app.js', 6, 'guided']], UQ);
  expectFindings('A statement built at run time is not judged', { 'app.js': fastify("import { sqlFor } from './sql.js';\napp.get('/e', async function e(request) {\n  return (await pool.query(sqlFor(request.query.t))).rows;\n});\n") }, [], UQ);
  const express = (body) => `import express from 'express';\nimport { prisma } from './db.js';\nconst app = express();\n${body}`;
  expectFindings('findMany with a range filter on the key is not bounded by it', { 'db.js': PRISMA, 'app.js': express("app.get('/e', async (req, res) => {\n  res.json(await prisma.event.findMany({ where: { id: { gt: Number(req.query.after) } } }));\n});\n") }, [['error', 'app.js', 5, 'guided']], UQ);
  expectFindings('findMany options spread from code Erlang cannot read are not judged', { 'db.js': PRISMA, 'app.js': express("import { listOptions } from 'shared-config';\napp.get('/e', async (req, res) => {\n  res.json(await prisma.event.findMany({ ...listOptions }));\n});\n") }, [], UQ);
  expectFindings('Rows whose length alone is sent: a warning, not an error', { 'db.js': PRISMA, 'app.js': express("app.get('/e', async (req, res) => {\n  const all = await prisma.event.findMany();\n  res.json({ total: all.length });\n});\n") }, [['warning', 'app.js', 5, 'guided']], UQ);
  const job = "import { prisma } from './db.js';\nexport async function report() {\n  return prisma.event.findMany();\n}\n";
  expectFindings('No handler found: info', { 'db.js': PRISMA, 'jobs.js': job }, [['info', 'jobs.js', 3, 'guided']], UQ);
  expectFindings('A table named in smallTables is not reported', { 'db.js': PRISMA, 'erlang.config.json': JSON.stringify({ smallTables: ['Country'] }), 'app.js': express("app.get('/c', async (req, res) => {\n  res.json(await prisma.country.findMany());\n});\n") }, [], UQ);
}

console.log('\npool-sizing: deployments, limits and lifetimes');
{
  const { parseYaml } = await import('../lib/yaml.js');
  const [doc] = parseYaml('services:\n  api:\n    image: "postgres:16"   # the db\n    command: ["postgres", "-c", "max_connections=300"]\n    environment:\n      URL: postgres://db:5432/x\n');
  ok('YAML: quoted scalars, flow lists, comments, a colon inside a value, the line of each key', doc.services.api.image === 'postgres:16' && doc.services.api.command[2] === 'max_connections=300' && doc.services.api.environment.URL === 'postgres://db:5432/x' && doc.services.api.$lines.command === 4, JSON.stringify(doc));
  const long = `a${' '.repeat(200_000)}b\nkey: ${'x:'.repeat(100_000)}\n`;
  const t0 = Date.now();
  parseYaml(long);
  ok('YAML: a 200 kB line with no key, and one with 100,000 colons, read in linear time', Date.now() - t0 < 500, `${Date.now() - t0} ms`);
}
{
  const PS = ['pool-sizing'];
  const pg = (max) => `import pg from 'pg';\nexport const pool = new pg.Pool(${max === null ? '' : `{ ${max} }`});\n`;
  const server = "import Fastify from 'fastify';\nimport { pool } from './db.js';\nconst app = Fastify();\napp.get('/x', async function x() { return (await pool.query('select 1')).rows; });\napp.listen({ port: 3000 });\n";
  const compose = (api, db = 'image: postgres:16') => `services:\n  api:\n    build: .\n${api}  db:\n    ${db}\n`;
  expectFindings('Compose replicas × pool max within max_connections: nothing', { 'src/db.js': pg('max: 20'), 'src/server.js': server, 'docker-compose.yml': compose('    command: node src/server.js\n    deploy:\n      replicas: 4\n') }, [], PS);
  expectFindings('A pool with no max (pg default 10) past the limit: error, max inserted', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL'), 'src/server.js': server, 'docker-compose.yml': compose('    command: node src/server.js\n    deploy:\n      replicas: 12\n') }, [['error', 'src/db.js', 2, 'auto']], PS);
  expectAutoFixHolds('  max: 8 inserted: 12 × 8 = 96 of 97', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL'), 'src/server.js': server, 'docker-compose.yml': compose('    command: node src/server.js\n    deploy:\n      replicas: 12\n') }, PS);
  expectFindings('Dockerfile CMD npm start, through package.json, to the entry', { 'src/db.js': pg('max: 40'), 'src/server.js': server, 'package.json': JSON.stringify({ scripts: { start: 'node src/server.js' } }), 'Dockerfile': 'FROM node:22\nCOPY . .\nCMD ["npm", "start"]\n', 'docker-compose.yml': compose('    deploy:\n      replicas: 3\n') }, [['error', 'src/db.js', 2, 'auto']], PS);
  expectFindings('PM2 instances max: the count is unknown, but 2 × 60 already passes 97: error, unresolved, guided', { 'src/db.js': pg('max: 60'), 'src/server.js': server, 'ecosystem.config.cjs': "module.exports = { apps: [{ name: 'api', script: 'src/server.js', instances: 'max' }] };\n", 'docker-compose.yml': compose('    command: pm2-runtime ecosystem.config.cjs\n    deploy:\n      replicas: 2\n') }, [['error', 'src/db.js', 2, 'guided']], PS);
  expectFindings('node:cluster in the entry: the count is unknown and the floor fits: info', { 'src/db.js': pg('max: 10'), 'src/server.js': "import cluster from 'node:cluster';\n" + server, 'docker-compose.yml': compose('    command: node src/server.js\n') }, [['info', 'src/db.js', 2, 'guided']], PS);
  expectFindings('A PgBouncer service in front: info, the database limit is not what the pools meet', { 'src/db.js': pg('max: 50'), 'src/server.js': server, 'docker-compose.yml': compose('    command: node src/server.js\n    deploy:\n      replicas: 4\n  bouncer:\n    image: edoburu/pgbouncer:1.23\n') }, [['info', 'src/db.js', 2, 'guided']], PS);
  expectFindings('max_connections raised on the db service: 4 × 50 within 297', { 'src/db.js': pg('max: 50'), 'src/server.js': server, 'docker-compose.yml': compose('    command: node src/server.js\n    deploy:\n      replicas: 4\n', 'image: postgres:16\n    command: ["postgres", "-c", "max_connections=300"]') }, [], PS);
  const k8s = (replicas) => `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\nspec:\n  replicas: ${replicas}\n  template:\n    spec:\n      containers:\n        - name: api\n          image: example.test/api:1\n          command: ["node", "src/server.js"]\n`;
  expectFindings('Kubernetes with no limit in the repository: info', { 'src/db.js': pg('max: 10'), 'src/server.js': server, 'k8s/api.yaml': k8s(3) }, [['info', 'src/db.js', 2, 'guided']], PS);
  expectFindings('  the limit named in erlang.config.json: 3 × 10 within 97, nothing', { 'src/db.js': pg('max: 10'), 'src/server.js': server, 'k8s/api.yaml': k8s(3), 'erlang.config.json': JSON.stringify({ database: { maxConnections: 100 } }) }, [], PS);
  expectFindings('Helm-templated replicas are unknown: info', { 'src/db.js': pg('max: 10'), 'src/server.js': server, 'k8s/api.yaml': k8s('"{{ .Values.replicas }}"'), 'erlang.config.json': JSON.stringify({ database: { maxConnections: 100 } }) }, [['info', 'src/db.js', 2, 'guided']], PS);
  expectFindings('A pool from a max Erlang cannot read (an env variable): info', { 'src/db.js': pg('max: Number(process.env.PG_MAX)'), 'src/server.js': server, 'docker-compose.yml': compose('    command: node src/server.js\n') }, [['info', 'src/db.js', 2, 'guided']], PS);
  expectFindings('vercel.json: a pool of 5 in every instance: warning, max set to 1', { 'src/db.js': pg('max: 5'), 'src/server.js': server, 'vercel.json': '{}' }, [['warning', 'src/db.js', 2, 'auto']], PS);
  expectAutoFixHolds('  max: 1 holds', { 'src/db.js': pg('max: 5'), 'src/server.js': server, 'vercel.json': '{}' }, PS);
  expectFindings('  a pool with no max (pg default 10): warning, max inserted', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL'), 'src/server.js': server, 'vercel.json': '{}' }, [['warning', 'src/db.js', 2, 'auto']], PS);
  expectFindings('  a pool of 2: nothing', { 'src/db.js': pg('max: 2'), 'src/server.js': server, 'vercel.json': '{}' }, [], PS);
  expectFindings('  a max Erlang cannot read: info', { 'src/db.js': pg('max: Number(process.env.PG_MAX)'), 'src/server.js': server, 'vercel.json': '{}' }, [['info', 'src/db.js', 2, 'guided']], PS);
  const route = "import { pool } from '../../../src/db.js';\nexport async function GET() { return Response.json((await pool.query('select 1')).rows); }\n";
  const next = JSON.stringify({ dependencies: { next: '16.5.2', pg: '8.23.1' } });
  expectFindings('A Next.js app with no deployment file is read as serverless: warning', { 'src/db.js': pg('max: 10'), 'app/api/x/route.js': route, 'package.json': next }, [['warning', 'src/db.js', 2, 'auto']], PS);
  expectFindings('  with a Dockerfile beside it: not serverless, nothing to count', { 'src/db.js': pg('max: 10'), 'app/api/x/route.js': route, 'package.json': next, 'Dockerfile': 'FROM node:22\n' }, [], PS);
  expectFindings('  a pool of 1 on DIRECT_URL: warning, the direct connection', { 'src/db.js': pg('connectionString: process.env.DIRECT_URL, max: 1'), 'app/api/x/route.js': route, 'package.json': next }, [['warning', 'src/db.js', 2, 'guided']], PS);
  expectFindings('  a pool of 1 on a URL the example file gives as Supabase\'s direct host: warning', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL, max: 1'), 'app/api/x/route.js': route, 'package.json': next, '.env.example': 'DATABASE_URL="postgresql://postgres:[YOUR-PASSWORD]@db.abcdefghijklmnopqrst.supabase.co:5432/postgres"\n' }, [['warning', 'src/db.js', 2, 'guided']], PS);
  expectFindings('  the pooler in session mode (port 5432): warning', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL, max: 1'), 'app/api/x/route.js': route, 'package.json': next, '.env.example': 'DATABASE_URL=postgresql://postgres.ref:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:5432/postgres\n' }, [['warning', 'src/db.js', 2, 'guided']], PS);
  expectFindings('  the transaction pooler (port 6543): nothing', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL, max: 1'), 'app/api/x/route.js': route, 'package.json': next, '.env.example': 'DATABASE_URL=postgresql://postgres.ref:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:6543/postgres\n' }, [], PS);
  expectFindings('  a URL Erlang cannot read: not judged', { 'src/db.js': pg('connectionString: process.env.DATABASE_URL, max: 1'), 'app/api/x/route.js': route, 'package.json': next }, [], PS);
  const prismaDb = "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n";
  const prismaRoute = "import { prisma } from '../../../src/db.js';\nexport async function GET() { return Response.json(await prisma.user.findMany({ take: 10 })); }\n";
  const schemaPrisma = 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\nmodel User {\n  id Int @id\n}\n';
  const pooled = (flags) => `DATABASE_URL="postgresql://postgres.ref:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:6543/postgres${flags}"\n`;
  const prisma6 = JSON.stringify({ dependencies: { next: '16.5.2', '@prisma/client': '6.19.3' } });
  expectFindings('Prisma 6 through the transaction pooler with no pgbouncer=true: warning, in the example file', { 'src/db.js': prismaDb, 'app/api/x/route.js': prismaRoute, 'package.json': prisma6, 'prisma/schema.prisma': schemaPrisma, '.env.example': pooled('?connection_limit=1') }, [['warning', '.env.example', 1, 'guided']], PS);
  expectFindings('  with pgbouncer=true: nothing', { 'src/db.js': prismaDb, 'app/api/x/route.js': prismaRoute, 'package.json': prisma6, 'prisma/schema.prisma': schemaPrisma, '.env.example': pooled('?pgbouncer=true&connection_limit=1') }, [], PS);
  expectFindings('  Prisma 7 does not use the engine: only its unknown pool, info', { 'src/db.js': prismaDb, 'app/api/x/route.js': prismaRoute, 'package.json': JSON.stringify({ dependencies: { next: '16.5.2', '@prisma/client': '7.10.1' } }), 'prisma/schema.prisma': schemaPrisma, '.env.example': pooled('') }, [['info', 'src/db.js', 2, 'guided']], PS);
  expectFindings('No deployment file: nothing to count', { 'src/db.js': pg('max: 500'), 'src/server.js': server }, [], PS);
  const handler = (body) => `import Fastify from 'fastify';\nimport pg from 'pg';\nconst app = Fastify();\nlet cached;\n${body}\napp.listen({ port: 3000 });\n`;
  expectFindings('A pool kept in a module variable on first use (if (!x) x = ...) is not per request', { 'src/server.js': handler("app.get('/x', async function x() {\n  if (!cached) cached = new pg.Pool({ max: 2 });\n  return (await cached.query('select 1')).rows;\n});") }, [], PS);
  expectFindings('A pool kept on globalThis is not per request', { 'src/server.js': handler("app.get('/x', async function x() {\n  const pool = (globalThis.pool ??= new pg.Pool({ max: 2 }));\n  return (await pool.query('select 1')).rows;\n});") }, [], PS);
  expectFindings('A pool returned by a factory each handler calls: per request', { 'src/server.js': handler("function makePool() {\n  return new pg.Pool({ max: 2 });\n}\napp.get('/x', async function x() {\n  return (await makePool().query('select 1')).rows;\n});") }, [['error', 'src/server.js', 6, 'guided']], PS);
  expectFindings('A pg Client per request, ended in finally: still per request', { 'src/server.js': handler("app.get('/x', async function x() {\n  const c = new pg.Client();\n  await c.connect();\n  try { return (await c.query('select 1')).rows; } finally { await c.end(); }\n});") }, [['error', 'src/server.js', 6, 'guided']], PS);
}

console.log('\nretry-policy: libraries and loops');
{
  const RP = ['retry-policy'];
  const fastify = (head, body) => `import Fastify from 'fastify';\n${head}\nconst app = Fastify();\n${body}\napp.listen({ port: 3000 });\n`;
  const route = (call) => `app.get('/x', async function x() {\n  return ${call};\n});`;
  const axr = (args) => fastify(`import axios from 'axios';\nimport axiosRetry from 'axios-retry';\naxiosRetry(${args});`, route("(await axios.get('http://up.test/a', { timeout: 2000 })).data"));
  expectFindings('axiosRetry(axios) with no options: no wait, error, an options argument added', { 'app.js': axr('axios') }, [['error', 'app.js', 4, 'auto']], RP);
  expectAutoFixHolds('  { retryDelay: axiosRetry.exponentialDelay } appended', { 'app.js': axr('axios') }, RP);
  expectFindings('axios-retry with linearDelay: error', { 'app.js': axr('axios, { retries: 2, retryDelay: axiosRetry.linearDelay() }') }, [['error', 'app.js', 4, 'auto']], RP);
  expectFindings('axios-retry retrying everything (retryCondition: () => true): RTY-06 warning', { 'app.js': axr('axios, { retryDelay: axiosRetry.exponentialDelay, retryCondition: () => true }') }, [['warning', 'app.js', 4, 'guided']], RP);
  const pr = (opts, inner = "const r = await fetch('http://up.test/a', { signal: AbortSignal.timeout(2000) });\n    if (r.status === 404) throw new AbortError('gone');\n    return r.json();") => fastify("import pRetry, { AbortError } from 'p-retry';", `app.get('/x', async function x() {\n  return pRetry(async () => {\n    ${inner}\n  }${opts});\n});`);
  expectFindings('p-retry with every default: 10 retries, no jitter, waits to 512 s: error', { 'app.js': pr('') }, [['error', 'app.js', 5, 'auto']], RP);
  expectAutoFixHolds('  { randomize: true, maxTimeout: 10_000 } appended', { 'app.js': pr('') }, RP);
  expectFindings('p-retry with retries: Infinity: RTY-01 error', { 'app.js': pr(', { retries: Infinity, randomize: true, maxTimeout: 5000 }') }, [['error', 'app.js', 5, 'auto']], RP);
  expectFindings('p-retry with retries: Infinity and a maxRetryTime is capped', { 'app.js': pr(', { retries: Infinity, maxRetryTime: 10_000, randomize: true, maxTimeout: 5000 }') }, [], RP);
  expectFindings('p-retry around axios with no AbortError: 4xx retried, warning', { 'app.js': pr(', { retries: 2, randomize: true }', "return (await axios.get('http://up.test/a', { timeout: 2000 })).data;").replace("import Fastify from 'fastify';", "import Fastify from 'fastify';\nimport axios from 'axios';") }, [['warning', 'app.js', 6, 'guided']], RP);
  const gt = (retry) => fastify("import got from 'got';", route(`got('http://up.test/a', { timeout: { request: 2000 }, retry: ${retry} }).json()`));
  expectFindings('got with noise: 0: no jitter, error', { 'app.js': gt('{ limit: 2, noise: 0 }') }, [['error', 'app.js', 5, 'auto']], RP);
  expectFindings('got with limit 8 and no backoffLimit: the last wait is 128 s, error', { 'app.js': gt('{ limit: 8 }') }, [['error', 'app.js', 5, 'auto']], RP);
  expectAutoFixHolds('  backoffLimit: 10_000 inserted', { 'app.js': gt('{ limit: 8 }') }, RP);
  expectFindings('got retrying 404: warning', { 'app.js': gt('{ limit: 2, statusCodes: [404, 500, 503] }') }, [['warning', 'app.js', 5, 'guided']], RP);
  const lp = (head, body) => fastify(`import axios from 'axios';\n${head}`, `app.get('/x', async function x() {\n${body}\n});`);
  const tryLoop = (header, wait, extra = '') => `  ${extra}${header} {\n    try {\n      return (await axios.get('http://up.test/a', { timeout: 2000 })).data;\n    } catch (err) {\n      if (attempt >= 3 || err.response?.status < 500) throw err;\n      ${wait}\n    }\n  }`;
  expectFindings('A doubling delay variable with no jitter: error, wrapped in Math.random()', { 'app.js': lp('', tryLoop('for (let attempt = 0; attempt < 4; attempt++)', 'await new Promise((r) => setTimeout(r, delay)); delay *= 2;', 'let delay = 100;\n  ')) }, [['error', 'app.js', 7, 'auto']], RP);
  expectAutoFixHolds('  Math.random() * Math.min(10_000, delay) holds', { 'app.js': lp('', tryLoop('for (let attempt = 0; attempt < 4; attempt++)', 'await new Promise((r) => setTimeout(r, delay)); delay *= 2;', 'let delay = 100;\n  ')) }, RP);
  const goes = (name, body, want) => { const r = scanOf(subject({ 'app.js': lp('', body) }), RP); ok(name, r.status === 'complete' && r.findings.some((f) => f.erlang.issue === 'backoff' || /with no wait/.test(f.message)) === want, summary(r)); };
  const asks = (first, call, onFail = '') => `  const parts = req.query.host.split('.');\n  ${first}\n    try {\n      const r = await axios.get(${call}, { timeout: 2000 });\n      if (r.data.length) return r.data[0];\n    } catch (err) { ${onFail} }\n  }`;
  goes('A loop that asks for another name each pass is no retry', asks('for (let i = 0; i < parts.length; i++) {\n    const name = parts.slice(i).join(".");', '`http://up.test/zones?name=${name}`'), false);
  goes('  one that takes the next address when one fails is none', asks('let at = parts[0];\n  for (let i = 1; i < 4; i++) {', 'at', 'at = parts[i];'), false);
  goes('  one that only counts its attempts in the address is a retry', asks('for (let i = 0; i < 4; i++) {', '`http://up.test/zones?try=${i}`'), true);
  goes('  one that goes round a short list of hosts again and again is a retry', asks('for (let i = 0; i < 9; i++) {', 'parts[i % parts.length]'), true);
  goes('  one whose address changes only on success is a retry', "  let at = req.query.at;\n  for (let i = 0; i < 4; i++) {\n    try {\n      const r = await axios.get(at, { timeout: 2000 });\n      if (!r.data.next) return r.data;\n      at = r.data.next;\n    } catch (err) {}\n  }", true);
  goes('  one that asks two things, one of them the same each pass, is a retry', asks('for (let i = 0; i < 4; i++) {\n    const name = parts[i];', "'http://up.test/a').then(() => axios.get(name)", ''), true);
  expectFindings('A jittered wait that does not grow: warning', { 'app.js': lp("import { setTimeout as sleep } from 'node:timers/promises';", tryLoop('for (let attempt = 0; attempt < 4; attempt++)', 'await sleep(Math.random() * 1000);')) }, [['warning', 'app.js', 6, 'auto']], RP);
  expectFindings('A do-while with a counter capped in its condition and jittered backoff: nothing', { 'app.js': lp("import { setTimeout as sleep } from 'node:timers/promises';", "  let attempt = 0;\n  do {\n    try {\n      return (await axios.get('http://up.test/a', { timeout: 2000 })).data;\n    } catch (err) {\n      if (err.response?.status < 500) throw err;\n      await sleep(Math.random() * Math.min(10_000, 100 * 2 ** attempt));\n    }\n    attempt++;\n  } while (attempt < 3);\n  throw new Error('down');") }, [], RP);
  expectFindings('A retry loop around a project function that calls fetch is a retry', { 'app.js': lp("import { setTimeout as sleep } from 'node:timers/promises';\nasync function up() { const r = await fetch('http://up.test/a', { signal: AbortSignal.timeout(2000) }); if (r.status >= 400 && r.status < 500) throw Object.assign(new Error('4xx'), { status: r.status }); if (!r.ok) throw new Error('5xx'); return r.json(); }", "  for (let attempt = 0; attempt < 3; attempt++) {\n    try {\n      return await up();\n    } catch (err) {\n      if (err.status) throw err;\n      await sleep(250);\n    }\n  }") }, [['error', 'app.js', 7, 'auto']], RP);
  expectFindings('A retry loop around a database query is not judged (outbound HTTP only)', { 'app.js': fastify("import pg from 'pg';\nconst pool = new pg.Pool();", "app.get('/x', async function x() {\n  for (let attempt = 0; attempt < 3; attempt++) {\n    try {\n      return (await pool.query('select 1')).rows;\n    } catch {}\n  }\n});") }, [], RP);
  expectFindings('No handler found: info', { 'job.js': "import axios from 'axios';\nexport async function job() {\n  while (true) {\n    try {\n      return (await axios.get('http://up.test/a', { timeout: 2000 })).data;\n    } catch (err) {\n      if (err.response?.status < 500) throw err;\n    }\n  }\n}\n" }, [['info', 'job.js', 3, 'guided'], ['info', 'job.js', 3, 'guided']], RP);
}

console.log('\nregular expressions: which patterns grow faster than their input');
{
  const { superLinear, slowInput } = await import(pathToFileURL(join(ROOT, 'lib', 'regex.js')).href);
  const ms = (re, text) => { const t = process.hrtime.bigint(); re.test(text); return Number(process.hrtime.bigint() - t) / 1e6; };
  // Each named pattern must be slow on the input Erlang says is slow, and
  // quick on the same number of characters it accepts: the rule's claim, run.
  // [source, growth, shape, repeats for the timing, degree]
  const slow = [['^(a+)+$', 'exponential', 'nested'], ['^(\\w+\\s?)*$', 'exponential', 'nested'], ['^(\\d+\\.?)+$', 'exponential', 'nested'], ['^(?:[a-z0-9]+-?)*$', 'exponential', 'nested'], ['^(a|b+)+$', 'exponential', 'nested'],
    ['^(.|\\s)*x$', 'exponential', 'alternation'], ['<(?:.|\\s)*?>', 'exponential', 'alternation'], ['^"([^"]|\\\\.)*"$', 'exponential', 'alternation'],
    ['^\\d+\\.?\\d*$', 'quadratic', 'adjacent', 20000, 2], ['^\\s*\\s*x', 'quadratic', 'adjacent', 20000, 2], ['\\s+$', 'quadratic', 'unanchored', 20000, 2], ['\\d+px', 'quadratic', 'unanchored', 20000, 2], ['^\\s+|\\s+$', 'quadratic', 'unanchored', 20000, 2],
    ['^(\\d+)(\\.?)(\\d*)$', 'quadratic', 'adjacent', 20000, 2], ['^.*=.*$', 'quadratic', 'adjacent', 20000, 2], ['x\\d+\\d+$', 'quadratic', 'adjacent', 20000, 2],
    // Three repeats in a row, and two in a row in a pattern that may start anywhere: the starting position is the third.
    ['^a*a*a*$', 'cubic', 'adjacent', 1200, 3], ['^\\w+\\s*\\w*\\d*!', 'cubic', 'adjacent', 1200, 3], ['\\d+\\.?\\d*$', 'cubic', 'adjacent', 1200, 3], ['^.*.*=.*x', 'cubic', 'adjacent', 1200, 3],
    // Cloudflare, 2 July 2019: the rule's tail, then the rule. Two repeats side by side through a group, from every starting position; anchored, it is the two alone.
    ['.*(?:.*=.*)', 'cubic', 'adjacent', 1200, 3], [String.raw`(?:(?:\"|'|\]|\}|\\|\d|(?:nan|infinity|true|false|null|undefined|symbol|math)|\`|\-|\+)+[)]*;?((?:\s|-|~|!|{}|\|\||\+)*.*(?:.*=.*)))`, 'cubic', 'adjacent', 1200, 3],
    ['^.*(?:.*=.*)', 'quadratic', 'adjacent', 20000, 2],
    ['a*a*a*$', 'polynomial', 'adjacent', 300, 4],
    // Wikimedia ORES, 23 June 2017: between word boundaries, as it ran, the repeat inside a repeat is what is named, though a quadratic start comes first.
    ['\\b(?:j+[eaiou]+(j+[aeiou]*)*)\\b', 'exponential', 'nested'], ['j+[eaiou]+(j+[aeiou]*)*$', 'exponential', 'nested'], ['^\\d+\\.?\\d*(a+)+$', 'exponential', 'nested'],
    // Alone, nothing after its last repeat can refuse, so only its start is slow.
    ['j+[eaiou]+(j+[aeiou]*)*', 'quadratic', 'unanchored', 20000, 2]];
  for (const [src, growth, shape, repeats, degree = null] of slow) {
    const f = superLinear(src);
    const n = repeats ?? 24;
    const took = f ? ms(new RegExp(src), slowInput(f, n)) : 0;
    ok(`/${src}/ is ${growth}${degree ? `, degree ${degree}` : ''} (${shape}), and slow on its input`, !!f && f.growth === growth && f.degree === degree && f.shape === shape && took > 20, f ? `${f.growth} ${f.degree ?? ''} ${f.shape}; ${took.toFixed(0)} ms on ${n} repeats` : 'not named');
  }

  // The fix in a finding says whether RE2 runs the pattern. That is a claim
  // about another engine, so it is held to the engine: every pattern here,
  // every L09 row, and one of each construct the claim turns on is compiled
  // on RE2, and one RE2 takes must refuse a long slow input quickly and
  // agree with V8 on a short one.
  {
    const { re2Stops, v8Stops } = await import('../checks/blocking-work.js');
    let RE2 = null;
    try { RE2 = (await import('re2')).default; new RE2('a'); } catch (e) { ok('RE2 loads (the re2 devDependency, a native addon)', false, e.message); }
    const rows = JSON.parse(readFileSync(join(ROOT, 'fixtures', 'L09-blocking-work', 'defects.json'), 'utf8')).defects.filter((d) => d.pattern).map((d) => [d.pattern.source, d.pattern.flags, d.id]);
    const stem = '^(a+)+';
    const turns = [['(?=a)' + stem + '$', '', 'a lookahead'], ['(?!b)' + stem + '$', '', 'a negative lookahead'], ['(?<=^)' + stem.slice(1) + '$', '', 'a lookbehind'], ['(?<!b)' + stem.slice(1) + '$', '', 'a negative lookbehind'],
      [stem + '(b)\\2$', '', 'a backreference'], ['^(?<n>a+)+(?<m>b)\\k<m>$', '', 'a named backreference'], [stem + 'b{0,1001}$', '', 'a count over 1,000'], [stem + '(?:b{40}){2}$', '', 'counts that multiply to 80'], [stem + 'b{16}$', '', 'a count of 16'], [stem + 'b{17}$', '', 'a count of 17'],
      [stem + '[^]$', '', 'an empty negated class'], [stem + '\\Z$', '', '\\Z'], [stem + '\\A$', '', '\\A', 'aaA'], [stem + '[\\Q]$', '', '\\Q in a class'], [stem + '\\p{L}$', '', '\\p{L} without the u flag', 'aap{L}'], [stem + '\\p{L}$', 'u', '\\p{L} with it'],
      [stem + '$', 'i', 'the i flag'], [stem + '$', 'u', 'the u flag'], [stem + '$', 'gms', 'the g, m and s flags'], ['^(?<n>a+)+$', '', 'a named group'], [stem + '\\bx$', '', 'a word boundary'], [stem + '\\x41\\u0041\\cA\\d$', '', 'hex, unicode, control and class escapes']];
    const corpus = [...slow.map(([src]) => [src, '', 'named above']), ...rows, ...turns];
    const judged = corpus.map(([src, flags, what, differs]) => ({ src, flags, what, differs, f: superLinear(src, flags) }));
    ok(`each of the ${corpus.length} patterns held to the engines is one the reader names, so each carries the claim`, judged.every((x) => x.f), judged.filter((x) => !x.f).map((x) => `/${x.src}/${x.flags}`).join(' '));
    if (RE2) {
      let ran = 0, refused = 0;
      for (const { src, flags, what, differs, f } of judged.filter((x) => x.f)) {
        const claim = re2Stops(f).length === 0;
        let re = null, why = '';
        try { re = new RE2(src, flags); } catch (e) { why = e.message; }
        if (re) ran++; else refused++;
        let detail = why;
        let holds = claim === !!re;
        // RE2 takes some letter escapes and reads them as something else:
        // then the two engines must differ on the text given.
        if (!claim && re && differs) {
          holds = re.test(differs) !== new RegExp(src, flags).test(differs);
          detail = `RE2 compiled it and ${holds ? 'reads it differently' : 'agrees with V8'} on ${JSON.stringify(differs)}`;
        }
        if (claim && re) {
          const long = slowInput(f, 50000);
          const t = process.hrtime.bigint();
          re.test(long);
          const took = Number(process.hrtime.bigint() - t) / 1e6;
          const short = slowInput(f, 12);
          const same = [short, f.prefix + f.pump.repeat(12), ''].every((text) => { re.lastIndex = 0; return re.test(text) === new RegExp(src, flags.replace(/[gy]/g, '')).test(text); });
          holds = took < 250 && same;
          detail = `${took.toFixed(1)} ms on ${long.length} characters${same ? '' : '; RE2 and V8 disagree on a short input'}`;
        }
        ok(`  RE2 ${claim ? 'runs' : differs ? 'reads differently' : 'refuses'} /${src}/${flags} (${what}), as the fix says`, holds, `${re ? 'RE2 compiled it' : `RE2 refused it: ${why}`}; ${detail}`);
      }
      ok(`  both sides of the claim were met: ${ran} run, ${refused} refused`, ran >= 30 && refused >= 8, `${ran} ran, ${refused} refused`);
    }
    // V8's side: with --enable-experimental-regexp-engine a pattern given the
    // l flag is built only if the non-backtracking engine can run it. Held
    // on the Node the claim was measured on; another major may differ.
    const V8_CLAIM_NODE = 26;
    if (Number(process.versions.node.split('.')[0]) === V8_CLAIM_NODE) {
      const child = spawnSync(process.execPath, ['--enable-experimental-regexp-engine', '-e', 'const out = JSON.parse(process.argv[1]).map(([s, f]) => { try { new RegExp(s, f.replace(/[gy]/g, "") + "l"); return true; } catch { return false; } }); process.stdout.write(JSON.stringify(out));', JSON.stringify(judged.filter((x) => x.f).map((x) => [x.src, x.flags]))], { encoding: 'utf8' });
      const took = child.status === 0 ? JSON.parse(child.stdout) : null;
      const wrong = took ? judged.filter((x) => x.f).filter((x, k) => (v8Stops(x.f, x.flags).length === 0) !== took[k]).map((x) => `/${x.src}/${x.flags} (${x.what}): the fix says ${v8Stops(x.f, x.flags).length ? 'not taken over' : 'taken over'}`) : ['the child did not run'];
      ok(`  V8's non-backtracking engine (Node ${process.versions.node}) builds with the l flag exactly the patterns the fix says it takes over`, wrong.length === 0, wrong.join('; ') || child.stderr);
    } else console.log(`NOTE  V8's side of the fix's claim is held on Node ${V8_CLAIM_NODE} only; this is Node ${process.versions.node}`);
  }

  // The degree is a claim about time, so it is measured: each pattern on
  // its own slow input at three lengths, each twice the last, the fastest of
  // three runs at each, and the slope of log time on log length. The lengths
  // start where one match takes 8 ms, which puts the constant terms below
  // the fit. An exponential pattern has no slope: two more characters must
  // cost 1.8 times as much, where the fourth power at 20 characters would
  // cost 1.5 times (Wikimedia's pattern, the slowest to grow here, costs
  // about 2.4 times).
  const least = (re, text) => Math.min(ms(re, text), ms(re, text), ms(re, text));
  const slopeOf = (src, flags = '') => {
    const f = superLinear(src, flags);
    const re = new RegExp(src, flags.replace(/[gy]/g, ''));
    let n = 64;
    while (least(re, slowInput(f, n)) < 8 && n < 1 << 22) n *= 2;
    const [a, , c] = [n, n * 2, n * 4].map((k) => least(re, slowInput(f, k)));
    return Math.log(c / a) / Math.log(4);
  };
  const doubles = (src, flags = '') => {
    const f = superLinear(src, flags);
    const re = new RegExp(src, flags.replace(/[gy]/g, ''));
    let n = 8;
    while (least(re, slowInput(f, n)) < 8 && n < 40) n++;
    return least(re, slowInput(f, n + 2)) / least(re, slowInput(f, n));
  };
  for (const [src, , , , degree] of slow.filter((x) => x[4] && x[4] <= 3)) {
    const slope = slopeOf(src);
    ok(`  measured: /${src.length > 40 ? `${src.slice(0, 37)}...` : src}/ grows as n^${slope.toFixed(2)}, degree ${degree}`, Math.abs(slope - degree) < 0.5, `slope ${slope.toFixed(2)}`);
  }
  const l09 = JSON.parse(readFileSync(join(ROOT, 'fixtures', 'L09-blocking-work', 'defects.json'), 'utf8')).defects.filter((d) => d.pattern);
  const plantedSource = readFileSync(join(ROOT, 'fixtures', 'L09-blocking-work', 'planted', 'src', 'routes', 'profiles.js'), 'utf8').split('\n');
  ok('L09 plants eight patterns, each row with its pattern as the planted line has it', l09.length === 8 && l09.every((d) => plantedSource[d.where.line - 1].includes(`/${d.pattern.source}/${d.pattern.flags}`) || plantedSource.some((line) => line.includes(`/${d.pattern.source}/${d.pattern.flags}`) && plantedSource[d.where.line - 1].includes(line.match(/const (\w+) =/)?.[1] ?? '\u0000'))), l09.map((d) => d.id).join(' '));
  for (const d of l09) {
    const f = superLinear(d.pattern.source, d.pattern.flags);
    const same = !!f && f.growth === d.growth && (f.degree ?? null) === (d.degree ?? null);
    if (d.degree) {
      const slope = slopeOf(d.pattern.source, d.pattern.flags);
      ok(`  ${d.id} /${d.pattern.source}/ is ${d.growth}, degree ${d.degree}, and measured it grows as n^${slope.toFixed(2)}`, same && Math.abs(slope - d.degree) < 0.5, f ? `${f.growth} ${f.degree}; slope ${slope.toFixed(2)}` : 'not named');
    } else {
      const ratio = doubles(d.pattern.source, d.pattern.flags);
      ok(`  ${d.id} /${d.pattern.source}/ is exponential: two more characters cost ${ratio.toFixed(1)} times as much`, same && ratio > 1.8, f ? `${f.growth}; ratio ${ratio.toFixed(1)}` : 'not named');
    }
  }
  const safe = ['^(a+b)+$', '^\\d+$', '^[a-z0-9]+(?:-[a-z0-9]+)*$', '^\\w+@\\w+\\.com$', '^(foo|bar)+$', '^\\d{4}-\\d{2}-\\d{2}$', '^a+', '^(a|ab)*$', '^\\s*$', '\\bfoo\\b', '^[^@]+@[^@]+$', '^/api/(\\w+)/(\\d+)$', '^(\\w+,)+$', '^\\d+(?:\\.\\d+)?$', '<[^>]*>', '\\s+', '^(a+)+', '[a-z', '\\bj+[aeiou]+(?:j+[aeiou]+)*j*\\b', '\\bj+[aeiou]+', '^(\\w+)=(\\d+)$', '^(?:a+)(?:b+)$'];
  const named = safe.filter((src) => superLinear(src));
  ok(`${safe.length} patterns with no such shape, one of them malformed, are not named`, named.length === 0, named.join('  '));
  ok('a sticky pattern that starts with a repeat is not named', superLinear('\\s+$', 'y') === null, '');

  // The patterns belong to the scanned project, which can be a stranger's
  // pull request. Before the bounds in lib/regex.js the first three of
  // these threw (a string too long, the stack, the engine's own size
  // limit) and the others ran for minutes.
  const hostile = [['bounds nested to 50,000 cubed', '(?:(?:(?:a{50000}){50000}){50000})b+$'], ['a bound of 400 million', 'a{400000000}b*b*$'], ['2,000 repeats, a literal between each', `${'a*b'.repeat(2000)}$`],
    ['3,000 groups deep', `${'('.repeat(3000)}a+${')'.repeat(3000)}+$`], ['500 repeats in a row', `${'\\w*'.repeat(500)}$`], ['330 repeats in a row, under the length limit', `${'\\w*'.repeat(330)}$`],
    ['200 repeats nested', `${'(?:'.repeat(200)}a${')*'.repeat(200)}$`], ['38 repeats nested, under the depth limit', `${'(?:'.repeat(38)}a${')*'.repeat(38)}$`], ['2,000 repeats inside a repeat', `(?:${'a*'.repeat(2000)})*$`],
    ['a shortest match of 60,000 characters', 'x{60000}(a+)+$'], ['a shortest match of 250, then 120 optional repeats', `x{250}${'(?:x*a?)'.repeat(120)}$`]];
  for (const [name, src] of hostile) {
    const t = process.hrtime.bigint();
    let out;
    try { const f = superLinear(src); out = f ? f.growth : 'not judged'; } catch (e) { out = `threw ${e.constructor.name}`; }
    const took = Number(process.hrtime.bigint() - t) / 1e6;
    ok(`  a pattern written against the reader, ${name}: no throw, and back within a second`, !out.startsWith('threw') && took < 1000, `${out}; ${took.toFixed(0)} ms`);
  }
}

console.log('\nblocking-work: regular expressions on request input');
{
  const BW = ['blocking-work'];
  const { superLinear } = await import('../lib/regex.js');
  const { nodeOf } = await import('../checks/blocking-work.js');
  const app = (body, top = '') => ({ 'src/app.js': `import express from 'express';\nconst app = express();\n${top}\napp.post('/x', (req, res) => {\n${body}\n});\napp.listen(3000);\n` });
  expectFindings('An exponential pattern in a const, tested on the body: warning, guided', app('  res.json(SLUG.test(req.body.slug));', 'const SLUG = /^(?:[a-z0-9]+-?)*$/;'), [['warning', 'src/app.js', 5, 'guided']], BW);
  expectFindings('  through new RegExp of a string literal', app("  res.json(new RegExp('^(a+)+$').test(req.query.q));"), [['warning', 'src/app.js', 5, 'guided']], BW);
  expectFindings('  through match and replace on the input', app("  const a = req.body.a.match(/^(\\w+\\s?)*$/);\n  res.json([a, String(req.body.b).replace(/\\s+$/, '')]);"), [['warning', 'src/app.js', 5, 'guided'], ['warning', 'src/app.js', 6, 'guided']], BW);
  expectFindings('  on a value that is not request input: nothing', app("  res.json(/^(a+)+$/.test(process.env.NAME));"), [], BW);
  expectFindings('  a linear pattern on request input: nothing', app("  res.json(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(req.body.slug));"), [], BW);
  {
    const cookie = "  const match = String(req.headers.cookie).match(new RegExp('(?:^|; )' + req.query.name + '=([^;]*)'));\n  res.json(match ? decodeURIComponent(match[1]) : null);";
    const noteOf = (r) => r.findings[0]?.erlang.fix.note ?? '';
    // axios before 1.16.0 read a cookie this way (lib/helpers/cookies.js, GHSA-hfxv-24rg-xrqf).
    const none = expectFindings('A pattern built around request input, as axios 1.15.2 read a cookie: warning, guided', app(cookie), [['warning', 'src/app.js', 5, 'guided']], BW);
    ok('  it is reported as exponential, and with no Node version named the fix names both escapes', none.findings[0]?.erlang.growth === 'exponential' && /RegExp\.escape\(value\) on Node 24 or later, or the escape-string-regexp package/.test(noteOf(none)), noteOf(none));
    const old = scanOf(subject({ ...app(cookie), 'package.json': '{ "engines": { "node": ">=22" } }' }), BW);
    ok('  package.json allows Node 22: the fix is escape-string-regexp', /^Escape the input before it goes into the pattern, so that it is matched as the text it is: the escape-string-regexp package \(package\.json allows Node 22, which has no RegExp\.escape/.test(noteOf(old)), noteOf(old));
    const recent = scanOf(subject({ ...app(cookie), '.nvmrc': 'v24.3.0\n' }), BW);
    ok('  .nvmrc names Node 24: the fix is RegExp.escape', /: RegExp\.escape\(value\), which this project's Node has \(\.nvmrc asks for v24\.3\.0/.test(noteOf(recent)), noteOf(recent));
    ok('  nodeOf: the lowest major a range allows; a range with only an upper bound, or none, says nothing', nodeOf(subject({ 'package.json': '{ "engines": { "node": "^20.11.0 || >=22" } }' }))?.major === 20 && nodeOf(subject({ 'package.json': '{ "engines": { "node": "<25" } }' })) === null && nodeOf(subject({ '.nvmrc': 'lts/*\n' })) === null && nodeOf(subject({ 'package.json': '{ "engines": { "node": ">=24" } }', '.nvmrc': '22\n' }))?.major === 24);
    expectFindings('  the whole source from the request, and a pattern held in a const and built with a template: warning each', app("  const word = new RegExp(`\\\\b${req.params.word}\\\\b`, 'i');\n  res.json([new RegExp(req.body.pattern).test('abc'), word.test(req.body.text)]);"), [['warning', 'src/app.js', 6, 'guided'], ['warning', 'src/app.js', 6, 'guided']], BW);
    expectFindings('  through a function the handler calls with the value: warning, at the match', app('  res.json(find(String(req.headers.cookie), String(req.query.name)));', "function find(text, name) {\n  return text.match(new RegExp(name + '=([^;]*)'));\n}"), [['warning', 'src/app.js', 4, 'guided']], BW);
    expectFindings('  escaped with escape-string-regexp, RegExp.escape or lodash: nothing', app("  res.json([new RegExp(`^${escapeStringRegexp(req.query.q)}`).test('abc'), new RegExp('^' + RegExp.escape(req.query.q)).test('abc'), new RegExp(_.escapeRegExp(req.query.q)).test('abc'), new RegExp(escapeRegExp(req.query.q)).test('abc')]);", "import escapeStringRegexp from 'escape-string-regexp';\nimport _ from 'lodash';\nimport { escapeRegExp } from 'lodash-es';"), [], BW);
    expectFindings('  escaped by hand with a replace to \\$&, in a function of the project: nothing', app("  res.json('abc'.search(new RegExp(esc(req.query.q), 'i')));", "const esc = (s) => s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');"), [], BW);
    expectFindings('  a replace that escapes nothing is no escape: warning', app("  res.json('abc'.search(new RegExp(req.query.q.replace(/\\s/g, ''), 'i')));"), [['warning', 'src/app.js', 5, 'guided']], BW);
    expectFindings('  a number made from the input, and a value that is not request input: nothing', app("  res.json([new RegExp('^v' + Number(req.query.n)).test('v1'), new RegExp(process.env.NAME + '$').test(req.query.q)]);"), [], BW);
  }
  {
    const noteOf = (body, top) => scanOf(subject(app(body, top)), BW).findings[0]?.erlang.fix.note ?? '';
    const plain = noteOf("  res.json(/^\\d+\\.?\\d*$/.test(req.query.q));");
    ok('The fix for a slow pattern names RE2 and V8\'s flag, each with its catch', /RE2 \(the re2 package on npm, a native addon\) runs this one: it has no lookaheads, lookbehinds or backreferences/.test(plain) && /is experimental and is set for the whole process by a flag on node's command line, which NODE_OPTIONS does not accept: with --enable-experimental-regexp-engine-on-excessive-backtracks/.test(plain) && /or cut the input to a length/.test(plain), plain);
    const look = noteOf("  res.json(/^(?=\\d)\\d+\\.?\\d*$/.test(req.query.q));");
    ok('  a pattern with a lookahead: RE2 cannot run it, V8 does not take it over, and the rewrite or the length limit is the fix', /cannot run this pattern as it is written: it has no lookaheads, lookbehinds or backreferences, and the pattern uses a lookahead\. V8's experimental non-backtracking engine does not take this pattern over either \(a lookahead\), so the rewrite or the length limit is the fix\.$/.test(look), look);
    const back = noteOf("  res.json(/^(a+)+\\s(\\w)\\2$/.test(req.query.q));");
    ok('  an exponential one with a backreference: the rewrite is the fix', /the pattern uses a backreference\..*\(a backreference\), so the rewrite is the fix\.$/.test(back), back);
    const behind = noteOf("  res.json(/(?<=x)\\d+\\.?\\d*$/.test(req.query.q));");
    ok('  a lookbehind: not RE2, and V8\'s engine can take it over', /the pattern uses a lookbehind\. V8's own non-backtracking engine can take it over, but it is experimental/.test(behind) && /Short of that, the rewrite or the length limit is the fix\.$/.test(behind), behind);
    const flagged = noteOf("  res.json(/^\\d+\\.?\\d*$/iu.test(req.query.q));");
    ok('  the i and u flags: RE2 runs it, V8\'s engine does not take it over', /RE2 \(the re2 package on npm, a native addon\) runs this one/.test(flagged) && /does not take this pattern over \(its i flag and its u flag\)\.$/.test(flagged), flagged);
    ok('  the reader says what a pattern uses', String(superLinear('(?<!x)(?=y)(a+)+$').uses) === 'lookahead,lookbehind' && superLinear('^(a+)+$').uses.length === 0 && String(superLinear('^(a+)+(b)\\2$').uses) === 'backreference');
  }
  expectFindings('A quadratic pattern on input sliced to 200 characters: nothing', app("  res.json(String(req.body.name).slice(0, 200).replace(/\\s+$/, ''));"), [], BW);
  expectFindings('  sliced to 50,000: warning', app("  res.json(String(req.body.name).slice(0, 50000).replace(/\\s+$/, ''));"), [['warning', 'src/app.js', 5, 'guided']], BW);
  expectFindings('  after a length check that returns: nothing', app("  const q = req.query.q;\n  if (q.length > 64) return res.status(400).end();\n  res.json(/^\\d+\\.?\\d*$/.test(q));"), [], BW);
  expectFindings('  a length check that does not leave: warning', app("  const q = req.query.q;\n  if (q.length > 64) console.log('long');\n  res.json(/^\\d+\\.?\\d*$/.test(q));"), [['warning', 'src/app.js', 7, 'guided']], BW);
  expectFindings('An exponential pattern on sliced input is still a warning', app("  res.json(/^(a+)+$/.test(req.body.s.slice(0, 100)));"), [['warning', 'src/app.js', 5, 'guided']], BW);
  expectFindings('Two repeats side by side through a group, on the body: warning', app("  res.json(/.*(?:.*=.*)/.test(req.body.rule));"), [['warning', 'src/app.js', 5, 'guided']], BW);
  {
    const of = (body) => { const r = scanOf(subject(app(body)), BW); return r.findings.map((f) => `${f.erlang.growth} ${f.erlang.degree ?? '-'}`).join(','); };
    ok('  it is reported as cubic, degree 3, and the message says the cube', of("  res.json(/.*(?:.*=.*)/.test(req.body.rule));") === 'cubic 3' && /three|cube/.test(scanOf(subject(app("  res.json(/.*(?:.*=.*)/.test(req.body.rule));")), BW).findings[0].message), of("  res.json(/.*(?:.*=.*)/.test(req.body.rule));"));
    ok('  a quadratic pattern carries degree 2, an exponential one no degree', of("  res.json(/^\\d+\\.?\\d*$/.test(req.body.n));") === 'quadratic 2' && of("  res.json(/^(a+)+$/.test(req.body.n));") === 'exponential -', '');
    ok('  a cubic pattern on input cut to 2,000 characters is still reported; cut to 400, it is not', of("  res.json(/.*(?:.*=.*)/.test(String(req.body.rule).slice(0, 2000)));") === 'cubic 3' && of("  res.json(/.*(?:.*=.*)/.test(String(req.body.rule).slice(0, 400)));") === '', of("  res.json(/.*(?:.*=.*)/.test(String(req.body.rule).slice(0, 2000)));"));
  }
  expectFindings('A repeat inside a repeat behind a quadratic start: warning, and sliced input does not excuse it', app("  res.json(/\\b(?:j+[eaiou]+(j+[aeiou]*)*)\\b/i.test(String(req.body.text).slice(0, 500)));"), [['warning', 'src/app.js', 5, 'guided']], BW);
  {
    const r = expectFindings('A pattern written against the reader beside a slow one: the scan completes and the slow one is reported', app("  res.json([HUGE.test(req.body.a), DEEP.test(req.body.a), /^(a+)+$/.test(req.body.b)]);", `const HUGE = /(?:(?:(?:a{50000}){50000}){50000})b+$/;\nconst DEEP = /${'\\w*'.repeat(500)}$/;`), [['warning', 'src/app.js', 6, 'guided']], BW);
    ok('  the pattern too long to read is counted as skipped', r.erlang.checks['blocking-work'].skipped.regexTooLong === 1, JSON.stringify(r.erlang.checks['blocking-work'].skipped));
  }
  expectFindings('With no request handler, patterns are not judged', { 'scripts/clean.js': "export const ok = (s) => /^(a+)+$/.test(s);\n" }, [], BW);
}

console.log('\ndeadline-order: a call\'s timeout against its request\'s deadline');
{
  const DO = ['deadline-order'];
  const route = (body, top = 'export const maxDuration = 10;') => ({ 'app/api/x/route.ts': `${top}\nexport async function GET() {\n${body}\n}\n` });
  expectFindings('fetch given 30 s under maxDuration = 10: warning, guided', route("  return fetch('https://a.example', { signal: AbortSignal.timeout(30_000) });"), [['warning', 'app/api/x/route.ts', 3, 'guided']], DO);
  expectFindings('  the timeout through a const and a product', route("  return fetch('https://a.example', { signal: AbortSignal.timeout(SLOW) });", 'export const maxDuration = 10;\nconst SLOW = 30 * 1000;').valueOf(), [['warning', 'app/api/x/route.ts', 4, 'guided']], DO);
  expectFindings('  equal to the deadline: warning', route("  return fetch('https://a.example', { signal: AbortSignal.timeout(10_000) });"), [['warning', 'app/api/x/route.ts', 3, 'guided']], DO);
  expectFindings('  below the deadline: nothing', route("  return fetch('https://a.example', { signal: AbortSignal.timeout(9_000) });"), [], DO);
  expectFindings('  no deadline stated: nothing', route("  return fetch('https://a.example', { signal: AbortSignal.timeout(90_000) });", ''), [], DO);
  expectFindings('  a timeout that cannot be read: nothing', route("  return fetch('https://a.example', { signal: AbortSignal.timeout(Number(process.env.T)) });"), [], DO);
  const express = (lines) => ({ 'src/app.js': `import express from 'express';\nimport timeout from 'connect-timeout';\nimport axios from 'axios';\nimport pg from 'pg';\n${lines}\napp.listen(3000);\n` });
  expectFindings('connect-timeout at 5 s: the pool\'s statement_timeout and an axios instance over it', express("const pool = new pg.Pool({ statement_timeout: 60_000 });\nconst api = axios.create({ timeout: 15000 });\nconst app = express();\napp.use(timeout('5s'));\napp.get('/a', async (req, res) => res.json((await pool.query('select 1')).rows));\napp.get('/b', async (req, res) => res.json((await api.get('/s')).data));\napp.get('/c', async (req, res) => res.json((await axios.get('https://x.example', { timeout: 2000 })).data));"), [['warning', 'src/app.js', 5, 'guided'], ['warning', 'src/app.js', 10, 'guided']], DO);
  expectFindings('server.requestTimeout on what app.listen returns', { 'src/app.js': "import express from 'express';\nconst app = express();\napp.get('/a', async (req, res) => res.json(await (await fetch('https://a.example', { signal: AbortSignal.timeout(20_000) })).json()));\nconst server = app.listen(3000);\nserver.requestTimeout = 10_000;\n" }, [['warning', 'src/app.js', 3, 'guided']], DO);
  expectFindings('Fastify\'s requestTimeout', { 'src/app.js': "import Fastify from 'fastify';\nconst app = Fastify({ requestTimeout: 8000 });\napp.get('/a', async () => (await fetch('https://a.example', { signal: AbortSignal.timeout(8000) })).json());\napp.listen({ port: 3000 });\n" }, [['warning', 'src/app.js', 3, 'guided']], DO);
  const loop = (ms, n, wait = 'Math.random() * 200') => route(`  for (let i = 0; i < ${n}; i++) {\n    try {\n      const res = await fetch('https://a.example', { signal: AbortSignal.timeout(${ms}) });\n      if (res.ok) return res;\n    } catch {}\n    await new Promise((r) => setTimeout(r, ${wait}));\n  }\n  return Response.json({}, { status: 503 });`);
  expectFindings('fetch given 4 s, tried three times by a loop, under 10 s: 12 s, warning', loop('4_000', 3), [['warning', 'app/api/x/route.ts', 5, 'guided']], DO);
  expectFindings('  given 3 s: 9 s, nothing', loop('3_000', 3), [], DO);
  expectFindings('  given 3 s with a fixed 600 ms wait: 10.2 s, warning', loop('3_000', 3, '600'), [['warning', 'app/api/x/route.ts', 5, 'guided']], DO);
  expectFindings('  a loop whose attempts cannot be counted is one attempt: nothing', route("  let done = false;\n  while (!done) {\n    try {\n      const res = await fetch('https://a.example', { signal: AbortSignal.timeout(4_000) });\n      if (res.ok) return res;\n    } catch { done = Math.random() > 0.5; }\n  }\n  return Response.json({});"), [], DO);
  expectFindings('  while (true): no limit, warning', route("  while (true) {\n    try {\n      const res = await fetch('https://a.example', { signal: AbortSignal.timeout(4_000) });\n      if (res.ok) return res;\n    } catch {}\n  }"), [['warning', 'app/api/x/route.ts', 5, 'guided']], DO);
  const withGot = (opts) => ({ 'app/api/x/route.ts': `import got from 'got';\nexport const maxDuration = 10;\nexport async function GET() {\n  return Response.json(await got.get('https://a.example', ${opts}).json());\n}\nexport async function POST() {\n  return Response.json(await got.post('https://a.example', ${opts}).json());\n}\n` });
  expectFindings('got given 4 s: its GET is tried three times by default, 15 s; its POST is not', withGot('{ timeout: { request: 4_000 } }'), [['warning', 'app/api/x/route.ts', 4, 'guided']], DO);
  expectFindings('  with retry.limit 0: nothing', withGot('{ timeout: { request: 4_000 }, retry: { limit: 0 } }'), [], DO);
  expectFindings('  with retry.limit 1: 9 s, nothing', withGot('{ timeout: { request: 4_000 }, retry: { limit: 1 } }'), [], DO);
  expectFindings('  with retry.limit 3: the GET is tried four times, 23 s; the POST still is not retried', withGot("{ timeout: { request: 4_000 }, retry: { limit: 3 } }"), [['warning', 'app/api/x/route.ts', 4, 'guided']], DO);
  expectFindings('  with retry.methods naming POST: both are retried', withGot("{ timeout: { request: 4_000 }, retry: { limit: 2, methods: ['GET', 'POST'] } }"), [['warning', 'app/api/x/route.ts', 4, 'guided'], ['warning', 'app/api/x/route.ts', 7, 'guided']], DO);
  const withAxios = (retryOpts, wrap = (c) => c) => ({ 'app/api/x/route.ts': `import axios from 'axios';\nimport axiosRetry from 'axios-retry';\nimport pRetry from 'p-retry';\nexport const maxDuration = 10;\nconst api = axios.create({ timeout: 4_000 });\n${retryOpts ? `axiosRetry(api, ${retryOpts});` : ''}\nexport async function GET() {\n  return Response.json((await ${wrap("api.get('/a')")}).data);\n}\n` });
  expectFindings('axios given 4 s under axios-retry: the timeout covers every attempt, nothing', withAxios('{ retries: 5 }'), [], DO);
  expectFindings('  with shouldResetTimeout: true: four attempts, 16 s, warning', withAxios('{ retries: 3, shouldResetTimeout: true }'), [['warning', 'app/api/x/route.ts', 8, 'guided']], DO);
  expectFindings('  inside p-retry with retries: 2 and its default 1 s and 2 s waits: 15 s, warning', withAxios(null, (c) => `pRetry(() => ${c}, { retries: 2 })`), [['warning', 'app/api/x/route.ts', 8, 'guided']], DO);
  expectFindings('  inside p-retry with retries: 1 and minTimeout: 100: 8.1 s, nothing', withAxios(null, (c) => `pRetry(() => ${c}, { retries: 1, minTimeout: 100 })`), [], DO);
  expectFindings('  inside p-retry with retries: 0: nothing', withAxios(null, (c) => `pRetry(() => ${c}, { retries: 0 })`), [], DO);
  expectFindings('A long timeout in a script no request reaches: nothing', { ...route("  return Response.json({});"), 'scripts/sync.ts': "await fetch('https://a.example', { signal: AbortSignal.timeout(300_000) });\n" }, [], DO);
}

console.log('\ndynamic-page: pages rendered per visitor');
{
  const DP = ['dynamic-page'];
  const page = 'export default function Page() { return null; }\n';
  const layout = (body = '', top = '') => `${top}\nexport default async function Layout({ children }) {\n${body}\n  return children;\n}\n`;
  const cookieLayout = layout('  const theme = (await cookies()).get("theme");', "import { cookies } from 'next/headers';");
  expectFindings('cookies() in a layout over a page that reads nothing: warning, guided', { 'app/layout.tsx': cookieLayout, 'app/page.tsx': page }, [['warning', 'app/layout.tsx', 3, 'guided']], DP);
  expectFindings('  under src/app', { 'src/app/layout.tsx': cookieLayout, 'src/app/about/page.tsx': page }, [['warning', 'src/app/layout.tsx', 3, 'guided']], DP);
  expectFindings('  in a component the layout renders', { 'app/layout.tsx': "import { Bar } from '../components/Bar';\nexport default function Layout({ children }) { return <div><Bar />{children}</div>; }\n", 'components/Bar.tsx': "import { headers } from 'next/headers';\nexport async function Bar() {\n  const h = await headers();\n  return <p>{h.get('x-region')}</p>;\n}\n", 'app/page.tsx': page }, [['warning', 'components/Bar.tsx', 3, 'guided']], DP);
  expectFindings('  every page under it reads the request itself: nothing', { 'app/layout.tsx': cookieLayout, 'app/page.tsx': "import { cookies } from 'next/headers';\nexport default async function Page() { return (await cookies()).get('s')?.value; }\n" }, [], DP);
  expectFindings('  a client component is not followed: nothing', { 'app/layout.tsx': "import { Bar } from '../components/Bar';\nexport default function Layout({ children }) { return <div><Bar />{children}</div>; }\n", 'components/Bar.tsx': "'use client';\nimport { cookies } from 'next/headers';\nexport function Bar() { cookies(); return null; }\n", 'app/page.tsx': page }, [], DP);
  expectFindings('  with cacheComponents enabled: nothing', { 'app/layout.tsx': cookieLayout, 'app/page.tsx': page, 'next.config.ts': 'export default { cacheComponents: true };\n' }, [], DP);
  expectFindings('force-dynamic on a page that reads nothing: warning', { 'app/page.tsx': `export const dynamic = 'force-dynamic';\n${page}` }, [['warning', 'app/page.tsx', 1, 'guided']], DP);
  expectFindings('  on a page with a searchParams prop: nothing', { 'app/page.tsx': "export const dynamic = 'force-dynamic';\nexport default async function Page({ searchParams }) { return (await searchParams).q; }\n" }, [], DP);
  expectFindings('  on a page that calls an imported auth(): nothing', { 'app/page.tsx': "import { auth } from '@/auth';\nexport const dynamic = 'force-dynamic';\nexport default async function Page() { return (await auth())?.user?.name; }\n" }, [], DP);
  const v5 = (authTs, pageTs) => ({ 'auth.ts': authTs, 'app/page.tsx': pageTs });
  const nextAuth = "import NextAuth from 'next-auth';\nexport const { handlers, auth, signIn } = NextAuth({ providers: [] });\n";
  const forced = (imports, body) => `${imports}\nexport const dynamic = 'force-dynamic';\nexport default async function Page() {\n${body}\n}\n`;
  expectFindings('  on a page that calls the auth its own module destructured from NextAuth(...): nothing', v5(nextAuth, forced("import { auth } from '../auth';", '  return (await auth())?.user?.name;')), [], DP);
  expectFindings('  the reader renamed in the module and again in the page: nothing', v5("import NextAuth from 'next-auth';\nexport const { auth: session } = NextAuth({ providers: [] });\n", forced("import { session as who } from '../auth';", '  return (await who())?.user?.name;')), [], DP);
  expectFindings('  called in a component the page renders: nothing', { ...v5(nextAuth, forced("import { Name } from '../components/Name';", '  return <Name />;')), 'components/Name.tsx': "import { auth } from '../auth';\nexport async function Name() { return <p>{(await auth())?.user?.name}</p>; }\n" }, [], DP);
  expectFindings('  auth imported and never called: warning', v5(nextAuth, forced("import { auth } from '../auth';", '  return null;')), [['warning', 'app/page.tsx', 2, 'guided']], DP);
  expectFindings('  auth only passed on, not called: warning', v5(nextAuth, forced("import { auth } from '../auth';\nconst readers = [auth];", '  const read = auth;\n  return <p data-n={readers.length}>{typeof read}</p>;')), [['warning', 'app/page.tsx', 3, 'guided']], DP);
  expectFindings('  signIn from the same call is not a session read: warning', v5(nextAuth, forced("import { signIn } from '../auth';", '  await signIn();\n  return null;')), [['warning', 'app/page.tsx', 2, 'guided']], DP);
  expectFindings('  an auth destructured from a call that is no auth library: warning', v5("import { make } from 'some-kit';\nexport const { auth } = make();\n", forced("import { auth } from '../auth';", '  return (await auth())?.user?.name;')), [['warning', 'app/page.tsx', 2, 'guided']], DP);
  expectFindings('  force-static, and revalidate = 60: nothing', { 'app/page.tsx': `export const dynamic = 'force-static';\nexport const revalidate = 60;\n${page}` }, [], DP);
  expectFindings('A no-store fetch on a page that reads nothing: warning', { 'app/page.tsx': "export default async function Page() {\n  const r = await fetch('https://cms.example/posts', { cache: 'no-store' });\n  return (await r.json()).length;\n}\n" }, [['warning', 'app/page.tsx', 2, 'guided']], DP);
  expectFindings('  with a lifetime, or with the default: nothing', { 'app/page.tsx': "export default async function Page() {\n  const a = await fetch('https://cms.example/a', { next: { revalidate: 60 } });\n  const b = await fetch('https://cms.example/b');\n  return [a.status, b.status];\n}\n" }, [], DP);
  expectFindings('A project with no app/ pages is not judged', { 'pages/index.tsx': "export const dynamic = 'force-dynamic';\nexport default function Home() { return null; }\n" }, [], DP);
}

console.log('\nclient-load: effects, polling, refetch defaults and reconnects');
{
  const CL = ['client-load'];
  const comp = (body, imports = "import { useEffect, useState, useMemo, useCallback } from 'react';") => ({ 'src/List.jsx': `${imports}\nexport function List({ id }) {\n  const [rows, setRows] = useState([]);\n${body}\n  return rows.length;\n}\n` });
  expectFindings('An effect that fetches and depends on an object made in the component: warning, guided', comp("  const opts = { id };\n  useEffect(() => { fetch('/api/rows').then((r) => r.json()).then(setRows); }, [opts]);"), [['warning', 'src/List.jsx', 5, 'guided']], CL);
  expectFindings('  on a function made in the component', comp("  const load = () => fetch('/api/rows').then((r) => r.json()).then(setRows);\n  useEffect(() => { load(); }, [load]);"), [['warning', 'src/List.jsx', 5, 'guided']], CL);
  expectFindings('  the function wrapped in useCallback: nothing', comp("  const load = useCallback(() => fetch('/api/rows').then((r) => r.json()).then(setRows), []);\n  useEffect(() => { load(); }, [load]);"), [], CL);
  expectFindings('  on a prop and on state: nothing', comp("  useEffect(() => { fetch(`/api/rows/${id}`).then((r) => r.json()).then(setRows); }, [id, rows.length]);"), [], CL);
  expectFindings('  no dependency list: warning', comp("  useEffect(() => { fetch('/api/rows').then((r) => r.json()).then(setRows); });"), [['warning', 'src/List.jsx', 4, 'guided']], CL);
  expectFindings('  an effect that does not call the API, on an object: nothing', comp("  const opts = { id };\n  useEffect(() => { document.title = String(opts.id); }, [opts]);"), [], CL);
  expectFindings('  React.useEffect through the default import', comp("  React.useEffect(() => { fetch('/api/rows').then((r) => r.json()).then(setRows); });", "import React, { useState } from 'react';"), [['warning', 'src/List.jsx', 4, 'guided']], CL);
  expectFindings('setInterval that fetches, with no visibility check: warning', comp("  useEffect(() => { const t = setInterval(() => fetch('/api/rows').then((r) => r.json()).then(setRows), 3000); return () => clearInterval(t); }, []);"), [['warning', 'src/List.jsx', 4, 'guided']], CL);
  expectFindings('  with a visibilitychange listener in the effect: nothing', comp("  useEffect(() => { const load = () => fetch('/api/rows').then((r) => r.json()).then(setRows); let t = setInterval(load, 3000); const v = () => { clearInterval(t); if (!document.hidden) t = setInterval(load, 3000); }; document.addEventListener('visibilitychange', v); return () => clearInterval(t); }, []);"), [], CL);
  const next = (hook, imports) => ({ 'app/api/rows/route.ts': "import pg from 'pg';\nconst pool = new pg.Pool({ max: 1 });\nexport async function GET() { return Response.json((await pool.query('select id from rows limit 10')).rows); }\n", 'app/api/ping/route.ts': 'export async function GET() { return Response.json({}); }\n', 'components/Rows.tsx': `'use client';\n${imports}\nconst get = (url) => fetch(url).then((r) => r.json());\nexport function Rows() {\n${hook}\n  return null;\n}\n` });
  expectFindings('useSWR on its defaults for a handler that reads the database: warning', next("  const rows = useSWR('/api/rows', get);", "import useSWR from 'swr';"), [['warning', 'components/Rows.tsx', 5, 'guided']], CL);
  expectFindings('  for a handler that reads nothing, and for another origin: nothing', next("  const a = useSWR('/api/ping', get);\n  const b = useSWR('https://other.example/rows', get);", "import useSWR from 'swr';"), [], CL);
  expectFindings('  with SWRConfig setting the defaults: nothing', next("  const rows = useSWR('/api/rows', get);\n  if (!rows.data) return <SWRConfig value={{ revalidateOnFocus: false }}><p /></SWRConfig>;", "import useSWR, { SWRConfig } from 'swr';"), [], CL);
  expectFindings('useQuery on its defaults: warning; with staleTime: nothing', next("  const a = useQuery({ queryKey: ['rows'], queryFn: () => get('/api/rows') });\n  const b = useQuery({ queryKey: ['rows2'], queryFn: () => get('/api/rows'), staleTime: 60_000 });", "import { useQuery } from '@tanstack/react-query';"), [['warning', 'components/Rows.tsx', 5, 'guided']], CL);
  expectFindings('  with defaultOptions on the QueryClient: nothing', next("  const a = useQuery({ queryKey: ['rows'], queryFn: () => get('/api/rows') });", "import { useQuery, QueryClient } from '@tanstack/react-query';\nexport const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });"), [], CL);
  expectFindings('refetchInterval with refetchIntervalInBackground: true: warning', next("  const a = useQuery({ queryKey: ['p'], queryFn: () => get('/api/ping'), refetchInterval: 5000, refetchIntervalInBackground: true });", "import { useQuery } from '@tanstack/react-query';"), [['warning', 'components/Rows.tsx', 5, 'guided']], CL);
  const socket = (onclose) => ({ 'src/feed.js': `export function feed(url, onLine) {\n  let attempt = 0;\n  function connect() {\n    const ws = new WebSocket(url);\n    ws.onmessage = (e) => onLine(e.data);\n    ${onclose}\n  }\n  connect();\n}\n` });
  expectFindings('A WebSocket reconnected after a fixed delay: warning', socket('ws.onclose = () => setTimeout(connect, 2000);'), [['warning', 'src/feed.js', 6, 'guided']], CL);
  expectFindings('  reconnected at once, from addEventListener', socket("ws.addEventListener('close', () => connect());"), [['warning', 'src/feed.js', 6, 'guided']], CL);
  expectFindings('  with a random factor in the delay: nothing', socket('ws.onclose = () => setTimeout(connect, Math.min(30000, 500 * 2 ** attempt++) * (0.5 + Math.random()));'), [], CL);
  expectFindings('  never reconnected: nothing', socket('ws.onclose = () => onLine(null);'), [], CL);
}

console.log('\nrls-cost: policies read from the SQL files');
{
  const RC = ['rls-cost'];
  const tables = 'create table todos (id uuid primary key, user_id uuid not null, team_id uuid, done boolean);\ncreate table members (team_id uuid, user_id uuid);\n';
  const idx = 'create index todos_user_id_idx on todos (user_id);\n';
  const m = (sql) => ({ 'supabase/migrations/001_init.sql': sql });
  expectFindings('auth.uid() bare in USING: warning, a new migration', m(`${tables}${idx}create policy own on todos using (auth.uid() = user_id);\n`), [['warning', 'supabase/migrations/001_init.sql', 4, 'auto']], RC);
  expectAutoFixHolds('  the ALTER POLICY it writes holds', m(`${tables}${idx}create policy own on todos using (auth.uid() = user_id);\n`), RC);
  expectFindings('  in a migration that is not numbered: guided', { 'schema.sql': `${tables}${idx}create policy own on todos using (auth.uid() = user_id);\n` }, [['warning', 'schema.sql', 4, 'guided']], RC);
  expectFindings('  wrapped in a scalar subquery: nothing', m(`${tables}${idx}create policy own on todos using ((select auth.uid()) = user_id);\n`), [], RC);
  expectFindings('  inside a subquery that is computed once: nothing', m(`${tables}create index todos_team_id_idx on todos (team_id);\ncreate policy team on todos using (team_id in (select team_id from members where user_id = auth.uid()));\n`), [], RC);
  expectFindings('  in WITH CHECK, with a JSON operator after the call: warning', m(`${tables}create policy ins on todos for update with check ((auth.jwt() ->> 'team')::uuid = team_id);\n`), [['warning', 'supabase/migrations/001_init.sql', 3, 'auto']], RC);
  expectFindings('  in a policy for INSERT alone, which reads no rows: nothing', m(`${tables}create policy ins on todos for insert with check (auth.uid() = user_id);\n`), [], RC);
  const said = (sql) => scanOf(subject(m(sql)), RC, true).findings.map((x) => (x.erlang.byHand ? `by hand: ${x.erlang.byHand.why}` : x.severity)).join('; ') || 'silent';
  const is = (name, got, want) => ok(name, typeof want === 'string' ? got === want : want.test(got), got);
  const own = 'create policy own on todos for select using (user_id = auth.uid());\n';
  const FEW = /^by hand: an index on todos starts with user_id/;
  is('  a call whose column an index starts with is by hand', said(`${tables}${idx}${own}`), FEW);
  is('  the same call with no such index is a problem', said(`${tables}create index on todos (team_id, user_id);\n${own}`), 'warning; warning');
  is('  the same with an OR beside it is a problem', said(`${tables}${idx}create policy own on todos for select using (user_id = auth.uid() or done);\n`), 'warning');
  is('  the same with another policy that lets the same caller read by no index is a problem', said(`${tables}${idx}${own}create policy staff on todos for select using (done);\n`), 'warning');
  is('  another policy for other rows of the index, for writing or for another role changes nothing', said(`${tables}${idx}${own}create policy again on todos using (user_id = (select auth.uid()));\ncreate policy add on todos for insert with check (done);\ncreate policy all_of_it on todos to service_role using (true);\n`), FEW);
  is('  a call handed to a function, which may read a table for each row, is a problem', said(`${tables}${idx}create policy staff on todos for select using (user_id = auth.uid() and has_role(auth.uid(), 'admin'));\n`), 'warning');
  is('  a call in WITH CHECK alone, beside a USING, is by hand', said(`${tables}${idx}create policy change on todos for update using (user_id = (select auth.uid())) with check (user_id = auth.uid());\n`), /^by hand: the call is only in WITH CHECK/);
  const likes = (cmd) => `create table likes (note_id uuid, user_id uuid, primary key (note_id, user_id));\ncreate policy own on likes for ${cmd} using (user_id = (select auth.uid()));\n`;
  is('  a DELETE policy on a column of the key is by hand', said(likes('delete')), /^by hand: the policy is for DELETE alone/);
  is('  the same policy for SELECT is a problem', said(likes('select')), 'warning');
  expectFindings('  a later ALTER POLICY wraps it: nothing', { ...m(`${tables}${idx}create policy own on todos using (auth.uid() = user_id);\n`), 'supabase/migrations/002_fix.sql': 'alter policy own on todos using ((select auth.uid()) = user_id);\n' }, [], RC);
  expectFindings('  a later DROP POLICY removes it: nothing', { ...m(`${tables}${idx}create policy own on todos using (auth.uid() = user_id);\n`), 'supabase/migrations/002_drop.sql': 'drop policy if exists own on todos;\n' }, [], RC);
  expectFindings('  in a comment or a string: nothing', m(`${tables}${idx}-- using (auth.uid() = user_id)\ncreate policy own on todos using ((select auth.uid()) = user_id and 'auth.uid()' <> '');\n`), [], RC);
  expectFindings('A policy filters a column with no index: warning, a new migration', m(`${tables}create policy own on todos using (user_id = (select auth.uid()));\n`), [['warning', 'supabase/migrations/001_init.sql', 3, 'auto']], RC);
  expectAutoFixHolds('  the index it writes holds', m(`${tables}create policy own on todos using (user_id = (select auth.uid()));\n`), RC);
  expectFindings('  OR at the top level, a boolean column, a small table: nothing', { ...m(`${tables}create policy a on todos using (done or user_id = (select auth.uid()));\ncreate policy b on todos using (done = true);\ncreate policy c on members using (user_id = (select auth.uid()));\n`), 'erlang.config.json': JSON.stringify({ smallTables: ['members'] }) }, [], RC);
  expectFindings('  a table whose columns no SQL file declares: not judged', m('create policy own on notes using (user_id = (select auth.uid()));\n'), [], RC);
  expectFindings('A subquery that names the row\'s own column: warning, guided', m(`${tables}${idx}create index todos_team_id_idx on todos (team_id);\ncreate policy team on todos using (exists (select 1 from members m where m.team_id = todos.team_id and m.user_id = (select auth.uid())));\n`), [['warning', 'supabase/migrations/001_init.sql', 5, 'guided']], RC);
  expectFindings('  a schema-qualified table and a quoted policy name are read', m(`create table public.todos (id uuid primary key, user_id uuid);\ncreate index on public.todos (user_id);\ncreate policy "Own rows" on public.todos for select to authenticated using (auth.uid() = user_id);\n`), [['warning', 'supabase/migrations/001_init.sql', 3, 'auto']], RC);
}

console.log('\nsupabase-js: which calls are database calls');
{
  const DA = ['n-plus-one', 'per-row-writes', 'unbounded-query', 'oversized-payload'];
  const route = (head, body) => ({ 'app/api/x/route.ts': `${head}\nexport async function GET(request: Request) {\n${body}\n}\n` });
  const js = "import { createClient } from '@supabase/supabase-js';\nconst supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_KEY!);";
  expectFindings('A client made at module level: an unbounded select is an error', route(js, "  const { data } = await supabase.from('orders').select('id, total');\n  return Response.json(data);"), [['error', 'app/api/x/route.ts', 4, 'guided']], DA);
  expectFindings('  with limit, range, single or maybeSingle: nothing', route(js, "  const a = await supabase.from('orders').select('id').limit(10);\n  const b = await supabase.from('orders').select('id').range(0, 9);\n  const c = await supabase.from('orders').select('id').eq('ref', 'x').maybeSingle();\n  return Response.json([a.data, b.data, c.data]);"), [], DA);
  expectFindings('  the schema() form is read', route(js, "  const { data } = await supabase.schema('billing').from('invoices').select('id');\n  return Response.json(data);"), [['error', 'app/api/x/route.ts', 4, 'guided']], DA);
  expectFindings('A parameter typed SupabaseClient: a call per item is an error', { ...route("import type { SupabaseClient } from '@supabase/supabase-js';\nimport { client } from './client';\nasync function names(db: SupabaseClient, ids: string[]) { return Promise.all(ids.map((id) => db.from('profiles').select('name').eq('id', id).single())); }", "  return Response.json(await names(client, (await request.json()).ids));") }, [['error', 'app/api/x/route.ts', 3, 'guided']], DA);
  expectFindings('A property named supabase (a context object): read the same way', route('', "  const ctx = (globalThis as any).ctx;\n  const { data } = await ctx.supabase.from('orders').select('*');\n  return Response.json(data);"), [['error', 'app/api/x/route.ts', 4, 'guided'], ['warning', 'app/api/x/route.ts', 4, 'guided']], DA);
  expectFindings('Another library\'s from().select() is not supabase-js: nothing', route("import knex from 'knex';\nconst db = knex({});", "  const rows = await db.from('orders').select('*');\n  const list = Array.from(rows).map((r) => r);\n  return Response.json(list);"), [], DA);
  expectFindings('An insert per item of request input: warning; the array form: nothing', route(js, "  const { rows } = await request.json();\n  for (const r of rows) await supabase.from('orders').insert(r);\n  await supabase.from('audit').insert(rows);\n  return Response.json({});"), [['warning', 'app/api/x/route.ts', 5, 'guided']], DA);
}

console.log('\nmissing-index: schemas, predicates and fixes');
{
  const MI = ['missing-index'];
  const fastify = (q) => `import Fastify from 'fastify';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nconst app = Fastify();\napp.get('/x', async function x(request) {\n  return (await pool.query(${q})).rows;\n});\napp.listen({ port: 3000 });\n`;
  const ddl = (extra = '') => `create table events (\n  id bigserial primary key,\n  user_id bigint not null,\n  kind text not null,\n  email text,\n  created_at timestamptz not null\n);\n${extra}`;
  const sqlCase = (name, q, extra, want) => expectFindings(name, { 'app.js': fastify(q), 'db/001_init.sql': ddl(extra) }, want, MI);
  sqlCase('A composite index whose first column is filtered serves it', "'select id from events where user_id = $1', [request.params.id]", 'create index events_user_kind on events (user_id, kind);\n', []);
  sqlCase('An index whose second column is filtered does not', "'select id from events where kind = $1', [request.query.k]", 'create index events_user_kind on events (user_id, kind);\n', [['warning', 'app.js', 6, 'auto']]);
  sqlCase('A unique constraint added by ALTER TABLE is an index', "'select id from events where email = $1', [request.query.e]", 'alter table events add constraint events_email_key unique (email);\n', []);
  sqlCase('An index on lower(email) does not serve email = $1', "'select id from events where email = $1', [request.query.e]", 'create index events_email_lower on events (lower(email));\n', [['warning', 'app.js', 6, 'auto']]);
  sqlCase('A filter with OR is not judged', "'select id from events where user_id = $1 or kind = $2', [1, 'a']", '', []);
  sqlCase('A subquery is not judged (counted as unreadable)', "'select id from events where user_id in (select id from users where active)'", '', []);
  sqlCase('ORDER BY with LIMIT and no filter sorts the whole table: reported', "'select id from events order by created_at desc limit 20'", '', [['warning', 'app.js', 6, 'auto']]);
  sqlCase('ORDER BY with no LIMIT is not judged', "'select id, kind from events order by created_at'", '', []);
  sqlCase('$queryRaw-style template text with an interpolation is read', '`select id from events where kind = ${request.query.k}`', '', [['warning', 'app.js', 6, 'auto']]);
  expectAutoFixHolds('  the auto fix writes db/002_events_kind_idx.sql', { 'app.js': fastify("'select id from events where kind = $1', [request.query.k]"), 'db/001_init.sql': ddl() }, MI);
  expectFindings('Migrations that are not numbered files: the fix is guided', { 'app.js': fastify("'select id from events where kind = $1', [request.query.k]"), 'schema.sql': ddl() }, [['warning', 'app.js', 6, 'guided']], MI);
  expectFindings('A table with no DDL in the repository is not judged', { 'app.js': fastify("'select id from sessions where token = $1', [1]"), 'db/001_init.sql': ddl() }, [], MI);
  expectFindings('No handler: a query finding is info, a foreign key stays a warning', { 'job.js': "import pg from 'pg';\nconst pool = new pg.Pool();\nexport const run = () => pool.query('select id from events where kind = $1', ['a']);\n", 'db/001_init.sql': ddl('create table notes (\n  id bigserial primary key,\n  event_id bigint references events (id)\n);\n') }, [['info', 'job.js', 3, 'auto'], ['warning', 'db/001_init.sql', 10, 'auto']], MI);
  const prisma = (provider, extra = '', model = '') => `datasource db {\n  provider = "${provider}"\n${extra}}\n\nmodel User {\n  id    Int    @id\n  posts Post[]\n}\n\nmodel Post {\n  id     Int    @id\n  userId Int\n  user   User   @relation(fields: [userId], references: [id])\n  title  String\n${model}}\n`;
  const express = (call) => `import express from 'express';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nconst app = express();\napp.get('/x', async (req, res) => {\n  res.json(await ${call});\n});\napp.listen(3000);\n`;
  expectFindings('Prisma on MySQL: relation foreign keys are indexed by the database', { 'prisma/schema.prisma': prisma('mysql'), 'app.js': express("prisma.user.findMany({ take: 5 })") }, [], MI);
  expectFindings('Prisma relationMode = "prisma": no foreign keys in the database', { 'prisma/schema.prisma': prisma('postgresql', '  relationMode = "prisma"\n'), 'app.js': express("prisma.user.findMany({ take: 5 })") }, [], MI);
  expectFindings('Prisma @@index(fields: [userId]) in its named form', { 'prisma/schema.prisma': prisma('postgresql', '', '  @@index(fields: [userId], name: "post_user")\n'), 'app.js': express("prisma.post.findMany({ where: { userId: 1 } })") }, [], MI);
  expectFindings('Prisma AND: [...] is read; contains is not indexable', { 'prisma/schema.prisma': prisma('postgresql', '', '  @@index([userId])\n'), 'app.js': express("prisma.post.findMany({ where: { AND: [{ title: { equals: 'a' } }, { userId: { contains: 'x' } }] } })") }, [['warning', 'app.js', 6, 'auto']], MI);
}

console.log('\nTrace judgements (lib/trace-judge.js)');
{
  // Two measured runs of one request match on everything but the fields a
  // run lists as measured (lib/trace-judge.js runShape, through the
  // finding/1 mechanism); a count that differs is never ignored.
  const run = (o = {}) => ({ status: 200, timedOut: false, bytes: 2048, ms: 4.1, load1: 3.2, loop: { maxMs: 1.2 }, statements: { 'select * from orders where id = $1': { calls: 3, rows: 3 } }, items: 3, ...o, measured: TJ.RUN_MEASURED });
  const same = (a, b) => TJ.runShape(a) === TJ.runShape(b);
  ok('runs that differ only in measured values (time, bytes, load average, the loop) match', same(run(), run({ ms: 9.7, bytes: 2051, load1: 5.6, loop: { maxMs: 3.4 } })));
  ok('runs whose statement count differs do not match', !same(run(), run({ statements: { 'select * from orders where id = $1': { calls: 4, rows: 4 } } })));
  ok('runs whose item count differs do not match, whatever their measured values', !same(run(), run({ items: 4, ms: 4.1, load1: 3.2 })));
  ok('a field a run does not list as measured is compared', !same(run({ measured: undefined }), { ...run({ load1: 9.9 }), measured: undefined }) && !same({ ...run(), measured: [] }, { ...run({ load1: 9.9 }), measured: [] }));
}
{
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok('expand: $n and $i as whole values become numbers, inside strings they are substituted', eq(TJ.expand({ ids: { $repeat: '$n', item: '$i' }, rows: { $repeat: 2, item: { sku: 'sku-$i', n: '$n' } }, path: '/x?limit=$n' }, 3), { ids: [1, 2, 3], rows: [{ sku: 'sku-1', n: 3 }, { sku: 'sku-2', n: 3 }], path: '/x?limit=3' }));
  {
    const s = { check: 'n-plus-one', rules: ['DAT-07'], where: { endpoints: [{ method: 'GET', route: '/orders' }], locations: [{ file: 'a.js', line: 3 }] }, erlang: { client: 'prisma' } };
    const t = { check: 'n-plus-one', rule: 'DAT-07', method: 'GET', route: '/orders', statement: 'SELECT "public"."Customer"."id" FROM "public"."Customer" WHERE "id" = $1' };
    const line = () => 'for (const o of orders) o.customer = await prisma.customer.findUnique({ where: { id: o.customerId } });';
    ok('linkStatic: a Prisma finding links by check, rule and endpoint, with no SQL in its source', TJ.linkStatic(t, [s], line) === s);
    ok('  the control: the same finding from pg needs the statement on its line', TJ.linkStatic(t, [{ ...s, erlang: { client: 'pg' } }], line) === null);
    ok('  and a Prisma finding at another endpoint does not link', TJ.linkStatic({ ...t, route: '/invoices' }, [s], line) === null);
  }
  ok('expand: { $chars, times, before, after } becomes one string', eq(TJ.expand({ bio: { $chars: ' ', times: 3, before: '<' }, min: { $chars: '1', times: 2, after: 'x' } }, 1), { bio: '<   ', min: '11x' }));
  ok('expand: $list in a string becomes 1,2,...,n', TJ.expand('/p?ids=$list&n=$n', 3) === '/p?ids=1,2,3&n=3');
  const routes = [{ method: 'GET', url: '/products/:id' }, { method: 'GET', url: '/products/prices' }, { method: 'GET', url: '/products/:id/price' }, { method: 'POST', url: '/products/:id' }];
  ok('routeOf: a static segment wins over a parameter, the method matters, the query is ignored', TJ.routeOf(routes, 'GET', '/products/prices?ids=1,2') === '/products/prices' && TJ.routeOf(routes, 'GET', '/products/7') === '/products/:id' && TJ.routeOf(routes, 'GET', '/products/7/price') === '/products/:id/price' && TJ.routeOf(routes, 'DELETE', '/products/7') === null);
  ok('growth: one statement per item grows (11 for 10, 51 for 50)', TJ.growth({ n1: 10, n10: 50, c1: 11, c10: 51 }).verdict === 'grows');
  ok('growth: the same count at both scales is fixed', TJ.growth({ n1: 10, n10: 100, c1: 1, c10: 1 }).verdict === 'fixed');
  ok('growth: a request with no items is judged on the ratio alone', TJ.growth({ n1: null, n10: null, c1: 3, c10: 3 }).verdict === 'fixed' && TJ.growth({ n1: null, n10: null, c1: 2, c10: 4 }).verdict === 'uncertain');
  ok('growth: pages of 500 (2 statements, then 3, for 100 then 1,000 rows) are neither: uncertain', TJ.growth({ n1: 100, n10: 1000, c1: 2, c10: 3 }).verdict === 'uncertain');
  ok('growth: the thresholds are the decided starting values', TJ.SLOPE === 0.5 && TJ.FIXED === 1.2 && TJ.ROWS === 5);
  ok('rowsGrowth: 10x the rows grows; 200 and 200 is bounded; 0 then some is infinite growth', TJ.rowsGrowth({ r1: 1000, r10: 10000 }).verdict === 'grows' && TJ.rowsGrowth({ r1: 200, r10: 200 }).verdict === 'bounded' && TJ.rowsGrowth({ r1: 0, r10: 5 }).ratio === Infinity);
  ok('repeated: the statement whose calls grow most; ties go to the first by text', eq(TJ.repeated({ 'select b': { c1: 1, c10: 1 }, 'select a': { c1: 10, c10: 100 }, 'select c': { c1: 10, c10: 100 } }), { query: 'select a', c1: 10, c10: 100 }));
  const read = new Set();
  const data = [{ id: 1, name: 'a', description: 'x'.repeat(100), meta: { tags: ['t'], size: 3 } }, { id: 2, name: 'b', description: 'y', meta: { tags: [], size: 4 } }];
  const view = TJ.track(data, read);
  const shown = view.map((p) => ({ name: p.name, size: p.meta.size }));
  ok('track: records the paths a page reads, through map() and nested objects', eq([...read].sort(), ['[].meta', '[].meta.size', '[].name']) && shown[1].size === 4, JSON.stringify([...read]));
  const unread = TJ.unreadBytes(data, read);
  const expected = ['"id":1', `"description":"${'x'.repeat(100)}"`, '"tags":["t"]', '"id":2', '"description":"y"', '"tags":[]'].reduce((s, t) => s + t.length, 0);
  ok('unreadBytes: each unread property, key and value, counted once', unread === expected, `${unread} against ${expected}`);
  ok('unreadFields: the unread property names of the items', eq(TJ.unreadFields(data, read), ['description', 'id']));
  ok('routePattern: matches the handler and a templated caller, not a longer route', TJ.routePattern('/products/:id/price').test("app.get('/products/:id/price', h)") && TJ.routePattern('/products/:id/price').test('api.get(`/products/${p.id}/price`)') && !TJ.routePattern('/products').test("app.get('/products/:id', h)") && TJ.routePattern('/products').test("api.get('/products')"));
  const statics = [{ check: 'n-plus-one', where: { endpoints: [{ method: 'GET', route: '/orders' }], locations: [{ file: 'a.js', line: 2 }] } }];
  const lines = { 'a.js': ['', "  q('select id, name from customers where id = $1', [x])"] };
  const lineOf = (f, l) => lines[f]?.[l - 1] ?? null;
  ok('linkStatic: the same check, route and statement links', TJ.linkStatic({ check: 'n-plus-one', method: 'GET', route: '/orders', statement: 'SELECT id, name FROM customers WHERE id = $1' }, statics, lineOf) === statics[0]);
  ok('linkStatic: another statement, route or check does not', !TJ.linkStatic({ check: 'n-plus-one', method: 'GET', route: '/orders', statement: 'select id from products where id = $1' }, statics, lineOf) && !TJ.linkStatic({ check: 'n-plus-one', method: 'GET', route: '/stats', statement: 'select id, name from customers where id = $1' }, statics, lineOf) && !TJ.linkStatic({ check: 'per-row-writes', method: 'GET', route: '/orders', statement: 'select id, name from customers where id = $1' }, statics, lineOf));
  const lib = [{ check: 'no-timeout', rules: ['TMO-01'], where: { locations: [{ file: 'q.js', line: 5, symbol: 'getQuote' }] } }];
  ok('linkStatic: a static finding with no endpoint links by the symbol the trace names, and the rule', TJ.linkStatic({ check: 'no-timeout', rule: 'TMO-01', method: 'GET', route: '/call/getQuote', symbol: 'getQuote' }, lib, lineOf) === lib[0]);
  ok('linkStatic: no endpoint and no symbol, or another symbol or rule, does not link', !TJ.linkStatic({ check: 'no-timeout', rule: 'TMO-01', method: 'GET', route: '/call/getQuote' }, lib, lineOf) && !TJ.linkStatic({ check: 'no-timeout', rule: 'TMO-01', method: 'GET', route: '/x', symbol: 'charge' }, lib, lineOf) && !TJ.linkStatic({ check: 'no-timeout', rule: 'TMO-02', method: 'GET', route: '/x', symbol: 'getQuote' }, lib, lineOf));
}

console.log('\npool-exhaustion: checkouts, releases and calls held across');
{
  const PE = ['pool-exhaustion'];
  const app = (body, head = "import pg from 'pg';\nconst pool = new pg.Pool({ max: 4 });") => `import express from 'express';\n${head}\nconst app = express();\napp.get('/x', async (req, res) => {\n${body}\n});\napp.listen(3000);\n`;
  const peCase = (name, body, want, extra = {}, head) => expectFindings(name, { 'app.js': app(body, head), ...extra }, want, PE);
  const q = "  await client.query('select 1');";
  peCase('Released in finally: nothing', `  const client = await pool.connect();\n  try {\n  ${q}\n  } finally {\n    client.release();\n  }`, []);
  peCase('Released after the queries, with no try: an error, fixed automatically', `  const client = await pool.connect();\n${q}\n  client.release();\n  res.json({});`, [['error', 'app.js', 6, 'auto']]);
  peCase('Never released: an error, fixed automatically', `  const client = await pool.connect();\n${q}\n  res.json({});`, [['error', 'app.js', 6, 'auto']]);
  peCase('Released in the catch and the try, but a return comes first in the try: an error', `  const client = await pool.connect();\n  try {\n  ${q}\n    if (req.query.x) return res.json({});\n    client.release();\n  } catch (e) {\n    client.release();\n    throw e;\n  }`, [['error', 'app.js', 6, 'guided']]);
  peCase('A finally that starts after a query: the query can throw first, so an error', `  const client = await pool.connect();\n${q}\n  try {\n  ${q}\n  } finally {\n    client.release();\n  }`, [['error', 'app.js', 6, 'guided']]);
  peCase('Released through .finally() on the promise: nothing', "  const client = await pool.connect();\n  res.json(await client.query('select 1').finally(() => client.release()));", []);
  peCase('The callback form is not judged', "  pool.connect((err, client, done) => { res.json({}); });", []);
  peCase('A pg Client, not a pool: nothing', `  const client = new pg.Client();\n  await client.connect();\n${q}`, []);
  peCase("pg's named Pool export is a pool", `  const client = await pool.connect();\n${q}`, [['error', 'app.js', 6, 'auto']], {}, "import { Pool } from 'pg';\nconst pool = new Pool();");
  peCase('pg-pool is a pool', `  const client = await pool.connect();\n${q}`, [['error', 'app.js', 6, 'auto']], {}, "import Pool from 'pg-pool';\nconst pool = new Pool();");
  peCase('A client returned to the caller is the caller\'s to release: not judged', "  const client = await pool.connect();\n  return client;", []);
  const held = (call) => `  const client = await pool.connect();\n  try {\n    const r = await ${call};\n  ${q}\n  } finally {\n    client.release();\n  }`;
  peCase('Held across a got call: a warning, guided', held("got.post('http://svc/a').json()"), [['warning', 'app.js', 9, 'guided']], {}, "import pg from 'pg';\nimport got from 'got';\nconst pool = new pg.Pool();");
  peCase('Held across a helper that calls a helper that uses node:http: a warning', held('notify(req.query.id)'), [['warning', 'app.js', 9, 'guided']],
    { 'notify.js': "import { send } from './send.js';\nexport async function notify(id) { return send(id); }\n", 'send.js': "import https from 'node:https';\nexport const send = (id) => new Promise((ok) => https.request(`https://svc/${id}`, { timeout: 5000 }, ok).end());\n" },
    "import pg from 'pg';\nimport { notify } from './notify.js';\nconst pool = new pg.Pool();");
  peCase('Held across a helper with no I/O: nothing', held('check(req.query)'), [], { 'check.js': 'export async function check(q) { return q.id > 0; }\n' }, "import pg from 'pg';\nimport { check } from './check.js';\nconst pool = new pg.Pool();");
  peCase('A fetch before the checkout: nothing', `  const r = await fetch('http://svc/a', { signal: AbortSignal.timeout(5000) });\n${held('Promise.resolve(r)')}`, []);
  {
    const r = scanOf(subject({ 'app.js': app(`  const client = await pool.connect();\n${q}`, "import pg from 'pg';\nconst pool = new pg.Pool();") }), PE);
    ok('With no max, the message names pg\'s default of 10, and an anonymous handler by its route', r.findings[0]?.message.startsWith('The GET /x handler checks') && r.findings[0]?.message.includes("its 10 connections (pg's default)"), r.findings[0]?.message);
  }
  expectFindings('No handler: a leak is info, unresolved', { 'job.js': "import pg from 'pg';\nconst pool = new pg.Pool();\nexport async function run() {\n  const c = await pool.connect();\n  await c.query('select 1');\n}\n" }, [['info', 'job.js', 4, 'auto']], PE);
  expectAutoFixHolds('  the auto fix wraps the rest in try and releases in finally (release moved)', { 'app.js': app(`  const client = await pool.connect();\n${q}\n  client.release();\n  res.json({});`) }, PE);
  expectAutoFixHolds('  the auto fix adds the missing release', { 'app.js': app(`  const client = await pool.connect();\n${q}\n  res.json({});`) }, PE);
}

console.log('\nblocking-work: synchronous calls on the request thread');
{
  const BW = ['blocking-work'];
  const app = (head, body, extra = {}) => ({ 'app.js': `import express from 'express';\n${head}\nconst app = express();\napp.post('/x', async (req, res) => {\n${body}\n  res.end();\n});\napp.listen(3000);\n`, ...extra });
  const bw = (name, head, body, want, extra) => expectFindings(name, app(head, body, extra), want, BW);
  bw('crypto.pbkdf2Sync through the default import: auto', "import crypto from 'node:crypto';", "  const k = crypto.pbkdf2Sync(req.body.p, 's', 1000, 32, 'sha256');", [['warning', 'app.js', 5, 'auto']]);
  {
    const r = bw('A named import: guided, naming the import line too', "import { scryptSync } from 'crypto';", "  const k = scryptSync(req.body.p, 's', 32);", [['warning', 'app.js', 5, 'guided']]);
    ok('  its locations are the call, then the import', JSON.stringify(r.findings[0]?.erlang.fix.locations.map((l) => l.line)) === '[5,2]', JSON.stringify(r.findings[0]?.erlang.fix.locations));
  }
  bw('fs.existsSync has no promise form: guided', "import fs from 'node:fs';", "  if (fs.existsSync('x')) res.status(409);", [['warning', 'app.js', 5, 'guided']]);
  bw('child_process.execSync: guided', "import cp from 'node:child_process';", "  cp.execSync('ls');", [['warning', 'app.js', 5, 'guided']]);
  bw('Inside a callback that is not async: guided', "import zlib from 'node:zlib';", "  const out = req.body.parts.map((p) => zlib.gzipSync(p));", [['warning', 'app.js', 5, 'guided']]);
  bw('In a helper that is not async, reached by the handler: guided, at the helper', "import { load } from './load.js';", '  load();', [['warning', 'load.js', 2, 'guided']], { 'load.js': "import fs from 'node:fs';\nexport function load() { return fs.readFileSync('x'); }\n" });
  bw('randomBytes(16) is quick, and with a callback runs on the worker pool: nothing', "import crypto from 'node:crypto';", '  const a = crypto.randomBytes(16);\n  crypto.randomBytes(1 << 20, () => {});', []);
  bw('randomBytes of a size from the request: auto', "import crypto from 'node:crypto';", '  const a = crypto.randomBytes(req.body.n);', [['warning', 'app.js', 5, 'auto']]);
  bw('fs/promises, crypto.createHash and zlib.gzip: nothing', "import fs from 'node:fs';\nimport crypto from 'node:crypto';\nimport zlib from 'node:zlib';", "  const t = await fs.promises.readFile('x');\n  crypto.createHash('sha1').update(t).digest();\n  zlib.gzip(t, () => {});", []);
  expectFindings('CommonJS require of crypto: auto', { 'app.js': "const express = require('express');\nconst crypto = require('crypto');\nconst app = express();\napp.post('/x', async (req, res) => {\n  res.send(crypto.pbkdf2Sync(req.body.p, 's', 1000, 32, 'sha256'));\n});\napp.listen(3000);\n" }, [['warning', 'app.js', 5, 'auto']], BW);
  {
    const r = scanOf(subject({ 'tool.js': "import fs from 'node:fs';\nimport bcrypt from 'bcryptjs';\nconsole.log(bcrypt.hashSync(fs.readFileSync(process.argv[2], 'utf8'), 10));\n" }), BW);
    ok('No handler: nothing reported, and the run data says why', r.status === 'complete' && r.findings.length === 0 && r.erlang.checks['blocking-work'].notes.some((x) => x.includes('not judged')) && r.erlang.checks['blocking-work'].skipped.noHandlers === 2, summary(r));
  }
  {
    const r = scanOf(subject(app("import zlib from 'node:zlib';", '  zlib.gunzipSync(req.body.blob);')), BW);
    ok('A synchronous gunzip is named as decompression, whose size the sender chooses', r.findings[0]?.message.includes("decompresses the whole input on the request thread, and its size is the sender's to choose"), r.findings[0]?.message);
  }
  expectAutoFixHolds('  the auto fix for generateKeyPairSync resolves { publicKey, privateKey }', app("import crypto from 'node:crypto';", "  const { publicKey } = crypto.generateKeyPairSync('ed25519');"), BW);
  expectAutoFixHolds('  the auto fix for fs.readFileSync uses fs.promises', app("import * as fs from 'node:fs';", "  const t = fs.readFileSync('x', 'utf8');"), BW);
  expectAutoFixHolds("  the auto fix for bcrypt's compareSync awaits compare", app("import bcrypt from 'bcrypt';", '  const ok = bcrypt.compareSync(req.body.p, req.body.h);'), BW);
  const BJ = "import bcrypt from 'bcryptjs';";
  bw('bcryptjs: the asynchronous hash at cost 12 is a warning, guided (Q4)', BJ, '  const h = await bcrypt.hash(req.body.p, 12);', [['warning', 'app.js', 5, 'guided']]);
  bw('  the control: the native bcrypt package\'s asynchronous hash is not reported', "import bcrypt from 'bcrypt';", '  const h = await bcrypt.hash(req.body.p, 12);', []);
  bw('bcryptjs at cost 9, through a const: nothing', `${BJ}\nconst COST = 9;`, '  const h = await bcrypt.hash(req.body.p, COST);', []);
  bw('bcryptjs with genSalt() and no cost: 10, the default, a warning', BJ, '  const h = await bcrypt.hash(req.body.p, await bcrypt.genSalt());', [['warning', 'app.js', 5, 'guided']]);
  bw('bcryptjs with a literal salt at $2b$08$: nothing', BJ, "  const h = bcrypt.hashSync(req.body.p, '$2b$08$abcdefghijklmnopqrstuu');", []);
  bw('bcryptjs at a cost from the request: info, the cost unknown', BJ, '  const h = await bcrypt.hash(req.body.p, req.body.cost);', [['info', 'app.js', 5, 'guided']]);
  bw('bcryptjs compare: the cost of the hashes stored under the same name', BJ, '  const ok = await bcrypt.compare(req.body.p, req.user.pin);\n  const ok2 = await bcrypt.compare(req.body.p, req.user.password);\n  req.user.pin = await bcrypt.hash(req.body.pin, 4);\n  const password = await bcrypt.hash(req.body.p, 11);', [['warning', 'app.js', 6, 'guided'], ['warning', 'app.js', 8, 'guided']]);
  {
    const r = scanOf(subject(app(BJ, '  const h = await bcrypt.hash(req.body.p, 12);')), BW);
    const f = r.findings[0];
    ok('  the fix note gives a migration path, and the fingerprint holds no cost', /verify a login with the old hash, then re-hash/.test(f?.erlang.fix.note ?? '') && !/12/.test(f?.fingerprint ?? ''), f?.fingerprint);
  }
  expectAutoFixHolds('  the auto fix for zlib.brotliCompressSync awaits brotliCompress', app("import zlib from 'node:zlib';", '  const z = zlib.brotliCompressSync(req.body.b, {});'), BW);
}

console.log('\noversized-payload: SELECT *, compression and calls per item');
{
  const OP = ['oversized-payload'];
  const fastify = (q, extra = '') => `import Fastify from 'fastify';\nimport compress from '@fastify/compress';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nexport const app = Fastify();\nawait app.register(compress);\napp.get('/x', async function x(request) {\n  return (await pool.query(${q})).rows;\n});\n${extra}`;
  expectFindings('SELECT * of a list: a warning, guided', { 'app.js': fastify("'select * from events order by id limit 50'") }, [['warning', 'app.js', 8, 'guided']], OP);
  expectFindings('SELECT e.* with a join: a warning', { 'app.js': fastify("'select e.*, u.name from events e join users u on u.id = e.user_id'") }, [['warning', 'app.js', 8, 'guided']], OP);
  expectFindings('SELECT * by primary key, LIMIT 1 and count(*): nothing', { 'app.js': fastify("'select * from events where id = $1', [1]") + "app.get('/y', async () => (await pool.query('select * from events order by id desc limit 1')).rows);\napp.get('/z', async () => (await pool.query('select count(*) from events')).rows);\n" }, [], OP);
  expectFindings('SELECT * by a column the migration makes unique: nothing', { 'app.js': fastify("'select * from users where email = $1', ['a']"), 'db/001.sql': 'create table users (id bigint primary key, email text unique);\n' }, [], OP);
  {
    const dir = subject({ 'app.js': fastify("'select * from countries'"), 'erlang.config.json': '{ "smallTables": ["countries"] }\n' });
    ok('SELECT * on a table under smallTables: nothing', scanOf(dir, OP).findings.length === 0);
  }
  const express = (head, mw = '') => `import express from 'express';\n${head}\nconst app = express();\n${mw}app.get('/x', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n`;
  expectFindings('An Express app with no compression: a warning at express()', { 'app.js': express('') }, [['warning', 'app.js', 3, 'guided']], OP);
  expectFindings('An Express app with compression(): nothing', { 'app.js': express("import compression from 'compression';", 'app.use(compression());\n') }, [], OP);
  expectFindings('No compression in the app, but nginx compresses (gzip on): nothing', { 'app.js': express(''), 'deploy/nginx.conf': 'server {\n  gzip on;\n  location / { proxy_pass http://127.0.0.1:3000; }\n}\n' }, [], OP);
  expectFindings('A Caddyfile with encode: nothing', { 'app.js': express(''), 'Caddyfile': 'example.com {\n  encode gzip zstd\n  reverse_proxy 127.0.0.1:3000\n}\n' }, [], OP);
  expectFindings('nginx with gzip commented out still counts as uncompressed', { 'app.js': express(''), 'nginx.conf': 'server {\n  # gzip on;\n}\n' }, [['warning', 'app.js', 3, 'guided']], OP);
  {
    const of = (lines, more = {}) => ({ 'app.js': ["import Fastify from 'fastify';", "import compress from '@fastify/compress';", "import pages from '@fastify/static';", "import routes from './routes.js';", 'const app = Fastify();', ...lines, 'app.listen({ port: 3000 });', ''].join('\n'), 'routes.js': "export default async function routes(app) {\n  app.get('/r', async (q, r) => r.sendFile('/srv/index.html'));\n}\n", ...more });
    const big = "app.get('/x', async (q, r) => r.sendFile('/srv/index.html'));";
    const said = (files) => scanOf(subject(files), OP, true).findings.filter((f) => f.erlang.payload?.endsWith('compressed')).map((f) => `${f.severity} ${f.erlang.payload} ${f.message}`).join('\n') || 'silent';
    const at = (name, lines, want, more) => { const s = said(of(lines, more)); ok(name, want instanceof RegExp ? want.test(s) : s === want, s); };
    // Each was tried with the package itself: what it compressed there is silent here.
    at('Fastify, compress not waited for, a route right after it: said', ['app.register(compress);', big], /^warning part-compressed @fastify\/compress is not waited for, .*the route or plugin at app\.js:7 is added/);
    at('Fastify, compress waited for: nothing', ['await app.register(compress);', big], 'silent');
    at('Fastify, a route before compress: said', [big, 'await app.register(compress);'], /^warning part-compressed @fastify\/compress is registered after the route or plugin at app\.js:6/);
    at('Fastify, compress not waited for, the routes in a plugin that comes later: nothing', ['app.register(compress);', 'app.register(routes);'], 'silent');
    at('Fastify, the plugin with the routes before compress: said', ['app.register(routes);', 'app.register(compress);'], /^warning part-compressed .* registered after the route or plugin at app\.js:6/);
    at('Fastify, @fastify/static before compress: said', ["app.register(pages, { root: '/srv' });", 'app.register(compress);'], /^warning part-compressed .* registered after/);
    at('Fastify, @fastify/static after it: nothing', ['app.register(compress);', "app.register(pages, { root: '/srv' });"], 'silent');
    at('Fastify, something else waited for in between: nothing', ['app.register(compress);', 'await app.register(async () => {});', big], 'silent');
    at('Fastify, the route within after(): nothing', ['app.register(compress);', `app.after(() => { ${big} });`], 'silent');
    at('Fastify, a function that is given the app adds the route: said', ['app.register(compress);', 'routes(app);'], /^warning part-compressed .*app\.js:7/);
    at('Fastify, only a short answer missed: by hand', ['app.register(compress);', "app.get('/ok', async () => ({ ok: true }));"], /^info part-compressed .*a short answer gains little/);
    at('Fastify, global: false: by hand', ['await app.register(compress, { global: false });', big], /^info part-compressed .*only the answers that ask for it/);
    at('Fastify, missed, and nginx compresses: nothing', ['app.register(compress);', big], 'silent', { 'nginx.conf': 'gzip on;\n' });
  }
  {
    const hono = (version, { top = '', make = 'const app = new Hono();', body = "app.use('/*', serveStatic({ root: './dist' }));", serving = 'serve({ fetch: app.fetch, port: 3000 });' } = {}) => ({ 'package.json': JSON.stringify({ name: 'a', type: 'module', dependencies: { hono: version } }), 'app.js': `import { Hono } from 'hono';\nimport { serve } from '@hono/node-server';\nimport { serveStatic } from '@hono/node-server/serve-static';\n${top}\n${make}\napp.get('/ok', (c) => c.json({ ok: true }));\n${body}\n${serving}\n` });
    const kinds = (files) => summary(scanOf(subject(files), OP));
    const one = (files) => scanOf(subject(files), OP, true).findings[0];
    ok('Hono on Node, 4.13 or later: a warning with edits', ((f) => f?.severity === 'warning' && f.erlang.fix.kind === 'auto')(one(hono('^4.13.0'))), kinds(hono('^4.13.0')));
    ok('  put in front of the files alone', ((f) => JSON.stringify(f.erlang.fix.edits.map((e) => e.replace)) === JSON.stringify(["\nimport { compress } from 'hono/compress';", 'compress(), ']) && f.erlang.covers.join() === '/*')(one(hono('^4.13.0'))));
    expectAutoFixHolds('  the edits hold', hono('^4.13.0'), OP);
    expectAutoFixHolds('  and under another name where compress is taken', hono('5.0.8', { top: 'const compress = 1;' }), OP);
    for (const v of ['^4.6.0', '^4.12.9', '>=4.13.0', 'catalog:', 'latest']) ok(`Hono ${v}: the steps, no edits`, one(hono(v))?.erlang.fix.kind === 'guided', kinds(hono(v)));
    ok('Hono with its compress: nothing', !one(hono('^4.13.0', { top: "import { compress } from 'hono/compress';", make: 'const app = new Hono();\napp.use(compress());' })));
    ok('Hono that no Node server serves: nothing', !one(hono('^4.13.0', { serving: 'export default app;' })));
    {
      const files = { ...hono('^4.13.0'), 'make.js': "import { Hono } from 'hono';\nimport { serveStatic } from '@hono/node-server/serve-static';\nexport function createApp() {\n  const app = new Hono();\n  app.get('/ok', (c) => c.json({ ok: true }));\n  app.use('/*', serveStatic({ root: './dist' }));\n  return app;\n}\n", 'app.js': "import { serve } from '@hono/node-server';\nimport { createApp } from './make.js';\nconst app = createApp();\nserve({ fetch: app.fetch, port: 3000 });\n" };
      ok('Hono made in a function of another file: the edits go there', ((f) => f?.erlang.fix.kind === 'auto' && f.erlang.fix.edits.every((e) => e.file === 'make.js') && f.erlang.fix.edits[1].replace === 'compress(), ')(one(files)), JSON.stringify(one(files)?.erlang.fix));
    }
    const STAT = "app.use('/*', serveStatic({ root: './dist' }));";
    const offered = (body, top = '') => one(hono('^4.13.0', { body, top }))?.erlang.fix.kind === 'auto';
    const secret = "app.get('/assets/me', (c) => c.html(`${c.req.query('q')} ${session.csrfToken}`));";
    const live = "app.get('/live', (c) => streamSSE(c, async (s) => { await s.writeSSE({ data: 'x' }); }));";
    for (const [name, body, want, top] of [
      ['a page of its own after the files, the same for everybody', `${STAT}\napp.get('/*', (c) => { if (page) return c.html(page); return c.notFound(); });`, true, "import { readFileSync } from 'node:fs';\nconst page = readFileSync('./dist/index.html', 'utf8');"],
      ['the index file after the files', `${STAT}\napp.get('*', serveStatic({ path: './dist/index.html' }));`, true],
      ['a page read anew for each who asks, the same for everybody', `${STAT}\napp.get('*', async (c) => c.html(await readFile('./dist/index.html', 'utf8')));`, true, "import { readFile } from 'node:fs/promises';"],
      ['an index page filled in for each person', `${STAT}\napp.get('*', async (c) => c.html(page.replace('NAME', await nameOf(c))));`, false, "const page = 'NAME';"],
      ['a page that is filled in later for everybody', `${STAT}\napp.get('*', (c) => c.html(page));`, false, "let page = '';"],
      ['something after the files that answers by itself', `${STAT}\napp.use('*', async (c, next) => { if (c.req.query('q')) return c.text(c.req.query('q')); await next(); });`, false],
      ['an answer with a secret after the files, under their path', `${STAT}\n${secret}`, false],
      ['the same before the files, which never reaches them', `${secret}\n${STAT}`, true],
      ['a live stream after the files, under their path', `${STAT}\n${live}`, false, "import { streamSSE } from 'hono/streaming';"],
      ['the same under another path', `app.use('/assets/*', serveStatic({ root: './dist' }));\n${live}`, true, "import { streamSSE } from 'hono/streaming';"],
      ['an answer with a secret under another path', `app.use('/files/*', serveStatic({ root: './dist' }));\n${secret}`, true],
      ['routes of another app joined after the files', `${STAT}\napp.route('/', more);`, false, 'const more = new Hono();'],
      ['the same under another path', `app.use('/assets/*', serveStatic({ root: './dist' }));\napp.route('/api', more);`, true, 'const more = new Hono();'],
      ['a not-found page that names who asks', `${STAT}\napp.notFound((c) => c.html(c.req.path));`, false],
      ['headers set around the files', `app.use('*', cors());\napp.use('*', async (c, next) => { await next(); c.res.headers.set('x', '1'); });\n${STAT}`, true, "import { cors } from 'hono/cors';"],
      ['something around the files that reads their text', `app.use('*', async (c, next) => { await next(); c.res = new Response((await c.res.text()).replace('a', 'b')); });\n${STAT}`, false],
      ['a package around the files that was not read', `app.use('*', wrap());\n${STAT}`, false, "import { wrap } from 'some-package';"],
      ['the app handed to a function that may add to it', `${STAT}\nmore(app);`, false, 'const more = (a) => a;'],
      ['a path that is made up as it runs', 'app.use(`${base}/*`, serveStatic({ root: "./dist" }));', false, "const base = '/a';"],
    ]) ok(`Hono, ${name}: ${want ? 'the edits' : 'the steps, no edits'}`, offered(body, top) === want);
    const spoken = (line, static_ = `${STAT}\n`) => one(hono('^4.13.0', { body: `${static_}app.get('/s', (c) => { ${line} });` }));
    const byHand = (f) => f?.severity === 'info' && f.erlang.fix.kind === 'guided' && /BREACH/.test(f.message);
    for (const [name, line] of [
      ['a secret beside what the caller sent', "const csrfToken = make(); return c.html(`<p>${c.req.query('q')}</p><input value=\"${csrfToken}\">`);"],
      ['as a value with a name', "const q = c.req.query('q'); return c.json({ q, csrfToken: make() });"],
      ['named so, with a value of another name', "const made = make(); const q = c.req.query('q'); return c.json({ q, csrfToken: made });"],
      ['every query', "return c.json({ q: c.req.queries('q'), apiKey: key() });"],
      ['the address', 'return c.html(`${c.req.url} ${session.accessToken}`);'],
      ['a Response of its own', "return new Response(`${c.req.query('q')} ${session.accessToken}`);"],
      ['newResponse', 'return c.newResponse(`${c.req.path} ${session.accessToken}`);'],
    ]) ok(`Hono, ${name}: by hand, no edits`, byHand(spoken(line)), spoken(line)?.message);
    for (const [name, line] of [['a secret alone', 'const apiKey = make(); return c.json({ apiKey });'], ["the caller's own key given back", "return c.json({ q: c.req.query('q'), apiKey: c.req.query('apiKey') });"]]) ok(`Hono, ${name}: the steps, and a problem`, ((f) => f?.severity === 'warning' && f.erlang.fix.kind === 'guided')(spoken(line)));
  }
  const page = (body) => ({ 'web/page.js': `export async function list(api) {\n  const items = await api.get('/items');\n${body}\n}\n` });
  expectFindings('Promise.all over items.map with the item in the URL: a warning', page('  return Promise.all(items.map((i) => api.get(`/items/${i.id}/stock`)));'), [['warning', 'web/page.js', 3, 'guided']], OP);
  expectFindings('fetch in a for-of over a list: a warning', page('  for (const i of items) await fetch(`/items/${i.id}`);'), [['warning', 'web/page.js', 3, 'guided']], OP);
  expectFindings('A URL that does not use the item: nothing', page('  for (const i of items) await api.get(\'/ping\');'), [], OP);
  expectFindings('An absolute URL to another service: not this check', page('  for (const i of items) await fetch(`https://other.example/items/${i.id}`);'), [], OP);
  expectFindings('A literal list of three: nothing', page("  for (const k of ['a', 'b', 'c']) await api.get(`/items/count?kind=${k}`);"), [], OP);
  {
    const r = scanOf(subject({ 'job.js': "import pg from 'pg';\nconst pool = new pg.Pool();\nexport const all = () => pool.query('select * from events');\n" }), OP);
    ok('No handler: SELECT * is info, unresolved', r.findings.length === 1 && r.findings[0].severity === 'info' && r.findings[0].erlang.unresolved === true, summary(r));
  }
  {
    const r = scanOf(subject({ 'web/page.js': "export async function list(api) {\n  const rows = [];\n  for (const i of await api.get('/items')) rows.push(await api.get(`/items/${i.id}`));\n  return rows;\n}\n" }), OP);
    ok('The guided fix names the loop, the list it fills and where that list is used', JSON.stringify(r.findings[0]?.erlang.fix.locations.map((l) => l.line)) === '[2,3,4]', JSON.stringify(r.findings[0]?.erlang.fix.locations));
  }
}

console.log('\nmemory-growth: module-level collections that only grow');
{
  const MG = ['memory-growth'];
  const app = (decl, body, extra = {}) => ({ 'app.js': `import express from 'express';\nconst app = express();\n${decl}\napp.post('/x', (req, res) => {\n${body}\n  res.end();\n});\napp.listen(3000);\n`, ...extra });
  const mg = (name, decl, body, want, extra) => expectFindings(name, app(decl, body, extra), want, MG);
  mg('A Set added to per request: a warning, auto', 'const seen = new Set();', '  seen.add(req.body.id);', [['warning', 'app.js', 5, 'auto']]);
  mg('An array unshifted per request: a warning, auto', 'const log = [];', '  log.unshift(req.body);', [['warning', 'app.js', 5, 'auto']]);
  mg('An object with a computed key per request: a warning, guided', 'const byId = {};', '  byId[req.body.id] = req.body;', [['warning', 'app.js', 5, 'guided']]);
  mg('An object whose keys are deleted somewhere: nothing', 'const byId = {};\nexport const forget = (id) => { delete byId[id]; };', '  byId[req.body.id] = req.body;', []);
  mg('An array emptied by length = 0 somewhere: nothing', 'const log = [];\nexport const reset = () => { log.length = 0; };', '  log.push(req.body);', []);
  mg('A variable assigned again: nothing', 'let log = [];\nsetInterval(() => { log = []; }, 60_000);', '  log.push(req.body);', []);
  mg('A literal key: nothing', 'const counts = new Map();', "  counts.set('hits', (counts.get('hits') ?? 0) + 1);", []);
  mg('A collection exported and grown in another file: a warning there', "import { seen } from './store.js';", '  seen.add(req.body.id);', [['warning', 'app.js', 5, 'auto']], { 'store.js': 'export const seen = new Set();\n' });
  expectAutoFixHolds('  the auto fix for a Set drops its oldest value', app('const seen = new Set();', '  seen.add(req.body.id);'), MG);
  expectAutoFixHolds('  the auto fix for unshift pops', app('const log = [];', '  log.unshift(req.body);'), MG);
  {
    const r = scanOf(subject({ 'job.js': 'const seen = new Set();\nexport function mark(id) { seen.add(id); }\n' }), MG);
    ok('No handler: nothing reported, and the run data says why', r.findings.length === 0 && r.erlang.checks['memory-growth'].skipped.noHandlers === 1 && r.erlang.checks['memory-growth'].notes.some((x) => x.includes('not judged')), summary(r));
  }
}

console.log('\nno-cache: reads whose answer is already known');
{
  const NC = ['no-cache'];
  const app = (body, extra = '') => ({ 'app.js': `import express from 'express';\nimport pg from 'pg';\nconst pool = new pg.Pool();\nconst app = express();\n${extra}app.get('/x', async (req, res) => {\n${body}\n  res.end();\n});\napp.listen(3000);\n` });
  const nc = (name, body, want, extra) => expectFindings(name, app(body, extra), want, NC);
  nc('A loop-invariant read in a map callback: a warning, guided', "  await Promise.all(req.body.ids.map(async (id) => (await pool.query('select rate from fx where pair = $1', [req.query.pair])).rows));", [['warning', 'app.js', 6, 'guided']]);
  nc('A read using a variable the loop assigns: nothing', "  let page = 0;\n  for (const id of req.body.ids) { page += 1; await pool.query('select * from t where p = $1 limit 1', [page]); }", []);
  nc('A read in a counter loop: not judged', "  for (let i = 0; i < 3; i++) await pool.query('select 1');", []);
  nc('The same read in two different blocks: nothing', "  if (req.query.a) await pool.query('select value from settings where name = $1', ['a']);\n  else await pool.query('select value from settings where name = $1', ['a']);", []);
  nc('A Prisma read inside a loop, the same each pass: a warning', "  for (const id of req.body.ids) await prisma.setting.findUnique({ where: { name: 'currency' } });", [['warning', 'app.js', 8, 'guided']], "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\n");
  nc('An aggregate behind a module-level let: nothing', "  if (!memo) memo = (await pool.query('select count(*) from orders')).rows[0];\n  res.json(memo);", [], 'let memo = null;\n');
  nc('An aggregate on a GET with nothing in front: info, unresolved', "  res.json((await pool.query('select sum(total) from orders')).rows[0]);", [['info', 'app.js', 6, 'guided']]);
  {
    const r = scanOf(subject({ 'job.js': "import pg from 'pg';\nconst pool = new pg.Pool();\nexport async function f(ids) { for (const id of ids) await pool.query('select 1'); }\n" }), NC);
    ok('No handler: the loop-invariant read is info, unresolved', r.findings.length === 1 && r.findings[0].severity === 'info' && r.findings[0].erlang.unresolved === true, summary(r));
  }
}

console.log('\ncold-start: set-up done by the first request');
{
  const CS = ['cold-start'];
  const app = (decl, body, extra = '') => ({ 'app.js': `import express from 'express';\nimport { readFileSync } from 'node:fs';\nconst app = express();\n${decl}\n${extra}app.get('/x', async (req, res) => {\n${body}\n  res.end();\n});\napp.listen(3000);\n` });
  const cs = (name, decl, body, want, extra) => expectFindings(name, app(decl, body, extra), want, CS);
  cs('A block-form guard with a *Sync read: a warning', 'let words;', "  if (typeof words === 'undefined') { words = readFileSync('words.txt', 'utf8').split('\\n'); }", [['warning', 'app.js', 6, 'guided']]);
  cs('A promise memo of a slow project function: a warning, no race', 'let ready;\nasync function build() { await new Promise((r) => setTimeout(r, 10)); return 1; }', '  ready ??= build();\n  await ready;', [['warning', 'app.js', 7, 'guided']]);
  cs('A guard with an age: nothing', 'let memo = null;', "  if (!memo || Date.now() - memo.at > 1000) memo = { at: Date.now(), v: readFileSync('a.txt', 'utf8') };", []);
  cs('A cheap value: nothing', 'let re = null;', "  if (!re) re = new RegExp('^a+$');", []);
  {
    const r = scanOf(subject(app('let ready;\nasync function build() { await new Promise((r) => setTimeout(r, 10)); return 1; }', '  ready ??= build();\n  await ready;')), CS);
    ok('  the promise memo message does not claim a second build', r.findings.length === 1 && !r.findings[0].message.includes('starts the build again'), r.findings[0]?.message);
  }
  expectFindings('A Fastify plugin variable set by a handler: a warning', { 'app.js': "import Fastify from 'fastify';\nimport { readFileSync } from 'node:fs';\nconst app = Fastify();\napp.register(async function routes(f) {\n  let table = null;\n  f.get('/x', async () => {\n    if (!table) table = JSON.parse(readFileSync('t.json', 'utf8'));\n    return table;\n  });\n});\n" }, [['warning', 'app.js', 7, 'guided']], CS);
  {
    const r = scanOf(subject({ 'lib.js': "import { readFileSync } from 'node:fs';\nlet t;\nexport function get() { if (!t) t = readFileSync('t', 'utf8'); return t; }\n" }), CS);
    ok('No handler: nothing reported, and the run data says why', r.findings.length === 0 && r.erlang.checks['cold-start'].skipped.noHandlers === 1, summary(r));
  }
}

console.log('\nno-load-shedding: a cap on requests in flight');
{
  const LS = ['no-load-shedding'];
  const ex = (mid = '', after = '', extra = {}) => ({ 'app.js': `import express from 'express';\n${mid}const app = express();\n${after}app.get('/x', (req, res) => res.end());\nconst server = app.listen(3000);\n`, ...extra });
  expectFindings('An Express app with nothing in front: a warning, guided', ex(), [['warning', 'app.js', 2, 'guided']], LS);
  expectFindings('A maintenance middleware (503, no comparison) does not count', ex('', "app.use((req, res, next) => process.env.DOWN ? res.status(503).end() : next());\n"), [['warning', 'app.js', 2, 'guided']], LS);
  expectFindings('express-queue with a queuedLimit: nothing', ex("import queue from 'express-queue';\n", 'app.use(queue({ activeLimit: 10, queuedLimit: 5 }));\n'), [], LS);
  expectFindings('express-queue with no queuedLimit (unbounded): a warning', ex("import queue from 'express-queue';\n", 'app.use(queue({ activeLimit: 10 }));\n'), [['warning', 'app.js', 3, 'guided']], LS);
  expectFindings('maxConnections on the server app.listen() returned: nothing', { 'app.js': "import express from 'express';\nconst app = express();\napp.get('/x', (req, res) => res.end());\nconst server = app.listen(3000);\nserver.maxConnections = 200;\n" }, [], LS);
  expectFindings('nginx limit_conn: nothing', ex('', '', { 'deploy/nginx.conf': 'limit_conn_zone $binary_remote_addr zone=a:10m;\nserver {\n  limit_conn a 100;\n}\n' }), [], LS);
  expectFindings('HAProxy maxconn: nothing', ex('', '', { 'haproxy.cfg': 'backend app\n  server a 127.0.0.1:3000 maxconn 100\n' }), [], LS);
  expectFindings('A Fastify onRequest hook that refuses over a count: nothing', { 'app.js': "import Fastify from 'fastify';\nconst app = Fastify();\nlet n = 0;\napp.addHook('onRequest', async (req, reply) => { if (n > 100) return reply.code(503).send(); });\napp.get('/x', async () => 'ok');\n" }, [], LS);
  {
    const r = scanOf(subject({ 'srv.js': "import { createServer } from 'node:http';\nexport const s = createServer((req, res) => res.end());\n" }), LS);
    ok('No handler found: nothing reported, and the run data says why', r.findings.length === 0 && r.erlang.checks['no-load-shedding'].notes.some((x) => x.includes('not judged')), summary(r));
  }
}

console.log('\nretry-policy and retry-budget: layers and budgets');
{
  const RP = ['retry-policy'];
  const RB = ['retry-budget'];
  const loopAround = (call, cond = 'attempt >= 3') => `  for (let attempt = 1; ; attempt++) {\n    try {\n      return ${call};\n    } catch (err) {\n      if (${cond}) throw err;\n      await new Promise((r) => setTimeout(r, Math.random() * Math.min(10_000, 100 * 2 ** attempt)));\n    }\n  }`;
  const app = (head, body) => ({ 'app.js': `import express from 'express';\n${head}\nconst app = express();\napp.get('/x', async (req, res) => {\n${body}\n});\napp.listen(3000);\n` });
  expectFindings('A retry loop around a function that retries in a loop: RTY-02', app("import axios from 'axios';\nasync function once() {\n" + loopAround("(await axios.get('http://up.test/a', { timeout: 2000 })).data", 'attempt >= 3 || err.response?.status < 500') + '\n}', loopAround('await once()')), [['error', 'app.js', 15, 'guided']], RP);
  expectFindings('A retry loop around the default axios with axios-retry on it: RTY-02', app("import axios from 'axios';\nimport axiosRetry from 'axios-retry';\naxiosRetry(axios, { retryDelay: axiosRetry.exponentialDelay });", loopAround("(await axios.get('http://up.test/a', { timeout: 2000 })).data", 'attempt >= 3 || err.response?.status < 500')), [['error', 'app.js', 7, 'guided']], RP);
  expectFindings('A retry loop around got.post (got does not retry POST): nothing', app("import got from 'got';", loopAround("await got.post('http://up.test/a', { timeout: { request: 2000 } }).json()", 'attempt >= 3 || err.response?.statusCode < 500')), [], RP);
  expectFindings('A retry loop around got with retry.limit 0 on its instance: nothing', app("import got from 'got';\nconst up = got.extend({ retry: { limit: 0 }, timeout: { request: 2000 } });", loopAround("await up('http://up.test/a').json()", 'attempt >= 3 || err.response?.statusCode < 500')), [], RP);
  {
    const r = scanOf(subject(app("import got from 'got';", loopAround("await got('http://up.test/a', { timeout: { request: 2000 } }).json()", 'attempt >= 3 || err.response?.statusCode < 500'))), RP);
    const f = r.findings.find((x) => x.rules.includes('RTY-02'));
    ok('A loop of 3 around got\'s default GET retry: 9 attempts, said in the message', f?.erlang.attempts === 9 && f.message.includes('up to 9 calls'), f?.message);
  }
  expectFindings('A loop with no budget: retry-budget warning', app("import axios from 'axios';", loopAround("(await axios.get('http://up.test/a', { timeout: 2000 })).data", 'attempt >= 3 || err.response?.status < 500')), [['warning', 'app.js', 5, 'guided']], RB);
  expectFindings('A loop whose give-up test reads a module-level counter: a budget, nothing', app("import axios from 'axios';\nlet retriesThisMinute = 0;\nsetInterval(() => { retriesThisMinute = 0; }, 60_000).unref();", loopAround("(await axios.get('http://up.test/a', { timeout: 2000 })).data", 'attempt >= 3 || err.response?.status < 500 || ++retriesThisMinute > 60')), [], RB);
  expectFindings('axios-retry with retries: 0: not a retry, no budget needed', app("import axios from 'axios';\nimport axiosRetry from 'axios-retry';\naxiosRetry(axios, { retries: 0 });", "  res.json((await axios.get('http://up.test/a', { timeout: 2000 })).data);"), [], RB);
  {
    const r = scanOf(subject({ 'job.js': "import axios from 'axios';\nexport async function f() {\n" + loopAround("(await axios.get('http://up.test/a', { timeout: 2000 })).data", 'attempt >= 3 || err.response?.status < 500') + '\n}\n' }), RB);
    ok('No handler: the budget finding is info, unresolved', r.findings.length === 1 && r.findings[0].severity === 'info' && r.findings[0].erlang.unresolved === true, summary(r));
  }
}

console.log('\nShared rules: the timing lock and expected rows');
{
  const calm = { load1: 1, cpus: 8 };
  const busy = { load1: 4, cpus: 8 };
  const j = (samples, before = calm, after = calm) => TIMING.judge({ samples, before, after });
  ok('timing: three samples within 10% on a calm machine are reliable', j([100, 104, 108]).reliable);
  ok('timing: two samples are not', !j([100, 101]).reliable && j([100, 101]).reason === 'timing unreliable');
  ok('timing: a spread over 10% is not', !j([100, 105, 112]).reliable, JSON.stringify(j([100, 105, 112]).why));
  ok('timing: a spread of exactly 10% is', j([100, 105, 110.5]).reliable && j([100, 105, 110.5]).spread === 0.1);
  ok('timing: load at half the CPUs before is not', !j([100, 101, 102], busy).reliable);
  ok('timing: load at half the CPUs after is not', !j([100, 101, 102], calm, busy).reliable);
  ok('timing: an unknown environment is not', !j([100, 101, 102], null).reliable);
  ok('timing: unreliable makes a finding info, reliable keeps its severity', TIMING.severityUnder('error', j([1, 2])) === 'info' && TIMING.severityUnder('error', j([100, 101, 102])) === 'error');
  const f = (severity, file) => ({ check: 'x', severity, fingerprint: `${file}|${severity}`, message: '', where: { locations: [{ file, line: 1 }] } });
  const rep = (...findings) => ({ schema: 'report/1', status: 'complete', findings });
  const spec = { defects: [{ id: 'D', check: 'x', where: { file: 'a.js' } }], decoys: [], expected: [{ id: 'E', check: 'x', where: { file: 'b.js' }, severity: 'info' }] };
  const reports = { planted: rep(f('error', 'a.js'), f('info', 'b.js')), clean: rep(f('info', 'b.js')) };
  const scored = score(spec, reports);
  ok('expected: an info finding on both twins is set aside, neither catch nor false positive', pairPasses(scored) && scored.recall === 1 && scored.falsePositives.length === 0 && scored.expected === 1 && !scored.expectedMissing.length, JSON.stringify(scored.expectedRows));
  const without = score({ ...spec, expected: [] }, reports);
  ok('  control: without expected rows the same reports give a false positive', without.falsePositives.length === 2 && !pairPasses(without), JSON.stringify(without.falsePositives.map((x) => x.twin)));
  const absent = score(spec, { planted: rep(f('error', 'a.js'), f('info', 'b.js')), clean: rep() });
  ok('expected: missing from the clean twin fails the pair', !pairPasses(absent) && absent.expectedMissing.includes('E') && absent.falsePositives.length === 0);
  const loud = score(spec, { planted: rep(f('error', 'a.js'), f('warning', 'b.js')), clean: rep(f('warning', 'b.js')) });
  ok('expected: reported as a warning is not the expected row: the row is missing and the warnings are false positives', !pairPasses(loud) && loud.expectedMissing.includes('E') && loud.falsePositives.length === 2);
}

console.log('\nIsolation and scope');
{
  const dir = subject({
    'good.js': 'export const f = (u) => fetch(u);\n',
    'bad.js': Buffer.from([0x66, 0x28, 0xc3, 0x28, 0x29, 0x0a]).toString('latin1'),
  });
  writeFileSync(join(dir, 'bad.js'), Buffer.from([0x66, 0x28, 0xc3, 0x28, 0x29, 0x0a]));
  const r = scanOf(dir);
  ok('A file that is not UTF-8 is unread, the report is partial, and other files are still checked', r.status === 'partial' && r.reason.includes('bad.js: not read') && r.findings.length === 1, `${r.status}; ${summary(r)}`);
}
{
  const dir = subject({ 'a.js': 'export const f = (u) => fetch(u);\n' });
  const quoted = 'SECRET_TEXT_FROM_A_FILE';
  const r = scan(dir, { modules: [{ CHECK: 'boom', run() { throw new SyntaxError(`Unexpected token ${quoted} at line 3 column 7`); } }] });
  ok('A check that throws stops itself only; the report is partial and describes the error without quoting it', r.status === 'partial' && r.reason.includes('boom: stopped') && r.reason.includes('line 3, column 7') && !r.reason.includes(quoted), r.reason);
}
ok('describe() gives a Plain error\'s own words, and only the kind and position of any other', describe(new Plain('too large')) === 'too large' && !describe(new Error('value=hunter2 at position 4')).includes('hunter2'));
{
  const dir = subject({ 'erlang.config.json': '{ "exclude": ["tools/"] }\n', 'tools/x.js': 'fetch(u);\n', 'src/y.js': 'export const g = (u) => fetch(u, { signal: AbortSignal.timeout(5) });\n' });
  const r = scanOf(dir);
  ok('erlang.config.json excludes a directory, and the report says so', r.status === 'complete' && r.findings.length === 0 && r.erlang.scope.exclude.includes('tools'), summary(r));
}
{
  const dir = subject({ 'erlang.config.json': '{ "exclude": ["nothing-here/"] }\n', 'a.js': '' });
  const r = scanOf(dir);
  ok('An exclude entry that matches nothing is a note in the report', r.erlang.scope.notes.some((x) => x.includes('nothing-here')));
}
{
  const dir = subject({ 'big.js': `export const s = '${'x'.repeat(1024 * 1024)}';\n` });
  const r = scanOf(dir);
  ok('A file over 1 MiB is not read as source: partial, with the reason in Erlang\'s own words', r.status === 'partial' && /big\.js: not read, an error stopped it \(larger than \d+ bytes/.test(r.reason), r.reason);
}

// What is left to check by hand (lib/doubt.js).
{
  const APP = "import express from 'express';\nimport fs from 'node:fs';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nconst app = express();\napp.use(express.json());\n";
  const said = (files, check) => { const f = scanOf(subject(files), [check], true).findings; return f.map((x) => (x.erlang.byHand ? `by hand: ${x.erlang.byHand.why}` : x.erlang.goodPractice ? 'good practice' : x.severity)).join('; ') || 'silent'; };
  const is = (name, got, want) => ok(name, typeof want === 'string' ? got === want : want.test(got), got);
  const notes = "app.post('/n', async (q, r) => r.json(await prisma.note.create({ data: q.body })));\n";
  is('no-timeout: a call a route waits for is a problem', said({ 'a.js': `${APP}app.get('/a', async (q, r) => { r.json(await (await fetch('https://pay.example/a')).json()); });\n` }, 'no-timeout'), 'error');
  is('no-timeout: one no request was seen to wait for, in a module of the server, stays a problem', said({ 'src/pay.js': "export const pay = () => fetch('https://pay.example/a');\n" }, 'no-timeout'), 'error');
  is('no-timeout: mail a route waits for, over a transport with no time limits, is a problem', said({ 'mail.js': "import nodemailer from 'nodemailer';\nexport const mailer = nodemailer.createTransport({ host: 'smtp.example' });\n", 'a.js': `import { mailer } from './mail.js';\n${APP}app.post('/a', async (q, r) => { await mailer.sendMail({ to: q.body.to }); r.json({}); });\n` }, 'no-timeout'), 'warning');
  is('no-timeout: a transport with its own limits is not', said({ 'mail.js': "import nodemailer from 'nodemailer';\nexport const mailer = nodemailer.createTransport({ host: 'smtp.example' , connectionTimeout: 5000, socketTimeout: 10000 });\n", 'a.js': `import { mailer } from './mail.js';\n${APP}app.post('/a', async (q, r) => { await mailer.sendMail({ to: q.body.to }); r.json({}); });\n` }, 'no-timeout'), 'silent');
  is('no-timeout: mail nobody waits for is not', said({ 'mail.js': "import nodemailer from 'nodemailer';\nexport const mailer = nodemailer.createTransport({ host: 'smtp.example' });\n", 'a.js': `import { mailer } from './mail.js';\n${APP}app.post('/a', async (q, r) => { mailer.sendMail({ to: q.body.to }).catch(console.error); r.json({}); });\n` }, 'no-timeout'), 'silent');
  is('no-timeout: a transport that sends nothing is not', said({ 'mail.js': "import nodemailer from 'nodemailer';\nexport const mailer = nodemailer.createTransport({ host: 'smtp.example' , jsonTransport: true });\n", 'a.js': `import { mailer } from './mail.js';\n${APP}app.post('/a', async (q, r) => { await mailer.sendMail({ to: q.body.to }); r.json({}); });\n` }, 'no-timeout'), 'silent');
  is('no-timeout: mail through Resend that a route waits for is a problem', said({ 'a.js': `import { Resend } from 'resend';\n${APP}const box = new Resend(process.env.KEY);\napp.post('/a', async (q, r) => { await box.emails.send({ to: q.body.to }); r.json({}); });\n` }, 'no-timeout'), 'warning');
  is('no-timeout: Resend raced against a timer is not', said({ 'a.js': `import { Resend } from 'resend';\n${APP}const box = new Resend(process.env.KEY);\napp.post('/a', async (q, r) => { await Promise.race([box.emails.send({ to: q.body.to }), new Promise((_, no) => setTimeout(no, 5000))]); r.json({}); });\n` }, 'no-timeout'), 'silent');
  is('no-timeout: one in a browser component is by hand', said({ 'app/a/form.tsx': "'use client';\nexport default function F() { return <a onClick={() => fetch('/x')} />; }\n" }, 'no-timeout'), /^by hand: it is in code of the browser/);
  is('no-timeout: one a server page waits for, through a component it renders, is a problem', said({ 'app/a/page.tsx': "import { Stats } from '../../ui/stats';\nexport default async function Page() { return <main><Stats /></main>; }\n", 'ui/stats.tsx': "export async function Stats() { const r = await fetch('https://pay.example/a'); return <p>{r.status}</p>; }\n" }, 'no-timeout'), 'error');
  is('unbounded-query: all rows of a table the app adds to are a problem', said({ 'a.js': `${APP}${notes}app.get('/n', async (q, r) => r.json(await prisma.note.findMany()));\n` }, 'unbounded-query'), 'error');
  is("unbounded-query: one owner's rows are by hand", said({ 'a.js': `${APP}${notes}app.get('/n', async (q, r) => r.json(await prisma.note.findMany({ where: { userId: q.query.user } })));\n` }, 'unbounded-query'), /^by hand: it reads the rows of one userId/);
  is('unbounded-query: a fixed value in the filter is nobody\'s rows', said({ 'a.js': `${APP}${notes}app.get('/n', async (q, r) => r.json(await prisma.note.findMany({ where: { kindId: 3 } })));\n` }, 'unbounded-query'), /^by hand: it reads only the rows whose kindId is one fixed value/);
  // Code that works through one owner's rows a batch at a time expects many of them.
  const clicks = "app.get('/n', async (q, r) => r.json(await prisma.click.findMany({ where: { userId: q.query.user } })));\n";
  const purge = (where) => `import { prisma } from './db.js';\nexport const purge = (u, n) => prisma.$queryRaw\`WITH old AS (SELECT "id" FROM "Click" WHERE ${where} LIMIT \${n}) DELETE FROM "Click" WHERE "id" IN (SELECT "id" FROM old)\`;\n`;
  const pages = (where, loop) => `import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport async function every(u) { let at; ${loop} { const rows = await prisma.click.findMany({ where: ${where}, take: 500, skip: at }); if (!rows.length) return; at += 500; } }\n`;
  const withClicks = (other) => said({ 'a.js': `${APP}app.post('/n', async (q, r) => r.json(await prisma.click.create({ data: q.body })));\n${clicks}`, 'other.js': other }, 'unbounded-query');
  is("unbounded-query: one owner's rows are a problem where the app deletes them in batches", withClicks(purge('"userId" = ${u}')), 'error');
  is("unbounded-query: and where it reads them page after page", withClicks(pages('{ userId: u }', 'while (true)')), 'error');
  is("unbounded-query: batches over every owner's rows say nothing of one owner", withClicks(purge('"at" < ${u}')), /^by hand: it reads the rows of one userId/);
  is('unbounded-query: one page is no batch', withClicks(pages('{ userId: u }', 'if (u)')), /^by hand: it reads the rows of one userId/);
  is('unbounded-query: the rows of the parents a list names are by hand', said({ 'm/1.sql': 'create table posts (id int primary key);\ncreate table hooks (id int primary key, post_id int references posts(id), body text);\n', 'w.js': "import { Hono } from 'hono';\nconst app = new Hono();\napp.get('/o', async (c) => { const ids = c.req.query('ids').split(','); const marks = ids.map(() => '?').join(', '); return c.json((await c.env.DB.prepare(`select body from hooks where post_id in (${marks})`).bind(...ids).all()).results); });\napp.post('/o', async (c) => { await c.env.DB.prepare('insert into hooks (body) values (?)').bind('x').run(); return c.json({}); });\nexport default app;\n" }, 'unbounded-query'), /^by hand: it reads the rows of one post_id/);
  const window = (where, pre = '') => said({ 'a.js': `${APP}${notes}app.get('/n', async (q, r) => { ${pre}r.json(await prisma.note.findMany({ where: { ${where} } })); });\n` }, 'unbounded-query');
  is('unbounded-query: rows between two moments counted from the clock are by hand', window('at: { gte: new Date(now - 18e5), lt: new Date(now + 108e5) }', 'const now = Date.now(); '), /^by hand: it reads only the rows whose at comes after a moment counted from the clock/);
  is('unbounded-query: a moment the request can set is no window', window('at: { gte: q.query.since ? new Date(q.query.since) : new Date(Date.now() - 18e5) }'), 'error');
  is('unbounded-query: rows older than now are most of the table', window('at: { lt: new Date() }'), 'error');
  is('unbounded-query: a number compared with a number is no window', window('size: { gte: 3 }'), 'error');
  const since = (text, args = '') => said({ 'a.js': `import pg from 'pg';\nimport express from 'express';\nconst pool = new pg.Pool();\nconst app = express();\napp.post('/t', async (q, r) => { await pool.query('insert into notes (body) values ($1)', [q.body.t]); r.end(); });\napp.get('/t', async (q, r) => r.json((await pool.query("${text}"${args})).rows));\n` }, 'unbounded-query');
  is('unbounded-query: SQL that counts a moment from the clock is by hand', since("select body from notes where made_at > now() - interval '7 days'"), /^by hand: it reads only the rows whose made_at/);
  is('unbounded-query: a moment handed to SQL is by hand', since('select body from notes where made_at >= $1', ', [new Date(Date.now() - 6e5)]'), /^by hand: it reads only the rows whose made_at/);
  is('unbounded-query: SQL whose span the request sets is a problem', since("select body from notes where made_at > now() - $1::interval", ', [q.query.span]'), 'error');
  is('unbounded-query: SQL that multiplies the span by the request is a problem', since("select body from notes where made_at > now() - interval '1 day' * $1", ', [q.query.days]'), 'error');
  is('unbounded-query: a table only a seed fills is by hand', said({ 'a.js': `${APP}app.get('/n', async (q, r) => r.json(await prisma.country.findMany()));\n`, 'prisma/seed.js': 'await prisma.country.create({ data: {} });\n' }, 'unbounded-query'), /^by hand: nothing in the app was seen to add rows/);
  is('unbounded-query: the catalogue is as long as the schema', said({ 'a.js': "import pg from 'pg';\nimport express from 'express';\nconst pool = new pg.Pool();\nconst app = express();\napp.get('/t', async (q, r) => r.json((await pool.query('select table_name from information_schema.tables')).rows));\n" }, 'unbounded-query'), 'silent');
  const sql = 'create table users (id serial primary key);\ncreate table todos (id serial primary key, user_id int references users (id));\n';
  is('missing-index: a foreign key nothing looks up by is by hand', said({ 'm/001.sql': sql, 'a.js': APP }, 'missing-index'), /^by hand: no query here/);
  const many = (body, sqlText = sql) => said({ 'm/001.sql': sqlText, 'a.ts': body }, 'missing-index');
  is('missing-index: parents deleted many at a time each scan the table', many('export const clear = (db, ids) => db.delete(users).where(inArray(users.id, ids));\n'), 'warning');
  is('missing-index: so do those a statement deletes by a list', many("export const clear = (pool, ids) => pool.query('delete from users where id = any($1)', [ids]);\n"), 'warning');
  is('missing-index: one parent deleted by its id is by hand', many('export const drop = (db, id) => db.delete(users).where(eq(users.id, id));\n'), /^by hand: no query here/);
  is('missing-index: parents that only a seed clears are by hand', said({ 'm/001.sql': sql, 'a.js': APP, 'scripts/seed.ts': 'export const clear = (db, ids) => db.delete(users).where(inArray(users.id, ids));\n' }, 'missing-index'), /^by hand: no query here/);
  const CAR = "model User {\n  id String @id\n}\n"; const TRIP = "model Trip {\n  id String @id\n  userId String\n  user User @relation(fields: [userId], references: [id])\n}\n"; const HEAD = 'datasource db {\n  provider = "postgresql"\n}\n';
  const trips = `${APP}app.post('/t', async (q, r) => r.json(await prisma.trip.create({ data: q.body })));\napp.get('/t', async (q, r) => r.json(await prisma.trip.findMany({ where: { userId: q.query.u }, take: 20 })));\n`;
  is('missing-index: a Prisma schema in several files is read whole', said({ 'prisma/schema.prisma': HEAD, 'prisma/car/user.prisma': CAR, 'prisma/car/trip.prisma': TRIP, 'a.js': trips }, 'missing-index'), /^warning/);
  is('missing-index: a Prisma schema of one app among several is read', said({ 'apps/api/prisma/schema.prisma': HEAD + CAR + TRIP, 'apps/api/a.js': trips }, 'missing-index'), /^warning/);
  ok('missing-index: one with migrations is read from them, once', scanOf(subject({ 'apps/api/prisma/schema.prisma': HEAD + CAR + TRIP, 'apps/api/prisma/migrations/1/migration.sql': 'CREATE TABLE "User" ("id" TEXT PRIMARY KEY);\nCREATE TABLE "Trip" ("id" TEXT PRIMARY KEY, "userId" TEXT REFERENCES "User"("id"));\n', 'apps/api/a.js': trips }), ['missing-index'], true).findings.every((f) => !f.where.locations[0].file.endsWith('.prisma')));
  is('missing-index: one a query builder looks up by is a problem', said({ 'm/001.sql': sql, 'a.ts': 'export const mine = (db, id) => db.select().from(todos).where(eq(todos.userId, id));\n' }, 'missing-index'), 'warning');
  is('blocking-work: one look at the disk is by hand', said({ 'a.js': `${APP}app.get('/a', (q, r) => r.json(fs.existsSync('/x')));\n` }, 'blocking-work'), /^by hand: it touches the disk once/);
  is('blocking-work: one for each of a list is a problem', said({ 'a.js': `${APP}app.post('/a', (q, r) => { for (const f of q.body.files) fs.writeFileSync('/x/' + f.name, f.text); r.end(); });\n` }, 'blocking-work'), 'warning');
  const few = (body, top = '') => said({ 'a.js': `${APP}${top}app.get('/a', (q, r) => { ${body} });\n` }, 'blocking-work');
  is('blocking-work: a look at each of two files named in the code is by hand', few("r.json(NAMES.filter((n) => fs.existsSync('/x/' + n)));", "const NAMES = ['a.lock', 'b.lock'];\n"), /^by hand: it touches the disk once/);
  is('blocking-work: the texts of two files named in the code are by hand', few("r.send(['a.txt', 'b.txt'].filter((n) => n !== q.query.not).map((n) => fs.readFileSync('/x/' + n, 'utf8')).join());"), /^by hand: it touches the disk once/);
  is('blocking-work: a list that grows is a problem', few("NAMES.push(q.query.n); r.json(NAMES.filter((n) => fs.existsSync('/x/' + n)));", "const NAMES = ['a.lock'];\n"), 'warning');
  is('blocking-work: a short list for each of a long one is a problem', few("for (const d of fs.readdirSync('/x')) for (const n of ['a', 'b']) if (fs.existsSync(d + n)) r.write(d); r.end();"), /; warning$/);
  is('blocking-work: every file of a folder read is a problem', few("r.send(fs.readdirSync('/x').map((n) => fs.readFileSync('/x/' + n, 'utf8')).join());"), /; warning$/);
  is('blocking-work: a hash for each of a short list is a problem', few("r.json(['a', 'b'].map((n) => crypto.scryptSync(q.query.p, n, 64)));", "import crypto from 'node:crypto';\n"), 'warning');
  is('blocking-work: a copy that calls itself is a problem', said({ 'a.js': `${APP}function copy(a, b) { for (const e of fs.readdirSync(a)) copy(a + e, b + e); }\napp.post('/a', (q, r) => { copy('/x', '/y'); r.end(); });\n` }, 'blocking-work'), 'warning');
  const pgApp = "import pg from 'pg';\nimport express from 'express';\nconst pool = new pg.Pool();\nconst app = express();\n";
  is('unbounded-query: one row for each group is by hand', said({ 'a.js': `${pgApp}app.get('/t', async (q, r) => r.json((await pool.query('select kind, count(*) from notes group by kind')).rows));\n` }, 'unbounded-query'), /^by hand: it gives one row for each group/);
  is('unbounded-query: a LIMIT at a computed placeholder is one', said({ 'a.js': `${pgApp}app.get('/t', async (q, r) => { const args = ['a', 50]; r.json((await pool.query(\`select * from notes where kind = $1 limit $\${args.length}\`, args)).rows); });\n` }, 'unbounded-query'), 'silent');
  is('no-timeout: a pool of a script is by hand', said({ 'scripts/move.js': "import pg from 'pg';\nconst pool = new pg.Pool();\nawait pool.query('select 1');\n" }, 'no-timeout'), /^by hand: it is in a script/);
  const ask = (address, more = '') => `export async function load(id) { ${more}const r = await fetch(${address}); return r.json(); }\n`;
  const servesA = "import express from 'express';\nimport { load } from './load.js';\nconst app = express();\napp.get('/a', async (q, r) => r.json(await load(q.query.id)));\n";
  const servesB = "import express from 'express';\nconst app = express();\napp.get('/a', (q, r) => r.end());\n";
  is('no-timeout: a call a request waits for is a problem', said({ 'load.js': ask("'https://a.example/' + id"), 'a.js': servesA }, 'no-timeout'), 'error');
  is('no-timeout: one no request was seen to wait for is by hand', said({ 'load.js': ask("'https://a.example/' + id"), 'a.js': servesB }, 'no-timeout'), /^by hand: no request was seen to wait for it/);
  // Code of a library that is given the request runs what the app handed it while that request waits.
  const signIn = "import { sso } from 'some-sign-in';\nimport { ways } from './ways.js';\nexport const auth = sso({ plugins: [ways()] });\n";
  const waysOf = (body) => `const load = async (u) => (await fetch(u)).json();\nconst all = [{ on: true, build: () => ({ profile: (t) => load('https://a.example/' + t) }) }];\n${body}\n`;
  const ways = waysOf('export function ways() { return all.filter((x) => x.on).map((x) => x.build()); }');
  is('no-timeout: a callback handed to a library that is given the request is a problem', said({ 'ways.js': ways, 'auth.js': signIn, 'pages/api/auth.js': "import { toNode } from 'some-sign-in/node';\nimport { auth } from '../../auth.js';\nconst handler = toNode(auth.handler);\nexport default function h(req, res) { return handler(req, res); }\n" }, 'no-timeout'), 'error');
  is('no-timeout: so is one handed to a library that is the route itself', said({ 'ways.js': ways, 'auth.js': signIn, 'app/api/auth/route.js': "import { toNext } from 'some-sign-in/next';\nimport { auth } from '../../../auth.js';\nexport const { GET, POST } = toNext(auth);\n", 'b.js': `${APP}app.get('/b', (q, r) => r.json({}));\n` }, 'no-timeout'), 'error');
  is('no-timeout: one handed to a library that is never given a request is by hand', said({ 'work.js': "import { Worker } from 'some-queue';\nexport const worker = new Worker('mail', { run: async (job) => fetch('https://a.example/' + job.id) });\n", 'a.js': `import { worker } from './work.js';\n${APP}app.get('/a', (q, r) => r.json({ up: worker.running }));\n` }, 'no-timeout'), /^by hand: no request was seen to wait for it/);
  is('no-timeout: what a library is given to run on a clock is by hand', said({ 'auth.js': "import { sso } from 'some-sign-in';\nimport cron from 'node-cron';\nconst keys = cron.schedule('0 * * * *', () => fetch('https://a.example/keys'));\nexport const auth = sso({ keys });\n", 'a.js': `import { auth } from './auth.js';\n${APP}app.get('/a', (q, r) => auth.handler(q, r));\n` }, 'no-timeout'), /^by hand: no request was seen to wait for it/);
  is('no-timeout: where no route was found at all it is a problem', said({ 'load.js': ask("'https://a.example/' + id") }, 'no-timeout'), 'error');
  is('no-timeout: what fills the database is by hand', said({ 'prisma/seed.js': ask("'https://a.example/' + id") }, 'no-timeout'), /^by hand: it is in a script/);
  is('no-timeout: an address with no host is asked for by a page', said({ 'load.js': ask('`/api/${id}`') }, 'no-timeout'), /^by hand: it is in code of the browser's/);
  const named = (line, top = '') => said({ 'load.js': top + ask("'https://a.example/' + id", line) }, 'no-timeout');
  is("no-timeout: a variable of the file's own named document is no page", named('', "const pages = new Map();\nexport function keep(url, document) { document.catch(() => pages.delete(url)); }\n"), 'error');
  is('no-timeout: a page named in a comment or in text is no page', named("const tag = 'window.ready = 1'; // read from document.title\n"), 'error');
  is("no-timeout: the page's own document is", named("document.title = id; "), /^by hand: it is in code of the browser's/);
  is("no-timeout: the page's own storage is", named("const t = window.localStorage.getItem('t'); "), /^by hand: it is in code of the browser's/);
  is('no-timeout: a package made of pages is of the browser', said({ 'web/package.json': '{"dependencies":{"react-dom":"19.0.0"}}', 'web/load.js': ask('base + id'), 'api/package.json': '{"dependencies":{"express":"5.0.0"}}', 'api/a.js': servesB }, 'no-timeout'), /^by hand: it is in code of the browser's/);
  is('no-timeout: a package of pages that serves too is not', said({ 'package.json': '{"dependencies":{"react-dom":"19.0.0","express":"5.0.0"}}', 'load.js': ask('base + id'), 'a.js': servesA }, 'no-timeout'), 'error');
  is('no-timeout: a pool of the server is a problem', said({ 'db.js': "import pg from 'pg';\nexport const pool = new pg.Pool();\n", 'a.js': servesB }, 'no-timeout'), 'error');
  is('oversized-payload: a host that compresses', said({ 'vercel.json': '{}', 'a.js': `${APP}app.get('/a', (q, r) => r.json({}));\n` }, 'oversized-payload'), 'silent');
  const PAGES = `${APP}app.use(express.static('dist'));\napp.get('/ok', (q, r) => r.json({}));\n`;
  for (const [file, text, want] of [
    ['render.yaml', 'services:\n  - type: web\n', /^by hand: render\.yaml says that it runs on Render, whose own edge compresses/],
    ['railway.toml', '[deploy]\n', /^by hand: railway\.toml says that it runs on Railway/],
    ['fly.toml', '[http_service]\n  internal_port = 3000\n', /^by hand: fly\.toml says that it runs on Fly\.io/],
    ['fly.toml', '[[services]]\n  protocol = "tcp"\n  [[services.ports]]\n    port = 5000\n', 'warning'],
    ['Procfile', 'web: node a.js\n', 'warning'],
  ]) is(`oversized-payload: what ${file} says of the host (${want instanceof RegExp ? 'its edge compresses' : 'nothing that compresses'})`, said({ [file]: text, 'a.js': PAGES }, 'oversized-payload'), want);
  const plain = (body, top = '') => said({ 'a.js': `${top}${APP}${body}\n` }, 'oversized-payload');
  is('oversized-payload: an app of short answers is by hand', plain("app.get('/a', (q, r) => r.json({ ok: true }));"), /^by hand: it was not seen to serve/);
  is('oversized-payload: one that serves the built pages is a problem', plain("app.use(express.static('dist'));\napp.get('/a', (q, r) => r.json({ ok: true }));"), 'warning');
  is('oversized-payload: one that sends the page itself is a problem', plain("app.get('*splat', (q, r) => r.sendFile('/srv/dist/index.html'));"), 'warning');
  is('oversized-payload: one that writes the page itself is a problem', plain("app.get('/', (q, r) => r.send(`<!doctype html><html><body>${q.query.a}</body></html>`));"), 'warning');
  is('oversized-payload: one that answers with a whole table is a problem', plain("app.get('/a', async (q, r) => r.json(await prisma.note.findMany()));", "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\n"), 'warning');
  is('oversized-payload: a list with a page size is by hand', plain("app.get('/a', async (q, r) => r.json(await prisma.note.findMany({ take: 20 })));", "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\n"), /^by hand: it was not seen/);
  is('oversized-payload: a list of documents with no end is a problem', plain("app.get('/a', async (q, r) => r.json(await Shop.find({})));", "import { Shop } from './shop.js';\n"), 'warning');
  is('pool-sizing: a client over Accelerate holds no connection', said({ 'a.js': "import { PrismaClient } from '@prisma/client/edge';\nimport { withAccelerate } from '@prisma/extension-accelerate';\nimport express from 'express';\nconst app = express();\napp.get('/a', async (q, r) => { const prisma = new PrismaClient().$extends(withAccelerate()); r.json(await prisma.note.count()); });\n" }, 'pool-sizing'), 'silent');
  is('no-load-shedding is good practice', said({ 'a.js': `${APP}app.get('/a', (q, r) => r.end());\napp.listen(3000);\n` }, 'no-load-shedding'), 'good practice');
}

// Code that serves no request (lib/unused.js).
{
  const CALL = "export const ask = async () => (await fetch('https://pay.example/a')).json();\n";
  const RUN = `${CALL}await ask();\n`;
  const said = (files) => scanOf(subject(files), ['no-timeout'], true).findings.map((x) => (x.erlang.byHand ? `by hand: ${x.erlang.byHand.why}` : x.severity)).join('; ') || 'silent';
  const TRIED = /^by hand: by its path it is a test, a smoke run or a benchmark/;
  const is = (name, got, want) => ok(name, typeof want === 'string' ? got === want : want.test(got), got);
  is('unused: a call in a smoke run is by hand', said({ 'ops/smoke-pay.mjs': RUN }), TRIED);
  is('unused: a call in a benchmark is by hand', said({ 'bench/pay.mjs': RUN }), TRIED);
  is('unused: the same words in the name of a file the app loads', said({ 'lib/smoke-pay.mjs': CALL, 'server.mjs': "import { ask } from './lib/smoke-pay.mjs';\nask();\n" }), 'error');
  is('unused: the same words in the name of the file that is started', said({ 'package.json': '{"scripts":{"start":"node smoke-pay.mjs"}}', 'smoke-pay.mjs': RUN }), 'error');
  const OLD = "import express from 'express';\nconst app = express();\napp.get('/a', async (q, r) => r.json(await (await fetch('https://pay.example/a')).json()));\napp.listen(4000);\n";
  const started = (more) => said({ 'package.json': '{"type":"module","main":"index.js","scripts":{"start":"node index.js"}}', 'index.js': "import express from 'express';\nexpress().listen(3000);\n", 'store/backup.js': OLD, ...more });
  const DEAD = /^by hand: nothing in the project was seen to start or import/;
  is('unused: an old server that nothing starts or imports is by hand', started(), DEAD);
  is('unused: the same file, started from a Procfile', started({ Procfile: 'web: node store/backup.js\n' }), 'error');
  is('unused: the same file, imported by the server', started({ 'index.js': "import './store/backup.js';\n" }), 'error');
  is('unused: the same file, loaded by a path made as it runs', started({ 'index.js': 'await import(process.env.APP);\n' }), 'error');
  is('unused: a function that only a Vue page imports', said({ 'src/lib/pay.js': CALL, 'src/App.vue': "<script setup>import { ask } from './lib/pay';</script>\n" }), 'error');
  is('unused: a script that people start by hand is no unused file', said({ 'scripts/pay.js': `#!/usr/bin/env node\n${RUN}` }), /^by hand: it is in a script/);
  // Files that a library loads by a folder, a pattern or a name in a string.
  const BY_NAME = [
    ['express-openapi, a folder of nested paths', 'src/routers/users/orders/{id}.js', { 'src/index.js': "const { initialize } = require('express-openapi');\ninitialize({ app, apiDoc: './doc.yml', paths: './src/routers' });\napp.listen(3000);\n" }],
    ['@fastify/autoload, two folders down', 'src/routes/users/orders/list.js', { 'src/index.js': "const { join } = require('node:path');\napp.register(require('@fastify/autoload'), { dir: join(__dirname, 'routes') });\napp.listen({ port: 3000 });\n" }],
    ['tsoa, a pattern in its settings', 'src/users/usersController.js', { 'tsoa.json': '{"entryFile":"src/index.ts","controllerPathGlobs":["src/**/*Controller.js"],"routes":{"routesDir":"build"}}' }],
    ['awilix, loadModules', 'src/services/mail/send.js', { 'src/index.js': "container.loadModules(['services/**/*.js'], { cwd: __dirname });\napp.listen(3000);\n" }],
    ['awilix, a pattern under the folder of the file', 'src/mail/send.service.js', { 'src/index.js': 'container.loadModules([`${__dirname}/**/*.service.js`]);\napp.listen(3000);\n' }],
    ['moleculer, loadServices', 'src/services/mail/send.js', { 'src/index.js': "broker.loadServices('./src/services');\nbroker.start();\n" }],
    ['moleculer, loadServices with its own folder', 'services/mail.js', { 'src/index.js': 'broker.loadServices();\nbroker.start();\n' }],
    ['moleculer-runner in the start script', 'services/mail/send.js', { 'package.json': '{"name":"a","main":"src/index.js","scripts":{"start":"moleculer-runner --hot services"}}' }],
    ['umzug, a pattern', 'db/steps/01-first.js', { 'src/index.js': "new Umzug({ migrations: { glob: 'db/steps/*.js' } }).up();\napp.listen(3000);\n" }],
    ['umzug, a path put together', 'db/steps/01-first.js', { 'src/index.js': "new Umzug({ migrations: { path: path.join(__dirname, '..', 'db', 'steps') } }).up();\napp.listen(3000);\n" }],
    ['a queue, the file of its processor', 'src/jobs/mail.js', { 'src/index.js': "new Worker('mail', path.join(__dirname, './jobs/mail.js'));\napp.listen(3000);\n" }],
    ['a queue, a processor named without its ending', 'src/jobs/mail.js', { 'src/index.js': "queue.process(`${__dirname}/jobs/mail`);\napp.listen(3000);\n" }],
  ];
  // The same words where they load nothing.
  const NOT_BY_NAME = [
    ['an import of the folder beside it', 'src/stock/old.js', { 'src/index.js': "const stock = require('./stock');\napp.listen(3000);\n", 'src/stock/index.js': 'module.exports = {};\n' }],
    ['the folder a compiler reads', 'src/stock/old.js', { 'tsconfig.json': '{"include":["src/**/*.js"]}', 'tailwind.config.js': "module.exports = { content: ['./src/**/*.js'] };\n" }],
    ['the folder a start script watches or goes to', 'src/stock/old.js', { 'package.json': '{"name":"a","main":"src/index.js","scripts":{"start":"nodemon --watch src src/index.js"}}' }],
  ];
  const loadedBy = (file, more) => said({ 'src/index.js': "const express = require('express');\nexpress().listen(3000);\n", [file]: "const ask = async () => (await fetch('https://pay.example/a')).json();\nmodule.exports = { ask };\n", 'package.json': '{"name":"a","main":"src/index.js","scripts":{"start":"node src/index.js"}}', ...more });
  for (const [name, file, more] of BY_NAME) is(`unused: loaded by name: ${name}`, loadedBy(file, more), 'error');
  for (const [name, file, more] of NOT_BY_NAME) is(`unused: not loaded: ${name}`, loadedBy(file, more), DEAD);
  is('unused: the same words in the address of a route', said({ 'app/api/bench/route.ts': "export async function GET() { return Response.json(await (await fetch('https://pay.example/a')).json()); }\n" }), 'error');
}

// One report for the same fault in many places (lib/gathered.js).
{
  const call = (n) => `import express from 'express';\nexport const r${n} = express();\nr${n}.get('/a${n}', async (q, s) => s.json(await (await fetch('https://pay.example/${n}')).json()));\n`;
  const files = { 'a.js': call(1), 'b.js': call(2), 'c.js': call(3) };
  const found = (r) => r.findings.filter((f) => f.severity !== 'info');
  const one = found(scanOf(subject(files), ['no-timeout'], true));
  ok('gathered: the same fault at three places is one report that names them', one.length === 1 && / The same is so at 2 more places: b\.js:3, c\.js:3\.$/.test(one[0].message) && one[0].where.locations.map((l) => l.file).join() === 'a.js,b.js,c.js' && one[0].erlang.same.every((x) => x.fix && /has no timeout|no deadline/.test(x.message)), JSON.stringify(one.map((f) => f.message)));
  const two = found(scanOf(subject({ ...files, 'd.js': `import express from 'express';\nimport pg from 'pg';\nconst db = new pg.Pool({ max: 5, statement_timeout: 1000, connectionTimeoutMillis: 1000 });\nexpress().get('/all', async (q, s) => { await db.query('insert into notes (a) values ($1)', [q.query.a]); s.json((await db.query('select * from notes')).rows); });\n` }), ['no-timeout', 'unbounded-query'], true));
  ok('gathered: another fault is a report of its own', two.length === 2 && new Set(two.map((f) => f.check)).size === 2, two.map((f) => f.check).join());
}

// Drizzle (lib/drizzle.js).
{
  const TABLES = "import { pgTable, text, integer, uuid, index, boolean, timestamp } from 'drizzle-orm/pg-core';\nexport const boats = pgTable('boats', { id: uuid('id').primaryKey(), hull: text('hull').unique(), harbourId: uuid('harbour_id').references(() => harbours.id), built: integer('built'), launchedAt: timestamp('launched_at'), afloat: boolean('afloat') });\nexport const harbours = pgTable('harbours', { id: uuid('id').primaryKey(), name: text('name') });\nexport const visits = pgTable('visits', { id: uuid('id').primaryKey(), userId: uuid('user_id'), boatId: uuid('boat_id').references(() => boats.id) }, (t) => [index('v').on(t.boatId)]);\n";
  const app = (body) => ({ 'schema.ts': TABLES, 'a.ts': `import { Hono } from 'hono';\nimport { z } from 'zod';\nimport { and, count, eq, gt, inArray, desc, lt, sql } from 'drizzle-orm';\nimport * as schema from './schema';\nimport { boats, harbours, visits } from './schema';\nconst app = new Hono<any>();\napp.post('/n', async (c) => { const db = c.get('db'); await db.insert(boats).values(await c.req.json()); await db.insert(visits).values({}); return c.json({}) });\napp.get('/a/:id', async (c) => { const db = c.get('db'); ${body} });\nexport default app;\n` });
  const said = (body, check) => { const f = scanOf(subject(app(body)), [check], true).findings; return f.map((x) => `${x.erlang.byHand ? 'by hand' : x.severity}${check === 'missing-index' ? ` ${x.erlang.table}.${x.erlang.index[0]}` : ''}`).sort().join('; ') || 'silent'; };
  const is = (name, body, check, want) => { const got = said(body, check); ok(`Drizzle: ${name}`, got === want, got); };
  const U = 'unbounded-query';
  is('every row of a table the app adds to is a problem', 'return c.json(await db.select().from(boats))', U, 'error');
  is('through a namespace too', 'return c.json(await db.select().from(schema.boats).orderBy(desc(schema.boats.built)))', U, 'error');
  is('query.findMany without a limit is a problem', 'return c.json(await db.query.boats.findMany({ with: { harbour: true } }))', U, 'error');
  is('query.findMany with a limit is silent', 'return c.json(await db.query.boats.findMany({ limit: 20 }))', U, 'silent');
  is('a limit is silent', 'return c.json(await db.select().from(boats).limit(20))', U, 'silent');
  is('a limit the request sets is a problem', 'return c.json(await db.select().from(boats).limit(Number(c.req.query("limit"))))', U, 'error');
  is('one the rules cap is silent', 'const { limit } = z.object({ limit: z.coerce.number().int().max(100) }).parse(c.req.query()); return c.json(await db.select().from(boats).limit(limit))', U, 'silent');
  is('a unique key is silent', 'return c.json(await db.select().from(boats).where(and(eq(boats.id, c.req.param("id")), eq(boats.afloat, true))))', U, 'silent');
  is('a list of keys is silent', 'return c.json(await db.select().from(boats).where(inArray(boats.id, ["a"])))', U, 'silent');
  is("a user's own rows are by hand", 'return c.json(await db.select().from(visits).where(eq(visits.userId, c.req.param("id"))))', U, 'by hand');
  is("one boat's visits are read by hand: the schema says the boat is their parent", 'return c.json(await db.select().from(visits).where(eq(visits.boatId, c.req.param("id"))))', U, 'by hand');
  is('a count is silent', 'const [n] = await db.select({ n: count() }).from(boats); return c.json(n)', U, 'silent');
  is('rows since a moment counted from the clock are by hand', 'return c.json(await db.select().from(boats).where(gt(boats.launchedAt, sql`now() - interval \'90 days\'`)))', U, 'by hand');
  is('rows since a moment the request names are a problem', 'return c.json(await db.select().from(boats).where(gt(boats.launchedAt, new Date(c.req.query("since")))))', U, 'error');
  is('rows since as many days ago as the request says are a problem', 'const days = Number(c.req.query("days")); return c.json(await db.select().from(boats).where(gt(boats.launchedAt, new Date(Date.now() - days * 864e5))))', U, 'error');
  is('all rows up to now are a problem', 'return c.json(await db.select().from(boats).where(lt(boats.launchedAt, new Date())))', U, 'error');
  {
    const files = app('return c.json([])');
    files['b.ts'] = "import { Hono } from 'hono';\nimport { boats as table } from './schema';\nconst app = new Hono<any>();\napp.get('/b', async (c) => c.json(await c.get('db').select().from(table)));\napp.post('/b', async (c) => { await c.get('db').insert(table).values({}); return c.json({}); });\nexport default app;\n";
    files['a.ts'] = files['a.ts'].replace('await db.insert(boats).values(await c.req.json());', '');
    const got = scanOf(subject(files), [U], true).findings.map((x) => (x.erlang.byHand ? x.erlang.byHand.why : x.severity)).join('; ');
    ok('Drizzle: rows added under another name for the table are rows the app adds', got === 'error', got);
  }
  is('the first of a where is silent', 'const [b] = await db.select().from(boats).where(eq(boats.built, 1990)); return c.json(b)', U, 'silent');
  is('a where that cannot be read is silent', 'return c.json(await db.select().from(boats).where(pick(c)))', U, 'silent');
  is('a filter with no index is a problem, and a foreign key nothing uses is by hand', 'return c.json(await db.select().from(boats).where(eq(boats.built, 1990)).limit(5))', 'missing-index', 'by hand boats.harbour_id; warning boats.built');
  is('an indexed one is silent', 'return c.json(await db.select().from(visits).where(eq(visits.boatId, "a")).limit(5))', 'missing-index', 'by hand boats.harbour_id');
  is('a join on a bare foreign key is a problem', 'return c.json(await db.select().from(harbours).innerJoin(boats, eq(boats.harbourId, harbours.id)).limit(5))', 'missing-index', 'warning boats.harbour_id');
  is('a foreign key its parent is loaded through is a problem', 'return c.json(await db.query.harbours.findMany({ limit: 5, with: { boats: true } }))', 'missing-index', 'warning boats.harbour_id');
  is('a query for each row is a problem', 'const all = await db.select().from(boats).limit(20); for (const b of all) { await db.select().from(visits).where(eq(visits.boatId, b.id)); } return c.json({})', 'n-plus-one', 'error');
  is('two reads of different tables are not the same read', 'const a = await db.select().from(boats).where(eq(boats.id, "1")); const b = await db.select().from(visits).where(eq(visits.boatId, "1")); return c.json([a, b])', 'no-cache', 'silent');
  is('the same read twice is', 'const a = await db.select().from(boats).where(eq(boats.id, "1")); const b = await db.select().from(boats).where(eq(boats.id, "1")); return c.json([a, b])', 'no-cache', 'warning');
  is('what a clock runs is not run by the request that sets it', 'cron.schedule("0 0 * * *", async () => { for (const b of await db.select().from(boats)) await db.insert(visits).values(b); }); return c.json({})', 'per-row-writes', 'silent');
  is('a write for each row of the body is by hand', 'for (const b of await c.req.json()) { await db.insert(boats).values(b); } return c.json({})', 'per-row-writes', 'by hand');
}

// Handlers beside Express and Fastify routes (lib/handlers.js).
{
  const slow = "(await fetch('https://pay.example/a', { signal: AbortSignal.timeout(9) })).ok && fs.readdirSync('/x')";
  const seen = (files) => scanOf(subject(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, `import fs from 'node:fs';\n${v}`]))), ['blocking-work']).findings.flatMap((f) => (f.where.endpoints ?? []).map((e) => `${e.method} ${e.route}`).concat(f.where.endpoints ? [] : [/ that (.*?) runs?:/.exec(f.message)?.[1]])).sort().join();
  const hono = "import { Hono } from 'hono';\n";
  const is = (name, files, want) => { const got = seen(files); ok(name, got === want, got); };
  is('Hono: routes chained on an app mounted in another, whose base path counts', { 'app.ts': `${hono}import { users } from './users';\nconst app = new Hono().basePath('/api');\napp.route('/users', users);\nexport default app;\n`, 'users.ts': `${hono}export const users = new Hono().get('/', async (c) => c.json(${slow})).post('/:id', async (c) => c.json(${slow}));\n` }, 'GET /api/users,POST /api/users/:id');
  is('Hono: a class method handed over in an arrow, and one that is bound', { 'app.ts': `${hono}class Users {\n  async index(c) { return c.json(${slow}); }\n  async show(c) { return c.json(${slow}); }\n}\nconst u = new Users();\nconst make = () => { const app = new Hono(); return app; };\nconst app = make();\napp.get('/a', (c) => u.index(c));\napp.get('/b', u.show.bind(u));\n` }, 'GET /a,GET /b');
  is('Hono: on, openapi and middleware', { 'app.ts': `import { OpenAPIHono, createRoute } from '@hono/zod-openapi';\nconst app = new OpenAPIHono();\nconst one = createRoute({ method: 'get', path: '/x/{id}' });\napp.openapi(one, async (c) => c.json(${slow}));\napp.on(['PUT', 'POST'], '/y', async (c) => c.json(${slow}));\napp.use('*', async (c, next) => { ${slow}; await next(); });\n` }, 'GET /x/:id,POST /y,PUT /y,a Hono middleware');
  is("A Worker's fetch, and Bun.serve", { 'w.ts': `export default { async fetch(request, env) { return Response.json(${slow}); } };\n`, 'b.ts': `Bun.serve({ port: 1, fetch: async (req) => Response.json(${slow}) });\n` }, "the Worker's fetch handler,the server's fetch handler");
  is('A Fastify hook, for all routes and in the options of one', { 'a.ts': `import fastify from 'fastify';\nconst app = fastify();\nconst who = async (req) => { ${slow}; };\napp.addHook('onRequest', async (req) => { ${slow}; });\napp.get('/a', { preHandler: [who] }, async () => ({}));\n` }, 'the Fastify onRequest hook,the Fastify preHandler hook');
  is('An Express handler inside a wrapper', { 'a.js': `import express from 'express';\nconst app = express();\nconst wrap = (fn) => (q, r, n) => fn(q, r).catch(n);\napp.get('/a', wrap(async (q, r) => { r.json(${slow}); }));\n` }, 'GET /a');
  is('A Map called app is no Hono app', { 'a.js': `const app = new Map();\napp.get('/a', async (c) => ${slow});\n` }, '');
}

// The project's own tests (lib/tests.js).
{
  const server = "import express from 'express';\nconst app = express();\napp.get('/a', async (q, r) => { r.json(await (await fetch('https://pay.example/' + q.query.id)).json()); });\napp.listen(3000);\n";
  const at = (files) => scanOf(subject(files)).findings.filter((f) => f.check === 'no-timeout').map((f) => f.where.locations[0].file).sort().join();
  ok('A test is known by its name, its runner, its suite, or its folder, and nothing in it is reported', at({ 'src/app.js': server, 'src/app.test.js': server, 'src/__tests__/a.js': server, 'src/check.js': `import { test } from 'vitest';\n${server}`, 'src/old.js': `${server}describe('a', () => {\n  it('b', () => {});\n});\n`, 'test/stub.mjs': server, 'e2e/mock-pay.mjs': server }) === 'src/app.js');
  ok('A folder called tests is the app where the app imports it, routes live there, or it is what is started',
    at({ 'package.json': JSON.stringify({ scripts: { start: 'node test/serve.js' } }), 'src/app.js': "import '../tests/exams.js';\n", 'tests/exams.js': server, 'tests/unused.js': server, 'src/routes/tests/index.js': server, 'test/serve.js': server }) === 'src/routes/tests/index.js,test/serve.js,tests/exams.js');
  ok('What the app says of testing makes it no test', at({ 'src/quiz.js': `${server}export const kinds = { describe: 'a', it: 'b' };\nexport const test = (a) => a;\n`, 'src/latest.js': server }) === 'src/latest.js,src/quiz.js');
  ok('The report says how many files were tests', scanOf(subject({ 'a.js': server, 'a.test.js': server })).erlang.scope.tests === 1);
}

// What was not read or could not be judged is said, and the code behind a
// wrapper, a helper or another file is followed before it is left out.
{
  const PG = "import pg from 'pg';\nexport const pool = new pg.Pool({ max: 5, connectionTimeoutMillis: 900, query_timeout: 900 });\n";
  const PRISMA = "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n";
  const SCHEMA = 'model Order {\n  id Int @id\n  total Int\n}\n';
  const ALL = 'await prisma.order.findMany()';
  const appOf = (body, top = '') => `import express from 'express';\nimport { prisma } from './db.js';\n${top}const app = express();\n${body}\napp.listen(3000);\n`;
  const route = `app.get('/o', async (q, r) => { r.json(${ALL}); });`;
  const run = (files, only) => scan(subject(files), { only, weigh: false });
  const checksOf = (files, only) => run(files, only).findings.map((f) => `${f.severity} ${f.check}`).join();
  const left = (files, only = ['unbounded-query']) => run(files, only).erlang.notJudged ?? [];
  const says = (name, files, kind, places, only) => { const got = left(files, only).find((x) => x.kind === kind); ok(name, got?.count === places.length && got.places.join() === places.slice(0, 3).join() && got.what.length > 20, JSON.stringify(left(files, only))); };
  const is = (name, files, only, want) => { const got = checksOf(files, only); ok(name, got === want, got || 'nothing'); };
  const base = { 'db.js': PRISMA };

  console.log('What was left out is said');
  ok('A run that read everything says nothing was left out', left({ ...base, 'a.js': appOf(route) }).length === 0, JSON.stringify(left({ ...base, 'a.js': appOf(route) })));
  says('A folder named as build output that holds source is named', { ...base, 'a.js': appOf(route), 'app/api/coverage/route.js': 'export const GET = async () => Response.json({});\n', 'app/api/coverage/sum.js': '' }, 'folder', ['app/api/coverage']);
  ok('A build folder .gitignore names is output, and not said', left({ ...base, 'a.js': appOf(route), '.gitignore': '/dist\ncoverage/\n', 'dist/a.js': route, 'coverage/b.js': '' }).length === 0);
  says('Files of a kind no check reads are named', { ...base, 'a.js': appOf(route), 'web/Page.vue': '<script>setInterval(() => fetch("/api/n"), 1000)</script>' }, 'file-type', ['web/Page.vue']);
  says('A read no known handler runs is named', { ...base, 'a.js': appOf(route), 'jobs.js': `import { prisma } from './db.js';\nexport const sweep = async () => ${ALL};\n` }, 'no-handler', ['jobs.js:2']);
  says('A query of a client that is not recognised is named', { ...base, 'a.js': appOf(route), 'b.js': "import { store } from '@acme/data';\nexport const all = () => store.order.findMany();\n" }, 'client', ['b.js:2']);
  ok('An array is no client: list.find is not named', left({ ...base, 'a.js': appOf(`${route}\nconst xs = [1]; xs.find((x) => x); xs.map((x) => x).filter(Boolean);`) }).length === 0);
  says('A database package Erlang does not read is named where it is imported', { 'a.js': "import express from 'express';\nimport mongoose from 'mongoose';\nconst app = express();\napp.get('/', (q, r) => r.json({}));\n" }, 'package', ['a.js:2']);
  ok('Many places: the count is whole, and three are shown', (() => { const x = left(Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((k) => [`${k}.vue`, '']))).find((y) => y.kind === 'file-type'); return x?.count === 5 && x.places.length === 3; })());
  {
    const dir = subject({ 'a.vue': '' });
    const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'erlang.js'), dir, '--out', join(dir, 'r.json')], { encoding: 'utf8' });
    ok('A run with nothing to report says what was left out, before its summary', /^Not judged: 1 [^\n]*a\.vue\.\ncomplete: 0 failing/.test(r.stdout), r.stdout.trim());
  }
  {
    const broken = { CHECK: 'blocking-work', run: () => ({ findings: [], run: {}, incomplete: ['a.js: not read, an error stopped it (Error)'] }) };
    ok('Every check gives back the files an error stopped', scan(subject({ 'a.js': '' }), { modules: [broken] }).status === 'partial'
      && readdirSync(join(ROOT, 'checks')).every((f) => /incomplete/.test(readFileSync(join(ROOT, 'checks', f), 'utf8'))), readdirSync(join(ROOT, 'checks')).filter((f) => !/incomplete/.test(readFileSync(join(ROOT, 'checks', f), 'utf8'))).join());
  }

  console.log('Followed further');
  const U = ['unbounded-query'];
  const next = (text) => ({ 'app/api/o/route.js': `import { prisma } from '../../../db.js';\n${text}\n`, ...base });
  is('Next.js: a route inside a wrapper is a handler', next(`import { withAuth } from '@acme/auth';\nexport const GET = withAuth(async () => Response.json(${ALL}));`), U, 'error unbounded-query');
  is('Next.js: a route exported under another name is a handler', next(`async function handler() { return Response.json(${ALL}); }\nexport { handler as GET, handler as POST };`), U, 'error unbounded-query');
  is('Next.js: what a page reads on the server is asked by a request', { ...base, 'app/api/x/route.js': 'export const GET = () => Response.json({});\n', 'app/orders/page.jsx': `import { prisma } from '../../db.js';\nexport default async function Page() { const rows = ${ALL}; return <ul>{rows.map((r) => <li>{r.total}</li>)}</ul>; }\n` }, U, 'error unbounded-query');
  is('Next.js: a page of the browser\'s is not', { ...base, 'app/api/x/route.js': 'export const GET = () => Response.json({});\n', 'app/orders/page.jsx': `'use client';\nimport { prisma } from '../../db.js';\nexport default async function Page() { const rows = ${ALL}; return rows.length; }\n` }, U, '');
  is('Express: a path put together from a constant is a route', { ...base, 'a.js': appOf('const API = "/v1";\napp.get(`${API}/o`, async (q, r) => { r.json(await prisma.order.findMany()); });') }, U, 'error unbounded-query');
  is('Express: a setting read with app.get is no route', { ...base, 'a.js': appOf('const name = "port";\nconsole.log(app.get(name));') }, U, '');
  is('Prisma: a client a function makes', { 'db.js': "import { PrismaClient } from '@prisma/client';\nconst make = () => new PrismaClient();\nexport const prisma = globalThis.prisma ?? make();\n", 'a.js': appOf(route) }, U, 'error unbounded-query');
  is('Prisma: a client kept in a property', { ...base, 'a.js': appOf("const orders = new Orders(prisma);\napp.get('/o', async (q, r) => { r.json(await orders.list()); });", 'class Orders {\n  constructor(db) { this.db = db; }\n  list() { return this.db.order.findMany(); }\n}\n') }, U, 'error unbounded-query');
  is('Prisma: a client declared as a class field', { ...base, 'a.ts': `import express from 'express';\nimport { PrismaClient } from '@prisma/client';\nclass Orders {\n  constructor(private readonly db: PrismaClient) {}\n  list() { return this.db.order.findMany(); }\n}\nconst app = express();\nconst orders = new Orders(new PrismaClient());\napp.get('/o', async (q, r) => { r.json(await orders.list()); });\n` }, U, 'error unbounded-query');
  is('Prisma: a client of another package, on a model the schema has', { 'schema.prisma': SCHEMA, 'a.js': `import express from 'express';\nimport { prisma } from '@acme/db';\nconst app = express();\n${route}\n` }, U, 'error unbounded-query');
  is('Prisma: a findMany of something else is not Prisma', { 'schema.prisma': SCHEMA, 'a.js': "import express from 'express';\nimport { store } from '@acme/db';\nconst app = express();\napp.get('/o', async (q, r) => { r.json(await store.pages.findMany()); });\n" }, U, '');

  const L = ['n-plus-one'];
  const each = (made) => ({ ...base, 'a.js': appOf(`app.post('/o', async (req, r) => { ${made} for (const id of ids) await prisma.order.findFirst({ where: { total: id } }); r.json({}); });`) });
  is('A list filled from the request is as long as the request', each('const ids = []; for (const i of req.body.items) ids.push(i.id);'), L, 'error n-plus-one');
  is('A list given another value is judged by that one too', each('let ids = []; ids = await prisma.order.findMany({ take: 500 });'), L, 'error n-plus-one');
  is('A list of three that gets one more stays short', each('const ids = [1, 2, 3]; ids.push(4);'), L, '');
  is('A list that is only cut stays short', each('const ids = [1, 2, 3]; ids.pop();'), L, '');
  is('An object spread from the request is as long as the request', each('const ids = Object.keys({ ...req.body });'), L, 'error n-plus-one');

  const P = ['pool-exhaustion'];
  const held = (helper, body) => ({ 'db.js': PG, 'a.js': `import express from 'express';\nimport { pool } from './db.js';\n${helper}\nconst app = express();\napp.post('/o', async (q, r) => { const client = await pool.connect(); ${body} r.json({}); });\n` });
  is('A client given to a function that only asks with it is still the caller\'s', held("const put = async (c, id) => { await c.query('insert into o values ($1)', [id]); };", 'await put(client, 1); client.release();'), P, 'error pool-exhaustion');
  is('A client given to a function that releases it is not', held("const put = async (c) => { try { await c.query('select 1'); } finally { c.release(); } };", 'await put(client);'), P, '');
  is('A client given to a function that hands it to one that releases it is not', held("const done = (c) => c.release();\nconst put = async (c) => { try { await c.query('select 1'); } finally { done(c); } };", 'await put(client);'), P, '');
  is('A client given to a function that keeps it is not', held('const open = new Set();\nconst put = (c) => { open.add(c); };', 'put(client);'), P, '');
  is('A client given to a package is not', held("import { track } from '@acme/pg';", 'track(client);'), P, '');

  const Q = { 'm/1.sql': 'create table posts (id int primary key, slug text unique, title text);\ncreate table comments (id int primary key, post_id int, body text);\ncreate table authors (id int primary key, name text);\n' };
  const asked = (sql) => ({ 'db.js': PG, ...Q, 'a.js': `import express from 'express';\nimport { pool } from './db.js';\nconst app = express();\napp.get('/o', async (q, r) => { r.json((await pool.query('${sql}', [q.query.id])).rows); });\n` });
  is('SQL: a key of one table does not bound the many rows joined to it', asked('select c.body from posts p join comments c on c.post_id = p.id where p.id = $1'), U, 'error unbounded-query');
  is('SQL: a key of one table bounds what is joined by a key of its own', asked('select p.title, a.name from posts p join authors a on a.id = p.author_id where p.id = $1'), U, '');
  is('SQL: a key in a subquery does not bound the query around it', asked('select body from comments where post_id in (select id from posts where slug = $1)'), U, 'error unbounded-query');
  is('SQL: a limit in a subquery does not bound the query around it', asked('select body from comments where post_id in (select id from posts limit 5)'), U, 'error unbounded-query');
  is('SQL: a limit on the query itself does', asked('select body from comments where post_id in (select id from posts) limit 5'), U, '');

  // Prepared statements: Cloudflare's D1, and SQLite inside the process.
  const worker = (body, more = {}) => ({ ...Q, ...more, 'w.js': `import { Hono } from 'hono';\nconst app = new Hono();\napp.get('/o', async (c) => { ${body} });\nexport default app;\n` });
  is('D1: every row of a table', worker("const { results } = await c.env.DB.prepare('select body from comments').all(); return c.json(results);"), U, 'error unbounded-query');
  is('D1: a page size the client chooses, through bind', worker("const { results } = await c.env.DB.prepare('select body from comments order by id limit ?').bind(c.req.query('n')).all(); return c.json(results);"), U, 'error unbounded-query');
  is('D1: a limit written down', worker("const { results } = await c.env.DB.prepare('select body from comments limit 50').all(); return c.json(results);"), U, '');
  is('D1: first gives one row', worker("return c.json(await c.env.DB.prepare('select body from comments').first());"), U, '');
  is('D1: a column with no index', worker("return c.json(await c.env.DB.prepare('select body from comments where body = ? limit 5').bind('x').all());"), ['missing-index'], 'warning missing-index');
  is('D1: a query for each row', worker("const { results } = await c.env.DB.prepare('select id from posts limit 90').all(); for (const p of results) await c.env.DB.prepare('select body from comments where post_id = ? limit 9').bind(p.id).all(); return c.json({});"), ['n-plus-one'], 'error n-plus-one');
  const lite = (body) => ({ ...Q, 'a.js': `import express from 'express';\nimport Database from 'better-sqlite3';\nconst db = new Database('x.db');\nconst every = db.prepare('select body from comments');\nconst one = db.prepare('select body from comments where id = ?');\nconst app = express();\napp.get('/o', (q, r) => { ${body} });\n` });
  is('SQLite: a statement kept in a variable', lite('r.json(every.all());'), U, 'error unbounded-query');
  is('SQLite: no round trip, so a query for each row is not reported', lite('r.json(Object.keys(q.query).map((k) => one.get(k)));'), ['n-plus-one'], '');
  is('What is prepared and is no SQL is no query', worker("const kit = { prepare: (x) => ({ all: () => [x] }) }; return c.json(kit.prepare('select a colour from the list').all());"), U, '');

  // Fastify's own calls that hand the same app back.
  const typed = (made) => ({ ...Q, 'db.js': PG, 'r.ts': `import type { FastifyInstance } from 'fastify';\nimport { pool } from './db.js';\nexport async function routes(app: FastifyInstance) {\n  ${made}\n  router.get('/o', async () => (await pool.query('select body from comments')).rows);\n}\n` });
  is('Fastify: routes on what withTypeProvider gives back', typed('const router = app.withTypeProvider<Zod>();'), U, 'error unbounded-query');
  is('Fastify: and after a compiler was set on it', typed('const router = app.setValidatorCompiler(v).withTypeProvider<Zod>();'), U, 'error unbounded-query');
  is('Fastify: what a call of the project makes of the app is not taken for it', typed('const router = app.jobs();'), U, 'info unbounded-query');
  is('Fastify: a plugin\'s app by its type, whatever its name', { ...Q, 'db.js': PG, 'r.ts': "import type { FastifyInstance } from 'fastify';\nimport { pool } from './db.js';\nexport async function routes(f: FastifyInstance) {\n  f.get('/o', async () => (await pool.query('select body from comments')).rows);\n}\n" }, U, 'error unbounded-query');

  const T3 = { 'm/3.sql': 'create table hooks (id integer primary key, active integer not null default 1, tries integer not null default 0, post_id integer references posts(id), body text);\ncreate index on hooks (post_id);\n' };
  const hook = (where, more = '') => ({ ...worker(`return c.json((await c.env.DB.prepare('select body from hooks where ${where} limit 5').bind(3)${more}.all()).results);`), ...T3 });
  is('SQLite: no index is asked for on a flag kept as a number', hook('active = 1'), ['missing-index'], '');
  is('SQLite: one is on a number the request gives', hook('tries = ?'), ['missing-index'], 'warning missing-index');
  is('SQLite: and on what stands beside a flag', hook('active = 1 and body = ?'), ['missing-index'], 'warning missing-index');
  const among = (sql) => ({ ...worker(`const ids = c.req.query('ids').split(','); const marks = ids.map(() => '?').join(', '); return c.json((await c.env.DB.prepare(\`${sql}\`).bind(...ids).all()).results);`), ...T3 });
  is('SQL: rows by a list of their own keys are as many as the list', among('select body from hooks where id in (${marks})'), U, '');
  is('SQL: every row but those of a list is a problem', among('select body from hooks where post_id not in (${marks})'), U, 'error unbounded-query');

  // What an auth library calls back while it answers a request.
  const signs = (body) => ({ 'auth.ts': `import { betterAuth } from 'better-auth';\nimport { emailOTP } from 'better-auth/plugins';\nimport { Resend } from 'resend';\nconst resend = new Resend(process.env.KEY);\nconst post = (to: string) => resend.emails.send({ from: 'a@b.c', to, subject: 'x', text: 'y' });\nconst app = { get() {} };\n${body}\n` });
  is('better-auth: a mail it asks for is waited for by a request', signs("export const auth = betterAuth({ emailAndPassword: { enabled: true, sendResetPassword: async ({ user }) => { await post(user.email); } } });"), ['no-timeout'], 'warning no-timeout');
  is('better-auth: one a plugin of its asks for, in options kept in a variable', signs("const options = { plugins: [emailOTP({ async sendVerificationOTP({ email }) { await post(email); } })] };\nexport const auth = betterAuth(options);"), ['no-timeout'], 'warning no-timeout');
  is('better-auth: a function beside it that nothing calls', signs("export const auth = betterAuth({ emailAndPassword: { enabled: true } });\nexport async function weekly() { await post('a@b.c'); }"), ['no-timeout'], '');

  // Imports by a name of the project's own.
  const lib = (at, names) => ({ [`${at}db.js`]: PRISMA, ...names });
  const list = (dir, spec) => ({ [`${dir}a.js`]: `import express from 'express';\nimport { prisma } from '${spec}';\nconst app = express();\n${route}\n` });
  is('An alias of the project\'s tsconfig is followed', { ...lib('src/data/', { 'tsconfig.json': '{ // paths\n "compilerOptions": { "baseUrl": ".", "paths": { "$data/*": ["src/data/*"], }, } }' }), ...list('src/', '$data/db') }, U, 'error unbounded-query');
  is('One an app of many inherits is too', { ...lib('apps/web/lib/', { 'apps/web/tsconfig.json': '{ "extends": "./base.json" }', 'apps/web/base.json': '{ "compilerOptions": { "paths": { "$lib/*": ["./lib/*"] } } }' }), ...list('apps/web/', '$lib/db') }, U, 'error unbounded-query');
  is('A #name of package.json is followed, to what it is built from', { ...lib('src/', { 'package.json': '{ "imports": { "#database": { "types": "./dist/db.d.ts", "default": "./dist/db.js" } } }' }), ...list('src/', '#database') }, U, 'error unbounded-query');
  is('A package of the same repository is followed', { ...lib('packages/db/src/', { 'packages/db/package.json': '{ "name": "@acme/db", "exports": { "./client": "./src/db.js" } }' }), ...list('apps/api/', '@acme/db/client') }, U, 'error unbounded-query');
  is('A package that is not of the repository is not', { ...lib('src/', {}), ...list('src/', '@other/db') }, U, '');

  is('A read whose pool changes with each pass is not the same read', { 'db.js': PG, 'a.js': "import express from 'express';\nimport { pool } from './db.js';\nconst pools = { eu: pool, us: pool };\nconst poolOf = (r) => pools[r] ?? pool;\nconst app = express();\napp.get('/o', async (q, r) => { let n = 0; for (const x of Object.keys(q.query)) { const p = poolOf(x); n += (await p.query('select n from t where id = 1')).rows[0].n; } r.json(n); });\n" }, ['no-cache'], '');
  // What the readers said of such queries: one parent's rows and a fixed value are seldom the whole table.
  const weighed = (files) => scan(subject(files), { only: U }).findings.map((f) => `${f.severity} ${f.erlang.byHand?.why ?? ''}`.trim()).join();
  const REL = { 'schema.prisma': 'model Case {\n  id Int @id\n  exports Export[]\n}\nmodel Export {\n  id Int @id\n  caseId Int\n  kind String\n  chat_id Int\n  case Case @relation(fields: [caseId], references: [id])\n  @@unique([kind, chat_id])\n}\n' };
  const of = (where) => ({ ...base, ...REL, 'a.js': appOf(`app.get('/o', async (q, r) => { r.json(await prisma.export.findMany({ where: ${where} })); });\napp.post('/o', async (q, r) => { await prisma.export.create({ data: q.body }); r.json({}); });`) });
  const held1 = (name, files, want) => { const got = weighed(files); ok(name, got.includes(want), got || 'nothing'); };
  held1('The rows of one parent, by a relation the schema declares, are read by hand', of('{ caseId: Number(q.query.id) }'), 'info it reads the rows of one caseId');
  held1('A column that only sounds like one is a problem still', of('{ chat_id: Number(q.query.id) }'), 'error');
  held1('The rows of one fixed kind are read by hand', of("{ kind: 'pdf' }"), 'info it reads only the rows whose kind is');
  held1('What is not deleted is still the whole table', of('{ deleted: false }'), 'error');
  held1('What is published is too', of("{ kind: 'published' }"), 'error');
  is('Prisma: a key of two columns, both given, is one row', of('{ kind: q.query.k, chat_id: Number(q.query.id) }'), U, '');
  const T2 = { 'm/2.sql': 'create table envs (app_id int not null, name text not null, val text, unique (app_id, name));\n' };
  is('SQL: a key of two columns, both given, is one row', { ...asked('select val from envs where app_id = $1 and name = $2'), ...T2 }, U, '');
  // One warning in each is the app's own: it compresses nothing.
  is('SQL: every column of the one row a key of two names is no pile of them', { ...asked('select * from envs where app_id = $1 and name = $2'), ...T2 }, ['oversized-payload'], 'warning oversized-payload');
  is('SQL: every column of one row, joined to one by its key', asked('select c.*, p.title from comments c join posts p on p.id = c.post_id where c.id = $1'), ['oversized-payload'], 'warning oversized-payload');
  is('SQL: every column of one row, joined to the many that point at it', asked('select p.*, c.body from posts p join comments c on c.post_id = p.id where p.id = $1'), ['oversized-payload'], 'warning oversized-payload,warning oversized-payload');
  is('SQL: one of the two is not', { ...asked('select val from envs where app_id = $1'), ...T2 }, U, 'error unbounded-query');
  is('SQL: sums with a case around them give one row', asked('select count(*) as n, case when count(*) = 0 then 0 else sum(id)::float / count(*) end as r from comments where id > $1'), U, '');
  is('SQL: a count over a window gives every row', asked('select body, count(*) over () as n from comments where body > $1'), U, 'error unbounded-query');
  const size = (made, more = {}) => ({ ...base, ...more, 'a.js': appOf(`app.get('/o', async (req, r) => { ${made} r.json(await prisma.order.findMany({ take: limit })); });`) });
  is('A page size only held above nothing has no maximum', size('const n = Number(req.query.limit); const limit = n > 0 ? n : 20;'), U, 'error unbounded-query');
  is('A page size held below a number has one', size('const n = Number(req.query.limit); const limit = n < 100 ? n : 100;'), U, '');
  is('A maximum in the rules of another route is not this one\'s', size('const limit = Number(req.query.limit);', { 'upload.js': "import { z } from 'zod';\nexport const Upload = z.object({ limit: z.number().max(5) });\n" }), U, 'error unbounded-query');
  is('A maximum in the rules this route holds its request to is', { ...base, 'rules.js': "import { z } from 'zod';\nexport const List = z.object({ limit: z.coerce.number().max(50) });\n", 'a.js': appOf("app.get('/o', async (req, r) => { const { limit } = List.parse(req.query); r.json(await prisma.order.findMany({ take: limit })); });", "import { List } from './rules.js';\n") }, U, '');
}

// Fit quality (scripts/fit-margin.js; the owner, 21 November 2026).
{
  const FM = await import('./fit-margin.js');
  const src = (p) => readFileSync(join(ROOT, p), 'utf8');
  ok('fit-margin states the judges\' own R² bars (MIN_FIT in the trace judge, LOAD_R2_MIN in the load judge)',
    src('scripts/trace/judge-main.js').includes(`const MIN_FIT = ${FM.TRACE_FIT_BAR};`) && src('scripts/load/judge-main.js').includes(`export const LOAD_R2_MIN = ${FM.LOAD_FIT_BAR};`));
  ok('fit margin: half way from the bar to 1 (0.95 for 0.9, 0.75 for 0.5)', Math.abs(FM.fitMarginOf(0.9) - 0.95) < 1e-9 && Math.abs(FM.fitMarginOf(0.5) - 0.75) < 1e-9);
  const a = FM.fitMargin([0.911, 0.953, 0.942, null, 0.999], 0.9);
  ok('fit margin across runs: a run with no fit is under the bar, and a median of 0.942 is short of 0.95', !a.ok && !a.held && a.below.join() === '3');
  const b = FM.fitMargin([0.93, 0.97, 0.99, 0.96, 0.95], 0.9);
  ok('fit margin across runs: one run at 0.93 is an outlier, not a failure, when the median holds', b.ok && b.outliers.join() === '0');
  const c = FM.fitMargin([0.6, 0.8, 0.9], 0.5);
  const d = FM.fitMargin([0.52, 0.7, 0.9], 0.5);
  const e = FM.fitMargin([0.45, 0.9, 0.95], 0.5);
  ok('fit margin under load: median 0.8 holds, median 0.7 is short of 0.75, one repeat at 0.45 is under the bar 0.5', c.ok && !d.ok && !d.held && !e.ok && e.below.join() === '0');
  const f = FM.fitMargin([0.93], 0.9, false);
  const g = FM.fitMargin([0.89], 0.9, false);
  ok('fit margin in one trace run: the bar only, 0.93 an outlier, 0.89 a failure', f.ok && f.outliers.join() === '0' && !g.ok);
}

{
  const all = EVERY_CHECK.flatMap(namesOf);
  const none = all.filter((check) => !KINDS.includes(harmOf({ check })));
  ok('harm: every check has a kind, so whoever orders reports can place each', all.length > 15 && !none.length);
  ok('harm: what is only good practice is that in any check', harmOf({ check: 'no-timeout', erlang: { goodPractice: true } }) === 'practice');
}

console.log(failed ? `\n${failed} unit case(s) failed` : '\nevery unit case holds');
process.exit(failed ? 1 : 0);
