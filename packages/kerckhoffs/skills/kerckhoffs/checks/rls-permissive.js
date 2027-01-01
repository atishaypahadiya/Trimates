// rls-permissive (AUZ-06) and brief-missing (AUZ-10): policies judged
// against what the owner says each table is for.
//
// The owner declares, in kerckhoffs.brief.json beside supabase/ (or in a
// directory above it), who may reach each table: owner, tenant, public-read,
// public or server (schema/brief.schema.json). For each table with
// row-level security on that anon or authenticated can reach, and for each
// command they hold a privilege for, lib/policy.js works out what the
// policies let the role do, as Postgres combines them [S55][S56]. Then:
//   owner, tenant   every row the role can reach, or write, must be scoped to
//                   the caller (by the owner column, the parent row's owner,
//                   or membership in the row's tenant);
//   public-read     reads are free; no write may pass;
//   server          nothing may pass;
//   public          not judged: the owner has said anyone may do anything.
// A command that lets the role past that is one finding, at the policies
// responsible. An expression Kerckhoffs cannot judge on a briefed table is a
// gap, and the report is partial. A command that an applicable policy
// reading auth.users guards fails closed for a role that cannot read that
// table (in Supabase, every client role): every such request errors. It is
// a note, not a finding, unless the migrations grant the role auth.users.
//
// A reachable table the brief does not name is a brief-missing warning, and
// is checked only for shapes that are open whatever the intent: a write
// check that is always true, and any test of user_metadata. With no brief at
// all, every reachable table is undeclared; the report stays complete.
//
// Tables with row-level security off are rls-disabled's.

import { readFileSync } from 'node:fs';
import { projects } from '../lib/supabase.js';
import { read, reachable, qualified } from '../lib/migrations.js';
import { evaluate, failsClosed, COMMANDS, bucketOf } from '../lib/policy.js';
import { briefFor, BRIEF, halfFor, isSplit, declaredHalves } from '../lib/brief.js';
import { render } from '../lib/sql.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { who } from './rls-disabled.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { scoped, policyFix, nextMigration } from '../lib/fix.js';

export const CHECK = 'rls-permissive';
export const MISSING = 'brief-missing';
export const CHECKS = [CHECK, MISSING];
const ROLES = ['anon', 'authenticated'];
const WRITES = ['insert', 'update', 'delete'];
const METADATA = /user_metadata|raw_user_meta_data/;

// What the declared access lets through, for a command's state.
const serverOnly = (access, cmd) => access === 'server' || (access === 'public-read' && cmd !== 'select');
function breaks(access, cmd, state) {
  if (access === 'public') return false;
  if (access === 'server') return state !== 'denied';
  if (access === 'public-read') return cmd !== 'select' && state !== 'denied';
  return state === 'open';
}

const DECLARED = {
  owner: 'only the row\'s owner may reach it',
  tenant: 'only members of the row\'s tenant may reach it',
  'public-read': 'anyone may read it and no client may write it',
  server: 'no client may reach it',
};
// Read and write declared separately: what each half lets through.
const READ_SAID = { owner: 'only the row\'s owner may read it', tenant: 'only members of the row\'s tenant may read it', public: 'anyone may read it', server: 'no client may read it' };
const WRITE_SAID = { owner: 'only the row\'s owner may write it', tenant: 'only members of the row\'s tenant may write it', public: 'anyone may write it', server: 'no client may write it' };
// A publicWhen flag adds the rows anyone may read.
const flagSaid = (e) => (e?.publicWhen ? `, except that anyone may read a row whose ${e.publicWhen.column} is ${typeof e.publicWhen.equals === 'string' ? `'${e.publicWhen.equals}'` : e.publicWhen.equals}` : '');
const declaredText = (entry) => (isSplit(entry)
  ? `${READ_SAID[entry.read.access]}${flagSaid(entry.read)} and ${WRITE_SAID[entry.write.access]}`
  : `${DECLARED[entry.access]}${flagSaid(entry)}`);
const FIX = {
  owner: (e, brief, t) => (e.via ? `scope it through ${e.via.parent}${e.publicWhen ? ' and the public rows' : ''}: ${scoped(e, brief, t)}` : `scope it to the owner${e.publicWhen ? ' and the public rows' : ''}: ${scoped(e, brief, t)}`),
  tenant: (e, brief, t) => `scope it to members${e.publicWhen ? ' and the public rows' : ''}: ${scoped(e, brief, t)}`,
  'public-read': () => 'drop the write policy; writes belong on the server, with the secret key',
  server: () => 'drop the policy; the server reaches it with the secret key, which bypasses row-level security',
};
const ACTION = { select: 'read', insert: 'insert', update: 'update', delete: 'delete' };

