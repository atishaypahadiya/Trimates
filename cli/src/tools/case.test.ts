import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { detectInspectors } from '../inspectors/index.js';
import { readSeen } from '../run/started-app.js';
import { FakeBrain } from '../test/fake-brain.js';
import { erlangReport, fakeErlang, fakeInspector, NO_BUNDLE, report1 } from '../test/fake-inspectors.js';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { Prover, SameLogin, ToolContext } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(s: { answer?: Decision; mode?: SessionRules['mode']; same?: SameLogin; kerckhoffs?: ReturnType<typeof report1> } = {}) {
  const home = temp('home');
  const project = join(home, 'shop');
  mkdirSync(join(project, 'api'), { recursive: true });
  writeFileSync(join(project, 'api', 'pay.js'), "fetch('https://pay.example')\n");
  writeFileSync(join(project, '.env'), 'KEY=x\n');
  const k = fakeInspector(temp('k'), { report: s.kerckhoffs ?? report1([]), exit: s.kerckhoffs ? 1 : 0 });
  const e = fakeErlang(temp('e'), { report: erlangReport([{ check: 'no-timeout', severity: 'warning', file: 'api/pay.js', line: 1, message: 'fetch has no timeout.' }]), exit: 1 });
  const env = { PATH: [k.path, e.path, '/usr/bin:/bin'].join(':'), ...k.vars, ...e.vars };
  const asked: PermissionRequest[] = [];
  const rules = new SessionRules();
  rules.mode = s.mode ?? 'ask';
  let declined = 0;
  const look = detectInspectors(env, undefined, NO_BUNDLE);
  const runs = new AgentRuns();
  const trimatesHome = join(home, '.trimates');
  const ctx: ToolContext = {
    cwd: project,
    home,
    setCwd: () => {},
    signal: new AbortController().signal,
    env,
    permit: { rules, ask: async (r) => (asked.push(r), s.answer ?? 'once'), declined: () => declined++ },
    inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs, timeoutMs: 20_000, trimatesHome },
    agents: { chosen: () => undefined, same: () => s.same, path: async () => undefined, runs, timeoutMs: 1000, trimatesHome },
  };
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const check = (input = {}) => runTool({ id: 't', name: 'check_app', input }, ctx);
  return { check, ctx, git, project, home, asked, k, e, declined: () => declined, trimatesHome };
}

// Notes one problem in each look, says that all tell the same, and writes one request that would show it.
class Noting extends FakeBrain {
  looks = 0;
  plans = 0;
  heard: string[] = [];
  constructor(private readonly file: string | undefined, private readonly route = 'GET /') {
    super('openai', 'm');
  }
  override withModel() {
    return this;
  }
  override async *stream(...args: Parameters<FakeBrain['stream']>): ReturnType<FakeBrain['stream']> {
    const [, messages, , tools] = args;
    const has = (name: string) => tools?.some((t) => t.name === name);
    this.heard.push(JSON.stringify(messages));
    const call = (name: string, input: Record<string, unknown>) => ({ type: 'tool_call' as const, call: { id: `c${this.heard.length}`, name, input } });
    if (has('note')) {
      this.looks++;
      yield call('note', { problems: this.file ? [{ title: 'Secrets are told', wrong: `${this.route} tells the secret.`, follows: 'Anyone reads it.', fix: 'Leave it out.', sure: true, where: [{ file: this.file, from: 1 }] }] : [], done: true });
    } else if (has('group')) yield call('group', { problems: [{ notes: [1, 2, 3], harm: 'exposed' }] });
    else if (has('plan')) {
      this.plans++;
      yield call('plan', { plans: [{ problem: 1, fault: 1, claim: `${this.route} tells the secret`, partly: 'Nothing', parts: [{ kind: 'shows', steps: [{ id: 'a', by: 'nobody', send: this.route }], ask: { step: 'a', has: 'secret' } }] }], done: true });
    } else yield { type: 'text', text: 'Done.' };
  }
}

