import { createHash } from 'node:crypto';
import { join, posix } from 'node:path';
import { type CommitFiles, commitFiles } from './commit-files.js';
import { dockerPlaces, follow, type Followed, fits } from './dockerfile.js';
import { type Checked, checksIn, decodedIn, keyPairsIn } from './env-check.js';
import { choiceIn, exampleShapes, SECRET, type Shape } from './env-shape.js';
import { type NodeMajor, nodeMajor } from './node-major.js';
import { gitHubDeps, type GitHubDeps } from './github-deps.js';
import { developed } from './production-headers.js';
import { filesNamed } from './setting-files.js';
import { copiesIn, pagesBuilt, servedFolders } from './served-app.js';
import { saysProduction } from './shipped-settings.js';
import { type AppRecipe, type Store, gitHubPart, lockHosts, readOwn, servicesIn } from './recipe.js';
import { mayChoose, strongValue, switchValue, trustsAnyone, undecided, weakens } from './weakens.js';

// Every app in a repository, from what is really in it: which folders serve something, and how each is installed,
// built, started, and what it needs while it runs. The repository is untrusted and all of this goes into a VM.
export type Confidence = 'saved' | 'read' | 'guess';
export type Service = 'postgres' | 'redis' | 'mysql' | 'mongodb';
// shape: the form its example file shows, for a value Trimates made up; the VM makes one of that form.
export type EnvVar = { name: string; value: string; from: string; shape?: Shape };
// A settings file the repository holds only as an example, given in the VM under the name it is looked for by.
export type Example = { from: string; to: string };
export type Reach = { host: string; file: string; line: number };
// A package of the workspace the app loads built: its folder, the file its build makes, and that build.
// held: an app this one serves the built files of, which goes on being built however this one is started.
export type Sibling = { dir: string; makes: string; run: string; held?: true };
// An app of the project whose built files this one serves, and the folder its build writes, both from the top.
export type HeldApp = { dir: string; out: string };
export type FoundApp = {
  dir: string;
  name: string;
  runtime: 'node' | 'worker';
  framework?: string;
  installDir: string;
  install?: string;
  build?: string;
  mayFail?: true;
  examples?: Example[];
  siblings?: Sibling[];
  holds?: HeldApp[];
  // Files its scripts name with --env-file, which Node stops without; made empty, as the settings are given apart.
  envFiles?: string[];
  // Secrets the code calls optional, so left unset, which the VM makes up only when the app stops without them.
  spare?: string[];
  spareShapes?: Record<string, Shape>;
  start: string;
  // What start runs, when it names a script: shown beside it, so a script's command is never hidden behind npm start.
  runs?: string;
  confidence: Confidence;
  from: string;
  port?: number;
  env: EnvVar[];
  devVars: EnvVar[];
  services: Service[];
  store?: Store;
  unsupported: string[];
  migrate: string[];
  seed: string[];
  egress: string[];
  // Settings given one of the values the code lists for them, which the person is told of as made up.
  chosen?: string[];
  // Addresses its code asks by name, for the reason when it stops for want of one.
  reaches?: Reach[];
  github?: GitHubDeps['fetch'];
  githubLeft?: GitHubDeps['left'];
  talksTo: string[];
  // The pinned Node major the project asks for, when it says.
  node?: NodeMajor;
  // It installs with Bun, or its start or build runs it.
  bun?: true;
  // It serves a web page's files and no code of its own answers a request.
  page?: true;
  // Its start command runs a server and that page's dev server together: the page answering is not the server up.
  beside?: true;
  // Its own code is the server, so a page's dev server answering is never it, whatever command is tried.
  ownServer?: true;
  // Nothing in its code was seen to listen: what to say it may be when nothing answers.
  mayBe?: 'a library' | 'a command-line tool';
  // Where the way it installs was taken from the project's own CI or Dockerfile: what, and the file that says so.
  installsAs?: string;
  // Its own files say it runs in production mode, and nothing that starts it here is a developer's server.
  production?: true;
  // The project's own Dockerfile that starts it, for when what Trimates found does not.
  // fit: how surely that Dockerfile starts this app and no other (dockerfile.ts).
  docker?: Followed & { fit: number };
};
// unread: git could not give the commit's files, so no app found is not the same as none there.
// What a repository is when it holds nothing to start, and is no app whose command was not found.
export type Nothing = 'a library' | 'a command-line tool' | 'a desktop app';
export type AppsFound = { apps: FoundApp[]; skipped: { dir: string; why: string }[]; question?: string; unread?: true; none?: Nothing };

const MAX_TRACKED = 100_000;
const MAX_CANDIDATES = 500;
const MAX_COMMAND = 300;
const MAX_NAMES = 100;
const MAX_SOURCE_FILES = 400;
const MAX_SOURCE_BYTES = 512 * 1024;
const MAX_SKIPPED = 100;

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.next', 'out', 'coverage', 'fixtures', '__fixtures__', 'test', 'tests', 'e2e', 'examples', 'integration', 'templates']);
const EXAMPLE_NAME = /[-_](?:examples?|samples?)$/;
const ENV_EXAMPLES = ['.env.example', '.env.sample', '.env.template', '.env.local.example', '.env.development.example', '.env.local.template', '.env.dist', 'env.example', 'template.env', 'example.env', 'sample.env'];
const DEV_VARS_EXAMPLE = '.dev.vars.example';
// The order wrangler itself looks for them in.
const WRANGLER_FILES = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'];
const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'];
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const NOT_SOURCE = /\.(?:test|spec)\.[^/]+$|\.d\.[cm]?ts$/;
const REAL_ENV = /^\.(?:env|dev\.vars)(?:\..*)?$/;
export const SECRET_ITSELF = /(?:KEY|SECRET|TOKEN|PASSWORD|PASS|CREDENTIALS?|SALT|DSN|KEYS|SECRETS|PASSWORDS)(?:_BASE|_?V?\d{1,3})?$/;
const A_COUNT = /^(?:MAX|MIN|NUM|NUMBER)_/;
const NOT_ENV = /^(?:PORT|HOST|HOSTNAME|NODE_ENV|CI|PATH|HOME|PWD|npm_.*)$/;
const VITE_BUILTIN = new Set(['MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL']);
// Line breaks and the characters that make text read differently from how it runs: control, C1, bidi overrides.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const PRINTABLE = /^[\x20-\x7e]*$/;
const PG_URL = /^(?:DATABASE_URL|DIRECT_URL|POSTGRES_URL|POSTGRES_PRISMA_URL|PG\w*URL)$/;
const SERVER_DEPS = ['express', 'fastify', 'hono', 'koa', '@nestjs/core'];
const FRAMEWORKS: [string, (dep: string) => boolean][] = [
  ['next', (d) => d === 'next'],
  ['remix', (d) => d.startsWith('@remix-run/')],
  ['react-router', (d) => d === '@react-router/dev'],
  ['astro', (d) => d === 'astro'],
  ['nuxt', (d) => d === 'nuxt'],
  ['sveltekit', (d) => d === '@sveltejs/kit'],
  ['nest', (d) => d === '@nestjs/core'],
  ['vite', (d) => d === 'vite'],
  ['hono', (d) => d === 'hono'],
  ['fastify', (d) => d === 'fastify'],
  ['koa', (d) => d === 'koa'],
  ['express', (d) => d === 'express'],
];
// Their own dev server is the server, though vite may run it.
const SERVER_FRAMEWORKS = new Set(['next', 'remix', 'react-router', 'astro', 'nuxt', 'sveltekit']);
const DEV_SERVER: Record<string, string> = { next: 'next dev', remix: 'remix vite:dev', 'react-router': 'react-router dev', astro: 'astro dev', nuxt: 'nuxi dev', sveltekit: 'vite dev', nest: 'nest start', vite: 'vite' };
// A script that only compiles as files change serves nothing, however it is named.
const WATCH_ONLY = /^\s*(?:cross-env\s+)?(?:[A-Z_][A-Z0-9_]*=\S*\s+)*(?:bunx?\s+(?:run\s+)?(?:--bun\s+)?)?(?:tsc(?!-)|tsup|rollup|babel|unbuild|microbundle|swc|esbuild(?!.*--serve)|webpack(?!\s+serve)|vite\s+build|vp\s+pack)\b/;
const HANDS_OFF = /(?:^|\s)(?:-w|--workspace|-F|--filter|-r|--recursive|--prefix)(?:[\s=]|$)|\b(?:turbo|nx|lerna)\s|\byarn\s+workspace\s|\bcd\s+\S/;
const DESKTOP = /(?:^|[\s;&|])(?:electron(?:-forge|-vite|mon)?|tauri\s+dev)(?=\s|$)/;
const KNOWN_HOSTS: Record<string, string> = { prisma: 'binaries.prisma.sh', '@prisma/client': 'binaries.prisma.sh' };

type Pm = 'npm' | 'pnpm' | 'yarn' | 'bun';
const LOCKS: [Pm, string[]][] = [['npm', ['package-lock.json', 'npm-shrinkwrap.json']], ['pnpm', ['pnpm-lock.yaml']], ['yarn', ['yarn.lock']], ['bun', ['bun.lock', 'bun.lockb']]];
// linked: it depends on another package of its workspace by workspace:, which npm cannot install.
type Pkg = { name?: string; scripts: Record<string, string>; deps: Set<string>; all: Set<string>; main?: string; bins: string[]; published: boolean; workspaces?: string[]; packageManager?: string; engines?: string; prismaSeed: boolean; linked?: true; peers: Set<string>; entries: string[] };
type Wrangler = { file: string; main?: string; assets?: string; pages: boolean; port?: number; vars: Set<string>; bindings: Set<string>; d1: { name: string; dir: string }[] };
type Repo = { top: string; files: string[]; tracked: Set<string>; read: (rel: string) => string | undefined; load: (rels: string[]) => void; missed: () => boolean; own: Set<string> };

const dirOf = (f: string) => (posix.dirname(f) === '.' ? '' : posix.dirname(f));
const inside = (path: string, dir: string) => dir === '' || path === dir || path.startsWith(`${dir}/`);
const at = (dir: string, rel: string) => (dir ? `${dir}/${rel}` : rel);
const skipPart = (file: string) => file.split('/').slice(0, -1).find((p) => SKIP_DIRS.has(p) || EXAMPLE_NAME.test(p));
const isPort = (n: number) => Number.isInteger(n) && n > 0 && n < 65536;

function openRepo(root: string, commit: string): Repo | undefined {
  const from = commitFiles(root, commit);
  if (!from) return undefined;
  // A path that cannot be shown plainly is never shown, and so never part of an app.
  const files = from.files.filter((f) => !UNSAFE.test(f)).slice(0, MAX_TRACKED);
  const tracked = new Set(files);
  const mayRead = (rel: string) => {
    const name = posix.basename(rel);
    return tracked.has(rel) && !(REAL_ENV.test(name) && !ENV_EXAMPLES.includes(name) && name !== DEV_VARS_EXAMPLE);
  };
  return { top: from.top, files, tracked, read: (rel) => (mayRead(rel) ? from.read(rel) : undefined), load: (rels) => from.load(rels.filter(mayRead)), missed: from.missed, own: new Set() };
}

// A config file's lines, leaving out any too long to be a real one: each is then matched against patterns
// whose cost grows with a line's length.
const MAX_LINE = 2000;
const shortLines = (text: string | undefined) => (text ?? '').split(/\r?\n/).filter((l) => l.length <= MAX_LINE);

function exportsIn(x: unknown, nest = 0): string[] {
  if (typeof x === 'string') return [x];
  if (!x || typeof x !== 'object' || nest > 5) return [];
  return Object.values(x).slice(0, 50).flatMap((v) => exportsIn(v, nest + 1)).slice(0, 50);
}

function readPkg(text: string | undefined): Pkg | undefined {
  if (text === undefined) return undefined;
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return undefined;
  } catch {
    return undefined;
  }
  const obj = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
  const strings = (x: unknown) => Object.fromEntries(Object.entries(obj(x)).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  const deps = new Set(Object.keys(obj(j.dependencies)));
  const all = new Set([...deps, ...Object.keys(obj(j.devDependencies))]);
  const ws = Array.isArray(j.workspaces) ? j.workspaces : obj(j.workspaces).packages;
  return {
    ...(typeof j.name === 'string' ? { name: j.name } : {}),
    scripts: strings(j.scripts),
    deps,
    all,
    ...(typeof j.main === 'string' ? { main: j.main } : {}),
    ...(Array.isArray(ws) ? { workspaces: ws.filter((w): w is string => typeof w === 'string').slice(0, 100) } : {}),
    ...(typeof j.packageManager === 'string' ? { packageManager: j.packageManager } : {}),
    ...(typeof obj(j.engines).node === 'string' ? { engines: obj(j.engines).node as string } : {}),
    bins: (typeof j.bin === 'string' ? [j.bin] : Object.values(strings(j.bin))).slice(0, 50),
    // main alone says nothing: npm init writes it for every package.
    published: j.private !== true && [j.module, j.exports, j.types, j.typings, j.files, j.publishConfig, j.peerDependencies].some((x) => x !== undefined),
    peers: new Set(Object.keys(obj(j.peerDependencies))),
    entries: [j.main, j.module, ...exportsIn(j.exports)].filter((e): e is string => typeof e === 'string'),
    prismaSeed: typeof obj(j.prisma).seed === 'string',
    ...([j.dependencies, j.devDependencies].some((d) => Object.values(obj(d)).some((v) => typeof v === 'string' && v.startsWith('workspace:'))) ? { linked: true as const } : {}),
  };
}

