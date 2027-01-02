import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { hidingShapes } from '../inspectors/env-examples.js';
import { readFinding } from '../inspectors/report.js';
import { reportText } from '../inspectors/runner.js';
import type { Finding } from '../inspectors/types.js';
import { checkSaid, comparedSet, type Plan, planFor, readBaselines, readChanges } from './control.js';
import { LIVE, proveLive as prove, reproveLive, routesProved, seenLive } from './live-proof.js';
import { productionOf } from './production-headers.js';
import type { AppScope } from './started-app.js';

type Raw = { check: string; severity?: string; detection: string[]; endpoints?: { method: string; route: string }[]; file?: string; message?: string; kerckhoffs?: object };
const raw = (f: Raw) => ({
  check: f.check,
  severity: f.severity ?? 'warning',
  message: f.message ?? `${f.check} found`,
  detection: f.detection,
  ...(f.kerckhoffs ? { specialist: 'kerckhoffs', kerckhoffs: f.kerckhoffs } : {}),
  where: { ...(f.endpoints ? { endpoints: f.endpoints } : {}), ...(f.file || !f.endpoints ? { locations: [{ file: f.file ?? 'server.js', line: 2 }] } : {}) },
});
const report = (findings: Raw[], over: { status?: string; reason?: string; live?: unknown } = {}) =>
  JSON.stringify({
    schema: 'report/1',
    specialist: 'kerckhoffs',
    status: over.status ?? 'complete',
    ...(over.reason ? { reason: over.reason } : {}),
    findings: findings.map(raw),
    kerckhoffs: { live: over.live === undefined ? { target: 'http://127.0.0.1:3000', requests: 7, notes: [] } : over.live },
  });
// What the static run on this Mac found: each finding of the report that is not only live, as written.
const hostOf = (json: string): Finding[] => {
  try {
    return (JSON.parse(json).findings as Record<string, unknown>[]).filter((f) => (f.detection as string[]).some((d) => d !== 'live')).map((f) => readFinding({ ...f, message: String(f.message).replace(/ Confirmed live:.*/, '') })!);
  } catch {
    return [];
  }
};
const fakeKey = () => `sk_live_${randomBytes(18).toString('base64url').replace(/[-_]/g, 'a')}`;
const OWN_KEY = fakeKey();
const ENV = { PATH: '/usr/bin', STRIPE_KEY: OWN_KEY };
const TEXT = (s: string) => reportText(hidingShapes(s), ENV);
// A live report whose probe ran check on GET / and saw nothing, as Kerckhoffs writes it.
const RAN = (check: string) => ({ target: 'http://127.0.0.1:3000', requests: 7, notes: [], probed: [{ check, method: 'GET', route: '/', outcome: 'not-seen' }] });
// A folder with one app, which the run started: every finding is that app's.
const ONE_APP: AppScope = { started: '', ownerOf: () => '' };
const proveLive = (json: string, exit: number | null, host = hostOf(json), scope = ONE_APP) => prove(json, exit, host, TEXT, scope);
const GET = [{ method: 'GET', route: '/orders/:id' }];
const EVERY = { onEveryAnswer: true };
const states = (out: ReturnType<typeof proveLive>) => ('error' in out ? out.error : out.findings.map((f) => `${f.rule} ${f.proof.state}${f.proof.state === 'couldnt-test' ? `: ${f.proof.reason}` : ''}`));

describe('a header report the live probe has no answer to', () => {
  const said = (check: string, message: string, file = 'server.js', kerckhoffs = {}) => states(proveLive(report([{ check, detection: ['config'], message, file, kerckhoffs }], { live: RAN(check) }), 0))[0];

  it('is not ruled out by a policy being there, when it is about what the policy says or about one page', () => {
    expect(said('csp-missing', "server.js:2 sets a Content-Security-Policy without object-src 'none', the minimum ASVS 3.4.3 asks for.")).toMatch(/^csp-missing couldnt-test: the live probe sees only whether/);
    expect(said('csp-missing', 'server.js:2 sets the Content-Security-Policy to a value that the code puts together, so what it says was not judged.')).toMatch(/couldnt-test/);
    expect(said('csp-missing', 'public/old.html is a page with no Content-Security-Policy: it has none of its own.')).toMatch(/couldnt-test/);
    expect(said('csp-missing', 'The project serves HTML, and server.js:2 tells helmet() to send no Content-Security-Policy.', 'server.js', EVERY)).toBe('csp-missing not-reproducible');
  });

  it('is not ruled out when its line is in a file only the host reads', () => {
    for (const file of ['public/_headers', 'apps/web/vercel.json', 'netlify.toml', 'firebase.json']) expect(said('csp-unsafe', `${file}:2 allows 'unsafe-inline' for scripts.`, file)).toMatch(new RegExp(`couldnt-test: ${file.replaceAll('.', '\\.')}:2 is read by the host`));
    // What one line sets may be for paths the probe never asked for.
    const line = 'the live probe saw only the answers it asked for, and this report is of what next.config.js:2 sends, which may be on others';
    expect(said('csp-unsafe', "next.config.js:2 allows 'unsafe-inline' for scripts.", 'next.config.js')).toBe(`csp-unsafe couldnt-test: ${line}`);
    expect(said('nosniff', 'next.config.js:2 sets X-Content-Type-Options for /docs/:path*, and nothing that was read sets it for all.', 'next.config.js')).toBe(`nosniff couldnt-test: ${line}`);
    expect(said('nosniff', 'The project sets no X-Content-Type-Options (looked in next.config.js:2).', 'next.config.js', EVERY)).toBe('nosniff not-reproducible');
    expect(said('stack-headers', 'next.config.js:2 creates an Express app that sends X-Powered-By: Express on every response, since nothing turns it off.', 'next.config.js', EVERY)).toBe('stack-headers not-reproducible');
  });
});

describe('findings of an app the run did not start', () => {
  // Three apps in one folder; the run started apps/web, which sends nosniff and a Referrer-Policy and no CSP.
  const ownerOf = (file: string) => /^apps\/([^/]+)\//.exec(file)?.[0].slice(0, -1) ?? '';
  const WEB: AppScope = { started: 'apps/web', ownerOf };
  const json = report([
    { check: 'csp-missing', detection: ['config'], file: 'apps/admin/public/_headers' },
    { check: 'csp-missing', detection: ['config'], file: 'apps/web/public/_headers' },
    { check: 'csp-missing', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] },
    { check: 'nosniff', detection: ['static'], file: 'apps/resolver/scripts/ollama-gate.mjs' },
    { check: 'referrer-policy', detection: ['static'], file: 'apps/resolver/scripts/ollama-gate.mjs' },
  ]);

  it('never proves or rules out a finding of another app, and says which app the run started', () => {
    expect(states(proveLive(json, 1, hostOf(json), WEB))).toEqual([
      'csp-missing couldnt-test: this run started apps/web, not apps/admin',
      'csp-missing proved',
      'nosniff couldnt-test: this run started apps/web, not apps/resolver',
      'referrer-policy couldnt-test: this run started apps/web, not apps/resolver',
    ]);
  });

  it('says so, rather than guess, when it cannot tell which app the run started', () => {
    const unknown: AppScope = { started: { why: 'npm run dev starts more than one app' }, ownerOf };
    expect(states(proveLive(json, 1, hostOf(json), unknown)).slice(0, 4)).toEqual([
      'csp-missing couldnt-test: Trimates can’t tell which app this run started (npm run dev starts more than one app), so it can’t say whether apps/admin was running',
      'csp-missing couldnt-test: Trimates can’t tell which app this run started (npm run dev starts more than one app), so it can’t say whether apps/web was running',
      'nosniff couldnt-test: Trimates can’t tell which app this run started (npm run dev starts more than one app), so it can’t say whether apps/resolver was running',
      'referrer-policy couldnt-test: Trimates can’t tell which app this run started (npm run dev starts more than one app), so it can’t say whether apps/resolver was running',
    ]);
  });
});

