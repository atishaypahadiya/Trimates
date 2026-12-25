import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { guessRecipe, guessStart, lockHosts, readStartCommand, saveStartCommand, startCommandIn, withStartCommand, startCommandsIn, withStartCommands } from './recipe.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-recipe-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const app = (files: Record<string, string>) => {
  const dir = join(root, `app-${n++}`);
  mkdirSync(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
};
const pkg = (scripts: Record<string, string>) => JSON.stringify({ name: 'shop', scripts });

describe('guessing how to start the app', () => {
  it('starts it with its start script, else its dev script, else not at all', () => {
    expect(guessStart(app({ 'package.json': pkg({ start: 'next start', dev: 'next dev' }) }))).toBe('npm start');
    expect(guessStart(app({ 'package.json': pkg({ dev: 'vite' }) }))).toBe('npm run dev');
    expect(guessStart(app({ 'package.json': pkg({ test: 'vitest' }) }))).toBeUndefined();
    expect(guessStart(app({}))).toBeUndefined();
    expect(guessStart(app({ 'package.json': '{ not json' }))).toBeUndefined();
  });

  it('never reads package.json through a link, which could lead to any file on this Mac', () => {
    const outside = app({ 'package.json': pkg({ start: 'node secret.js' }) });
    const dir = app({});
    symlinkSync(join(outside, 'package.json'), join(dir, 'package.json'));
    expect(guessStart(dir)).toBeUndefined();
  });
});

describe('guessing the rest of the recipe', () => {
  it('installs by the lockfile there is, and builds before npm start when there is a build script', () => {
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'next start', build: 'next build' }), 'package-lock.json': '{}' }), 'npm start')).toMatchObject({ install: 'npm ci', build: 'npm run build' });
    expect(guessRecipe(app({ 'package.json': pkg({ dev: 'vite', build: 'vite build' }), 'pnpm-lock.yaml': '' }), 'npm run dev')).toMatchObject({ install: 'corepack pnpm install --frozen-lockfile' });
    expect(guessRecipe(app({ 'package.json': pkg({ dev: 'vite', build: 'vite build' }), 'pnpm-lock.yaml': '' }), 'npm run dev').build).toBeUndefined();
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'yarn.lock': '' }), 'npm start')).toMatchObject({ install: 'corepack yarn install --frozen-lockfile' });
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'yarn.lock': '', '.yarnrc.yml': '' }), 'npm start')).toMatchObject({ install: 'corepack yarn install --immutable' });
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }) }), 'npm start')).toMatchObject({ install: 'npm install' });
    expect(guessRecipe(app({}), 'python app.py').install).toBeUndefined();
  });

  it("lets out only the npm registry and the https hosts the lockfile resolves from, by name", () => {
    const lock = JSON.stringify({ packages: { 'node_modules/a': { resolved: 'https://npm.example.com/a/-/a-1.0.0.tgz' }, 'node_modules/b': { resolved: 'http://plain.example.com/b.tgz' }, 'node_modules/c': { resolved: 'https://10.0.0.5/c.tgz' }, 'node_modules/d': { resolved: 'git+ssh://git@github.com/x/d.git' } } });
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'package-lock.json': lock }), 'npm start').egress).toEqual(['registry.npmjs.org', 'npm.example.com']);
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'yarn.lock': '' }), 'npm start').egress).toEqual(['registry.npmjs.org', 'repo.yarnpkg.com', 'registry.yarnpkg.com']);
  });

  it("never lets the project out to GitHub, Google's storage or Playwright's sites, whatever name the lockfile gives them", () => {
    const names = ['ssh.github.com', 'lfs.github.com', 'github.com', 'a.b.githubusercontent.com', 'storage.googleapis.com', 'x.storage.googleapis.com', 'cdn.playwright.dev', 'playwright.download.prss.microsoft.com'];
    const lock = (hosts: string[]) => JSON.stringify({ packages: Object.fromEntries(hosts.map((h, i) => [`node_modules/p${i}`, { resolved: `https://${h}/p.tgz` }])) });
    expect(lockHosts('package-lock.json', lock([...names, 'npm.pkg.github.com', 'notgithub.com']))).toEqual(['npm.pkg.github.com', 'notgithub.com']);
  });

  it('takes no host from what a lockfile only mentions, its funding or homepage links', () => {
    const lock = JSON.stringify({ packages: { '': { funding: { url: 'https://fund.example/me' } }, 'node_modules/a': { resolved: 'https://npm.example.com/a.tgz', funding: 'https://fund.example/a', dependencies: { b: { resolved: 'https://nested.example.com/b.tgz' } } } } });
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'package-lock.json': lock }), 'npm start').egress).toEqual(['registry.npmjs.org', 'npm.example.com', 'nested.example.com']);
    const yarnLock = '# https://comment.example/\n"a@^1":\n  version "1.0.0"\n  resolved "https://yarn.example.com/a.tgz#abc"\n  homepage "https://home.example/"\n';
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'yarn.lock': yarnLock }), 'npm start').egress).toEqual(['registry.npmjs.org', 'repo.yarnpkg.com', 'registry.yarnpkg.com', 'yarn.example.com']);
    const pnpm = "packages:\n  /a@1.0.0:\n    resolution: {tarball: https://pnpm.example.com/a.tgz, integrity: sha512-x}\n    homepage: https://home.example/\n";
    expect(guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), 'pnpm-lock.yaml': pnpm }), 'npm start').egress).toEqual(['registry.npmjs.org', 'pnpm.example.com']);
  });

  it(".env.example's names, with its values or a placeholder, and nothing from any other env file", () => {
    const env = guessRecipe(app({ 'package.json': pkg({ start: 'node .' }), '.env.example': '# comment\nDATABASE_URL=postgres://localhost/shop\nexport API_KEY=\nQUOTED="a b"\nnot a line\n', '.env': 'REAL_SECRET=sk-live\n' }), 'npm start').env;
    expect(env).toEqual({ DATABASE_URL: 'postgres://localhost/shop', API_KEY: 'trimates-placeholder', QUOTED: 'a b' });
  });
});

