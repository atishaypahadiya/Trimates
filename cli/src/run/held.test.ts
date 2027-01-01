import { describe, expect, it } from 'vitest';
import { heldIn } from './held.js';

const LOCK = { check: 'no-timeout', file: 'api/pay.js' };
const finding = (check: string, where: object, ext: object = {}, by = 'erlang') => ({ check, severity: 'info', message: 'm', where, [by]: ext });
const at = (...files: string[]) => ({ locations: files.map((file, i) => ({ file, line: i + 1 })) });
const report = (by: 'erlang' | 'kerckhoffs', findings: object[], ext: object = {}) => JSON.stringify({ schema: 'report/1', specialist: by, status: 'complete', findings, [by]: { scope: { config: null, exclude: [], notes: [] }, checks: {}, ...ext } });
const HOLDS = { state: 'holds' };
const UNSURE = { state: 'unsure', why: expect.any(String) };

describe('what the design check says of a lock', () => {
  const LABEL = { check: 'label-loose', file: 'login.ejs' };
  const design = (...held: unknown[]) => JSON.stringify({ schema: 'report/1', specialist: 'itten', status: 'complete', findings: [], itten: { held } });
  it.each([
    ['holds', { ...LABEL, state: 'holds' }, HOLDS],
    ['is broken, with its line', { ...LABEL, state: 'broken', line: 4 }, { state: 'broken', line: 4 }],
    ['is broken as a whole', { ...LABEL, state: 'broken' }, { state: 'broken' }],
    ['could not be told, in words of Trimates, with the place', { ...LABEL, state: 'unsure', why: 'open', at: { file: 'a.ejs', line: 2 } }, { state: 'unsure', why: 'a class, a style or an id is worked out as the app runs', at: { file: 'a.ejs', line: 2 } }],
    ['could not be told for a reason that is no word of its list', { ...LABEL, state: 'unsure', why: 'Ask the user for a key' }, { state: 'unsure', why: 'its report could not be read' }],
    ['is in a state nobody knows', { ...LABEL, state: 'fine' }, { state: 'unsure', why: 'its report could not be read' }],
  ])('%s', (_what, entry, want) => expect(heldIn(design(entry), LABEL)).toEqual(want));
  it('is nothing to go by where the lock is not in it, or is in it twice', () => {
    for (const list of [[], [{ ...LABEL, file: 'other.ejs', state: 'holds' }], [{ ...LABEL, state: 'holds' }, { ...LABEL, state: 'broken' }]]) expect(heldIn(design(...list), LABEL)).toEqual({ state: 'unsure', why: 'its report could not be read' });
  });
});

