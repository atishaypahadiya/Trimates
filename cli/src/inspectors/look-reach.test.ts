import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ITTEN_LOOK } from './itten.js';
import { inspect } from './runner.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-reach-')));
const open: Server[] = [];
afterAll(() => {
  for (const s of open) s.close();
  rmSync(root, { recursive: true, force: true });
});
const serve = (on: RequestListener) =>
  new Promise<number>((ok) => {
    const s = createServer(on);
    open.push(s);
    s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port));
  });

// With the real browser, which not every machine has: npm run test:real.
describe.skipIf(process.env.TRIMATES_REAL_INSPECTORS !== '1')('the browser that looks at a copy in the VM', () => {
  it('reaches nothing on this Mac but the one port, whatever the page asks for', async () => {
    const reached: string[] = [];
    const asked: string[] = [];
    const other = await serve((req, res) => (reached.push(`${req.method} ${req.url}`), res.writeHead(200, { 'access-control-allow-origin': '*' }).end('mine')));
    const to = `http://127.0.0.1:${other}`;
    const port = await serve((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      if (req.url === '/away') return void res.writeHead(302, { location: `${to}/redirect` }).end();
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>A page</title><p>Words on a page</p><img src="${to}/image"><iframe src="${to}/frame"></iframe><link rel="stylesheet" href="http://localhost:${other}/style"><script>fetch('${to}/fetch').catch(() => {}); new WebSocket('ws://127.0.0.1:${other}/socket'); navigator.sendBeacon('${to}/beacon'); fetch('/sent', { method: 'POST' }).catch(() => {});</script>`);
    });
    const folder = join(root, 'app');
    mkdirSync(folder);
    writeFileSync(join(folder, 'site.css'), 'p { color: #111; }');
    const path = fileURLToPath(new URL('../../../packages/itten/inspector/look.js', import.meta.url));
    const r = await inspect({ adapter: ITTEN_LOOK, path, target: folder, url: `http://127.0.0.1:${port}/`, also: ['/', '/away'], files: ['site.css'], env: { PATH: process.env.PATH ?? '', HOME: homedir() }, home: homedir(), trimatesHome: join(root, 'home') }).done;
    expect(r.looks?.[0].seen.map((p) => p.page)).toContain('/');
    expect(asked).toContain('GET /away');
    expect(asked.filter((a) => !a.startsWith('GET '))).toEqual([]);
    expect(reached).toEqual([]);
  }, 180_000);
});