describe('the start command in TRIMATES.md', () => {
  it('is read from its own section, and only from there', () => {
    expect(startCommandIn('# Trimates\n\n## Start command\n\n```sh\nnpm run serve\n```\n\n## Accepted risks\n\n```sh\nrm -rf /\n```\n')).toBe('npm run serve');
    expect(startCommandIn('# Trimates\n\n## Accepted risks\n\n```sh\nnpm start\n```\n')).toBeUndefined();
    expect(startCommandIn('## Start command\n\nnone yet\n')).toBeUndefined();
  });

  it('replaces only that section, keeping everything else as it was', () => {
    const before = '# Trimates\n\nNotes the owner wrote.\n\n## Start command\n\n```sh\nnpm start\n```\n\n## Accepted risks\n\n- csp-missing on /admin\n';
    expect(withStartCommand(before, 'npm run serve')).toBe('# Trimates\n\nNotes the owner wrote.\n\n## Start command\n\n```sh\nnpm run serve\n```\n\n## Accepted risks\n\n- csp-missing on /admin\n');
  });

  it('adds the section at the end when there is none, and starts a new file with it', () => {
    expect(withStartCommand('# Trimates\n\nNotes.', 'npm start')).toBe('# Trimates\n\nNotes.\n\n## Start command\n\n```sh\nnpm start\n```\n');
    expect(withStartCommand(undefined, 'npm start')).toBe('# Trimates\n\n## Start command\n\n```sh\nnpm start\n```\n');
  });

  it('is saved to the file and read back, but never through a link', () => {
    const dir = app({ 'TRIMATES.md': '# Trimates\n\nKeep this.\n' });
    expect(saveStartCommand(dir, 'npm start')).toBeUndefined();
    expect(readFileSync(join(dir, 'TRIMATES.md'), 'utf8')).toBe('# Trimates\n\nKeep this.\n\n## Start command\n\n```sh\nnpm start\n```\n');
    expect(readStartCommand(dir)).toBe('npm start');
    const linked = app({});
    const elsewhere = join(app({ 'notes.md': 'theirs\n' }), 'notes.md');
    symlinkSync(elsewhere, join(linked, 'TRIMATES.md'));
    expect(readStartCommand(linked)).toBeUndefined();
    expect(saveStartCommand(linked, 'npm start')).toMatch(/is a link/);
    expect(readFileSync(elsewhere, 'utf8')).toBe('theirs\n');
  });
});

describe("TRIMATES.md's start command for each app", () => {
  const TEXT = ['# Trimates', '', 'Notes the person wrote.', '', '## Start commands', '', '```', 'apps/web: npm run dev', '.: npm start', 'apps/../etc: rm -rf /', 'apps/api: \u001b[31mevil', '```', '', '## Later', 'kept'].join('\n');

  it('reads one command per app folder, and nothing that is not a plain folder and one printable line', () => {
    expect(startCommandsIn(TEXT)).toEqual({ 'apps/web': 'npm run dev', '': 'npm start' });
    expect(startCommandsIn('# Trimates\n')).toEqual({});
  });

  it('saves the commands that worked beside those already there, changing no other line', () => {
    const after = withStartCommands(TEXT, { 'apps/api': 'npx wrangler dev --port 8787', 'apps/web': 'npm run dev -- --host' });
    expect(startCommandsIn(after)).toEqual({ 'apps/web': 'npm run dev -- --host', '': 'npm start', 'apps/api': 'npx wrangler dev --port 8787' });
    expect(after).toContain('Notes the person wrote.');
    expect(after).toContain('## Later\nkept');
    expect(startCommandsIn(withStartCommands(undefined, { '': 'npm start' }))).toEqual({ '': 'npm start' });
  });
});