const placeOf = (p) => ({ file: p.at.file, line: p.at.line });
// A name among names that differs from it only by case, or null.
const caseOf = (name, among) => [...among].find((x) => x !== name && x.toLowerCase() === name.toLowerCase()) ?? null;
const names = (ps) => [...new Set(ps.map((p) => p.name))];
const quoteList = (ps) => names(ps).map((n) => `"${n}"`).join(', ');

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const judged = [];
  // Isolated per Supabase project and per table, as in rls-disabled.
  for (const p of projects(root)) perFile(gaps, p.dir || '.', () => {
    const state = read(root, p);
    gaps.push(...p.gaps, ...state.gaps);
    const { brief, file: briefFile, gaps: briefGaps } = briefFor(root, p.base);
    gaps.push(...briefGaps);
    const dir = p.dir || '.';
    const ctx = { brief, tables: state.tables, authUsers: state.authUsers };
    if (!brief && !briefGaps.length) notes.push(`${dir}: no ${BRIEF} in ${p.base || 'the subject\'s root'} or above, so every table is undeclared and only shapes that are open whatever the intent are checked (AUZ-10)`);
    for (const name of Object.keys(brief?.tables ?? {})) if (!state.tables.has(name)) notes.push(`${briefFile}: ${name} is not a table the migrations in ${dir} create${caseOf(name, state.tables.keys()) ? `; ${caseOf(name, state.tables.keys())} differs only by case (an unquoted name is folded to lower case, a quoted one keeps its case)` : ''}`);
    // A column the brief names that the table does not have, when one
    // differs only by case: the brief compares names exactly.
    for (const [name, e] of Object.entries(brief?.tables ?? {})) {
      const t = state.tables.get(name);
      if (!t?.columnsKnown) continue;
      for (const c of [e, e.read, e.write].flatMap((x) => [x?.owner, x?.tenant, x?.via?.column]).filter(Boolean)) {
        const near = !t.columns.has(c) && caseOf(c, t.columns);
        if (near) notes.push(`${briefFile}: ${name} has no column ${c}; ${near} differs only by case (an unquoted name is folded to lower case, a quoted one keeps its case), and the brief compares names exactly`);
      }
    }
    // With no brief, SQL found outside supabase/ shows neither that all of it
    // is applied nor what is meant: a sign-up form is open to all on purpose.
    const say = (f, meant) => findings.push(p.elsewhere && !briefFile && meant ? byHand(f, 'it is in SQL kept outside supabase/, and no brief says who it is for') : f);
    let count = 0;
    for (const t of state.tables.values()) perFile(gaps, t.created.file, () => {
      const id = qualified(t);
      const roles = ROLES.filter((r) => reachable(p, state.schemaUsage, t, r));
      if (!roles.length) return;
      const entry = brief?.tables?.[id] ?? null;
      if (!entry && !briefGaps.length) {
        say(finding({
          specialist: 'kerckhoffs',
          check: MISSING,
          severity: 'warning',
          fingerprint: fingerprint(MISSING, dir, id),
          message: `${id} is reachable over the Data API by ${roles.join(' and ')}, and ${briefFile ? `${briefFile} does not say who may reach it` : `there is no ${BRIEF} that says who may reach it`}, so whether its policies let in the right people was not judged.${t.rls.on ? policiesOf(t) : ' Its row-level security is off, so no policy holds anyone back: rls-disabled tells of that.'} Add it to ${briefFile ?? `a ${BRIEF} (beside ${dir})`} as owner, tenant, public-read, public or server.`,
          floor: 'security',
          detection: ['static'],
          rules: ['AUZ-10'],
          where: { locations: [placeOf({ at: t.created })], resources: [{ kind: 'table', name: id }] },
          extension: checked({ strength: 'MUST', cwe: [], top10: ['A06:2025'], asvs: ['v5.0.0-8.1.1'], supabase: dir, table: id, access: 'undeclared', roles }, id),
        }), true);
      }
      if (!t.rls.on) return;
      count++;
      for (const cmd of COMMANDS) {
        const hit = [];
        const closed = [];
        for (const role of roles) {
          if (!reachable(p, state.schemaUsage, t, role, [cmd])) continue;
          const v = verdict(t, halfFor(entry, cmd === 'select'), role, cmd, ctx);
          if (v.gap) gaps.push(v.gap);
          if (v.hit) hit.push({ role, r: v.hit });
          if (v.closed) closed.push({ role, policies: v.closed });
        }
        if (hit.length) say(report(p, t, entry, cmd, hit, brief), cmd === 'insert' && hit.every((h) => h.r.gate === 'check'));
        if (closed.length) {
          const ps = [...new Set(closed.flatMap((c) => c.policies))];
          notes.push(`${id}, ${cmd} (as ${closed.map((c) => c.role).join(' and ')}): policy ${quoteList(ps)} at ${ps.map((x) => `${x.at.file}:${x.at.line}`).join(', ')} reads auth.users and fails closed: no client role can read auth.users, so every request this policy guards errors`);
        }
      }
    });
    const bucketCount = buckets({ p, dir, state, brief, briefFile, briefGaps, ctx, findings, say, notes, gaps });
    judged.push({ supabase: dir, brief: briefFile, tables: count, buckets: bucketCount });
  });
  return { findings, run: { judged, notes }, incomplete: gaps };
}

