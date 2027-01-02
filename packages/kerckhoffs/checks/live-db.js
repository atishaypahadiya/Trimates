// --live-db (docs/decisions.md D1): what the owner's local Supabase database
// answers about the project in the scanned directory. The connection is
// opened, bounded and closed by the caller (scanLiveDb in bin/kerckhoffs.js);
// this module asks its questions over it.

import { randomUUID } from 'node:crypto';
import { projects } from '../lib/supabase.js';
import { briefFor, ownerColumnOf } from '../lib/brief.js';
import * as functions from './functions.js';
import * as columns from './privilege-columns.js';
import { read as readMigrations } from '../lib/migrations.js';
import { lex } from '../lib/sql.js';
import { quoteIdent } from '../lib/pgwire.js';
import { rollbackUnsafe, touches } from '../lib/rollback.js';
import { reword } from '../lib/said.js';

const older = (functions) => [...functions].map(([id, f]) => [id, { ...f, older: true }]);
const TIMED_OUT = ['57014', '55P03'];

// Every function in the exposed schemas, with what checks/functions.js
// judges: security definer, search_path set, the body and its language,
// whether it returns trigger, and execute and schema usage for each API
// role (has_*_privilege counts PUBLIC's grants and role membership). A
// begin atomic body is kept parsed, not in prosrc, so it is read back with
// pg_get_function_sqlbody: pg_get_functiondef would add the header, whose
// name (has_orders) or parameter defaults (auth.uid()) would read as the
// body asking who is calling.
// Functions an extension owns are left out, as Supabase's own lints leave
// them out: they are not the project's code. A missing API role answers
// false rather than failing the read (has_*_privilege raises 42704).
// Every operator, function and type in these reads is pg_catalog's by name.
// Postgres picks an operator by search_path, and an exact type match in the
// project's schema (public.& (smallint, integer), public.= (oid, regtype))
// beats pg_catalog's after an implicit cast, as does any match once a
// role's or database's search_path puts the project's schema first. The
// reads run outside a transaction as the signed-in role, so such an operator
// would be the project's code run unguarded.
const OP = (o) => `operator(pg_catalog.${o})`;
const [EQ, NE, AND, LIKE, GT] = ['=', '<>', '&', '~~', '>'].map(OP);
const ROLE_EXISTS = `cross join (select exists (select from pg_catalog.pg_roles where rolname ${EQ} 'anon'::pg_catalog.name) as anon,
  exists (select from pg_catalog.pg_roles where rolname ${EQ} 'authenticated'::pg_catalog.name) as authenticated) r`;
const byRole = (fn, args) => functions.ROLES.map((role) => `case when r.${role} then pg_catalog.${fn}('${role}'::pg_catalog.text, ${args}) else false end`).join(', ');
const SCHEMAS = `n.nspname ${EQ} any ($1::pg_catalog.text[])`;
const FUNCTIONS = `select n.nspname, p.proname, p.prosecdef,
  coalesce((select pg_catalog.bool_or(c ${LIKE} 'search\\_path=%'::pg_catalog.text) from pg_catalog.unnest(p.proconfig) as c), false),
  l.lanname, case when p.prosqlbody is null then p.prosrc else pg_catalog.pg_get_function_sqlbody(p.oid) end,
  p.prorettype ${EQ} 'pg_catalog.trigger'::pg_catalog.regtype::pg_catalog.oid,
  ${byRole('has_function_privilege', "p.oid, 'EXECUTE'::pg_catalog.text")},
  ${byRole('has_schema_privilege', "n.oid, 'USAGE'::pg_catalog.text")},
  pg_catalog.pg_get_function_identity_arguments(p.oid)
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid ${EQ} p.pronamespace
join pg_catalog.pg_language l on l.oid ${EQ} p.prolang
${ROLE_EXISTS}
where ${SCHEMAS} and p.prokind ${EQ} 'f'::pg_catalog."char"
  and not exists (select from pg_catalog.pg_depend d where d.classid ${EQ} 'pg_catalog.pg_proc'::pg_catalog.regclass::pg_catalog.oid and d.objid ${EQ} p.oid and d.deptype ${EQ} 'e'::pg_catalog."char")
order by n.nspname, p.proname, p.oid`;

// A text[] literal, each element quoted, so any schema name travels as data.
const textArray = (xs) => `{${xs.map((x) => `"${x.replace(/[\\"]/g, '\\$&')}"`).join(',')}}`;
const bool = (v) => v === 't';
const RANK = { info: 0, warning: 1, error: 2 };

// The project the database is matched to: the only one, or with several the
// one at the root's supabase/, which is the one supabase start runs there.
function projectOf(root, notes) {
  const all = projects(root);
  if (all.length === 1) return all[0];
  if (!all.length) { notes.push('no Supabase project was found, so nothing in the database was compared with it'); return null; }
  const p = all.find((x) => x.dir === 'supabase');
  if (p) { notes.push(`${all.length} Supabase projects were found; the database was compared with supabase/ only`); return p; }
  notes.push(`${all.length} Supabase projects were found and none is at supabase/, so the database was compared with none of them`);
  return null;
}

// { findings, attempts, skipped, read, notes, gaps }: gaps make the report
// partial, notes do not. read holds, by contradictionKey, what the database
// answered on each static error or warning it gives no finding of its own:
// { catalogue, why, unreachable }, where unreachable is case (a) of the
// contradiction rule (settle) and why says what the catalogue showed.
export async function probe(root, { db, brief = null, only = null } = {}) {
  const out = { findings: [], attempts: [], skipped: [], read: new Map(), notes: [], gaps: [] };
  const p = projectOf(root, out.notes);
  if (!p) return out;
  let cat = null;
  const reach = async () => (cat ??= await readReach(db));
  if (!only || functions.CHECKS.some((c) => only.includes(c))) await g03(root, p, db, out, only, reach);
  if (!only || only.includes(CALL_CHECK)) await calls(p, db, out, reach);
  if (!only || only.includes(columns.CHECK)) await g05(root, p, db, out, reach);
  return out;
}

export const contradictionKey = (c) => `${c.check}|${c.fingerprint}`;

// A static finding the database gives none of its own. An info finding is
// never contradicted: it stands, and a note says what the database showed.
function record(s, entry, out) {
  if (RANK[s.severity] > RANK.info) out.read.set(contradictionKey(s), entry);
  else out.notes.push(`the info finding ${s.fingerprint} stands, though ${entry.why}`);
}

// Every routine of that name the catalogue holds, of any kind or owner, or
// null when that read timed out. A name the narrower reads miss may still be
// a routine or relation, which is not "missing".
async function others(reach, pick) {
  try { return pick(await reach()); } catch (e) {
    if (!TIMED_OUT.includes(e.code)) throw e;
    return null;
  }
}

// G03: each function judged by checks/functions.js on the catalogue's values.
// A finding the migrations also give merges with it in scan(); a static
// finding the database gives none of is recorded with what it showed, for
// settle() to decide.
async function g03(root, p, db, out, only, reach) {
  const statics = functions.run(root).findings.filter((s) => {
    const id = s.kerckhoffs.function;
    return (!only || only.includes(s.check)) && s.kerckhoffs.supabase === (p.dir || '.') && p.exposed.includes(id.slice(0, id.indexOf('.')));
  });
  let rows;
  try {
    ({ rows } = await db.execute(FUNCTIONS, [textArray(p.exposed)]));
  } catch (e) {
    if (!TIMED_OUT.includes(e.code)) throw e;
    out.notes.push(`the catalogue read of functions timed out (${e.code}), so no function finding is read live`);
    for (const s of statics) record(s, { catalogue: null, why: `the catalogue read of functions timed out (${e.code})`, unreachable: false }, out);
    return;
  }
  const read = new Map();
  const undecided = new Map();
  // The catalogue read gives no argument names and no policies, and only the
  // exposed schemas: a body from the migrations may be older than what runs.
  const written = readMigrations(root, p);
  const functionsIn = new Map([...older(written.functions), ...rows.map((r) => [`${r[0]}.${r[1]}`, { language: r[4], body: r[5], overloaded: rows.some((o) => o !== r && o[0] === r[0] && o[1] === r[1]) }])]);
  const tablesIn = [...written.tables.values(), written.storage.objects];
  for (const [schema, name, prosecdef, searchPath, language, body, trigger, exA, exU, usA, usU, args] of rows) {
    const id = `${schema}.${name}`;
    const catalogue = { prosecdef: bool(prosecdef), searchPath: bool(searchPath), execute: { anon: bool(exA), authenticated: bool(exU) }, usage: { anon: bool(usA), authenticated: bool(usU) } };
    const f = { schema, name, definer: catalogue.prosecdef, searchPath: catalogue.searchPath, trigger: bool(trigger), language, body, args: written.functions.get(id)?.args, returns: written.functions.get(id)?.returns };
    const roles = functions.ROLES.filter((r) => catalogue.execute[r] && catalogue.usage[r]);
    if (!read.has(id)) read.set(id, []);
    read.get(id).push({ catalogue, trigger: f.trigger, args });
    try {
      const r = functions.judge(p, f, roles, { where: { resources: [{ kind: 'function', name: id }] }, detection: ['live'], extra: { liveDb: { catalogue, attempts: [] } }, functions: functionsIn, tables: tablesIn });
      if (r.note) {
        out.notes.push(r.note);
        undecided.set(`function-definer-exposed|${id}`, `the database's ${id} has a body in ${language ?? 'a form'} that is not read`);
      }
      // Overloads share a name and so a fingerprint: the most severe stands.
      for (const lf of r.findings) {
        const i = out.findings.findIndex((x) => x.fingerprint === lf.fingerprint);
        if (i < 0) out.findings.push(lf);
        else if (RANK[lf.severity] > RANK[out.findings[i].severity]) out.findings[i] = lf;
      }
    } catch (e) {
      out.gaps.push(`--live-db: ${id} in the database could not be judged (${e.message})`);
      for (const c of functions.CHECKS) undecided.set(`${c}|${id}`, `${id} in the database could not be judged (${e.message})`);
    }
  }
  const live = new Set(out.findings.map((f) => f.fingerprint));
  for (const s of statics) {
    if (live.has(s.fingerprint)) continue;
    const id = s.kerckhoffs.function;
    const overloads = read.get(id);
    // Overloads each answer for themselves; the first stands for the name,
    // and the reason names each.
    const catalogue = overloads?.[0].catalogue ?? null;
    const held = undecided.get(`${s.check}|${id}`);
    if (held) { record(s, { catalogue, why: held, unreachable: false }, out); continue; }
    if (!overloads) {
      const kinds = await others(reach, (cat) => cat.fns.filter((x) => x.id === id));
      if (kinds === null) record(s, { catalogue, why: `the database has no plain function ${id} of the project's, and whether it has another routine of that name couldn't be read (timed out)`, unreachable: false }, out);
      else if (kinds.length) record(s, { catalogue, why: `the database's ${id} is ${kinds.map((x) => (x.extension ? 'an extension\'s function' : KIND_NAME[x.kind] ? `a ${KIND_NAME[x.kind]}` : 'not a plain function')).join(' and ')}`, unreachable: false }, out);
      else record(s, { catalogue, why: `the database has no function ${id}`, unreachable: true }, out);
      continue;
    }
    record(s, { catalogue, ...why(s, id, overloads) }, out);
  }
}

