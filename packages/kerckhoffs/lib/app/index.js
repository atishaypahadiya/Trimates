// The routes of the apps a project builds with a framework read by running
// its modules (lib/app/evaluate.js): Hono, and Fastify. Per scan:
//   routes   [{ method, path, file, line, framework, trace, ... }], each
//            followed from the request to its answers
//   unread   [{ framework, method, path, file, line, why }]: what was seen
//            and could not be followed, never left out quietly
// Express and the Next.js App Router are read by lib/routes.js.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from '../env.js';
import { OUTPUT_DIRS, projectOf } from '../refs.js';
import { decode, describe } from '../isolate.js';
import { currentScan } from '../scope.js';
import { ownWrites } from './judge.js';
import { schemaOf } from './schema.js';
import { parseText } from '../parse.js';
import { Modules } from './modules.js';
import { Evaluator, Spent, Thrown, bare } from './evaluate.js';
import { adder } from './adds.js';
import { onCloudflare } from './hosts.js';
import { loosen, remembered } from './stores.js';
import { Web, plainSpec } from './web.js';
import { FastifyModel } from './fastify.js';
import { HonoModel, pathOf, samplePath } from './hono.js';
import { covers as pathCovers, mergePath, plain, prefixOf } from './paths.js';
import { afresh, rest, startOver, cut, UNDEF, alts, promise, settled, x, obj, nat, con, NONE, meetAll, now, union } from './values.js';
import { authFact, maybeFact, specOf } from './known.js';
import { covers, middlewareFor } from '../next.js';

