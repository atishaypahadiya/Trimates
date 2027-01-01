import { describe, expect, it } from 'vitest';
import { givenOf, secretsOf } from './full-strength.js';
import { accountsFor, accountsIn, lookedUpIn, accountsSaid, authSignUpsIn, betterAuthAt, firstAdminIn, readAccounts, withFirstAdmin } from './accounts.js';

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
    expect(accountsFor(['GET /me'], [], { betterAuth: ['/api/auth'] })).toEqual({ signUp: [], signIn: [], asks: ['/me'], seeds: [], betterAuth: ['/api/auth'] });
  });

  it('are looked for at a sign-up of a plugin, with the administrator the app makes first, and at a route that makes people', () => {
    const texts: Record<string, string> = {
      'package.json': '{"dependencies":{"better-auth":"^1.4.0"}}',
      'src/auth.ts': "import { createAuthEndpoint } from 'better-auth/api';\nexport const a = createAuthEndpoint(\n  '/house/register', {});\nexport const b = createAuthEndpoint('/house/reset-register', {});\nexport const c = createAuthEndpoint('/house/list', {});",
      'src/config.ts': "export const c = { mail: process.env.HOUSE_ADMIN_EMAIL ?? 'root@house.test', word: process.env.HOUSE_ADMIN_PASSWORD, smtp: process.env.SMTP_ADMIN_EMAIL };",
      'src/other.ts': 'const { ADMIN_USERNAME, DB_ROOT_USER, DB_ROOT_PASSWORD } = process.env;',
      'src/setup.test.ts': "process.env.ADMIN_EMAIL = 'x'; process.env.ADMIN_PASSWORD = 'y';",
    };
    const files = { files: Object.keys(texts), load: () => {}, read: (f: string) => texts[f] };
    expect(authSignUpsIn(files)).toEqual(['/house/register']);
    expect(firstAdminIn(files)).toEqual({ email: 'HOUSE_ADMIN_EMAIL', password: 'HOUSE_ADMIN_PASSWORD' });
    expect(firstAdminIn({ ...files, files: ['src/other.ts'] })).toBeUndefined();
    const admin = { email: 'ADMIN_EMAIL', password: 'ADMIN_PASSWORD' };
    expect(accountsFor(['POST /login', 'POST /admin/users', 'POST /users/:id', 'GET /me'], [], { admin })).toEqual({ signUp: [], signIn: ['/login'], asks: ['/me'], seeds: [], admin, makes: ['/admin/users'] });
    expect(accountsFor(['POST /user', 'GET /me'], [])).toMatchObject({ signUp: ['/user'], signIn: [] });
  });

  it('take no route that pays for one that signs in, so an app that makes people at once is asked', () => {
    expect(accountsFor(['POST /api/user', 'POST /api/subscription/stripe/checkout-session', 'GET /me'], [])).toMatchObject({ signUp: ['/api/user'], signIn: [] });
    expect(accountsFor(['POST /register', 'POST /session', 'GET /me'], [])).toMatchObject({ signIn: ['/session'] });
  });
  it('are told which field of a sign-up the code looks up in a table of its own, and never an invitation or a key', () => {
    const on = (text: string, path = 'src/auth/signup.ts') => lookedUpIn({ files: [path], load: () => undefined, read: () => text });
    const one = [{ field: 'site', table: 'site', column: 'homeUrl' }];
    expect(on('const { email, site: siteUrl } = req.body;\nawait prisma.site.findFirst({ where: { homeUrl: siteUrl } });')).toEqual(one);
    expect(on('const row = await db.site.findUnique({ where: { homeUrl: req.body.site } });')).toEqual(one);
    expect(on("const { site } = await c.req.json();\nawait db.select().from(site_).where(eq(site_.homeUrl, site));")).toEqual([{ ...one[0], table: 'site_' }]);
    expect(on('const { inviteCode, ticket } = req.body;\nawait prisma.invite.findFirst({ where: { code: inviteCode } });\nawait prisma.ticket.findFirst({ where: { token: ticket } });')).toEqual([]);
    // What comes from elsewhere is no field of the request.
    expect(on('const site = settings.site;\nawait prisma.site.findFirst({ where: { homeUrl: site } });')).toEqual([]);
    expect(on('const { site } = req.body;\nawait prisma.site.findFirst({ where: { homeUrl: site } });', 'src/orders.ts')).toEqual([]);
    expect(accountsFor(['POST /register', 'POST /login', 'GET /me'], [], { looked: one })).toMatchObject({ looked: one });
  });

  it('are looked for where the app mails a code, and not at one for a password, a phone or a second step', () => {
    const at = (posts: string[]) => accountsFor([...posts.map((p) => `POST ${p}`), 'GET /me'], [])?.codes;
    expect(at(['/api/auth/request-login-code', '/api/auth/verify-login-code'])).toEqual({ ask: ['/api/auth/request-login-code'], take: ['/api/auth/verify-login-code'] });
    expect(at(['/auth/magic-link', '/auth/magic-link/verify'])).toEqual({ ask: ['/auth/magic-link'], take: ['/auth/magic-link/verify'] });
    expect(at(['/register', '/login', '/verify-email', '/resend-verification-email'])).toMatchObject({ ask: ['/resend-verification-email'], take: ['/verify-email'] });
    for (const p of ['/auth/send-reset-link', '/auth/send-phone-code', '/auth/2fa/send-code', '/invites/send-link', '/orders/send-email/:id']) expect(at([p, '/register', '/login']), p).toBeUndefined();
  });
  it('give a mailed code also where people sign up or in, and where things are made only when the code is for making one', () => {
    const at = (...routes: string[]) => accountsFor([...routes, 'GET /me'], [])?.codes;
    expect(at('POST /auth/request-code', 'POST /signup', 'POST /login', 'POST /houses')).toMatchObject({ also: ['/signup', '/login'] });
    const made = at('POST /auth/request-creation-code', 'POST /houses', 'POST /houses/:slug/rooms', 'POST /payments', 'POST /contact', 'GET /houses/:slug/rooms', 'GET /houses/:slug/rooms/:id');
    expect(made).toMatchObject({ also: ['/houses'], own: ['/houses/:slug/rooms'] });
    expect(at('POST /register', 'POST /login', 'POST /verify-email')).toEqual({ ask: [], take: ['/verify-email'] });
  });
  it("are told of with the project's own command, which gets the same made-up values by names of Trimates", () => {
    const more = accountsIn({ files: ['README.md'], read: () => 'KEY_PASSWORD=x node cli.js create-user boss@house.example --admin', load: () => {} });
    expect(more.admin).toMatchObject({ email: 'TRIMATES_ADMIN_EMAIL', password: 'TRIMATES_ADMIN_PASSWORD', by: { said: 'node cli.js create-user' } });
    const env = withFirstAdmin({ env: {} as Record<string, string> }, { email: 'ADMIN_EMAIL', password: 'ADMIN_PASSWORD', by: more.admin!.by! }).env;
    expect(env.TRIMATES_ADMIN_PASSWORD).toBe(env.ADMIN_PASSWORD);
    expect(env.TRIMATES_ADMIN_EMAIL).toBe(env.ADMIN_EMAIL);
    const made = { people: 2, shut: 4, way: 'sign-up' as const, probe: true, given: [] };
    expect(accountsSaid({ ...made, own: { exit: 0, in: true } }, [])).toContain('nothing they may do is told as open to others');
    expect(accountsSaid({ ...made, own: { exit: 2, in: false } }, [])).toContain('it ended with exit 2, and was not tried another way');
  });
  it('are given values of Trimates for the administrator the app makes, in place of any the project has', () => {
    const admin = { email: 'ADMIN_EMAIL', password: 'ADMIN_PASSWORD' };
    const recipe: { env: Record<string, string>; shapes: Record<string, number>; start: string } = { env: { PORT: '1', ADMIN_EMAIL: 'root@house.test' }, shapes: { ADMIN_PASSWORD: 1, JWT_SECRET: 2 }, start: 'x' };
    const set = withFirstAdmin(recipe, admin);
    expect(set).toMatchObject({ start: 'x', env: { PORT: '1', ADMIN_EMAIL: 'trimates@example.invalid' } });
    expect(set.env.ADMIN_PASSWORD).toMatch(/^trimates-made-up-Aa1![0-9a-f]{16}$/);
    expect(set.shapes).toEqual({ JWT_SECRET: 2 });
    expect(withFirstAdmin(recipe, undefined)).toBe(recipe);
    // Told of by its name, as every secret made up for a copy.
    expect(givenOf(set, {}).map((g) => g.name)).not.toContain('ADMIN_PASSWORD');
    expect(secretsOf(set)).toContain('ADMIN_PASSWORD');
  });

  it('are read back as numbers and names of tables, with nothing else taken', () => {
    const read = (o: object) => readAccounts(JSON.stringify({ format: 'trimates-accounts/1', ...o }), (s) => s.replace('secret', '[hidden]'));
    expect(read({ people: 9, shut: 3, way: 'sign-up', probe: true, given: ['notes', 'a b', 4], password: 'x' })).toEqual({ people: 2, shut: 3, way: 'sign-up', probe: true, given: ['notes'] });
    expect(read({ people: 0, shut: 3, way: 'seed', probe: true, why: 'the secret' })).toEqual({ people: 0, shut: 3, probe: false, given: [], why: 'the [hidden]' });
    expect(read({ people: 1, shut: 3, way: 'admin', rights: ['a', 'c', 7] })).toEqual({ people: 1, shut: 3, way: 'admin', rights: ['a'], probe: false, given: [] });
    for (const bad of ['', '{}', 'null', '[]']) expect(readAccounts(bad, (s) => s)).toBeUndefined();
  });

  it('are told of plainly: what was tried as them, or that nobody could sign in and how much that left', () => {
    const made = { people: 2, shut: 4, way: 'sign-up' as const, probe: true, given: ['notes'] };
    const row = (rule: string, route: string, outcome: string) => ({ rule, route, outcome });
    expect(accountsSaid(made, [row('object-ownership', 'GET /notes/:id', 'seen'), row('object-ownership', 'GET /letters/:id', 'not-seen'), row('nosniff', 'GET /', 'seen'), row('csrf', 'POST /x', 'skipped')])).toBe("signed in with two accounts made in the copy by the app's own sign-up. Tried with them: object-ownership seen on GET /notes/:id, not seen on GET /letters/:id. No role of theirs was found in the copy's tables");
    expect(accountsSaid({ ...made, roles: { a: 'ADMIN' } }, [])).toContain("In the copy's tables the role of the first is ADMIN, and of the second not said");
    expect(accountsSaid({ people: 0, shut: 4, probe: false, given: [], why: 'the app wants the account confirmed by a mail or a code first, and Trimates could not do that' }, [])).toBe('nobody could sign in: the app wants the account confirmed by a mail or a code first, and Trimates could not do that. 4 of the routes asked want a sign-in, and what is behind them was not tried');
    expect(accountsSaid({ ...made, probe: false }, [])).toContain('for counting rows only');
    expect(accountsSaid(undefined, [])).toContain('nobody signed in');
  });
});
