import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { appScope } from './started-app.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
// A git repository with these files, each committed; a package.json is given as its scripts and name.
function repo(files: Record<string, string | { name?: string; scripts?: Record<string, string>; workspaces?: string[] }>) {
  const dir = mkdtempSync(join(tmpdir(), 'trimates-apps-'));
  dirs.push(dir);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof body === 'string' ? body : JSON.stringify(body));
  }
  const git = (...a: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'x');
  return dir;
}

const GROSHER = {
  'package.json': { name: 'grosher', workspaces: ['apps/*'], scripts: { dev: 'npm run dev -w apps/web', all: 'turbo run dev' } },
  'apps/web/package.json': { name: '@grosher/web', scripts: { dev: 'vite' } },
  'apps/web/public/_headers': '/*\n',
  'apps/resolver/package.json': { name: '@grosher/resolver', scripts: { start: 'node scripts/ollama-gate.mjs' } },
  'apps/resolver/scripts/ollama-gate.mjs': '',
  'apps/admin/package.json': { name: '@grosher/admin' },
  'apps/admin/public/_headers': '/*\n',
  'vercel.json': '{}',
};

describe('which app a run started, and which app a finding is in', () => {
  it('reads the app a start command starts, by folder or by package name, through one root script', () => {
    const dir = repo(GROSHER);
    for (const start of ['npm run dev', 'npm run dev -w apps/web', 'npm --workspace=@grosher/web run dev', 'cd apps/web && npm run dev', 'pnpm --filter @grosher/web dev', 'pnpm -C apps/web dev', 'yarn workspace @grosher/web dev', 'npm --prefix apps/web run dev']) {
      expect(appScope(dir, start).started, start).toBe('apps/web');
    }
  });

  it('reads the app from a file the command runs, directly or through a script', () => {
    const dir = repo({ ...GROSHER, 'package.json': { workspaces: ['apps/*'], scripts: { gate: 'node apps/resolver/scripts/ollama-gate.mjs' } } });
    expect(appScope(dir, 'node apps/resolver/scripts/ollama-gate.mjs').started).toBe('apps/resolver');
    expect(appScope(dir, 'npm run gate').started).toBe('apps/resolver');
    expect(appScope(dir, 'python3 -m http.server').started).toEqual({ why: 'python3 -m http.server names no app of the several in this folder' });
  });

  it('puts each file in the app whose package.json is nearest above it', () => {
    const scope = appScope(repo(GROSHER), 'npm run dev');
    expect(scope.ownerOf('apps/resolver/scripts/ollama-gate.mjs')).toBe('apps/resolver');
    expect(scope.ownerOf('apps/web/public/_headers')).toBe('apps/web');
    expect(scope.ownerOf('vercel.json')).toBe('');
  });

  it('does not guess when the start command starts several apps or names none it can find', () => {
    const dir = repo(GROSHER);
    expect(appScope(dir, 'npm run all').started).toEqual({ why: 'npm run all starts more than one app' });
    expect(appScope(dir, 'npm run dev -w apps/missing').started).toEqual({ why: 'npm run dev -w apps/missing names no app Trimates can find' });
    expect(appScope(dir, 'npm run nothing').started).toEqual({ why: 'npm run nothing runs a script package.json does not have' });
  });

  it("never runs a program the repository's own git config names", () => {
    const dir = repo(GROSHER);
    const mark = join(dir, 'MARK');
    writeFileSync(join(dir, '.git', 'hook.sh'), `#!/bin/sh\ntouch '${mark}'\n`);
    chmodSync(join(dir, '.git', 'hook.sh'), 0o755);
    execFileSync('git', ['config', 'core.fsmonitor', join(dir, '.git', 'hook.sh')], { cwd: dir });
    expect(appScope(dir, 'npm run dev').started).toBe('apps/web');
    expect(existsSync(mark)).toBe(false);
    execFileSync('git', ['status'], { cwd: dir, stdio: 'ignore' });
    expect(existsSync(mark)).toBe(true);
  });

  it('takes a folder with one package for that app, whatever starts it', () => {
    const dir = repo({ 'package.json': { scripts: { start: 'node server.js' } }, 'server.js': '', 'lib/a.js': '' });
    expect(appScope(dir, 'npm start')).toMatchObject({ started: '' });
    expect(appScope(dir, 'node server.js').ownerOf('lib/a.js')).toBe('');
  });
});
