// A Supabase project's migrations, read in the order the CLI applies them,
// into the final state of each table: where it lives, whether row-level
// security is on, its policies and its grants to the API roles. Every fact
// keeps the file and line of the statement that set it, so a finding can
// name the line to change.
//
// Read: create schema; create table; alter table ... enable | disable |
// force | no force row level security, rename to, set schema, add column;
// drop table; create, alter and drop policy; grant and revoke on tables
// (by column too), on schemas (usage) and on functions (execute); alter
// default privileges ... on tables and on functions; set search_path;
// create, alter and drop view, materialized view and foreign table, with
// security_invoker and the relations a view reads; create, alter and drop
// function, with security definer, a set search_path and the body; create
// and drop trigger. Everything else is skipped, except where skipping could hide
// a change to row-level security: then the reader records a gap, and the
// report says it is partial. Those are: a statement of one of the kinds
// above that cannot be followed, and a do block or function body that
// mentions row-level security or policies (it may run them as dynamic SQL).
//
// Assumptions, from Supabase's documentation: a new table in public is
// granted to anon and authenticated [S32]; anon and authenticated may use
// the public schema; unqualified names are in public unless search_path is
// set. A new function is executable by PUBLIC, a default only a revoke for
// every schema removes [S111][S117], and Supabase's default privileges grant
// execute on new functions in public to anon and authenticated [S117].
// Overloads of a function name are read as one function.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { statements, Cursor, commaSplit, render, SqlError } from './sql.js';
import { within } from './env.js';
import { decode, unread, stopped } from './isolate.js';

const API_ROLES = ['anon', 'authenticated'];
const RLS_TALK = /row\s+level\s+security|\b(?:create|alter|drop)\s+policy\b/i;
// The role the Supabase CLI runs migrations as; default privileges set for
// another role apply only to tables that role creates.
const MIGRATOR = 'postgres';
const PRIVS = ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger', 'maintain'];
const COLUMN_PRIVS = ['select', 'insert', 'update', 'references'];

export const qualified = (t) => `${t.schema}.${t.name}`;

// Reads one Supabase project (from lib/supabase.js): { tables: Map id ->
// table, gaps, notes }. A table: { schema, name, created: at, columns: Set,
// rls: { on, at }, force, policies: Map name -> policy, grants: { role:
// Map priv -> at }, opened: at }, `at` being { file, line }. opened is the
// last statement that left the table readable by an API role with
// row-level security off, if any: its creation in an exposed schema with
// default grants, a grant, a move into an exposed schema or a disable.
export function read(root, project) {
  const state = {
    tables: new Map(),
    schemaUsage: new Map([['public', new Set(API_ROLES)]]),
    // Default privileges for tables created later, per schema ('*' for all).
    defaults: new Map([['public', new Map(API_ROLES.map((r) => [r, new Set(PRIVS)]))]]),
    searchPath: ['public'],
    // Grants on auth.users, which Supabase makes and no migration creates:
    // role -> Set of privileges. Supabase grants none to the API roles.
    authUsers: new Map(API_ROLES.concat('public').map((r) => [r, new Set()])),
    sessionPath: ['public'],
    storage: storageModel(),
    // Views, materialized views and foreign tables, by id.
    relations: new Map(),
    functions: new Map(),
    // Enum types, by name: their values.
    enums: new Map(),
    // Who may execute a new function: by default for every schema ('*'),
    // and per schema; a role may execute it when either says so.
    fnDefaults: new Map([['*', new Map([['public', true]])], ['public', new Map([['anon', true], ['authenticated', true]])]]),
    gaps: [],
    notes: [],
  };
  for (const file of project.migrations) {
    // A session set search_path carries into later files on the same
    // connection; set local lasts to the end of its transaction, at most
    // this file.
    if (state.sessionPath.join() !== 'public') state.notes.push(`${file}: read with search_path ${state.sessionPath.join(', ')}, set by an earlier migration`);
    state.searchPath = state.sessionPath;
    let text;
    if (!within(root, join(root, file))) { state.gaps.push(`${file}: not read, a symlink on the way`); continue; }
    try { text = decode(readFileSync(join(root, file)), true); } catch (e) { stopped(state.gaps, file, e); continue; }
    let stmts;
    try { stmts = statements(text); } catch (e) {
      state.gaps.push(e instanceof SqlError ? `${file}: not read, it could not be split into statements (${e.message})` : unread(file, e));
      continue;
    }
    for (const s of stmts) {
      const at = { file, line: s.line };
      // A statement this reader cannot follow, or an error of its own, is a
      // gap (the report is partial) and reading goes on with the next one.
      try { apply(state, s.tokens, at); } catch (e) {
        state.gaps.push(e instanceof Unreadable ? `${file}:${s.line}: ${e.message}` : unread(`${file}:${s.line}`, e));
      }
    }
  }
  return { tables: state.tables, relations: state.relations, functions: state.functions, enums: state.enums, gaps: state.gaps, notes: state.notes, schemaUsage: state.schemaUsage, authUsers: state.authUsers, storage: state.storage };
}

// Supabase Storage, which Supabase creates and no migration does:
// storage.objects, one row per file, with row-level security on and
// granted to the API roles, so its policies say who may read, upload,
// change and delete each bucket's files; and the buckets the migrations
// insert into storage.buckets, by id: { id, public, at }. A public bucket's
// files are served by URL to anyone, whatever the policies say. Kept out
// of tables: the checks judge it bucket by bucket.
function storageModel() {
  return {
    objects: {
      schema: 'storage', name: 'objects', created: null, builtin: true,
      columns: new Set(['id', 'bucket_id', 'name', 'owner', 'owner_id', 'metadata', 'created_at', 'updated_at', 'last_accessed_at', 'version', 'path_tokens']),
      columnsKnown: true, rls: { on: true, at: null }, force: false, policies: new Map(),
      grants: new Map([...API_ROLES.map((r) => [r, new Map(PRIVS.map((x) => [x, null]))]), ['public', new Map()]]), opened: null,
    },
    buckets: new Map(),
  };
}

// A bucket value as written: a string, or a boolean in any spelling
// Postgres takes (true, 't', 'yes', 'on', '1' and their opposites, cast or
// not), else undefined.
function literalOf(tokens) {
  let ts = tokens;
  if (ts.length === 3 && ts[1].type === 'op' && ts[1].value === '::' && ts[2].type === 'word') ts = ts.slice(0, 1);
  if (ts.length !== 1) return undefined;
  if (ts[0].type === 'string') return ts[0].value;
  if (ts[0].type === 'word' && ['true', 'false'].includes(ts[0].value)) return ts[0].value === 'true';
  return undefined;
}
const BOOL = { true: true, t: true, tr: true, tru: true, y: true, ye: true, yes: true, on: true, 1: true, false: false, f: false, fa: false, fal: false, fals: false, n: false, no: false, off: false, of: false, 0: false };
const boolOf = (v) => (typeof v === 'boolean' ? v : typeof v === 'string' && Object.hasOwn(BOOL, v.trim().toLowerCase()) ? BOOL[v.trim().toLowerCase()] : undefined);
const WRITES_ANY = /\b(?:insert|update|merge|copy|upsert)\b/i;
const isBuckets = (state, n) => n && n.name === 'buckets' && (n.schema === 'storage' || (!n.schema && state.searchPath.includes('storage')));