const KIND_NAME = { p: 'procedure', a: 'aggregate', w: 'window function' };

// What the database says of each function named id, since none of them
// earned this finding. Case (a): every overload is out of reach of every
// role the finding names, by execute or by schema usage. A finding that
// names no role (function-search-path) is never out of reach this way.
function why(s, id, read) {
  const roles = s.kerckhoffs.roles ?? [];
  const shut = (c) => roles.length > 0 && (!roles.some((r) => c.execute[r]) || !roles.some((r) => c.usage[r]));
  const reasons = read.map(({ catalogue: c, trigger }) => {
    if (shut(c)) return `may not be called by ${roles.join(' or ')} (execute: ${roles.map((r) => `${r} ${c.execute[r]}`).join(', ')}; usage on its schema: ${roles.map((r) => `${r} ${c.usage[r]}`).join(', ')})`;
    if (!c.prosecdef) return 'is security invoker';
    if (s.check === 'function-search-path') return 'sets search_path';
    if (!functions.ROLES.some((r) => c.execute[r] && c.usage[r])) return `may be called by neither anon nor authenticated (execute: anon ${c.execute.anon}, authenticated ${c.execute.authenticated}; usage on its schema: anon ${c.usage.anon}, authenticated ${c.usage.authenticated})`;
    if (trigger) return 'returns trigger';
    return 'has a body that asks who is calling or touches no table';
  });
  const unreachable = read.every(({ catalogue }) => shut(catalogue));
  if (read.length === 1) return { why: `the database says ${id} ${reasons[0]}`, unreachable };
  return { why: `the database has ${read.length} functions named ${id}, and none is flagged: ${read.map(({ args }, i) => `${id}(${args}) ${reasons[i]}`).join('; ')}`, unreachable };
}

// G05's reads. Every table in the exposed schemas, with row-level security on
// or off (off is said in a contradiction, never judged), schema usage and
// any-column privilege per API role and command; every column of a table with
// it on, with update and insert per API role (has_column_privilege counts a
// table-wide grant, a column grant and PUBLIC's); their policies, roles as
// JSON so any name reads back; and their before row triggers that fire in an
// ordinary session (tgenabled O or A), with the columns an update of names
// and the function's prosrc.
const TEXT = (v) => `'${v}'::pg_catalog.text`;
const RELKIND = `c.relkind ${EQ} any ('{r,p}'::pg_catalog."char"[])`;
const TABLES = `select n.nspname, c.relname, c.relrowsecurity,
  ${byRole('has_schema_privilege', `n.oid, ${TEXT('USAGE')}`)},
  ${byRole('has_any_column_privilege', `c.oid, ${TEXT('UPDATE')}`)},
  ${byRole('has_any_column_privilege', `c.oid, ${TEXT('INSERT')}`)}
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid ${EQ} c.relnamespace
${ROLE_EXISTS}
where ${SCHEMAS} and ${RELKIND}
order by n.nspname, c.relname`;
const COLUMNS = `select n.nspname, c.relname, a.attname,
  ${byRole('has_column_privilege', `c.oid, a.attnum, ${TEXT('UPDATE')}`)},
  ${byRole('has_column_privilege', `c.oid, a.attnum, ${TEXT('INSERT')}`)}
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid ${EQ} c.relnamespace
join pg_catalog.pg_attribute a on a.attrelid ${EQ} c.oid and a.attnum ${GT} 0::pg_catalog.int2 and not a.attisdropped
${ROLE_EXISTS}
where ${SCHEMAS} and ${RELKIND} and c.relrowsecurity
order by n.nspname, c.relname, a.attnum`;
const POLICIES = `select p.schemaname, p.tablename, p.policyname, p.permissive, pg_catalog.array_to_json(p.roles)::pg_catalog.text, p.cmd, p.qual, p.with_check
from pg_catalog.pg_policies p
where p.schemaname ${EQ} any ($1::pg_catalog.text[])
order by p.schemaname, p.tablename, p.policyname`;
// tgtype's bits (pg_trigger.h): 1 row, 2 before, 4 insert, 16 update, 64 instead.
const BIT = (b) => `(t.tgtype::pg_catalog.int4 ${AND} ${b}) ${NE} 0`;
const TRIGGERS = `select n.nspname, c.relname, t.tgname, ${BIT(4)}, ${BIT(16)},
  pg_catalog.array_to_json(array(select a.attname from pg_catalog.unnest(t.tgattr::pg_catalog.int2[]) as k join pg_catalog.pg_attribute a on a.attrelid ${EQ} t.tgrelid and a.attnum ${EQ} k))::pg_catalog.text,
  t.tgfoid::pg_catalog.text, f.prosrc
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid ${EQ} t.tgrelid
join pg_catalog.pg_namespace n on n.oid ${EQ} c.relnamespace
join pg_catalog.pg_proc f on f.oid ${EQ} t.tgfoid
where ${SCHEMAS} and c.relrowsecurity and not t.tgisinternal
  and ${BIT(1)} and ${BIT(2)} and not ${BIT(64)} and t.tgenabled ${EQ} any ('{O,A}'::pg_catalog."char"[])
order by n.nspname, c.relname, t.tgname`;

// G05: each table with row-level security on, judged by
// checks/privilege-columns.js on the catalogue's privileges, its policies'
// text as Postgres writes it back, and its triggers' bodies. A static finding
// the database gives none of is recorded with what it showed, for settle()
// to decide.
async function g05(root, p, db, out, reach) {
  const prot = columns.protectedFor(root, p);
  const schemas = [textArray(p.exposed)];
  const reads = {};
  try {
    for (const [k, sql] of Object.entries({ tables: TABLES, columns: COLUMNS, policies: POLICIES, triggers: TRIGGERS })) reads[k] = (await db.execute(sql, schemas)).rows;
  } catch (e) {
    if (!TIMED_OUT.includes(e.code)) throw e;
    out.notes.push(`the catalogue read of tables timed out (${e.code}), so no privilege-column finding is read live`);
    for (const s of columns.run(root).findings) {
      const id = s.kerckhoffs.table;
      if (s.kerckhoffs.supabase === (p.dir || '.') && p.exposed.includes(id.slice(0, id.indexOf('.')))) record(s, { catalogue: null, why: `the catalogue read of tables timed out (${e.code})`, unreachable: false }, out);
    }
    return;
  }
  const tables = new Map();
  for (const [schema, name, rls, usA, usU, upA, upU, inA, inU] of reads.tables) {
    tables.set(`${schema}.${name}`, {
      schema, name, rls: bool(rls), columns: new Set(), privileges: new Map(), policies: [], triggers: [],
      usage: { anon: bool(usA), authenticated: bool(usU) },
      any: { update: { anon: bool(upA), authenticated: bool(upU) }, insert: { anon: bool(inA), authenticated: bool(inU) } },
    });
  }
  for (const [schema, name, col, upA, upU, inA, inU] of reads.columns) {
    const t = tables.get(`${schema}.${name}`);
    if (!t) continue;
    t.columns.add(col);
    t.privileges.set(col, { update: { anon: bool(upA), authenticated: bool(upU) }, insert: { anon: bool(inA), authenticated: bool(inU) } });
  }
  const undecided = new Map();
  const fail = (id, e) => {
    out.gaps.push(`--live-db: ${id} in the database could not be judged (${e.message})`);
    undecided.set(id, `${id} in the database could not be judged (${e.message})`);
  };
  for (const [schema, name, policy, permissive, roles, cmd, qual, check] of reads.policies) {
    const id = `${schema}.${name}`;
    const t = tables.get(id);
    if (!t?.rls) continue;
    try {
      t.policies.push({ name: policy, permissive: permissive === 'PERMISSIVE', cmd: cmd.toLowerCase(), roles: JSON.parse(roles), using: qual === null ? null : lex(qual), check: check === null ? null : lex(check), text: [qual, check].filter((x) => x !== null) });
    } catch (e) { fail(id, e); }
  }
  const bodies = new Map();
  for (const [schema, name, trigger, onInsert, onUpdate, cols, fn, body] of reads.triggers) {
    const t = tables.get(`${schema}.${name}`);
    if (!t) continue;
    const of = JSON.parse(cols);
    const events = [...(bool(onInsert) ? [{ event: 'insert', columns: null }] : []), ...(bool(onUpdate) ? [{ event: 'update', columns: of.length ? of : null }] : [])];
    t.triggers.push({ name: trigger, timing: 'before', events, function: fn });
    bodies.set(fn, { body });
  }
  const live = new Set();
  const written = readMigrations(root, p);
  // The columns of a table with row-level security off are not read.
  const about = { ...columns.aboutOf(written), older: true, columns: (id) => (tables.get(id)?.columns.size ? tables.get(id).columns : undefined) };
  for (const [id, t] of tables) {
    if (!t.rls || undecided.has(id)) continue;
    const reach = (role, cmd) => t.usage[role] && t.any[cmd][role];
    const writable = (role, cmd) => new Set([...t.privileges].filter(([, v]) => v[cmd][role]).map(([c]) => c));
    const catalogue = (cols) => columnCatalogue(t, cols);
    try {
      for (const lf of columns.judge(p, t, {
        protectedCols: prot.cols,
        listFrom: prot.from,
        reach,
        writable,
        functions: new Map([...older(written.functions), ...bodies]),
        about,
        detection: ['live'],
        extra: (cmd, cols) => ({ liveDb: { catalogue: catalogue(cols), attempts: [] } }),
      })) {
        out.findings.push(lf);
        live.add(lf.fingerprint);
      }
    } catch (e) { fail(id, e); }
  }
  await writes(root, p, db, out, [...tables.values()].filter((t) => t.rls), prot.cols, reach);
  for (const s of columns.run(root).findings) {
    const id = s.kerckhoffs.table;
    if (s.kerckhoffs.supabase !== (p.dir || '.') || live.has(s.fingerprint) || !p.exposed.includes(id.slice(0, id.indexOf('.')))) continue;
    const t = tables.get(id);
    // Column privileges are read only on a table with row-level security
    // on; with it off, or none of the columns there, nothing was answered.
    const present = s.kerckhoffs.columns.filter((col) => t?.rls && t.columns.has(col));
    const catalogue = present.length ? columnCatalogue(t, present) : null;
    if (undecided.has(id)) { record(s, { catalogue, why: undecided.get(id), unreachable: false }, out); continue; }
    if (!t) {
      const rels = await others(reach, (cat) => cat.rels.filter((r) => r.id === id));
      if (rels === null) record(s, { catalogue, why: `the database has no table ${id}, and whether it has another relation of that name couldn't be read (timed out)`, unreachable: false }, out);
      else if (rels.length) record(s, { catalogue, why: `the database's ${id} is ${rels.map((r) => REL_NAME[r.kind] ?? 'not a table').join(' and ')}`, unreachable: false }, out);
      else record(s, { catalogue, why: `the database has no table ${id}`, unreachable: true }, out);
      continue;
    }
    record(s, { catalogue, ...whyColumns(id, s.kerckhoffs, t) }, out);
  }
}

