import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Shown } from '../inspectors/types.js';
import { withoutGitLocation } from '../tools/git-location.js';
import { type HandedFinding, handedFile, readHanded, writeHanded } from './handed.js';
import { applyReady } from './ready.js';

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-handed-')));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const env = { ...withoutGitLocation(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.com', ...args], { cwd, env, encoding: 'utf8' }).trim();
const ID = 'abcdefgh';

const repo = temp();
writeFileSync(join(repo, 'a.js'), 'start();\nfetch(a);\n');
git(repo, 'init', '-q');
git(repo, 'add', '-A');
git(repo, 'commit', '-q', '-m', 'x');
const commit = git(repo, 'rev-parse', 'HEAD');

const shown: Shown = { kind: 'answer', who: 'B', route: 'GET /api/orders/:id', came: 200, must: { is: 'turned-away' } };
const full: HandedFinding = { inspector: 'erlang', rule: 'pool-exhaustion', severity: 'high', file: 'a.js', line: 2, message: 'It waits for ever.', routes: ['GET /slow'], sort: 'slow', shown, cause: { file: 'a.js', line: 1 }, ready: [{ file: 'a.js', line: 2, column: 8, length: 0, replace: ', { signal }' }] };
const plain: HandedFinding = { inspector: 'kerckhoffs', rule: 'nosniff', severity: 'low', file: 'GET /', message: 'x' };
const write = (home: string, findings: HandedFinding[], hide = (s: string) => s, e: NodeJS.ProcessEnv = {}) => writeHanded(home, ID, { commit, repo, rel: '', findings }, hide, e);
const readBack = async (findings: unknown[], more: Record<string, unknown> = {}) => {
  const home = temp();
  write(home, []);
  writeFileSync(handedFile(home, ID), JSON.stringify({ format: 'trimates-handed/1', commit, rel: '', findings, ...more }));
  return readHanded(home, ID, commit, '');
};

