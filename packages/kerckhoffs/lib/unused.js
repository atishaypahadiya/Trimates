// Code that is there and answers nobody: a test, a smoke run or a benchmark.
// A path is a sign, so it only leaves a report to a person, and not even that
// where code of the app loads the file or a start script names it.

import { posix } from 'node:path';
import { isTest, served } from './aside.js';
import { loadsOf } from './loaded.js';

const TRIED = /(?:^|\/)(?:smoke|load-?tests?|[\w-]+-tests)\/|(?:^|[/._-])(?:smoke|bench(?:mark)?|e2e)[-_.][\w.-]*$|(?:^|\/)tests?[-_.][\w.-]+$/;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// A key or a package is as much out in a test as anywhere.
const ANYWHERE = /^(?:secret-in-(?:repo|history|bundle)|secret-public-prefix|google-api-key|live-key-in-tests|dockerfile-.*|(?:dependency|known-vuln|lockfile|missing)-.*)$/;

export function unused(root) {
  let known = null;
  const tried = (f) => isTest(f) || TRIED.test(served(f));
  // Named by what starts the app, and not by the script that runs the tests.
  const starts = (f) => known.packages.some((p) => Object.entries(p.scripts ?? {}).some(([k, v]) => /^(?:start|serve|dev|prod)/.test(k) && String(v).includes(posix.basename(f))) || typeof p.main === 'string' && posix.basename(p.main) === posix.basename(f));
  const why = (file) => {
    if (!CODE.test(file)) return null;
    known ??= loadsOf(root);
    const seen = new Set([file]);
    for (const f of seen) { if (!tried(f) || starts(f) || !known.importers.has(f)) return null; for (const g of known.importers.get(f)) seen.add(g); }
    return 'by its path it is a test, a smoke run or a benchmark, and nothing of the app was seen to load it';
  };
  // Where one of its places is code that serves, the whole of it stays.
  return (f) => {
    const files = [...new Set((f.where.locations ?? []).map((l) => l.file))];
    if (ANYWHERE.test(f.check) || !files.length) return null;
    const all = files.map(why);
    return all.every(Boolean) ? all[0] : null;
  };
}
