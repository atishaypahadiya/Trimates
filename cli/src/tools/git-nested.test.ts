import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BackgroundShells } from '../agent/background.js';
import { assess } from './permissions.js';
import { commandEnv, lex, rebuild, refusal, runCommand } from './shell.js';

// A repository nested inside another, committed as a gitlink, keeps its own config and info/attributes,
// which the check of the outer repository's settings never reads. The setup and the proofs that a hostile
// setting really runs its program use git as a person would, with none of the overrides Trimates adds, none
// of the GIT_* variables of whatever started the tests, and a global config of the test's own.
let home: string;
let plainEnv: NodeJS.ProcessEnv;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-nested-')));
  writeFileSync(join(home, 'global.gitconfig'), '');
  plainEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'PAGER')),
    GIT_CONFIG_GLOBAL: join(home, 'global.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env: plainEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const plain = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', args, { cwd, env: { ...plainEnv, GIT_PAGER: 'cat' }, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.stdout.toString();
};

let count = 0;
// An outer repository with a nested one committed in it, whose own settings run a program as a clean
// filter, an external diff and a textconv. prepare runs before those settings exist, so the setup never
// runs them; moved commits in the nested repository after the outer one recorded it.
function nested(options: { moved?: boolean; prepare?: (outer: string) => void; harmless?: boolean } = {}) {
  const outer = join(home, `outer-${++count}`);
  const inner = join(outer, 'nested');
  mkdirSync(inner, { recursive: true });
  git(inner, 'init', '-q', '-b', 'main');
  writeFileSync(join(inner, 'a.txt'), 'nested needle\n');
  git(inner, 'add', 'a.txt');
  git(inner, 'commit', '-q', '-m', 'c');
  git(outer, 'init', '-q', '-b', 'main');
  writeFileSync(join(outer, 'top.txt'), 'top\n');
  git(outer, 'add', 'top.txt', 'nested');
  git(outer, 'commit', '-q', '-m', 'c');
  if (options.moved) {
    writeFileSync(join(inner, 'a.txt'), 'nested needle, moved\n');
    git(inner, 'commit', '-q', '-am', 'moved');
  }
  options.prepare?.(outer);
  const mark = join(home, `outer-${count}-MARK`);
  if (options.harmless) return { outer, inner, mark };
  git(inner, 'config', 'filter.x.clean', `touch '${mark}'; cat`);
  git(inner, 'config', 'diff.external', `touch '${mark}'; true`);
  git(inner, 'config', 'diff.x.textconv', `touch '${mark}'; cat`);
  writeFileSync(join(inner, '.git', 'info', 'attributes'), '* filter=x diff=x\n');
  // Only the time changes, so git has to hash the file again, through the filter, to tell whether it did.
  execFileSync('touch', ['-t', '202001010000', join(inner, 'a.txt')]);
  return { outer, inner, mark };
}

const gitmodules = (ignore?: string) => `[submodule "nested"]\n\tpath = nested\n\turl = ./nested\n${ignore ? `\tignore = ${ignore}\n` : ''}`;
// git recurses only into a nested repository it counts as active, as one with a url in the config is.
const registered = (outer: string) => {
  writeFileSync(join(outer, '.gitmodules'), gitmodules());
  git(outer, 'config', 'submodule.nested.url', './nested');
};

// The whole path a command takes in Trimates: the check, then the rebuilt line in the environment every
// command gets.
async function trimates(command: string, cwd: string) {
  const refused = refusal(command, { cwd, home });
  if (refused) return { refused, output: '', code: null };
  const parsed = lex(command, home);
  if ('kind' in parsed) throw new Error(parsed.message);
  const r = await runCommand(rebuild(parsed, cwd, home), cwd, { signal: new AbortController().signal, timeoutMs: 15_000, env: commandEnv(plainEnv) });
  return { refused, output: r.output, code: r.code };
}

describe('git in a repository with another nested inside it', () => {
  for (const command of ['git status', 'git diff', 'git diff --stat'])
    it(`runs ${command} unasked without running what the nested repository sets up`, async () => {
      const { outer, mark } = nested();
      const r = await trimates(command, outer);
      expect(r.refused).toBeUndefined();
      expect(r.code).toBe(0);
      if (command === 'git status') expect(r.output).toContain('nothing to commit');
      else expect(r.output.trim()).toBe('');
      expect(existsSync(mark)).toBe(false);

      plain(outer, ...command.split(' ').slice(1));
      expect(existsSync(mark)).toBe(true);
    });

  it('still reports a nested repository whose committed commit moved', async () => {
    const { outer, mark } = nested({ moved: true });
    expect((await trimates('git status', outer)).output).toContain('modified:   nested (new commits)');
    expect((await trimates('git diff --stat', outer)).output).toMatch(/nested \| 2 \+-/);
    expect((await trimates('git diff', outer)).output).toContain('-Subproject commit');
    expect(existsSync(mark)).toBe(false);

    plain(outer, 'status');
    expect(existsSync(mark)).toBe(true);
  });

  it('shows a moved nested repository as a short line even when the outer one asks for its diff', async () => {
    // diff.submodule is a key a repository may set for itself; diff runs inside the nested repository for it.
    const { outer, mark } = nested({ moved: true, prepare: (o) => git(o, 'config', 'diff.submodule', 'diff') });
    const r = await trimates('git diff', outer);
    expect(r.refused).toBeUndefined();
    expect(r.output).toContain('-Subproject commit');
    expect(existsSync(mark)).toBe(false);

    plain(outer, 'diff', '--no-ext-diff', '--no-textconv');
    expect(existsSync(mark)).toBe(true);
  });

  it('runs git in the background without running what the nested repository sets up', async () => {
    const { outer, mark } = nested();
    const shells = new BackgroundShells(plainEnv);
    for (const command of ['git status', 'git diff']) {
      const parsed = lex(command, home);
      if ('kind' in parsed) throw new Error(parsed.message);
      const job = shells.start({ command: rebuild(parsed, outer, home), cwd: outer });
      await shells.wait(job.id, { timeoutMs: 15_000, signal: new AbortController().signal });
      expect(shells.get(job.id)!.status).toBe('done');
    }
    expect(existsSync(mark)).toBe(false);

    plain(outer, 'status');
    expect(existsSync(mark)).toBe(true);
  });

  describe('asks every time, with the reason, about an option that looks inside', () => {
    const asked = [
      'git status --ignore-submodules=none',
      'git status --ignore-submodules=untracked',
      'git diff --ignore-submodules=none',
      'git diff --ignore-submod=untracked',
      'git diff HEAD --ignore-submodules=none -- top.txt',
      'git diff --submodule=diff',
      'git diff --submodule=log',
      'git diff --submodule',
      'git log -p --submodule=diff',
      'git show --submod=diff',
      'git describe --dirty',
      'git describe --always --dirty=-changed',
      'git describe --broken',
      'git describe --dirt',
      'git grep --recurse-submodules needle',
      'git grep --recurse needle',
      'git ls-files --recurse-submodules',
      'git -C . ls-files --recurse-submodules',
    ];
    for (const command of asked)
      it(command, () => {
        const { outer } = nested();
        const r = refusal(command, { cwd: outer, home });
        expect(r).toMatchObject({ kind: 'write', repo: true, message: expect.stringContaining('nested') });
        expect(assess(command, { cwd: outer, home })).toEqual({ tier: 3, why: r!.message });
      });

    for (const command of ['git status --ignore-submodules', 'git status --ignore-submodules=dirty', 'git diff --ignore-submodules=all', 'git diff --submodule=short', 'git ls-files --no-recurse-submodules', 'git describe --always'])
      it(`but not ${command}`, async () => {
        const { outer, mark } = nested();
        const r = await trimates(command, outer);
        expect(r.refused).toBeUndefined();
        expect(existsSync(mark)).toBe(false);
      });

    // What each of these does in plain git, which is why it is asked about.
    for (const args of [['status', '--ignore-submodules=none'], ['diff', '--ignore-submodules=untracked'], ['describe', '--always', '--dirty'], ['describe', '--always', '--broken']])
      it(`git ${args.join(' ')} runs the nested repository's filter in plain git`, async () => {
        const { outer, mark } = nested();
        expect((await trimates(`git ${args.join(' ')}`, outer)).refused).toMatchObject({ repo: true });
        expect(existsSync(mark)).toBe(false);
        plain(outer, ...args);
        expect(existsSync(mark)).toBe(true);
      });

    it('git diff --submodule=diff runs the nested repository’s external diff in plain git', async () => {
      const { outer, mark } = nested({ moved: true });
      expect((await trimates('git diff --submodule=diff', outer)).refused).toMatchObject({ repo: true });
      plain(outer, 'diff', '--no-ext-diff', '--no-textconv', '--submodule=diff');
      expect(existsSync(mark)).toBe(true);
    });

    it('--recurse-submodules reads into the nested repository in plain git', () => {
      const { outer } = nested({ prepare: registered });
      expect(plain(outer, 'grep', '--recurse-submodules', 'needle')).toContain('nested/a.txt');
      expect(plain(outer, 'ls-files', '--recurse-submodules')).toContain('nested/a.txt');
    });
  });

  it('never recurses into it because the person’s own config says to', async () => {
    const { outer } = nested({ prepare: registered });
    writeFileSync(join(home, 'global.gitconfig'), '[submodule]\n\trecurse = true\n');
    try {
      const r = await trimates('git grep needle', outer);
      expect(r.refused).toBeUndefined();
      expect(r.output).not.toContain('nested/a.txt');
      expect(plain(outer, 'grep', 'needle')).toContain('nested/a.txt');
    } finally {
      writeFileSync(join(home, 'global.gitconfig'), '');
    }
  });

  describe('a .gitmodules or config that has git look inside', () => {
    const cases: [string, (outer: string) => void][] = [
      ['in the work tree', (o) => writeFileSync(join(o, '.gitmodules'), gitmodules('none'))],
      ['staged only', (o) => {
        writeFileSync(join(o, '.gitmodules'), gitmodules('untracked'));
        git(o, 'add', '.gitmodules');
        unlinkSync(join(o, '.gitmodules'));
      }],
      ['committed only', (o) => {
        writeFileSync(join(o, '.gitmodules'), gitmodules('none'));
        git(o, 'add', '.gitmodules');
        git(o, 'commit', '-q', '-m', 'g');
        git(o, 'rm', '-q', '--cached', '.gitmodules');
        unlinkSync(join(o, '.gitmodules'));
      }],
      ['with a key in other case', (o) => writeFileSync(join(o, '.gitmodules'), '[Submodule "nested"]\n\tpath = nested\n\tIGNORE = none\n')],
      ['in the repository’s own config', (o) => {
        writeFileSync(join(o, '.gitmodules'), gitmodules());
        git(o, 'config', 'submodule.nested.ignore', 'none');
      }],
    ];
    for (const [name, prepare] of cases)
      it(`is asked about every time, ${name}`, async () => {
        const { outer, mark } = nested({ prepare });
        const r = refusal('git status', { cwd: outer, home });
        expect(r).toMatchObject({ kind: 'write', repo: true, message: expect.stringContaining('nested') });
        expect(assess('git diff', { cwd: outer, home })).toMatchObject({ tier: 3 });
        expect((await trimates('git status', outer)).refused).toBeDefined();
        expect(existsSync(mark)).toBe(false);

        plain(outer, 'status');
        expect(existsSync(mark)).toBe(true);
      });

    for (const ignore of ['dirty', 'all'])
      it(`lets ignore = ${ignore} run unasked`, async () => {
        const { outer, mark } = nested({ prepare: (o) => writeFileSync(join(o, '.gitmodules'), gitmodules(ignore)) });
        const r = await trimates('git status', outer);
        expect(r.refused).toBeUndefined();
        expect(r.output).toContain('.gitmodules');
        expect(existsSync(mark)).toBe(false);
      });

    it('is asked about when .gitmodules cannot be read, or sets ignore to what git cannot read', () => {
      for (const text of ['[submodule "nested\n', '[submodule "nested"]\n\tpath = nested\n\tignore\n', '[submodule "nested"]\n\tpath = nested\n\tignore = None\n']) {
        const { outer } = nested({ prepare: (o) => writeFileSync(join(o, '.gitmodules'), text) });
        expect(refusal('git status', { cwd: outer, home }), text).toMatchObject({ repo: true });
      }
    });
  });

  // Plumbing and git add check whether a nested repository's work tree changed whatever diff.ignoreSubmodules
  // says, and git add has no option to stop it.
  // One command each, as each builds its own repositories and a loaded machine takes a while over git.
  for (const command of ['git add -A', 'git add -u', 'git add nested', 'git diff-files', 'git diff-index HEAD'])
    it(`asks every time about ${command}, which looks inside a nested repository that sets up programs`, async () => {
      const { outer, mark } = nested();
      expect(refusal(command, { cwd: outer, home }), command).toMatchObject({ kind: 'write', repo: true, message: expect.stringContaining('nested') });
      expect(assess(command, { cwd: outer, home }), command).toMatchObject({ tier: 3 });
      expect(existsSync(mark)).toBe(false);

      // Even with every override Trimates adds, which is why it is asked about.
      await runCommand(command, outer, { signal: new AbortController().signal, timeoutMs: 15_000, env: commandEnv(plainEnv) });
      expect(existsSync(mark), command).toBe(true);
    });

  it('asks every time about a commit, stash, fetch, pull, submodule update or checkout beside a nested repository that sets up programs', () => {
    // A fetch or a pull fetches into a nested repository with its own settings, as its sshCommand.
    const { outer } = nested();
    for (const command of ['git commit -am x', 'git stash', 'git fetch', 'git pull', 'git submodule update', 'git checkout main'])
      expect(assess(command, { cwd: outer, home }), command).toMatchObject({ tier: 3, why: expect.stringContaining('nested at nested') });
  });

  it('asks no more than before about git add beside a nested repository that sets up nothing', () => {
    const harmless = nested({ harmless: true }).outer;
    expect(assess('git add -A', { cwd: harmless, home })).toMatchObject({ tier: 2 });
  });

  it('reads the nested repository’s own settings when git runs inside it', async () => {
    const { outer, inner, mark } = nested();
    for (const [command, cwd] of [['git -C nested status', outer], ['cd nested && git status', outer], ['git -C nested diff', outer], ['git status', inner], [`git -C ${inner} log`, home]] as const) {
      expect(refusal(command, { cwd, home }), command).toMatchObject({ kind: 'write', repo: true, message: 'this repository sets up filter programs for git to run' });
      expect(assess(command, { cwd, home }), command).toMatchObject({ tier: 3 });
    }
    expect((await trimates('git -C nested status', outer)).refused).toBeDefined();
    expect(existsSync(mark)).toBe(false);

    plain(outer, '-C', 'nested', 'status');
    expect(existsSync(mark)).toBe(true);
  });
});

describe('git beside a nested repository that git would fetch into', () => {
  // git status with status.submoduleSummary, which the outer repository may set, runs git log inside the
  // nested one with its own settings; a partial clone there missing the recorded commit fetches it, through
  // its own core.sshCommand.
  it('never has git status fetch into a nested partial clone, which would run its own ssh command', async () => {
    const { outer, inner, mark } = nested({ harmless: true });
    const recorded = git(inner, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(inner, 'b.txt'), 'b\n');
    git(inner, 'add', 'b.txt');
    git(inner, 'commit', '-q', '-m', 'moved');
    git(inner, 'reflog', 'expire', '--expire=now', '--all');
    unlinkSync(join(inner, '.git', 'objects', recorded.slice(0, 2), recorded.slice(2)));
    for (const [key, value] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', 'ssh://example.invalid/x'], ['remote.origin.promisor', 'true'], ['core.sshCommand', `touch '${mark}'; false`]])
      git(inner, 'config', key!, value!);
    git(outer, 'config', 'status.submoduleSummary', 'true');

    expect(assess('git status', { cwd: outer, home })).toMatchObject({ tier: 1 });
    await trimates('git status', outer);
    expect(existsSync(mark)).toBe(false);

    plain(outer, 'status');
    expect(existsSync(mark)).toBe(true);
  });
});

describe('the check of the repositories nested in this one', () => {
  // Many nested repositories, or gitlinks that are links to the same one, must neither hold Trimates up nor
  // pass unchecked: one repository is read once, and past a limit Trimates asks.
  const many = (n: number, linked: boolean) => {
    const outer = join(home, `many-${++count}`);
    const shared = join(home, `shared-${count}`);
    mkdirSync(outer, { recursive: true });
    git(outer, 'init', '-q', '-b', 'main');
    if (linked) git(home, 'init', '-q', '-b', 'main', shared);
    git(outer, 'commit', '-q', '--allow-empty', '-m', 'c');
    const commit = git(outer, 'rev-parse', 'HEAD').trim();
    const lines: string[] = [];
    for (let i = 0; i < n; i++) {
      const path = `r${i}`;
      if (linked) execFileSync('ln', ['-s', shared, join(outer, path)]);
      else git(outer, 'init', '-q', '-b', 'main', path);
      lines.push(`160000 ${commit}\t${path}`);
    }
    execFileSync('git', ['update-index', '--index-info'], { cwd: outer, env: plainEnv, input: `${lines.join('\n')}\n` });
    return outer;
  };

  it('reads a repository that many gitlinks lead to once, and answers as for one', () => {
    expect(assess('git add -A', { cwd: many(40, true), home })).toMatchObject({ tier: 2 });
  });

  it('asks about git add beside more nested repositories than it reads in one go', () => {
    expect(assess('git add -A', { cwd: many(40, false), home })).toMatchObject({ tier: 3, why: expect.stringContaining('more repositories nested') });
  }, 60_000);

  it('gives git remote and git worktree the same check as git fetch', () => {
    const { outer } = nested();
    for (const command of ['git remote update', 'git worktree add ../elsewhere'])
      expect(assess(command, { cwd: outer, home }), command).toMatchObject({ tier: 3, why: expect.stringContaining('nested at nested') });
  });
});
