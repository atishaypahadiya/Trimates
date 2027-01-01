// unbounded-query (STB-04, fixture L02): a read whose result grows with the
// table, in code a request handler reaches. Static: reads source, runs
// nothing.
//
// Reported:
//   - a Prisma findMany with no take, and a SELECT (pg, or Prisma's
//     $queryRaw) with no LIMIT or FETCH FIRST;
//   - a supabase-js select (lib/db.js) with no limit, range, single or
//     maybeSingle after it;
//   - a take, LIMIT, limit() or range() whose value comes from request
//     input with no cap: the client chooses the page size.
// Not reported (research/first-check.md, C):
//   - a read bounded by a key: equality on a primary key or unique column
//     (from the Prisma schema, the SQL files' DDL, or a column named id), or
//     a list of keys (in: ids, = any($1));
//   - aggregates: count, aggregate, groupBy, a SELECT of only
//     count/sum/avg/min/max with no GROUP BY, and a supabase-js select with
//     head: true, which returns a count and no rows. An rpc is not judged:
//     what the function returns is not in the code;
//   - reads streamed through a cursor (pg-cursor, pg-query-stream);
//   - tables the owner names under smallTables in erlang.config.json;
//   - a statement built at run time, whose text cannot be read (counted in
//     the run data).
// Severity: error when the rows go into the response (res.json, reply.send,
// a Fastify or Next.js handler's return value, through helpers that return
// them), warning when they are only used to compute something (reduce,
// length), since every row is still loaded. A page size from the client
// with no cap is an error. With no request handler found, every finding is
// info.
//
// Fixes: a page size from the client is capped automatically
// (Math.min(Math.max(Number(x) || 50, 1), 200)). An unbounded list is
// guided: paginate on the server, or aggregate in the database. Where the
// rows are only shown and have an order, an offer goes with it: the list ends
// at 200. It hides what comes after, so it is the owner's to take.

import { ts, build, position, relOf } from '../lib/program.js';
import { unwrap, declOf, nameOf, symbolAt, evalObject, lookup, isGlobal, isRequire, origin } from '../lib/resolve.js';
import { readSources } from '../lib/sources.js';
import { addsTo, onlyPrepares } from '../lib/doubt.js';
import { perFile } from '../lib/isolate.js';
import { findHandlers, functionOf } from '../lib/handlers.js';
import { databases, prismaFacts, sqlFacts, splitTop } from '../lib/db.js';
import { indexCalls, tracer, short } from '../lib/trace.js';
import { finding, fingerprint } from '../core/finding.js';
import { insertAfter, insertProperty, replaceNode } from '../lib/fix.js';
import { leftOut } from '../lib/left-out.js';
import { readSchema, tableNamed, keyHeld, oneRowEach } from '../lib/schema.js';

