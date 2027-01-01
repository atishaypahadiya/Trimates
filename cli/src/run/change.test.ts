import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { changesOf, commitMessage, readyOf, shownSaid } from './change.js';

const f = (over: Partial<Finding> = {}): Finding => ({ rule: 'no-timeout', severity: 'medium', file: 'api/pay.js', line: 1, message: 'm', ...over });
const edit = (replace: string) => ({ file: 'api/pay.js', line: 1, column: 1, length: 1, replace });

describe('one change per cause', () => {
  it('puts findings with the same edits in one change, whatever their check', () => {
    expect(changesOf([f({ ready: [edit('a')] }), f({ rule: 'csp-missing', file: 'x.js', ready: [edit('a')] }), f({ rule: 'nosniff', file: 'y.js', ready: [edit('b')] })])).toEqual([[0, 1], [2]]);
  });

  it('puts findings of one check with one cause in one change, and keeps other checks and other causes apart', () => {
    const cause = { file: 'tokens.css', line: 4 };
    expect(changesOf([f({ file: 'a.css', cause }), f({ file: 'b.css' }), f({ file: 'c.css', cause }), f({ rule: 'other', file: 'c.css', cause }), f({ file: 'a.css', cause: { ...cause, line: 9 } })])).toEqual([[0, 2], [1], [3], [4]]);
  });

  it('joins two changes when a finding belongs to both', () => {
    const cause = { file: 'tokens.css', line: 4 };
    expect(changesOf([f({ rule: 'a', ready: [edit('x')] }), f({ rule: 'b', cause }), f({ rule: 'b', cause, ready: [edit('x')] })])).toEqual([[0, 1, 2]]);
  });

  it('brings each edit once, and none when no finding has any', () => {
    expect(readyOf([f({ ready: [edit('a')] }), f({ ready: [edit('a'), edit('b')] }), f()])).toEqual([edit('a'), edit('b')]);
    expect(readyOf([f()])).toBeUndefined();
  });

  it('names the check and the place in the commit, the cause when it is known, and how many more places there are', () => {
    const cause = { file: 'tokens.css', line: 4 };
    expect(commitMessage(f())).toBe('Fix no-timeout in api/pay.js:1');
    expect(commitMessage(f({ cause }), f({ file: 'b', cause }))).toBe('Fix no-timeout in tokens.css:4');
    expect(commitMessage(f({ design: { head: 'h', change: 'c', pages: [], rest: 'why' } }))).toBe('Mend part of no-timeout in api/pay.js:1');
    expect(commitMessage(f(), f({ rule: 'nosniff', file: 'GET /', line: undefined }))).toBe('Fix no-timeout, nosniff in api/pay.js:1 and 1 more place');
  });
});

describe('what was seen, as sentences', () => {
  it('says each kind in words of its own', () => {
    expect(shownSaid({ kind: 'answer', who: 'nobody', route: 'GET /orders', came: 200, must: { is: 'turned-away' } })).toBe('On a running copy, GET /orders asked by someone who is not signed in was answered 200. Once it is fixed, the app must turn this request away, and neither show nor change anything for it.');
    expect(shownSaid({ kind: 'answer', who: 'B', route: 'GET /orders', came: 'none', must: { status: 404 } })).toBe('On a running copy, GET /orders asked by another signed-in person got no answer. Once it is fixed, the answer must be 404.');
    expect(shownSaid({ kind: 'count', route: 'GET /orders', of: 'statements', one: { rows: 1, number: 2 }, many: { rows: 50, number: 51 } })).toBe('On a running copy, GET /orders sent 2 database statements with 1 row in the table and 51 with 50 rows. Once it is fixed, the number must not grow with the rows, and the answer must hold the same rows as before.');
    expect(shownSaid({ kind: 'count', route: 'POST /orders', of: 'writes', one: { rows: 1, number: 1 }, many: { rows: 50, number: 50 } })).toMatch(/^On a running copy, POST \/orders sent 1 database write with 1 row/);
    expect(shownSaid({ kind: 'count', route: 'GET /orders', of: 'calls', one: { rows: 1, number: 1 }, many: { rows: 50, number: 50 } })).toMatch(/^On a running copy, GET \/orders made 1 call with 1 row/);
    expect(shownSaid({ kind: 'answer', who: 'A', route: 'POST /orders', came: 201, must: { is: 'own-value' } })).toBe('On a running copy, POST /orders asked by a signed-in person was answered 201. Once it is fixed, the app must work this value out from its own data, whatever the request says.');
    expect(shownSaid({ kind: 'answer', who: 'nobody', came: 200, must: { is: 'needs-setting' } })).toBe('On a running copy, the app started with a setting missing. Once it is fixed, the app must refuse to start without this setting, and say which one.');
    expect(shownSaid({ kind: 'page', what: 'font-size', value: 13.5, scale: [12, 14] })).toBe('On the page, font-size measured 13.5. Once it is fixed, it must be one of 12, 14.');
  });
});
