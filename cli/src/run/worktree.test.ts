import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shortId } from './ids.js';
import type { RunWorktree } from './types.js';
import { addRunWorktree, branchFromRunWorktree, changedSince, commitRunWorktree, discardInRunWorktree, LOCK_REASON, lockReason, patchOfCommit, pruneRunWorktrees, rebuildRunWorktree, removeRunWorktree, sealRunWorktree, strayInIndex } from './worktree.js';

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
// What a test that failed halfway made goes with it, so no run's folder is left behind.
const made: RunWorktree[] = [];
const ids: string[] = [];
const newId = () => {
  const id = shortId();
  ids.push(id);
  return id;
};
afterEach(async () => {
  writeFileSync(globalConfig, '');
  for (const wt of made.splice(0)) if (existsSync(dirname(wt.path))) await removeRunWorktree(wt, { home });
  for (const id of ids.splice(0)) for (const folder of leftovers(id)) rmSync(join(runFolders(), folder), { recursive: true, force: true });
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  rmSync(home, { recursive: true, force: true });
});

// A commit starts git's maintenance in the background, which holds objects/maintenance.lock for a moment and
// would show up in a snapshot of .git taken just then.
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env: plainEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const plain = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, env: { ...plainEnv, GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });

// A git first on PATH for the git Trimates runs, which runs body before the real git; the test's own git
// calls keep plainEnv's PATH.
let realGit: string;
async function withWrapper<T>(body: string, run: () => Promise<T>): Promise<T> {
  realGit ??= execFileSync('/bin/sh', ['-c', 'command -v git'], { env: plainEnv }).toString().trim();
  const bin = join(home, `bin-${++count}`);
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n${body}\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    return await run();
  } finally {
    process.env.PATH = path;
  }
}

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

const runFolders = () => join(home, 'Library', 'Caches', 'Trimates', 'runs');
const leftovers = (id: string) => (existsSync(runFolders()) ? readdirSync(runFolders()).filter((n) => n.startsWith(`trimates-run-${id}-`)) : []);
// A run's folder made by hand, as a run of another process would have made it.
const runFolder = (id: string) => {
  mkdirSync(runFolders(), { recursive: true, mode: 0o700 });
  return realpathSync(mkdtempSync(join(runFolders(), `trimates-run-${id}-`)));
};

async function add(dir: string, head: string, id = newId()) {
  const wt = await addRunWorktree(dir, head, id, { home });
  if ('error' in wt) throw new Error(wt.error);
  made.push(wt);
  return wt;
}

