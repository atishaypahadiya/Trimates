// Whether tests seem to be all that loads a file: every import that leads to it
// comes from a file that imports a test runner, all the way up. An import may be
// of another file of the same name, and a file may be loaded with none, so this
// is a reason to ask a person, and never one to say nothing.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { decode } from './isolate.js';
import { tokenize, isName, isPunct } from './js.js';
import { loadsOf, loadedElse } from './loaded.js';

const RUNNERS = /^(?:node:test|vitest|bun:test|@jest\/globals|@playwright\/test|mocha|ava|tap|uvu|supertest|@testing-library\/[\w-]+)$/;
const MENTIONS = /node:test|vitest|bun:test|@jest\/globals|@playwright\/test|mocha|ava|tap|uvu|supertest|@testing-library\//;
// Folders and names of what helps tests, which may stand under a folder whose files run by their place.
const HELPS = /(?:^|\/)(?:tests?|testing|[\w-]*testkit|__tests__|fakes?|mocks?|__mocks__|fixtures?|conformance|e2e)\/|(?:^|[/._-])(?:fakes?|mocks?|stubs?)\.[^/]+$/i;
const PLACED = /(?:^|\/)(?:route|page|layout|middleware|proxy|index|main|server|worker|handler|\+\w+)\.[^/]+$/;
const PAGES = /\.(?:vue|svelte|astro|html?)$/;

const tokensOf = (text) => { for (const jsx of [true, false]) try { return tokenize(text ?? '', { jsx }); } catch { /* read the other way, or not at all */ } return null; };
// The line on which a file really imports a test runner, by its tokens, or 0. A type is no import.
function runnerAt(text) {
  const tokens = MENTIONS.test(text ?? '') ? tokensOf(text) : null;
  if (!tokens) return 0;
  for (const [k, t] of tokens.entries()) {
    if (t.type !== 'str' || !RUNNERS.test(t.value)) continue;
    if (isPunct(tokens[k - 1], '(') && isName(tokens[k - 2], ['require', 'import']) && !isPunct(tokens[k - 3], '.') || isName(tokens[k - 1], 'import')) return t.line;
    if (!isName(tokens[k - 1], 'from')) continue;
    let h = k - 2;
    while (h >= 0 && !isName(tokens[h], ['import', 'export']) && !isPunct(tokens[h], ';')) h--;
    if (isName(tokens[h], 'import') && !(isName(tokens[h + 1], 'type') && !isName(tokens[h + 2], 'from'))) return t.line;
  }
  return 0;
}

// { file, line } of a test that loads it, or null where anything else may.
export function onlyTests(root) {
  let known = null;
  let pages = null;
  const runners = new Map();
  const runner = (f) => { if (!runners.has(f)) runners.set(f, runnerAt(known.texts.get(f))); return runners.get(f); };
  const stem = (f) => posix.basename(f).replace(/\.[cm]?[jt]sx?$/, '');
  // A comment that gives the path of a file does not load it.
  const words = new Map();
  const names = (g, name) => { if (!words.has(g)) words.set(g, tokensOf(known.texts.get(g))?.filter((t) => t.type === 'str') ?? null); const said = words.get(g); return !said || said.some((t) => stem(t.value) === name || posix.basename(posix.dirname(t.value)) === name || name === 'index'); };
  return (file) => {
    if (PLACED.test(file)) return null;
    known ??= loadsOf(root);
    if (!known.importers.has(file)) return null;
    pages ??= walk(root, (n) => PAGES.test(n)).map((n) => { try { return decode(readFileSync(join(root, n))); } catch { return null; } });
    let found = null;
    const seen = new Set([file]);
    for (const f of seen) {
      const by = (known.importers.get(f) ?? []).filter((g) => names(g, stem(f)));
      const at = runner(f);
      if (at) found ??= { file: f, line: at };
      else if (!by.length || !HELPS.test(f) && loadedElse(known, f) || pages.some((t) => t === null || t.includes(`/${stem(f)}`))) return null;
      for (const g of by) seen.add(g);
    }
    return found;
  };
}
export const MAY_BE_TEST = (t) => `${t.file}:${t.line} imports a test runner, and whether anything but tests loads this code was not followed`;
