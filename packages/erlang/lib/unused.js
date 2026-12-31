// Code that is there and never serves a request: a smoke run or a benchmark
// that people start by hand (lib/tests.js knows the tests of a test runner).
// A path is a sign, so it only leaves a report to a person, and not even that
// where code of the app loads the file or a start script names it.

import { posix } from 'node:path';
import { resolver } from './aliases.js';
import { started } from './tests.js';

const TRIED = /(?:^|\/)(?:e2e|smoke|bench(?:marks?)?|load-?tests?)\/|(?:^|[/._-])(?:smoke|bench(?:mark)?|e2e)[-_.][\w.-]*$|(?:^|\/)tests?[-_.][\w.-]+$|[._-](?:smoke|bench(?:mark)?|e2e|tests?|test-d)\.[cm]?[jt]sx?$/;
// What a framework serves by where it stands: app/api/bench/route.ts.
const SERVED = /(?:^|\/)(?:app\/(?:.*\/)?(?:route|page|layout)\.|(?:pages|routes?|functions|server\/api)\/)/;
const SPEC = /(?:\bfrom|\bimport|\brequire(?:\.resolve)?)\s*\(?\s*['"`]([^'"`\n]+)['"`]/g;
const ENDS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];

// Who imports each file: Map(file -> files).
export function importersOf(files) {
  const own = resolver(files);
  const by = new Map([...files.keys()].map((f) => [f, new Set()]));
  const fileAt = (p) => { const bare = p.replace(/\.[cm]?jsx?$/, ''); return [p, ...ENDS.flatMap((x) => [bare + x, `${p}/index${x}`])].find((f) => files.has(f)) ?? null; };
  for (const [f, text] of files) for (const [, spec] of text.matchAll(SPEC)) {
    const at = own(spec, f) ?? (spec.startsWith('.') ? fileAt(posix.join(posix.dirname(f), spec)) : /^[@~]\//.test(spec) ? fileAt(spec.slice(2)) ?? fileAt(`src/${spec.slice(2)}`) : null);
    if (at && at !== f) by.get(at).add(f);
  }
  return by;
}

// Why no request waits for what is in a file, as a function of its path, or null.
export function unused(root, files) {
  let known = null;
  const learn = () => {
    const tried = [...files.keys()].filter((f) => TRIED.test(f) && !SERVED.test(f));
    const starts = started(root, tried);
    return { tried: new Set(tried.filter((f) => !starts.has(f))), by: importersOf(files) };
  };
  return (file) => {
    if (!files.has(file)) return null;
    known ??= learn();
    const seen = new Set([file]);
    for (const f of seen) { if (!known.tried.has(f)) return null; for (const g of known.by.get(f)) seen.add(g); }
    return 'by its path it is a test, a smoke run or a benchmark, and nothing of the app was seen to load it';
  };
}
