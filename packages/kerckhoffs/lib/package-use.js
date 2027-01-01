// What a project's own files show of who loads a package that its lockfile
// pins. Anything that is not understood counts as use: a name in a settings
// file, a lockfile that is not read, a text that is not parsed.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { decode } from './isolate.js';
import { tokenize, isName, isPunct } from './js.js';
import { isTest, isTool } from './aside.js';

const dirOf = (f) => (posix.dirname(f) === '.' ? '' : `${posix.dirname(f)}/`);
const CODE = /\.[cm]?[jt]sx?$/;
const TEXT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx|json[c5]?|ya?ml|toml|html?|sh|bash|mk)$|^(?:\.env.*|Dockerfile.*|Containerfile.*|Procfile|Makefile|[Jj]ustfile)$/;
const LOCK = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
const MAX = 2 * 1024 * 1024;
const LISTS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'peerDependenciesMeta', 'overrides', 'resolutions', 'keywords', 'name', 'description'];
const quoted = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// The packages that ask for each one in a lockfile, as name -> Set of names,
// or null for a format that is not read.
export function askers(file, text) {
  const out = new Map();
  const add = (name, by) => { if (!out.has(name)) out.set(name, new Set()); out.get(name).add(by); };
  const base = posix.basename(file);
  if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') {
    const lock = JSON.parse(text);
    for (const [key, v] of Object.entries(lock.packages ?? {})) {
      const i = key.lastIndexOf('node_modules/');
      if (i < 0) continue;
      for (const n of Object.keys({ ...v?.dependencies, ...v?.optionalDependencies, ...v?.peerDependencies })) add(n, key.slice(i + 'node_modules/'.length));
    }
    if (lock.packages) return out;
    const visit = (deps) => { for (const [by, v] of Object.entries(deps ?? {})) { for (const n of Object.keys(v?.requires ?? {})) add(n, by); visit(v?.dependencies); } };
    visit(lock.dependencies);
    return out;
  }
  const yarn = base === 'yarn.lock';
  if (!yarn && base !== 'pnpm-lock.yaml') return null;
  let by = [];
  let within = false;
  for (const line of text.split('\n')) {
    const indent = line.search(/\S/);
    if (indent < 0) continue;
    const said = line.trim();
    if (yarn ? indent === 0 : indent <= 2) {
      within = false;
      if (yarn) by = said.endsWith(':') && !/@workspace:/.test(said) ? said.slice(0, -1).split(/,\s*/).map((s) => s.replace(/^"|"$/g, '')).map((s) => s.slice(0, s.indexOf('@', 1))).filter(Boolean) : [];
      else { const m = indent === 2 && said.match(/^['"]?\/?((?:@[^/\s'"]+\/)?[^@/\s'"(]+)[@/]\d/); by = m ? [m[1]] : []; }
    } else if (indent === (yarn ? 2 : 4)) within = /^(?:dependencies|optionalDependencies|peerDependencies):/.test(said);
    else if (within) { const m = said.match(/^"?'?((?:@[^/\s'"]+\/)?[^\s'":@]+)['"]?:?\s/); if (m) for (const b of by) add(m[1], b); }
  }
  return out;
}

// The files under a folder that may name a package, each read once.
function textsOf(root, dir) {
  const out = [];
  for (const f of walk(join(root, dir), (n) => TEXT.test(n))) {
    const file = `${dir}${f}`;
    if (LOCK.test(file)) continue;
    try {
      if (statSync(join(root, file)).size > MAX) { out.push({ file, text: null }); continue; }
      out.push({ file, text: decode(readFileSync(join(root, file))) });
    } catch { out.push({ file, text: null }); }
  }
  return out;
}

const SCRIPT = /(?:^|\/)(?:scripts?|tools?|examples?|bench(?:marks?)?)\/|(?:^|[/.-])(?:seed|seeder|migrate|backfill|import|export|bench)\.[cm]?[jt]s$/i;
const ROUTED = /(?:^|\/)(?:pages|app|api|routes|functions|commands|plugins|middleware)\//;