function pnpmPackages(text: string): string[] {
  const out: string[] = [];
  const lines = shortLines(text);
  const start = lines.findIndex((l) => /^packages\s*:/.test(l));
  if (start < 0) return out;
  for (const line of lines.slice(start + 1, start + 101)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!/^\s/.test(line) || !line.trim().startsWith('-')) break;
    let v = line.trim().slice(1).trim();
    const q = v[0] === '"' || v[0] === "'" ? v[0] : undefined;
    if (q) {
      const end = v.indexOf(q, 1);
      if (end < 0) break;
      v = v.slice(1, end);
    } else v = v.replace(/\s#.*$/, '').trim();
    if (!v || /['"#]/.test(v)) break;
    out.push(v);
  }
  return out;
}

// One path segment against a pattern whose only wildcard is *, by the greedy two-pointer walk: time bounded by
// the product of their lengths, where a regular expression built from a repository's pattern could backtrack
// for hours.
function segmentMatches(pat: string, s: string): boolean {
  let p = 0;
  let i = 0;
  let star = -1;
  let mark = 0;
  while (i < s.length) {
    if (p < pat.length && pat[p] === s[i]) {
      p++;
      i++;
    } else if (p < pat.length && pat[p] === '*') {
      star = p++;
      mark = i;
    } else if (star >= 0) {
      p = star + 1;
      i = ++mark;
    } else return false;
  }
  while (pat[p] === '*') p++;
  return p === pat.length;
}

// A workspace pattern against a path, segment by segment; ** takes any number of segments. Each pair of
// positions is tried once.
function globMatches(pattern: string, rel: string): boolean {
  const p = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!p || p.length > 200 || p.startsWith('/') || p.split('/').includes('..')) return false;
  const pats = p.split('/');
  const segs = rel.split('/');
  const tried = new Set<number>();
  const at = (a: number, b: number): boolean => {
    if (a === pats.length) return b === segs.length;
    const key = a * (segs.length + 1) + b;
    if (tried.has(key)) return false;
    tried.add(key);
    if (pats[a] === '**') return at(a + 1, b) || (b < segs.length && at(a, b + 1));
    return b < segs.length && segmentMatches(pats[a]!, segs[b]!) && at(a + 1, b + 1);
  };
  return at(0, 0);
}

function memberOf(rel: string, patterns: string[]): boolean {
  let member = false;
  for (const p of patterns) {
    const negated = p.startsWith('!');
    if (globMatches(negated ? p.slice(1) : p, rel)) member = !negated;
  }
  return member;
}

// Just enough TOML for a wrangler.toml: tables, arrays of tables, and keys holding strings, numbers, booleans,
// arrays and inline tables. Anything else is left out rather than guessed at.
function uncomment(line: string): string {
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = '';
    } else if (c === '"' || c === "'") q = c;
    else if (c === '#') return line.slice(0, i);
  }
  return line;
}

function depth(s: string): number {
  let d = 0;
  let q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = '';
    } else if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{') d++;
    else if (c === ']' || c === '}') d--;
  }
  return d;
}

const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);

function tomlValue(s: string, p: { i: number }, nest = 0): unknown {
  const ws = () => {
    while (p.i < s.length && /\s/.test(s[p.i]!)) p.i++;
  };
  ws();
  const c = s[p.i];
  if (nest > 20) return undefined;
  if (c === '"' || c === "'") {
    let out = '';
    for (p.i++; p.i < s.length && s[p.i] !== c; p.i++) {
      if (c === '"' && s[p.i] === '\\') {
        const e = s[++p.i];
        out += e === 'n' ? '\n' : e === 't' ? '\t' : (e ?? '');
      } else out += s[p.i];
    }
    p.i++;
    return out;
  }
  if (c === '[' || c === '{') {
    const close = c === '[' ? ']' : '}';
    const list: unknown[] = [];
    const table: Record<string, unknown> = {};
    p.i++;
    while (p.i < s.length) {
      ws();
      if (s[p.i] === close) {
        p.i++;
        break;
      }
      const before = p.i;
      if (c === '[') list.push(tomlValue(s, p, nest + 1));
      else {
        const k = /^(?:"([^"]*)"|([A-Za-z0-9_-]+))\s*=/.exec(s.slice(p.i));
        if (!k) break;
        p.i += k[0].length;
        const v = tomlValue(s, p, nest + 1);
        const key = k[1] ?? k[2]!;
        if (!BAD_KEY.has(key)) table[key] = v;
      }
      ws();
      if (s[p.i] === ',') p.i++;
      if (p.i === before) break;
    }
    return c === '[' ? list : table;
  }
  const m = /^[^,\]}\s]+/.exec(s.slice(p.i));
  if (!m) return undefined;
  p.i += m[0].length;
  if (m[0] === 'true' || m[0] === 'false') return m[0] === 'true';
  return /^[+-]?\d[\d_]*$/.test(m[0]) ? Number(m[0].replace(/_/g, '')) : m[0];
}

function readToml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  let table = root;
  const lines = shortLines(text).slice(0, 5000);
  const walk = (dotted: string, array: boolean): Record<string, unknown> | undefined => {
    let node: Record<string, unknown> = root;
    const keys = dotted.split('.');
    for (const [n, key] of keys.entries()) {
      if (BAD_KEY.has(key)) return undefined;
      const last = n === keys.length - 1;
      let next = node[key];
      if (last && array) {
        if (!Array.isArray(next)) node[key] = next = [];
        const t = {};
        (next as unknown[]).push(t);
        return t;
      }
      if (Array.isArray(next)) next = next[next.length - 1];
      if (!next || typeof next !== 'object') node[key] = next = {};
      node = next as Record<string, unknown>;
    }
    return node;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = uncomment(lines[i]!).trim();
    if (!line) continue;
    const header = /^(\[\[?)\s*([A-Za-z0-9_.-]+)\s*\]\]?$/.exec(line);
    if (header) {
      table = walk(header[2]!, header[1] === '[[') ?? {};
      continue;
    }
    const kv = /^(?:"([^"]*)"|([A-Za-z0-9_-]+))\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    let value = kv[3]!;
    for (let more = 0; depth(value) > 0 && i + 1 < lines.length && more < 500; more++) value += `\n${uncomment(lines[++i]!)}`;
    const key = kv[1] ?? kv[2]!;
    if (!BAD_KEY.has(key)) table[key] = tomlValue(value, { i: 0 });
  }
  return root;
}

