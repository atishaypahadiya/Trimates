import { expect, it } from 'vitest';
import { partSaid } from './design-locks.js';

it('says why a file stays shut only where its name is the reason', () => {
  const files = ['ui/SecretField.vue', 'ui/Field.vue'];
  expect(partSaid('ui/SecretField.vue could not be read', files)).toBe('ui/SecretField.vue could not be read (Trimates opens no file whose name says that it may hold a secret), and the mistake could be there too');
  expect(partSaid('ui/Field.vue could not be read', files)).toBe('ui/Field.vue could not be read, and the mistake could be there too');
});
