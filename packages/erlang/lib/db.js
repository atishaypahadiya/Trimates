// Database calls, as the checks recognise them, and what a project's files
// say about its database: the Prisma version it resolves and the unique
// fields of its models.
//
//   Prisma  prisma.<model>.<method>(...), $queryRaw and $executeRaw, on a
//           new PrismaClient(...) (from @prisma/client or a generated
//           client), its $extends(...), or the client a $transaction
//           callback receives.
//   pg      .query(...) on a pg Pool or Client, or on what pool.connect()
//           gives. The statement's first word says read, write or
//           transaction control; one built at run time is unknown.
//   supabase-js  client.from('table').select(...) and the calls chained
//           after it (filters, order, limit, range, single), insert,
//           update, upsert and delete, and client.rpc('fn'), each one HTTP
//           request to the project's API. The client is what createClient
//           (@supabase/supabase-js), createServerClient or
//           createBrowserClient (@supabase/ssr) returns, directly or through
//           a project function, a value typed SupabaseClient, or a property
//           named supabase. The call is the whole chain; steps lists its
//           calls in order.
//   D1 and SQLite  prepare('select ...') with bind(...) or not, and the
//           all, first, get, raw, run or iterate that runs it; in a variable
//           too. SQLite is better-sqlite3, bun:sqlite or node:sqlite.
//   Drizzle  db.select().from(table), insert, update and delete, and
//           db.query.<table>.findMany, on a table the project declares
//           (lib/drizzle.js). The call is the whole chain, as above.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ts } from './program.js';
import { MAX_DEPTH, unwrap, declOf, origin, isLib, nameOf } from './resolve.js';
import { drizzle } from './drizzle.js';
import { functionOf } from './handlers.js';
import { follower } from './follow.js';
import { leftOut } from './left-out.js';
import { perFile, decode } from './isolate.js';
import { OUTPUT_DIRS } from './sources.js';
import { excluded } from './scope.js';
import { prismaFiles } from './prisma-files.js';

export const PRISMA_READ = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);
export const PRISMA_WRITE = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert', 'delete', 'deleteMany']);
export const PRISMA_RAW = { $queryRaw: 'read', $queryRawUnsafe: 'read', $executeRaw: 'write', $executeRawUnsafe: 'write' };
export const BATCHABLE = new Set(['findUnique', 'findUniqueOrThrow']);
export const SUPABASE_CLIENTS = { '@supabase/supabase-js': ['createClient'], '@supabase/ssr': ['createServerClient', 'createBrowserClient'] };
export const SUPABASE_WRITE = new Set(['insert', 'update', 'upsert', 'delete']);

