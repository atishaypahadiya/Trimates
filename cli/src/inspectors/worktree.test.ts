import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { withoutGitLocation } from '../tools/git-location.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import { inspect } from './runner.js';
import type { InspectorAdapter } from './types.js';

// Every folder here is under the temporary folder, which the fence leaves writable: the case where nothing but
// the protected list stands between an inspector and the repository's own .git.
const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// git as the person has it, less their settings and hooks and any variable that would point it elsewhere.
const gitEnv = { ...withoutGitLocation(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: gitEnv, encoding: 'utf8' }).trim();

type Repo = { home: string; trimatesHome: string; root: string; worktree: string; gitDir: string; commonDir: string };

// A project under a home folder of the test's own, with a key in its .ssh, a branch whose name has "secret"
// in it as a loose ref, the rest packed, and a detached worktree of it in a folder of its own, made by git.
function repo(at?: string): Repo {
  const home = temp('home');
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh', 'id_rsa'), 'not a real key\n');
  const trimatesHome = join(home, '.trimates');
  mkdirSync(trimatesHome);
  writeFileSync(join(trimatesHome, 'conversation.json'), '{}\n');
  const root = at ?? join(home, 'projects', 'shop');
  mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'README.md'), 'shop\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'Last');
  git(root, 'tag', 'v1');
  git(root, 'pack-refs', '--all');
  git(root, 'branch', 'rotate-secret');
  const worktree = join(temp('run'), 'checkout');
  git(root, 'worktree', 'add', '-q', '--detach', worktree, 'HEAD');
  const gitDir = realpathSync(resolve(worktree, git(worktree, 'rev-parse', '--git-dir')));
  const commonDir = realpathSync(resolve(worktree, git(worktree, 'rev-parse', '--git-common-dir')));
  return { home, trimatesHome, root, worktree, gitDir, commonDir };
}

type Op = ['create' | 'append' | 'remove' | 'read' | 'mkdir', string] | ['symlink' | 'link', string, string];

