import { describe, expect, it } from 'vitest';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { placeholder, strongValue as inGuest, madeFor, moreFor, weakens as weakensInGuest } from '../../vmrun/guest/start.mjs';
import { madeUpValue } from './apps.js';
import { strongValue, weakens } from './weakens.js';

const WEAK: [string, string][] = [
  ['AUTH_ENABLED', 'false'], ['RATE_LIMIT_ENABLED', '0'], ['ENABLE_CSRF', 'off'], ['AUTH_DISABLED', 'true'], ['DISABLE_AUTH', '1'], ['SKIP_AUTH', 'yes'], ['BYPASS_LOGIN', 'true'],
  ['ALLOW_DEV_DEFAULTS', 'true'], ['ALLOW_INSECURE', 'true'], ['COOKIE_SECURE', 'false'], ['EMAIL_VERIFICATION', 'false'], ['NODE_ENV', 'development'], ['NODE_TLS_REJECT_UNAUTHORIZED', '0'], ['MOCK_AUTH', 'true'], ['CAPTCHA_ENABLED', 'False'], ['ENABLE_SSRF_GUARD', 'false'],
];
const FINE: [string, string][] = [
  ['AUTH_ENABLED', 'true'], ['AUTH_DISABLED', 'false'], ['RATE_LIMIT_MAX', '100'], ['AUTH_SECRET', 'trimates-made-up-0123456789abcdef'], ['SALES_ENABLED', 'false'], ['DB_SSL', 'false'], ['SMTP_SECURE', 'false'], ['MINIO_USE_SSL', 'false'],
  ['NODE_ENV', 'production'], ['LOG_LEVEL', 'info'], ['AUTHOR', 'off'], ['CORS_ORIGIN', 'http://localhost:3000'],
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

  it('is told by one rule in both places', () => {
    for (const [n, v] of [...WEAK, ...FINE]) expect([n, inGuest(n), weakensInGuest(n, v)]).toEqual([n, strongValue(n), weakens(n, v)]);
  });

  it('is not given in the VM either, for a form it needs or a value its log lists', () => {
    expect(madeFor({ shapes: { DISABLE_AUTH: 'number', WORKERS: 'number' } })).toEqual({ WORKERS: '1' });
    const more = (log: string) => moreFor(log, {}, {}, { reshaped: new Set(), spared: true });
    expect(more('"NODE_ENV" must be one of [development, production]')).toEqual({ NODE_ENV: 'production' });
    expect(more('"AUTH_ENABLED" must be one of [false, true]')).toEqual({ AUTH_ENABLED: 'true' });
  });
});
