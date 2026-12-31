import { describe, expect, it } from 'vitest';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { placeholder, strongValue as inGuest, madeFor, mayChoose as mayInGuest, moreFor, switchValue as switchInGuest, undecided as undecidedInGuest, weakens as weakensInGuest } from '../../vmrun/guest/start.mjs';
import { madeUpValue } from './apps.js';
import { mayChoose, strongValue, switchValue, undecided, weakens } from './weakens.js';

const WEAK: [string, string][] = [
  ['AUTH_ENABLED', 'false'], ['RATE_LIMIT_ENABLED', '0'], ['ENABLE_CSRF', 'off'], ['AUTH_DISABLED', 'true'], ['DISABLE_AUTH', '1'], ['SKIP_AUTH', 'yes'], ['BYPASS_LOGIN', 'true'],
  ['ALLOW_DEV_DEFAULTS', 'true'], ['ALLOW_INSECURE', 'true'], ['COOKIE_SECURE', 'false'], ['EMAIL_VERIFICATION', 'false'], ['NODE_ENV', 'development'], ['NODE_TLS_REJECT_UNAUTHORIZED', '0'], ['MOCK_AUTH', 'true'], ['CAPTCHA_ENABLED', 'False'], ['ENABLE_SSRF_GUARD', 'false'],
  ['ENABLE_APOLLO_SANDBOX', 'true'], ['GRAPHQL_INTROSPECTION', 'true'], ['ENABLE_PLAYGROUND', '1'], ['DISABLE_INTROSPECTION', 'false'], ['DEV_MODE', 'true'], ['DEBUG', '1'], ['DEMO_LOGIN', 'true'], ['NO_SANDBOX', 'true'],
  ['DISABLE_AUTH_DEV', 'true'], ['SKIP_AUTH_IN_DEV', '1'], ['MOCK_AUTH_DEBUG', 'true'], ['ENABLE_AUTH_IN_DEV', 'false'], ['DISABLE_DEV_LOGIN', 'false'], ['CODE_SANDBOX_ENABLED', 'false'], ['PLUGIN_SANDBOX', '0'],
];
const FINE: [string, string][] = [
  ['AUTH_ENABLED', 'true'], ['AUTH_DISABLED', 'false'], ['RATE_LIMIT_MAX', '100'], ['AUTH_SECRET', 'trimates-made-up-0123456789abcdef'], ['SALES_ENABLED', 'false'], ['DB_SSL', 'false'], ['SMTP_SECURE', 'false'], ['MINIO_USE_SSL', 'false'],
  ['NODE_ENV', 'production'], ['LOG_LEVEL', 'info'], ['AUTHOR', 'off'], ['CORS_ORIGIN', 'http://localhost:3000'],
  ['ENABLE_APOLLO_SANDBOX', 'false'], ['DISABLE_PLAYGROUND', 'true'], ['PAY_SANDBOX', 'true'], ['CODE_SANDBOX_ENABLED', 'true'], ['SANDBOX_ENABLED', 'false'], ['DISABLE_AUTH_DEV', 'false'], ['AUTH_DEBUG_DISABLED', 'true'], ['DEBUG', 'app:*'], ['DEMO_PASSWORD', 'x'], ['DISABLE_BACKGROUND', '1'],
];

describe('a setting that would make the copy weaker than the app', () => {
  it('is known by its name and its value, whichever way round the name is written', () => {
    expect(WEAK.filter(([n, v]) => !weakens(n, v))).toEqual([]);
    expect(FINE.filter(([n, v]) => weakens(n, v))).toEqual([]);
  });

  it('is never made up, by the Mac or in the VM', () => {
    const switches = ['AUTH_ENABLED', 'RATE_LIMIT_ENABLED', 'ENABLE_CSRF', 'AUTH_DISABLED', 'DISABLE_AUTH', 'ENABLE_CAPTCHA', 'LOGIN_DISABLED', 'SALES_ENABLED', 'ENABLE_BETA'];
    for (const n of switches) for (const v of [madeUpValue(n, []), placeholder(n, [])]) expect([n, v, weakens(n, v)]).toEqual([n, v, false]);
    expect([madeUpValue('AUTH_ENABLED', []), madeUpValue('DISABLE_AUTH', []), madeUpValue('SALES_ENABLED', [])]).toEqual(['true', 'false', 'false']);
  });

  it('is never turned on where only its name says it opens something, though the project may', () => {
    for (const n of ['PAY_SANDBOX', 'SKIP_MIGRATIONS', 'ALLOW_SIGNUP', 'MOCK_PAYMENTS', 'DISABLE_BACKGROUND']) expect([n, weakens(n, 'true'), mayChoose(n, 'true'), mayChoose(n, 'false'), switchValue(n) ?? 'false']).toEqual([n, false, false, true, 'false']);
    expect([mayChoose('DISABLE_INTROSPECTION', 'true'), mayChoose('SALES_ENABLED', 'true')]).toEqual([true, true]);
    expect(['BYPASS_TOKEN', 'MOCK_API_URL', 'DEMO_PASSWORD', 'USE_FILE'].map(switchValue)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('is left out where a sandbox may hold code in or only be a place to try things', () => {
    for (const n of ['SANDBOX_ENABLED', 'ENABLE_SANDBOX', 'SANDBOX']) expect([n, undecided(n), undecidedInGuest(n), placeholder(n, []), mayChoose(n, 'true'), mayChoose(n, 'false')]).toEqual([n, true, true, undefined, false, false]);
    for (const n of ['PAY_SANDBOX', 'CODE_SANDBOX_ENABLED', 'ENABLE_APOLLO_SANDBOX', 'NO_SANDBOX']) expect([n, undecided(n), undecidedInGuest(n)]).toEqual([n, false, false]);
    expect(moreFor('"SANDBOX_ENABLED" must be one of [false, true]', {}, {}, { reshaped: new Set(), spared: true })).toEqual({});
  });

  it('is no address of a stand-in that takes anyone’s word for who they are', () => {
    expect([weakens('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099'), weakensInGuest('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099'), placeholder('FIREBASE_AUTH_EMULATOR_HOST', [])]).toEqual([true, true, undefined]);
    expect(moreFor('FIREBASE_AUTH_EMULATOR_HOST must be a valid URL', {}, {}, { reshaped: new Set(), spared: true })).toEqual({});
  });

  it('is told by one rule in both places', () => {
    for (const n of ['PAY_SANDBOX', 'SKIP_MIGRATIONS', 'DEV_MODE', 'BYPASS_TOKEN', 'USE_CACHE', 'AUTH_ENABLED', 'PLAIN']) expect([n, switchInGuest(n), mayInGuest(n, 'true')]).toEqual([n, switchValue(n), mayChoose(n, 'true')]);
    for (const [n, v] of [...WEAK, ...FINE]) expect([n, inGuest(n), weakensInGuest(n, v)]).toEqual([n, strongValue(n), weakens(n, v)]);
  });

  it('is not given in the VM either, for a form it needs or a value its log lists', () => {
    expect(madeFor({ shapes: { DISABLE_AUTH: 'number', WORKERS: 'number' } })).toEqual({ WORKERS: '1' });
    const more = (log: string) => moreFor(log, {}, {}, { reshaped: new Set(), spared: true });
    expect(more('"NODE_ENV" must be one of [development, production]')).toEqual({ NODE_ENV: 'production' });
    expect(more('"AUTH_ENABLED" must be one of [false, true]')).toEqual({ AUTH_ENABLED: 'true' });
  });
});