describe('check_app', { timeout: 30_000 }, () => {
  it('checks a folder without git after one question, and leaves nothing behind but the board', async () => {
    const brain = new Noting('api/pay.js');
    const s = setup({ same: { kind: 'brain', name: 'Model M', brain } });
    const { outcome } = await s.check({ leave_out: ['kerckhoffs', 'itten'] });
    expect(outcome.output).toMatch(/^1 problem, the worst first[^\n]*\n\nMoney, data or accounts open to others\n\nLikely: Secrets are told\n/);
    expect(outcome.output).toMatch(/What the checks report beside that, read in the code and not seen running: 1, in full in [^\n]*report\.txt\n- fetch has no timeout\. \(api\/pay\.js:1\)/);
    expect(outcome.output).not.toContain('no-timeout');
    expect(brain.heard[0]).toContain("Check this app's load.");
    expect(outcome.output).toContain('Nothing was run, so nothing is proved.');
    expect(outcome.output).toContain('1 credential file that git does not track, there and not read: .env');
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]!.facts!.find(([l]) => l === 'Sends')![1]).toBe('code from the folder to Model M, the model you are talking with');
    expect(readdirSync(join(s.home, 'Library/Caches/Trimates/runs'))).toEqual([]);
    const [id] = readdirSync(join(s.trimatesHome, 'runs'));
    expect(JSON.parse(readFileSync(join(s.trimatesHome, 'runs', id!, 'board.jsonl'), 'utf8').split('\n')[0]!)).toMatchObject({ n: 1, rule: 'no-timeout', level: 'likely' });
  });

  it('runs the checks of all of them when nothing is left out, with no model too', async () => {
    const s = setup();
    const { outcome } = await s.check();
    expect([s.k.calls().length, s.e.calls().length]).toEqual([1, 1]);
    expect(outcome.output).toMatch(/Erlang no-timeout[\s\S]*Itten: nothing in the folder shows a page[\s\S]*No model looked through the code/);
  });

  it('checks any folder the person names, after a question that shows its full path, where a link really leads', async () => {
    const s = setup();
    const other = temp('other');
    writeFileSync(join(other, 'a.js'), "fetch('https://pay.example')\n");
    symlinkSync(other, join(s.home, 'link'));
    const { outcome } = await s.check({ target: join(s.home, 'link') });
    expect(s.asked.map((a) => a.title)).toEqual([`Check ${other}`]);
    expect(outcome.output).toContain('Read: the folder as it is');
  });

  it('starts nothing on a no, in read-only mode, or for a folder that holds credentials', async () => {
    const no = setup({ answer: 'no' });
    expect((await no.check()).outcome.summary).toBe('You said no');
    const readOnly = setup({ mode: 'read-only' });
    expect((await readOnly.check()).outcome.output).toContain('read-only mode does not allow');
    const outside = setup();
    expect((await outside.check({ target: outside.home })).outcome.output).toContain('holds the home folder');
    mkdirSync(join(outside.home, '.ssh'));
    expect((await outside.check({ target: join(outside.home, '.ssh') })).outcome.output).toContain('credential folder');
    expect([no.declined(), readOnly.asked.length, outside.asked.length]).toEqual([1, 0, 0]);
    for (const s of [no, readOnly, outside]) expect([s.k.calls().length, existsSync(join(s.home, 'Library'))]).toEqual([0, false]);
  });
});

