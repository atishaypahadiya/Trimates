import { expect, it } from 'vitest';
import type { ProvedFinding } from '../run/types.js';
import type { CommitFiles } from '../run/commit-files.js';
import { readBeside } from '../run/ready.js';
import { keySeenSaid, offeredIn } from './offers.js';

const EDITS = [{ file: 'a.js', line: 1, column: 1, length: 0, replace: 'x' }];
const OFFER = { changes: 'c', why: 'w', may: [], edits: EDITS };
const found = (rule: string, line: number, over: Partial<ProvedFinding> = {}): ProvedFinding => ({ inspector: 'kerckhoffs', rule, severity: 'medium', file: 'a.js', line, message: 'm', proof: { state: 'proved' }, ...over });

it('asks once about one offer of several findings, and holds back one of the same cause that a model would else mend', () => {
  const cause = { file: 'lib.js', line: 9 };
  const list = [found('a', 1, { offer: OFFER, cause }), found('a', 2, { cause }), found('b', 3, { offer: { ...OFFER } }), found('a', 4, { cause, ready: EDITS }), found('a', 5), found('c', 6, { offer: { ...OFFER, changes: 'other' } })];
  expect(offeredIn(list).map((g) => g.map((f) => f.line))).toEqual([[1, 3, 2], [6]]);
});

it('offers no change to a file named as one that holds credentials, in the commit or not, and says which it is', () => {
  const f = found('secret-public-prefix', 1, { file: 'web/.env.production' });
  expect(keySeenSaid(f, true)).toMatch(/^nothing was offered for it, since Trimates changes no file named as one that holds credentials, such as web\/\.env\.production\. If its value is a key, /);
  expect(keySeenSaid(f, false)).toContain('is not in the commit');
  expect(keySeenSaid(found('secret-public-prefix', 1, { file: 'src/a.js' }), true)).toContain('Kerckhoffs brings no edits for it');
  expect(keySeenSaid(found('csp-missing', 1), true)).toBeUndefined();
  expect(keySeenSaid(found('secret-in-bundle', 1, { look: 'by-hand' }), true)).toBeUndefined();
  // The wall itself: neither a fix nor an offer keeps an edit there, and the text that stands beside it is not read.
  const edits = [{ file: 'web/.env.production', line: 1, column: 1, length: 5, replace: '' }];
  let read = 0;
  const files = { files: ['web/.env.production'], read: () => (read++, 'VITE_A=b') } as unknown as CommitFiles;
  const [out] = readBeside([{ ...f, ready: edits, offer: { ...OFFER, edits } }], files, '');
  expect([out!.ready, out!.offer, read]).toEqual([undefined, undefined, 0]);
});
