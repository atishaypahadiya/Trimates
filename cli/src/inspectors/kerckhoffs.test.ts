import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { type FakeInspectorPlan, fakeInspector, report1 } from '../test/fake-inspectors.js';
import { KERCKHOFFS, parseKerckhoffs, retellKerckhoffs } from './kerckhoffs.js';
import { readReport } from './report.js';
import { inspect } from './runner.js';
import { countOf } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// Made up here, so no key-shaped text sits in the source.
const letters = (n: number) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
const stripe = `sk_live_${letters(99)}`;
const session = randomBytes(16).toString('hex');

// A Kerckhoffs that slipped: its words quote the value, as its own check would refuse to.
const slipped = report1([
  { check: 'secret-in-repo', severity: 'error', file: '.env', line: 1, column: 19, message: `.env:1 holds ${stripe} in STRIPE_SECRET_KEY, and the file is committed.`, kerckhoffs: { basis: 'value', stands: 'committed', variable: 'STRIPE_SECRET_KEY', secret: { issuer: 'stripe', kind: 'secret key', test: false, prefix: 'sk_live_', length: stripe.length } } },
  { check: 'secret-in-repo', severity: 'warning', file: '.env', line: 2, message: `.env:2 sets SESSION_SECRET to ${session}, and the file is not committed yet, but no .gitignore rule keeps it out of the next git add.`, kerckhoffs: { basis: 'name', stands: 'uncommitted', variable: 'SESSION_SECRET' } },
  { check: 'secret-in-history', severity: 'error', file: 'config/old.env', message: `A key ${stripe} was committed in a1b2c3d.`, kerckhoffs: { basis: 'value', secret: { issuer: 'stripe', kind: 'secret key', prefix: 'sk_live_', length: stripe.length } } },
  { check: 'rls-disabled', severity: 'error', file: 'supabase/migrations/001.sql', line: 2, message: 'Row-level security is off on public.payouts.' },
]);

describe('what Kerckhoffs read only in part', () => {
  it('is said beside the findings, and nothing is said for a report without it', () => {
    const scope = { partly: 3, short: ['an error handler was read in part (steps), so what it answers may not be known: src/app.ts:12', 'this loop was followed for one round only: src/a.ts:4, src/b.ts:9'] };
    const read = parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { scope } })) });
    expect(read.partial).toBe('3 places were read in part: an error handler was read in part (steps), so what it answers may not be known: src/app.ts:12; this loop was followed for one round only: src/a.ts:4, src/b.ts:9');
    expect(read.status).toBe('pass');
    expect(parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([])) }).partial).toBeUndefined();
    expect(parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { scope: { partly: 0, short: [] } } })) }).partial).toBeUndefined();
    expect(parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { scope: { partly: '2' } } })) }).partial).toBeUndefined();
    expect(parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { scope: { partly: 1 } } })) }).partial).toBe('1 place was read in part');
    const partial = parseKerckhoffs({ code: 3, lines: [], report: JSON.stringify(report1([], { status: 'partial', reason: 'a file was too big', kerckhoffs: { scope: { partly: 2, short: ['x\u001b[31m: a.ts:1'] } } })) });
    expect(partial.partial).toBe('a file was too big; 2 places were read in part: x [31m: a.ts:1');
  });
});

