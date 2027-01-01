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
const TYPES: Record<string, string> = { '/app.js': 'text/javascript', '/app.css': 'text/css', '/late.js': 'text/javascript' };
const PAGE = '<!doctype html><script src="/app.js"></script><link rel="stylesheet" href="/app.css">';

// One copy of the app, as the control finds it after the probe, and what it then says.
async function weigh(compresses: boolean, page = PAGE, have: Record<string, string> = { '/app.js': JS, '/app.css': CSS }) {
  const server = createServer((req, res) => {
    const body = req.url === '/' ? page : have[req.url!];
    if (body === undefined) return void res.writeHead(404).end();
    const zip = compresses && /gzip/.test(String(req.headers['accept-encoding'] ?? ''));
    res.writeHead(200, { 'content-type': TYPES[req.url!] ?? 'text/html', ...(zip ? { 'content-encoding': 'gzip' } : {}) }).end(zip ? gzipSync(body) : body);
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
    expect(sizesBetween(weighedIn(was), weighedIn(is))).toEqual({ files: 2, before: JS.length + CSS.length, after: gzipSync(JS).length + gzipSync(CSS).length });
    expect(readFileCounts(is)).toEqual({ checked: 2, before: 0, unchecked: 0 });
    expect(is).not.toMatch(/app\.(?:js|css)/);
  });

  it('gives no sizes where the page then loads other files, or one of them did not come', async () => {
    const was = weighedIn(await weigh(false));
    expect(sizesBetween(was, weighedIn(await weigh(true, PAGE.replace('/app.js', '/late.js'), { '/late.js': JS, '/app.css': CSS })))).toBeUndefined();
    expect(sizesBetween(was, weighedIn(await weigh(true, PAGE, { '/app.js': JS })))).toBeUndefined();
  });

  it('gives none for a page with no files, for a copy that was not asked, or for a part that does not read back', async () => {
    const none = weighedIn(await weigh(false, '<!doctype html><p>nothing</p>'));
    expect(none).toBeUndefined();
    expect(sizesBetween(none, none)).toBeUndefined();
    expect(weighedIn(undefined)).toBeUndefined();
    expect(weighedIn(JSON.stringify({ sizes: [{ file: '0123456789abcdef', bytes: 5, packed: false }, { file: '/app.js', bytes: 5, packed: false }] }))).toBeUndefined();
    expect(sizesOf({ files: 2, before: 5, after: -1 })).toBeUndefined();
  });

  it('is said with both numbers, and says so where nothing got smaller', () => {
    expect(sizesSaid({ files: 2, before: 680_123, after: 204_000 })).toBe(' Asked on the copy as a browser asks, the 2 scripts and styles its start page loads came to 680,123 bytes before the change and 204,000 after it.');
    expect(sizesSaid({ files: 1, before: 500, after: 500 })).toContain('500 after it, so it made them no smaller.');
    const checked: Checked = { routes: [], answers: [], read: 'erlang', sizes: { files: 1, before: 9, after: 5 } };
    expect(stillToCheck(checked)).toContain('9 bytes before the change and 5 after it');
  });

  it('leaves the ordinary answers as they were read before', async () => {
    const out = JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: {}, sizes: [] });
    expect(readBaselines(out)).toEqual({});
  });
});
