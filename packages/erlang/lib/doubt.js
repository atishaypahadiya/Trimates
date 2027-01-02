// What keeps a finding from being called a problem: the fact holds, but
// nothing in the code shows that a request pays for it, or that it grows. The
// finding stays in the report as info, with what is left to check by hand.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ts } from './program.js';
import { unwrap, declOf, nameOf } from './resolve.js';
import { functionOf, isClient } from './handlers.js';
import { relOf } from './program.js';

export function byHand(f, why) {
  if (f.severity === 'info') return f;
  return { ...f, severity: 'info', message: `Check by hand: ${f.message} This is not counted as a problem: ${why}.`, erlang: { ...f.erlang, byHand: { why }, says: { plain: f.message } } };
}

// Worth doing, and nobody is harmed today where it is not done.
export const PRACTICE = new Set(['no-load-shedding', 'dynamic-page', 'cold-start']);
export const practice = (f) => (f.severity === 'info' ? f : { ...f, severity: 'info', message: `Good practice, not a problem: ${f.message}`, erlang: { ...f.erlang, goodPractice: true, says: { plain: f.message } } });

// Checks whose reports readers found true and yet never worth acting on: what
// decides is not in the code. One leaves this list when a set nobody tuned on
// shows it to be right (docs/known-limits.md).
export const TURNED_DOWN = {
  'memory-growth': 'how fast it grows depends on how many different entries there ever are, and the code does not show that',
  'per-row-writes': 'how many rows one request writes decides whether it matters, and the code does not show that',
};


const PAGE = new Set(['document', 'window', 'localStorage']);
// A server has things of its own called document, so a name the file declares is not the page's.
function readsPage(sf) {
  if (!/\b(?:localStorage|document|window)\s*\??\./.test(sf.text)) return false;
  const used = new Set();
  const own = new Set();
  const walk = (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && PAGE.has(n.expression.text)) used.add(n.expression.text);
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n) || ts.isImportClause(n) || ts.isImportSpecifier(n) || ts.isFunctionDeclaration(n)) && n.name && ts.isIdentifier(n.name)) own.add(n.name.text);
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return [...used].some((name) => !own.has(name));
}