// { dbCall, isPrisma, isPg, sqlText, sqlOp } over one program. dbCall(node)
// gives { db, method, model?, op, node, callee, text } for a database call,
// or null; op is read, write, tx or unknown.
// models are the accessors of the project's Prisma schema (prismaFacts): a
// client that comes from a package of its own cannot be followed, and a
// Prisma method on a model the schema has is no other library's.
export function databases(cx, models = new Map()) {
  const orm = drizzle(cx, [...cx.files.keys()]);
  function dbCall(n) {
    const tagged = ts.isTaggedTemplateExpression(n);
    const callee = unwrap(tagged ? n.tag : n.expression);
    if (!ts.isPropertyAccessExpression(callee)) return null;
    const method = callee.name.text;
    if (PRISMA_RAW[method] && isPrisma(callee.expression)) return { db: 'prisma', method, op: PRISMA_RAW[method], node: n, callee, text: callee.getText() };
    if (tagged) return null;
    const model = unwrap(callee.expression);
    if ((PRISMA_READ.has(method) || PRISMA_WRITE.has(method)) && ts.isPropertyAccessExpression(model) && (isPrisma(model.expression) || models.has(model.name.text) && !functionOf(cx, callee) && !/^query$/.test(unwrap(model.expression).name?.text ?? ''))) {
      return { db: 'prisma', method, model: model.name.text, op: PRISMA_READ.has(method) ? 'read' : 'write', node: n, callee, text: callee.getText() };
    }
    if (method === 'query' && isPg(callee.expression)) return { db: 'pg', method, op: sqlOp(n.arguments[0]), node: n, callee, text: callee.getText() };
    const p = prepared(n, callee, method);
    if (p) return p;
    const q = orm.query(n);
    if (q) return { db: 'drizzle', method: q.method, model: q.table.prop, op: q.write ? 'write' : 'read', node: n, callee: q.steps[0].callee, text: q.steps[0].name.startsWith('find') ? q.steps[0].callee.getText() : `${unwrap(q.steps[0].callee.expression)?.getText() ?? 'db'}.${q.method === 'select' ? 'select().from' : q.method}(${q.table.prop})`, steps: q.steps, table: q.table };
    const other = supabaseCall(n);
    if (!other && unknownClient(n, callee, method)) leftOut('client', n);
    return other;
  }
  // A prepared statement: prepare(sql), perhaps bind(...), then the call that
  // runs it. SQLite inside the process answers without a round trip; D1 is a
  // service of its own.
  const RUNS = /^(?:all|first|get|raw|run|iterate|values)$/;
  const inProcess = [...cx.files.values()].some((t) => /['"](?:better-sqlite3|bun:sqlite|node:sqlite)['"]/.test(t));
  function prepared(n, callee, method) {
    if (!RUNS.test(method)) return null;
    let e = unwrap(callee.expression);
    let bound = null;
    for (let i = 0; e && i < MAX_DEPTH; i++) {
      if (ts.isIdentifier(e)) { const d = declOf(cx, e)?.decl; e = d && ts.isVariableDeclaration(d) ? unwrap(d.initializer) : null; continue; }
      const c = ts.isCallExpression(e) ? unwrap(e.expression) : null;
      if (!c || !ts.isPropertyAccessExpression(c)) return null;
      if (c.name.text === 'bind') { bound ??= [...e.arguments]; e = unwrap(c.expression); continue; }
      if (c.name.text !== 'prepare' && !(c.name.text === 'query' && inProcess) || e.arguments.length !== 1 || functionOf(cx, c)) return null;
      const op = sqlOp(e.arguments[0]);
      if (op !== 'read' && op !== 'write') return null;
      return { db: inProcess ? 'sqlite' : 'd1', method, op, node: n, callee, text: `${c.expression.getText().replace(/\s+/g, ' ').slice(0, 40)}.prepare(...).${method}`, sql: e.arguments[0], params: bound ?? [...n.arguments] };
    }
    return null;
  }
  // A query by its shape, whose client was not recognised. A project's own
  // class may name a method findMany: that one is followed instead.
  const ONLY_A_CLIENTS = /^(?:findMany|findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|createMany)$/;
  function unknownClient(n, callee, method) {
    if (functionOf(cx, callee)) return false;
    if (ONLY_A_CLIENTS.test(method)) return ts.isPropertyAccessExpression(unwrap(callee.expression));
    return /^(?:query|execute)$/.test(method) && /^\s*(?:select\b[\s\S]*\bfrom\b|insert\s+into\b|update\b[\s\S]*\bset\b|delete\s+from\b)/i.test(sqlText(n.arguments[0]) ?? '');
  }

  // A whole supabase-js chain, matched at its last call only, so one chain
  // is one database call.
  function supabaseCall(n) {
    const up = n.parent;
    if (up && ts.isPropertyAccessExpression(up) && up.expression === n && ts.isCallExpression(up.parent) && up.parent.expression === up) return null;
    const steps = [];
    let e = n;
    while (ts.isCallExpression(e)) {
      const c = unwrap(e.expression);
      if (!ts.isPropertyAccessExpression(c)) break;
      steps.unshift({ name: c.name.text, args: e.arguments, node: e, callee: c });
      e = unwrap(c.expression);
    }
    const root = steps[0]?.callee.expression;
    if (steps[0]?.name === 'schema') steps.shift();
    const first = steps[0];
    if (!first || !['from', 'rpc'].includes(first.name) || !isSupabase(root)) return null;
    const name = first.args[0] && ts.isStringLiteralLike(unwrap(first.args[0])) ? unwrap(first.args[0]).text : null;
    const client = root.getText();
    if (first.name === 'rpc') return { db: 'supabase-js', method: 'rpc', model: name, op: 'read', node: n, callee: first.callee, text: `${client}.rpc(${name ? `'${name}'` : '...'})`, steps };
    const act = steps[1];
    if (!act || !(act.name === 'select' || SUPABASE_WRITE.has(act.name))) return null;
    return { db: 'supabase-js', method: act.name, model: name, op: act.name === 'select' ? 'read' : 'write', node: n, callee: act.callee, text: `${client}.from(${name ? `'${name}'` : '...'}).${act.name}`, steps };
  }

  function isSupabase(e, depth = 0) {
    e = unwrap(e);
    if (!e || depth > MAX_DEPTH) return false;
    if (ts.isAwaitExpression(e)) return isSupabase(e.expression, depth + 1);
    if (ts.isCallExpression(e)) {
      const c = unwrap(e.expression);
      const o = origin(cx, c);
      if (o.k === 'import' && SUPABASE_CLIENTS[o.module]?.includes(o.path.at(-1))) return true;
      const fn = functionOf(cx, c);
      if (!fn?.body) return false;
      if (!ts.isBlock(fn.body)) return isSupabase(fn.body, depth + 1);
      let made = false;
      const visit = (x) => { if (made || (x !== fn.body && ts.isFunctionLike(x))) return; if (ts.isReturnStatement(x) && x.expression && isSupabase(x.expression, depth + 1)) made = true; ts.forEachChild(x, visit); };
      visit(fn.body);
      return made;
    }
    if (ts.isPropertyAccessExpression(e)) return e.name.text === 'supabase';
    if (!ts.isIdentifier(e)) return false;
    const d = declOf(cx, e)?.decl;
    if (d && ts.isVariableDeclaration(d) && d.initializer) return isSupabase(d.initializer, depth + 1);
    return !!(d && ts.isParameter(d) && d.type && /\bSupabaseClient\b/.test(d.type.getText()));
  }

  const prismaClient = follower(cx, {
    made: (e) => {
      if (ts.isNewExpression(e)) {
        const c = unwrap(e.expression);
        const o = origin(cx, c);
        return (ts.isIdentifier(c) && c.text === 'PrismaClient') || (o.k === 'import' && o.path.at(-1) === 'PrismaClient') || (o.k === 'member' && o.name === 'PrismaClient') || null;
      }
      if (ts.isCallExpression(e)) { const c = unwrap(e.expression); return ts.isPropertyAccessExpression(c) && c.name.text === '$extends' && isPrisma(c.expression) || null; }
      // The client a $transaction callback receives.
      const d = ts.isIdentifier(e) ? declOf(cx, e)?.decl : null;
      const call = d && ts.isParameter(d) ? d.parent.parent : null;
      if (!call || !ts.isCallExpression(call) || !call.arguments.some((a) => unwrap(a) === d.parent)) return null;
      const c = unwrap(call.expression);
      return ts.isPropertyAccessExpression(c) && c.name.text === '$transaction' && isPrisma(c.expression) || null;
    },
    typed: (t) => /\b(?:PrismaClient|TransactionClient)\b/.test(t) || null,
  });
  const isPrisma = (e) => !!prismaClient(e);

  const pgClient = follower(cx, {
    made: (e) => {
      if (ts.isNewExpression(e)) {
        const o = origin(cx, e.expression);
        return isLib(o, 'pg', 'Pool') || isLib(o, 'pg', 'Client') || (o.k === 'import' && o.module === 'pg' && ['Pool', 'Client'].includes(o.path.join('.'))) || isLib(o, 'pg-pool') || null;
      }
      if (!ts.isCallExpression(e)) return null;
      const c = unwrap(e.expression);
      return ts.isPropertyAccessExpression(c) && c.name.text === 'connect' && isPg(c.expression) || null;
    },
    typed: (t) => /\b(?:Pool|PoolClient|Client)\b/.test(t) || null,
  });
  const isPg = (e) => !!pgClient(e);

  // The statement a pg query sends, as far as its text can be read.
  function sqlText(a, depth = 0) {
    a = unwrap(a);
    if (!a || depth > 3) return null;
    if (ts.isStringLiteralLike(a)) return a.text;
    if (ts.isTemplateExpression(a)) return a.head.text;
    if (ts.isBinaryExpression(a) && a.operatorToken.kind === ts.SyntaxKind.PlusToken) return sqlText(a.left, depth + 1);
    if (ts.isObjectLiteralExpression(a)) {
      const t = a.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === 'text');
      return t ? sqlText(t.initializer, depth + 1) : null;
    }
    if (ts.isIdentifier(a)) {
      const d = declOf(cx, a)?.decl;
      if (d && ts.isVariableDeclaration(d) && d.initializer) return sqlText(d.initializer, depth + 1);
    }
    return null;
  }
  function sqlOp(a) {
    const t = sqlText(a);
    if (t === null) return 'unknown';
    const s = t.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').trim().replace(/^\(+\s*/, '').toLowerCase();
    const w = s.split(/\s+/)[0];
    if (['select', 'values', 'table', 'show', 'explain'].includes(w)) return 'read';
    if (['insert', 'update', 'delete', 'merge', 'copy'].includes(w)) return 'write';
    if (w === 'with') return /\b(insert|update|delete|merge)\b/.test(s) ? 'write' : 'read';
    if (['begin', 'commit', 'rollback', 'savepoint', 'release', 'start', 'set', 'end', 'abort'].includes(w)) return 'tx';
    return 'unknown';
  }

  return { dbCall, drizzle: orm, isPrisma, isPg, sqlText, sqlOp };
}

// The Prisma version a project resolves (lockfile first, then package.json's
// range), and the unique fields of each model in its schema. Batching is
// assumed, as in Prisma 6 and 7, when the version cannot be read.
export function prismaFacts(root, gaps) {
  const read = (rel) => {
    const abs = join(root, rel);
    if (!existsSync(abs) || excluded(abs)) return null;
    let text = null;
    perFile(gaps, rel, () => { text = decode(readFileSync(abs)).replace(/^\uFEFF/, ''); });
    return text;
  };
  const json = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
  let version = null;
  let from = null;
  const lock = json(read('package-lock.json'));
  const locked = lock?.packages?.['node_modules/@prisma/client']?.version ?? lock?.dependencies?.['@prisma/client']?.version;
  if (locked) { version = locked; from = 'package-lock.json'; }
  if (!version) { const m = read('pnpm-lock.yaml')?.match(/@prisma\/client@(\d+\.\d+\.\d+[^\s:()'"]*)/); if (m) { version = m[1]; from = 'pnpm-lock.yaml'; } }
  if (!version) { const m = read('yarn.lock')?.match(/@prisma\/client@[^\n]*:\n\s+version:? "?(\d+\.\d+\.\d+[^"\n]*)/); if (m) { version = m[1]; from = 'yarn.lock'; } }
  if (!version) {
    const pkg = json(read('package.json'));
    const range = pkg?.dependencies?.['@prisma/client'] ?? pkg?.devDependencies?.['@prisma/client'];
    if (range) { version = range; from = 'package.json'; }
  }
  const major = version ? Number(version.match(/(\d+)/)?.[1]) : null;
  const unique = new Map();
  const models = new Map();
  for (const rel of prismaFiles(root)) {
    const text = read(rel);
    if (!text) continue;
    for (const m of text.matchAll(/^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)) {
      const accessor = m[1][0].toLowerCase() + m[1].slice(1);
      models.set(accessor, m[1]);
      const set = unique.get(accessor) ?? new Set();
      for (const line of m[2].split('\n')) { const f = line.trim().match(/^(\w+)\s+\S+.*?@(id|unique)\b/); if (f) set.add(f[1]); }
      unique.set(accessor, set);
    }
  }
  return { version: version ?? 'unknown', from, batching: major === null || Number.isNaN(major) || major < 8, unique, models };
}

// Columns that identify at most one row, by table, from the SQL files in a
// project (migrations, schema dumps): primary keys, unique columns, single-
// column unique constraints and unique indexes. Table names are lower case.
export function sqlFacts(root, gaps) {
  const unique = new Map();
  const add = (table, col) => {
    const t = table.toLowerCase();
    if (!unique.has(t)) unique.set(t, new Set());
    unique.get(t).add(col.toLowerCase());
  };
  const name = String.raw`"?(\w+)"?`;
  const qualified = String.raw`(?:"?\w+"?\.)?` + name;
  const files = [];
  const walk = (dir, rel) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink() || excluded(abs)) continue;
      if (e.isDirectory()) { if (!OUTPUT_DIRS.has(e.name)) walk(abs, r); continue; }
      if (e.isFile() && e.name.endsWith('.sql')) files.push([abs, r]);
    }
  };
  walk(root, '');
  for (const [abs, rel] of files.sort((a, b) => (a[1] < b[1] ? -1 : 1))) {
    perFile(gaps, rel, () => {
      const text = decode(readFileSync(abs)).replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of text.matchAll(new RegExp(String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?${qualified}\s*\(([\s\S]*?)\)\s*;`, 'gi'))) {
        const table = m[1];
        for (const part of splitTop(m[2])) {
          const p = part.trim();
          const constraint = p.match(new RegExp(String.raw`^(?:constraint\s+\S+\s+)?(?:primary\s+key|unique)\s*\(\s*${name}\s*\)$`, 'i'));
          if (constraint) { add(table, constraint[1]); continue; }
          const column = p.match(new RegExp(String.raw`^${name}\s+[\s\S]*\b(primary\s+key|unique)\b`, 'i'));
          if (column && !/^(constraint|primary|unique|foreign|check|exclude)$/i.test(column[1])) add(table, column[1]);
        }
      }
      for (const m of text.matchAll(new RegExp(String.raw`create\s+unique\s+index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:"?\w+"?\s+)?on\s+(?:only\s+)?${qualified}\s*(?:using\s+\w+\s*)?\(\s*${name}\s*\)`, 'gi'))) add(m[1], m[2]);
      for (const m of text.matchAll(new RegExp(String.raw`alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?${qualified}\s+add\s+(?:constraint\s+\S+\s+)?(?:primary\s+key|unique)\s*\(\s*${name}\s*\)`, 'gi'))) add(m[1], m[2]);
    });
  }
  return { unique, files: files.length };
}

// A comma-separated list split at the top level, not inside parentheses.
export function splitTop(s) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}
