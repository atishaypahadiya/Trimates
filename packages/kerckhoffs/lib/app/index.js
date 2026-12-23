// The routes of the apps a project builds with a framework read by running
// its modules (lib/app/evaluate.js): Hono, and Fastify. Per scan:
//   routes   [{ method, path, file, line, framework, trace, ... }], each
//            followed from the request to its answers
//   unread   [{ framework, method, path, file, line, why }]: what was seen
//            and could not be followed, never left out quietly
// Express and the Next.js App Router are read by lib/routes.js.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../env.js';
import { OUTPUT_DIRS, projectOf } from '../refs.js';
import { decode, describe } from '../isolate.js';
import { currentScan } from '../scope.js';
import { parseText } from '../parse.js';
import { Modules } from './modules.js';
import { Evaluator, Spent, Thrown, bare } from './evaluate.js';
import { Web, plainSpec } from './web.js';
import { HonoModel } from './hono.js';
import { plain, prefixOf } from './paths.js';
import { x, nat, con, NONE, meetAll, now } from './values.js';

const JS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
export const FRAMEWORKS = [
  { id: 'hono', name: 'Hono', majors: [4, 5], word: 'hono', imports: /^(?:hono|@hono\/[^/]+|hono-openapi)(?:\/.*)?$/, model: (web) => new HonoModel(web), makes: /\bnew\s+(?:OpenAPI)?Hono\b|\bcreateApp\s*\(|\bcreateFactory\b/, type: /\b(?:OpenAPI)?Hono(?:Base)?\b/ },
];
export const TEST = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|spec|specs|bench(?:marks?)?)\/|[.-](?:test|spec|e2e|bench|stories|mock)\.[cm]?[jt]sx?$/;
const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g;

const CACHE = new WeakMap();
const loose = new Map();
export function apps(root) {
  const scan = currentScan();
  const cache = scan ? CACHE.get(scan) ?? CACHE.set(scan, new Map()).get(scan) : loose;
  if (!cache.has(root)) {
    cache.set(root, whole(root));
    // With no scan to outlive, no longer than the check that is running.
    if (!scan) queueMicrotask(() => loose.clear());
  }
  return cache.get(root);
}

// Files are read as strangers write them: an error of the reader's own is a
// project it did not judge, said once for each file, never an empty one.
function whole(root) {
  try { return read(root); } catch (e) {
    if (process.env.KERCKHOFFS_DEBUG) throw e;
    const files = mentions(root).filter((f) => !TEST.test(f.file));
    const used = FRAMEWORKS.filter((f) => files.some((o) => o.frameworks.includes(f)));
    const unread = files.map((f) => ({ framework: f.frameworks[0].name, method: null, path: null, file: f.file, line: 1, column: 1, whole: true, why: `an error stopped the reading of the project (${describe(e)})` }));
    return { ...EMPTY, used: used.map((f) => f.id), projects: new Set(files.map((f) => projectOf(root, f.file) ?? '.')), unread, notes: [], claimed: new Map() };
  }
}

// Files that import one of the frameworks: [{ file, text, frameworks }].
// A file is read whole only when its bytes hold a framework's name.
function mentions(root) {
  const out = [];
  for (const file of walk(root, (n) => JS.test(n) && !/\.d\.[cm]?ts$/.test(n))) {
    if (file.split('/').some((p) => OUTPUT_DIRS.has(p))) continue;
    let buf;
    try { buf = readFileSync(join(root, file)); } catch { continue; }
    const near = FRAMEWORKS.filter((f) => buf.includes(f.word));
    if (!near.length) continue;
    let text;
    try { text = decode(buf); } catch { continue; }
    const specs = [...text.matchAll(SPEC)].map((m) => plainSpec(m[2]));
    const found = near.filter((f) => specs.some((s) => f.imports.test(s)));
    if (found.length) out.push({ file, text, frameworks: found });
  }
  return out;
}

