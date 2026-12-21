// What a table's policies let an API role do, per command, as Postgres
// combines them [S55][S56]:
//   - a policy applies to a role when the role, or public, is in its TO list;
//   - select and delete rows pass the OR of the permissive policies' USING,
//     and every restrictive one's;
//   - insert rows pass the OR of the permissive policies' check, and every
//     restrictive one's, where a policy's check is its WITH CHECK, else its
//     USING; a policy with neither adds nothing, and with nothing added no
//     row passes;
//   - update: both, USING for the row before and the check for the row after;
//   - no applicable permissive policy: denied.
//
// Expressions are not parsed in full. Each conjunct or disjunct is matched
// against a few shapes:
//   open     true, 1 = 1, auth.uid() is not null, auth.role() = 'anon' or
//            'authenticated', auth.jwt() is not null; and any test of
//            user_metadata, which the user can set [S33]
//   deny     false
//   owner    auth.uid() = <owner column> (either side, (select auth.uid()),
//            ::text or ::uuid casts)
//   via      exists (select ... from <parent> [as] p where p.<key> =
//            <column> and <owner shape on p.<parent owner>>)
//   tenant   exists (select ... from <members> [as] m where m.<tenant> =
//            <tenant column> and m.<user> = auth.uid())
// owner, via and tenant count only as the brief declares them for the
// table. Anything else is unknown. An AND is as narrow as its narrowest
// known part; an OR as wide as its widest.

import { ownerColumnOf } from './brief.js';
import { render, pretty } from './sql.js';

const UID = /^\(?(?:select )?auth\.uid\(\)(?:::(?:text|uuid))?\)?(?:::(?:text|uuid))?$/;
const OPEN = [
  /^true$/, /^\(?1=1\)?$/,
  /^\(?(?:select )?auth\.uid\(\)\)? is not null$/,
  /^\(?(?:select )?auth\.jwt\(\)\)? is not null$/,
  /^\(?(?:select )?auth\.role\(\)\)?='(?:anon|authenticated)'$/,
  /^'(?:anon|authenticated)'=\(?(?:select )?auth\.role\(\)\)?$/,
];
const METADATA = /user_metadata|raw_user_meta_data/;

const isPunct = (t, v) => t?.type === 'punct' && t.value === v;

function strip(tokens) {
  let t = tokens;
  for (;;) {
    if (t.length < 2 || !isPunct(t[0], '(') || !isPunct(t[t.length - 1], ')')) return t;
    let depth = 0;
    let whole = true;
    for (let i = 0; i < t.length; i++) {
      if (isPunct(t[i], '(')) depth++;
      if (isPunct(t[i], ')')) depth--;
      if (depth === 0 && i < t.length - 1) { whole = false; break; }
    }
    if (!whole) return t;
    t = t.slice(1, -1);
  }
}

// Splits at a top-level word (and, or) or operator (=).
function split(tokens, word, type = 'word') {
  const out = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (isPunct(t, '(')) depth++;
    if (isPunct(t, ')')) depth--;
    if (depth === 0 && t.type === type && t.value === word) { out.push([]); continue; }
    out[out.length - 1].push(t);
  }
  return out;
}

// A column reference: { qualifier, column } or null, each name as Postgres
// stores it (an unquoted word folded to lower case, a quoted identifier
// with its case). Casts to text, uuid or varchar are dropped.
function column(tokens) {
  let ts = strip(tokens);
  if (ts.length > 2 && ts.at(-2).type === 'op' && ts.at(-2).value === '::' && ts.at(-1).type === 'word' && ['text', 'uuid', 'varchar'].includes(ts.at(-1).value)) ts = ts.slice(0, -2);
  const name = (x) => ((x?.type === 'word' && /^[a-z_][a-z0-9_$]*$/.test(x.value)) || x?.type === 'ident' ? x.value : null);
  if (ts.length === 1) return name(ts[0]) ? { qualifier: null, column: name(ts[0]) } : null;
  if (ts.length === 3 && isPunct(ts[1], '.') && name(ts[0]) && name(ts[2])) return { qualifier: name(ts[0]), column: name(ts[2]) };
  return null;
}

// auth.uid() = col, either side: the column, or null.
function ownerColumn(tokens) {
  const sides = split(strip(tokens), '=', 'op');
  if (sides.length !== 2) return null;
  const [a, b] = sides.map((x) => render(strip(x)));
  if (UID.test(a)) return column(sides[1]);
  if (UID.test(b)) return column(sides[0]);
  return null;
}

