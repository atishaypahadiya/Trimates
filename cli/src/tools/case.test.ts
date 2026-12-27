import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { detectInspectors } from '../inspectors/index.js';
import { FakeBrain } from '../test/fake-brain.js';
import { erlangReport, fakeErlang, fakeInspector, NO_BUNDLE, report1 } from '../test/fake-inspectors.js';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { SameLogin, ToolContext } from './types.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(s: { answer?: Decision; mode?: SessionRules['mode']; same?: SameLogin } = {}) {
  const home = temp('home');
  const project = join(home, 'shop');
  mkdirSync(join(project, 'api'), { recursive: true });
  writeFileSync(join(project, 'api', 'pay.js'), "fetch('https://pay.example')\n");
  writeFileSync(join(project, '.env'), 'KEY=x\n');
  const k = fakeInspector(temp('k'), { report: report1([]), exit: 0 });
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
  const check = (input = {}) => runTool({ id: 't', name: 'check_app', input }, ctx);
  return { check, home, asked, k, e, declined: () => declined, trimatesHome };
}

describe('check_app', { timeout: 30_000 }, () => {
  it('checks a folder without git after one question, and leaves nothing behind but the board', async () => {
    const brain = new FakeBrain('openai', 'm', { replies: [[{ tool: 'read_file', input: { path: 'api/pay.js' } }], ['Done.'], [{ tool: 'tell_stories', input: { stories: [{ title: 'Paying can hang', harm: 'stops', wrong: [{ text: 'The call has no time limit.', entries: [1] }], means: { text: 'A customer waits.', entries: [1] }, fix: { text: 'Give it one.', entries: [1] } }] } }]] });
    const s = setup({ same: { kind: 'brain', name: 'Model M', brain } });
    const { outcome } = await s.check({ leave_out: ['kerckhoffs', 'itten'] });
    expect(outcome.output).toMatch(/^Likely: Paying can hang\nThe call has no time limit\.\nA customer waits\.\nFix: Give it one\.\nWhere: api\/pay\.js:1\nReported by: Erlang no-timeout/);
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
