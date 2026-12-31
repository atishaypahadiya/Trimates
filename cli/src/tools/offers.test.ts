import { expect, it } from 'vitest';
import type { ProvedFinding } from '../run/types.js';
import { offeredIn } from './offers.js';

const EDITS = [{ file: 'a.js', line: 1, column: 1, length: 0, replace: 'x' }];
const OFFER = { changes: 'c', why: 'w', may: [], edits: EDITS };
const found = (rule: string, line: number, over: Partial<ProvedFinding> = {}): ProvedFinding => ({ inspector: 'kerckhoffs', rule, severity: 'medium', file: 'a.js', line, message: 'm', proof: { state: 'proved' }, ...over });

it('asks once about one offer of several findings, and holds back one of the same cause that a model would else mend', () => {
  const cause = { file: 'lib.js', line: 9 };
  const list = [found('a', 1, { offer: OFFER, cause }), found('a', 2, { cause }), found('b', 3, { offer: { ...OFFER } }), found('a', 4, { cause, ready: EDITS }), found('a', 5), found('c', 6, { offer: { ...OFFER, changes: 'other' } })];
  expect(offeredIn(list).map((g) => g.map((f) => f.line))).toEqual([[1, 3, 2], [6]]);
});
