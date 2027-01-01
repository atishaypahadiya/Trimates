// rls-cost (HST-01, HST-02, HST-03; fixture L15): row-level security
// policies that cost the database work for every row a query reads. Static:
// reads the SQL files in scope (migrations, schema dumps), runs nothing.
//
// PostgreSQL adds a policy's USING expression to every query on its table,
// so what the expression costs, every read of the table pays.
//
// Reported, each as a warning, per policy:
//   - HST-01: auth.uid(), auth.jwt(), auth.role() or auth.email() called in
//     the expression itself, in USING or WITH CHECK. Written bare, the call
//     runs for each row; inside a scalar subquery, (select auth.uid()), the
//     planner runs it once for the statement. A call inside another subquery
//     is not reported: that subquery is already computed once. Nor is a policy
//     for INSERT alone, which reads no rows. Where an index leads to the
//     caller's rows first, the calls are few, and it is by hand (narrows).
//   - HST-02: a column of the table that USING compares (=, <, >, IN,
//     = ANY) with no index starting with it. Not reported: an expression
//     with OR at its top level (one index does not serve it), a boolean
//     column, a table named under smallTables, and a table whose columns
//     the SQL files do not declare.
//   - HST-03: a subquery in USING that names a column of the policy's own
//     table, so it runs again for each row (exists (select 1 from members m
//     where m.team_id = docs.team_id ...)). The form that compares the row's
//     column with a set computed once is not reported (team_id in (select
//     team_id from members where user_id = (select auth.uid()))).
// A policy that ALTER POLICY replaced is judged as replaced, and a dropped
// one is not judged.
//
// Fixes: HST-01 and HST-02 are auto when the migrations are numbered files,
// as a new migration after the last (ALTER POLICY with the calls wrapped;
// CREATE INDEX); guided otherwise. HST-03 is guided: the rewrite depends on
// what the subquery means.

import { readSchema, leads } from '../lib/schema.js';
import { finding, fingerprint } from '../core/finding.js';

export const CHECK = 'rls-cost';
const STRENGTH = { 'HST-01': 'MUST', 'HST-02': 'SHOULD', 'HST-03': 'SHOULD' };
export const AUTH_FUNCTIONS = ['uid', 'jwt', 'role', 'email'];
const CALL = new RegExp(String.raw`\bauth\s*\.\s*(${AUTH_FUNCTIONS.join('|')})\s*\(`, 'g');
const COMPARE = String.raw`(?:=|<>|!=|<=|>=|<|>|\bin\b|\bbetween\b)`;
const SQL_WORDS = new Set(['select', 'from', 'where', 'and', 'or', 'not', 'in', 'exists', 'any', 'all', 'as', 'on', 'join', 'inner', 'left', 'right', 'is', 'null', 'true', 'false', 'limit', 'order', 'by', 'group', 'having', 'case', 'when', 'then', 'else', 'end', 'distinct', 'between', 'like', 'ilike', 'auth', 'uid', 'jwt', 'role', 'email', 'public']);

// The parenthesised groups of an expression: { open, close, select } with
// select true when the group's first word is SELECT.
function groups(text) {
  const out = [];
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') stack.push(i);
    else if (text[i] === ')' && stack.length) { const open = stack.pop(); out.push({ open, close: i, select: /^\s*select\b/i.test(text.slice(open + 1, i)) }); }
  }
  return out;
}
const closingOf = (text, open) => { let depth = 0; for (let i = open; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')' && --depth === 0) return i; } return -1; };
// The expression with every subquery's contents blanked, offsets kept.
function topLevel(text, subs) {
  let out = text;
  for (const g of subs) out = out.slice(0, g.open + 1) + ' '.repeat(g.close - g.open - 1) + out.slice(g.close);
  return out;
}