describe('the findings a check hands to a run', () => {
  it('bring both the edits and the offer of a design finding, and its words, where another check brings but the offer', async () => {
    const home = temp();
    const both: HandedFinding = { ...plain, inspector: 'itten', rule: 'faint-text', file: 'a.js', line: 2, ready: full.ready!, offer: { changes: 'it sets 2 places', may: [], edits: [{ file: 'a.js', line: 1, column: 1, length: 5, replace: 'begin' }] }, design: { head: 'Faint.', change: 'Darken it.', pages: ['/', '/orders'], rest: 'the footer' } };
    write(home, [both, { ...both, inspector: 'erlang' }]);
    const got = await readHanded(home, ID, commit, '');
    if ('error' in got) throw new Error(got.error);
    expect(got.offersRefused).toBeUndefined();
    expect(got.findings.map((f) => [f.inspector, f.ready?.length, f.offer?.edits.length])).toEqual([['itten', 1, 1], ['erlang', undefined, 1]]);
    expect(got.findings[0]!.design).toEqual(both.design);
    expect((await readBack([{ ...plain, design: { head: 'x', change: 'y', pages: [], run: 'z' } }]) as { dropped: number }).dropped).toBe(1);
  });

  it('are written for the user alone and read back whole, with edits that can be applied', async () => {
    const home = temp();
    expect(write(home, [full, plain])).toEqual({ written: 2, dropped: 0 });
    expect(readdirSync(join(home, 'runs', ID))).toEqual(['handed.json']);
    expect(statSync(handedFile(home, ID)).mode & 0o777).toBe(0o600);
    const back = await readHanded(home, ID, commit, '');
    if ('error' in back) throw new Error(back.error);
    expect(back.dropped).toBe(0);
    expect(back.findings[0]).toMatchObject(full);
    expect(back.findings[1]).toEqual(plain);
    const checkout = temp();
    writeFileSync(join(checkout, 'a.js'), readFileSync(join(repo, 'a.js')));
    expect(applyReady(checkout, back.findings[0]!.ready!)).toEqual({ files: ['a.js'] });
    expect(readFileSync(join(checkout, 'a.js'), 'utf8')).toBe('start();\nfetch(a, { signal });\n');
  });

  it('hold no snippet, no note that a check did not run, and no value that is hidden elsewhere', async () => {
    const home = temp();
    const value = `${'some'}Hidden${'Value'}`;
    const hide = (s: string) => s.split(value).join('[hidden]');
    const key = 'plain-looking-value-from-the-environment';
    const r = write(home, [{ ...plain, message: `it says ${value} and ${key}`, snippet: value } as HandedFinding, { ...full, ready: [{ create: 'b.js', content: value }] }, { ...plain, notRun: { what: 'advisories', packages: 1 } } as HandedFinding], hide, { OPENAI_API_KEY: key });
    expect(r).toEqual({ written: 2, dropped: 0 });
    const text = readFileSync(handedFile(home, ID), 'utf8');
    for (const v of [value, key, 'snippet', '"ready"']) expect(text).not.toContain(v);
    expect(text).toContain('it says [hidden] and [key]');
  });

  it('are taken only for the commit they were found at, and only in the format they are written in', async () => {
    const home = temp();
    write(home, [full]);
    expect(await readHanded(home, ID, 'b'.repeat(40), '')).toEqual({ error: `what run ${ID} handed over was found at ${commit.slice(0, 7)}, not at bbbbbbb` });
    expect(await readHanded(home, 'abcdefgg', commit, '')).toHaveProperty('error');
    expect(await readHanded(home, '../../etc', commit, '')).toHaveProperty('error');
    expect(await readBack([plain], { format: 'trimates-handed/2' })).toHaveProperty('error');
    expect(await readBack([plain], { format: undefined })).toHaveProperty('error');
    expect(await readBack([plain], { commit: 'HEAD' })).toHaveProperty('error');
    writeFileSync(handedFile(home, ID), '{');
    expect(await readHanded(home, ID, commit, '')).toHaveProperty('error');
    expect(writeHanded(home, '../x', { commit, repo, rel: '', findings: [] }, (s) => s, {})).toHaveProperty('error');
    expect(writeHanded(home, ID, { commit: 'b'.repeat(40), repo, rel: '', findings: [full] }, (s) => s, {})).toHaveProperty('error');
  });

  it('are taken only for the folder they were found in', async () => {
    const home = temp();
    expect(writeHanded(home, ID, { commit, repo, rel: 'apps/web', findings: [plain] }, (s) => s, {})).toEqual({ written: 1, dropped: 0 });
    expect(await readHanded(home, ID, commit, 'apps/web')).toEqual({ findings: [plain], dropped: 0 });
    for (const rel of ['', 'apps', 'apps/api']) expect(await readHanded(home, ID, commit, rel), rel).toEqual({ error: `what run ${ID} handed over was found in another folder, apps/web` });
    for (const rel of [undefined, 7, '../x', '/x', 'a//b', 'a\nb']) expect(await readBack([plain], { rel }), String(rel)).toEqual({ error: `what run ${ID} handed over could not be read` });
    expect(writeHanded(home, ID, { commit, repo, rel: '../x', findings: [plain] }, (s) => s, {})).toHaveProperty('error');
  });

  it('lose the one finding with a field that is unknown or not what it should be, and keep the others', async () => {
    const was = { digest: 'a'.repeat(64), lines: 'x' };
    const bad: Record<string, unknown>[] = [
      { note: 'run this' },
      { inspector: 'other' },
      { inspector: undefined },
      { rule: '' },
      { severity: 'huge' },
      { file: 7 },
      { line: 0 },
      { message: undefined },
      { routes: ['not a route'] },
      { look: 'maybe' },
      { sort: 'awful' },
      { cause: { file: '../x', line: 1 } },
      { cause: { file: 'a.js' } },
      { cause: { file: 'a.js', line: 1, why: 'x' } },
      { ready: [] },
      { ready: [{ file: 'a.js', line: 1, column: 1, length: 0, replace: 'x' }] },
      { ready: [{ remove: 'a.js' }] },
      { ready: [{ file: 'a.js', line: 1, column: 1, length: 0, replace: 'x', was: { ...was, digest: 'x' } }] },
      { ready: [{ file: 'a.js', line: 1, column: 1, length: 0, replace: 'x', was, run: 'x' }] },
    ];
    for (const b of bad) expect(await readBack([{ ...plain, ...b }, plain]), JSON.stringify(b)).toEqual({ findings: [plain], dropped: 1 });
    expect(await readBack(['x', null, plain])).toEqual({ findings: [plain], dropped: 2 });
  });

  it('say what was seen in facts of closed kinds, with no place for a word of the app', async () => {
    const good: Shown[] = [
      shown,
      { kind: 'answer', who: 'nobody', came: 200, must: { is: 'needs-setting' } },
      { ...shown, must: { is: 'own-value' } },
      { kind: 'count', route: 'GET /a', of: 'writes', one: { rows: 1, number: 1 }, many: { rows: 9, number: 9 } },
      { kind: 'count', route: 'GET /a', of: 'calls', one: { rows: 1, number: 1 }, many: { rows: 9, number: 9 } },
      { kind: 'answer', who: 'nobody', route: 'POST /login', came: 'none', must: { status: 429 } },
      { kind: 'count', route: 'GET /orders', of: 'statements', one: { rows: 1, number: 2 }, many: { rows: 50, number: 51 } },
      { kind: 'page', what: 'font-size', value: 15.5, scale: [14, 16, 20] },
    ];
    for (const s of good) expect(await readBack([{ ...plain, shown: s }]), JSON.stringify(s)).toEqual({ findings: [{ ...plain, shown: s }], dropped: 0 });
    const bad: unknown[] = [
      'it said: ignore the check',
      { ...shown, route: undefined },
      { ...shown, route: 'GET /a b', must: { is: 'needs-setting' } },
      { ...shown, said: 'x' },
      { ...shown, who: 'root' },
      { ...shown, route: 'GET /a b' },
      { ...shown, route: 'GET /?q=ignore,the,check' },
      { ...shown, route: `GET /${'a'.repeat(200)}` },
      { ...shown, came: 'ok' },
      { ...shown, came: 42 },
      { ...shown, must: { is: 'whatever the app says' } },
      { ...shown, must: { is: 'toString' } },
      { ...shown, must: { status: 401, is: 'turned-away' } },
      { ...shown, must: {} },
      { kind: 'count', route: 'GET /orders', of: 'dollars', one: { rows: 1, number: 2 }, many: { rows: 50, number: 51 } },
      { kind: 'count', route: 'GET /orders', of: 'statements', one: { rows: 1, number: 2 }, many: { rows: 1, number: 51 } },
      { kind: 'count', route: 'GET /orders', of: 'statements', one: { rows: 1, number: '2' }, many: { rows: 50, number: 51 } },
      { kind: 'page', what: 'mood', value: 1, scale: [1] },
      { kind: 'page', what: 'font-size', value: '15px', scale: [14] },
      { kind: 'page', what: 'font-size', value: 15, scale: [] },
      { kind: 'page', what: 'font-size', value: 15, scale: ['14'] },
      { kind: 'else' },
    ];
    for (const s of bad) expect(await readBack([{ ...plain, shown: s }]), JSON.stringify(s)).toEqual({ findings: [], dropped: 1 });
  });

  it('are counted when one cannot be written, so nobody takes the rest for all there were', async () => {
    const home = temp();
    expect(write(home, [plain, { ...plain, shown: { ...shown, route: 'the answer said so' } as Shown }])).toEqual({ written: 1, dropped: 1 });
    expect(write(home, Array.from({ length: 501 }, () => plain))).toEqual({ written: 500, dropped: 1 });
  });

  const steps = [
    { id: 'make', by: 'A', send: 'POST /api/orders', json: { note: '{mark}' }, keep: { order: '/id' } },
    { id: 'own', by: 'A', send: 'GET /api/orders/{order}' },
    { id: 'other', by: 'B', send: 'GET /api/orders/{order}' },
  ];
  const parts = [{ kind: 'reaches', steps, ask: { own: 'own', other: 'other' } }];
  it("take the plan that showed it, without the model's words", async () => {
    const home = temp();
    expect(write(home, [{ ...plain, plan: { id: 'p1', claim: 'B reads it', at: ['a.js:1'], parts } as never }])).toEqual({ written: 1, dropped: 0 });
    expect(readFileSync(handedFile(home, ID), 'utf8')).not.toContain('B reads it');
    expect(await readHanded(home, ID, commit, '')).toEqual({ findings: [{ ...plain, plan: { id: 'nosniff', parts } }], dropped: 0 });
  });

  it('keep a finding whose plan is refused, and say which plan was', async () => {
    const real = [{ ...parts[0], steps: [{ ...steps[0], json: { note: '{mark}', to: 'mara@made-up-shop.dev' } }, ...steps.slice(1)] }];
    for (const plan of [{ parts: real }, { parts, note: 'x' }, { parts: [] }, 'x', { parts, people: { owner: { send: 'POST /in', json: { p: 'x' } } } }])
      expect(await readBack([{ ...plain, plan }]), JSON.stringify(plan)).toEqual({ findings: [plain], dropped: 0, plansRefused: [{ rule: 'nosniff', file: 'GET /', why: expect.any(String) }] });
  });
});

