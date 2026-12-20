// Runs the fenced blocks a page marks to run, and no others. A block runs only
// when the line before its opening fence is a marker:
//
//   <!-- run: cwd=<dir> expect=<exit code> stdout="<regex>" -->
//
//   cwd     the directory to run in, from the repository root (default: the root)
//   expect  the exit status the block must end with (default 0)
//   stdout  a regular expression the block's standard output must match
//
// Every unmarked block is display-only: a command that needs the network, or
// a placeholder path, is shown and never run. In a marked block that shows a
// session, the lines starting with "$ " are the commands and the rest is the
// output shown to the reader; a marked block with no such line is run whole.
// A marker with no block after it, or with a word it does not know, fails.
//
// Usage: node scripts/docs/blocks.js <page> ...   exit 0 when every marked block ends as it says;
//        64 when a page is missing or cannot be read, with one line naming it

import { readFileSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pages = process.argv.slice(2);
if (!pages.length) { console.log('blocks: no page given'); process.exit(64); }

const MARKER = /^<!--\s*run:(.*?)-->\s*$/;
const WORD = /(\w+)=(?:"((?:[^"\\]|\\.)*)"|(\S+))/g;
let failed = 0;
let ran = 0;
let shown = 0;
const fail = (at, why) => { failed++; console.log(`FAIL  ${at}: ${why}`); };

for (const page of pages) {
  let source;
  try { source = readFileSync(resolve(ROOT, page), 'utf8'); } catch (e) {
    console.error(`blocks: ${page} ${e.code === 'ENOENT' ? 'does not exist' : e.code === 'EISDIR' ? 'is a directory, not a page' : e.code === 'EACCES' ? 'cannot be read (permission denied)' : `cannot be read (${e.code ?? e.message})`}`);
    process.exit(64);
  }
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i].match(MARKER);
    const open = lines[i].match(/^ *(`{3,})/);
    if (!marker && !open) continue;
    const at = `${page}:${i + 1}`;
    if (open) {
      const end = lines.findIndex((l, j) => j > i && l.trim() === open[1]);
      if (end < 0) { fail(at, 'a fence that is never closed'); break; }
      shown++;
      i = end;
      continue;
    }
    const fence = (lines[i + 1] ?? '').match(/^ *(`{3,})/);
    if (!fence) { fail(at, 'a run marker with no fenced block on the next line'); continue; }
    const end = lines.findIndex((l, j) => j > i + 1 && l.trim() === fence[1]);
    if (end < 0) { fail(at, 'a fence that is never closed'); break; }
    const attrs = {};
    for (const m of marker[1].matchAll(WORD)) attrs[m[1]] = m[2] ?? m[3];
    const unknown = Object.keys(attrs).filter((k) => !['cwd', 'expect', 'stdout'].includes(k));
    const body = lines.slice(i + 2, end);
    i = end;
    if (unknown.length) { fail(at, `the marker has a word it does not know: ${unknown.join(', ')}`); continue; }
    const expect = attrs.expect === undefined ? 0 : Number(attrs.expect);
    if (!Number.isInteger(expect)) { fail(at, 'expect= must be a whole number'); continue; }
    const cwd = resolve(ROOT, attrs.cwd ?? '.');
    const inside = relative(ROOT, cwd);
    if (inside.startsWith('..') || isAbsolute(inside)) { fail(at, `cwd=${attrs.cwd} is outside the repository`); continue; }
    let pattern = null;
    if (attrs.stdout !== undefined) {
      try { pattern = new RegExp(attrs.stdout); } catch (e) { fail(at, `stdout= is not a regular expression: ${e.message}`); continue; }
    }
    const session = body.filter((l) => l.startsWith('$ ')).map((l) => l.slice(2));
    const script = (session.length ? session : body).join('\n');
    if (!script.trim()) { fail(at, 'the marked block is empty'); continue; }
    const r = spawnSync('bash', ['-c', script], { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });
    ran++;
    const why = [];
    if (r.status !== expect) why.push(`ended with ${r.status}, not ${expect}`);
    if (pattern && !pattern.test(r.stdout ?? '')) why.push(`its output does not match ${attrs.stdout}`);
    if (why.length) {
      fail(at, why.join('; '));
      console.log(((r.stdout ?? '') + (r.stderr ?? '')).split('\n').slice(-12).join('\n'));
    } else {
      console.log(`PASS  ${at}: ended with ${expect}${pattern ? ', output as stated' : ''}`);
    }
  }
}
if (failed) { console.log(`blocks: ${failed} failure(s)`); process.exit(1); }
console.log(`blocks: ${ran} marked block(s) ran as their page says; ${shown} unmarked block(s) are display-only`);