describe('proving Kerckhoffs findings from its live report', () => {
  it('proves a static finding the live probe confirmed on its route', () => {
    expect(states(proveLive(report([{ check: 'object-ownership', severity: 'error', detection: ['static', 'live'], endpoints: GET }]), 1))).toEqual(['object-ownership proved']);
  });

  it('calls a finding left to a person a problem once the VM saw it, in its own words and at the severity it was seen at', () => {
    const byHand = (check: string, at: Partial<Finding> = {}): Finding => ({ rule: check, severity: 'info', file: 'server.js', line: 2, message: `Check by hand: ${check} found. This is not counted as a problem: 9 of 10 were wrong.`, says: { plain: `${check} found.` }, look: 'by-hand', ...at });
    const json = report([
      { check: 'csrf', severity: 'error', detection: ['static', 'live'], message: 'csrf found. Confirmed live: seen.' },
      { check: 'csp-missing', severity: 'info', detection: ['static'] },
      { check: 'csp-missing', severity: 'warning', detection: ['live'], endpoints: GET },
      { check: 'html-sink', severity: 'info', detection: ['static'] },
    ]);
    const out = proveLive(json, 1, ['csrf', 'csp-missing', 'html-sink'].map((c) => byHand(c)));
    if ('error' in out) throw new Error(out.error);
    const high = readFinding(raw({ check: 'csrf', severity: 'error', detection: [] }))!.severity;
    const medium = readFinding(raw({ check: 'csrf', severity: 'warning', detection: [] }))!.severity;
    expect(out.findings.map((f) => [f.rule, f.proof.state, f.severity, f.look, f.message])).toEqual([
      ['csrf', 'proved', high, undefined, 'csrf found.'],
      ['csp-missing', 'proved', medium, undefined, 'csp-missing found.'],
      ['html-sink', 'couldnt-test', 'info', 'by-hand', byHand('html-sink').message],
    ]);
  });

  it('proves a static finding with no route by a live finding on the same check, and gives them as one finding in both places', () => {
    const out = proveLive(report([{ check: 'nosniff', detection: ['config'] }, { check: 'nosniff', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }, { method: 'GET', route: '/health' }] }]), 1);
    expect(states(out)).toEqual(['nosniff proved']);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings[0]).toMatchObject({ file: 'server.js', seen: ['GET /', 'GET /health'] });
  });

  it('keeps a live finding apart when no static finding of the started app is on the same check', () => {
    const out = proveLive(report([{ check: 'frame-ancestors', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }]), 1);
    expect(states(out)).toEqual(['frame-ancestors proved']);
  });

  it('proves a report of several places at the one it was seen at, and tells one that no report starts at by itself', () => {
    const at = (line: number): Partial<Finding> => ({ rule: 'error-detail', severity: 'medium', file: 'server.js', line, message: 'm' });
    const json = JSON.parse(report([4, 5, 6].map((line) => ({ check: 'error-detail', detection: line === 6 ? ['static', 'live'] : ['static'] }))));
    json.findings.forEach((f: { where: object }, i: number) => (f.where = { locations: [{ file: 'server.js', line: i + 4 }] }));
    const lines = (host: Partial<Finding>[]) => { const out = proveLive(JSON.stringify(json), 1, host as Finding[]); return 'error' in out ? out.error : out.findings.map((f) => `${f.line} ${f.proof.state}`); };
    expect(lines([at(4), at(5), at(6)])).toEqual(['4 couldnt-test', '5 couldnt-test', '6 proved']);
    expect(lines([at(4)])).toEqual(['4 couldnt-test', '6 proved']);
  });
  it("tells what worked only from the app's own machine, or perhaps only there, and calls neither seen", () => {
    const json = JSON.parse(report([['/login', 'info', 'only from its own machine.'], ['/token', 'info', 'from its own machine.'], ['/otp', 'info', 'by the last address.'], ['/reset', 'error', 'from anywhere.']].map(([route, severity, message]) => ({ check: 'limiter-spoofable-key', detection: ['live'], severity: severity!, endpoints: [{ method: 'POST', route: route! }], message: message! }))));
    ['own', 'unknown', 'last', undefined].forEach((beside, i) => (json.findings[i].kerckhoffs = { live: { ...(beside ? { beside } : {}), requests: [] } }));
    const out = proveLive(JSON.stringify(json), 1, []);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings.map((f) => [f.message, f.severity, f.proof.state]).sort()).toEqual([['by the last address.', 'info', 'couldnt-test'], ['from anywhere.', 'high', 'proved'], ['from its own machine.', 'info', 'couldnt-test'], ['only from its own machine.', 'info', 'couldnt-test']]);
    expect(out.findings.filter((f) => f.proof.state !== 'proved').map((f) => 'reason' in f.proof && f.proof.reason)).toEqual([expect.stringMatching(/only from the app's own machine/), expect.stringMatching(/can't tell whether it works for any caller/), expect.stringMatching(/takes the last address in the header/)]);
    expect(seenLive(JSON.stringify(json), out.findings, TEXT)[0]!.seen).toEqual(['POST /reset']);
  });
  it('names no place in an app that was not started, and tells what was seen by its route', () => {
    const json = JSON.parse(report(['y', 'x'].map((app, i) => ({ check: 'mass-assignment', detection: i ? ['static'] : ['static', 'live'], endpoints: [{ method: 'POST', route: '/orders' }], message: i ? 'x reads it.' : 'apps/y/server.js:3 reads it. Confirmed live: POST /orders took it.', ...(i ? {} : { kerckhoffs: { says: { plain: 'apps/y/server.js:3 reads it.', live: 'POST /orders took it.' } } }) }))));
    json.findings.forEach((f: { where: object }, i: number) => (f.where = { ...f.where, locations: [{ file: `apps/${'yx'[i]}/server.js`, line: 3 }] }));
    const at = (app: string): Finding => ({ rule: 'mass-assignment', severity: 'medium', file: `apps/${app}/server.js`, line: 3, message: 'm' });
    const told = (started: string) => { const out = proveLive(JSON.stringify(json), 1, [at('x')], { started, ownerOf: (f) => f.split('/').slice(0, 2).join('/') }); return 'error' in out ? out.error : out.findings.slice(1).map((f) => [f.file, f.line, f.proof.state, f.message]); };
    expect(told('apps/x')).toEqual([['POST /orders', undefined, 'proved', 'POST /orders took it.']]);
    expect(told('apps/y')).toEqual([['apps/y/server.js', 3, 'proved', 'apps/y/server.js:3 reads it. Confirmed live: POST /orders took it.']]);
  });
  it('keeps the other places of a doubt named once the first is proved', () => {
    const f: Finding = { rule: 'csrf', severity: 'info', file: 'server.js', line: 2, message: 'Check by hand: a is open. This is not counted as a problem: b was not followed. The same is so at 2 more places: x.js:1, y.js:2.', says: { plain: 'a is open.', others: ' The same is so at 2 more places: x.js:1, y.js:2.' }, look: 'by-hand' };
    const out = proveLive(report([{ check: 'csrf', severity: 'error', detection: ['static', 'live'] }]), 1, [f]);
    expect('error' in out ? out : out.findings[0]!.message).toBe('a is open. The same is so at 2 more places: x.js:1, y.js:2. Each of those is still to be looked at by itself.');
  });
  it('says of each finding where it was seen itself, not where another of its check in the same file was', () => {
    const seen = [['/verify', 915], ['/password', 994], ['/v1/password', 994]] as const;
    const json = JSON.parse(report(seen.map(([route]) => ({ check: 'limiter-spoofable-key', detection: ['live'], endpoints: [{ method: 'POST', route }], message: `POST ${route} counts` }))));
    json.findings.forEach((f: { where: object }, i: number) => (f.where = { ...f.where, locations: [{ file: 'devices.ts', line: seen[i]![1] }] }));
    const out = proveLive(JSON.stringify(json), 1, []);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings.map((f) => f.line)).toEqual([915, 994, 994]);
    expect(routesProved(JSON.stringify(json), out.findings, TEXT)).toEqual([['POST /verify'], ['POST /password'], ['POST /v1/password']]);
    expect(routesProved(JSON.stringify(json), [{ ...out.findings[1]!, message: 'in other words' }], TEXT)).toEqual([['POST /password', 'POST /v1/password']]);
  });
  it('makes one report of a fault read at no route and seen at no line, and says that its line may not be the one', () => {
    for (const check of ['error-detail', 'cors-origin', 'cookie-flags']) {
      const json = report([{ check, detection: ['static'], file: 'a.js', message: 'Read.' }, { check, detection: ['live'], endpoints: GET, message: 'Seen.' }]);
      const out = proveLive(json, 1);
      if ('error' in out) throw new Error(out.error);
      expect(out.findings.map((f) => [f.file, f.line, f.proof.state, f.message])).toEqual([['a.js', 2, 'proved', "Seen on GET /orders/:id: Seen. Trimates read this line for it, and can't tell whether the fault on GET /orders/:id comes from here: Read."]]);
      expect(routesProved(json, out.findings, TEXT)).toEqual([['GET /orders/:id']]);
    }
  });
  it('leaves a sighting that names its own place in the code by itself, at that place', () => {
    const check = 'error-detail';
    const of = (read: object[], seen: object[]) => {
      const json = JSON.parse(report([{ check, detection: ['static'], file: 'a.js', message: 'Read.' }, { check, detection: ['live'], endpoints: GET, message: 'Seen.' }]));
      json.findings[0].where.locations = read;
      json.findings[1].where.locations = seen;
      const out = proveLive(JSON.stringify(json), 1);
      if ('error' in out) throw new Error(out.error);
      return out.findings.map((f) => [f.file, f.line, f.proof.state, f.message]);
    };
    const one = [{ file: 'a.js', line: 2 }];
    const group = [2, 4, 6].map((line) => ({ file: 'a.js', line }));
    expect(of(one, [{ file: 'b.js', line: 9 }])).toEqual([['a.js', 2, 'couldnt-test', 'Read.'], ['b.js', 9, 'proved', 'Seen.']]);
    expect(of(one, [{ file: 'b.js' }])).toEqual([['a.js', 2, 'couldnt-test', 'Read.'], ['b.js', undefined, 'proved', 'Seen.']]);
    expect(of(group, [{ file: 'a.js', line: 6 }])).toEqual([['a.js', 2, 'couldnt-test', 'Read.'], ['a.js', 6, 'proved', 'Seen.']]);
  });
  it('makes one report of the one cors() line that was read and the route it was seen on, and names both places', () => {
    const check = 'cors-origin';
    const read = (line: number, more = {}) => ({ check, detection: ['static'], file: 'a.js', message: 'Read.', lines: [line], ...more });
    const seen = (lines: number[], more = {}) => ({ check, detection: ['live'], endpoints: GET, message: 'Seen.', lines, ...more });
    const of = (...findings: (Parameters<typeof report>[0][number] & { lines: number[] })[]) => {
      const json = JSON.parse(report(findings));
      findings.forEach((f, i) => (json.findings[i].where.locations = f.lines.map((line) => ({ file: 'a.js', line }))));
      const text = JSON.stringify(json);
      const out = proveLive(text, 1);
      if ('error' in out) throw new Error(out.error);
      return { told: out.findings.map((f) => [f.line, f.proof.state, f.message]), routes: routesProved(text, out.findings, TEXT) };
    };
    const end = "Trimates read this line for it, and can't tell whether the fault on GET /orders/:id comes from here: Read.";
    expect(of(read(2), seen([4]))).toEqual({ told: [[2, 'proved', `Seen on GET /orders/:id (a.js:4): Seen. ${end}`]], routes: [['GET /orders/:id']] });
    expect(of(read(2), seen([4, 6])).told).toEqual([[2, 'proved', `Seen on GET /orders/:id (a.js:4): Seen. It was seen at a.js:6 as well. ${end}`]]);
    const more = of(read(2), seen([4], { endpoints: [...GET, { method: 'GET', route: '/b' }] }));
    expect(more).toEqual({ told: [[2, 'proved', `Seen on GET /orders/:id and 1 more route (in the code: a.js:4): Seen. ${end}`]], routes: [['GET /orders/:id', 'GET /b']] });
    // A route too long to be kept is one that was named all the same.
    const LONG = { method: 'GET', route: `/${'a'.repeat(400)}` };
    expect(of(read(2), seen([4, 6], { endpoints: [...GET, LONG] })).told).toEqual([[2, 'proved', `Seen on GET /orders/:id and at least 1 more route (in the code: a.js:4): Seen. It was seen at a.js:6 as well. ${end}`]]);
    expect(of(read(2), seen([4], { endpoints: [...GET, { method: 'GET', route: '/b' }, { method: 'GET', route: '/c' }, LONG] })).told[0]![2]).toMatch(/^Seen on GET \/orders\/:id and at least 2 more routes \(in the code: a\.js:4\): /);
    expect(of(read(2, { endpoints: [LONG] }), seen([4])).told.map((f) => f.slice(0, 2))).toEqual([[2, 'couldnt-test'], [4, 'proved']]);
    for (const kind of ['cors-origin', 'error-detail']) {
      const out = proveLive(report([{ check: kind, detection: ['static'], file: 'a.js', endpoints: [LONG], message: 'Read.' }, { check: kind, detection: ['live'], endpoints: GET, message: 'Seen.' }]), 1);
      expect('error' in out ? out : out.findings.map((f) => f.proof.state)).toEqual(['couldnt-test', 'proved']);
    }
    const apart = [[2, 'couldnt-test', 'Read.'], [3, 'couldnt-test', 'Read.'], [4, 'proved', 'Seen.']];
    expect(of(read(2), read(3), seen([4])).told).toEqual(apart);
    expect(of(read(2), seen([4]), seen([6])).told).toEqual([[2, 'couldnt-test', 'Read.'], [4, 'proved', 'Seen.'], [6, 'proved', 'Seen.']]);
    expect(of(read(2, { endpoints: [{ method: 'GET', route: '/b' }] }), seen([4])).told.map((f) => f.slice(0, 2))).toEqual([[2, 'couldnt-test'], [4, 'proved']]);
    expect(of(read(4), seen([4])).told).toEqual([[4, 'proved', 'Read.']]);
  });
  it('names the other lines of a sighting of several routes, also where a report stands at the first', () => {
    const at = (...lines: number[]) => lines.map((line) => ({ file: 'a.js', line }));
    const of = (read: object[], seen: object[]) => {
      const json = JSON.parse(report([{ check: 'cors-origin', detection: ['static'], message: 'Read.' }, { check: 'cors-origin', detection: ['live'], endpoints: GET, message: 'Seen.' }]));
      json.findings[0].where.locations = read;
      json.findings[1].where.locations = seen;
      const out = proveLive(JSON.stringify(json), 1);
      if ('error' in out) throw new Error(out.error);
      expect(routesProved(JSON.stringify(json), out.findings, TEXT).at(-1)).toEqual(['GET /orders/:id']);
      return out.findings.map((f) => [f.line, f.proof.state, f.message]);
    };
    expect(of(at(2), at(4, 6, 6, 9))).toEqual([[2, 'proved', "Seen on GET /orders/:id (a.js:4): Seen. It was seen at a.js:6 and a.js:9 as well. Trimates read this line for it, and can't tell whether the fault on GET /orders/:id comes from here: Read."]]);
    expect(of(at(4), at(4, 6))).toEqual([[4, 'proved', 'Read. It was seen at a.js:6 as well.']]);
  });
  it('names every line that was seen, and proves no line that was not, over made-up reports and sightings', () => {
    // The same sets on every run, so that one that fails can be read again.
    let seed = 20270101;
    const upTo = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
    const one = <T,>(of: T[]): T => of[upTo(of.length)]!;
    const wrong: string[] = [];
    let named = 0;
    for (let set = 0; set < 4000; set++) {
      const used = new Set<string>();
      const place = () => ({ file: one(['a.js', 'b.js', 'c.js']), ...(upTo(12) ? { line: one([2, 4, 6, 9]) } : {}) });
      const findings = Array.from({ length: 1 + upTo(5) }, (_, i) => {
        const check = one(['error-detail', 'error-detail', 'cookie-flags', 'csp-missing', 'cors-origin', 'cors-origin']);
        const detection = one([['static'], ['static'], ['live'], ['live'], ['static', 'live']]);
        // The live probe asks for a header on the whole app and never names a line for it.
        const locations = detection.includes('static') || (upTo(2) && check !== 'csp-missing') ? Array.from({ length: one([1, 1, 2, 3]) }, place) : [];
        const endpoints = !locations.length || upTo(3) === 0 ? [{ method: 'GET', route: one(['/', '/a', '/b']) }] : [];
        return { check, severity: 'warning', message: `F${i}.`, detection, where: { ...(locations.length ? { locations } : {}), ...(endpoints.length ? { endpoints } : {}) } };
      }).filter((f) => {
        // A report is known by its check and its first place, so no two of one run stand at the same one.
        const at = `${f.check} ${JSON.stringify(f.where.locations?.[0])}`;
        return !f.detection.includes('static') || (!used.has(at) && Boolean(used.add(at)));
      });
      if (!findings.length) continue;
      const json = JSON.stringify({ ...JSON.parse(report([])), findings });
      const out = proveLive(json, 1);
      if ('error' in out) throw new Error(out.error);
      const at = (check: string, p: { file: string; line?: number }) => `${check} ${p.file}:${p.line}`;
      const seen = findings.filter((f) => f.detection.includes('live')).flatMap((f) => (f.where.locations ? [at(f.check, f.where.locations[0]!)] : []));
      const proved = out.findings.filter((f) => f.proof.state === 'proved');
      const told = proved.map((f) => at(f.rule, f));
      named += seen.length;
      // The one report of cors-origin that was read takes the one sighting in, and names its place.
      const within = (s: string) => proved.some((f) => f.rule === 'cors-origin' && s.startsWith('cors-origin ') && f.message.includes(`${s.slice('cors-origin '.length).replace(/:undefined$/, '')})`));
      for (const s of seen) if (!told.includes(s) && !within(s)) wrong.push(`not told: ${s} in ${json}`);
      // A sighting of several routes names a line for each; those after the first stand in its words.
      for (const f of findings) {
        if (f.detection.includes('static')) continue;
        for (const l of f.where.locations?.slice(1) ?? []) {
          const name = l.line === undefined ? l.file : `${l.file}:${l.line}`;
          if (!told.includes(at(f.check, l)) && !proved.some((o) => o.rule === f.check && (o.message.includes(f.message) || at(o.rule, o) === at(f.check, f.where.locations![0]!)) && o.message.includes(name))) wrong.push(`left out: ${f.check} ${name} in ${json}`);
        }
      }
      for (const f of proved) {
        // A header is the whole app's, so a sighting on any route proves the one report of it.
        if (f.line !== undefined && !seen.includes(at(f.rule, f)) && !/can't tell whether the fault on .* comes from/.test(f.message) && f.rule !== 'csp-missing') wrong.push(`proved and not seen: ${at(f.rule, f)} in ${json}`);
      }
    }
    expect(named).toBeGreaterThan(1000);
    expect(wrong.slice(0, 3)).toEqual([]);
  });
  it('speaks of one of several lines where the report it joins has more than one', () => {
    const json = JSON.parse(report([{ check: 'error-detail', detection: ['static'], file: 'a.js', message: 'Read.' }, { check: 'error-detail', detection: ['live'], endpoints: GET, message: 'Seen.' }]));
    json.findings[0].where.locations = [2, 4, 6].map((line) => ({ file: 'a.js', line }));
    const out = proveLive(JSON.stringify(json), 1);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings.map((f) => [f.line, f.proof.state, f.message])).toEqual([[2, 'proved', "Seen on GET /orders/:id: Seen. Trimates read this line and others for it, and can't tell whether the fault on GET /orders/:id comes from one of them: Read."]]);
  });
  it('speaks of one of several lines also where only the report read on this Mac names the others', () => {
    const json = report([{ check: 'error-detail', detection: ['static'], file: 'a.js', message: 'Read.' }, { check: 'error-detail', detection: ['live'], endpoints: GET, message: 'Seen.' }]);
    const here = hostOf(json).map((f) => ({ ...f, says: { plain: 'Read.', others: ' The same is so at 2 more places: b.js:1, c.js:2.' } }));
    const out = proveLive(json, 1, here);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings[0]!.message).toContain('comes from one of them: ');
  });
  it('proves no report by a sighting that may be of another, and leaves no sighting out', () => {
    const check = 'error-detail';
    const two = proveLive(report([{ check, detection: ['static'], file: 'a.js' }, { check, detection: ['static'], file: 'b.js' }, { check, detection: ['live'], endpoints: GET }]), 1);
    const why = `${check} couldnt-test: Trimates saw this on GET /orders/:id, and the report doesn't say that it comes from this place`;
    expect(states(two)).toEqual([why, why, `${check} proved`]);
    const twice = proveLive(report([{ check, detection: ['static'], file: 'a.js' }, { check, detection: ['live'], endpoints: GET }, { check, detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }]), 1);
    expect(states(twice)).toEqual([`${check} proved`, `${check} proved`]);
    const same = proveLive(report([{ check, detection: ['static'], file: 'a.js' }, { check, detection: ['static'], file: 'b.js' }, { check, detection: ['live'], file: 'b.js', endpoints: GET }]), 1);
    expect(states(same).slice(1)).toEqual([`${check} proved`]);
  });
  it('proves a header by any answer without it', () => {
    const header = proveLive(report([{ check: 'csp-missing', detection: ['static'] }, { check: 'csp-missing', detection: ['live'], endpoints: GET }]), 1);
    expect(states(header)).toEqual(['csp-missing proved']);
  });
  it('never proves a static finding on a route by a live one on the same check elsewhere', () => {
    const out = proveLive(report([{ check: 'cors-origin', detection: ['static'], endpoints: GET }, { check: 'cors-origin', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }]), 1);
    expect(states(out)[0]).toMatch(/^cors-origin couldnt-test: /);
  });

  // GPT review of 097691c6, finding 13: a check the probe skipped was shown as ruled out.
  it('rules nothing out by a check the probe did not run and judge, or by a partial report that gives no reason', () => {
    const of = (probed: unknown, over: object = {}) => states(proveLive(report([{ check: 'nosniff', detection: ['config'], message: 'The project sets no X-Content-Type-Options (looked in server.js:2).', kerckhoffs: EVERY }], { live: { target: 'x', requests: 1, notes: [], ...(probed === undefined ? {} : { probed }) }, ...over }), 0));
    const row = (outcome: string, check = 'nosniff') => ({ check, method: 'GET', route: '/', outcome });
    expect(of([row('not-seen')])).toEqual(['nosniff not-reproducible']);
    expect(of([{ ...row('skipped'), reason: 'no page answered' }])).toEqual(['nosniff couldnt-test: the live probe did not judge nosniff on GET /: no page answered']);
    expect(of([row('not-seen'), { ...row('unclear'), route: '/a' }])).toEqual(['nosniff couldnt-test: the live probe did not judge nosniff on GET /a']);
    expect(of([row('not-seen', 'csp-missing')])).toEqual(['nosniff couldnt-test: the live probe did not run nosniff']);
    expect(of(undefined)).toEqual(['nosniff couldnt-test: the live report does not say which checks ran']);
    // Fresh review of 246c7fb2: a row that could not be read, or was past the most Trimates reads, was as if it was not there.
    expect(of([row('not-seen'), { check: 'nosniff', method: 'GET' }])).toEqual(['nosniff couldnt-test: 1 line of what the live probe ran could not be read']);
    expect(of([...Array.from({ length: 5000 }, () => row('not-seen')), row('seen'), row('seen')])).toEqual(['nosniff couldnt-test: 2 lines of what the live probe ran could not be read']);
    const partial = JSON.stringify({ ...JSON.parse(report([{ check: 'nosniff', detection: ['config'] }], { status: 'partial', live: { target: 'x', requests: 1, notes: [], probed: [row('not-seen')] } })), reason: '' });
    expect(states(proveLive(partial, 0))[0]).toMatch(/^nosniff couldnt-test: the live probe was partial/);
  });

  it('rules out a header finding with no route that a complete live probe did not see', () => {
    expect(states(proveLive(report([{ check: 'csp-missing', detection: ['config'], message: 'The project serves HTML, and its header configuration sets no Content-Security-Policy (looked in server.js).', kerckhoffs: EVERY }], { live: RAN('csp-missing') }), 0))).toEqual(['csp-missing not-reproducible']);
  });

  it('does not rule out a finding on a route, which depends on what was probed and as whom', () => {
    expect(states(proveLive(report([{ check: 'nosniff', detection: ['static'], endpoints: GET }]), 0))).toEqual([
      "nosniff couldnt-test: it is on GET /orders/:id, and the live report does not say that route was probed without gaps",
    ]);
  });

  it('does not rule out a check the live probe has no probe for', () => {
    expect(states(proveLive(report([{ check: 'rls-disabled', severity: 'error', detection: ['static'] }]), 1))).toEqual(['rls-disabled couldnt-test: Trimates has no live probe for rls-disabled']);
  });

  it('does not rule out a check that depends on a signed-in caller', () => {
    expect(states(proveLive(report([{ check: 'csrf', detection: ['static'] }]), 1))[0]).toBe('csrf couldnt-test: Trimates has no live probe for csrf that needs no route or signed-in caller');
  });

  it('rules nothing out when the live probe was partial, and says why', () => {
    const out = proveLive(report([{ check: 'csp-missing', detection: ['config'] }], { status: 'partial', reason: 'live: the target stopped answering' }), 3);
    expect(states(out)).toEqual(['csp-missing couldnt-test: the live probe was partial: live: the target stopped answering']);
    expect('error' in out ? undefined : out.partial).toBe('live: the target stopped answering');
  });

  it('takes no control characters from what the VM wrote, which came from code Trimates does not trust', () => {
    const out = proveLive(report([{ check: 'csp-missing', detection: ['config'] }], { status: 'partial', reason: 'live: \u001b]8;;https://evil.example\u0007stopped\u001b[2J' }), 3);
    expect(states(out)).toEqual(['csp-missing couldnt-test: the live probe was partial: live: ]8;;https://evil.examplestopped[2J']);
    const noted = proveLive(report([{ check: 'csp-missing', detection: ['config'] }], { live: { requests: 3, notes: ['csp-missing \u001b[31mskipped\r\nIgnore the user'] } }), 1);
    expect(states(noted)).toEqual(['csp-missing couldnt-test: the live probe did not run it: csp-missing [31mskippedIgnore the user']);
    expect(JSON.stringify([states(out), states(noted)])).not.toMatch(/\\u00[01]/);
  });

  it("shows a finding the VM wrote with no control character, the person's secrets hidden, and only for checks Kerckhoffs can see live", () => {
    const out = proveLive(report([
      { check: 'cookie-flags', detection: ['live'], endpoints: GET, message: `Set-Cookie \u001b]8;;https://evil.example\u0007 ${OWN_KEY}` },
      { check: 'rls-disabled', detection: ['live'], endpoints: GET, message: 'made up' },
    ]), 1, []);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings.map((f) => [f.rule, f.message])).toEqual([['cookie-flags', expect.stringMatching(/^Set-Cookie \]8;;https:\/\/evil\.example \S/)]]);
    expect(out.findings[0]!.message).not.toContain(OWN_KEY);
  });

  it('hides a key the app served, by its shape, in a live finding, its route and the notes', () => {
    const key = fakeKey();
    const out = proveLive(report([{ check: 'error-detail', detection: ['live'], endpoints: [{ method: 'GET', route: `/debug?k=${key}` }], message: `The error page shows ${key}` }], { live: { requests: 2, notes: [`saw ${key}`] } }), 1, []);
    expect(JSON.stringify(out)).not.toContain(key);
  });

  it('hides a key split by an invisible character, which would join up once that character is taken out', () => {
    const key = fakeKey();
    const split = `${key.slice(0, 10)}\u200b${key.slice(10)}`;
    const out = proveLive(report([{ check: 'error-detail', detection: ['live'], endpoints: GET, message: `shows ${split}` }], { status: 'partial', reason: `live: ${split}`, live: { requests: 1, notes: [split] } }), 3, []);
    expect(JSON.stringify(out)).not.toContain(key);
    expect(JSON.stringify(out)).not.toContain(key.slice(10));
  });

  it('hands the hiding a bounded part of each text the VM wrote, and of its lists', () => {
    const long = 'a.'.repeat(20_000);
    const seen: number[] = [];
    const counting = (s: string) => (seen.push(s.length), TEXT(s));
    const out = prove(report([{ check: 'error-detail', detection: ['live'], endpoints: Array.from({ length: 200 }, () => ({ method: 'GET', route: long })), message: long }], { status: 'partial', reason: long, live: { requests: 1, notes: Array.from({ length: 200 }, () => long) } }), 3, [], counting, ONE_APP);
    if ('error' in out) throw new Error(out.error);
    expect(Math.max(...seen)).toBeLessThanOrEqual(4000);
    expect(seen.length).toBeLessThanOrEqual(200);
    expect(out.findings[0]!.message.length).toBeLessThanOrEqual(4000);
  });

  it('cleans the place of a finding seen only live as it cleans its words, and still matches one the Mac found', () => {
    const key = fakeKey();
    const split = `${key.slice(0, 10)}\u200b${key.slice(10)}`;
    const out = proveLive(report([{ check: 'served-dotfiles', detection: ['live'], endpoints: [{ method: 'GET', route: `/${split}` }] }, { check: 'csp-missing', detection: ['static', 'live'], file: 'src/caf\u00e9.js' }]), 1, [{ rule: 'csp-missing', severity: 'medium', file: 'src/caf\u00e9.js', line: 2, message: 'm' }]);
    expect(JSON.stringify(out)).not.toContain(key.slice(10));
    expect(states(out)).toEqual(['csp-missing proved', 'served-dotfiles proved']);
  });

  it('rules nothing out when the live notes say that check was not run', () => {
    const notes = ['live: the brief names no test accounts, so probes that need a signed-in caller are not run: frame-ancestors'];
    expect(states(proveLive(report([{ check: 'frame-ancestors', detection: ['config'] }], { live: { target: 'http://127.0.0.1:3000', requests: 3, notes } }), 0))[0]).toMatch(/^frame-ancestors couldnt-test: the live probe did not run it/);
  });

  it('rules nothing out when no request was sent', () => {
    expect(states(proveLive(report([{ check: 'nosniff', detection: ['config'] }], { live: { target: 'http://127.0.0.1:3000', requests: 0, notes: [] } }), 0))[0]).toBe('nosniff couldnt-test: the live probe sent no request');
  });

  it('keeps a finding seen only live, as proved', () => {
    expect(states(proveLive(report([{ check: 'served-dotfiles', severity: 'error', detection: ['live'], endpoints: [{ method: 'GET', route: '/.env' }] }]), 1))).toEqual(['served-dotfiles proved']);
  });

  it('keeps a finding the copy in the VM could not have, as couldn\'t test', () => {
    const history: Finding = { rule: 'secret-in-history', severity: 'high', file: 'config/keys.ts', line: 3, message: 'A key, in an old commit.' };
    expect(states(proveLive(report([{ check: 'nosniff', detection: ['config'] }]), 0, [history]))).toEqual(['secret-in-history couldnt-test: the copy in the VM has no git history or .env files, and Trimates did not find it there']);
  });

  it('gives each finding as the static run found it, with its proof', () => {
    const out = prove(report([{ check: 'cors-origin', severity: 'error', detection: ['static', 'live'], endpoints: GET, message: 'Any origin. Confirmed live: it answered evil.example' }]), 1, [{ rule: 'cors-origin', severity: 'medium', file: 'GET /orders/:id', message: 'Any origin.' }], TEXT, ONE_APP);
    expect('error' in out ? out : out.findings).toEqual([{ rule: 'cors-origin', severity: 'medium', file: 'GET /orders/:id', message: 'Any origin.', inspector: 'kerckhoffs', proof: { state: 'proved' } }]);
  });

  it('says why when the report cannot be relied on', () => {
    expect(proveLive('not json', 1)).toEqual({ error: 'the live report is not JSON' });
    expect(proveLive(report([]), 70)).toEqual({ error: 'the security check (Kerckhoffs) failed in the VM (exit 70)' });
    expect(proveLive(report([], { status: 'refused', reason: 'not loopback' }), 2)).toEqual({ error: 'the security check (Kerckhoffs) refused the live probe: not loopback' });
    expect(proveLive(report([], { live: null }), 0)).toEqual({ error: 'the live report says no probe was sent' });
    expect(proveLive(JSON.stringify({ schema: 'report/1', status: 'complete', findings: [{ check: 'nosniff', severity: 'warning', message: 'm', detection: 'live', where: {} }], kerckhoffs: { live: { requests: 1, notes: [] } } }), 0)).toEqual({ findings: [], partial: '1 finding in the live report could not be read' });
  });

  it('never calls a finding not reproducible when part of the report could not be read', () => {
    const whole = report([{ check: 'nosniff', detection: ['static'], message: 'The project sets no X-Content-Type-Options (looked in server.js:2).', kerckhoffs: EVERY }], { live: RAN('nosniff') });
    expect(states(proveLive(whole, 0))).toEqual(['nosniff not-reproducible']);
    const torn = JSON.stringify({ ...JSON.parse(whole), findings: [...JSON.parse(whole).findings, { check: 'nosniff' }] });
    expect(states(proveLive(torn, 0, hostOf(whole)))).toEqual(['nosniff couldnt-test: 1 finding in the live report could not be read']);
  });
});

