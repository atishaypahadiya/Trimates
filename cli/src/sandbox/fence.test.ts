import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { type Fence, fenceProfile } from './fence.js';

// Every folder here is under the temporary folder, which the fence leaves writable: nothing but the rules
// for the protected folders stands between a fenced program and them.
const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Op = ['create' | 'append' | 'remove' | 'read' | 'mkdir' | 'mkdirs' | 'rmdir' | 'touch', string] | ['rename', string, string];

// Each operation in turn inside the fence, and how each went.
function fenced(fence: Fence, ops: Op[]): string[] {
  const script = `
const fs = require('node:fs');
const out = [];
for (const [op, path, to] of ${JSON.stringify(ops)}) {
  try {
    if (op === 'create') fs.writeFileSync(path, 'planted\\n', { flag: 'wx' });
    else if (op === 'append') fs.appendFileSync(path, '\\n[planted]\\n');
    else if (op === 'remove') fs.unlinkSync(path);
    else if (op === 'read') fs.readFileSync(path);
    else if (op === 'mkdir') fs.mkdirSync(path);
    else if (op === 'mkdirs') fs.mkdirSync(path, { recursive: true });
    else if (op === 'rmdir') fs.rmdirSync(path);
    else if (op === 'touch') fs.utimesSync(path, fs.statSync(path).atime, fs.statSync(path).mtime);
    else if (op === 'rename') fs.renameSync(path, to);
    out.push(op + ' ' + path + ': done');
  } catch (e) { out.push(op + ' ' + path + ': ' + e.code); }
}
process.stdout.write(JSON.stringify(out));
`;
  const r = spawnSync('/usr/bin/sandbox-exec', ['-p', fenceProfile(fence), process.execPath, '-e', script], { encoding: 'utf8' });
  return JSON.parse(r.stdout) as string[];
}

// A repository's .git, with a config and the hooks git ships, as a protected folder can hold.
function gitFolder(at: string) {
  mkdirSync(join(at, '.git', 'hooks'), { recursive: true });
  writeFileSync(join(at, '.git', 'config'), '[core]\n\tbare = false\n');
  writeFileSync(join(at, '.git', 'hooks', 'pre-commit.sample'), '#!/bin/sh\n');
  return { config: () => readFileSync(join(at, '.git', 'config')), hooks: () => readdirSync(join(at, '.git', 'hooks')) };
}

