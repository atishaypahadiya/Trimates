import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { againSaid, countAgain, countedAgainOf, countedSaid, countProof, countProofOf, whoIn } from './count-again.js';
import { type Counted, readCount } from './count.js';

const PAGE = 'GET /app/lists';
const f = (over: Partial<Finding> = {}): Finding => ({ rule: 'unbounded-query', severity: 'info', look: 'by-hand', file: 'a.js', line: 1, message: 'x', routes: [PAGE], ...over });
type S = { id: string; calls: number; rows: number };
const st = (id: string, rows: number, calls = 1): S => ({ id, calls, rows });
// The session's own query, which every page sends and nothing changes.
const USER = st('user', 1);
const size = (bytes: number, ...s: S[]) => ({ bytes, statements: [USER, ...s] });
const count = (route: object, over: object = {}): Counted => readCount(JSON.stringify({ format: 'trimates-count/1', tables: { 'public.lists': { rows: 20_000 } }, routes: [{ route: PAGE, tables: ['public.lists'], reads: [], ...route }], ...over }), (s) => s)!;
const ANN = whoIn({ people: 2, shut: 0, way: 'sign-up' as never, probe: true, given: ['lists'] });
const SHELL = 1000;
const list = (id: string, a: number, b: number, c: number, row = 100) => ({ first: size(SHELL + a * row, st(id, a)), few: size(SHELL + b * row, st(id, b)), many: size(SHELL + c * row, st(id, c)) });
const before = count(list('all', 2, 750, 2250));
const proof = countProof(f(), [f()], before, ANN)!;
const again = (after: Counted | undefined, { who = ANN, was = proof, mended = [f()], of = f() } = {}) => countAgain(of, was, mended, [of], after, who);

describe('what a count proved', () => {
  it('keeps what it saw grow, and nothing for a report it did not see', () => {
    expect(proof).toMatchObject({ of: 'rows', on: [PAGE], who: ANN, tables: { 'public.lists': 20_000 }, routes: [{ route: PAGE, grew: ['all'], number: { first: 2, few: 750, many: 2250 } }] });
    expect(countedSaid(proof)).toBe(`Counted on a copy, ${PAGE}: 750 rows, and 2,250 with more in the tables`);
    expect(countProof(f(), [f()], count(list('all', 2, 50, 50)), ANN)).toBeUndefined();
    expect(countProof(f(), [f()], count({ why: 'it asks for a sign-in (302)', signIn: true }), ANN)).toBeUndefined();
  });
  it('reads back from a record as it was, and not at all when a part is missing', () => {
    expect(countProofOf(JSON.parse(JSON.stringify(proof)))).toEqual(proof);
    for (const k of Object.keys(proof)) if (k !== 'tables') expect(countProofOf({ ...proof, [k]: undefined })).toBeUndefined();
    expect(countProofOf({ ...proof, routes: [{ ...proof.routes[0], grew: undefined }] })).toBeUndefined();
    const c = { of: 'rows', before: { few: 750, many: 2250 }, after: { few: 200, many: 200 }, loose: true };
    expect(countedAgainOf(c)).toEqual(c);
    expect(countedAgainOf({ ...c, after: undefined })).toBeUndefined();
  });
});

