import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shortId } from '../run/ids.js';
import { type Snapshot, takeSnapshot } from './snapshot.js';

const homes: string[] = [];
const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
beforeAll(() => {
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' }).toString();

function folder(files: Record<string, string>) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-snapshot-')));
  homes.push(home);
  const project = join(home, 'shop');
  mkdirSync(project);
  const write = (all: Record<string, string>) => {
    for (const [name, body] of Object.entries(all)) {
      mkdirSync(dirname(join(project, name)), { recursive: true });
      writeFileSync(join(project, name), body);
    }
  };
  write(files);
  const commit = () => (git(project, 'init', '-q', '-b', 'main'), git(project, 'add', '-Af'), git(project, 'commit', '-q', '-m', 'c'));
  return { home, project, write, commit };
}

const take = async (f: { home: string; project: string }, target = f.project): Promise<Snapshot> => {
  const s = await takeSnapshot(target, shortId(), { home: f.home, signal: new AbortController().signal });
  if ('error' in s) throw new Error(s.error);
  return s;
};
const text = (s: Snapshot, file: string) => readFileSync(join(s.at, file), 'utf8');

describe('a snapshot', () => {
  it('holds the uncommitted work and changes nothing in the project', async () => {
    const f = folder({ 'a.js': 'old\n', 'gone.js': 'x\n', '.gitignore': 'dist\n' });
    f.commit();
    f.write({ 'a.js': 'new\n', 'src/b.js': 'b\n', 'dist/out.js': 'built\n' });
    rmSync(join(f.project, 'gone.js'));
    const before = git(f.project, 'status', '--porcelain');
    const s = await take(f);
    expect([text(s, 'a.js'), text(s, 'src/b.js'), existsSync(join(s.at, 'gone.js')), existsSync(join(s.at, 'dist'))]).toEqual(['new\n', 'b\n', false, false]);
    expect(s.base).toMatch(/^commit [0-9a-f]{7} and the uncommitted changes$/);
    await s.remove();
    expect([existsSync(s.at), git(f.project, 'status', '--porcelain'), git(f.project, 'worktree', 'list').trim().split('\n').length]).toEqual([false, before, 1]);
  });

  it('keeps a credential file that git tracks, uncommitted work or not', async () => {
    const f = folder({ '.env': 'KEY=committed\n', 'a.js': 'a\n' });
    f.commit();
    f.write({ '.env': 'KEY=changed\n', 'a.js': 'b\n' });
    const s = await take(f);
    expect([text(s, '.env'), git(s.at, 'ls-files', '.env').trim(), s.credentials]).toEqual(['KEY=committed\n', '.env', []]);
    await s.remove();
  });

  it('leaves out and names a credential file that git does not track', async () => {
    const f = folder({ 'a.js': 'a\n', '.gitignore': '.env\n' });
    f.commit();
    f.write({ '.env': 'KEY=x\n', 'certs/server.pem': 'x\n', 'a.js': 'b\n' });
    const s = await take(f);
    expect([existsSync(join(s.at, '.env')), existsSync(join(s.at, 'certs')), s.credentials]).toEqual([false, false, ['.env', 'certs/server.pem']]);
    await s.remove();
  });

  it('copies a folder without git, and names its credential files', async () => {
    const f = folder({ 'a.js': 'a\n', '.env': 'KEY=x\n', 'node_modules/x/index.js': 'x\n' });
    symlinkSync('/etc/hosts', join(f.project, 'link'));
    const s = await take(f);
    expect([readdirSync(s.at), s.credentials, s.skipped, s.worktree]).toEqual([['a.js'], ['.env'], 1, undefined]);
    await s.remove();
    expect(existsSync(s.at)).toBe(false);
  });

  it('names no credential file where there is none', async () => {
    const f = folder({ 'a.js': 'a\n', 'env.js': 'a\n' });
    const s = await take(f);
    expect(s.credentials).toEqual([]);
    await s.remove();
  });

  it('copies a repository that has no commit yet', async () => {
    const f = folder({ 'a.js': 'a\n' });
    git(f.project, 'init', '-q');
    const s = await take(f);
    expect(readdirSync(s.at)).toEqual(['a.js']);
    await s.remove();
  });

  it('writes through no link the commit holds', async () => {
    const f = folder({ 'a.js': 'a\n' });
    const outside = join(f.home, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(f.project, 'lib'));
    f.commit();
    rmSync(join(f.project, 'lib'));
    f.write({ 'lib/b.js': 'b\n' });
    const s = await take(f);
    expect([readdirSync(outside), lstatSync(join(s.at, 'lib')).isDirectory(), text(s, 'lib/b.js')]).toEqual([[], true, 'b\n']);
    await s.remove();
  });

  it('holds only the folder asked about, in its place in the repository', async () => {
    const f = folder({ 'apps/web/a.js': 'a\n', 'apps/api/b.js': 'b\n' });
    f.commit();
    f.write({ 'apps/web/a.js': 'c\n' });
    const s = await take(f, join(f.project, 'apps/web'));
    expect([readdirSync(s.at), text(s, 'a.js')]).toEqual([['a.js'], 'c\n']);
    await s.remove();
  });

  it('refuses the home folder', async () => {
    const f = folder({});
    expect(await takeSnapshot(f.home, shortId(), { home: f.home, signal: new AbortController().signal })).toEqual({ error: expect.stringContaining('credentials') });
  });
});