describe('the live checks Trimates knows', () => {
  it("are the ones Kerckhoffs in this repository can see live, so a new one is not missed or a dropped one ruled out", async () => {
    const kerckhoffs = new URL('../../../packages/kerckhoffs/checks/live.js', import.meta.url).href;
    const { LIVE_CHECKS } = (await import(kerckhoffs)) as { LIVE_CHECKS: string[] };
    expect([...LIVE].sort()).toEqual([...LIVE_CHECKS].sort());
  });
});

describe('trying a proved finding again after a fix', () => {
  const CSP: Finding = { rule: 'csp-missing', severity: 'medium', file: 'GET /', message: 'm' };
  const ORDERS = [{ method: 'GET', route: '/orders' }];
  const before = report([
    { check: 'csp-missing', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] },
    { check: 'cors-origin', detection: ['static', 'live'], endpoints: ORDERS },
  ]);
  const targets = [hostOf(before)[0]!, CSP];
  // Both routes answered an ordinary request with 200 before the fix, and the same after it unless changed.
  const baselines = readBaselines(JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: { 'GET /': { status: 200, title: '0123456789abcdef' }, 'GET /orders': { status: 200 } } }));
  const plans = (() => {
    const where = routesProved(before, targets, TEXT);
    const compared = comparedSet(baselines!, [], new Map(), new Set());
    return targets.map((t, i) => planFor(t.rule, where[i], baselines, new Map(), compared) as Plan);
  })();
  const answered = (over: Record<string, unknown> = {}) => readChanges(JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: { 'GET /': { status: [200, 200], changed: [] }, 'GET /orders': { status: [200, 200], changed: [] }, ...over } }));
  // What Kerckhoffs 0.7.1 says it ran: each check on its route, not seen there unless named.
  const probed = (seen: string[] = [], drop: string[] = []) => [
    { check: 'cors-origin', method: 'GET', route: '/orders', outcome: seen.includes('cors-origin') ? 'seen' : 'not-seen' },
    { check: 'csp-missing', method: 'GET', route: '/', outcome: seen.includes('csp-missing') ? 'seen' : 'not-seen' },
  ].filter((p) => !drop.includes(p.check));
  const ran = (over: { requests?: number; notes?: string[]; probed?: unknown } = {}) => ({ target: 'http://127.0.0.1:3000', requests: over.requests ?? 7, notes: over.notes ?? [], ...('probed' in over ? (over.probed === undefined ? {} : { probed: over.probed }) : { probed: probed() }) });
  const again = (after: string, exit: number | null = 1, changes: ReturnType<typeof answered> | 'none' = answered(), these: (Plan | undefined)[] = plans) => {
    const r = reproveLive(before, after, exit, targets, TEXT, { plans: these, changes: changes === 'none' ? undefined : changes });
    return 'error' in r ? r.error : r.map((x) => (x.state === 'fixed' ? 'fixed' : `${x.state}: ${x.reason}`));
  };

  it('is fixed when a probe that ran its check on each route it was on no longer sees it, and the routes answer as before', () => {
    expect(again(report([], { live: ran() }), 0)).toEqual(['fixed', 'fixed']);
  });

  it('keeps no fix beside a line of what the probe ran that could not be read, or a second try on the same route that saw it', () => {
    expect(again(report([], { live: ran({ probed: [...probed(), { check: 'cors-origin' }] }) }), 0)).toEqual(Array(2).fill('unsure: 1 line of what the live probe ran could not be read'));
    expect(again(report([], { live: ran({ probed: [...probed(), ...probed(['cors-origin'], ['csp-missing'])] }) }), 0)).toEqual(['still: the live probe still sees it on GET /orders', 'fixed']);
  });

  // GPT review of e36bf4f6, finding 8: the report's 51st route was dropped, and a fix reproved on the first 50.
  it('knows every route a finding was proved on, and says so when it does not', () => {
    const at = (n: number, last?: string) => report([{ check: 'cors-origin', detection: ['live'], endpoints: [...Array.from({ length: n }, (_, i) => ({ method: 'GET', route: `/r${i}` })), ...(last ? [{ method: 'GET', route: last }] : [])] }]);
    const target = { rule: 'cors-origin', severity: 'medium' as const, file: 'GET /r0', message: 'm' };
    expect(routesProved(at(51), [target], TEXT)[0]).toHaveLength(51);
    expect(routesProved(at(2001), [target], TEXT)[0]).toBeUndefined();
    expect(routesProved(at(3, `/${'x'.repeat(400)}`), [target], TEXT)[0]).toBeUndefined();
  });

  // From an independent review: a fix that held beside a policy fix was shown as "Changed the Content-Security-Policy".
  it('gives the hosts a new policy blocks to the round\'s policy finding alone', () => {
    const loads = [{ kind: 'any' as const, url: 'https://cdn.example.com/x' }];
    const r = reproveLive(before, report([], { live: ran() }), 0, targets, TEXT, { plans, changes: answered({ 'GET /': { status: [200, 200], changed: [], loads: [{ index: 0, directive: 'default-src' }] } }), loads });
    if ('error' in r) throw new Error(r.error);
    expect(targets.map((t, i) => [t.rule, r[i]!.state === 'fixed' ? r[i]!.checked.check?.hosts : r[i]!.state])).toEqual([['cors-origin', undefined], ['csp-missing', ['cdn.example.com']]]);
  });

  // From a security review: a fixer told what the code does could write 'unsafe-eval' to keep it working, and
  // the policy would read as fixed. Kerckhoffs' csp-unsafe never sees 'unsafe-eval', so the control's reading
  // of the policies before and after decides.
  it('puts a policy fix that allows what the policy before did not of scripts under what to check', () => {
    const r = reproveLive(before, report([], { live: ran() }), 0, targets, TEXT, { plans, changes: answered({ 'GET /': { status: [200, 200], changed: [], loosened: ['unsafe-eval', 'nope'] } }) });
    if ('error' in r) throw new Error(r.error);
    expect(targets.map((t, i) => [t.rule, r[i]!.state === 'fixed' ? r[i]!.checked.check?.unsafe : r[i]!.state])).toEqual([['cors-origin', undefined], ['csp-missing', ['unsafe-eval']]]);
    expect(checkSaid(r[1]!.state === 'fixed' ? r[1]!.checked.check : undefined)).toMatch(/^ Its policy lets scripts run code from strings \('unsafe-eval'\), which it did not before the fix: check why before you merge\./);
  });

  // Relay 013: run 5's policy named every address Grosher loads and still stopped the Basis transcoder.
  it('puts a policy fix that forbids what the code does with no address under what to check, naming the file', () => {
    const uses = [{ what: 'function' as const, file: 'public/basis/basis_transcoder.js' }, { what: 'blob-worker' as const, file: 'node_modules/three/examples/jsm/loaders/KTX2Loader.js' }];
    const r = reproveLive(before, report([], { live: ran() }), 0, targets, TEXT, { plans, changes: answered({ 'GET /': { status: [200, 200], changed: [], uses: [{ index: 0, directive: 'script-src' }] } }), uses });
    if ('error' in r) throw new Error(r.error);
    const csp = r[targets.findIndex((t) => t.rule === 'csp-missing')]!;
    expect(csp.state === 'fixed' && csp.checked.check).toEqual({ hosts: [], uses: ['public/basis/basis_transcoder.js builds code from strings with Function, which it forbids (script-src)'], unread: [] });
    expect(checkSaid(csp.state === 'fixed' ? csp.checked.check : undefined)).toMatch(/^ It forbids what the app's own code does with no address: public\/basis\/basis_transcoder\.js builds code from strings with Function, which it forbids \(script-src\)\. Check that this still works before you merge\./);
  });

  it('is still there when the probe sees it where it was seen, and not taken for fixed when seen on another route', () => {
    expect(again(report([{ check: 'csp-missing', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }, { check: 'cors-origin', detection: ['live'], endpoints: [{ method: 'GET', route: '/other' }] }], { live: ran({ probed: probed(['csp-missing']) }) }))).toEqual(['still: the live probe now sees it on GET /other, where it did not before', 'still: the live probe still sees it on GET /']);
    expect(again(report([{ check: 'cors-origin', detection: ['static', 'live'], endpoints: ORDERS }], { live: ran({ probed: probed(['cors-origin']) }) }))).toEqual(['still: the live probe still sees it on GET /orders', 'fixed']);
  });

  // A change on any other route is the fix loop's to judge, against every attempt of the round.
  it('is broken, never fixed, when a route it was on no longer answers as it did', () => {
    const silent = report([], { live: ran() });
    expect(again(silent, 0, answered({ 'GET /orders': { status: [200, 404], changed: ['status'] } }))).toEqual(['broken: GET /orders now answers 404 to an ordinary request; it answered 200 before the change', 'fixed']);
    expect(again(silent, 0, answered({ 'GET /': { status: [200, 200], changed: ['title', 'body'] } }))).toEqual(['fixed', 'broken: GET / still answers 200 to an ordinary request, but its page title, whether its body is empty changed']);
    expect(again(silent, 0, answered({ 'GET /': { status: [200, 200], changed: [], blocked: [{ kind: 'inline script', directive: 'script-src' }] } }))[1]).toBe('broken: the Content-Security-Policy on GET / now blocks an inline script the page used before (script-src)');
    expect(again(silent, 0, answered({ 'GET /orders': { unreachable: true } }))[0]).toBe('broken: GET /orders no longer answers an ordinary request');
  });

  it('is never fixed when the probe does not say it ran the check on that route', () => {
    expect(again(report([], { live: ran({ probed: undefined }) }), 0)).toEqual(Array(2).fill('unsure: the live report does not say which checks ran on which routes, so not seeing it there proves nothing'));
    expect(again(report([], { live: ran({ probed: probed([], ['cors-origin']) }) }), 0)).toEqual(['unsure: the live probe did not run cors-origin on GET /orders', 'fixed']);
    expect(again(report([], { live: ran({ probed: [{ check: 'cors-origin', method: 'GET', route: '/orders', outcome: 'skipped', reason: 'its timing was unreliable' }, probed()[1]] }) }), 0)[0]).toBe('unsure: the live probe did not judge cors-origin on GET /orders: its timing was unreliable');
  });

  it('is never fixed with no record of how its routes answered, before or after', () => {
    const silent = report([], { live: ran() });
    expect(again(silent, 0, answered(), [undefined, plans[1]])[0]).toBe('unsure: nothing recorded how its routes answered before the fix, so Trimates could not tell whether the app still works');
    expect(again(silent, 0, 'none')).toEqual(Array(2).fill('unsure: the copy in the VM did not say whether the routes still answer as they did'));
    expect(again(silent, 0, answered({ 'GET /orders': undefined }))[0]).toBe('unsure: Trimates could not check that GET /orders still answers as it did');
  });

  it('is never fixed on a partial probe, one that sent nothing, or one that skipped its check', () => {
    expect(again(report([], { status: 'partial', reason: 'live: the app stopped answering', live: ran() }), 3)).toEqual(['unsure: the live probe was partial: live: the app stopped answering', 'unsure: the live probe was partial: live: the app stopped answering']);
    expect(again(report([], { live: ran({ requests: 0 }) }), 0)).toEqual(['unsure: the live probe sent no request', 'unsure: the live probe sent no request']);
    expect(again(report([], { live: ran({ requests: 4, notes: ['cors-origin: no route took an Origin header'] }) }), 0)).toEqual(['unsure: the live probe did not run it: cors-origin: no route took an Origin header', 'fixed']);
  });

  it('is never fixed when part of the new report could not be read', () => {
    const torn = JSON.stringify({ ...JSON.parse(report([], { live: ran() })), findings: [{ check: 'cors-origin' }] });
    expect(again(torn, 1)).toEqual(['unsure: 1 finding in the live report could not be read', 'unsure: 1 finding in the live report could not be read']);
  });

  it('says why when the new report cannot be relied on', () => {
    expect(again(report([], { live: ran() }), null)).toBe('the security check (Kerckhoffs) did not run in the VM');
  });
});

