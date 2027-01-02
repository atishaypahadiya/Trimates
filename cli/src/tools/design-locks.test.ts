import { expect, it } from 'vitest';
import type { ReadLock } from '../run/lock.js';
import { notLockedSaid, partSaid } from './design-locks.js';

it('says why a file stays shut only where its name is the reason', () => {
  const files = ['ui/SecretField.vue', 'ui/Field.vue'];
  expect(partSaid('ui/SecretField.vue could not be read', files)).toBe('ui/SecretField.vue could not be read (Trimates opens a file with such a name only if it is JavaScript, TypeScript, SQL or Prisma code), and the mistake could be there too');
  expect(partSaid('ui/Field.vue could not be read', files)).toBe('ui/Field.vue could not be read, and the mistake could be there too');
});

const lock = (check: string, file: string): ReadLock => ({ by: 'itten', check, file });

it('says one reason once, however many files it kept from a lock', () => {
  const each = [lock('field-text-phone', 'a.css'), lock('field-text-phone', 'b.ejs'), lock('label-loose', 'b.ejs'), lock('label-loose', 'c.ejs'), lock('label-loose', 'd.ejs'), lock('checkbox-blue', 'a.css')].map((l) => ({ l, why: 'secrets.ts could not be read' }));
  expect(notLockedSaid(each)).toEqual(['6 locks were not written, for field-text-phone in 2 files, label-loose in 3 files and checkbox-blue in a.css. The reason for all of them: secrets.ts could not be read.']);
});

it('keeps two reasons apart, and leaves out what was locked', () => {
  const each = [{ l: lock('label-loose', 'a.ejs'), why: 'one' }, { l: lock('label-loose', 'b.ejs'), why: 'two' }, { l: lock('label-loose', 'c.ejs'), why: undefined }];
  expect(notLockedSaid(each)).toEqual(['No lock was written for label-loose in a.ejs: one.', 'No lock was written for label-loose in b.ejs: two.']);
});
