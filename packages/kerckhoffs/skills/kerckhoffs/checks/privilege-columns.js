// privilege-column-writable (INP-03, AUZ-06): a column that grants power,
// which users may write on rows a policy lets them write.
//
// An owner policy (using (auth.uid() = id)) decides which rows a user may
// change, not which columns: with Supabase's default grants, authenticated
// may update every column [S118], so a user sets role or credits on their
// own row through the Data API, where no route sees it. Reads each Supabase
// project's migrations (lib/migrations.js), and reports a table with
// row-level security on when, for update or insert:
//   - anon or authenticated holds the privilege on a protected column it
//     has (table-wide, or by column [S114][S112]);
//   - a permissive policy for that command admits the role; and
//   - not every such policy's check (with check, or using for an update
//     with none) pins the column, and no restrictive one does: compares it
//     with a constant, a list of constants or a subquery, as a conjunct of
//     its own in a check without or or not.
// A before trigger may reset the value [S115]: one that names the column
// (before update of role) or whose function sets new.role makes the finding
// info, can't verify, since Kerckhoffs does not follow what it does. Any
// other trigger, such as one that stamps updated_at, changes nothing.
// Not reported: a policy that asks the caller to be an administrator already
// (a function whose body looks for role = 'admin', or the query itself), and
// a role that is who speaks in a chat (its values are user, assistant, ...).
// To check by hand: a power that may be over another organisation than the
// row's, policies Postgres refuses as recursion, a role that looks
// like a copy of the one kept elsewhere, and a helper that is not followed.
// Protected columns: supabase.protectedColumns in the brief, or else
// DEFAULT_PROTECTED. Tables with row-level security off are rls-disabled's.

import { projects } from '../lib/supabase.js';
import { read, reachable, writableColumns, valuesOf } from '../lib/migrations.js';
import { commaSplit } from '../lib/sql.js';
import { decides, isId, isP, isW, tokensOf } from '../lib/clauses.js';
import { briefFor } from '../lib/brief.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { proved } from '../lib/quiet.js';
import { who } from './rls-disabled.js';
import { quoteIdent } from '../lib/pgwire.js';

export const CHECK = 'privilege-column-writable';
export const DEFAULT_PROTECTED = ['role', 'is_admin', 'admin', 'plan', 'tier', 'credits', 'balance', 'verified', 'subscription_status', 'stripe_customer_id'];
const ROLES = ['anon', 'authenticated'];

const isOp = (t, v) => t?.type === 'op' && t.value === v;

// What a check joins by and alone, or null when an or or a not outside a
// subquery means that it may hold without any one part of it.
function conjunctsOf(ts) {
  const conjuncts = [];
  let cur = [];
  let depth = 0;
  const frames = [];
  for (let k = 0; k < ts.length; k++) {
    const t = ts[k];
    const inSub = frames.includes(true);
    if (isP(t, '(')) { frames.push(isW(ts[k + 1], 'select')); depth++; }
    else if (isP(t, ')')) { frames.pop(); depth--; }
    else if (!inSub && (isW(t, 'or') || isW(t, 'not'))) return null;
    if (depth === 0 && isW(t, 'and')) { conjuncts.push(cur); cur = []; continue; }
    cur.push(t);
  }
  conjuncts.push(cur);
  return conjuncts;
}

// Whether one pair of brackets stands around the whole of c.
function bracketed(c) {
  if (c.length < 2 || !isP(c[0], '(') || !isP(c[c.length - 1], ')')) return false;
  let d = 0;
  for (let k = 0; k < c.length - 1; k++) { if (isP(c[k], '(')) d++; else if (isP(c[k], ')')) d--; if (d === 0) return false; }
  return true;
}
const wraps = (c) => bracketed(c) && !isW(c[1], 'select');

// Names of a power nobody has by signing up. A member or a manager may not
// be who hands out roles, so those say nothing here.
const POWER = /^(?:(?:super|app|system|site|global|platform|org|organi[sz]ation|workspace|team|tenant)[-_ ]?)?(?:admin(?:istrator)?|owner|root|superuser|staff)$/i;
// These hold everywhere; the owner or the admin of one organisation is
// nobody in the next.
const EVERYWHERE = /^(?:(?:super|app|system|site|global|platform)[-_ ]?)?(?:admin(?:istrator)?|root|superuser|staff)$/i;
const TENANT = /^(?:org|organi[sz]ation|workspace|team|tenant|company|project|group|account|store|shop|club|community|server)(?:_?(?:id|uuid|slug))?$/i;
const FLAGS = ['is_admin', 'admin', 'is_superuser', 'is_staff'];
const mayMiss = (ts) => ts.some((t) => ['or', 'not', 'null', 'union', 'except', 'intersect', 'case', 'left', 'right', 'full'].some((w) => isW(t, w)));

// Whether a condition compares something with the caller's id: auth.uid(),
// bare or in a select of its own, or one of the arguments that carry it.
function asksUid(ts, carried = []) {
  return ts.some((t, k) => {
    const call = isW(t, 'auth') && isP(ts[k + 1], '.') && isW(ts[k + 2], 'uid');
    if (!call && !(isId(t) && carried.includes(t.value) && !isP(ts[k - 1], '.'))) return false;
    let a = k - 1;
    while (isP(ts[a], '(') || isW(ts[a], 'select')) a--;
    let b = call ? k + 5 : k + 1;
    if (isW(ts[b], 'as')) b += 2;
    while (isP(ts[b], ')')) b++;
    return (isOp(ts[a], '=') || isOp(ts[b], '=')) && decides(ts, k);
  });
}

