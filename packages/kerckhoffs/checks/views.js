// view-bypasses-rls and relation-unprotectable (AUZ-05): relations in an
// exposed schema that row-level security does not guard.
//
// Reads each Supabase project's migrations (lib/migrations.js). A view
// reads its tables with its owner's rights, and so under its owner's
// row-level security, unless it is created with security_invoker [S113];
// migrations create views as postgres, which bypasses row-level security
// [S32]. Reported:
//   view-bypasses-rls (error): a view an API role can select from, without
//     security_invoker, that reads, directly or through views without it, a table
//     the role could not read freely on its own: one with row-level security on, one in a schema or under
//     grants the role cannot reach, or anything in auth (auth.users holds
//     every user's email and phone) [S33, lints 0010 and 0002]. To check by
//     hand where its own query gives out totals alone, or only the rows with
//     one fixed value in a column: that may be what everyone is meant to see;
//   relation-unprotectable (warning): a materialized view or foreign table
//     an API role can select from, since row-level security cannot apply to
//     either [S33, lints 0016 and 0017].
// A view over tables the role can already read in full, row-level security
// off, adds nothing to what rls-disabled reports, and is left to it.

import { projects } from '../lib/supabase.js';
import { read, reachable } from '../lib/migrations.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { commaSplit } from '../lib/sql.js';
import { who } from './rls-disabled.js';

export const CHECKS = ['view-bypasses-rls', 'relation-unprotectable'];
const ROLES = ['anon', 'authenticated'];

const endpoint = (r) => (r.schema === 'public' ? `/rest/v1/${r.name}` : `/rest/v1/${r.name} (with the Accept-Profile: ${r.schema} header)`);

const isP = (t, v) => t?.type === 'punct' && t.value === v;
const isW = (t, v) => t?.type === 'word' && t.value === v;
const isOp = (t, v) => t?.type === 'op' && t.value === v;
const TOTALS = new Set(['count', 'sum', 'avg', 'min', 'max', 'bool_and', 'bool_or']);

// A total for each person is a row about that person, and a way to reach
// someone is private whichever rows are chosen.
const OF_ONE = /(?:^|[ _])(?:user|owner|customer|client|member|profile|person|patient|employee|student|author|account|email|phone|name)s?(?:_?u?u?id)?(?:$| )/i;
const REACHES = /(?:^|[ _])(?:e?mail|phone|address|birth\w*|ssn|iban|password|secret|token)(?:$|[ _])/i;

// What a view's own query leaves out of the tables it reads, as the end of a
// sentence, or null where it hands out their rows as they stand. Only a query
// of one select is read, and only what every row has to meet.
function narrowed(query) {
  const ts = query.filter((t, k) => !(isP(t, ';') && k === query.length - 1)).slice(isW(query[0], 'as') ? 1 : 0);
  const marks = {};
  let depth = 0;
  for (let k = 0; k < ts.length; k++) {
    if (isP(ts[k], '(')) depth++;
    else if (isP(ts[k], ')')) depth--;
    else if (depth === 0 && ts[k].type === 'word') {
      if (['union', 'except', 'intersect', 'with'].includes(ts[k].value)) return null;
      marks[ts[k].value] ??= k;
    }
  }
  if (marks.select !== 0 || !marks.from) return null;
  const columns = commaSplit(ts.slice(1, marks.from));
  const counted = (c) => { const k = c.findIndex((t) => !isP(t, '(')); return ['word', 'ident'].includes(c[k]?.type) && TOTALS.has(c[k].value) && isP(c[k + 1], '('); };
  const plain = columns.filter((c) => !counted(c));
  const grouped = marks.group ? ts.slice(marks.group + 2) : [];
  const last = (c) => c.filter((t) => ['word', 'ident'].includes(t.type)).map((t) => t.value);
  // min() and max() give out a value that some row holds.
  const values = columns.some((c) => c.some((t, k) => isP(c[k + 1], '(') && ['min', 'max'].includes(t.value)));
  if (columns.some(counted) && !values && plain.every((c) => grouped.length && !OF_ONE.test(last(c).join(' ')) && last(c).length && last(c).slice(0, 2).every((n) => grouped.some((t) => t.value === n)))) {
    return `its query gives out totals${plain.length ? ' for each group' : ''} and no row of the tables, and whether those totals are meant for everyone was not seen`;
  }
  if (marks.where === undefined || plain.some((c) => REACHES.test(last(c).join(' ')))) return null;
  const end = Math.min(...['group', 'having', 'order', 'limit', 'window', 'offset'].map((w) => marks[w] ?? ts.length));
  for (const part of conjuncts(ts.slice(marks.where + 1, end))) {
    const eq = part.findIndex((t) => isOp(t, '='));
    if (eq < 1 || part.some((t) => isW(t, 'or') || isW(t, 'not'))) continue;
    const name = part.slice(0, eq).filter((t) => ['word', 'ident'].includes(t.type)).at(-1)?.value;
    const to = part.slice(eq + 1).find((t) => !isP(t, '('));
    if (name && to?.type === 'string') return `its query lets through only the rows whose ${name} is '${to.value.slice(0, 40)}', and whether everyone may see those was not seen`;
    if (name && isW(to, 'true')) return `its query lets through only the rows whose ${name} is true, and whether everyone may see those was not seen`;
  }
  return null;
}