// A script that is run by hand: by its name, and no other file names it.
function isLoose(file, texts) {
  if (!SCRIPT.test(file) || ROUTED.test(file)) return false;
  const stem = quoted(posix.basename(file).replace(/\.[cm]?[jt]s$/, ''));
  const names = new RegExp(`(?:^|[\\s'"\`/=:])${stem}(?:\\.[cm]?[jt]s)?(?=$|[\\s'"\`;&|,])`, 'm');
  return !texts.some((x) => x.file !== file && (x.text === null || /[/'"`]/.test(x.text) && names.test(x.text)));
}

// How one file names a package: 'types', 'comment', 'runs' or null, with the line.
function naming({ file, text }, name) {
  if (text === null) return { how: 'runs' };
  const bare = new RegExp(`(?<![\\w@/.-])${quoted(name)}(?![\\w.-])`);
  if (!bare.test(text)) return null;
  const line = text.slice(0, text.search(bare)).split('\n').length;
  if (posix.basename(file) === 'package.json') {
    try {
      const pkg = JSON.parse(text);
      for (const k of LISTS) delete pkg[k];
      return bare.test(JSON.stringify(pkg)) ? { how: 'runs', line } : null;
    } catch { return { how: 'runs', line }; }
  }
  if (!CODE.test(file)) return { how: 'runs', line };
  let tokens;
  try { tokens = tokenize(text, { jsx: /x$/.test(file) }); } catch { return { how: 'runs', line }; }
  let types = null;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    // A template may hold the name in a part of it.
    if (t.type !== 'str') { if (t.type !== 'name' && t.type !== 'punct' && t.type !== 'num' && bare.test(text.slice(t.start, t.end))) return { how: 'runs', line: t.line }; continue; }
    if (t.value !== name && !t.value.startsWith(`${name}/`)) continue;
    let a = k - 1;
    if (!isName(tokens[a], 'from')) return { how: 'runs', line: t.line };
    while (a >= 0 && !isName(tokens[a], ['import', 'export'])) a--;
    const next = tokens[a + 1];
    if (!(isName(next, 'type') && !isName(tokens[a + 2], 'from') && !isPunct(tokens[a + 2], ','))) return { how: 'runs', line: t.line };
    types ??= t.line;
  }
  if (types) return { how: 'types', line: types };
  const imported = text.match(new RegExp(`^[ \\t]*(?://|/?\\*).*(?:from|import|require\\()\\s*['"\`]${quoted(name)}['"\`/]`, 'm'));
  return imported ? { how: 'comment', line: text.slice(0, imported.index).split('\n').length } : null;
}

// Answers for the lockfile of one project.
export function usesOf(root, lockfile) {
  const dir = dirOf(lockfile);
  let texts;
  let by;
  const load = () => {
    texts ??= textsOf(root, dir);
    if (by === undefined) { try { by = askers(lockfile, decode(readFileSync(join(root, lockfile)))); } catch { by = null; } }
  };
  const manifests = () => texts.filter((x) => posix.basename(x.file) === 'package.json').map((x) => { try { return { file: x.file, pkg: JSON.parse(x.text) }; } catch { return { file: x.file, pkg: null }; } });
  const known = new Map();
  // Every way in which running code may come to load the package, or why none was seen.
  const look = (name) => {
    if (known.has(name)) return known.get(name);
    // A circle of packages that only ask for each other is loaded by nobody.
    known.set(name, { runs: false, seen: [] });
    const listed = manifests().filter(({ pkg }) => pkg === null || ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some((k) => pkg[k]?.[name]));
    const askedBy = [...(by?.get(name) ?? [])];
    const seen = [];
    let runs = by === null || !texts.some((x) => CODE.test(x.file)) || !listed.length && !askedBy.length || listed.some((m) => m.pkg === null);
    if (!runs && listed.length) {
      for (const x of texts) {
        const at = naming(x, name);
        if (!at) continue;
        const how = at.how !== 'runs' || !CODE.test(x.file) ? at.how : isTest(x.file) || isTool(x.file) ? 'test' : isLoose(x.file, texts) ? 'script' : 'runs';
        if (how === 'runs') { runs = true; break; }
        seen.push({ how, file: x.file, line: at.line });
      }
    }
    for (const a of askedBy) { if (runs) break; if (!a.startsWith('@types/') && look(a).runs) runs = true; }
    const got = { runs, seen, askedBy };
    known.set(name, got);
    return got;
  };
  return {
    texts: () => { load(); return texts; },
    askedBy: (name) => { load(); return by && [...(by.get(name) ?? [])]; },
    // Why no running code of the project was seen to load a package, or null.
    idle(name) {
      load();
      const { runs, seen, askedBy } = look(name);
      if (runs) return null;
      const at = (how) => seen.find((s) => s.how === how);
      const place = (s) => `${s.file}:${s.line}`;
      const by = askedBy.filter((a) => !a.startsWith('@types/'));
      const own = at('script') ? `only ${place(at('script'))} loads it, by its name a script that is run by hand, and no other file names that script`
        : at('test') ? `only tests and tools of the project load it (${place(at('test'))})`
          : at('types') ? `${place(at('types'))} imports only its types, which are gone when the code runs`
            : at('comment') ? `its import at ${place(at('comment'))} is commented out, and no other file that was read loads it`
              : 'no file of the project that was read loads it';
      return `${own}${by.length ? `; ${by.slice(0, 3).join(' and ')}, which ${by.length === 1 ? 'asks' : 'ask'} for it too, ${by.length === 1 ? 'is' : 'are'} loaded by no code that runs either` : ''}`;
    },
    // Why a page server that only development installs answers no visitor, or null.
    shippedWithout(name) {
      load();
      const listed = manifests().filter(({ pkg }) => pkg && ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => pkg[k]?.[name]));
      const app = listed.length === 1 ? listed[0] : null;
      if (!app || !app.pkg.devDependencies?.[name] || app.pkg.dependencies?.[name] || app.pkg.optionalDependencies?.[name]) return null;
      if (!{ ...app.pkg.dependencies, ...app.pkg.devDependencies }.electron || typeof app.pkg.main !== 'string') return null;
      if ([...(by?.get(name) ?? [name])].some((a) => look(a).runs && !app.pkg.devDependencies[a])) return null;
      return `${app.file} lists ${name} under devDependencies and starts a desktop app (${app.pkg.main.slice(0, 80)}), and what is packed for users leaves those out`;
    },
  };
}

const ASYMMETRIC = /\b(?:RS|ES|PS)(?:256|384|512)\b|\bEdDSA\b|BEGIN (?:[A-Z]+ )*(?:PRIVATE|PUBLIC) KEY|BEGIN CERTIFICATE|(?:public|private)_?-?key|jwks|\.pem\b|createPublicKey|createPrivateKey/i;

// For an advisory that only concerns asymmetric keys: why the project's use of
// tokens is no such, or null where anything in it speaks of one.
export function onlySharedKeys(uses, name) {
  // Another package may hold a pair of keys of its own.
  const by = uses.askedBy(name);
  if (!by || by.some((a) => !/(?:^|[/-])jwt(?:$|-)/.test(a) && !a.startsWith('@types/'))) return null;
  let first = null;
  for (const { file, text } of uses.texts()) {
    if (text === null) return null;
    if (!CODE.test(file) || isTest(file)) { if (ASYMMETRIC.test(text)) return null; continue; }
    if (ASYMMETRIC.test(text)) return null;
    const m = text.match(new RegExp(`(?:from|require\\()\\s*['"](?:${quoted(name)}|(?:@[\\w-]+/)?(?:[\\w-]+-)?jwt)['"]`));
    if (m && !/\.d\.[cm]?ts$/.test(file)) first ??= `${file}:${text.slice(0, m.index).split('\n').length}`;
  }
  return first && `it only concerns tokens signed with a pair of keys (RSA, DSA or EC), and no file that was read names such a key or algorithm; tokens are handled at ${first}`;
}
