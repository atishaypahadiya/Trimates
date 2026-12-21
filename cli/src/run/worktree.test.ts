import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shortId } from './ids.js';
import type { RunWorktree } from './types.js';
import { addRunWorktree, LOCK_REASON, lockReason, pruneRunWorktrees, removeRunWorktree } from './worktree.js';

// The setup and the proofs that a hostile setting really runs its program use git as a person would, with
// none of the overrides Trimates adds, none of the GIT_* variables of whatever started the tests, and a global
// config of the test's own, which the git Trimates runs reads too.
let home: string;
let globalConfig: string;
let plainEnv: NodeJS.ProcessEnv;
const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-worktree-')));
  globalConfig = join(home, 'global.gitconfig');
  writeFileSync(globalConfig, '');
  process.env.GIT_CONFIG_GLOBAL = globalConfig;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  plainEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'PAGER')), GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' };
});
// What a test that failed halfway made goes with it, so no run's folder is left in the temporary folder.
const made: RunWorktree[] = [];
const ids: string[] = [];
const newId = () => {
  const id = shortId();
  ids.push(id);
  return id;
};
afterEach(async () => {
  writeFileSync(globalConfig, '');
  for (const wt of made.splice(0)) if (existsSync(dirname(wt.path))) await removeRunWorktree(wt);
  for (const id of ids.splice(0)) for (const folder of leftovers(id)) rmSync(join(runFolders(), folder), { recursive: true, force: true });
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  rmSync(home, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env: plainEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const plain = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, env: { ...plainEnv, GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });

let count = 0;
function repo(options: { prepare?: (dir: string) => void } = {}) {
  const dir = join(home, `repo-${++count}`);
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  options.prepare?.(dir);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'c');
  return { dir, head: git(dir, 'rev-parse', 'HEAD'), mark: join(home, `repo-${count}-MARK`) };
}

const runFolders = () => realpathSync(tmpdir());
const leftovers = (id: string) => readdirSync(runFolders()).filter((n) => n.startsWith(`trimates-run-${id}-`));

async function add(dir: string, head: string, id = newId()) {
  const wt = await addRunWorktree(dir, head, id, { home });
  if ('error' in wt) throw new Error(wt.error);
  made.push(wt);
  return wt;
}

async function remove(wt: RunWorktree) {
  expect(await removeRunWorktree(wt)).toEqual({ removed: true });
  expect(existsSync(wt.gitDir)).toBe(false);
  expect(leftovers(wt.id)).toEqual([]);
}

// Every path under a folder, with what is in it, so two snapshots differ when anything was written.
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    const full = join(dir, rel);
    const stat = lstatSync(full);
    if (stat.isDirectory()) {
      if (rel) out[rel] = 'folder';
      for (const name of readdirSync(full)) walk(rel ? join(rel, name) : name);
    } else if (stat.isSymbolicLink()) out[rel] = `link ${readlinkSync(full)}`;
    else out[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
  };
  walk('');
  return out;
}

// The same checkout made and taken away with plain git, to prove a hostile setting runs a program when
// nothing turns it off.
function plainCheckout(dir: string) {
  const path = join(home, `plain-${++count}`);
  expect(plain(dir, 'worktree', 'add', '--detach', path, 'HEAD').status).toBe(0);
  plain(dir, 'worktree', 'remove', '--force', path);
}

const hook = (mark: string) => {
  const path = `${mark}.sh`;
  writeFileSync(path, `#!/bin/sh\ntouch '${mark}'\n`);
  chmodSync(path, 0o755);
  return path;
};