const JS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// Some @fastify packages are plain libraries, used with no Fastify in sight.
export const FRAMEWORKS = [
  { id: 'hono', name: 'Hono', majors: [4, 5], word: 'hono', imports: /^(?:hono|honox|@hono\/[^/]+|hono-openapi)(?:\/.*)?$/, model: (web) => new HonoModel(web), makes: /\bnew\s+(?:OpenAPI)?Hono\b|\bcreateApp\s*\(|\bcreateFactory\b/, type: /\b(?:OpenAPI)?Hono(?:Base)?\b/ },
  { id: 'fastify', name: 'Fastify', majors: [4, 5], word: 'fastify', imports: /^(?:fastify|@fastify\/(?!(?:accept-negotiator|ajv-compiler|busboy|deepmerge|error|fast-json-stringify-compiler|forwarded|merge-json-schemas|proxy-addr|send)(?:\/|$))[^/]+|fastify-[\w-]+|@clerk\/fastify)(?:\/.*)?$/, model: (web) => new FastifyModel(web), makes: /\b[fF]astify\s*(?:<[^()]*>)?\(|\brequire\(\s*['"]fastify['"]\s*\)\s*\(/, type: /\bFastify(?:Instance|TypedInstance|Server)\w*\b/, plugin: /(?:\bmodule\.exports\s*=|\bexport\s+default)\s*(?:async\s+)?(?:function\b[^(\n]{0,80})?\(\s*(?:fastify|app|server|instance|api)\b/ },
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
// How often a project was followed since the start: it takes most of a run's time and memory.
export let followings = 0;
function whole(root) {
  followings++;
  rest(false);
  startOver();
  try { const all = read(root); rest(true); return all; } catch (e) {
    if (process.env.KERCKHOFFS_DEBUG) throw e;
    const files = mentions(root).filter((f) => !isTest(root, f.file));
    const used = FRAMEWORKS.filter((f) => files.some((o) => o.frameworks.includes(f)));
    const unread = files.map((f) => ({ framework: f.frameworks[0].name, method: null, path: null, file: f.file, line: 1, column: 1, whole: true, why: `an error stopped the reading of the project (${describe(e)})` }));
    return { ...EMPTY, used: used.map((f) => f.id), projects: new Set(files.map((f) => projectOf(root, f.file) ?? '.')), unread, notes: [], claimed: new Map(files.map((f) => [f.file, { has: () => true, add() {} }])) };
  }
}

// A build is JavaScript: TypeScript under services/build/ was written there.
const NAMED = new Set(['build', 'out', 'coverage']);
// A Worker with a wrangler file of its own is what it is, though its folder is
// named coverage or tests; one at the top named test is what tests run.
const asDeployed = (root, file) => {
  const kept = deployed.get(root) ?? [...configsOf(root)].map((f) => posix.dirname(f)).filter((d) => d.includes('/')).sort((a, b) => b.length - a.length);
  deployed.set(root, kept);
  const dir = kept.find((d) => file.startsWith(`${d}/`) && !TEST.test(`${posix.dirname(d)}/`));
  return dir ? file.slice(dir.length + 1) : file;
};
const deployed = new Map();
const built = (file) => { const hit = file.split('/').slice(0, -1).filter((p) => OUTPUT_DIRS.has(p)); return hit.length > 0 && !(/\.[cm]?tsx?$/.test(file) && hit.every((p) => NAMED.has(p))); };
const output = (root, file) => built(file) && built(asDeployed(root, file));
const isTest = (root, file) => TEST.test(file) && TEST.test(asDeployed(root, file));

// NestJS runs on the framework itself: its own files name the types of a request
// and register plugins, and make no app. One that is handed an app may add routes.
const NEST = /from\s*['"]@nestjs\//;
const MAKES_APP = /import\s+(?!type\b)(?:\w+\b[^'";]*|\{[^}]*\b(?:fastify|Hono)\b[^}]*\}\s*)from\s*['"](?:fastify|hono)['"]|(?:require|import)\s*\(\s*['"](?:fastify|hono)['"]|\bFastify(?:Instance|Plugin)\w*/;
const PLUGIN = /(?:from|require\s*\()\s*['"]@fastify\//;
const ADDS = /\bfastify\s*\(|\bnew\s+Hono\b|\.\s*route\s*\(|\.\s*(?:get|post|put|patch|delete|all|head|options)\s*(?:<[^()]*>\s*)?\(\s*['"`]\//i;
const ofNest = (text) => !MAKES_APP.test(text) && (NEST.test(text) || !PLUGIN.test(text)) || !ADDS.test(text);

// Files that import one of the frameworks: [{ file, text, frameworks }].
// A file is read whole only when its bytes hold a framework's name.
function mentions(root, modules = new Modules(root)) {
  const out = [];
  deployed.delete(root);
  for (const file of walk(root, (n) => JS.test(n) && !/\.d\.[cm]?ts$/.test(n))) {
    if (output(root, file)) continue;
    let buf;
    try { buf = readFileSync(join(root, file)); } catch { continue; }
    const near = FRAMEWORKS.filter((f) => buf.includes(f.word));
    if (!near.length) continue;
    let text;
    try { text = decode(buf); } catch { continue; }
    // An alias of the project's own for the framework: "$hono/" in deno.json.
    const specs = [...text.matchAll(SPEC)].map((m) => { const s = plainSpec(m[2]); return near.some((f) => f.imports.test(s) || !s.includes(f.word)) || s.startsWith('.') ? s : plainSpec(modules.resolve(file, m[2]).ext ?? s); });
    const found = near.filter((f) => specs.some((s) => f.imports.test(s)));
    // module.exports = async function (fastify, opts) { ... }: a plugin names no import.
    if (!found.length) found.push(...near.filter((f) => f.plugin?.test(text) && modules.version(file, f.word)?.major));
    if (found.length) out.push({ file, text, frameworks: found });
  }
  return out;
}

// The files stand still while they are read, and a variable that is imported is
// looked up at every use.
class Settled extends Modules {
  found = new Map();
  resolve(from, spec) {
    const key = `${posix.dirname(from)}\0${spec}`;
    if (!this.found.has(key)) this.found.set(key, super.resolve(from, spec));
    return this.found.get(key);
  }
}

const TYPES = /\bimport\s+type\s[^'"]*?\bfrom\s*(['"])([^'"\n]+)\1/g;
// The files an app reaches without naming its framework: one that takes it
// from a helper (createApp()) and adds the routes, and whoever imports that.
function importers(root, own, modules) {
  const by = new Map();
  // register((app) => ...), at the top of a file that names no framework: it
  // runs when the file is first imported, for whatever is taken from it.
  const acts = [];
  for (const file of walk(root, (n) => JS.test(n) && !/\.d\.[cm]?ts$/.test(n))) {
    if (isTest(root, file) || output(root, file)) continue;
    let text;
    try { text = decode(readFileSync(join(root, file))); } catch { continue; }
    const [, called] = text.match(/^([A-Za-z_$][\w$]*)\((?!function\b)/m) ?? [];
    if (called && [...text.matchAll(/^import\b([^'";]{1,2000})\bfrom\s*['"][.@~#]/gm)].some((m) => m[1].match(/[\w$]+/g)?.includes(called))) acts.push(file);
    const types = [...text.matchAll(TYPES)].map((m) => m[2]);
    for (const [, , spec] of text.matchAll(SPEC)) {
      const n = types.indexOf(spec);
      if (n >= 0) { types.splice(n, 1); continue; }
      const { file: from } = modules.resolve(file, spec);
      if (from) by.set(from, [...(by.get(from) ?? []), { file, text }]);
    }
  }
  const all = new Map(own.map((o) => [o.file, o]));
  // Files that may hand an app on: one is made there, by whatever name the
  // framework's class has, or the framework itself is exported again.
  const hands = (o) => o.frameworks.some((f) => f.makes.test(o.text) || [...o.text.matchAll(SPEC)].some((m) => f.imports.test(plainSpec(m[2])) && (/\bexport\s*(?:\*|\{[^}]*\})[^;]*$/.test(o.text.slice(Math.max(0, m.index - 200), m.index))
    || new RegExp(`\\b(?:new|extends)\\s+(?:${[...(o.text.slice(Math.max(0, m.index - 300), m.index).match(/import\s*\{([^}]*)\}\s*$/)?.[1] ?? '').matchAll(/(?:\bas\s+)?(\w+)\s*(?:,|$)/g)].map((q) => q[1]).join('|') || '(?!)'})\\b`).test(o.text))));
  const open = own.filter(hands);
  for (const o of open) for (const { file, text } of by.get(o.file) ?? []) {
    if (all.has(file)) { if (!open.includes(all.get(file))) open.push(all.get(file)); continue; }
    const more = { file, text, frameworks: o.frameworks };
    all.set(file, more);
    open.push(more);
  }
  return { own: [...all.values()], acts };
}

// Whether a number's schema at a line is one a request is held to:
// 'tested' when the project tests it too, 'read', 'unused' for the schema of
// an answer or a job, or null where not every schema and route was followed,
// or another framework may be the one that uses it.
const OTHERS = /^(?:express|next|koa|@trpc\/server|@nestjs\/core|@hapi\/hapi|graphql|@orpc\/server)$/;
const depsOf = (root, dir) => { try { const pkg = JSON.parse(decode(readFileSync(join(root, dir, 'package.json')))); return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }); } catch { return null; } };
// A package whose procedures have middleware of their own, in a file's
// project, or null.
export const otherRouter = (root, file) => { const dir = projectOf(root, file); return dir === null ? null : (depsOf(root, dir) ?? []).find((d) => /^(?:@trpc\/server|@orpc\/server|graphql)$/.test(d)) ?? null; };
// Whether the field is named where its schema is used: in the schema's own
// file, or in one that imports it.
function spoken(found, file, line, field) {
  const name = new RegExp(`\\b${field.replace(/[^\w]/g, '\\$&')}\\b`);
  const from = posix.basename(file).replace(/\.\w+$/, '');
  return [...found.ev.files.values()].some((m) => typeof m.text === 'string' && (m.file === file ? name.test(m.text.split('\n').filter((l, i) => i !== line - 1 && !/^\s*(?:\/\/|\*|\/\*)/.test(l)).join('\n')) : (m.text.includes(from) || from === 'index') && name.test(m.text)));
}
// The schemas of what the routes do anything with: of a field, or of all that
// a value given on whole may hold.
function reachedBy(found) {
  if (found.reached) return found.reached;
  const out = found.reached = new Set();
  const all = (s, depth = 0) => { if (!s || out.has(s)) return; if (depth > 8) { found.halfway = true; return; } out.add(s); if (s.type === 'object') for (const q of s.fields.values()) all(schemaOf(q), depth + 1); if (s.type === 'array' || s.type === 'record') all(schemaOf(s.of), depth + 1); if (s.type === 'union' || s.type === 'all') for (const q of s.read ?? s.of.map((w) => schemaOf(w))) all(q, depth + 1); };
  const met = new Set();
  const look = (v, depth = 0) => {
    if (!v || typeof v !== 'object' || met.has(v)) return;
    if (depth > 40) { found.halfway = true; return; }
    met.add(v);
    if (v.schema) { all(v.schema); if (v.src) return; }
    for (const w of [v.v, v.body, v.to, v.recv, v.of, ...v.args ?? [], ...v.deps ?? [], ...v.items ?? [], ...v.spread ?? [], ...(v.parts ?? []).filter((p) => typeof p !== 'string'), ...(v.alts ?? []).map((a) => a.v), ...(v.props instanceof Map ? v.props.values() : []), ...(v.map instanceof Map ? v.map.values() : [])]) look(w, depth + 1);
  };
  for (const r of found.routes) for (const t of [r.trace, ...(r.also ?? []).map((a) => a.trace)]) for (const e of t.events) { look(e.v); for (const f of e.facts) if (f.is !== 'fits') for (const q of f.eq ?? [f.v]) look(q); }
  return out;
}
// heatResultSchema, runManifestSchema: what is answered or kept, by its name.
const GIVEN_BACK = /(?:result|response|reply|output|manifest|summary|report|snapshot|stats|metrics)s?(?:_?(?:schema|dto|type|model))?$/i;
function saidOf(root, file, line) {
  let lines; try { lines = decode(readFileSync(join(root, file))).split('\n'); } catch { return ''; }
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) { const m = lines[i].match(/^(?:export\s+)?(?:const|let|var)\s+(\w+)/); if (m) return m[1]; }
  return '';
}
export function schemaUse(root, file, line, field) {
  const found = apps(root);
  // PAYOUT_DAYS: z.coerce.number(), of the environment: whoever deploys it is
  // whom it trusts. Only where an app was followed: the older reader's
  // answers are kept as they were.
  if (found.projects.has(projectOf(root, file) ?? '.') && (/^[A-Z][A-Z\d]*_[A-Z\d_]+$/.test(field) || isTest(root, file))) return 'unused';
  if (!found.web?.fields.get(`${file}:${line}:${field}`) && found.used.length && GIVEN_BACK.test(saidOf(root, file, line))) return 'unused';
  if (!found.ev?.files.get(file)?.program) return null;
  const hit = found.web.fields.get(`${file}:${line}:${field}`);
  if (hit) return 'tested';
  if (hit === false) return found.routes.some((r) => r.trace.opaque || r.trace.spent) || found.unread.length || found.web.read.get(`${file}:${line}:${field}`).some((s) => reachedBy(found).has(s)) || found.halfway || spoken(found, file, line, field) ? 'read' : 'unused';
  if (found.web.sent.has(`${file}:${line}:${field}`)) return 'unused';
  const dir = projectOf(root, file);
  if (dir === null) return null;
  const others = () => { const deps = depsOf(root, dir); return !deps || deps.some((d) => OTHERS.test(d)); };
  // The routes it may belong to are named as not judged.
  if (found.unread.length || found.routes.some((r) => r.trace.opaque || r.trace.spent)) return others() ? null : 'unread';
  if (found.web.blurred) return null;
  // Every route here was read, and none of them reads anything by it.
  if (found.projects.has(dir)) return 'unused';
  return others() ? null : 'unused';
}

export const EMPTY = { used: [], projects: new Set(), routes: [], unread: [], errors: [], notes: [], claimed: new Map(), short: () => ({ places: 0, notes: [], inPart: [] }) };

function read(root) {
  const files = mentions(root);
  if (!files.length) return EMPTY;
  const tests = files.filter((f) => isTest(root, f.file));
  const modules = new Settled(root);
  const { own, acts } = importers(root, files.filter((f) => !isTest(root, f.file)), modules);
  const web = new Web(modules);
  const used = FRAMEWORKS.filter((f) => own.some((o) => o.frameworks.includes(f)));
  for (const f of used) { const m = f.model(web); m.info = f; web.models.push(m); }
  const ev = new Evaluator(root, modules, web);
  // Handed over, as known.js is read before hosts.js can be.
  ev.edge = (file) => onCloudflare(root, file);
  const unread = [];
  const seen = new Set();
  const miss = (framework, u) => { const key = `${u.file}:${u.line}:${u.method ?? ''}:${u.path ?? ''}`; if (!seen.has(key)) { seen.add(key); unread.push({ framework, method: null, path: null, column: 1, ...u }); } };

  // Where the project starts comes first: what it imports runs in its order.
  ev.builds = new Set([...own.map((o) => o.file), ...acts]);
  const taken = new Set(own.flatMap((o) => [...o.text.matchAll(SPEC)].map((m) => modules.resolve(o.file, m[2]).file).filter((f) => f && f !== o.file)));
  for (const { file } of [...own].sort((a, b) => taken.has(a.file) - taken.has(b.file))) ev.load(file);
  const byFile = new Map(own.map((o) => [o.file, o]));
  // What was registered is loaded before what nobody registers is looked for.
  const finish = () => { for (const m of web.models) m.finish?.(ev, (mod, node, file, run) => outside(ev, web, mod ?? ev.files.get(file), node ?? { loc: { start: { line: 1 } } }, file, run)); };
  finish();
  uncalled(ev, own, web, finish);
  finish();

  const result = { used: used.map((f) => f.id), projects: new Set(own.map((f) => projectOf(root, f.file) ?? '.')), routes: [], unread, errors: [], notes: [], claimed: new Map(), ev, web, modules };
  const claim = (file, line) => { if (!result.claimed.has(file)) result.claimed.set(file, new Set()); result.claimed.get(file).add(line); };
  if (web.forTests.length) result.notes.push(`${web.forTests.join(', ')} ${web.forTests.length === 1 ? 'is' : 'are'} called by tests alone: what is built there was not judged`);
  // Nor by the reader of the other frameworks, which would take them for its own.
  for (const f of tests) result.claimed.set(f.file, { has: () => true, add() {} });
  if (tests.length) result.notes.push(`${tests.length === 1 ? `${tests[0].file} is a test and builds` : `${tests.length} test files build`} a web app of ${tests.length === 1 ? 'its' : 'their'} own: ${tests.length === 1 ? 'its' : 'their'} routes were not judged`);

  for (const model of web.models) {
    const name = model.info.name;
    for (const core of model.cores) for (const r of core.routes) claim(r.file, r.line);
    for (const node of model.claimed) if (node?.loc) claim(node.file ?? fileOf(model, node), node.loc.start.line);
    judgeModel(ev, web, model, result, miss, name, taken);
  }
  // What the build could not follow.
  for (const l of web.buildLost) {
    const fw = l.app?.fw === 'fastify' ? 'Fastify' : web.models[0].info.name;
    if (l.mount || l.app || l.spent) miss(fw, { method: null, path: l.path ? `${l.path.replace(/\/$/, '')}/*` : null, file: l.file, line: l.line, column: l.column, why: l.why, whole: true });
  }
  for (const [file, why] of ev.unparsed) miss(byFile.get(file)?.frameworks[0]?.name ?? web.models[0].info.name, { file, line: 1, why: `the file could not be read: ${why}`, whole: true });
  sweep(ev, own, result, miss);
  unplaced(ev, result);
  // What a request for a path no route names meets on its way.
  result.unlisted = (core, method, under = null) => {
    const model = web.models.find((m) => m.cores.includes(core));
    const node = core.routes[0]?.node;
    const entry = { method, path: `${under ?? prefixOf(core.routes.find((r) => prefixOf(r.path))?.path)}/kerckhoffs-no-such-path`, shown: null, handler: nat('unlisted', (e) => web.response('text', con('ok'), { node, ev: e })), node, reg: {}, kind: 'route', file: core.routes[0]?.file, line: 1, column: 1, conds: [], base: '/' };
    const at = model.unlisted ? model.unlisted(core, entry, entry.path) : entry;
    const t = traced(ev, web, model, { ...core, routes: [...core.routes, at] }, at, NONE);
    if (t.spent) ev.short.add(`${entry.file}\0what a request for a path that no route names meets was read in part (${t.spent}), so whether the app starts open may not be known`);
    return t;
  };
  // What was read in part, the checks' own reading included: said once for all
  // the places it holds of, and only when the checks have asked.
  result.short = () => {
    const by = new Map();
    for (const s of new Set([...web.short, ...ev.short])) { const [at, words] = s.split('\0'); by.set(words, [...by.get(words) ?? [], at]); }
    const notes = [...by].map(([words, all]) => `${words}: ${all.slice(0, 5).join(', ')}${all.length > 5 ? `, and ${all.length - 5} more` : ''}`);
    return { places: [...by.values()].flat().length, notes, inPart: [...by].map(([why, at]) => ({ why, at: [...at].sort() })) };
  };
  // What guards a route whose guard reads the path as it was sent, for a
  // request that sends it as it is written.
  // A list one route fills and another goes through, whichever was read first.
  for (const r of result.routes) if ([...r.trace.emptied ?? []].some((l) => l.given?.length) && !r.trace.spent) {
    const { model, core, r: entry, from } = r.trace.entry;
    const t = traced(ev, web, model, core, entry, from);
    if (!t.spent) r.trace = t;
    else { const words = `what another route puts in a list that this one goes through was not followed (${t.spent})`; ev.short.add(`${r.file}:${r.line}\0${words}`); r.trace.cut ??= words; }
  }
  // The route that goes through the list is the one that may do more than was seen.
  for (const r of result.routes) for (const l of r.trace.emptied ?? []) if (l.partly) r.trace.cut ??= l.partly;
  result.plainly = (r) => { web.decoded = true; try { return traced(ev, web, web.models.find((m) => m.cores.includes(r.core)), r.core, r.entry, NONE); } finally { web.decoded = false; } };
  // A guard that tidies the address itself is worked out for some requests of
  // the route: sent as it is written, with its letters coded, whole or in one
  // part, and with what the guard compares it with in place of a parameter or in
  // the query. { coded, trace } of the first that open(trace) says gets through,
  // null when none does, or undefined when there was nothing to work out:
  // open() says undefined of a request that something else left unjudged.
  result.spelled = (r, open) => {
    const { model, core, r: entry, from } = r.trace.entry;
    const usual = samplePath(entry.path);
    if (!r.trace.looked || core.getPath || usual === null) return undefined;
    web.compared.clear();
    const parts = usual.split('/');
    const tried = [{}, { coded: true }, ...parts.flatMap((p, coded) => (/[a-z]/i.test(p) && parts.length > 2 ? [{ coded }] : []))];
    const last = tried.length - 1;
    let unsure = false;
    for (let n = 0; n < tried.length; n++) {
      const sent = web.asSent.call({ sample: tried[n] }, samplePath(entry.path, tried[n].one));
      web.sample = { ...tried[n], parts: new Set(sent.split('/')) };
      try {
        const t = traced(ev, web, model, core, entry, from);
        if (t.spent || t.opaque) return undefined;
        const gets = open(t);
        if (gets) return { coded: tried[n].coded !== undefined, trace: t };
        unsure ||= gets === undefined;
      } finally { web.sample = null; }
      if (n !== last) continue;
      // Too many to try is not known to be refused.
      if (web.compared.size > 40) return undefined;
      const ones = new Set([...web.compared].flatMap((w) => [w, ...w.split('/')]).filter((w) => /^[\w.~-]*\w[\w.~-]*$/.test(w)).flatMap((w) => [w, `1${w}`, `1.${w}`]));
      tried.push(...[...ones].filter((one) => samplePath(entry.path, one) !== usual).map((one) => ({ one })));
      if (r.framework === 'Fastify') tried.push(...[...web.compared].map((query) => ({ query })));
    }
    return unsure ? undefined : null;
  };
  // A router of another package's may read as Express too.
  for (const u of result.unread) if (!u.also) claim(u.file, u.line);
  // A file that uses the framework and gave no route is not an empty app, but
  // for one of NestJS's, whose routes are read at its controllers.
  for (const f of used) if (!result.routes.some((r) => r.framework === f.name) && !unread.some((u) => u.framework === f.name)) {
    const { file } = own.find((o) => o.frameworks.includes(f) && !(ofNest(o.text) && web.modules.version(o.file, '@nestjs/core').version)) ?? {};
    if (!file) continue;
    miss(f.name, { file, line: 1, why: `it imports ${f.id}, and no route was found`, whole: true });
  }
  result.unread.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return result;
}

const fileOf = (model, node) => { for (const c of model.cores) for (const r of c.routes) if (r.reg === node) return r.file; return null; };

// Runs something as if a module did.
function outside(ev, web, mod, node, file, run) {
  const at = { stack: ev.stack, frames: ev.frames };
  Object.assign(ev, { stack: [{ mod, node: mod.program }], frames: [{ returns: [], mark: ev.trail.length }], steps: 0, facts: NONE, conds: [] });
  try { run(); } catch (e) {
    if (!(e instanceof Thrown)) web.lost({ why: e instanceof Spent ? e.why : `an error stopped its reading (${describe(e)})`, file, line: node.loc.start.line, column: 1, spent: true });
  }
  ev.trail.length = 0;
  Object.assign(ev, at);
}
// An app made while a request was followed is the one its line makes, unless
// another file made it: createApp() may be guarded in one and bare in the other.
const alike = (a, b) => a === b || !!a.file && a.file === b.file && a.line === b.line && a.column === b.column && !(a.way && b.way && a.way.from !== b.way.from);

// createTestApp(router), which tests call and nothing the project runs does.
function onlyTests(root, name, file, mod, v) {
  if (settled(mod.exports.get('default') ?? { k: 'c' }) === v || !/^\w+$/.test(name)) return false;
  const said = new RegExp(`\\b${name}\\b`, 'g');
  if ([...mod.text.matchAll(said)].length !== 1) return false;
  let tested = false;
  for (const f of walk(root, (n) => JS.test(n) && !/\.d\.[cm]?ts$/.test(n))) {
    if (f === file || output(root, f)) continue;
    let text;
    try { text = decode(readFileSync(join(root, f))); } catch { return false; }
    if (!text.includes(name) || text.search(said) < 0) continue;
    if (!isTest(root, f)) return false;
    tested = true;
  }
  return tested;
}

// Functions and classes that build an app, or are given one, and that
// nothing at the top of a module runs: run once, with arguments not known.
function uncalled(ev, own, web, finish) {
  // fetch(req) { return createApp({ auth: true }).fetch(req) }: built with what
  // it is given there, and not with what nobody knows.
  for (const h of [...web.hosts]) if (h.fn.k === 'fn' && !ev.ran.has(h.fn.node)) {
    const calls = new Set([...(h.fn.mod.text ?? '').slice(h.fn.node.start, h.fn.node.end).matchAll(/\b(\w+)\s*\(/g)].map((m) => m[1]));
    const made = [...calls].some((n) => { const c = h.fn.mod.env?.vars.get(n); const f = c && ev.read(c); return f?.k === 'fn' && own.some((o) => o.file === f.mod.file && o.frameworks.some((w) => w.makes.test(o.text.slice(f.node.start, f.node.end)))); });
    const here = own.find((o) => o.file === h.fn.mod.file)?.frameworks.some((w) => w.makes.test((h.fn.mod.text ?? '').slice(h.fn.node.start, h.fn.node.end)));
    if (made || here) outside(ev, web, h.fn.mod, h.fn.node, h.file ?? h.fn.mod.file, () => ev.call(h.fn, [x({ name: 'request', always: true }), web.env, x({ name: 'ctx', always: true })], h.fn.node));
  }
  const starts = (how) => { for (const m of web.models) m.starts?.(ev, own.filter((o) => o.frameworks.includes(m.info)), (mod, node, file, run) => outside(ev, web, mod, node, file, run), how); };
  starts('cli');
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
        // constructor(private readonly app: Hono)
        const given = ((f.k === 'fn' ? f : f.ctor)?.node.params ?? []).map((p) => p.parameter ?? p).findIndex((p) => frameworks.some((w) => p.typeAnnotation && w.type.test(mod.text.slice(p.typeAnnotation.start, p.typeAnnotation.end))));
        const takes = given >= 0 && !(f.k === 'cls' && f.made);
        if (f.k === 'fn' && ev.ran.has(f.node) || (!fw && !takes) || f.mod.file !== file) continue;
        if (f.k === 'fn' && onlyTests(ev.root, name, file, mod, v)) { web.forTests.push(`${name}() (${file}:${f.node.loc.start.line})`); ev.skipped ??= new Set(); visit(f.node, (n) => { ev.skipped.add(n); }); continue; }
        const model = web.models.find((m) => m.info === (fw ?? frameworks[0]));
        const args = (f.node.params ?? f.ctor?.node.params ?? []).map((p, i) => {
          if (i !== given || !takes) return x({ name: p.name ?? p.left?.name ?? p.parameter?.name ?? 'argument', unknown: true });
          const app = model.make(ev, null, f.node, 'given', model.versionOf(ev, null));
          app.core.foreign = `${name}() adds it to an app it is given, and nothing in the project was found to call ${name}()`;
          return app;
        });
        outside(ev, web, mod, f.node, file, () => (f.k === 'fn' ? ev.call(f, args, f.node) : ev.construct(f, args, f.node)));
      }
    }
  }
  // A plugin that one of those registers is that app's, and no plugin of an
  // app that was not found.
  finish();
  starts('given');
}

// A file of routes that no other file takes, beside an app that is started and
// takes others like it: left there, its mount removed.
const ROUTES_FILE = /(?:^|[/.-])(?:routes?|routers?|controllers?|handlers?)(?:[/.-]|$)/i;
const MAIN = /(?:^|\/)(?:index|main|server|worker|app|entry[\w.-]*|\[[^/]*\]|route|\+server)\.\w+$/;
function leftOut(ev, web, core, roots) {
  const file = core.exported ?? core.file;
  if (!file || (core.served === true) !== !!core.exported || core.mounted || core.direct || core.calls.length || core.hosts.length || MAIN.test(file) || !ROUTES_FILE.test(file) || web.buildLost.some((l) => l.mount)) return false;
  if (/(?:^|\/)(?:api|functions|pages|app)\/(?:\[|[^/]+\.\w+$)/.test(file)) return false;
  const name = posix.basename(file).replace(/\.\w+$/, '');
  const dir = projectOf(ev.root, file);
  const beside = (o) => o !== core && !o.mounted && (o.file ? projectOf(ev.root, o.file) === dir : false) && MAIN.test(o.file) && o.routes.length > 0;
  if (!roots.some(beside)) return false;
  const said = new RegExp(`['"\`/]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.\\w+)?['"\`]`);
  const text = (f) => { try { return decode(readFileSync(join(ev.root, f))); } catch { return ''; } };
  const sources = [...ev.files.keys()].filter((f) => f !== file);
  const settings = ['package.json', 'wrangler.toml', 'wrangler.jsonc', 'wrangler.json', 'vercel.json', 'serverless.yml', 'tsup.config.ts'].map((f) => (dir && dir !== '.' ? `${dir}/${f}` : f));
  // An import that was commented out is none.
  const bare = (t) => t.replace(/^\s*\/\/.*$/gm, '');
  return ![...sources, ...settings].some((f) => said.test(bare(text(f))) || settings.includes(f) && text(f).includes(name));
}

// An app that was made and given routes, and that nothing else in its file
// names: it is mounted nowhere.
function unreached(root, core) {
  if (core.exported || core.served || core.mounted || core.direct || core.calls.length || !core.file) return false;
  let text;
  try { text = decode(readFileSync(join(root, core.file))); } catch { return false; }
  const name = text.split('\n')[core.line - 1]?.match(/(?:const|let|var)\s+([\w$]+)\s*(?::[^=]*)?=\s*new\b/)?.[1];
  if (!name || /[$]/.test(name)) return false;
  const uses = [...text.matchAll(new RegExp(`(?<![\\w$.])${name}(?![\\w$])(\\s*\\.\\s*(?:use|get|post|put|delete|patch|options|all|on|onError|notFound)\\b)?`, 'g'))];
  return uses.filter((m) => !m[1]).length === 1;
}

const key = (r) => `${r.method} ${r.path} ${r.file}:${r.line}`;

function judgeModel(ev, web, model, result, miss, name, taken) {
  apart(ev, web, model);
  for (const c of model.cores) if (c.routes.some((r) => r.late?.some((t) => !t.done))) c.routes = [...c.routes.filter((r) => !r.late?.some((t) => !t.done)), ...c.routes.filter((r) => r.late?.some((t) => !t.done))];
  for (const c of model.cores) unfold(c, web.short);
  if (model === web.models[0]) handedTo(ev, web);
  // One whose routes are read off and added to another answers nothing itself.
  const added = (c) => c.routes.some((r) => model.cores.some((o) => o !== c && o.routes.some((q) => q.handler === r.handler || q.method === r.method && q.path !== null && q.path?.endsWith(r.path))));
  const roots = model.cores.filter((c) => (!c.mounted || c.direct) && !(c.copied && added(c) && !c.served && !c.exported && !c.direct && !c.calls.length) && !(c.off && !c.served && !c.direct && !c.calls.length && !c.hosts.length && c.routes.length > 0 && !workersOf(ev.root)?.has(c.exported)));
  for (const c of [...roots]) if ((c.exported || name === 'Hono') && leftOut(ev, web, c, roots)) {
    roots.splice(roots.indexOf(c), 1);
    result.notes.push(`${c.exported ?? c.file}: nothing in the project mounts or serves this app, so its ${c.routes.length} route${c.routes.length === 1 ? ' was' : 's were'} not judged`);
  }
  for (const c of model.cores) if (c.off && !c.mounted && !roots.includes(c)) result.notes.push(`${c.file}:${c.line}: this app is mounted only behind a setting that is off in the code, so its ${c.routes.length} route${c.routes.length === 1 ? ' was' : 's were'} not judged`);
  const same = (a, b) => a.way && b.way && a.file === b.file && a.line === b.line && a.way.key === b.way.key && a.way.from !== b.way.from && !!a.exported === !!b.exported && a.hosts.length === b.hosts.length && a.routes.map(key).sort().join('\n') === b.routes.map(key).sort().join('\n');
  for (let i = roots.length - 1; i > 0; i--) if (roots.slice(0, i).some((c) => same(c, roots[i]))) roots.splice(i, 1);
  // An app another one passes requests to is judged after it, with what was
  // established by then.
  const order = [...roots];
  const done = new Map();
  // app.all() that asks which method it was: one route for each it treats in
  // a way of its own.
  const byMethod = (core, r, t, from) => {
    // Five more readings of a route are paid for by the others.
    if (r.method !== 'ALL' || !t.byMethod || t.spent || ev.steps > 20000) return [{ entry: r, trace: t }];
    const ways = new Map();
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const one = (q) => (q.reg === r.reg && q.path === r.path && q.method === 'ALL' ? { ...q, method: m } : q);
      const entry = one(r);
      const at = traced(ev, web, model, { ...core, routes: core.routes.map(one) }, entry, from);
      const same = at.events.map((e) => `${e.type}:${e.file}:${e.line}:${e.facts.length ?? [...e.facts].length}`).join();
      if (!ways.has(same)) ways.set(same, { entry, trace: at });
      // PUT /login gets by where GET does, and is no less a login.
      else if (ways.get(same).entry.method === 'GET') ways.set(`${same}:sent`, ways.get(`${same}:sent`) ?? { entry, trace: at });
    }
    return ways.size > 1 ? [...ways.values()] : [{ entry: r, trace: t }];
  };
  const run = (core, start = NONE) => {
    const list = [];
    const dead = unreached(ev.root, core);
    for (const r of model.routesOf ? model.routesOf(core) : routesOf(core)) {
      if (typeof start === 'function' && !start(r)) continue;
      const from = typeof start === 'function' ? start(r) : core.behind ? [maybeFact(core.behind)] : start === null ? startOf(core, r) : start;
      const at = { framework: name, method: r.method, path: plain(r.path) ?? r.shown ?? null, file: r.file, line: r.line, column: r.column };
      if (core.foreign) { miss(name, { ...at, why: core.foreign }); continue; }
      if (core.version.major && !model.info.majors.includes(core.version.major)) { miss(name, { ...at, why: `it is ${name} ${core.version.major}, and ${model.info.majors.join(' and ')} are read` }); continue; }
      if (r.path === null || r.method === '?') { miss(name, { ...at, why: r.method === '?' ? 'its method is chosen at run time' : 'its path is built at run time' }); continue; }
      if (r.unseen) { miss(name, { ...at, why: r.handler?.why ?? 'another application answers there' }); continue; }
      // A limiter added after every route it was for runs, and guards nothing.
      web.dead = dead || r.kind === 'use' && !endpoint(r) && !files(r);
      const known = union(core.inside ? union(from, [maybeFact(`it runs inside the Durable Object ${core.inside}, and what the Worker asks of a caller before it passes a request on to it could not be told`)]) : union(from, tokened(core, r.path)), before(ev, web, core.hosted ?? core.exported ?? r.file, r.path));
      for (const w of byMethod(core, r, traced(ev, web, model, core, r, known), known)) list.push({ ...at, method: w.entry.method, column: r.column, entry: w.entry, core, trace: w.trace });
    }
    return list;
  };
  for (const h of web.hosts) for (const { core } of hosted(ev, web, h)) for (const c of model.cores) if (alike(core, c) && !c.hosts.includes(h)) c.hosts.push(h);
  const mains = order.filter((c) => c.exported).length > 1 ? workersOf(ev.root) : null;
  for (const c of order) if (mains?.has(c.exported)) c.direct = true;
  // An app nothing was seen to serve may be called from inside another's
  // handler: known once that one was followed.
  const late = order.filter((c) => !c.direct && (c.served || !c.exported));
  for (const core of order) if (!late.includes(core)) done.set(core, run(core));
  const reached = (c) => c.calls.length + c.hosts.length > 0 && c.calls.every((s) => s.length);
  // What was asked of a caller before the app got the request, whoever it
  // came through.
  // app.all('/billing/*', (c) => billing.fetch(c.req.raw)): what runs before
  // it for /billing/invoices/:id may be more than for every /billing/ path.
  const again = new Map();
  const askedAt = (c, i, r) => {
    const by = c.callsFrom?.[i];
    if (!by || !r.path || !/\*/.test(by.r.path ?? '') || by.r.path === r.path || pathCovers(by.r.path, r.path) !== 'yes') return [c.calls[i]];
    const at = `${c.id}:${by.core.id}:${by.core.routes.indexOf(by.r)}:${r.path}`;
    if (!again.has(at)) {
      const was = [c.calls, c.callsAt, c.callsFrom];
      [c.calls, c.callsAt, c.callsFrom] = [[], [], []];
      const one = { ...by.r, path: r.path };
      trace(ev, web, by.model, { ...by.core, routes: by.core.routes.map((q) => (q === by.r ? one : q)) }, one, by.from);
      again.set(at, c.calls);
      [c.calls, c.callsAt, c.callsFrom] = was;
    }
    return again.get(at).length ? again.get(at) : [c.calls[i]];
  };
  const startOf = (c, r) => {
    // A handler that passes on the request as it came is asked only for what
    // its own path takes.
    const at = c.calls.map((_, i) => i).filter((i) => !c.callsAt?.[i] || pathCovers(c.callsAt[i], r.path) !== 'no');
    const parts = at.length ? at.flatMap((i) => askedAt(c, i, r)) : [...c.calls];
    for (const h of c.hosts) if ((!h.method || r.method === 'ALL' || h.method === r.method) && (!h.path || !r.path || pathCovers(h.path, r.path) !== 'no')) parts.push(...hosted(ev, web, h, r.path).filter((q) => alike(q.core, c)).map((q) => q.facts));
    return parts.length && parts.every((p) => p.length) ? meetAll(parts) : start0(c);
  };
  // What an app mounted by a list of files (import.meta.glob) runs before its
  // routes is not known.
  const loose = web.buildLost.find((l) => l.mount);
  const start0 = (c) => (loose && !c.exported?.match(/(?:^|\/)(?:index|main|server|worker|app)\.\w+$/) && c.file !== loose.file ? union(NONE, [maybeFact(`it may be what is mounted at ${loose.file}:${loose.line}, which could not be followed`)]) : NONE);
  while (late.length) {
    // Then one that no other file takes: what calls the others.
    const at = [reached, (c) => c.exported && !taken.has(c.file), (c) => c.exported].map((f) => late.findIndex(f)).find((i) => i >= 0) ?? 0;
    const [core] = late.splice(at, 1);
    done.set(core, run(core, null));
  }
  // One that is mounted, and handed requests past what runs where it is.
  const handed = (c, r) => (c.callsTo ?? []).flatMap((to, i) => ((to === null ? !c.callsAt[i] || pathCovers(c.callsAt[i], r.path) !== 'no' : to === false || pathCovers(r.path, to) !== 'no') ? [to === false ? union(c.calls[i], [maybeFact(`${c.name ?? 'an app'} is handed a request whose path could not be told`)]) : c.calls[i]] : []));
  for (const core of model.cores) {
    if (!core.mounted || core.passed || order.includes(core) || !core.calls.length && !core.hosts.length) continue;
    const own = (r) => core.hosts.filter((h) => (!h.method || r.method === 'ALL' || h.method === r.method) && (!h.path || pathCovers(h.path, r.path) !== 'no')).flatMap((h) => hosted(ev, web, h, r.path).filter((q) => alike(q.core, core)).map((q) => q.facts));
    const from = (r) => { const all = r.path === null ? [] : [...handed(core, r), ...own(r)]; return all.length ? meetAll(all) : null; };
    order.push(core);
    done.set(core, run(core, from));
  }
  const had = new Map(result.routes.map((r) => [key(r), r]));
  for (const core of order) {
    // A handler for what no route names can do a route's work.
    const lost = notFoundOf(core);
    if (lost) { const t = traced(ev, web, model, { ...core, routes: [...core.routes, lost] }, lost, startOf(core, lost)); if (ownWrites(t).length || t.events.some((e) => e.own && e.type === 'call' && !!specOf(e.v) && /^(?:send\w*|create|run|generate\w*)$/.test(e.v.name ?? ''))) done.get(core).push({ framework: name, method: 'ALL', path: '/*', file: lost.file, line: lost.line, column: 1, entry: lost, core, trace: t }); else if (t.spent && !result.unread.some((u) => u.path === '/*' && u.file === lost.file && u.line === lost.line)) result.unread.push({ framework: name, method: 'ALL', path: '/*', file: lost.file, line: lost.line, column: 1, why: t.spent }); }
    for (const r of done.get(core)) {
      if (files(r.entry)) continue;
      // Middleware that never answers is not a route.
      if (r.trace.onlyPasses && !ownWrites(r.trace).length) continue;
      if (r.entry.kind === 'use' && !endpoint(r.entry) && ![...ownWrites(r.trace), ...r.trace.events.filter((e) => e.own && e.type === 'call' && !!specOf(e.v) && /^(?:send\w*|create|generate\w*|streamText)$/.test(e.v.name ?? ''))].some(() => r.trace.events.some((a) => a.type === 'respond' && a.own && !(a.v.status?.k === 'c' && a.v.status.v >= 400)))) continue;
      const twin = had.get(key(r));
      if (twin) { twin.also = [...(twin.also ?? []), r]; continue; }
      had.set(key(r), r);
      result.routes.push(r);
    }
    // One set only where the app is built, under a condition, is one of two things.
    for (const f of [core.onError, ...core.routes.map((r) => r.errors)].flatMap((q) => (q ? alts(settled(q)).map((a) => a.v) : [q]))) {
      const at = f?.k === 'nat' && core.errorAt ? core.errorAt : f?.k === 'fn' ? { node: f.node, file: f.file, line: f.node.loc.start.line } : null;
      if (!at || result.errors.some((e) => e.node === at.node)) continue;
      const t = start(ev);
      if (f.k === 'nat') t.entry = { r: at };
      try { model.followError(ev, core, f); } catch (e) { if (e instanceof Spent) t.spent = e.why; else if (!(e instanceof Thrown)) throw e; }
      if (t.spent) ev.short.add(`${at.file}:${at.line}\0an error handler was read in part (${t.spent}), so what it answers may not be known`);
      stop(ev);
      result.errors.push({ framework: name, node: at.node, file: at.file, line: at.line, trace: t, core });
    }
  }
}

// What the platform runs before an app: a Next.js project's middleware, and
// Cloudflare Pages' _middleware files.
const GUARDS = /\b(?:auth\w*|session\w*|token\w*|jwt\w*|clerk\w*|cookies?|withAuth|getUser)\b/i;
function before(ev, web, file, path) {
  const { root } = ev;
  const text = (f) => { try { return decode(readFileSync(join(root, f))); } catch { return null; } };
  const dirs = [];
  for (let d = posix.dirname(file); d !== '.'; d = posix.dirname(d)) dirs.push(d);
  const top = dirs.findIndex((d) => posix.basename(d) === 'functions');
  for (const d of top >= 0 ? dirs.slice(0, top + 1) : []) for (const e of ['ts', 'js', 'tsx', 'jsx']) if (text(`${d}/_middleware.${e}`) !== null) return [maybeFact(`${d}/_middleware.${e} runs before it and was not followed`)];
  const project = projectOf(root, file);
  const gate = gateOf(root, project, file);
  if (gate) return gate.why ? [maybeFact(gate.why)] : passing(ev, web, gate, path).facts;
  const edge = edgeOf(root, project, file, path);
  if (edge) return [maybeFact(`${edge} runs before it and was not followed`)];
  if (!/(?:^|\/)(?:app\/(?:.*\/)?route|pages\/api\/.*|proxy)\.[cm]?[jt]sx?$/.test(file)) return NONE;
  const mw = project === null ? null : middlewareFor(root, project === '.' ? '' : project);
  if (!mw || !covers(mw, path.replace(/^\/\x01[^/]*/, ''))) return NONE;
  // It may ask nothing of this path: if (pathname.startsWith('/dashboard')).
  if (passing(ev, web, { file: mw.file, names: ['middleware', 'proxy', 'default'], next: true }, path).free) return NONE;
  if (mw.auth) return [authFact('middleware', { file: mw.file })];
  return GUARDS.test(text(mw.file) ?? '') ? [maybeFact(`${mw.file} runs before it and was not followed`)] : NONE;
}

// Vercel's middleware.ts in a project without Next.js, and the edge functions
// netlify.toml puts before a path.
function edgeOf(root, project, file, path) {
  if (project === null) return null;
  const dir = project === '.' ? '' : `${project}/`;
  const read = (f) => { try { return decode(readFileSync(join(root, f))); } catch { return null; } };
  const guards = (f) => ['ts', 'js', 'mts', 'mjs'].map((e) => `${f}.${e}`).find((g) => GUARDS.test(read(g) ?? ''));
  if (/^api\//.test(file.slice(dir.length)) && !(depsOf(root, project) ?? []).includes('next')) {
    const at = guards(`${dir}middleware`);
    const only = at && read(at).match(/\bmatcher\s*:\s*(\[[^\]]*\]|['"][^'"]*['"])/)?.[1].match(/['"]([^'"]+)['"]/g)?.map((s) => s.slice(1, -1));
    if (at && (!only || only.some((m) => pathCovers(m.replace(/:\w+\*|\(\.\*\)/g, '*'), path) !== 'no'))) return at;
  }
  const toml = read(`${dir}netlify.toml`) ?? read('netlify.toml');
  for (const [, block] of toml?.matchAll(/\[\[edge_functions\]\]([^[]*)/g) ?? []) {
    const [on, name] = ['path', 'function'].map((k) => block.match(new RegExp(`^\\s*${k}\\s*=\\s*["']([^"']+)`, 'm'))?.[1]);
    const at = on && name && pathCovers(on, path) !== 'no' && guards(`${dir}netlify/edge-functions/${name}`);
    if (at) return at;
  }
  return null;
}

// What a SvelteKit, Astro or Nuxt project runs before one of its own routes.
const GATES = [
  { at: /(?:^|\/)\+(?:server|page\.server)\.[jt]s$/, files: ['src/hooks.server'], names: ['handle'], kit: true },
  { at: /(?:^|\/)src\/pages\/.*\.[jt]s$/, files: ['src/middleware', 'src/middleware/index'], names: ['onRequest'] },
];
function gateOf(root, project, file) {
  if (project === null) return null;
  const dir = project === '.' ? '' : `${project}/`;
  const has = (f) => ['ts', 'js', 'mts', 'mjs'].map((e) => `${f}.${e}`).find((f2) => existsSync(join(root, f2)));
  for (const g of GATES) if (g.at.test(file)) { const at = g.files.map((f) => has(`${dir}${f}`)).find(Boolean); if (at) return { ...g, file: at }; }
  if (/(?:^|\/)server\/(?:api|routes)\//.test(file) && existsSync(join(root, `${dir}server/middleware`))) return { why: `${dir}server/middleware runs before it and was not followed` };
  return null;
}
// What holds of a request for a path once that was run: { facts, free }, free
// when it asks nothing.
function passing(ev, web, gate, path) {
  const had = (ev.gated ??= new Map());
  const k = `${gate.file} ${path}`;
  if (had.has(k)) return had.get(k);
  const mod = ev.load(gate.file);
  let fn = gate.names.map((n) => ev.exported(mod, n)).find(Boolean);
  fn = fn && settled(fn);
  if (fn?.k === 'x' && fn.name === 'defineMiddleware') fn = settled(fn.args?.[0] ?? UNDEF);
  const unsure = { facts: GUARDS.test(mod.text ?? '') ? [maybeFact(`${gate.file} runs before it and was not followed`)] : NONE, free: false };
  had.set(k, unsure);
  if (fn?.k !== 'fn') return unsure;
  const passes = [];
  let whole = true;
  // Whether these frameworks match a path as it was sent is theirs to know.
  web.decoded = true;
  asHost(ev, web, path, (req) => {
    const given = asGiven(web, req, !gate.next);
    const next = nat('next', (e) => { passes.push(e.facts); return promise(x({ name: 'response', response: true, always: true })); });
    const out = ev.awaited(ev.call(fn, gate.kit ? [obj([['event', given], ['resolve', next]])] : [given, gate.next ? x({ name: 'event', always: true }) : next], fn.node));
    if (gate.next) for (const a of alts(settled(out))) if (a.v.k !== 'resp' && !/^(?:redirect|json|error)$/.test(a.v.name ?? '')) passes.push(union(ev.facts, a.facts));
  }, () => { whole = false; });
  web.decoded = false;
  const out = !whole || !passes.length ? unsure : { facts: meetAll(passes), free: passes.some((p) => !p.length) };
  had.set(k, out);
  return out;
}

// The functions that hand a request to an app from outside of it: an exported
// handler, one given to another server, a Worker's class.
// app/api/admin/[...route]/route.ts takes /api/admin/*.
const nextPath = (file) => {
  const m = file.match(/(?:^|\/)app\/(.*)\/route\.[cm]?[jt]sx?$/);
  if (!m) return null;
  const parts = m[1].split('/').filter((p) => !/^\(.*\)$|^@/.test(p));
  const rest = parts.findIndex((p) => /^\[{1,2}\.\.\./.test(p));
  return `/${(rest < 0 ? parts : [...parts.slice(0, rest), '*']).map((p) => p.replace(/^\[(\w+)\]$/, ':$1')).join('/')}`;
};
const VERBS = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;
function handedTo(ev, web) {
  for (const mod of [...ev.files.values()]) {
    if (!mod.program || isTest(ev.root, mod.file)) continue;
    const names = [];
    for (const [name, cell] of mod.env.vars) {
      if (cell.imp) { const { file } = web.modules.resolve(cell.imp.from, cell.imp.spec); if (!file || !ev.files.has(file)) continue; }
      const v = settled(ev.read(cell));
      const safe = name.replace(/\$/g, '\\$');
      if (v.k === 'app') names.push(`${safe}\\s*\\.\\s*(?:fetch|request)\\b`); else if (v.appFetch) names.push(`${safe}\\b`);
    }
    if (!names.length || !new RegExp(`(?<![\\w$.])(?:${names.join('|')})`).test(mod.text)) continue;
    // export { handler as GET, handler as PUT }: the same one, asked as each.
    const seen = new Map();
    const deep = (value, depth, at) => {
      const v = settled(value ?? UNDEF);
      const as = `${at.method ?? ''} ${at.path ?? ''}`;
      if (seen.get(v)?.has(as)) return;
      if (depth > 5) { if (['fn', 'app', 'cls'].includes(v.k) || v.appFetch) web.short.push(`${mod.file}\0what a file hands out is nested deeper than is followed, so an app in there was not judged`); return; }
      seen.set(v, (seen.get(v) ?? new Set()).add(as));
      if (v.appFetch) { if (at.out && (at.method || at.path)) web.host(v, false, { method: at.method, path: at.path, file: mod.file }); else if (at.out) v.appFetch.direct = true; return; }
      if (v.k === 'fn') web.host(v, false, { method: at.method, why: at.why, path: at.path });
      else if (v.k === 'cls') {
        let base = v;
        while (base.sup) base = base.sup;
        const kind = base.base?.name ?? '';
        if (v.mod === mod && /^(?:DurableObject|Agent|McpAgent|WorkerEntrypoint)$/.test(kind)) web.host(v, false, kind === 'WorkerEntrypoint' ? {} : { why: `it runs inside the Durable Object ${v.name}, and what the Worker asks of a caller before it passes a request on to it could not be told` });
      } else if (v.k === 'any') for (const a of v.alts) deep(a.v, depth + 1, at);
      else if (v.k === 'arr') for (const i of v.items) deep(i, depth + 1, at);
      else if (v.k === 'obj') {
        const mw = v.props.get('middleware');
        const why = mw && !(mw.k === 'arr' && !mw.items.length) ? `the middleware given beside it in ${mod.file} was not followed` : at.why;
        for (const [k, w] of v.props) if (k !== 'middleware') deep(w, depth + 1, { ...at, why, method: VERBS.test(k) ? k : at.method, path: /^\//.test(k) ? k : at.path });
      } else if (v.k === 'x' && v.args) for (const a of v.args) deep(a, depth + 1, { ...at, out: false });
    };
    for (const [name, v] of ev.membersOf(mod) ?? []) deep(v, 0, { out: true, method: VERBS.test(name) ? name : null, path: nextPath(mod.file) });
    for (const g of web.given) if (g.file === mod.file) for (const a of g.args) deep(a, 0, { out: g.serves === true });
  }
}

// app.mount('/old', other.fetch), other being an app that is read too: its
// routes, under that path.
// An entry of the inner app sees the path without what it is mounted under,
// unless it is given the request as it came.
function unfold(core, short, depth = 0) {
  if (!core.routes.some((e) => e.inner)) return;
  if (depth > 8) { short.push(`${core.file}:${core.line}\0apps are mounted deeper inside one another than is followed, so what they answer was not judged`); return; }
  core.routes = core.routes.flatMap((e) => {
    if (!e.inner || !e.path) return [e];
    unfold(e.inner, short, depth + 1);
    // app.get('/old/*', mount(...)): what is in there gets no other method.
    const taken = e.method === 'ALL' ? e.inner.routes : e.inner.routes.filter((r) => r.method === 'ALL' || r.method === e.method).map((r) => ({ ...r, method: e.method }));
    if (e.whole) return taken.filter((r) => r.path === null || pathCovers(e.path, r.path) !== 'no').map((r) => ({ ...r, within: [e.path, ...(r.within ?? [])], slash: r.slash || !e.inner.strict, conds: [...e.conds, ...r.conds] }));
    // Mounted at one path and not under it: the app in there sees / alone.
    if (!e.path.endsWith('/*')) return taken.filter((r) => r.path === null || pathCovers(r.path, '/') !== 'no').map((r) => ({ ...r, path: r.path === null ? null : e.path, strip: `${e.path}${r.strip ?? ''}`, conds: [...e.conds, ...r.conds] }));
    // A * in what it is mounted under is one segment, though nothing follows it.
    const under = e.path.slice(0, -2).replace(/\/\*(?=\/|$)/g, '/:any');
    // /old and /old/ are both / in there, and an app that is not strict takes a / after any path.
    const slash = (r) => r.path === '/' || !e.inner.strict || !!r.slash;
    return taken.map((r) => ({ ...r, path: r.path === null ? null : mergePath(under || '/', r.path), slash: slash(r), strip: `${under}${r.strip ?? ''}`, conds: [...e.conds, ...r.conds] }));
  });
}

// What an OAuthProvider asks a token of: every request it gives the app, or,
// where the app has the others too, those under its API's paths.
function tokened(core, path) {
  if (!core.oauth) return NONE;
  const { file, under } = core.oauth;
  if (!core.open && !core.exported && !core.direct) return [authFact('middleware', { file })];
  const at = under.map((u) => (typeof u.v === 'string' ? u.v : null));
  const fixed = path.split(/[:*{]/)[0];
  const far = at.map((u) => u?.match(/^https?:\/\/[^/]+(.*)$/)?.[1]).some((u) => u !== undefined && fixed.startsWith(u));
  if (far) return [maybeFact(`${file} asks a token for it on one host only`)];
  if (at.some((u) => u !== null && fixed.startsWith(u))) return [authFact('middleware', { file })];
  return at.includes(null) ? [maybeFact(`the paths ${file} asks a token for are built at run time`)] : NONE;
}

// server.ts imports './guard', and worker.ts, which wrangler starts, does
// not: what a file adds to an app is there only where that file is loaded.
function apart(ev, web, model) {
  for (const main of workersOf(ev.root)) {
    if (!ev.files.has(main)) continue;
    const loads = new Set([main]);
    for (const f of loads) for (const m of (ev.files.get(f)?.text ?? '').matchAll(SPEC)) { const { file } = web.modules.resolve(f, m[2]); if (file && ev.files.has(file)) loads.add(file); }
    for (const c of model.cores) if (loads.has(c.file)) c.routes = c.routes.map((e) => (e.kind !== 'use' || loads.has(e.file) ? e : { ...e, conds: [...e.conds, { text: `${main} does not load ${e.file}`, file: e.file, i: 0, n: 0, test: `${main} ${e.file}` }] }));
  }
}

// The files wrangler starts a Worker from: each answers requests of its own,
// whoever else calls it.
const configsOf = (root) => walk(root, (n) => /^wrangler\.(?:toml|jsonc?)$/.test(n));
function workersOf(root) {
  const out = new Set();
  for (const file of configsOf(root)) {
    let text;
    try { text = decode(readFileSync(join(root, file))); } catch { continue; }
    const m = text.match(/^\s*"?main"?\s*[=:]\s*["']([^"'\n]+)["']/m);
    if (m) out.add(posix.normalize(posix.join(posix.dirname(file), m[1])));
  }
  return out;
}

// A request, up to where the project's own server hands it to an app.
function hosted(ev, web, h, path = null) {
  if (h.ran.has(path)) return h.ran.get(path);
  const { fn, node } = h;
  const out = [];
  asHost(ev, web, path, (req) => {
  const given = node ? obj([['headers', web.input(req, 'header')], ['url', web.input(req, 'url')], ['method', x({ name: 'method' })]], { cred: req, request: true }) : asGiven(web, req);
  const run = fn.k === 'cls' ? ev.member(ev.construct(fn, [], fn.node), 'fetch', fn.node, true) : fn;
  ev.awaited(ev.call(run, [given, node ? x({ name: 'res', always: true }) : web.env, x({ name: 'ctx', always: true })], fn.node));
  }, (why) => { if (!h.spent) web.short.push(`${h.file ?? fn.mod?.file}\0what hands requests to an app was read in part (${h.spent = why}), so what it asks of a caller first may not be known`); }, out);
  const more = [...(h.why ? [maybeFact(h.why)] : []), ...(path === null ? [] : before(ev, web, fn.mod?.file ?? h.file, path))];
  const all = out.map((q) => ({ core: q.core, facts: more.length ? union(q.facts, more) : q.facts }));
  h.ran.set(path, all);
  return all;
}
// The platform's request, under the names its hosts give it.
function asGiven(web, req, kit = false) {
  const raw = web.raw(req);
  const url = () => x({ name: 'URL', url: true, args: [web.input(req, 'url')], call: true, made: true, always: true });
  const jar = obj([['get', nat('get', (e, [n]) => web.input(req, 'cookie', [n?.k === 'c' ? String(n.v) : '*']))], ['has', nat('has', (e, [n]) => web.input(req, 'cookie', [n?.k === 'c' ? String(n.v) : '*']))], ['getAll', nat('getAll', () => web.input(req, 'cookie'))]]);
  const out = obj([...raw.props], { cred: req, request: true });
  for (const [k, v] of [['request', raw], ['req', raw], ['nextUrl', url()], ...(kit ? [['url', url()]] : []), ['cookies', jar], ['locals', x({ name: 'locals', always: true })], ['respondWith', nat('respondWith', (e, [p]) => (p ? e.awaited(p) : UNDEF))], ['waitUntil', nat('waitUntil', () => UNDEF)]]) out.props.set(k, v);
  return out;
}
function asHost(ev, web, path, run, bad = () => {}, out = []) {
  const t = start(ev);
  const req = {};
  Object.assign(web, { current: req, hosting: true, ownPath: false, pathname: path === null ? null : pathOf(path, (n) => web.input(req, 'param', [n], { always: true })) });
  ev.stack.push({ mod: { file: null, exports: new Map(), stars: [], text: '' }, node: null });
  try { run(req); } catch (e) { if (e instanceof Spent) bad(e.why); else if (!(e instanceof Thrown)) throw e; }
  for (const e of t.events) if (e.type === 'dispatch') out.push({ core: e.core, facts: e.facts });
  stop(ev);
  web.hosting = false;
}

// Every route of an app: the last handler of each registration.
const files = (e) => e.kind === 'use' && e.handler?.mw === 'serveStatic';
function routesOf(core) {
  const by = new Map();
  for (const e of core.routes) {
    const k = `${e.method}|${e.path}|${e.shown}|${e.reg.start}|${e.reg.end}|${e.file}`;
    by.set(k, e);
  }
  const all = [...by.values()];
  // Middleware that answers some requests itself is looked at too: it is a
  // route when it writes and answers.
  // Files served are no route either, and what is run before them is run.
  return all.filter((e) => e.kind !== 'use' || files(e) || endpoint(e) || e.handler?.k === 'fn' || e.handler?.k === 'nat' && !e.handler.mw);
}
function notFoundOf(core) {
  const f = core.notFound;
  return f?.k !== 'fn' ? null : { method: 'ALL', path: '/*', shown: null, handler: f, node: f.node, reg: {}, kind: 'notFound', file: f.file, line: f.node.loc.start.line, column: 1, conds: [], late: [], base: '/' };
}
// use() with a function that takes no next can only answer.
function endpoint(e) {
  const h = e.handler;
  if (e.mount) return true;
  if (h?.k === 'fn') return h.node.params.length < 2 && !/\barguments\b/.test(h.mod.text.slice(h.node.start, h.node.end)) && h.node.params.every((p) => p.type !== 'RestElement');
  return ['trpcServer', 'graphqlServer'].includes(h?.name);
}

function start(ev) {
  if (!ev.builtAt) { loosen(ev); afresh(); }
  const t = { adds: ev.adds ??= adder(ev.root), then: [], kept: new Set(), weighed: [], events: [], lost: [], own: false, step: null, through: new Set(), gates: new Map(), passes: new Set(), handled: new Set(), threw: [], opaque: null, spent: null, at: now() };
  Object.assign(ev, { trace: t, dirty: false, builtAt: ev.builtAt || now(), facts: NONE, conds: [], steps: 0, stack: [], frames: [{ returns: [], mark: 0 }] });
  ev.trail.length = 0;
  return t;
}
function stop(ev) { ev.undo(0); Object.assign(ev, { trace: null, facts: NONE, conds: [], stack: [], frames: [] }); }

function traced(ev, web, model, core, r, from) {
  const t = trace(ev, web, model, core, r, from);
  const kept = t.spent ? [] : [...t.kept].filter((c) => !c.loose);
  remembered(kept);
  return kept.length ? trace(ev, web, model, core, r, from) : t;
}
export const tooLarge = (r) => `${r.file}:${r.line}\0a route works with a value too large to look through, so what it holds may not be known`;
function trace(ev, web, model, core, r, from) {
  const t = start(ev);
  const before = cut.times;
  t.entry = { model, core, r, from };
  web.looked = false;
  ev.stack.push({ mod: { file: r.file, exports: new Map(), stars: [], text: '' }, node: r.node });
  try { const f = model.follow(ev, core, r, from); t.chain = f.chain; } catch (e) {
    if (e instanceof Spent) t.spent = e.why;
    else if (!(e instanceof Thrown)) { t.spent = `an error stopped its reading (${describe(e)})`; if (process.env.KERCKHOFFS_DEBUG) throw e; }
  }
  t.looked = web.looked;
  for (const p of t.named ?? []) ev.drop(p);
  stop(ev);
  if (cut.times > before) { ev.short.add(tooLarge(r)); t.cut ??= tooLarge(r).split('\0')[1]; }
  if (!t.opaque && t.blind) t.opaque = t.blind.why ? `${t.blind.why} (${t.blind.file}:${t.blind.line})` : `what is called at ${t.blind.file}:${t.blind.line} could not be found`;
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
      const takes = last.type === 'Identifier' && new RegExp(`\\b(?:function\\s+${last.name}\\s*|${last.name}\\s*(?::[^=\\n]*)?=\\s*(?:async\\s*)?)\\(\\s*\\w+\\s*:\\s*(?:\\w+\\.)?Context\\b`).test(text);
      const handler = /Function/.test(last.type) || ['Identifier', 'MemberExpression', 'CallExpression'].includes(last.type);
      if (path === null || !(path.startsWith('/') || path === '*') || !handler) return;
      if (!/Function/.test(last.type) && !takes && !(a.type === 'StringLiteral' && c.property.name !== 'on' && rootIsApp(c.object, text, frameworks))) return;
      if (lines.has(n.loc.start.line) || [...lines].some((l) => l === c.property.loc.start.line)) return;
      // Never added, and so not for the reader of the other frameworks either.
      if (ev.skipped?.has(n)) { if (!result.claimed.has(file)) result.claimed.set(file, new Set()); result.claimed.get(file).add(n.loc.start.line).add(c.property.loc.start.line); return; }
      if (model(result, n)) return;
      if (fn && ev.ran.has(fn) && !result.web.midway.has(n) && !takes && !rootIsApp(c.object, text, frameworks)) return;
      const verb = c.property.name;
      miss(frameworks[0].name, { method: ['route', 'mount', 'on', 'openapi'].includes(verb) ? null : verb.toUpperCase(), path, file, line: c.property.loc.start.line, column: n.loc.start.column + 1, why: 'the code that adds it was not reached', ...(['route', 'mount'].includes(verb) ? { mounts: true } : {}), ...(takes ? { also: true } : {}) });
    });
  }
}
const model = (result, n) => result.web.models.some((m) => m.claimed.has(n));
// A router that is mounted only by code that was not reached: what runs before
// it, and the first part of its address, stand in that code.
function unplaced(ev, result) {
  const taken = (file) => [...(ev.files.get(file)?.text ?? '').matchAll(SPEC)].map((m) => result.modules.resolve(file, m[2]).file).filter((f) => f && f !== file);
  for (const u of result.unread.filter((q) => q.mounts)) {
    const near = taken(u.file);
    const reached = new Set([...near, ...near.flatMap(taken)]);
    for (const r of result.routes) if (!r.core.mounted && !r.core.calls.length && !r.core.hosts.length && r.file !== u.file && reached.has(r.core.exported ?? r.core.file ?? r.file)) r.unplaced ??= u.file;
  }
}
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

