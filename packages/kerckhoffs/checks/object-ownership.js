// object-ownership (AUZ-01): a signed-in route that loads, changes or
// deletes a record by an id from the request, and never compares it with
// the caller. Any user who changes the id reaches anyone's record.
//
// Read per route (lib/routes.js), on routes that authenticate the caller
// (who is known, so could be compared) and are not admin routes:
//   - an id from the request: req.params.x, req.body.xId, req.query.id, or
//     a name taken from them (const { id } = req.params, const id = ...);
//   - a data access that uses it: a call (db.query, .from, .eq, findById,
//     findUnique, findOne, update, delete, ...) whose arguments name it;
//   - no reference to the caller's id anywhere in the handler (req.user.id,
//     session.user.id, user.id, claims.sub, a userId taken from them, or
//     auth.uid() in the SQL), which is what a scoped query or an owner
//     comparison needs.
// A table the migrations create without an owner-like column (user_id,
// owner_id, author_id, account_id, created_by, ...) holds shared rows,
// such as products, and is not judged. The migrations are the route's own
// project's (the directory with its package.json) and those in the
// directories above it; a sibling project's never count.
//
// The commonest shape only: ownership checked in a helper, in middleware
// that loads the record, or by row-level security is not seen, and a
// handler that names the caller for another purpose passes. lib/routes.js
// says which routes are not read.

import { notReadFindings } from '../lib/route-frameworks.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { projectOf } from '../lib/refs.js';
import { jsFiles, readJs, routesIn, middlewareOf, authenticatedAt, guardAt } from '../lib/routes.js';
import { closing, isName, isPunct, flat, dottedFrom } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'object-ownership';
const ADMIN = /admin|staff|role/i;
const ACCESS = /^(?:query|execute|exec|run|all|one|oneOrNone|many|from|eq|match|findById|findByPk|findUnique|findFirst|findOne|findMany|get|getOne|update|updateOne|deleteOne|delete|destroy|remove|select|where|doc)$/;
const OWNER = /^(?:user_?id|owner_?id|owner|author_?id|author|account_?id|created_?by|customer_?id|member_?id|profile_?id|uid)$/i;
// Conversions that keep a value what it was: String(req.body.id).
const CONVERT = ['String', 'Number', 'parseInt', 'BigInt', 'decodeURIComponent'];
const CALLER_ID = /^(?:id|sub|uid|userId|user_id)$/;
const CALLER_ROOT = /^(?:user|session|currentUser|caller|viewer|me|claims|auth|account|principal|token)$/;

// The SQL files under root, each with the tables it creates and their
// columns: [{ dir, tables: Map(name -> columns) }], dir being the file's
// directory.
function sqlFilesOf(root, gaps) {
  const out = [];
  for (const file of walk(root, (n) => n.endsWith('.sql'))) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    const tables = new Map();
    for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?([A-Za-z_][\w$]*)"?\.)?"?([A-Za-z_][\w$]*)"?\s*\(([\s\S]*?)\);/gi)) {
      const cols = m[3].split(/,(?![^(]*\))/).map((c) => c.trim().match(/^"?([A-Za-z_][\w$]*)"?/)?.[1]).filter(Boolean);
      tables.set(m[2].toLowerCase(), cols);
    }
    out.push({ file, tables });
  });
  return out;
}

// The tables a project sees: those created by SQL in the project itself
// and in the directories above it (a monorepo's shared migrations), never
// a sibling project's. project is projectOf's directory ('.' at the root),
// or null for a file in no project.
function tablesFor(root, sql, project, cache) {
  const key = project ?? '\0';
  if (cache.has(key)) return cache.get(key);
  const out = new Map();
  for (const s of sql) {
    const own = projectOf(root, s.file);
    const visible = own === project || own === null || own === '.' || (project !== null && project.startsWith(`${own}/`));
    if (!visible) continue;
    for (const [t, cols] of s.tables) out.set(t, cols);
  }
  cache.set(key, out);
  return out;
}

// Names in the handler that hold an id from the request, and where each
// was read.
function requestIds(tokens, from, to, req) {
  const ids = new Map();
  for (let i = from; i <= to; i++) {
    const [chain, end] = dottedFrom(tokens, i);
    if (!chain || chain[0] !== req || isPunct(tokens[i - 1], '.')) continue;
    const src = chain[1];
    if (!['params', 'body', 'query'].includes(src)) { i = end; continue; }
    const field = chain[2];
    const isId = (f) => f && (/^id$/i.test(f) || /Id$/.test(f) || /_id$/.test(f));
    if (field && isId(field)) {
      // const x = req.params.id; const x = String(req.body.xId) (a
      // conversion is still the request's id); or used directly.
      const conv = isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], CONVERT) && isPunct(tokens[closing(tokens, i - 1) + 1], ';') ? 2 : 0;
      const bound = isPunct(tokens[i - 1 - conv], '=') && tokens[i - 2 - conv]?.type === 'name' && isName(tokens[i - 3 - conv], ['const', 'let', 'var']) ? tokens[i - 2 - conv].value : null;
      const at = bound ? tokens[i - 3 - conv] : tokens[i];
      ids.set(bound ?? `${req}.${src}.${field}`, { line: at.line, column: bound ? at.column : undefined, field, direct: !bound });
    } else if (!field && isPunct(tokens[i - 1], '=') && isPunct(tokens[i - 2], '}')) {
      // const { id, orderId } = req.params;
      let k = i - 2;
      let depth = 0;
      for (; k >= from; k--) { if (isPunct(tokens[k], '}')) depth++; else if (isPunct(tokens[k], '{') && --depth === 0) break; }
      const decl = isName(tokens[k - 1], ['const', 'let', 'var']) ? tokens[k - 1] : null;
      for (let q = k + 1; q < i - 2; q++) if (tokens[q].type === 'name' && isId(tokens[q].value) && !isPunct(tokens[q + 1], ':')) ids.set(tokens[q].value, { line: decl?.line ?? tokens[q].line, ...(decl ? { column: decl.column } : {}), field: tokens[q].value, direct: false });
    }
    i = end;
  }
  return ids;
}