// The powers a query asks the caller to hold already: role = 'admin', role in
// ('admin', 'owner'), or is_admin. known maps a
// function's argument to what a policy passes. Null when it asks for none,
// for less, or in a way that may hold without it.
function powersIn(ts, known = new Map()) {
  if (mayMiss(ts) || ts.slice(0, -1).some((t) => isP(t, ';'))) return null;
  const value = (t) => (t?.type === 'string' ? t.value : isId(t) ? known.get(t.value) : undefined);
  const from = ts.some((t) => isW(t, 'from'));
  for (let k = 0; k < ts.length; k++) {
    if (!isId(ts[k]) || !decides(ts, k)) continue;
    const next = ts[k + 1];
    if (FLAGS.includes(ts[k].value)) {
      const otherwise = isW(next, 'is') || (next?.type === 'op' && !(next.value === '=' && isW(ts[k + 2], 'true')));
      if (!otherwise && !isP(next, '(') && !isP(next, '.') && from) return [ts[k].value];
    } else if (ts[k].value === 'role') {
      const close = ts.findIndex((t, m) => m > k + 2 && isP(t, ')'));
      const of = isOp(next, '=') ? [value(ts[k + 2])] : isW(next, 'in') && close > 0 ? ts.slice(k + 3, close).filter((t) => !isP(t, ',')).map(value) : [];
      if (isOp(next, '=') && isW(ts[k + 2], 'any') && close > 0) of.splice(0, 1, ...ts.slice(k + 3, close).filter((t) => t.type === 'string').map(value));
      if (of.length && of.every((v) => v !== undefined && POWER.test(v))) return of;
    }
  }
  return null;
}

// The columns that say whose row it is, and not who made or invited it.
const PERSON = /^(?:id|uid|user_?id|auth_?id|auth_user_id|profile_id|user_uuid)$/;
const unwrap = (c) => { while (bracketed(c)) c = c.slice(1, -1); return c; };
// Where a cast that starts at k ends; k itself when there is none.
const afterCast = (c, k) => { while (isOp(c[k], '::') && isId(c[k + 1])) k += isP(c[k + 2], '.') ? 4 : 2; return k; };
// auth.uid(), alone or as (select auth.uid() as uid).
function isUid(c) {
  c = unwrap(c);
  if (isW(c[0], 'select')) c = c.slice(1);
  return isW(c[0], 'auth') && isP(c[1], '.') && isW(c[2], 'uid') && isP(c[3], '(') && isP(c[4], ')') && (c.length === 5 || (c.length === 7 && isW(c[5], 'as')));
}
// The one string c is, or undefined.
const stringIn = (c) => { c = unwrap(c); return c[0]?.type === 'string' && afterCast(c, 1) === c.length ? c[0].value : undefined; };

