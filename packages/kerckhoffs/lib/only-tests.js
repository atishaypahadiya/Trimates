// Whether a file runs under a test runner alone: it imports one, or every file
// that imports it does, all the way up. The imports say so, and no path does.

import { posix } from 'node:path';
import { loadsOf } from './loaded.js';

const RUNNER = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](?:node:test|vitest|bun:test|@jest\/globals|@playwright\/test|mocha|ava|tap|uvu|supertest|@testing-library\/[\w-]+)['"]/;
const line = (text, re) => text.slice(0, text.search(re)).split('\n').length;

// { file, line } of a test that loads it, or null.
export function onlyTests(root) {
  let known = null;
  return (file) => {
    known ??= loadsOf(root);
    const text = known.texts.get(file);
    if (typeof text === 'string' && RUNNER.test(text)) return { file, line: line(text, RUNNER) };
    if (known.unread || !known.importers.has(file)) return null;
    // An import of a path that is not known may be of any file, and says nothing of this one.
    const made = known.made.filter((loads) => !loads('\0'));
    let found = null;
    const seen = new Set([file]);
    for (const f of seen) {
      const t = known.texts.get(f);
      if (RUNNER.test(t)) { found ??= { file: f, line: line(t, RUNNER) }; continue; }
      const by = known.importers.get(f);
      if (!by?.length || made.some((loads) => loads(f))) return null;
      const name = posix.basename(f).replace(/\.[cm]?[jt]sx?$/, '');
      if (known.manifests.some((m) => m === null || new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[cm]?[jt]s`).test(m))) return null;
      for (const g of by) seen.add(g);
    }
    return found;
  };
}
export const UNDER_TEST = 'only tests load the file it is in';