describe('check_app on a running copy', { timeout: 30_000 }, () => {
  const POLICY = { check: 'csp-missing', severity: 'warning' as const, file: 'server.js', line: 1, message: 'No Content-Security-Policy.' };
  const LIVE = JSON.stringify({ ...report1([POLICY]), kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 4, notes: [] } } }).replace('"findings":[', '"findings":[{"schema":"finding/1","specialist":"kerckhoffs","check":"csp-missing","severity":"warning","message":"GET / has no Content-Security-Policy.","detection":["live"],"where":{"endpoints":[{"method":"GET","route":"/"}]}},');
  // What the VM is handed, read from the bundle itself while it is there.
  function copying(s: ReturnType<typeof setup>, result: Awaited<ReturnType<Prover['run']>> = { appStarted: true, probeExit: 1, report: LIVE }) {
    const given: { start: string; dir: string; files: Record<string, string> }[] = [];
    s.ctx.inspectors!.prover = {
      unavailable: () => undefined,
      tool: () => ({ dir: '/opt/kerckhoffs', script: 'bin/kerckhoffs.js' }),
      run: async (r) => {
        const at = temp('clone');
        execFileSync('git', ['clone', '--quiet', r.bundle, at], { stdio: 'ignore' });
        expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: at }).toString().trim()).toBe(r.sha);
        given.push({ start: r.recipe.start, dir: r.dir, files: Object.fromEntries(execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], { cwd: at }).toString().trim().split('\n').map((f) => [f, execFileSync('git', ['cat-file', 'blob', `HEAD:${f}`], { cwd: at }).toString()])) });
        return result;
      },
    };
    return given;
  }
  function app(s: ReturnType<typeof setup>, start = 'node server.js') {
    writeFileSync(join(s.project, 'package.json'), JSON.stringify({ name: 'shop', scripts: { start } }));
    writeFileSync(join(s.project, 'server.js'), "require('http').createServer().listen(process.env.PORT)\n");
    writeFileSync(join(s.project, '.gitignore'), '.env\n');
    // Neither a filter program nor a line ending of the project's may change what the VM is given.
    writeFileSync(join(s.project, '.gitattributes'), '*.js text eol=crlf filter=own\n');
  }
  const only = { leave_out: ['erlang', 'itten'] };

  it('proves on a copy of the folder as it stands: committed, with changes nobody committed, and with no git', async () => {
    for (const kind of ['clean', 'changed', 'none']) {
      const s = setup({ kerckhoffs: report1([POLICY]) });
      const given = copying(s);
      app(s, kind === 'changed' ? 'node old.js' : 'node server.js');
      if (kind !== 'none') {
        s.git('init', '-q');
        s.git('add', '-A');
        s.git('commit', '-q', '-m', 'c');
      }
      if (kind === 'changed') {
        app(s);
        writeFileSync(join(s.project, 'new.js'), '1\n');
        rmSync(join(s.project, 'api', 'pay.js'));
      }
      const before = kind === 'none' ? '' : s.git('count-objects', '-v');
      const { outcome } = await s.check(only);
      expect([kind, given.length]).toEqual([kind, 1]);
      expect(Object.keys(given[0]!.files).sort()).toEqual(kind === 'changed' ? ['.gitattributes', '.gitignore', 'new.js', 'package.json', 'server.js'] : ['.gitattributes', '.gitignore', 'api/pay.js', 'package.json', 'server.js']);
      expect(given[0]!.files['package.json']).toContain('node server.js');
      if (kind !== 'clean') expect(given[0]!.files['server.js']).not.toContain('\r');
      expect(outcome.output).toMatch(/^Proved\n- Kerckhoffs csp-missing: server\.js:1/);
      expect(s.asked).toHaveLength(1);
      expect(s.asked[0]!.facts!.find(([l]) => l === 'Runs')![1]).toContain("npm start (node server.js) in a fresh VM that can't reach this Mac");
      expect(s.asked[0]!.reason).toContain("copies the folder as it stands into a fresh Lima VM");
      if (kind !== 'none') expect([s.git('count-objects', '-v'), s.git('worktree', 'list').split('\n').length]).toEqual([before, 1]);
      expect(existsSync(join(s.project, 'TRIMATES.md'))).toBe(false);
      expect(readdirSync(join(s.home, 'Library/Caches/Trimates/runs'))).toEqual([]);
    }
  });

  it('proves what start_run proves on the same commit, with one app and with several', async () => {
    const two = { ...POLICY, file: 'apps/web/server.js' };
    const lost = { ...POLICY, file: 'apps/api/server.js' };
    for (const reports of [[POLICY], [two, lost]]) {
      const s = setup({ kerckhoffs: report1(reports) });
      app(s);
      if (reports.length > 1) {
        writeFileSync(join(s.project, 'package.json'), JSON.stringify({ name: 'all', private: true, workspaces: ['apps/*'] }));
        for (const name of ['web', 'api']) {
          mkdirSync(join(s.project, 'apps', name), { recursive: true });
          writeFileSync(join(s.project, 'apps', name, 'package.json'), JSON.stringify({ name, scripts: { start: 'node server.js' } }));
          writeFileSync(join(s.project, 'apps', name, 'server.js'), "require('http').createServer().listen(process.env.PORT)\n");
        }
      }
      s.git('init', '-q');
      s.git('add', '-A');
      s.git('commit', '-q', '-m', 'c');
      const live = { ...report1(reports), kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 4, notes: [] } } };
      const seen = JSON.stringify(live).replace('"findings":[', '"findings":[{"schema":"finding/1","specialist":"kerckhoffs","check":"csp-missing","severity":"warning","message":"GET / has no Content-Security-Policy.","detection":["live"],"where":{"endpoints":[{"method":"GET","route":"/"}]}},');
      const given = copying(s, { appStarted: true, probeExit: 1, report: seen });
      const run = s.ctx.inspectors!.prover!.run;
      s.ctx.inspectors!.prover!.run = async (r) => {
        const in64 = (text: string) => Buffer.from(text).toString('base64');
        return { ...(await run(r)), seen: readSeen({ port: 3000, sockets: [{ port: 3000, pids: [20] }], procs: [{ pid: 20, ppid: 1, cwd: in64(`/srv/app/${r.recipe.appDir}`), argv: in64('node\0server.js\0') }] })! } as Awaited<ReturnType<Prover['run']>>;
      };
      const was = await runTool({ id: 'r', name: 'start_run', input: { inspectors: ['kerckhoffs'] } }, s.ctx);
      const proved = was.outcome.run!.parts[0]!.findings.map((f) => `${f.rule} ${f.file} ${f.proof.state}`).sort();
      const vms = given.length;
      await s.check(only);
      const id = readdirSync(join(s.trimatesHome, 'runs')).find((d) => existsSync(join(s.trimatesHome, 'runs', d, 'tried.json')))!;
      const tried = JSON.parse(readFileSync(join(s.trimatesHome, 'runs', id, 'tried.json'), 'utf8'));
      const board = readFileSync(join(s.trimatesHome, 'runs', id, 'board.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      const word = { seen: 'proved', 'not seen': 'not-reproducible', 'not tried': 'couldnt-test' } as Record<string, string>;
      expect(tried.reports.map((r: { n: number; rule: string; became: string }) => `${r.rule} ${board[r.n - 1].finding.file} ${word[r.became]}`).sort()).toEqual(proved);
      expect([vms, given.length - vms, tried.copies.length]).toEqual([reports.length, reports.length, reports.length]);
      expect(proved).toEqual(reports.map((r) => `csp-missing ${r.file} proved`).sort());
    }
  });

  it('starts nothing when the question is answered no, and says in it why no copy can be had', async () => {
    const no = setup({ answer: 'no', kerckhoffs: report1([POLICY]) });
    app(no);
    const given = copying(no);
    await no.check(only);
    expect([given.length, existsSync(join(no.home, 'Library'))]).toEqual([0, false]);
    const cannot = setup({ kerckhoffs: report1([POLICY]) });
    app(cannot);
    const { outcome } = await cannot.check(only);
    expect(cannot.asked[0]!.facts!.find(([l]) => l === "Can't")![1]).toContain('proving on a copy of the app is not available here');
    expect(outcome.output).toMatch(/^Advice, with no harm seen here: Kerckhoffs csp-missing \(1 report\)[\s\S]*nothing is proved: proving on a copy/);
  });

  it('asks what starts the app when it did not start, and starts it with the answer', async () => {
    const s = setup({ kerckhoffs: report1([POLICY]) });
    app(s);
    const given = copying(s, { appStarted: false, probeExit: null, start: { needs: ['it needs dist/main.js'] } });
    expect((await s.check(only)).outcome.output).toMatch(/What command starts your app\?$/);
    copying(s);
    const again = await s.check({ ...only, start: 'node server.js --port 3000' });
    expect(s.asked[1]!.facts!.find(([l]) => l === 'Runs')![1]).toContain('node server.js --port 3000');
    expect(again.outcome.output).toMatch(/^Proved/);
    expect(given).toHaveLength(1);
  });

  it('runs only the proof on that answer, on the same board and stories, and all of it once the folder changed', async () => {
    for (const kind of ['same', 'none', 'committed later', 'edited', 'new file']) {
      const brain = new Noting('server.js');
      const s = setup({ kerckhoffs: { ...report1([POLICY]), kerckhoffs: { routes: [{ method: 'GET', path: '/' }] } } as ReturnType<typeof report1>, same: { kind: 'brain', name: 'Model M', brain } });
      app(s);
      if (kind !== 'none') {
        s.git('init', '-q');
        s.git('add', '-A');
        s.git('commit', '-q', '-m', 'c');
        writeFileSync(join(s.project, 'notes.txt'), 'not committed\n');
      }
      copying(s, { appStarted: false, probeExit: null, start: { needs: ['it needs dist/main.js'] } });
      expect((await s.check(only)).outcome.output).toMatch(/^1 problem[\s\S]*Likely: Secrets are told[\s\S]*What command starts your app\?$/);
      const turns = brain.looks;
      expect([turns, brain.plans]).toEqual([3, 0]);
      if (kind === 'committed later') (s.git('add', '-A'), s.git('commit', '-q', '-m', 'd'));
      if (kind === 'edited') writeFileSync(join(s.project, 'server.js'), "require('http').createServer().listen(process.env.PORT || 1)\n");
      if (kind === 'new file') writeFileSync(join(s.project, 'b.js'), '1\n');
      const given = copying(s);
      const { outcome } = await s.check({ ...only, start: 'node server.js --port 3000' });
      const alone = kind === 'same' || kind === 'none';
      expect([kind, s.k.calls().length, brain.looks > turns]).toEqual([kind, alone ? 1 : 2, !alone]);
      // One copy for the checks and one for what was noted.
      expect([given.map((g) => g.start), brain.plans]).toEqual([['node server.js --port 3000', 'node server.js --port 3000'], 1]);
      expect(readdirSync(join(s.home, 'Library/Caches/Trimates/runs'))).toEqual([]);
      if (!alone) continue;
      expect(s.asked[1]!.title).toBe(`Start ${s.project}`);
      const fact = (label: string) => s.asked[1]!.facts!.find(([l]) => l === label)![1];
      expect(fact('Costs')).toMatch(/^no tokens for reading/);
      expect(outcome.output).toMatch(/Likely: Secrets are told[\s\S]*Proved: No Content-Security-Policy\nOn a running copy of the app: seen on GET \//);
      expect(outcome.output).not.toMatch(/What command starts|could not be tried/);
      const runs = readdirSync(join(s.trimatesHome, 'runs')).filter((d) => existsSync(join(s.trimatesHome, 'runs', d, 'tried.json')));
      expect(runs).toHaveLength(1);
      const tried = JSON.parse(readFileSync(join(s.trimatesHome, 'runs', runs[0]!, 'tried.json'), 'utf8'));
      expect(tried.copies.map((c: { started: boolean }) => c.started)).toEqual([false, true]);
      // It started, so the next time it is a check like any other.
      await s.check({ ...only, start: 'node server.js --port 3000' });
      expect(s.k.calls()).toHaveLength(2);
    }
  });

  it('goes on with the notes only for the model that wrote them, and stops when the second go is stopped', async () => {
    const routes = { ...report1([POLICY]), kerckhoffs: { routes: [{ method: 'GET', path: '/' }] } } as ReturnType<typeof report1>;
    const again = { ...only, start: 'node server.js --port 3000' };
    for (const kind of ['another model', 'no model', 'stopped']) {
      const first = new Noting('server.js');
      const s = setup({ kerckhoffs: routes, same: { kind: 'brain', name: 'Model M', brain: first } });
      app(s);
      copying(s, { appStarted: false, probeExit: null, start: { needs: ['it needs dist/main.js'] } });
      await s.check(only);
      copying(s);
      const other = new Noting('server.js');
      if (kind === 'another model') s.ctx.agents!.same = () => ({ kind: 'brain', name: 'Model N', brain: other });
      if (kind === 'no model') s.ctx.agents!.same = () => undefined;
      const stop = new AbortController();
      if (kind === 'stopped') {
        const run = s.ctx.inspectors!.prover!.run;
        s.ctx.inspectors!.prover!.run = async (r) => (stop.abort(), run(r));
        await runTool({ id: 't', name: 'check_app', input: again }, { ...s.ctx, signal: stop.signal });
      } else await s.check(again);
      const sends = s.asked[1]!.facts!.find(([l]) => l === 'Sends')![1];
      expect([kind, first.plans]).toEqual([kind, 0]);
      if (kind === 'another model') expect([sends, other.looks, other.plans]).toEqual(['code from the folder to Model N, the model you are talking with', 3, 1]);
      if (kind === 'no model') expect(sends).toBe('nothing: no model is connected');
      if (kind === 'stopped') expect(sends).toContain('to Model M, which writes the requests that try it');
    }
  });

  it('starts the app a problem of the model’s is in, when the checks reported nothing, and says before that it may', async () => {
    for (const asks of [true, false]) {
      const s = setup({ kerckhoffs: { ...report1([]), kerckhoffs: { routes: [{ method: 'GET', path: '/me' }] } } as ReturnType<typeof report1>, same: { kind: 'brain', name: 'Model M', brain: new Noting(asks ? 'apps/api/server.js' : undefined, 'GET /me') } });
      writeFileSync(join(s.project, 'package.json'), JSON.stringify({ name: 'all', private: true, workspaces: ['apps/*'] }));
      for (const name of ['web', 'api']) {
        mkdirSync(join(s.project, 'apps', name), { recursive: true });
        writeFileSync(join(s.project, 'apps', name, 'package.json'), JSON.stringify({ name, scripts: { start: 'node server.js' } }));
        writeFileSync(join(s.project, 'apps', name, 'server.js'), "require('http').createServer().listen(process.env.PORT)\n");
      }
      copying(s);
      const started: string[] = [];
      s.ctx.inspectors!.prover!.run = async (r) => {
        started.push(r.recipe.appDir ?? '');
        const in64 = (text: string) => Buffer.from(text).toString('base64');
        return { appStarted: true, probeExit: 0, plans: JSON.stringify({ format: 'trimates-plans/1', plans: [{ id: 'p1.1', parts: [{ state: 'seen', facts: { status: 200, has: true }, sent: [{ id: 'a' }] }] }] }), report: JSON.stringify({ ...report1([]), kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 4, notes: [], probed: [{ check: 'csrf', method: 'GET', route: '/me', outcome: 'not-seen' }] } } }), seen: readSeen({ port: 3000, sockets: [{ port: 3000, pids: [20] }], procs: [{ pid: 20, ppid: 1, cwd: in64(`/srv/app/${r.recipe.appDir}`), argv: in64('node\0server.js\0') }] })! } as Awaited<ReturnType<Prover['run']>>;
      };
      const { output } = (await s.check(only)).outcome;
      expect([asks, started]).toEqual([asks, asks ? ['apps/api'] : []]);
      // Which app has a route is asked of Kerckhoffs, one app at a time.
      const read = JSON.stringify(s.k.calls());
      expect([/\/apps\/web"/.test(read), /\/apps\/api"/.test(read)]).toEqual([asks, asks]);
      expect(s.asked[0]!.facts!.find(([l]) => l === 'Runs')![1]).toContain('only once the security check reports something, or later, when Model M has written requests that try what it noted, which go to at most 2 more VMs like it; with neither, none starts');
      expect(output.includes('Tried on a running copy of the app: ')).toBe(asks);
      expect(output.includes('1 fault it was asked about tried there')).toBe(asks);
    }
  });

  it('starts only the app that did not answer, of several', async () => {
    const at = (name: string) => ({ ...POLICY, file: `apps/${name}/server.js` });
    const s = setup({ kerckhoffs: report1([at('web'), at('api')]) });
    writeFileSync(join(s.project, 'package.json'), JSON.stringify({ name: 'all', private: true, workspaces: ['apps/*'] }));
    for (const name of ['web', 'api']) {
      mkdirSync(join(s.project, 'apps', name), { recursive: true });
      writeFileSync(join(s.project, 'apps', name, 'package.json'), JSON.stringify({ name, scripts: { start: 'node server.js' } }));
      writeFileSync(join(s.project, 'apps', name, 'server.js'), "require('http').createServer().listen(process.env.PORT)\n");
    }
    const live = JSON.stringify({ ...report1([at('web'), at('api')]), kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 4, notes: [] } } }).replace('"findings":[', '"findings":[{"schema":"finding/1","specialist":"kerckhoffs","check":"csp-missing","severity":"warning","message":"GET / has no Content-Security-Policy.","detection":["live"],"where":{"endpoints":[{"method":"GET","route":"/"}]}},');
    copying(s);
    const in64 = (text: string) => Buffer.from(text).toString('base64');
    const started: string[] = [];
    let works = (dir: string) => dir.endsWith('web');
    s.ctx.inspectors!.prover!.run = async (r) => {
      const dir = r.recipe.appDir ?? '';
      started.push(`${dir}: ${r.recipe.start}`);
      if (!works(dir)) return { appStarted: false, probeExit: null, start: { needs: ['it needs dist/main.js'] } } as Awaited<ReturnType<Prover['run']>>;
      return { appStarted: true, probeExit: 1, report: live, seen: readSeen({ port: 3000, sockets: [{ port: 3000, pids: [20] }], procs: [{ pid: 20, ppid: 1, cwd: in64(`/srv/app/${dir}`), argv: in64('node\0server.js\0') }] })! } as Awaited<ReturnType<Prover['run']>>;
    };
    const first = (await s.check(only)).outcome.output;
    expect(first).toMatch(/^Proved\n- Kerckhoffs csp-missing: apps\/web\/server\.js:1\. On a running copy of the app: seen on GET \/: [^\n]*\n\nAdvice, with no harm seen here: Kerckhoffs csp-missing \(1 report\)/);
    expect(first).toMatch(/What command starts apps\/api\?$/);
    started.length = 0;
    works = () => true;
    const { output } = (await s.check({ ...only, starts: { 'apps/api': 'node server.js --port 3000' } })).outcome;
    expect(started).toEqual(['apps/api: node server.js --port 3000']);
    expect(output).toMatch(/^Proved\n- Kerckhoffs csp-missing \(2\): apps\/web\/server\.js:1, apps\/api\/server\.js:1/);
    expect(output).not.toMatch(/What command starts|could not be tried/);
    expect(s.k.calls()).toHaveLength(1);
  });

  it('starts nothing again on a no, and keeps the answer’s place for the next time', async () => {
    const s = setup({ kerckhoffs: report1([POLICY]) });
    app(s);
    copying(s, { appStarted: false, probeExit: null, start: { needs: ['it needs dist/main.js'] } });
    await s.check(only);
    const given = copying(s);
    const ask = s.ctx.permit!.ask;
    s.ctx.permit!.ask = async (r) => (await ask(r), 'no');
    expect((await s.check({ ...only, start: 'node server.js' })).outcome.summary).toBe('You said no');
    expect(given).toHaveLength(0);
    s.ctx.permit!.ask = ask;
    expect((await s.check({ ...only, start: 'node server.js' })).outcome.output).toMatch(/^Proved/);
    expect(s.k.calls()).toHaveLength(1);
  });
});