const TYPES = /\bimport\s+type\s[^'"]*?\bfrom\s*(['"])([^'"\n]+)\1/g;
// The files an app reaches without naming its framework: one that takes it
// from a helper (createApp()) and adds the routes, and whoever imports that.
function importers(root, own, modules) {
  const by = new Map();
  for (const file of walk(root, (n) => JS.test(n) && !/\.d\.[cm]?ts$/.test(n))) {
    if (TEST.test(file) || file.split('/').some((p) => OUTPUT_DIRS.has(p))) continue;
    let text;
    try { text = decode(readFileSync(join(root, file))); } catch { continue; }
    const types = [...text.matchAll(TYPES)].map((m) => m[2]);
    for (const [, , spec] of text.matchAll(SPEC)) {
      const n = types.indexOf(spec);
      if (n >= 0) { types.splice(n, 1); continue; }
      const { file: from } = modules.resolve(file, spec);
      if (from) by.set(from, [...(by.get(from) ?? []), { file, text }]);
    }
  }
  const all = new Map(own.map((o) => [o.file, o]));
  const open = own.filter((o) => o.frameworks.some((f) => f.makes.test(o.text)));
  for (const o of open) for (const { file, text } of by.get(o.file) ?? []) {
    if (all.has(file)) { if (!open.includes(all.get(file))) open.push(all.get(file)); continue; }
    const more = { file, text, frameworks: o.frameworks };
    all.set(file, more);
    open.push(more);
  }
  return [...all.values()];
}

// Whether a number's schema at a line is one a request is held to:
// 'tested' when the project tests it too, 'read', 'unused' for the schema of
// an answer or a job, or null where not every schema and route was followed,
// or another framework may be the one that uses it.
const OTHERS = /^(?:express|next|koa|@trpc\/server|@nestjs\/core|@hapi\/hapi|graphql|@orpc\/server)$/;
export function schemaUse(root, file, line, field) {
  const found = apps(root);
  if (!found.ev?.files.get(file)?.program) return null;
  const hit = found.web.fields.get(`${file}:${line}:${field}`);
  if (hit !== undefined) return hit ? 'tested' : 'read';
  const dir = projectOf(root, file);
  if (dir === null || found.web.blurred || found.unread.length || found.routes.some((r) => r.trace.opaque || r.trace.spent)) return null;
  let deps;
  try { const pkg = JSON.parse(decode(readFileSync(join(root, dir, 'package.json')))); deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }); } catch { return null; }
  return deps.some((d) => OTHERS.test(d)) ? null : 'unused';
}

export const EMPTY = { used: [], projects: new Set(), routes: [], unread: [], errors: [], notes: [], claimed: new Map() };

function read(root) {
  const files = mentions(root);
  if (!files.length) return EMPTY;
  const tests = files.filter((f) => TEST.test(f.file));
  const modules = new Modules(root);
  const own = importers(root, files.filter((f) => !TEST.test(f.file)), modules);
  const web = new Web(modules);
  const used = FRAMEWORKS.filter((f) => own.some((o) => o.frameworks.includes(f)));
  for (const f of used) { const m = f.model(web); m.info = f; web.models.push(m); }
  const ev = new Evaluator(root, modules, web);
  const unread = [];
  const seen = new Set();
  const miss = (framework, u) => { const key = `${u.file}:${u.line}:${u.method ?? ''}:${u.path ?? ''}`; if (!seen.has(key)) { seen.add(key); unread.push({ framework, method: null, path: null, column: 1, ...u }); } };

  for (const { file } of own) ev.load(file);
  const byFile = new Map(own.map((o) => [o.file, o]));
  uncalled(ev, own, web);

  const result = { used: used.map((f) => f.id), projects: new Set(own.map((f) => projectOf(root, f.file) ?? '.')), routes: [], unread, errors: [], notes: [], claimed: new Map(), ev, web, modules };
  const claim = (file, line) => { if (!result.claimed.has(file)) result.claimed.set(file, new Set()); result.claimed.get(file).add(line); };
  if (tests.length) result.notes.push(`${tests.length === 1 ? `${tests[0].file} is a test and builds` : `${tests.length} test files build`} a web app of ${tests.length === 1 ? 'its' : 'their'} own: ${tests.length === 1 ? 'its' : 'their'} routes were not judged`);

  for (const model of web.models) {
    const name = model.info.name;
    for (const core of model.cores) for (const r of core.routes) claim(r.file, r.line);
    for (const node of model.claimed) if (node?.loc) claim(node.file ?? fileOf(model, node), node.loc.start.line);
    judgeModel(ev, web, model, result, miss, name);
  }
  // What the build could not follow.
  for (const l of web.buildLost) {
    const fw = l.app?.fw === 'fastify' ? 'Fastify' : web.models[0].info.name;
    if (l.mount || l.app || l.spent) miss(fw, { method: null, path: l.path ? `${l.path.replace(/\/$/, '')}/*` : null, file: l.file, line: l.line, column: l.column, why: l.why, whole: true });
  }
  for (const [file, why] of ev.unparsed) miss(byFile.get(file)?.frameworks[0]?.name ?? web.models[0].info.name, { file, line: 1, why: `the file could not be read: ${why}`, whole: true });
  sweep(ev, own, result, miss);
  // What a request for a path no route names meets on its way.
  result.unlisted = (core, method) => {
    const model = web.models.find((m) => m.cores.includes(core));
    const node = core.routes[0]?.node;
    const entry = { method, path: `${prefixOf(core.routes.find((r) => prefixOf(r.path))?.path)}/kerckhoffs-no-such-path`, shown: null, handler: nat('unlisted', (e) => web.response('text', con('ok'), { node, ev: e })), node, reg: {}, kind: 'route', file: core.routes[0]?.file, line: 1, column: 1, conds: [], base: '/' };
    return traced(ev, web, model, { ...core, routes: [...core.routes, entry] }, entry, NONE);
  };
  for (const u of result.unread) claim(u.file, u.line);
  // A file that uses the framework and gave no route is not an empty app.
  for (const f of used) if (!result.routes.some((r) => r.framework === f.name) && !unread.some((u) => u.framework === f.name)) {
    const { file } = own.find((o) => o.frameworks.includes(f));
    miss(f.name, { file, line: 1, why: `it imports ${f.id}, and no route was found`, whole: true });
  }
  result.unread.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return result;
}

