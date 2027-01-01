import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { mergeLive, scan } from '../../../packages/kerckhoffs/bin/kerckhoffs.js';
import { parseKerckhoffs } from '../inspectors/kerckhoffs.js';
import { proveLive, seenLive } from './live-proof.js';
import { inCommit, joinSeen, placesOf } from './seen-places.js';

type F = { fingerprint?: string; check: string; severity: string; message: string; detection: string[]; where: { locations?: { file: string; line: number }[]; endpoints?: { method: string; route: string }[] }; kerckhoffs?: object };
const at = (line: number, file = 'server.js') => ({ file, line });
const get = (route: string) => ({ method: 'GET', route });
const read = (check: string, lines: number[], routes: string[] = [], severity = 'warning'): F => ({ check, severity, message: `read ${check}`, detection: ['static'], where: { locations: lines.map((l) => at(l)), ...(routes.length ? { endpoints: routes.map(get) } : {}) } });
const seen = (check: string, routes: string[], lines: number[] = [], severity = 'error'): F => ({ check, severity, message: `seen on ${routes.join(' and ')}`, detection: ['live'], where: { ...(routes.length ? { endpoints: routes.map(get) } : {}), ...(lines.length ? { locations: lines.map((l) => at(l)) } : { resources: [{ kind: 'page', name: 'x' }] }) }, kerckhoffs: { live: { requests: [] } } });
const report = (findings: F[], live: object = {}) => JSON.stringify({ schema: 'report/1', status: 'complete', findings, kerckhoffs: { live: { target: 'x', requests: 9, notes: [], probed: [], ...live } } });
const placesIn = (own: F[], gaps: string[] = []) => ({ at: own, gaps });
const scope = { started: '', ownerOf: () => '' } as never;

// What a person is told, by the report Kerckhoffs joined itself and by the one that is joined here.
function bothWays(own: F[], live: F[], answers: Record<string, string[]> = {}) {
  const host = own.map((f) => ({ rule: f.check, severity: 'medium' as const, file: f.where.locations![0]!.file, line: f.where.locations![0]!.line, message: f.message }));
  const told = (json: string) => {
    const got = proveLive(json, 1, host, (s) => s, scope);
    if ('error' in got) throw new Error(got.error);
    return { ...got, where: seenLive(json, got.findings, (s) => s) };
  };
  const merged = structuredClone(own);
  mergeLive(merged, structuredClone(live), new Map(Object.entries(answers).map(([r, l]) => [r, new Set(l)])));
  return [told(joinSeen(report(live, { apart: true, answersAt: answers }), placesIn(own), () => true)), told(report(merged))] as const;
}

