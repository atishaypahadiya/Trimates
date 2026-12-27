import { describe, expect, it } from 'vitest';
import { knownChecks } from '../inspectors/report.js';
import { goBack } from './board.js';
import { routePlace, type Source } from './coverage.js';

const src = (file: string, ...lines: string[]): Source => ({ file, lines });

describe('where a route is written', () => {
  it('is the file a framework gives its path, or the line that names it', () => {
    const files = [src('app/(shop)/api/orders/[id]/route.ts', 'const x = 1;', 'export async function PATCH() {}'), src('pages/api/pay.ts', 'export default h;'), src('src/a.js', "app.get('/health', h);", "app.post('/health', h);")];
    expect(['PATCH /api/orders/:id', 'POST /api/pay', 'POST /health', 'GET /nowhere'].map((r) => routePlace(files, r))).toEqual([{ file: 'app/(shop)/api/orders/[id]/route.ts', line: 2 }, { file: 'pages/api/pay.ts', line: 1 }, { file: 'src/a.js', line: 2 }, undefined]);
  });
  it('is found by the end of its path in a router mounted elsewhere, and is not guessed between two', () => {
    const users = src('src/users.js', "r.get('/:id', h);");
    expect(routePlace([users], 'GET /api/users/:id')).toEqual({ file: 'src/users.js', line: 1 });
    expect(routePlace([users, src('src/shops.js', "r.get('/:id', h);")], 'GET /api/users/:id')).toBeUndefined();
  });
});

describe('what the checks say of a problem a model found', () => {
  const known = [{ rules: ['csrf'], quiet: [{ file: 'a.js', line: 3, route: 'GET /', reason: 'reads-only' }] }];
  const checks = [{ inspector: 'kerckhoffs' as const, result: { status: 'pass' as const, counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, findings: [], known, ms: 0, raw: [] } }];
  it('does not take GET / for every route that starts with it', () => {
    expect(goBack('csrf', 'GET / can be called.', [], checks)).toEqual({ back: 'disputed', said: 'reads-only' });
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