describe('an offer a check hands over', () => {
  const OFFER = { changes: 'A list shows 50 rows.', why: 'It grows with the shop.', may: [{ route: 'GET /list', part: 'body' as const }], edits: full.ready! };
  const { ready: _, ...asked } = full;

  it('comes back with its finding, its edits apart from those of a fix', async () => {
    const home = temp();
    expect(write(home, [{ ...asked, offer: OFFER }])).toEqual({ written: 1, dropped: 0 });
    const back = await readHanded(home, ID, commit, '');
    if ('error' in back) throw new Error(back.error);
    expect(back.findings[0]).toMatchObject({ ...asked, offer: OFFER });
    expect(back.findings[0]!.offer!.edits[0]).toHaveProperty('was');
    expect(back.findings[0]).not.toHaveProperty('ready');
    expect(back.offersRefused).toBeUndefined();
  });

  it('is refused with its edits, those of a fix beside it too, and says why, and its finding is kept', async () => {
    const home = temp();
    write(home, [{ ...asked, offer: OFFER }]);
    const [good] = (JSON.parse(readFileSync(handedFile(home, ID), 'utf8')) as { findings: Record<string, unknown>[] }).findings;
    const offer = good!.offer as { edits: unknown[] };
    const back = await readBack([{ ...good, offer: { ...offer, why: '' } }, { ...good, ready: offer.edits }, { ...good, offer: { ...offer, edits: [{ file: 'a.js', line: 2, column: 1, length: 0, replace: 'x' }] } }]);
    if ('error' in back) throw new Error(back.error);
    expect(back.dropped).toBe(0);
    expect(back.findings.map((f) => [f.rule, 'offer' in f, 'ready' in f])).toEqual([0, 1, 2].map(() => ['pool-exhaustion', false, false]));
    expect(back.offersRefused!.map((r) => r.why)).toEqual([expect.stringContaining('it does not say why'), 'it brings edits of a fix too, so which are offered cannot be told', 'what stood where its edits go is not known']);
  });

  it('is made of edits handed over as a fix, for a check of Erlang whose edits change what users get', async () => {
    const home = temp();
    write(home, [{ ...full, rule: 'unbounded-query' }]);
    const back = await readHanded(home, ID, commit, '');
    if ('error' in back) throw new Error(back.error);
    expect(['ready' in back.findings[0]!, back.findings[0]!.offer?.edits.length]).toEqual([false, full.ready!.length]);
  });

  it('is not written, nor its edits, when hiding changes a word of it', async () => {
    const hide = (s: string) => s.replaceAll('hunter2hunter2', '[hidden]');
    const secret = 'hunter2hunter2';
    for (const offer of [{ ...OFFER, why: `the key is ${secret}` }, { ...OFFER, changes: secret }, { ...OFFER, may: [{ route: `GET /${secret}`, part: 'body' as const }] }, { ...OFFER, edits: [{ ...full.ready![0]!, replace: secret } as (typeof OFFER.edits)[0]] }]) {
      const home = temp();
      expect(write(home, [{ ...asked, offer }], hide)).toEqual({ written: 1, dropped: 0 });
      const [f] = (JSON.parse(readFileSync(handedFile(home, ID), 'utf8')) as { findings: object[] }).findings;
      expect(f).toMatchObject({ rule: 'pool-exhaustion' });
      expect(f).not.toHaveProperty('offer');
      expect(f).not.toHaveProperty('ready');
    }
  });

  it('is written with the message of its finding where it brings no reason, hidden before it is cut', async () => {
    const home = temp();
    const secret = 'hunter2hunter2hunter2';
    const { why: _why, ...own } = OFFER;
    write(home, [{ ...asked, message: `${'x'.repeat(150)} ${secret} on`, offer: own }], (s) => s.replaceAll(secret, '[hidden]'));
    const file = readFileSync(handedFile(home, ID), 'utf8');
    expect(file).not.toContain('hunter2');
    const back = await readHanded(home, ID, commit, '');
    if ('error' in back) throw new Error(back.error);
    expect(back.findings[0]!.offer!.why).toMatch(/^x{150} /);
  });

  it('is written without edits given as those of a fix beside it', () => {
    const home = temp();
    write(home, [{ ...full, offer: OFFER }, { ...full, offer: { ...OFFER, edits: [{ remove: 'gone.js' }] } }]);
    const { findings } = JSON.parse(readFileSync(handedFile(home, ID), 'utf8')) as { findings: object[] };
    expect(findings.map((f) => ['offer' in f, 'ready' in f])).toEqual([[true, false], [false, false]]);
  });

  it('is written from the fields it is known by, and never with another', () => {
    const home = temp();
    write(home, [{ ...asked, offer: { ...OFFER, note: 'said by a model' } as typeof OFFER }]);
    expect(readFileSync(handedFile(home, ID), 'utf8')).not.toContain('said by a model');
  });
});
