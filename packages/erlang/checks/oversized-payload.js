// oversized-payload (DAT-04, DAT-08, DAT-09; fixture L04): responses bigger
// than their caller needs, and pages that call their service once per item.
// Static: reads source and server configuration, runs nothing.
//
// Reported:
//   - DAT-04, warning: a pg statement that selects every column (`*` or
//     `t.*`) and can return many rows, in code a request handler reaches.
//     Not reported: a statement bounded by a key (equality on the primary
//     key or a unique column) or by LIMIT 1, a count, and a table the owner
//     names under smallTables. A supabase-js select('*'), or select()
//     with no columns, is read the same way (lib/db.js); single,
//     maybeSingle, limit(1) and eq on a unique column bound it.
//   - DAT-08, warning: an Express, Fastify or Hono app that serves request
//     handlers with no compression. Compression is found as the
//     `compression` middleware (Express), `@fastify/compress` registered
//     (Fastify), or a proxy configuration in the repository that compresses
//     (nginx `gzip on`, a Caddyfile `encode`). One finding per app, by hand
//     where nothing it serves was seen to be large. A Hono app is judged
//     where @hono/node-server serves it; its own compress needs no package,
//     so it comes with edits. Routes of a Fastify app that its compression
//     does not reach are reported as that.
//   - DAT-09, warning: a call to the service's own API (a URL that starts
//     with `/`) inside a loop over a list, with the loop's item in the URL:
//     a page that makes one call per item. Loops over a literal list of ten
//     or fewer, and `while` loops (pagination), are not reported. Page code
//     is judged wherever it is, since no request handler reaches it.
// With no request handler found, DAT-04 and DAT-08 are info.
//
// Fixes are guided: which columns the caller uses, which endpoint to batch
// behind, and whether a proxy compresses are judgements.

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { excluded } from '../lib/scope.js';
import { ts, build, position, relOf } from '../lib/program.js';
import { unwrap, origin, isLib, isGlobal, symbolAt, functionName, declOf, evalObject, lookup } from '../lib/resolve.js';
import { readSources } from '../lib/sources.js';
import { decode, perFile } from '../lib/isolate.js';
import { proxyFiles } from '../lib/proxies.js';
import { findHandlers, functionsOf } from '../lib/handlers.js';
import { databases, prismaFacts, sqlFacts, splitTop } from '../lib/db.js';
import { leftOut } from '../lib/left-out.js';
import { readSchema, tableNamed, keyHeld, oneRowEach } from '../lib/schema.js';
import { fastifyReach, holdsStreams, honoEdits, honoFrom, answers, honoServed, isCompress, mixes } from '../lib/compression.js';
import { finding, fingerprint } from '../core/finding.js';

export const CHECK = 'oversized-payload';
const FIXED_LIST = 10;
const CALL_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'request', 'fetch']);
const ITERATORS = new Set(['map', 'forEach', 'flatMap']);