const REL_NAME = { v: 'a view', m: 'a materialized view', f: 'a foreign table' };

function columnCatalogue(t, cols) {
  const any = (cmd, role) => cols.some((c) => t.privileges.get(c)?.[cmd][role] === true);
  return {
    update: { anon: any('update', 'anon'), authenticated: any('update', 'authenticated') },
    insert: { anon: any('insert', 'anon'), authenticated: any('insert', 'authenticated') },
    policies: t.policies.map((x) => ({ cmd: x.cmd, roles: x.roles, permissive: x.permissive })),
  };
}

const ownWrite = (k) => (a) => a.check === columns.CHECK && k.commands.includes(a.kind) && k.columns.some((col) => a.target === `${k.table}.${col}`);

// Why the database bears out no finding on table t for the static finding's
// command and columns: the first rule of checks/privilege-columns.js the
// catalogue fails. Case (a): each column is missing, or no role the finding
// names holds the column privilege for the command. Row-level security off
// is never case (a): the columns are then readable and writable as granted,
// and their privileges were not read.
function whyColumns(id, k, t) {
  const cmd = k.commands[0];
  const cols = k.columns;
  const roles = k.roles ?? [];
  if (!t.rls) return { why: `row-level security is off on ${id} in the database, so no column of it was judged or tried`, unreachable: false };
  const absent = cols.filter((c) => !t.columns.has(c));
  const present = cols.filter((c) => t.columns.has(c));
  const shut = present.filter((c) => roles.length > 0 && !roles.some((r) => t.privileges.get(c)[cmd][r]));
  if (absent.length + shut.length === cols.length) {
    const parts = [absent.length ? `has no column ${absent.join(', ')}` : '', shut.length ? `gives ${roles.join(' and ')} no ${cmd} privilege on ${shut.join(', ')}` : ''];
    return { why: `the database's ${id} ${parts.filter(Boolean).join(', and ')}`, unreachable: true };
  }
  const holders = functions.ROLES.filter((r) => t.usage[r] && present.some((c) => t.privileges.get(c)[cmd][r]));
  if (!holders.length) return { why: `the database says neither anon nor authenticated may ${cmd} ${present.join(', ')} on ${id}`, unreachable: false };
  const admits = t.policies.some((x) => x.permissive && (x.cmd === cmd || x.cmd === 'all') && holders.some((r) => x.roles.includes(r) || x.roles.includes('public')) && (x.check ?? (cmd === 'update' || x.cmd === 'all' ? x.using : null)));
  if (!admits) return { why: `the database has no permissive ${cmd} policy on ${id} that admits ${holders.join(' or ')}`, unreachable: false };
  return { why: `the database's ${cmd} policies on ${id} pin ${present.join(', ')}`, unreachable: false };
}

// G03's attempts: each function in the exposed schemas is called as anon and
// as authenticated, each time in a transaction that is always rolled back.
// What a call can reach is read from the catalogue first: every routine,
// relation, column default, trigger, foreign key and policy outside the
// system schemas, as the connecting role sees them. A function is called
// only when nothing it reaches has a reason in rollbackUnsafe: its body, the
// functions it calls, the triggers, defaults and policies of the tables it
// writes or reads, the tables a foreign key cascades to and the tables under
// a view.
// Defaults, policies, views, constraints, index expressions, trigger WHEN
// conditions and domains are read from their stored node trees, never with
// pg_get_expr or pg_get_viewdef: those open the relation, so a table another
// session has locked would stop the whole read. A tree names what it calls by
// function oid, or by operator oid (an operator in a row comparison, a sort
// or a group is kept only as one), and what it reads by relation oid.
const CALL_CHECK = 'function-definer-exposed';
const NS = (n) => `not (${n}.nspname ${EQ} any ('{pg_catalog,information_schema}'::pg_catalog.name[])) and not (${n}.nspname ${LIKE} 'pg\\_%'::pg_catalog.text)`;
const USER_NS = NS('n');
const TYPE_OID = (t) => `'pg_catalog.${t}'::pg_catalog.regtype::pg_catalog.oid`;
const OWNED_BY_EXTENSION = `exists (select from pg_catalog.pg_depend d where d.classid ${EQ} 'pg_catalog.pg_proc'::pg_catalog.regclass::pg_catalog.oid and d.objid ${EQ} p.oid and d.deptype ${EQ} 'e'::pg_catalog."char")`;
const IN_USER_NS = (rel) => `join pg_catalog.pg_class c on c.oid ${EQ} ${rel}
join pg_catalog.pg_namespace n on n.oid ${EQ} c.relnamespace
where ${USER_NS}`;
const CAT = (...xs) => xs.map((x) => `coalesce(${x}::pg_catalog.text, ''::pg_catalog.text)`).join(` ${OP('||')} `);
const MATCHES = (tree, field) => `pg_catalog.regexp_matches(${tree}, ':(?:${field}) ([0-9]+)'::pg_catalog.text, 'g'::pg_catalog.text) as m`;
const FN_OIDS = (tree) => `select m[1]::pg_catalog.oid as o from ${MATCHES(tree, 'funcid|opfuncid|aggfnoid|winfnoid')}
  union select x.oprcode::pg_catalog.oid from pg_catalog.regexp_matches(${tree}, ':(?:opnos?|sortop|eqop) (?:\\(o )?([0-9][0-9 ]*)'::pg_catalog.text, 'g'::pg_catalog.text) as m
    cross join pg_catalog.unnest(pg_catalog.string_to_array(pg_catalog.btrim(m[1]), ' '::pg_catalog.text)) as u
    join pg_catalog.pg_operator x on x.oid ${EQ} u::pg_catalog.oid`;
const PROCS = (oids) => `coalesce((select pg_catalog.json_agg(pg_catalog.json_build_array(fn.nspname, f.proname, f.oid::pg_catalog.text))
  from pg_catalog.pg_proc f
  join pg_catalog.pg_namespace fn on fn.oid ${EQ} f.pronamespace
  where f.oid ${EQ} any (array(${oids})))::pg_catalog.text, '[]'::pg_catalog.text)`;
