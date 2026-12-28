import { describe, expect, it } from 'vitest';
import { knownChecks } from '../inspectors/report.js';
import { goBack } from './board.js';
import { withoutComments } from './evidence.js';
import { coverageFor, routePlaces, type Source } from './coverage.js';

const src = (file: string, ...lines: string[]): Source => ({ file, lines });

describe('where a route is written', () => {
  it('is the file a framework gives its path, or the line that names it', () => {
    const files = [src('app/(shop)/api/orders/[id]/route.ts', 'const x = 1;', 'export async function PATCH() {}'), src('pages/api/pay.ts', 'export default h;'), src('src/a.js', "app.get('/health', h);", "app.post('/health', h);")];
    expect(['PATCH /api/orders/:id', 'POST /api/pay', 'POST /health', 'GET /nowhere'].map((r) => routePlaces(files, r))).toEqual([[{ file: 'app/(shop)/api/orders/[id]/route.ts', line: 2 }], [{ file: 'pages/api/pay.ts', line: 1 }], [{ file: 'src/a.js', line: 2 }], []]);
  });
  const users = src('src/users.js', "r.get('/:id', h);", "r.get('/', h);");
  const shops = src('src/shops.js', "r.get('/:id', h);", "r.get('/', h);");
  const app = src('src/app.js', "import users from './users.js';", "const { shops } = require('./shops');", "app.use('/api/users', signedIn, users);", "inside.register(shops, { prefix: '/shops' });");
  it('is found by the end of its path in a router mounted elsewhere, and is every place it can be when the mount is not seen', () => {
    expect(routePlaces([users], 'GET /api/users/:id')).toEqual([{ file: 'src/users.js', line: 1 }]);
    expect(routePlaces([users, shops], 'GET /api/users/:id')).toEqual([{ file: 'src/users.js', line: 1 }, { file: 'src/shops.js', line: 1 }]);
    expect(routePlaces([users, shops], 'GET /')).toHaveLength(2);
  });
  it('is the one in the router that is mounted at the start of its path', () => {
    const files = [app, users, shops];
    expect(['GET /api/users/:id', 'GET /api/users', 'GET /api/shops', 'GET /api/orders'].map((r) => routePlaces(files, r))).toEqual([[{ file: 'src/users.js', line: 1 }], [{ file: 'src/users.js', line: 2 }], [{ file: 'src/shops.js', line: 2 }], []]);
    const one = [src('src/one.ts', "app.route('/a', a);", "app.route('/b', b);", "a.get('/', h);", "b.get('/', h);")];
    expect(routePlaces(one, 'GET /b')).toEqual([{ file: 'src/one.ts', line: 4 }]);
  });
  it('is found when types stand before its path, or the path is on the next line', () => {
    const files = [src('src/bills.ts', 'app.get<{ Params: { id: number } }>(', "  '/bills/:id',", '  h,', ');', "app.put<{ Body: Paid }>('/bills/:id/paid', h);")];
    expect(['GET /bills/:id', 'PUT /bills/:id/paid'].map((r) => routePlaces(files, r))).toEqual([[{ file: 'src/bills.ts', line: 1 }], [{ file: 'src/bills.ts', line: 5 }]]);
  });
  it('makes one item of each place a route can be, so none is ticked for another', () => {
    const result = { status: 'pass' as const, counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, findings: [], ms: 0, raw: [], routes: ['GET /', 'GET /gone'] };
    expect(coverageFor('kerckhoffs', [users, shops], { kerckhoffs: result }).items.map((i) => [i.what, i.file])).toEqual([['GET /', 'src/users.js'], ['GET /', 'src/shops.js'], ['GET /gone', undefined]]);
  });
});

describe('what the checks say of a problem a model found', () => {
  const known = [{ rules: ['csrf'], quiet: [{ file: 'a.js', line: 3, route: 'GET /', reason: 'reads-only' }] }];
  const checks = [{ inspector: 'kerckhoffs' as const, result: { status: 'pass' as const, counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, findings: [], known, ms: 0, raw: [] } }];
  it('does not take GET / for every route that starts with it', () => {
    expect(goBack('csrf', 'GET / can be called.', [], checks)).toEqual({ back: 'quiet', said: 'reads-only' });
    expect(goBack('csrf', 'GET /orders can be called.', [], checks)).toEqual({ back: 'silent' });
    expect(goBack('other', 'GET / can be called.', [], checks)).toEqual({ back: 'unknown' });
  });
});

describe('the checks a report lists', () => {
  it('are read by their rules, with the places they stayed quiet at', () => {
    const report = { kerckhoffs: { checks: { 'csp-missing+hsts': { judged: 0 }, csrf: { quiet: [{ method: 'POST', path: '/a', file: 'a.js', line: 2, reason: 'same-site' }, { reason: 'no place' }] }, 'Not a rule!': {}, odd: null } } };
    expect(knownChecks(JSON.stringify(report), 'kerckhoffs')).toEqual([{ rules: ['csp-missing', 'hsts'], quiet: [], judgedNothing: true }, { rules: ['csrf'], quiet: [{ file: 'a.js', line: 2, route: 'POST /a', reason: 'same-site' }] }, { rules: ['odd'], quiet: [] }]);
    expect([knownChecks('{', 'erlang'), knownChecks('{}', 'erlang')]).toEqual([[], []]);
  });
});

describe('what is left of a file without its comments', () => {
  it('keeps every other character where it was, and a mark inside a text is no comment', () => {
    const js = "get('http://a.b'); // safe\n/* safe\nsafe */ const a = `/* kept */`;\nx = /`/;\n  // safe\n";
    const left = withoutComments('a.ts', js);
    expect([left.length, left.includes('safe'), left.includes("get('http://a.b');"), left.includes('`/* kept */`')]).toEqual([js.length, false, true, true]);
    expect(withoutComments('a.sql', "select '--x'; -- safe").trim()).toBe("select '--x';");
    expect(withoutComments('a.vue', '<p>a</p><!-- safe -->').trim()).toBe('<p>a</p>');
  });
});
