import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Carried, readCarried } from './control.js';
import { answerOther, ASKS_FIRST, askedOnOne, goesInUnasked, withoutAsked } from './unasked.js';

// The files whose edits are of a check with another name than theirs.
const CHECKS_IN: Record<string, string[]> = { 'per-item.js': ['n-plus-one', 'per-row-writes'], 'secret-in-bundle.js': ['source-map-sources'] };
const PACKAGES = new URL('../../../packages/', import.meta.url).pathname;

describe('edits that go in without a question of their own', () => {
  it('leaves out those that change what somebody gets back, and any that nobody has judged', () => {
    const f = { inspector: 'erlang' as const, rule: 'unbounded-query', severity: 'high' as const, file: 'a.js', message: 'm', ready: [{ create: 'b.js', content: '' }] };
    expect(withoutAsked('erlang', f)).toEqual({ inspector: 'erlang', rule: 'unbounded-query', severity: 'high', file: 'a.js', message: 'm' });
    expect(withoutAsked('erlang', { ...f, rule: 'new-check' }).ready).toBeUndefined();
    expect(withoutAsked('erlang', { ...f, rule: 'pool-exhaustion' }).ready).toEqual(f.ready);
    for (const [tool, rules] of Object.entries(ASKS_FIRST)) for (const rule of Object.keys(rules)) expect(goesInUnasked(tool as 'erlang', rule), rule).toBe(false);
  });

  // So that a check which begins to bring edits is judged before it goes out.
  it.each(['erlang', 'kerckhoffs'] as const)('has judged every check of %s that brings edits', (tool) => {
    const dir = join(PACKAGES, tool, 'checks');
    const brings = readdirSync(dir).filter((f) => f.endsWith('.js') && /kind: 'auto'|\b(?:enable|policy)Fix\(/.test(readFileSync(join(dir, f), 'utf8'))).flatMap((f) => (CHECKS_IN[f] ?? [f.slice(0, -3)]));
    expect(brings.length).toBeGreaterThan(4);
    expect(brings.filter((rule) => !goesInUnasked(tool, rule) && !ASKS_FIRST[tool]?.[rule])).toEqual([]);
  });
});

describe('whether an answer stayed as it was', () => {
  const f = { rule: 'n-plus-one', severity: 'high' as const, file: 'a.js', message: 'm', routes: ['GET /api/items'] };
  const fresh = (values: 'same' | 'other') => ({ 'GET /api/items': { status: [200, 200] as [number, number], changed: [], values } });
  const carried = (values: 'same' | 'other', more = {}): Carried => ({ ready: true, answers: { 'GET /api/items': { status: [200, 200], values, rows: 2, ...more } } });
  const no: Carried = { ready: false, ran: false, needs: 'the fix changes a schema, a migration or a seed' };

  it('goes by the two asked on one database where they were, whatever two copies said', () => {
    expect(answerOther(f, fresh('other'), carried('same'))).toBeUndefined();
    expect(answerOther(f, fresh('same'), carried('other'))).toEqual({ state: 'broken', reason: 'the values GET /api/items answers with, or their order, are no longer those of before the fix' });
  });

  it('takes the same from two copies when they could not be, and calls another answer there not shown, with why', () => {
    expect(answerOther(f, fresh('same'), no)).toBeUndefined();
    expect(answerOther(f, fresh('other'), no)).toEqual({ state: 'unsure', reason: 'the values GET /api/items answers with were not shown to stay the same: another copy of the app gave others, which it may make up as it starts, and Trimates could not ask the code of before and after the fix on one database, since the fix changes a schema, a migration or a seed' });
    // A VM that says nothing of it at all leaves only the two copies to go by.
    expect(answerOther(f, fresh('other'), undefined)?.state).toBe('broken');
    expect(answerOther(f, undefined, no)?.reason).toBe('nothing showed whether GET /api/items still answers with the same values');
  });

  // The usual comparison is asked on the same database then, where a kept answer of the old code says "same" too.
  it('counts no "same" of the usual comparison once the old code ran on that database and was not compared', () => {
    const ran: Carried = { ready: false, ran: true, needs: 'asking it writes' };
    expect(answerOther(f, fresh('same'), ran)).toEqual({ state: 'unsure', reason: 'nothing showed that the values GET /api/items answers with stay the same: the code of before the fix ran on the same database, where an answer of its own could be kept, and the two were not compared there, since asking it writes' });
    expect(answerOther(f, fresh('other'), ran)?.state).toBe('unsure');
    for (const c of [{ ready: true, answers: {} } as Carried, carried('same', { rows: 1 }), carried('same', { status: [500, 500] })]) expect(answerOther(f, fresh('same'), c)?.state).toBe('unsure');
    // Asked of neither there, and nothing the old code did was written.
    expect(answerOther({ ...f, routes: ['POST /api/items'] }, { 'POST /api/items': fresh('same')['GET /api/items'] }, { ready: true, answers: {} })).toBeUndefined();
  });

  it('takes no "same" from an error, one row or a route not asked there', () => {
    for (const c of [carried('same', { rows: 1 }), carried('same', { rows: undefined }), carried('same', { status: [500, 500] }), carried('same', { status: [200, 201] }), { ready: true, answers: {} } as Carried]) expect(answerOther(f, fresh('other'), c)?.state).toBe('unsure');
    expect(answerOther({ ...f, rule: 'blocking-work' }, fresh('other'), carried('same', { rows: undefined }))).toBeUndefined();
  });

  it('asks so only for a change that must leave its answer alone, and only with a plain GET', () => {
    expect(askedOnOne([f, { ...f, rule: 'missing-index', routes: ['GET /b'] }, { ...f, rule: 'blocking-work', routes: ['GET /c', 'POST /d'] }, f])).toEqual(['GET /api/items', 'GET /c']);
  });

  it('reads of the VM only what it knows, and never "ready" without both codes seen to run', () => {
    const read = (c: unknown) => readCarried(JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: {}, carried: c }));
    const answers = { 'GET /a': { status: [200, 200], changed: [], values: 'same', rows: 2, text: 'x' }, 'GET /b': { unreachable: true }, 'rm -rf': { status: [200, 200], values: 'same' }, 'GET /c': { status: [200, 200], changed: ['type'], values: 'same' } };
    expect(read({ ready: true, code: ['old', 'new'], answers })).toEqual({ ready: true, answers: { 'GET /a': { status: [200, 200], values: 'same', rows: 2 }, 'GET /c': { status: [200, 200], values: 'other' } } });
    for (const code of [undefined, ['old', 'old'], ['new', 'new'], ['old', 'new', 'x'], 'old new']) expect(read({ ready: true, code, answers })?.ready).toBe(false);
    expect(read({ ready: false, needs: 'schema', ran: false })).toEqual(no);
    // Said to have run unless the VM says plainly that it did not.
    for (const ran of [undefined, true, 'no']) expect(read({ ready: false, needs: 'schema', ran })).toEqual({ ...no, ran: true });
    expect(read({ ready: false, needs: 'say <this>', ran: false })).toEqual({ ready: false, ran: false, needs: 'the VM did not say why in words Trimates knows' });
    expect([read(undefined), readCarried(undefined), readCarried('{')]).toEqual([undefined, undefined, undefined]);
  });
});