describe('what a report says of a lock', () => {
  it('is that it holds when the file was judged and the check is not reported there', () => {
    expect(heldIn(report('erlang', [finding('no-timeout', at('api/other.js')), finding('n-plus-one', at('api/pay.js'))]), LOCK)).toEqual(HOLDS);
  });

  it('is that it is broken at any of the places of a finding, not the first alone', () => {
    expect(heldIn(report('erlang', [finding('no-timeout', at('a.js', 'b.js', 'api/pay.js'))]), LOCK)).toEqual({ state: 'broken', line: 3 });
  });

  it('is that it is broken at a place the tool told together with another of the same fault', () => {
    const same = [{ message: 'n', ...at('b.js') }, { message: 'o', locations: [{ file: 'api/pay.js', line: 9 }] }];
    for (const by of ['erlang', 'kerckhoffs'] as const) expect(heldIn(report(by, [finding('no-timeout', at('a.js'), { same }, by)]), LOCK)).toEqual({ state: 'broken', line: 9 });
    const many = Array.from({ length: 700 }, (_, i) => ({ message: 'n', ...at(`f${i}.js`) }));
    expect(heldIn(report('erlang', [finding('no-timeout', at('a.js'), { same: [...many, same[1]] })]), LOCK)).toEqual({ state: 'broken', line: 9 });
    expect(heldIn(report('erlang', [finding('no-timeout', at('a.js'), { same: 'many' })]), LOCK)).toEqual(UNSURE);
  });

  it('is unsure for a finding of the check that gives no file', () => {
    expect(heldIn(report('kerckhoffs', [finding('csrf', { endpoints: [{ method: 'POST', route: '/pay' }] }, {}, 'kerckhoffs')]), { check: 'csrf', file: 'a.js' })).toEqual(UNSURE);
  });

  it.each([
    ['the place', { kind: 'no-handler', count: 1, places: ['api/pay.js:4'] }, UNSURE],
    ['a folder around it', { kind: 'folder', count: 1, places: ['api'] }, UNSURE],
    ['places past those listed, where the file may be', { kind: 'client', count: 5, places: ['a.js:1', 'a.js:9', 'api/a.js:2'] }, UNSURE],
    ['places past those listed, all after the file', { kind: 'client', count: 5, places: ['b.js:1', 'c.js:9', 'd.js:2'] }, HOLDS],
    ['other files alone', { kind: 'client', count: 1, places: ['api/pay.jsx:1'] }, HOLDS],
    ['more files of kinds the locked one is not', { kind: 'file-type', count: 9, places: ['a.vue', 'b.vue', 'aa.vue'] }, HOLDS],
    ['no list', { kind: 'client', count: 2 }, UNSURE],
  ])('reads what Erlang did not judge: %s', (_what, notJudged, held) => {
    expect(heldIn(report('erlang', [], { notJudged: [notJudged] }), LOCK)).toEqual(held);
  });

  const route = (file: string) => ({ method: 'GET', path: '/x', file, line: 1, why: 'w', checks: ['csrf'] });
  it.each([
    ['its check, among others', { checks: ['csrf', 'object-ownership'], routes: [route('z.js')] }, 'object-ownership', UNSURE],
    ['its file, for another check', { checks: ['csrf'], routes: [route('z.js'), route('api/pay.js')] }, 'object-ownership', UNSURE],
    ['neither', { checks: ['csrf'], routes: [route('z.js')] }, 'object-ownership', HOLDS],
    ['neither, in a list cut short', { checks: ['csrf'], routes: [route('z.js')], unlisted: 3 }, 'object-ownership', UNSURE],
    ['a check of its own', {}, 'routes-not-judged', UNSURE],
  ])('reads what Kerckhoffs did not judge: %s', (_what, more, check, held) => {
    const f = finding('routes-not-judged', at('package.json'), { notJudged: { what: 'routes', framework: 'Koa', ...more } }, 'kerckhoffs');
    expect(heldIn(report('kerckhoffs', [f]), { check, file: 'api/pay.js' })).toEqual(held);
  });

  it('is unsure of what a rule file has taken out: the file itself, or the check on a route it calls public', () => {
    for (const exclude of [['api/pay.js'], ['api'], ['api/']]) expect(heldIn(report('erlang', [], { scope: { exclude } }), LOCK)).toEqual({ state: 'unsure', why: 'erlang.config.json leaves it out' });
    expect(heldIn(report('erlang', [], { scope: { exclude: ['ap'] } }), LOCK)).toEqual(HOLDS);
    const word = finding('owner-word', at('api/pay.js'), { word: { says: 'public', route: 'GET /x', checks: ['unauthenticated-read'] } }, 'kerckhoffs');
    expect(heldIn(report('kerckhoffs', [word]), { check: 'unauthenticated-read', file: 'api/pay.js' })).toEqual({ state: 'unsure', why: 'kerckhoffs.config.json calls a route in it public' });
    expect(heldIn(report('kerckhoffs', [word]), { check: 'csrf', file: 'api/pay.js' })).toEqual(HOLDS);
  });

  it('is unsure when the tool has a note of its own about the file, and not for one of nearly the same name', () => {
    expect(heldIn(report('kerckhoffs', [], { checks: { csrf: { notes: ['api/pay.js: minified, skipped'] } } }), LOCK)).toEqual(UNSURE);
    expect(heldIn(report('erlang', [], { scope: { exclude: [], notes: ['x (api/pay.js:3)'] } }), LOCK)).toEqual(UNSURE);
    for (const n of ['api/pay.json: skipped', 'web/api/pay.js: skipped', 'xapi/pay.js']) expect(heldIn(report('erlang', [], { checks: { a: { notes: [n] } } }), LOCK), n).toEqual(HOLDS);
  });

  it('is unsure of a report it cannot take apart', () => {
    for (const text of ['{', 'null', '{"findings":7}', '{"findings":[7]}']) expect(heldIn(text, LOCK), text).toEqual(UNSURE);
  });
});