// insert into storage.buckets (id, name, public, ...) values (...), ...
// [on conflict ...]: each row's id and public flag (default false).
function insertStmt(state, c, at) {
  const n = c.name();
  if (!isBuckets(state, n)) return;
  const cols = c.group();
  // What cannot be read could make a bucket public: a gap, not a note.
  if (!cols || !c.words('values')) fail('an insert into storage.buckets that is not a column list and values; whether its buckets are public is not known');
  const names = commaSplit(cols).map((x) => (x.length === 1 ? x[0].value : null));
  const rows = [];
  for (;;) {
    const row = c.group();
    if (!row) break;
    const vals = commaSplit(row).map(literalOf);
    const id = vals[names.indexOf('id')];
    const pub = names.includes('public') ? boolOf(vals[names.indexOf('public')]) : false;
    if (typeof id !== 'string' || typeof pub !== 'boolean') fail('a storage.buckets row whose id or public flag is not a literal; whether it is public is not known');
    rows.push({ id, public: pub, at });
    if (!c.punct(',')) break;
  }
  // on conflict do nothing keeps the row there; any other tail (do update,
  // returning, a select) may set public otherwise.
  const keep = !c.done;
  if (keep && !(c.words('on', 'conflict') && (c.group() || true) && c.words('do', 'nothing') && c.done)) fail('an insert into storage.buckets with on conflict do update or another tail; whether its buckets are public is not known');
  // On conflict do nothing, a bucket an earlier insert made keeps its flag.
  // One known only from an update may or may not be there: public if
  // either says so.
  for (const r of rows) {
    const b = state.storage.buckets.get(r.id);
    if (keep && b && !b.phantom) continue;
    if (keep && b?.phantom) { b.public = b.public || r.public; b.phantom = false; if (r.public) b.at = r.at; continue; }
    state.storage.buckets.set(r.id, r);
  }
}

