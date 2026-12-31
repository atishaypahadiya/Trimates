// A run with --no-motion clicks nothing on the page (docs/CONTRACT.md).
// The page is served here, and every click, change or submit on it is told to
// the server, as a page's own button would delete or send something. The
// ordinary run of the same page presses its button: the control, without which
// a page that tells of no click would show nothing. The run without clicks
// still judges what the fast tier leaves out, contrast and 200% text.
// Usage: node scripts/clicks-test.js. Exports run() for scripts/check.js.

import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Orders</title>
<style>body { font: 16px/1.5 system-ui; margin: 24px } .pale { color: #c8c8c8 } button { transition: opacity .2s; padding: 12px }</style></head>
<body><h1>Orders</h1><p class="pale">Every order of this week, newest first.</p>
<button type="button" id="delete">Delete all</button> <button type="button" aria-expanded="false">More</button>
<form><label>Name <input name="name"></label> <label><input type="checkbox"> Send now</label> <button>Send</button></form>
<a href="/away">Away</a> <div role="button" tabindex="0">Archive</div> <details><summary>Why</summary><p>Because.</p></details>
<script>for (const kind of ['click', 'change', 'submit', 'mousedown', 'keypress']) addEventListener(kind, (e) => navigator.sendBeacon('/did', kind + ' ' + (e.target.id || e.target.tagName)), true)</script>
</body></html>`;

export async function run() {
  const fails = [];
  const did = [];
  const server = createServer((req, res) => {
    if (req.url === '/did') { let text = ''; req.on('data', (d) => (text += d)); return req.on('end', () => { did.push(text); res.writeHead(204).end(); }); }
    if (req.url !== '/') did.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const out = mkdtempSync(join(tmpdir(), 'itten-clicks-'));
  // A browser asks for the icon by itself.
  const acts = () => did.splice(0).filter((x) => !x.endsWith('/favicon.ico'));
  const inspect = (name, flags) => new Promise((done) => {
    const child = spawn(process.execPath, [join(ROOT, 'inspector', 'inspect.js'), `http://127.0.0.1:${server.address().port}/`, '--no-engines', ...flags, '--out', join(out, name)], { stdio: 'ignore' });
    child.on('close', () => { try { done(JSON.parse(readFileSync(join(out, name, 'report.json'), 'utf8'))); } catch { done({ status: 'no report', findings: [] }); } });
  });
  try {
    const quiet = await inspect('quiet', ['--no-motion']);
    const told = acts();
    if (told.length) fails.push(`with --no-motion the page was told of: ${told.slice(0, 5).join(', ')}`);
    if (quiet.status !== 'complete') fails.push(`with --no-motion the run is ${quiet.status} (${quiet.reason})`);
    if (quiet.motion) fails.push('with --no-motion motion was recorded');
    if (!quiet.findings.some((f) => f.check === 'contrast')) fails.push('with --no-motion the pale text was not found');
    const left = (quiet.notJudged ?? []).join(' ');
    if (!/not run: engines, motion|not run: motion/.test(left) || /Motion is recorded|clicks are used/.test(left)) fails.push('the report does not say that motion was left out');
    await inspect('usual', []);
    if (!acts().some((x) => x.startsWith('click '))) fails.push('the control: an ordinary run told the page of no click, so this test shows nothing');
  } finally {
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'clicks-test.js', usage: 'node scripts/clicks-test.js' });
  const fails = await run();
  for (const f of fails) console.error(`FAIL  ${f}`);
  console.log(fails.length ? `clicks test: ${fails.length} failed` : 'clicks test: passed');
  process.exit(fails.length ? 1 : 0);
}