const SELECT_NOTE = 'Select the columns the response and its callers use, not every column: a list multiplies each unused column by its rows (DAT-04).';
// @fastify/compress reaches only routes that are added once it is loaded, hence the await, and leaves an event stream as
// it is. compression packs one like any other text, and holds its events back until something flushes them.
const BREACH = " Leave out an answer that holds both a secret of the app's, such as a CSRF token, and what the caller sent: compressed, its length gives the secret away (BREACH).";
const NAMES = { fastify: 'Fastify', express: 'Express', hono: 'Hono' };
const NEEDS = { fastify: '@fastify/compress', express: 'compression middleware', hono: 'compression middleware' };
const COMPRESS_NOTE = {
  hono: "Where nothing in front of the app compresses, use Hono's own compress first, before the routes: import { compress } from 'hono/compress'; app.use(compress()). From hono 4.13 on it leaves live streams, parts of a file and answers that are compressed already as they are; before 4.7 it compresses a live stream too, so update hono first. Where something in front compresses, change nothing (DAT-08).",
  fastify: "Where nothing in front of the app compresses, add the package (npm install @fastify/compress), and load it before the first route and before @fastify/static: import compress from '@fastify/compress'; await app.register(compress). Without the await, routes written right after it are not compressed. It leaves live streams (text/event-stream) and answers that are compressed already as they are. Where something in front compresses, change nothing (DAT-08).",
  express: "Where nothing in front of the app compresses, add the package (npm install compression), and use it before the routes: import compression from 'compression'; app.use(compression({ filter: (req, res) => !/^text\\/event-stream/i.test(String(res.getHeader('Content-Type'))) && compression.filter(req, res) })). The filter leaves live streams as they are: compressed, their events wait until something flushes them. Where something in front compresses, change nothing (DAT-08).",
};
// Hosts whose own edge compresses what an app sends, by the file that names them, as their documentation says. Heroku
// says that it does not.
const EDGES = [
  { files: ['render.yaml', 'render.yml'], name: 'Render' },
  { files: ['railway.json', 'railway.toml'], name: 'Railway' },
  { files: ['fly.toml'], name: 'Fly.io', when: /^\s*\[http_service\]|handlers\s*=\s*\[[^\]]*["']http["']/m },
];
const CHATTY_NOTE = 'Fetch what the page shows for every item in one call: give the service an endpoint that takes the list (GET /items/prices?ids=1,2,3, with a cap on the ids) and look the results up by key, rather than one call per item (DAT-09).';

export function run(root, { handlers: brief = [], smallTables = [] } = {}) {
  const { files, gaps } = readSources(root);
  const cx = { ...build(files), files };
  const rels = [...files.keys()].sort();
  const H = findHandlers(cx, rels, gaps, brief);
  const db = databases(cx, prismaFacts(root, gaps).models);
  const sql = sqlFacts(root, gaps);
  const schema = readSchema(root, gaps);
  const small = new Set(smallTables.map((t) => t.toLowerCase()));
  const stats = { files: files.size, handlers: H.handlers.length, selects: 0, apps: 0, pageLoops: 0, proxyCompresses: [], skipped: { boundedByKey: 0, smallTable: 0, outsideRequests: 0, fixedList: 0, compressed: 0 }, notes: [...H.notes] };
  const findings = [];
  const unsure = H.handlers.length ? null : ' Erlang found no request handler, so whether a request runs this is unknown (name entry points under handlers in erlang.config.json).';

  function locationOf(node) {
    const anchor = ts.isCallExpression(node) ? node.expression : node;
    const p = position(anchor);
    const symbol = symbolAt(node);
    return { file: relOf(node.getSourceFile().fileName), line: p.line, column: p.column, ...(symbol ? { symbol } : {}) };
  }
  const lineOf = (node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const fileOf = (node) => relOf(node.getSourceFile().fileName);
  const who = (node, reach) => {
    let named;
    for (let n = node.parent; n && !named; n = n.parent) if (ts.isFunctionLike(n)) named = functionName(n);
    return named ?? (reach?.length ? `The ${reach[0].label} handler` : 'Module code');
  };
  const endpointsOf = (reach) => [...new Map(reach.filter((h) => h.endpoint).map((h) => [h.label, h.endpoint])).values()];
  const uniqueColumns = (table) => {
    const out = new Set(['id']);
    for (const [t, cols] of sql.unique) if (t === table) for (const c of cols) out.add(c);
    return out;
  };

  // ---- DAT-04: SELECT * that can return many rows.
  function selectStar(d) {
    const raw = db.sqlText(d.node.arguments[0]);
    if (raw === null) return null;
    const low = raw.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''").replace(/\s+/g, ' ').trim().toLowerCase();
    const list = low.match(/^\(?\s*select\s+(?:distinct\s+)?([\s\S]*?)\s+from\b/);
    if (!list || !splitTop(list[1]).some((c) => /^(\w+\.)?\*$/.test(c.trim()))) return null;
    stats.selects++;
    // A star over a query that names its columns gives those.
    if (/\bfrom\s*\(/.test(low) && low.indexOf('from') === low.search(/\bfrom\s*\(/)) return null;
    const from = low.match(/\bfrom\s+"?(?:\w+"?\.)?"?(\w+)"?/);
    const table = from?.[1] ?? null;
    if (table && small.has(table)) { stats.skipped.smallTable++; return null; }
    if (/\blimit\s+1\b/.test(low)) { stats.skipped.boundedByKey++; return null; }
    const where = low.match(/\bwhere\b([\s\S]*?)(?:\border\s+by\b|\bgroup\s+by\b|\blimit\b|\bfor\s+update\b|$)/);
    // A key of one table does not bound the rows joined to it.
    if (where && !/\bor\b/.test(where[1])) {
      const tables = new Map();
      for (const j of low.matchAll(/\b(?:from|join)\s+"?(?:\w+"?\.)?"?(\w+)"?(?:\s+(?:as\s+)?(?!on\b|using\b|where\b|join\b|left\b|right\b|inner\b|outer\b|full\b|cross\b|natural\b|order\b|group\b|limit\b)(\w+))?/g)) { tables.set(j[2] ?? j[1], j[1]); }
      const lead = [...tables.keys()][0];
      const held = new Map();
      const pinned = new Set();
      for (const m of where[1].matchAll(/(?:"?(\w+)"?\.)?"?(\w+)"?\s*=\s*(\$\d+|''|\d+)/g)) {
        const name = m[1] ?? lead;
        held.set(name, [...held.get(name) ?? [], m[2]]);
        if (uniqueColumns(tables.get(name)).has(m[2]) || keyHeld(tableNamed(schema, tables.get(name)), held.get(name))) pinned.add(name);
      }
      if (pinned.size && oneRowEach(low, pinned, lead, tables, uniqueColumns)) { stats.skipped.boundedByKey++; return null; }
    }
    return { table };
  }

  // supabase-js: select('*'), or select() with no columns, which means the
  // same, on a chain that can return many rows.
  function supabaseStar(d) {
    if (d.method !== 'select') return null;
    const cols = unwrap(d.steps[1].args[0]);
    if (cols && !(ts.isStringLiteralLike(cols) && cols.text.split(',').some((c) => c.trim() === '*'))) return null;
    stats.selects++;
    const table = d.model?.toLowerCase() ?? null;
    if (table && small.has(table)) { stats.skipped.smallTable++; return null; }
    const after = d.steps.slice(2);
    const head = lookup(evalObject(cx, d.steps[1].args[1]), 'head');
    if (!head.absent) return null;
    const keyed = (x) => { const a = unwrap(x.args[0]); return x.name === 'eq' && a && ts.isStringLiteralLike(a) && uniqueColumns(table).has(a.text); };
    const one = (x) => x.name === 'limit' && unwrap(x.args[0])?.getText() === '1';
    if (after.some((x) => x.name === 'single' || x.name === 'maybeSingle' || keyed(x) || one(x))) { stats.skipped.boundedByKey++; return null; }
    return { table };
  }

  // ---- DAT-09: a call to the service's own API in a loop over a list.
  // The URL's text when it is a relative path: a string or template that
  // starts with '/'.
  function relativeUrl(a) {
    a = unwrap(a);
    if (!a) return null;
    if (ts.isStringLiteralLike(a)) return a.text.startsWith('/') ? a : null;
    if (ts.isTemplateExpression(a)) return a.head.text.startsWith('/') ? a : null;
    return null;
  }
  function isRequestCall(call) {
    if (!call.arguments.length || !relativeUrl(call.arguments[0])) return false;
    const callee = unwrap(call.expression);
    if (ts.isIdentifier(callee)) return isGlobal(origin(cx, callee), 'fetch') || callee.text === 'fetch';
    return ts.isPropertyAccessExpression(callee) && CALL_METHODS.has(callee.name.text);
  }
  // The loop around a node that iterates over a list, and the names its
  // items are bound to: { loop, names, body } or null.
  function listLoopOf(node) {
    for (let n = node.parent; n; n = n.parent) {
      if (ts.isSourceFile(n)) return null;
      if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && within(node, n.statement)) {
        return { loop: n, names: bindingNames(n.initializer), list: n.expression };
      }
      if (ts.isFunctionLike(n) && ts.isCallExpression(n.parent) && n.parent.arguments[0] === n) {
        const c = unwrap(n.parent.expression);
        if (ts.isPropertyAccessExpression(c) && ITERATORS.has(c.name.text) && n.parameters.length) {
          return { loop: statementOf(n.parent), names: bindingNames(n.parameters[0].name), list: c.expression };
        }
      }
    }
    return null;
  }
  const within = (n, outer) => n.getStart() >= outer.getStart() && n.end <= outer.end;
  const statementOf = (n) => { let s = n; while (s.parent && !ts.isBlock(s.parent) && !ts.isSourceFile(s.parent)) s = s.parent; return s; };
  function bindingNames(b) {
    const out = new Set();
    const visit = (x) => {
      if (!x) return;
      if (ts.isIdentifier(x)) { out.add(x.text); return; }
      if (ts.isVariableDeclarationList(x)) { x.declarations.forEach((d) => visit(d.name)); return; }
      if (ts.isObjectBindingPattern(x) || ts.isArrayBindingPattern(x)) x.elements.forEach((e) => { if (!ts.isOmittedExpression(e)) visit(e.name); });
    };
    visit(b);
    return out;
  }
  const mentions = (node, names) => {
    let found = false;
    const visit = (n) => { if (found) return; if (ts.isIdentifier(n) && names.has(n.text)) found = true; else ts.forEachChild(n, visit); };
    visit(node);
    return found;
  };
  // A literal list of at most FIXED_LIST items: fixed, not growing.
  function fixedList(e) {
    e = unwrap(e);
    if (ts.isIdentifier(e)) {
      const d = declOf(cx, e)?.decl;
      if (d && ts.isVariableDeclaration(d) && d.initializer && ts.getCombinedNodeFlags(d.parent) & ts.NodeFlags.Const) e = unwrap(d.initializer);
    }
    return !!e && ts.isArrayLiteralExpression(e) && e.elements.length <= FIXED_LIST && !e.elements.some(ts.isSpreadElement);
  }
  // The lines the person changes: the loop, the variable it fills when that
  // is declared just before it, and the statements after it that read that
  // variable.
  function chattyLines(loop) {
    const lines = new Set();
    const span = (n) => { const sf = n.getSourceFile(); const a = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1; const b = sf.getLineAndCharacterOfPosition(n.end).line + 1; for (let i = a; i <= b; i++) lines.add(i); };
    span(loop);
    const block = loop.parent;
    if (block && (ts.isBlock(block) || ts.isSourceFile(block))) {
      const list = block.statements;
      const i = list.indexOf(loop);
      const filled = new Set();
      const visit = (n) => {
        if (ts.isCallExpression(n)) { const c = unwrap(n.expression); if (ts.isPropertyAccessExpression(c) && ['push', 'set', 'add'].includes(c.name.text) && ts.isIdentifier(unwrap(c.expression))) filled.add(unwrap(c.expression).text); }
        ts.forEachChild(n, visit);
      };
      visit(loop);
      const prev = list[i - 1];
      if (prev && ts.isVariableStatement(prev) && prev.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && filled.has(d.name.text))) span(prev);
      for (const s of list.slice(i + 1)) if (mentions(s, filled)) span(s);
    }
    return [...lines].sort((a, b) => a - b).map((line) => ({ file: fileOf(loop), line }));
  }

  // ---- DAT-08: an app with no compression.
  const apps = [];
  let compressed = false;
  // Pages, scripts and lists are what compression makes smaller. A short JSON
  // answer fits in one packet either way.
  let large = false;
  const mixed = [];
  // A page may be made where no handler was seen to reach, so an edit waits for no such doubt either.
  let secretNear = [...files.values()].some((t) => /(?:csrf|xsrf)[_-]?token/i.test(t));
  const answered = (n, given) => {
    const mix = mixes(cx, given, (d) => !!d && H.requestParam(d));
    if (!mix) return;
    secretNear = true;
    if (mix.sent && H.reach(n).length) mixed.push({ ...mix, node: n });
  };
  const partly = [];
  const STATIC = new Set(['@hono/node-server/serve-static', '@fastify/static', 'fastify-static', 'serve-static', 'sirv', 'koa-static', '@fastify/view', '@fastify/vite', 'vite', 'next']);
  function sendsMuch(n, o) {
    if (o.k === 'import' && (STATIC.has(o.module) || o.module === 'express' && o.path?.at(-1) === 'static')) return true;
    if (n.arguments.some((a) => { const p = ts.isIdentifier(unwrap(a) ?? a) ? origin(cx, a) : null; return p?.k === 'import' && STATIC.has(p.module); })) return true;
    const c = unwrap(n.expression);
    const name = ts.isPropertyAccessExpression(c) ? c.name.text : ts.isIdentifier(c) ? c.text : '';
    if (/^(?:render|renderToString|renderToPipeableStream|sendFile|sendfile|download)$/.test(name)) return true;
    if (name === 'static' && ts.isPropertyAccessExpression(c) && isLib(origin(cx, c.expression), 'express')) return true;
    if (name === 'find' && !/\.\s*(?:limit|findOne|cursor)\s*\(/.test(chainAfter(n)) && (!n.arguments.length || ts.isObjectLiteralExpression(unwrap(n.arguments[0]) ?? n) && !unwrap(n.arguments[0]).properties.some((p) => /^(?:_?id)$/.test(p.name?.getText() ?? '')))) return H.reach(n).length > 0;
    const d = db.dbCall(n);
    if (d?.op !== 'read' || H.handlers.length && !H.reach(n).length) return false;
    if (d.db === 'pg') { const text = db.sqlText(n.arguments[0]); return text === null || /^\s*(?:select|with)\b/i.test(text) && !/\blimit\b|\bfetch\s+first\b|\bwhere\b[^;]*\bid\s*=|\bselect\s+(?:count|sum|max|min|avg)\s*\(/i.test(text); }
    if (d.method === 'findMany') return lookup(evalObject(cx, n.arguments[0]), 'take').absent;
    return d.method === 'select' && !/\.\s*(?:limit|range|single|maybeSingle)\s*\(/.test(chainAfter(n));
  }
  // The same of a route, a plugin or a function that is given the app: what it is given, and the functions it names.
  function sendsLarge(n) {
    let found = false;
    const look = (x) => { if (found) return; if (ts.isCallExpression(x) && sendsMuch(x, origin(cx, x.expression))) found = true; else ts.forEachChild(x, look); };
    for (const x of [n, ...[n.expression, ...n.arguments].flatMap((a) => functionsOf(cx, a))]) look(x);
    return found;
  }
  // What is called on what a call gives back, to the end of the chain.
  function chainAfter(n) { let e = n; while (ts.isPropertyAccessExpression(e.parent) || ts.isCallExpression(e.parent) && e.parent.expression === e) e = e.parent; return e.getText(); }
  for (const rel of rels) {
    perFile(gaps, rel, () => {
      const visit = (n) => {
        if (ts.isNewExpression(n) && answers(n)) answered(n, n.arguments ?? []);
        if (H.handlers.some((h) => h.fn === n) && !ts.isBlock(n.body)) answered(n.body, [n.body]);
        if (ts.isReturnStatement(n) && n.expression) answered(n, [n.expression]);
        if (ts.isCallExpression(n)) {
          const o = origin(cx, n.expression);
          if (isLib(o, 'express')) apps.push({ node: n, framework: 'express' });
          else if (isLib(o, 'fastify') || (o.k === 'import' && o.module === 'fastify' && o.path.length === 1 && o.path[0] === 'fastify')) apps.push({ node: n, framework: 'fastify' });
          const hono = honoServed(cx, n);
          if (hono && !apps.some((a) => a.node === hono.node)) apps.push({ node: hono.node, framework: 'hono', made: hono });
          if (isLib(o, 'compression') || o.k === 'import' && o.module === 'hono/compress') compressed = true;
          if (answers(n)) answered(n, n.arguments);
          large ||= sendsMuch(n, o);
          const c = unwrap(n.expression);
          if (ts.isPropertyAccessExpression(c) && c.name.text === 'register' && n.arguments[0]) {
            if (isCompress(origin(cx, n.arguments[0]))) {
              const { asked, misses } = fastifyReach(cx, n);
              if (asked || misses.length) partly.push({ node: n, asked, misses });
              compressed = true;
            }
          }
          const d = db.dbCall(n);
          if ((d?.db === 'pg' || d?.db === 'supabase-js') && d.op === 'read') {
            const star = d.db === 'pg' ? selectStar(d) : supabaseStar(d);
            if (star) {
              const reach = H.reach(n);
              if (H.handlers.length && !reach.length) { stats.skipped.outsideRequests++; leftOut('no-handler', n); }
              else findings.push({ rule: 'DAT-04', kind: 'select-star', node: n, reach, keyParts: [`${fileOf(n)}#${symbolAt(n) ?? '<module>'}`, 'select-star'],
                message: `${who(n, reach)} selects every column${star.table ? ` of ${star.table}` : ''} (${d.db === 'pg' ? 'SELECT *' : "select('*')"}) in a statement that can return many rows${reach.length ? `, for ${[...new Set(reach.map((h) => h.label))].join(' and ')}` : ''}. Each column the caller does not use is sent once per row, from the database and in the response (DAT-04).`,
                fix: { kind: 'guided', locations: [{ file: fileOf(n), line: lineOf(n) }], note: SELECT_NOTE } });
            }
          }
          if (isRequestCall(n)) {
            const loop = listLoopOf(n);
            if (loop && mentions(n.arguments[0], loop.names)) {
              stats.pageLoops++;
              if (fixedList(loop.list)) stats.skipped.fixedList++;
              else {
                const url = unwrap(n.arguments[0]);
                const path = ts.isTemplateExpression(url) ? url.head.text + url.templateSpans.map((s) => `\${...}${s.literal.text}`).join('') : url.text;
                findings.push({ rule: 'DAT-09', kind: 'chatty', node: n, reach: [], page: true, keyParts: [`${fileOf(n)}#${symbolAt(n) ?? '<module>'}`, 'chatty'],
                  message: `${who(n)} calls ${path} once for each item of ${unwrap(loop.list).getText()}: a page of n items makes n calls to the service, each a round trip, where one call could carry them all (DAT-09).`,
                  fix: { kind: 'guided', locations: chattyLines(loop.loop), note: CHATTY_NOTE } });
              }
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(cx.sourceFile(rel));
    });
  }

  // Proxies in the repository that compress.
  for (const { file, text } of proxyFiles(root, gaps)) if (/\bgzip\s+on\b/.test(text) || /^\s*encode\b/m.test(text)) stats.proxyCompresses.push(file);
  // Vercel and Netlify compress what an app of theirs answers.
  const above = [...new Set(['', ...apps.map((a) => fileOf(a.node).split('/').slice(0, -1)).flatMap((p) => p.map((_, i) => `${p.slice(0, i + 1).join('/')}/`))])];
  const named = (file) => above.filter((dir) => existsSync(join(root, dir, file)) && !excluded(join(root, dir, file))).map((dir) => `${dir}${file}`);
  for (const file of ['vercel.json', 'netlify.toml']) stats.proxyCompresses.push(...named(file));
  let edge = null;
  for (const { files: names, name, when } of EDGES) for (const file of names.flatMap(named)) perFile(gaps, file, () => {
    if (!edge && lstatSync(join(root, file)).isFile() && lstatSync(join(root, file)).size < 100_000 && (!when || when.test(decode(readFileSync(join(root, file)))))) edge = `${file} says that it runs on ${name}, whose own edge compresses what an app sends`;
  });
  if ([...files.values()].some((t) => /['"]onSend['"]/.test(t) && /createGzip|createBrotli|gzipSync|brotliCompress|[cC]ompress\w*Hook/.test(t))) compressed = true;
  stats.apps = apps.length;
  if (!stats.proxyCompresses.length) for (const { node: n, asked, misses } of partly) {
    const [first] = misses;
    const where = (m) => `${fileOf(m.node)}:${lineOf(m.node)}`;
    const after = misses.filter((m) => !m.before);
    const many = (list) => `${list.length === 1 ? 'the route or plugin' : `${list.length} routes or plugins`} at ${list.slice(0, 3).map(where).join(', ')}${list.length > 3 ? ' and more' : ''}`;
    const before = misses.filter((m) => m.before);
    const why = asked ? 'is registered with global: false, so it compresses only the answers that ask for it'
      : [...(before.length ? [`is registered after ${many(before)}`] : []), ...(after.length ? [`is not waited for, so it is not loaded yet when ${many(after)} ${after.length === 1 ? 'is' : 'are'} added`] : [])].join(', and ');
    findings.push({ rule: 'DAT-08', kind: 'part-compressed', node: n, reach: [], keyParts: [`${fileOf(n)}#${symbolAt(n) ?? '<module>'}`, 'part-compressed'], asked,
      big: misses.some((m) => sendsLarge(m.node)),
      message: `@fastify/compress ${why}.${asked ? '' : ' It reaches only what is added once it is loaded, so those are sent uncompressed.'} Where nothing in front of the app compresses, a text they answer with is sent at its full size (DAT-08).`,
      fix: { kind: 'guided', locations: [...new Set([n, ...(asked ? [] : [first.node])].filter((x) => fileOf(x) === fileOf(n)).map(lineOf))].sort((a, b) => a - b).map((line) => ({ file: fileOf(n), line })), note: asked ? `Ask for it on the routes that answer with long texts (compress: {} in the route's options), or leave out global: false. Where something in front compresses, change nothing (DAT-08).${BREACH}` : `Load it before the first route: await app.register(compress), above every route and above @fastify/static. Where something in front compresses, change nothing (DAT-08).${BREACH}` } });
  }
  if (compressed || stats.proxyCompresses.length) stats.skipped.compressed += apps.length;
  else if (H.handlers.length || apps.length) {
    for (const app of apps) {
      const n = app.node;
      const edits = app.framework === 'hono' && !secretNear && holdsStreams(honoFrom(root, fileOf(n))) ? honoEdits(app.made) : null;
      const sf = n.getSourceFile();
      const stmt = statementOf(n);
      const imports = sf.statements.filter(ts.isImportDeclaration);
      const afterImports = imports.length ? sf.getLineAndCharacterOfPosition(imports.at(-1).end).line + 2 : 1;
      const afterApp = sf.getLineAndCharacterOfPosition(stmt.end).line + 2;
      findings.push({ rule: 'DAT-08', kind: 'uncompressed', node: n, reach: [], keyParts: [`${fileOf(n)}#${symbolAt(n) ?? '<module>'}`, 'uncompressed'],
        message: `The ${NAMES[app.framework]} app made here sends its responses uncompressed: no ${NEEDS[app.framework]} is registered, and no proxy configuration in the repository compresses. Where nothing in front of it does either, every text is sent at its full size, and compression can cut one by up to 70% (MDN). A server in front, such as nginx or the host's own edge, may do it: the code does not say (DAT-08).`,
        fix: edits ? { kind: 'auto', edits, note: `Hono's own compress, before everything else of the app. It leaves live streams, parts of a file and answers that are compressed already as they are. Where something in front of the app compresses, change nothing (DAT-08).${BREACH}` } : { kind: 'guided', locations: [...new Set([afterImports, lineOf(n), afterApp])].sort((a, b) => a - b).map((line) => ({ file: fileOf(n), line })), note: COMPRESS_NOTE[app.framework] + BREACH } });
    }
  }

  if ([...files].some(([rel, t]) => /<!doctype html|<html[\s>]/i.test(t) && H.handlers.some((h) => fileOf(h.fn) === rel))) large = true;
  const doubts = new Map();
  const counts = new Map();
  const out = findings.map((f) => {
    const fp = fingerprint(CHECK, ...f.keyParts);
    const n = (counts.get(fp) ?? 0) + 1;
    counts.set(fp, n);
    const info = unsure && !f.page;
    const endpoints = endpointsOf(f.reach);
    const made = finding({
      specialist: 'erlang',
      check: CHECK,
      severity: info ? 'info' : 'warning',
      fingerprint: n === 1 ? fp : `${fp}|${n}`,
      message: f.message + (info ? unsure : ''),
      detection: ['static'],
      rules: [f.rule],
      where: { locations: [locationOf(f.node)], ...(endpoints.length ? { endpoints } : {}) },
      extension: { strength: 'SHOULD', payload: f.kind, ...(info ? { unresolved: true } : {}), fix: f.fix },
    });
    const mix = mixed[0];
    if (f.kind !== 'uncompressed' && f.kind !== 'part-compressed') return made;
    if (edge) doubts.set(made.fingerprint, edge);
    else if (mix) doubts.set(made.fingerprint, `${fileOf(mix.node)}:${lineOf(mix.node)} answers with ${mix.secret} beside what the caller sent (${mix.sent}), and compressed, the length of that answer gives the secret away (BREACH)`);
    else if (f.asked) doubts.set(made.fingerprint, 'which answers ask for it was not followed');
    else if (f.kind === 'part-compressed' && !f.big) doubts.set(made.fingerprint, 'what it does not reach was not seen to answer with the files of a web app, or a list that has no end, and a short answer gains little');
    else if (f.kind === 'uncompressed' && !large) doubts.set(made.fingerprint, 'it was not seen to serve the files of a web app, or a list that has no end, and a short answer gains little');
    return made;
  });
  return { findings: out, doubts, run: stats, incomplete: gaps };
}
