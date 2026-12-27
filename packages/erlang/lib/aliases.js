// Imports by a name of the project's own: the paths of a tsconfig.json or
// jsconfig.json, the #names of a package.json, and the packages of the same
// repository. Code behind one that is not followed is code no request was
// seen to reach.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';

const roots = new WeakMap();
export const remember = (files, root) => { roots.set(files, root); return files; };

const ENDS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];
const BUILT = /^(?:dist|build|lib|out|es|esm|cjs)(?=\/)/;
const read = (at) => { try { return ts.parseConfigFileTextToJson(at, readFileSync(at, 'utf8')).config ?? null; } catch { return null; } };

export function resolver(files) {
  const root = roots.get(files);
  if (!root) return () => null;

  const fileAt = (p) => {
    p = posix.normalize(p).replace(/^\.\//, '');
    const bare = p.replace(/\.[cm]?jsx?$/, '');
    return [p, ...ENDS.flatMap((x) => [bare + x, posix.join(p, `index${x}`)])].find((f) => files.has(f)) ?? null;
  };
  // What a package.json points at is often built from src/.
  const sourceOf = (dir, target) => fileAt(posix.join(dir, target)) ?? fileAt(posix.join(dir, target.replace(/^\.\//, '').replace(BUILT, 'src')));

  const cached = (make) => { const m = new Map(); return (k) => { if (!m.has(k)) m.set(k, make(k)); return m.get(k); }; };
  const within = (dir) => { const out = [dir]; while (dir !== '.') { dir = posix.dirname(dir); out.push(dir); } return out; };

  function pathsAt(at, depth = 0) {
    const c = depth < 5 && existsSync(join(root, at)) ? read(join(root, at)) : null;
    if (!c) return null;
    const dir = posix.dirname(at);
    const o = c.compilerOptions ?? {};
    if (o.paths) return { base: posix.join(dir, o.baseUrl ?? '.'), paths: o.paths, url: !!o.baseUrl };
    const from = [c.extends].flat().filter((x) => typeof x === 'string' && x.startsWith('.')).map((x) => pathsAt(posix.join(dir, x.endsWith('.json') ? x : `${x}.json`), depth + 1)).find(Boolean);
    return from ?? (o.baseUrl ? { base: posix.join(dir, o.baseUrl), paths: {}, url: true } : null);
  }
  const configOf = cached((dir) => within(dir).flatMap((d) => ['tsconfig.json', 'jsconfig.json'].map((f) => pathsAt(posix.join(d, f)))).find(Boolean) ?? null);
  const packageOf = cached((dir) => { for (const d of within(dir)) { const at = join(root, d, 'package.json'); if (existsSync(at)) return { dir: d, json: read(at) ?? {} }; } return null; });
  // The packages of the repository, by the name each gives itself.
  let named = null;
  const packages = () => {
    if (named) return named;
    named = new Map();
    for (const dir of new Set([...files.keys()].map((f) => posix.dirname(f)))) { const p = packageOf(dir); if (p?.json.name && !named.has(p.json.name)) named.set(p.json.name, p); }
    return named;
  };

  // The longest pattern that fits, as TypeScript and Node choose: its
  // targets with the part the star stood for put in.
  function fits(map, spec) {
    let best = null;
    for (const [key, to] of Object.entries(map)) {
      const star = key.indexOf('*');
      const hit = star < 0 ? key === spec : spec.length >= key.length - 1 && spec.startsWith(key.slice(0, star)) && spec.endsWith(key.slice(star + 1));
      if (!hit || best && best.weight >= key.length + (star < 0 ? 1e6 : 0)) continue;
      const part = star < 0 ? '' : spec.slice(star, spec.length - (key.length - star - 1));
      best = { weight: key.length + (star < 0 ? 1e6 : 0), targets: leaves(to).map((t) => t.replaceAll('*', part)) };
    }
    return best?.targets ?? [];
  }
  const leaves = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(leaves) : []);
  const first = (dir, targets) => { for (const t of targets) { const f = sourceOf(dir, t); if (f) return f; } return null; };

  return (spec, from) => {
    if (spec.startsWith('.') || spec.startsWith('/') || /^[a-z]+:/.test(spec)) return null;
    const dir = posix.dirname(from);
    const c = configOf(dir);
    const byPath = c && (first(c.base, fits(c.paths, spec)) ?? (c.url ? fileAt(posix.join(c.base, spec)) : null));
    if (byPath) return byPath;
    if (spec.startsWith('#')) { const p = packageOf(dir); return p?.json.imports ? first(p.dir, fits(p.json.imports, spec)) : null; }
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    const p = packages().get(name);
    if (!p) return null;
    const sub = spec.slice(name.length + 1);
    const e = p.json.exports;
    const listed = e && typeof e === 'object' && Object.keys(e).some((k) => k.startsWith('.')) ? e : e ? { '.': e } : {};
    return first(p.dir, fits(listed, sub ? `./${sub}` : '.'))
      ?? (sub ? fileAt(posix.join(p.dir, sub)) ?? fileAt(posix.join(p.dir, 'src', sub)) : first(p.dir, [p.json.source, p.json.module, p.json.main, p.json.types].filter((x) => typeof x === 'string')) ?? fileAt(posix.join(p.dir, 'src')) ?? fileAt(p.dir));
  };
}
