import { describe, expect, it } from 'vitest';
import { accountsFor, betterAuthAt, accountsSaid, readAccounts } from './accounts.js';

describe('two people in the copy', () => {
  it('are looked for only at routes that sign a person up or in, and only where there is a way to both', () => {
    const got = accountsFor(['POST /api/register', 'POST /api/login', 'POST /api/logout', 'POST /api/admin/login', 'POST /api/login/google', 'POST /users', 'GET /orders/:id', 'GET /orders', 'GET /files/*', 'DELETE /orders/:id'], ['src/seed.ts', 'src/seedling.md', 'prisma/seeds/users.sql', "bad seed's.ts"]);
    expect(got).toEqual({ signUp: ['/api/register'], signIn: ['/api/login'], asks: ['/orders', '/orders/0'], seeds: ['src/seed.ts', 'prisma/seeds/users.sql'] });
    expect(accountsFor(['POST /users', 'POST /sessions/password', 'GET /me'], [])).toMatchObject({ signUp: ['/users'], signIn: ['/sessions/password'] });
    expect(accountsFor(['POST /login', 'GET /me'], [])).toBeUndefined();
    expect(accountsFor(['POST /login', 'GET /me'], ['db/seed.js'])).toMatchObject({ signUp: [], seeds: ['db/seed.js'] });
    expect(accountsFor(['POST /register', 'GET /me'], ['db/seed.js'])).toBeUndefined();
  });

  it('are looked for at better-auth where the project uses it, at every path its code names', () => {
    const texts: Record<string, string> = {
      'package.json': '{"dependencies":{"better-auth":"^1.4.0"}}',
      'src/auth.ts': "export const auth = betterAuth({ basePath: '/v1/identity', emailAndPassword: { enabled: true } });",
      'src/app.ts': "app.on(['GET', 'POST'], '/auth/*', (c) => auth.handler(c.req.raw)); app.get('/author', x);",
      'src/other.ts': "fetch('/elsewhere/auth')",
      'src/app.test.ts': "auth.handler; get('/tested/auth')",
    };
    const files = { files: Object.keys(texts), read: (f: string) => texts[f], load: () => {} };
    expect(betterAuthAt(files)).toEqual(['/api/auth', '/v1/identity', '/auth', '/api/v1/identity']);
    expect(betterAuthAt({ ...files, read: (f) => (f === 'package.json' ? '{"dependencies":{"better-auth-ui":"1"}}' : texts[f]) })).toEqual([]);
    expect(accountsFor(['GET /me'], [], ['/api/auth'])).toEqual({ signUp: [], signIn: [], asks: ['/me'], seeds: [], betterAuth: ['/api/auth'] });
  });

  it('are read back as numbers and names of tables, with nothing else taken', () => {
    const read = (o: object) => readAccounts(JSON.stringify({ format: 'trimates-accounts/1', ...o }), (s) => s.replace('secret', '[hidden]'));
    expect(read({ people: 9, shut: 3, way: 'sign-up', probe: true, given: ['notes', 'a b', 4], password: 'x' })).toEqual({ people: 2, shut: 3, way: 'sign-up', probe: true, given: ['notes'] });
    expect(read({ people: 0, shut: 3, way: 'seed', probe: true, why: 'the secret' })).toEqual({ people: 0, shut: 3, probe: false, given: [], why: 'the [hidden]' });
    for (const bad of ['', '{}', 'null', '[]']) expect(readAccounts(bad, (s) => s)).toBeUndefined();
  });

  it('are told of plainly: what was tried as them, or that nobody could sign in and how much that left', () => {
    const made = { people: 2, shut: 4, way: 'sign-up' as const, probe: true, given: ['notes'] };
    const row = (rule: string, route: string, outcome: string) => ({ rule, route, outcome });
    expect(accountsSaid(made, [row('object-ownership', 'GET /notes/:id', 'seen'), row('object-ownership', 'GET /letters/:id', 'not-seen'), row('nosniff', 'GET /', 'seen'), row('csrf', 'POST /x', 'skipped')])).toBe("signed in with two accounts made in the copy by the app's own sign-up. Tried with them: object-ownership seen on GET /notes/:id, not seen on GET /letters/:id");
    expect(accountsSaid({ people: 0, shut: 4, probe: false, given: [], why: 'the app wants the account confirmed by a mail or a code first, and none reaches the VM' }, [])).toBe('nobody could sign in: the app wants the account confirmed by a mail or a code first, and none reaches the VM. 4 of the routes asked want a sign-in, and what is behind them was not tried');
    expect(accountsSaid({ ...made, probe: false }, [])).toContain('for counting rows only');
    expect(accountsSaid(undefined, [])).toContain('nobody signed in');
  });
});