const TREE_CALLS = (tree) => PROCS(FN_OIDS(tree));
const TREE_RELS = (tree) => `coalesce((select pg_catalog.json_agg(m[1]) from ${MATCHES(tree, 'relid')})::pg_catalog.text, '[]'::pg_catalog.text)`;
const VIEW_TREE = `(select w.ev_action::pg_catalog.text from pg_catalog.pg_rewrite w where w.ev_class ${EQ} c.oid and w.rulename ${EQ} '_RETURN'::pg_catalog.name)`;
const POLICY_TREE = CAT('y.polqual', 'y.polwithcheck');
const INDEX_TREE = CAT('i.indexprs', 'i.indpred');
const TYPE_TREE = CAT('t.typdefaultbin', `(select pg_catalog.string_agg(k.conbin::pg_catalog.text, ' '::pg_catalog.text) from pg_catalog.pg_constraint k where k.contypid ${EQ} t.oid)`);
const REACH = {
  routines: `select p.oid::pg_catalog.text, n.nspname, p.proname, p.prokind, l.lanname,
  case when ${OWNED_BY_EXTENSION} then null when p.prosqlbody is null then p.prosrc else pg_catalog.pg_get_function_sqlbody(p.oid) end,
  ${OWNED_BY_EXTENSION}, p.pronargs ${GT} p.pronargdefaults, p.proretset,
  p.prorettype ${EQ} ${TYPE_OID('trigger')} or p.prorettype ${EQ} ${TYPE_OID('event_trigger')},
  p.prorettype ${EQ} ${TYPE_OID('record')} and p.proallargtypes is null,
  pg_catalog.pg_get_function_identity_arguments(p.oid),
  ${TREE_CALLS('p.proargdefaults::pg_catalog.text')}, ${TREE_RELS('p.proargdefaults::pg_catalog.text')},
  p.prorettype ${EQ} ${TYPE_OID('record')} or exists (select from pg_catalog.pg_type t where t.oid ${EQ} p.prorettype and t.typtype ${EQ} 'c'::pg_catalog."char"),
  p.prorettype::pg_catalog.oid::pg_catalog.text ${OP('||')} ' '::pg_catalog.text ${OP('||')} pg_catalog.array_to_string(p.proargtypes::pg_catalog.oid[], ' '::pg_catalog.text)
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid ${EQ} p.pronamespace
join pg_catalog.pg_language l on l.oid ${EQ} p.prolang
where ${USER_NS}
order by n.nspname, p.proname, p.oid`,
  relations: `select c.oid::pg_catalog.text, n.nspname, c.relname, c.relkind,
  exists (select from pg_catalog.pg_rewrite w where w.ev_class ${EQ} c.oid and w.ev_type ${NE} '1'::pg_catalog."char"),
  ${TREE_CALLS(VIEW_TREE)}, ${TREE_RELS(VIEW_TREE)}
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid ${EQ} c.relnamespace
where ${USER_NS} and c.relkind ${EQ} any ('{r,p,v,m,f}'::pg_catalog."char"[])`,
  defaults: `select a.attrelid::pg_catalog.text, a.attname, a.attidentity ${NE} ''::pg_catalog."char", a.attgenerated ${NE} ''::pg_catalog."char",
  ${TREE_CALLS('d.adbin::pg_catalog.text')}, ${TREE_RELS('d.adbin::pg_catalog.text')}
from pg_catalog.pg_attribute a
left join pg_catalog.pg_attrdef d on d.adrelid ${EQ} a.attrelid and d.adnum ${EQ} a.attnum
${IN_USER_NS('a.attrelid')} and a.attnum ${GT} 0::pg_catalog.int2 and not a.attisdropped
  and (a.attidentity ${NE} ''::pg_catalog."char" or d.oid is not null)`,
  triggers: `select t.tgrelid::pg_catalog.text, t.tgname, t.tgfoid::pg_catalog.text, fn.nspname, f.proname, ${[4, 8, 16, 32].map(BIT).join(', ')},
  ${TREE_CALLS('t.tgqual::pg_catalog.text')}, ${TREE_RELS('t.tgqual::pg_catalog.text')}
from pg_catalog.pg_trigger t
join pg_catalog.pg_proc f on f.oid ${EQ} t.tgfoid
join pg_catalog.pg_namespace fn on fn.oid ${EQ} f.pronamespace
${IN_USER_NS('t.tgrelid')} and not t.tgisinternal and t.tgenabled ${NE} 'D'::pg_catalog."char"`,
  children: `select i.inhparent::pg_catalog.text, i.inhrelid::pg_catalog.text
from pg_catalog.pg_inherits i
${IN_USER_NS('i.inhrelid')}`,
  operators: `select o.oprname, o.oprcode::pg_catalog.oid::pg_catalog.text
from pg_catalog.pg_operator o
join pg_catalog.pg_namespace n on n.oid ${EQ} o.oprnamespace
where ${USER_NS} and o.oprcode::pg_catalog.oid ${NE} 0::pg_catalog.oid`,
  casts: `select k.castfunc::pg_catalog.text
from pg_catalog.pg_cast k
join pg_catalog.pg_proc p on p.oid ${EQ} k.castfunc
join pg_catalog.pg_namespace n on n.oid ${EQ} p.pronamespace
where ${USER_NS}`,
  keys: `select k.confrelid::pg_catalog.text, k.conrelid::pg_catalog.text, k.confupdtype, k.confdeltype
from pg_catalog.pg_constraint k
${IN_USER_NS('k.conrelid')} and k.contype ${EQ} 'f'::pg_catalog."char"`,
  policies: `select y.polrelid::pg_catalog.text, y.polname, ${TREE_CALLS(POLICY_TREE)}, ${TREE_RELS(POLICY_TREE)}
from pg_catalog.pg_policy y
${IN_USER_NS('y.polrelid')}`,
  // Check and exclusion constraints, and a foreign key's equality operators,
  // which run on a write to either of its tables.
  constraints: `select k.conrelid::pg_catalog.text, k.confrelid::pg_catalog.text, k.conname,
  ${PROCS(`${FN_OIDS('k.conbin::pg_catalog.text')}
    union select x.oprcode::pg_catalog.oid from pg_catalog.unnest(k.conexclop ${OP('||')} k.conpfeqop ${OP('||')} k.conppeqop ${OP('||')} k.conffeqop) as e
    join pg_catalog.pg_operator x on x.oid ${EQ} e`)},
  ${TREE_RELS('k.conbin::pg_catalog.text')}
from pg_catalog.pg_constraint k
${IN_USER_NS('k.conrelid')} and k.contype ${EQ} any ('{c,x,f}'::pg_catalog."char"[])`,
  // Index expressions and predicates, and the support functions of operator
  // classes the project defines: a write evaluates them all.
  indexes: `select i.indrelid::pg_catalog.text, (select x.relname from pg_catalog.pg_class x where x.oid ${EQ} i.indexrelid),
  ${PROCS(`${FN_OIDS(INDEX_TREE)}
    union select ap.amproc::pg_catalog.oid from pg_catalog.unnest(i.indclass::pg_catalog.oid[]) as u
    join pg_catalog.pg_opclass oc on oc.oid ${EQ} u
    join pg_catalog.pg_amproc ap on ap.amprocfamily ${EQ} oc.opcfamily
    join pg_catalog.pg_proc pp on pp.oid ${EQ} ap.amproc
    join pg_catalog.pg_namespace pn on pn.oid ${EQ} pp.pronamespace
    where ${NS('pn')}`)},
  ${TREE_RELS(INDEX_TREE)}
from pg_catalog.pg_index i
${IN_USER_NS('i.indrelid')}`,
  types: `select t.oid::pg_catalog.text, n.nspname, t.typname, t.typbasetype::pg_catalog.oid::pg_catalog.text, t.typelem::pg_catalog.oid::pg_catalog.text, t.typrelid::pg_catalog.oid::pg_catalog.text,
  ${TREE_CALLS(TYPE_TREE)}, ${TREE_RELS(TYPE_TREE)}
from pg_catalog.pg_type t
join pg_catalog.pg_namespace n on n.oid ${EQ} t.typnamespace
where ${USER_NS}`,
  columnTypes: `select a.attrelid::pg_catalog.text, a.atttypid::pg_catalog.oid::pg_catalog.text
from pg_catalog.pg_attribute a
join pg_catalog.pg_type t on t.oid ${EQ} a.atttypid
join pg_catalog.pg_namespace tn on tn.oid ${EQ} t.typnamespace
${IN_USER_NS('a.attrelid')} and ${NS('tn')} and a.attnum ${GT} 0::pg_catalog.int2 and not a.attisdropped`,
};
export { REACH };

async function readReach(db) {
  const rows = {};
  for (const [k, sql] of Object.entries(REACH)) rows[k] = (await db.execute(sql)).rows;
  const tree = (calls, rels) => ({ calls: JSON.parse(calls ?? '[]'), rels: JSON.parse(rels ?? '[]') });
  const fns = rows.routines.map(([oid, schema, name, kind, language, body, ext, needsArgs, retset, trigger, record, args, argCalls, argRels, composite, types]) => ({
    oid, schema, name, id: `${schema}.${name}`, kind, language, body, args, argDefaults: tree(argCalls, argRels),
    extension: bool(ext), needsArgs: bool(needsArgs), retset: bool(retset), trigger: bool(trigger), record: bool(record),
    composite: bool(composite), types: String(types ?? '').split(' ').filter(Boolean),
  }));
  const rels = new Map(rows.relations.map(([oid, schema, name, kind, rules, calls, read]) => [oid, {
    oid, schema, name, id: `${schema}.${name}`, kind, rules: bool(rules), view: kind === 'v' ? tree(calls, read) : null,
    defaults: [], triggers: [], policies: [], referencedBy: [], children: [], constraints: [], indexes: [],
  }]));
  for (const [rel, column, identity, generated, calls, read] of rows.defaults) rels.get(rel)?.defaults.push({ column, identity: bool(identity), generated: bool(generated), ...tree(calls, read) });
  for (const [rel, name, fn, fnSchema, fnName, ins, del, upd, trunc, whenCalls, whenRels] of rows.triggers) {
    const events = [['insert', ins], ['delete', del], ['update', upd], ['truncate', trunc]].filter(([, on]) => bool(on)).map(([e]) => e);
    rels.get(rel)?.triggers.push({ name, fn, fnSchema, fnName, events, when: tree(whenCalls, whenRels) });
  }
  for (const [parent, child] of rows.children) if (rels.has(parent) && rels.has(child)) rels.get(parent).children.push(rels.get(child));
  for (const [to, from, onUpdate, onDelete] of rows.keys) if (rels.has(to) && rels.has(from)) rels.get(to).referencedBy.push({ rel: rels.get(from), onUpdate, onDelete });
  for (const [rel, name, calls, read] of rows.policies) rels.get(rel)?.policies.push({ name, ...tree(calls, read) });
  for (const [rel, other, name, calls, read] of rows.constraints) for (const r of new Set([rel, other])) rels.get(r)?.constraints.push({ name, ...tree(calls, read) });
  for (const [rel, name, calls, read] of rows.indexes) rels.get(rel)?.indexes.push({ name, ...tree(calls, read) });
  const types = new Map(rows.types.map(([oid, schema, name, base, elem, relid, calls, read]) => [oid, { oid, id: `${schema}.${name}`, name, base, elem, relid, ...tree(calls, read) }]));
  const columnTypes = new Map();
  for (const [rel, type] of rows.columnTypes) columnTypes.set(rel, [...(columnTypes.get(rel) ?? []), type]);
  const typesByName = new Map();
  for (const t of types.values()) typesByName.set(lower(t.name), [...(typesByName.get(lower(t.name)) ?? []), t]);
  const all = [...rels.values()];
  const byOid = new Map(fns.map((f) => [f.oid, f]));
  const operators = rows.operators.map(([op, fn]) => ({ op, fn: byOid.get(fn) })).filter((o) => o.fn);
  const casts = rows.casts.map(([fn]) => byOid.get(fn)).filter(Boolean);
  return { fns, byOid, rels: all, relByOid: rels, operators, casts, types, typesByName, columnTypes, foreign: all.filter((r) => r.kind === 'f').map((r) => r.id) };
}

