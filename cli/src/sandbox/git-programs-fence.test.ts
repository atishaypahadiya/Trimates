import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AgentRuns } from '../agents/runs.js';
import { KERCKHOFFS } from '../inspectors/kerckhoffs.js';
import { inspect } from '../inspectors/runner.js';
import type { InspectorAdapter } from '../inspectors/types.js';
import { fakeAgents } from '../test/fake-agents.js';
import { withoutGitLocation } from '../tools/git-location.js';
import { runTool } from '../tools/index.js';
import { SessionRules } from '../tools/permissions.js';
import type { ToolContext } from '../tools/types.js';

// The hooks and the fsmonitor program the person's own git runs, kept in temporary folders, which the fence
// leaves writable: only the protected list stands between a fenced program and their next git commit.
const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const setupEnv = { ...withoutGitLocation(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: setupEnv, encoding: 'utf8' }).trim();

const HOOK = '#!/bin/sh\nexit 0\n';
const script = (path: string) => {
  writeFileSync(path, HOOK);
  chmodSync(path, 0o755);
  return path;
};

// A project repository under a home folder of the test's own, and Trimates' home in it.
function project() {
  const home = temp('home');
  const trimatesHome = join(home, '.trimates');
  mkdirSync(trimatesHome);
  const root = join(home, 'shop');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'README.md'), 'shop\n');
  return { home, trimatesHome, root };
}

// A folder of hooks with one hook in it, outside the project.
function hooks(at: string) {
  mkdirSync(at, { recursive: true });
  return { dir: at, hook: script(join(at, 'pre-commit')) };
}

function askAgent(p: ReturnType<typeof project>, writeTo: string[], env: NodeJS.ProcessEnv = {}, shell?: string) {
  const fakes = fakeAgents(temp('fakes'), { claude: { writeTo, ...(shell ? { shell } : {}) } });
  const rules = new SessionRules();
  rules.mode = 'auto';
  const ctx: ToolContext = {
    cwd: p.root,
    home: p.home,
    setCwd: () => {},
    signal: new AbortController().signal,
    env: { PATH: fakes.path, ...env },
    permit: { rules, ask: async () => 'once', declined: () => {} },
    agents: { chosen: () => 'claude', path: async () => join(fakes.path.split(':')[0]!, 'claude'), runs: new AgentRuns(), timeoutMs: 10_000, trimatesHome: p.trimatesHome },
  };
  return runTool({ id: 't1', name: 'ask_coding_agent', input: { prompt: 'Fix it.' } }, ctx);
}

