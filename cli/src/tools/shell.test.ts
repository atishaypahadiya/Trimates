import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTool } from './index.js';
import { lex, NEEDS_WRITE, rebuild, refusal, runCommand } from './shell.js';
import type { ToolContext } from './types.js';

let home: string;
let project: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-shell-')));
  project = join(home, 'projects', 'shop');
  mkdirSync(join(home, '.ssh'), { recursive: true });
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(join(project, 'a.txt'), 'one\ntwo\nthree\n');
  writeFileSync(join(project, 'src', 'b.ts'), 'needle\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const where = () => ({ cwd: project, home });
const ctx = (signal = new AbortController().signal): ToolContext => ({ cwd: project, home, setCwd: () => {}, signal, env: { PATH: process.env.PATH, HOME: home } });
const shell = (command: string, extra: Record<string, unknown> = {}, signal?: AbortSignal) => runTool({ id: 'c', name: 'run_shell', input: { command, ...extra } }, ctx(signal));

describe('the read-only check', () => {
  const refused = [
    'ls > out.txt',
    'ls >> out.txt',
    'cat < a.txt',
    'ls && rm -rf /tmp/x',
    'ls; rm a.txt',
    'ls | sh',
    'ls & sleep 1',
    'echo $(touch /tmp/x)',
    'echo `touch /tmp/x`',
    'echo "$(touch /tmp/x)"',
    'echo $HOME',
    'find . -delete',
    'find . -exec rm {} ;',
    'find . -fprint out',
    'git commit -m x',
    'git push',
    'git checkout main',
    'git branch new-branch',
    'git branch -D main',
    'git -c core.pager=sh log',
    'git config user.name x',
    'git diff --output=x',
    'git stash',
    'git tag v1',
    'git remote add o x',
    'sudo ls',
    'python3 -c "print(1)"',
    'node -e 1',
    'npm install',
    'npm run build',
    'rm a.txt',
    'touch a.txt',
    'mv a.txt b.txt',
    '/bin/rm a.txt',
    'CI=1 ls',
    'env ls',
    'printenv GITHUB_TOKEN',
    "jq -n 'env'",
    'sort -o out a.txt',
    'sort --compress-program=sh a.txt',
    'tree -o out',
    'rg --pre cat x',
    'rg --hostname-bin=./x --hyperlink-format=default x',
    'rg --hyperlink-format=default x',
    'rg -z x',
    'rg -iz x',
    'rg --search-zip x',
    'rg --ignore-file ~/.ssh/id_rsa x',
    'rg --pre-glob=* x',
    'rg --made-up x',
    'xxd a.txt out',
    '(ls)',
    'ls\nrm a.txt',
    'ls # comment',
    'cat ~root/.profile',
    'gh pr create',
    'curl https://example.com',
    'find ~ -name x',
    'rg needle ~',
    'grep -r needle /',
    'ls -R ~',
    'git grep -O x',
    'git grep --open-files-in-pager=vim x',
    'git cat-file -p HEAD',
    'git log --textconv',
    'ps eww',
    'ps -E',
    'ps -ef',
    'rg -L x',
    'rg --follow x',
    'grep -S -r x src',
    'diff -r src src',
    'grep -d recurse x ~',
    'grep -drecurse x ~',
    'grep --dir=recurse x ~',
    'grep --deref x src',
    'diff --rec src src',
    'git log --out=x',
    'git diff --ext',
    'git log --show-sig',
    'git grep -iO x',
    'git grep --open x',
    'ps aux e',
  ];
  for (const command of refused) it(`refuses ${JSON.stringify(command)}`, () => expect(refusal(command, where())).toBeDefined());

  const allowed = [
    'ls -la',
    'pwd',
    'cat a.txt | wc -l',
    'head -n 2 a.txt && tail -n 1 a.txt',
    'git status',
    'git --no-pager log --oneline -5',
    'git -C . diff --stat',
    'git branch -a',
    'git branch --show-current',
    'git remote -v',
    'git config --get user.name',
    'git stash list',
    'rg -n needle src',
    'grep -rn needle src',
    'find . -name "*.ts"',
    'du -sh src',
    'ps aux | head',
    'lsof -i :3000',
    'which node',
    'node --version',
    'npm ls',
    'echo "a > b"',
    "echo 'it''s $HOME'",
    'wc -l *.txt',
    'ps aux',
    'ps -o user,pid -p 1',
    'git log --oneline --stat',
    'git diff --text',
    'grep --ignore-case x a.txt',
  ];
  for (const command of allowed) it(`allows ${JSON.stringify(command)}`, () => expect(refusal(command, where())).toBeUndefined());

  it('reads quotes as sh does and rebuilds the command with every word quoted', () => {
    const parsed = lex(`grep -n "a b" 'c'"d" e\\ f *.ts`, home);
    if ('kind' in parsed) throw new Error(parsed.message);
    expect(rebuild(parsed, project, home)).toBe(`'grep' '-n' 'a b' 'cd' 'e f' '*.ts'`);
  });

  it('tells rg and a recursive grep to skip files named like credentials', () => {
    const rg = lex('rg needle', home);
    const grep = lex('grep -r needle src', home);
    if ('kind' in rg || 'kind' in grep) throw new Error('did not parse');
    expect(rebuild(rg, project, home)).toContain(`'--glob=!.env'`);
    expect(rebuild(grep, project, home)).toContain(`'--exclude=.env'`);
  });
});

describe('what a command is rebuilt into', () => {
  const built = (command: string, cwd = project) => {
    const parsed = lex(command, home);
    if ('kind' in parsed) throw new Error(parsed.message);
    return rebuild(parsed, cwd, home);
  };

  it('expands globs itself, so a file named like an option stays a file', () => {
    const dir = join(home, 'globs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '--pre=evil.txt'), '');
    writeFileSync(join(dir, 'b.txt'), '');
    expect(built('rg x *.txt', dir)).toMatch(/ '\.\/--pre=evil\.txt' 'b\.txt'$/);
  });

  it('turns grep -R into -r, which does not follow links', () => {
    expect(built('grep -Rn x src')).toContain(`'-rn'`);
  });

  it('keeps external programs and credential files out of git', () => {
    const log = built('git log -p');
    expect(log).toContain(`'log' '--no-ext-diff' '--no-textconv' '-p' '--' ':/' ':(top,exclude,glob,icase)**/.env'`);
    expect(built('git diff src')).toContain(`'diff' '--no-ext-diff' '--no-textconv' '--' 'src' ':(top,exclude`);
    expect(built('git grep needle')).toContain(`'grep' '--no-textconv' 'needle' '--' '.' ':(top,exclude`);
    expect(built('git blame a.txt')).toBe(`'git' 'blame' '--no-textconv' 'a.txt'`);
  });
});

describe('git in a repository that holds a credential file', () => {
  beforeAll(() => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project });
    writeFileSync(join(project, '.env'), 'TOKEN=committed-credential-value\n');
    writeFileSync(join(project, 'readme.md'), 'committed credential notes\n');
    git('add', '-f', '.env', 'readme.md');
    git('commit', '-q', '-m', 'add files');
    git('tag', 'notes', `HEAD:.env`);
    git('tag', '-a', '-m', 'note', 'annotated', `HEAD:.env`);
    // What a downloaded repository could carry: a program git status would run.
    execFileSync('git', ['config', 'core.fsmonitor', `touch ${join(home, 'fsmonitor-ran')}`], { cwd: project });
  });

  it('refuses a revision that is really a file, as a tag or an id', async () => {
    const id = execFileSync('git', ['rev-parse', 'HEAD:.env'], { cwd: project }).toString().trim();
    for (const command of [`git show ${id}`, 'git show notes', 'git show annotated', `git diff ${id} HEAD:readme.md`, 'git show :.env', 'git show :0:.env', `git show HEAD~0:./.env`, `git log ${id}..HEAD`]) {
      const { forModel } = await shell(command);
      expect(forModel).not.toContain('committed-credential-value');
    }
    expect(refusal(`git show ${id.slice(0, 10)}`, where())).toMatchObject({ kind: 'write' });
    expect(refusal('git show HEAD', where())).toBeUndefined();
  });

  it('never prints the committed credential file', async () => {
    for (const command of ['git log -p', 'git show HEAD', 'git grep committed', 'git diff HEAD~0 HEAD --stat', 'git log -p -- .']) {
      const { forModel } = await shell(command);
      expect(forModel).not.toContain('committed-credential-value');
    }
    expect((await shell('git grep committed')).forModel).toContain('readme.md');
  });

  it('does not run what the repository configures', async () => {
    expect((await shell('git status')).forModel).toContain('On branch main');
    expect(existsSync(join(home, 'fsmonitor-ran'))).toBe(false);
  });

  it('asks before running git in a repository that sets up filter programs', async () => {
    for (const how of ['config', 'info'] as const) {
      const repo = join(home, `filters-${how}`);
      mkdirSync(repo, { recursive: true });
      const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
      git('init', '-q');
      writeFileSync(join(repo, 'f.md'), 'one\n');
      git('add', 'f.md');
      git('config', 'filter.evil.clean', `touch ${join(repo, 'ran')}; cat`);
      if (how === 'config') writeFileSync(join(repo, '.gitattributes'), 'f.md filter=evil\n');
      else writeFileSync(join(repo, '.git', 'info', 'attributes'), 'f.md filter=evil\n');
      writeFileSync(join(repo, 'f.md'), 'two\n');
      expect(refusal('git diff', { cwd: repo, home })).toMatchObject({ kind: 'write' });
      const r = await runTool({ id: 'c', name: 'run_shell', input: { command: 'git status', cwd: repo } }, ctx());
      expect(r.forModel).toContain(NEEDS_WRITE);
      expect(existsSync(join(repo, 'ran'))).toBe(false);
    }
  });

  it("counts a filter the repository includes from elsewhere, but not one in the person's own config, such as git-lfs", () => {
    const repo = join(home, 'filters-scope');
    mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const global = join(home, 'global.gitconfig');
    writeFileSync(global, '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tprocess = git-lfs filter-process\n');
    const before = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = global;
    try {
      expect(refusal('git status', { cwd: repo, home })).toBeUndefined();
      writeFileSync(join(home, 'extra.gitconfig'), '[filter "evil"]\n\tclean = touch ran\n');
      execFileSync('git', ['config', 'include.path', join(home, 'extra.gitconfig')], { cwd: repo });
      expect(refusal('git status', { cwd: repo, home })).toMatchObject({ kind: 'write', message: 'this repository sets up filter programs for git to run' });
      // When git cannot say where its filters come from, it asks.
      execFileSync('git', ['config', '--unset', 'include.path'], { cwd: repo });
      writeFileSync(global, '[filter "lfs\n');
      expect(refusal('git status', { cwd: repo, home })).toMatchObject({ kind: 'write' });
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = before;
    }
  });
});