// What a query of one table holds the caller to, when every word of it was
// read: { powers, tenants, reads }, tenants being the columns compared with
// the same one of the row that is written; null when any word was not. A join, a
// second table, an or and a call are not read. args maps an argument's name
// to what is passed for it: { uid }, { string } or { column }.
function understood(query, args, t, about) {
  let c = unwrap(query).filter((x, k, all) => !(isP(x, ';') && k === all.length - 1));
  if (!isW(c[0], 'select')) return null;
  const exists = isW(c[1], 'exists');
  if (exists) { if (!bracketed(c.slice(2))) return null; c = unwrap(c.slice(2)); }
  if (!isW(c[0], 'select')) return null;
  const from = c.findIndex((x) => isW(x, 'from'));
  const where = c.findIndex((x) => isW(x, 'where'));
  if (from < 0 || where < from || c.slice(1).some((x) => isW(x, 'from') && x !== c[from])) return null;
  const shown = c.slice(1, from);
  let k = from + 1;
  if (!isId(c[k])) return null;
  const reads = isP(c[k + 1], '.') ? `${c[k].value}.${c[k + 2]?.value}` : `public.${c[k].value}`;
  k += isP(c[k + 1], '.') ? 3 : 1;
  let alias = reads.slice(reads.indexOf('.') + 1);
  if (isW(c[k], 'as')) k++;
  if (k < where) alias = isId(c[k]) ? c[k++].value : null;
  const columns = about?.columns(reads);
  if (k !== where || !alias || !columns) return null;
  let rest = c.slice(where + 1);
  if (isW(rest.at(-2), 'limit') && rest.at(-1).type === 'number') rest = rest.slice(0, -2);
  // A column of the table that is read, a column of the row that is written, or
  // null. In Postgres a column comes before an argument of the same name.
  const nameIn = (x) => {
    x = unwrap(x);
    const end = isP(x[1], '.') ? 3 : 1;
    if (!isId(x[0]) || afterCast(x, end) !== x.length) return null;
    const last = x[end - 1]?.value;
    if (end === 3) return x[0].value === alias ? (columns.has(last) ? { own: last } : null) : x[0].value === t.name && !args.inFunction && t.columns.has(last) ? { column: last } : null;
    return columns.has(last) ? { own: last } : args.get(last) ?? null;
  };
  const valueOf = (x) => (isUid(x) ? { uid: true } : stringIn(x) !== undefined ? { string: stringIn(x) } : nameIn(x));
  const out = { powers: [], tenants: [], reads };
  let caller = false;
  const take = (x) => {
    x = unwrap(x);
    const flag = nameIn(isW(x.at(-1), 'true') && (isOp(x.at(-2), '=') || isW(x.at(-2), 'is')) ? x.slice(0, -2) : x);
    if (flag) { if (FLAGS.includes(flag.own)) out.powers.push(flag.own); return !!flag.own; }
    let depth = 0;
    const at = x.findIndex((y) => { if (isP(y, '(')) depth++; else if (isP(y, ')')) depth--; return depth === 0 && (isOp(y, '=') || isW(y, 'in')); });
    if (at < 0) return false;
    let right = x.slice(at + 1);
    if (isW(x[at], 'in') || isW(right[0], 'any')) {
      const role = nameIn(x.slice(0, at));
      right = isW(right[0], 'any') ? right.slice(1) : right;
      if (!role?.own || !bracketed(right)) return false;
      right = unwrap(right);
      if (!isW(x[at], 'in')) { if (!isW(right[0], 'array') || !isP(right[1], '[') || !isP(right.at(-1), ']')) return false; right = right.slice(2, -1); }
      const values = commaSplit(right).map((y) => valueOf(y)?.string);
      if (values.some((v) => v === undefined)) return false;
      if (role.own === 'role' && values.every((v) => POWER.test(v))) out.powers.push(...values);
      return true;
    }
    const sides = [valueOf(x.slice(0, at)), valueOf(right)];
    const own = sides.find((y) => y?.own)?.own;
    const other = sides.find((y) => y && !y.own);
    if (!own || !other) return false;
    if (other.uid) { if (!PERSON.test(own)) return false; caller = true; }
    else if (other.column) { if (own !== other.column || !TENANT.test(own)) return false; out.tenants.push(own); }
    else if (own === 'role' && POWER.test(other.string)) out.powers.push(other.string);
    return true;
  };
  const all = (x) => { const parts = conjunctsOf(x); return !!parts && parts.every((y) => { const z = unwrap(y); return z.length > 0 && (z.some((w) => isW(w, 'and')) ? all(z) : take(z)); }); };
  if (!all(rest)) return null;
  // What an exists shows decides nothing, but a count is a row even of none.
  const plain = shown.length === 1 && (['number', 'string'].includes(shown[0].type) || isW(shown[0], 'true') || isOp(shown[0], '*') || isP(shown[0], '*')) || nameIn(shown);
  if (exists ? !plain : !take(shown)) return null;
  return caller && out.powers.length ? out : null;
}

// Whether a policy's check lets through only a caller who holds such a power:
// { powers, sure, everywhere }. It is sure only when every part of the query
// was read and the power is over every row (everywhere) or over the
// organisation of the row; otherwise why says what is left to look at. Null
// when no such power is asked for.
function gate(tokens, functions, t, about) {
  let maybe = null;
  const doubt = (powers, why) => { maybe ??= { powers, sure: false, why }; return null; };
  const weigh = (powers, read) => {
    if (!read) return doubt(powers, `its policy looks for ${powers.join(' or ')} in a query that was not read in full`);
    const columns = about?.columns(read.reads);
    const everywhere = read.powers.every((v) => EVERYWHERE.test(v) || FLAGS.includes(v)) && !!columns && !isTenanted(columns);
    if (everywhere || read.tenants.length) return { powers: read.powers, sure: true, everywhere };
    return doubt(powers, `its policy asks for ${powers.join(' or ')}, and that this is over the same organisation as the row was not seen`);
  };
  for (const raw of conjunctsOf(tokens ?? []) ?? []) {
    let c = raw;
    while (wraps(c)) c = c.slice(1, -1);
    if (c !== raw && c.some((x) => isW(x, 'and'))) { const g = gate(c, functions, t, about); if (g?.sure) return g; maybe ??= g; continue; }
    // (select private.is_admin()) is the call, asked once.
    if (bracketed(c) && isW(c[1], 'select') && !c.some((x) => isW(x, 'from'))) c = c.slice(2, -1);
    // (select role from profiles where id = auth.uid()) = 'admin'
    const eq = c.findLastIndex((x) => isOp(x, '='));
    const compared = eq > 0 && stringIn(c.slice(eq + 1)) !== undefined && isP(c[0], '(') && isW(unwrap(c.slice(0, eq))[0], 'select');
    if (compared || isW(c[0], 'exists') && bracketed(c.slice(1))) {
      // The same query with the comparison where it shows the role.
      const q = compared ? unwrap(c.slice(0, eq)) : c;
      const from = q.findIndex((x) => isW(x, 'from'));
      const asked = compared ? [...q.slice(0, from), ...c.slice(eq), ...q.slice(from)] : c;
      if (!asksUid(asked)) continue;
      const powers = powersIn(asked);
      const g = powers && weigh(powers, understood(compared ? asked : [{ type: 'word', value: 'select' }, ...c], new Map(), t, about));
      if (g) return g;
      continue;
    }
    const at = isP(c[1], '.') ? 2 : 0;
    // Postgres writes (select f()) back as (select f() as f).
    if (isW(c.at(-2), 'as') && bracketed(c.slice(at + 1, -2))) c = c.slice(0, -2);
    if (!isId(c[at]) || !bracketed(c.slice(at + 1))) continue;
    const name = c[at].value;
    const args = commaSplit(c.slice(at + 2, -1));
    const passed = args.map((x) => (x[0]?.type === 'string' ? x[0].value : undefined));
    const f = functions.get(`${at ? c[0].value : 'public'}.${name}`);
    if (!f?.body) {
      if (/^(?:is|has|require)_(?:\w+_)?(?:admin|owner|superuser|staff)$/.test(name) || passed.some((v) => POWER.test(v ?? ''))) doubt([], `its policy asks ${name}(), whose body was not read`);
      continue;
    }
    const body = tokensOf(f.body);
    const uid = args.map((x) => x.some((y, k) => isW(y, 'auth') && isP(x[k + 1], '.') && isW(x[k + 2], 'uid')));
    if (!asksUid(body, (f.args ?? []).filter((n, k) => n && uid[k]))) continue;
    const powers = powersIn(body, new Map((f.args ?? []).flatMap((n, k) => (n && passed[k] !== undefined ? [[n, passed[k]]] : []))));
    if (!powers) continue;
    if (f.overloaded) doubt(powers, `its policy asks ${name}(), which there is more than one of`);
    else if (f.older) doubt(powers, `its policy asks ${name}(), and only the migrations say what it does, not the database`);
    else if (f.language !== 'sql') doubt(powers, `its policy asks ${name}(), which looks for ${powers.join(' or ')} in steps that are not followed`);
    else {
      const given = new Map((f.args ?? []).flatMap((n, k) => {
        const x = unwrap(args[k] ?? []);
        const own = x.length === 3 && x[0].value === t.name && isP(x[1], '.') ? x[2] : x.length === 1 && isId(x[0]) ? x[0] : null;
        const v = isUid(x) ? { uid: true } : stringIn(x) !== undefined ? { string: stringIn(x) } : own && t.columns.has(own.value) ? { column: own.value } : null;
        return n && v ? [[n, v]] : [];
      }));
      given.inFunction = true;
      const g = weigh(powers, understood(body, given, t, about));
      if (g) return g;
    }
  }
  return maybe;
}

