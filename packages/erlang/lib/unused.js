// Code that is there and never serves a request: a smoke run or a benchmark
// that people start by hand (lib/tests.js knows the tests of a test runner),
// and a file that nothing starts or imports. Both are signs, so they only
// leave a report to a person, and not even that where code of the app loads
// the file or a start script names it. As in Kerckhoffs's lib/loaded.js.

import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { resolver } from './aliases.js';
import { namedIn, SETTINGS } from './named.js';
import { excluded } from './scope.js';
import { OUTPUT_DIRS } from './sources.js';
import { started } from './tests.js';

const TRIED = /(?:^|\/)(?:e2e|smoke|bench(?:marks?)?|load-?tests?)\/|(?:^|[/._-])(?:smoke|bench(?:mark)?|e2e)[-_.][\w.-]*$|(?:^|\/)tests?[-_.][\w.-]+$|[._-](?:smoke|bench(?:mark)?|e2e|tests?|test-d)\.[cm]?[jt]sx?$/;
// What a framework serves by where it stands: app/api/bench/route.ts.
const SERVED = /(?:^|\/)(?:app\/(?:.*\/)?(?:route|page|layout)\.|(?:pages|routes?|functions|server\/api)\/)/;
const SPEC = /(?:\bfrom|\bimport|\brequire(?:\.resolve)?)\s*\(?\s*['"`]([^'"`\n]+)['"`]/g;
// Frameworks load a file by where it stands, and people start some by hand.
const BY_PLACE = /(?:^|\/)(?:app|pages|api|functions|plugins|routes|composables|layouts|middleware)\/|(?:^|\/)(?:index|main|server|app|worker|handler|middleware|proxy|instrumentation|hooks[\w.]*|\+\w+)\.[^/]+$|\.(?:config|stories)\.[cm]?[jt]sx?$/;
const BY_HAND = /(?:^|\/)(?:scripts?|bin|tools?|cli|ops|examples?|migrations?|seeds?)\//;
const MANIFEST = /^(?:package\.json|(?:.*\.)?Dockerfile.*|Procfile|.*\.(?:ya?ml|toml|sh|vue|svelte|astro|html?|mdx?)|.*\.config\.[cm]?[jt]s|(?:GNU)?[Mm]akefile|serverless\.[cm]?[jt]s|(?:vercel|now|template|serverless|firebase|deno|cdk|wrangler|samconfig|project)\.jsonc?)$/;
const START = /^(?:Procfile|(?:.*\.)?Dockerfile.*)$/;
const FREE = /\b(?:import|require(?:\.resolve)?)\s*\(\s*(?!\s*(['"`])(?:(?!\1|\$\{)[^\n])*\1\s*[,)])/;
const WHOLE_FOLDER = /\breaddir(?:Sync)?\b|\bautoload\b|\bglob(?:Sync)?\b|import\.meta\.glob/i;
const LISTENS = /\b(?:listen|serve|createServer)\s*\(/;
const quoted = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stem = (f) => f.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');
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

// The texts that may name a file and are not read as source.
function namers(root, tests) {
  const out = [], packages = [], settings = [];
  let starts = false;
  const visit = (dir) => {
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { return; }
    const home = entries.some((e) => e.name === 'package.json');
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isSymbolicLink() || excluded(join(root, rel))) continue;
      if (e.isDirectory()) { if (!OUTPUT_DIRS.has(e.name)) visit(rel); continue; }
      if (home && e.isFile() && SETTINGS(e.name)) { try { settings.push(readFileSync(join(root, rel), 'utf8')); } catch { /* its names are not known */ } }
      if (MANIFEST.test(e.name) || tests.includes(rel)) {
        let text;
        try { text = readFileSync(join(root, rel), 'utf8'); } catch { continue; }
        out.push(text);
        if (e.name === 'package.json') { try { packages.push(JSON.parse(text)); } catch { /* it starts nothing */ } }
        starts ||= START.test(e.name) || e.name === 'package.json' && /"(?:start|serve|dev)[\w:-]*"\s*:/.test(text);
      }
    }
  };
  visit('');
  return { named: out, starts, packages, settings };
}

// Why no request waits for what is in a file, as a function of its path, or null.
export function unused(root, files, tests = []) {
  let known = null;
  const learn = () => {
    const tried = [...files.keys()].filter((f) => TRIED.test(f) && !SERVED.test(f));
    const starts = started(root, tried);
    return { tried: new Set(tried.filter((f) => !starts.has(f))), by: importersOf(files) };
  };
  let about = null;
  const dead = (file) => {
    about ??= { ...namers(root, tests), free: [...files.values()].some((t) => FREE.test(t)), folders: [...files.values()].filter((t) => WHOLE_FOLDER.test(t)) };
    about.loads ??= namedIn({ texts: files, settings: about.settings, packages: about.packages });
    // Where the project does not say how it starts, that nothing starts a file is not shown.
    if (about.free || !about.starts) return false;
    const seen = new Set([file]);
    for (const f of seen) {
      const text = files.get(f);
      const dir = posix.basename(posix.dirname(f));
      const name = new RegExp(`(?<![\\w-])${quoted(posix.basename(stem(f)))}(?![\\w-])`);
      if (BY_PLACE.test(f) || BY_HAND.test(f) || /^#!/.test(text) || /\bexport\s+default\b/.test(text)) return false;
      if (about.named.some((t) => name.test(t) || t.includes(`${dir}/*`)) || about.folders.some((t) => new RegExp(`['"\`/]${quoted(dir)}['"\`/]`).test(t))) return false;
      if (about.loads(f)) return false;
      const by = known.by.get(f);
      if (!by.size && !/\bexports?\b/.test(text) && !LISTENS.test(text)) return false;
      for (const g of by) seen.add(g);
    }
    // Files that only import each other show no end that is dead.
    return [...seen].some((f) => !known.by.get(f).size);
  };
  return (file) => {
    if (!files.has(file)) return null;
    known ??= learn();
    const seen = new Set([file]);
    let tried = true;
    for (const f of seen) { if (!known.tried.has(f)) { tried = false; break; } for (const g of known.by.get(f)) seen.add(g); }
    if (!tried) return dead(file) ? 'nothing in the project was seen to start or import the file it is in' : null;
    return 'by its path it is a test, a smoke run or a benchmark, and nothing of the app was seen to load it';
  };
}
