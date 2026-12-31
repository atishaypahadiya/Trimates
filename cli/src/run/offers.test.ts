import { describe, expect, it } from 'vitest';
import type { Finding, ReadyEdit } from '../inspectors/types.js';
import { MAX_SAID, offerIn, offersFirst, setApart, whyOf } from './offers.js';
import { ASKS_FIRST } from './unasked.js';

const edit = (replace: string): ReadyEdit => ({ file: 'api/list.js', line: 1, column: 1, length: 3, replace });
const found = (rule: string, ready?: ReadyEdit[], over: Partial<Finding> = {}): Finding => ({ rule, severity: 'medium' as const, file: 'api/list.js', line: 1, message: 'm', ...(ready ? { ready } : {}), ...over });
const OFFER = { changes: 'A list shows 50 rows.', why: 'It grows with the shop.', may: [{ route: 'GET /list', part: 'body' as const }], edits: [edit('x')] };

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

describe('an edit of a tool that changes what somebody gets back', () => {
  it('is an offer for every check on the list, in the words of the list and of the finding', () => {
    for (const [tool, rules] of Object.entries(ASKS_FIRST))
      for (const [rule, changes] of Object.entries(rules)) {
        const f = setApart(tool as 'erlang', found(rule, [edit('x')]));
        expect(f.offer, rule).toEqual({ changes, may: [], edits: [edit('x')] });
        // Apart from the edits of a fix, where nothing that puts those in can reach it.
        expect(f).not.toHaveProperty('ready');
      }
  });

  it('has the message of its finding as its reason, in one short line, hidden before it is cut', () => {
    const secret = 'hunter2hunter2hunter2';
    const hide = (s: string) => s.replaceAll(secret, '[hidden]');
    const why = whyOf({ rule: 'r', message: `one\n\u202etwo ${'x'.repeat(400)}` }, hide);
    expect(offerIn({ ...OFFER, why })).toEqual({ offer: { ...OFFER, why } });
    expect(whyOf({ rule: 'r', message: `${'x'.repeat(MAX_SAID - 10)} ${secret} on` }, hide)).not.toContain('hunter2');
    expect(whyOf({ rule: 'r', message: ' ' }, hide)).toBe('r');
  });

  it('is none for another check, another tool, or where there are no edits', () => {
    for (const [tool, f] of [['erlang', found('blocking-work', [edit('x')])], ['kerckhoffs', found('unbounded-query', [edit('x')])], ['erlang', found('unbounded-query')]] as const) expect(setApart(tool, f)).toEqual(f);
  });
});

it('asks the most severe first, then what a user feels first', () => {
  const list = [found('a', [], { sort: 'stray' }), found('b', [], { severity: 'high', sort: 'slow' }), found('c'), found('d', [], { sort: 'crash' }), found('e', [], { severity: 'high', sort: 'hole' })];
  expect([...list].sort(offersFirst).map((f) => f.rule)).toEqual(['e', 'b', 'd', 'a', 'c']);
});