// The parts of a check joined by or, at its top.
function partsOf(ts) {
  let c = ts;
  while (wraps(c)) c = c.slice(1, -1);
  const parts = [[]];
  let depth = 0;
  for (const x of c) {
    if (isP(x, '(')) depth++; else if (isP(x, ')')) depth--;
    if (depth === 0 && isW(x, 'or')) parts.push([]); else parts.at(-1).push(x);
  }
  return parts.map((y) => { while (wraps(y)) y = y.slice(1, -1); return y; });
}

// Whether column c hides a row from all but its owner and an admin: a policy
// for reading lets a row through by c alone, or by asking for an admin.
const ADMIN_CALL = /^(?:is|has|require)_(?:\w+_)?(?:admin|staff|moderator|superuser|role)$/;
const shownBy = (t, c) => t.policies.some((x) => {
  if (!x.permissive || !x.using || !(x.cmd === 'select' || x.cmd === 'all')) return false;
  const parts = partsOf(x.using);
  const alone = (y) => { const z = isP(y[1], '.') && y[0].value === t.name ? y.slice(2) : y; return isId(z[0]) && z[0].value === c && (z.length === 1 || (z.length === 3 && isOp(z[1], '=') && isW(z[2], 'true'))); };
  return parts.some(alone) && parts.some((y) => y.some((w, k) => isId(w) && ADMIN_CALL.test(w.value) && isP(y[k + 1], '(')) || !!powersIn(y));
});

// Who said a line in a conversation, not what anyone may do.
const SPEAKERS = new Set(['user', 'assistant', 'system', 'tool', 'function', 'developer', 'human', 'ai', 'bot', 'model', 'agent']);
const speaks = (values) => !!values?.length && values.every((v) => SPEAKERS.has(v.toLowerCase())) && values.some((v) => ['assistant', 'model', 'ai', 'bot'].includes(v.toLowerCase()));

// Whether a check reads table t itself, by from or join.
function readsItself(tokens, t) {
  const ts = tokens ?? [];
  return ts.some((x, k) => {
    if (!isW(x, 'from') && !isW(x, 'join')) return false;
    let m = k + 1;
    while (isP(ts[m], '(') || isW(ts[m], 'only')) m++;
    if (!isId(ts[m])) return false;
    return isP(ts[m + 1], '.') ? ts[m].value === t.schema && ts[m + 2]?.value === t.name : ts[m].value === t.name && !isP(ts[m + 1], '(');
  });
}

const isTenanted = (columns) => [...columns].some((c) => TENANT.test(c));