// What a condition joins by and, outside brackets and inside those around the whole.
function conjuncts(ts) {
  const parts = [[]];
  let depth = 0;
  let whole = isP(ts[0], '(');
  ts.forEach((t, k) => {
    if (isP(t, '(')) depth++; else if (isP(t, ')')) depth--;
    if (depth === 0 && k < ts.length - 1) whole = false;
    if (depth === 0 && isW(t, 'and')) parts.push([]); else parts.at(-1).push(t);
    if (depth === 0 && isW(t, 'or')) parts.open = true;
  });
  if (whole) return conjuncts(ts.slice(1, -1));
  if (parts.open) return [];
  return parts.length > 1 ? parts.flatMap(conjuncts) : parts;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const seen = [];
  for (const p of projects(root)) perFile(gaps, p.dir || '.', () => {
    gaps.push(...p.gaps);
    const state = read(root, p);
    gaps.push(...state.gaps);
    notes.push(...state.notes);
    seen.push({ supabase: p.dir || '.', relations: state.relations.size });
    for (const r of state.relations.values()) perFile(gaps, r.created.file, () => {
      const roles = ROLES.filter((role) => reachable(p, state.schemaUsage, r, role, ['select']));
      if (!roles.length) return;
      const id = `${r.schema}.${r.name}`;
      const locations = [{ file: r.at.file, line: r.at.line }];
      if (r.at !== r.created) locations.push({ file: r.created.file, line: r.created.line });
      if (r.kind === 'view') {
        if (r.invoker) return;
        // A relation read through another view, materialized view or
        // foreign table is judged by what that one reads, followed down; one
        // no migration creates is named in a note.
        const unknown = new Set();
        const isGuarded = (n, seenIds) => {
          if (n.schema === 'auth') return true;
          const key = `${n.schema}.${n.name}`;
          const t = state.tables.get(key);
          if (t) return t.rls.on || !roles.every((role) => reachable(p, state.schemaUsage, t, role, ['select']));
          const inner = state.relations.get(key);
          if (!inner) { unknown.add(key); return false; }
          if (seenIds.has(key)) return false;
          if (inner.kind !== 'view') return !roles.every((role) => reachable(p, state.schemaUsage, inner, role, ['select']));
          // A security_invoker view checks what it reads as the caller, even
          // when another view reads it [S113]: nothing beneath is bypassed.
          if (inner.invoker) return false;
          return inner.reads.some((x) => isGuarded(x, new Set([...seenIds, key])));
        };
        const guarded = r.reads.filter((n) => isGuarded(n, new Set([id])));
        if (unknown.size) notes.push(`${id}: a view over ${[...unknown].join(', ')}, which no migration creates; what it exposes through them is not judged`);
        if (!guarded.length) return;
        const names = [...new Set(guarded.map((n) => `${n.schema}.${n.name}`))];
        const users = names.includes('auth.users');
        const f = finding({
          specialist: 'kerckhoffs',
          check: 'view-bypasses-rls',
          severity: 'error',
          fingerprint: fingerprint('view-bypasses-rls', p.dir || '.', id),
          message: `${id} is a view without security_invoker, so it reads ${names.join(', ')} with its owner's rights, past ${users ? "auth's own protection" : 'their row-level security'}, and ${roles.join(' and ')} can select from it (${endpoint(r)}): ${who(p, roles)} can read every row it returns${users ? ', every user\'s email and phone among them' : ''}. ${users ? 'Do not expose auth.users through a view: keep the fields users may see in a public profiles table that a trigger fills, with its own policies.' : `Recreate it with security_invoker = true (alter view ${id} set (security_invoker = true)), so the tables' policies apply to the caller.`}`,
          floor: 'security',
          detection: ['static'],
          rules: ['AUZ-05'],
          where: { locations, resources: [{ kind: 'table', name: id }] },
          extension: checked({ strength: 'MUST', cwe: ['CWE-862'], top10: ['A01:2025'], supabase: p.dir || '.', table: id, roles, fix: { kind: 'guided', locations, note: users ? `Drop the view, or revoke select on ${id} from anon and authenticated; publish what users may see through a public table with row-level security.` : `In a new migration: alter view ${id} set (security_invoker = true); then check that the policies on ${names.join(', ')} let callers read what the view should show.` } }, id),
        });
        const less = users ? null : narrowed(r.query);
        findings.push(less ? byHand(f, less) : f);
        return;
      }
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: 'relation-unprotectable',
        severity: 'warning',
        fingerprint: fingerprint('relation-unprotectable', p.dir || '.', id),
        message: `${id} is a ${r.kind}, which row-level security cannot guard, and ${roles.join(' and ')} can select from it (${endpoint(r)}): ${who(p, roles)} can read every row in it. Revoke select on it from anon and authenticated, or move it to a schema the Data API does not expose and serve what callers may see through a function that checks them.`,
        floor: 'security',
        detection: ['static'],
        rules: ['AUZ-05'],
        where: { locations, resources: [{ kind: 'table', name: id }] },
        extension: checked({ strength: 'MUST', cwe: ['CWE-862'], top10: ['A01:2025'], supabase: p.dir || '.', table: id, roles, fix: { kind: 'guided', locations, note: `In a new migration: revoke select on ${id} from anon, authenticated; or alter ${r.kind} ${id} set schema private (a schema not in api.schemas).` } }, id),
      }));
    });
  });
  return { findings, run: { read: seen, notes }, incomplete: gaps };
}
