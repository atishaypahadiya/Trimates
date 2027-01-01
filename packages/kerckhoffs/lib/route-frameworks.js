// Which web frameworks' routes the route checks read, and an info finding
// for each project that uses one they do not. A project is a directory with
// a package.json; its frameworks come from that manifest's dependencies.
//
// Read: Express (and routers registered the same way: app.get(path, fn)),
// the Next.js App Router (route handlers, middleware, server actions;
// lib/next.js), and Hono and Fastify (lib/app/). NestJS is read by the
// checks of JUDGES_NEST. Not read: the rest of NOT_READ, and server code in other
// languages (LANGUAGES: Python, Go, Ruby, PHP). Until one is read, every
// route check reports a project that uses it as info (never silence): its
// routes were not judged. CONTRACT.md keeps the same lists.

import { readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { OUTPUT_DIRS, projectOf } from './refs.js';
import { decode } from './isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from './extension.js';
import { currentScan } from './scope.js';
import { apps } from './app/index.js';
import { nestLeft } from './nest-handlers.js';

export const READ = [
  { id: 'express', name: 'Express', packages: ['express'] },
  { id: 'next', name: 'the Next.js App Router', packages: ['next'] },
];

// when(dir): for a framework whose routes are files in a known place,
// whether the project has that place (a SvelteKit project with no
// src/routes serves no routes); the others register routes in code, so
// depending on them is enough.
const has = (...dirs) => (dir) => dirs.some((d) => existsSync(join(dir, d)));
// A framework lib/app/ reads is left here for a project that depends on it
// and has no file that uses it: its server may be written somewhere this
// scan does not look.
const read = (root, project) => apps(root).projects.has(project);
export const NOT_READ = [
  { id: 'next-pages', name: 'the Next.js Pages Router (pages/api)', packages: ['next'], when: has('pages/api', 'src/pages/api') },
  { id: 'fastify', name: 'Fastify', packages: ['fastify'], unless: read },
  { id: 'koa', name: 'Koa', packages: ['koa', '@koa/router', 'koa-router'] },
  { id: 'hono', name: 'Hono', packages: ['hono'], unless: read },
  { id: 'nestjs', name: 'NestJS', packages: ['@nestjs/core'] },
  { id: 'hapi', name: 'hapi', packages: ['@hapi/hapi'] },
  { id: 'elysia', name: 'Elysia', packages: ['elysia'] },
  { id: 'trpc', name: 'tRPC', packages: ['@trpc/server'] },
  { id: 'sveltekit', name: 'SvelteKit', packages: ['@sveltejs/kit'], when: has('src/routes') },
  { id: 'remix', name: 'Remix', packages: ['@remix-run/node', '@remix-run/server-runtime', '@remix-run/cloudflare', '@remix-run/deno'], when: has('app/routes', 'app/routes.ts', 'app/routes.js') },
  { id: 'react-router', name: 'React Router (framework mode)', packages: ['@react-router/dev'], when: has('app/routes', 'app/routes.ts', 'app/routes.js') },
  { id: 'nuxt', name: 'Nuxt', packages: ['nuxt'], when: has('server') },
  { id: 'astro', name: 'Astro', packages: ['astro'], when: has('src/pages') },
];

// Per scan: the files, and what the scan excludes, can change between two
// scans of the same root in one process.
const CACHE = new WeakMap();

// Server code in languages Kerckhoffs does not read. A project in one is
// the directory of a manifest that depends on a web framework (the line
// of the first one found), or, with none, code that serves by itself: a Go
// file importing net/http that registers a handler or listens, a Rack
// config.ru, or a .php file, which PHP serves directly.
const DEP = (names) => new RegExp(`(?:^\\s*|["'])(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})(?=["'\\s=<>~!;\\[,@]|$)`, 'im');
export const LANGUAGES = [
  { id: 'python', name: 'Python', manifests: /^(?:requirements(?:[-.][\w.-]+)?\.txt|pyproject\.toml|Pipfile|setup\.py)$/,
    deps: DEP(['django', 'flask', 'fastapi', 'starlette', 'quart', 'sanic', 'tornado', 'aiohttp', 'falcon', 'bottle', 'pyramid', 'litestar', 'robyn']) },
  { id: 'go', name: 'Go', manifests: /^go\.mod$/,
    deps: /^\s*(?:require\s+)?(github\.com\/(?:gin-gonic\/gin|labstack\/echo|go-chi\/chi|gofiber\/fiber|gorilla\/mux|julienschmidt\/httprouter|beego\/beego|go-kratos\/kratos))(?=[\/\s]|$)/im,
    code: /\.go$/, serves: (text) => /"net\/http"/.test(text) && /\b(?:HandleFunc|Handle|ListenAndServe(?:TLS)?)\s*\(/.test(text), at: /"net\/http"/, says: 'imports net/http and serves it' },
  { id: 'ruby', name: 'Ruby', manifests: /^Gemfile$/,
    deps: /^\s*gem\s+["'](rails|sinatra|hanami|roda|grape|padrino|rack)["']/im,
    code: /^config\.ru$/, serves: () => true, at: /\S/, says: 'is a Rack application' },
  { id: 'php', name: 'PHP', manifests: /^composer\.json$/,
    deps: /"(laravel\/framework|symfony\/framework-bundle|symfony\/http-kernel|slim\/slim|cakephp\/cakephp|yiisoft\/yii2|laminas\/laminas-mvc|codeigniter4\/framework)"\s*:/i,
    code: /\.php$/, serves: () => true, at: /\S/, says: 'is served by PHP directly' },
];
// Directories of installed or generated code, never the project's own.
const NOT_OWN = new Set(['vendor', 'venv', '.venv', 'site-packages', '__pycache__', '.bundle']);
const own = (f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p) || NOT_OWN.has(p));
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function unreadLanguages(root) {
  const out = [];
  for (const lang of LANGUAGES) {
    const seen = new Set();
    const manifests = walk(root, (n) => lang.manifests.test(n)).filter(own);
    for (const file of manifests) {
      let text;
      try { text = decode(readFileSync(join(root, file))); } catch { continue; }
      const m = lang.deps.exec(text);
      if (!m) continue;
      const dir = posix.dirname(file);
      if (seen.has(dir)) continue;
      seen.add(dir);
      out.push({ project: dir, file, line: lineOf(text, m.index + m[0].indexOf(m[1])), id: lang.id, name: lang.name, package: m[1] });
    }
    if (!lang.code) continue;
    // Code that serves without a framework: one note per directory that is
    // not already a project noted above, at the first such file.
    const covered = (f) => [...seen].some((d) => d === '.' || f.startsWith(`${d}/`));
    for (const file of walk(root, (n) => lang.code.test(n)).filter((f) => own(f) && !covered(f) && !/_test\.go$/.test(f))) {
      let text;
      try { text = decode(readFileSync(join(root, file))); } catch { continue; }
      if (!lang.serves(text)) continue;
      const dir = posix.dirname(file);
      const project = manifests.map((m) => posix.dirname(m)).filter((d) => d === '.' || file.startsWith(`${d}/`)).sort((a, b) => b.length - a.length)[0] ?? dir;
      if (seen.has(project)) continue;
      seen.add(project);
      const at = lang.at.exec(text);
      out.push({ project, file, line: at ? lineOf(text, at.index) : 1, id: lang.id, name: lang.name, says: lang.says });
    }
  }
  return out;
}

// A script, or the package itself, may have the name of a package it depends on.
function dependedOn(text, name) {
  for (const block of text.matchAll(/"(?:dev|peer|optional)?[dD]ependencies"\s*:\s*\{[^{}]*/g)) {
    const at = block[0].indexOf(`"${name}"`);
    if (at >= 0) return text.slice(0, block.index + at).split('\n').length;
  }
  return 1;
}

// [{ project, file (its package.json), line, id, name }] for each project
// under root and each framework of NOT_READ it uses. A package.json that
// cannot be read is skipped here; the checks that read manifests report it.
export function unreadFrameworks(root) {
  const scan = currentScan();
  const cached = scan && CACHE.get(scan);
  if (cached?.has(root)) return cached.get(root);
  const out = [];
  for (const file of walk(root, (n) => n === 'package.json').filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) {
    let pkg;
    let text;
    try { text = decode(readFileSync(join(root, file))); pkg = JSON.parse(text); } catch { continue; }
    if (!pkg || typeof pkg !== 'object') continue;
    const deps = new Set(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => (pkg[k] && typeof pkg[k] === 'object' ? Object.keys(pkg[k]) : [])));
    const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    for (const f of NOT_READ) {
      const pkgName = f.packages.find((p) => deps.has(p));
      if (!pkgName || (f.when && !f.when(join(root, dir))) || f.unless?.(root, dir || '.')) continue;
      out.push({ project: dir || '.', file, line: dependedOn(text, pkgName), id: f.id, name: f.name, package: pkgName, ...(f.unless ? { unseen: true } : {}) });
    }
  }
  out.push(...unreadLanguages(root));
  if (scan) {
    if (!CACHE.has(scan)) CACHE.set(scan, new Map());
    CACHE.get(scan).set(root, out);
  }
  return out;
}

const told = (r, file, why) => ({ method: r.method, path: r.path, file, line: r.line, why });

const frameworkOf = (r) => (r.kind === 'nest' ? 'NestJS' : r.kind ? 'Next.js' : 'Express');
// One note a project and framework for the routes, [{ r, file }], that a check gave up on. why, one: the reason, of all and of one.
export function untoldFindings(root, check, meta, all, why, one, tag = 'not-told') {
  return [...Map.groupBy(all, ({ r, file }) => `${projectOf(root, file) ?? '.'}\0${frameworkOf(r)}`)].map(([key, untold]) => [...key.split('\0'), untold]).map(([project, framework, untold]) => finding({
    specialist: 'kerckhoffs', check, severity: 'info', floor: 'security', detection: ['static'], rules: [meta.rule],
    fingerprint: fingerprint(check, tag, project, framework.toLowerCase()),
    message: `${framework} routes that ${check} did not judge: ${untold.length}. They ${why}: ${untold.slice(0, 3).map(({ r, file }) => `${r.method} ${r.path} (${file}:${r.line})`).join(', ')}${untold.length > 3 ? ` and ${untold.length - 3} more` : ''}. Nothing here says they are safe: check them by hand.`,
    where: { locations: untold.slice(0, 20).map(({ r, file }) => ({ file, line: r.line })) },
    extension: checked({ strength: meta.strength, cwe: meta.cwe, ...(meta.asvs ? { asvs: meta.asvs } : {}), top10: meta.top10, notJudged: { what: 'routes', framework, routes: untold.map(({ r, file, why: own }) => told(r, file, one ?? own)) } }, untold[0].file),
  }));
}

// Info findings for one check: one per project and framework it does not
// read. meta: { rule, strength, cwe, top10, asvs? }; says: what the check
// would have judged ("which routes change data with no sign-in").
// The checks that scripts/nest-test.js holds to a bad and a good route of NestJS.
const JUDGES_NEST = new Set(['unauthenticated-write', 'object-ownership', 'mass-assignment', 'ssrf', 'auth-rate-limit', 'costly-unlimited']);

export function notReadFindings(root, check, meta, says) {
  return unreadFrameworks(root).flatMap((u) => {
    const locations = [{ file: u.file, line: u.line }];
    if (u.id === 'nestjs' && JUDGES_NEST.has(check)) {
      const { routes, left: all, gaps } = nestLeft(root, u.project);
      // A guard that asks who is calling stands before all a route does, read or not.
      const left = check === 'unauthenticated-write' ? all.filter((r) => !r.signedIn) : all;
      if (routes && !left.length && !gaps.length) return [];
      const where = u.project === '.' ? 'this project' : u.project;
      if (routes) return finding({
        specialist: 'kerckhoffs', check, severity: 'info',
        fingerprint: fingerprint(check, 'not-read', u.project, u.id),
        message: `${left.length ? `Of the ${routes} NestJS routes in ${where}, ${left.length} ${left.length === 1 ? 'was' : 'were'} not read whole, so ${check} may not have judged ${says} for ${left.slice(0, 3).map((r) => `${r.method} ${r.path} (${r.file}:${r.line})`).join(', ')}${left.length > 3 ? ` and ${left.length - 3} more` : ''}.` : ''}${gaps.length ? `${left.length ? ' ' : ''}NestJS in ${where}: ${gaps[0].why} (${gaps[0].file}:${gaps[0].line})${gaps.length > 1 ? `, and ${gaps.length - 1} more like it` : ''}.` : ''} Nothing here says they are safe: check them by hand.`,
        floor: 'security', detection: ['static'], rules: [meta.rule], where: { locations: [...left, ...gaps].slice(0, 20).map((r) => ({ file: r.file, line: r.line })) },
        extension: checked({ strength: meta.strength, cwe: meta.cwe, ...(meta.asvs ? { asvs: meta.asvs } : {}), top10: meta.top10, notJudged: { what: 'routes', framework: u.name, routes: left.map((r) => told(r, r.file, r.why ?? 'what it is given was not read whole')), ...(gaps.length ? { gaps: gaps.map(({ file, line, why }) => ({ file, line, why })) } : {}) } }, u.file),
      });
    }
    return finding({
      specialist: 'kerckhoffs', check, severity: 'info',
      fingerprint: fingerprint(check, 'not-read', u.project, u.id),
      message: u.unseen
        ? `No ${u.name} route was found in ${u.project === '.' ? 'this project' : u.project}, and ${u.file}:${u.line} depends on ${u.package}: ${check} did not judge ${says}. If it serves requests, its code is somewhere this scan does not read.`
        : `${check} does not read routes in ${u.name}, so it did not judge ${says}: ${u.file}:${u.line} ${u.package ? `depends on ${u.package}` : u.says}. Nothing here says they are safe: check them by hand.`,
      floor: 'security', detection: ['static'], rules: [meta.rule], where: { locations },
      extension: checked({ strength: meta.strength, cwe: meta.cwe, ...(meta.asvs ? { asvs: meta.asvs } : {}), top10: meta.top10, notJudged: { what: 'routes', framework: u.name } }, u.file),
    });
  });
}
