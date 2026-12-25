import { describe, expect, it } from 'vitest';
import { exampleShapes } from './env-shape.js';

describe('the form an example file shows a setting needs', () => {
  it("leaves out what lurker's example lists only commented out, and still reads the key's form from what it says", () => {
    const lurker = [
      '# Leaving these unset is normal and correct.',
      '#',
      '# LURKER_APNS_KEY — the .p8 signing key, PEM or base64 of the PEM (base64 is what',
      '#   survives an env var; a PEM is multi-line).',
      "# LURKER_APNS_KEY_ID — Apple's key id for that .p8.",
      '#',
      '# LURKER_APNS_KEY=',
      '# LURKER_APNS_KEY_ID=',
      'PORT=3000',
    ].join('\n');
    const { shapes, optional } = exampleShapes(lurker);
    expect([...optional].sort()).toEqual(['LURKER_APNS_KEY', 'LURKER_APNS_KEY_ID']);
    expect(shapes.get('LURKER_APNS_KEY')).toBe('pem-base64');
    expect(shapes.has('PORT')).toBe(true);
  });

  it('reads openssl commands, byte counts and sample values, and leaves a name set anywhere out of the optional ones', () => {
    const text = [
      '# Generate with: openssl rand -base64 32',
      'SESSION_SECRET=',
      'ENCRYPTION_KEY= # 32 bytes, hex encoded',
      '# a 64 character hex string',
      'SIGNING_KEY=',
      'TENANT_ID=3f2c9a1e-8b7d-4c6e-9f10-2a3b4c5d6e7f',
      'HASH_SALT=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      'JWT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----"',
      'API_TOKEN=changeme',
      '# OPTIONAL_THING=',
      'OPTIONAL_THING=1',
    ].join('\n');
    const { shapes, optional } = exampleShapes(text);
    expect(Object.fromEntries(shapes)).toEqual({ SESSION_SECRET: 'base64:32', ENCRYPTION_KEY: 'hex:32', SIGNING_KEY: 'hex:32', TENANT_ID: 'uuid', HASH_SALT: 'hex:32', JWT_PRIVATE_KEY: 'pem', OPTIONAL_THING: 'number' });
    expect(optional.size).toBe(0);
    expect(exampleShapes(undefined)).toEqual({ shapes: new Map(), optional: new Set() });
  });
});