describe('what a copy showed, joined to what was read on this Mac', () => {
  it.each([
    ['by its check and route', [read('ssrf', [3], ['/a']), read('ssrf', [9], ['/b'])], [seen('ssrf', ['/b'])], {}],
    ['by the line an error is answered from', [read('error-detail', [12])], [seen('error-detail', ['/a']), seen('error-detail', ['/b'])], { 'GET /a': ['server.js:12'], 'GET /b': ['server.js:12'] }],
    ['not where the line is another', [read('error-detail', [12])], [seen('error-detail', ['/a'])], { 'GET /a': ['server.js:13'] }],
    ['once for what was seen twice on one route', [read('nosniff', [2])], [seen('ssrf', ['/a']), seen('ssrf', ['/a', '/c'])], { 'GET /a': [], 'GET /c': [] }],
    ['and again where its second is on more routes', [read('ssrf', [3], ['/a'])], [seen('ssrf', ['/a']), seen('ssrf', ['/a', '/c'])], { 'GET /a': [], 'GET /c': [] }],
    ['but not by one that is only told', [read('ssrf', [3], ['/a'])], [seen('ssrf', ['/a'], [], 'info')], {}],
    ['and is a report of its own where nothing read is like it', [read('ssrf', [3], ['/a'])], [seen('served-dotfiles', ['/x'])], {}],
  ] as [string, F[], F[], Record<string, string[]>][])('is the same as Kerckhoffs joins it: %s', (_, own, live, answers) => {
    const [here, there] = bothWays(own, live, answers);
    expect(here).toEqual(there);
  });
  it('shows a report it confirms as proved', () => {
    expect(bothWays([read('ssrf', [3], ['/a'])], [seen('ssrf', ['/a'])])[0].findings.map((f) => f.proof.state)).toEqual(['proved']);
  });

  it('is not joined to what the copy never had', () => {
    const here = inCommit({ files: ['api/server.js'], read: () => undefined } as never, 'api');
    const own = placesIn([read('ssrf', [3], ['/a']), { ...read('ssrf', [3], ['/b']), where: { locations: [at(1, '.env')], endpoints: [get('/b')] } }]);
    const got = JSON.parse(joinSeen(report([seen('ssrf', ['/b'])], { apart: true }), own, here));
    expect(got.findings.map((f: F) => f.detection)).toEqual([['static'], ['live']]);
  });
  it("is joined to the started app's own code, where another app has the same report", () => {
    const own = placesIn(['y', 'x'].map((app) => ({ ...read('ssrf', [3], ['/a']), where: { locations: [at(3, `apps/${app}/server.js`)], endpoints: [get('/a')] } })));
    const proved = (app: string) => JSON.parse(joinSeen(report([seen('ssrf', ['/a'])], { apart: true }), own, () => true, (f) => f.startsWith(`apps/${app}/`))).findings.map((f: F) => [f.where.locations?.[0]?.file, f.detection.join('+')]);
    expect(proved('x')).toEqual([['apps/x/server.js', 'static+live']]);
    expect(proved('y')).toEqual([['apps/y/server.js', 'static+live']]);
  });
  it('proves the one of two reports on one line that was seen, by what tells them apart', () => {
    const [a, b] = ['a', 'b'].map((c) => c.repeat(64));
    const own = [{ ...read('ssrf', [3], ['/a']), fingerprint: a }, { ...read('ssrf', [3], ['/b']), fingerprint: b }];
    const mac = JSON.stringify({ schema: 'report/1', status: 'complete', findings: own.map((f) => ({ schema: 'finding/1', specialist: 'kerckhoffs', ...f })), kerckhoffs: { asRead: { places: own, gaps: [] } } });
    const host = parseKerckhoffs({ code: 1, lines: [], report: mac } as never);
    const got = proveLive(joinSeen(report([seen('ssrf', ['/b'])], { apart: true }), host.places, () => true), 1, host.findings, (s) => s, scope);
    expect('error' in got ? got : got.findings.map((f) => [f.routes, f.proof.state])).toEqual([[['GET /a'], 'couldnt-test'], [['GET /b'], 'proved']]);
  });
  it("is joined to nothing when it worked only from the app's own machine", () => {
    const own = placesIn([read('limiter-spoofable-key', [3], ['/login'])]);
    const near = { ...seen('limiter-spoofable-key', ['/login']), kerckhoffs: { live: { beside: 'unknown' } } };
    expect(JSON.parse(joinSeen(report([near], { apart: true }), own, () => true)).findings.map((f: F) => f.detection.join('+'))).toEqual(['static', 'live']);
  });
  it('takes nothing from the copy that says it was read and not seen', () => {
    const joined = joinSeen(report([read('ssrf', [3], ['/a']), { ...seen('ssrf', ['/a']), detection: ['static', 'live'] }], { apart: true }), placesIn([]), () => true);
    const got = proveLive(joined, 1, [{ rule: 'ssrf', severity: 'medium', file: 'server.js', line: 3, message: 'm' }], (s) => s, scope);
    expect(got).toMatchObject({ findings: [{ proof: { state: 'couldnt-test' } }], partial: expect.stringContaining('2 findings in the live report could not be read') });
  });
  it('leaves a report as it is where the copy read the code itself', () => {
    const whole = report([read('ssrf', [3], ['/a'])]);
    expect(joinSeen(whole, placesIn([]), () => true)).toBe(whole);
    expect(joinSeen('not json', placesIn([]), () => true)).toBe('not json');
  });
  it('says why nothing was joined, and proves nothing by it', () => {
    const proof = (places: ReturnType<typeof placesIn> | undefined, here: ((f: string) => boolean) | undefined) => {
      const got = proveLive(joinSeen(report([seen('ssrf', ['/a'])], { apart: true }), places, here), 1, [{ rule: 'ssrf', severity: 'medium', file: 'server.js', line: 3, message: 'm' }], (s) => s, scope);
      return 'error' in got ? got : got.findings[0]!.proof;
    };
    expect(proof(placesIn([read('ssrf', [3], ['/a'])]), inCommit(undefined, ''))).toMatchObject({ state: 'couldnt-test', reason: expect.stringMatching(/^Git could not list the files of the commit/) });
    expect(proof(undefined, () => true)).toMatchObject({ state: 'couldnt-test', reason: expect.stringMatching(/^the security check of this Mac did not say/) });
  });
  it('is partial for what the checks of this Mac could not read, but not for a file the copy never had', () => {
    const gaps = ['a.rules: not read, it could not be parsed', '.env: not read, an error stopped it', 'ssrf: stopped by an error outside any one file'];
    const got = JSON.parse(joinSeen(report([], { apart: true }), placesIn([], gaps), (f) => f !== '.env'));
    expect([got.status, got.reason]).toEqual(['partial', `not everything could be read: ${gaps[0]}; ${gaps[2]}`]);
  });
});