// What runs where no request waits for it: a visitor's browser, or a script
// that somebody starts. Null where the code does not say so.
export function notServed(cx, rel, H) {
  const sf = cx.sourceFile(rel);
  if (/(?:^|\/)(?:scripts?|tools?|bin|cli|examples?|seeds?|migrations?|benchmarks?)\//.test(rel) || /^#!/.test(sf.text)) return 'a script somebody starts';
  if (isClient(sf) || /\.(?:vue|svelte)$/.test(rel) || /(?:^|\/)(?:hooks|components|stores?|composables|client|frontend|public)\//.test(rel) && !H.handlers.some((h) => relOf(h.fn.getSourceFile().fileName) === rel)) return 'code of the browser\'s';
  if (/\bfrom\s+['"](?:react-dom|react-native|expo[\w-]*|@tanstack\/react-query|swr|zustand)\b|\buse(?:State|Effect|Query|Mutation)\b/.test(sf.text) || readsPage(sf)) return 'code of the browser\'s';
  return null;
}

const PAGES = /^(?:react-dom|vue|svelte|preact|solid-js|@angular\/core|wxt|plasmo)$/;
// What may run it on a server: a framework that serves, or renders pages there.
const SERVES = /^(?:next|nuxt|express|fastify|hono|koa|h3|astro|@nestjs\/core|@sveltejs\/kit|@remix-run\/.*|@react-router\/(?:node|serve|dev)|@tanstack\/(?:react|solid)-start|@angular\/ssr|@solidjs\/start|@trpc\/server|vike|waku)$/;
// Whether a file is of a package that makes pages for the browser and serves none.
export function pagesOnly(root, H) {
  const by = new Map();
  const nearest = (dir) => {
    for (let d = dir; ; d = posix.dirname(d)) {
      const at = join(root, d, 'package.json');
      if (existsSync(at)) { try { return { dir: d, json: JSON.parse(readFileSync(at, 'utf8')) }; } catch { return null; } }
      if (d === '.') return null;
    }
  };
  const packageOf = (rel) => { const d = posix.dirname(rel); if (!by.has(d)) by.set(d, nearest(d)); return by.get(d); };
  const serving = new Set(H.handlers.map((h) => packageOf(relOf(h.fn.getSourceFile().fileName))?.dir));
  return (rel) => {
    const p = packageOf(rel);
    const needs = Object.keys({ ...p?.json.dependencies, ...p?.json.devDependencies });
    return !!p && !serving.has(p.dir) && needs.some((n) => PAGES.test(n)) && !needs.some((n) => SERVES.test(n));
  };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PREPARES = /(?:^|\/)(?:scripts?|migrations?|seeds?|seeders?)\/|(?:^|[/.-])seed(?:er|s)?\.[cm]?[jt]s$/;

export const onlyPrepares = (rel) => PREPARES.test(rel);

// Whether the app itself adds rows to a table, by any of its names. What only
// a seed or a migration fills does not grow with use.
export function addsTo(files, names) {
  const any = [...new Set(names.filter(Boolean))].map(escape).join('|');
  if (!any) return true;
  const adds = new RegExp(`\\.(?:${any})\\s*\\.\\s*(?:create|createMany|createManyAndReturn|upsert)\\b|\\b(?:${any})\\s*:\\s*\\{\\s*(?:create|connectOrCreate|upsert)\\b|\\binto\\s+["\`]?(?:\\w+["\`]?\\.["\`]?)?(?:${any})\\b|\\bfrom\\(\\s*['"\`](?:${any})['"\`]\\s*\\)\\s*\\.\\s*(?:insert|upsert)\\b|\\binsert\\(\\s*(?:\\w+\\.)?(?:${any})\\s*\\)`, 'i');
  for (const [rel, text] of files) if (!onlyPrepares(rel) && adds.test(text)) return true;
  return false;
}

const camel = (c) => c.replace(/_+(\w)/g, (_, x) => x.toUpperCase());
const snake = (c) => c.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

// Whether any query looks rows of a table up by a column, in whichever way
// the project asks its database: SQL, Prisma, supabase-js or a query builder.
// Read from the text, as Erlang follows only some of them.
export function looksUp(files, tables, column) {
  const cols = [...new Set([column, camel(column), snake(column)])].map(escape).join('|');
  const names = [...new Set(tables.filter(Boolean).flatMap((t) => [t, camel(t), snake(t), t[0].toLowerCase() + t.slice(1)]))].map(escape).join('|');
  const asked = new RegExp(`\\b(?:eq|inArray)\\(\\s*(?:\\w+\\.)*(?:${names})\\.(?:${cols})\\b|\\.(?:${names})\\s*\\.\\s*(?:find\\w*|count|aggregate|groupBy|updateMany|deleteMany)\\(\\s*\\{[^;]{0,200}?\\bwhere\\s*:\\s*\\{[^;}]{0,200}?\\b(?:${cols})\\b|\\bfrom\\(\\s*['"\`](?:${names})['"\`]\\s*\\)[^;]{0,300}?\\.(?:eq|in|match)\\(\\s*(?:\\{\\s*)?['"\`]?(?:${cols})\\b|\\b(?:from|join|update)\\s+["\`]?(?:\\w+["\`]?\\.["\`]?)?(?:${names})\\b[^;]{0,400}?\\b(?:where|on|and)\\b[^;]{0,200}?\\b(?:${cols})["\`]?\\s*(?:=|in\\b)`, 'i');
  // Its rows loaded along with their parent: include: { comments: true }, with:
  // { comments: ... }, select('*, comments(*)').
  const along = new RegExp(`\\b(?:include|with|select)\\s*:\\s*\\{[^;]{0,400}?\\b(?:${names})(?:s|es)?\\s*:\\s*(?:true\\b|\\{)|\\.select\\(\\s*['"\`][^)]{0,400}?\\b(?:${names})(?:s|es)?(?:!\\w+)?\\s*\\(`, 'i');
  for (const text of files.values()) if (asked.test(text) || along.test(text)) return true;
  return false;
}

// Whether the app deletes rows of a table many at a time: each of them scans
// a table that refers to it with no index.
export function removesMany(files, tables) {
  const names = [...new Set(tables.filter(Boolean).flatMap((t) => [t, camel(t), snake(t), t[0].toLowerCase() + t.slice(1)]))].map(escape).join('|');
  const many = new RegExp(`\\.(?:${names})\\s*\\.\\s*deleteMany\\s*\\(|\\bdelete\\(\\s*(?:\\w+\\.)?(?:${names})\\s*\\)\\s*\\.\\s*where\\([^;]{0,200}?\\binArray\\(|\\bfrom\\(\\s*['"\`](?:${names})['"\`]\\s*\\)\\s*\\.\\s*delete\\([^;]{0,200}?\\.in\\(|\\bdelete\\s+from\\s+["\`]?(?:\\w+["\`]?\\.["\`]?)?(?:${names})\\b[^;]{0,200}?(?:\\bin\\s*\\(|=\\s*any\\b)`, 'i');
  for (const [rel, text] of files) if (!onlyPrepares(rel) && many.test(text)) return true;
  return false;
}

// A list that is written in the code, which no use of the app makes longer.
function written(cx, e, depth = 0) {
  const t = unwrap(e);
  if (!t || depth > 4) return false;
  if (ts.isArrayLiteralExpression(t)) return t.elements.every((x) => !ts.isSpreadElement(x) || written(cx, x.expression, depth + 1) || /^\(?process\.env\b/.test(x.expression.getText()));
  if (ts.isConditionalExpression(t)) return written(cx, t.whenTrue, depth + 1) && written(cx, t.whenFalse, depth + 1);
  if (ts.isCallExpression(t)) { const c = unwrap(t.expression); return ts.isPropertyAccessExpression(c) && ['map', 'filter', 'slice'].includes(c.name.text) && written(cx, c.expression, depth + 1); }
  if (!ts.isIdentifier(t)) return false;
  const d = declOf(cx, t)?.decl;
  if (!d || !ts.isVariableDeclaration(d) || !(ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) || !d.initializer) return false;
  return !new RegExp(`\\b${escape(t.text)}\\s*\\.\\s*(?:push|unshift|splice)\\b|\\b${escape(t.text)}\\s*\\[[^\\]]+\\]\\s*=[^=]`).test(d.getSourceFile().text) && written(cx, d.initializer, depth + 1);
}

// Whether code runs once for each of many: in a loop, a callback over a list
// that is not written in the code, or a function that calls itself.
const EACH = new Set(['map', 'forEach', 'filter', 'flatMap', 'reduce', 'some', 'every', 'find', 'findIndex', 'sort']);
export function repeated(cx, node) {
  for (let n = node, p = node.parent; p; n = p, p = p.parent) {
    if ((ts.isForStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.statement === n) { if (ts.isForOfStatement(p) && written(cx, p.expression)) continue; return true; }
    if (!ts.isFunctionLike(n)) continue;
    if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(unwrap(p.expression)) && EACH.has(unwrap(p.expression).name.text)) { if (written(cx, unwrap(p.expression).expression)) continue; return true; }
    let self = false;
    const visit = (x) => { if (self) return; if (ts.isCallExpression(x) && functionOf(cx, x.expression) === n) self = true; ts.forEachChild(x, visit); };
    if (n.body) visit(n.body);
    return self;
  }
  return false;
}
