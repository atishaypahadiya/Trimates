// A live attempt's rollback (docs/decisions.md D1) keeps the database unchanged
// only when everything the statement reaches is transactional. Which tables
// are foreign, or have a sequence default, is known only from the migrations,
// so the caller passes foreign tables in and checks inserts' defaults itself.

import { statements } from './sql.js';

const READ = new Set(['sql', 'plpgsql']);
const HTTP_EXTENSION = new Set(['http', 'http_get', 'http_post', 'http_put', 'http_patch', 'http_delete', 'http_head']);
const SERVER = {
  pg_terminate_backend: 'pg_terminate_backend ends another backend',
  pg_cancel_backend: 'pg_cancel_backend cancels another backend\'s query',
  pg_reload_conf: 'pg_reload_conf reloads the server\'s configuration',
  pg_rotate_logfile: 'pg_rotate_logfile rotates the server\'s log',
};
const TRUE = new Set(['true', 't', 'on', 'yes', 'y', '1']);
// A statement inside a PL/pgSQL block can follow these, not only a semicolon.
const OPENS = new Set(['begin', 'atomic', 'then', 'else', 'loop']);

// lex() keeps an E'' string's backslash escapes undecoded, so its text is not
// what Postgres would run.
const literal = (t) => t && (t.type === 'dollar' || (t.type === 'string' && !t.escaped));
const name = (t) => t && (t.type === 'word' || t.type === 'ident') ? t.value.toLowerCase() : null;
const punct = (t, v) => t && t.type === 'punct' && t.value === v;

function callReason(fn, schema, args) {
  if (fn === 'nextval' || fn === 'setval') return `${fn} moves a sequence`;
  if (fn === 'dblink' || fn.startsWith('dblink_')) return `${fn} works over a dblink connection`;
  if (schema === 'net' && fn.startsWith('http_')) return `net.${fn} sends HTTP (pg_net)`;
  if ((schema === 'extensions' && fn.startsWith('http')) || HTTP_EXTENSION.has(fn)) return `${fn} sends HTTP`;
  if (fn === 'lo_import' || fn === 'lo_export') return `${fn} moves a large object to or from a server file`;
  if (fn === 'pg_file_write' || fn === 'pg_file_rename' || fn === 'pg_file_unlink') return `${fn} changes a server file`;
  if (/^pg_(try_)?advisory_lock(_shared)?$/.test(fn)) return `${fn} takes a session-level advisory lock`;
  if (Object.hasOwn(SERVER, fn)) return SERVER[fn];
  if (fn === 'set_config') {
    const local = args[2];
    const isTrue = local?.length === 1 && ((local[0].type === 'word' && local[0].value === 'true') || (local[0].type === 'string' && TRUE.has(local[0].value.toLowerCase())));
    if (!isTrue) return 'set_config without is_local true changes a session setting';
  }
  return null;
}

function argsAt(tokens, open) {
  const args = [[]];
  let depth = 0;
  for (let i = open + 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'punct' && (t.value === '(' || t.value === '[')) depth++;
    else if (t.type === 'punct' && (t.value === ')' || t.value === ']')) { if (depth === 0) break; depth--; }
    else if (depth === 0 && punct(t, ',')) { args.push([]); continue; }
    args.at(-1).push(t);
  }
  return args;
}

function startsStatement(tokens, i) {
  const p = tokens[i - 1];
  return !p || (p.type === 'word' && OPENS.has(p.value)) || (p.type === 'op' && p.value.endsWith('>>'));
}

function copyReason(tokens, i) {
  let depth = 0;
  for (let k = i + 1; k < tokens.length; k++) {
    const t = tokens[k];
    if (punct(t, '(')) depth++;
    else if (punct(t, ')')) depth--;
    else if (depth === 0 && t.type === 'word' && (t.value === 'to' || t.value === 'from')) {
      const next = tokens[k + 1];
      if (next?.type === 'word' && (next.value === 'stdin' || next.value === 'stdout')) return null;
      if (next?.type === 'word' && next.value === 'program') return `COPY ${t.value.toUpperCase()} PROGRAM runs a server program`;
      return `COPY ${t.value.toUpperCase()} a server file`;
    }
  }
  return null;
}

function qualified(tokens, k) {
  const first = name(tokens[k]);
  if (!first) return null;
  if (punct(tokens[k + 1], '.') && name(tokens[k + 2])) return { target: { schema: first, table: name(tokens[k + 2]) }, end: k + 3 };
  return { target: { schema: null, table: first }, end: k + 1 };
}