// What only the migrations say of a table: columns(table), undefined
// when they were not all read; values(table, column),
// what the column may hold; copied(table, column), why it may be a copy of a
// power kept elsewhere, or null.
export function aboutOf(state) {
  const constraints = (t) => [...(t.constraints?.values() ?? [])];
  const unique = (t) => constraints(t).filter((c) => ['primary', 'unique'].includes(c.kind));
  const users = (t, column) => constraints(t).some((c) => c.kind === 'references' && c.columns.includes(column) && c.to?.name === 'users');
  const person = (t) => unique(t).some((c) => c.columns.length === 1 && (c.columns[0] === 'email' || users(t, c.columns[0])));
  const type = (t, column) => t.defs?.get(column)?.find((x) => isId(x) && state.enums.has(x.value))?.value ?? null;
  const isRead = (t) => [...state.tables.values()].some((o) => o !== t && [...o.policies.values()].some((x) => [...(x.using ?? []), ...(x.check ?? [])].some((w) => isId(w) && w.value === t.name)))
    || [...state.functions.values()].some((f) => f.body === null || tokensOf(f.body).some((w) => isId(w) && w.value === t.name))
    || [...state.relations.values()].some((r) => r.reads.some((n) => n.name === t.name));
  return {
    // Whether what the column may hold, by its own checks, names an admin.
    mayHoldAdmin: (id, column) => constraints(state.tables.get(id) ?? {}).some((c) => c.check?.some((x) => isId(x) && x.value === column) && c.check.some((x) => x.type === 'string' && /(?:^|[:._-])(?:admin|owner|root|superuser)(?:$|[:._-])/i.test(x.value))),
    columns: (id) => { const t = state.tables.get(id); return t?.columnsKnown ? t.columns : undefined; },
    values: (id, column) => { const t = state.tables.get(id); return t ? valuesOf(state.enums, t, column) : null; },
    copied: (id, column) => {
      const t = state.tables.get(id);
      const of = t && type(t, column);
      if (!of) return null;
      const refs = [...t.columns].filter((c) => users(t, c));
      if (!refs.length || unique(t).some((c) => c.columns.some((x) => refs.includes(x)))) return null;
      const source = [...state.tables.values()].find((o) => o !== t && type(o, column) === of && person(o));
      return source && !isRead(t) ? `${source.schema}.${source.name}, with one row for each person, has the same ${column}, and no other policy, function or view in the migrations reads ${id}, so its ${column} may be only a copy` : null;
    },
  };
}

// Whether a check pins col: compares it for equality with a constant, a
// list of constants, or a subquery (its stored value), as col = 'member',
// col in ('a', 'b'), col = (select ...). Naming it any other way (col is
// not null, f(col)) pins nothing.
// A check pins col only with a whole conjunct of its own: col = constant,
// col in (constants) or = any of them, col = (select ...), each side with an
// optional cast (the column's only one that loses nothing), joined to the
// rest by and alone. A check with or or not anywhere outside a subquery may
// hold without the comparison, so it pins nothing; so does a comparison inside a call, a case or another comparison.
// A name qualified by another table is that table's column.
function pins(tokens, col, table) {
  const ts = tokens ?? [];
  const constant = (t) => t && (t.type === 'string' || t.type === 'number' || (t.type === 'word' && ['true', 'false', 'null'].includes(t.value)));
  const conjuncts = conjunctsOf(ts);
  if (!conjuncts) return false;
  // Postgres writes a policy back with casts such as ::character varying(20),
  // ::timestamp with time zone and ::text[], so a cast may take those words.
  // A type outside the search path comes back qualified, as ::billing.plan_t.
  const cast = (c, k) => {
    while (c[k]?.type === 'op' && c[k].value === '::' && ['word', 'ident'].includes(c[k + 1]?.type)) {
      k += 2;
      while (isP(c[k], '.') && ['word', 'ident'].includes(c[k + 1]?.type)) k += 2;
      if (isW(c[k], 'varying') || isW(c[k], 'precision')) k++;
      if (isP(c[k], '(') && c[k + 1]?.type === 'number' && isP(c[k + 2], ')')) k += 3;
      if ((isW(c[k], 'with') || isW(c[k], 'without')) && isW(c[k + 1], 'time') && isW(c[k + 2], 'zone')) k += 3;
      while (isP(c[k], '[') && isP(c[k + 1], ']')) k += 2;
    }
    return k;
  };
  // A cast of the column itself pins only when it loses nothing: one to
  // text, or to varchar or numeric with no length, as Postgres adds when it
  // writes a comparison back. (role)::varchar(5) = 'membe' or
  // (balance)::integer = 0 lets through values other than the constant.
  const widening = (c, k) => {
    while (c[k]?.type === 'op' && c[k].value === '::') {
      let m = k + 1;
      if (isW(c[m], 'pg_catalog') && isP(c[m + 1], '.')) m += 2;
      if (isW(c[m], 'text') || isW(c[m], 'varchar') || isW(c[m], 'numeric')) m++;
      else if (isW(c[m], 'character') && isW(c[m + 1], 'varying')) m += 2;
      else return -1;
      if (isP(c[m], '(') || isP(c[m], '[')) return -1;
      k = m;
    }
    return k;
  };
  // Where col, as the conjunct's left side, ends: col, table.col, or
  // (col)::text as Postgres writes a cast column back; -1 if it isn't col.
  const subject = (c) => {
    const bracketed = isP(c[0], '(');
    let k = bracketed ? 1 : 0;
    if (['word', 'ident'].includes(c[k]?.type) && c[k].value === table && isP(c[k + 1], '.')) k += 2;
    if (!(['word', 'ident'].includes(c[k]?.type) && c[k].value === col)) return -1;
    k++;
    if (bracketed) { if (!isP(c[k], ')')) return -1; k++; }
    return widening(c, k);
  };
  // Where a constant starting at k ends, with its casts; -1 if none starts
  // there. Postgres writes a constant it must convert inside brackets, with
  // its own cast when negative: (0)::numeric, ('-1'::integer)::numeric.
  const constEnd = (c, k) => {
    if (isP(c[k], '(')) {
      const m = constEnd(c, k + 1);
      return m >= 0 && isP(c[m], ')') ? cast(c, m + 1) : -1;
    }
    if (c[k]?.type === 'op' && ['-', '+'].includes(c[k].value) && c[k + 1]?.type === 'number') k++;
    return constant(c[k]) ? cast(c, k + 1) : -1;
  };
  // Where a comma-separated list of constants starting at k ends, before
  // the closing bracket close; -1 if something else is in it.
  const listEnd = (c, k, close) => {
    let m = constEnd(c, k);
    while (m >= 0 && isP(c[m], ',')) m = constEnd(c, m + 1);
    return m >= 0 && isP(c[m], close) ? m : -1;
  };
  // = any ('{a,b}'::text[]) or = any (array['a', 'b']), Postgres's own
  // spelling of in ('a', 'b'), the array bracketed when it is cast as a
  // whole: whether it runs from k to the conjunct's end.
  const anyOf = (c, k) => {
    if (!isW(c[k], 'any') || !isP(c[k + 1], '(')) return false;
    let m = k + 2;
    const inner = isP(c[m], '(') && isW(c[m + 1], 'array');
    if (inner) m++;
    if (isW(c[m], 'array') && isP(c[m + 1], '[')) {
      m = listEnd(c, m + 2, ']');
      if (m < 0) return false;
      m = cast(c, m + 1);
    } else if (!inner) {
      m = constEnd(c, m);
      if (m < 0) return false;
    } else return false;
    if (inner) { if (!isP(c[m], ')')) return false; m = cast(c, m + 1); }
    return isP(c[m], ')') && cast(c, m + 1) === c.length;
  };
  for (const raw of conjuncts) {
    let c = raw;
    while (wraps(c)) c = c.slice(1, -1);
    // A bracketed and: its own conjuncts, judged the same way.
    if (c !== raw) { if (pins(c, col, table)) return true; continue; }
    let k = subject(c);
    if (k < 0) continue;
    if (c[k]?.type === 'op' && c[k].value === '=') {
      k++;
      if (constEnd(c, k) === c.length) return true;
      if (anyOf(c, k)) return true;
      if (isP(c[k], '(') && isW(c[k + 1], 'select')) {
        let d = 0;
        let end = -1;
        for (let m = k; m < c.length; m++) { if (isP(c[m], '(')) d++; else if (isP(c[m], ')') && --d === 0) { end = m; break; } }
        if (end >= 0 && cast(c, end + 1) === c.length) return true;
      }
    } else if (isW(c[k], 'in') && isP(c[k + 1], '(')) {
      const m = listEnd(c, k + 2, ')');
      if (m >= 0 && m + 1 === c.length) return true;
    }
  }
  return false;
}

