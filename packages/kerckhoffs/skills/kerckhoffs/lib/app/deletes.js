// Which routes are shown to delete nothing, whoever asks and whatever for (kerckhoffs.routes, deletes: false): a caller
// sends those alone a request that is meant to get through. So this names what is known to delete nothing, and all else
// is left out. What no code here shows, as a trigger that stands only in the database, is not known (docs/CONTRACT.md).

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { costs } from '../../checks/rate-limits.js';
import { walk } from '../env.js';
import { find, operations } from './judge.js';
import { specOf } from './known.js';
import { covers } from './paths.js';
import { unknownEffect } from './send.js';
import { alts, isStr, settled } from './values.js';

const ADDS = /^(?:insert|insertInto|insertOne|insertMany|create|createMany|createManyAndReturn|update|updateOne|updateMany|updateManyAndReturn|updateTable)$/;
// What a builder's own links may do on top of it: a relation that is set or disconnected takes rows of a join table away.
const TAKES = /delete|remove|destroy|truncate|drop|purge|clear|expire|disconnect|replace|merge|raw|unsafe/i;
const BUILDER = /^(?:drizzle-orm|kysely|knex|@prisma\/client|@prisma\/extension-\w+)(?:\/|$)/;
// Hooks of these run at a write, and stand somewhere else.
const PLAIN_SQL = /^(?:pg|postgres|mysql2?|better-sqlite3|sqlite3?|node:sqlite|bun:sqlite|@libsql\/client|@neondatabase\/serverless|@vercel\/postgres|mariadb|@planetscale\/database)(?:\/|$)/;
const SQL_TAKES = /\b(?:delete|truncate|drop|replace|merge|call|do\s+(?!nothing|update)|execute|alter|vacuum|pragma|attach|detach|copy|load)\b/i;
// The database's own functions that only work out a value. Any other may be the project's, and do anything.
const COMPUTES = /^(?:now|count|sum|avg|min|max|coalesce|nullif|ifnull|lower|upper|trim|length|round|abs|floor|ceil|greatest|least|concat|date|datetime|strftime|unixepoch|julianday|extract|date_trunc|to_char|to_json|to_jsonb|json_agg|jsonb_agg|json_build_object|jsonb_build_object|json_object|json_extract|array_agg|string_agg|group_concat|row_number|rank|gen_random_uuid|uuid|cast|substr|substring|exists|in|any|all|and|or|not|values|select|from|where|on|set|as|case|when|then|else|over|filter|using|by|returning|interval|varchar|char|numeric|decimal|conflict|key|is|like|distinct)$/i;
const quiet = (text) => {
  const t = text.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  if (SQL_TAKES.test(t) || /;\s*\S/.test(t)) return false;
  // into notes (id), insert into notes(id): a table, and no call.
  const calls = t.replace(/\b(?:into|references|with)\s+[\w".`]+\s*\(/gi, ' select (').replace(/\b[\w"]+\s+as\s*\(/gi, '(');
  return [...calls.matchAll(/([\w".]+)\s*\(/g)].every((m) => COMPUTES.test(m[1].replace(/"/g, '')));
};
const words = (v) => (isStr(v) ? v.v : v.k === 'tpl' ? v.parts.filter((p) => typeof p === 'string').join(' $1 ') : null);
const tagged = (v) => !!find(v, (w) => !!w.tagged && !alts(w.args?.[0] ?? w).every(({ v: a }) => { const t = words(a); return t !== null && quiet(t); }));

const ASKS = /^(?:query|queryObject|queryArray|execute|exec|raw|run|unsafe|batch|prepare|multi|transaction|\$(?:query|execute)Raw(?:Unsafe)?)$/;
// A call to a driver that is not known for a question or a write is one whose words were not read.
const asksUnread = (v) => { const spec = specOf(v) ?? ''; return !!v.call && !v.made && (PLAIN_SQL.test(spec) || BUILDER.test(spec) && ASKS.test(v.name ?? '')); };

function opTakes({ e, op }) {
  const spec = op.spec ?? '';
  if (op.sql) return !PLAIN_SQL.test(spec) && !BUILDER.test(spec) || !op.queries?.length || op.queries.some((q) => q === null || !quiet(q));
  // What a driver is asked in words that were not read may be anything.
  if (!BUILDER.test(spec) || op.links.some((l) => l.args && ASKS.test(l.name ?? ''))) return true;
  if (tagged(e.v)) return true;
  if (!op.write) return op.links.some((l) => TAKES.test(l.name ?? ''));
  if (!ADDS.test(op.verb) || op.links.some((l) => TAKES.test(l.name ?? ''))) return true;
  if (!/prisma/.test(spec)) return false;
  // Prisma reads an object within a row as writes to other tables, a delete among them.
  const flat = (v) => alts(settled(v)).every(({ v: w }) => { const q = settled(w); return q.k === 'c' || q.k === 'tpl' || q.k === 'x' && !!q.src && !!q.src.path?.length; });
  return !op.rows.length || !op.rows.map(settled).every((r) => r.k === 'obj' && !r.spread.length && [...r.props.values()].every(flat));
}

function takes(trace) {
  if (trace.spent || trace.opaque || trace.cut || trace.blind) return true;
  return operations(trace).some(({ e, op }) => (op ? opTakes({ e, op }) : asksUnread(e.v) || !costs(e.v) && !!unknownEffect(e.v)));
}

// Triggers and rules the project's own files make: what runs at a write and stands in no route.
const MAKES = /\bcreate\s+(?:or\s+replace\s+)?(?:temp\w*\s+)?(?:constraint\s+)?(?:trigger|rule)\b/i;
const IN_IT = /\b(?:delete|truncate|drop|replace\s+into|merge|perform|call|execute(?!\s+(?:function|procedure)\b))\b/i;
function triggerTakes(root) {
  const files = walk(root, (f) => /\.(?:sql|[cm]?[jt]sx?)$/i.test(f)).filter((f) => { try { return statSync(join(root, f)).size < 2e6; } catch { return false; } });
  const all = files.map((f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return ''; } });
  const making = all.filter((t) => MAKES.test(t));
  if (!making.length) return false;
  const made = new Map();
  for (const t of all) for (const m of t.matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+([\w".]+)\s*\([\s\S]{0,400}?\bas\s+(\$\w*\$)([\s\S]*?)\2/gi)) made.set(last(m[1]), `${made.get(last(m[1])) ?? ''}\n${m[3]}`);
  return making.some((t) => [...t.matchAll(/\bcreate\s+(?:or\s+replace\s+)?(?:temp\w*\s+)?(?:constraint\s+)?(trigger|rule)\b([\s\S]*?)(?:;\s*end\b|;\s*$|;\s*\n\s*(?=create|alter|insert|drop|--|$)|`)/gi)].some((m) => {
    const runs = /\bexecute\s+(?:function|procedure)\s+([\w".]+)/i.exec(m[2]);
    if (runs) { const body = made.get(last(runs[1])); return body === undefined || IN_IT.test(body); }
    return IN_IT.test(m[2].replace(/\b(?:before|after|instead\s+of)\s+[\w\s,]*?\bon\b/i, ' '));
  }) || (t.match(new RegExp(MAKES, 'gi')) ?? []).length > [...t.matchAll(/\bcreate\s+[\w\s]*?(?:trigger|rule)\b[\s\S]*?;/gi)].length);
}
const last = (name) => name.replace(/"/g, '').split('.').at(-1).toLowerCase();

// The addresses, as "METHOD /path", that are shown to delete nothing. Every handler a request there may reach counts.
export function deletesNothing(root, { routes, errors }, table) {
  const out = new Set();
  if (!routes.length) return out;
  const bad = new Map(routes.map((r) => [r, takes(r.trace)]));
  const late = new Map();
  const errorTakes = (core) => { if (!late.has(core)) late.set(core, errors.filter((x) => !x.core || !core || x.core === core).some((x) => takes(x.trace))); return late.get(core); };
  let hidden = null;
  for (const r of table) {
    if (!r.app || r.behind) continue;
    const mine = routes.filter((x) => [r.method, 'ALL'].includes(x.method) && x.entry?.path && (x.path === r.path || covers(x.entry.path, r.path) !== 'no'));
    if (!mine.length || mine.some((x) => bad.get(x) || errorTakes(x.core))) continue;
    hidden ??= triggerTakes(root);
    if (hidden) return new Set();
    out.add(`${r.method} ${r.path}`);
  }
  return out;
}