describe('the list of what Kerckhoffs did not read', () => {
  const read = (scope: unknown, over = {}) => parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { ...over, kerckhoffs: { scope } })) });
  const SHALLOW = 'the commits before the oldest in this shallow clone were never fetched, so a key committed in them was not looked for: in CI, use actions/checkout with fetch-depth: 0; in a local clone, run git fetch --unshallow';
  it('has each place with its reason, and says plainly that old commits were missing', () => {
    const r = read({ partly: 3, short: [SHALLOW, 'this loop was followed for one round only: src/a.ts:4, src/b.ts'] });
    expect(r.notRead).toEqual([{ by: 'kerckhoffs', why: "the old commits weren't there", files: [] }, { by: 'kerckhoffs', why: 'this loop was followed for one round only', files: ['src/a.ts:4', 'src/b.ts'] }]);
    expect(r.partial).toContain("the old commits weren't there, so a key committed in them was not looked for");
    expect(r.partial).not.toContain('clone');
  });
  it.each<[string, unknown, object?]>([
    ['the places are cut short', { partly: 7, short: ['x: a.ts:1, b.ts:1, c.ts:1, d.ts:1, e.ts:1, and 2 more'] }],
    ['fewer are named than counted', { partly: 3, short: ['x: a.ts:1'] }],
    ['a reason names no place', { partly: 1, short: ['something was not read'] }],
    ['the count is missing', { short: ['x: a.ts:1'] }],
    ['the whole report is partial', { partly: 1, short: ['x: a.ts:1'] }, { status: 'partial', reason: 'a file was too big' }],
  ])('is missing when %s', (_, scope, over) => {
    const r = read(scope, over);
    expect(r.partial).toBeTruthy();
    expect(r.notRead).toBeUndefined();
  });

  it('takes every place from the whole list, where the short one stops at five', () => {
    const at = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((f) => `src/${f}.ts:1`);
    const LOOP = 'this loop was followed for one round only';
    const OLD = 'the commits before the oldest in this shallow clone were never fetched, so a key committed in them was not looked for';
    const read = (inPart: unknown, partly = 8) => parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { scope: { partly, short: [OLD, `${LOOP}: ${at.slice(0, 5).join(', ')}, and 2 more`], inPart } } })) }).notRead;
    expect(read([{ why: OLD, at: [] }, { why: LOOP, at }])).toEqual([{ by: 'kerckhoffs', why: "the old commits weren't there", files: [] }, { by: 'kerckhoffs', why: LOOP, files: at }]);
    // A list that names fewer places than were counted, a reason with no place, or one that cannot be read says nothing.
    for (const bad of [undefined, 'x', [{ why: OLD, at: [] }, { why: LOOP, at: at.slice(1) }], [{ why: OLD, at: [] }, { why: LOOP, at: [] }], [{ why: OLD, at: [] }, { why: LOOP, at: [...at.slice(1), 7] }], [{ why: OLD, at: [] }, { why: LOOP, at: [...at.slice(1), 'somewhere'] }]]) expect(read(bad)).toBeUndefined();
  });
});

describe('how many routes Kerckhoffs saw', () => {
  const seen = (kerckhoffs: Record<string, unknown>) => parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs })) }).routesSeen;
  it('is each method and path once, past what a fix run compares, 0 for none, and unknown where the report does not say', () => {
    const many = Array.from({ length: 620 }, (_, i) => ({ method: 'GET', path: `/a/${i}` }));
    expect(seen({ routes: [...many, many[0]!] })).toBe(620);
    expect(seen({ routes: many.slice(0, 500), routesTotal: 620 })).toBe(620);
    expect(seen({ routes: [] })).toBe(0);
    expect(seen({})).toBeUndefined();
  });
  it('and those with no address to ask it at', () => {
    const apart = (routesApart: unknown) => parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { routes: [], routesApart } })) }).routesApart;
    expect([apart(3), apart(0), apart('3'), apart(undefined)]).toEqual([3, undefined, undefined, undefined]);
  });
  it('and how many it followed to the end, or nothing where the numbers cannot be so', () => {
    const followed = (routesFollowed: unknown) => parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([], { kerckhoffs: { routesFollowed } })) }).routesFollowed;
    expect(followed({ of: 9, toTheEnd: 7, withDoubt: 2 })).toEqual({ of: 9, toTheEnd: 7, withDoubt: 2 });
    for (const odd of [undefined, null, 'x', { of: 9 }, { of: 1, toTheEnd: 7, withDoubt: 2 }, { of: 9, toTheEnd: 1, withDoubt: 2 }, { of: 9, toTheEnd: -1, withDoubt: -2 }]) expect(followed(odd)).toBeUndefined();
  });
});

