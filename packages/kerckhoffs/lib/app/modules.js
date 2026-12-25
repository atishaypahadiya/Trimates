// Which file an import names, across a repository: relative paths, a
// tsconfig's or jsconfig's paths and baseUrl, a package's own imports (#x),
// and packages of the same workspace. A specifier that names something in the
// repository and cannot be found is { missing }, never taken for a package.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from '../env.js';
import { decode } from '../isolate.js';
import { lockedPackages } from '../lockfile.js';

const EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
// TypeScript is imported by the name its output will have.
const SOURCE_OF = { '.js': ['.ts', '.tsx', '.jsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };
const STRIP = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const BUILT = /^\.?(?:dist|build|lib|out|output|es|esm|cjs)\//;
// dist/esm/http.mjs is made of src/http.ts.
const FORMAT = /^(?:es|esm|cjs|mjs|commonjs|module|node|types)\//;
// Conditions of a runtime no server is.
const ELSEWHERE = /^(?:browser|react-native|react-server|electron|types)$/;
const norm = (p) => { const n = posix.normalize(p); return n === '.' ? '' : n.replace(/^\.\//, '').replace(/\/$/, ''); };

// tsconfig.json and jsconfig.json allow comments and trailing commas.
function jsonc(text) {
  const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s ?? '');
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (m, s) => s ?? ''));
}

// Tests swap a module for a fake one, and production never sees it.
const TESTS = /(?:^|\/)(?:[\w-]*(?:tests?|e2e|specs?|mocks?|fakes?|cypress|playwright|vitest|jest|storybook)[\w-]*|examples?|fixtures?|templates?|demos?|samples?|playgrounds?)\/|(?:^|\/)[jt]sconfig\.[\w.-]*(?:test|e2e|spec|cypress|playwright|vitest|jest|stor(?:y|ies))[\w.-]*\.json$/i;
// A version the registry, or another repository, is asked for.
const OUTSIDE = /^(?:npm|jsr|git(?:\+\w+)?|github|gitlab|bitbucket|https?):/;
const RUNTIMES = ['node', 'bun', 'workerd'];

// Whether a workspace package of this version is not what the range asks for:
// a package manager then takes the registry's.
function unmet(range, version) {
  const [want, has] = [range?.match(/^([\^~]?)v?(\d+)\.(\d+)\.(\d+)$/), version?.match?.(/^(\d+)\.(\d+)\.(\d+)$/)];
  if (!want || !has) return false;
  const [a, b, c] = want.slice(2).map(Number);
  const [x, y, z] = has.slice(1).map(Number);
  if (!want[1] || a !== x) return a !== x || b !== y || c !== z;
  if (want[1] === '~' || a === 0) return b !== y || (want[1] === '^' && b === 0 ? c !== z : z < c);
  return y < b || y === b && z < c;
}

const ASIDE = /(?:^|\/)(?:examples?|fixtures?|templates?|demos?|samples?|playgrounds?|__tests__|tests?|e2e)\//;

// prisma generate writes the client here, and it is rarely committed.
const GENERATED = /(?:^|\/)generated\/(?:prisma|client|prisma-client)(?:\/(?:client|index|edge))?(?:\.js|\.ts)?$|(?:^|\/)prisma\/generated(?:\/(?:prisma|client|index))*(?:\.js|\.ts)?$/;
export class Modules {
  constructor(root) {
    this.root = root;
    this.json = new Map();
    this.packages = new Map();
    this.named = new Map();
    for (const f of walk(root, (n) => /^(?:package|deno)\.jsonc?$/.test(n))) {
      const pkg = this.read(f, f.endsWith('package.json') ? JSON.parse : jsonc);
      if (!pkg?.name) continue;
      const dir = norm(posix.dirname(f));
      if (!this.named.has(pkg.name)) this.named.set(pkg.name, []);
      if (!this.named.get(pkg.name).includes(dir)) this.named.get(pkg.name).push(dir);
      // An example or a fixture may carry the name of the real one.
      if (!this.packages.has(pkg.name) || ASIDE.test(this.packages.get(pkg.name)) && !ASIDE.test(f)) this.packages.set(pkg.name, dir);
    }
    this.configs = new Map();
    this.reaching = null;
    this.there = new Map();
    this.found = new Map();
  }

  read(file, parse) {
    if (!this.json.has(file)) {
      let v = null;
      try { v = parse(decode(readFileSync(join(this.root, file)))); } catch { v = null; }
      this.json.set(file, v && typeof v === 'object' ? v : null);
    }
    return this.json.get(file);
  }

  // The same few names are asked for at every import, and each asks the disk.
  isFile(p) {
    if (!this.there.has(p)) this.there.set(p, this.onDisk(p));
    return this.there.get(p);
  }

  onDisk(p) { return p !== '' && !p.startsWith('..') && existsSync(join(this.root, p)) && statSync(join(this.root, p)).isFile() && within(this.root, join(this.root, p)); }

  // The file a path without certainty about its extension names.
  file(p) {
    const base = norm(p);
    if (base.startsWith('..')) return null;
    const ext = posix.extname(base);
    if (EXT.includes(ext) || ext === '.json') {
      if (this.isFile(base)) return base;
      for (const e of SOURCE_OF[ext] ?? []) if (this.isFile(base.slice(0, -ext.length) + e)) return base.slice(0, -ext.length) + e;
    }
    for (const e of EXT) if (this.isFile(base + e)) return base + e;
    for (const e of EXT) if (this.isFile(base ? `${base}/index${e}` : `index${e}`)) return base ? `${base}/index${e}` : `index${e}`;
    return null;
  }

  // The nearest file of this name in dir or above it.
  up(dir, name) {
    for (let d = dir; ; d = posix.dirname(d)) {
      const at = norm(d) ? `${norm(d)}/${name}` : name;
      if (this.isFile(at)) return at;
      if (!norm(d) || d === '.') return null;
    }
  }

  // { dir, base, paths } of the compiler options that apply in dir, extends
  // followed inside the repository.
  config(dir) {
    if (this.configs.has(dir)) return this.configs.get(dir);
    const file = this.up(dir, 'tsconfig.json') ?? this.up(dir, 'jsconfig.json');
    let out = file ? this.options(file, new Set()) : null;
    // A project split into tsconfig.worker.json, tsconfig.server.json and so
    // on may name its paths in only one of them.
    if (out) out = { ...out, more: this.beside(posix.dirname(file)).map((f) => this.options(f, new Set())).filter((o) => o?.paths) };
    this.configs.set(dir, out);
    return out;
  }

  beside(dir) {
    return readdirSync(join(this.root, dir)).filter((n) => /^[jt]sconfig\.[\w.-]+\.json$/.test(n) && !TESTS.test(n)).sort().map((n) => norm(posix.join(dir, n)));
  }

  options(file, seen, own = posix.dirname(file)) {
    if (seen.has(file)) return null;
    seen.add(file);
    const cfg = this.read(file, jsonc);
    if (!cfg) return null;
    const dir = posix.dirname(file);
    let out = null;
    for (const e of [cfg.extends ?? []].flat()) {
      const at = e.startsWith('.') ? norm(posix.join(dir, e)) : [...this.packages].filter(([n]) => e === n || e.startsWith(`${n}/`)).map(([n, d]) => norm(`${d}/${e.slice(n.length + 1) || 'tsconfig.json'}`))[0];
      const parent = at && [at, `${at}.json`].find((p) => this.isFile(p));
      if (parent) out = this.options(parent, seen, own) ?? out;
    }
    // A solution file holds no options of its own: the projects it lists do.
    if (!cfg.compilerOptions?.paths && !out?.paths) for (const r of cfg.references ?? []) {
      const at = norm(posix.join(dir, r.path ?? '.'));
      const ref = [at, `${at}/tsconfig.json`].find((p) => this.isFile(p));
      const o = ref && this.options(ref, seen);
      if (o?.paths) { out = o; break; }
    }
    const c = cfg.compilerOptions ?? {};
    const at = (p) => (/^\$\{configDir\}/.test(p) ? norm(posix.join(own, p.slice(12))) : norm(posix.join(dir, p)));
    const base = typeof c.baseUrl !== 'string' ? out?.base ?? null : at(c.baseUrl);
    const more = { own, outDir: typeof c.outDir === 'string' ? at(c.outDir) : out?.outDir ?? null, rootDir: typeof c.rootDir === 'string' ? at(c.rootDir) : out?.rootDir ?? null };
    return { base, ...more, ...(c.paths ? { paths: c.paths, from: c.baseUrl === undefined ? out?.base ?? norm(dir) : base } : { paths: out?.paths ?? null, from: out?.from ?? null }) };
  }

  // { file } a tsconfig's paths give, or whether one of them was to.
  byPaths(cfgs, spec) {
    let mapped = false;
    for (const { paths, from, own } of cfgs) if (paths) for (const [pattern, targets] of Object.entries(paths).sort(([a], [b]) => b.replace('*', '').length - a.replace('*', '').length)) {
      const [pre, post] = pattern.split('*');
      const star = post !== undefined && spec.startsWith(pre) && spec.endsWith(post) && spec.length >= pre.length + post.length ? spec.slice(pre.length, spec.length - post.length) : null;
      if (star === null && pattern !== spec) continue;
      if (pattern !== '*') mapped = true;
      for (const t of [targets].flat()) {
        const file = typeof t === 'string' && this.file(t.startsWith('${configDir}') ? posix.join(own, t.slice(12).replace('*', star ?? '')) : posix.join(from ?? '', t.replace('*', star ?? '')));
        if (file) return { file };
      }
    }
    return mapped;
  }

  // { file } in the repository, { missing } when it should be there and is
  // not, or { ext } for a package.
  resolve(from, spec) {
    const dir = posix.dirname(from);
    const key = `${dir}\0${spec}`;
    if (!this.found.has(key)) this.found.set(key, this.lookUp(dir, spec));
    return this.found.get(key);
  }

  // An OpenAPI client is generated into a folder of that name too.
  usesPrisma(dir) {
    for (let at = this.up(dir, 'package.json'); at; at = posix.dirname(at) === '.' ? null : this.up(posix.dirname(posix.dirname(at)), 'package.json')) {
      const pkg = this.read(at, JSON.parse);
      if ([pkg?.dependencies, pkg?.devDependencies].some((d) => d && Object.keys(d).some((n) => /^(?:prisma$|@prisma\/)/.test(n)))) return true;
    }
    return false;
  }

  lookUp(dir, spec) {
    if (spec.startsWith('.') || spec.startsWith('/')) {
      const file = this.file(spec.startsWith('/') ? spec.slice(1) : posix.join(dir, spec));
      return file ? { file } : GENERATED.test(spec) && this.usesPrisma(dir) ? { ext: '@prisma/client' } : { missing: spec };
    }
    if (spec.startsWith('#')) {
      const manifest = this.up(dir, 'package.json');
      const file = manifest && this.fromMap(this.read(manifest, JSON.parse)?.imports, spec, posix.dirname(manifest), this.runs(dir));
      if (file) return typeof file === 'string' ? { file } : { missing: spec };
    }
    for (const name of ['deno.json', 'deno.jsonc', 'import_map.json']) {
      const at = this.up(dir, name);
      const map = at && this.read(at, jsonc)?.imports;
      if (!map) continue;
      const k = map[spec] !== undefined ? spec : Object.keys(map).filter((p) => p.endsWith('/') && spec.startsWith(p)).sort((a, b) => b.length - a.length)[0];
      if (typeof map[k] !== 'string') continue;
      const to = map[k] + spec.slice(k.length);
      if (!/^\.{0,2}\//.test(to)) return { ext: to };
      const file = this.file(norm(posix.join(posix.dirname(at), to)));
      return file ? { file } : { missing: spec };
    }
    // SvelteKit's own alias, written in a tsconfig it generates.
    if (/^\$lib(?:\/|$)/.test(spec)) {
      const kit = this.up(dir, 'svelte.config.js') ?? this.up(dir, 'svelte.config.ts');
      const file = kit && this.file(norm(posix.join(posix.dirname(kit), `src/lib${spec.slice(4)}`)));
      if (file) return { file };
    }
    const cfg = this.config(dir);
    let mapped = this.byPaths(cfg ? [cfg, ...cfg.more] : [], spec);
    if (mapped.file) return mapped;
    if (cfg && cfg.base !== null) { const file = this.file(posix.join(cfg.base, spec)); if (file) return { file }; }
    const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    const linked = this.linked(name, dir);
    if (linked !== null) {
      const file = this.inPackage(linked, spec.slice(name.length + 1), dir);
      return typeof file === 'string' ? { file } : { missing: spec };
    }
    // A folder of its own that an app's tsconfig takes in from outside.
    const taken = !this.asks(name, dir).asked && this.byPaths(this.takenBy(dir), spec);
    if (taken.file) return taken;
    mapped ||= taken;
    return mapped || spec.startsWith('#') || /^[@~]\//.test(spec) ? { missing: spec } : { ext: spec };
  }

  // What the nearest manifest asks for under a package's name.
  asks(name, dir) {
    const at = this.up(dir, 'package.json');
    const pkg = at && this.read(at, JSON.parse);
    return { at, asked: ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].map((k) => pkg?.[k]?.[name]).find((v) => typeof v === 'string') };
  }

  // The folder of the repository a package's name stands for, or null.
  linked(name, dir) {
    const { at, asked } = this.asks(name, dir);
    if (asked && OUTSIDE.test(asked)) return null;
    // "kit": "workspace:@scope/kit-core@*", "kit": "file:../kit"
    const to = asked?.match(/^(?:file|link|portal|workspace):(\.{1,2}\/.*)$/)?.[1];
    if (to) { const d = norm(posix.join(posix.dirname(at), to)); if (['package.json', 'deno.json'].some((f) => this.isFile(d ? `${d}/${f}` : f))) return d; }
    const alias = asked?.match(/^workspace:((?:@[^/@]+\/)?[^@/^~*][^@]*)(?:@.*)?$/)?.[1];
    if (alias && this.packages.has(alias)) return this.nearest(alias, dir);
    if (!this.packages.has(name)) return null;
    // An app that is itself named fastify, and runs on fastify.
    const own = this.nearest(name, dir);
    if (unmet(asked, this.read(own ? `${own}/package.json` : 'package.json', JSON.parse)?.version)) return null;
    return asked && !asked.startsWith('workspace:') && at === (own ? `${own}/package.json` : 'package.json') ? null : own;
  }

  // The options of the tsconfigs whose include reaches a folder outside their
  // own: their paths hold there as well.
  takenBy(folder) {
    this.reaching ??= walk(this.root, (n) => /^tsconfig(?:\.[\w.-]+)?\.json$/.test(n)).filter((f) => !TESTS.test(f)).flatMap((f) => {
      const dir = posix.dirname(f);
      const dirs = [this.read(f, jsonc)?.include ?? []].flat().filter((p) => typeof p === 'string' && p.startsWith('../')).map((p) => norm(posix.join(dir, p.split(/[*?]/)[0])));
      const opts = dirs.length ? this.options(f, new Set()) : null;
      return opts?.paths ? [{ dirs, opts }] : [];
    });
    return this.reaching.filter(({ dirs }) => dirs.some((d) => d && `${folder}/`.startsWith(`${d}/`))).map((r) => r.opts);
  }

  // Two workspaces side by side may each have a package of one name.
  nearest(name, dir) {
    const near = (d) => { const [a, b] = [d.split('/'), dir.split('/')]; let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; };
    const all = this.named.get(name);
    if (all.length < 2) return this.packages.get(name);
    const best = Math.max(...all.map(near));
    return best === 0 || all.filter((d) => near(d) === best).length > 1 ? this.packages.get(name) : all.find((d) => near(d) === best);
  }

  // A workspace package's file: what its manifest exports, read from source
  // when it names build output that is not there.
  inPackage(dir, sub, from = null) {
    const pkg = this.read(norm(`${dir}/package.json`), JSON.parse) ?? this.read(norm(`${dir}/deno.json`), jsonc) ?? this.read(norm(`${dir}/deno.jsonc`), jsonc) ?? {};
    const mapped = this.fromMap(pkg.exports, sub ? `./${sub}` : '.', dir, this.runs(from));
    if (mapped) return mapped;
    const at = (p) => this.sourceOf(dir, p);
    const there = (p) => this.file(posix.join(dir, norm(p)));
    if (sub && !pkg.exports && there(sub)) return there(sub);
    // Where TypeScript looks for a subpath of a package that exports none:
    // what runs is the file itself, where there is one.
    if (sub && !pkg.exports) for (const map of Object.values(pkg.typesVersions ?? {})) { const file = this.fromMap(Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [`./${k}`, v])), `./${sub}`, dir); if (file) return file; }
    if (sub) return at(sub) ?? at(`src/${sub}`);
    const named = (all, f) => all.filter((p) => typeof p === 'string').map(f).find(Boolean);
    return named([pkg.main, pkg.module], there) ?? named([pkg.source, pkg.module, pkg.main, pkg.types], at) ?? at('src/index') ?? at('index') ?? null;
  }

  // A file a manifest names, or the source that is built into it.
  sourceOf(dir, p) {
    const clean = norm(p).replace(/\.d\.([cm]?)ts$/, '.$1js');
    const there = this.file(posix.join(dir, clean));
    if (there) return there;
    const bare = clean.replace(STRIP, '');
    const own = this.config(dir);
    const out = own?.outDir && own.own === (dir || '.') && posix.relative(dir, own.outDir);
    const from = out && !out.startsWith('..') && clean.startsWith(`${out}/`) ? bare.slice(out.length + 1) : null;
    // gate.mjs is made of gate.mts, where there is a gate.ts as well.
    const ext = clean.slice(bare.length);
    const made = (q) => (ext && this.file(q + ext)) ?? this.file(q);
    if (from !== null && own.rootDir !== null) { const file = made(posix.join(own.rootDir, from)); if (file) return file; }
    const rest = from ?? (BUILT.test(bare) ? bare.replace(BUILT, '') : null);
    if (rest === null) return null;
    for (const r of new Set([rest, rest.replace(FORMAT, '')])) {
      const file = made(posix.join(dir, 'src', r)) ?? made(posix.join(dir, r)) ?? (dir && r.startsWith(`${dir}/`) ? made(r) : null);
      if (file) return file;
    }
    return null;
  }

  // What the folder's own project is run by, or any project here where its
  // manifest does not say; every runtime where none does.
  runs(from) {
    const said = (at) => {
      const pkg = this.read(at, JSON.parse);
      const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
      const starts = Object.entries(pkg?.scripts ?? {}).filter(([k, v]) => /^(?:start|serve|prod)/.test(k) && typeof v === 'string').map(([, v]) => v).join('\n');
      const bun = /\bbun (?:run |-\S+ )*\S+\.[cm]?[jt]sx?\b/.test(starts);
      const worker = ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'].some((f) => this.up(posix.dirname(at), f));
      return [(deps['@hono/node-server'] || deps.fastify && !bun || /\b(?:node|tsx|ts-node)\b/.test(starts)) && 'node', bun && 'bun', worker && 'workerd'].filter(Boolean);
    };
    const at = from === null ? null : this.up(from, 'package.json');
    const own = at ? said(at) : [];
    if (own.length) return own;
    this.anywhere ??= [...new Set([...this.json.keys()].filter((f) => posix.basename(f) === 'package.json' && !ASIDE.test(f)).flatMap(said))];
    return this.anywhere.length ? this.anywhere : RUNTIMES;
  }

  // The file a map of names gives: the one that is there for the runtime, and
  // only where a build is not there, the source it says it has or is made of.
  // { either } where two runtimes take different ones.
  fromMap(map, key, dir, runs = RUNTIMES) {
    if (!map) return null;
    const there = (v) => this.file(posix.join(dir, norm(v)));
    const pick = (v, star, by, find) => {
      if (typeof v === 'string') return find(v.replaceAll('*', star));
      if (Array.isArray(v)) { for (const w of v) { const f = pick(w, star, by, find); if (f) return f; } return null; }
      if (!v || typeof v !== 'object') return null;
      for (const c of by(Object.keys(v))) { const f = pick(v[c], star, by, find); if (f) return f; }
      return null;
    };
    // Node takes them as the manifest lists them.
    const active = (run) => (keys) => [...keys.filter((k) => [run, 'import', 'default'].includes(k)), ...keys.filter((k) => k === 'require')];
    const spare = (keys) => ['source', 'development', ...RUNTIMES, 'import', 'default', 'require', ...keys.filter((k) => !ELSEWHERE.test(k)), 'types'].filter((k, i, all) => keys.includes(k) && all.indexOf(k) === i);
    const target = (v, star) => {
      const found = [...new Set(runs.map((r) => pick(v, star, active(r), there)).filter(Boolean))];
      if (found.length > 1) return { either: found };
      return found[0] ?? pick(v, star, spare, there) ?? runs.map((r) => pick(v, star, active(r), (p) => this.sourceOf(dir, p))).find(Boolean) ?? pick(v, star, spare, (p) => this.sourceOf(dir, p));
    };
    if (typeof map === 'string' || Array.isArray(map) || !Object.keys(map).some((k) => /^[.#]/.test(k))) return key === '.' ? target(map, '') : null;
    if (map[key] !== undefined) return target(map[key], '');
    // "./": "./src/", as it was written before patterns.
    for (const [k, v] of Object.entries(map)) if (k.endsWith('/') && k !== './' && key.startsWith(k) && typeof v === 'string') { const f = this.sourceOf(dir, v + key.slice(k.length)); if (f) return f; }
    // The longest that fits, as Node picks it.
    for (const [k, v] of Object.entries(map).sort(([a], [b]) => b.split('*')[0].length - a.split('*')[0].length)) {
      const [pre, post] = k.split('*');
      if (post !== undefined && key.startsWith(pre) && key.endsWith(post) && key.length > pre.length + post.length - 1) { const f = target(v, key.slice(pre.length, key.length - post.length)); if (f) return f; }
    }
    return null;
  }

  // The version of a package a file's project runs: from the nearest
  // lockfile, else the range its manifest asks for. { version, major, from },
  // major null when neither says.
  version(file, name) {
    const major = (v) => { const m = String(v).match(/(?:^|[^\d.])(\d+)(?:\.|$|\s|-)/) ?? String(v).match(/^(\d+)$/); return m ? Number(m[1]) : null; };
    const dir = posix.dirname(file);
    let range = null;
    for (let d = norm(dir); ; d = norm(posix.dirname(d))) {
      const manifest = d ? `${d}/package.json` : 'package.json';
      const pkg = this.isFile(manifest) ? this.read(manifest, JSON.parse) : null;
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) range ??= typeof pkg?.[k]?.[name] === 'string' ? { text: pkg[k][name], file: manifest } : null;
      if (range || !d) break;
    }
    if (range && /^(?:catalog|workspace):/.test(range.text)) range = this.catalog(name, range.text.slice(8)) ?? range;
    const locked = this.locked(norm(dir), name, range && major(range.text));
    if (locked) return locked;
    if (range) return { version: range.text, major: major(range.text), from: range.file };
    for (const f of ['deno.json', 'deno.jsonc', 'import_map.json']) {
      const at = this.up(dir, f);
      const m = at && JSON.stringify(this.read(at, jsonc)?.imports ?? {}).match(new RegExp(`(?:npm:|jsr:@hono/)${name}@([^"/]+)`));
      if (m) return { version: m[1], major: major(m[1]), from: at };
    }
    return { version: null, major: null, from: null };
  }

  catalog(name, which) {
    for (const f of ['pnpm-workspace.yaml', 'package.json']) {
      if (!this.isFile(f)) continue;
      const text = decode(readFileSync(join(this.root, f)));
      const block = which ? text.slice(Math.max(0, text.search(new RegExp(`["']?${which.replace(/[^\w-]/g, '')}["']?\\s*:`)))) : text;
      const m = block.match(new RegExp(`^\\s*["']?${name}["']?\\s*:\\s*["']?([^"'\\n,]+)`, 'm'));
      if (m && !m[1].startsWith('catalog')) return { text: m[1].trim(), file: f };
    }
    return null;
  }

  // Several versions can be locked: only one of the major the manifest asks
  // for is this project's.
  locked(dir, name, want) {
    for (let d = dir; ; d = norm(posix.dirname(d))) {
      for (const f of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']) {
        const at = d ? `${d}/${f}` : f;
        if (!this.isFile(at)) continue;
        const key = `lock:${at}:${name}`;
        if (!this.json.has(key)) {
          let found = [];
          try {
            const text = decode(readFileSync(join(this.root, at)));
            found = f === 'bun.lock' ? [...text.matchAll(new RegExp(`"${name}@(\\d+\\.\\d+\\.\\d+[^"]*)"`, 'g'))].map((m) => m[1]) : (lockedPackages(at, text) ?? []).filter((p) => p.name === name).map((p) => p.version);
          } catch { found = []; }
          this.json.set(key, [...new Set(found)]);
        }
        const versions = this.json.get(key);
        const mine = versions.filter((v) => want === null || Number(v.split('.')[0]) === want);
        const majors = new Set(mine.map((v) => v.split('.')[0]));
        if (majors.size === 1) return { version: mine[0], major: Number([...majors][0]), from: at };
      }
      if (!d) return null;
    }
  }
}
