import { describe, expect, it } from 'vitest';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { placeholder, strongValue as inGuest } from '../../vmrun/guest/start.mjs';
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
    for (const [n] of [...WEAK, ...FINE]) expect([n, inGuest(n)]).toEqual([n, strongValue(n)]);
  });
});
