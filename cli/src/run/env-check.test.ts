import { describe, expect, it } from 'vitest';
import { checkAt, checksIn, decodedIn, keyPairsIn } from './env-check.js';

const by = (file: string, text: string) => Object.fromEntries(checksIn(file, text).map(({ name, line: _l, ...c }) => [name, c]));

describe('the settings an app checks before it starts', () => {
  it('reads zod: what may be missing, over several lines too, and the form of the rest', () => {
    expect(by('src/env.ts', `import { z } from 'zod';
const Flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const Hops = z.preprocess((v) => (v === '' ? 0 : v), z.coerce.number().int().min(0));
const Env = z.object({
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z
    .string()
    .default('postgresql://shop:pw@shop-db:5432/shop'),
  SESSION_SECRET: z.string().min(40),
  PAY_KEY: z.string().startsWith('pk_'),
  HOOK_SECRET: z.string().min(50).startsWith('hook_'),
  SITE: z.string().url(),
  OWNER: z.email(),
  CIPHER: z.string().regex(/^[0-9a-f]{64}$/),
  TIER: z.enum(['gold', 'silver']),
  LEAST: z.coerce.number().min(5),
  USE_CACHE: Flag,
  HOPS: Hops,
  NOTE: z.string().optional(),
  REGION: z.string(),
}).superRefine((v, ctx) => { if (!v.NOTE) ctx.addIssue({ code: 'custom' }); });
export const env = Env.parse(process.env);`)).toEqual({
      PORT: { optional: true, shape: 'number' },
      DATABASE_URL: { optional: true },
      SESSION_SECRET: { optional: false, shape: 'text:40' },
      PAY_KEY: { optional: false, shape: 'text:32:pk_' },
      HOOK_SECRET: { optional: false, shape: 'text:50:hook_' },
      SITE: { optional: false, shape: 'url' },
      OWNER: { optional: false, shape: 'email' },
      CIPHER: { optional: false, shape: 'hex:32' },
      TIER: { optional: false, choice: 'gold' },
      LEAST: { optional: false, shape: 'number:5' },
      USE_CACHE: { optional: true, choice: 'false' },
      HOPS: { optional: false, shape: 'number' },
      NOTE: { optional: true },
      REGION: { optional: false },
    });
  });

  it('reads t3-env, envalid, joi, TypeBox and class-validator', () => {
    expect(by('env.ts', `import { createEnv } from '@t3-oss/env-nextjs'; import { z } from 'zod';
export const env = createEnv({ server: { MAIL_KEY: z.string(), MAIL_HOST: z.string().default('mail') }, client: {}, shared: { NEXT_PUBLIC_URL: z.string().url() }, runtimeEnv: { MAIL_KEY: process.env.MAIL_KEY } });`)).toEqual({ MAIL_KEY: { optional: false }, MAIL_HOST: { optional: true }, NEXT_PUBLIC_URL: { optional: false, shape: 'url' } });
    expect(by('env.js', `const { cleanEnv, str, port, url } = require('envalid');
module.exports = cleanEnv(process.env, { API: url(), TOKEN: str({ desc: 'x' }), PORT: port({ default: 3000 }), MODE: str({ choices: ['fast', 'slow'] }), DEV_ONLY: str({ devDefault: 'a' }) });`)).toEqual({ API: { optional: false, shape: 'url' }, TOKEN: { optional: false }, PORT: { optional: true, shape: 'number' }, MODE: { optional: false, choice: 'fast' }, DEV_ONLY: { optional: true } });
    expect(by('env.js', `import Joi from 'joi';
export default Joi.object({ KEY: Joi.string().min(48).required(), LEVEL: Joi.string().valid('low', 'high').required(), NAME: Joi.string() }).unknown();`)).toEqual({ KEY: { optional: false, shape: 'text:48' }, LEVEL: { optional: false, choice: 'low' }, NAME: { optional: true } });
    expect(by('env.ts', `import { Type } from '@sinclair/typebox';
export const Env = Type.Object({ KEY: Type.String({ minLength: 40 }), NOTE: Type.Optional(Type.String()), SITE: Type.String({ format: 'uri' }), SIZE: Type.Number({ default: 3 }) });`)).toEqual({ KEY: { optional: false, shape: 'text:40' }, NOTE: { optional: true }, SITE: { optional: false, shape: 'url' }, SIZE: { optional: true, shape: 'number' } });
    expect(by('env.ts', `import { IsOptional, IsString, IsUrl, MinLength } from 'class-validator';
export class Env { @IsString() @MinLength(36) KEY!: string; @IsUrl() SITE!: string; @IsOptional() @IsString() NOTE?: string; @IsString() REGION: string = 'eu'; note = 1; }`)).toEqual({ KEY: { optional: false, shape: 'text:36' }, SITE: { optional: false, shape: 'url' }, NOTE: { optional: true }, REGION: { optional: true } });
  });

  it('chooses from a list no value that makes the copy weaker than the app', () => {
    expect(by('e.ts', "import { z } from 'zod'; z.object({ NODE_ENV: z.enum(['development', 'production']), AUTH_ENABLED: z.enum(['false', 'true']), NEWS: z.enum(['true', 'false']) });")).toEqual({ NODE_ENV: { optional: false, choice: 'production' }, AUTH_ENABLED: { optional: false, choice: 'true' }, NEWS: { optional: false, choice: 'false' } });
  });

  it("takes no list of a request's fields for one of settings, no code of another library, and nothing it cannot parse", () => {
    expect(checksIn('a.ts', "import { z } from 'zod'; export const Body = z.object({ name: z.string(), ID: z.string() });")).toEqual([]);
    expect(checksIn('a.ts', 'export const env = shape({ KEY: str() });')).toEqual([]);
    expect(checksIn('a.ts', "import { z } from 'zod'; z.object({ KEY: z.string(")).toEqual([]);
  });

  it('gives the form at one place, for one who points at it, and none where the line holds no such setting', () => {
    const text = "import { z } from 'zod';\nexport const E = z.object({\n  PAY_KEY: z.string().startsWith('pk_'),\n});";
    expect(checkAt('e.ts', text, 3, 'PAY_KEY')?.shape).toBe('text:32:pk_');
    expect([checkAt('e.ts', text, 2, 'PAY_KEY'), checkAt('e.ts', text, 3, 'OTHER')]).toEqual([undefined, undefined]);
  });

  it('knows two settings for the halves of one pair, by where the code hands them over', () => {
    const text = "app.register(jwt, { secret: { public: Buffer.from(env.PUB, 'base64'), private: Buffer.from(env.SIGN, 'base64') }, sign: { algorithm: 'RS256' } });".replaceAll(', private', ',\nprivate');
    expect(Object.fromEntries(keyPairsIn(text))).toEqual({ PUB: 'rsa-public-base64', SIGN: 'rsa-private-base64' });
    expect(keyPairsIn(text.replace('RS256', 'HS256')).size).toBe(0);
    expect(keyPairsIn("{ public: env.PUB, algorithm: 'ES256' }").size).toBe(0);
  });

  it('reads how long a key must be, and how it is written, from the code that decodes it', () => {
    const forms = (text: string) => Object.fromEntries(decodedIn('k.ts', text));
    // Through a function of its own, as plainspace has it: the name of the setting is nowhere near the check.
    expect(forms(`const KEY_BYTES = 32;
function decode(name: string, raw: string): Buffer {
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== KEY_BYTES) throw new Error(\`\${name} is no key\`);
  return buf;
}
function load() {
  const a = process.env.MAIL_KEY;
  const { INDEX_KEY: b } = process.env;
  return [decode('MAIL_KEY', a), decode('INDEX_KEY', b!)];
}`)).toEqual({ MAIL_KEY: 'base64:32', INDEX_KEY: 'base64:32' });
    expect(forms("const check = (raw) => { if (Buffer.from(raw, 'hex').length !== 16) throw 1; };\ncheck(process.env['A_KEY'] ?? '');")).toEqual({ A_KEY: 'hex:16' });
    expect(forms("const key = Buffer.from(env.B_KEY.trim(), 'base64url');\nif (key.byteLength != 24) throw 1;")).toEqual({ B_KEY: 'base64:24' });
  });

  it('takes no length from another buffer, one compared with nothing plain, or a value written two ways', () => {
    const size = (text: string) => decodedIn('k.ts', text).size;
    expect(size("function a() { const b = Buffer.from(process.env.A_KEY, 'hex'); return b; }\nfunction c(b) { return b.length === 32; }")).toBe(0);
    expect(size("const b = Buffer.from(process.env.A_KEY, 'hex'); if (b.length !== other.length) throw 1;")).toBe(0);
    expect(size("const b = Buffer.from(process.env.A_KEY, 'hex'); if (b.length === 0) throw 1;")).toBe(0);
    expect(size("const b = Buffer.from(process.env.A_KEY, 'utf8'); if (b.length !== 32) throw 1;")).toBe(0);
    expect(size("const h = Buffer.from(process.env.A_KEY, 'hex'); if (h.length !== 32) { const b = Buffer.from(process.env.A_KEY, 'base64'); if (b.length !== 32) throw 1; }")).toBe(0);
    expect(size('const b = Buffer.from(')).toBe(0);
  });

  it('reads code whose functions call each other in time', () => {
    const calls = Array.from({ length: 3000 }, () => 'f(raw);').join('\n');
    const from = performance.now();
    decodedIn('k.ts', `function f(raw) { ${calls}\n${'if (Buffer.from(raw, "hex").length !== 32) throw 1;\n'.repeat(1000)} }`);
    expect(performance.now() - from).toBeLessThan(3000);
  });

  it('knows the two keys web push is given for a pair, and neither when only one is a setting', () => {
    const text = "const { PUSH_PUBLIC, PUSH_PRIVATE } = process.env;\nwebpush.setVapidDetails('mailto:a@b.c', PUSH_PUBLIC, PUSH_PRIVATE);";
    expect(Object.fromEntries(decodedIn('p.ts', text))).toEqual({ PUSH_PUBLIC: 'vapid-public', PUSH_PRIVATE: 'vapid-private' });
    expect(decodedIn('p.ts', text.replace(', PUSH_PRIVATE)', ', keys.own)')).size).toBe(0);
  });
});