async function remove(wt: RunWorktree) {
  expect(await removeRunWorktree(wt, { home })).toEqual({ removed: true });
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
  });

  // Every fenced program may write in the temporary folders, so a checkout there could be changed or moved
  // under a run by another run's inspector or agent.
  it('makes its checkout under Library/Caches/Trimates/runs in the home folder, in folders only the person can open, and says which process owns it', async () => {
    const { dir, head } = repo();
    const wt = await add(dir, head);
    expect(dirname(dirname(wt.path))).toBe(join(home, 'Library', 'Caches', 'Trimates', 'runs'));
    expect(basename(wt.path)).toBe(basename(dir));
    for (const folder of [join(home, 'Library', 'Caches', 'Trimates'), runFolders(), dirname(wt.path)]) expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(dirname(wt.path), 'owner'), 'utf8')).toBe(`${process.pid}\n`);
    await remove(wt);
  });

  describe('refuses a folder for runs that a link leads to, or that is not a folder only the person can change', () => {
    const caches = () => join(home, 'Library', 'Caches');
    const elsewhere = () => {
      const path = join(home, `elsewhere-${++count}`);
      mkdirSync(path);
      return path;
    };
    const cases: [string, () => { bad: string; target?: string }][] = [
      ['Library/Caches is a link', () => {
        const target = elsewhere();
        mkdirSync(join(home, 'Library'));
        symlinkSync(target, caches());
        return { bad: caches(), target };
      }],
      ['Trimates is a link', () => {
        const target = elsewhere();
        mkdirSync(caches(), { recursive: true });
        symlinkSync(target, join(caches(), 'Trimates'));
        return { bad: join(caches(), 'Trimates'), target };
      }],
      ['runs is a link', () => {
        const target = elsewhere();
        mkdirSync(join(caches(), 'Trimates'), { recursive: true, mode: 0o700 });
        symlinkSync(target, runFolders());
        return { bad: runFolders(), target };
      }],
      ['runs is a file', () => {
        mkdirSync(join(caches(), 'Trimates'), { recursive: true, mode: 0o700 });
        writeFileSync(runFolders(), '');
        return { bad: runFolders() };
      }],
      ['runs can be changed by other users', () => {
        mkdirSync(runFolders(), { recursive: true, mode: 0o700 });
        chmodSync(runFolders(), 0o777);
        return { bad: runFolders() };
      }],
    ];
    afterEach(() => rmSync(join(home, 'Library'), { recursive: true, force: true }));
    for (const [what, setup] of cases)
      it(`when ${what}`, async () => {
        rmSync(join(home, 'Library'), { recursive: true, force: true });
        const { dir, head } = repo();
        const { bad, target } = setup();
        const before = snapshot(join(dir, '.git'));
        const r = await addRunWorktree(dir, head, newId(), { home });
        expect(r).toEqual({ error: expect.stringContaining(bad) });
        expect(snapshot(join(dir, '.git'))).toEqual(before);
        if (target) expect(readdirSync(target)).toEqual([]);
      });

    it('and sweeps nothing through a link', async () => {
      rmSync(join(home, 'Library'), { recursive: true, force: true });
      const target = elsewhere();
      const left = join(target, `trimates-run-${newId()}-AAAAAA`);
      mkdirSync(left);
      writeFileSync(join(left, 'owner'), '999999999\n');
      mkdirSync(join(caches(), 'Trimates'), { recursive: true, mode: 0o700 });
      symlinkSync(target, runFolders());
      const { dir } = repo();
      expect(await pruneRunWorktrees(dir, { home })).toEqual([]);
      expect(existsSync(join(left, 'owner'))).toBe(true);
    });
  });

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
  });

  it('leaves every file under .git as it found it once the checkout is gone', async () => {
    const { dir, head } = repo();
    const before = snapshot(join(dir, '.git'));
    await remove(await add(dir, head));
    expect(snapshot(join(dir, '.git'))).toEqual(before);
  });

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
  });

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
      });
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
      });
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
  });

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
  });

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
  });

  describe('checks out every file of a project that uses a sparse checkout', () => {
    const layout = (dir: string) => {
      mkdirSync(join(dir, 'docs'));
      writeFileSync(join(dir, 'docs', 'd.txt'), 'd\n');
      mkdirSync(join(dir, 'src'));
      writeFileSync(join(dir, 'src', 's.txt'), 's\n');
    };
    const patterns = (dir: string) => {
      writeFileSync(join(dir, '.git', 'info', 'sparse-checkout'), '/docs/\n');
      git(dir, 'read-tree', '-mu', 'HEAD');
    };
    const cases: [string, (dir: string) => void][] = [
      ['git sparse-checkout set --no-cone', (dir) => git(dir, 'sparse-checkout', 'set', '--no-cone', '/docs/')],
      ['core.sparseCheckout in the repository’s config', (dir) => {
        git(dir, 'config', 'core.sparseCheckout', 'true');
        patterns(dir);
      }],
      ['core.sparseCheckout in its config.worktree', (dir) => {
        git(dir, 'config', 'extensions.worktreeConfig', 'true');
        git(dir, 'config', '--worktree', 'core.sparseCheckout', 'true');
        patterns(dir);
      }],
    ];
    for (const [what, sparse] of cases)
      it(`set up with ${what}`, async () => {
        const { dir, head } = repo({ prepare: layout });
        sparse(dir);
        expect(readdirSync(dir).sort()).toEqual(['.git', 'docs']);
        const wt = await add(dir, head);
        expect(readdirSync(wt.path).sort()).toEqual(['.git', 'a.txt', 'docs', 'src']);
        expect(git(wt.path, 'ls-files', '-t').split('\n').filter((l) => !l.startsWith('H '))).toEqual([]);
        await remove(wt);
      });

    it('and takes away a checkout that still leaves files out', async () => {
      const { dir, head } = repo();
      const id = newId();
      // git leaves a file out of the checkout after it is made, as a sparse checkout would.
      const body = `case " $* " in *" worktree add "*) eval "p=\\\${$(($# - 1))}"; '__GIT__' "$@" || exit $?; exec '__GIT__' -C "$p" update-index --skip-worktree a.txt;; esac`;
      realGit ??= execFileSync('/bin/sh', ['-c', 'command -v git'], { env: plainEnv }).toString().trim();
      const r = await withWrapper(body.replaceAll('__GIT__', realGit), () => addRunWorktree(dir, head, id, { home }));
      expect(r).toEqual({ error: expect.stringMatching(/sparse/) });
      expect(existsSync(join(dir, '.git', 'worktrees'))).toBe(false);
      expect(leftovers(id)).toEqual([]);
    });
  });

  it('checks out HEAD’s own tree when a replace ref names another commit in its place', async () => {
    const { dir } = repo();
    const first = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'b.txt'), 'b\n');
    git(dir, 'add', 'b.txt');
    git(dir, 'commit', '-q', '-m', 'b');
    const head = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'replace', head, first);
    expect(git(dir, 'ls-tree', '--name-only', 'HEAD')).toBe('a.txt');
    const wt = await add(dir, head);
    expect(readdirSync(wt.path).sort()).toEqual(['.git', 'a.txt', 'b.txt']);
    await remove(wt);
  });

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
    });

    it('when HEAD is unborn', async () => {
      const dir = join(home, `repo-${++count}`);
      mkdirSync(dir);
      git(dir, 'init', '-q', '-b', 'main');
      await nothingWritten(dir, '0'.repeat(40), newId(), /no commits yet/);
    });

    it('when the repository has grafts, which give a commit other parents than it records', async () => {
      const { dir, head } = repo();
      writeFileSync(join(dir, '.git', 'info', 'grafts'), `${head}\n`);
      await nothingWritten(dir, head, newId(), /grafts/);
    });

    // git writes a run's record wherever the link leads, under another repository's .git, before Trimates
    // can see that it went astray.
    it('when the folder git keeps worktree records in is a link elsewhere', async () => {
      const victim = repo();
      git(victim.dir, 'worktree', 'add', '-q', '--detach', join(home, `victim-wt-${count}`));
      const { dir, head } = repo();
      symlinkSync(join(victim.dir, '.git', 'worktrees'), join(dir, '.git', 'worktrees'));
      const theirs = snapshot(join(victim.dir, '.git'));
      await nothingWritten(dir, head, newId(), /worktree records/);
      expect(snapshot(join(victim.dir, '.git'))).toEqual(theirs);
    });

    it('for an id that is not one shortId makes, or a head that is not a commit id', async () => {
      const { dir, head } = repo();
      for (const id of ['ABCDEFGH', 'abc', 'abcdefgh/../x', 'abcdefg1']) await nothingWritten(dir, head, id, /not a run id/);
      for (const bad of ['HEAD', '--orphan', head.slice(0, 12)]) await nothingWritten(dir, bad, newId(), /not a commit id/);
    });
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
    });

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
    });

    it('when git takes too long, while git is making the checkout', async () => {
      const { dir, head } = big();
      const id = newId();
      const pidFile = join(home, `git-pid-${++count}`);
      const records = join(dir, '.git', 'worktrees');
      let pid = 0;
      await withWrapper(`case " $* " in *" worktree add "*) echo $$ > '${pidFile}';; esac`, async () => {
        const r = addRunWorktree(dir, head, id, { home, timeoutMs: 4000 });
        try {
          const started = await new Promise<boolean>((done) => {
            const poll = setInterval(() => {
              if (!existsSync(pidFile) || !existsSync(records) || !readdirSync(records).some((n) => existsSync(join(records, n, 'locked')))) return;
              clearInterval(poll);
              pid = Number(readFileSync(pidFile, 'utf8'));
              // Stopped, git cannot finish before the deadline, so the deadline has to end a git that is running.
              try {
                process.kill(-pid, 'SIGSTOP');
                done(true);
              } catch {
                done(false);
              }
            }, 1);
            void r.then(() => {
              clearInterval(poll);
              done(false);
            });
          });
          expect(started).toBe(true);
          expect(await r).toEqual({ error: expect.stringMatching(/too long/) });
          await expect.poll(() => {
            try {
              process.kill(-pid, 0);
              return 'running';
            } catch (error) {
              return (error as NodeJS.ErrnoException).code;
            }
          }).toBe('ESRCH');
        } finally {
          if (pid)
            try {
              process.kill(-pid, 'SIGKILL');
            } catch {}
          await r;
        }
      });
      expect(existsSync(records)).toBe(false);
      expect(leftovers(id)).toEqual([]);
      // Four of its seconds are the deadline it waits for, which leaves too few of the usual five on a busy Mac.
    }, 20_000);

    it('when git is stopped after making the lock file of its record but before writing the reason in it', async () => {
      const { dir, head } = repo();
      const id = newId();
      const records = join(dir, '.git', 'worktrees');
      // As git does it, the record and its empty lock file come before the reason, the gitdir file and the checkout.
      await withWrapper(`case " $* " in *" worktree add "*) mkdir -p '${records}/${basename(dir)}' && : > '${records}/${basename(dir)}/locked'; exec sleep 30;; esac`, async () => {
        expect(await addRunWorktree(dir, head, id, { home, timeoutMs: 1500 })).toEqual({ error: expect.stringMatching(/too long/) });
      });
      expect(existsSync(records)).toBe(false);
      expect(leftovers(id)).toEqual([]);
    });

    it('keeps a record git would name the same way whose lock holds a reason of someone else', async () => {
      const { dir, head } = repo();
      const id = newId();
      const records = join(dir, '.git', 'worktrees');
      const theirs = join(records, `${basename(dir)}7`);
      mkdirSync(theirs, { recursive: true });
      writeFileSync(join(theirs, 'locked'), 'on the backup drive\n');
      await withWrapper(`case " $* " in *" worktree add "*) mkdir -p '${records}/${basename(dir)}' && : > '${records}/${basename(dir)}/locked'; exec sleep 30;; esac`, async () => {
        expect(await addRunWorktree(dir, head, id, { home, timeoutMs: 1500 })).toEqual({ error: expect.stringMatching(/too long/) });
      });
      expect(readdirSync(records)).toEqual([`${basename(dir)}7`]);
      expect(readFileSync(join(theirs, 'locked'), 'utf8')).toBe('on the backup drive\n');
      expect(leftovers(id)).toEqual([]);
    });

    it('when git takes too long, before git starts', async () => {
      const { dir, head } = big();
      const id = newId();
      expect(await addRunWorktree(dir, head, id, { home, timeoutMs: 1 })).toEqual({ error: expect.stringMatching(/too long/) });
      expect(existsSync(join(dir, '.git', 'worktrees'))).toBe(false);
      expect(leftovers(id)).toEqual([]);
    });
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
  });
});