// A report may be of several places. What was seen at one of them proves that one.
describe('a sighting at one of several places', () => {
  const dir = mkdtempSync(join(tmpdir(), 'places-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'app'));
  writeFileSync(join(dir, 'app', 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"4.21.0"}}\n');
  const route = (p: string) => `app.get('/${p}', async (req, res) => { try { res.json(await db.${p}()); } catch (err) { res.status(500).json({ error: err.message }); } });`;
  writeFileSync(join(dir, 'app', 'server.js'), ["const express = require('express');", "const db = require('./db');", 'const app = express();', ...['a', 'b', 'c'].map(route), 'app.listen(3000);', ''].join('\n'));
  const mac = JSON.stringify(scan(join(dir, 'app'), { places: true }));
  const parsed = parseKerckhoffs({ code: 1, lines: [], report: mac } as never);
  const states = (live: F[], answers: Record<string, string[]>, places = parsed.places, host = parsed.findings) => {
    const got = proveLive(joinSeen(report(live, { apart: true, answersAt: answers }), places, () => true), 1, host, (s) => s, scope);
    return 'error' in got ? got : got.findings.filter((f) => f.rule === 'error-detail').map((f) => `${f.file}:${f.line} ${f.proof.state}`);
  };

  it('proves the line it was seen at, where alike faults are one report', () => {
    expect(JSON.parse(mac).findings.filter((f: F) => f.check === 'error-detail')).toHaveLength(1);
    expect(states([seen('error-detail', ['/c'])], { 'GET /c': ['server.js:6'] })).toEqual(['server.js:4 couldnt-test', 'server.js:5 couldnt-test', 'server.js:6 proved']);
  });
  it('is told at its own line where the report names only the first, and proves no other', () => {
    const only = parsed.places;
    const first = parsed.findings.filter((f) => f.line === 4);
    const answers = { 'GET /b': ['server.js:5'], 'GET /c': ['server.js:6'], 'GET /d': ['server.js:6'] };
    expect(states([seen('error-detail', ['/c'])], answers, only, first)).toEqual(['server.js:4 couldnt-test', 'server.js:6 proved']);
    expect(states([seen('error-detail', ['/b']), seen('error-detail', ['/c']), seen('error-detail', ['/d'])], answers, only, first)).toEqual(['server.js:4 couldnt-test', 'server.js:5 proved', 'server.js:6 proved']);
  });
  it('writes the places without a word of what is said of them', () => {
    expect(parsed.places!.at.filter((p) => p.check === 'error-detail').map((p) => (p.where.locations as { line: number }[])[0]!.line)).toEqual([4, 5, 6]);
    expect(JSON.stringify(parsed.places)).not.toContain('err.message');
    expect(placesOf(JSON.stringify({ findings: [] }))).toBeUndefined();
  });
});
