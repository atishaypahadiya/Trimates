import { describe, expect, it } from 'vitest';
import { choiceIn, exampleShapes } from './env-shape.js';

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

  // From an independent review: the key ID took the PEM the comment meant for the private key below it.
  it('gives a comment\'s form to the one setting under it, never to the first of several', () => {
    expect(Object.fromEntries(exampleShapes('# Download the .p8 key from Apple (-----BEGIN PRIVATE KEY-----)\nAPNS_KEY_ID=\nAPNS_TEAM_ID=\nAPNS_PRIVATE_KEY=\n').shapes)).toEqual({});
    expect(Object.fromEntries(exampleShapes('# The .p8 key from Apple (-----BEGIN PRIVATE KEY-----)\nAPNS_PRIVATE_KEY=\n\nAPNS_KEY_ID=\n').shapes)).toEqual({ APNS_PRIVATE_KEY: 'pem' });
  });

  it('gives no form to a sample longer than the VM makes', () => {
    const long = 'Ab1+'.repeat(200);
    expect(exampleShapes(`BIG=${long}\nSMALL=${'Ab1+'.repeat(100)}\n`).shapes).toEqual(new Map([['SMALL', 'base64:300']]));
  });

  // Relay 012, from ducktors: a setting with a fixed list gets one of its values, never a made-up word.
  it('reads the default or first allowed value from the schema next to a setting', () => {
    const ducktors = "export const STORAGE_PROVIDERS = {\n  LOCAL: 'local',\n  S3: 'S3',\n} as const\nconst schema = Type.Object({\n    STORAGE_PROVIDER: Type.Optional(\n      Type.Enum(STORAGE_PROVIDERS, { default: STORAGE_PROVIDERS.LOCAL }),\n    ),\n    STORAGE_PATH: Type.Optional(Type.String()),\n})";
    expect(choiceIn('STORAGE_PROVIDER', ducktors)).toBe('local');
    expect(choiceIn('STORAGE_PROVIDER', ducktors.replace("default: STORAGE_PROVIDERS.LOCAL", 'x: 1').replace("LOCAL: 'local',\n  S3: 'S3'", "S3: 'S3',\n  LOCAL: 'local'"))).toBe('S3');
    expect(choiceIn('STORAGE_PATH', ducktors)).toBeUndefined();
    expect(choiceIn('MODE', 'const Env = z.object({ MODE: z.enum(["dev", "prod"]), PORT: z.coerce.number() })')).toBe('dev');
    expect(choiceIn('MODE', 'Joi.object({ MODE: Joi.string().valid("blue", "green").required() })')).toBe('blue');
    expect(choiceIn('MODE', 'cleanEnv(process.env, { MODE: str({ choices: ["a", "b"], default: "b" }) })')).toBe('b');
    expect(choiceIn('MODE', 'properties: { MODE: { type: "string", enum: ["x", "y"] } }')).toBe('x');
    expect(choiceIn('MODE', 'enum Mode { A = "alpha", B = "beta" }\nconst s = { MODE: Type.Enum(Mode) }')).toBe('alpha');
    // Only a plain value reaches the app: nothing with spaces, quotes or a shell's characters.
    expect(choiceIn('MODE', 'const s = { MODE: z.enum(["a b; rm -rf ~", "x"]) }')).toBeUndefined();
    expect(choiceIn('MODE', 'const s = { OTHER: z.enum(["a"]) }')).toBeUndefined();
    // A default alone, or one that is not in the list, is never taken: it could be a real value from the code.
    expect(choiceIn('MODE', 'const s = { MODE: z.string().default("hunter2") }')).toBeUndefined();
    expect(choiceIn('MODE', 'cleanEnv(process.env, { MODE: str({ choices: ["a", "b"], default: "zzz" }) })')).toBe('a');
    // Long runs of spaces near the name stay quick.
    const t0 = Date.now();
    choiceIn('MODE', `const s = { MODE: Type.Enum(E) }\nconst E${' '.repeat(50_000)}:${' '.repeat(50_000)}x`);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('reads how a real value begins from a sample that says so, and no beginning from a plain word', () => {
    expect(Object.fromEntries(exampleShapes('PAY_KEY=pay_...\nHOOK_SECRET=hook_xxxx\nBOT_KEY=sk-<your key>\nNAME=my_app\n').shapes)).toEqual({ PAY_KEY: 'text:32:pay_', HOOK_SECRET: 'text:32:hook_', BOT_KEY: 'text:32:sk-' });
  });
});
