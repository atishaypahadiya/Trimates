// Which source files are the project's own tests. No user's request reaches
// them, so nothing in them slows down or costs under load. The report names
// how many were left out (lib/erlang.js), and three things say so:
//
//   - a name a test runner looks for (cart.test.ts), or a __tests__ directory
//   - an import of a test runner, or its describe() and it() at the top level
//   - a directory of tests that no file of the app imports from: the helpers
//     and stand-in servers beside the tests
//
// A directory called tests is no proof alone: a school's app may keep its
// exams there. So one inside a folder of routes or modules, or that a start
// script names, is read as the app.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const NAMED = /(?:^|\/)(?:__tests__|__mocks__)\/|\.(?:test|spec|e2e|e2e-spec|cy|bench)\.[cm]?[jt]sx?$/;
const FOLDER = /^(?:tests?|e2e|specs?|cypress|playwright)$/;
const ROUTED = /^(?:app|pages|routes?|routers?|api|controllers?|modules|features|screens|views|components)$/;
const RUNNER = /^\s*(?:import\b[^;]*?\bfrom\s*|import\s*|(?:const|let|var)\b[^;=]*=\s*require\(\s*)['"](?:vitest|node:test|bun:test|mocha|ava|tap|tape|uvu|supertest|@jest\/globals|@playwright\/test|cypress|@testing-library\/[\w-]+)['"]/m;
const SUITE = /^(?:test\.)?describe(?:\.\w+)?\(\s*['"`]/m;
const CASE = /^\s+(?:it|test)(?:\.\w+)?\(\s*['"`]/m;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"\n]+)['"]/g;

const inFolder = (rel) => {
  const dirs = rel.split('/').slice(0, -1);
  const at = dirs.findIndex((d) => FOLDER.test(d));
  return at >= 0 && !dirs.slice(0, at).some((d) => ROUTED.test(d));
};

function imported(rel, text, files) {
  const out = [];
  for (const [, spec] of text.matchAll(SPECIFIER)) {
    const from = spec.startsWith('.') ? [posix.join(posix.dirname(rel), spec)] : /^[@~]\//.test(spec) ? [spec.slice(2), `src/${spec.slice(2)}`] : [];
    for (const f of from) {
      const bare = f.replace(/\.[cm]?jsx?$/, '');
      const hit = [f, ...['ts', 'tsx', 'js', 'jsx', 'mjs', 'mts', 'cjs', 'cts'].flatMap((x) => [`${bare}.${x}`, `${f}/index.${x}`])].find((p) => files.has(p));
      if (hit) { out.push(hit); break; }
    }
  }
  return out;
}

// The files a package.json starts: its main, and what its scripts run, less
// the scripts that run the tests.
export function started(root, rels) {
  const out = new Set();
  const seen = new Set();
  for (const rel of rels) {
    for (let d = dirname(rel); !seen.has(d); d = dirname(d)) {
      seen.add(d);
      const at = join(root, d, 'package.json');
      if (existsSync(at)) {
        try {
          const p = JSON.parse(readFileSync(at, 'utf8'));
          const runs = Object.entries(p.scripts ?? {}).filter(([k]) => /^(?:start|serve|dev|prod)/.test(k)).map(([, v]) => v);
          for (const s of [p.main, ...runs]) for (const w of String(s ?? '').split(/[\s"']+/)) out.add(posix.normalize(posix.join(d, w)));
        } catch { /* no package.json that can be read names a start */ }
      }
      if (d === '.') break;
    }
  }
  return out;
}

export function testFiles(root, files) {
  const tests = new Set();
  const maybe = new Set();
  for (const [rel, text] of files) {
    if (NAMED.test(rel) || RUNNER.test(text) || SUITE.test(text) && CASE.test(text)) tests.add(rel);
    else if (inFolder(rel)) maybe.add(rel);
  }
  if (maybe.size) {
    const starts = started(root, maybe);
    const queue = [...files.keys()].filter((f) => !tests.has(f) && !maybe.has(f)).concat([...maybe].filter((f) => starts.has(f)));
    for (const f of queue) maybe.delete(f);
    while (queue.length) { const f = queue.pop(); for (const g of imported(f, files.get(f), files)) if (maybe.delete(g)) queue.push(g); }
    for (const f of maybe) tests.add(f);
  }
  return tests;
}
