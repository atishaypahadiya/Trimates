import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { type Checked, readBaselines, readFileCounts, stillToCheck } from './control.js';
import { sizesBetween, sizesOf, sizesSaid, weighedIn } from './sizes.js';

const CONTROL = new URL('../../vmrun/guest/control.mjs', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'trimates-sizes-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const JS = 'console.log("the same words again");\n'.repeat(2000);
const CSS = '.card { color: red }\n'.repeat(1000);
const typeOf = (path: string) => (path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
const PAGE = '<!doctype html><script src="/app.js"></script><link rel="stylesheet" href="/app.css">';

// One copy of the app, as the control finds it after the probe, and what it then says.
async function weigh(compresses: boolean, page = PAGE, have: Record<string, string> = { '/app.js': JS, '/app.css': CSS }, breaks?: string) {
  const server = createServer((req, res) => {
    const body = req.url === '/' ? page : have[req.url!];
    if (body === undefined) return void res.writeHead(404).end();
    if (req.url === breaks) return void res.writeHead(200, { 'content-type': 'text/javascript', 'content-length': '999999' }).write(body, () => res.destroy());
    const zip = compresses && /gzip/.test(String(req.headers['accept-encoding'] ?? ''));
    res.writeHead(200, { 'content-type': typeOf(req.url!), ...(zip ? { 'content-encoding': 'gzip' } : {}) }).end(zip ? gzipSync(body) : body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const [recipe, out] = [join(dir, 'recipe.json'), join(dir, 'control.json')];
  writeFileSync(recipe, JSON.stringify({ port: (server.address() as AddressInfo).port, control: { mode: 'compare', salt: 'test-salt', requests: [], sizes: true } }));
  writeFileSync(out, JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: {}, files: { checked: 2, before: 0, unchecked: 0 } }));
  try {
    await promisify(execFile)(process.execPath, [CONTROL, 'sizes', recipe, out]);
  } finally {
    server.close();
  }
  return readFileSync(out, 'utf8');
}

describe('the sizes before a change that compresses, and after it', () => {
  it('asks as a browser asks, and keeps what the control had written', async () => {
    const [was, is] = [await weigh(false), await weigh(true)];
    expect(sizesBetween(weighedIn(was), weighedIn(is))).toEqual({ files: 2, before: JS.length + CSS.length, after: gzipSync(JS).length + gzipSync(CSS).length, packed: 2, newly: 2 });
    expect(readFileCounts(is)).toEqual({ checked: 2, before: 0, unchecked: 0 });
    expect(is).not.toMatch(/app\.(?:js|css)/);
  });

  it('gives no sizes where the page then loads other files, or one of them did not come', async () => {
    const was = weighedIn(await weigh(false));
    expect(sizesBetween(was, weighedIn(await weigh(true, PAGE.replace('/app.js', '/late.js'), { '/late.js': JS, '/app.css': CSS })))).toBeUndefined();
    expect(sizesBetween(was, weighedIn(await weigh(true, PAGE, { '/app.js': JS })))).toBeUndefined();
  });

  it('gives none where the same file did not come in either copy, came in part, or could not be asked for', async () => {
    const both = async (page: string, have: Record<string, string>, breaks?: string) => [await weigh(false, page, have, breaks), await weigh(true, page, have, breaks)].map(weighedIn);
    expect(await both(PAGE, { '/app.js': JS })).toEqual([undefined, undefined]);
    expect(await both(PAGE, { '/app.js': JS, '/app.css': CSS }, '/app.js')).toEqual([undefined, undefined]);
    expect(await both(`${PAGE}<script src="/a(b).js"></script>`, { '/app.js': JS, '/app.css': CSS, '/a(b).js': JS })).toEqual([undefined, undefined]);
  });

  it('weighs every file of a page with many, and none of a page with more than it can', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `/f${i}.js`);
    const of = async (n: number) => weighedIn(await weigh(true, many(n).map((f) => `<script src="${f}"></script>`).join(''), Object.fromEntries(many(n).map((f) => [f, JS]))));
    expect(await of(40)).toHaveLength(40);
    expect(await of(101)).toBeUndefined();
  });

  it('gives none for a page with no files, for a copy that was not asked, or for a part that does not read back', async () => {
    const none = weighedIn(await weigh(false, '<!doctype html><p>nothing</p>'));
    expect(none).toBeUndefined();
    expect(sizesBetween(none, none)).toBeUndefined();
    expect(weighedIn(undefined)).toBeUndefined();
    expect(weighedIn(JSON.stringify({ sizes: [{ file: '0123456789abcdef', bytes: 5, packed: false }, { file: '/app.js', bytes: 5, packed: false }] }))).toBeUndefined();
    expect(sizesOf({ files: 2, before: 5, after: 4, packed: 1, newly: 2 })).toBeUndefined();
  });

  it('is said with both numbers only where a file came compressed that did not before', () => {
    expect(sizesSaid({ files: 2, before: 680_123, after: 204_000, packed: 2, newly: 1 })).toBe(' Asked on the copy as a browser asks, the 2 scripts and styles its start page loads came to 680,123 bytes before the change and 204,000 after it.');
    expect(sizesSaid({ files: 2, before: 680_123, after: 204_000, packed: 2, newly: 2, others: true })).toContain('680,123 bytes before the fixes and 204,000 after them.');
    expect(sizesSaid({ files: 2, before: 900, after: 400, packed: 0, newly: 0 })).toBe(' Asked on the copy as a browser asks, the 2 scripts and styles its start page loads still came uncompressed.');
    expect(sizesSaid({ files: 2, before: 900, after: 400, packed: 1, newly: 0 })).toBe(' Asked on the copy as a browser asks, of the 2 scripts and styles its start page loads none came compressed that did not before.');
    const checked: Checked = { routes: [], answers: [], read: 'erlang', sizes: { files: 1, before: 9, after: 5, packed: 1, newly: 1 } };
    expect(stillToCheck(checked)).toContain('9 bytes before the change and 5 after it');
  });

  it('leaves the ordinary answers as they were read before', async () => {
    const out = JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: {}, sizes: [] });
    expect(readBaselines(out)).toEqual({});
  });
});