// Whether the handler names the caller's id: req.user.id, session.user.id,
// user.sub, a userId, or auth.uid() in a string.
function namesCaller(tokens, from, to, req) {
  const all = flat(tokens, from, to);
  for (let i = 0; i < all.length; i++) {
    const t = all[i];
    if ((t.type === 'str' || t.type === 'tpl') && /auth\.uid\(\)/.test(t.value)) return true;
    if (t.type !== 'name' || isPunct(all[i - 1], '.')) continue;
    if (/^(?:userId|ownerId|callerId|uid|currentUserId|sessionUserId)$/.test(t.value)) return true;
    const [chain] = dottedFrom(all, i);
    if (!chain) continue;
    const rest = chain[0] === req ? chain.slice(1) : chain;
    if (rest.length >= 2 && CALLER_ROOT.test(rest[0]) && rest.slice(1).some((p) => CALLER_ID.test(p))) return true;
  }
  return false;
}

// The table a data access names: a SQL string's from, update, into or
// delete from, or .from('name') / collection('name').
function tableIn(tokens, a, b) {
  for (const t of flat(tokens, a, b)) {
    if (t.type === 'str' || t.type === 'tpl') {
      const m = t.value.match(/\b(?:from|update|into)\s+"?(?:[A-Za-z_][\w$]*"?\.)?"?([A-Za-z_][\w$]*)/i);
      if (m) return m[1].toLowerCase();
    }
  }
  for (let i = a; i <= b; i++) if (isName(tokens[i], ['from', 'collection', 'table']) && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'str') return tokens[i + 2].value.toLowerCase();
  return null;
}

// The first data access in the handler whose call names one of the ids:
// the statement's token range and the line of the call.
function accessUsing(tokens, from, to, ids) {
  for (let i = from; i <= to; i++) {
    if (tokens[i].type !== 'name' || !ACCESS.test(tokens[i].value) || !isPunct(tokens[i + 1], '(')) continue;
    if (!isPunct(tokens[i - 1], '.') && !['query', 'findById', 'findUnique', 'findOne'].includes(tokens[i].value)) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = flat(tokens, i + 2, close - 1);
    const named = [...ids.keys()].find((k) => {
      if (!k.includes('.')) return args.some((t) => isName(t, k));
      const [r, s, f] = k.split('.');
      return args.some((t, q) => isName(t, r) && isName(args[q + 2], s) && isName(args[q + 4], f));
    });
    if (!named) continue;
    // The whole statement, for the table: back to its start.
    let a = i;
    while (a > from && !isPunct(tokens[a - 1], ';') && !isPunct(tokens[a - 1], '{') && !isPunct(tokens[a - 1], '}')) a--;
    return { at: i, line: tokens[i].line, id: named, range: [a, close] };
  }
  return null;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const sql = sqlFilesOf(root, gaps);
  const seen = new Map();
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const tables = tablesFor(root, sql, projectOf(root, file), seen);
    const { routes, uses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler?.req) continue;
      const { from, to, req } = r.handler;
      if (middlewareOf(r, uses).some((m) => m.name && ADMIN.test(m.name))) continue;
      const g = guardAt(tokens, from, to);
      if (g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value))) continue;
      const ids = requestIds(tokens, from, to, req);
      if (!ids.size) continue;
      const access = accessUsing(tokens, from, to, ids);
      if (!access || !authenticatedAt(r, uses, tokens, access.at)) continue;
      judged++;
      const table = tableIn(tokens, access.range[0], access.range[1]);
      const cols = table ? tables.get(table) : null;
      if (cols && !cols.some((c) => OWNER.test(c))) continue;
      if (namesCaller(tokens, from, to, req)) continue;
      const read = ids.get(access.id);
      const locations = [{ file, line: access.line }];
      if (read.line !== access.line) locations.push({ file, line: read.line, ...(read.column ? { column: read.column } : {}) });
      const what = table ? `the ${table} row` : 'the record';
      const verb = { GET: 'reads', DELETE: 'deletes' }[r.method] ?? 'changes';
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${r.method} ${r.path} ${verb} ${what} whose id the request names (${read.field}, ${file}:${read.line}) and never compares it with the signed-in caller (${file}:${access.line}): any user who changes the id reaches another user's ${table ?? 'record'}. Scope the query to the caller (where id = $1 and ${cols?.find((c) => OWNER.test(c)) ?? 'owner_id'} = $2, with the caller's id from the session) and answer 404 when nothing matches.`,
        floor: 'security',
        detection: ['static'],
        rules: ['AUZ-01'],
        where: { endpoints: [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }], locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-639', 'CWE-566'],
          asvs: ['v5.0.0-8.2.2'],
          top10: ['A01:2025'],
          fix: {
            kind: 'guided',
            locations,
            note: `Add the owner to the query, compared with the caller's id from the session (never from the request), and return 404 when no row matches; or load the row and compare its owner with the caller before answering. Row-level security${table ? ` on ${table}` : ''} does the same in the database if the query runs as the caller.`,
          },
        }, file),
      }));
    }
  });
  findings.push(...notReadFindings(root, CHECK, { rule: 'AUZ-01', strength: 'MUST', cwe: ['CWE-639', 'CWE-566'], asvs: ['v5.0.0-8.2.2'], top10: ['A01:2025'] }, 'whether its routes reach records by an id from the request without checking the owner'));
  return { findings, run: { judged, notes }, incomplete: gaps };
}