describe('addRunWorktree', () => {
  it('checks out HEAD in a folder of its own, without the project’s uncommitted, staged or untracked changes', async () => {
    const { dir, head } = repo();
    writeFileSync(join(dir, 'a.txt'), 'changed\n');
    writeFileSync(join(dir, 'staged.txt'), 'staged\n');
    git(dir, 'add', 'staged.txt');
    writeFileSync(join(dir, 'untracked.txt'), 'new\n');

    const wt = await add(dir, head);
    expect(wt.head).toBe(head);
    expect(wt.commonDir).toBe(join(dir, '.git'));
    expect(dirname(wt.gitDir)).toBe(join(dir, '.git', 'worktrees'));
    expect(dirname(dirname(wt.path))).toBe(runFolders());
    expect(basename(dirname(wt.path))).toMatch(new RegExp(`^trimates-run-${wt.id}-`));
    expect(readdirSync(wt.path).sort()).toEqual(['.git', 'a.txt']);
    expect(readFileSync(join(wt.path, 'a.txt'), 'utf8')).toBe('a\n');
    expect(git(wt.path, 'rev-parse', 'HEAD')).toBe(head);
    await remove(wt);
  }, 30_000);

  it('leaves the project’s working tree, index and status as they were', async () => {
    const { dir, head } = repo();
    writeFileSync(join(dir, 'a.txt'), 'changed\n');
    writeFileSync(join(dir, 'staged.txt'), 'staged\n');
    git(dir, 'add', 'staged.txt');
    writeFileSync(join(dir, 'untracked.txt'), 'new\n');
    const before = { tree: snapshot(dir), index: readFileSync(join(dir, '.git', 'index')), status: plain(dir, 'status', '--porcelain').stdout.toString() };
    expect(before.status).toBe(' M a.txt\nA  staged.txt\n?? untracked.txt\n');

    await remove(await add(dir, head));
    expect(snapshot(dir)).toEqual(before.tree);
    expect(readFileSync(join(dir, '.git', 'index')).equals(before.index)).toBe(true);
    expect(plain(dir, 'status', '--porcelain').stdout.toString()).toBe(before.status);
  }, 30_000);

  it('leaves every file under .git as it found it once the checkout is gone', async () => {
    const { dir, head } = repo();
    const before = snapshot(join(dir, '.git'));
    await remove(await add(dir, head));
    expect(snapshot(join(dir, '.git'))).toEqual(before);
  }, 30_000);

  it('writes nothing under .git but its own record while the checkout is there', async () => {
    const { dir, head } = repo();
    const before = snapshot(join(dir, '.git'));
    const wt = await add(dir, head);
    const during = snapshot(join(dir, '.git'));
    const name = basename(wt.gitDir);
    const changed = Object.keys(before).filter((p) => during[p] !== before[p]);
    const added = Object.keys(during).filter((p) => !(p in before));
    expect(changed).toEqual([]);
    expect(added).toContain(`worktrees/${name}/gitdir`);
    expect(added.filter((p) => p !== 'worktrees' && p !== `worktrees/${name}` && !p.startsWith(`worktrees/${name}/`))).toEqual([]);
    expect(readFileSync(join(wt.gitDir, 'locked'), 'utf8').trim()).toBe(lockReason(wt.id));
    await remove(wt);
  }, 30_000);

  describe('runs nothing the repository or the person’s git config sets up, where plain git would', () => {
    const cases: [string, (dir: string, mark: string) => void, ((dir: string) => void)?][] = [
      ['a post-checkout hook in .git/hooks', (dir, mark) => writeFileSync(join(dir, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 })],
      ['a hook in the global core.hooksPath', (_, mark) => {
        const hooks = `${mark}-hooks`;
        mkdirSync(hooks);
        writeFileSync(join(hooks, 'post-checkout'), `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 });
        writeFileSync(globalConfig, `[core]\n\thooksPath = ${hooks}\n`);
      }],
      [
        'a global filter that a committed .gitattributes names',
        (_, mark) => writeFileSync(globalConfig, `[filter "x"]\n\tsmudge = touch '${mark}'; cat\n\tclean = touch '${mark}'; cat\n`),
        (dir) => writeFileSync(join(dir, '.gitattributes'), '* filter=x\n'),
      ],
      ['a global core.fsmonitor program', (_, mark) => writeFileSync(globalConfig, `[core]\n\tfsmonitor = ${hook(mark)}\n`)],
      // The repository's own core.fsmonitor passes the settings check, since every git Trimates runs turns it off.
      ['the repository’s own core.fsmonitor program', (dir, mark) => git(dir, 'config', 'core.fsmonitor', hook(mark))],
    ];
    for (const [what, hostile, prepare] of cases)
      it(`does not run ${what}`, async () => {
        const { dir, head, mark } = repo({ prepare });
        hostile(dir, mark);
        const wt = await add(dir, head);
        if (prepare) expect(readFileSync(join(wt.path, '.gitattributes'), 'utf8')).toBe('* filter=x\n');
        await remove(wt);
        expect(existsSync(mark)).toBe(false);

        plainCheckout(dir);
        expect(existsSync(mark)).toBe(true);
      }, 30_000);
  });

  describe('refuses a repository whose own settings could run a program, and writes nothing', () => {
    const cases: [string, (dir: string, mark: string) => void, RegExp][] = [
      ['a clean filter in its config', (dir, mark) => git(dir, 'config', 'filter.x.clean', `touch '${mark}'; cat`), /filter programs/],
      ['its own .git/info/attributes', (dir) => writeFileSync(join(dir, '.git', 'info', 'attributes'), '* filter=x\n'), /its own attributes/],
    ];
    for (const [what, hostile, why] of cases)
      it(`with ${what}`, async () => {
        const { dir, head, mark } = repo();
        hostile(dir, mark);
        const before = snapshot(join(dir, '.git'));
        const id = newId();
        const r = await addRunWorktree(dir, head, id, { home });
        expect(r).toEqual({ error: expect.stringMatching(why) });
        expect(snapshot(join(dir, '.git'))).toEqual(before);
        expect(existsSync(join(dir, '.git', 'worktrees'))).toBe(false);
        expect(leftovers(id)).toEqual([]);
        expect(existsSync(mark)).toBe(false);
      }, 30_000);
  });

  it('works on the project, not on a repository that inherited GIT_DIR and GIT_WORK_TREE name', async () => {
    const { dir, head } = repo();
    const other = repo({ prepare: (d) => writeFileSync(join(d, 'other.txt'), 'other\n') });
    const before = snapshot(join(other.dir, '.git'));
    const inherited = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = join(other.dir, '.git');
    process.env.GIT_WORK_TREE = other.dir;
    try {
      const wt = await add(dir, head);
      expect(wt.commonDir).toBe(join(dir, '.git'));
      expect(readdirSync(wt.path).sort()).toEqual(['.git', 'a.txt']);
      await remove(wt);
      expect((await pruneRunWorktrees(dir, { home }))).toEqual([]);
    } finally {
      for (const [k, v] of Object.entries(inherited)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    expect(snapshot(join(other.dir, '.git'))).toEqual(before);
  }, 30_000);

  it('gives two runs at once their own checkouts and records, and takes both away', async () => {
    const { dir, head } = repo();
    const before = snapshot(join(dir, '.git'));
    const [a, b] = await Promise.all([add(dir, head), add(dir, head)]);
    expect(a.path).not.toBe(b.path);
    expect(a.gitDir).not.toBe(b.gitDir);
    expect(git(a.path, 'rev-parse', '--absolute-git-dir')).toBe(a.gitDir);
    expect(git(b.path, 'rev-parse', '--absolute-git-dir')).toBe(b.gitDir);
    await Promise.all([remove(a), remove(b)]);
    expect(snapshot(join(dir, '.git'))).toEqual(before);
  }, 30_000);

  it('locks its record, so git worktree prune keeps it even when its folder is gone', async () => {
    const { dir, head } = repo();
    const wt = await add(dir, head);
    const mine = join(home, `plain-${++count}`);
    git(dir, 'worktree', 'add', '-q', '--detach', mine);
    const mineRecord = git(mine, 'rev-parse', '--absolute-git-dir');
    rmSync(wt.path, { recursive: true, force: true });
    rmSync(mine, { recursive: true, force: true });

    git(dir, 'worktree', 'prune');
    expect(existsSync(mineRecord)).toBe(false);
    expect(existsSync(wt.gitDir)).toBe(true);
    await remove(wt);
  }, 30_000);

  describe('refuses, and writes nothing', () => {
    const nothingWritten = async (dir: string, head: string, id: string, why: RegExp) => {
      const before = existsSync(join(dir, '.git')) ? snapshot(join(dir, '.git')) : {};
      expect(await addRunWorktree(dir, head, id, { home })).toEqual({ error: expect.stringMatching(why) });
      expect(existsSync(join(dir, '.git')) ? snapshot(join(dir, '.git')) : {}).toEqual(before);
      if (/^[a-z2-7]{8}$/.test(id)) expect(leftovers(id)).toEqual([]);
    };

    it('when HEAD moved since the run was planned', async () => {
      const { dir, head } = repo();
      writeFileSync(join(dir, 'a.txt'), 'moved\n');
      git(dir, 'commit', '-q', '-am', 'moved');
      await nothingWritten(dir, head, newId(), /HEAD moved/);
    }, 30_000);

    it('when HEAD is unborn', async () => {
      const dir = join(home, `repo-${++count}`);
      mkdirSync(dir);
      git(dir, 'init', '-q', '-b', 'main');
      await nothingWritten(dir, '0'.repeat(40), newId(), /no commits yet/);
    }, 30_000);

    it('for an id that is not one shortId makes, or a head that is not a commit id', async () => {
      const { dir, head } = repo();
      for (const id of ['ABCDEFGH', 'abc', 'abcdefgh/../x', 'abcdefg1']) await nothingWritten(dir, head, id, /not a run id/);
      for (const bad of ['HEAD', '--orphan', head.slice(0, 12)]) await nothingWritten(dir, bad, newId(), /not a commit id/);
    }, 30_000);
  });

  describe('leaves no record and no folder when it is stopped', () => {
    // Enough files that git is still checking them out when the folder appears.
    const big = () =>
      repo({
        prepare: (dir) => {
          for (let i = 0; i < 4000; i++) writeFileSync(join(dir, `f${i}.txt`), `${i}\n`);
        },
      });

    it('right after it is called', async () => {
      const { dir, head } = repo();
      const id = newId();
      const stop = new AbortController();
      const r = addRunWorktree(dir, head, id, { home, signal: stop.signal });
      stop.abort();
      expect(await r).toEqual({ error: expect.stringMatching(/stopped/) });
      expect(existsSync(join(dir, '.git', 'worktrees'))).toBe(false);
      expect(leftovers(id)).toEqual([]);
    }, 30_000);

    it('while git is checking out', async () => {
      const { dir, head } = big();
      const id = newId();
      const stop = new AbortController();
      const r = addRunWorktree(dir, head, id, { home, signal: stop.signal });
      const started = await new Promise<boolean>((done) => {
        const poll = setInterval(() => {
          const [folder] = leftovers(id);
          if (folder && existsSync(join(runFolders(), folder, basename(dir), 'f0.txt'))) {
            clearInterval(poll);
            stop.abort();
            done(true);
          }
        }, 1);
        void r.then(() => {
          clearInterval(poll);
          done(false);
        });
      });
      expect(started).toBe(true);
      expect(await r).toEqual({ error: expect.stringMatching(/stopped/) });
      expect(existsSync(join(dir, '.git', 'worktrees'))).toBe(false);
      expect(leftovers(id)).toEqual([]);
      await new Promise((done) => setTimeout(done, 300));
      expect(leftovers(id)).toEqual([]);
    }, 30_000);

    it('when git takes too long', async () => {
      const { dir, head } = big();
      const id = newId();
      expect(await addRunWorktree(dir, head, id, { home, timeoutMs: 1 })).toEqual({ error: expect.stringMatching(/too long/) });
      expect(existsSync(join(dir, '.git', 'worktrees'))).toBe(false);
      expect(leftovers(id)).toEqual([]);
    }, 30_000);
  });

  // A repository nested inside keeps its own settings, which the check of the outer one never reads.
  it('leaves a nested repository’s folder empty and runs nothing it sets up', async () => {
    const outer = join(home, `outer-${++count}`);
    const inner = join(outer, 'nested');
    mkdirSync(inner, { recursive: true });
    git(inner, 'init', '-q', '-b', 'main');
    writeFileSync(join(inner, 'a.txt'), 'nested\n');
    git(inner, 'add', 'a.txt');
    git(inner, 'commit', '-q', '-m', 'c');
    git(outer, 'init', '-q', '-b', 'main');
    writeFileSync(join(outer, '.gitmodules'), '[submodule "nested"]\n\tpath = nested\n\turl = ./nested\n');
    git(outer, 'add', '.gitmodules', 'nested');
    git(outer, 'commit', '-q', '-m', 'c');
    const head = git(outer, 'rev-parse', 'HEAD');
    const mark = join(home, `outer-${count}-MARK`);
    git(inner, 'config', 'filter.x.clean', `touch '${mark}'; cat`);
    git(inner, 'config', 'filter.x.smudge', `touch '${mark}'; cat`);
    writeFileSync(join(inner, '.git', 'info', 'attributes'), '* filter=x\n');
    execFileSync('touch', ['-t', '202001010000', join(inner, 'a.txt')]);

    const wt = await add(outer, head);
    expect(readdirSync(join(wt.path, 'nested'))).toEqual([]);
    await remove(wt);
    expect(existsSync(mark)).toBe(false);

    plain(outer, 'status');
    expect(existsSync(mark)).toBe(true);
  }, 30_000);
});

describe('removeRunWorktree', () => {
  it('leaves alone a checkout that is not one Trimates made', async () => {
    const { dir, head } = repo();
    const id = newId();
    const parent = realpathSync(mkdtempSync(join(tmpdir(), `trimates-run-${id}-`)));
    const path = join(parent, 'mine');
    try {
      git(dir, 'worktree', 'add', '-q', '--detach', path);
      const gitDir = git(path, 'rev-parse', '--absolute-git-dir');
      const wt = { id, path, gitDir, commonDir: join(dir, '.git'), head };
      expect(await removeRunWorktree(wt)).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
      git(dir, 'worktree', 'lock', '--reason', 'mine', path);
      expect(await removeRunWorktree(wt)).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
      expect(existsSync(join(path, 'a.txt'))).toBe(true);
      expect(existsSync(gitDir)).toBe(true);

      const elsewhere = join(home, `plain-${++count}`);
      git(dir, 'worktree', 'add', '-q', '--detach', '--lock', '--reason', lockReason(id), elsewhere);
      expect(await removeRunWorktree({ ...wt, path: elsewhere, gitDir: git(elsewhere, 'rev-parse', '--absolute-git-dir') })).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
      expect(existsSync(join(elsewhere, 'a.txt'))).toBe(true);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('pruneRunWorktrees', () => {
  const deadPid = () => {
    const pid = spawnSync(process.execPath, ['-e', '']).pid;
    expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    return pid;
  };
  const relock = (dir: string, path: string, reason: string) => {
    git(dir, 'worktree', 'unlock', path);
    git(dir, 'worktree', 'lock', '--reason', reason, path);
  };

  it('takes away a run’s checkout whose process is gone', async () => {
    const { dir, head } = repo();
    const before = snapshot(join(dir, '.git'));
    const wt = await add(dir, head);
    relock(dir, wt.path, lockReason(wt.id, deadPid()));
    expect(await pruneRunWorktrees(dir, { home })).toEqual([wt.path]);
    expect(existsSync(wt.gitDir)).toBe(false);
    expect(leftovers(wt.id)).toEqual([]);
    expect(snapshot(join(dir, '.git'))).toEqual(before);
  }, 30_000);

  it('takes away a run’s record whose folder is gone, and keeps one whose process is still running', async () => {
    const { dir, head } = repo();
    const [gone, running] = await Promise.all([add(dir, head), add(dir, head)]);
    rmSync(dirname(gone.path), { recursive: true, force: true });
    expect(await pruneRunWorktrees(dir, { home })).toEqual([gone.path]);
    expect(existsSync(gone.gitDir)).toBe(false);
    expect(existsSync(join(running.path, 'a.txt'))).toBe(true);
    expect(readFileSync(join(running.gitDir, 'locked'), 'utf8').trim()).toMatch(LOCK_REASON);
    await remove(running);
  }, 30_000);

  it('never touches a checkout that is not a run’s, whatever its lock or folder', async () => {
    const { dir } = repo();
    const dead = deadPid();
    const id = newId();
    const parent = realpathSync(mkdtempSync(join(tmpdir(), `trimates-run-${id}-`)));
    const otherId = newId();
    const kept: string[] = [];
    const worktree = (path: string, ...lock: string[]) => {
      git(dir, 'worktree', 'add', '-q', '--detach', ...lock, path);
      kept.push(git(path, 'rev-parse', '--absolute-git-dir'));
    };
    try {
      worktree(join(parent, 'unlocked'));
      worktree(join(parent, 'other-reason'), '--lock', '--reason', `trimates run ${id} ${dead} because`);
      worktree(join(parent, 'other-id'), '--lock', '--reason', lockReason(otherId, dead));
      worktree(join(home, `plain-${++count}`), '--lock', '--reason', lockReason(id, dead));
      const missing = join(home, `plain-${++count}`);
      worktree(missing);
      rmSync(missing, { recursive: true, force: true });
      const before = snapshot(join(dir, '.git'));

      expect(await pruneRunWorktrees(dir, { home })).toEqual([]);
      expect(snapshot(join(dir, '.git'))).toEqual(before);
      for (const record of kept) expect(existsSync(record)).toBe(true);
      expect(existsSync(join(parent, 'unlocked', 'a.txt'))).toBe(true);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  }, 30_000);
});