const FOLDER = /^\(storage\.foldername\((?:(?:storage\.)?objects\.)?name\)\)\[([0-9]+)\]$/;

// A storage.objects policy expression's bucket test, bucket_id = '<id>'
// (either side, qualified or not) as a top-level and: { bucket, rest },
// rest being the expression without it (true when nothing is left). bucket
// is null when there is no such test: the policy covers every bucket. An
// expression with a top-level or has none, since and binds tighter:
// bucket_id = 'a' and x or true holds in every bucket.
export function bucketOf(tokens) {
  if (!tokens) return { bucket: null, rest: tokens };
  if (split(strip(tokens), 'or').length > 1) return { bucket: null, rest: tokens };
  const parts = split(strip(tokens), 'and');
  const B = /^(?:(?:storage\.)?objects\.)?bucket_id='((?:[^']|'')*)'$|^'((?:[^']|'')*)'=(?:(?:storage\.)?objects\.)?bucket_id$/;
  const i = parts.findIndex((x) => B.test(render(strip(x))));
  if (i < 0) return { bucket: null, rest: tokens };
  const m = render(strip(parts[i])).match(B);
  const bucket = (m[1] ?? m[2]).replaceAll("''", "'");
  const left = parts.filter((_, k) => k !== i);
  const rest = left.length ? left.flatMap((x, k) => (k ? [{ type: 'word', value: 'and' }, ...x] : x)) : [{ type: 'word', value: 'true' }];
  return { bucket, rest };
}

// A brief flag value as SQL.
const literal = (v) => (typeof v === 'string' ? `'${v.replaceAll("'", "''")}'` : String(v));
export const flagText = (flag) => `${quoted(flag.column)} = ${literal(flag.equals)}`;
const quoted = (c) => (/^[a-z_][a-z0-9_$]*$/.test(c) ? c : `"${c.replaceAll('"', '""')}"`);
const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// How a rendered expression tests a brief's publicWhen flag: 'match' when
// it holds exactly for the public rows (column = value, either side; the
// bare column or column is true for true; not column or column is false
// for false; a boolean column <> the other boolean), 'wider' when it also holds for rows the flag keeps private
// (is not null, another value, <> or !=, the opposite test), else null.
function flagShape(s, flag, table) {
  const c = `(?:(?:${escape(quoted(table.name))}|${escape(quoted(table.schema))}\\.${escape(quoted(table.name))})\\.)?${escape(quoted(flag.column))}`;
  const v = escape(literal(flag.equals));
  const lit = "(?:true|false|null|-?[0-9.]+|'(?:[^']|'')*')";
  const t = (re) => new RegExp(`^${re}$`).test(s);
  if (t(`${c}=${v}`) || t(`${v}=${c}`)) return 'match';
  if (flag.equals === true && (t(c) || t(`${c} is true`))) return 'match';
  if (flag.equals === false && (t(`not ${c}`) || t(`${c} is false`))) return 'match';
  // A boolean column is not the other boolean exactly when it is this one
  // (a null is neither).
  if (typeof flag.equals === 'boolean' && (t(`${c}(?:<>|!=)${!flag.equals}`) || t(`${!flag.equals}(?:<>|!=)${c}`))) return 'match';
  if (t(`${c} is not null`) || t(`${c}(?:<>|!=)${lit}`) || t(`${lit}(?:<>|!=)${c}`) || t(`${c}=${lit}`) || t(`${lit}=${c}`)) return 'wider';
  if (typeof flag.equals === 'boolean' && (t(`${c} is (?:not )?(?:true|false)`) || t(`not ${c}`) || t(c))) return 'wider';
  return null;
}

// Classifies an expression for a table, given its brief entry (or null):
// { kind: 'open' | 'deny' | 'ok' | 'unknown', why }.
export function judge(tokens, entry, table, ctx) {
  const t = strip(tokens);
  const ors = split(t, 'or');
  if (ors.length > 1) {
    const parts = ors.map((x) => judge(x, entry, table, ctx));
    return parts.find((p) => p.kind === 'open') ?? parts.find((p) => p.kind === 'unknown') ?? parts.find((p) => p.kind === 'ok') ?? parts[0];
  }
  const ands = split(t, 'and');
  if (ands.length > 1) {
    const parts = ands.map((x) => judge(x, entry, table, ctx));
    return parts.find((p) => p.kind === 'deny') ?? parts.find((p) => p.kind === 'ok') ?? parts.find((p) => p.kind === 'unknown') ?? parts[0];
  }
  const s = render(t);
  if (METADATA.test(s)) return { kind: 'open', why: 'it tests user_metadata, which every user can set for themselves' };
  if (s === 'false') return { kind: 'deny', why: 'false' };
  for (const re of OPEN) if (re.test(s)) return { kind: 'open', why: s === 'true' || /^\(?1=1\)?$/.test(s) ? 'it is always true' : `${s} holds for every ${/anon/.test(s) ? 'caller' : 'signed-in user'}` };
  // A Storage bucket owned by a folder of the file's path:
  // (storage.foldername(name))[n] = auth.uid()::text, either side.
  if (entry?.access === 'owner' && entry.folder) {
    const sides = split(t, '=', 'op');
    if (sides.length === 2) {
      const [a, b] = sides.map((x) => render(strip(x)));
      const fa = a.match(FOLDER);
      const fb = b.match(FOLDER);
      if ((fa && UID.test(b)) || (fb && UID.test(a))) {
        const n = Number((fa ?? fb)[1]);
        return n === entry.folder ? { kind: 'ok', why: `owner folder ${n}` } : { kind: 'unknown', why: `compares auth.uid() with folder ${n} of the file's path, which the brief does not name as its owner folder (${entry.folder})` };
      }
    }
  }
  const flag = entry?.publicWhen ?? entry?.readFlag;
  const shape = flag ? flagShape(s, flag, table) : null;
  if (shape === 'match') {
    return entry.publicWhen
      ? { kind: 'ok', why: `public rows (${flagText(flag)})` }
      : { kind: 'open', why: `the ${flag.column} flag lets anyone through on a row whose ${flag.column} is ${literal(flag.equals)}: the brief makes such rows public to read, not to write` };
  }
  if (shape === 'wider') return { kind: 'open', why: `${s} holds for rows whose ${flag.column} is not ${literal(flag.equals)}, which the brief keeps ${entry.access === 'tenant' ? 'to the tenant' : 'to the owner'}` };
  const own = ownerColumn(t);
  if (own) {
    if (entry?.access === 'owner' && entry.owner && own.column === entry.owner && (!own.qualifier || own.qualifier === table.name)) return { kind: 'ok', why: `owner column ${own.column}` };
    return { kind: 'unknown', why: `compares auth.uid() with ${own.column}, which the brief does not name as this table's owner column` };
  }
  const sub = subquery(t);
  if (sub) return sub(entry, table, ctx);
  return { kind: 'unknown', why: `${s.length > 80 ? `${s.slice(0, 77)}...` : s} is not a shape Kerckhoffs can judge` };
}

// exists (select ... from <table> [as] alias where <conditions>): returns a
// judge for the via and tenant shapes, or null. Read from the tokens at
// paren depth 0, so a select, from or where inside a nested group is never
// taken for the outer one. Only this shape is read: a select list with no
// groups, one table with an optional alias, and a where of conditions
// joined by and. Anything else (a join, a second table, a top-level or,
// group by, limit) is null, which judges as unknown.
const CLAUSES = new Set(['from', 'where', 'group', 'having', 'order', 'limit', 'offset', 'union', 'intersect', 'except', 'join', 'window', 'or']);
function subquery(t) {
  if (!(t[0]?.type === 'word' && t[0].value === 'exists')) return null;
  const inner = strip(t.slice(1));
  if (!(inner[0]?.type === 'word' && inner[0].value === 'select')) return null;
  const depth = [];
  let d = 0;
  for (const x of inner) { if (isPunct(x, ')')) d--; depth.push(d); if (isPunct(x, '(')) d++; }
  if (d !== 0) return null;
  const top = (i, w) => depth[i] === 0 && inner[i].type === 'word' && inner[i].value === w;
  const fromAt = inner.findIndex((_, i) => top(i, 'from'));
  const whereAt = inner.findIndex((_, i) => i > fromAt && top(i, 'where'));
  if (fromAt < 0 || whereAt < 0) return null;
  if (inner.slice(1, fromAt).some((x) => isPunct(x, '('))) return null;
  // One select only: no union, intersect or except, and no second select,
  // anywhere at depth 0 (select 1 union select ... is always true).
  if (inner.some((x, i) => i > 0 && depth[i] === 0 && x.type === 'word' && ['select', 'union', 'intersect', 'except'].includes(x.value))) return null;
  // from: name, schema.name, then [as] alias.
  const src = inner.slice(fromAt + 1, whereAt);
  // A quoted name is accepted only when it is a plain lower-case name, the
  // same as unquoted; "public.orders" in quotes is one name with a dot.
  const name = (x) => x && (x.type === 'word' || (x.type === 'ident' && /^[a-z_][a-z0-9_$]*$/.test(x.value)));
  let k = 0;
  if (!name(src[k])) return null;
  let from = src[k++].value;
  if (isPunct(src[k], '.')) { if (!name(src[k + 1])) return null; from = `${from}.${src[k + 1].value}`; k += 2; }
  if (src[k]?.type === 'word' && src[k].value === 'as') k++;
  let alias = from.split('.').pop();
  if (k < src.length) { if (!name(src[k]) || CLAUSES.has(src[k].value)) return null; alias = src[k++].value; }
  if (k !== src.length) return null;
  if (!from.includes('.')) from = `public.${from}`;
  const body = inner.slice(whereAt + 1);
  if (body.some((x, i) => depth[whereAt + 1 + i] === 0 && x.type === 'word' && CLAUSES.has(x.value))) return null;
  const s = render(inner);
  const conds = split(body, 'and');
  const eqs = conds.map((c) => split(strip(c), '=', 'op')).filter((x) => x.length === 2).map(([a, b]) => [column(a), column(b), a, b]);
  return (entry, table, ctx) => {
    const unknown = { kind: 'unknown', why: `exists (${s.length > 60 ? `${s.slice(0, 57)}...` : s}) is not a shape Kerckhoffs can judge for this table's brief` };
    // Which table a column reference names, as Postgres resolves it: the
    // subquery's alias is the inner table; the outer table's name, unless
    // the alias shadows it, is the outer one; a bare name is the inner
    // table's when it has that column, else the outer's. null when it
    // cannot be told (the inner table's columns are not known) or names
    // neither.
    const inner = ctx.tables?.get(from);
    const resolve = (c) => {
      if (c.qualifier === alias) return 'inner';
      if (c.qualifier === table.name) return 'outer';
      if (c.qualifier) return null;
      if (!inner?.columnsKnown) return null;
      return inner.columns.has(c.column) ? 'inner' : 'outer';
    };
    // Every reference the shape depends on must resolve, or it is unknown.
    const refs = [...eqs.flatMap(([a, b]) => [a, b]), ...conds.map(ownerColumn)].filter(Boolean);
    if (refs.some((c) => resolve(c) === null)) return unknown;
    // innerCol = outerCol, either way round.
    const tie = (innerCol, outerCol) => eqs.some(([a, b]) => a && b && (
      (resolve(a) === 'inner' && a.column === innerCol && resolve(b) === 'outer' && b.column === outerCol)
      || (resolve(b) === 'inner' && b.column === innerCol && resolve(a) === 'outer' && a.column === outerCol)));
    const callerIs = (innerCol) => conds.some((c) => { const o = ownerColumn(c); return o && o.column === innerCol && resolve(o) === 'inner'; });
    if (entry?.access === 'owner' && entry.via) {
      const parentOwner = ownerColumnOf(ctx.brief?.tables?.[entry.via.parent]);
      if (from !== entry.via.parent || !parentOwner) return unknown;
      if (!tie(entry.via.key ?? 'id', entry.via.column)) return { kind: 'open', why: `the subquery finds a row of ${from} but does not tie it to this row's ${entry.via.column}` };
      return callerIs(parentOwner) ? { kind: 'ok', why: `via ${from}.${parentOwner}` } : { kind: 'open', why: `the subquery checks that the ${from} row exists but not who owns it` };
    }
    if (entry?.access === 'tenant' && entry.members) {
      if (from !== entry.members.table) return unknown;
      if (tie(entry.members.tenant, entry.tenant) && callerIs(entry.members.user)) return { kind: 'ok', why: `membership in ${from}` };
      return { kind: 'open', why: `the subquery on ${from} does not tie the caller to this row's ${entry.tenant}${eqs.some(([a, b]) => a && b && resolve(a) === 'inner' && resolve(b) === 'inner' && a.column === b.column) ? ' (a bare column inside the subquery names the subquery\'s own table, so it compares a column with itself)' : ''}` };
    }
    return unknown;
  };
}

const COMMANDS = ['select', 'insert', 'update', 'delete'];
const applies = (p, role, cmd) => (p.cmd === 'all' || p.cmd === cmd) && (p.roles.includes(role) || p.roles.includes('public'));

// A policy that reads auth.users (from or join auth.users) fails closed for
// a role that cannot read that table, which in Supabase is every client
// role: Postgres checks the privileges of every table a query reads before
// it runs, policies' subqueries included, so every request the policy
// applies to errors with permission denied, whatever the other policies
// allow (checked in the Postgres harness, scripts/pg-check.sh). Returns
// the policies that make role's cmd on t fail so, or [] when there are
// none or the migrations grant role select on auth.users (authUsers, from
// lib/migrations.js).
// Read from the tokens, not the rendered text, so a string literal that
// mentions auth.users never counts: from or join, then the name auth.users
// (either part quoted or not). A form not matched here (auth.users after a
// comma in a from list) is judged as before, never as closed.
const isName = (tok, v) => (tok?.type === 'word' || tok?.type === 'ident') && tok.value === v;
function readsAuthUsers(tokens) {
  return tokens.some((tok, i) => tok.type === 'word' && (tok.value === 'from' || tok.value === 'join')
    && isName(tokens[i + 1], 'auth') && isPunct(tokens[i + 2], '.') && isName(tokens[i + 3], 'users'));
}
export function failsClosed(t, role, cmd, authUsers) {
  if (authUsers?.get(role)?.has('select') || authUsers?.get('public')?.has('select')) return [];
  const gates = cmd === 'update' ? ['using', 'check'] : cmd === 'insert' ? ['check'] : ['using'];
  return [...t.policies.values()].filter((p) => applies(p, role, cmd) && gates.some((g) => {
    const e = g === 'using' ? p.using : (p.check ?? p.using);
    return e && readsAuthUsers(e);
  }));
}

// What role may do with cmd on a table with RLS on: { state: 'denied' |
// 'ok' | 'open' | 'unknown', why, policies, cond? } where policies are the
// ones that made it so (for open and unknown) or that allow it (for ok),
// and cond, for unknown, is the condition that could not be evaluated. An
// open permissive policy beside a restrictive one that cannot be evaluated
// is unknown, not open: Postgres ands the restrictive one in, and it may
// close what the permissive one opens.
export function evaluate(table, entry, role, cmd, ctx) {
  const policies = [...table.policies.values()].filter((p) => applies(p, role, cmd));
  const gates = cmd === 'update' ? ['using', 'check'] : cmd === 'insert' ? ['check'] : ['using'];
  const out = { state: 'denied', why: 'no policy allows it', policies: [] };
  for (const gate of gates) {
    const exprOf = (p) => (gate === 'using' ? p.using : (p.check ?? p.using));
    const permissive = policies.filter((p) => p.permissive && exprOf(p));
    if (!permissive.length) return { state: 'denied', why: gate === 'check' && policies.some((p) => p.permissive) ? 'its permissive policies give no check, so no row passes' : 'no policy allows it', policies: [] };
    const restrictive = policies.filter((p) => !p.permissive && exprOf(p)).map((p) => ({ p, j: judge(exprOf(p), entry, table, ctx) }));
    const judged = permissive.map((p) => ({ p, j: judge(exprOf(p), entry, table, ctx) }));
    const narrowed = restrictive.find((r) => r.j.kind === 'ok' || r.j.kind === 'deny');
    const vague = restrictive.filter((r) => r.j.kind === 'unknown');
    const open = judged.filter((x) => x.j.kind === 'open');
    const unknown = judged.filter((x) => x.j.kind === 'unknown');
    if (narrowed) { if (out.state !== 'open' && out.state !== 'unknown') Object.assign(out, { state: narrowed.j.kind === 'deny' ? 'denied' : 'ok', why: narrowed.j.why, policies: [narrowed.p] }); continue; }
    if (open.length && vague.length) return { state: 'unknown', why: `restrictive policy "${vague[0].p.name}" may narrow what ${open.length === 1 ? 'it lets' : 'they let'} through, and ${vague[0].j.why}`, cond: pretty(strip(exprOf(vague[0].p))), policies: [...open.map((x) => x.p), ...vague.map((x) => x.p)], gate };
    if (open.length) return { state: 'open', why: open[0].j.why, policies: open.map((x) => x.p), gate };
    if (unknown.length) return { state: 'unknown', why: unknown[0].j.why, cond: pretty(strip(exprOf(unknown[0].p))), policies: unknown.map((x) => x.p), gate };
    if (judged.every((x) => x.j.kind === 'deny')) return { state: 'denied', why: 'every policy is false', policies: [] };
    if (out.state === 'denied' || out.state === 'ok') Object.assign(out, { state: 'ok', why: judged.find((x) => x.j.kind === 'ok').j.why, policies: judged.filter((x) => x.j.kind === 'ok').map((x) => x.p) });
  }
  return out;
}

export { COMMANDS };
