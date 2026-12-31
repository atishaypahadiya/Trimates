import { describe, expect, it } from 'vitest';
import type { Finding, ReadyEdit } from '../inspectors/types.js';
import { MAX_SAID, offerIn, offersFirst, setApart } from './offers.js';

const edit = (replace: string): ReadyEdit => ({ file: 'api/list.js', line: 1, column: 1, length: 3, replace });
const found = (rule: string, ready?: ReadyEdit[], over: Partial<Finding> = {}): Finding => ({ rule, severity: 'medium' as const, file: 'api/list.js', line: 1, message: 'm', ...(ready ? { ready } : {}), ...over });
const OFFER = { changes: 'A list shows 50 rows.', why: 'It grows with the shop.', may: [{ route: 'GET /list', part: 'body' as const }], edits: [edit('x')] };
const offerOf = (f: ReturnType<typeof found>) => setApart(f).offer;

describe('an offer a check hands over', () => {
  it('is read whole, or refused with why', () => {
    expect(offerIn(OFFER)).toEqual({ offer: OFFER });
    expect(offerIn({ ...OFFER, may: [] })).toEqual({ offer: { ...OFFER, may: [] } });
    for (const [bad, why] of [
      ['words', 'it could not be read'],
      [{ ...OFFER, run: 'x' }, 'it could not be read'],
      [{ ...OFFER, changes: ' ' }, 'it does not say what changes for the users'],
      [{ ...OFFER, why: undefined }, 'it does not say why'],
      [{ ...OFFER, changes: 'two\nlines' }, 'it does not say what changes for the users in one short line'],
      [{ ...OFFER, why: 'x'.repeat(MAX_SAID + 1) }, 'it does not say why in one short line'],
      [{ ...OFFER, why: 'turned \u202e round' }, 'it does not say why in one short line'],
      [{ ...OFFER, may: undefined }, 'it does not say which answers it may alter'],
      [{ ...OFFER, edits: [] }, 'it brings no edits Trimates can read'],
      [{ ...OFFER, edits: undefined }, 'it brings no edits Trimates can read'],
      [{ ...OFFER, may: [{ route: 'GET /list', part: 'everything' }] }, 'it does not say which answers it may alter'],
    ] as const)
      expect(offerIn(bad), JSON.stringify(bad)).toEqual({ refused: expect.stringContaining(why) });
  });
});

describe('an edit of a tool that changes what users get', () => {
  it('is an offer, in words with the numbers of the edit itself', () => {
    expect(offerOf(found('unbounded-query', [edit('Math.min(Math.max(Number(req.query.n) || 50, 1), 200)')]))).toEqual({
      changes: 'A list shows at most 200 rows, and 50 when no number is asked for.',
      why: 'One request can ask for the whole table, which is slow for everyone.',
      may: [],
      edits: [edit('Math.min(Math.max(Number(req.query.n) || 50, 1), 200)')],
    });
    expect(offerOf(found('memory-growth', [edit('\n  if (seen.size > 10_000) seen.delete(seen.keys().next().value);')]))!.changes).toContain('10,000 entries');
    expect(offerOf(found('retry-policy', [edit('2')]))!.changes).toContain('after 3 attempts');
    expect(offerOf(found('per-row-writes', [edit('await db.row.updateMany({ where: { id: { in: ids } } });')]))!.changes).toContain('no longer gives an error');
  });

  it('is still one when its edit reads in a way Trimates does not know, never a fix unasked', () => {
    for (const rule of ['unbounded-query', 'memory-growth']) expect(offerOf(found(rule, [edit('other(1)')])), rule).toBeDefined();
  });

  it('is none where users get the same, or where there are no edits', () => {
    expect(offerOf(found('per-row-writes', [edit('await db.row.createMany({ data: rows });')]))).toBeUndefined();
    expect(offerOf(found('retry-policy', [edit('exponentialDelay')]))).toBeUndefined();
    expect(offerOf(found('blocking-work', [edit('await x')]))).toBeUndefined();
    expect(offerOf(found('unbounded-query'))).toBeUndefined();
    const fix = found('blocking-work', [edit('await x')]);
    expect(setApart(fix)).toEqual(fix);
  });

  it('stands apart from the edits of a fix, where nothing that puts those in can reach it', () => {
    expect(setApart(found('unbounded-query', [edit('x')]))).not.toHaveProperty('ready');
  });

  it('is said in one short line each', () => {
    for (const f of [found('unbounded-query', [edit('x')]), found('unbounded-query', [edit('Math.min(Math.max(Number(q) || 50, 1), 200)')]), found('memory-growth', [edit('x > 10_000')]), found('retry-policy', [edit('2')]), found('per-row-writes', [edit('a.deleteMany(x)')])]) expect(offerIn(offerOf(f))).toEqual({ offer: offerOf(f) });
  });
});

it('asks the most severe first, then what a user feels first', () => {
  const list = [found('a', [], { sort: 'stray' }), found('b', [], { severity: 'high', sort: 'slow' }), found('c'), found('d', [], { sort: 'crash' }), found('e', [], { severity: 'high', sort: 'hole' })];
  expect([...list].sort(offersFirst).map((f) => f.rule)).toEqual(['e', 'b', 'd', 'a', 'c']);
});
