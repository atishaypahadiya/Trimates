// Whether anything that was read loads a file: a guess good enough to ask a
// person, never to drop a finding. A framework may load a file by where it
// stands, and code may load a directory at run time, so both count as loading,
// and so does a path made at run time that is not known.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { jsFiles } from './routes.js';
import { decode } from './isolate.js';

const IMPORT = /(?:\bfrom|\bimport|\brequire(?:\.resolve)?)\s*\(?\s*['"`]([^'"`\n]+)['"`]/g;
const STARTS = /\b(?:listen|serve|createServer)\s*\(|\bexport\s+default\b/;
const BY_PLACE = /(?:^|\/)(?:app|pages|api|functions|plugins)\/|(?:^|\/)(?:index|main|server|app|worker|handler|middleware|proxy|hooks[\w.]*|\+\w+)\.[^/]+$/;
const LOADS_DIRECTORY = /\breaddir(?:Sync)?\b|\bautoload\b|\bglob(?:Sync)?\b|import\.meta\.glob/i;
const MANIFEST = /^(?:package\.json|(?:.*\.)?Dockerfile.*|Procfile|.*\.(?:ya?ml|toml)|.*\.config\.[cm]?[jt]s|.*\.sh|(?:GNU)?[Mm]akefile|serverless\.[cm]?[jt]s|(?:vercel|now|template|serverless|firebase|deno|cdk|wrangler|samconfig|project)\.jsonc?)$/;
const stem = (f) => f.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');

const CALL = /\b(?:import|require(?:\.resolve)?)\s*\(\s*/g;
const quoted = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The fixed beginning of a path written as an expression, from the directory
// here: { path, whole }, whole being false where the rest is made at run time;
// null when it has no fixed beginning.
function fixed(expr, here, text, depth = 0) {
  const e = expr.trimStart();
  const literal = e.match(/^(['"`])((?:(?!\1|\$\{)[^\n])*)(\1|\$\{)/);
  if (literal) return literal[2] ? { path: literal[2], whole: literal[3] !== '${' && !/^\s*\+/.test(e.slice(literal[0].length)) } : null;
  if (/^(?:__dirname|import\.meta\.dirname)\b/.test(e)) return /^\S+\s*\+/.test(e) ? null : { path: here || '.', whole: true, rooted: true };
  const join = e.match(/^(?:path\.|posix\.)?(?:join|resolve)\s*\(/);
  if (join) {
    let out = null;
    for (const part of e.slice(join[0].length).split(/[,)]/)) {
      const p = fixed(part, here, text, depth);
      if (!p) return out && { ...out, whole: false };
      out = { path: out ? posix.join(out.path, p.path) : p.path, whole: p.whole, rooted: out?.rooted || p.rooted };
      if (!p.whole) return out;
      if (/^\s*\)/.test(e.slice(join[0].length + e.slice(join[0].length).indexOf(part) + part.length))) return out;
    }
    return out;
  }
  const name = e.match(/^[A-Za-z_$][\w$]*(?=\s*(?:[,);\n]|$))/)?.[0];
  if (!name || depth > 3) return null;
  // Given twice, or not by a const, it may be anything.
  const given = [...text.matchAll(new RegExp(`(?<![\\w$.])${quoted(name)}\\s*=(?![=>])\\s*([^\\n]+)`, 'g'))];
  return given.length === 1 && new RegExp(`\\bconst\\s+${quoted(name)}\\s*=`).test(text) ? fixed(given[0][1], here, text, depth + 1) : null;
}

// Tests of a file, one for each path this text makes at run time.
function madeAtRunTime(file, text) {
  const out = [];
  const here = posix.dirname(file) === '.' ? '' : posix.dirname(file);
  for (const m of text.matchAll(CALL)) {
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 400).replace(/^(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*\n|\s)+/, '');
    if (/^(['"`])(?:(?!\1|\$\{)[^\n])*\1\s*[,)]/.test(rest)) continue;
    const f = fixed(rest, here, text);
    const start = f && (f.rooted || !f.path.startsWith('.') ? posix.normalize(f.path) : posix.join(here, f.path)).replace(/^(?:[@~#]\/|\.\/?|\/)/, '');
    if (!start || start.startsWith('..')) return [() => true];
    const under = f.rooted || f.path.startsWith('.');
    out.push((g) => (under ? g.startsWith(start) : `/${g}`.includes(`/${start}`)));
  }
  return out;
}

export function unloaded(root) {
  const text = (f) => { try { return decode(readFileSync(join(root, f))); } catch { return null; } };
  let known = null;
  const learn = () => {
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
    return { texts, importers, made: [...texts].flatMap(([f, t]) => (t ? madeAtRunTime(f, t) : [])), loaders: [...texts.values()].filter((t) => t && LOADS_DIRECTORY.test(t)), manifests: walk(root, (n) => MANIFEST.test(n)).map(text), unread: [...texts.values()].includes(null) };
  };
  return (file) => {
    known ??= learn();
    if (known.unread) return false;
    const seen = new Set([file]);
    let ends = 0;
    for (const f of seen) {
      const by = known.importers.get(f);
      if (!by) return false;
      const text = known.texts.get(f);
      const dir = posix.basename(posix.dirname(f));
      const named = quoted(posix.basename(stem(f)));
      if (BY_PLACE.test(f) || STARTS.test(text) || known.made.some((loads) => loads(f))) return false;
      if (known.manifests.some((t) => t === null || new RegExp(`(?<![\\w-])${named}(?:\\.[A-Za-z_$]|['"\`\\s]|$)`).test(t))) return false;
      if (known.loaders.some((t) => new RegExp(`['"\`/]${quoted(dir)}['"\`/]`).test(t))) return false;
      if (!by.length) {
        if (!/\bexports\b|\bexport\b/.test(text)) return false;
        ends++;
      }
      for (const g of by) seen.add(g);
    }
    // Files that only import each other show no end that is dead.
    return ends > 0;
  };
}
