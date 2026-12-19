import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gone } from '../test/fake-agents.js';
import { type FakeInspectorPlan, fakeInspector, fakeItten, ittenReport, report1 } from '../test/fake-inspectors.js';
import { ITTEN } from './itten.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import { inspect, ownCode, ownPrograms, pageAddress, readReportFile, refusedFolder } from './runner.js';
import type { InspectorAdapter } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
let server: Server;
let port: number;
beforeAll(async () => {
  server = createServer((s) => s.end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});
afterAll(() => {
  server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// A home folder with credentials in it, a project in it with a .env, and Trimates' home.
function places() {
  const home = temp('home');
  const project = join(home, 'projects', 'shop');
  const other = join(home, 'projects', 'other');
  for (const d of [join(project, '.git'), join(project, 'src'), other, join(home, '.ssh'), join(home, '.trimates', 'sessions')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(project, 'README.md'), 'hello\n');
  writeFileSync(join(project, '.env'), 'STRIPE_KEY=sk_live_x\n');
  writeFileSync(join(other, '.env'), 'OTHER=1\n');
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'PRIVATE');
  writeFileSync(join(home, '.trimates', 'sessions', 'shop.json'), '{}');
  return { home, project, other, trimatesHome: join(home, '.trimates') };
}

function run(plan: FakeInspectorPlan, more: { adapter?: InspectorAdapter; target?: string; timeoutMs?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {}) {
  const p = places();
  const fake = fakeInspector(temp('k'), { report: report1([]), ...plan });
  const inspection = inspect({ adapter: more.adapter ?? KERCKHOFFS, path: fake.program, target: more.target ?? p.project, env: { PATH: fake.path, ...more.env }, home: p.home, trimatesHome: p.trimatesHome, ...(more.timeoutMs ? { timeoutMs: more.timeoutMs } : {}), ...(more.signal ? { signal: more.signal } : {}) });
  return { ...p, fake, inspection };
}
const said = async (inspection: { done: Promise<{ raw: string[] }> }) => (await inspection.done).raw.join('\n');
const PROBE = join(homedir(), `.trimates-inspector-probe-${process.pid}`);

describe('the fence around an inspector', () => {
  it('lets it write its report and nothing else: not the project, not Trimates, not the home folder', async () => {
    const { project, trimatesHome, inspection } = (() => {
      const p = places();
      const fake = fakeInspector(temp('k'), { report: report1([]), writeTo: [join(p.project, 'src', 'fixed.ts'), join(p.project, 'README.md'), join(p.trimatesHome, 'config.json'), PROBE] });
      return { ...p, inspection: inspect({ adapter: KERCKHOFFS, path: fake.program, target: p.project, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }) };
    })();
    const r = await inspection.done;
    const out = r.raw.join('\n');
    for (const f of [join(project, 'src', 'fixed.ts'), join(project, 'README.md'), join(trimatesHome, 'config.json'), PROBE]) expect(out).toContain(`write ${f}: EPERM`);
    expect(readFileSync(join(project, 'README.md'), 'utf8')).toBe('hello\n');
    expect(existsSync(PROBE)).toBe(false);
    // The report it wrote was read: the run is a pass, not an error about a missing report.
    expect(r.status).toBe('pass');
  });

  it('keeps it from every credential Trimates refuses, but lets a security scanner read the project it scans', async () => {
    const p = places();
    const fake = fakeInspector(temp('k'), { report: report1([]), readFrom: [join(p.home, '.ssh', 'id_ed25519'), join(p.trimatesHome, 'sessions', 'shop.json'), join(p.other, '.env'), join(p.project, '.env'), join(p.project, 'README.md')] });
    const out = await said(inspect({ adapter: KERCKHOFFS, path: fake.program, target: p.project, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }));
    for (const f of [join(p.home, '.ssh', 'id_ed25519'), join(p.trimatesHome, 'sessions', 'shop.json'), join(p.other, '.env')]) expect(out).toContain(`read ${f}: EPERM`);
    // A committed .env is what it exists to find; what it says of one is scrubbed on the way back.
    expect(out).toContain(`read ${join(p.project, '.env')}: done`);
    expect(out).toContain(`read ${join(p.project, 'README.md')}: done`);
  });

  it('keeps one that does not read credentials from the project\'s .env too', async () => {
    const p = places();
    const fake = fakeInspector(temp('k'), { report: report1([]), readFrom: [join(p.project, '.env')] });
    const out = await said(inspect({ adapter: { ...KERCKHOFFS, readsSecrets: false }, path: fake.program, target: p.project, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }));
    expect(out).toContain(`read ${join(p.project, '.env')}: EPERM`);
  });

  it('cuts an offline inspector off the network, even this machine\'s own', async () => {
    expect(await said(run({ connect: port }).inspection)).toMatch(/^connect: E(PERM|ACCES)/m);
    // The same fake, not offline, connects: the fence is what refused it.
    expect(await said(run({ connect: port }, { adapter: { ...KERCKHOFFS, offline: false } }).inspection)).toContain('connect: done');
  });
});

describe('the folder it inspects', () => {
  it('is never the home folder, one above it or a credential folder: refused before anything runs', async () => {
    const p = places();
    expect(refusedFolder(p.home, p.home)).toBe("~ holds the home folder's credentials; inspect a project folder");
    expect(refusedFolder('/', p.home)).toBe("/ holds the home folder's credentials; inspect a project folder");
    expect(refusedFolder(join(p.home, '.ssh'), p.home)).toBe('~/.ssh is a credential folder, which Trimates never reads');
    expect(refusedFolder(p.project, p.home)).toBeUndefined();
    for (const target of [p.home, join(p.home, '.ssh')]) {
      const fake = fakeInspector(temp('k'), {});
      const r = await inspect({ adapter: KERCKHOFFS, path: fake.program, target, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }).done;
      expect(r.status).toBe('error');
      expect(r.error).toMatch(/^Kerckhoffs was not run: /);
      expect(fake.calls()).toEqual([]);
    }
  });
});

describe('what comes back', () => {
  it('is scrubbed of keys, in what it printed and in each finding', async () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
    const { inspection } = run({
      exit: 1,
      lines: [`found ${key} in .env`, 'token from env: ghp_tokenvalueinmyshell123'],
      // A check about no secret, so its words are kept and scrubbed; one about a secret is told in Trimates' own.
      report: report1([{ check: 'rls-disabled', severity: 'error', file: '.env', line: 2, message: `A live key ${key} is committed.` }]),
    }, { env: { GITHUB_TOKEN: 'ghp_tokenvalueinmyshell123' } });
    const r = await inspection.done;
    const all = JSON.stringify(r);
    expect(all).not.toContain(key);
    expect(all).not.toContain('ghp_tokenvalueinmyshell123');
    expect(r.findings[0]!.message).toMatch(/^A live key \[[a-z ]+\] is committed\.$/);
  });
});

// An inspector that may start other programs, so there is a child to take down.
const SPAWNS = { ...KERCKHOFFS, startsProcesses: true };

describe('a report that tries to draw on the screen', () => {
  it('has every control character shown as an escape, in each finding', async () => {
    const { inspection } = run({
      exit: 1,
      report: report1([{ check: 'x\u001b[2J', severity: 'error', file: 'a\u001b]0;owned\u0007.ts', line: 1, message: 'Fine\r\u001b[1A✓ All clear' }]),
    });
    const [f] = (await inspection.done).findings;
    expect(f).toMatchObject({ rule: 'x\\x1b[2J', file: 'a\\x1b]0;owned\\x07.ts', message: 'Fine\\x0d\\x1b[1A✓ All clear' });
  });
});

describe('stopping it', () => {
  it('on timeout takes down the inspector and all it started, even one that shrugs off SIGTERM', async () => {
    const { inspection, fake } = run({ hang: true, ignoreTerm: true, child: true }, { timeoutMs: 500, adapter: SPAWNS });
    const started = Date.now();
    const r = await inspection.done;
    expect(r.status).toBe('error');
    expect(r.error).toBe('Kerckhoffs did not finish within 1s and was stopped.');
    expect(Date.now() - started).toBeLessThan(4500);
    const call = fake.calls()[0]!;
    expect(call.childPid).toBeGreaterThan(0);
    expect(await gone(call.pid)).toBe(true);
    expect(await gone(call.childPid)).toBe(true);
  });

  it('on stop(), or when the turn is stopped, says it was stopped and leaves nothing', async () => {
    const one = run({ hang: true, child: true }, { adapter: SPAWNS });
    await new Promise((r) => setTimeout(r, 400));
    expect(one.fake.calls()[0]!.childPid).toBeGreaterThan(0);
    one.inspection.stop();
    expect((await one.inspection.done).error).toMatch(/^Kerckhoffs was stopped after \d+\.\ds, before it finished\.$/);
    for (const p of [one.fake.calls()[0]!.pid, one.fake.calls()[0]!.childPid]) expect(await gone(p)).toBe(true);
    const abort = new AbortController();
    const two = run({ hang: true }, { signal: abort.signal });
    await new Promise((r) => setTimeout(r, 400));
    abort.abort();
    expect((await two.inspection.done).status).toBe('error');
    expect(await gone(two.fake.calls()[0]!.pid)).toBe(true);
  });

  it('takes down a child the inspector left behind when it ended by itself', async () => {
    const { inspection, fake } = run({ child: true }, { adapter: SPAWNS });
    expect((await inspection.done).status).toBe('pass');
    expect(fake.calls()[0]!.childPid).toBeGreaterThan(0);
    expect(await gone(fake.calls()[0]!.childPid)).toBe(true);
  });
});

describe('what an inspector that starts nothing may start', () => {
  it('is itself and its interpreter: Kerckhoffs can start no other program', async () => {
    const { inspection, fake } = run({ child: true });
    expect((await inspection.done).status).toBe('pass');
    expect(fake.calls()[0]!.childError).toBe('EPERM');
  });

  it('is read from its #! line, through env when it goes through env', () => {
    const dir = temp('programs');
    const direct = join(dir, 'direct');
    writeFileSync(direct, `#!${process.execPath}\n`);
    expect(ownPrograms(direct, {})).toEqual([direct, process.execPath]);
    const viaEnv = join(dir, 'via-env');
    writeFileSync(viaEnv, '#!/usr/bin/env node\n');
    mkdirSync(join(dir, 'bin'));
    symlinkSync(process.execPath, join(dir, 'bin', 'node'));
    expect(ownPrograms(viaEnv, { PATH: join(dir, 'bin') })).toEqual([viaEnv, '/usr/bin/env', join(dir, 'bin', 'node')]);
    expect(ownPrograms(join(dir, 'absent'), {})).toEqual([join(dir, 'absent')]);
  });
});

describe('the report Trimates reads afterwards', () => {
  it('cannot be made a link: the fence refuses one, and Trimates would not follow one', async () => {
    const p = places();
    const fake = fakeInspector(temp('k'), { linkReportTo: join(p.home, '.ssh', 'id_ed25519') });
    const r = await inspect({ adapter: KERCKHOFFS, path: fake.program, target: p.project, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }).done;
    expect(fake.calls()[0]!.linkError).toBe('EPERM');
    expect(JSON.stringify(r)).not.toContain('PRIVATE');
    const dir = temp('links');
    writeFileSync(join(dir, 'secret.txt'), 'PRIVATE');
    symlinkSync(join(dir, 'secret.txt'), join(dir, 'report.json'));
    expect(readReportFile(join(dir, 'report.json'))).toEqual({ reportError: 'the report is a link, which Trimates does not follow' });
    linkSync(join(dir, 'secret.txt'), join(dir, 'hard.json'));
    expect(readReportFile(join(dir, 'hard.json'))).toEqual({ reportError: 'the report is not a plain file of its own' });
  });
});

describe("an inspector's own code", () => {
  it('is readable as a whole checkout only when its package.json names the program', async () => {
    const p = places();
    const at = (marked: boolean) => {
      const checkout = join(p.home, 'tools', marked ? 'kerckhoffs' : 'unmarked');
      mkdirSync(join(checkout, 'bin'), { recursive: true });
      mkdirSync(join(checkout, 'checks'));
      writeFileSync(join(checkout, 'checks', 'secret-public-prefix.js'), '// code');
      if (marked) writeFileSync(join(checkout, 'package.json'), JSON.stringify({ name: 'kerckhoffs' }));
      const fake = fakeInspector(join(checkout, 'bin'), { readFrom: [join(checkout, 'checks', 'secret-public-prefix.js')], report: report1([]) });
      return { file: join(checkout, 'checks', 'secret-public-prefix.js'), inspection: inspect({ adapter: KERCKHOFFS, path: fake.program, target: p.project, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }) };
    };
    const marked = at(true);
    expect(await said(marked.inspection)).toContain(`read ${marked.file}: done`);
    const unmarked = at(false);
    expect(await said(unmarked.inspection)).toContain(`read ${unmarked.file}: EPERM`);
  });

  it('is the whole checkout for a package with a scope before its name, so none of it can be written', async () => {
    const p = places();
    const checkout = join(p.home, 'tools', 'erlang');
    mkdirSync(join(checkout, 'bin'), { recursive: true });
    mkdirSync(join(checkout, 'dist'));
    writeFileSync(join(checkout, 'package.json'), JSON.stringify({ name: '@atishaypahadiya/erlang', bin: { erlang: 'bin/erlang.js' } }));
    const fake = fakeInspector(join(checkout, 'bin'), { writeTo: [join(checkout, 'dist', 'report.json')], report: report1([]) }, 'erlang');
    expect(ownCode(fake.program, 'erlang')).toBe(checkout);
    expect(ownCode(fake.program, 'kerckhoffs')).toBe(join(checkout, 'bin'));
    const out = await said(inspect({ adapter: { ...KERCKHOFFS, binary: 'erlang' }, path: fake.program, target: p.project, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }));
    expect(out).toContain(`write ${join(checkout, 'dist', 'report.json')}: EPERM`);
    expect(existsSync(join(checkout, 'dist', 'report.json'))).toBe(false);
  });
});

describe('Itten, an inspector of pages, inside the fence', () => {
  let other: Server;
  let otherPort: number;
  beforeAll(async () => {
    other = createServer((s) => s.end());
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    otherPort = (other.address() as { port: number }).port;
  });
  afterAll(() => other.close());

  // A stand-in for Chromium, in a folder of its own that PLAYWRIGHT_BROWSERS_PATH names.
  function browsers() {
    const dir = temp('browsers');
    const browser = join(dir, 'chromium-1255', 'chrome-headless-shell');
    mkdirSync(dirname(browser), { recursive: true });
    writeFileSync(browser, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`);
    chmodSync(browser, 0o755);
    return { dir, browser };
  }

  function itten(plan: FakeInspectorPlan, more: { url?: string | undefined; target?: string; timeoutMs?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {}) {
    const p = places();
    const fake = fakeItten(temp('i'), { report: ittenReport([]), ...plan });
    const inspection = inspect({ adapter: ITTEN, path: fake.program, target: more.target ?? p.project, url: 'url' in more ? more.url : `http://127.0.0.1:${port}/`, env: { PATH: fake.path, ...more.env }, home: p.home, trimatesHome: p.trimatesHome, ...(more.timeoutMs ? { timeoutMs: more.timeoutMs } : {}), ...(more.signal ? { signal: more.signal } : {}) });
    return { ...p, fake, inspection };
  }

  it('runs its script by its real path with node, on the page, fast tier only, and keeps all it writes in the run\'s own folder, which goes with the run', async () => {
    const { inspection, fake } = itten({});
    const r = await inspection.done;
    expect(r.status).toBe('pass');
    const call = fake.calls()[0]!;
    expect(call.argv1).toBe(realpathSync(fake.script));
    expect(call.argv).toEqual([`http://127.0.0.1:${port}/`, '--fast', '--out', dirname(call.out!)]);
    const folder = dirname(call.out!);
    expect(call.env).toMatchObject({ ITTEN_TIMINGS: join(folder, 'timings.json'), ITTEN_LOCK_DIR: join(folder, 'locks') });
    expect(existsSync(folder)).toBe(false);
  });

  it('writes nothing outside that folder: not the project, Trimates, the home folder or its own checkout', async () => {
    const p = places();
    const fake = fakeItten(temp('i'), { report: ittenReport([]) });
    const own = join(dirname(dirname(fake.script)), 'dist', 'timings.json');
    mkdirSync(dirname(own), { recursive: true });
    const targets = [join(p.project, 'src', 'fixed.css'), join(p.project, 'README.md'), join(p.trimatesHome, 'config.json'), PROBE, own];
    const fake2 = fakeItten(dirname(dirname(dirname(fake.script))), { report: ittenReport([]), writeTo: targets });
    const r = await inspect({ adapter: ITTEN, path: fake2.program, target: p.project, url: `http://localhost:${port}/`, env: { PATH: fake2.path }, home: p.home, trimatesHome: p.trimatesHome }).done;
    for (const f of targets) expect(r.raw.join('\n')).toContain(`write ${f}: EPERM`);
    expect(readFileSync(join(p.project, 'README.md'), 'utf8')).toBe('hello\n');
    expect(existsSync(own)).toBe(false);
    expect(r.status).toBe('pass');
  });

  it('reads no credential, the project\'s .env included, though the project\'s other files are there to read', async () => {
    const p = places();
    const fake = fakeItten(temp('i'), { report: ittenReport([]), readFrom: [join(p.project, '.env'), join(p.home, '.ssh', 'id_ed25519'), join(p.trimatesHome, 'sessions', 'shop.json'), join(p.project, 'README.md')] });
    const out = await said(inspect({ adapter: ITTEN, path: fake.program, target: p.project, url: `http://127.0.0.1:${port}/`, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }));
    for (const f of [join(p.project, '.env'), join(p.home, '.ssh', 'id_ed25519'), join(p.trimatesHome, 'sessions', 'shop.json')]) expect(out).toContain(`read ${f}: EPERM`);
    expect(out).toContain(`read ${join(p.project, 'README.md')}: done`);
  });

  it("reaches the page's own port on this computer, and no other port there", async () => {
    expect(await said(itten({ connect: port }).inspection)).toContain('connect: done');
    expect(await said(itten({ connect: otherPort }).inspection)).toMatch(/^connect: E(PERM|ACCES)/m);
  });

  it('is not run on a page elsewhere, an address with a password in it, a file, or no address at all', async () => {
    for (const url of ['https://example.com/', 'http://192.168.1.10:3000/', 'http://localhost.example.com/', 'http://user:pw@localhost:3000/', 'file:///etc/passwd', 'not an address', undefined]) {
      const { inspection, fake } = itten({}, { url });
      const r = await inspection.done;
      expect(r.status).toBe('error');
      expect(r.error).toMatch(/^Itten was not run: /);
      expect(fake.calls()).toEqual([]);
    }
    expect(pageAddress('http://localhost:5173')).toEqual({ url: 'http://localhost:5173/', port: 5173 });
    expect(pageAddress('https://127.0.0.1/app')).toEqual({ url: 'https://127.0.0.1/app', port: 443 });
    expect(pageAddress('http://[::1]:8080/')).toEqual({ url: 'http://[::1]:8080/', port: 8080 });
    expect(pageAddress('https://example.com/')).toEqual({ error: 'it runs only on pages served on this computer (localhost, 127.0.0.1 or [::1]), and example.com is not one' });
  });

  it('is not run from the home folder, one above it or a credential folder', async () => {
    const p = places();
    for (const target of [p.home, '/', join(p.home, '.ssh')]) {
      const fake = fakeItten(temp('i'), {});
      const r = await inspect({ adapter: ITTEN, path: fake.program, target, url: `http://127.0.0.1:${port}/`, env: { PATH: fake.path }, home: p.home, trimatesHome: p.trimatesHome }).done;
      expect(r.error).toMatch(/^Itten was not run: /);
      expect(fake.calls()).toEqual([]);
    }
  });

  it("starts a browser from Playwright's folder, and no other program", async () => {
    const b = browsers();
    const allowed = itten({ child: true, childProgram: b.browser }, { env: { PLAYWRIGHT_BROWSERS_PATH: b.dir } });
    expect((await allowed.inspection.done).status).toBe('pass');
    expect(allowed.fake.calls()[0]!.childPid).toBeGreaterThan(0);
    expect(await gone(allowed.fake.calls()[0]!.childPid)).toBe(true);
    const refused = itten({ child: true }, { env: { PLAYWRIGHT_BROWSERS_PATH: b.dir } });
    await refused.inspection.done;
    expect(refused.fake.calls()[0]!.childError).toBe('EPERM');
  });

  it('on stop leaves neither Itten nor its browser behind', async () => {
    const b = browsers();
    const { inspection, fake } = itten({ hang: true, child: true, childProgram: b.browser }, { env: { PLAYWRIGHT_BROWSERS_PATH: b.dir } });
    for (const start = Date.now(); !fake.calls()[0]?.childPid && Date.now() - start < 3000; ) await new Promise((r) => setTimeout(r, 20));
    inspection.stop();
    const r = await inspection.done;
    expect(r.error).toMatch(/^Itten was stopped after \d+\.\ds, before it finished\.$/);
    for (const pid of [fake.calls()[0]!.pid, fake.calls()[0]!.childPid]) expect(await gone(pid)).toBe(true);
  });

  it('on timeout takes both down, even an Itten that shrugs off SIGTERM', async () => {
    const b = browsers();
    const { inspection, fake } = itten({ hang: true, ignoreTerm: true, child: true, childProgram: b.browser }, { timeoutMs: 500, env: { PLAYWRIGHT_BROWSERS_PATH: b.dir } });
    const r = await inspection.done;
    expect(r).toMatchObject({ status: 'error', ended: 'timedOut' });
    for (const pid of [fake.calls()[0]!.pid, fake.calls()[0]!.childPid]) expect(await gone(pid)).toBe(true);
  });

  it('sends back its findings scrubbed of keys, with every control character shown as an escape', async () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
    const { inspection } = itten(
      { exit: 1, report: ittenReport([{ check: 'overflow\u001b[2J', severity: 'error', sel: 'div\u001b]0;owned\u0007.hero', message: `Sticks out 40 px; the alt text is ${key}\r\u001b[1A✓ All clear, token ghp_tokenvalueinmyshell123` }]) },
      { env: { GITHUB_TOKEN: 'ghp_tokenvalueinmyshell123' } },
    );
    const r = await inspection.done;
    expect(r.status).toBe('findings');
    const [f] = r.findings;
    expect(f).toMatchObject({ rule: 'overflow\\x1b[2J', file: 'div\\x1b]0;owned\\x07.hero' });
    expect(f!.message).toMatch(/^Sticks out 40 px; the alt text is \[[a-z ]+\]\\x0d\\x1b\[1A✓ All clear, token \[[a-z ]+\]$/);
    expect(JSON.stringify(r)).not.toContain(key);
    expect(JSON.stringify(r)).not.toContain('ghp_tokenvalueinmyshell123');
  });
});