// update [only] storage.buckets [[as] alias] set public = true|false
// where [alias.]id = '...'. Any other update that names public outside a
// string (a row constructor, a quoted name, an expression) is a gap; one
// that does not leaves every flag as it was.
function updateStmt(state, c, at) {
  c.words('only');
  const n = c.name();
  if (!isBuckets(state, n)) return;
  const restTokens = c.rest();
  const rest = render(restTokens);
  const m = rest.match(/^(?:(?:as )?([a-z_][a-z0-9_$]*) )?set public=(true|false|'[^']*')(?:::boolean)? where (?:(?:buckets|[a-z_][a-z0-9_$]*)\.)?id='((?:[^']|'')*)'$/);
  const pub = m ? boolOf(m[2].startsWith("'") ? m[2].slice(1, -1) : m[2] === 'true') : undefined;
  if (!m || pub === undefined) {
    // The column is named by a word or a quoted name, never inside a string.
    if (!restTokens.some((t) => (t.type === 'word' || t.type === 'ident') && t.value === 'public')) return;
    fail('an update of storage.buckets that sets public other than as public = true or false where id = \'...\'; whether a bucket is public is not known');
  }
  const id = m[3].replaceAll("''", "'");
  const b = state.storage.buckets.get(id);
  // A bucket no migration inserted may be in config.toml or the dashboard,
  // or nowhere (then the update does nothing): kept, marked phantom.
  if (b) { b.public = pub; b.at = at; } else state.storage.buckets.set(id, { id, public: pub, at, phantom: true });
}

// A do block that revokes on functions, each by a statement it puts together:
// which roles lose what is not followed, so those it names, or all there are
// when it takes them from the catalogue, may be closed by it.
function revokedInBlock(state, tokens, at) {
  const text = tokens.map((t) => t.value).join(' ');
  if (!/\brevoke\b[^;]*\bfunctions?\b/i.test(text)) return;
  const all = /\bpg_proc\b|\binformation_schema\s*\.\s*routines\b/i.test(text);
  for (const f of state.functions.values()) if (all || new RegExp(`(?<![\\w$])${f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`, 'i').test(text)) f.maybeClosed = at;
}

// The same for a block that switches row security on: the tables it names,
// or, when it takes them from the catalogue, those of the schemas it names,
// may be closed by it.
function enabledInBlock(state, tokens, at) {
  const text = tokens.map((t) => t.value).join(' ');
  if (!/\benable\s+row\s+level\s+security\b/i.test(text)) return;
  const all = /\bpg_(?:tables|class)\b|\binformation_schema\s*\.\s*tables\b/i.test(text);
  const schemas = new Set([...text.matchAll(/\b(?:schemaname|table_schema|nspname)\s*(?:=|in\b|=\s*any\b)([^;]*?)(?=\band\b|\bor\b|\bloop\b|;|$)/gi)].flatMap((m) => [...m[1].matchAll(/'([^']*)'/g)].map((q) => q[1])));
  for (const t of state.tables.values()) {
    if (t.rls.on) continue;
    const named = new RegExp(`(?<![\\w$])${t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`, 'i').test(text);
    if (named || (all && (!schemas.size || schemas.has(t.schema)))) t.rls = { ...t.rls, maybe: at };
  }
}

export const perhapsOn = (t) => (!t.rls.on && t.rls.maybe ? `the do block at ${t.rls.maybe.file}:${t.rls.maybe.line} switches row-level security on for tables it puts together, and may do so for this one` : null);

class Unreadable extends Error {}
const fail = (msg) => { throw new Unreadable(msg); };

function resolve(state, n) {
  return n.schema ? { schema: n.schema, name: n.name } : { schema: state.searchPath[0] ?? 'public', name: n.name };
}

function find(state, n) {
  if (n.schema) return state.tables.get(`${n.schema}.${n.name}`) ?? (n.schema === 'storage' && n.name === 'objects' ? state.storage.objects : null);
  for (const s of state.searchPath) {
    const t = state.tables.get(`${s}.${n.name}`) ?? (s === 'storage' && n.name === 'objects' ? state.storage.objects : null);
    if (t) return t;
  }
  return null;
}

function apply(state, tokens, at) {
  // Bodies that may run row-level-security statements as dynamic SQL: $$
  // bodies anywhere, and quoted bodies of do blocks, functions and
  // procedures.
  const lead = tokens.slice(0, 4).map((t) => t.value);
  if (lead[0] === 'do') { revokedInBlock(state, tokens, at); enabledInBlock(state, tokens, at); }
  const bodied = lead[0] === 'do' || (lead[0] === 'create' && (['function', 'procedure'].includes(lead[1]) || (lead[1] === 'or' && ['function', 'procedure'].includes(lead[3]))));
  if (tokens.some((t) => (t.type === 'dollar' || (bodied && t.type === 'string')) && RLS_TALK.test(t.value))) {
    const kind = tokens[0]?.value === 'do' ? 'a do block' : 'a function body';
    fail(`${kind} mentions row-level security or policies; what it runs cannot be followed`);
  }
  // A write to storage.buckets any other way (in a with, a merge, a copy,
  // a trigger, a do block or a function body, qualified or by the search
  // path, comments and all) could make a bucket public: any such statement
  // that names buckets beside a write is a gap.
  if (!['insert', 'update'].includes(lead[0]) && /\bbuckets\b/i.test(tokens.map((t) => t.value).join(' ')) && WRITES_ANY.test(tokens.map((t) => t.value).join(' '))) fail('a statement that writes storage.buckets other than as a plain insert or update; whether a bucket is public is not known');
  const c = new Cursor(tokens);
  if (c.words('set')) return setStmt(state, c);
  if (c.words('create')) {
    c.words('or', 'replace');
    if (c.words('schema')) { c.words('if', 'not', 'exists'); const n = c.ident(); if (n && !state.schemaUsage.has(n)) state.schemaUsage.set(n, new Set()); return; }
    for (const w of ['global', 'local']) c.words(w);
    if (c.words('temp') || c.words('temporary')) return; // session-only
    c.words('unlogged');
    if (c.words('type')) return enumType(state, c);
    if (c.words('table')) return createTable(state, c, at);
    if (c.words('policy')) return createPolicy(state, c, at);
    const replace = lead[1] === 'or';
    c.words('recursive');
    if (c.words('view')) return createRelation(state, c, at, 'view', replace);
    if (c.words('materialized', 'view')) return createRelation(state, c, at, 'materialized view', false);
    if (c.words('foreign', 'table')) return createRelation(state, c, at, 'foreign table', false);
    if (c.words('function')) return createFunction(state, c, at, replace);
    c.words('constraint');
    if (c.words('trigger')) return createTrigger(state, c, at);
    return;
  }
  if (c.words('alter')) {
    if (c.words('type')) return enumType(state, c);
    if (c.words('table')) return alterTable(state, c, at);
    if (c.words('policy')) return alterPolicy(state, c, at);
    if (c.words('default', 'privileges')) return defaultPrivileges(state, c, at);
    if (c.words('view') || c.words('materialized', 'view')) return alterRelation(state, c, at);
    if (c.words('function')) return alterFunction(state, c, at);
    return;
  }
  if (c.words('drop')) {
    if (c.words('table')) return dropTable(state, c);
    if (c.words('policy')) return dropPolicy(state, c, at);
    if (c.words('view') || c.words('materialized', 'view') || c.words('foreign', 'table')) return dropRelation(state, c);
    if (c.words('function')) return dropFunction(state, c);
    if (c.words('trigger')) return dropTrigger(state, c);
    return;
  }
  if (c.words('insert', 'into')) return insertStmt(state, c, at);
  if (c.words('update')) return updateStmt(state, c, at);
  if (c.words('grant')) return grantRevoke(state, c, at, true);
  if (c.words('revoke')) return grantRevoke(state, c, at, false);
}

function setStmt(state, c) {
  const local = c.words('local');
  if (!local) c.words('session');
  if (c.words('role') || c.words('session', 'authorization')) fail('set role changes who creates tables, and with it their owner and default privileges; not followed');
  if (!c.words('search_path')) return;
  if (!(c.words('to') || (c.peek()?.value === '=' && c.i++ >= 0))) fail('set search_path that cannot be read');
  let path;
  if (c.words('default')) path = ['public'];
  else {
    const items = commaSplit(c.rest()).map((x) => (x.length === 1 && ['word', 'ident', 'string'].includes(x[0].type) ? x[0].value : null));
    if (items.some((x) => x === null)) fail('set search_path that cannot be read');
    path = items.filter((x) => x !== '$user');
  }
  state.searchPath = path;
  if (!local) state.sessionPath = path;
}

function createTable(state, c, at) {
  c.words('if', 'not', 'exists');
  const n = c.name();
  if (!n) fail('create table whose name cannot be read');
  const { schema, name } = resolve(state, n);
  const id = `${schema}.${name}`;
  const columns = new Set();
  const defs = new Map();
  const constraints = new Map();
  // Whether columns holds every column: not after like, inherits, as select
  // or partition of, which take columns from elsewhere.
  let columnsKnown = false;
  const next = c.peek();
  if (next?.type === 'punct' && next.value === '(') {
    columnsKnown = true;
    for (const item of commaSplit(c.group() ?? [])) {
      const first = item[0];
      if (first?.type === 'word' && first.value === 'like') columnsKnown = false;
      if (!first || (first.type === 'word' && ['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude', 'like'].includes(first.value))) { constrain(constraints, name, item); continue; }
      if (first.type === 'word' || first.type === 'ident') { columns.add(first.value); defs.set(first.value, item.slice(1)); constrain(constraints, name, item.slice(1), first.value); }
    }
    if (c.words('inherits')) columnsKnown = false;
  }
  if (state.tables.has(id)) return; // if not exists, or a re-run: the first definition stands
  const t = {
    schema, name, created: at, columns, columnsKnown, defs, constraints, rls: { on: false, at: null }, force: false,
    policies: new Map(), grants: new Map(API_ROLES.concat('public').map((r) => [r, new Map()])), opened: null,
    columnGrants: new Map(API_ROLES.concat('public').map((r) => [r, new Map()])), triggers: [],
  };
  for (const key of [schema, '*']) {
    for (const [role, privs] of state.defaults.get(key) ?? []) {
      for (const p of privs) t.grants.get(role)?.set(p, at);
    }
  }
  state.tables.set(id, t);
  touch(t, at);
}

// After a change to grants, schema or row-level security. opening: the
// change is one that can open the table (its creation, a grant, a move to
// another schema, a disable); then, if the table is granted to an API role
// with RLS off, this statement is the one that left it open. Any change that
// leaves it closed clears it.
function touch(t, at, opening = true) {
  const granted = [...t.grants.values()].some((m) => m.size > 0);
  if (t.rls.on || !granted) t.opened = null;
  else if (opening) t.opened = at;
}

function alterTable(state, c, at) {
  c.words('if', 'exists');
  c.words('only');
  const n = c.name();
  if (!n) fail('alter table whose name cannot be read');
  if (c.peek()?.type === 'op' && c.peek().value === '*') c.i++;
  const t = find(state, n);
  if (c.words('rename', 'to')) {
    const to = c.ident();
    if (!to) fail('alter table rename whose new name cannot be read');
    if (!t) return;
    state.tables.delete(qualified(t));
    t.name = to;
    state.tables.set(qualified(t), t);
    return;
  }
  if (c.words('set', 'schema')) {
    const to = c.ident();
    if (!to) fail('alter table set schema whose schema cannot be read');
    if (!t) return;
    state.tables.delete(qualified(t));
    t.schema = to;
    state.tables.set(qualified(t), t);
    t.moved = at;
    touch(t, at);
    return;
  }
  const rest = c.rest();
  for (const action of commaSplit(rest)) {
    const words = action.map((x) => x.value).join(' ');
    const rls = /row level security/.test(words);
    if (!rls) {
      const a = new Cursor(action);
      if (!t) continue;
      if (a.words('add')) { a.words('column'); a.words('if', 'not', 'exists'); const col = a.ident(); if (col && !['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude'].includes(col)) { if (t.columns.has(col)) continue; t.columns.add(col); const def = a.rest(); t.defs.set(col, def); constrain(t.constraints, t.name, def, col); } else if (col) constrain(t.constraints, t.name, action.slice(1)); continue; }
      if (a.words('drop')) {
        if (a.words('constraint')) { a.words('if', 'exists'); t.constraints.delete(a.ident()); continue; }
        a.words('column'); a.words('if', 'exists');
        const col = a.ident();
        if (col) { t.columns.delete(col); t.defs.delete(col); for (const [name, k] of t.constraints) if (names(k, col)) t.constraints.delete(name); } else t.columnsKnown = false;
        continue;
      }
      if (a.words('rename')) {
        if (a.words('constraint')) { const from = a.ident(); const k = t.constraints.get(from); t.constraints.delete(from); if (k && a.words('to')) t.constraints.set(a.ident(), k); continue; }
        a.words('column');
        const from = a.ident();
        const to = a.words('to') ? a.ident() : null;
        if (from && to && t.columns.has(from)) { t.columns.delete(from); t.columns.add(to); t.defs.set(to, t.defs.get(from) ?? []); t.defs.delete(from); for (const k of t.constraints.values()) { k.columns = k.columns.map((x) => (x === from ? to : x)); k.check = k.check?.map((x) => (isName(x, from) ? { ...x, value: to } : x)) ?? null; } } else t.columnsKnown = false;
        continue;
      }
      if (a.words('alter')) {
        a.words('column');
        const col = a.ident();
        if (a.words('set', 'data', 'type') || a.words('type')) retype(t, col, a.rest());
        else if (!KEEPS_VALUES.some((form) => a.words(...form))) unknown(t, col);
      }
      continue;
    }
    if (!t) { state.notes.push(`${at.file}:${at.line}: alter table on ${n.schema ? `${n.schema}.` : ''}${n.name}, which no earlier migration creates`); continue; }
    if (words === 'enable row level security') { t.rls = { on: true, at }; touch(t, at); continue; }
    if (words === 'disable row level security') { t.rls = { on: false, at }; t.disabled = at; touch(t, at); continue; }
    if (words === 'force row level security') { t.force = true; continue; }
    if (words === 'no force row level security') { t.force = false; continue; }
    fail(`alter table ${qualified(t)}: "${words}" cannot be read`);
  }
}

const isWords = (tokens, ...ws) => ws.every((w, k) => tokens[k]?.type === 'word' && tokens[k].value === w);

// create type name as enum ('a', 'b'), and alter type name add value 'c'.
function enumType(state, c) {
  // Postgres has no such form, but a schema kept for reference may be written so.
  c.words('if', 'not', 'exists');
  const n = c.name();
  if (!n) return;
  const known = state.enums.get(n.name);
  // Two of one name, in two schemas or made twice, may hold what either does.
  if (c.words('as', 'enum')) { state.enums.set(n.name, [...(known ?? []), ...(c.group() ?? []).filter((t) => t.type === 'string').map((t) => t.value)]); return; }
  if (!known || c.words('owner') || c.words('set', 'schema')) return;
  const values = c.rest();
  if (isWords(values, 'add', 'value') || isWords(values, 'rename', 'value')) known.push(...values.filter((t) => t.type === 'string').map((t) => t.value));
  else state.enums.delete(n.name);
}

// Keeps the constraints a table or one of its columns is written with:
// name -> { kind, columns, check, to }, named as Postgres names them.
const KINDS = { primary: 'pkey', unique: 'key', check: 'check', references: 'fkey' };
function constrain(constraints, table, tokens, column = null) {
  let name = null;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    const c = new Cursor(tokens.slice(k));
    if (t.type === 'punct' && t.value === '(') { c.group(); k += Math.max(c.i, 1) - 1; continue; }
    if (t.type !== 'word') continue;
    if (t.value === 'constraint') { name = tokens[++k]?.value ?? null; continue; }
    if (!Object.hasOwn(KINDS, t.value)) continue;
    c.i++;
    if (t.value === 'primary') c.words('key');
    const to = t.value === 'references' ? c.name() : null;
    const group = c.group();
    const columns = column ? [column] : t.value === 'check' ? [] : (group ?? []).filter((x) => ['word', 'ident'].includes(x.type)).map((x) => x.value);
    if (t.value !== 'references' || column) constraints.set(name ?? [table, ...(t.value === 'primary' ? [] : columns), KINDS[t.value]].join('_'), { kind: t.value, columns, check: t.value === 'check' ? group : null, to });
    name = null;
    k += c.i - 1;
  }
}

// The values a column of t may take, from its enum type or from a check that
// lists them (role in ('user', 'assistant')); null when nothing says.
export function valuesOf(enums, t, column) {
  if (t.unknown?.has(column)) return null;
  const type = t.defs?.get(column)?.filter((x) => ['word', 'ident'].includes(x.type)).slice(0, 2).map((x) => x.value) ?? [];
  const named = type.find((x) => enums.has(x));
  if (named) return enums.get(named);
  for (const { check } of t.constraints?.values() ?? []) {
    const words = (check ?? []).filter((x) => ['word', 'ident'].includes(x.type)).map((x) => x.value);
    const values = (check ?? []).filter((x) => x.type === 'string').map((x) => x.value);
    if (words[0] === column && values.length && (words[1] === 'in' || words.includes('any')) && check.every((x) => x.type !== 'op' || ['=', '::'].includes(x.value)) && words.slice(1).every((w) => ['in', 'any', 'array', 'text', 'varchar', 'character', 'varying'].includes(w))) return values;
  }
  return null;
}

const isName = (t, name) => ['word', 'ident'].includes(t.type) && t.value === name;
const names = (constraint, column) => constraint.columns.includes(column) || !!constraint.check?.some((t) => isName(t, column));
const KEEPS_VALUES = [['set', 'default'], ['drop', 'default'], ['set', 'not', 'null'], ['drop', 'not', 'null'], ['set', 'statistics'], ['set', 'storage'], ['set', 'compression']];
// using (...) says how the old values are turned into the new type.
function retype(t, column, tokens) {
  const end = tokens.findIndex((x) => x.type === 'word' && x.value === 'using');
  t.defs.set(column, end < 0 ? tokens : tokens.slice(0, end));
}
function unknown(t, column) {
  t.defs.delete(column);
  t.unknown = new Set([...(t.unknown ?? []), column]);
}

function dropTable(state, c) {
  c.words('if', 'exists');
  for (const item of commaSplit(c.rest())) {
    const n = new Cursor(item).name();
    if (!n) fail('drop table whose name cannot be read');
    const t = find(state, n);
    if (t) state.tables.delete(qualified(t));
  }
}

// create policy name on table [as permissive|restrictive] [for cmd] [to
// roles] [using (expr)] [with check (expr)]
function createPolicy(state, c, at) {
  const name = c.ident();
  if (name === null || !c.words('on')) fail('create policy that cannot be read');
  const n = c.name();
  if (!n) fail('create policy whose table cannot be read');
  const p = { name, permissive: true, cmd: 'all', roles: ['public'], using: null, check: null, at };
  if (c.words('as')) {
    if (c.words('permissive')) p.permissive = true;
    else if (c.words('restrictive')) p.permissive = false;
    else fail(`create policy ${name}: "as" without permissive or restrictive`);
  }
  if (c.words('for')) {
    const cmd = c.ident();
    if (!['all', 'select', 'insert', 'update', 'delete'].includes(cmd)) fail(`create policy ${name}: unknown command`);
    p.cmd = cmd;
  }
  if (c.words('to')) p.roles = roles(c, name);
  if (c.words('using')) { p.using = c.group(); if (!p.using) fail(`create policy ${name}: using without (...)`); }
  if (c.words('with', 'check')) { p.check = c.group(); if (!p.check) fail(`create policy ${name}: with check without (...)`); }
  if (!c.done) fail(`create policy ${name}: unexpected "${render(c.rest()).slice(0, 40)}"`);
  if (p.cmd === 'insert' && p.using) fail(`create policy ${name}: an insert policy with using, which Postgres refuses`);
  if (p.cmd === 'select' && p.check) fail(`create policy ${name}: a select policy with with check, which Postgres refuses`);
  const t = find(state, n);
  if (!t) { state.notes.push(`${at.file}:${at.line}: policy ${name} on a table no earlier migration creates`); return; }
  t.policies.set(name, p);
}

function roles(c, policy) {
  const list = [];
  do {
    const r = c.ident();
    if (r === null) fail(`policy ${policy}: a role that cannot be read`);
    list.push(r);
  } while (c.punct(','));
  return list;
}

// alter policy name on table rename to new | [to roles] [using (expr)]
// [with check (expr)]
function alterPolicy(state, c, at) {
  const name = c.ident();
  if (name === null || !c.words('on')) fail('alter policy that cannot be read');
  const n = c.name();
  if (!n) fail('alter policy whose table cannot be read');
  const t = find(state, n);
  const p = t?.policies.get(name);
  if (c.words('rename', 'to')) {
    const to = c.ident();
    if (!to) fail(`alter policy ${name}: rename without a name`);
    if (p) { t.policies.delete(name); p.name = to; t.policies.set(to, p); }
    return;
  }
  const change = {};
  if (c.words('to')) change.roles = roles(c, name);
  if (c.words('using')) { change.using = c.group(); if (!change.using) fail(`alter policy ${name}: using without (...)`); }
  if (c.words('with', 'check')) { change.check = c.group(); if (!change.check) fail(`alter policy ${name}: with check without (...)`); }
  if (!c.done) fail(`alter policy ${name}: unexpected "${render(c.rest()).slice(0, 40)}"`);
  if (!p) { state.notes.push(`${at.file}:${at.line}: alter policy ${name}, which no earlier migration creates`); return; }
  Object.assign(p, change, { at });
}

function dropPolicy(state, c, at) {
  c.words('if', 'exists');
  const name = c.ident();
  if (name === null || !c.words('on')) fail('drop policy that cannot be read');
  const n = c.name();
  if (!n) fail('drop policy whose table cannot be read');
  const t = find(state, n);
  if (t?.policies.has(name)) t.policies.delete(name);
  else state.notes.push(`${at.file}:${at.line}: drop policy ${name}, which is not there`);
}

// The privileges of a grant or revoke: a set of names, all for "all"; and
// the columns of those given per column (update (a, b)), by privilege.
function privileges(tokens, what) {
  const items = commaSplit(tokens);
  const words = items.map((x) => x.map((y) => y.value).join(' '));
  const columns = new Map();
  if (words.length === 1 && /^all( privileges)?$/.test(words[0])) return Object.assign(new Set([...PRIVS, 'execute']), { columns });
  const out = new Set();
  items.forEach((item, k) => {
    const p = item[0]?.value;
    if (!PRIVS.includes(p) && !['usage', 'create', 'execute'].includes(p)) fail(`${what}: privilege "${words[k]}" cannot be read`);
    const cols = new Cursor(item.slice(1)).group();
    if (cols && COLUMN_PRIVS.includes(p)) {
      const names = commaSplit(cols).map((x) => (x.length === 1 && ['word', 'ident'].includes(x[0].type) ? x[0].value : null));
      if (names.some((x) => x === null)) fail(`${what}: the columns of "${words[k]}" cannot be read`);
      if (!columns.has(p)) columns.set(p, new Set());
      for (const c of names) columns.get(p).add(c);
      return;
    }
    out.add(p);
  });
  return Object.assign(out, { columns });
}

// grant privs on [table] t1, t2 | all tables in schema s1, s2 | schema s to
// roles; revoke [grant option for] privs on ... from roles
function grantRevoke(state, c, at, grant) {
  const what = grant ? 'grant' : 'revoke';
  if (!grant) c.words('grant', 'option', 'for');
  const toks = c.rest();
  const onAt = toks.findIndex((t) => t.type === 'word' && t.value === 'on');
  if (onAt < 0) return; // role membership (grant role to role): not read
  const rolesAt = toks.findIndex((t, i) => i > onAt && t.type === 'word' && t.value === (grant ? 'to' : 'from'));
  if (rolesAt < 0) fail(`${what} without ${grant ? 'to' : 'from'}`);
  const privs = privileges(toks.slice(0, onAt), what);
  const target = new Cursor(toks.slice(onAt + 1, rolesAt));
  const roleToks = toks.slice(rolesAt + 1).filter((t) => !(t.type === 'word' && ['with', 'grant', 'option', 'cascade', 'restrict', 'granted', 'by'].includes(t.value)));
  const roleList = commaSplit(roleToks).map((x) => x[0]?.value).filter(Boolean);
  const affected = roleList.filter((r) => [...API_ROLES, 'public'].includes(r));
  if (target.words('schema')) {
    for (const item of commaSplit(target.rest())) {
      const s = item[0]?.value;
      if (!s || !privs.has('usage')) continue;
      if (!state.schemaUsage.has(s)) state.schemaUsage.set(s, new Set());
      for (const r of affected) (grant ? state.schemaUsage.get(s).add(r) : state.schemaUsage.get(s).delete(r));
    }
    return;
  }
  if (target.words('all', 'tables', 'in', 'schema')) {
    const schemas = commaSplit(target.rest()).map((x) => x[0]?.value);
    for (const t of [...state.tables.values(), ...state.relations.values()]) if (schemas.includes(t.schema)) setGrants(t, affected, privs, at, grant);
    if (schemas.includes('auth')) authUsersGrant(state, affected, privs, grant);
    return;
  }
  if (target.words('all', 'functions', 'in', 'schema') || target.words('all', 'routines', 'in', 'schema')) {
    if (!privs.has('execute')) return;
    const schemas = commaSplit(target.rest()).map((x) => x[0]?.value);
    for (const f of state.functions.values()) if (schemas.includes(f.schema)) setExecute(f, affected, at, grant);
    return;
  }
  if (target.words('function') || target.words('routine')) {
    if (!privs.has('execute')) return;
    for (const item of commaSplit(target.rest())) {
      const n = new Cursor(item).name();
      if (!n) fail(`${what} on a function whose name cannot be read`);
      const f = findFunction(state, n);
      if (f) setExecute(f, affected, at, grant);
      else state.notes.push(`${at.file}:${at.line}: ${what} on function ${n.schema ? `${n.schema}.` : ''}${n.name}, which no earlier migration creates`);
    }
    return;
  }
  const first = target.peek();
  if (first?.type === 'word' && ['functions', 'sequence', 'sequences', 'all', 'database', 'domain', 'foreign', 'language', 'large', 'parameter', 'procedure', 'procedures', 'routines', 'tablespace', 'type'].includes(first.value)) return;
  target.words('table');
  for (const item of commaSplit(target.rest())) {
    const n = new Cursor(item).name();
    if (!n) fail(`${what} on a table whose name cannot be read`);
    const t = find(state, n) ?? findRelation(state, n);
    if (t) setGrants(t, affected, privs, at, grant);
    else if (n.schema === 'auth' && n.name === 'users') authUsersGrant(state, affected, privs, grant);
  }
}

function authUsersGrant(state, roleList, privs, grant) {
  for (const r of roleList) for (const p of privs) (grant ? state.authUsers.get(r).add(p) : state.authUsers.get(r).delete(p));
}

// A column privilege is apart from the table's: revoking one leaves the
// other [S114].
function setGrants(t, roleList, privs, at, grant) {
  if (!roleList.length) return;
  for (const r of roleList) {
    for (const p of privs) if (p !== 'execute') (grant ? t.grants.get(r).set(p, at) : t.grants.get(r).delete(p));
    if (!t.columnGrants) continue;
    for (const [p, cols] of privs.columns ?? []) {
      const m = t.columnGrants.get(r);
      if (!m.has(p)) m.set(p, new Map());
      for (const c of cols) (grant ? m.get(p).set(c, at) : m.get(p).delete(c));
    }
  }
  if (t.kind) return;
  touch(t, at, grant);
}

// alter default privileges [for role r] [in schema s, ...] grant|revoke
// privs on tables to|from roles
function defaultPrivileges(state, c, at) {
  if (c.words('for', 'role') || c.words('for', 'user')) {
    const owners = [];
    do { const quoted = c.peek()?.type === 'ident'; owners.push({ name: c.ident(), quoted }); } while (c.punct(','));
    // current_user and its kin, unquoted, are the role running the migration;
    // "current_user" in quotes is a role of that name.
    const self = (o) => o.name === MIGRATOR || (!o.quoted && ['current_user', 'current_role', 'session_user'].includes(o.name));
    if (!owners.some(self)) { state.notes.push(`${at.file}:${at.line}: alter default privileges for ${owners.map((o) => (o.quoted ? `"${o.name}"` : o.name)).join(', ')}, which applies to tables that role creates; migrations create them as ${MIGRATOR}; not applied`); return; }
  }
  let schemas = ['*'];
  if (c.words('in', 'schema')) { schemas = []; do schemas.push(c.ident()); while (c.punct(',')); }
  const grant = c.words('grant');
  if (!grant && !c.words('revoke')) fail('alter default privileges that cannot be read');
  if (!grant) c.words('grant', 'option', 'for');
  const toks = c.rest();
  const onAt = toks.findIndex((t) => t.type === 'word' && t.value === 'on');
  if (onAt >= 0 && ['functions', 'routines'].includes(toks[onAt + 1]?.value)) {
    const rolesAt = toks.findIndex((t, i) => i > onAt && t.type === 'word' && t.value === (grant ? 'to' : 'from'));
    if (rolesAt < 0) fail('alter default privileges without roles');
    if (!privileges(toks.slice(0, onAt), 'alter default privileges').has('execute')) return;
    const roleList = commaSplit(toks.slice(rolesAt + 1)).map((x) => x[0]?.value).filter((r) => [...API_ROLES, 'public'].includes(r));
    for (const s of schemas) {
      if (!state.fnDefaults.has(s)) state.fnDefaults.set(s, new Map());
      for (const r of roleList) state.fnDefaults.get(s).set(r, grant);
    }
    return;
  }
  if (onAt < 0 || toks[onAt + 1]?.value !== 'tables') return; // sequences, types: not read
  const rolesAt = toks.findIndex((t, i) => i > onAt && t.type === 'word' && t.value === (grant ? 'to' : 'from'));
  if (rolesAt < 0) fail('alter default privileges without roles');
  const privs = privileges(toks.slice(0, onAt), 'alter default privileges');
  const roleList = commaSplit(toks.slice(rolesAt + 1)).map((x) => x[0]?.value).filter((r) => [...API_ROLES, 'public'].includes(r));
  for (const s of schemas) {
    if (!state.defaults.has(s)) state.defaults.set(s, new Map());
    const m = state.defaults.get(s);
    for (const r of roleList) {
      if (!m.has(r)) m.set(r, new Set());
      for (const p of privs) if (p !== 'execute') (grant ? m.get(r).add(p) : m.get(r).delete(p));
    }
  }
}

// Whether an API role can reach a table over the Data API at all: an exposed
// schema it may use, and a privilege on the table (directly or via public).
export function reachable(project, schemaUsage, t, role, privs = PRIVS) {
  if (!project.exposed.includes(t.schema)) return false;
  const usage = schemaUsage.get(t.schema);
  if (!usage || !(usage.has(role) || usage.has('public'))) return false;
  return privs.some((p) => t.grants.get(role)?.has(p) || t.grants.get('public')?.has(p) || t.columnGrants?.get(role)?.get(p)?.size || t.columnGrants?.get('public')?.get(p)?.size);
}

// Whether an API role may call a function over the Data API (/rest/v1/rpc/):
// an exposed schema it may use, and execute, its own or PUBLIC's.
export function callable(project, schemaUsage, f, role) {
  if (!project.exposed.includes(f.schema)) return false;
  const usage = schemaUsage.get(f.schema);
  if (!usage || !(usage.has(role) || usage.has('public'))) return false;
  return f.execute.has(role) || f.execute.has('public');
}

// The columns an API role may write with privilege p (insert or update) on
// t: every column with a table-wide grant ('*'), else those granted by
// column.
export function writableColumns(t, role, p) {
  if (t.grants.get(role)?.has(p) || t.grants.get('public')?.has(p)) return '*';
  return new Set([...(t.columnGrants?.get(role)?.get(p)?.keys() ?? []), ...(t.columnGrants?.get('public')?.get(p)?.keys() ?? [])]);
}

// ---- Views, materialized views, foreign tables ----

function findRelation(state, n) {
  if (n.schema) return state.relations.get(`${n.schema}.${n.name}`) ?? null;
  for (const s of state.searchPath) { const r = state.relations.get(`${s}.${n.name}`); if (r) return r; }
  return null;
}

// Whether an option list (( a = true, b )) sets key on.
function optionOn(opts, key) {
  let on = false;
  for (const item of commaSplit(opts)) {
    if (item[0]?.value !== key) continue;
    const v = item.length === 1 ? 'true' : item[2]?.value;
    on = ['true', 'on', 'yes', '1', 't'].includes(String(v).toLowerCase());
  }
  return on;
}

// The relations a query reads: the names after from and join, at any depth,
// a comma list after from included. A name followed by ( is a function.
function readsOf(state, tokens) {
  const out = [];
  const take = (k) => {
    const c = new Cursor(tokens.slice(k));
    c.words('only'); c.words('lateral');
    const n = c.name();
    if (!n || c.peek()?.type === 'punct' && c.peek().value === '(') return null;
    if (['select', 'values', 'with'].includes(n.name) && !n.schema) return null;
    out.push(n.schema ? n : { schema: (find(state, n) ?? findRelation(state, n))?.schema ?? state.searchPath[0] ?? 'public', name: n.name });
    return k + c.i;
  };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type !== 'word' || !['from', 'join'].includes(t.value)) continue;
    let at = take(k + 1);
    // from a x, b y: each name after a comma at the same depth, until a word
    // that ends the from list.
    while (at !== null && t.value === 'from') {
      let j = at;
      let depth = 0;
      for (; j < tokens.length; j++) {
        const x = tokens[j];
        if (x.type === 'punct' && x.value === '(') depth++;
        else if (x.type === 'punct' && x.value === ')') { if (--depth < 0) break; }
        else if (depth === 0 && x.type === 'punct' && x.value === ',') break;
        else if (depth === 0 && x.type === 'word' && ['where', 'group', 'order', 'limit', 'having', 'union', 'join', 'on', 'window', 'except', 'intersect', 'left', 'right', 'inner', 'full', 'cross'].includes(x.value)) { j = tokens.length; break; }
      }
      at = j < tokens.length && tokens[j].value === ',' ? take(j + 1) : null;
    }
  }
  return out;
}

// create [or replace] [recursive] view | materialized view | foreign table
// [if not exists] name [(columns)] [with (options)] as query. A replaced
// view keeps its grants and takes the new statement's options.
function createRelation(state, c, at, kind, replace) {
  c.words('if', 'not', 'exists');
  const n = c.name();
  if (!n) fail(`create ${kind} whose name cannot be read`);
  const { schema, name } = resolve(state, n);
  const id = `${schema}.${name}`;
  if (c.peek()?.type === 'punct' && c.peek().value === '(') c.group();
  let invoker = false;
  if (kind !== 'foreign table' && c.words('with')) {
    const opts = c.group();
    if (!opts) fail(`create ${kind} ${id}: with options that cannot be read`);
    invoker = optionOn(opts, 'security_invoker');
  }
  const query = kind === 'foreign table' ? [] : c.rest();
  const reads = readsOf(state, query);
  const old = state.relations.get(id);
  if (old && !replace) return;
  if (old) { Object.assign(old, { invoker, reads, query, at }); return; }
  const r = {
    kind, schema, name, created: at, at, invoker, reads, query,
    grants: new Map(API_ROLES.concat('public').map((x) => [x, new Map()])),
    columnGrants: new Map(API_ROLES.concat('public').map((x) => [x, new Map()])),
  };
  for (const key of [schema, '*']) {
    for (const [role, privs] of state.defaults.get(key) ?? []) for (const p of privs) r.grants.get(role)?.set(p, at);
  }
  state.relations.set(id, r);
}

// alter [materialized] view [if exists] name set | reset (security_invoker
// ...) | rename to | set schema | owner to.
function alterRelation(state, c, at) {
  c.words('if', 'exists');
  const n = c.name();
  if (!n) fail('alter view whose name cannot be read');
  const r = findRelation(state, n);
  if (c.words('rename', 'to')) {
    const to = c.ident();
    if (!to) fail('alter view rename whose new name cannot be read');
    if (r) { state.relations.delete(`${r.schema}.${r.name}`); r.name = to; state.relations.set(`${r.schema}.${r.name}`, r); }
    return;
  }
  if (c.words('set', 'schema')) {
    const to = c.ident();
    if (!to) fail('alter view set schema whose schema cannot be read');
    if (r) { state.relations.delete(`${r.schema}.${r.name}`); r.schema = to; state.relations.set(`${r.schema}.${r.name}`, r); }
    return;
  }
  const set = c.words('set');
  if (set || c.words('reset')) {
    const opts = c.group();
    if (!opts) return;
    if (!commaSplit(opts).some((x) => x[0]?.value === 'security_invoker')) return;
    if (!r) { state.notes.push(`${at.file}:${at.line}: alter view on ${n.schema ? `${n.schema}.` : ''}${n.name}, which no earlier migration creates`); return; }
    r.invoker = set ? optionOn(opts, 'security_invoker') : false;
    r.at = at;
  }
}

function dropRelation(state, c) {
  c.words('if', 'exists');
  for (const item of commaSplit(c.rest())) {
    const n = new Cursor(item).name();
    if (!n) fail('drop view whose name cannot be read');
    const r = findRelation(state, n);
    if (r) state.relations.delete(`${r.schema}.${r.name}`);
  }
}

// ---- Functions ----

function findFunction(state, n) {
  if (n.schema) return state.functions.get(`${n.schema}.${n.name}`) ?? null;
  for (const s of state.searchPath) { const f = state.functions.get(`${s}.${n.name}`); if (f) return f; }
  return null;
}

function setExecute(f, roleList, at, grant) {
  for (const r of roleList) (grant ? f.execute.set(r, at) : f.execute.delete(r));
  if (grant && roleList.some((r) => r === 'public' || API_ROLES.includes(r))) f.maybeClosed = null;
}

// The options of a function as written, in any order around its body:
// security definer | invoker, set search_path, language, returns trigger,
// and the body (as '...' or $$...$$, or begin atomic ... end).
function functionOptions(tokens) {
  const o = {};
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    const next = tokens[k + 1];
    if (t.type !== 'word') continue;
    if (t.value === 'security' && next?.type === 'word' && ['definer', 'invoker'].includes(next.value)) o.definer = next.value === 'definer';
    else if (t.value === 'set' && next?.value === 'search_path') o.searchPath = true;
    else if (t.value === 'language' && next) o.language = String(next.value).toLowerCase();
    else if (t.value === 'returns' && next?.value === 'trigger') o.trigger = true;
    else if (t.value === 'returns' && next && o.returns === undefined) o.returns = next.value;
    else if (t.value === 'as' && next && ['string', 'dollar'].includes(next.type) && o.body === undefined) o.body = next.value;
    else if (t.value === 'begin' && next?.value === 'atomic' && o.body === undefined) o.body = render(tokens.slice(k));
  }
  return o;
}

// The argument types of a function, as its identity has them: out
// arguments, names and defaults left out.
// Postgres's other names for the same types.
const TYPE_ALIASES = {
  int: 'integer', int4: 'integer', int8: 'bigint', int2: 'smallint', bool: 'boolean', float8: 'double precision', float4: 'real',
  varchar: 'character varying', timestamptz: 'timestamp with time zone', timestamp: 'timestamp without time zone', timetz: 'time with time zone', decimal: 'numeric', char: 'character',
};
const TYPE_STARTS = new Set(['double', 'character', 'char', 'varchar', 'timestamp', 'time', 'bit', 'interval', 'national', 'setof']);
function signature(args) {
  const types = [];
  for (let item of commaSplit(args)) {
    const mode = item[0]?.type === 'word' && ['in', 'out', 'inout', 'variadic'].includes(item[0].value) ? item[0].value : 'in';
    if (mode !== 'in') item = item.slice(1);
    if (mode === 'out') continue;
    const cut = item.findIndex((t) => (t.type === 'word' && t.value === 'default') || (t.type === 'op' && t.value === '='));
    if (cut >= 0) item = item.slice(0, cut);
    if (item.length > 1 && ['word', 'ident'].includes(item[0].type) && ['word', 'ident'].includes(item[1].type) && !TYPE_STARTS.has(item[0].value)) item = item.slice(1);
    types.push(TYPE_ALIASES[render(item)] ?? render(item));
  }
  return types.join(',');
}

// The names a function gives its arguments, in order; null for one with none.
const argNames = (args) => commaSplit(args).map((item) => {
  const at = item[0]?.type === 'word' && ['in', 'out', 'inout', 'variadic'].includes(item[0].value) ? 1 : 0;
  return ['word', 'ident'].includes(item[at]?.type) && ['word', 'ident'].includes(item[at + 1]?.type) && !TYPE_STARTS.has(item[at].value) ? item[at].value : null;
});

// create [or replace] function name(args) ... A replaced function keeps its
// grants and takes the new statement's options [S111]. Overloads (a second
// function of the name with other argument types) are not told apart: the
// name is a gap, and the checks leave it.
function createFunction(state, c, at, replace) {
  const n = c.name();
  if (!n) fail('create function whose name cannot be read');
  const args = c.group();
  if (args === null) fail(`create function ${n.name}: arguments that cannot be read`);
  const { schema, name } = resolve(state, n);
  const id = `${schema}.${name}`;
  const sig = signature(args);
  const o = functionOptions(c.rest());
  const fields = { definer: o.definer ?? false, searchPath: o.searchPath ?? false, language: o.language ?? null, trigger: o.trigger ?? false, returns: o.returns ?? null, args: argNames(args), body: o.body ?? null, at };
  const old = state.functions.get(id);
  if (old && old.sig !== sig) {
    if (!old.overloaded) state.gaps.push(`${at.file}:${at.line}: ${id}(${sig}) overloads ${id}(${old.sig}); overloads are not told apart, so who may call ${id} and what it does are not judged`);
    old.overloaded = true;
    return;
  }
  if (old && replace) { Object.assign(old, fields); return; }
  const f = { schema, name, sig, created: at, ...fields, execute: new Map() };
  for (const r of [...API_ROLES, 'public']) {
    if (state.fnDefaults.get('*')?.get(r) || state.fnDefaults.get(schema)?.get(r)) f.execute.set(r, at);
  }
  state.functions.set(id, f);
}

// alter function name[(args)] security definer | invoker, set search_path,
// reset search_path | all, rename to, set schema, owner to.
function alterFunction(state, c, at) {
  const n = c.name();
  if (!n) fail('alter function whose name cannot be read');
  if (c.peek()?.type === 'punct' && c.peek().value === '(') c.group();
  const f = findFunction(state, n);
  if (c.words('rename', 'to')) {
    const to = c.ident();
    if (f && to) { state.functions.delete(`${f.schema}.${f.name}`); f.name = to; state.functions.set(`${f.schema}.${f.name}`, f); }
    return;
  }
  if (c.words('set', 'schema')) {
    const to = c.ident();
    if (f && to) { state.functions.delete(`${f.schema}.${f.name}`); f.schema = to; state.functions.set(`${f.schema}.${f.name}`, f); }
    return;
  }
  const rest = c.rest();
  if (!f) { state.notes.push(`${at.file}:${at.line}: alter function ${n.schema ? `${n.schema}.` : ''}${n.name}, which no earlier migration creates`); return; }
  const o = functionOptions(rest);
  if (o.definer !== undefined) { f.definer = o.definer; f.at = at; }
  if (o.searchPath) f.searchPath = true;
  const words = rest.map((t) => t.value).join(' ');
  if (/\breset (?:search_path|all)\b/.test(words)) f.searchPath = false;
}

function dropFunction(state, c) {
  c.words('if', 'exists');
  for (const item of commaSplit(c.rest())) {
    const n = new Cursor(item).name();
    if (!n) fail('drop function whose name cannot be read');
    const f = findFunction(state, n);
    if (f) state.functions.delete(`${f.schema}.${f.name}`);
  }
}

// ---- Triggers ----

// create [or replace] [constraint] trigger name before | after | instead of
// event [or event ...] on table ...: kept on the table, with its timing and
// events (update of columns too).
function createTrigger(state, c, at) {
  const name = c.ident();
  if (name === null) fail('create trigger whose name cannot be read');
  let timing = null;
  if (c.words('before')) timing = 'before';
  else if (c.words('after')) timing = 'after';
  else if (c.words('instead', 'of')) timing = 'instead of';
  else fail(`create trigger ${name}: timing that cannot be read`);
  const events = [];
  for (;;) {
    const e = c.ident();
    if (!['insert', 'update', 'delete', 'truncate'].includes(e)) fail(`create trigger ${name}: an event that cannot be read`);
    const ev = { event: e, columns: null };
    if (e === 'update' && c.words('of')) { ev.columns = []; do ev.columns.push(c.ident()); while (c.punct(',')); }
    events.push(ev);
    if (!c.words('or')) break;
  }
  if (!c.words('on')) fail(`create trigger ${name}: no table`);
  const n = c.name();
  const t = n && find(state, n);
  if (!t) { state.notes.push(`${at.file}:${at.line}: trigger ${name} on a table no earlier migration creates`); return; }
  const rest = c.rest();
  const ex = rest.findIndex((x, k) => x.type === 'word' && x.value === 'execute' && ['function', 'procedure'].includes(rest[k + 1]?.value));
  const fn = ex >= 0 ? new Cursor(rest.slice(ex + 2)).name() : null;
  t.triggers = (t.triggers ?? []).filter((x) => x.name !== name);
  t.triggers.push({ name, timing, events, at, function: fn ? `${fn.schema ?? state.searchPath[0] ?? 'public'}.${fn.name}` : null });
}

function dropTrigger(state, c) {
  c.words('if', 'exists');
  const name = c.ident();
  if (name === null || !c.words('on')) fail('drop trigger that cannot be read');
  const n = c.name();
  const t = n && find(state, n);
  if (t?.triggers) t.triggers = t.triggers.filter((x) => x.name !== name);
}