// TRUNCATE takes a list of tables, and postgres_fdw sends it to each foreign one.
function writeTargets(tokens, i) {
  const w = tokens[i].value;
  let k = i + 1;
  const skip = (...words) => { while (tokens[k]?.type === 'word' && words.includes(tokens[k].value)) k++; };
  if (w === 'insert' || w === 'merge') skip('into');
  else if (w === 'delete') skip('from');
  else if (w === 'truncate') skip('table');
  else if (w !== 'update') return [];
  const targets = [];
  for (;;) {
    skip('only');
    const q = qualified(tokens, k);
    if (!q) break;
    targets.push(q.target);
    k = q.end;
    if (w !== 'truncate') break;
    if (tokens[k]?.type === 'op' && tokens[k].value === '*') k++;
    if (!punct(tokens[k], ',')) break;
    k++;
  }
  return targets;
}

function isForeign(target, foreign) {
  for (const f of foreign) {
    const [s, t] = f.includes('.') ? f.toLowerCase().split('.') : [null, f.toLowerCase()];
    if (t === target.table && (!target.schema || !s || s === target.schema)) return true;
  }
  return false;
}

function executeReason(tokens, i, foreign) {
  const next = tokens[i + 1];
  if (next?.type === 'word' && (next.value === 'on' || next.value === 'function' || next.value === 'procedure')) return [];
  const after = tokens[i + 2];
  if (next?.type === 'string' && next.escaped) return ['EXECUTE of an E\'\' string with escapes, which cannot be read'];
  const single = literal(next)
    && (!after || (after.type === 'word' && ['into', 'using', 'loop'].includes(after.value)));
  if (!single) return ['EXECUTE of dynamic SQL, which cannot be read'];
  return rollbackUnsafe(next.value, 'sql', { foreignTables: foreign });
}

function doReasons(tokens, i, foreign) {
  let lang = 'plpgsql';
  let body = null;
  for (let k = i + 1; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type === 'word' && t.value === 'language') { lang = tokens[k + 1]?.value ?? ''; k++; }
    else if (body === null && literal(t)) body = t.value;
    else return ['a DO block that cannot be read'];
  }
  if (body === null) return ['a DO block that cannot be read'];
  return rollbackUnsafe(body, lang, { foreignTables: foreign });
}

// A U& identifier can spell any name in escapes, so its name is unknown.
const unicodeEscape = (tokens, i) => {
  const [u, amp, q] = [tokens[i], tokens[i + 1], tokens[i + 2]];
  return u.type === 'word' && u.value === 'u' && amp?.type === 'op' && amp.value === '&' && q?.type === 'ident'
    && amp.index === u.index + 1 && q.index === amp.index + 1;
};

// A name before ( that is a write's target with its column list, not a call.
const NOT_A_CALL = new Set(['into', 'table', 'references']);
const WRITES = new Set(['insert', 'update', 'delete', 'merge', 'truncate']);

// The column list after an insert's target, or null when it gives none.
// `default values` gives none of them, so every default is drawn.
function insertColumns(tokens, k) {
  if (name(tokens[k]) === 'as') k += 2;
  if (name(tokens[k]) === 'default') return [];
  if (!punct(tokens[k], '(') || ['select', 'with', 'values'].includes(name(tokens[k + 1]))) return null;
  const cols = [];
  for (k++; k < tokens.length && !punct(tokens[k], ')'); k++) if (!punct(tokens[k], ',')) cols.push(name(tokens[k]));
  return cols.every(Boolean) ? cols : null;
}

// Words before update or delete that make it no write: a row lock (for
// update, for no key update), ON CONFLICT's do update (read with its insert)
// and a foreign key's on delete.
const NOT_A_WRITE = new Set(['for', 'key', 'do', 'on']);

const FROM_ENDS = new Set(['where', 'group', 'having', 'order', 'limit', 'offset', 'fetch', 'window', 'union', 'intersect', 'except', 'returning', 'set', 'into', 'loop', 'then', 'for', 'select', 'values']);
const QUERY = new Set(['select', 'delete', 'update', 'insert', 'merge']);

// Every relation a statement's from lists name: each item of a comma list,
// each side of a join, in parentheses or not, and each table after a delete's
// or a merge's using. A from inside a call's parentheses with no query of its
// own (extract(year from t), substring(s from 2)) is no from list.
function fromReads(tokens) {
  const reads = [];
  const stack = [{ from: false, query: true }];
  let expect = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const top = stack.at(-1);
    if (punct(t, '(')) { stack.push({ from: expect, query: expect }); continue; }
    if (punct(t, ')')) { if (stack.length > 1) stack.pop(); expect = false; continue; }
    if (punct(t, ',')) { expect = top.from; continue; }
    const w = t.type === 'word' ? t.value : null;
    if (QUERY.has(w)) top.query = true;
    if ((w === 'from' && top.query && name(tokens[i - 1]) !== 'distinct') || w === 'join' || (w === 'using' && !punct(tokens[i + 1], '('))) {
      top.from = true;
      expect = true;
      continue;
    }
    if (FROM_ENDS.has(w)) { top.from = false; expect = false; continue; }
    if (!expect || w === 'only' || w === 'lateral') continue;
    expect = false;
    const q = qualified(tokens, i);
    if (!q) continue;
    if (!punct(tokens[q.end], '(')) reads.push(q.target);
    i = q.end - 1;
  }
  return reads;
}