export function run(root, { smallTables = [] } = {}) {
  const gaps = [];
  const schema = readSchema(root, gaps);
  const small = new Set(smallTables.map((t) => t.toLowerCase()));
  const stats = { sqlFiles: schema.sqlFiles.length, tables: schema.sql.size, policies: 0, skipped: { smallTable: 0, unknownColumns: 0, topLevelOr: 0, indexed: 0, insertOnly: 0 } };
  const found = [];
  const migrationNumbers = new Map();

  for (const key of [...schema.sql.keys()].sort()) {
    const t = schema.sql.get(key);
    for (const p of t.policies) {
      stats.policies++;
      bareCalls(t, p);
      if (p.using) { unindexed(t, p); correlated(t, p); }
    }
  }

  function bareCalls(t, p) {
    const hits = [];
    for (const [part, clause] of [['using', p.using], ['check', p.check]]) {
      if (!clause) continue;
      const low = clause.text.toLowerCase();
      const subs = groups(low).filter((g) => g.select);
      for (const m of low.matchAll(CALL)) {
        if (subs.some((g) => g.open < m.index && m.index < g.close)) continue;
        const end = closingOf(low, m.index + m[0].length - 1);
        if (end < 0) continue;
        hits.push({ part, clause, start: m.index, end: end + 1, fn: `auth.${m[1]}()` });
      }
    }
    if (!hits.length) return;
    if (p.command === 'insert') { stats.skipped.insertOnly++; return; }
    const first = hits[0];
    const names = [...new Set(hits.map((h) => h.fn))];
    const rewritten = (clause, part) => {
      let out = clause.raw;
      for (const h of hits.filter((x) => x.part === part).sort((a, b) => b.start - a.start)) out = `${out.slice(0, h.start)}(select ${out.slice(h.start, h.end)})${out.slice(h.end)}`;
      return out.trim();
    };
    const parts = [...new Set(hits.map((h) => h.part))];
    const sqlText = `alter policy ${quote(p.name)} on ${t.name}${parts.includes('using') ? ` using (${rewritten(p.using, 'using')})` : ''}${parts.includes('check') ? ` with check (${rewritten(p.check, 'check')})` : ''};\n`;
    found.push({
      rule: 'HST-01', issue: 'per-row-call', table: t, policy: p, doubt: fewCalls(t, p, hits),
      location: { file: first.clause.file, ...first.clause.at(first.start) },
      message: `The policy ${p.name} on ${t.name} calls ${names.join(' and ')} in its ${parts.map((x) => (x === 'using' ? 'USING' : 'WITH CHECK')).join(' and ')} expression itself, so PostgreSQL runs the call for each row the query reads. Wrapped in a scalar subquery, (select ${first.fn}), it runs once for the statement (HST-01).`,
      fix: migration(t, `${t.name}_${slug(p.name)}_initplan`, sqlText, { file: first.clause.file, ...first.clause.at(first.start) }, `Wrap each call: ${names.map((n) => `(select ${n})`).join(', ')}.`, 'The policy keeps its meaning: the calls return the same value for every row of one statement.'),
    });
  }

  // The indexed column that a policy holds to one value before it asks anything
  // else, or null: with an OR anywhere, no index leads to the rows.
  function narrows(t, clause) {
    const low = clause.text.toLowerCase();
    const top = topLevel(low, groups(low).filter((g) => g.select));
    if (/\b(?:or|not|case)\b/.test(top)) return null;
    for (const col of t.columns.keys()) {
      const name = String.raw`(?<![\w.])(?:(?:public\.)?${t.name}\.)?"?${col}"?(?!\w)`;
      if (leads(t, [col]) && new RegExp(String.raw`${name}\s*=(?!\s*any\b)|(?<![<>!])=\s*${name}(?!\s*\()`).test(top)) return col;
    }
    return null;
  }

  // Whether a call only stands beside an = , and is not handed to a function,
  // which may read a table each time.
  function plain(clause, h) {
    const low = clause.text.toLowerCase();
    const around = groups(low).filter((g) => g.open < h.start && h.start < g.close);
    return !around.some((g) => /[\w"]\s*$/.test(low.slice(0, g.open)) && !/\b(?:and|using)\s*$/.test(low.slice(0, g.open)));
  }

  // Why the calls of a policy are few, or null.
  function fewCalls(t, p, hits) {
    const using = hits.filter((h) => h.part === 'using');
    if (!using.length) return p.using ? 'the call is only in WITH CHECK, which is asked once for each row written and not for each row read' : null;
    const col = narrows(t, p.using);
    if (!col || !using.every((h) => plain(p.using, h))) return null;
    // PostgreSQL joins the policies that let the same caller read by OR, and one
    // that no index answers makes it read every row and ask them all.
    const together = t.policies.filter((o) => o !== p && o.using && !o.restrictive && (p.command === 'all' || o.command === 'all' || o.command === p.command) && o.command !== 'insert' && !o.roles.every((r) => r === 'service_role') && (o.roles.includes('public') || p.roles.includes('public') || o.roles.some((r) => p.roles.includes(r))));
    if (together.some((o) => !narrows(t, o.using))) return null;
    return `an index on ${t.name} starts with ${col}, which leads to the caller's own rows, so the call runs for few`;
  }

  function unindexed(t, p) {
    if (small.has(t.name)) { stats.skipped.smallTable++; return; }
    if (!t.columns.size) { stats.skipped.unknownColumns++; return; }
    const low = p.using.text.toLowerCase();
    const top = topLevel(low, groups(low).filter((g) => g.select));
    if (/\bor\b/.test(top)) { stats.skipped.topLevelOr++; return; }
    const prefix = String.raw`(?:(?:public\.)?${t.name}\.)?`;
    for (const [col, c] of t.columns) {
      if (c.low) continue;
      const at = top.search(new RegExp(String.raw`(?:${prefix}"?\b${col}\b"?\s*(?:::\s*\w+\s*)?${COMPARE})|(?:${COMPARE}\s*${prefix}"?\b${col}\b"?(?!\s*\())`));
      if (at < 0) continue;
      if (leads(t, [col])) { stats.skipped.indexed++; continue; }
      const where = top.indexOf(col, at);
      const declared = t.indexes.length ? `indexes start with ${[...new Set(t.indexes.map((i) => i.cols[0].replace(/^expr:/, '')))].join(', ')}` : 'it declares no index';
      const name = `${t.name}_${col}_idx`;
      found.push({
        rule: 'HST-02', issue: `no-index:${col}`, table: t, policy: p, index: [col], doubt: byKey(t, p, col),
        location: { file: p.using.file, ...p.using.at(where) },
        message: `The policy ${p.name} on ${t.name} filters every read of the table on ${col}, and no index on ${t.name} starts with ${col} (${declared}): each query reads every row to apply the policy (HST-02). Static analysis sees no table sizes: a table that stays small can be named under smallTables in erlang.config.json.`,
        fix: migration(t, name, `create index if not exists ${name} on ${t.name} (${col});\n`, { file: t.file, line: t.line }, `Add a migration: create index ${name} on ${t.name} (${col});`, 'On a large table in production, use CREATE INDEX CONCURRENTLY, outside a transaction, so writes are not blocked while the index builds.'),
      });
    }
  }

  // What removes or changes one row names it by its key, and PostgreSQL finds it
  // there before it asks the policy.
  function byKey(t, p, col) {
    const key = ['update', 'delete'].includes(p.command) && t.indexes.find((ix) => ix.unique && ix.cols.length > 1 && ix.cols.includes(col));
    return key ? `the policy is for ${p.command.toUpperCase()} alone, and one that names a row by its key (${key.cols.join(', ')}) finds it by that index` : null;
  }

  function correlated(t, p) {
    const low = p.using.text.toLowerCase();
    const subs = groups(low).filter((g) => g.select);
    const outer = subs.filter((g) => !subs.some((o) => o.open < g.open && g.close < o.close));
    for (const g of outer) {
      const body = low.slice(g.open + 1, g.close);
      const from = [...body.matchAll(/\b(?:from|join)\s+(?:"?\w+"?\.)?"?(\w+)"?(?:\s+(?:as\s+)?(?!where\b|on\b|join\b|inner\b|left\b|right\b|group\b|order\b|limit\b)(\w+))?/g)];
      const inner = from.map((m) => m[1]);
      if (inner.includes(t.name)) continue;
      let ref = body.match(new RegExp(String.raw`(?:\bpublic\.)?\b${t.name}\.(\w+)`));
      let col = ref?.[1] ?? null;
      let at = ref ? ref.index : -1;
      if (!ref && t.columns.size && inner.length && inner.every((n) => schema.sql.get(n)?.columns.size)) {
        const innerCols = new Set(inner.flatMap((n) => [...schema.sql.get(n).columns.keys()]));
        for (const m of body.matchAll(/(?<![.\w"])"?([a-z_]\w*)"?(?!\s*\(|\w|\.)/g)) {
          if (SQL_WORDS.has(m[1]) || inner.includes(m[1]) || from.some((f) => f[2] === m[1])) continue;
          if (t.columns.has(m[1]) && !innerCols.has(m[1])) { col = m[1]; at = m.index; break; }
        }
      }
      if (col === null) continue;
      const loc = { file: p.using.file, ...p.using.at(g.open + 1 + at) };
      found.push({
        rule: 'HST-03', issue: 'per-row-join', table: t, policy: p,
        location: loc,
        message: `The policy ${p.name} on ${t.name} has a subquery on ${inner.join(', ') || 'another table'} that names ${t.name}.${col}, so PostgreSQL runs the subquery again for each row of ${t.name} the query reads (HST-03).`,
        fix: { kind: 'guided', locations: [{ file: loc.file, line: loc.line }], note: `Compare the row's column with a set the database computes once, in the form ${col} in (select <the matching column> from ${inner[0] ?? 'the other table'} where <the caller's rows, such as user_id = (select auth.uid())>), so the subquery names no column of ${t.name}.` },
      });
    }
  }

  function quote(name) { return /^[a-z_]\w*$/.test(name) ? name : `"${name}"`; }
  function slug(name) { return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'policy'; }

  // A new migration numbered after the last in the table's folder, or the
  // place to change when the folder's files are not numbered.
  function migration(t, name, sqlText, loc, how, after) {
    const dir = t.file.includes('/') ? t.file.slice(0, t.file.lastIndexOf('/')) : '';
    const numbered = schema.sqlFiles.filter((f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '') === dir).map((f) => f.slice(dir ? dir.length + 1 : 0).match(/^(\d+)[_-]/)).filter(Boolean);
    if (!numbered.length) return { kind: 'guided', locations: [{ file: loc.file, line: loc.line }], note: `${how} ${after}` };
    const width = numbered[0][1].length;
    if (!migrationNumbers.has(dir)) migrationNumbers.set(dir, Math.max(...numbered.map((m) => Number(m[1]))));
    const n = migrationNumbers.get(dir) + 1;
    migrationNumbers.set(dir, n);
    const file = `${dir ? `${dir}/` : ''}${String(n).padStart(width, '0')}_${name}.sql`;
    return { kind: 'auto', edits: [{ create: file, content: sqlText }], note: `A new migration, ${file}. ${after}` };
  }

  const counts = new Map();
  const doubts = new Map();
  const findings = found.map((f) => {
    const base = fingerprint(CHECK, f.table.name, f.policy.name, f.issue);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    const made = finding({
      specialist: 'erlang',
      check: CHECK,
      severity: 'warning',
      fingerprint: n === 1 ? base : `${base}|${n}`,
      message: f.message,
      detection: ['static', 'config'],
      rules: [f.rule],
      where: { locations: [{ ...f.location, symbol: f.policy.name }] },
      extension: { strength: STRENGTH[f.rule], table: f.table.name, policy: f.policy.name, ...(f.index ? { index: f.index } : {}), fix: f.fix },
    });
    if (f.doubt) doubts.set(made.fingerprint, f.doubt);
    return made;
  });
  return { findings, doubts, run: stats, incomplete: gaps };
}
