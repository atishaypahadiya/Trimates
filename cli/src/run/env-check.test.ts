import { describe, expect, it } from 'vitest';
import { checkAt, checksIn, keyPairsIn } from './env-check.js';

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
});
