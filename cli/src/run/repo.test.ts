import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ownGitDir, probeRepo, emptySubmodules, submoduleNamed } from './repo.js';

// The setup and the proofs that a hostile setting really runs its program use git as a person would, with
// none of the overrides Trimates adds, and none of the GIT_* variables of whatever started the tests.
const plainEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'PAGER'));
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, env: plainEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-repo-')));
  made.push(dir);
  return dir;
};

const init = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  return dir;
};

const commit = (dir: string, file = 'a.txt', text = 'a\n') => {
  writeFileSync(join(dir, file), text);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', 'c');
  return git(dir, 'rev-parse', 'HEAD');
};

describe('probeRepo', () => {
  it('finds no repository in a plain folder, or one that is not there', () => {
    const dir = temp();
    expect(probeRepo(dir)).toEqual({ kind: 'none' });
    expect(probeRepo(join(dir, 'missing'))).toEqual({ kind: 'none' });
  });

  it('does not climb out of the home folder into a repository kept there', () => {
    const home = init(temp());
    commit(home);
    const project = join(home, 'projects', 'site');
    mkdirSync(project, { recursive: true });
    expect(git(project, 'rev-parse', '--show-toplevel')).toBe(home);
    expect(probeRepo(project, home)).toEqual({ kind: 'none' });

    const inner = init(join(home, 'projects', 'app'));
    const head = commit(inner);
    mkdirSync(join(inner, 'src'));
    expect(probeRepo(join(inner, 'src'), home)).toEqual({ kind: 'git', root: inner, commonDir: join(inner, '.git'), head, dirty: false });
    expect(probeRepo(home, home)).toMatchObject({ kind: 'git', root: home });
  });

  it('reads no settings from a repository above the home folder either', () => {
    const home = init(temp());
    const mark = join(home, 'MARK');
    git(home, 'config', 'core.pager', `touch '${mark}'; cat`);
    const project = join(home, 'site');
    mkdirSync(project);
    expect(probeRepo(project, home)).toEqual({ kind: 'none' });
    expect(probeRepo(home, home)).toMatchObject({ kind: 'unsafe' });
    expect(existsSync(mark)).toBe(false);
  });

  it('reports an unborn HEAD as null', () => {
    const dir = init(temp());
    expect(probeRepo(dir)).toEqual({ kind: 'git', root: dir, commonDir: join(dir, '.git'), head: null, dirty: false });
  });

  it('reads a clean repository, and one with a changed or a new file as dirty', () => {
    const dir = init(temp());
    const head = commit(dir);
    expect(probeRepo(dir)).toEqual({ kind: 'git', root: dir, commonDir: join(dir, '.git'), head, dirty: false });

    writeFileSync(join(dir, 'a.txt'), 'changed\n');
    expect(probeRepo(dir)).toMatchObject({ kind: 'git', head, dirty: true });

    git(dir, 'checkout', '-q', '--', 'a.txt');
    expect(probeRepo(dir)).toMatchObject({ dirty: false });
    writeFileSync(join(dir, 'new.txt'), 'new\n');
    expect(probeRepo(dir)).toMatchObject({ kind: 'git', head, dirty: true });
  });

  it('does not take the TRIMATES.md a run saves for a change it leaves out', () => {
    const dir = init(temp());
    commit(dir);
    writeFileSync(join(dir, 'TRIMATES.md'), 'x\n');
    expect(probeRepo(dir)).toMatchObject({ dirty: false });
    writeFileSync(join(dir, 'other.js'), 'x\n');
    expect(probeRepo(dir)).toMatchObject({ dirty: true });
  });

  it('finds the repository from a subfolder of it', () => {
    const dir = init(temp());
    const head = commit(dir);
    mkdirSync(join(dir, 'src', 'deep'), { recursive: true });
    expect(probeRepo(join(dir, 'src', 'deep'))).toEqual({ kind: 'git', root: dir, commonDir: join(dir, '.git'), head, dirty: false });
  });

  it('gives a worktree its own root and the main repository’s common dir', () => {
    const base = temp();
    const main = init(join(base, 'main'));
    const head = commit(main);
    const tree = join(base, 'tree');
    git(main, 'worktree', 'add', '-q', '-b', 'side', tree);
    expect(probeRepo(tree)).toEqual({ kind: 'git', root: tree, commonDir: join(main, '.git'), head, dirty: false });
  });

  it('gives the commit an annotated tag names when HEAD points at the tag', () => {
    const dir = init(temp());
    const head = commit(dir);
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'tag', '-a', 'v1', '-m', 'v1');
    git(dir, 'symbolic-ref', 'HEAD', 'refs/tags/v1');
    expect(git(dir, 'rev-parse', 'HEAD')).not.toBe(head);
    expect(probeRepo(dir)).toMatchObject({ kind: 'git', head });
  });

  // A .git that git follows to another repository would have a run write its record into that repository's
  // .git and check out its code.
  describe('a .git that leads to a repository other than the folder’s own', () => {
    const NOT_OWN = /not this folder’s own/;
    const victim = () => {
      const base = temp();
      const v = init(join(base, 'victim'));
      commit(v, 'private.txt', 'private\n');
      return { base, victim: v, hostile: join(base, 'hostile') };
    };

    it('is unsafe when a .git folder names another repository’s .git as its common dir', () => {
      const { victim: v, hostile } = victim();
      mkdirSync(join(hostile, '.git'), { recursive: true });
      writeFileSync(join(hostile, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      writeFileSync(join(hostile, '.git', 'commondir'), '../../victim/.git\n');
      expect(realpathSync(git(hostile, 'rev-parse', '--path-format=absolute', '--git-common-dir'))).toBe(join(v, '.git'));
      expect(probeRepo(hostile)).toEqual({ kind: 'unsafe', why: expect.stringMatching(NOT_OWN) });
    });

    it('is unsafe when a .git file names another repository’s .git', () => {
      const { victim: v, hostile } = victim();
      mkdirSync(hostile);
      writeFileSync(join(hostile, '.git'), 'gitdir: ../victim/.git\n');
      expect(git(hostile, 'rev-parse', '--absolute-git-dir')).toBe(join(v, '.git'));
      expect(probeRepo(hostile)).toEqual({ kind: 'unsafe', why: expect.stringMatching(NOT_OWN) });
    });

    it('is unsafe when a .git file names another folder’s worktree record', () => {
      const { base, victim: v, hostile } = victim();
      git(v, 'worktree', 'add', '-q', '--detach', join(base, 'tree'));
      mkdirSync(hostile);
      writeFileSync(join(hostile, '.git'), `gitdir: ${join(v, '.git', 'worktrees', 'tree')}\n`);
      expect(git(hostile, 'rev-parse', '--absolute-git-dir')).toBe(join(v, '.git', 'worktrees', 'tree'));
      expect(probeRepo(hostile)).toEqual({ kind: 'unsafe', why: expect.stringMatching(NOT_OWN) });
    });

    it('is unsafe when the .git is a link to another repository’s', () => {
      const { victim: v, hostile } = victim();
      mkdirSync(hostile);
      symlinkSync(join(v, '.git'), join(hostile, '.git'));
      expect(probeRepo(hostile)).toEqual({ kind: 'unsafe', why: expect.stringMatching(NOT_OWN) });
    });
  });

  // The settings check refuses a submodule's core.worktree today, so the layout a submodule's checkout has is
  // checked here on its own.
  describe('which git directories are the folder’s own', () => {
    const submodule = () => {
      const base = temp();
      const src = init(join(base, 'src'));
      commit(src);
      const outer = init(join(base, 'outer'));
      commit(outer);
      git(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', src, 'sub');
      return { base, outer, sub: join(outer, 'sub'), gitDir: join(outer, '.git', 'modules', 'sub') };
    };

    it('a repository’s own .git folder, a linked worktree’s record, and a submodule’s folder in .git/modules', () => {
      const dir = init(temp());
      commit(dir);
      expect(ownGitDir(dir, join(dir, '.git'), join(dir, '.git'))).toBe(true);
      const tree = join(dirname(dir), `${dir.split('/').pop()}-tree`);
      made.push(tree);
      git(dir, 'worktree', 'add', '-q', '--detach', tree);
      expect(ownGitDir(tree, join(dir, '.git', 'worktrees', basename(tree)), join(dir, '.git'))).toBe(true);
      const { sub, gitDir } = submodule();
      expect(ownGitDir(sub, gitDir, gitDir)).toBe(true);
    });

    it('not a submodule’s folder whose core.worktree is another folder, or that names a common dir', () => {
      const { base, outer, sub, gitDir } = submodule();
      const other = join(base, 'other');
      mkdirSync(other);
      git(gitDir, 'config', '--file', join(gitDir, 'config'), 'core.worktree', relative(gitDir, other));
      expect(ownGitDir(sub, gitDir, gitDir)).toBe(false);
      git(gitDir, 'config', '--file', join(gitDir, 'config'), 'core.worktree', relative(gitDir, sub));
      expect(ownGitDir(sub, gitDir, gitDir)).toBe(true);
      writeFileSync(join(gitDir, 'commondir'), relative(gitDir, join(outer, '.git')));
      expect(ownGitDir(sub, gitDir, join(outer, '.git'))).toBe(false);
    });

    it('not a folder in another repository’s .git/modules', () => {
      const { base, sub, gitDir } = submodule();
      const elsewhere = join(base, 'elsewhere');
      mkdirSync(elsewhere);
      writeFileSync(join(elsewhere, '.git'), `gitdir: ${gitDir}\n`);
      expect(ownGitDir(elsewhere, gitDir, gitDir)).toBe(false);
      expect(ownGitDir(sub, gitDir, gitDir)).toBe(true);
    });
  });

  describe('a repository whose settings could run a program', () => {
    it('is unsafe when it sets up a clean filter its .gitattributes uses, and the filter never runs', () => {
      const dir = init(temp());
      writeFileSync(join(dir, '.gitattributes'), '* filter=x\n');
      git(dir, 'add', '.gitattributes');
      commit(dir);
      const mark = join(dir, '..', `${dir.split('/').pop()}-MARK`);
      made.push(mark);
      git(dir, 'config', 'filter.x.clean', `touch '${mark}'; cat`);
      writeFileSync(join(dir, 'a.txt'), 'changed\n');

      expect(probeRepo(dir)).toEqual({ kind: 'unsafe', why: 'this repository sets up filter programs for git to run' });
      expect(existsSync(mark)).toBe(false);

      git(dir, 'add', 'a.txt');
      expect(existsSync(mark)).toBe(true);
    });

    it('is unsafe when it sets core.pager, and the pager never runs', () => {
      const dir = init(temp());
      commit(dir);
      const mark = join(dir, '..', `${dir.split('/').pop()}-MARK`);
      made.push(mark);
      git(dir, 'config', 'core.pager', `touch '${mark}'; cat >/dev/null`);

      const probed = probeRepo(dir);
      expect(probed).toMatchObject({ kind: 'unsafe' });
      expect(probed.kind === 'unsafe' && probed.why).toContain('core.pager');
      expect(existsSync(mark)).toBe(false);

      // git pages only to a terminal, so script gives it one.
      execFileSync('script', ['-q', '/dev/null', 'git', '-c', 'core.hooksPath=/dev/null', 'log'], { cwd: dir, env: plainEnv, stdio: 'ignore' });
      expect(existsSync(mark)).toBe(true);
    });

    // Trimates allows core.fsmonitor in a repository's config because every git it runs turns it off, so the
    // probe reads such a repository like any other, and the hook still never runs.
    it('never runs a core.fsmonitor hook', () => {
      const dir = init(temp());
      const head = commit(dir);
      const mark = join(dir, '..', `${dir.split('/').pop()}-MARK`);
      made.push(mark);
      const hook = join(dir, '..', `${dir.split('/').pop()}-hook.sh`);
      made.push(hook);
      writeFileSync(hook, `#!/bin/sh\ntouch '${mark}'\n`);
      chmodSync(hook, 0o755);
      git(dir, 'config', 'core.fsmonitor', hook);

      expect(probeRepo(dir)).toEqual({ kind: 'git', root: dir, commonDir: join(dir, '.git'), head, dirty: false });
      expect(existsSync(mark)).toBe(false);

      git(dir, 'status');
      expect(existsSync(mark)).toBe(true);
    });

    // A repository inside this one keeps its own config, which the check of this one's settings never reads,
    // and git status would run that repository's filters to see whether it changed.
    it('never runs a filter that a repository nested inside sets up for itself', () => {
      const dir = init(temp());
      const nested = init(join(dir, 'nested'));
      commit(nested);
      writeFileSync(join(dir, 'top.txt'), 'top\n');
      git(dir, 'add', 'top.txt', 'nested');
      git(dir, 'commit', '-q', '-m', 'c');
      const head = git(dir, 'rev-parse', 'HEAD');
      const mark = join(dir, '..', `${dir.split('/').pop()}-MARK`);
      made.push(mark);
      git(nested, 'config', 'filter.x.clean', `touch '${mark}'; cat`);
      writeFileSync(join(nested, '.git', 'info', 'attributes'), '* filter=x\n');
      execFileSync('touch', ['-t', '202001010000', join(nested, 'a.txt')]);

      expect(probeRepo(dir)).toEqual({ kind: 'git', root: dir, commonDir: join(dir, '.git'), head, dirty: false });
      expect(existsSync(mark)).toBe(false);

      git(dir, 'status');
      expect(existsSync(mark)).toBe(true);
    });
  });
});

describe('submodules in a copy', () => {
  const files = { files: ['.gitmodules', 'source/api/key/make.ts', 'full/a.ts'], read: (f: string) => (f === '.gitmodules' ? '[submodule "a"]\n\tpath = source/common\n\turl = https://x.test/a\n[submodule "b"]\n\tpath = full\n[submodule "c"]\n\tpath = ../out\n' : undefined) };
  it('names those that are empty there, and none outside the repository', () => {
    expect(emptySubmodules(files)).toEqual(['source/common']);
  });
  it('knows when what failed leads into one, and when it does not', () => {
    expect(submoduleNamed(['source/common'], "source/api/key/make.ts(6,27): error TS2307: Cannot find module '../../common' or its", '')).toBe('source/common');
    expect(submoduleNamed(['source/common'], "source/api/key/make.ts(6,27): error TS2307: Cannot find module '../common' or its", '')).toBeUndefined();
    expect(submoduleNamed(['source/common'], 'ENOENT: source/commonplace/x', '')).toBeUndefined();
  });
});
