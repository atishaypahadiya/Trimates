import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { probeRows } from '../run/live-proof.js';
import { type CopyProof, probeSaid, type Tried } from './prove.js';

const live = (probed: unknown, over: object = {}, report: object = {}) => JSON.stringify({ schema: 'report/1', status: 'complete', findings: [], ...report, kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 4, notes: [], ...(probed ? { probed } : {}), ...over } } });
const row = (check: string, route: string, outcome: string, reason?: string) => ({ check, method: route.split(' ')[0], route: route.split(' ')[1], outcome, ...(reason ? { reason } : {}) });
const same = (s: string) => s;
const ROUTE = 'GET /orders/:id';

describe('what the probe did', () => {
  it('is read by check and route, and vouches for nothing it could not have seen', () => {
    const rows = [row('ssrf', ROUTE, 'not-seen'), row('csrf', ROUTE, 'not-seen')];
    expect(probeRows(live(rows), same, 0)).toEqual({ rows: [{ rule: 'ssrf', route: ROUTE, outcome: 'not-seen' }, { rule: 'csrf', route: ROUTE, outcome: 'not-seen' }] });
    const noted = probeRows(live(rows, { notes: ['csrf: no test account'] }), same, 0);
    expect(noted.rows.map((r) => r.outcome)).toEqual(['not-seen', 'skipped']);
    expect(noted.rows[1]!.reason).toContain('no test account');
    expect(probeRows(live(rows), same, 3).gap).toContain('partial');
    expect(probeRows(live(rows, { requests: 0 }), same, 0).gap).toContain('sent no request');
    expect(probeRows(live([...rows, { check: 7 }]), same, 0).gap).toContain('could not be read');
    expect(probeRows(live(undefined), same, 0).gap).toContain('does not say which checks it ran');
    expect(probeRows('not json', same, 0)).toEqual({ rows: [], gap: 'the live report is not JSON' });
    expect(probeRows(live(rows), same, null).gap).toContain('did not run');
  });
});

describe('a try the model asked for', () => {
  const finding = (over: Partial<Finding> = {}): Finding => ({ rule: 'ssrf', severity: 'high', file: ROUTE, message: 'It fetched what it was told to.', routes: [ROUTE], ...over });
  const copy = (probes: CopyProof['probes'], tried: Tried[] = []): CopyProof => ({ tried, copies: [], ask: [], said: [], partial: [], probes });
  const rows = (...outcomes: ('seen' | 'not-seen' | 'unclear')[]) => outcomes.map((outcome) => ({ rule: 'ssrf', route: ROUTE, outcome }));

  it('takes what any try saw first, then what could not be judged', () => {
    const tried: Tried[] = [{ finding: finding(), state: 'seen', on: [] }];
    expect(probeSaid(copy([{ dir: '', rows: rows('not-seen', 'unclear', 'seen') }], tried), 'ssrf', ROUTE, 'a.js')).toEqual({ state: 'seen', is: tried[0] });
    expect(probeSaid(copy([{ dir: '', rows: rows('not-seen', 'unclear') }]), 'ssrf', ROUTE, 'a.js')).toMatchObject({ state: 'not-tried' });
    expect(probeSaid(copy([{ dir: '', rows: rows('not-seen', 'not-seen') }]), 'ssrf', ROUTE, 'a.js')).toEqual({ state: 'not-seen' });
  });

  it('is no answer when the probe itself leaves what it saw to a person, or does not say what it was', () => {
    expect(probeSaid(copy([{ dir: '', rows: rows('seen') }], [{ finding: finding({ severity: 'info' }), state: 'seen', on: [] }]), 'ssrf', ROUTE, 'a.js')).toMatchObject({ state: 'not-tried', reason: 'the probe leaves it to a person: It fetched what it was told to.' });
    for (const other of [finding({ rule: 'csrf' }), finding({ routes: ['GET /other'], file: 'GET /other' })]) expect(probeSaid(copy([{ dir: '', rows: rows('seen') }], [{ finding: other, state: 'seen', on: [] }]), 'ssrf', ROUTE, 'a.js')).toMatchObject({ state: 'not-tried' });
  });

  it('is no answer when a setting of the copy may be why, whether the probe saw it or not', () => {
    const held = (rule: string, on: string[], seen: boolean) => (rule === 'ssrf' && on[0] === ROUTE ? `${seen ? 'saw' : 'missed'} by its FETCH_MODE` : undefined);
    expect(probeSaid(copy([{ dir: '', rows: rows('not-seen'), held }]), 'ssrf', ROUTE, 'a.js')).toEqual({ state: 'not-tried', reason: 'not seen on the copy, but missed by its FETCH_MODE; check it by hand' });
    const why = 'seen on the copy, but its FETCH_MODE is made up; check it by hand';
    expect(probeSaid(copy([{ dir: '', rows: rows('seen'), held }], [{ finding: finding(), state: 'not-tried', reason: why, on: [ROUTE] }]), 'ssrf', ROUTE, 'a.js')).toEqual({ state: 'not-tried', reason: why });
  });

  it('is answered by the app the problem is in, and by no other', () => {
    const of = (dir: string) => (file: string) => (file.startsWith(`${dir}/`) ? undefined : `this run started ${dir}`);
    const both = copy([{ dir: 'web', rows: rows('not-seen'), elsewhere: of('web'), copy: 0 }, { dir: 'api', rows: [], elsewhere: of('api'), copy: 1 }]);
    expect(probeSaid(both, 'ssrf', ROUTE, 'web/a.js')).toEqual({ state: 'not-seen', copy: 0 });
    expect(probeSaid(both, 'ssrf', ROUTE, 'api/a.js')).toEqual({ state: 'not-tried', reason: `the probe did not run ssrf on ${ROUTE}`, copy: 1 });
    expect(probeSaid(both, 'ssrf', ROUTE, 'jobs/a.js')).toEqual({ state: 'not-tried', reason: 'this run started web' });
    const at = (n: number): Tried => ({ finding: finding({ message: `app ${n}` }), state: 'seen', on: [], copy: n });
    expect(probeSaid({ ...both, probes: both.probes.map((p) => ({ ...p, rows: rows('seen') })), tried: [at(0), at(1)] }, 'ssrf', ROUTE, 'api/a.js')).toEqual({ state: 'seen', is: at(1), copy: 1 });
    expect(probeSaid(copy([]), 'ssrf', ROUTE, 'a.js')).toEqual({ state: 'not-tried', reason: 'no copy of the app answered' });
  });
});