// What a sql or plpgsql body names, read as rollbackUnsafe reads it: calls
// [{ schema, name }], reads and writes [{ schema, table }], each write with
// its kind and, for an insert, the columns it gives (null for unknown), the
// operators it uses, which may be functions too, and every name it holds,
// for the types it may cast to. An insert with ON CONFLICT ... DO UPDATE is
// also an update of its table. Names are lower-cased, so a caller matching
// them to the catalogue matches more, never less. EXECUTE of a literal and a
// DO block's body are read too; what can't be read is rollbackUnsafe's
// reason, not this function's.
export function touches(body, language = 'plpgsql') {
  const out = { calls: [], reads: [], writes: [], ops: [], names: [] };
  if (!READ.has(String(language ?? '').toLowerCase())) return out;
  let stmts;
  try { stmts = statements(String(body ?? '')); } catch { return out; }
  const nested = (text, lang = 'plpgsql') => {
    const t = touches(text, lang);
    for (const k of Object.keys(out)) out[k].push(...t[k]);
  };
  for (const { tokens } of stmts) {
    out.reads.push(...fromReads(tokens));
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const fn = name(t);
      if (fn && !out.names.includes(fn)) out.names.push(fn);
      if (fn && punct(tokens[i + 1], '(')) {
        const qualifiedCall = punct(tokens[i - 1], '.');
        const before = name(tokens[qualifiedCall ? i - 3 : i - 1]);
        if (!NOT_A_CALL.has(before)) out.calls.push({ schema: qualifiedCall ? name(tokens[i - 2]) : null, name: fn });
      }
      if (t.type === 'op' && t.value !== '::') out.ops.push(t.value);
      if (t.type !== 'word') continue;
      if (t.value === 'execute' && literal(tokens[i + 1])) nested(tokens[i + 1].value, 'sql');
      if (t.value === 'do' && literal(tokens[i + 1])) nested(tokens[i + 1].value);
      if (!WRITES.has(t.value) || ((t.value === 'update' || t.value === 'delete') && NOT_A_WRITE.has(name(tokens[i - 1])))) continue;
      const upsert = t.value === 'insert' && tokens.some((x, k) => k > i && name(x) === 'do' && name(tokens[k + 1]) === 'update');
      for (const target of writeTargets(tokens, i)) {
        let columns = null;
        if (t.value === 'insert') {
          let k = i + 1;
          while (name(tokens[k]) === 'into') k++;
          const q = qualified(tokens, k);
          if (q) columns = insertColumns(tokens, q.end);
        }
        out.writes.push({ ...target, kind: t.value, columns });
        if (upsert) out.writes.push({ ...target, kind: 'update', columns: null });
      }
    }
  }
  return out;
}

// foreignTables: the project's foreign tables, schema-qualified or not.
export function rollbackUnsafe(body, language = 'plpgsql', { foreignTables = [] } = {}) {
  const lang = String(language ?? '').toLowerCase();
  if (!READ.has(lang)) return [`a body in ${lang || 'an unknown language'}, which is not read`];
  let stmts;
  try { stmts = statements(String(body ?? '')); } catch { return ['a body that cannot be lexed']; }
  const reasons = new Set();
  for (const { tokens } of stmts) {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const fn = name(t);
      if (fn && punct(tokens[i + 1], '(')) {
        const schema = punct(tokens[i - 1], '.') ? name(tokens[i - 2]) : null;
        const r = callReason(fn, schema, argsAt(tokens, i + 1));
        if (r) reasons.add(r);
      }
      if (t.type !== 'word') continue;
      if (unicodeEscape(tokens, i)) reasons.add('a U& name, which cannot be read');
      if (t.value === 'execute') for (const r of executeReason(tokens, i, foreignTables)) reasons.add(r);
      // Not only at a statement's start, since a write can sit in a WITH.
      if (writeTargets(tokens, i).some((target) => isForeign(target, foreignTables))) reasons.add(`${t.value.toUpperCase()} of a foreign table, which the remote side keeps`);
      if (!startsStatement(tokens, i)) continue;
      if (t.value === 'copy') { const r = copyReason(tokens, i); if (r) reasons.add(r); }
      // MERGE's "then do nothing" is no DO block.
      if (t.value === 'do' && name(tokens[i + 1]) !== 'nothing') for (const r of doReasons(tokens, i, foreignTables)) reasons.add(r);
      if (t.value === 'set') {
        const next = tokens[i + 1];
        if (!(next?.type === 'word' && ['local', 'transaction', 'constraints'].includes(next.value))) reasons.add('SET without LOCAL changes a session setting');
      }
    }
  }
  return [...reasons];
}