function policiesOf(t) {
  const all = [...t.policies.values()];
  if (!all.length) return ' Its row-level security is on, and it has no policy that would let these roles at its rows.';
  const named = all.slice(0, 3).map((p) => `"${p.name}" (${p.cmd}, to ${p.roles.join(' and ')}, ${p.at.file}:${p.at.line})`).join(', ');
  return ` Its row-level security is on, with ${all.length === 1 ? 'one policy' : `${all.length} policies`}: ${named}${all.length > 3 ? ' and more' : ''}.`;
}

// Whether role, doing cmd on a table with row-level security on, gets past
// what the brief declares for it (entry, or null when it is undeclared; for
// an entry with reads and writes declared separately, cmd's half):
// { hit: { state, why, policies, gate? } | null, gap: string | null,
// closed?: the policies that make every such request error }.
// Shared with public-key-open-table, which asks the same of the roles a
// publishable key gives.
export function verdict(t, entry, role, cmd, ctx) {
  const id = qualified(t);
  // A policy reading auth.users makes every such request error: closed,
  // not open, whatever the brief says.
  const closed = failsClosed(t, role, cmd, ctx.authUsers);
  if (closed.length) return { hit: null, gap: null, closed };
  if (entry) {
    if (entry.access === 'public') return { hit: null, gap: null };
    const r = evaluate(t, entry, role, cmd, ctx);
    // A condition that cannot be evaluated: can't verify. Where the brief
    // says no client may do this (server, or a public-read table's
    // writes), a policy admitting clients at all contradicts it: unverified
    // 'server', a warning. On an owner or tenant table it may be scoped
    // right: unverified 'scope', info. Elsewhere it is no more than the
    // brief allows.
    if (r.state === 'unknown') {
      if (serverOnly(entry.access, cmd)) return { hit: { ...r, unverified: 'server' }, gap: null };
      if (entry.access === 'owner' || entry.access === 'tenant') return { hit: { ...r, unverified: 'scope' }, gap: null };
      return { hit: null, gap: null };
    }
    return { hit: breaks(entry.access, cmd, r.state) ? r : null, gap: null };
  }
  // Undeclared: only what is open whatever the intent.
  const applies = (x) => (x.cmd === 'all' || x.cmd === cmd) && (x.roles.includes(role) || x.roles.includes('public'));
  if ([...t.policies.values()].some((x) => !x.permissive && applies(x))) return { hit: null, gap: null };
  const applying = [...t.policies.values()].filter((x) => x.permissive && applies(x));
  const meta = applying.filter((x) => [x.using, x.check].some((e) => e && METADATA.test(render(e))));
  if (meta.length) return { hit: { state: 'open', why: 'it tests user_metadata, which every user can set for themselves', policies: meta }, gap: null };
  const alwaysTrue = WRITES.includes(cmd) ? applying.filter((x) => { const e = x.check ?? x.using; return e && render(e) === 'true'; }) : [];
  if (alwaysTrue.length) return { hit: { state: 'open', why: 'its check is always true', policies: alwaysTrue, gate: 'check' }, gap: null };
  return { hit: null, gap: null };
}

// One finding for a command: an error when any role's verdict was
// evaluated; else, every hit being a condition that cannot be evaluated,
// can't verify. Either way the same fingerprint, so a condition that a
// later version can evaluate and finds open is the same finding, worse.
function report(p, t, entry, cmd, hit, brief, bucket = null) {
  const firm = hit.filter((h) => !h.r.unverified);
  return firm.length ? permissive(p, t, entry, cmd, firm, brief, bucket) : unverified(p, t, entry, cmd, hit, bucket);
}

