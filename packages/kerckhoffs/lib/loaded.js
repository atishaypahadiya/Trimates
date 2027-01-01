// Whether anything that was read loads a file: a guess good enough to ask a
// person, never to drop a finding. A framework may load a file by where it
// stands, and code may load a directory at run time, so both count as loading,
// and so does a path made at run time that is not known.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { jsFiles } from './routes.js';
import { decode } from './isolate.js';
import { namedIn, SETTINGS } from './named.js';

const IMPORT = /(?:\bfrom|\bimport|\brequire(?:\.resolve)?)\s*\(?\s*['"`]([^'"`\n]+)['"`]/g;
const STARTS = /\b(?:listen|serve|createServer)\s*\(|\bexport\s+default\b/;
const BY_PLACE = /(?:^|\/)(?:app|pages|api|functions|plugins)\/|(?:^|\/)(?:index|main|server|app|worker|handler|middleware|proxy|hooks[\w.]*|\+\w+)\.[^/]+$/;
const LOADS_DIRECTORY = /\breaddir(?:Sync)?\b|\bautoload\b|\bglob(?:Sync)?\b|import\.meta\.glob/i;
const MANIFEST = /^(?:package\.json|(?:.*\.)?Dockerfile.*|Procfile|.*\.(?:ya?ml|toml)|.*\.config\.[cm]?[jt]s|.*\.sh|(?:GNU)?[Mm]akefile|serverless\.[cm]?[jt]s|(?:vercel|now|template|serverless|firebase|deno|cdk|wrangler|samconfig|project)\.jsonc?)$/;
const stem = (f) => f.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');

const CALL = /\b(?:import|require(?:\.resolve)?)\s*\(\s*/g;
const quoted = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Tests of a file, one for each path this text makes at run time. Only a
// string or template that opens with a directory says where it leads; any
// other argument may lead anywhere.
function madeAtRunTime(file, text) {
  const out = [];
  for (const m of text.matchAll(CALL)) {
    const rest = text.slice(m.index + m[0].length);
    if (/^(['"`])(?:(?!\1|\$\{)[^\n])*\1\s*[,)]/.test(rest)) continue;
    const start = /^(?:`([^`$\n]*)\$\{|(['"])((?:(?!\2)[^\n])*)\2\s*\+)/.exec(rest);
    const path = start?.[1] ?? start?.[3] ?? '';
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    if (!/[^./@~#][^/]*\//.test(dir)) return [() => true];
    const relative = dir.startsWith('.');
    const to = relative ? posix.join(posix.dirname(file), dir) : dir.replace(/^(?:[@~#]?\/)+/, '');
    out.push((g) => (relative ? g.startsWith(to) : `/${g}`.includes(`/${to}`)));
  }
  return out;
}

// Who loads what: every file's text and importers, the paths made at run time,
// the texts that load whole directories, and the texts that start programs.
export function loadsOf(root) {
  const text = (f) => { try { return decode(readFileSync(join(root, f))); } catch { return null; } };
  const files = jsFiles(root);
  const texts = new Map(files.map((f) => [f, text(f)]));
  const importers = new Map(files.map((f) => [f, []]));
  const byName = new Map();
  for (const f of files) { const n = posix.basename(stem(f)); byName.set(n, [...(byName.get(n) ?? []), f]); }
  for (const [f, t] of texts) for (const m of (t ?? '').matchAll(IMPORT)) {
    const relative = m[1].startsWith('.');
    const to = stem(relative ? posix.join(posix.dirname(f), m[1]) : m[1]);
    // An alias is not resolved: any file of that name counts.
    for (const g of byName.get(posix.basename(to)) ?? []) if (g !== f && (!relative || stem(g) === to)) importers.get(g).push(f);
  }
  const homes = walk(root, (n) => n === 'package.json');
  const packages = homes.flatMap((f) => { try { return [JSON.parse(text(f))]; } catch { return []; } });
  const beside = new Set(homes.map((f) => posix.dirname(f)));
  const settings = walk(root, SETTINGS).filter((f) => beside.has(posix.dirname(f))).map(text);
  return { texts, importers, packages, named: namedIn({ texts, settings, packages }), made: [...texts].flatMap(([f, t]) => (t ? madeAtRunTime(f, t) : [])), loaders: [...texts.values()].filter((t) => t && LOADS_DIRECTORY.test(t)), manifests: walk(root, (n) => MANIFEST.test(n)).map(text), unread: [...texts.values()].includes(null) };
}

// What may name a file and is no program: a page with a script of its own, and
// what tells people how to start things.
const NAMES = /\.(?:vue|svelte|astro|html?|mdx?)$/;

// Whether a file may be loaded or started with nothing that imports it: by its
// place, by itself, by a name in a string or a manifest, or with its folder.
export function loadedElse(known, f, { servers = false } = {}) {
  const dir = quoted(posix.basename(posix.dirname(f)));
  const named = quoted(posix.basename(stem(f)));
  return BY_PLACE.test(f) || (servers ? /\bexport\s+default\b/ : STARTS).test(known.texts.get(f)) || known.made.some((loads) => loads(f)) || known.named(f)
    || known.manifests.some((t) => t === null || new RegExp(`(?<![\\w-])${named}(?![\\w-])`).test(t))
    || known.loaders.some((t) => new RegExp(`['"\`/]${dir}['"\`/]`).test(t));
}

// servers: whether a file that starts a server of its own may be one that
// nothing starts, where nothing names it either.
export function unloaded(root, { servers = false } = {}) {
  let known = null;
  let told = null;
  return (file) => {
    known ??= loadsOf(root);
    if (known.unread) return false;
    const seen = new Set([file]);
    let ends = 0;
    for (const f of seen) {
      const by = known.importers.get(f);
      if (!by) return false;
      const text = known.texts.get(f);
      const dir = posix.basename(posix.dirname(f));
      const named = quoted(posix.basename(stem(f)));
      if (loadedElse(known, f, { servers })) return false;
      if (servers) {
        told ??= walk(root, (n) => NAMES.test(n)).map((n) => { try { return decode(readFileSync(join(root, n))); } catch { return ''; } });
        if (told.some((t) => new RegExp(`(?<![\\w-])${named}(?:\\.\\w+)?['"\`\\s]`).test(t) && t.includes(`/${posix.basename(stem(f))}`)) || known.manifests.some((t) => t.includes(`${dir}/*`))) return false;
      }
      if (!by.length) {
        if (!/\bexports\b|\bexport\b/.test(text) && !(servers && STARTS.test(text))) return false;
        ends++;
      }
      for (const g of by) seen.add(g);
    }
    // Files that only import each other show no end that is dead.
    return ends > 0;
  };
}