describe('the same counted again with a fix in', () => {
  const capped = () => list('capped', 2, 200, 200);
  it('holds when the list ends, and says both numbers', () => {
    const said = again(count(capped()));
    expect(said).toEqual({ state: 'fixed', on: [PAGE], counted: { of: 'rows', before: { few: 750, many: 2250 }, after: { few: 200, many: 200 } } });
    expect(said.state === 'fixed' && againSaid(said.counted)).toBe('Counted again: 200 rows, and 200 with more');
  });
  it('tells nothing when the route was not counted, or turned the request away', () => {
    expect(again(undefined)).toMatchObject({ state: 'unsure', reason: expect.stringContaining('no counts') });
    expect(again(count({}, { why: 'the counting stopped' }))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('the counting stopped') });
    expect(again(count({ why: 'it answered 500' }))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('it answered 500') });
    expect(again(count({ route: 'GET /other' }))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('was not asked') });
    expect(again(count({ ...capped(), why: 'with 3,000 rows it answered 500' }))).toMatchObject({ state: 'unsure' });
  });
  it.each(['the time for it ran out', 'the app had stopped answering', 'it began an answer and did not end it'])('tells nothing when the counting ended early: %s', (why) => {
    const { first, few } = capped();
    for (const route of [{ why }, { first, why }, { first, few, why }, { ...capped(), why }]) expect(again(count(route))).toMatchObject({ state: 'unsure', reason: expect.stringContaining(why) });
  });
  it('is not held up by a table read beside the list that was empty before too, and is by one that has become empty', () => {
    const beside = (rows: object) => ({ tables: { 'public.lists': { rows: 20_000 }, 'public.providers': rows } });
    const both = (sizes: object) => ({ ...sizes, tables: ['public.lists', 'public.providers'] });
    const none = { rows: 0, why: 'it is empty in the copy' };
    const was = countProof(f(), [f()], count(both(list('all', 2, 750, 2250)), beside(none)), ANN)!;
    expect(again(count(both(capped()), beside(none)), { was })).toMatchObject({ state: 'fixed', counted: { after: { few: 200, many: 200 } } });
    expect(again(count(capped(), beside(none)), { was })).toMatchObject({ state: 'unsure', reason: expect.stringContaining('no longer reads providers') });
    const filled = countProof(f(), [f()], count(both(list('all', 2, 750, 2250)), beside({ rows: 20_000 })), ANN)!;
    expect(again(count(both(capped()), beside(none)), { was: filled })).toMatchObject({ state: 'unsure', reason: expect.stringContaining('held 0 rows, and 20,000 before') });
    const unknown = { ...was, tables: { 'public.lists': 20_000 } };
    expect(again(count(both(capped()), beside(none)), { was: unknown })).toMatchObject({ state: 'unsure' });
  });
  it('tells nothing with fewer rows in the tables, another person, or a table no longer read', () => {
    expect(again(count(capped(), { tables: { 'public.lists': { rows: 400 } } }))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('held 400 rows, and 20,000 before') });
    expect(again(count(capped(), { tables: { 'public.lists': { rows: 20_000, why: 'the database let no copies in' } } }))).toMatchObject({ state: 'unsure' });
    expect(again(count(capped()), { who: whoIn(undefined) })).toMatchObject({ state: 'unsure', reason: expect.stringContaining('same kind of person') });
    expect(again(count({ ...capped(), admin: true }))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('same kind of person') });
    expect(again(count({ ...capped(), tables: [] }))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('no longer reads lists') });
  });
  it('is no fix when the list comes back empty, is only counted, or loses what stood in its rows', () => {
    expect(again(count(list('none', 0, 0, 0)))).toMatchObject({ state: 'still', reason: expect.stringContaining('gave no rows') });
    // The query is gone whole: nothing came in its place.
    expect(again(count({ first: size(SHELL), few: size(SHELL), many: size(SHELL) }))).toMatchObject({ state: 'still', reason: expect.stringContaining('gave no rows') });
    expect(again(count({ first: size(SHELL, st('n', 1)), few: size(SHELL, st('n', 1)), many: size(SHELL, st('n', 1)) }))).toMatchObject({ state: 'still', reason: expect.stringContaining('one row') });
    // The database still gives them, and the page shows none of them.
    expect(again(count(list('capped', 2, 200, 200, 0)))).toMatchObject({ state: 'still', reason: expect.stringContaining('less of each row') });
    expect(again(count(list('capped', 0, 200, 200)))).toMatchObject({ state: 'still', reason: expect.stringContaining('gave no rows') });
  });
  it('is no fix when the query still grows, or another one that came with it does', () => {
    expect(again(before)).toMatchObject({ state: 'still', reason: expect.stringContaining('750 rows, and 2,250') });
    const second = { first: size(SHELL, st('capped', 2), st('more', 2)), few: size(SHELL + 20_000, st('capped', 200), st('more', 750)), many: size(SHELL + 20_000, st('capped', 200), st('more', 2250)) };
    expect(again(count(second))).toMatchObject({ state: 'still', reason: expect.stringContaining('750 rows, and 2,250') });
  });
  it('tells nothing when something else moved the counts, as a job of the app that writes', () => {
    const moved = { ...capped(), many: size(SHELL + 20_000, st('capped', 200), st('job', 3)) };
    expect(again(count(moved))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('moved') });
    expect(again(count(list('capped', 2, 150, 200)))).toMatchObject({ state: 'unsure', reason: expect.stringContaining('moved') });
  });
  it('asks of two findings on one route that one query fewer grows, and two once both are mended', () => {
    const other = f({ line: 9 });
    const two = (a: S[], b: S[], c: S[]) => count({ first: size(2000, ...a), few: size(90_000, ...b), many: size(200_000, ...c) });
    const was = countProof(f(), [f(), other], two([st('all', 2), st('rest', 2)], [st('all', 750), st('rest', 800)], [st('all', 2250), st('rest', 2400)]), ANN)!;
    const one = two([st('capped', 2), st('rest', 2)], [st('capped', 200), st('rest', 800)], [st('capped', 200), st('rest', 2400)]);
    expect(again(one, { was })).toMatchObject({ state: 'fixed' });
    expect(again(one, { was, mended: [f(), other] })).toMatchObject({ state: 'still' });
  });
  it('says when the order does not say which row is the last', () => {
    const said = again(count({ ...capped(), loose: ['capped'] }));
    expect(said).toMatchObject({ state: 'fixed', counted: { loose: true } });
    expect(said.state === 'fixed' && againSaid(said.counted)).toContain('change places');
    // One that ended before, and is no part of this fix.
    expect(again(count({ ...capped(), loose: ['user'] }))).not.toMatchObject({ counted: { loose: true } });
  });
});