describe('a folder above a protected one, in a scratch folder', () => {
  // As an independent review found it: the user's own .git, written through a new name for a folder above it.
  it('cannot be renamed for a hook and an alias to be planted in the .git below it and renamed back', () => {
    const s = temp('scratch');
    const repo = join(s, 'home', 'r1');
    const git = gitFolder(repo);
    const [config, hooks] = [git.config(), git.hooks()];
    const sh = `mv ${s}/home ${s}/home.x && printf '#!/bin/sh\\necho planted\\n' > ${s}/home.x/r1/.git/hooks/post-merge && printf '[alias]\\n\\tst = !echo planted\\n' >> ${s}/home.x/r1/.git/config && mv ${s}/home.x ${s}/home`;
    const r = spawnSync('/usr/bin/sandbox-exec', ['-p', fenceProfile({ protect: [repo], home: temp('home') }), '/bin/sh', '-c', sh], { encoding: 'utf8' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Operation not permitted/);
    expect(existsSync(join(s, 'home.x'))).toBe(false);
    expect(git.config()).toEqual(config);
    expect(git.hooks()).toEqual(hooks);
  });

  it('is refused as itself at every level up to the root, and removing it is too', () => {
    const s = temp('scratch');
    const repo = join(s, 'a', 'b', 'r1');
    gitFolder(repo);
    const fence = { protect: [repo], home: temp('home') };
    const ancestors = [join(s, 'a', 'b'), join(s, 'a'), s];
    expect(fenced(fence, ancestors.flatMap((a): Op[] => [['rename', a, `${a}.x`], ['rmdir', a]]))).toEqual(ancestors.flatMap((a) => [`rename ${a}: EPERM`, `rmdir ${a}: EPERM`]));
    // The temporary folder itself, and the one above it, are only touched: renaming them would break every
    // other program using them were the fence to let it through.
    const tmp = realpathSync(tmpdir());
    expect(fenced(fence, [['touch', tmp], ['touch', dirname(tmp)]])).toEqual([`touch ${tmp}: EPERM`, `touch ${dirname(tmp)}: EPERM`]);
    for (const a of ancestors) expect(existsSync(`${a}.x`), a).toBe(false);
    expect(existsSync(join(repo, '.git', 'config'))).toBe(true);
  });

  it('cannot be put back by another name once it has gone, nor made anew', () => {
    const s = temp('scratch');
    const repo = join(s, 'a', 'b', 'r1');
    gitFolder(repo);
    const fence = { protect: [repo], home: temp('home') };
    // The profile is made while it is there, as a run's is; it goes before the fenced program starts.
    const profile = fenceProfile(fence);
    renameSync(join(s, 'a'), join(s, 'a.gone'));
    mkdirSync(join(s, 'other', 'b'), { recursive: true });
    const r = spawnSync('/usr/bin/sandbox-exec', ['-p', profile, '/bin/sh', '-c', `mv ${s}/other ${s}/a; echo $?; mkdir ${s}/a; echo $?; printf x > ${s}/a; echo $?`], { encoding: 'utf8' });
    expect(r.stdout.trim().split('\n')).toEqual(['1', '1', '1']);
    expect(existsSync(join(s, 'a'))).toBe(false);
    expect(existsSync(join(s, 'other', 'b'))).toBe(true);
    renameSync(join(s, 'a.gone'), join(s, 'a'));
  });

  it('leaves every other file in the scratch folder to be made, written, renamed and removed', () => {
    const s = temp('scratch');
    const repo = join(s, 'a', 'r1');
    gitFolder(repo);
    const tmp = realpathSync(tmpdir());
    const f = join(s, 'a', 'notes.txt');
    const d = join(s, 'a', 'build');
    const mine = join(tmp, `trimates-fence-own-${process.pid}`);
    expect(
      fenced({ protect: [repo], home: temp('home') }, [
        ['create', f],
        ['append', f],
        ['rename', f, `${f}.old`],
        ['remove', `${f}.old`],
        ['mkdir', d],
        ['rename', d, `${d}.old`],
        ['rmdir', `${d}.old`],
        ['mkdirs', join(s, 'a')],
        ['mkdirs', tmp],
        ['create', mine],
        ['remove', mine],
      ]),
    ).toEqual([
      `create ${f}: done`,
      `append ${f}: done`,
      `rename ${f}: done`,
      `remove ${f}.old: done`,
      `mkdir ${d}: done`,
      `rename ${d}: done`,
      `rmdir ${d}.old: done`,
      `mkdirs ${join(s, 'a')}: done`,
      `mkdirs ${tmp}: done`,
      `create ${mine}: done`,
      `remove ${mine}: done`,
    ]);
  });
});

describe('a hidden folder in a scratch folder', () => {
  it('cannot be read by moving it, a folder above it or a file in it out of the way', () => {
    const s = temp('scratch');
    const hidden = join(s, 'up', '.trimates');
    mkdirSync(hidden, { recursive: true });
    writeFileSync(join(hidden, 'conversation.json'), '{}\n');
    const fence = { protect: [], home: temp('home'), hide: [hidden] };
    expect(
      fenced(fence, [
        ['read', join(hidden, 'conversation.json')],
        ['rename', join(s, 'up'), join(s, 'up.x')],
        ['rename', hidden, `${hidden}.x`],
        ['rename', join(hidden, 'conversation.json'), join(s, 'moved.json')],
      ]),
    ).toEqual([`read ${join(hidden, 'conversation.json')}: EPERM`, `rename ${join(s, 'up')}: EPERM`, `rename ${hidden}: EPERM`, `rename ${join(hidden, 'conversation.json')}: EPERM`]);
    expect(readdirSync(hidden)).toEqual(['conversation.json']);
  });
});

// A shell command inside the fence: its exit status and what it printed.
const fencedShell = (fence: Fence, command: string) => {
  const r = spawnSync('/usr/bin/sandbox-exec', ['-p', fenceProfile(fence), '/bin/sh', '-c', command], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

describe('a copy-on-write clone of a folder', () => {
  // Seatbelt checks a clone against the folder named, not the files inside it, so a clone of a folder that
  // holds a credential, or a hidden folder, would carry them somewhere readable.
  it('cannot carry a credential file or a hidden folder out to where the fence would let them be read', () => {
    const s = temp('clone');
    const home = join(s, 'home');
    const project = join(home, 'projects', 'shop');
    mkdirSync(project, { recursive: true });
    mkdirSync(join(home, '.trimates'), { recursive: true });
    writeFileSync(join(project, 'db-secret.txt'), 'DB_PASSWORD=hunter2-clone\n');
    writeFileSync(join(home, '.trimates', 'conversation.json'), '{"said":"private-clone"}\n');
    const fence: Fence = { protect: [project, join(home, '.trimates')], home, hide: [join(home, '.trimates')] };

    expect(fencedShell(fence, `cat '${join(project, 'db-secret.txt')}'`).status).not.toBe(0);
    const project2 = join(s, 'p2');
    const home2 = join(s, 'h2');
    // clonefile(2) on the folder itself, as one call: cp -c clones file by file, each of which the fence checks.
    const clone = (from: string, to: string) => `/usr/bin/python3 -c 'import ctypes,sys; sys.exit(ctypes.CDLL(None).clonefile(sys.argv[1].encode(), sys.argv[2].encode(), 0))' '${from}' '${to}'`;
    const r = fencedShell(fence, `${clone(project, project2)}; ${clone(home, home2)}; cat '${join(project2, 'db-secret.txt')}' '${join(home2, '.trimates', 'conversation.json')}'`);
    expect(r.out).not.toContain('hunter2-clone');
    expect(r.out).not.toContain('private-clone');
    expect(existsSync(project2)).toBe(false);
    expect(existsSync(home2)).toBe(false);
  }, 30_000);

  it('still lets a plain copy be made, which falls back from a clone', () => {
    const s = temp('copy');
    writeFileSync(join(s, 'a.txt'), 'plain\n');
    const r = fencedShell({ protect: [join(s, 'kept')], home: s }, `cp '${join(s, 'a.txt')}' '${join(s, 'b.txt')}' && cat '${join(s, 'b.txt')}'`);
    expect(r).toMatchObject({ status: 0 });
    expect(r.out).toContain('plain');
  }, 30_000);
});

describe('a disk image mounted inside the fence', () => {
  // Mounted over a folder above a protected one, an image's own .git/hooks would stand in for the real ones
  // without a write to anything protected.
  it('cannot be attached at all', () => {
    const s = temp('mount');
    const image = join(s, 'img.dmg');
    spawnSync('hdiutil', ['create', '-quiet', '-size', '1m', '-fs', 'HFS+', '-volname', 'planted', '-ov', image], { encoding: 'utf8' });
    expect(existsSync(image)).toBe(true);
    const over = join(s, 't1');
    const project = join(over, 'proj');
    gitFolder(project);
    try {
      const r = fencedShell({ protect: [project], home: s, offline: true }, `hdiutil attach -quiet -nobrowse -mountpoint '${over}' '${image}'`);
      expect(r.status).not.toBe(0);
      expect(spawnSync('mount', { encoding: 'utf8' }).stdout).not.toContain(over);
    } finally {
      if (spawnSync('mount', { encoding: 'utf8' }).stdout.includes(over)) spawnSync('hdiutil', ['detach', '-force', over]);
    }
  }, 60_000);
});

describe('a protected path that is a link, has one along it, or is not there yet', () => {
  // Seatbelt judges an access by the real path it reaches, so a link guarded only where it leads could be
  // removed and a folder of the fenced program's own put in its place.
  it('cannot have the link removed, renamed or replaced', async () => {
    const s = temp('guard-link');
    const { symlinkSync } = await import('node:fs');
    mkdirSync(join(s, 'real'));
    symlinkSync(join(s, 'real'), join(s, 'hooks'));
    const out = fenced({ protect: [join(s, 'hooks')], home: s }, [
      ['remove', join(s, 'hooks')],
      ['rename', join(s, 'hooks'), join(s, 'hooks.x')],
      ['create', join(s, 'real', 'pre-commit')],
      ['create', join(s, 'beside.txt')],
    ]);
    expect(out).toEqual([`remove ${join(s, 'hooks')}: EPERM`, `rename ${join(s, 'hooks')}: EPERM`, `create ${join(s, 'real', 'pre-commit')}: EPERM`, `create ${join(s, 'beside.txt')}: done`]);
  });

  it('cannot have a link partway along it renamed away', async () => {
    const s = temp('guard-mid');
    const { symlinkSync } = await import('node:fs');
    mkdirSync(join(s, 'a'));
    mkdirSync(join(s, 'real', 'hooks'), { recursive: true });
    symlinkSync(join(s, 'real'), join(s, 'a', 'via'));
    const out = fenced({ protect: [join(s, 'a', 'via', 'hooks')], home: s }, [
      ['rename', join(s, 'a', 'via'), join(s, 'a', 'via.x')],
      ['remove', join(s, 'a', 'via')],
      ['create', join(s, 'a', 'beside.txt')],
    ]);
    expect(out).toEqual([`rename ${join(s, 'a', 'via')}: EPERM`, `remove ${join(s, 'a', 'via')}: EPERM`, `create ${join(s, 'a', 'beside.txt')}: done`]);
  });

  it('cannot be made, as a folder or a file, when it is not there yet', () => {
    const s = temp('guard-missing');
    const out = fenced({ protect: [join(s, 'hooks', 'deeper')], home: s }, [
      ['mkdir', join(s, 'hooks')],
      ['mkdirs', join(s, 'hooks', 'deeper')],
      ['create', join(s, 'hooks')],
      ['create', join(s, 'beside.txt')],
    ]);
    expect(out).toEqual([`mkdir ${join(s, 'hooks')}: EPERM`, `mkdirs ${join(s, 'hooks', 'deeper')}: EPERM`, `create ${join(s, 'hooks')}: EPERM`, `create ${join(s, 'beside.txt')}: done`]);
    expect(existsSync(join(s, 'hooks'))).toBe(false);
  });
});

describe('a protected path reached through a chain of links', () => {
  it('cannot have any link of the chain swapped, nor the place a dangling one names made', async () => {
    const s = temp('guard-chain');
    const { symlinkSync } = await import('node:fs');
    mkdirSync(join(s, 'c'));
    symlinkSync(join(s, 'b'), join(s, 'hooks'));
    symlinkSync(join(s, 'c'), join(s, 'b'));
    symlinkSync(join(s, 'nowhere'), join(s, 'dangling'));
    const out = fenced({ protect: [join(s, 'hooks'), join(s, 'dangling')], home: s }, [
      ['rename', join(s, 'b'), join(s, 'b.x')],
      ['remove', join(s, 'b')],
      ['create', join(s, 'c', 'pre-commit')],
      ['mkdir', join(s, 'nowhere')],
      ['create', join(s, 'beside.txt')],
    ]);
    expect(out).toEqual([`rename ${join(s, 'b')}: EPERM`, `remove ${join(s, 'b')}: EPERM`, `create ${join(s, 'c', 'pre-commit')}: EPERM`, `mkdir ${join(s, 'nowhere')}: EPERM`, `create ${join(s, 'beside.txt')}: done`]);
  });
});

describe('a protected path whose link climbs out with ..', () => {
  // The kernel takes .. from where the link before it led, not from the text of the path.
  it('guards where the kernel goes, and the link it climbs out of', async () => {
    const s = temp('guard-dotdot');
    const { symlinkSync } = await import('node:fs');
    mkdirSync(join(s, 'x', 'deep'), { recursive: true });
    mkdirSync(join(s, 'x', 'target'));
    mkdirSync(join(s, 'target'));
    symlinkSync(join(s, 'x', 'deep'), join(s, 'l2'));
    symlinkSync('l2/../target', join(s, 'hooks'));
    const out = fenced({ protect: [join(s, 'hooks')], home: s }, [
      ['create', join(s, 'x', 'target', 'pre-commit')],
      ['rename', join(s, 'l2'), join(s, 'l2.x')],
      ['create', join(s, 'target', 'pre-commit')],
    ]);
    expect(out).toEqual([`create ${join(s, 'x', 'target', 'pre-commit')}: EPERM`, `rename ${join(s, 'l2')}: EPERM`, `create ${join(s, 'target', 'pre-commit')}: done`]);
  });
});

describe('a link guarded as itself', () => {
  // It leads where nothing can be guarded, /dev/null or the home folder, so it is kept from being swapped
  // for a folder of the fenced program's own, and where it leads stays as it was.
  it('cannot be removed or renamed, while where it leads and the folder beside it stay writable', async () => {
    const s = temp('guard-as-itself');
    const { symlinkSync } = await import('node:fs');
    symlinkSync('/dev/null', join(s, 'hooks'));
    const out = fenced({ protect: [], links: [join(s, 'hooks')], home: s }, [
      ['remove', join(s, 'hooks')],
      ['rename', join(s, 'hooks'), join(s, 'hooks.x')],
      ['append', '/dev/null'],
      ['create', join(s, 'beside.txt')],
    ]);
    expect(out).toEqual([`remove ${join(s, 'hooks')}: EPERM`, `rename ${join(s, 'hooks')}: EPERM`, 'append /dev/null: done', `create ${join(s, 'beside.txt')}: done`]);
  });
});

describe('a link guarded as itself, through a chain of links', () => {
  it('keeps every link of the chain from being swapped, not only the first', async () => {
    const s = temp('guard-as-itself-chain');
    const { symlinkSync } = await import('node:fs');
    symlinkSync('/dev/null', join(s, 'mid'));
    symlinkSync(join(s, 'mid'), join(s, 'hooks'));
    const out = fenced({ protect: [], links: [join(s, 'hooks')], home: s }, [
      ['rename', join(s, 'mid'), join(s, 'mid.x')],
      ['remove', join(s, 'mid')],
      ['remove', join(s, 'hooks')],
      ['append', '/dev/null'],
      ['create', join(s, 'beside.txt')],
    ]);
    expect(out).toEqual([`rename ${join(s, 'mid')}: EPERM`, `remove ${join(s, 'mid')}: EPERM`, `remove ${join(s, 'hooks')}: EPERM`, 'append /dev/null: done', `create ${join(s, 'beside.txt')}: done`]);
  });
});

describe("a fix run's checkout", () => {
  // Outside the temporary folders, as a run's checkout is, so only writable lets anything be written there.
  const checkout = () => {
    const d = join(homedir(), 'Library', 'Caches', `trimates-fence-checkout-${process.pid}-${++made}`);
    mkdirSync(join(d, 'src'), { recursive: true });
    dirs.push(d);
    writeFileSync(join(d, 'src', 'app.ts'), 'export {};\n');
    writeFileSync(join(d, '.git'), 'gitdir: /somewhere/.git/worktrees/shop\n');
    return realpathSync(d);
  };
  let made = 0;

  it('can be written, but not a .git at any depth, a file named as a credential, or a link', () => {
    const at = checkout();
    const home = temp('home');
    const fence: Fence = { protect: [temp('project')], home, writable: [at] };
    expect(fenced(fence, [['append', join(at, 'src', 'app.ts')], ['create', join(at, 'src', 'new.ts')], ['mkdir', join(at, 'lib')], ['remove', join(at, 'src', 'new.ts')]])).toEqual([
      `append ${join(at, 'src', 'app.ts')}: done`,
      `create ${join(at, 'src', 'new.ts')}: done`,
      `mkdir ${join(at, 'lib')}: done`,
      `remove ${join(at, 'src', 'new.ts')}: done`,
    ]);
    expect(fenced(fence, [['append', join(at, '.git')], ['remove', join(at, '.git')], ['mkdirs', join(at, 'vendor', '.git', 'hooks')], ['mkdir', join(at, 'src', '.GIT')], ['create', join(at, '.env')], ['create', join(at, 'src', 'secrets.ts')]])).toEqual([
      `append ${join(at, '.git')}: EPERM`,
      `remove ${join(at, '.git')}: EPERM`,
      `mkdirs ${join(at, 'vendor', '.git', 'hooks')}: EPERM`,
      `mkdir ${join(at, 'src', '.GIT')}: EPERM`,
      `create ${join(at, '.env')}: EPERM`,
      `create ${join(at, 'src', 'secrets.ts')}: EPERM`,
    ]);
    const linked = fencedShell(fence, `ln -s /etc/hosts ${at}/src/hosts; echo $?; ln ${at}/src/app.ts ${at}/src/hard.ts; echo $?`).out;
    expect(linked.startsWith('1\n1\n')).toBe(true);
    expect(linked.match(/Operation not permitted/g)).toHaveLength(2);
    expect(existsSync(join(at, 'src', 'hard.ts'))).toBe(false);
    expect(existsSync(join(at, 'src', 'hosts'))).toBe(false);
    expect(readFileSync(join(at, '.git'), 'utf8')).toBe('gitdir: /somewhere/.git/worktrees/shop\n');
  });

  it('leaves the protected folders protected, and nothing else outside the scratch folders writable', () => {
    const at = checkout();
    const fence: Fence = { protect: [at], home: temp('home'), writable: [at] };
    expect(fenced(fence, [['append', join(at, 'src', 'app.ts')]])).toEqual([`append ${join(at, 'src', 'app.ts')}: EPERM`]);
    const beside = `${checkout()}-beside`;
    expect(fenced({ protect: [], home: temp('home'), writable: [checkout()] }, [['mkdir', beside]])).toEqual([`mkdir ${beside}: EPERM`]);
  });
});

describe("a fix run's checkout, against a move", () => {
  const checkout = () => {
    const d = join(homedir(), 'Library', 'Caches', `trimates-fence-move-${process.pid}-${dirs.length}`);
    mkdirSync(join(d, 'src'), { recursive: true });
    dirs.push(d);
    writeFileSync(join(d, '.git'), 'gitdir: /somewhere/.git/worktrees/shop\n');
    return realpathSync(d);
  };

  it('cannot itself be moved away, swapped or taken out', () => {
    const at = checkout();
    const s = temp('swap');
    const fence: Fence = { protect: [], home: temp('home'), writable: [at] };
    expect(fenced(fence, [['rename', at, join(s, 'away')], ['rmdir', at]])).toEqual([`rename ${at}: EPERM`, `rmdir ${at}: EPERM`]);
    expect(fencedShell(fence, `mv ${dirname(at)} ${s}/caches; echo $?`).out).toMatch(/\n?1\n/);
    expect(readFileSync(join(at, '.git'), 'utf8')).toBe('gitdir: /somewhere/.git/worktrees/shop\n');
  });
});