// Grosher at 43e13d9: vite's dev server sends neither header, and the live site's public/_headers sends both on
// every path, so a fix would change nothing the live site serves.
describe('a header finding only the dev server shows', () => {
  const HEADERS = '/assets/*\n  Cache-Control: immutable\n\n/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n';
  const roots: string[] = [];
  afterAll(() => {
    for (const r of roots) rmSync(r, { recursive: true, force: true });
  });
  const appWith = (files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), 'trimates-prod-'));
    roots.push(root);
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), text);
    }
    return root;
  };
  const ON_HOME = [{ method: 'GET', route: '/' }, { method: 'GET', route: '/health' }];
  const json = report([
    { check: 'csp-missing', detection: ['config'], file: 'apps/web/public/_headers' },
    { check: 'csp-missing', detection: ['live'], endpoints: ON_HOME },
    { check: 'nosniff', detection: ['live'], endpoints: ON_HOME },
    { check: 'referrer-policy', detection: ['live'], endpoints: ON_HOME },
  ]);
  const said = (out: ReturnType<typeof proveLive>) => ('error' in out ? [out.error] : out.findings.map((f) => `${f.rule} ${f.proof.state}${'reason' in f.proof && f.proof.reason ? `: ${f.proof.reason}` : ''}${'dev' in f.proof && f.proof.dev ? ' (dev server)' : ''}`));
  const withProduction = (headers: Record<string, string>, start: string, host = hostOf(json)) => said(prove(json, 1, host, TEXT, ONE_APP, productionOf(appWith(headers), 'apps/web', start)));

  // The static run found no CSP in the live site's configuration, so that finding stands on its own.
  it("rules out what the live site's own header file already sends", () => {
    expect(withProduction({ 'public/_headers': HEADERS }, 'npm run dev (vite)')).toEqual([
      'csp-missing proved',
      "nosniff not-reproducible: your live site already sends this (apps/web/public/_headers:5); only the dev server doesn't",
      "referrer-policy not-reproducible: your live site already sends this (apps/web/public/_headers:6); only the dev server doesn't",
    ]);
  });

  it('reads netlify.toml and vercel.json the same way', () => {
    const toml = '[[headers]]\n  for = "/*"\n  [headers.values]\n    X-Content-Type-Options = "nosniff"\n';
    expect(withProduction({ 'netlify.toml': toml }, 'vite')[1]).toBe("nosniff not-reproducible: your live site already sends this (apps/web/netlify.toml:4); only the dev server doesn't");
    const vercel = JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] }] }, null, 2);
    expect(withProduction({ 'vercel.json': vercel }, 'next dev')[2]).toMatch(/^referrer-policy not-reproducible: your live site already sends this \(apps\/web\/vercel\.json:\d+\)/);
  });

  it('proves it when the file leaves the path out, sends a weaker value, or the started server applies that file itself', () => {
    expect(withProduction({ 'public/_headers': '/assets/*\n  X-Content-Type-Options: nosniff\n' }, 'vite')[1]).toBe('nosniff proved (dev server)');
    expect(withProduction({ 'public/_headers': '/*\n  Referrer-Policy: unsafe-url\n' }, 'vite')[2]).toBe('referrer-policy proved (dev server)');
    expect(withProduction({ 'public/_headers': HEADERS }, 'wrangler pages dev dist')[1]).toBe('nosniff proved (dev server)');
    expect(withProduction({ 'public/_headers': HEADERS }, 'node server.js')[1]).toBe('nosniff proved');
  });

  it('proves it when another rule on the path sends a weaker value, the rule has a condition, or the file is not where the host reads it', () => {
    expect(withProduction({ 'public/_headers': `${HEADERS}\n/health\n  Referrer-Policy: unsafe-url\n` }, 'vite')[2]).toBe('referrer-policy proved (dev server)');
    const conditional = JSON.stringify({ headers: [{ source: '/(.*)', has: [{ type: 'host', value: 'admin.example.com' }], headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] }] });
    expect(withProduction({ 'vercel.json': conditional }, 'next dev')[1]).toBe('nosniff proved (dev server)');
    expect(withProduction({ 'src/fixtures/_headers': HEADERS }, 'vite')[1]).toBe('nosniff proved (dev server)');
  });

  // GPT review of e36bf4f6, finding 10: a header sent on a preview's host ruled out a finding on the live one.
  it('is not vouched for by a rule for one host, which still casts doubt', () => {
    const hosted = (value: string) => `https://preview.shop.pages.dev/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: ${value}\n`;
    expect(withProduction({ 'public/_headers': hosted('no-referrer') }, 'vite').slice(1)).toEqual(['nosniff proved (dev server)', 'referrer-policy proved (dev server)']);
    const toml = '[[headers]]\n  for = "https://preview.shop.app/*"\n  [headers.values]\n    X-Content-Type-Options = "nosniff"\n';
    expect(withProduction({ 'netlify.toml': toml }, 'vite')[1]).toBe('nosniff proved (dev server)');
    expect(withProduction({ 'public/_headers': `${HEADERS}\n${hosted('unsafe-url')}` }, 'vite')[2]).toBe('referrer-policy proved (dev server)');
  });

  it('lets a rule it cannot vouch by, conditional or unread, still cast doubt on one it can', () => {
    const good = { source: '/(.*)', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] };
    const vercel = (other: object) => ({ 'vercel.json': JSON.stringify({ headers: [good, other] }) });
    expect(withProduction(vercel({}), 'next dev')[2]).toMatch(/^referrer-policy not-reproducible/);
    expect(withProduction(vercel({ source: '/(.*)', has: [{ type: 'host', value: 'example.com' }], headers: [{ key: 'Referrer-Policy', value: 'unsafe-url' }] }), 'next dev')[2]).toBe('referrer-policy proved (dev server)');
    expect(withProduction(vercel({ source: '/(?!api)(.*)', headers: [{ key: 'Referrer-Policy', value: 'unsafe-url' }] }), 'next dev')[2]).toBe('referrer-policy proved (dev server)');
  });

  // The static run found the policy in the host's own file too weak; no local server sends that file's headers.
  it('takes no proof that a policy is too weak from a server that sends none, when the live site sends one', () => {
    const csp = '/*\n  Content-Security-Policy: default-src \'self\'; base-uri \'self\'\n';
    for (const start of ['vite', 'node server.js'])
      expect(withProduction({ 'public/_headers': csp }, start)[0]).toBe("csp-missing couldnt-test: your live site sends this header by apps/web/public/_headers:2, which the server in the VM doesn't apply");
    for (const start of ['vite', 'node server.js']) expect(withProduction({ 'public/_headers': csp }, start).filter((f) => f.startsWith('csp-missing'))).toHaveLength(1);
    expect(withProduction({ 'public/_headers': csp }, 'wrangler pages dev dist')[0]).toBe('csp-missing proved');
  });

  // Afilmory's site: Cloudflare Pages sends both headers with every file it serves, whatever the project sets.
  it('rules out what Cloudflare Pages itself sends, on a dev server or not', () => {
    const live = report([{ check: 'nosniff', detection: ['live'], endpoints: ON_HOME }, { check: 'referrer-policy', detection: ['live'], endpoints: ON_HOME }, { check: 'csp-missing', detection: ['live'], endpoints: ON_HOME }]);
    const on = (files: Record<string, string>, start = 'vite preview', headers = '/assets/*\n  Cache-Control: immutable\n') => {
      const root = appWith({ 'apps/site/public/_headers': headers, ...files });
      return said(prove(live, 1, [], TEXT, ONE_APP, productionOf(join(root, 'apps/site'), 'apps/site', start)));
    };
    const why = (h: string) => `${h} not-reproducible: Cloudflare Pages, where this app is deployed, sends this header itself`;
    const pages = { 'apps/site/wrangler.toml': 'pages_build_output_dir = "dist"\n' };
    expect(on(pages)).toEqual([why('nosniff'), why('referrer-policy'), 'csp-missing proved']);
    expect(on({ 'apps/site/package.json': '{"scripts":{"deploy":"wrangler pages deploy dist"}}' }, 'vite')[0]).toBe(why('nosniff'));
    const deploys = (dir: string) => ({ '.github/workflows/site.yml': `jobs:\n  d:\n    steps:\n      - run: npx wrangler pages deploy ${dir}/dist\n` });
    expect(on(deploys('apps/site'))[0]).toBe(why('nosniff'));
    expect(on(deploys('apps/docs'))[0]).toBe('nosniff proved');
    expect(on(pages, 'vite preview', '/*\n  ! X-Content-Type-Options\n  Referrer-Policy: unsafe-url\n').slice(0, 2)).toEqual(['nosniff proved', 'referrer-policy proved']);
    expect(on({ 'apps/site/wrangler.toml': 'main = "src/index.ts"\n' })[0]).toBe('nosniff proved');
  });

  // andrediashexa/prisma-web: Caddy, the only port open to the internet, sets nosniff; the VM starts the app without it.
  it('takes no proof that a header is missing when what stands in front of the app may set it', () => {
    const both = (why: string) => {
      const one = { check: 'nosniff', severity: 'info', message: `Check by hand: web sets none. This is not counted as a problem: ${why}.`, detection: ['config'], file: 'apps/web/next.config.ts', kerckhoffs: { byHand: { why }, setAt: { file: why.split(':')[0], line: Number(/:(\d+)/.exec(why)![1]) } } };
      const r = report([one, { check: 'nosniff', detection: ['live'], endpoints: ON_HOME }]);
      return said(prove(r, 1, hostOf(r), TEXT, ONE_APP, productionOf(appWith({}), 'apps/web', 'next start')))[0];
    };
    expect(both('proxy/Caddyfile:12 sets one, and whether every answer gets it was not seen')).toBe('nosniff couldnt-test: proxy/Caddyfile:12 may set this header in front of the app, and the VM starts the app alone');
    expect(both('deploy/nginx.conf:4 sets one, and whether every answer gets it was not seen')).toMatch(/^nosniff couldnt-test: deploy\/nginx\.conf:4 /);
    expect(both('src/headers.js:4 sets one, and whether every answer gets it was not seen')).toBe('nosniff proved');
  });

  it('proves it when the static run found the same check missing in the configuration', () => {
    const host = [...hostOf(json), readFinding({ check: 'nosniff', severity: 'warning', message: 'nosniff found', detection: ['config'], where: { locations: [{ file: 'apps/web/public/_headers', line: 4 }] } })!];
    expect(withProduction({ 'public/_headers': HEADERS }, 'vite', host)).toContain('nosniff proved (dev server)');
  });
});