const clip = (s, n = 120) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

// Can't verify (unverified: why). A server-only table or write half that a
// policy opens to clients under a condition Kerckhoffs cannot evaluate is a
// warning: whatever the condition means, the brief says no client, so the
// brief or the policy is wrong. On an owner or tenant table the condition
// may scope it right: info, never failing the run. Either way a guided
// fix: nothing shows the policy is wrong, only that it was not checked.
function unverified(p, t, entry, cmd, hit, bucket = null) {
  const id = qualified(t);
  const dir = p.dir || '.';
  const label = bucket === null ? id : `storage bucket ${bucket}`;
  const rows = bucket === null ? 'rows' : 'files';
  const roles = hit.map((h) => h.role);
  const policies = [];
  for (const h of hit) for (const x of h.r.policies) if (!policies.includes(x)) policies.push(x);
  const first = hit[0].r;
  const server = hit.some((h) => h.r.unverified === 'server');
  const half = halfFor(entry, cmd === 'select');
  const access = half?.access ?? 'undeclared';
  const cond = clip(first.cond ?? '');
  const said = bucket === null ? declaredText(entry) : declaredText(entry).replaceAll('the row\'s', 'the file\'s');
  const serverSaid = !isSplit(entry) && entry.access === 'server' ? 'server-only' : cmd === 'select' ? 'reads are server-only' : 'writes are server-only';
  const message = server
    ? `${label}, ${cmd} (as ${roles.join(' and ')}): the brief says ${serverSaid}, but policy ${quoteList(policies)} admits clients when ${cond}; Kerckhoffs can't evaluate the condition; either the brief or the policy is wrong.`
    : `Can't verify: ${label}, ${cmd} (as ${roles.join(' and ')}): policy ${quoteList(policies)} lets ${rows} through when ${cond}, and Kerckhoffs can't evaluate that against the brief, which says ${said}: ${first.why}. Check it by hand, or write it in a shape the brief can be compared with.`;
  const tenant = access === 'tenant';
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: server ? 'warning' : 'info',
    fingerprint: fingerprint(CHECK, dir, bucket === null ? id : `${id}:${bucket}`, cmd),
    message,
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-06', 'AUZ-10'],
    where: { locations: policies.map(placeOf), resources: [bucket === null ? { kind: 'table', name: id } : { kind: 'bucket', name: bucket }] },
    extension: checked({
      strength: 'MUST',
      cwe: tenant ? ['CWE-863'] : ['CWE-639', 'CWE-863'],
      asvs: tenant ? ['v5.0.0-8.2.2', 'v5.0.0-8.4.1'] : ['v5.0.0-8.2.2'],
      top10: ['A01:2025'],
      supabase: dir,
      table: id,
      ...(bucket === null ? {} : { bucket }),
      access,
      ...declaredHalves(entry),
      roles,
      commands: [cmd],
      policies: names(policies),
      unverified: first.why,
      fix: {
        kind: 'guided',
        locations: policies.map(placeOf),
        note: server
          ? `The brief says no client may ${cmd === 'select' ? 'read' : 'write'} ${bucket === null ? 'this table' : 'this bucket'}. If that is so, drop the ${policies.length === 1 ? 'policy' : 'policies'} and do this on the server, with the secret key; if clients should, change the brief and declare who.`
          : 'Check by hand that the condition admits only what the brief declares, or rewrite it in a shape the brief can be compared with (the owner column, the parent row\'s owner, or tenant membership).',
      },
    }, id),
  });
}