const fileOf = (model, node) => { for (const c of model.cores) for (const r of c.routes) if (r.reg === node) return r.file; return null; };

// Functions and classes that build an app, or are given one, and that
// nothing at the top of a module runs: run once, with arguments not known.
function uncalled(ev, own, web) {
  for (const { file, frameworks } of own) {
    const mod = ev.files.get(file);
    if (!mod?.program) continue;
    const done = new Set();
    for (const [name, cell] of [...mod.env.vars]) {
      if (!cell.v || done.has(cell.v)) continue;
      done.add(cell.v);
      const v = cell.v;
      const list = v.k === 'fn' ? [v] : v.k === 'cls' && !v.made ? [v] : [];
      for (const f of list) {
        const text = mod.text.slice(f.node.start, f.node.end);
        const fw = frameworks.find((w) => w.makes.test(text));
        const given = f.k === 'fn' && f.node.params.findIndex((p) => frameworks.some((w) => p.typeAnnotation && w.type.test(mod.text.slice(p.typeAnnotation.start, p.typeAnnotation.end))));
        const takes = f.k === 'fn' && given >= 0;
        if (f.k === 'fn' && ev.ran.has(f.node) || (!fw && !takes) || f.mod.file !== file) continue;
        const at = { stack: ev.stack, frames: ev.frames };
        Object.assign(ev, { stack: [{ mod, node: mod.program }], frames: [{ returns: [], pushed: 0, mark: ev.trail.length }], steps: 0, facts: NONE, conds: [] });
        const model = web.models.find((m) => m.info === (fw ?? frameworks[0]));
        const args = (f.node.params ?? f.ctor?.node.params ?? []).map((p, i) => {
          if (i !== given || !takes) return x({ name: p.name ?? p.left?.name ?? p.parameter?.name ?? 'argument', unknown: true });
          const app = model.make(ev, null, f.node, 'given', model.versionOf(ev, null));
          app.core.foreign = `${name}() adds it to an app it is given, and nothing in the project was found to call ${name}()`;
          return app;
        });
        try { if (f.k === 'fn') ev.call(f, args, f.node); else ev.construct(f, args, f.node); } catch (e) {
          if (!(e instanceof Thrown)) web.lost({ why: e instanceof Spent ? e.why : `an error stopped its reading (${describe(e)})`, file, line: f.node.loc.start.line, column: 1, spent: true });
        }
        ev.trail.length = 0;
        Object.assign(ev, at);
      }
    }
  }
}

