import { pbkdf2Sync, scryptSync } from 'node:crypto';
import { expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { bcrypt, isHashOf } from '../../vmrun/guest/hashes.mjs';

// Both are of the test list of crypt_blowfish.
const FIRST = '$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW';
const SECOND = '$2a$05$CCCCCCCCCCCCCCCCCCCCC.VGOzA784oUp/Z0DY336zx7pLYAy0lwK';
const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');

it('writes the hashes others have written down', () => {
  expect(bcrypt('U*U', FIRST.slice(0, 29))).toBe(FIRST);
  expect(bcrypt('U*U*', SECOND.slice(0, 29))).toBe(SECOND);
});
it('knows a hash of the password from one of another, in the forms it reads', () => {
  const salt = Buffer.from('0123456789abcdef');
  const forms = [
    FIRST,
    `$scrypt$ln=12,r=8,p=1$${b64(salt)}$${b64(scryptSync('U*U', salt, 32, { N: 4096, r: 8, p: 1 }))}`,
    `pbkdf2:sha256:1000$${salt.toString()}$${pbkdf2Sync('U*U', salt, 1000, 32, 'sha256').toString('hex')}`,
  ];
  for (const f of forms) expect([isHashOf(f, 'U*U'), isHashOf(f, 'U*V')], f).toEqual([true, false]);
});
it('says no to a form it does not read, and to one that would take too long', () => {
  expect(isHashOf('$y$j9T$abc$def', 'U*U')).toBe(false);
  expect(isHashOf(FIRST.replace('$05$', '$20$'), 'U*U')).toBe(false);
});
