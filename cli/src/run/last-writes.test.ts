import { describe, expect, it } from 'vitest';
import { joinLast, leftForLast } from './last-writes.js';

const LATE = 'its code could not be followed, so a write to it is asked last, after everything else';
const LAST_NOT_DONE = 'its code could not be followed, and the requests kept for last were not finished in the VM';
const row = (check: string, route: string, outcome: string, reason?: string) => ({ check, method: 'DELETE', route, outcome, ...(reason ? { reason } : {}) });
const finding = (check: string) => ({ check, severity: 'high', message: check });
const report = (probed: object[], over: object = {}, live: object = {}) => JSON.stringify({ schema: 'report/1', status: 'complete', findings: [finding('first')], kerckhoffs: { left: { only: true, routes: [] }, live: { target: 'http://127.0.0.1:1/', requests: 5, notes: ['live: a'], probed, answersAt: { 'GET /a': ['a.js:1'] }, ...live } }, ...over });
const FIRST = report([row('csp-missing', '/', 'seen'), row('unauthenticated-write', '/items/:id', 'skipped', LATE), row('error-detail', '/items/:id', 'skipped', LATE)]);
const last = (probed: object[], over: object = {}) => report(probed, { findings: [finding('unauthenticated-write')], ...over }, { requests: 3, notes: ['live: a', 'live: b'], answersAt: { 'GET /a': ['a.js:1', 'a.js:2'], 'DELETE /items/:id': ['b.js:3'] } });

describe('the writes that were asked last', () => {
  it('take the place of the rows that said they come last, with what they found', () => {
    const r = JSON.parse(joinLast(FIRST, last([row('unauthenticated-write', '/items/:id', 'seen'), row('error-detail', '/items/:id', 'not-seen')]))!);
    expect(r.kerckhoffs.live.probed.map((p: { check: string; outcome: string }) => [p.check, p.outcome])).toEqual([['csp-missing', 'seen'], ['unauthenticated-write', 'seen'], ['error-detail', 'not-seen']]);
    expect(r.findings.map((f: { check: string }) => f.check)).toEqual(['first', 'unauthenticated-write']);
    expect(r.kerckhoffs.live).toMatchObject({ requests: 8, notes: ['live: a', 'live: b'], answersAt: { 'GET /a': ['a.js:1', 'a.js:2'], 'DELETE /items/:id': ['b.js:3'] } });
    expect(r).toMatchObject({ status: 'complete' });
  });

  it('are said not to have been asked where they left no report, or one that cannot be read', () => {
    for (const none of [undefined, 'null', '{', '[]', JSON.stringify({ schema: 'report/1', status: 'refused', findings: [] }), JSON.stringify({ schema: 'report/1', status: 'complete', findings: [finding('x')] })]) {
      const r = JSON.parse(joinLast(FIRST, none)!);
      expect(r.kerckhoffs.live.probed.slice(1).map((p: { outcome: string; reason: string }) => [p.outcome, p.reason])).toEqual([['skipped', LAST_NOT_DONE], ['skipped', LAST_NOT_DONE]]);
      expect(r.findings).toHaveLength(1);
    }
  });

  it('keep a row they did not come to, and say so, and drop one they had nothing to say of', () => {
    const one = row('unauthenticated-write', '/items/:id', 'unclear', 'answered 429');
    const cut = JSON.parse(joinLast(FIRST, last([one], { status: 'partial', reason: 'not everything could be read: no time' }))!);
    expect(cut.kerckhoffs.live.probed.slice(1)).toMatchObject([{ outcome: 'unclear', reason: 'answered 429' }, { outcome: 'skipped', reason: LAST_NOT_DONE }]);
    // As in a single call: a write that was answered as done shows no error, so there is no row about one.
    expect(JSON.parse(joinLast(FIRST, last([one]))!).kerckhoffs.live.probed.slice(1)).toMatchObject([{ outcome: 'unclear', reason: 'answered 429' }]);
  });

  it('take a change to another person’s record the same way, and where it was not finished keep why it came last', () => {
    const why = 'it changes a record on purpose';
    const first = report([row('object-ownership', '/items/:id', 'skipped', `${why}, so a write to it is asked last, after everything else`)]);
    const rows = (last: string | undefined) => JSON.parse(joinLast(first, last)!).kerckhoffs.live.probed;
    expect(rows(last([row('object-ownership', '/items/:id', 'seen')]))).toMatchObject([{ check: 'object-ownership', outcome: 'seen' }]);
    expect(rows(undefined)).toMatchObject([{ outcome: 'skipped', reason: `${why}, and the requests kept for last were not finished in the VM` }]);
  });

  it('make the whole partial where they were, with a gap both tell of said once', () => {
    const said = (gaps: string) => ({ status: 'partial', reason: `not everything could be read: ${gaps}` });
    const one = JSON.parse(joinLast(FIRST, last([], said('b: too large')))!);
    expect([one.status, one.reason, one.kerckhoffs.left]).toEqual(['partial', 'not everything could be read: b: too large', undefined]);
    const a = report([row('error-detail', '/items/:id', 'skipped', LATE)], said('b: too large'));
    expect(JSON.parse(joinLast(a, last([], said('b: too large')))!)).toMatchObject({ reason: 'not everything could be read: b: too large', kerckhoffs: { left: { only: true } } });
    const both = JSON.parse(joinLast(a, last([], said('b: too large; c: no time')))!);
    expect([both.reason, both.kerckhoffs.left]).toEqual(['not everything could be read: b: too large; c: no time', undefined]);
  });

  it('leave a report alone that kept nothing for last, and one that is none', () => {
    const plain = report([row('csp-missing', '/', 'seen')]);
    expect(joinLast(plain, undefined)).toBe(plain);
    expect(joinLast('{', undefined)).toBe('{');
    expect(joinLast(undefined, last([]))).toBeUndefined();
    expect([leftForLast(JSON.parse(plain)), leftForLast(JSON.parse(FIRST))]).toEqual([false, true]);
  });
});