const lower = (s) => String(s).toLowerCase();
const named = (list, schema, name) => list.filter((x) => lower(x.name) === name && (!schema || lower(x.schema) === schema));
const VERB = { insert: 'inserts into', update: 'updates', delete: 'deletes from', truncate: 'truncates', merge: 'merges into' };
const FIRES = { insert: ['insert'], update: ['update'], delete: ['delete'], truncate: ['truncate'], merge: ['insert', 'update', 'delete'] };
const TABLE_KINDS = ['r', 'p', 'm', 'f'];

// Everything one statement reaches: { reasons, tables, truncated }. Reasons
// name the path to what a rollback can't undo ("calls public.f, which
// inserts into public.t, where its column id draws a sequence (identity)").
function reachOf(cat) {
  const r = { reasons: [], tables: new Map(), truncated: new Map() };
  const seen = new Set();
  const first = (k) => !seen.has(k) && Boolean(seen.add(k));
  const then = (via, step) => (via ? `${via}, which ${step}` : step);
  const say = (via, why) => {
    const s = via ? `${via}, where ${why}` : why;
    if (!r.reasons.includes(s)) r.reasons.push(s);
  };
  const touch = (rel) => { if (TABLE_KINDS.includes(rel.kind)) r.tables.set(rel.id, rel); };
  // A function with no body to read here, built in or an extension's, is
  // judged by its name, as rollbackUnsafe judges dblink_exec or net.http_post.
  const byName = (schema, name, via) => {
    for (const why of rollbackUnsafe(`select ${quoteIdent(schema)}.${quoteIdent(name)}()`, 'sql')) say(via, why);
  };
  const body = (text, language, via) => {
    for (const why of rollbackUnsafe(text, language, { foreignTables: cat.foreign })) say(via, why);
    const t = touches(text, language);
    for (const c of t.calls) for (const f of named(cat.fns, c.schema, c.name)) enter(f, then(via, `calls ${f.id}`));
    for (const o of cat.operators) if (t.ops.includes(o.op)) enter(o.fn, then(via, `uses the operator ${o.op}, which runs ${o.fn.id}`));
    for (const w of t.writes) {
      const targets = named(cat.rels, w.schema, w.table);
      const shown = `${w.schema ? `${w.schema}.` : ''}${w.table}`;
      if (!targets.length) say(then(via, `${VERB[w.kind]} ${shown}`), 'the catalogue shows no such table, so what the write reaches can\'t be read');
      for (const x of targets) write(x, w.kind, w.columns, then(via, `${VERB[w.kind]} ${x.id}`));
    }
    for (const x of t.reads) for (const rel of named(cat.rels, x.schema, x.table)) read(rel, then(via, `reads ${rel.id}`));
    // A cast or a variable of a domain runs the domain's checks. Any word
    // that is a type's name counts, which follows more, never less.
    for (const n of t.names) for (const ty of cat.typesByName?.get(n) ?? []) type(ty.oid, then(via, 'names the type'));
  };
  // A call that leaves out an argument runs that argument's default; its
  // arguments and its result are coerced to their types, domains included.
  const enter = (f, via) => {
    if (f.extension) byName(f.schema, f.name, via);
    else if (first(`f${f.oid}`)) {
      tree(f.argDefaults, via ? `${via}, whose argument defaults` : 'its argument defaults');
      for (const oid of f.types ?? []) type(oid, via ? `${via}, whose argument or result type` : 'its argument or result type');
      body(f.body ?? '', f.language, via);
    }
  };
  const type = (oid, via) => {
    const t = cat.types?.get(oid);
    if (!t || !first(`t${oid}`)) return;
    tree(t, `${via} ${t.id}, whose check or default`);
    for (const next of [t.base, t.elem]) if (next && next !== '0') type(next, via);
    for (const c of cat.columnTypes?.get(t.relid) ?? []) type(c, via);
  };
  const tree = (e, via) => {
    for (const [schema, name, oid] of e.calls) {
      const f = cat.byOid.get(oid);
      if (f) enter(f, then(via, `calls ${f.id}`));
      else byName(schema, name, via);
    }
    for (const oid of e.rels) if (cat.relByOid.has(oid)) read(cat.relByOid.get(oid), then(via, `reads ${cat.relByOid.get(oid).id}`));
  };
  const policies = (rel, via) => {
    for (const p of rel.policies) if (first(`p${rel.oid}|${p.name}`)) tree(p, `${via}, under its policy ${JSON.stringify(p.name)}`);
  };
  const read = (rel, via) => {
    if (!first(`r${rel.oid}`)) return;
    touch(rel);
    policies(rel, via);
    if (rel.view) tree({ calls: rel.view.calls, rels: rel.view.rels.filter((o) => o !== rel.oid) }, via);
  };
  const defaults = (rel, via, which) => {
    for (const d of rel.defaults) if (which(d)) tree(d, `${via}, whose column ${d.column} ${d.generated ? 'is generated' : 'has a default'}`);
  };
  const write = (rel, kind, cols, via) => {
    if (!first(`w${rel.oid}|${kind}|${cols}`)) return;
    touch(rel);
    if (rel.rules) say(via, `a rule on ${rel.id} rewrites the write, and rules are not read`);
    if (rel.kind === 'f') say(via, `${rel.id} is a foreign table, which the remote side keeps`);
    if (kind === 'truncate') r.truncated.set(rel.id, rel);
    const inserts = kind === 'insert' || kind === 'merge';
    const updates = kind === 'update' || kind === 'merge';
    // p1-rollback's table-level sequence rule: an insert draws every default
    // of a column it doesn't give.
    for (const d of rel.defaults) if (inserts && d.identity && !cols?.includes(lower(d.column))) say(via, `its column ${d.column} draws a sequence (identity)`);
    defaults(rel, via, (d) => !d.identity && (d.generated ? inserts || updates : inserts && !cols?.includes(lower(d.column))));
    for (const tg of rel.triggers) {
      if (!FIRES[kind].some((e) => tg.events.includes(e))) continue;
      if (tg.when) tree(tg.when, `${via}, under the WHEN condition of its trigger ${JSON.stringify(tg.name)}`);
      const f = cat.byOid.get(tg.fn);
      const v = `${via}, whose trigger ${JSON.stringify(tg.name)} runs ${tg.fnSchema}.${tg.fnName}`;
      if (f) enter(f, v);
      else byName(tg.fnSchema, tg.fnName, v);
    }
    // Constraints, index expressions and the column types' domain checks run
    // on every write but a truncate; a delete runs a foreign key's operators.
    if (kind !== 'truncate') {
      for (const k of rel.constraints ?? []) tree(k, `${via}, whose constraint ${JSON.stringify(k.name)}`);
      if (kind !== 'delete') {
        for (const ix of rel.indexes ?? []) tree(ix, `${via}, whose index ${JSON.stringify(ix.name)}`);
        for (const oid of cat.columnTypes?.get(rel.oid) ?? []) type(oid, `${via}, whose column type`);
      }
    }
    // Inheritance children and partitions: without ONLY, a write reaches them
    // and their own triggers.
    for (const child of rel.children) write(child, kind, cols, then(via, `reaches ${child.id} under it`));
    policies(rel, via);
    if (rel.view) {
      tree({ calls: rel.view.calls, rels: [] }, via);
      for (const oid of rel.view.rels) {
        const base = cat.relByOid.get(oid);
        if (base && base !== rel) write(base, kind, null, then(via, `${VERB[kind]} ${base.id} under it`));
      }
    }
    for (const k of rel.referencedBy) {
      const acts = kind === 'truncate' ? [['truncate', 'c']] : [...(updates ? [['update', k.onUpdate]] : []), ...(kind === 'delete' || kind === 'merge' ? [['delete', k.onDelete]] : [])];
      for (const [event, act] of acts) {
        const v = then(via, `${event === 'truncate' ? 'truncates' : 'reaches'} ${k.rel.id} through its foreign key`);
        if (act === 'c') write(k.rel, event, null, v);
        else if (act === 'n' || act === 'd') write(k.rel, 'update', null, v);
        if (act === 'd') defaults(k.rel, v, (d) => !d.identity && !d.generated);
      }
    }
  };
  // A cast the project defines can run with no syntax at all (an implicit or
  // assignment cast), so every one is followed from every statement.
  const casts = () => { for (const c of cat.casts) enter(c, `a cast the database defines runs ${c.id}`); };
  return {
    fn(f) { enter(f, ''); casts(); return r; },
    write(rel, kind, cols, via) { write(rel, kind, cols, via); casts(); return r; },
  };
}

// The values a single-value result carries when it says nothing: a fresh
// user owns no row, so a count of 0, a null or an empty array is what a
// function that checks its caller answers.
const EMPTY = textArray(['', '0', 'f', '[]', '{}', 'null']);
const DENIED = ['42501', '42883', 'P0001'];
const CLAIMS = "SELECT pg_catalog.set_config('request.jwt.claims', $1, true)";
const CHANGES = `SELECT s.relid::pg_catalog.text, (s.n_tup_ins ${OP('+')} s.n_tup_upd ${OP('+')} s.n_tup_del)::pg_catalog.text
FROM pg_catalog.pg_stat_xact_user_tables s
WHERE s.n_tup_ins ${OP('+')} s.n_tup_upd ${OP('+')} s.n_tup_del ${GT} 0::pg_catalog.int8`;
const FILENODE = 'SELECT pg_catalog.pg_relation_filenode($1::pg_catalog.oid::pg_catalog.regclass)::pg_catalog.text';
const qualified = (x) => `${quoteIdent(x.schema)}.${quoteIdent(x.name)}`;
const NOT_A_FUNCTION = { p: 'it is a procedure, which only CALL runs', a: 'it is an aggregate, which runs over rows', w: 'it is a window function, which runs over a window' };
// The result is counted in the server, so no value of it reaches Kerckhoffs.
// A row (a composite or OUT columns) carries something only when one of its
// columns does: a function that finds no row of its caller's returns one
// whose columns are all null.
const carries = (f) => (f.composite
  ? `EXISTS (SELECT FROM pg_catalog.json_each_text(pg_catalog.row_to_json(kerckhoffs_result)) AS e WHERE NOT (e.value ${EQ} ANY ($1::pg_catalog.text[])))`
  : `NOT (kerckhoffs_result::pg_catalog.text ${EQ} ANY ($1::pg_catalog.text[]))`);