// A Supabase Storage bucket (bucket: its id) is judged as storage.objects
// restricted to it: its files, not rows.
const BUCKET_ACTION = { select: 'read', insert: 'upload', update: 'change', delete: 'delete' };
function permissive(p, t, entry, cmd, hit, brief = null, bucket = null) {
  const id = qualified(t);
  const dir = p.dir || '.';
  const label = bucket === null ? id : `storage bucket ${bucket}`;
  const rows = bucket === null ? 'rows' : 'files';
  const roles = hit.map((h) => h.role);
  const policies = [];
  for (const h of hit) for (const x of h.r.policies) if (!policies.includes(x)) policies.push(x);
  const first = hit[0].r;
  const half = halfFor(entry, cmd === 'select');
  const access = half?.access ?? 'undeclared';
  const action = (bucket === null ? ACTION : BUCKET_ACTION)[cmd];
  const by = policies.length ? `policy ${quoteList(policies)}` : 'no policy';
  const what = first.gate === 'check'
    ? `${who(p, roles)} can ${cmd === 'update' ? `change a ${rows.slice(0, -1)} so that it belongs to someone else` : `${action} ${rows} that belong to someone else`}: ${by} lets the new ${rows.slice(0, -1)} through because ${first.why}`
    : first.state === 'ok' ? `${who(p, roles)} can ${action} ${rows} through ${by}`
      : `${who(p, roles)} can ${action} ${rows} that are not theirs: ${by} lets them through because ${first.why}`;
  const said = entry ? declaredText(entry) : '';
  const intent = entry ? ` The brief says ${bucket === null ? said : said.replaceAll('the row\'s', 'the file\'s')}.` : '';
  // A write half of server beside a read some client may make reads as
  // public-read does: only the writes go.
  const fixKey = isSplit(entry) && access === 'server' && cmd !== 'select' && entry.read.access !== 'server' ? 'public-read' : access;
  const fix = entry ? ` To fix it, ${FIX[fixKey](half, brief, t)}${first.gate === 'check' ? ' in its with check' : ''}${bucket !== null && fixKey !== 'server' && fixKey !== 'public-read' ? `, after bucket_id = '${bucket}'` : ''}.` : ` Scope it to the caller, and add the ${bucket === null ? 'table' : 'bucket'} to the brief.`;
  const tenant = access === 'tenant';
  // A storage.objects policy that tests no bucket covers every bucket: no
  // one rewrite of it is right for all of them.
  const everyBucket = bucket !== null && policies.some((x) => !x.bucketed);
  const fixOf = everyBucket
    ? { kind: 'guided', locations: policies.map(placeOf), note: `${policies.filter((x) => !x.bucketed).length === 1 ? 'This policy tests' : 'These policies test'} no bucket_id, so ${policies.filter((x) => !x.bucketed).length === 1 ? 'it covers' : 'they cover'} every bucket: give each bucket its own policies, each starting with bucket_id = '<id>' and scoped as the brief declares for that bucket.` }
    : policyFix(p, t, entry, brief, cmd, policies, bucket);
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, dir, bucket === null ? id : `${id}:${bucket}`, cmd),
    message: `${label}, ${cmd} (as ${roles.join(' and ')}): ${what}.${intent}${fix}`,
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-06'],
    where: { locations: policies.length ? policies.map(placeOf) : [placeOf({ at: t.created })], resources: [bucket === null ? { kind: 'table', name: id } : { kind: 'bucket', name: bucket }] },
    extension: checked({
      strength: 'MUST',
      cwe: tenant ? ['CWE-863'] : ['CWE-639', 'CWE-863'],
      asvs: tenant ? ['v5.0.0-8.2.2', 'v5.0.0-8.4.1'] : ['v5.0.0-8.2.2'],
      top10: ['A01:2025'],
      supabase: dir,
      table: id,
      ...(bucket === null ? {} : { bucket }),
      access,
      ...declaredHalves(entry),
      roles,
      commands: [cmd],
      policies: names(policies),
      ...(fixOf ? { fix: fixOf } : {}),
    }, id),
  });
}

// ---- Supabase Storage buckets ----