export const CHECK = 'unbounded-query';
const RULES = ['STB-04'];
const STRENGTH = 'MUST';
const PAGE = 50;
const MAX_PAGE = 200;
const MAX_CALLER_DEPTH = 3;
const AUTO_NOTE = `${PAGE} rows by default and ${MAX_PAGE} at most are starting values (fixtures/CATALOGUE.md, L02), not measured ones: set them from what the page shows.`;
// Uses of a list that keep its size out of the response.
const REDUCERS = new Set(['reduce', 'reduceRight', 'length', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'includes', 'indexOf', 'at', 'slice', 'size']);
// A column that names the one person whose rows they are. What belongs to a
// thing, such as the comments of a post, can still grow without end.
const OWNER = /^(?:user|owner|author|creator|account|customer|member|profile|player|student|patient|employee|client|sender|recipient|receiver)_?(?:id|uid)$|^(?:uid|email)$|(?:created|owned)_?by(?:_?id)?$/i;
const CLOCK = /\b(?:now\s*\(|current_(?:date|timestamp)\b)/i;
const SINKS = new Set(['json', 'send', 'jsonp', 'end', 'write']);

export function run(root, { handlers: brief = [], smallTables = [] } = {}) {
  const { files, gaps } = readSources(root);
  const cx = { ...build(files), files };
  const rels = [...files.keys()].sort();
  const H = findHandlers(cx, rels, gaps, brief);
  const prisma = prismaFacts(root, gaps);
  const sql = sqlFacts(root, gaps);
  const schema = readSchema(root, gaps);
  const small = new Set(smallTables.map((t) => t.toLowerCase()));
  const { dbCall, drizzle } = databases(cx, prisma.models);
  const reads = [];
  // By declaration, as an import can give a table another name.
  const added = new Set();
  // The statements that delete some of a table's rows at a time.
  const batches = [];
  const { callers } = indexCalls(cx, rels, gaps, (n) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) {
      const text = n.getText();
      const from = /\blimit\b/i.test(text) && text.match(/\bdelete\s+from\s+["`\\]*(?:\w+["`\\]*\.["`\\]*)?(\w+)/i);
      if (from) batches.push({ table: from[1].toLowerCase(), text });
    }
    if (ts.isCallExpression(n) || ts.isTaggedTemplateExpression(n)) {
      const d = dbCall(n);
      if (d?.table && d.method === 'insert' && !onlyPrepares(relOf(n.getSourceFile().fileName))) added.add(d.table);
      if (d && (d.op === 'read' || isStream(n))) reads.push(d);
    }
  });
  const { sizeOf } = tracer(cx, { H, callers, dbCall });
  const stats = {
    files: files.size,
    handlers: H.handlers.length,
    sqlFiles: sql.files,
    reads: reads.length,
    skipped: { boundedByKey: 0, limited: 0, aggregate: 0, streamed: 0, smallTable: 0, unreadable: 0, outsideRequests: 0 },
    notes: H.notes,
  };
  const findings = [];

  // ---- Judging one read ----

  function judge(d) {
    if (isStream(d.node)) { stats.skipped.streamed++; return; }
    const reach = H.reach(d.node);
    if (H.handlers.length && !reach.length) { stats.skipped.outsideRequests++; leftOut('no-handler', d.node); return; }
    const v = d.db === 'supabase-js' ? judgeSupabase(d) : d.db === 'drizzle' ? judgeDrizzle(d) : d.db === 'prisma' && d.model ? judgePrisma(d) : judgeSql(d);
    if (v.skip) { stats.skipped[v.skip]++; return; }
    const flow = rowsGo(d.node, 0, !!v.packed, d.db === 'supabase-js' ? 'data' : d.db === 'd1' && d.method === 'all' ? 'results' : null);
    const who = symbolAt(d.node) ?? (reach.length ? `The ${reach[0].label} handler` : 'Module code');
    const endpoints = [...new Set(reach.map((h) => h.label))];
    const at = endpoints.length ? ` of ${endpoints.join(' and ')}` : '';
    const unsure = H.handlers.length ? null : 'Erlang found no request handler, so whether a request runs this is unknown (name entry points under handlers in erlang.config.json)';
    let severity, message, fix, offer;
    if (v.client) {
      severity = 'error';
      message = `${who} lets the client choose how many rows it reads: ${v.what} is ${short(v.client)}, from request input (${v.source}), with no maximum, so a request${at} can read the whole table.`;
      const text = v.client.getText();
      const num = /^Number\(/.test(text) ? text : `Number(${text})`;
      fix = { kind: 'auto', edits: [replaceNode(fileOf(v.client), v.client, `Math.min(Math.max(${num} || ${PAGE}, 1), ${MAX_PAGE})`)], note: AUTO_NOTE };
    } else {
      severity = flow.sent ? 'error' : 'warning';
      const where = flow.sent ? `its rows go into the response${at}, which grows with the table` : `every row is loaded to compute ${endpoints.length ? `the response${at}` : 'a result'}, so time and memory grow with the table`;
      message = `${who} reads without a bound: ${d.text} has ${v.what}, and ${where}. Static analysis sees the shape, not the table's size; a table that stays small can be named under smallTables in erlang.config.json.`;
      const note = flow.sent
        ? `Page the list on the server: ${d.db === 'supabase-js' ? '.limit() or .range()' : d.db === 'drizzle' ? 'limit' : d.db === 'prisma' && d.model ? 'take' : 'LIMIT'} a default page of ${PAGE} with a maximum of ${MAX_PAGE} the client cannot raise, and a cursor for the next page (keyset: where id < the last id seen, ordered by id).`
        : `Compute it in the database instead of loading every row: ${d.db === 'supabase-js' ? "select with { count: 'exact', head: true } for a count, or an rpc that aggregates" : d.db === 'drizzle' ? 'count(), sum() or avg() in the select' : d.db === 'prisma' && d.model ? 'aggregate with _sum, _count, _avg (or groupBy)' : 'SUM(), COUNT() or AVG() in the query'}, or page through the rows.`;
      fix = guided([d.node, ...flow.uses], note);
      offer = reach.length ? endsHere(d, flow, endpoints) : undefined;
    }
    if (unsure) { severity = 'info'; message = `${message} Unknown: ${unsure}.`; }
    const locations = [locationOf(d.node)];
    const eps = [];
    for (const h of reach) if (h.endpoint && !eps.some((x) => x.method === h.endpoint.method && x.route === h.endpoint.route)) eps.push(h.endpoint);
    const names = [d.model, prisma.models.get(d.model), v.table, d.table?.name];
    const doubt = v.client ? null
      : v.grouped ? 'it gives one row for each group, and the code does not show how many groups there get to be'
      : v.made ? 'its rows come from a function of the database, and what that reads is not in this code'
      : v.one && !inBatches(d, names, v.one) ? `it reads the rows of one ${v.one}, and the code does not show that one of them gets many`
      : v.since ? `it reads only the rows whose ${v.since} comes after a moment counted from the clock, and the code does not show how many of them there get to be`
      : v.fixed ? `it reads only the rows whose ${v.fixed} is one fixed value, and the code does not show how many of them there get to be`
        : names.some(Boolean) && !added.has(d.table) && !addsTo(files, names) ? 'nothing in the app was seen to add rows to it, so whether it grows is unknown' : null;
    findings.push({
      doubt, severity, message, fix, locations, endpoints: eps,
      keyParts: [key(locations[0]), d.db, d.model ? `${d.model}.${d.method}` : d.method, v.client ? 'page-size' : 'no-limit'],
      extension: { strength: STRENGTH, client: d.db, rows: v.client ? 'client page size' : flow.sent ? 'sent' : 'loaded', ...(offer ? { offer } : {}), ...(unsure ? { unresolved: true } : {}) },
    });
  }

  // Whether the app's own code works through the rows of one owner a batch at a
  // time: it deletes them with a limit, or reads them page after page.
  function inBatches(d, names, column) {
    const table = names.filter(Boolean).map((n) => n.toLowerCase());
    const col = new RegExp(`\\b${column}\\b`, 'i');
    if (batches.some((b) => table.includes(b.table) && col.test(b.text))) return true;
    return reads.some((o) => o.node !== d.node && o.db === d.db && (d.model ? o.model === d.model : d.table && o.table === d.table) && inLoop(o.node)
      && /\b(?:take|limit|range)\b/i.test(o.node.getText()) && /\b(?:skip|cursor|offset|range)\b/i.test(o.node.getText()) && col.test(o.node.getText()));
  }
  function inLoop(node) {
    for (let n = node.parent; n && !ts.isFunctionLike(n); n = n.parent) if (ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForStatement(n)) return true;
    return false;
  }

  function judgeSupabase(d) {
    if (d.method !== 'select') return { skip: 'unreadable' };
    if (d.model && small.has(d.model.toLowerCase())) return { skip: 'smallTable' };
    const [select, ...after] = d.steps.slice(1);
    const head = lookup(evalObject(cx, select.args[1]), 'head');
    if (!head.absent && !head.open && unwrap(head.value)?.kind === ts.SyntaxKind.TrueKeyword) return { skip: 'aggregate' };
    if (after.some((x) => x.name === 'single' || x.name === 'maybeSingle')) return { skip: 'limited' };
    for (const x of after) {
      const value = x.name === 'limit' ? x.args[0] : x.name === 'range' ? x.args[1] : null;
      if (!value) continue;
      const page = pageSize(value);
      return page ? { client: value, what: x.name === 'limit' ? 'the limit' : "the range's end", source: page } : { skip: 'limited' };
    }
    const uniq = uniqueColumns(d.model?.toLowerCase());
    for (const x of after) {
      const col = x.args[0] && ts.isStringLiteralLike(unwrap(x.args[0])) ? unwrap(x.args[0]).text : null;
      if ((x.name === 'eq' || x.name === 'in') && col && uniq.has(col)) return { skip: 'boundedByKey' };
    }
    const eqs = after.filter((x) => x.name === 'eq' && x.args[0] && ts.isStringLiteralLike(unwrap(x.args[0]))).map((x) => [unwrap(x.args[0]).text, x.args[1]]);
    const t = tableNamed(schema, d.model?.toLowerCase());
    if (keyHeld(t, eqs.map(([c]) => c.toLowerCase()))) return { skip: 'boundedByKey' };
    return { what: 'no limit, range or single after it and no unique key in its filters', ...narrowed(t, eqs), since: sinceClock(after.filter((x) => /^gte?$/.test(x.name) && x.args[0] && ts.isStringLiteralLike(unwrap(x.args[0]))).map((x) => [unwrap(x.args[0]).text, x.args[1]])) };
  }

  function judgePrisma(d) {
    if (d.method !== 'findMany') return { skip: 'aggregate' };
    const model = prisma.models.get(d.model) ?? d.model;
    if (small.has(d.model.toLowerCase()) || small.has(model.toLowerCase())) return { skip: 'smallTable' };
    const args = evalObject(cx, d.node.arguments[0]);
    const take = lookup(args, 'take');
    if (take.open) return { skip: 'unreadable' };
    if (!take.absent) {
      const page = pageSize(take.value);
      return page ? { client: take.value, what: 'take', source: page } : { skip: 'limited' };
    }
    const where = lookup(args, 'where');
    if (!where.absent && !where.open && keyed(where.value, prisma.unique.get(d.model))) return { skip: 'boundedByKey' };
    const t = schema.prisma.models.get(d.model);
    const eqs = where.absent || where.open ? [] : evalObject(cx, where.value).entries.filter((en) => !en.open).flatMap((en) => {
      const val = unwrap(en.value);
      if (!val || !ts.isObjectLiteralExpression(val)) return [[en.key, val ?? null]];
      const same = evalObject(cx, val).entries.find((x) => x.key === 'equals');
      return same ? [[en.key, same.value]] : evalObject(cx, val).entries.some((x) => x.key === 'in') ? [[en.key, null, true]] : [];
    });
    if (keyHeld(t, eqs.filter((x) => !x[2]).map(([c]) => c))) return { skip: 'boundedByKey' };
    const from = where.absent || where.open ? [] : evalObject(cx, where.value).entries.filter((en) => !en.open).flatMap((en) => {
      const val = unwrap(en.value);
      return val && ts.isObjectLiteralExpression(val) ? evalObject(cx, val).entries.filter((x) => x.key === 'gt' || x.key === 'gte').map((x) => [en.key, x.value]) : [];
    });
    return { what: 'no take and no unique key in its where', ...narrowed(t, eqs), since: sinceClock(from) };
  }
  function judgeDrizzle(d) {
    const t = d.table;
    if (small.has(t.name) || small.has(t.prop.toLowerCase())) return { skip: 'smallTable' };
    if (d.method === 'findFirst') return { skip: 'limited' };
    const many = d.method === 'findMany' ? evalObject(cx, d.steps[0].args[0]) : null;
    if (d.steps.some((s) => s.name === '$dynamic')) return { skip: 'unreadable' };
    // const [user] = await ...: written for one row, by whoever knows there is one.
    if (d.steps.at(-1).name === 'get' || !many && takesFirst(d.node)) return { skip: 'limited' };
    const limit = many ? lookup(many, 'limit') : { value: d.steps.find((s) => s.name === 'limit')?.args[0] };
    if (limit.open) return { skip: 'unreadable' };
    if (limit.value) {
      const page = pageSize(limit.value);
      return page ? { client: limit.value, what: 'the limit', source: page } : { skip: 'limited' };
    }
    const shape = many ? null : unwrap(d.steps[0].args[0]);
    if (shape && ts.isObjectLiteralExpression(shape) && !d.steps.some((s) => s.name === 'groupBy') && shape.properties.length && shape.properties.every((p) => ts.isPropertyAssignment(p) && drizzle.aggregate(p.initializer))) return { skip: 'aggregate' };
    const where = many ? lookup(many, 'where').value : d.steps.find((s) => s.name === 'where')?.args[0];
    const held = where ? drizzle.holds(where, many ? t : null) : [];
    if (held === null) return { skip: 'unreadable' };
    const exact = held.filter((h) => h.table === t && (h.op === 'eq' || h.op === 'inArray'));
    const cols = new Set(exact.map((h) => h.col));
    const joined = d.steps.some((s) => /Join$/.test(s.name));
    if (!joined && t.indexes.some((ix) => ix.unique && ix.cols.every((c) => cols.has(c)))) return { skip: 'boundedByKey' };
    if (joined && t.indexes.some((ix) => ix.unique && ix.cols.every((c) => cols.has(c))) && joinedByKey(d.steps, t)) return { skip: 'boundedByKey' };
    if (held.open) return { skip: 'unreadable' };
    return { what: 'no limit and no unique key in its where', grouped: d.steps.some((s) => s.name === 'groupBy'), ...narrowed(t, exact.map((h) => [h.col, h.value])), since: sinceClock(held.filter((h) => h.table === t && ['gt', 'gte', 'between'].includes(h.op)).map((h) => [h.col, h.value])) };
  }
  // Whether each joined table gives one row for a row of those before it.
  function joinedByKey(steps, t) {
    const one = new Set([t]);
    for (const s of steps.filter((x) => /Join$/.test(x.name))) {
      const to = drizzle.table(s.args[0]);
      const on = drizzle.holds(s.args[1]);
      if (!to || !on) return false;
      const held = new Set();
      const visit = (n) => {
        if (ts.isCallExpression(n) && n.arguments.length === 2 && unwrap(n.expression).getText() === 'eq') {
          const [a, b] = n.arguments.map((x) => drizzle.column(x));
          for (const [x, y] of [[a, b], [b, a]]) if (x?.table === to && (!y || one.has(y.table))) held.add(x.col);
        }
        ts.forEachChild(n, visit);
      };
      visit(s.args[1]);
      if (!to.indexes.some((ix) => ix.unique && ix.cols.every((c) => held.has(c)))) return false;
      one.add(to);
    }
    return true;
  }
  // What a query's equalities leave of a table: the rows of one owner or one
  // parent (a foreign key the schema declares), or of one fixed value. Rows
  // that are published, or not deleted, are most of the table.
  function narrowed(t, eqs) {
    const parent = (c) => t?.fks?.some((fk) => fk.cols.length === 1 && fk.cols[0] === c);
    const one = eqs.find(([c, v]) => !isConstant(v) && (OWNER.test(c) || parent(c)))?.[0];
    const fixed = eqs.find(([c, v]) => v && isConstant(v) && ![ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(unwrap(v).kind) && !/^publi(?:c|shed)$|visible/i.test(c) && !/^['"`]publi(?:c|shed)/i.test(v.getText()))?.[0];
    return { one, fixed };
  }
  // The column whose rows start at a moment counted from the clock. One the
  // request has a part in can be any moment, and so is none.
  function sinceClock(bounds) {
    return bounds.find(([, v]) => v && byClock(v) && !byRequest(v))?.[0];
  }
  const holdsAny = (e, test, depth = 0) => {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (test(n)) { found = true; return; }
      if (ts.isIdentifier(n) && depth < 4 && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
        const d = declOf(cx, n)?.decl;
        if (d && ts.isVariableDeclaration(d) && d.initializer) found = holdsAny(d.initializer, test, depth + 1);
      }
      if (ts.isCallExpression(n) && depth < 4) { const fn = functionOf(cx, unwrap(n.expression)); if (fn?.body) found ||= holdsAny(fn.body, test, depth + 1); }
      ts.forEachChild(n, visit);
    };
    visit(e);
    return found;
  };
  const byClock = (e) => holdsAny(e, (n) => ts.isNewExpression(n) && n.expression.getText() === 'Date' && !n.arguments?.length
    || ts.isCallExpression(n) && n.expression.getText() === 'Date.now'
    || (ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n)) && CLOCK.test(n.text));
  const byRequest = (e) => holdsAny(e, (n) => ts.isExpression(n) && sizeOf(n).kind === 'request');
  function takesFirst(node) {
    let n = node;
    while (n.parent && (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent))) n = n.parent;
    const p = n.parent;
    if (!p) return false;
    if (ts.isElementAccessExpression(p) || ts.isPropertyAccessExpression(p) && p.name.text === 'at') return true;
    if (ts.isPropertyAccessExpression(p) && p.name.text === 'then' && ts.isCallExpression(p.parent)) return /\[\s*0\s*\]|\.at\(0\)/.test(p.parent.arguments[0]?.getText() ?? '');
    return ts.isVariableDeclaration(p) && ts.isArrayBindingPattern(p.name) && p.name.elements.length === 1 && !(ts.isBindingElement(p.name.elements[0]) && p.name.elements[0].dotDotDotToken);
  }
  function isConstant(e) {
    e = unwrap(e);
    return !!e && (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e) || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(e.kind));
  }
  // A Prisma where that names one row, or a list of rows by key.
  function keyed(e, uniqueFields) {
    const obj = evalObject(cx, e);
    for (const en of obj.entries) {
      if (en.open || !(uniqueFields?.has(en.key) || en.key === 'id')) continue;
      const val = unwrap(en.value);
      if (!val || !ts.isObjectLiteralExpression(val)) return true;
      const inner = evalObject(cx, val);
      if (inner.entries.some((x) => x.key === 'equals' || x.key === 'in')) return true;
    }
    return false;
  }

  function judgeSql(d) {
    if (d.sql && !['all', 'raw', 'values'].includes(d.method)) return { skip: d.method === 'iterate' ? 'streamed' : 'limited' };
    const parts = sqlParts(d.sql ?? (d.db === 'pg' ? d.node.arguments[0] : d.node.template));
    if (!parts) return { skip: 'unreadable' };
    if (d.sql) parts.text = numbered(parts.text);
    const text = parts.text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''").replace(/\s+/g, ' ').trim();
    const whole = text.toLowerCase();
    // What bounds a query inside this one does not bound this one. Where the
    // rows come from such a query, or a WITH, its bounds are this one's.
    const outer = withoutInner(whole);
    const low = /^\(?\s*with\b/.test(whole) || /\bfrom\s*\(/.test(outer) ? whole : outer;
    if (!/^\(?\s*(select|with)\b/.test(low)) return { skip: 'aggregate' };
    const limit = low.match(/\blimit\s+(\$\d+|\$__hole\d+__|__hole\d+__|\d+|all)\b|\bfetch\s+(?:first|next)\s+(\$\d+|__hole\d+__|\d+)?/);
    if (limit && limit[1] !== 'all') {
      const ref = limit[1] ?? limit[2];
      const value = ref?.startsWith('$__') ? null : ref?.startsWith('$') ? paramValue(d, Number(ref.slice(1))) : ref?.startsWith('__hole') ? parts.holes[Number(ref.slice(6, -2))] : null;
      const page = value ? pageSize(value) : null;
      return page ? { client: value, what: `the LIMIT's value (${ref.startsWith('$') ? ref : 'interpolated'})`, source: page } : { skip: 'limited' };
    }
    const from = low.match(/\bfrom\s+"?(?:\w+"?\.)?"?(\w+)"?(?:\s+(?:as\s+)?(?!where|join|left|right|inner|outer|full|cross|order|group|limit|on|natural)(\w+))?/);
    if (!from) return { skip: 'aggregate' };
    const tables = new Map([[from[2] ?? from[1], from[1]], [from[1], from[1]]]);
    for (const j of low.matchAll(/\bjoin\s+"?(?:\w+"?\.)?"?(\w+)"?(?:\s+(?:as\s+)?(?!on|using)(\w+))?/g)) { tables.set(j[2] ?? j[1], j[1]); tables.set(j[1], j[1]); }
    if (small.has(from[1])) return { skip: 'smallTable' };
    // The catalogue is as long as the schema, and a series as long as asked.
    if (/\bfrom\s+(?:information_schema\.|"?pg_|generate_series\b)/.test(low)) return { skip: 'aggregate' };
    let one = null;
    let fixed = null;
    let since = null;
    const held = new Map();
    const selectList = low.match(/^\(?\s*(?:with\b[\s\S]*?\)\s*)?select\s+(?:distinct\s+)?([\s\S]*?)\s+from\b/);
    if (selectList && !/\bgroup\s+by\b/.test(low) && splitTop(selectList[1]).some(sums)) return { skip: 'aggregate' };
    const where = low.match(/\bwhere\b([\s\S]*?)(?:\border\s+by\b|\bgroup\s+by\b|\bfor\s+update\b|$)/);
    const pinned = new Set();
    if (where && !/\bor\b/.test(where[1])) {
      for (const m of where[1].matchAll(/(?:"?(\w+)"?\.)?"?(\w+)"?(?:\s*=\s*(any\s*\(|\$\d+|__hole\d+__|''|\d+)|\s+(in)\s*\(\s*\$?(?:\d|__hole))/g)) {
        const table = m[1] ? tables.get(m[1]) : from[1];
        const alias = m[1] ?? from[2] ?? from[1];
        if (!held.has(alias)) held.set(alias, new Set());
        const given = /^(?:\$|__hole)/.test(m[3] ?? '');
        const list = !!m[4] || /^any/.test(m[3]);
        if (!list) held.get(alias).add(m[2]);
        if (uniqueColumns(table).has(m[2]) || keyHeld(tableNamed(schema, table), [...held.get(alias)])) pinned.add(alias);
        if ((given || list) && (OWNER.test(m[2]) || list || tableNamed(schema, table)?.fks.some((fk) => fk.cols.length === 1 && fk.cols[0] === m[2]))) one ??= m[2];
        if (!given && !list) fixed ??= m[2];
      }
      for (const m of where[1].matchAll(/(?:"?\w+"?\.)?"?(\w+)"?\s*>=?\s*([^<>=]*?)(?=\band\b|\)\s*$|$)/g)) {
        const holes = [...m[2].matchAll(/\$(\d+)|__hole(\d+)__/g)].map((h) => (h[1] ? paramValue(d, Number(h[1])) : parts.holes[Number(h[2])]));
        if (holes.every((h) => h && !byRequest(h)) && (CLOCK.test(m[2]) || holes.some(byClock))) since ??= m[1];
      }
    }
    if (pinned.size && oneRowEach(low, pinned, from[2] ?? from[1], tables, uniqueColumns)) return { skip: 'boundedByKey' };
    // json_agg and array_agg pack every row into one: its first row is all of them.
    return { what: 'no LIMIT and no unique key in its WHERE', one, fixed, since, made: /\bfrom\s+[\w."]+\s*\(\s*(?:\$|__hole|'|\))/.test(low), table: from[1], grouped: /\bgroup\s+by\b/.test(low), packed: /\b(json|jsonb|array)_agg\s*\(/.test(whole.match(/^\(?\s*(?:with\b[\s\S]*?\)\s*)?select\s+(?:distinct\s+)?([\s\S]*?)\s+from\b/)?.[1] ?? '') };
  }
  // A column that adds up the rows, with no window: the statement has one row.
  // json_agg gives one row too, with every row of the table in it.
  function sums(c) {
    for (const m of c.matchAll(/\b(?:count|sum|avg|min|max|bool_and|bool_or|every)\s*\(/g)) {
      let i = m.index + m[0].length;
      for (let d = 1; i < c.length && d; i++) d += c[i] === '(' ? 1 : c[i] === ')' ? -1 : 0;
      if (!/^\s*(?:filter\s*\([^()]*(?:\([^()]*\)[^()]*)*\)\s*)?over\b/.test(c.slice(i))) return true;
    }
    return false;
  }
  // The statement without the queries inside it.
  function withoutInner(sql) {
    let out = '';
    for (let i = 0; i < sql.length; i++) {
      if (sql[i] === '(' && out.trim() && /^\(\s*(?:select|with)\b/.test(sql.slice(i, i + 40))) {
        for (let d = 0; i < sql.length; i++) { if (sql[i] === '(') d++; else if (sql[i] === ')' && --d === 0) break; }
        out += '()';
      } else out += sql[i];
    }
    return out;
  }
  function uniqueColumns(table) {
    const out = new Set(['id']);
    if (!table) return out;
    for (const [t, cols] of sql.unique) if (t === table) for (const c of cols) out.add(c);
    for (const [accessor, model] of prisma.models) if (model.toLowerCase() === table) for (const c of prisma.unique.get(accessor) ?? []) out.add(c.toLowerCase());
    return out;
  }
  // The ? of SQLite as the $1 the rest reads. A named one has no place in the
  // order, and gets a number no value has.
  function numbered(text) {
    let n = 0;
    return text.replace(/'(?:[^']|'')*'|\?(\d+)?|(?<![:\w])[:@$][a-z_]\w*/gi, (m, i) => (m[0] === "'" ? m : m[0] === '?' ? `$${i ?? ++n}` : '$9999'));
  }
  // A statement's text with interpolations as __holeN__ markers.
  function sqlParts(a, depth = 0) {
    a = unwrap(a);
    if (!a || depth > 3) return null;
    if (ts.isStringLiteralLike(a)) return { text: a.text, holes: [] };
    if (ts.isTemplateExpression(a)) {
      const holes = a.templateSpans.map((s) => s.expression);
      return { text: a.head.text + a.templateSpans.map((s, i) => `__hole${i}__${s.literal.text}`).join(''), holes };
    }
    if (ts.isObjectLiteralExpression(a)) {
      const t = a.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === 'text');
      return t ? sqlParts(t.initializer, depth + 1) : null;
    }
    if (ts.isIdentifier(a)) {
      const d = declOf(cx, a)?.decl;
      if (d && ts.isVariableDeclaration(d) && d.initializer) return sqlParts(d.initializer, depth + 1);
    }
    return null;
  }
  // The value bound to $n: the nth element of the values array.
  function paramValue(d, n) {
    if (d.sql) return d.params[n - 1] ?? null;
    const values = unwrap(d.node.arguments?.[1]);
    if (values && ts.isArrayLiteralExpression(values)) return values.elements[n - 1] ?? null;
    const obj = unwrap(d.node.arguments?.[0]);
    if (obj && ts.isObjectLiteralExpression(obj)) {
      const p = obj.properties.find((x) => ts.isPropertyAssignment(x) && nameOf(x.name) === 'values');
      const arr = p && unwrap(p.initializer);
      if (arr && ts.isArrayLiteralExpression(arr)) return arr.elements[n - 1] ?? null;
    }
    return null;
  }
  function isStream(n) {
    if (!ts.isCallExpression(n)) return false;
    const a = unwrap(n.arguments[0]);
    if (!a || !ts.isNewExpression(a)) return false;
    const o = origin(cx, a.expression);
    return o.k === 'import' && ['pg-cursor', 'pg-query-stream'].includes(o.module);
  }

  // A page size from request input with no cap: the request text, or null.
  function pageSize(e) {
    if (capped(e, 0) || cappedByRule(e)) return null;
    const s = sizeOf(e);
    return s.kind === 'request' ? s.text : null;
  }
  // A maximum in the rules that the request was held to before: limit:
  // z.coerce.number().max(100), or limit: { type: 'integer', maximum: 100 }.
  function cappedByRule(e) {
    const names = new Set();
    const visit = (n, depth) => {
      if (ts.isIdentifier(n)) { names.add(n.text); const d = declOf(cx, n)?.decl; if (depth < 3 && d && ts.isVariableDeclaration(d) && d.initializer && ts.isIdentifier(d.name)) visit(d.initializer, depth + 1); if (d && ts.isBindingElement(d)) names.add((d.propertyName ?? d.name).getText()); }
      ts.forEachChild(n, (x) => visit(x, depth));
    };
    visit(e, 0);
    const said = [...names].filter((n) => /limit|size|take|count|per_?page|first|top/i.test(n) && /^\w+$/.test(n)).join('|');
    if (!said) return false;
    const near = rulesOf(e);
    const rule = new RegExp(`\\b(?:${said})['"]?\\s*:\\s*(?:[^;{}]{0,240}?\\.(?:max|lte|lt)\\(|\\{[^{}]{0,240}?\\bmaximum\\s*:)`);
    for (const f of near) if (rule.test(files.get(f))) return true;
    return false;
  }
  // The files whose rules a request passes on its way to a node: its own, its
  // handlers', what names those as routes, and what each of these imports.
  function rulesOf(node) {
    const files1 = new Set([fileOf(node), ...H.reach(node).map((h) => h.file)]);
    const near = new Set(files1);
    for (const [f, to] of importsOf()) if ([...to].some((x) => files1.has(x)) && /\.(?:get|post|put|patch|delete|all|route|openapi)\s*\(/.test(files.get(f))) near.add(f);
    for (const f of [...near]) for (const x of importsOf().get(f) ?? []) near.add(x);
    return near;
  }
  let imports = null;
  function importsOf() {
    if (imports) return imports;
    imports = new Map();
    for (const rel of rels) {
      const to = new Set();
      const visit = (n) => {
        const spec = ts.isImportDeclaration(n) || ts.isExportDeclaration(n) ? n.moduleSpecifier : isRequire(n) ? n.arguments[0] : null;
        const s = spec && cx.checker.getSymbolAtLocation(spec);
        const f = s?.valueDeclaration && relOf(s.valueDeclaration.getSourceFile().fileName);
        if (f) to.add(f);
        ts.forEachChild(n, visit);
      };
      visit(cx.sourceFile(rel));
      imports.set(rel, to);
    }
    return imports;
  }
  function capped(e, depth) {
    e = unwrap(e);
    if (!e || depth > 4) return false;
    if (ts.isNumericLiteral(e)) return true;
    if (ts.isCallExpression(e)) {
      const callee = unwrap(e.expression);
      if (isGlobal(origin(cx, callee), 'Math', 'min')) return true;
      if (ts.isIdentifier(callee) && ['Number', 'parseInt', 'parseFloat'].includes(callee.text) && declOf(cx, callee) === null) return capped(e.arguments[0], depth + 1);
      const fn = functionOf(cx, callee);
      if (fn?.body) { let found = false; const v = (n) => { if (found) return; if (ts.isCallExpression(n) && isGlobal(origin(cx, unwrap(n.expression)), 'Math', 'min')) found = true; if (holdsBelow(n)) found = true; ts.forEachChild(n, v); }; v(fn.body); return found; }
      return false;
    }
    if (ts.isConditionalExpression(e)) return [[e.whenTrue, true], [e.whenFalse, false]].every(([x, yes]) => bounds(e.condition, yes) || capped(x, depth + 1));
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) return capped(e.left, depth + 1);
    if (ts.isIdentifier(e)) {
      const d = declOf(cx, e)?.decl;
      if (d && ts.isVariableDeclaration(d) && d.initializer) return capped(d.initializer, depth + 1) || checkedBelow(d);
    }
    return false;
  }
  // if (limit > 100) limit = 100, or a refusal, before the read.
  function checkedBelow(d) {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (ts.isIfStatement(n) && bounds(n.expression, false, d.name.text) && /\breturn\b|\bthrow\b/.test(n.thenStatement.getText()) || ts.isIfStatement(n) && bounds(n.expression, false, d.name.text) && new RegExp(`\\b${d.name.text}\\s*=[^=]`).test(n.thenStatement.getText())) found = true;
      ts.forEachChild(n, visit);
    };
    visit(enclosingFunction(d) ?? d.getSourceFile());
    return found;
  }
  // Whether a condition holds a value under a number, where it is true or
  // where it is false. n > 0 holds it above one, which is no maximum.
  function bounds(c, yes, name = null) {
    c = unwrap(c);
    if (!c) return false;
    if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken) return bounds(c.operand, !yes, name);
    if (!ts.isBinaryExpression(c)) return false;
    const op = c.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return yes && (bounds(c.left, yes, name) || bounds(c.right, yes, name));
    if (op === ts.SyntaxKind.BarBarToken) return !yes && (bounds(c.left, yes, name) || bounds(c.right, yes, name));
    const less = op === ts.SyntaxKind.LessThanToken || op === ts.SyntaxKind.LessThanEqualsToken;
    if (!less && op !== ts.SyntaxKind.GreaterThanToken && op !== ts.SyntaxKind.GreaterThanEqualsToken) return false;
    const [small, big] = less === yes ? [c.left, c.right] : [c.right, c.left];
    return isMaximum(unwrap(big)) && (!name || new RegExp(`\\b${name}\\b`).test(small.getText()));
  }
  function isMaximum(e) {
    if (ts.isNumericLiteral(e)) return Number(e.text.replaceAll('_', '')) > 1;
    return (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) && sizeOf(e).kind !== 'request';
  }
  const holdsBelow = (n) => ts.isBinaryExpression(n) && (bounds(n, true) || bounds(n, false)) && (isNumber(n.left, 2) || isNumber(n.right, 2) || ts.isIdentifier(unwrap(n.right)));
  const isNumber = (e, least) => { e = unwrap(e); return ts.isNumericLiteral(e) && Number(e.text.replaceAll('_', '')) >= least; };

  // ---- Where the rows go ----

  // { sent, uses }: whether the rows of the value at node reach a response,
  // here or through functions that return them, and the lines that use them
  // in node's function (for a guided fix).
  // only: the one property of the result that holds the rows (supabase-js's
  // data), so the result's other properties are not followed as rows.
  function rowsGo(node, depth, packed = false, only = null) {
    const fn = enclosingFunction(node);
    const handler = fn ? H.handlers.find((h) => h.fn === fn) : null;
    const returnSends = !!handler && handler.framework !== 'express';
    const result = { sent: false, uses: [], returned: false };
    const follow = (start) => {
      let reduced = false;
      for (let child = start, n = start.parent; n && n !== fn; child = n, n = n.parent) {
        if (ts.isPropertyAccessExpression(n) && n.expression === child && REDUCERS.has(n.name.text)) reduced = true;
        if (ts.isElementAccessExpression(n) && n.expression === child && !packed) reduced = true;
        if (ts.isCallExpression(n) && n.arguments.includes(child)) {
          const callee = unwrap(n.expression);
          const sink = (ts.isPropertyAccessExpression(callee) && SINKS.has(callee.name.text)) || isGlobal(origin(cx, callee), 'Response', 'json') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'json' && ts.isIdentifier(callee.expression) && callee.expression.text === 'NextResponse');
          if (sink) { if (!reduced) result.sent = true; return; }
        }
        if (ts.isReturnStatement(n) || (ts.isArrowFunction(n) && n.body === child)) break;
        if (ts.isFunctionLike(n)) return;
        if (ts.isVariableDeclaration(n) && n.initializer === child) { if (!reduced) bindings(n.name, only).forEach(useOf); return; }
      }
      // returned from fn
      if (reduced) return;
      if (returnSends) { result.sent = true; return; }
      result.returned = true;
    };
    const useOf = (id) => {
      const sym = cx.checker.getSymbolAtLocation(id);
      const visit = (n) => {
        if (ts.isIdentifier(n) && n !== id && (cx.checker.getSymbolAtLocation(n) === sym || (ts.isShorthandPropertyAssignment(n.parent) && cx.checker.getShorthandAssignmentValueSymbol(n.parent) === sym))) { result.uses.push(n); follow(n); }
        ts.forEachChild(n, visit);
      };
      if (fn?.body) visit(fn.body); else visit(node.getSourceFile());
    };
    follow(node);
    if (result.returned && !result.sent && fn && depth < MAX_CALLER_DEPTH) {
      for (const c of callers.get(fn) ?? []) if (rowsGo(c, depth + 1, packed, only).sent) { result.sent = true; break; }
    }
    return result;
  }
  // The identifiers a declaration binds: x, { rows }, { rows: orders }.
  function bindings(name, only = null) {
    if (ts.isIdentifier(name)) return [name];
    const out = [];
    for (const el of name.elements ?? []) {
      if (ts.isOmittedExpression(el)) continue;
      if (only && ts.isObjectBindingPattern(name) && (el.propertyName ?? el.name).getText() !== only) continue;
      out.push(...bindings(el.name));
    }
    return out;
  }
  const enclosingFunction = (node) => { for (let n = node.parent; n; n = n.parent) if (ts.isFunctionLike(n)) return n; return null; };

  // ---- Findings ----

  function fileOf(node) { return relOf(node.getSourceFile().fileName); }
  function anchor(node) { return ts.isCallExpression(node) ? node.expression : ts.isTaggedTemplateExpression(node) ? node.tag : node; }
  function locationOf(node) {
    const p = position(anchor(node));
    const symbol = symbolAt(node);
    return { file: fileOf(node), line: p.line, column: p.column, ...(symbol ? { symbol } : {}) };
  }
  const key = (l) => `${l.file}#${l.symbol ?? '<module>'}`;
  // Without an order, which rows are left out is chance; and where the rows are
  // counted or handed to other code, a shorter list could be a wrong number.
  function endsHere(d, flow, endpoints) {
    if (!flow.sent || flow.returned || !flow.uses.every(onlyShown) || !endpoints.every((e) => listsIt(e, [d.table?.name, d.table?.prop, d.model]))) return undefined;
    const file = fileOf(d.node);
    let edit = null;
    if (d.db === 'prisma' && d.model || d.db === 'drizzle' && d.method === 'findMany') {
      const arg = d.db === 'prisma' ? d.node.arguments[0] : d.steps[0].args[0];
      const order = arg && ts.isObjectLiteralExpression(arg) && arg.properties.some((p) => nameOf(p.name) === 'orderBy');
      if (order) edit = insertProperty(file, arg, `${d.db === 'prisma' ? 'take' : 'limit'}: ${MAX_PAGE}`);
    } else if (d.db === 'drizzle' || d.db === 'supabase-js') {
      const last = d.steps.at(-1);
      if (last.name === (d.db === 'drizzle' ? 'orderBy' : 'order') && last.node === d.node && last.args.length) {
        const c = last.callee;
        edit = insertAfter(file, d.node, `${c.getSourceFile().text.slice(c.expression.getEnd(), c.name.getStart())}limit(${MAX_PAGE})`);
      }
    }
    if (!edit) return undefined;
    const where = endpoints.length === 1 ? endpoints[0] : endpoints.length ? 'each of these pages' : 'the list';
    const note = `${where} ends at the first ${MAX_PAGE} rows, in the order it has now; who has more no longer sees the rest there`;
    return { edits: [edit], note: note.length <= 160 ? note : note.replace(where, 'the list') };
  }
  // GET /app/calendars is the list of calendars. On a page about something else
  // the rows are most often there to choose from, and a choice left out of the
  // list cannot be made.
  function listsIt(endpoint, names) {
    const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/ies$/, 'y').replace(/s$/, '');
    const last = endpoint.split(' ').at(-1).split('/').filter(Boolean).at(-1) ?? '';
    return /^[\w-]+$/.test(last) && names.some((n) => n && plain(n) === plain(last));
  }
  function onlyShown(use) {
    for (let child = use, n = use.parent; n; child = n, n = n.parent) {
      if (ts.isReturnStatement(n) || ts.isExpressionStatement(n) || ts.isArrowFunction(n)) return true;
      if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isObjectLiteralExpression(n) || ts.isParenthesizedExpression(n) || ts.isAwaitExpression(n) || ts.isAsExpression(n)) continue;
      if (!ts.isCallExpression(n) || !n.arguments.includes(child)) return false;
      const callee = unwrap(n.expression);
      if (!ts.isPropertyAccessExpression(callee) || !(SINKS.has(callee.name.text) || /^(?:view|render)$/.test(callee.name.text))) return false;
    }
    return false;
  }
  function guided(nodes, note) {
    const seen = new Set();
    const locations = [];
    for (const n of nodes) {
      const l = locationOf(n);
      const k = `${l.file}:${l.line}`;
      if (!seen.has(k)) { seen.add(k); locations.push({ file: l.file, line: l.line }); }
    }
    return { kind: 'guided', locations, note };
  }

  for (const d of reads) perFile(gaps, fileOf(d.node), () => judge(d));

  const counts = new Map();
  const doubts = new Map();
  const out = findings.map((f) => {
    const base = fingerprint(CHECK, ...f.keyParts);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    const made = finding({
      specialist: 'erlang',
      check: CHECK,
      severity: f.severity,
      fingerprint: n === 1 ? base : `${base}|${n}`,
      message: f.message,
      detection: ['static'],
      rules: RULES,
      where: { locations: f.locations, ...(f.endpoints.length ? { endpoints: f.endpoints } : {}) },
      extension: { ...f.extension, fix: f.fix },
    });
    if (f.doubt) doubts.set(made.fingerprint, f.doubt);
    return made;
  });
  return { findings: out, doubts, run: stats, incomplete: gaps };
}
