import { describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { mergeLive } from '../../../packages/kerckhoffs/bin/kerckhoffs.js';
import { proveLive, seenLive } from './live-proof.js';
import { inCommit, joinSeen, placesOf } from './seen-places.js';

type F = { check: string; severity: string; message: string; detection: string[]; where: { locations?: { file: string; line: number }[]; endpoints?: { method: string; route: string }[] }; kerckhoffs?: object };
const at = (line: number, file = 'server.js') => ({ file, line });
const get = (route: string) => ({ method: 'GET', route });
const read = (check: string, lines: number[], routes: string[] = [], severity = 'warning'): F => ({ check, severity, message: `read ${check}`, detection: ['static'], where: { locations: lines.map((l) => at(l)), ...(routes.length ? { endpoints: routes.map(get) } : {}) } });
const seen = (check: string, routes: string[], lines: number[] = [], severity = 'error'): F => ({ check, severity, message: `seen on ${routes.join(' and ')}`, detection: ['live'], where: { ...(routes.length ? { endpoints: routes.map(get) } : {}), ...(lines.length ? { locations: lines.map((l) => at(l)) } : { resources: [{ kind: 'page', name: 'x' }] }) }, kerckhoffs: { live: { requests: [] } } });
const report = (findings: F[], live: object = {}) => JSON.stringify({ schema: 'report/1', status: 'complete', findings, kerckhoffs: { live: { target: 'x', requests: 9, notes: [], probed: [], ...live } } });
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
  return [told(joinSeen(report(live, { apart: true, answersAt: answers }), placesOf(report(own)), () => true)), told(report(merged))] as const;
}

describe('what a copy showed, joined to what was read on this Mac', () => {
  it.each([
    ['by its check and route', [read('ssrf', [3], ['/a']), read('ssrf', [9], ['/b'])], [seen('ssrf', ['/b'])], {}],
    ['by any of its places, for a redirect', [read('unsafe-url-scheme', [3, 7])], [seen('redirect-filter', ['/out'], [7])], {}],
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
    const own = placesOf(report([read('ssrf', [3], ['/a']), { ...read('ssrf', [3], ['/b']), where: { locations: [at(1, '.env')], endpoints: [get('/b')] } }]));
    const got = JSON.parse(joinSeen(report([seen('ssrf', ['/b'])], { apart: true }), own, here));
    expect(got.findings.map((f: F) => f.detection)).toEqual([['static'], ['live']]);
  });
  it('takes nothing from the copy that says it was read and not seen', () => {
    const joined = joinSeen(report([read('ssrf', [3], ['/a']), { ...seen('ssrf', ['/a']), detection: ['static', 'live'] }], { apart: true }), [], () => true);
    const got = proveLive(joined, 1, [{ rule: 'ssrf', severity: 'medium', file: 'server.js', line: 3, message: 'm' }], (s) => s, scope);
    expect(got).toMatchObject({ findings: [{ proof: { state: 'couldnt-test' } }], partial: expect.stringContaining('2 findings in the live report could not be read') });
  });
  it('leaves a report as it is where the copy read the code itself', () => {
    const whole = report([read('ssrf', [3], ['/a'])]);
    expect(joinSeen(whole, [], () => true)).toBe(whole);
    expect(joinSeen('not json', [], () => true)).toBe('not json');
  });
  it('keeps no words of a report beside its places', () => {
    expect(JSON.stringify(placesOf(report([read('ssrf', [3], ['/a'])])))).not.toContain('read ssrf');
  });
});