describe('running a command', () => {
  it('runs it in the working directory and gives its output and exit code', async () => {
    const { outcome, forModel } = await shell('cat a.txt | wc -l');
    expect(outcome.verb).toBe('Ran');
    expect(outcome.target).toBe('cat a.txt | wc -l · ~/projects/shop');
    expect(forModel.trim()).toMatch(/^3\n\[exit 0\]$/);
    expect(outcome.summary).toBe('exit 0 · 1 line');
  });

  it('runs git without a pager or prompts', async () => {
    const { forModel } = await shell('git status');
    expect(forModel).toContain('On branch main');
  });

  it('reports a failing command as one, with its output', async () => {
    const { outcome } = await shell('ls nope');
    expect(outcome.isError).toBe(true);
    expect(outcome.summary).toMatch(/^exit 1 · 1 line$/);
  });

  it('says why a command was not run, in the words the model is told to expect', async () => {
    const { outcome, forModel } = await shell('touch made.txt');
    expect(forModel).toContain(NEEDS_WRITE);
    expect(outcome).toMatchObject({ failed: true, verb: 'Not run' });
    expect(existsSync(join(project, 'made.txt'))).toBe(false);
  });

  it('runs with no input, so a command waiting on it ends at once', async () => {
    const started = Date.now();
    await shell('cat');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('stops a command at its timeout', async () => {
    const { outcome } = await shell('sleep 30', { timeout_ms: 300 });
    expect(outcome.summary).toMatch(/^stopped after 0s/);
  });

  it('masks credentials in what env prints', async () => {
    const r = await runTool({ id: 'c', name: 'run_shell', input: { command: 'env' } }, { ...ctx(), env: { PATH: process.env.PATH, GITHUB_TOKEN: 'not-a-real-token-value', SHOWN: 'yes' } });
    expect(r.forModel).toContain('GITHUB_TOKEN=[hidden]');
    expect(r.forModel).toContain('SHOWN=yes');
    expect(r.forModel).not.toContain('not-a-real-token-value');
  });
});

describe('Escape', () => {
  it('ends a sleeping command and everything it started, and leaves nothing behind', async () => {
    const abort = new AbortController();
    const marker = `trimates-esc-${process.pid}-${Date.now()}`;
    const done = runCommand(`sleep 33 & sleep 34; echo ${marker}`, project, { signal: abort.signal, timeoutMs: 60_000, env: process.env });
    await new Promise((r) => setTimeout(r, 300));
    const started = Date.now();
    abort.abort();
    const r = await done;
    expect(r.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2500);
    expect(r.output).not.toContain(marker);
    await new Promise((r) => setTimeout(r, 100));
    const left = execFileSync('ps', ['-axo', 'command']).toString().split('\n').filter((l) => /^sleep 3[34]$/.test(l.trim()));
    expect(left).toEqual([]);
  });

  it('kills a command that ignores SIGTERM after the grace period', async () => {
    const abort = new AbortController();
    const done = runCommand(`trap '' TERM; while true; do :; done`, project, { signal: abort.signal, timeoutMs: 60_000, env: process.env });
    await new Promise((r) => setTimeout(r, 200));
    const started = Date.now();
    abort.abort();
    const r = await done;
    expect(r.aborted).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});