describe("a Kerckhoffs finding about a secret, in Trimates' words", () => {
  it('says where, what kind and a masked fingerprint, from fields that hold no part of the value, and none of its own words', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(slipped) });
    expect(r.findings.map((f) => [f.rule, f.file, f.line, f.message])).toEqual([
      ['secret-in-repo', '.env', 1, 'Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed. Rotate it, then keep it out of the repository.'],
      ['secret-in-repo', '.env', 2, 'Sets SESSION_SECRET, whose name says it is secret, to a value. The file is not committed yet, and no .gitignore rule keeps it out. Rotate it, then keep it out of the repository.'],
      ['secret-in-history', 'config/old.env', undefined, "Holds a secret key (stripe): sk_live_… (107 characters). It is in the repository's history. Rotate it, then keep it out of the repository."],
      // A finding about no secret keeps its words, hidden and scrubbed by the runner as any text is.
      ['rls-disabled', 'supabase/migrations/001.sql', 2, 'Row-level security is off on public.payouts.'],
    ]);
    const all = JSON.stringify(r);
    for (const v of [stripe, session, stripe.slice(0, 12)]) expect(all).not.toContain(v);
  });

  it('shows a prefix only when it is a short fixed opening, at most half the secret and leaving 8 characters unsaid, and a field that is not what it should be not at all', () => {
    const told = (secret: Record<string, unknown>, more: Record<string, unknown> = {}) =>
      parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(report1([{ check: 'secret-in-repo', severity: 'error', file: 'a.env', line: 1, message: 'x', kerckhoffs: { basis: 'value', secret, ...more } }])) }).findings[0]!.message;
    expect(told({ kind: 'access key ID', issuer: 'aws', prefix: 'AKIA', length: 20 })).toMatch(/^Holds an access key ID \(aws\): AKIA… \(20 characters\)\./);
    // The prefix is most of it, says more than its opening, or leaves under 8 characters unsaid.
    expect(told({ kind: 'token', prefix: letters(12), length: 20 })).toMatch(/^Holds a token: … \(20 characters\)\./);
    expect(told({ kind: 'token', prefix: `sk_${letters(30)}=`, length: 200 })).toMatch(/^Holds a token: … \(200 characters\)\./);
    expect(told({ kind: 'token', prefix: 'tok_', length: 10 })).toMatch(/^Holds a token: … \(10 characters\)\./);
    // A kind, an issuer or a name that is not shaped like one is left out; a length that is not one says nothing.
    expect(told({ kind: `key ${stripe}`, issuer: 'Stripe Inc!', length: 'long' }, { variable: `A=${session}` })).toBe('Holds a secret. Rotate it, then keep it out of the repository.');
    expect(told({ kind: 'secret key', issuer: 'stripe', test: true, prefix: 'sk_test_', length: 107 })).toMatch(/^Holds a secret key \(stripe\), a test key: sk_test_… \(107 characters\)\./);
  });

  it('is told the same way in what Kerckhoffs printed, and a line about a secret with no finding to match says none of its words', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(slipped) });
    const printed = [
      `error   secret-in-repo  .env:1  .env:1 holds ${stripe} in STRIPE_SECRET_KEY, and the file is committed.`,
      `error   secret-in-repo  .env:9  .env:9 holds ${stripe} too.`,
      'error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off on public.payouts.',
      'complete: 4 finding(s). Report: ../report.json',
    ];
    expect(retellKerckhoffs(printed, r.findings)).toEqual([
      'error   secret-in-repo  .env:1  Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed. Rotate it, then keep it out of the repository.',
      'error   secret-in-repo  .env:9  A secret was found; what was printed about it is not shown.',
      'error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off on public.payouts.',
      'complete: 4 finding(s). Report: ../report.json',
    ]);
    // A run that never got to its findings has its lines told in no words of Kerckhoffs' either, whatever check.
    expect(retellKerckhoffs([printed[0]!, `error   dockerfile  Dockerfile:3  ARG STRIPE_SECRET_KEY=${stripe}`], [])).toEqual([
      'error   secret-in-repo  .env:1  A secret was found; what was printed about it is not shown.',
      'error   dockerfile  Dockerfile:3  What was printed is not shown: no report says whether it is about a secret.',
    ]);
  });

  it('is told from what was printed when the report cannot be read, in fixed words only', () => {
    const r = parseKerckhoffs({ code: 1, lines: [`error   secret-in-repo  .env:1  .env:1 holds ${stripe}, and the file is committed.`], report: '{"schema":' });
    expect(r.findings).toMatchObject([{ rule: 'secret-in-repo', file: '.env', line: 1, message: 'Holds a secret. The file is committed. Rotate it, then keep it out of the repository.' }]);
    expect(JSON.stringify(r)).not.toContain(stripe);
  });

  it('gives where each secret is, for Trimates to read and hide, and nothing for a finding about no secret', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(slipped) });
    expect(r.located).toEqual([
      { file: '.env', line: 1, column: 19, prefix: 'sk_live_', length: 107 },
      { file: '.env', line: 2 },
    ]);
  });
});