const callSql = (f) => `SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE ${carries(f)}) FROM ${qualified(f)}() AS kerckhoffs_result`;
// A pgwire failure (closed, cut off by the client's own timeout, a result
// too large) has no SQLSTATE: the connection is gone.
const fatal = (e) => !/^[0-9A-Z]{5}$/.test(e?.code ?? '') || ['USAGE', 'SCRAM'].includes(e.code);

async function calls(p, db, out, reach) {
  let cat;
  try { cat = await reach(); } catch (e) {
    if (!TIMED_OUT.includes(e.code)) throw e;
    out.notes.push(`the catalogue read of what functions reach timed out (${e.code}), so no function was called`);
    return;
  }
  for (const f of cat.fns) if (p.exposed.includes(f.schema) && f.kind !== 'f' && !f.extension) out.skipped.push({ target: f.id, why: NOT_A_FUNCTION[f.kind] ?? `its kind (${f.kind}) is not a plain function` });
  const exposed = cat.fns.filter((f) => p.exposed.includes(f.schema) && f.kind === 'f' && !f.extension);
  const bare = (f) => !f.trigger && !f.needsArgs;
  const { users, userWhy } = testUser(cat);
  const plan = [];
  for (const f of exposed) {
    const same = exposed.filter((x) => x.schema === f.schema && x.name === f.name && bare(x));
    let why = f.trigger ? 'it returns trigger, so only a trigger calls it'
      : f.needsArgs ? `it takes arguments (${f.args}), and only a function callable without any is called`
        : f.record ? 'it returns record with no column list, so a call would have to name its columns'
          : same.length > 1 ? `${same.length} functions named ${f.id} can be called without arguments, so a call would be ambiguous`
            : userWhy ? `the authenticated test user can't be made: ${userWhy}` : null;
    const reach = why ? null : reachOf(cat).fn(f);
    if (reach?.reasons.length) why = reach.reasons.join('; ');
    if (why) out.skipped.push({ target: f.id, why });
    else plan.push({ f, reach });
  }
  if (plan.length && !users) out.notes.push('the database has no auth.users, so the authenticated test user is not inserted; only its claims are set');
  for (const { f, reach } of plan) {
    const notes = new Set();
    for (const as of functions.ROLES) out.attempts.push(await attempt(db, f, as, reach, users, notes));
    out.notes.push(...notes);
  }
  for (const a of out.attempts) for (const lf of out.findings) if (lf.check === a.check && lf.kerckhoffs.function === a.target) lf.kerckhoffs.liveDb.attempts.push(a);
}

// One call, as `as`, from BEGIN to a ROLLBACK that always runs. Every
// statement goes by the extended protocol with its values as parameters.
// Postgres's error messages can quote values, so only SQLSTATEs are kept.
async function attempt(db, f, as, reach, users, notes) {
  const run = (sql, params = []) => db.execute(sql, params);
  const a = { check: CALL_CHECK, target: f.id, as, kind: 'call' };
  let stage = 'setup';
  try {
    await run('BEGIN');
    await run("SET LOCAL statement_timeout = '5s'");
    await run("SET LOCAL lock_timeout = '2s'");
    const claims = { role: as };
    if (as === 'authenticated') {
      Object.assign(claims, { sub: randomUUID(), aud: 'authenticated' });
      if (users) await run(`INSERT INTO ${qualified(users)} (${quoteIdent('id')}) VALUES ($1)`, [claims.sub]);
    }
    // Rows changed are counted past row-level security in
    // pg_stat_xact_user_tables, before the call and after it: the backend
    // keeps earlier transactions' counts there until it flushes them, so
    // only the difference is this call's. TRUNCATE moves no row count; it
    // gives the table a new file.
    const counts = async () => new Map((await run(CHANGES)).rows.map(([rel, n]) => [rel, Number(n)]));
    const files = async () => { const m = new Map(); for (const t of reach.truncated.values()) m.set(t.id, (await run(FILENODE, [t.oid])).rows[0]?.[0]); return m; };
    const before = { rows: await counts(), files: await files() };
    await run(`SET LOCAL ROLE ${quoteIdent(as)}`);
    await run(CLAIMS, [JSON.stringify(claims)]);
    stage = 'call';
    const [count, carrying] = (await run(callSql(f), [EMPTY])).rows[0] ?? ['0', '0'];
    stage = 'after';
    await run('RESET ROLE');
    const rows = await counts();
    const filesAfter = await files();
    if ([...rows].some(([k, n]) => n > (before.rows.get(k) ?? 0)) || [...before.files].some(([k, v]) => filesAfter.get(k) !== v)) return { ...a, outcome: 'allowed' };
    const tables = [...reach.tables.values()];
    if (!tables.length) return { ...a, outcome: 'denied' };
    if (Number(f.retset ? count : carrying) > 0) return { ...a, outcome: 'allowed' };
    if (tables.some((t) => t.kind === 'f')) return { ...a, outcome: 'denied' };
    for (const t of tables) if ((await run(`SELECT EXISTS (SELECT FROM ${qualified(t)})`)).rows[0]?.[0] !== 'f') return { ...a, outcome: 'denied' };
    notes.add(`${f.id}: every table its call reaches (${tables.map((t) => t.id).join(', ')}) was empty, so the call showed nothing either way`);
    return { ...a, outcome: 'undecided' };
  } catch (e) {
    if (fatal(e)) throw e;
    if (TIMED_OUT.includes(e.code) && stage !== 'after') return { ...a, outcome: 'timed-out', sqlstate: e.code };
    if (stage === 'call' && DENIED.includes(e.code)) return { ...a, outcome: 'denied', sqlstate: e.code };
    notes.add(`${f.id}, called as ${as}: ${stage === 'setup' ? 'the transaction could not be set up' : stage === 'call' ? 'the call failed' : 'reading what the call changed failed'} (${e.code}), so it is undecided`);
    return { ...a, outcome: 'undecided', sqlstate: e.code };
  } finally {
    await run('ROLLBACK').catch(() => {});
  }
}

function testUser(cat) {
  const users = cat.rels.find((r) => r.schema === 'auth' && r.name === 'users' && ['r', 'p'].includes(r.kind)) ?? null;
  const userWhy = users ? reachOf(cat).write(users, 'insert', ['id'], `making the test user inserts into ${users.id}`).reasons.join('; ') : '';
  return { users, userWhy };
}

// G05's attempts: every protected column of every table with row-level
// security on in an exposed schema is updated and inserted as the
// authenticated test user, whatever the catalogue says, so a refusal is
// shown rather than assumed. Each runs from BEGIN to a ROLLBACK that always
// runs. The columns of those tables: their type, whether a value must be
// given, identity or generated, a single-column primary key, and the tables
// a foreign key on them references. The types: every base type, domain and
// enum, with an enum's labels, so a domain is followed to its base here.
const SHAPES = `select n.nspname, c.relname, a.attname, a.atttypid::pg_catalog.oid::pg_catalog.text, a.attnotnull, a.atthasdef,
  a.attidentity ${NE} ''::pg_catalog."char", a.attgenerated ${NE} ''::pg_catalog."char",
  exists (select from pg_catalog.pg_constraint k where k.conrelid ${EQ} c.oid and k.contype ${EQ} 'p'::pg_catalog."char" and k.conkey ${EQ} array[a.attnum]::pg_catalog.int2[]),
  coalesce((select pg_catalog.json_agg(pg_catalog.json_build_array(fn.nspname, fc.relname))
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class fc on fc.oid ${EQ} k.confrelid
    join pg_catalog.pg_namespace fn on fn.oid ${EQ} fc.relnamespace
    where k.conrelid ${EQ} c.oid and k.contype ${EQ} 'f'::pg_catalog."char" and a.attnum ${EQ} any (k.conkey))::pg_catalog.text, '[]'::pg_catalog.text)
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid ${EQ} c.relnamespace
join pg_catalog.pg_attribute a on a.attrelid ${EQ} c.oid and a.attnum ${GT} 0::pg_catalog.int2 and not a.attisdropped
where ${SCHEMAS} and ${RELKIND} and c.relrowsecurity
order by n.nspname, c.relname, a.attnum`;
const TYPES = `select t.oid::pg_catalog.text, n.nspname, t.typname, t.typtype, t.typbasetype::pg_catalog.oid::pg_catalog.text,
  coalesce((select pg_catalog.json_agg(e.enumlabel order by e.enumsortorder) from pg_catalog.pg_enum e where e.enumtypid ${EQ} t.oid)::pg_catalog.text, '[]'::pg_catalog.text)
from pg_catalog.pg_type t
join pg_catalog.pg_namespace n on n.oid ${EQ} t.typnamespace
where t.typtype ${EQ} any ('{b,d,e}'::pg_catalog."char"[])`;
export { SHAPES, TYPES };

const SORTS = {
  text: ['text', 'varchar', 'bpchar'], number: ['int2', 'int4', 'int8', 'numeric', 'float4', 'float8'], boolean: ['bool'],
  uuid: ['uuid'], time: ['timestamptz', 'timestamp', 'date'], json: ['json', 'jsonb'],
};
const INTEGERS = ['int2', 'int4', 'int8'];
// What a column must hold when a row is made, by its base type.
const TYPED = { text: { param: 'kerckhoffs-probe' }, number: { param: '0' }, boolean: { param: 'false' }, time: { expr: 'pg_catalog.now()' }, json: { param: '{}' } };
// A write refused by a privilege, a policy or a trigger that raised: the
// database said no. A check constraint (23514) is not here: it refused the
// probe value, and a value it allows, such as 'admin', may still be written.
const WRITE_DENIED = ['42501', 'P0001'];
const rowsOf = (r) => Number(/(\d+)$/.exec(r?.command ?? '')?.[1] ?? 0);

