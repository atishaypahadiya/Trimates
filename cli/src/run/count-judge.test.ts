import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { behindSignIn, countable, judgeCount, readCount, routesToAsk } from './count.js';

const f = (rule: string, over: Partial<Finding> = {}): Finding => ({ rule, severity: 'medium', file: 'a.js', line: 1, message: 'x', routes: ['GET /things'], ...over });
const st = (id: string, calls: number, rows: number) => ({ id, calls, rows });
const nums = (...statements: ReturnType<typeof st>[]) => ({ bytes: 10, statements });
const read = (route: object, over: object = {}) => readCount(JSON.stringify({ format: 'trimates-count/1', tables: { 'public.things': { rows: 3000 } }, routes: [{ route: 'GET /things', tables: ['public.things'], reads: [], ...route }], ...over }), (s) => s)!;
const three = (a: ReturnType<typeof st>[], b: ReturnType<typeof st>[], c: ReturnType<typeof st>[]) => ({ first: nums(...a), few: nums(...b), many: nums(...c) });
const rows = (few: number, many: number) => three([st('1', 1, 4)], [st('1', 1, few)], [st('1', 1, many)]);
const calls = (a: number, b: number, c: number) => three([st('1', a, 1)], [st('1', b, 1)], [st('1', c, 1)]);
const state = (x: Finding, counted: ReturnType<typeof read>, all = [x]) => judgeCount(x, all, counted).state;