const key = (r) => `${r.method} ${r.path} ${r.file}:${r.line}`;

function judgeModel(ev, web, model, result, miss, name) {
  const roots = model.cores.filter((c) => !c.mounted);
  const same = (a, b) => a.way && b.way && a.file === b.file && a.line === b.line && a.way.key === b.way.key && a.way.from !== b.way.from && a.routes.length === b.routes.length;
  for (let i = roots.length - 1; i > 0; i--) if (roots.slice(0, i).some((c) => same(c, roots[i]))) roots.splice(i, 1);
  // An app another one passes requests to is judged after it, with what was
  // established by then.
  const order = [...roots];
  const done = new Map();
  const run = (core, start = NONE) => {
    const list = [];
    for (const r of model.routesOf ? model.routesOf(core) : routesOf(core)) {
      const at = { framework: name, method: r.method, path: plain(r.path) ?? r.shown ?? null, file: r.file, line: r.line, column: r.column };
      if (core.foreign) { miss(name, { ...at, why: core.foreign }); continue; }
      if (core.version.major && !model.info.majors.includes(core.version.major)) { miss(name, { ...at, why: `it is ${name} ${core.version.major}, and ${model.info.majors.join(' and ')} are read` }); continue; }
      if (r.path === null || r.method === '?') { miss(name, { ...at, why: r.method === '?' ? 'its method is chosen at run time' : 'its path is built at run time' }); continue; }
      if (r.unseen) { miss(name, { ...at, why: r.handler?.why ?? 'another application answers there' }); continue; }
      list.push({ ...at, column: r.column, entry: r, core, trace: traced(ev, web, model, core, r, start) });
    }
    return list;
  };
  const late = order.filter((c) => c.served && !c.direct);
  for (const core of order) if (!late.includes(core)) done.set(core, run(core));
  const reached = (c) => c.calls.length > 0 && c.calls.every((s) => s.length);
  while (late.length) {
    const [core] = late.splice(Math.max(0, late.findIndex(reached)), 1);
    done.set(core, run(core, reached(core) ? meetAll(core.calls) : NONE));
  }
  const had = new Map(result.routes.map((r) => [key(r), r]));
  for (const core of order) {
    for (const r of done.get(core)) {
      // Middleware that never answers is not a route.
      if (r.trace.onlyPasses) continue;
      const twin = had.get(key(r));
      if (twin) { twin.also = [...(twin.also ?? []), r]; continue; }
      had.set(key(r), r);
      result.routes.push(r);
    }
    for (const f of [core.onError, ...core.routes.map((r) => r.errors)]) {
      if (f?.k !== 'fn' || result.errors.some((e) => e.node === f.node)) continue;
      const t = start(ev);
      try { model.followError(ev, core, f); } catch (e) { if (e instanceof Spent) t.spent = e.why; else if (!(e instanceof Thrown)) throw e; }
      stop(ev);
      result.errors.push({ framework: name, node: f.node, file: f.file, line: f.node.loc.start.line, trace: t, core });
    }
  }
}

// Every route of an app: the last handler of each registration.
function routesOf(core) {
  const by = new Map();
  for (const e of core.routes) {
    const k = `${e.method}|${e.path}|${e.shown}|${e.reg.start}|${e.file}`;
    by.set(k, e);
  }
  const all = [...by.values()];
  return all.filter((e) => e.kind !== 'use' || endpoint(e));
}
// use() with a function that takes no next can only answer.
function endpoint(e) {
  const h = e.handler;
  if (e.mount) return true;
  if (h?.k === 'fn') return h.node.params.length < 2 && !/\barguments\b/.test(h.mod.text.slice(h.node.start, h.node.end)) && h.node.params.every((p) => p.type !== 'RestElement');
  return ['trpcServer', 'graphqlServer'].includes(h?.name);
}

function start(ev) {
  const t = { events: [], lost: [], ran: new Set(), own: false, step: null, through: new Set(), gates: new Map(), passes: new Set(), handled: new Set(), threw: [], opaque: null, spent: null, at: now() };
  Object.assign(ev, { trace: t, dirty: false, builtAt: ev.builtAt || now(), facts: NONE, conds: [], steps: 0, stack: [], frames: [{ returns: [], pushed: 0, mark: 0 }] });
  ev.trail.length = 0;
  return t;
}
function stop(ev) { ev.undo(0); Object.assign(ev, { trace: null, facts: NONE, conds: [], stack: [], frames: [] }); }