// Every bucket the migrations create (insert into storage.buckets) or a
// storage.objects policy names (bucket_id = '<id>'), judged against the
// brief's supabase.buckets: the policies that test this bucket, and those
// that test none, with the bucket test taken out. A bucket the brief does
// not declare is a brief-missing warning; a public bucket whose read half
// is not public is an error, since its files are served by URL to anyone
// whatever the policies say.
function buckets({ p, dir, state, brief, briefFile, briefGaps, ctx, findings, say, notes, gaps }) {
  const objects = state.storage.objects;
  const policies = [...objects.policies.values()].map((x) => {
    const u = bucketOf(x.using);
    const c = bucketOf(x.check);
    // A using and a with check that test different buckets (or one tests
    // none) let an update move a file from one bucket into another: not
    // judged as either bucket's alone, a gap, and the policy is taken to
    // cover every bucket.
    if (x.using && x.check && u.bucket !== c.bucket) {
      gaps.push(`${x.at.file}:${x.at.line}: policy "${x.name}" on storage.objects tests ${u.bucket === null ? 'no bucket' : `bucket ${u.bucket}`} in using and ${c.bucket === null ? 'no bucket' : `bucket ${c.bucket}`} in with check, so an update can move a file between buckets; not judged bucket by bucket`);
      return { ...x, bucket: null, bucketed: false };
    }
    return { ...x, using: u.rest, check: c.rest, bucket: u.bucket ?? c.bucket, bucketed: (u.bucket ?? c.bucket) !== null };
  });
  const ids = new Map();
  for (const b of state.storage.buckets.values()) ids.set(b.id, { at: b.at, public: b.public });
  for (const x of policies) if (x.bucket !== null && !ids.has(x.bucket)) ids.set(x.bucket, { at: x.at, public: false, named: true });
  const declared = brief?.supabase?.buckets ?? {};
  for (const id of Object.keys(declared)) if (!ids.has(id)) notes.push(`${briefFile}: bucket ${id} is not one the migrations in ${dir} create or a storage.objects policy names`);
  if (!p.exposed.includes('storage')) return 0;
  let count = 0;
  for (const [id, b] of [...ids].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) perFile(gaps, b.at.file, () => {
    const entry = declared[id] ?? null;
    const t = { ...objects, created: b.at, policies: new Map(policies.filter((x) => x.bucket === null || x.bucket === id).map((x) => [x.name, x])) };
    if (!entry && !briefGaps.length) {
      say(finding({
        specialist: 'kerckhoffs',
        check: MISSING,
        severity: 'warning',
        fingerprint: fingerprint(MISSING, dir, `storage.objects:${id}`),
        message: `storage bucket ${id} is reachable through the Storage API by anon and authenticated${b.public ? ', and is public, so its files are served by URL to anyone' : ''}, and ${briefFile ? `${briefFile} does not say who may reach it` : `there is no ${BRIEF} that says who may reach it`}, so whether its policies let in the right people was not judged. Add it to ${briefFile ?? `a ${BRIEF} (beside ${dir})`} under supabase.buckets as owner (by a folder or a column), public-read, public or server.`,
        floor: 'security',
        detection: ['static'],
        rules: ['AUZ-10'],
        where: { locations: [placeOf({ at: b.at })], resources: [{ kind: 'bucket', name: id }] },
        extension: checked({ strength: 'MUST', cwe: [], top10: ['A06:2025'], asvs: ['v5.0.0-8.1.1'], supabase: dir, table: 'storage.objects', bucket: id, access: 'undeclared', roles: ROLES }, id),
      }), true);
    }
    count++;
    if (b.public && entry && halfFor(entry, true).access !== 'public') findings.push(publicBucket(p, dir, id, b, entry));
    for (const cmd of COMMANDS) {
      const hit = [];
      for (const role of ROLES) {
        const v = verdict(t, halfFor(entry, cmd === 'select'), role, cmd, ctx);
        if (v.gap) gaps.push(v.gap.replace(/^storage\.objects:/, `storage bucket ${id}:`));
        if (v.hit) hit.push({ role, r: v.hit });
      }
      if (hit.length) findings.push(report(p, t, entry, cmd, hit, brief, id));
    }
  });
  return count;
}

// A bucket created public whose brief does not make its reads public.
function publicBucket(p, dir, id, b, entry) {
  const quoted = `'${id.replaceAll("'", "''")}'`;
  const said = declaredText(entry).replaceAll('the row\'s', 'the file\'s');
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, dir, `storage.objects:${id}`, 'public'),
    message: `storage bucket ${id} is public (${b.at.file}:${b.at.line}): every file in it is served by URL to anyone who has or guesses the path, whatever the policies on storage.objects say. The brief says ${said}. To fix it, make the bucket private and hand out signed URLs: update storage.buckets set public = false where id = ${quoted}.`,
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-06'],
    where: { locations: [placeOf({ at: b.at })], resources: [{ kind: 'bucket', name: id }] },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-639', 'CWE-863'],
      asvs: ['v5.0.0-8.2.2'],
      top10: ['A01:2025'],
      supabase: dir,
      table: 'storage.objects',
      bucket: id,
      access: halfFor(entry, true).access,
      ...declaredHalves(entry),
      roles: ROLES,
      commands: ['select'],
      policies: [],
      fix: {
        kind: 'auto',
        edits: [{ create: nextMigration(p, `fix_storage_bucket_${id}_private`.replace(/[^A-Za-z0-9_]/g, '_')), content: `update storage.buckets set public = false where id = ${quoted};\n` }],
        note: 'Public URLs to its files stop working: serve them through signed URLs (createSignedUrl), which the policies on storage.objects govern.',
      },
    }, id),
  });
}
