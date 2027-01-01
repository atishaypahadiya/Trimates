// Whether a file runs under a test runner alone: every file that imports it, all
// the way up, imports one. The imports say so, and no path does. A file that may
// be started or loaded another way is never taken for one.

import { posix } from 'node:path';
import { tokenize, isName, isPunct } from './js.js';
import { loadsOf, loadedElse } from './loaded.js';

const RUNNERS = /^(?:node:test|vitest|bun:test|@jest\/globals|@playwright\/test|mocha|ava|tap|uvu|supertest|@testing-library\/[\w-]+)$/;
const MENTIONS = /node:test|vitest|bun:test|@jest\/globals|@playwright\/test|mocha|ava|tap|uvu|supertest|@testing-library\//;
// Names of files and folders that tests are helped by. They ask a person, and prove nothing.
const HELPS = /(?:^|\/)(?:tests?|testing|[\w-]*testkit|__tests__|fakes?|mocks?|__mocks__|fixtures?|conformance|e2e)\/|(?:^|[/._-])(?:fakes?|mocks?|stubs?)\.[^/]+$/i;
const PLACED = /(?:^|\/)(?:route|page|layout|middleware|proxy|index|main|server|worker|handler|\+\w+)\.[^/]+$/;

// What a file really imports: [{ from, line }], from its tokens, without what is only a type.
function imports(tokens) {
  const out = [];
  for (const [k, t] of tokens.entries()) {
    if (t.type !== 'str') continue;
    const called = isPunct(tokens[k - 1], '(') && isName(tokens[k - 2], ['require', 'import']) && !isPunct(tokens[k - 3], '.');
    if (!called && !isName(tokens[k - 1], ['from', 'import'])) continue;
    if (isName(tokens[k - 1], 'from')) {
      let h = k - 2;
      while (h >= 0 && !isName(tokens[h], ['import', 'export']) && !isPunct(tokens[h], ';')) h--;
      if (h < 0 || isPunct(tokens[h], ';') || isName(tokens[h + 1], 'type') && !isName(tokens[h + 2], 'from')) continue;
    }
    out.push({ from: t.value, line: t.line });
  }
  return out;
}

// { file, line, sure } of a test that loads it, or null. Not sure: only a name
// or an import that was not resolved says so, which is for a person to look at.
export function onlyTests(root) {
  let known = null;
  const read = new Map();
  const of = (f) => {
    if (!read.has(f)) { let list = null; try { list = imports(tokenize(known.texts.get(f) ?? '', { jsx: /x$/.test(f) })); } catch { /* not read: no proof */ } read.set(f, list); }
    return read.get(f);
  };
  const runs = (f) => (MENTIONS.test(known.texts.get(f) ?? '') ? of(f)?.find((i) => RUNNERS.test(i.from)) : null);
  const stem = (f) => f.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');
  const really = (g, f) => of(g)?.some((i) => i.from.startsWith('.') && stem(posix.join(posix.dirname(g), i.from)) === stem(f));
  return (file) => {
    known ??= loadsOf(root);
    if (!known.importers.has(file)) return null;
    let found = null;
    let sure = !known.unread;
    const seen = new Set([file]);
    for (const f of seen) {
      const by = known.importers.get(f) ?? [];
      const runner = runs(f);
      if (runner) {
        found ??= { file: f, line: runner.line };
        if (f === file && loadedElse(known, f)) sure = false;
      }
      else if (!by.length) { if (!runs(file)) return null; sure = false; } else if (loadedElse(known, f) || !by.some((g) => really(g, f))) sure = false;
      for (const g of by) seen.add(g);
    }
    if (!found) return null;
    if (sure) return { ...found, sure };
    return (HELPS.test(file) || runs(file)) && !PLACED.test(file) ? { ...found, sure } : null;
  };
}
export const UNDER_TEST = 'only tests load the file it is in';
export const MAY_BE_TEST = (t) => `${t.file}:${t.line} imports a test runner, and whether anything but tests loads the file it is in was not followed`;
