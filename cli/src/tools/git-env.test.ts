import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { agentEnv } from '../agents/env.js';
import { probeRepo } from '../run/repo.js';
import { runTool } from './index.js';
import { assess } from './permissions.js';
import { commandEnv, GIT_LOCATION, GIT_SAFETY, gitEnv, runCommand } from './shell.js';

// Variables that point git at a repository other than the folder it runs in. Trimates started from a git hook,
// or from a shell that set one, would otherwise have every git it runs, and every agent and inspector, work on
// that repository while the screen names the project.
const LOCATION = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX'];

let home: string;
let plainEnv: NodeJS.ProcessEnv;
let elsewhere: string;
let project: string;

beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-git-env-')));
  writeFileSync(join(home, 'global.gitconfig'), '');
  plainEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: join(home, 'global.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  elsewhere = repo('elsewhere', 'elsewhere-only.txt');
  // Its own settings would run a program, which the project's do not.
  git(elsewhere, 'config', 'filter.x.clean', 'cat');
  project = repo('project', 'project-only.txt');
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const saved = { ...process.env };
afterEach(() => {
  for (const name of LOCATION) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env: plainEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

function repo(name: string, file: string) {
  const dir = join(home, name);
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, file), 'x\n');
  git(dir, 'add', file);
  git(dir, 'commit', '-q', '-m', 'c');
  return dir;
}

const pointingElsewhere = () => ({
  GIT_DIR: join(elsewhere, '.git'),
  GIT_WORK_TREE: elsewhere,
  GIT_COMMON_DIR: join(elsewhere, '.git'),
  GIT_INDEX_FILE: join(elsewhere, '.git', 'index'),
  GIT_OBJECT_DIRECTORY: join(elsewhere, '.git', 'objects'),
  GIT_ALTERNATE_OBJECT_DIRECTORIES: join(elsewhere, '.git', 'objects'),
  GIT_PREFIX: 'sub/',
});

describe('git variables inherited from whatever started Trimates', () => {
  it('are the seven that point git at another repository', () => {
    expect([...GIT_LOCATION].sort()).toEqual([...LOCATION].sort());
  });

  it('never reach a command Trimates runs, which works on the folder it runs in', async () => {
    const env = commandEnv({ ...plainEnv, ...pointingElsewhere() });
    for (const name of LOCATION) expect(env[name], name).toBeUndefined();
    const r = await runCommand('git ls-files', project, { signal: new AbortController().signal, timeoutMs: 15_000, env: { ...plainEnv, ...pointingElsewhere() } });
    expect(r.output.trim()).toBe('project-only.txt');
  });

  it('never reach a coding agent or an inspector', () => {
    const env = agentEnv({ ...plainEnv, ...pointingElsewhere() }, {});
    for (const name of LOCATION) expect(env[name], name).toBeUndefined();
  });

  it('never steer the check of a git command to another repository’s settings', () => {
    Object.assign(process.env, pointingElsewhere());
    expect(assess('git status', { cwd: project, home })).toMatchObject({ tier: 1 });
    Object.assign(process.env, { GIT_DIR: join(project, '.git'), GIT_WORK_TREE: project });
    expect(assess('git status', { cwd: elsewhere, home })).toMatchObject({ tier: 3 });
  });

  it('never steer the probe of a project to another repository', () => {
    Object.assign(process.env, pointingElsewhere());
    expect(probeRepo(project, home)).toMatchObject({ kind: 'git', root: project });
  });
});

describe('a partial clone missing an object git needs', () => {
  it('says why git could not read it, and how to get it, rather than leave a bare git error', async () => {
    const origin = repo('origin', 'f');
    writeFileSync(join(origin, 'f'), 'second\n');
    git(origin, 'commit', '-q', '-am', 'second');
    git(origin, 'config', 'uploadpack.allowFilter', 'true');
    const clone = join(home, 'partial');
    git(home, 'clone', '-q', '--no-local', '--filter=blob:none', `file://${origin}`, clone);

    for (const command of ['git log -p', 'git show HEAD~1:f']) {
      const { outcome } = await runTool({ id: 'c', name: 'run_shell', input: { command } }, { cwd: clone, home, setCwd: () => {}, signal: new AbortController().signal, env: plainEnv });
      expect(outcome.output, command).toContain('partial clone');
      expect(outcome.output, command).toContain('runs git with that fetch off');
    }
    const { outcome } = await runTool({ id: 'c', name: 'run_shell', input: { command: 'git show HEAD:f' } }, { cwd: clone, home, setCwd: () => {}, signal: new AbortController().signal, env: plainEnv });
    expect(outcome.output).not.toContain('partial clone');
  });
});

describe('git variables inherited that override the settings Trimates runs git with', () => {
  // git reads GIT_CONFIG_PARAMETERS, which git -c sets for every hook and alias it starts, after the
  // GIT_CONFIG_COUNT entries Trimates adds, so it outranks them.
  const OVERRIDING = ['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG', 'GIT_EXEC_PATH', 'GIT_REPLACE_REF_BASE', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE', 'GIT_NAMESPACE', 'GIT_QUARANTINE_PATH', 'GIT_EXTERNAL_DIFF'];
  const saved = process.env.GIT_CONFIG_PARAMETERS;
  afterEach(() => {
    if (saved === undefined) delete process.env.GIT_CONFIG_PARAMETERS;
    else process.env.GIT_CONFIG_PARAMETERS = saved;
  });

  it('never reach a command, an agent, an inspector or git Trimates runs itself', () => {
    const inherited = { ...plainEnv, ...Object.fromEntries(OVERRIDING.map((n) => [n, 'x'])), GIT_CONFIG_KEY_99: 'core.fsmonitor', GIT_CONFIG_VALUE_99: 'x' };
    for (const env of [commandEnv(inherited), agentEnv(inherited, {})]) for (const name of [...OVERRIDING, 'GIT_CONFIG_KEY_99', 'GIT_CONFIG_VALUE_99']) expect(env[name], name).toBeUndefined();
    Object.assign(process.env, Object.fromEntries(OVERRIDING.map((n) => [n, 'x'])));
    try {
      const env = gitEnv();
      for (const name of OVERRIDING) expect(env[name], name).toBeUndefined();
    } finally {
      for (const name of OVERRIDING) delete process.env[name];
    }
  });

  it('never runs a program git -c named, in a command that runs without asking', async () => {
    const mark = join(home, 'params-MARK');
    writeFileSync(join(project, 'project-only.txt'), 'changed\n');
    const r = await runCommand('git diff', project, { signal: new AbortController().signal, timeoutMs: 15_000, env: { ...plainEnv, GIT_CONFIG_PARAMETERS: `'diff.external'='touch ${mark}; true'` } });
    expect(r.output).toContain('changed');
    expect(existsSync(mark)).toBe(false);
    git(project, 'checkout', '--', 'project-only.txt');
  });

  it('never runs a program git -c named, in the checks Trimates makes itself', () => {
    const mark = join(home, 'probe-MARK');
    process.env.GIT_CONFIG_PARAMETERS = `'core.fsmonitor'='touch ${mark}; false'`;
    expect(probeRepo(project, home)).toMatchObject({ kind: 'git' });
    expect(existsSync(mark)).toBe(false);
  });

  it('never reads a system gitattributes file, which could name a filter the global config sets up', () => {
    expect(GIT_SAFETY.GIT_ATTR_NOSYSTEM).toBe('1');
  });

  // Its numbered entries go, so a count left behind would name entries git cannot find, and every git a
  // coding agent or an inspector ran would stop at once.
  it('leave no count of settings behind with the settings it counted', () => {
    const inherited = { ...plainEnv, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'x' };
    for (const env of [commandEnv(inherited), agentEnv(inherited, {})]) {
      const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: project, env, encoding: 'utf8' });
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    }
  });

  // GIT_TRACE and its kin name a file git writes every command line and path to, wherever that is.
  it('never have git Trimates runs, or an agent, write a trace to a file they name', () => {
    const traces = ['GIT_TRACE', 'GIT_TRACE2', 'GIT_TRACE2_EVENT', 'GIT_TRACE2_PERF', 'GIT_TRACE_PACKET', 'GIT_TRACE_SETUP', 'GIT_TRACE_PERFORMANCE', 'GIT_TRACE_CURL'];
    const inherited = { ...plainEnv, ...Object.fromEntries(traces.map((n) => [n, join(home, `${n}.log`)])) };
    for (const env of [commandEnv(inherited), agentEnv(inherited, {})]) for (const name of traces) expect(env[name], name).toBeUndefined();
    const file = join(home, 'probe-trace.log');
    process.env.GIT_TRACE = file;
    try {
      for (const name of traces) expect(gitEnv()[name], name).toBeUndefined();
      expect(probeRepo(project, home)).toMatchObject({ kind: 'git' });
      expect(existsSync(file)).toBe(false);
    } finally {
      delete process.env.GIT_TRACE;
    }
  });
});

describe('a linked worktree of a repository with its own attributes', () => {
  // git reads info/attributes from the repository's own .git, not the worktree's record, so a check of the
  // record alone would let a filter the attributes name run outside the fence.
  it('is refused, as the repository itself is', () => {
    const main = repo('attributes-main', 'a.txt');
    const linked = join(home, 'attributes-linked');
    git(main, 'worktree', 'add', '-q', '--detach', linked);
    mkdirSync(join(main, '.git', 'info'), { recursive: true });
    writeFileSync(join(main, '.git', 'info', 'attributes'), '* filter=x\n');
    expect(probeRepo(main, home)).toMatchObject({ kind: 'unsafe', why: expect.stringMatching(/own attributes/) });
    expect(probeRepo(linked, home)).toMatchObject({ kind: 'unsafe', why: expect.stringMatching(/own attributes/) });
  });
});