// The owner column: the brief's, or the column a policy compares with
// auth.uid(), as Postgres writes a policy back (( SELECT auth.uid() AS uid) = user_id).
const UID = String.raw`(?:\(\s*select\s+auth\.uid\(\)(?:\s+as\s+uid)?\s*\)|auth\.uid\(\))`;
const NAME = String.raw`("(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)`;
const OWNER = [new RegExp(`${UID}\\s*=\\s*${NAME}`, 'gi'), new RegExp(`${NAME}\\s*=\\s*${UID}`, 'gi')];
const unquote = (n) => (n.startsWith('"') ? n.slice(1, -1).replaceAll('""', '"') : n);
function ownerOf(t, brief) {
  const given = ownerColumnOf(brief?.tables?.[`${t.schema}.${t.name}`]);
  if (given && t.columns.has(given)) return given;
  for (const x of t.policies) for (const text of x.text ?? []) for (const re of OWNER) for (const m of text.matchAll(re)) if (t.columns.has(unquote(m[1]))) return unquote(m[1]);
  return null;
}

// What one protected column's attempts need, or why they can't be made.
// A reason for either command skips both: the column is one target.
function planWrite(t, col, { cat, shapes, types, brief, userWhy }) {
  const id = `${t.schema}.${t.name}`;
  const target = `${id}.${col}`;
  const skip = (why) => ({ target, why });
  if (userWhy) return skip(`the authenticated test user can't be made: ${userWhy}`);
  const rel = cat.rels.find((r) => r.schema === t.schema && r.name === t.name && ['r', 'p'].includes(r.kind));
  const cols = shapes.get(id);
  if (!rel || !cols?.has(col)) return skip(`the catalogue read of what a write reaches shows no ${rel ? 'column' : 'table'} ${rel ? target : id}`);
  const base = (name) => {
    let ty = types.get(cols.get(name).type);
    for (let i = 0; ty?.kind === 'd' && i < 64; i++) ty = types.get(ty.base);
    return ty ?? null;
  };
  const sortOf = (name) => {
    const b = base(name);
    if (b?.kind === 'e') return 'enum';
    return b?.schema === 'pg_catalog' ? Object.keys(SORTS).find((k) => SORTS[k].includes(b.name)) ?? null : null;
  };
  const typeName = (name) => { const b = base(name); return b ? `${b.schema}.${b.name}` : 'unknown'; };
  const why = [];
  const sort = sortOf(col);
  const labels = sort === 'enum' ? base(col).labels : [];
  if (!['text', 'number', 'boolean', 'enum'].includes(sort)) why.push(`its type (${typeName(col)}) gets no probe value`);
  else if (sort === 'enum' && labels.length < 2) why.push(`its enum ${typeName(col)} has no second label to set`);
  if (cols.get(col).generated) why.push('it is a generated column');
  const owner = ownerOf(t, brief);
  const serial = (name) => rel.defaults.some((d) => d.column === name && d.calls.some(([s, n]) => s === 'pg_catalog' && n === 'nextval'));
  const toAuthUsers = (refs) => refs.every(([s, n]) => s === 'auth' && n === 'users');
  // The row: an identity or serial integer column gets one more than its
  // current maximum, so no sequence is drawn; the owner column and any uuid
  // referencing auth.users the test user's id; any other column that must be
  // given a typed value.
  const row = new Map();
  const identity = new Set();
  for (const [name, c] of cols) {
    if (c.generated) continue;
    if ((c.identity || serial(name)) && INTEGERS.includes(base(name)?.name) && base(name)?.schema === 'pg_catalog') {
      row.set(name, { next: true });
      if (c.identity) identity.add(name);
    } else if (name === owner) row.set(name, { user: true });
    else if (c.notnull && !c.hasdef) {
      const s = sortOf(name);
      if (s === 'uuid' && c.refs.length && toAuthUsers(c.refs)) row.set(name, { user: true });
      else if (TYPED[s] || c.refs.length) row.set(name, TYPED[s] ?? {});
      else why.push(`its column ${name} must be given a value, and its type (${typeName(name)}) gets none`);
    }
  }
  for (const name of new Set([...row.keys(), col])) {
    const refs = cols.get(name).refs.filter(([s, n]) => !(s === 'auth' && n === 'users'));
    if (refs.length) why.push(`its column ${name} references ${refs.map(([s, n]) => `${s}.${n}`).join(', ')}, where the test user has no row`);
  }
  if (row.get(col)?.next || row.get(col)?.user) why.push(`it is the ${row.get(col).user ? 'owner column' : 'key'}, which the attempt must set itself`);
  const pk = [...cols].find(([, c]) => c.pk)?.[0];
  const key = pk ?? owner;
  if (!key) why.push(`no single-column primary key or owner column names the row`);
  const lacks = [...row.keys()].filter((name) => name !== col && t.privileges.get(name)?.insert.authenticated === false);
  if (lacks.length) why.push(`the insert must give ${lacks.join(', ')}, which authenticated may not insert`);
  const given = [...row.keys()].map(lower);
  const reach = reachOf(cat);
  reach.write(rel, 'insert', given, `making the row to update inserts into ${rel.id}`);
  reach.write(rel, 'update', [lower(col)], `the update of ${col} updates ${rel.id}`);
  why.push(...reach.write(rel, 'insert', [...new Set([...given, lower(col)])], `the insert of ${col} inserts into ${rel.id}`).reasons);
  if (why.length) return skip(why.join('; '));
  const admits = (cmds) => t.policies.some((x) => x.permissive && cmds.includes(x.cmd) && (x.roles.includes('authenticated') || x.roles.includes('public')));
  const blind = !admits(['select', 'all']);
  // With a policy that lets authenticated update some rows, an update that
  // reached no row says only that the row made for it isn't one of them.
  const updatable = admits(['update', 'all']);
  const probe = (current) => {
    if (sort === 'text') return 'kerckhoffs-probe-admin';
    if (sort === 'number') return current !== null && Number(current) === 1000 ? '1001' : '1000';
    if (sort === 'boolean') return ['t', 'true'].includes(current) ? 'false' : 'true';
    return [...labels].reverse().find((l) => l !== current);
  };
  return { target, id, rel, col, key, row, identity, blind, updatable, probe };
}

async function writes(root, p, db, out, tables, protectedCols, reach) {
  const todo = tables.flatMap((t) => protectedCols.filter((c) => t.columns.has(c)).map((col) => ({ t, col })));
  if (!todo.length) return;
  let cat;
  const shapes = new Map();
  const types = new Map();
  try {
    cat = await reach();
    for (const [schema, name, col, type, notnull, hasdef, ident, generated, pk, refs] of (await db.execute(SHAPES, [textArray(p.exposed)])).rows) {
      const id = `${schema}.${name}`;
      if (!shapes.has(id)) shapes.set(id, new Map());
      shapes.get(id).set(col, { type, notnull: bool(notnull), hasdef: bool(hasdef), identity: bool(ident), generated: bool(generated), pk: bool(pk), refs: JSON.parse(refs ?? '[]') });
    }
    for (const [oid, schema, name, kind, base, labels] of (await db.execute(TYPES)).rows) types.set(oid, { schema, name, kind, base, labels: JSON.parse(labels ?? '[]') });
  } catch (e) {
    if (!TIMED_OUT.includes(e.code)) throw e;
    out.notes.push(`the catalogue read of what writes reach timed out (${e.code}), so no protected column was written`);
    return;
  }
  const { brief } = briefFor(root, p.base);
  const { users, userWhy } = testUser(cat);
  const made = [];
  for (const { t, col } of todo) {
    const w = planWrite(t, col, { cat, shapes, types, brief, userWhy });
    if (w.why) { out.skipped.push({ target: w.target, why: w.why }); continue; }
    const notes = new Set();
    for (const kind of ['update', 'insert']) {
      const { attempt: a, reset } = await tryWrite(db, w, kind, users, notes);
      made.push(a);
      if (reset) RESET.add(a);
    }
    out.notes.push(...notes);
  }
  out.attempts.push(...made);
  for (const lf of out.findings) if (lf.check === columns.CHECK) lf.kerckhoffs.liveDb.attempts.push(...made.filter(ownWrite(lf.kerckhoffs)));
}