// Whether trigger tr may reset col: it fires before the command on that
// column by name (update of col), or its function's body assigns new.col.
function mayReset(functions, tr, cmd, col) {
  if (tr.timing !== 'before') return false;
  const ev = tr.events.find((e) => e.event === cmd);
  if (!ev) return false;
  if (ev.columns?.includes(col)) return true;
  // Exactly the function the trigger names: a same-named one in another
  // schema is not the one that runs.
  const fn = tr.function && functions.get(tr.function);
  if (!fn?.body) return false;
  const body = fn.body.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const name = `new\\s*\\.\\s*"?${col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?`;
  // := always assigns; = assigns only where a statement starts, since in
  // if new.role = 'admin' then it compares.
  return new RegExp(`\\b${name}\\s*:=`, 'i').test(body)
    || new RegExp(`(?:^|;|\\bbegin\\b|\\bthen\\b|\\belse\\b|\\bloop\\b)\\s*${name}\\s*=`, 'i').test(body);
}

// The protected columns for project p, and where the list comes from.
export function protectedFor(root, p) {
  const { brief, file, gaps } = briefFor(root, p.base);
  if (brief?.supabase?.protectedColumns) return { cols: brief.supabase.protectedColumns, from: `${file} (supabase.protectedColumns)`, gaps };
  return { cols: DEFAULT_PROTECTED, from: 'Kerckhoffs\'s default list', gaps };
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const seen = [];
  for (const p of projects(root)) perFile(gaps, p.dir || '.', () => {
    gaps.push(...p.gaps);
    const prot = protectedFor(root, p);
    gaps.push(...prot.gaps);
    const state = read(root, p);
    const about = aboutOf(state);
    gaps.push(...state.gaps);
    notes.push(...state.notes);
    seen.push({ supabase: p.dir || '.', protectedColumns: prot.cols.length, from: prot.from });
    for (const t of state.tables.values()) perFile(gaps, t.created.file, () => {
      if (!t.rls.on) return;
      findings.push(...judge(p, { ...t, policies: [...t.policies.values()] }, {
        protectedCols: prot.cols,
        listFrom: prot.from,
        reach: (role, cmd) => reachable(p, state.schemaUsage, t, role, [cmd]),
        writable: (role, cmd) => writableColumns(t, role, cmd),
        functions: state.functions,
        about,
      }));
    });
  });
  return { findings, run: { read: seen, notes }, incomplete: gaps };
}