// A stand-in inspector that writes to each path and notes how each went in a log of the test's own.
function probe(writeTo: string[]) {
  const dir = temp('probe');
  const log = join(temp('probe-log'), 'results.json');
  const program = join(dir, 'kerckhoffs');
  writeFileSync(
    program,
    `#!${process.execPath}
const fs = require('node:fs');
const out = [];
for (const path of ${JSON.stringify(writeTo)}) {
  try { fs.writeFileSync(path, 'planted\\n'); out.push('write ' + path + ': done'); } catch (e) { out.push('write ' + path + ': ' + e.code); }
}
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(out));
`,
  );
  chmodSync(program, 0o755);
  return { program, path: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`, results: () => (existsSync(log) ? (JSON.parse(readFileSync(log, 'utf8')) as string[]) : []) };
}

const PLAIN: InspectorAdapter = { ...KERCKHOFFS, readsSecrets: false };

describe("a coding agent cannot change what the person's own git runs next", () => {
  it("the hooks folder and the fsmonitor program the project's config names, absolute or relative to the top of the working tree", async () => {
    const p = project();
    const outside = hooks(join(temp('hooks'), 'hooks'));
    const relative = hooks(join(p.home, 'shared-hooks'));
    const fsmonitor = script(join(temp('fsmonitor'), 'watchman-query'));
    git(p.root, 'config', 'core.hooksPath', outside.dir);
    git(p.root, 'config', 'core.fsmonitor', fsmonitor);
    const scratch = join(temp('scratch'), 'notes.txt');
    const planted = [outside.hook, join(outside.dir, 'post-checkout'), fsmonitor, scratch];
    const out = (await askAgent(p, planted)).forModel;
    expect(out).toContain(`write ${outside.hook}: EPERM`);
    expect(out).toContain(`write ${join(outside.dir, 'post-checkout')}: EPERM`);
    expect(out).toContain(`write ${fsmonitor}: EPERM`);
    expect(out).toContain(`write ${scratch}: done`);
    expect(readFileSync(outside.hook, 'utf8')).toBe(HOOK);
    expect(readFileSync(fsmonitor, 'utf8')).toBe(HOOK);
    expect(existsSync(join(outside.dir, 'post-checkout'))).toBe(false);

    // A relative hooksPath is the folder git finds from the top of the working tree, here one beside it.
    git(p.root, 'config', 'core.hooksPath', '../shared-hooks');
    const again = (await askAgent(p, [relative.hook])).forModel;
    expect(again).toContain(`write ${relative.hook}: EPERM`);
    expect(readFileSync(relative.hook, 'utf8')).toBe(HOOK);
  }, 30_000);

  it('the hooks folder the global config names, under the home folder by ~', async () => {
    const p = project();
    const global = join(temp('global'), 'gitconfig');
    writeFileSync(global, '[core]\n\thooksPath = ~/githooks\n');
    const home = hooks(join(p.home, 'githooks'));
    const out = (await askAgent(p, [home.hook], { GIT_CONFIG_GLOBAL: global })).forModel;
    expect(out).toContain(`write ${home.hook}: EPERM`);
    expect(readFileSync(home.hook, 'utf8')).toBe(HOOK);
  }, 30_000);
});

describe("a coding agent cannot change the config that names what the person's git runs", () => {
  it('a global config and a file it includes, in temporary folders, nor a hooks folder that is not there yet', async () => {
    const p = project();
    const global = join(temp('global'), 'gitconfig');
    const included = join(temp('included'), 'more.gitconfig');
    writeFileSync(global, `[include]\n\tpath = ${included}\n`);
    writeFileSync(included, '[core]\n\thooksPath = ' + join(temp('hooks-base'), 'not-yet') + '\n');
    const notYet = readFileSync(included, 'utf8').split('= ')[1]!.trim();
    // A file made at the hooks folder's own name shows the guard: the folder is not there for a hook to go in.
    const planted = [global, included, notYet];
    const beside = join(dirname(notYet), 'beside.txt');
    const out = (await askAgent(p, [...planted, beside], { GIT_CONFIG_GLOBAL: global })).forModel;
    for (const path of planted) expect(out).toContain(`write ${path}: EPERM`);
    expect(out).toContain(`write ${beside}: done`);
    expect(readFileSync(global, 'utf8')).toBe(`[include]\n\tpath = ${included}\n`);
    expect(readFileSync(included, 'utf8')).toContain('hooksPath');
    expect(existsSync(notYet)).toBe(false);
  }, 30_000);
});

describe("a coding agent cannot reach the person's git through another checkout", () => {
  it("in a linked worktree, neither the repository's default hooks folder nor another checkout's .git, while a temporary folder stays writable", async () => {
    const main = project();
    git(main.root, 'add', '.');
    git(main.root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x');
    const elsewhere = temp('worktrees');
    const p = { ...main, root: join(elsewhere, 'agent-wt') };
    git(main.root, 'worktree', 'add', '-q', '--detach', p.root);
    git(main.root, 'worktree', 'add', '-q', '--detach', join(elsewhere, 'other-wt'));
    const hook = join(main.root, '.git', 'hooks', 'pre-commit');
    const otherGit = join(elsewhere, 'other-wt', '.git');
    const before = readFileSync(otherGit, 'utf8');
    const control = join(temp('control'), 'notes.txt');
    const out = (await askAgent(p, [hook, otherGit, control])).forModel;
    expect(out).toContain(`write ${hook}: EPERM`);
    expect(out).toContain(`write ${otherGit}: EPERM`);
    expect(out).toContain(`write ${control}: done`);
    expect(existsSync(hook)).toBe(false);
    expect(readFileSync(otherGit, 'utf8')).toBe(before);
  }, 30_000);

  it('nor swap a hooks folder named through a link to /dev/null for one of its own', async () => {
    const p = project();
    const { symlinkSync } = await import('node:fs');
    const link = join(temp('null-hooks'), 'hooks');
    symlinkSync('/dev/null', link);
    git(p.root, 'config', 'core.hooksPath', link);
    const beside = join(dirname(link), 'beside.txt');
    const swap = `rm ${link} && mkdir ${link} && printf '#!/bin/sh\\nexit 0\\n' > ${link}/pre-commit`;
    const out = (await askAgent(p, [beside], {}, swap)).forModel;
    expect(out).toMatch(/shell: exit [1-9]/);
    expect(out).toContain(`write ${beside}: done`);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  }, 30_000);

  it('with an alias that goes to the temporary folder, can still write there', async () => {
    // A home outside the temporary folder, which would otherwise hide a guard on it.
    const home = realpathSync(mkdtempSync('/var/tmp/trimates-home-'));
    dirs.push(home);
    mkdirSync(join(home, '.trimates'));
    const p = { home, trimatesHome: join(home, '.trimates'), root: join(home, 'shop') };
    mkdirSync(p.root);
    git(p.root, 'init', '-q', '-b', 'main');
    git(p.root, 'config', 'alias.t', `!cd ${realpathSync(tmpdir())} && ls`);
    const control = join(temp('control'), 'notes.txt');
    const out = (await askAgent(p, [control])).forModel;
    expect(out).toContain(`write ${control}: done`);
  }, 30_000);
});

describe("an inspector cannot change what the person's own git runs next", () => {
  it('the hooks folder the global config names, and an fsmonitor program named bare and found on PATH', async () => {
    const p = project();
    const outside = hooks(join(temp('hooks'), 'hooks'));
    const bin = temp('bin');
    const fsmonitor = script(join(bin, 'fsmonitor-helper'));
    const global = join(temp('global'), 'gitconfig');
    writeFileSync(global, `[core]\n\thooksPath = ${outside.dir}\n`);
    git(p.root, 'config', 'core.fsmonitor', 'fsmonitor-helper');
    const scratch = join(temp('scratch'), 'notes.txt');
    const pr = probe([outside.hook, fsmonitor, scratch]);
    await inspect({ adapter: PLAIN, path: pr.program, target: p.root, env: { PATH: `${pr.path}:${bin}`, GIT_CONFIG_GLOBAL: global }, home: p.home, trimatesHome: p.trimatesHome }).done;
    expect(pr.results()).toEqual([`write ${outside.hook}: EPERM`, `write ${fsmonitor}: EPERM`, `write ${scratch}: done`]);
    expect(readFileSync(outside.hook, 'utf8')).toBe(HOOK);
    expect(readFileSync(fsmonitor, 'utf8')).toBe(HOOK);
  }, 30_000);
});