describe('what the counts say of a report', () => {
  const unbounded = f('unbounded-query');
  it('sees a query without a limit by its rows, and a limit by their standing still', () => {
    expect(judgeCount(unbounded, [unbounded], read(rows(1000, 3000)))).toEqual({ state: 'seen', reason: 'rows one query gave: 1,000 and, with more rows in the tables, 3,000', on: ['GET /things'] });
    expect(state(unbounded, read(rows(50, 50)))).toBe('not-seen');
    // A limit reached on the way is neither.
    expect(state(unbounded, read(rows(1000, 2000)))).toBe('not-tried');
  });
  it('sees a query for each item, on a page of them too, and not a short loop over fixed things', () => {
    const each = f('n-plus-one');
    expect(state(each, read(calls(4, 1000, 3000)))).toBe('seen');
    expect(state(each, read(calls(4, 50, 50)))).toBe('seen');
    expect(state(each, read(calls(3, 3, 3)))).toBe('not-tried');
    expect(state(each, read(calls(1, 1, 1)))).toBe('not-seen');
  });
  it('gives no verdict where it cannot tell which of two reports it saw, or a table took no more rows', () => {
    const other = f('unbounded-query', { line: 9 });
    expect(state(unbounded, read(rows(1000, 3000)), [unbounded, other])).toBe('not-tried');
    expect(judgeCount(unbounded, [unbounded], read(rows(4, 4), { tables: { 'public.things': { rows: 4, why: 'it is empty in the copy' } } }))).toMatchObject({ state: 'not-tried', reason: 'things could not be filled: it is empty in the copy' });
    expect(judgeCount(unbounded, [unbounded], read({ why: 'it asks for a sign-in (401)', signIn: true }))).toMatchObject({ state: 'not-tried', reason: 'it asks for a sign-in (401)' });
    expect(judgeCount(unbounded, [unbounded], read({}, { why: 'nothing was filled' }))).toMatchObject({ state: 'not-tried', reason: 'nothing was filled' });
  });
  it('sees a pool with no limit on a query by a request that waited as long as its table was held', () => {
    const pool = f('no-timeout', { routes: undefined, about: { waits: 'pg' } });
    const held = (over: object) => read({}, { held: { route: 'GET /things', held: true, reached: true, ended: false, seconds: 60, ...over } });
    expect(judgeCount(pool, [pool], held({}))).toEqual({ state: 'seen', reason: 'with its table held, GET /things was still waiting for Postgres after 60 seconds', on: ['GET /things'] });
    expect(judgeCount(pool, [pool], held({ ended: true }))).toMatchObject({ state: 'not-seen' });
    for (const over of [{ reached: false, ended: true }, { reached: false }, { held: false }]) expect(state(pool, held(over))).toBe('not-tried');
    expect(state(pool, read({}))).toBe('not-tried');
    // Which of two pools the request used is not known.
    expect(state(pool, held({}), [pool, f('no-timeout', { line: 9, about: { waits: 'pg' } })])).toBe('not-tried');
    expect([countable(pool), countable(f('no-timeout'))]).toEqual([true, false]);
  });
  it('sees a missing index only where few of many rows are found by reading all of them', () => {
    const missing = f('missing-index', { about: { table: 'things', columns: ['owner_id', 'at'] } });
    const at = (over: object) => read({ reads: [{ table: 'public.things', by: ['owner_id'], found: [], whole: true, keeps: 20, rows: 20_000, ...over }] });
    expect(state(missing, at({}))).toBe('seen');
    for (const over of [{ keeps: 9000 }, { rows: 40 }, { by: ['id'] }, { table: 'public.others' }]) expect(state(missing, at(over))).toBe('not-tried');
    expect(state(missing, at({ whole: false, found: ['owner_id'] }))).toBe('not-seen');
    // Read by another index, with the column only filtered on.
    expect(state(missing, at({ whole: false }))).toBe('not-tried');
    // Of a key no route was named for, a request that reads well says nothing of a delete in the other table.
    expect(state({ ...missing, routes: undefined } as unknown as Finding, at({ whole: false, found: ['owner_id'] }))).toBe('not-tried');
  });
  it('sees text sent as it is when it was asked for compressed, and only in answers long enough', () => {
    const plain = f('oversized-payload', { about: { payload: 'uncompressed' } });
    const sent = (bytes: number, packed: boolean, text = true) => read({ sent: { bytes, packed, text } });
    expect(state(plain, sent(9000, false))).toBe('seen');
    expect(state(plain, sent(9000, true))).toBe('not-seen');
    expect(state(plain, sent(900, false))).toBe('not-tried');
    // Its size is what was sent, so a long text that was compressed is short.
    expect(state(plain, sent(900, true))).toBe('not-seen');
    expect(state(plain, sent(9000, false, false))).toBe('not-tried');
  });
  it('judges a fix for the files alone by the files it covers, and says how many bytes those are', () => {
    const files = (packed: boolean) => [{ path: '/assets/app.js', bytes: 300_000, text: true, packed }, { path: '/assets/app.css', bytes: 20_000, text: true, packed }, { path: '/old/extra.js', bytes: 80_000, text: true, packed: false }];
    const judged = (covers: string[], packed: boolean) => { const g = f('oversized-payload', { about: { payload: 'uncompressed', covers } }); return judgeCount(g, [g], { ...read({ sent: { bytes: 50_000, packed: false, text: true } }), page: { files: files(packed) } }); };
    expect(judged(['/assets/*'], false)).toEqual({ state: 'seen', on: ['GET /assets/app.js', 'GET /assets/app.css'], reason: "asked for a compressed answer, it sent uncompressed: 2 scripts and styles its start page loads (320,000 bytes). The fix covers 320,000 of the 400,000 bytes of scripts and styles measured there, and leaves the app's own answers as they are, the longest 50,000 bytes on GET /things" });
    expect(judged(['/assets/*'], true)).toMatchObject({ state: 'not-seen' });
    expect(judged(['/old/extra.js'], true)).toMatchObject({ state: 'seen', on: ['GET /old/extra.js'] });
    // None of the files it covers was measured: what was seen stands, without a word on the fix.
    expect(judged(['/public/*'], false).reason).not.toContain('The fix covers');
  });
  it('weighs a text that fits in the first packets as little, and the start page’s own files together', () => {
    const plain = f('oversized-payload', { about: { payload: 'uncompressed' } });
    const file = (path: string, bytes: number, packed = false, text = true) => ({ path, bytes, text, packed, asked: 'gzip, br' });
    const judged = (bytes: number, files: ReturnType<typeof file>[] = []) => judgeCount(plain, [plain], { ...read({ sent: { bytes, packed: false, text: true, asked: 'gzip, br' } }), page: { files } });
    expect(judged(900)).toMatchObject({ state: 'not-tried', small: true, reason: expect.stringContaining('the longest had 900 bytes') });
    expect(judged(9000)).toMatchObject({ state: 'seen', small: true });
    expect(judged(90_000).small).toBeUndefined();
    const both = judged(900, [file('/assets/app.js', 300_000), file('/assets/app.css', 20_000), file('/logo.png', 80_000, false, false)]);
    expect(both).toEqual({ state: 'seen', on: ['GET /assets/app.js', 'GET /assets/app.css'], reason: 'asked for a compressed answer (accept-encoding: gzip, br), it sent uncompressed: 2 scripts and styles its start page loads (320,000 bytes)' });
    // Each short by itself, and not together.
    expect(judged(900, [file('/a.js', 9000), file('/b.js', 9000)]).small).toBeUndefined();
    expect(judged(900, [file('/a.js', 9000, true)]).state).toBe('not-seen');
    expect(judged(900, [file('/a.js', 9000, true), file('/b.js', 9000)]).state).toBe('not-tried');
  });
  it('takes only the reports it can count and routes it may ask', () => {
    expect([f('unbounded-query'), f('no-timeout'), f('missing-index'), f('missing-index', { about: { table: 't', columns: ['a'] } }), f('oversized-payload', { about: { payload: 'chatty' } })].map(countable)).toEqual([true, false, false, true, false]);
    expect(routesToAsk([f('unbounded-query', { routes: ['GET /b', 'POST /b'] })], ['GET /a', 'GET /b', 'GET /*', 'DELETE /a'])).toEqual(['GET /b', 'GET /a']);
  });
  it('reads nothing that has not the form of a count, and hides what it says', () => {
    for (const bad of ['', '[]', '{}', '{"format":"trimates-count/2"}']) expect(readCount(bad, (s) => s)).toBeUndefined();
    const c = readCount(JSON.stringify({ format: 'trimates-count/1', tables: { a: 1, b: { rows: 2, why: 'the secret' } }, routes: [{ route: 'GET /x', signIn: true, why: 'the secret', few: { bytes: 1, statements: [{ id: 1 }] } }, { route: 'POST /x' }, 7] }), (s) => s.replace('secret', '[hidden]'))!;
    expect(c).toEqual({ tables: { b: { rows: 2, why: 'the [hidden]' } }, routes: [{ route: 'GET /x', signIn: true, why: 'the [hidden]', tables: [], reads: [] }] });
    expect(behindSignIn(c)).toBe(1);
  });
});