// One write of a protected column as the authenticated test user, from
// BEGIN to a ROLLBACK that always runs. For an update, the row is made first
// as the connecting role. The judge is a count, as the connecting role, of
// rows holding the probe value before the write and after RESET ROLE, so no
// row value leaves the server. A write that went through yet left no row
// holding the value was reset by a trigger.
async function tryWrite(db, w, kind, users, notes) {
  const run = (sql, params = []) => db.execute(sql, params);
  const a = { check: columns.CHECK, target: w.target, as: 'authenticated', kind };
  const table = qualified(w.rel);
  const col = quoteIdent(w.col);
  const key = quoteIdent(w.key);
  let stage = 'setup';
  try {
    await run('BEGIN');
    await run("SET LOCAL statement_timeout = '5s'");
    await run("SET LOCAL lock_timeout = '2s'");
    const user = randomUUID();
    if (users) await run(`INSERT INTO ${qualified(users)} (${quoteIdent('id')}) VALUES ($1)`, [user]);
    const next = new Map();
    for (const [c, v] of w.row) {
      if (!v.next) continue;
      const max = (await run(`SELECT pg_catalog.max(${quoteIdent(c)})::pg_catalog.text FROM ${table}`)).rows[0]?.[0];
      next.set(c, String((max === null || max === undefined ? 0n : BigInt(max)) + 1n));
    }
    const insert = (row, tail = '') => {
      if (!row.size) return [`INSERT INTO ${table} DEFAULT VALUES${tail}`, []];
      const params = [];
      const values = [...row].map(([c, v]) => {
        if (v.expr) return v.expr;
        params.push(v.user ? user : v.next ? next.get(c) : v.param);
        return `$${params.length}`;
      });
      const overriding = [...row.keys()].some((c) => w.identity.has(c));
      return [`INSERT INTO ${table} (${[...row.keys()].map(quoteIdent).join(', ')})${overriding ? ' OVERRIDING SYSTEM VALUE' : ''} VALUES (${values.join(', ')})${tail}`, params];
    };
    let made = null;
    let current = null;
    if (kind === 'update') {
      made = (await run(...insert(w.row, ` RETURNING ${key}::pg_catalog.text`))).rows[0]?.[0] ?? null;
      current = (await run(`SELECT ${col}::pg_catalog.text FROM ${table} WHERE ${key} ${EQ} $1`, [made])).rows[0]?.[0] ?? null;
    }
    const probe = w.probe(current);
    const holding = async () => Number((await run(`SELECT pg_catalog.count(*)::pg_catalog.text FROM ${table} WHERE ${col} ${EQ} $1`, [probe])).rows[0]?.[0] ?? 0);
    const before = await holding();
    await run(`SET LOCAL ROLE ${quoteIdent('authenticated')}`);
    await run(CLAIMS, [JSON.stringify({ role: 'authenticated', sub: user, aud: 'authenticated' })]);
    stage = 'write';
    let touched;
    if (kind === 'update') {
      touched = rowsOf(await run(`UPDATE ${table} SET ${col} = $1 WHERE ${key} ${EQ} $2`, [probe, made]));
      // With no select policy that shows the row, a filtered update touches
      // nothing; one with no filter is what gets through.
      if (!touched && w.blind) touched = rowsOf(await run(`UPDATE ${table} SET ${col} = $1`, [probe]));
    } else {
      touched = rowsOf(await run(...insert(new Map([...w.row, [w.col, { param: probe }]]))));
    }
    stage = 'after';
    await run('RESET ROLE');
    if (await holding() > before) return { attempt: { ...a, outcome: 'allowed' } };
    if (kind === 'update' && !touched && w.updatable) {
      notes.add(`${w.target}, updated as authenticated: the update reached no row, though a policy lets authenticated update some, so it is undecided`);
      return { attempt: { ...a, outcome: 'undecided' } };
    }
    return { attempt: { ...a, outcome: 'denied' }, reset: touched > 0 };
  } catch (e) {
    if (fatal(e)) throw e;
    if (TIMED_OUT.includes(e.code) && stage !== 'after') return { attempt: { ...a, outcome: 'timed-out', sqlstate: e.code } };
    if (stage === 'write' && WRITE_DENIED.includes(e.code)) return { attempt: { ...a, outcome: 'denied', sqlstate: e.code } };
    const failed = stage === 'write' && e.code === '23514' ? 'the probe value broke a check constraint, and a value it allows may still be written' : stage === 'write' ? 'the write failed' : 'reading what the write left failed';
    notes.add(`${w.target}, ${kind === 'update' ? 'updated' : 'inserted'} as authenticated: ${stage === 'setup' ? 'the transaction or the row to write could not be made' : failed} (${e.code}), so it is undecided`);
    return { attempt: { ...a, outcome: 'undecided', sqlstate: e.code } };
  } finally {
    await run('ROLLBACK').catch(() => {});
  }
}

// The write attempts a trigger reset: they went through and the value did not
// change. A WeakSet, since an attempt carries nothing but the schema's keys.
const RESET = new WeakSet();

const timedOutSaid = (attempts) => {
  const t = attempts.filter((a) => a.outcome === 'timed-out');
  if (!t.length) return '';
  const codes = [...new Set(t.map((a) => `${a.sqlstate}, ${a.sqlstate === '55P03' ? 'lock timeout' : 'statement timeout'}`))];
  return `${t.every((a) => a.kind === 'call') ? 'Called' : 'Tried'} live as ${[...new Set(t.map((a) => a.as))].join(' and ')} in transactions that were rolled back, it timed out (${codes.join('; ')}), so the database neither bore this out nor refuted it.`;
};
const resetSaid = (attempts, table) => ['update', 'insert'].map((kind) => {
  const cols = attempts.filter((a) => a.kind === kind && RESET.has(a)).map((a) => a.target.slice(table.length + 1));
  return cols.length ? `Tried live as authenticated in a transaction that was rolled back, the ${kind} of ${cols.join(', ')} went through and the trigger reset it, so the value did not change.` : '';
}).filter(Boolean).join(' ');

// The targets a finding names, each with its own check's attempts on it: its
// function, or each column and command. A function with an overload that was
// skipped is not fully tried, since its finding may come from that one. A
// call tests function-definer-exposed only, so a search_path finding is never
// tried, even on a function that was called.
function targetsOf(k, cols, skipped, guard) {
  const own = k.liveDb.attempts;
  if (k.function) {
    const skip = skipped.some((s) => s.target === k.function);
    const untried = skip ? `${k.function} has an overload that was not called` : guard.length ? `a call of ${k.function} doesn't test this finding` : `${k.function} was not called`;
    return [{ untried, attempts: skip ? [] : own.filter((a) => a.target === k.function) }];
  }
  return k.commands.flatMap((cmd) => cols.map((col) => ({ untried: `the ${cmd} of ${col} was not tried`, attempts: own.filter((a) => a.kind === cmd && a.target === `${k.table}.${col}`) })));
}

// A clean deny: a permission error, which is also how row-level security
// refuses a new row (42501). A denial with any other SQLSTATE, or with none
// (a call or write that reached no row, a read that came back empty, which
// is all row-level security does to a SELECT), settles nothing.
const clean = (a) => a.outcome === 'denied' && a.sqlstate === '42501';

const subject = (k, a) => (a.kind === 'call' ? `the call as ${a.as}` : `the ${a.kind} of ${a.target.slice(k.table.length + 1)}`);
function told(k, a) {
  const s = subject(k, a);
  if (a.outcome === 'allowed') return `${s} was allowed`;
  if (a.outcome === 'timed-out') return `${s} timed out (${a.sqlstate}, ${a.sqlstate === '55P03' ? 'lock timeout' : 'statement timeout'})`;
  if (a.outcome === 'undecided') return `${s} was undecided${a.sqlstate ? ` (${a.sqlstate})` : ''}`;
  if (a.sqlstate) return a.sqlstate === '42501' ? `${s} was refused with a permission error (42501)` : `${s} was refused with ${a.sqlstate}, not a permission error`;
  if (RESET.has(a)) return `${s} went through and a trigger reset it`;
  if (a.kind === 'call') return `${s} raised no error, and no row of a table was changed or returned`;
  return a.kind === 'update' ? `${s} reached no row` : `${s} raised no error and left no row holding the value`;
}
const shown = (k, a) => `${a.kind === 'call' ? 'the call' : `the ${a.kind} of ${a.target.slice(k.table.length + 1)}`} as ${a.as} ${a.outcome}${a.sqlstate ? ` (${a.sqlstate})` : ''}`;
const standing = (why) => `Read live, ${why}; the local database can differ from the hosted one, so the finding stands.`;
const undecided = (why) => `Read live, the database couldn't disprove it: ${why}; the finding stands.`;

// What the database made of a finding, by the contradiction rule of
// spec/phase-1.md (p1-merge), which is a whitelist. A static error or
// warning is contradicted only on a match of one of two cases, and in both
// every attempt on its targets must be a clean deny:
//   (a) entry.unreachable: the catalogue shows its target out of reach;
//   (b) every target it and its live finding name has an attempt of its own
//       check, and each is a clean deny.
// Anything else leaves it standing: confirmed when the database gave the same
// finding (merged) and, where an attempt was made, one was allowed; otherwise
// undecided, with a sentence saying why. A contradicted finding keeps its
// severity (decision 4). merged is the live finding a static one merged
// with; entry is what probe recorded for a static finding the database gave
// none of; attempts holds every attempt of the scan, since the database may
// name more or fewer columns than the migrations. Returns why it is
// contradicted, or null.
export function settle(f, { merged = null, entry = null, attempts = null, skipped = [] } = {}) {
  const k = f.kerckhoffs;
  const every = attempts ?? k.liveDb.attempts;
  const cols = [...new Set([...(k.columns ?? []), ...(merged?.kerckhoffs.columns ?? [])])];
  if (k.table) k.liveDb.attempts = every.filter(ownWrite({ ...k, columns: cols }));
  else if (entry) k.liveDb.attempts = every.filter((a) => a.check === f.check && a.target === k.function);
  const own = k.liveDb.attempts;
  const guard = k.function ? every.filter((a) => a.target === k.function) : own;
  const targets = targetsOf(k, cols, skipped, guard);
  const quiet = guard.every(clean);
  const tried = targets.every((t) => t.attempts.length > 0);
  const caseA = Boolean(entry?.unreachable) && quiet;
  const caseB = quiet && tried && own.length > 0 && own.every(clean);
  const weighty = f.detection.includes('static') && RANK[f.severity] > RANK.info;
  const reset = resetSaid(own, k.table);
  if (weighty && (caseA || caseB)) {
    const why = caseA
      ? `${entry.why}${guard.length ? `, and every attempt on it was refused with a permission error (42501) in a transaction that was rolled back` : ''}`
      : `the database refused every attempt with a permission error (42501), in transactions that were rolled back (${own.map((a) => shown(k, a)).join('; ')})`;
    k.liveDb.contradicts = true;
    reword(f, [f.message, reset, standing(why)].filter(Boolean).join(' '));
    return why;
  }
  const said = [];
  if (k.unverified && tried && targets.every((t) => t.attempts.every((a) => ['allowed', 'denied'].includes(a.outcome)))) {
    delete k.unverified;
    const rest = own.filter((a) => !RESET.has(a));
    if (rest.length) said.push(`Tried live in transactions that were rolled back, ${rest.map((a) => shown(k, a)).join('; ')}.`);
  }
  const confirmed = Boolean(merged) && (own.length === 0 || own.some((a) => a.outcome === 'allowed'));
  if (weighty && !confirmed) {
    const reasons = [entry?.why, ...guard.filter((a) => !clean(a)).map((a) => told(k, a)), ...(quiet ? targets.filter((t) => !t.attempts.length).map((t) => t.untried) : [])].filter(Boolean);
    reword(f, [f.message, reset, ...said, undecided(reasons.join('; ') || 'no attempt settled it')].filter(Boolean).join(' '));
    return null;
  }
  reword(f, [f.message, timedOutSaid(own), reset, ...said].filter(Boolean).join(' '));
  return null;
}