describe('removeRunWorktree', () => {
  it('leaves alone a checkout that is not one Trimates made', async () => {
    const { dir, head } = repo();
    const id = newId();
    const parent = runFolder(id);
    const path = join(parent, 'mine');
    try {
      git(dir, 'worktree', 'add', '-q', '--detach', path);
      const gitDir = git(path, 'rev-parse', '--absolute-git-dir');
      const wt = { id, path, gitDir, commonDir: join(dir, '.git'), head };
      expect(await removeRunWorktree(wt, { home })).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
      git(dir, 'worktree', 'lock', '--reason', 'mine', path);
      expect(await removeRunWorktree(wt, { home })).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
      expect(existsSync(join(path, 'a.txt'))).toBe(true);
      expect(existsSync(gitDir)).toBe(true);

      const elsewhere = join(home, `plain-${++count}`);
      git(dir, 'worktree', 'add', '-q', '--detach', '--lock', '--reason', lockReason(id), elsewhere);
      expect(await removeRunWorktree({ ...wt, path: elsewhere, gitDir: git(elsewhere, 'rev-parse', '--absolute-git-dir') }, { home })).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
      expect(existsSync(join(elsewhere, 'a.txt'))).toBe(true);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

describe('removeRunWorktree, on a checkout changed after it was made', () => {
  it('refuses one whose folder is now a link to the person’s own worktree, and leaves that worktree', async () => {
    const { dir, head } = repo();
    const wt = await add(dir, head);
    const mine = join(home, `plain-${++count}`);
    git(dir, 'worktree', 'add', '-q', '--detach', mine);
    const mineRecord = git(mine, 'rev-parse', '--absolute-git-dir');
    renameSync(wt.path, `${wt.path}-moved`);
    symlinkSync(mine, wt.path);
    expect(await removeRunWorktree(wt, { home })).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
    expect(existsSync(join(mine, 'a.txt'))).toBe(true);
    expect(existsSync(mineRecord)).toBe(true);
    expect(existsSync(wt.gitDir)).toBe(true);
    unlinkSync(wt.path);
    renameSync(`${wt.path}-moved`, wt.path);
    await remove(wt);
  });

  it('refuses one whose .git now names another worktree’s record', async () => {
    const { dir, head } = repo();
    const wt = await add(dir, head);
    const mine = join(home, `plain-${++count}`);
    git(dir, 'worktree', 'add', '-q', '--detach', mine);
    const mineRecord = git(mine, 'rev-parse', '--absolute-git-dir');
    writeFileSync(join(wt.path, '.git'), `gitdir: ${mineRecord}\n`);
    expect(await removeRunWorktree(wt, { home })).toEqual({ error: expect.stringMatching(/not one Trimates made/) });
    expect(existsSync(join(wt.path, 'a.txt'))).toBe(true);
    expect(existsSync(wt.gitDir)).toBe(true);
    expect(existsSync(mineRecord)).toBe(true);
    writeFileSync(join(wt.path, '.git'), `gitdir: ${wt.gitDir}\n`);
    await remove(wt);
  });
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
  });

  it('takes away a run’s record whose folder is gone, and keeps one whose process is still running', async () => {
    const { dir, head } = repo();
    const [gone, running] = await Promise.all([add(dir, head), add(dir, head)]);
    rmSync(dirname(gone.path), { recursive: true, force: true });
    expect(await pruneRunWorktrees(dir, { home })).toEqual([gone.path]);
    expect(existsSync(gone.gitDir)).toBe(false);
    expect(existsSync(join(running.path, 'a.txt'))).toBe(true);
    expect(readFileSync(join(running.gitDir, 'locked'), 'utf8').trim()).toMatch(LOCK_REASON);
    await remove(running);
  });

  it('sweeps the run folders no record names whose process is gone, or with no owner that are over an hour old, without following links', async () => {
    const outside = join(home, `outside-${++count}`);
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'keep\n');
    const folder = (owner?: string, old = false) => {
      const f = runFolder(newId());
      if (owner !== undefined) writeFileSync(join(f, 'owner'), owner);
      mkdirSync(join(f, 'project'));
      writeFileSync(join(f, 'project', 'x.txt'), 'x\n');
      symlinkSync(outside, join(f, 'project', 'link'));
      const hourAgo = (Date.now() - 2 * 3600_000) / 1000;
      if (old) utimesSync(f, hourAgo, hourAgo);
      return f;
    };
    const gone = [folder(`${deadPid()}\n`), folder(undefined, true), folder('not a pid\n', true)];
    const kept = [folder(`${process.pid}\n`), folder(), folder(`${process.pid}\n`, true)];
    const { dir } = repo();
    expect((await pruneRunWorktrees(dir, { home })).sort()).toEqual([...gone].sort());
    for (const f of gone) expect(existsSync(f)).toBe(false);
    for (const f of kept) expect(readFileSync(join(f, 'project', 'x.txt'), 'utf8')).toBe('x\n');
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('keep\n');
  });

  it('keeps a run folder a record names, whatever its owner says, from any project’s prune', async () => {
    const { dir, head } = repo();
    const wt = await add(dir, head);
    writeFileSync(join(dirname(wt.path), 'owner'), `${deadPid()}\n`);
    expect(await pruneRunWorktrees(dir, { home })).toEqual([]);
    expect(await pruneRunWorktrees(repo().dir, { home })).toEqual([]);
    expect(existsSync(join(wt.path, 'a.txt'))).toBe(true);
    await remove(wt);
  });

  it('never touches a checkout that is not a run’s, whatever its lock or folder', async () => {
    const { dir } = repo();
    const dead = deadPid();
    const id = newId();
    const parent = runFolder(id);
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
  });
});

describe('fixing in a run’s checkout', () => {
  const fixRepo = () => {
    const r = repo({ prepare: (d) => writeFileSync(join(d, 'app.js'), 'one\n') });
    git(r.dir, 'config', 'user.name', 'Pat Person');
    git(r.dir, 'config', 'user.email', 'pat@example.com');
    return r;
  };
  const logOf = (wt: RunWorktree) => git(wt.path, 'log', '--format=%an <%ae> %s', '-3');

  it.each(['trimates.lock.json', 'apps/web/trimates.lock.json', 'Trimates.Lock.json', 'trimate\u017f.lock.json', 'trimates.loc\u212a.json', 'trimates.lock.json/notes.txt'])('commits no attempt that writes or takes away %s, which Trimates alone writes', async (path) => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    mkdirSync(dirname(join(wt.path, path)), { recursive: true });
    writeFileSync(join(wt.path, path), '{}');
    expect(await commitRunWorktree(wt, head, 'Fix')).toEqual({ error: `${path} is written by Trimates alone` });
    git(wt.path, 'add', '--all');
    git(wt.path, 'commit', '-qm', 'as if it had been there');
    rmSync(join(wt.path, path));
    expect(await commitRunWorktree(wt, head, 'Fix')).toEqual({ error: `${path} is written by Trimates alone` });
  });

  it.each([
    ['.gitattribute\u017f', /changes how git treats the files/],
    ['id_r\u017fa', /is named as a credential/],
  ])('commits no attempt with %s, which a Mac opens as the plain name', async (path, says) => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    writeFileSync(join(wt.path, path), 'x');
    expect(await commitRunWorktree(wt, head, 'Fix')).toEqual({ error: expect.stringMatching(says) });
  });

  it('commits what changed under the person’s own name, with no hook and no signing, and says when nothing did', async () => {
    const { dir, head, mark } = fixRepo();
    const hooks = join(dir, 'hooks');
    mkdirSync(hooks);
    writeFileSync(join(hooks, 'pre-commit'), `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 });
    git(dir, 'config', 'core.hooksPath', hooks);
    git(dir, 'config', 'commit.gpgsign', 'true');
    const wt = await add(dir, head);
    expect(await commitRunWorktree(wt, head, 'Nothing')).toEqual({ unchanged: true });
    writeFileSync(join(wt.path, 'app.js'), 'two\n');
    const r = await commitRunWorktree(wt, head, 'Fix csp-missing on GET /');
    expect(r).toEqual({ commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(logOf(wt).split('\n')[0]).toBe('Pat Person <pat@example.com> Fix csp-missing on GET /');
    expect(existsSync(mark)).toBe(false);
  });

  it('commits nothing when the checkout holds a .git below the top, a new link, or a credential moved in', async () => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    const cases: [string, () => void, RegExp][] = [
      ['nested .git', () => mkdirSync(join(wt.path, 'vendor', '.GIT', 'hooks'), { recursive: true }), /vendor\/\.GIT is a git folder/],
      ['new link', () => symlinkSync('/etc/hosts', join(wt.path, 'hosts')), /hosts is a link the commit did not have/],
      ['credential', () => writeFileSync(join(wt.path, '.env'), 'KEY=1\n'), /\.env is named as a credential/],
    ];
    for (const [, plant, says] of cases) {
      plant();
      expect(await commitRunWorktree(wt, head, 'Fix')).toEqual({ error: expect.stringMatching(says) });
      expect(await discardInRunWorktree(wt)).toEqual({ discarded: true });
      expect(git(wt.path, 'rev-parse', 'HEAD')).toBe(head);
    }
    expect(readdirSync(wt.path).sort()).toEqual(['.git', 'a.txt', 'app.js']);
  });

  it('commits no change to the files that steer git for whoever checks the branch out', async () => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    for (const file of ['.gitattributes', 'src/.GitModules']) {
      mkdirSync(join(wt.path, 'src'), { recursive: true });
      writeFileSync(join(wt.path, file), '* filter=run\n');
      expect(await commitRunWorktree(wt, head, 'Fix')).toEqual({ error: `${file} changes how git treats the files, which a fix has no need to do` });
      expect(await discardInRunWorktree(wt)).toEqual({ discarded: true });
    }
    expect(git(wt.path, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(wt.path, 'status', '--porcelain')).toBe('');
  });

  // What the walk let through can still change before git takes it in, so what git staged is checked again.
  it('finds a link, a nested repository or a credential in what is staged, whatever the folder held when it was walked', async () => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    const staged = async (plant: () => void, addAll = true) => {
      plant();
      if (addAll) git(wt.path, 'add', '--all');
      const said = await strayInIndex(wt, head, {});
      git(wt.path, 'reset', '--quiet', '--hard', head);
      git(wt.path, 'clean', '-ffdxq');
      return said;
    };
    expect(await staged(() => symlinkSync('/etc/hosts', join(wt.path, 'hosts')))).toBe('hosts is a link the commit did not have');
    expect(await staged(() => writeFileSync(join(wt.path, 'prod.pem'), 'x'))).toBe('prod.pem is named as a credential, and the commit did not have it');
    expect(await staged(() => git(wt.path, 'update-index', '--add', '--cacheinfo', `160000,${head},vendor`), false)).toBe('vendor is a nested repository the commit did not have');
    expect(await staged(() => writeFileSync(join(wt.path, 'app.js'), 'two\n'))).toBeUndefined();
  });

  it('keeps a link the commit already had, as long as it leads where it did', async () => {
    const { dir, head } = repo({ prepare: (d) => symlinkSync('a.txt', join(d, 'alias')) });
    git(dir, 'config', 'user.name', 'Pat Person');
    git(dir, 'config', 'user.email', 'pat@example.com');
    const wt = await add(dir, git(dir, 'rev-parse', 'HEAD'));
    writeFileSync(join(wt.path, 'a.txt'), 'b\n');
    expect(await commitRunWorktree(wt, wt.head, 'Fix')).toEqual({ commit: expect.any(String) });
    unlinkSync(join(wt.path, 'alias'));
    symlinkSync('/etc/hosts', join(wt.path, 'alias'));
    expect(await commitRunWorktree(wt, wt.head, 'Fix')).toEqual({ error: 'alias is a link the commit did not have' });
  });

  it('rebuilds the branch from the fixes that held, dropping one that no longer applies without a dropped one, and saves attempts as patches', async () => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    const step = async (file: string, text: string, message: string) => {
      writeFileSync(join(wt.path, file), text);
      const r = await commitRunWorktree(wt, head, message);
      if (!('commit' in r)) throw new Error(JSON.stringify(r));
      return r.commit;
    };
    const a = await step('app.js', 'one\nA\n', 'Fix a');
    const b = await step('b.js', 'B\n', 'Fix b');
    const c = await step('b.js', 'B\nC\n', 'Fix c');
    expect(await patchOfCommit(wt, b)).toEqual({ patch: expect.stringContaining('+B') });
    const rebuilt = await rebuildRunWorktree(wt, head, [a, c]);
    expect(rebuilt).toEqual({ head: expect.any(String), tree: git(wt.path, 'rev-parse', 'HEAD^{tree}'), kept: [expect.any(String)], dropped: [c] });
    expect(readFileSync(join(wt.path, 'app.js'), 'utf8')).toBe('one\nA\n');
    expect(existsSync(join(wt.path, 'b.js'))).toBe(false);
    expect(await changedSince(wt, head)).toEqual({ files: ['app.js'] });
    expect(logOf(wt).split('\n')[0]).toBe('Pat Person <pat@example.com> Fix a');
  });

  it('makes the branch in the person’s repository at the commit given, and never over one that is there', async () => {
    const { dir, head } = fixRepo();
    const wt = await add(dir, head);
    writeFileSync(join(wt.path, 'app.js'), 'two\n');
    const fixed = await commitRunWorktree(wt, head, 'Fix');
    if (!('commit' in fixed)) throw new Error('no commit');
    expect(await branchFromRunWorktree(wt, 'trimates/kerckhoffs/abc', fixed.commit)).toEqual({ branch: 'trimates/kerckhoffs/abc' });
    expect(git(dir, 'rev-parse', 'trimates/kerckhoffs/abc')).toBe(fixed.commit);
    expect(await branchFromRunWorktree(wt, 'trimates/kerckhoffs/abc', head)).toEqual({ error: expect.stringMatching(/could not make the branch/) });
    expect(git(dir, 'rev-parse', 'trimates/kerckhoffs/abc')).toBe(fixed.commit);
    expect(await branchFromRunWorktree(wt, 'bad..name', head)).toEqual({ error: 'bad..name is not a name git takes for a branch' });
  });
});

describe('files of Trimates’ own, put into the commits they belong to', () => {
  const twoFixes = async (prepare?: (dir: string) => void) => {
    const { dir, head } = repo({ prepare: (d) => { writeFileSync(join(d, 'b.txt'), 'b\n'); prepare?.(d); } });
    git(dir, 'config', 'user.name', 'Shop');
    git(dir, 'config', 'user.email', 'shop@example.com');
    const wt = (await addRunWorktree(dir, head, newId(), { home })) as RunWorktree;
    made.push(wt);
    const commits: string[] = [];
    for (const f of ['a.txt', 'b.txt']) {
      writeFileSync(join(wt.path, f), 'mended\n');
      commits.push(((await commitRunWorktree(wt, head, `Fix ${f}`, { home })) as { commit: string }).commit);
    }
    return { dir, head, wt, commits };
  };
  const line = (text: string) => (read: (p: string) => string | undefined) => ({ 'lock.json': `${read('lock.json') ?? ''}${text}\n` });

  it('stand in the same commit as each fix, under its own message, and what belongs to none in one after them', async () => {
    const { wt, head, commits } = await twoFixes();
    const r = (await sealRunWorktree(wt, head, commits.map((commit, i) => ({ commit, add: line(`${i}`) })), { message: 'Say where', add: () => ({ 'AGENTS.md': 'x\n' }) }, { home })) as { head: string; kept: string[]; last: string };
    expect(git(wt.path, 'log', '--format=%s', `${head}..HEAD`)).toBe('Say where\nFix b.txt\nFix a.txt');
    expect(r.head).toBe(r.last);
    expect(git(wt.path, 'show', '--name-only', '--format=', r.kept[1]!).split('\n')).toEqual(['b.txt', 'lock.json']);
    expect(git(wt.path, 'show', `${r.kept[0]}:lock.json`)).toBe('0');
    expect(git(wt.path, 'show', `${r.head}:lock.json`)).toBe('0\n1');
    // Nothing but the added files differs from what was proved.
    expect(git(wt.path, 'diff', '--name-only', commits[1]!, r.head).split('\n')).toEqual(['AGENTS.md', 'lock.json']);
  });

  it('are not written over a file that is there and could not be read', async () => {
    const { dir, wt, head, commits } = await twoFixes((d) => writeFileSync(join(d, 'lock.json'), 'x'.repeat(4 * 1024 * 1024 + 1)));
    expect(git(dir, 'ls-tree', '--name-only', head, 'lock.json')).toBe('lock.json');
    expect(await sealRunWorktree(wt, head, commits.map((commit) => ({ commit, add: line('x') })), undefined, { home })).toEqual({ error: 'git could not give lock.json as it stands' });
    expect(await sealRunWorktree(wt, head, [], { message: 'Last', add: line('x') }, { home })).toEqual({ error: 'git could not give lock.json as it stands' });
  });

  it('are never written through a link, and the fixes can still be put back as they were', async () => {
    const outside = join(home, `outside-${++count}`);
    writeFileSync(outside, 'mine\n');
    const { wt, head, commits } = await twoFixes((d) => symlinkSync(outside, join(d, 'lock.json')));
    expect(await sealRunWorktree(wt, head, commits.map((commit) => ({ commit, add: line('x') })), undefined, { home })).toEqual({ error: 'lock.json is not a plain file' });
    expect(readFileSync(outside, 'utf8')).toBe('mine\n');
    expect(await rebuildRunWorktree(wt, head, commits, { home })).toMatchObject({ dropped: [], tree: git(wt.path, 'rev-parse', `${commits[1]}^{tree}`) });
  });

  it('that a commit has none of leave it as it was', async () => {
    const { wt, head, commits } = await twoFixes();
    expect(await sealRunWorktree(wt, head, commits.map((commit) => ({ commit, add: () => ({}) })), undefined, { home })).toMatchObject({ kept: [expect.any(String), expect.any(String)] });
    expect(git(wt.path, 'rev-parse', 'HEAD^{tree}')).toBe(git(wt.path, 'rev-parse', `${commits[1]}^{tree}`));
  });
});