// Table t (row-level security on), judged for update and insert: run() gives
// what the migrations say and checks/live-db.js what the catalogue says, so
// both judge by the same rules. t.policies is a list of { name, permissive,
// cmd, roles, using, check } with using and check as tokens; reach(role, cmd)
// says whether the role reaches the table for cmd, writable(role, cmd) which
// columns it may write ('*' for all); functions maps a trigger's function to
// its body. With t.created, the finding is located in the migrations and
// carries a fix; without it, it names the table only.
export function judge(p, t, { protectedCols, listFrom, reach, writable, functions, about = null, detection = ['static'], extra = () => ({}) }) {
  const findings = [];
  const id = `${t.schema}.${t.name}`;
  const located = Boolean(t.created);
  for (const cmd of ['update', 'insert']) {
    const hits = new Map();
    const policies = new Set();
    const triggered = new Map();
    const blind = new Set();
    const doubts = new Set();
    let sure = false;
    for (const role of ROLES) {
      if (!reach(role, cmd)) continue;
      const may = writable(role, cmd);
      const named = protectedCols.filter((c) => t.columns.has(c) && (may === '*' || may.has(c)));
      const free = (list) => [...t.columns].filter((c) => (may === '*' || may.has(c)) && list(c));
      const groups = { named, scoped: free((c) => !named.includes(c) && /^(?:scopes?|permissions?)$/.test(c) && about?.mayHoldAdmin(id, c)), shown: free((c) => !named.includes(c) && shownBy(t, c)) };
      // A role that the policy holds says nothing of the scopes beside it.
      for (const [kind, cols] of Object.entries(groups)) {
        if (!cols.length) continue;
        const applies = (x) => (x.cmd === cmd || x.cmd === 'all') && (x.roles.includes(role) || x.roles.includes('public'));
        const checkOf = (x) => x.check ?? (cmd === 'update' || x.cmd === 'all' ? x.using : null);
        // An insert policy with no check refuses every row (AUZ-06); a policy for all has its using for one.
        // Using is asked of the row as it was, so a power over one organisation
        // asked for there says nothing of the one that the row is moved to.
        // Nor is it enough of a permissive policy: Postgres takes a row that any
        // of them lets in by using, and then what any of them lets by its check.
        const lets = (x) => t.policies.some((o) => o !== x && o.permissive && applies(o) && o.using && !gate(o.using, functions, t, about)?.sure);
        const asks = (x) => {
          const g = gate(checkOf(x), functions, t, about);
          if (g?.sure || cmd !== 'update' || !x.check) return g;
          const old = gate(x.using, functions, t, about);
          if (!old?.sure) return g ?? (x.permissive && lets(x) ? null : old);
          if (!x.permissive && old.everywhere) return old;
          return x.permissive && lets(x) ? g : { ...old, sure: false, why: `its policy asks for ${old.powers.join(' or ')} over the row as it was, and not as it is written` };
        };
        // An admin who may make themselves the owner still gains by it.
        const above = (g) => g.powers.every((v) => /admin|staff/i.test(v) && !/super/i.test(v)) && cols.some((c) => about?.values(id, c)?.some((v) => /owner|super|root/i.test(v)));
        const shut = (x) => { const g = asks(x); return !!g?.sure && !above(g); };
        const permissive = t.policies.filter((x) => x.permissive && applies(x) && checkOf(x) && !shut(x));
        const told = (x, says) => proved({ check: CHECK, file: t.created?.file, line: t.created?.line, route: `${cmd} ${id}` }, says, x?.at);
        const by = t.policies.find((x) => applies(x) && checkOf(x) && shut(x));
        if (!permissive.length) { if (by) told(by, 'its policy asks for a right that whoever writes the row must already have'); continue; }
        const restrictive = t.policies.filter((x) => !x.permissive && applies(x));
        if (restrictive.some(shut)) { told(restrictive.find(shut), 'a restrictive policy asks for a right that whoever writes the row must already have'); continue; }
        const open = cols.filter((c) => !permissive.every((x) => pins(checkOf(x), c, t.name)) && !restrictive.some((x) => pins(checkOf(x), c, t.name)));
        if (!open.length) { told(permissive[0], 'its policy holds the column to a value the caller does not choose'); continue; }
        for (const c of open) hits.set(c, [...(hits.get(c) ?? []), role]);
        // An update filtered on a column also needs a select policy that
        // shows the row; without one it touches nothing [S55], and only an
        // update with no filter gets through.
        if (cmd === 'update' && !t.policies.some((x) => x.permissive && (x.cmd === 'select' || x.cmd === 'all') && (x.roles.includes(role) || x.roles.includes('public')))) blind.add(role);
        const letting = permissive.filter((x) => !open.every((c) => pins(checkOf(x), c, t.name)));
        for (const x of letting) policies.add(x);
        // Postgres refuses a query whose policies lead back to the table they
        // are on, and an update of chosen rows takes the select policies too.
        const shown = t.policies.filter((x) => (x.cmd === 'select' || x.cmd === 'all') && (x.roles.includes(role) || x.roles.includes('public')));
        const circular = shown.some((x) => readsItself(x.using, t)) && t.policies.some((x) => applies(x) && (readsItself(x.using, t) || readsItself(x.check, t)));
        const copies = open.map((c) => about?.copied(id, c) ?? null);
        const partly = letting.map(asks);
        if (circular) doubts.add('its policies read the table they are on, which Postgres refuses as infinite recursion, so today every such write fails; it opens as soon as that is repaired');
        else if (kind === 'shown') doubts.add('its policy for reading lets an admin see past the column, and whether the owner of a row may also set it was not seen');
        else if (kind === 'scoped') doubts.add('its own check lets the column hold an admin\'s rights, and whether that is more than whoever writes the row already has was not followed');
        else if (copies.every(Boolean)) doubts.add(copies[0]);
        else if (open.every((c) => c === 'role' && speaks(about?.values(id, c)))) doubts.add(about?.older ? 'by the migrations its role is who speaks in a chat, and whether the database still holds to that was not read' : 'by the values it is held to its role is who speaks in a chat, and that nothing is granted by it was not followed');
        else if (partly.every(Boolean)) doubts.add(partly[0].why ?? `its policy asks for ${partly[0].powers.join(' or ')} already, and what is left is that such a caller can give themselves a higher role`);
        else sure = true;
        for (const tr of t.triggers ?? []) if (open.some((c) => mayReset(functions, tr, cmd, c))) triggered.set(tr.name, tr);
        break;
      }
    }
    if (!hits.size) continue;
    const cols = [...hits.keys()];
    const roles = ROLES.filter((r) => [...hits.values()].some((rs) => rs.includes(r)));
    const pols = [...policies];
    const locations = located ? [...pols.map((x) => ({ file: x.at.file, line: x.at.line })), { file: t.created.file, line: t.created.line }] : null;
    const keep = [...t.columns].filter((c) => !protectedCols.includes(c) && !['id', 'user_id', 'owner_id', 'created_at'].includes(c));
    const verb = cmd === 'update' ? 'update' : 'insert';
    const unseen = cmd === 'update' && roles.every((r) => blind.has(r));
    const example = cmd === 'update' ? (unseen ? `PATCH /rest/v1/${t.name} with {"${cols[0]}": ...} and no filter` : `PATCH /rest/v1/${t.name}?id=eq.<their own id> with {"${cols[0]}": ...}`) : `POST /rest/v1/${t.name} with {"${cols[0]}": ...}`;
    const unseenNote = unseen ? ` No select policy shows ${roles.join(' or ')} these rows, so Postgres lets a filtered update touch none of them; an update with no filter still reaches them, wherever the API accepts one, so this is a warning.` : '';
    const trig = [...triggered.values()];
    const reset = cols.every((c) => trig.some((tr) => mayReset(functions, tr, cmd, c)));
    const trigger = trig.length ? ` A before ${cmd} trigger (${trig.map((x) => x.name).join(', ')}) may reset ${cols.filter((c) => trig.some((tr) => mayReset(functions, tr, cmd, c))).join(', ')}; Kerckhoffs does not follow what a trigger does, so ${reset ? 'this is info' : 'the others keep this an error'}: check that it resets the value for every caller but the server.` : '';
    // Column names are quoted in the fix's SQL, since a protected column may
    // be any name Postgres accepts, quotes and semicolons included.
    const fix = located ? { fix: { kind: 'guided', locations, note: `In a new migration: revoke ${verb} on table ${id} from ${roles.join(', ')};${keep.length ? ` grant ${verb} (${keep.map(quoteIdent).join(', ')}) on table ${id} to ${roles.join(', ')};` : ''} set ${cols.map(quoteIdent).join(', ')} only from the server (the service role, or a security definer function that checks the caller).` } } : {};
    const f = finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: trig.length && reset ? 'info' : unseen ? 'warning' : 'error',
      fingerprint: fingerprint(CHECK, p.dir || '.', id, cmd),
      message: `${id} lets ${roles.join(' and ')} ${verb} rows that ${pols.map((x) => `policy "${x.name}"`).join(' and ')} allow, and the ${verb} privilege covers ${cols.join(', ')}, which ${cols.some((c) => protectedCols.includes(c)) ? `${listFrom} names as granting power` : cols.some((c) => shownBy(t, c)) ? 'decides who sees the row' : 'may hold an admin\'s rights'}: ${who(p, roles)} can send ${example} and set ${cols.length === 1 ? 'it' : 'them'} on their own row, since the policy checks which row, not which columns.${unseenNote}${trigger} Revoke ${verb} on the table and grant it on the columns users may change; or pin ${cols.length === 1 ? 'the column' : 'each column'} in the policy's with check.`,
      floor: 'security',
      detection,
      rules: ['INP-03', 'AUZ-06'],
      where: located ? { locations, resources: [{ kind: 'table', name: id }] } : { resources: [{ kind: 'table', name: id }] },
      extension: checked({ strength: 'MUST', cwe: ['CWE-269', 'CWE-915'], top10: ['A01:2025'], supabase: p.dir || '.', table: id, roles, commands: [cmd], columns: cols, policies: pols.map((x) => x.name), ...(trig.length && reset ? { unverified: `a before ${cmd} trigger (${trig.map((x) => x.name).join(', ')}) may reset the columns` } : {}), ...fix, ...extra(cmd, cols) }, id),
    });
    findings.push(doubts.size && !sure ? byHand(f, [...doubts].join('; and ')) : f);
  }
  return findings;
}