// JSON with comments and trailing commas, as wrangler.jsonc allows; strings are left exactly as they are.
function readJsonc(text: string): Record<string, unknown> | undefined {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
    } else if (c === ',' && /^\s*[}\]]/.test(text.slice(i + 1, i + 200))) continue;
    else out += c;
  }
  try {
    const j = JSON.parse(out) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const assetsOf = (o: Record<string, unknown>) => {
  const dir = o.assets && typeof o.assets === 'object' ? (o.assets as Record<string, unknown>).directory : undefined;
  return typeof dir === 'string' ? dir : undefined;
};

const NAMED_BINDINGS = new Set(['durable_objects', 'unsafe', 'ratelimits', 'send_email']);

function readWrangler(repo: Repo, dir: string, examples: Example[]): Wrangler | undefined {
  const file = WRANGLER_FILES.find((f) => repo.tracked.has(at(dir, f))) ?? WRANGLER_FILES.flatMap((f) => examples.filter((e) => e.to === at(dir, f)).map((e) => posix.basename(e.from)))[0];
  if (!file) return undefined;
  const text = repo.read(at(dir, file)) ?? '';
  const o = (file.includes('.toml') ? readToml(text) : readJsonc(text)) ?? {};
  const bindings = new Set<string>();
  // Most bindings are named by binding; Durable Objects, rate limits, unsafe bindings and email senders by name.
  const collect = (x: unknown, nest: number, byName: boolean) => {
    if (!x || typeof x !== 'object' || nest > 8) return;
    if (Array.isArray(x)) return x.slice(0, 200).forEach((v) => collect(v, nest + 1, byName));
    for (const [k, v] of Object.entries(x)) {
      if (nest === 0 && (k === 'env' || k === 'vars')) continue;
      if ((k === 'binding' || (byName && k === 'name')) && typeof v === 'string') bindings.add(v);
      else collect(v, nest + 1, byName || NAMED_BINDINGS.has(k));
    }
  };
  collect(o, 0, false);
  const vars = o.vars && typeof o.vars === 'object' && !Array.isArray(o.vars) ? new Set(Object.keys(o.vars)) : new Set<string>();
  const dev = o.dev && typeof o.dev === 'object' ? (o.dev as Record<string, unknown>) : {};
  const d1: Wrangler['d1'] = [];
  for (const d of Array.isArray(o.d1_databases) ? o.d1_databases.slice(0, 50) : []) {
    const r = d as Record<string, unknown> | null;
    const name = r?.database_name;
    const mdir = typeof r?.migrations_dir === 'string' ? r.migrations_dir : 'migrations';
    // Both go into a command line.
    if (typeof name === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(name) && /^[\w./-]{1,200}$/.test(mdir) && !mdir.split('/').includes('..')) d1.push({ name, dir: posix.normalize(mdir).replace(/^\.\/|\/$/g, '') });
  }
  return {
    file,
    ...(typeof o.main === 'string' ? { main: o.main } : {}),
    ...(assetsOf(o) !== undefined ? { assets: assetsOf(o)! } : {}),
    pages: typeof o.pages_build_output_dir === 'string',
    ...(typeof dev.port === 'number' && isPort(dev.port) ? { port: dev.port } : {}),
    vars,
    bindings,
    d1,
  };
}

function dotenv(text: string | undefined): [string, string][] {
  const out: [string, string][] = [];
  for (const line of shortLines(text).slice(0, 1000)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=(.*)$/.exec(line);
    if (!m) continue;
    const value = m[2]!.trim();
    const q = /^(['"])(.*)\1/.exec(value);
    const said = (q ? q[2]! : value.replace(/\s#.*$/, '').trim()).slice(0, 500);
    // <the path of the file> says what goes there and is no value.
    out.push([m[1]!, /^<[^<>]*>$/.test(said) ? '' : said]);
  }
  return out;
}

// One of a database's settings given apart, for the database the VM runs: the same values its address holds.
const DB_PART = /^(DB|DATABASE|TYPEORM|PG|POSTGRES(?:QL)?|MYSQL|MARIADB|MONGO(?:DB)?)_?(?:(HOST(?:NAME)?|SERVER)|(PORT)|USER(?:NAME)?|PASS(?:WORD)?|PWD|NAME|DB|DBNAME|DATABASE)$/;
const MONGO_AT = /^(?:MONGO(?:_?DB)?|DB|DATABASE)_?(?:UR[LI]|CONNECTION(?:_(?:STRING|UR[LI]))?|CONN(?:_STR(?:ING)?)?)$/;
const MONGO_BARE = 'mongodb://127.0.0.1:27017';
function served(name: string, services: Service[]): string | undefined {
  const mongo = services.includes('mongodb') && (name.startsWith('MONGO') || !services.some((s) => s === 'postgres' || s === 'mysql'));
  if (mongo && MONGO_AT.test(name)) return `${MONGO_BARE}/app`;
  const url = PG_URL.test(name) || /^(?:DB|MYSQL|MARIADB)_UR[LI]$/.test(name);
  const part = DB_PART.exec(name);
  const kind = /^(?:MYSQL|MARIADB)/.test(name) ? 'mysql' : /^(?:PG|POSTGRES)/.test(name) ? 'postgres' : mongo || name.startsWith('MONGO') ? 'mongodb' : (['postgres', 'mysql'] as const).find((s) => services.includes(s));
  if (services.includes('redis') && /^REDIS_(?:URL|HOST|PORT)$/.test(name)) return name === 'REDIS_URL' ? 'redis://127.0.0.1:6379' : name === 'REDIS_HOST' ? '127.0.0.1' : '6379';
  if ((!url && !part) || !kind || !services.includes(kind)) return undefined;
  const port = kind === 'mongodb' ? '27017' : kind === 'mysql' ? '3306' : '5432';
  if (url) return kind === 'mongodb' ? `${MONGO_BARE}/app` : `${kind === 'mysql' ? 'mysql' : 'postgresql'}://app:app@127.0.0.1:${port}/app`;
  return part![2] ? '127.0.0.1' : part![3] ? port : 'app';
}

// A developer's server, which sets the mode it works in itself.
const DEVELOPS = /\b(?:dev|develop|watch|nodemon|vite|start:dev)\b/;

// Where a value came from, when it is Trimates' own though the name alone does not give it.
export const MADE_HERE = 'made up by Trimates';

export function madeUpValue(name: string, services: Service[]): string {
  const n = name.toUpperCase();
  const own = served(n, services);
  if (own !== undefined) return own;
  // Port 9 is discard: nothing listens there in the VM, so a call fails at once instead of waiting.
  if (/_(?:URL|URI|ENDPOINT)$/.test(n)) return 'http://127.0.0.1:9/';
  // An origin has no path, not even a slash: a strict check of a list of them refuses one.
  if (/_ORIGINS?$/.test(n)) return 'http://127.0.0.1:9';
  if (n.endsWith('_HOST')) return '127.0.0.1';
  if (n.endsWith('_PORT')) return '9';
  const off = switchValue(n);
  if (off !== undefined) return off;
  if (n === 'TZ') return 'UTC';
  if (n.includes('EMAIL') || /^(?:SMTP|MAIL)_(?:FROM|TO)$|_FORWARD_TO$/.test(n)) return 'trimates@example.invalid';
  return `trimates-made-up-${createHash('sha256').update(name).digest('hex').slice(0, 16)}`;
}

// The app's own address or port, by a name that says so or that starts with the app's: in the VM it is where the copy
// answers, and any other address would send its users, and its own checks, somewhere else.
const OWN_ADDRESS = /^(?:(?:NEXT|NUXT)_PUBLIC_|VITE_)?(?:(?:PUBLIC|SITE|BASE|APP|SELF|EXTERNAL|CANONICAL|ROOT|WEBSITE|NEXTAUTH|BETTER_AUTH)_)+(?:URL|URI|ORIGIN)$/;
const OWN_PORT = /^(?:APP|SERVER|HTTP|WEB|LISTEN)_PORT$/;
export function ownValue(name: string, appName: string, port: number): string | undefined {
  const mine = `${(appName.split('/').pop() ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_`;
  const rest = mine.length > 3 && name.startsWith(mine) ? name.slice(mine.length) : undefined;
  if (OWN_PORT.test(name) || rest === 'PORT') return String(port);
  return OWN_ADDRESS.test(name) || /^(?:(?:PUBLIC|SITE|BASE|APP)_)?(?:URL|URI|ORIGIN)$/.test(rest ?? '') ? `http://127.0.0.1:${port}` : undefined;
}

// What a setting is, for a name that does not say it: one of a database's own values, or a plain word. The value is
// always Trimates' own.
export const VALUE_KINDS = [...(['postgres', 'mysql', 'mongodb'] as const).flatMap((s) => (['host', 'port', 'user', 'password', 'database', 'url'] as const).map((p) => `${s}.${p}` as const)), 'redis.host', 'redis.port', 'redis.url', 'true', 'false'] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];
export const isValueKind = (x: unknown): x is ValueKind => (VALUE_KINDS as readonly unknown[]).includes(x);
export const serviceOf = (kind: ValueKind): Service | undefined => (kind.includes('.') ? (kind.split('.')[0] as Service) : undefined);
export function valueAs(kind: ValueKind): string {
  const [service, part] = kind.split('.') as [string, string | undefined];
  if (!part) return kind;
  if (service === 'redis') return part === 'host' ? '127.0.0.1' : part === 'port' ? '6379' : served('REDIS_URL', ['redis'])!;
  return served(`${service.toUpperCase()}_${part.toUpperCase()}`, [service as Service])!;
}

// What the VM's own services stand in for: an example's address for them would point at nothing there.
const servedBy = (name: string, services: Service[]) => served(name.toUpperCase(), services) !== undefined;

// The VM's own address for a database another address names.
function databaseAt(url: string, services: Service[]): string | undefined {
  const kind = /^(postgres(?:ql)?|rediss?|mysql|mariadb|mongodb(?:\+srv)?):\/\//i.exec(url)?.[1]!.toLowerCase();
  return !kind ? undefined : kind.startsWith('postgres') ? served('POSTGRES_URL', services) : kind.startsWith('redis') ? served('REDIS_URL', services) : kind.startsWith('mongodb') ? served('MONGODB_URL', services) : served('MYSQL_URL', services);
}

const STORE_CLIENT = ['minio', '@aws-sdk/client-s3', 'aws-sdk', 'nestjs-minio-client', 'nestjs-minio'];
const STORE = /^(?:MINIO|S3|AWS|R2|SPACES|STORAGE|OBJECT_STORAGE|FILE_STORAGE)_(?:\w+_)?(?:(ENDPOINT(?:_UR[LI](?:_S3)?)?|END_POINT|HOST)|(PORT)|((?:USE_)?(?:SSL|TLS|SECURE)))$/;
// Points an app's file store at the one Trimates runs in the VM, where a setting says where it is. Without one it is
// Amazon's own, whose address no setting changes.
function storeFor(deps: ReadonlySet<string>, env: Map<string, EnvVar>, read: Map<string, string>, avoid: number[]): Store | undefined {
  if (!STORE_CLIENT.some((d) => deps.has(d))) return undefined;
  const at = [...new Set([...env.keys(), ...read.keys()])].flatMap((name) => { const m = STORE.exec(name); return m ? [{ name, kind: m[1] ? ('end' as const) : m[2] ? ('port' as const) : ('ssl' as const) }] : []; });
  const ends = at.filter((a) => a.kind === 'end');
  if (!ends.length) return undefined;
  const alone = at.some((a) => a.kind === 'port') || (deps.has('minio') && !STORE_CLIENT.slice(1, 3).some((d) => deps.has(d)));
  const said = [...at.filter((a) => a.kind === 'port').map((a) => env.get(a.name)?.value), ...ends.map((e) => /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|minio):(\d+)/.exec(env.get(e.name)?.value ?? '')?.[1])].map(Number);
  const port = [...said, 9000, 9100].find((n) => Number.isInteger(n) && n > 1024 && n < 65536 && !avoid.includes(n))!;
  const put = (name: string, value: string) => env.set(name, { name, value, from: env.get(name)?.from ?? read.get(name) ?? '' });
  // In the form the project writes it: a whole address, a host with its port, or a host alone.
  const address = (name: string) => {
    const was = env.get(name)?.value ?? '';
    const made = !was || was === madeUpValue(name, []);
    if (made ? !alone : /^https?:\/\//.test(was)) return `http://127.0.0.1:${port}`;
    return /:\d+$/.test(was) ? `127.0.0.1:${port}` : '127.0.0.1';
  };
  for (const a of at) put(a.name, a.kind === 'port' ? String(port) : a.kind === 'ssl' ? 'false' : address(a.name));
  return { port, name: ends[0]!.name };
}

function envVar(name: string, example: string | undefined, from: string, services: Service[]): EnvVar {
  const plain = /^(?:true|false|yes|no|on|off|\d{1,6})$/i.test(example ?? '') && !SECRET_ITSELF.test(name.toUpperCase());
  const own = databaseAt(example ?? '', services);
  if (own !== undefined) return { name, value: own, from };
  if (example !== undefined && weakens(name, example)) return { name, value: strongValue(name) ?? madeUpValue(name, services), from };
  const keep = example !== undefined && example !== '' && (plain || !SECRET.test(name)) && PRINTABLE.test(example) && !servedBy(name, services);
  return { name, value: keep ? example : madeUpValue(name, services), from };
}

// A setting its schema gives a default or calls optional: TypeBox, zod and envalid.
const OPTIONAL_IN_SCHEMA = /\b([A-Z_][A-Z0-9_]{0,127})\s*:\s*(?:Type\.Optional\(|z\b[^,;\n]{0,200}?\.(?:optional|default|nullish)\(|(?:str|bool|num|port|url|host|email|json)\(\s*\{[^}]{0,200}?\bdefault\b)/g;

// A place in the image is no secret, though what it is the place of may be.
const A_PLACE = /(?:_DIR|_FOLDER|_FILE|(?:KEY|KEYS|CERT|CREDENTIALS)_PATH)$/;

type Code = { env: Map<string, string>; tested: Set<string>; numbers: Set<string>; asked: Set<string>; bindingReads: Map<string, string>; readsPort: boolean; listenPort?: number };

// A read the code tests or gives a fallback: the app runs without the setting, and a made-up value would switch
// on what it guards, such as reading a certificate from a path that is not there. A negated test is how an app
// demands a setting, so it is not one.
const TESTED_AFTER = /^\s*(?:&&|\|\|=?|\?\?=?|\?\.|\?(?!\?)|[!=]==?)/;
// (process.env.X as string) || 'y': the same, through a type TypeScript gives it.
const CAST = /^\s+as\s+[\w.]+(?:\s*\|\s*\w+)*\s*/;
const TESTED_BEFORE = /\bif\s*\(\s*$/;
const TESTED_CLOSE = /^\s*\)/;
const IN_COMMENT = /^\s*(?:\*|\/\/|\/\*)/;

function readCode(repo: Repo, files: string[]): Code {
  const code: Code = { env: new Map(), tested: new Set(), numbers: new Set(), asked: new Set(), bindingReads: new Map(), readsPort: false };
  const read = (text: string, m: RegExpMatchArray, name: string, file: string) => {
    if (IN_COMMENT.test(text.slice(text.lastIndexOf('\n', m.index!) + 1, m.index))) return;
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 40);
    // Set by the code: no read, and with a value written there none the app lacks.
    if (/^\s*=(?![=>])/.test(after)) {
      if (/^\s*=\s*(?:['"`][^'"`]|\d)/.test(after)) code.tested.add(name);
      return;
    }
    add(code.env, name, file);
    test(text, m, name);
  };
  const test = (text: string, m: RegExpMatchArray, name: string) => {
    const before = text.slice(Math.max(0, m.index! - 12), m.index);
    let after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 80);
    const cast = CAST.exec(after)?.[0];
    // The bracket is the cast's own only when no name stands before it, as a call's does.
    if (cast) after = after.slice(cast.length).replace(/(?:^|[^\w$)\]\s])\s*\($/.test(before) ? /^\)/ : /^(?!)/, '');
    const wide = text.slice(Math.max(0, m.index! - 40), m.index);
    (/\b(?:Number|parseInt|parseFloat)\(\s*$/.test(wide) ? code.numbers : /(?:(?<!!)!|\bBoolean\()\s*$/.test(wide) ? new Set<string>() : code.asked).add(name);
    if (TESTED_AFTER.test(after) || (TESTED_BEFORE.test(before) && TESTED_CLOSE.test(after))) code.tested.add(name);
  };
  const add = (into: Map<string, string>, name: string, file: string) => {
    if (!NOT_ENV.test(name) && !into.has(name) && into.size < MAX_NAMES) into.set(name, file);
  };
  repo.load(files);
  for (const file of files) {
    const text = repo.read(file);
    if (text === undefined || text.length > MAX_SOURCE_BYTES) continue;
    for (const m of text.matchAll(/\bprocess\.env(?:\.([A-Z_][A-Z0-9_]*)\b|\[\s*(['"])([A-Z_][A-Z0-9_]*)\2\s*\])/g)) read(text, m, m[1] ?? m[3]!, file);
    for (const m of text.matchAll(/\{((?:[^{}]|\{[^{}]*\})*)\}\s*=\s*process\.env\b(?!\s*[.[?])/g)) {
      for (const n of m[1]!.replace(/\/\/.*$/gm, '').matchAll(/(?:^|,)\s*([A-Z_][A-Z0-9_]*)\s*(?::\s*[\w$]+\s*)?(=)?/g)) {
        add(code.env, n[1]!, file);
        if (n[2]) code.tested.add(n[1]!);
      }
    }
    for (const m of text.matchAll(/\bimport\.meta\.env\.([A-Z_][A-Z0-9_]*)\b/g)) if (!VITE_BUILTIN.has(m[1]!)) read(text, m, m[1]!, file);
    for (const m of text.matchAll(/\bDeno\.env\.get\(\s*(['"])([A-Z_][A-Z0-9_]*)\1\s*\)/g)) read(text, m, m[2]!, file);
    for (const m of text.matchAll(/(?<!process\.)(?<!meta\.)(?<![\w$])env\.([A-Z_][A-Z0-9_]*)\b/g)) {
      add(code.bindingReads, m[1]!, file);
      test(text, m, m[1]!);
    }
    for (const m of text.matchAll(OPTIONAL_IN_SCHEMA)) code.tested.add(m[1]!);
    if (/\b(?:process\.)?env(?:\.PORT\b|\[\s*['"]PORT['"]\s*\])/.test(text)) code.readsPort = true;
    if (code.listenPort === undefined) {
      const m = /\.listen\(\s*(\d{2,5})\s*[,)]|\.listen\(\s*\{[^}]{0,500}?\bport\s*:\s*(\d{2,5})\b|\bserve\(\s*\{[^}]{0,500}?\bport\s*:\s*(\d{2,5})\b/.exec(text);
      const n = Number(m?.[1] ?? m?.[2] ?? m?.[3]);
      if (isPort(n)) code.listenPort = n;
    }
  }
  return code;
}

// The hosts its code names in a file that sends requests, for the person to know which one it stopped for. Never one
// of this Mac, of a sample, or of a schema or licence nobody fetches.
const SENDS = /\bfetch\s*\(|\baxios\b|\bgot\s*[.(]|\bundici\b|\bhttps?\.(?:get|request)\s*\(/;
const NOT_FETCHED = /^(?:localhost|.*\.(?:local|localhost|internal|test|example|invalid))$|(?:^|\.)(?:example\.(?:com|org|net)|w3\.org|schema\.org|json-schema\.org|github\.com)$/;
function reachesIn(repo: Repo, files: string[]): Reach[] {
  const out: Reach[] = [];
  for (const file of files) {
    const text = repo.read(file);
    if (text === undefined || text.length > MAX_SOURCE_BYTES || !SENDS.test(text)) continue;
    for (const m of text.matchAll(/['"`]https:\/\/([a-z0-9][a-z0-9.-]{1,200}\.[a-z]{2,24})(?=[/'"`:?])/gi)) {
      const host = m[1]!.toLowerCase();
      if (NOT_FETCHED.test(host) || out.some((r) => r.host === host)) continue;
      out.push({ host, file, line: text.slice(0, m.index).split('\n').length });
      if (out.length >= 10) return out;
    }
  }
  return out;
}

function portIn(text: string): number | undefined {
  const m = /(?:^|[\s"'&;])(?:--port[=\s]+|-p[=\s]*|PORT=)(\d{2,5})\b/.exec(text);
  const n = Number(m?.[1]);
  return isPort(n) ? n : undefined;
}

function frameworkPort(text: string, viteConfigPort: number | undefined): number | undefined {
  if (/\bvite\s+preview\b/.test(text)) return 4173;
  if (/\bastro\s+(?:dev|start|preview)\b/.test(text)) return 4321;
  if (/\bvite(?!\s+build)\b|\breact-router\s+dev\b|\bremix\s+vite:dev\b/.test(text)) return viteConfigPort ?? 5173;
  return undefined;
}

const run = (pm: Pm, script: string) => (pm === 'yarn' ? `corepack yarn ${script}` : pm === 'bun' ? `bun run ${script}` : `${pm === 'npm' ? 'npm' : 'corepack pnpm'} ${script === 'start' ? 'start' : `run ${script}`}`);
const tool = (pm: Pm, command: string) => (pm === 'npm' ? `npx ${command}` : pm === 'bun' ? `bun run ${command}` : pm === 'pnpm' ? `corepack pnpm exec ${command}` : `corepack yarn run ${command}`);
const oneLine = (s: string) => s.length > 0 && s.length <= MAX_COMMAND && PRINTABLE.test(s);
const shellWord = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

// Docker's CMD and ENTRYPOINT as the one line they would run, from the last of each (the final stage's).
function dockerStart(text: string): { line: string; which: string } | undefined {
  let cmd: string | string[] | undefined;
  let entry: string | string[] | undefined;
  for (const raw of shortLines(text.replace(/\\\r?\n/g, ' ')).slice(0, 2000)) {
    const m = /^\s*(CMD|ENTRYPOINT)\s(.*)$/i.exec(raw);
    if (!m || !m[2]!.trim()) continue;
    let v: string | string[] = m[2]!.trim();
    if (v.startsWith('[')) {
      try {
        const a = JSON.parse(v) as unknown;
        if (!Array.isArray(a) || !a.every((x) => typeof x === 'string')) continue;
        v = a;
      } catch {
        continue;
      }
    }
    if (m[1]!.toUpperCase() === 'CMD') cmd = v;
    else entry = v;
  }
  const line = (v: string | string[]) => (typeof v === 'string' ? v : v.map(shellWord).join(' '));
  if (entry !== undefined) return { line: typeof entry === 'string' || cmd === undefined ? line(entry) : `${line(entry)} ${line(cmd)}`.trim(), which: 'ENTRYPOINT' };
  return cmd === undefined ? undefined : { line: line(cmd), which: 'CMD' };
}

// The project's own build scripts an image runs before its command, in order.
function dockerBuilds(text: string, scripts: Record<string, string>, which: RegExp): string[] {
  const out: string[] = [];
  for (const raw of shortLines(text.replace(/\\\r?\n/g, ' ')).slice(0, 2000)) {
    if (!/^\s*RUN\s/i.test(raw)) continue;
    for (const m of raw.matchAll(/\b(?:npm run|pnpm(?: run)?|yarn(?: run)?|bun run)\s+([\w:.-]{1,60})/g)) {
      const name = m[1]!;
      if (which.test(name) && scripts[name] !== undefined && !UNSAFE.test(scripts[name]!) && !out.includes(name) && out.length < 5) out.push(name);
    }
  }
  return out;
}

export const PLAIN_FOLDER = /^(?=.{1,120}$)[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._@-]+)*$/;
export const NOT_PLAIN = 'a folder whose name is not a plain path';

// A server listens, or is started by a helper that does. One that is not seen to may still do it in a package it
// uses, so this only casts doubt: it never says by itself that nothing listens.
// Its entry files first, so that one of very many files is not past what is read.
const ENTRY = /(?:^|\/)(?:server|main|index|app|www|start)\.[cm]?[jt]sx?$/;
const byEntry = (files: string[]) => {
  const own = files.filter((f) => SOURCE.test(f) && !NOT_SOURCE.test(f));
  return [...own.filter((f) => ENTRY.test(f)), ...own.filter((f) => !ENTRY.test(f))].slice(0, MAX_SOURCE_FILES);
};
const TOOL_SETTINGS = /(?:^|\/)\.[^/]+\/|(?:^|\/)(?:jest|vitest|vite|eslint|prettier|babel|commitlint)[\w.-]*\.[cm]?[jt]s$|\.(?:config|setup)\.[cm]?[jt]s$/;
const PAGE_SERVER = /\bng\s+serve\b|\breact-scripts\s+start\b|\bwebpack(?:-dev-server\b|\s+serve\b)|(?:^|[\s"'&|;])vite(?!-|\s+build)\b/;
const TOOL_SERVER = /\b(?:storybook\s+dev|start-storybook|expo\s+start)\b/;
const LISTENS = /\.listen\s*\(|\bserve\s*\(|\bstart\w{0,40}Server\s*\(|\b(?:app|server)\.start\s*\(/;
const RUNS_FILE = /^\s*(?:cross-env\s+)?(?:[A-Z_][A-Z0-9_]*=\S*\s+)*(?:node|tsx|ts-node|nodemon)\s+(?:watch\s+)?(?:-{1,2}[\w-]+\s+)*([\w./-]{1,200})\s*$/;
const SERVES_ANYWAY = 'if it does serve, put the command that starts it in TRIMATES.md, under ## Start command';
const LIBRARY = `a library: its package.json says it is published for other code to import, and no script starts it; ${SERVES_ANYWAY}`;
const COMMAND_LINE = `a command-line tool: its package.json publishes a command, and no script starts a server; ${SERVES_ANYWAY}`;

type Start = { start: string; confidence: Confidence; from: string; text: string; build?: string; mayFail?: true; which?: string };

// A command that runs a file under a build's output folder needs the build first, which a start script carries
// itself but a Procfile line, a Dockerfile's CMD or package.json's main does not.
// Nothing the repository holds is at a path, or under it, so something has to make it first.
const absent = (repo: Repo, path: string) => !repo.tracked.has(path) && !repo.files.some((f) => f.startsWith(`${path}/`));
const within = (dir: string, rel: string) => {
  const p = posix.normalize(at(dir, rel));
  return p.startsWith('..') || p.startsWith('/') ? undefined : p;
};
// What wrangler is told to serve and the repository does not hold: its entry, or its folder of files.
const notMade = (repo: Repo, dir: string, worker: Wrangler | undefined) => [worker?.main, worker?.assets].some((p) => p !== undefined && !p.startsWith('@') && absent(repo, within(dir, p) ?? p));

const PRODUCTION = ['start:prod', 'start:production', 'prod', 'production', 'serve:prod'];
// A process manager gives the shell back, so what it started is not what the VM waits for.
const DETACHED = /\b(?:pm2|forever)\s+(?!-runtime)|\bpm2-(?!runtime)|\bdocker\b|\bdeploy\b/;
const BUILT_OUTPUT = /(?:^|[\s'"=])(?:\.\/)?(?:dist|build|out|\.output|lib)\//;

function findStart(repo: Repo, dir: string, pkg: Pkg | undefined, pm: Pm, worker: Wrangler | undefined, hasWrangler: boolean, framework: string | undefined, saved: string | undefined, files: string[], nestCli: boolean): Start | { why: string } | undefined {
  // A run saves the command it read, alone: the same command read again still needs the build it came with.
  if (saved !== undefined && oneLine(saved)) {
    const read = findStart(repo, dir, pkg, pm, worker, hasWrangler, framework, undefined, files, nestCli);
    if (read && !('why' in read) && read.start === saved) return { ...read, confidence: 'saved', from: 'TRIMATES.md' };
  }
  const found = startOf(repo, dir, pkg, pm, worker, hasWrangler, framework, saved, files, nestCli);
  const build = pkg?.scripts?.build;
  // A build that only checks the types makes nothing an app run from its source needs.
  if (found && !('why' in found) && found.build !== undefined && /^\s*(?:tsc|nest\s+build)\b[^&|;]*$/.test(build ?? '') && RUNS_FILE.exec(found.text)?.[1]?.match(/\.[cm]?tsx?$/)) {
    const { build: _, ...rest } = found;
    return rest;
  }
  // wrangler dev runs what its main names: when that is in what the build writes, and not in the repository,
  // wrangler finds nothing there until the build has run.
  const main = worker?.main && posix.normalize(worker.main).replace(/^\.\//, '');
  const builtMain = Boolean(main && /\bwrangler\s+dev\b/.test(found && !('why' in found) ? found.text : '') && BUILT_OUTPUT.test(main) && !repo.tracked.has(at(dir, main)))
    || (/\bwrangler\s+dev\b/.test(found && !('why' in found) ? found.text : '') && pkg?.scripts.predev === undefined && notMade(repo, dir, worker));
  if (!found || 'why' in found || found.build !== undefined || found.confidence === 'saved' || build === undefined || UNSAFE.test(build) || !(BUILT_OUTPUT.test(found.text) || builtMain)) {
    if (!found || 'why' in found || found.build !== undefined || found.confidence === 'saved' || build !== undefined) return found;
    // An app run from its source needs no build, and may still read files its image makes first.
    const out = BUILT_OUTPUT.exec(found.text)?.[0].match(/[\w.]+(?=\/$)/)?.[0];
    // One whose output the repository holds starts as it is.
    if (out !== undefined && !found.which && !absent(repo, at(dir, out))) return found;
    const builds = dockerBuilds(repo.read(at(dir, 'Dockerfile')) ?? '', pkg?.scripts ?? {}, out !== undefined ? /build|compile|generate/ : /^(?:code)?gen(?:erate)?(?![a-z])/);
    return builds.length ? { ...found, build: builds.map((b) => run(pm, b)).join(' && '), ...(out === undefined ? { mayFail: true as const } : {}) } : found;
  }
  return { ...found, build: run(pm, 'build') };
}

function startOf(repo: Repo, dir: string, pkg: Pkg | undefined, pm: Pm, worker: Wrangler | undefined, hasWrangler: boolean, framework: string | undefined, saved: string | undefined, files: string[], nestCli: boolean): Start | { why: string } | undefined {
  if (saved !== undefined) return oneLine(saved) ? { start: saved, confidence: 'saved', from: 'TRIMATES.md', text: saved } : { why: 'the start command saved in TRIMATES.md is not one printable line of at most 300 characters' };
  const scripts = pkg?.scripts ?? {};
  const script = (name: string, build?: boolean): Start | { why: string } => {
    const text = scripts[name]!;
    if (UNSAFE.test(text)) return { why: `its ${name} script has a line break or control character, which Trimates does not run` };
    if (build && UNSAFE.test(scripts.build ?? '')) return { why: 'its build script has a line break or control character, which Trimates does not run' };
    return { start: run(pm, name), confidence: 'read', from: `package.json's ${name} script`, text, ...(build && scripts.build !== undefined ? { build: run(pm, 'build') } : {}) };
  };
  if (worker) {
    const s = ['dev', 'start'].find((n) => /\bwrangler\s+dev\b/.test(scripts[n] ?? ''));
    if (s) return script(s);
    // Its entry is in a framework's own folder, such as .open-next, which the plain build script often does not
    // make: the project's dev script is how it runs from source.
    if (notMade(repo, dir, worker) && [worker.main, worker.assets].some((p) => p !== undefined && /^(?:\.\/)?\.\w/.test(p)) && scripts.dev !== undefined && !WATCH_ONLY.test(scripts.dev)) return script('dev');
    if (hasWrangler) return { start: tool(pm, 'wrangler dev'), confidence: 'read', from: worker.file, text: 'wrangler dev' };
  }
  const daily = scripts.start ?? scripts.dev;
  const live = PRODUCTION.find((n) => scripts[n] !== undefined && !developed(scripts[n]) && !DETACHED.test(scripts[n]));
  if (live && daily !== undefined && developed(daily)) return script(live, true);
  if (scripts.start !== undefined) return script('start', true);
  if (scripts.dev !== undefined && !(pkg && WATCH_ONLY.test(scripts.dev) && !/[&|;]/.test(scripts.dev))) return script('dev');
  if (scripts.serve !== undefined) return script('serve');
  const procfile = shortLines(repo.read(at(dir, 'Procfile'))).find((l) => l.startsWith('web:'))?.slice(4).trim();
  if (procfile !== undefined) return oneLine(procfile) ? { start: procfile, confidence: 'read', from: 'Procfile', text: procfile } : { why: "its Procfile's web line is not one printable line of at most 300 characters" };
  const docker = dockerStart(repo.read(at(dir, 'Dockerfile')) ?? '');
  if (docker) return oneLine(docker.line) ? { start: docker.line, confidence: 'guess', from: `a guess from Dockerfile's ${docker.which}`, text: docker.line, which: docker.which } : { why: `its Dockerfile's ${docker.which} is not one printable line of at most 300 characters` };
  if (live) return script(live, true);
  const dev = framework && (framework !== 'vite' || repo.tracked.has(at(dir, 'index.html'))) && DEV_SERVER[framework];
  if (dev && (framework !== 'nest' || (nestCli && repo.tracked.has(at(dir, 'src/main.ts'))))) return { start: tool(pm, dev), confidence: 'guess', from: `a guess from the ${framework} dependency`, text: dev };
  const main = pkg?.main && posix.normalize(pkg.main).replace(/^\.\//, '');
  if (main && pkg!.bins.some((b) => posix.normalize(b).replace(/^\.\//, '') === main)) return { why: COMMAND_LINE };
  if (pkg?.published) return { why: LIBRARY };
  if (main && SERVER_DEPS.some((d) => pkg!.deps.has(d)) && /^[\w./-]{1,200}$/.test(main) && !main.startsWith('..') && (repo.tracked.has(at(dir, main)) || (BUILT_OUTPUT.test(main) && scripts.build !== undefined))) {
    const start = `${pm === 'bun' ? 'bun' : 'node'} ${main}`;
    return { start, confidence: 'guess', from: "a guess from package.json's main", text: start };
  }
  if (SERVER_DEPS.some((d) => pkg?.deps.has(d))) {
    const tops = files.filter((f) => dirOf(f) === dir && (pm === 'bun' ? SOURCE : /\.[cm]?js$/).test(f) && !NOT_SOURCE.test(f) && /^[\w.-]{1,100}$/.test(posix.basename(f)));
    const listen = tops.filter((f) => /^(?!\s*(?:\/\/|\*)).*\.listen\s*\(/m.test(repo.read(f) ?? ''));
    if (listen.length === 1) {
      const file = posix.basename(listen[0]!);
      const start = `${pm === 'bun' ? 'bun' : 'node'} ${file}`;
      return { start, confidence: 'guess', from: `a guess from ${file}, the one file at the top that listens`, text: start };
    }
  }
  return undefined;
}

function handsOff(scripts: Record<string, string>): string | undefined {
  const serving = ['start', 'dev', 'serve'].filter((s) => scripts[s] !== undefined);
  if (!serving.length) return undefined;
  const follow = (text: string) => {
    const m = /^\s*(?:npm|pnpm|yarn)\s+(?:run\s+)?([\w:.-]+)\s*$/.exec(text);
    return m && scripts[m[1]!] !== undefined && !serving.includes(m[1]!) ? scripts[m[1]!]! : text;
  };
  const texts = serving.map((s) => follow(scripts[s]!));
  // A start that is one command of a workspace starts that one, and dev may well run it beside others.
  const one = scripts.start !== undefined && !/[&|;]/.test(texts[0]!) && /(?:^|\s)(?:-w|--workspace|-F|--filter)[\s=]/.test(texts[0]!);
  if (!one && !texts.every((t) => HANDS_OFF.test(t))) return undefined;
  const t = texts[0]!;
  const target = /(?:^|\s)(?:-w|--workspace|-F|--filter)[\s=]+['"]?([@\w./*-]{1,100})/.exec(t)?.[1] ?? /\b(turbo|nx|lerna)\b/.exec(t)?.[1] ?? (/(?:^|\s)(?:-r|--recursive)\b/.test(t) ? 'every workspace' : undefined);
  return `its ${serving[0]} script hands off to ${target ?? 'other folders'}`;
}

function servicesOf(repo: Repo, dir: string, pkg: Pkg | undefined, owned: string[], exampleDb: string | undefined) {
  const deps = pkg?.all ?? new Set<string>();
  const has = (...names: string[]) => names.some((n) => deps.has(n));
  const services = new Set<Service>();
  const unsupported = new Set<string>();
  const usesPrisma = has('prisma', '@prisma/client');
  const schemas = usesPrisma ? owned.filter((f) => f.endsWith('.prisma')).slice(0, 20) : [];
  for (const f of schemas) {
    const provider = /datasource\s+\w+\s*\{[^}]*?\bprovider\s*=\s*"(\w+)"/.exec(repo.read(f) ?? '')?.[1];
    if (provider === 'postgresql' || provider === 'postgres') services.add('postgres');
    else if (provider === 'mysql') services.add('mysql');
    else if (provider === 'mongodb') services.add('mongodb');
    else if (provider === 'sqlserver') unsupported.add('SQL Server');
    else if (provider === 'cockroachdb') unsupported.add('CockroachDB');
  }
  if (has('pg', 'postgres', 'pg-promise') || (has('drizzle-orm', 'knex', 'typeorm', 'sequelize') && has('pg', 'postgres'))) services.add('postgres');
  if (has('ioredis', 'redis', 'bullmq')) services.add('redis');
  if (has('mysql2', 'mysql', 'mariadb')) services.add('mysql');
  if (has('mongodb', 'mongoose')) services.add('mongodb');
  if (exampleDb && /^postgres(?:ql)?:/i.test(exampleDb)) services.add('postgres');
  // A compose file in a folder above names the databases of every app below it, so it counts only for an app
  // that talks to some database.
  const dbClient = usesPrisma || services.size > 0 || unsupported.size > 0 || has('drizzle-orm', 'knex', 'typeorm', 'sequelize', '@mikro-orm/core');
  for (let d: string | undefined = dir; d !== undefined; d = d === '' ? undefined : dirOf(d)) {
    // Read as the start commands beside it are, from the folder as it is: a section just written counts.
    for (const named of servicesIn(readOwn(join(repo.top, at(d, 'TRIMATES.md'))))) services.add(named);
    if (d !== dir && !dbClient) continue;
    for (const f of COMPOSE_FILES) {
      for (const m of (repo.read(at(d, f)) ?? '').matchAll(/^\s*image:\s*['"]?([\w./-]+)/gm)) {
        const image = m[1]!.split('/').pop()!;
        if (image.startsWith('postgres')) services.add('postgres');
        else if (image.startsWith('redis')) services.add('redis');
        else if (image.startsWith('mysql') || image.startsWith('mariadb')) services.add('mysql');
        else if (/^mongo(?:db.*)?$/.test(image)) services.add('mongodb');
      }
    }
  }
  return { services: (['postgres', 'redis', 'mysql', 'mongodb'] as Service[]).filter((s) => services.has(s)), unsupported: [...unsupported].sort(), prisma: schemas.length > 0 };
}

// commit: the one the run checks out and the VM is given. Only TRIMATES.md, the person's own word, is read from the
// folder as it is.
// Settings files held only as an example, for the tool that looks for them by name or the script or code beside
// them that names them. Never an .env or .dev.vars: those are made value by value.
// The files node-config reads when no environment is named.
const NODE_CONFIG_FILE = /^(?:default|development|local|local-development)\.(?:json5?|ya?ml|toml|[cm]?[jt]s)$/;
// The settings in one that name a database the VM runs, for NODE_CONFIG, which node-config puts over its files.
function ownDatabases(x: unknown, services: Service[], depth = 0): unknown {
  if (typeof x === 'string') return databaseAt(x, services);
  if (!x || typeof x !== 'object' || Array.isArray(x) || depth > 5) return undefined;
  const o = x as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o).slice(0, 200)) {
    const own = ownDatabases(v, services, depth + 1);
    if (own !== undefined) out[k] = own;
  }
  const said = `${String(o.driver ?? o.dialect ?? o.client ?? o.type ?? '')} ${String(o.port ?? '')}`;
  const kind = /mysql|mariadb|\b3306\b/i.test(said) ? 'mysql' : /postgres|\bpg\b|\b5432\b/i.test(said) ? 'postgres' : undefined;
  if (kind && services.includes(kind) && typeof o.host === 'string') {
    out.host = '127.0.0.1';
    if ('port' in o) out.port = kind === 'mysql' ? 3306 : 5432;
    for (const k of ['user', 'username', 'password', 'database']) if (k in o) out[k] = 'app';
  }
  return Object.keys(out).length ? out : undefined;
}
const EXAMPLE = /^(?:(.+\.(?:toml|jsonc?|ya?ml|[cm]?[jt]s))\.(?:example|sample|template|dist)|(.+)\.(?:example|sample)(\.(?:toml|jsonc?|ya?ml|[cm]?[jt]s)))$/;
function examplesIn(repo: Repo, pkgs: Map<string, Pkg | undefined>, owned: Map<string, string[]>): Example[] {
  const out: Example[] = [];
  for (const [dir, files] of owned) {
    const mine: Example[] = [];
    for (const from of files) {
      const m = EXAMPLE.exec(posix.basename(from));
      if (!m || !PLAIN_FOLDER.test(from) || posix.basename(from).startsWith('.')) continue;
      const to = at(dirOf(from), m[1] ?? `${m[2]}${m[3]}`);
      if (!repo.tracked.has(to) && !mine.some((e) => e.to === to)) mine.push({ from, to });
    }
    if (!mine.length) continue;
    const texts = Object.values(pkgs.get(dir)?.scripts ?? {});
    const sources = files.filter((f) => SOURCE.test(f) && !NOT_SOURCE.test(f)).slice(0, MAX_SOURCE_FILES);
    repo.load(sources);
    texts.push(...sources.map((f) => repo.read(f) ?? '').filter((t) => t.length <= MAX_SOURCE_BYTES));
    for (const e of mine.slice(0, 20)) {
      const name = posix.basename(e.to);
      const byConfig = pkgs.get(dir)?.deps.has('config') && dirOf(e.to) === at(dir, 'config') && NODE_CONFIG_FILE.test(name);
      const byTool = byConfig || WRANGLER_FILES.includes(name) && !WRANGLER_FILES.some((f) => repo.tracked.has(at(dirOf(e.to), f)));
      if (byTool || (!WRANGLER_FILES.includes(name) && texts.some((t) => t.includes(name)))) out.push(e);
    }
  }
  return out.sort((a, b) => (a.from < b.from ? -1 : 1)).slice(0, 20);
}

// alone: the folders the person gave a start command for now, each an app of its own whatever else serves it.
export function findApps(root: string, scope: string, saved: Record<string, string>, commit: string = 'HEAD', alone: readonly string[] = []): AppsFound {
  const found: AppsFound = { apps: [], skipped: [] };
  const repo = openRepo(root, commit);
  const s = posix.normalize(scope || '.').replace(/^\.\/?|\/$/g, '');
  if (!repo) return { ...found, unread: true };
  if (s.startsWith('..') || s.startsWith('/')) return found;
  // What is skipped is said to the model: a folder name that is not a plain path is never said, as it could
  // carry words meant for it.
  // A folder skipped for where it sits counts against its own share, so many examples never crowd out why an
  // app of the repository's own was not started.
  let placed = 0;
  const whys = new Map<string, string>();
  const skip = (dir: string, why: string, where = false) => {
    if (inside(dir, s) && !where) whys.set(dir, why);
    if (!inside(dir, s) || found.skipped.length >= MAX_SKIPPED * 2 || (where ? placed >= MAX_SKIPPED : found.skipped.length - placed >= MAX_SKIPPED)) return;
    if (where) placed++;
    found.skipped.push({ dir: dir && !PLAIN_FOLDER.test(dir) ? NOT_PLAIN : dir, why });
  };

  const candidates = new Set<string>();
  for (const f of repo.files) {
    const name = posix.basename(f);
    if (name !== 'package.json' && !WRANGLER_FILES.includes(name)) continue;
    const dir = dirOf(f);
    const part = skipPart(f);
    if (part) {
      if (name === 'package.json' && part !== 'node_modules') skip(dir, `it is inside a ${part} folder, which holds no app of the repository's own`, true);
      continue;
    }
    candidates.add(dir);
  }
  const dirs = [...candidates].sort().slice(0, MAX_CANDIDATES);
  const pkgs = new Map<string, Pkg | undefined>();
  repo.load(dirs.map((d) => at(d, 'package.json')));
  for (const d of dirs) if (repo.tracked.has(at(d, 'package.json'))) pkgs.set(d, readPkg(repo.read(at(d, 'package.json'))));

  const workspaces = new Map<string, string[]>();
  for (const d of dirs) {
    const patterns = [...(pkgs.get(d)?.workspaces ?? []), ...pnpmPackages(repo.read(at(d, 'pnpm-workspace.yaml')) ?? '')];
    if (patterns.length) workspaces.set(d, patterns);
  }
  const workspaceOf = (d: string) => {
    let best: string | undefined;
    for (const w of workspaces.keys()) if (w !== d && inside(d, w) && (best === undefined || w.length > best.length)) best = w;
    return best;
  };

  const owned = new Map<string, string[]>(dirs.map((d) => [d, []]));
  for (const f of repo.files) {
    if (skipPart(f)) continue;
    for (let d: string | undefined = dirOf(f); d !== undefined; d = d === '' ? undefined : dirOf(d)) {
      const list = owned.get(d);
      if (list) {
        list.push(f);
        break;
      }
    }
  }

  // How the repository installs itself where it says so: its CI, Dockerfiles and README. Only npm's
  // --legacy-peer-deps is taken from there, never a command; a .npmrc in the repository reaches npm by itself.
  const SAYS_HOW = /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.circleci\/config\.ya?ml|\.gitlab-ci\.ya?ml|azure-pipelines\.ya?ml|(?:.+\/)?Dockerfile[^/]*|README\.md)$/;
  let peers: string | null | undefined;
  const LEGACY = /\bnpm_config_legacy_peer_deps\s*[:=\s]\s*['"]?true\b|\bnpm config set legacy-peer-deps[=\s]+true\b/i;
  const legacyPeers = () =>
    (peers ??=
      [...repo.tracked]
        .filter((f) => SAYS_HOW.test(f))
        .slice(0, 50)
        .find((f) =>
          shortLines(repo.read(f)).some((l) => {
            const i = l.search(/\bnpm (?:ci|install|i)\b/);
            return (i >= 0 && l.includes('--legacy-peer-deps', i)) || LEGACY.test(l);
          }),
        ) ?? null);
  // Of two managers' lockfiles, one is often left over: the one the project's CI installs with is kept up to date.
  let ciFile: string | undefined;
  const ciManager = (held: Pm[]): Pm | undefined => {
    ciFile = undefined;
    if (held.length < 2) return undefined;
    const used = new Set<Pm>();
    for (const f of [...repo.tracked].filter((x) => SAYS_HOW.test(x) && /\.ya?ml$/.test(x)).slice(0, 50))
      for (const l of shortLines(repo.read(f)))
        for (const m of l.matchAll(/\b(npm|pnpm|yarn|bun)\s+(?:ci|install|i)\b(?!\s+(?:-g|--global)\b)/g)) {
          used.add(m[1] as Pm);
          if (held.includes(m[1] as Pm)) ciFile ??= f;
        }
    const known = held.filter((m) => used.has(m));
    return known.length === 1 ? known[0] : undefined;
  };
  const installs = new Map<string, { pm: Pm; install?: string; egress: Set<string>; installsAs?: string; github: GitHubDeps }>();
  const installAt = (d: string) => {
    let r = installs.get(d);
    if (r) return r;
    const has = (f: string) => repo.tracked.has(at(d, f));
    const pkg = pkgs.get(d);
    const manager = /^(npm|pnpm|yarn|bun)@/.exec(pkg?.packageManager ?? '')?.[1] as Pm | undefined;
    const byCi = manager ? undefined : ciManager(LOCKS.filter(([, files]) => files.some(has)).map(([m]) => m));
    // The project's own word first, then its lockfile, then what only one manager installs: npm cannot install
    // workspace: dependencies.
    const linked = pkg?.linked || [...pkgs].some(([p, x]) => x?.linked && inside(p, d));
    const pm: Pm =
      manager ??
      byCi ??
      (has('package-lock.json') || has('npm-shrinkwrap.json')
        ? 'npm'
        : has('pnpm-lock.yaml')
          ? 'pnpm'
          : has('yarn.lock')
            ? 'yarn'
            : has('bun.lock') || has('bun.lockb')
              ? 'bun'
              : has('pnpm-workspace.yaml') || linked
                ? 'pnpm'
                : 'npm');
    // Its own lockfile: one of another manager's is no lock for this one.
    const locked = LOCKS.find(([m]) => m === pm)![1].some(has);
    const install = !repo.tracked.has(at(d, 'package.json'))
      ? undefined
      : pm === 'bun'
        ? `bun install${locked ? ' --frozen-lockfile' : ''}`
      : pm === 'npm'
        ? `${locked ? 'npm ci' : 'npm install'}${legacyPeers() ? ' --legacy-peer-deps' : ''}`
        : pm === 'pnpm'
          ? locked ? 'corepack pnpm install --frozen-lockfile' : 'corepack pnpm install'
          : locked ? `corepack yarn install ${has('.yarnrc.yml') ? '--immutable' : '--frozen-lockfile'}` : 'corepack yarn install';
    const egress = new Set(['registry.npmjs.org', ...(pm === 'yarn' ? ['repo.yarnpkg.com', 'registry.yarnpkg.com'] : [])]);
    for (const lock of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']) for (const h of lockHosts(lock, repo.read(at(d, lock)))) egress.add(h);
    const peers = install?.includes('--legacy-peer-deps') ? legacyPeers() : null;
    const how = [byCi === pm && ciFile ? ([pm, ciFile] as const) : undefined, peers ? (['--legacy-peer-deps', peers] as const) : undefined].filter((x) => x && PLAIN_FOLDER.test(x[1])).map((x) => `${x![0]}, as ${x![1]} does`).join('; and with ');
    r = { pm, ...(install ? { install } : {}), egress, ...(how ? { installsAs: how } : {}), github: install ? gitHubDeps((f) => repo.read(at(d, f))) : { fetch: [], left: [] } };
    installs.set(d, r);
    return r;
  };

  const examples = examplesIn(repo, pkgs, owned);
  const byName = new Map<string, string>();
  for (const [d, p] of pkgs) if (p?.name) {
    repo.own.add(p.name);
    if (!d || PLAIN_FOLDER.test(d)) byName.set(p.name, d);
  }
  // Each before what loads it. One whose entry the repository holds, or that has no build, needs none.
  const siblingsOf = (dir: string, installDir: string, pm: Pm): Sibling[] => {
    const out: Sibling[] = [];
    const seen = new Set([dir]);
    const add = (d: string, makes: string) => {
      const build = pkgs.get(d)?.scripts.build;
      if (build !== undefined && !UNSAFE.test(build) && PLAIN_FOLDER.test(makes) && out.length < 20) out.push({ dir: d, makes, run: run(pm, 'build') });
    };
    // A Prisma client written into a folder of the project's own is made by no install, and is left out of git.
    const generated = (d: string) => {
      const p = pkgs.get(d);
      if (!p || !(p.all.has('prisma') || p.all.has('@prisma/client'))) return;
      for (const f of (owned.get(d) ?? []).filter((x) => x.endsWith('.prisma')).slice(0, 20)) {
        const output = /\bgenerator\s+\w+\s*\{[^}]{0,2000}?\boutput\s*=\s*"([^"\n]{1,200})"/.exec(repo.read(f) ?? '')?.[1];
        const path = output === undefined ? undefined : within(dirOf(f), output);
        if (path === undefined || !inside(path, d) || path === d || !absent(repo, path)) continue;
        const makes = d ? path.slice(d.length + 1) : path;
        const own = Object.keys(p.scripts).find((n) => /^\s*prisma\s+generate\b[^&|;]*$/.test(p.scripts[n]!) && !UNSAFE.test(p.scripts[n]!) && /^[\w:.-]{1,60}$/.test(n));
        if (PLAIN_FOLDER.test(makes) && out.length < 20) out.push({ dir: d, makes, run: own ? run(pm, own) : tool(pm, 'prisma generate') });
        return;
      }
    };
    // One the app loads by its name need not be in its package.json: the workspace links it all the same.
    const named = () => {
      const files = byEntry(owned.get(dir) ?? []);
      repo.load(files);
      return files.flatMap((f) => [...(repo.read(f) ?? '').matchAll(/['"](@[\w.-]{1,60}\/[\w.-]{1,100})['"]/g)].map((m) => m[1]!)).filter((n) => byName.has(n));
    };
    const visit = (d: string) => {
      generated(d);
      // A workspace root can use a member it does not list, and its scripts then name it (yarn workspace @x/db build).
      const texts = Object.values(pkgs.get(d)?.scripts ?? {}).join('\n').split(/[\s'"=]+/);
      for (const name of new Set([...(pkgs.get(d)?.all ?? []), ...(workspaces.has(d) ? texts.filter((t) => t.startsWith('@')) : []), ...(d === dir ? named() : [])])) {
        const to = byName.get(name);
        if (to === undefined || seen.has(to) || !inside(to, installDir)) continue;
        seen.add(to);
        visit(to);
        const made = (pkgs.get(to)?.entries ?? []).map((e) => posix.normalize(e).replace(/^\.\//, '')).find((e) => /^(?:dist|build|lib|out)\//.test(e) && !e.includes('*') && !e.endsWith('.d.ts') && !repo.tracked.has(at(to, e)));
        if (made) add(to, made);
      }
    };
    visit(dir);
    // A Worker's own settings can serve the files another app of the workspace builds.
    for (const e of examples.filter((x) => /^wrangler\b/.test(posix.basename(x.to)) && inside(dirOf(x.to), dir))) {
      const text = repo.read(e.from) ?? '';
      const assets = assetsOf((e.to.endsWith('.toml') ? readToml(text) : readJsonc(text)) ?? {});
      const path = assets === undefined ? undefined : within(dirOf(e.to), assets);
      const owner = path === undefined ? undefined : dirs.filter((d) => d !== '' && inside(path, d)).sort((a, b) => b.length - a.length)[0];
      if (path !== undefined && owner !== undefined && absent(repo, path) && !out.some((x) => x.dir === owner)) {
        if (!seen.has(owner)) {
          seen.add(owner);
          visit(owner);
        }
        add(owner, path.slice(owner.length + 1));
      }
    }
    return out;
  };

  // The packages of its workspace an app depends on, and those they do: one of them often reads the settings for all.
  const loadedBy = (dir: string, installDir: string): string[] => {
    const out = new Set<string>([dir]);
    for (const d of out) for (const n of pkgs.get(d)?.all ?? []) if (byName.has(n) && inside(byName.get(n)!, installDir) && out.size < 20) out.add(byName.get(n)!);
    return [...out].slice(1);
  };
  // What the example files above an app say, and those in a deploy folder, for the settings it asks for by name alone.
  const examplesAbove = (dir: string) => {
    const places: string[] = [at(dir, 'deploy')];
    for (let d = dir; d !== ''; ) places.push((d = dirOf(d)), at(d, 'deploy'));
    const files = places.flatMap((d) => ENV_EXAMPLES.map((f) => at(d, f))).filter((f) => repo.tracked.has(f));
    return files.map((from) => ({ from, values: new Map(dotenv(repo.read(from))), shapes: exampleShapes(repo.read(from)).shapes }));
  };

  const ports = new Map<string, { port?: number; targets: Set<number> }>();
  const roles = new Map<string, Role>();
  for (const dir of dirs) {
    if (!inside(dir, s)) continue;
    // An app's folder is said to the model and on the Yes/No screen: one whose name is not a plain path is left
    // out, with no question about it.
    if (dir && !PLAIN_FOLDER.test(dir)) {
      skip(dir, 'its folder’s name is not a plain path');
      continue;
    }
    const pkg = pkgs.get(dir);
    const hasPkg = repo.tracked.has(at(dir, 'package.json'));
    if (hasPkg && !pkg) {
      skip(dir, 'its package.json could not be read as JSON');
      continue;
    }
    const w = workspaceOf(dir);
    if (w !== undefined && !memberOf(w ? dir.slice(w.length + 1) : dir, workspaces.get(w)!)) {
      skip(dir, `it is not one of the workspaces ${!w ? 'the repository root' : PLAIN_FOLDER.test(w) ? `${w}/package.json` : 'its workspace root'} lists`);
      continue;
    }
    const wrangler = readWrangler(repo, dir, examples);
    const scripts = pkg?.scripts ?? {};
    const all = pkg?.all ?? new Set<string>();
    const worker = wrangler && !(wrangler.pages && !wrangler.main) ? wrangler : undefined;
    const hasDeeper = dirs.some((d) => d !== dir && inside(d, dir));
    const delegated = hasDeeper && !worker ? handsOff(scripts) : undefined;
    if (delegated) {
      skip(dir, delegated);
      continue;
    }
    const serving = ['start', 'dev', 'serve'].some((n) => scripts[n] !== undefined && !WATCH_ONLY.test(scripts[n]!));
    const deps = [...all];
    const frameworkDep = deps.some((d) => FRAMEWORKS.some(([f, test]) => test(d) && !SERVER_DEPS.includes(d) && (f !== 'vite' || repo.tracked.has(at(dir, 'index.html')))));
    const serverDep = SERVER_DEPS.some((d) => pkg?.deps.has(d));
    // One that asks its user for the framework is a plugin of it, whatever it depends on.
    const plugin = SERVER_DEPS.some((d) => pkg?.peers.has(d));
    if (!worker && !serving && ((!frameworkDep && !serverDep) || plugin)) {
      skip(dir, workspaces.has(dir) ? 'it is the workspace root, with no script that serves' : 'a library: no script serves it and it has no server or framework dependency');
      continue;
    }
    const framework = worker ? (all.has('hono') ? 'hono' : 'wrangler') : FRAMEWORKS.find(([, test]) => deps.some(test))?.[0];
    const installDir = w !== undefined ? w : hasPkg ? dir : (dirs.filter((d) => inside(dir, d) && repo.tracked.has(at(d, 'package.json'))).pop() ?? dir);
    const inst = installAt(installDir);
    const installPkg = pkgs.get(installDir);
    const rootPkg = pkgs.get('');
    const hasWrangler = [pkg, installPkg, rootPkg].some((p) => p?.all.has('wrangler'));
    const started = findStart(repo, dir, pkg, inst.pm, worker, hasWrangler, framework, saved[dir], owned.get(dir)!, [pkg, installPkg, rootPkg].some((p) => p?.all.has('@nestjs/cli')));
    const holds = (owned.get(dir) ?? []).some((f) => SOURCE.test(f) && !NOT_SOURCE.test(f) && !TOOL_SETTINGS.test(f));
    if (started === undefined && workspaces.has(dir) && !holds) {
      skip(dir, 'it is the workspace root, with no script that serves');
      continue;
    }
    if (started === undefined) {
      const label = dir || 'The repository root';
      skip(dir, 'Trimates found no command that starts it');
      found.question ??= worker ? `${label} is a Cloudflare Worker but wrangler is not one of its dependencies: what command starts it?` : `${label} has a server but no start script: what command starts it?`;
      continue;
    }
    if ('why' in started) {
      skip(dir, started.why);
      continue;
    }
    if (started.confidence !== 'saved' && DESKTOP.test(started.text)) {
      skip(dir, 'it is a desktop app, which opens a window and serves no page or API to test');
      continue;
    }

    const files = owned.get(dir)!;
    const envExamples = ENV_EXAMPLES.flatMap((f) => dotenv(repo.read(at(dir, f))).map(([n, v]) => ({ name: n, value: v, from: at(dir, f) })));
    const told = ENV_EXAMPLES.map((f) => exampleShapes(repo.read(at(dir, f))));
    const shapeOf = (n: string) => told.find((t) => t.shapes.has(n))?.shapes.get(n);
    // Listed only commented out in an example file, and set in none: the project says the app runs without it.
    // Its example says in words what goes there, which is no value, and nothing here says the app stops without one.
    const described = new Set(ENV_EXAMPLES.flatMap((f) => [...(repo.read(at(dir, f)) ?? '').matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w{0,127})\s*=\s*<[^<>\n]*>\s*$/gm)].map((m) => m[1]!)));
    const optional = new Set(told.flatMap((t) => [...t.optional]).filter((n) => !envExamples.some((e) => e.name === n)));
    const devExamples = worker ? dotenv(repo.read(at(dir, DEV_VARS_EXAMPLE))).map(([n, v]) => ({ name: n, value: v, from: at(dir, DEV_VARS_EXAMPLE) })) : [];
    const exampleDb = envExamples.find((e) => e.name === 'DATABASE_URL')?.value;
    const { services, unsupported, prisma } = servicesOf(repo, dir, pkg, files, exampleDb);
    const sources = files.filter((f) => SOURCE.test(f) && !NOT_SOURCE.test(f)).slice(0, MAX_SOURCE_FILES);
    const code = readCode(repo, sources);
    // A check of its settings says more than a read of one: whether it may be missing, and what form it must have.
    const shared = loadedBy(dir, installDir).flatMap((d) => owned.get(d) ?? []).filter((f) => SOURCE.test(f) && !NOT_SOURCE.test(f)).slice(0, MAX_SOURCE_FILES);
    repo.load(shared);
    const checked = new Map<string, Checked & { file: string }>();
    const pairs = new Map<string, Shape>();
    const decoded = new Map<string, Shape>();
    for (const file of [...sources, ...shared]) {
      const text = repo.read(file);
      if (text === undefined || text.length > MAX_SOURCE_BYTES) continue;
      for (const c of checksIn(file, text)) if (!checked.has(c.name)) checked.set(c.name, { ...c, file });
      if (/\benv\./.test(text)) for (const [n, shape] of keyPairsIn(text)) pairs.set(n, shape);
      for (const [n, shape] of decodedIn(file, text)) if (!decoded.has(n)) decoded.set(n, shape);
    }
    for (const c of checked.values()) if (c.optional) code.tested.add(c.name);
    const above = examplesAbove(dir);
    const read = [...sources, ...shared].flatMap((f): [string, string][] => { const t = repo.read(f); return t === undefined || t.length > MAX_SOURCE_BYTES ? [] : [[f, t]]; });
    const known = [...new Set([...code.env.keys(), ...code.bindingReads.keys(), ...checked.keys(), ...envExamples.map((e) => e.name)])];
    const places = filesNamed(read, known);
    const demanded = (n: string) => checked.has(n) && !checked.get(n)!.optional;
    for (const n of known) {
      if (demanded(n) || servedBy(n, services)) continue;
      // What is not a number and nothing at all read the same as one, and a number made up may end the app after it.
      if (code.numbers.has(n) && !code.asked.has(n) && !n.endsWith('_PORT')) code.tested.add(n);
      // Any text at all, "false" too, turns on a switch asked only whether it is there.
      if (!code.asked.has(n) && !code.numbers.has(n) && code.env.has(n) && !mayChoose(n, 'true')) code.tested.add(n);
      if (places.get(n) === 'unknown' && code.env.has(n) && !SECRET_ITSELF.test(n)) code.tested.add(n);
      // The VM's Redis asks for no password, and refuses one that is given.
      if (services.includes('redis') && /^REDIS_(?:PASS|PASSWORD|USER|USERNAME)$/.test(n)) code.tested.add(n);
    }
    const env = new Map<string, EnvVar>();
    const devVars = new Map<string, EnvVar>();
    const chosen = new Set<string>();
    // An address the code writes a database's name after itself: with one in it already, the driver refuses the two.
    const bare = (name: string) => sources.some((f) => new RegExp(`process\\.env\\.${name}!?(?:\\}/|\\s*\\+\\s*['"\`]/)[^/]`).test(repo.read(f) ?? ''));
    const placeOf = (n: string) => { const p = places.get(n); return p === 'unknown' ? undefined : p; };
    const formOf = (n: string) => pairs.get(n) ?? placeOf(n) ?? decoded.get(n) ?? checked.get(n)?.shape ?? shapeOf(n) ?? above.find((x) => x.shapes.has(n))?.shapes.get(n);
    const put = (into: Map<string, EnvVar>, name: string, example: string | undefined, from: string) => {
      if (NOT_ENV.test(name) || into.has(name) || into.size >= MAX_NAMES || trustsAnyone(name)) return;
      // Even its own "false" would turn this one on, so what is closed is to leave it out.
      if (strongValue(name) === 'false' && truths(name)) return;
      const place = placeOf(name);
      const said = place && noSuchPlace(example, place, dir) ? undefined : example || above.find((x) => x.values.get(name))?.values.get(name);
      if (!said && undecided(name)) return;
      const v = envVar(name, said, from, services);
      if (v.value === `${MONGO_BARE}/app` && bare(name)) v.value = MONGO_BARE;
      const own = v.value === said || servedBy(name, services) || databaseAt(said ?? '', services) !== undefined;
      if (own) return void into.set(name, v);
      // The check's word before the example's: it is what the app refuses by.
      const rule = checked.get(name);
      const shape = formOf(name);
      if (!shape && rule?.choice !== undefined && !SECRET.test(name)) {
        chosen.add(name);
        return void into.set(name, { ...v, value: rule.choice });
      }
      into.set(name, shape ? { ...v, shape } : v);
    };
    const truths = (n: string) => code.env.has(n) && !code.asked.has(n) && !code.numbers.has(n);
    // Nothing on this Mac is looked at: a place the repository does not hold is not in the VM either.
    const noSuchPlace = (value: string | undefined, place: Shape, from: string) => {
      if (!value) return false;
      if (value.startsWith('/')) return !/^\/(?:tmp|dev|var\/run)\//.test(value);
      return place !== 'folder' && place !== 'file:empty' && !repo.tracked.has(within(from, value) ?? '');
    };
    // Left blank in the example too, where the code runs without it.
    const unset = (n: string) => services.includes('redis') && /^REDIS_(?:PASS|PASSWORD|USER|USERNAME)$/.test(n) && !demanded(n);
    const inWords = (n: string) => described.has(n) && !code.env.has(n) && !checked.has(n) && !SECRET.test(n) && !formOf(n);
    for (const e of envExamples) if (!unset(e.name) && !inWords(e.name) && (e.value !== '' || !code.tested.has(e.name))) put(env, e.name, e.value, e.from);
    // Prisma's own tools read the address from the environment, and know nothing of a default the code gives it.
    const schemas = [...files, ...loadedBy(dir, installDir).flatMap((d) => owned.get(d) ?? [])].filter((x) => x.endsWith('.prisma')).slice(0, 20);
    repo.load(schemas);
    for (const f of schemas)
      for (const m of (repo.read(f) ?? '').matchAll(/\b(?:url|directUrl)\s*=\s*env\(\s*"([A-Z_][A-Z0-9_]*)"\s*\)/g)) {
        const provider = /\bprovider\s*=\s*"(postgres|mysql|mongodb)/.exec(/datasource\s+\w+\s*\{[^}]*\}/.exec(repo.read(f) ?? '')?.[0] ?? '')?.[1];
        if (provider && services.includes(provider as Service)) put(env, m[1]!, `${provider}://its-own`, f);
      }
    // Asked for by a check, so the app stops without it, whatever else reads it.
    for (const c of checked.values()) if (!c.optional || servedBy(c.name, services)) put(env, c.name, undefined, c.file);
    // The address of a database the VM runs is given even where the code has a fallback: that one is not there.
    for (const [n, f] of code.env) if ((!code.tested.has(n) && !optional.has(n)) || servedBy(n, services)) put(env, n, undefined, f);
    // Half of a pair is worse than none of it: a library refuses the one without the other.
    const push = [...decoded].filter(([, shape]) => shape.startsWith('vapid-')).map(([n]) => n);
    if (push.some((n) => env.has(n))) for (const n of push) put(env, n, undefined, code.env.get(n) ?? 'the code');
    // A setting the code allows only a fixed list of values for: one of them, where a made-up word would fail
    // the app's own check (ducktors' STORAGE_PROVIDER).
    // Never a secret's: a value from the repository's code is no value to give a secret, even a listed one.
    const madeUp = [...env.values()].filter((e) => e.value.startsWith('trimates-made-up-') && !e.shape && !SECRET.test(e.name));
    if (madeUp.length) {
      const texts = sources.map((f) => {
        const t = repo.read(f) ?? '';
        return t.length > MAX_SOURCE_BYTES ? '' : t;
      });
      for (const e of madeUp) {
        const at = texts.findIndex((t) => t.includes(e.name) && choiceIn(e.name, t) !== undefined && mayChoose(e.name, choiceIn(e.name, t)!));
        if (at >= 0) chosen.add(e.name);
        if (at >= 0) env.set(e.name, { name: e.name, value: choiceIn(e.name, texts[at]!)!, from: sources[at]! });
      }
    }
    const settings = pkg?.deps.has('config') ? examples.find((e) => dirOf(e.to) === at(dir, 'config') && NODE_CONFIG_FILE.test(posix.basename(e.to))) : undefined;
    if (settings) {
      env.set('NODE_ENV', { name: 'NODE_ENV', value: 'development', from: settings.from });
      const over = settings.to.endsWith('.json') ? ownDatabases(readJsonc(repo.read(settings.from) ?? ''), services) : undefined;
      if (over !== undefined) env.set('NODE_CONFIG', { name: 'NODE_CONFIG', value: JSON.stringify(over), from: settings.from });
    }
    if (worker) {
      for (const e of devExamples) put(devVars, e.name, e.value, e.from);
      for (const [n, f] of code.bindingReads) if (!worker.bindings.has(n) && !worker.vars.has(n) && !env.has(n) && !code.tested.has(n)) put(devVars, n, undefined, f);
    }

    // Only what is a secret itself: a made-up word for a mode or a file's place (AUTH_MODE, SSL_KEY_PATH) stops the app.
    const spare = [...new Set([...code.tested, ...optional])].filter((n) => /^[A-Z][A-Z0-9_]{0,63}$/.test(n) && SECRET_ITSELF.test(n) && !A_COUNT.test(n) && !NOT_ENV.test(n) && !env.has(n) && !devVars.has(n)).sort().slice(0, 20);
    const spareShapes = Object.fromEntries(spare.flatMap((n) => (formOf(n) ? [[n, formOf(n)!] as const] : [])));

    const viteConfigs = files.filter((f) => /^vite\.config\.[cm]?[jt]s$/.test(posix.basename(f)) && dirOf(f) === dir);
    const nextConfigs = files.filter((f) => /^next\.config\.[cm]?[jt]s$/.test(posix.basename(f)) && dirOf(f) === dir);
    let viteConfigPort: number | undefined;
    const targets = new Set<number>();
    const local = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1):(\d{2,5})\b/g;
    for (const f of [...viteConfigs, ...nextConfigs]) {
      const text = repo.read(f) ?? '';
      if (viteConfigs.includes(f)) {
        const n = Number(/\bserver\s*:\s*\{[^}]*?\bport\s*:\s*(\d{2,5})\b/.exec(text)?.[1]);
        if (isPort(n)) viteConfigPort ??= n;
      }
      const from = text.search(viteConfigs.includes(f) ? /\bproxy\b/ : /\brewrites\b/);
      if (from >= 0) for (const m of text.slice(from).matchAll(local)) targets.add(Number(m[1]));
    }
    for (const e of [...envExamples, ...devExamples]) for (const m of e.value.matchAll(local)) targets.add(Number(m[1]));

    const port = worker
      ? (portIn(started.text) ?? worker.port ?? 8787)
      : (portIn(started.text) ?? frameworkPort(started.text, viteConfigPort) ?? (code.readsPort ? undefined : code.listenPort));
    // Filled last, once every setting it is put together from has its value. One the VM makes anew has none here.
    const given = new Map([...env, ...devVars]);
    for (const into of [env, devVars])
      for (const e of into.values()) {
        const refs = [...e.value.matchAll(/\$\{([A-Za-z_]\w*)\}/g)].map((m) => given.get(m[1]!));
        if (!refs.length) continue;
        const whole = refs.every((x) => x && x !== e && !x.shape && !x.value.includes('${') && !SECRET.test(x.name));
        chosen.add(e.name);
        e.from = MADE_HERE;
        const full = whole ? e.value.replace(/\$\{([A-Za-z_]\w*)\}/g, (_, n: string) => given.get(n)!.value) : '';
        // Judged again, as what it says is only seen now.
        e.value = !full || full.length > 500 ? madeUpValue(e.name, services) : weakens(e.name, full) ? (strongValue(e.name) ?? madeUpValue(e.name, services)) : full;
      }
    const ownAt = (n: string, p: number | undefined) => ownValue(n, pkg?.name ?? '', p ?? 3000);
    for (const into of [env, devVars])
      for (const e of into.values()) {
        const at = e.value === madeUpValue(e.name, []) && !servedBy(e.name, services) ? ownAt(e.name, port) : undefined;
        if (at === undefined) continue;
        chosen.add(e.name);
        e.from = MADE_HERE;
        e.value = at;
        delete e.shape;
      }
    const store = worker ? undefined : storeFor(pkg?.all ?? new Set(), env, code.env, [port ?? 3000, 5432, 6379, 3306, 27017]);
    ports.set(dir, { ...(port !== undefined ? { port } : {}), targets });

    const runIfSafe = (name: string) => (scripts[name] !== undefined && !UNSAFE.test(scripts[name]!) ? run(inst.pm, name) : undefined);
    const migrate: string[] = [];
    const migrateScript = ['db:migrate', 'database:migrate', 'migrate', 'migration:run', 'migrations:run', 'db:migrate:local', 'db:migrate:deploy', 'migrate:deploy', 'migrate:up', 'db:push'].map(runIfSafe).find(Boolean);
    // The repository's own script says how its migrations run, so it goes before anything inferred.
    if (migrateScript) migrate.push(migrateScript);
    else if (prisma) migrate.push(tool(inst.pm, files.some((f) => f.endsWith('/migration.sql')) ? 'prisma migrate deploy' : 'prisma db push --skip-generate'));
    else if (files.some((f) => dirOf(f) === dir && /^knexfile\.[cm]?[jt]s$/.test(posix.basename(f)))) migrate.push(tool(inst.pm, 'knex migrate:latest'));
    for (const d of worker?.d1 ?? []) {
      const mdir = at(dir, d.dir);
      if (files.some((f) => f.startsWith(`${mdir}/`) && f.endsWith('.sql'))) migrate.push(tool(inst.pm, `wrangler d1 migrations apply ${d.name} --local`));
    }
    const seedScript = ['db:seed', 'seed'].map(runIfSafe).find(Boolean);
    const seed = seedScript ? [seedScript] : prisma && pkg?.prismaSeed ? [tool(inst.pm, 'prisma db seed')] : [];

    const egress = new Set(inst.egress);
    for (const d of [...all, ...(installPkg?.all ?? [])]) if (KNOWN_HOSTS[d]) egress.add(KNOWN_HOSTS[d]!);

    const reaches = reachesIn(repo, [...sources, ...shared]);
    const named = (p: Pkg | undefined) => (p?.name && /^(?:@[\w.-]+\/)?[\w.-]{1,214}$/.test(p.name) ? p.name : undefined);
    const safeName = named(pkg) ?? posix.basename(dir || repo.top);
    // A Yarn 4 workspace installs only the app's part of it, with the root's: twenty's whole install of 19
    // workspaces did not finish in the VM. Still from the lockfile, as --immutable would.
    const focus = inst.install === 'corepack yarn install --immutable' && dir !== installDir && named(pkg) ? [named(pkg), named(installPkg)].filter(Boolean).join(' ') : undefined;
    const install = focus ? `YARN_ENABLE_IMMUTABLE_INSTALLS=true corepack yarn workspaces focus ${focus}` : inst.install;
    // An install of the whole workspace runs every member's own install scripts, not only this app's.
    if (!focus && workspaces.has(installDir))
      for (const [d, p] of pkgs) {
        if (d === installDir || !inside(d, installDir) || !memberOf(installDir ? d.slice(installDir.length + 1) : d, workspaces.get(installDir)!)) continue;
        for (const n of p?.all ?? []) if (KNOWN_HOSTS[n]) egress.add(KNOWN_HOSTS[n]!);
      }
    const nodeDirs = [...new Set([dir, installDir, ''])];
    const nodeFile = nodeDirs.map((d) => repo.read(at(d, '.nvmrc')) ?? repo.read(at(d, '.node-version'))).find((t) => t !== undefined);
    const node = nodeMajor(nodeFile, [pkg, installPkg, rootPkg].find((p) => p?.engines)?.engines);
    const sorted = (a: EnvVar, b: EnvVar) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const siblings = siblingsOf(dir, installDir, inst.pm);
    for (const x of siblings) for (const d of pkgs.get(x.dir)?.all ?? []) if (KNOWN_HOSTS[d]) egress.add(KNOWN_HOSTS[d]!);
    const envFiles = [...new Set(Object.values(scripts).flatMap((t) => [...t.matchAll(/--env-file[=\s]([\w./-]{1,100})/g)].map((m) => (m[1]!.startsWith('/') ? undefined : within(dir, m[1]!)))))].filter((f): f is string => f !== undefined && PLAIN_FOLDER.test(f) && (!repo.tracked.has(f) || REAL_ENV.test(posix.basename(f)))).sort().slice(0, 10);
    const entries = byEntry(files);
    repo.load(entries);
    const listens = entries.some((f) => LISTENS.test(repo.read(f) ?? ''));
    // What the start command runs, with the scripts it names.
    const runs = [started.text, ...[...started.text.matchAll(/\b(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+([\w:.-]+)/g)].map((m) => scripts[m[1]!] ?? '')].join('\n');
    const serves = !worker && PAGE_SERVER.test(runs) && !SERVER_FRAMEWORKS.has(framework ?? '');
    const page = serves && !listens;
    const toolBeside = TOOL_SERVER.test(runs) && (listens || SERVER_FRAMEWORKS.has(framework ?? ''));
    const beside = ((serves && listens) || toolBeside) && /\b(?:concurrently|npm-run-all|run-p)\b|[^&]&[^&]/.test(runs);
    const bun = inst.pm === 'bun' || [started.text, ...(started.build ? [scripts.build ?? ''] : [])].some((t) => /(?:^|[\s;&|(])bunx?(?=\s|$)/.test(t));
    const asked = saved[dir];
    const reread = asked === undefined ? undefined : findStart(repo, dir, pkg, inst.pm, worker, hasWrangler, framework, undefined, files, [pkg, installPkg, rootPkg].some((p) => p?.all.has('@nestjs/cli')));
    roles.set(dir, { pm: inst.pm, listens, sources, scripts, deps: all, ownStart: alone.includes(dir) || (asked !== undefined && !(reread && !('why' in reread) && reread.start === asked)), ...(worker?.assets !== undefined ? { assets: within(dir, worker.assets) } : {}) });
    found.apps.push({
      dir,
      name: safeName,
      runtime: worker ? 'worker' : 'node',
      ...(framework ? { framework } : {}),
      installDir,
      ...(install ? { install } : {}),
      ...(node ? { node } : {}),
      ...(bun ? { bun: true as const } : {}),
      ...(page ? { page: true as const } : {}),
      ...(beside ? { beside: true as const } : {}),
      ...(!worker && !SERVER_FRAMEWORKS.has(framework ?? '') && (!serves || listens) ? { ownServer: true as const } : {}),
      ...(!worker && !serves && !listens && !(framework && DEV_SERVER[framework]) && started.confidence !== 'saved' ? { mayBe: pkg?.bins.length ? ('a command-line tool' as const) : ('a library' as const) } : {}),
      ...(inst.installsAs ? { installsAs: inst.installsAs } : {}),
      ...(started.build ? { build: started.build, ...(started.mayFail ? { mayFail: true as const } : {}) } : {}),
      ...(examples.length ? { examples } : {}),
      ...(siblings.length ? { siblings } : {}),
      ...(envFiles.length ? { envFiles } : {}),
      ...(spare.length ? { spare } : {}),
      ...(Object.keys(spareShapes).length ? { spareShapes } : {}),
      start: started.start,
      ...(started.text !== started.start ? { runs: started.text } : {}),
      confidence: started.confidence,
      from: started.from,
      ...(port !== undefined ? { port } : {}),
      env: [...env.values()].sort(sorted),
      devVars: [...devVars.values()].sort(sorted),
      services,
      ...(store ? { store } : {}),
      unsupported,
      migrate,
      seed,
      egress: [...egress],
      ...(chosen.size ? { chosen: [...chosen].sort() } : {}),
      ...(reaches.length ? { reaches } : {}),
      ...(!worker && !env.has('NODE_ENV') && !DEVELOPS.test(`${started.start} ${started.text}`) && saysProduction({ files: [...repo.tracked], read: repo.read }, dir) ? { production: true as const } : {}),
      ...gitHubPart(inst.github),
      talksTo: [],
    });
  }
  // Each Dockerfile goes to the one app it starts, and each app takes the likeliest of its own.
  const offers = found.apps.filter((a) => a.runtime !== 'worker').flatMap((app) =>
    dockerPlaces(repo, app.dir).flatMap((p, i) => {
      const f = follow(repo, p, repo.tracked);
      const fit = 'why' in f ? 0 : fits(f, app.dir, app.name, !repo.files.some((x) => x.startsWith(`${f.startDir}/`)));
      return 'why' in f || !fit ? [] : [{ app, f, fit, i }];
    }),
  );
  const taken = new Set<string>();
  for (const { app, f, fit } of offers.sort((a, b) => b.fit - a.fit || a.i - b.i)) {
    if (app.docker || taken.has(f.file)) continue;
    taken.add(f.file);
    const env = Object.entries(f.env).filter(([n, v]) => v !== '' && !/^(?:PORT|HOST|HOSTNAME)$/.test(n));
    app.docker = { ...f, fit, env: Object.fromEntries(env.map(([n, v]) => [n, n === 'NODE_ENV' || weakens(n, v) || (A_PLACE.test(n) && /^\/[\w@./-]+$/.test(v)) ? v : envVar(n, v, f.file, app.services).value])) };
  }
  found.apps = joined(repo, found.apps, roles, (d) => pkgs.get(d)?.scripts ?? {});
  for (const app of found.apps) {
    const mine = ports.get(app.dir)!;
    app.talksTo = found.apps.filter((o) => o.dir !== app.dir && o.port !== undefined && mine.targets.has(o.port)).map((o) => o.dir);
  }
  for (const app of found.apps) {
    if (!app.docker?.together) continue;
    for (const [n, { text, whole }] of Object.entries(app.docker.together)) {
      if (NOT_ENV.test(n) || app.env.some((e) => e.name === n)) continue;
      const database = databaseAt(text, app.services);
      const own = ownValue(n, pkgs.get(app.dir)?.name ?? '', app.docker.port ?? app.port ?? 3000);
      const value = database ?? own ?? (whole && !weakens(n, text) ? envVar(n, text, app.docker.file, app.services).value : undefined);
      if (value === undefined) continue;
      app.docker.env[n] = value;
      if (own !== undefined && database === undefined) app.chosen = [...new Set([...(app.chosen ?? []), n])].sort();
    }
  }
  // Findings are proved on a server, so a page alone comes after the apps that have one.
  found.apps.sort((a, b) => Number(a.page ?? false) - Number(b.page ?? false));
  if (repo.missed()) found.unread = true;
  if (!found.apps.length && !found.question) {
    const kinds = new Map([...whys].map(([d, why]) => [d, kindOf(why, pkgs.get(d))]));
    const all = new Set(kinds.values());
    const none = kinds.get(s === '.' ? '' : s) || (['a library', 'a command-line tool', 'a desktop app'] as const).find((k) => all.has(k));
    if (none && !all.has(undefined)) found.none = none;
  }
  return found;
}

type Role = { pm: Pm; listens: boolean; sources: string[]; scripts: Record<string, string>; deps: Set<string>; ownStart: boolean; assets?: string };
// An app that only makes the files another one of them serves is part of that one. It stays an app of its own where it
// answers requests itself, where the person started it alone, and where the files do not say for certain who serves it.
function joined(repo: Repo, apps: FoundApp[], roles: Map<string, Role>, scriptsIn: (dir: string) => Record<string, string>): FoundApp[] {
  if (apps.length < 2) return apps;
  const pages = apps.flatMap((app) => {
    const role = roles.get(app.dir)!;
    if (app.runtime === 'worker' || role.listens || role.ownStart || role.scripts.build === undefined || UNSAFE.test(role.scripts.build)) return [];
    repo.load(repo.files.filter((f) => dirOf(f) === app.dir && /\.config\.[cm]?[jt]s$|^angular\.json$/.test(posix.basename(f))));
    const outs = pagesBuilt(repo, app.dir, role.scripts, role.deps);
    return outs.length && outs.every((o) => absent(repo, o)) ? [{ app, role, outs }] : [];
  });
  if (!pages.length) return apps;
  type Way = { build?: Sibling; copyTo?: string; builds?: true };
  const served = new Map<FoundApp, { by: FoundApp; out: string; way: Way }[]>();
  for (const by of apps) {
    const role = roles.get(by.dir)!;
    if (by.page || !(by.runtime === 'worker' || role.listens)) continue;
    repo.load(role.sources);
    const { folders, unsure, unread } = by.runtime === 'worker' ? { folders: role.assets === undefined ? [] : [{ dir: role.assets, production: false }], unsure: false, unread: undefined } : servedFolders(repo, by.dir, role.sources);
    // Another that serves the same files would make it nobody's, so one that could not be read leaves all as they are.
    if (unread) return apps;
    const production = by.production || by.env.some((e) => e.name === 'NODE_ENV' && e.value === 'production') || /\bNODE_ENV=["']?production\b/.test(`${by.start} ${by.runs ?? ''}`);
    const serves = new Set(folders.filter((f) => production || !f.production).map((f) => f.dir));
    if (!serves.size && !unsure) continue;
    for (const { app, role: its, outs } of pages) {
      if (app === by) continue;
      const way = ((): Way | undefined => {
        if (outs.some((o) => serves.has(o))) return {};
        const copied = (dir: string, scripts: Record<string, string>) => copiesIn(dir, scripts).flatMap((c) => (outs.includes(c.from) ? (c.to.find((t) => serves.has(t)) ?? []) : []))[0];
        if (copied(app.dir, its.scripts) !== undefined) return {};
        if (copied(by.dir, role.scripts) !== undefined) return { builds: true };
        const top = by.installDir;
        const to = top === by.dir || top === app.dir ? undefined : copied(top, scriptsIn(top));
        if (to !== undefined && inside(to, top)) return { build: { dir: top, makes: top ? to.slice(top.length + 1) : to, run: run(role.pm, 'build'), held: true } };
        const d = by.docker;
        if (!d || (d.fit < 4 && by.dir !== '') || d.starts.split(/[\s'"=]+/).some((w) => app.dir !== '' && inside(w.replace(/^(?:\.?\/)?/, ''), app.dir))) return undefined;
        const copy = d.copied.find((c) => outs.includes(c.from) && (serves.has(c.to) || (unsure && !serves.size)));
        return copy && { ...(copy.to === copy.from ? {} : { copyTo: copy.to }) };
      })();
      if (way) served.set(app, [...(served.get(app) ?? []), { by, out: outs[0]!, way }]);
    }
  }
  const gone = new Set<FoundApp>();
  for (const { app, role } of pages) {
    const ways = served.get(app) ?? [];
    if (ways.length !== 1) continue;
    const { by, out, way } = ways[0]!;
    const apart = app.installDir !== by.installDir;
    // Packages kept on GitHub are fetched for one install alone.
    if (apart && (app.github || app.githubLeft)) continue;
    const makes = app.dir === '' ? out : inside(out, app.dir) ? out.slice(app.dir.length + 1) : undefined;
    const to = way.copyTo === undefined ? undefined : posix.relative(`/${app.dir}`, `/${way.copyTo}`);
    if (to !== undefined && makes === undefined) continue;
    const install = apart && app.install ? (app.installDir === app.dir ? `${app.install} && ` : `(cd ${posix.relative(`/${app.dir}`, `/${app.installDir}`)} && ${app.install}) && `) : '';
    const build: Sibling = way.build ?? {
      dir: app.dir,
      // One written into another folder is not there to be found in this one, so it is always built.
      makes: makes ?? out,
      run: `${install ? 'unset NODE_ENV && ' : ''}${install}${run(role.pm, 'build')}${to === undefined ? '' : ` && mkdir -p ${to} && cp -R ${makes}/. ${to}`}`,
      held: true,
    };
    if (build.run.length > MAX_COMMAND || !PLAIN_FOLDER.test(build.makes) || (build.dir && !PLAIN_FOLDER.test(build.dir))) continue;
    // Yarn installs only the packages it is told of.
    if (by.install?.includes(' workspaces focus ') && !apart) by.install += ` ${app.name}`;
    by.siblings = [...(by.siblings ?? []).filter((x) => x.dir !== build.dir), build];
    by.holds = [...(by.holds ?? []), { dir: app.dir, out }];
    if (way.builds && !by.build && roles.get(by.dir)!.scripts.build !== undefined) by.build = run(roles.get(by.dir)!.pm, 'build');
    by.egress = [...new Set([...by.egress, ...app.egress])];
    const reaches = [...(by.reaches ?? []), ...(app.reaches ?? [])];
    if (reaches.length) by.reaches = reaches;
    if (app.bun) by.bun = true;
    gone.add(app);
  }
  return apps.filter((a) => !gone.has(a));
}

// What another way to start an app leaves out of the build of what it holds, which it still serves.
export const heldBuilds = (siblings: Sibling[] | undefined, builds: string): Sibling[] => {
  const steps = builds.split('\n').filter((l) => /\b(?:build|generate)\b/.test(l)).flatMap((l) => l.split(/[\s'"=]+/)).map((w) => w.replace(/^\.\//, ''));
  return (siblings ?? []).filter((s) => s.held && !steps.some((w) => s.dir !== '' && inside(w, s.dir)));
};

// What a folder left out is: '' says nothing of the repository, and undefined is an app that could not be started.
function kindOf(why: string, pkg: Pkg | undefined): Nothing | '' | undefined {
  if (why.startsWith('it is a desktop app')) return 'a desktop app';
  if (why.startsWith('a command-line tool')) return 'a command-line tool';
  if (/^(?:a library: no script|it is the workspace root)/.test(why)) return pkg?.published ? 'a library' : '';
  if (why.startsWith('a library')) return 'a library';
  return /^it is not one of the workspaces|hands off to /.test(why) ? '' : undefined;
}

// The same app, installed, built and started as its own Dockerfile does, in the one copy of the repository.
export function followingDocker(recipe: AppRecipe, app: FoundApp): AppRecipe | undefined {
  const d = app.docker;
  if (!d) return undefined;
  const { build: _build, mayFail: _mayFail, siblings, beside: _beside, ...rest } = recipe;
  const held = heldBuilds(siblings, d.builds);
  const own = d.install?.run ? d.install : undefined;
  const back = posix.relative(`/${d.startDir}`, `/${app.dir}`);
  return {
    ...rest,
    ...(own ? { install: own.run } : {}),
    installDir: own ? own.dir : app.installDir,
    globals: d.globals,
    steps: d.steps.map(({ dir, run, env }) => ({ dir, run, ...(env ? { env } : {}) })),
    links: d.links,
    folders: d.folders,
    ...(held.length ? { siblings: held } : {}),
    env: { ...recipe.env, ...d.env },
    appDir: d.startDir,
    start: d.start,
    migrate: d.migrates ? [] : (recipe.migrate ?? []).map((m) => (back ? `cd ${back} && ${m}` : m)),
    seed: (recipe.seed ?? []).map((m) => (back ? `cd ${back} && ${m}` : m)),
    ...(d.port ? { port: d.port } : {}),
    ...(d.node ? { node: d.node } : {}),
    ...(d.bun ? { bun: true as const } : {}),
  };
}