describe('a Kerckhoffs scan of a project with secrets committed, through Trimates', () => {
  // A project with a committed .env and a key in its code, and a Kerckhoffs that says every value back: in
  // its findings, its printed lines and its notes.
  function careless(plan: FakeInspectorPlan = {}) {
    const home = temp('home');
    const project = join(home, 'shop');
    mkdirSync(join(project, '.git'), { recursive: true });
    mkdirSync(join(project, 'src'));
    const password = `Pw-${letters(14)}`;
    const url = `postgres://app:${password}@db.${letters(12).toLowerCase()}.example.co:5432/app`;
    const inCode = `sk_live_${letters(40)}`;
    const code = `const client = new StripeClient('${inCode}');`;
    writeFileSync(join(project, '.env'), `STRIPE_SECRET_KEY=${stripe}\nSESSION_SECRET=${session}\nDATABASE_URL=${url}\n`);
    writeFileSync(join(project, 'src', 'pay.ts'), `${code}\n`);
    const report = report1(
      [
        { check: 'secret-in-repo', severity: 'error', file: '.env', line: 1, column: 19, message: `.env:1 holds ${stripe}, and the file is committed.`, kerckhoffs: { basis: 'value', stands: 'committed', variable: 'STRIPE_SECRET_KEY', secret: { issuer: 'stripe', kind: 'secret key', prefix: 'sk_live_', length: stripe.length } } },
        { check: 'secret-in-repo', severity: 'warning', file: '.env', line: 2, message: `.env:2 sets SESSION_SECRET to ${session}.`, kerckhoffs: { basis: 'name', variable: 'SESSION_SECRET' } },
        { check: 'secret-in-repo', severity: 'error', file: 'src/pay.ts', line: 1, column: code.indexOf(inCode) + 1, message: `src/pay.ts:1 holds ${inCode}.`, kerckhoffs: { basis: 'value', secret: { issuer: 'stripe', kind: 'secret key', prefix: 'sk_live_', length: inCode.length } } },
        // A finding about no secret that quotes one anyway: its words are kept, with every value in them hidden.
        { check: 'rls-disabled', severity: 'error', file: 'supabase/migrations/001.sql', line: 2, message: `Anyone can read public.payouts, which the app reaches at ${url} with ${inCode}.` },
      ],
      { status: 'partial', reason: `.env.local could not be read; the last value seen was ${password}` },
    );
    const fake = fakeInspector(temp('k'), {
      report,
      exit: 1,
      lines: [`error   secret-in-repo  .env:1  .env:1 holds ${stripe}, and the file is committed.`, `error   secret-in-repo  src/pay.ts:1  src/pay.ts:1 holds ${inCode}.`, `debug: connecting with ${url}`, `debug: key in code ${inCode}`],
      printFrom: [join(project, '.env')],
      ...plan,
    });
    const streamed: string[] = [];
    const inspection = inspect({ adapter: KERCKHOFFS, path: fake.program, target: project, env: { PATH: fake.path }, home, trimatesHome: join(home, '.trimates'), onLine: (l) => streamed.push(l) });
    return { inspection, streamed, values: [stripe, session, url, password, inCode] };
  }

  it('lets no value come back: not in a finding, a note, a line it printed or one streamed to the screen, while the key names and the file do', async () => {
    const { inspection, streamed, values } = careless();
    const r = await inspection.done;
    expect(r.status).toBe('findings');
    expect(r.findings.map((f) => `${f.file}:${f.line} ${f.message}`)).toEqual([
      '.env:1 Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed. Rotate it, then keep it out of the repository.',
      '.env:2 Sets SESSION_SECRET, whose name says it is secret, to a value. Rotate it, then keep it out of the repository.',
      'src/pay.ts:1 Holds a secret key (stripe): sk_live_… (48 characters). Rotate it, then keep it out of the repository.',
      'supabase/migrations/001.sql:2 Anyone can read public.payouts, which the app reaches at [hidden] with [hidden].',
    ]);
    expect(r.partial).toBe('.env.local could not be read; the last value seen was [hidden]');
    expect(r.raw).toEqual([
      'error   secret-in-repo  .env:1  Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed. Rotate it, then keep it out of the repository.',
      'error   secret-in-repo  src/pay.ts:1  Holds a secret key (stripe): sk_live_… (48 characters). Rotate it, then keep it out of the repository.',
      'debug: connecting with [hidden]',
      'debug: key in code [hidden]',
      '[hidden]',
      '[hidden]',
      '[hidden]',
    ]);
    expect(streamed).toEqual(r.raw);
    const all = JSON.stringify({ r, streamed });
    for (const v of values) expect(all).not.toContain(v);
    expect(all).toContain('STRIPE_SECRET_KEY');
  });

  it('says what Kerckhoffs read only in part, though the scan is complete', () => {
    const report = (short: unknown) => JSON.stringify(report1([], { kerckhoffs: { scope: { partly: 4, short } } }));
    const parsed = (short: unknown) => parseKerckhoffs({ code: 0, lines: [], report: report(short) } as never) as { status: string; partial?: string };
    expect(parsed(['a', 'b', 'c', 'd'])).toMatchObject({ status: 'pass', partial: '4 places were read in part: a; b; c; d' });
    expect(parsed(['a', 7, '']).partial).toBe('4 places were read in part: a');
    expect(parsed('a').partial).toBe('4 places were read in part');
    const uncounted = JSON.stringify(report1([], { kerckhoffs: { scope: { short: ['a'] } } }));
    expect(parseKerckhoffs({ code: 0, lines: [], report: uncounted } as never)).toMatchObject({ status: 'pass', partial: 'read in part: a' });
  });

  it('lets no value come back from a scan stopped before its report, though no finding says where one is', async () => {
    const { inspection, streamed, values } = careless({ hang: true });
    await new Promise((resolve) => setTimeout(resolve, 400));
    // It has printed every line and runs on: they are held, since what is to be hidden is known only once it ends.
    expect(streamed).toEqual([]);
    inspection.stop();
    const r = await inspection.done;
    expect(r.ended).toBe('stopped');
    // The .env's values were read before it started; the key in its code, which no finding placed, is hidden by
    // its shape.
    const all = JSON.stringify(r);
    for (const v of values) expect(all).not.toContain(v);
    expect(r.raw).toContain('debug: key in code [hidden]');
    expect(r.raw[0]).toBe('error   secret-in-repo  .env:1  A secret was found; what was printed about it is not shown.');
  });

  it('takes a private key out of what it printed as it comes, so one longer than the lines kept is not left without its first line', async () => {
    const body = Array.from({ length: 2100 }, () => randomBytes(48).toString('base64'));
    const { inspection } = careless({ lines: ['-----BEGIN PRIVATE KEY-----', ...body, '-----END PRIVATE KEY-----', 'done'] });
    const r = await inspection.done;
    expect(r.raw).toContain('[private key hidden]');
    expect(r.raw.at(-1)).toBe('[hidden]');
    const all = r.raw.join('\n');
    for (const line of body) expect(all).not.toContain(line);
  });
});

