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
// Protected columns: supabase.protectedColumns in the brief, or else
// DEFAULT_PROTECTED. Tables with row-level security off are rls-disabled's.

import { projects } from '../lib/supabase.js';
import { read, reachable, writableColumns } from '../lib/migrations.js';
import { briefFor } from '../lib/brief.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { who } from './rls-disabled.js';
import { quoteIdent } from '../lib/pgwire.js';

export const CHECK = 'privilege-column-writable';
export const DEFAULT_PROTECTED = ['role', 'is_admin', 'admin', 'plan', 'tier', 'credits', 'balance', 'verified', 'subscription_status', 'stripe_customer_id'];
const ROLES = ['anon', 'authenticated'];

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
  const isP = (t, v) => t?.type === 'punct' && t.value === v;
  const isW = (t, v) => t?.type === 'word' && t.value === v;
  const constant = (t) => t && (t.type === 'string' || t.type === 'number' || (t.type === 'word' && ['true', 'false', 'null'].includes(t.value)));
  const conjuncts = [];
  let cur = [];
  let depth = 0;
  const frames = [];
  for (let k = 0; k < ts.length; k++) {
    const t = ts[k];
    const inSub = frames.includes(true);
    if (isP(t, '(')) { frames.push(isW(ts[k + 1], 'select')); depth++; }
    else if (isP(t, ')')) { frames.pop(); depth--; }
    else if (!inSub && (isW(t, 'or') || isW(t, 'not'))) return false;
    if (depth === 0 && isW(t, 'and')) { conjuncts.push(cur); cur = []; continue; }
    cur.push(t);
  }
  conjuncts.push(cur);
  const wraps = (c) => {
    if (c.length < 2 || !isP(c[0], '(') || !isP(c[c.length - 1], ')') || isW(c[1], 'select')) return false;
    let d = 0;
    for (let k = 0; k < c.length - 1; k++) { if (isP(c[k], '(')) d++; else if (isP(c[k], ')')) d--; if (d === 0) return false; }
    return true;
  };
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
export function judge(p, t, { protectedCols, listFrom, reach, writable, functions, detection = ['static'], extra = () => ({}) }) {
  const findings = [];
  const id = `${t.schema}.${t.name}`;
  const located = Boolean(t.created);
  for (const cmd of ['update', 'insert']) {
    const hits = new Map();
    const policies = new Set();
    const triggered = new Map();
    const blind = new Set();
    for (const role of ROLES) {
      if (!reach(role, cmd)) continue;
      const may = writable(role, cmd);
      const cols = protectedCols.filter((c) => t.columns.has(c) && (may === '*' || may.has(c)));
      if (!cols.length) continue;
      const applies = (x) => (x.cmd === cmd || x.cmd === 'all') && (x.roles.includes(role) || x.roles.includes('public'));
      const checkOf = (x) => x.check ?? (cmd === 'update' ? x.using : null);
      // An insert policy with no check refuses every row (AUZ-06): it lets nothing in.
      const permissive = t.policies.filter((x) => x.permissive && applies(x) && checkOf(x));
      if (!permissive.length) continue;
      const restrictive = t.policies.filter((x) => !x.permissive && applies(x));
      const open = cols.filter((c) => !permissive.every((x) => pins(checkOf(x), c, t.name)) && !restrictive.some((x) => pins(checkOf(x), c, t.name)));
      if (!open.length) continue;
      for (const c of open) hits.set(c, [...(hits.get(c) ?? []), role]);
      // An update filtered on a column also needs a select policy that
      // shows the row; without one it touches nothing [S55], and only an
      // update with no filter gets through.
      if (cmd === 'update' && !t.policies.some((x) => x.permissive && (x.cmd === 'select' || x.cmd === 'all') && (x.roles.includes(role) || x.roles.includes('public')))) blind.add(role);
      for (const x of permissive) if (!open.every((c) => pins(checkOf(x), c, t.name))) policies.add(x);
      for (const tr of t.triggers ?? []) if (open.some((c) => mayReset(functions, tr, cmd, c))) triggered.set(tr.name, tr);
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
    findings.push(finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: trig.length && reset ? 'info' : unseen ? 'warning' : 'error',
      fingerprint: fingerprint(CHECK, p.dir || '.', id, cmd),
      message: `${id} lets ${roles.join(' and ')} ${verb} rows that ${pols.map((x) => `policy "${x.name}"`).join(' and ')} allow, and the ${verb} privilege covers ${cols.join(', ')}, which ${listFrom} names as granting power: ${who(p, roles)} can send ${example} and set ${cols.length === 1 ? 'it' : 'them'} on their own row, since the policy checks which row, not which columns.${unseenNote}${trigger} Revoke ${verb} on the table and grant it on the columns users may change; or pin ${cols.length === 1 ? 'the column' : 'each column'} in the policy's with check.`,
      floor: 'security',
      detection,
      rules: ['INP-03', 'AUZ-06'],
      where: located ? { locations, resources: [{ kind: 'table', name: id }] } : { resources: [{ kind: 'table', name: id }] },
      extension: checked({ strength: 'MUST', cwe: ['CWE-269', 'CWE-915'], top10: ['A01:2025'], supabase: p.dir || '.', table: id, roles, commands: [cmd], columns: cols, policies: pols.map((x) => x.name), ...(trig.length && reset ? { unverified: `a before ${cmd} trigger (${trig.map((x) => x.name).join(', ')}) may reset the columns` } : {}), ...fix, ...extra(cmd, cols) }, id),
    }));
  }
  return findings;
}