describe('the other rules a count can prove', () => {
  it('a query for each item: one query has to bring the same answer', () => {
    const each = f({ rule: 'n-plus-one' });
    const loop = (a: number, b: number, c: number) => ({ first: size(SHELL + a * 100, st('one', 1, a)), few: size(SHELL + b * 100, st('one', 1, b)), many: size(SHELL + c * 100, st('one', 1, c)) });
    const was = countProof(each, [each], count(loop(4, 50, 50)), ANN)!;
    expect(was).toMatchObject({ of: 'calls', routes: [{ number: { first: 4, few: 50, many: 50 } }] });
    const o = { was, mended: [each], of: each };
    expect(again(count(list('together', 4, 50, 50)), o)).toMatchObject({ state: 'fixed', counted: { of: 'calls', after: { few: 1, many: 1 } } });
    expect(again(count(loop(4, 50, 50)), o)).toMatchObject({ state: 'still' });
    expect(again(count(list('together', 4, 50, 50, 10)), o)).toMatchObject({ state: 'still', reason: expect.stringContaining('less of each row') });
  });
  it('an answer sent as it is: the same route has to be asked for a compressed one again, and not only others', () => {
    const big = f({ rule: 'oversized-payload', about: { payload: 'uncompressed' } });
    const sent = (packed?: boolean) => ({ ...list('all', 2, 20, 20), ...(packed === undefined ? {} : { sent: { bytes: 90_000, text: true, packed } }) });
    const both = (mine?: boolean) => count(sent(mine), { routes: [{ route: PAGE, tables: ['public.lists'], reads: [], ...sent(mine) }, { route: 'GET /b', tables: [], reads: [], ...sent(true) }] });
    const was = countProof(big, [big], count(sent(false)), ANN)!;
    const o = { was, mended: [big], of: big };
    expect(again(both(true), o)).toMatchObject({ state: 'fixed' });
    // The time ran out after the sizes: nothing says so on the route, and another one was still asked.
    expect(again(both(), o)).toMatchObject({ state: 'unsure' });
  });
  it('a compressed page: its files again, and no live stream that stands still because of it', () => {
    const big = f({ rule: 'oversized-payload', about: { payload: 'uncompressed' } });
    const made = (packed: boolean, flows?: boolean, path = '/app.js') => count(list('all', 2, 20, 20), { page: { files: [{ path, bytes: packed ? 90_000 : 300_000, text: true, packed }] }, routes: [{ route: PAGE, tables: ['public.lists'], reads: [], ...list('all', 2, 20, 20) }, { route: 'GET /live', why: 'it began an answer and did not end it', tables: [], reads: [], ...(flows === undefined ? {} : { flows }) }] });
    const was = countProof(big, [big], made(false, true), ANN)!;
    expect(was).toMatchObject({ on: ['GET /app.js'], streams: ['GET /live'] });
    expect(countProofOf(JSON.parse(JSON.stringify(was)))).toEqual(was);
    const o = { was, mended: [big], of: big };
    expect(again(made(true, true), o)).toMatchObject({ state: 'fixed' });
    expect(again(made(true, false), o)).toMatchObject({ state: 'still', reason: expect.stringContaining('GET /live no longer arrives') });
    expect(again(made(true), o)).toMatchObject({ state: 'unsure' });
    expect(again(made(false, true), o)).toMatchObject({ state: 'still' });
    expect(again(made(true, true, '/other.js'), o)).toMatchObject({ state: 'unsure' });
  });
  it('a missing index, and a pool with no limit: the same rows, and the judge no longer sees it', () => {
    const missing = f({ rule: 'missing-index', routes: undefined as never, about: { table: 'lists', columns: ['owner_id'] } });
    delete missing.routes;
    const plan = (over: object) => ({ ...list('all', 2, 20, 20), reads: [{ table: 'public.lists', by: ['owner_id'], found: [], whole: true, keeps: 20, rows: 20_000, ...over }] });
    const was = countProof(missing, [missing], count(plan({})), ANN)!;
    const o = { was, mended: [missing], of: missing };
    expect(was).toMatchObject({ of: 'index', on: [PAGE] });
    expect(again(count(plan({ whole: false, found: ['owner_id'] })), o)).toMatchObject({ state: 'fixed', counted: { of: 'index' } });
    expect(again(count(plan({})), o)).toMatchObject({ state: 'still' });
    expect(again(count({ ...plan({ whole: false, found: ['owner_id'] }), ...list('all', 2, 0, 0) }), o)).toMatchObject({ state: 'still' });

    const pool = f({ rule: 'no-timeout', about: { waits: 'pg' } });
    const held = (ended: boolean, rows = 20) => count(list('all', 2, rows, rows), { held: { route: PAGE, held: true, reached: true, ended, seconds: 60 } });
    const waited = { was: countProof(pool, [pool], held(false), ANN)!, mended: [pool], of: pool };
    expect(again(held(true), waited)).toMatchObject({ state: 'fixed', counted: { of: 'waits' } });
    expect(again(held(false), waited)).toMatchObject({ state: 'still' });
    expect(again(held(true, 0), waited)).toMatchObject({ state: 'still' });
  });
});