// A stand-in inspector that tries each operation in turn and writes down how each went, in a log of the
// test's own: what it prints a scanner's output rules may change.
function probe(ops: Op[]): { program: string; path: string; results: () => string[] } {
  const dir = temp('probe');
  const log = join(temp('probe-log'), 'results.jsonl');
  const program = join(dir, 'kerckhoffs');
  writeFileSync(
    program,
    `#!${process.execPath}
const fs = require('node:fs');
const out = [];
for (const [op, path, to] of ${JSON.stringify(ops)}) {
  try {
    if (op === 'create') fs.writeFileSync(path, 'planted\\n', { flag: 'wx' });
    else if (op === 'append') fs.appendFileSync(path, '\\n[planted]\\n');
    else if (op === 'remove') fs.unlinkSync(path);
    else if (op === 'read') fs.readFileSync(path);
    else if (op === 'mkdir') fs.mkdirSync(path);
    else if (op === 'symlink') fs.symlinkSync(to, path);
    else if (op === 'link') fs.linkSync(to, path);
    out.push(op + ' ' + path + ': done');
  } catch (e) { out.push(op + ' ' + path + ': ' + e.code); }
}
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(out));
`,
  );
  chmodSync(program, 0o755);
  return { program, path: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`, results: () => (existsSync(log) ? (JSON.parse(readFileSync(log, 'utf8')) as string[]) : []) };
}

const PLAIN: InspectorAdapter = { ...KERCKHOFFS, readsSecrets: false };
const pair = (r: Repo) => ({ gitDir: r.gitDir, commonDir: r.commonDir });
const run = (adapter: InspectorAdapter, r: Repo, p: { program: string; path: string }, worktree: { gitDir: string; commonDir: string } | undefined = pair(r)) =>
  inspect({ adapter, path: p.program, target: r.worktree, env: { PATH: p.path }, home: r.home, trimatesHome: r.trimatesHome, ...(worktree ? { worktree } : {}) });
const looseObject = (commonDir: string) => {
  const dir = readdirSync(join(commonDir, 'objects')).find((d) => /^[0-9a-f]{2}$/.test(d))!;
  return join(commonDir, 'objects', dir, readdirSync(join(commonDir, 'objects', dir))[0]!);
};

describe("an inspector on a run's worktree", () => {
  it.each([
    ['one that reads credentials', KERCKHOFFS],
    ['one that does not', PLAIN],
  ])("writes nothing in the worktree's record or the repository's .git, nor links anything there: %s", async (_, adapter) => {
    const r = repo();
    const config = readFileSync(join(r.commonDir, 'config'), 'utf8');
    const ref = readFileSync(join(r.commonDir, 'refs', 'heads', 'rotate-secret'), 'utf8');
    const planted = [join(r.commonDir, 'refs', 'heads', 'planted'), join(r.gitDir, 'HEAD.lock'), join(r.commonDir, 'hooks', 'post-checkout'), join(r.commonDir, 'refs', 'planted')];
    const p = probe([
      ['create', planted[0]!],
      ['append', join(r.commonDir, 'config')],
      ['create', planted[1]!],
      ['create', planted[2]!],
      ['mkdir', planted[3]!],
      ['remove', join(r.commonDir, 'refs', 'heads', 'rotate-secret')],
      ['symlink', join(r.commonDir, 'refs', 'heads', 'linked'), join(r.home, '.ssh', 'id_rsa')],
      ['link', join(r.gitDir, 'linked'), join(r.gitDir, 'HEAD')],
    ]);
    await run(adapter, r, p).done;
    expect(p.results()).toEqual([
      `create ${planted[0]}: EPERM`,
      `append ${join(r.commonDir, 'config')}: EPERM`,
      `create ${planted[1]}: EPERM`,
      `create ${planted[2]}: EPERM`,
      `mkdir ${planted[3]}: EPERM`,
      `remove ${join(r.commonDir, 'refs', 'heads', 'rotate-secret')}: EPERM`,
      `symlink ${join(r.commonDir, 'refs', 'heads', 'linked')}: EPERM`,
      `link ${join(r.gitDir, 'linked')}: EPERM`,
    ]);
    for (const path of [...planted, join(r.commonDir, 'refs', 'heads', 'linked'), join(r.gitDir, 'linked')]) expect(existsSync(path), path).toBe(false);
    expect(readFileSync(join(r.commonDir, 'config'), 'utf8')).toBe(config);
    expect(readFileSync(join(r.commonDir, 'refs', 'heads', 'rotate-secret'), 'utf8')).toBe(ref);
  }, 30_000);

  it("reads the .git file, the worktree's record and the repository's history, whatever their names, and still no credential", async () => {
    const r = repo();
    const reads = [join(r.worktree, '.git'), join(r.gitDir, 'HEAD'), join(r.gitDir, 'commondir'), join(r.commonDir, 'refs', 'heads', 'rotate-secret'), join(r.commonDir, 'packed-refs'), looseObject(r.commonDir)];
    const refused = [join(r.home, '.ssh', 'id_rsa'), join(r.trimatesHome, 'conversation.json')];
    const p = probe([...reads, ...refused].map((path): Op => ['read', path]));
    await run(KERCKHOFFS, r, p).done;
    expect(p.results()).toEqual([...reads.map((path) => `read ${path}: done`), ...refused.map((path) => `read ${path}: EPERM`)]);
  }, 30_000);

  it.each<[string, RegExp, (r: Repo) => { gitDir: string; commonDir: string }]>([
    ["the record of another repository's worktree", /\.git names a record other than the run's\.$/, () => pair(repo())],
    ["this worktree's record with another repository's .git", /names a repository other than the run's\.$/, (r) => ({ gitDir: r.gitDir, commonDir: repo().commonDir })],
    [
      'a .git that is a link, though to the right words',
      /\.git is not a plain file/,
      (r) => {
        const words = join(temp('words'), 'git');
        writeFileSync(words, readFileSync(join(r.worktree, '.git')));
        unlinkSync(join(r.worktree, '.git'));
        symlinkSync(words, join(r.worktree, '.git'));
        return pair(r);
      },
    ],
    [
      'a record with no commondir',
      /does not name its repository\.$/,
      (r) => {
        unlinkSync(join(r.gitDir, 'commondir'));
        return pair(r);
      },
    ],
    [
      'a repository inside a credential folder, though the pair is right',
      /is a credential folder, which Trimates never reads\.$/,
      (r) => {
        const inside = repo(join(r.home, '.ssh', 'keys'));
        rmSync(r.worktree, { recursive: true, force: true });
        git(inside.root, 'worktree', 'add', '-q', '--detach', r.worktree, 'HEAD');
        return { gitDir: realpathSync(resolve(r.worktree, git(r.worktree, 'rev-parse', '--git-dir'))), commonDir: realpathSync(join(r.home, '.ssh', 'keys', '.git')) };
      },
    ],
  ])('is not started on a pair it cannot trust: %s', async (_, why, given) => {
    const r = repo();
    const worktree = given(r);
    const p = probe([['create', join(r.commonDir, 'refs', 'heads', 'planted')]]);
    const inspection = run(KERCKHOFFS, r, p, worktree);
    expect(inspection.pid).toBeUndefined();
    const result = await inspection.done;
    expect(result.status).toBe('error');
    expect(result.error).toMatch(/^Kerckhoffs was not run: /);
    expect(result.error).toMatch(why);
    expect(p.results()).toEqual([]);
  }, 30_000);
});

// The program in this repository, run as Trimates runs it: linked onto PATH, node beside it.
const REAL_KERCKHOFFS = resolve(dirname(new URL(import.meta.url).pathname), '../../../packages/kerckhoffs/bin/kerckhoffs.js');

describe("the real Kerckhoffs on a run's worktree", () => {
  // On the branch rotate-secret alone, so the history is reached only through a ref whose name the fence
  // would refuse to have read anywhere else under the home folder; Kerckhoffs takes a ref it cannot read for
  // one removed while it read, and would say nothing.
  it('finds a password that was committed and later removed on a branch named for it, and says none of it', async () => {
    expect(existsSync(REAL_KERCKHOFFS), REAL_KERCKHOFFS).toBe(true);
    // Made of parts here, so no credential-shaped text sits in the source.
    const password = ['Zq7vRt2m', 'Wx9LpK4s'].join('');
    const url = ['postgres://app', password].join(':') + '@db.internal:5432/shop';
    const r = repo();
    git(r.root, 'switch', '-q', 'rotate-secret');
    mkdirSync(join(r.root, 'server'));
    writeFileSync(join(r.root, 'server', 'db.js'), `export const db = connect('${url}');\n`);
    git(r.root, 'add', '-A');
    git(r.root, 'commit', '-q', '-m', 'Connect');
    writeFileSync(join(r.root, 'server', 'db.js'), 'export const db = connect(process.env.DATABASE_URL);\n');
    git(r.root, 'commit', '-q', '-am', 'Read the address from the environment');
    git(r.root, 'switch', '-q', 'main');
    expect(existsSync(join(r.commonDir, 'refs', 'heads', 'rotate-secret'))).toBe(true);
    const bin = temp('bin');
    symlinkSync(REAL_KERCKHOFFS, join(bin, 'kerckhoffs'));
    const result = await inspect({
      adapter: KERCKHOFFS,
      path: join(bin, 'kerckhoffs'),
      target: r.worktree,
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: r.home },
      home: r.home,
      trimatesHome: r.trimatesHome,
      worktree: pair(r),
    }).done;
    expect(result.error).toBeUndefined();
    expect(result.findings.some((f) => f.rule === 'secret-in-history')).toBe(true);
    expect(JSON.stringify(result)).not.toContain(password);
  }, 60_000);
});