function traced(ev, web, model, core, r, from) {
  const t = start(ev);
  ev.stack.push({ mod: { file: r.file, exports: new Map(), stars: [], text: '' }, node: r.node });
  try { const f = model.follow(ev, core, r, from); t.chain = f.chain; } catch (e) {
    if (e instanceof Spent) t.spent = e.why;
    else if (!(e instanceof Thrown)) { t.spent = `an error stopped its reading (${describe(e)})`; if (process.env.KERCKHOFFS_DEBUG) throw e; }
  }
  stop(ev);
  const own = t.events.filter((e) => e.own);
  t.onlyPasses = !t.opaque && !t.spent && t.passes.size > 0 && !own.some((e) => e.type === 'respond' && !(e.v.status?.k === 'c' && e.v.status.v >= 400) && e.v.type !== 'redirect');
  return t;
}

// Every registration written in a file that builds these apps, found or
// not: one that running the modules did not reach is named.
function sweep(ev, own, result, miss) {
  const VERB = new Set(['get', 'post', 'put', 'delete', 'patch', 'options', 'all', 'on', 'openapi', 'route', 'mount']);
  for (const { file, text, frameworks } of own) {
    const mod = ev.files.get(file);
    let program = mod?.program;
    if (!program) { try { program = parseText(file, text); } catch { continue; } }
    const lines = result.claimed.get(file) ?? new Set();
    visit(program, (n, fn) => {
      if (n.type !== 'CallExpression') return;
      const c = bare(n.callee);
      if (c.type !== 'MemberExpression' || c.computed || !VERB.has(c.property.name) || n.arguments.length < 2) return;
      const [a, ...rest] = n.arguments.map(bare);
      const path = a.type === 'StringLiteral' ? a.value : a.type === 'TemplateLiteral' ? a.quasis.map((q) => q.value.cooked).join('${}') : null;
      const last = rest.at(-1);
      const handler = /Function/.test(last.type) || ['Identifier', 'MemberExpression', 'CallExpression'].includes(last.type);
      if (path === null || !(path.startsWith('/') || path === '*') || !handler) return;
      if (!/Function/.test(last.type) && !(a.type === 'StringLiteral' && c.property.name !== 'on' && rootIsApp(c.object, text, frameworks))) return;
      if (lines.has(n.loc.start.line) || [...lines].some((l) => l === c.property.loc.start.line)) return;
      if (model(result, n)) return;
      if (fn && ev.ran.has(fn) && !rootIsApp(c.object, text, frameworks)) return;
      const verb = c.property.name;
      miss(frameworks[0].name, { method: ['route', 'mount', 'on', 'openapi'].includes(verb) ? null : verb.toUpperCase(), path, file, line: c.property.loc.start.line, column: n.loc.start.column + 1, why: 'the code that adds it was not reached' });
    });
  }
}
const model = (result, n) => result.web.models.some((m) => m.claimed.has(n));
// Whether a chain of calls starts at a name that reads as an app.
function rootIsApp(node, text, frameworks) {
  let n = bare(node);
  while (n.type === 'CallExpression' || n.type === 'MemberExpression') n = bare(n.type === 'CallExpression' ? n.callee : n.object);
  if (n.type === 'NewExpression') return frameworks.some((f) => f.makes.test(text.slice(n.start, n.end)));
  return n.type === 'Identifier' && /(?:^|_)(?:app|api|router|routes?|server|hono|fastify)$|(?:App|Api|API|Router|Routes?|Server|Hono)$/.test(n.name);
}

function visit(node, f, fn = null) {
  if (!node || typeof node.type !== 'string') return;
  f(node, fn);
  const inner = /Function|Method/.test(node.type) ? node : fn;
  for (const k in node) {
    if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments' || k === 'innerComments') continue;
    const v = node[k];
    if (Array.isArray(v)) { for (const w of v) if (w && typeof w.type === 'string') visit(w, f, inner); } else if (v && typeof v.type === 'string') visit(v, f, inner);
  }
}