describe('a Kerckhoffs check that did not run', () => {
  const parse = (kerckhoffs: Record<string, unknown>) =>
    parseKerckhoffs({ code: 0, lines: [], report: JSON.stringify(report1([{ check: 'object-ownership', severity: 'info', file: 'apps/resolver/package.json', line: 18, message: 'Routes in Hono are not read.', kerckhoffs }])) }).findings[0]!;

  it('is marked with what it left unjudged, as Kerckhoffs wrote it', () => {
    expect(parse({ notJudged: { what: 'routes', framework: 'Hono' } }).notRun).toEqual({ what: 'routes', framework: 'Hono' });
    expect(parse({ notJudged: { what: 'advisories', packages: 607 } }).notRun).toEqual({ what: 'advisories', packages: 607 });
  });

  it('says how many checks and routes one note for a package stands for', () => {
    const route = { method: 'POST', path: '/x', file: 'apps/api/src/index.ts', line: 3, why: 'a', checks: ['csrf'] };
    const note = { what: 'routes', framework: 'Hono', project: 'apps/api', checks: ['csrf', 'deny-by-default'] };
    expect(parse({ notJudged: { ...note, routes: [route, { ...route, why: 'b' }, { ...route, path: '/y' }], unlisted: 4 } }).notRun).toEqual({ what: 'routes', framework: 'Hono', app: 'apps/api', checks: 2, left: 6 });
    expect(parse({ notJudged: note }).notRun).toEqual({ what: 'routes', framework: 'Hono', app: 'apps/api', checks: 2 });
  });

  it('takes a fault in many places apart, each in its own words, and counts it once', () => {
    const at = (file: string, message: string, more = {}) => ({ fingerprint: file, message, locations: [{ file, line: 4, column: 3 }], ...more });
    const one = { specialist: 'kerckhoffs', check: 'error-detail', severity: 'warning', message: 'a.js tells. The same is so at 2 more places: b.js:4, c.js:4.', where: { locations: [{ file: 'a.js', line: 2 }, { file: 'b.js', line: 4 }] }, kerckhoffs: { says: { plain: 'a.js tells.', others: ' The same is so at 2 more places: b.js:4, c.js:4.' }, same: [at('b.js', 'b.js tells.'), at('c.js', 'c.js tells.', { endpoints: [{ method: 'GET', route: '/c' }] })] } };
    const report = readReport(JSON.stringify({ schema: 'report/1', status: 'complete', findings: [one, { ...one, message: 'd.js tells.', where: { locations: [{ file: 'd.js', line: 1 }] }, kerckhoffs: {} }] }));
    if ('error' in report) throw new Error(report.error);
    expect(report.findings.map((f) => [f.file, f.line, f.message, f.routes, f.joined])).toEqual([
      ['a.js', 2, 'a.js tells.', undefined, 'error-detail 0'],
      ['b.js', 4, 'b.js tells.', undefined, 'error-detail 0'],
      ['c.js', 4, 'c.js tells.', ['GET /c'], 'error-detail 0'],
      ['d.js', 1, 'd.js tells.', undefined, undefined],
    ]);
    expect(countOf(report.findings).medium).toBe(2);
  });

  it('takes the advisories of one pin apart, and keeps what the first says of itself alone', () => {
    const pin = (ghsa: string) => ({ advisory: { ghsa, package: 'next', version: '14.2.1' } });
    const own = 'package-lock.json:3 pins next 14.2.1, which GHSA-a covers.';
    for (const more of ['The table has 1 more advisory for the same pin: GHSA-b.', 'The table has 2 more advisories for the same pin: GHSA-b, GHSA-c. The table also covers axios 1.6.0 (package-lock.json:9) with 1 advisory.', 'The table also covers axios 1.6.0 (package-lock.json:9) with 1 advisory.']) {
      const one = { specialist: 'kerckhoffs', check: 'dependency-advisory', severity: 'error', message: `${own} ${more}`, where: { locations: [{ file: 'package-lock.json', line: 3 }] }, kerckhoffs: { ...pin('GHSA-a'), says: { plain: own, others: ` ${more}` }, same: [{ fingerprint: 'b', message: 'It is covered by GHSA-b.', locations: [{ file: 'package-lock.json', line: 3 }] }] } };
      const report = readReport(JSON.stringify({ schema: 'report/1', status: 'complete', findings: [one] }));
      if ('error' in report) throw new Error(report.error);
      expect(report.findings.map((f) => f.message)).toEqual([own, 'It is covered by GHSA-b.']);
    }
  });

  it("is not one Kerckhoffs is unsure of, or took on the owner's word: those are for a person to look at", () => {
    expect(parse({ byHand: { framework: 'Hono', why: 'x' } })).toMatchObject({ look: 'by-hand' });
    expect(parse({ word: { says: 'public', route: 'GET /x', checks: [] } })).toMatchObject({ look: 'owner-word' });
    expect(parse({ goodPractice: true })).toMatchObject({ look: 'good-practice' });
    expect(parse({})).not.toHaveProperty('look');
  });

  it('is an ordinary finding when the mark is missing or not one Trimates knows', () => {
    for (const bad of [{}, { notJudged: { what: 'routes' } }, { notJudged: { what: 'routes', framework: 'x'.repeat(41) } }, { notJudged: { what: 'advisories', packages: -1 } }, { notJudged: { what: 'pages' } }]) expect(parse(bad).notRun, JSON.stringify(bad)).toBeUndefined();
  });
});

it('has the time to read a large app', () => {
  // A public calendar app of ordinary size took 141 s, and the limit for every check is 120.
  expect(KERCKHOFFS.timeoutMs).toBeGreaterThanOrEqual(2 * 141_000);
});
