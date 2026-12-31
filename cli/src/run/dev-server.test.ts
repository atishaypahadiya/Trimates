import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { devCommand, hasPage, type Lsof, pageFor, serversIn } from './dev-server.js';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-dev-server-')));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const signal = new AbortController().signal;
// What lsof says: the ports each process listens on, and the folder it runs in.
const says = (procs: { at: string[]; cwd: string }[]): Lsof => async (args) => procs.map((p, i) => `p${i + 1}\nf3\n${(args.includes('cwd') ? [p.cwd] : p.at).map((n) => `n${n}\n`).join('')}`).join('');
const project = (files: Record<string, string>) => ({ files: Object.keys(files), read: (f: string) => files[f] });
const scripts = (s: Record<string, string>) => JSON.stringify({ scripts: s });
const WEB = project({ 'package.json': '{}', 'src/App.tsx': '' });

describe('the page of a project', () => {
  it('is the one server running from its folder, on this computer', async () => {
    const near = says([{ at: ['*:5173', '127.0.0.1:9229'], cwd: dir }, { at: ['*:3000'], cwd: `${dir}-other` }, { at: ['*:8000'], cwd: '/' }]);
    expect(await pageFor(dir, WEB, signal, near)).toEqual({ url: 'http://localhost:5173/' });
    expect(await pageFor(dir, WEB, signal, says([{ at: ['192.168.1.4:5173'], cwd: dir }]))).toEqual({ cannot: expect.stringMatching(/no server of this project is running\. Start your dev server, then type \/run again$/) });
  });

  it('is the server of the part that has a page, and asked for when two have', async () => {
    const both = says([{ at: ['[::1]:5173'], cwd: join(dir, 'web') }, { at: ['*:4000'], cwd: join(dir, 'api') }]);
    expect(await pageFor(dir, project({ 'web/index.html': '', 'api/server.js': '' }), signal, both)).toEqual({ url: 'http://localhost:5173/' });
    expect(await pageFor(dir, project({ 'web/index.html': '', 'api/views/home.ejs': '' }), signal, both)).toEqual({ cannot: 'its page was not looked at, since 2 servers of this project are running (http://localhost:4000/, http://localhost:5173/). Type /run http://localhost:4000/, or whichever shows the page' });
  });

  it('is none in a project that shows nothing in a browser, and no server is looked for', async () => {
    const never: Lsof = async () => { throw new Error('asked'); };
    expect(await pageFor(dir, project({ 'server.js': '', 'docs/index.html': '', 'test/page.html': '', 'src/a.test.tsx': '' }), signal, never)).toEqual({ nothing: 'this project has no page to look at' });
    expect(hasPage(['public/index.html'])).toBe(true);
  });

  it('comes with the command that serves it, as the project names it', async () => {
    expect(await pageFor(dir, project({ 'package.json': scripts({ start: 'node .', dev: 'vite' }), 'index.html': '', 'pnpm-lock.yaml': '' }), signal, async () => '')).toEqual({ cannot: 'its page was not looked at, since no server of this project is running. Start it with pnpm run dev, then type /run again' });
    expect(devCommand(project({ 'package.json': scripts({ test: 'x' }), 'api/package.json': scripts({ dev: 'tsx .' }), 'api/a.ts': '', 'web/package.json': scripts({ dev: 'vite' }), 'web/index.html': '' }))).toBe('npm run dev in web');
    expect(devCommand(project({ 'index.html': '' }))).toBeUndefined();
    expect(devCommand(project({ 'package.json': '{', 'index.html': '' }))).toBeUndefined();
  });

  it.skipIf(process.platform !== 'darwin')('is found as macOS itself says it', { timeout: 20_000 }, async () => {
    const at = join(dir, 'real', 'web');
    mkdirSync(at, { recursive: true });
    const child = spawn(process.execPath, ['-e', "const s = require('net').createServer().listen(0, '127.0.0.1', () => console.log(s.address().port))"], { cwd: at, stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      const port = Number(await new Promise((done) => child.stdout.once('data', (d) => done(String(d)))));
      expect(await serversIn(join(dir, 'real'), signal)).toEqual([{ port, dir: 'web' }]);
      expect(await serversIn(join(dir, 'other'), signal)).toEqual([]);
    } finally {
      child.kill();
    }
  });
});
