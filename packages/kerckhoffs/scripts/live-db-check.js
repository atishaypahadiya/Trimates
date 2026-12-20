// The live database fixtures, scanned and scored (scripts/live-db-check.sh
// starts and stops the stack). For each twin of every fixture pair whose
// checks the database confirms: a fresh database built as the Supabase CLI
// builds one (migrations, then supabase/seed.sql), then live/after-
// migrations.sql, standing for a change made in the dashboard; a checksum;
// node bin/kerckhoffs.js <twin> --live-db; the checksum again. A twin
// passes when the report is complete and read live, the database is
// unchanged, no password reaches the report, nothing is contradicted, and
// it scores against the pair's defects.json: on the planted twin every
// defect caught and read live, on either twin nothing else but the expected
// rows. One line per twin, PASS or FAIL; exit 1 on any FAIL.
//
//   stub <container> <port>      the pinned postgres image with Supabase's
//                                stand-in; the password is in
//                                KERCKHOFFS_CHECK_DB_PASSWORD
//   supabase <container> <dir>   a local Supabase started by the CLI in
//                                <dir>, reset for each twin

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../core/fixture-score.js';
import { copyTwin } from './fixture-test.js';
import { STUB, migrations } from './pg-probe.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORK = join(ROOT, 'dist', 'live-db');
const FIXTURES = ['functions', 'privilege-columns', 'live-db-dashboard', 'live-db-hostile', 'live-db-timeouts'];
// The Supabase CLI's local database: its documented default sign-in.
const SUPABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const [stack, container, where] = process.argv.slice(2);
if (!['stub', 'supabase'].includes(stack) || !container || !where) {
  console.error('usage: node scripts/live-db-check.js stub <container> <port> | supabase <container> <project dir>');
  process.exit(64);
}
const PASSWORD = stack === 'stub' ? process.env.KERCKHOFFS_CHECK_DB_PASSWORD ?? '' : 'postgres';
if (!PASSWORD) { console.error('live-db-check: KERCKHOFFS_CHECK_DB_PASSWORD is not set'); process.exit(64); }

// Supabase's postgres role is no superuser, and the checksum reads pg_authid.
const ADMIN = stack === 'stub' ? 'postgres' : 'supabase_admin';
function psql(db, sql, { user = 'postgres', vars = {} } = {}) {
  const auth = stack === 'stub' ? [] : ['-e', `PGPASSWORD=${PASSWORD}`];
  const host = stack === 'stub' ? [] : ['-h', '127.0.0.1'];
  const r = spawnSync('docker', ['exec', '-i', ...auth, container, 'psql', '-X', ...host, '-U', user, '-d', db, '-At', '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`])], { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
const step = (db, what, sql, opts) => {
  const r = psql(db, sql, opts);
  if (r.status !== 0) throw new Error(`${what} did not apply: ${r.err.split('\n')[0]}`);
};

const ROLES = `
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
`;

// The planted twins must never be reachable from the network, so the run
// stops at once if any container of the stack publishes a port off loopback.
const NETWORK = process.env.KERCKHOFFS_CHECK_NETWORK ?? '';
if (stack === 'supabase' && !NETWORK) { console.error('live-db-check: KERCKHOFFS_CHECK_NETWORK is not set'); process.exit(64); }
function loopbackOnly() {
  const docker = (...args) => {
    const r = spawnSync('docker', args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`docker ${args[0]}: ${(r.stderr ?? '').trim()}`);
    return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  };
  const names = docker('ps', '--filter', `network=${NETWORK}`, '--format', '{{.Names}}');
  if (!names.includes(container)) throw new Error(`${container} is not running on ${NETWORK}`);
  const open = names.flatMap((n) => docker('port', n).filter((p) => !/-> 127\.0\.0\.1:\d+$/.test(p)).map((p) => `${n} ${p}`));
  if (open.length) {
    console.error(`live-db-check: published off loopback, stopping: ${open.join('; ')}`);
    process.exit(1);
  }
}
if (stack === 'supabase') loopbackOnly();

const dashboard = (twinDir) => join(twinDir, 'live', 'after-migrations.sql');
const seedOf = (twinDir) => join(twinDir, 'supabase', 'seed.sql');

let made = 0;
// Returns the database name and the URL the scan reads it at.
function prepareStub(twinDir) {
  const db = `live${++made}`;
  step('postgres', 'roles', ROLES);
  step('postgres', 'create database', `create database ${db};`);
  step(db, 'stub', STUB, { vars: { DBNAME: db } });
  for (const f of migrations(twinDir)) step(db, f.slice(twinDir.length + 1), readFileSync(f, 'utf8'));
  for (const f of [seedOf(twinDir), dashboard(twinDir)]) if (existsSync(f)) step(db, f.slice(twinDir.length + 1), readFileSync(f, 'utf8'));
  return { db, url: `postgresql://postgres:${encodeURIComponent(PASSWORD)}@127.0.0.1:${where}/${db}` };
}

// The twin's migrations and seed in the shared project, then a reset: the
// CLI drops the database, builds it again and applies both as it would for
// the owner. The dashboard change is applied as the dashboard does, as postgres.
function prepareSupabase(twinDir) {
  const project = join(where, 'supabase');
  rmSync(join(project, 'migrations'), { recursive: true, force: true });
  mkdirSync(join(project, 'migrations'), { recursive: true });
  for (const f of migrations(twinDir)) cpSync(f, join(project, 'migrations', f.slice(f.lastIndexOf('/') + 1)));
  rmSync(join(project, 'seed.sql'), { force: true });
  if (existsSync(seedOf(twinDir))) cpSync(seedOf(twinDir), join(project, 'seed.sql'));
  const r = spawnSync('supabase', ['db', 'reset', '--local', '--workdir', where, '--network-id', NETWORK], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`supabase db reset: ${((r.stderr || r.stdout) ?? '').trim().split('\n').slice(-2).join(' ')}`);
  // The reset makes the database container again, so its ports are read again.
  loopbackOnly();
  if (existsSync(dashboard(twinDir))) step('postgres', 'live/after-migrations.sql', readFileSync(dashboard(twinDir), 'utf8'));
  return { db: 'postgres', url: SUPABASE_URL };
}

// Every row with its xmin and ctid (so a write put back by hand still
// differs), every sequence's position, and every grant, policy, trigger,
// function, schema, role and setting outside the system schemas: equal
// before and after a scan means the scan changed nothing.
const USER_NS = `n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast') and n.nspname not like 'pg_temp_%' and n.nspname not like 'pg_toast_temp_%'`;
const CHECKSUM = `
select md5(coalesce(string_agg(r, '|' order by r), '')) from (
  select 'rows:' || c.oid::regclass::text || '=' || (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(t.xmin::text || t.ctid::text || t::text, %L order by t::text), %L)) as h from %s t', ',', '', c.oid::regclass), false, true, '')))[1]::text as r
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and ${USER_NS}
  union all
  select 'seq:' || s.seqrelid::regclass::text || '=' || coalesce(pg_sequence_last_value(s.seqrelid)::text, 'unset') from pg_sequence s
  union all
  select 'rel:' || c.oid::regclass::text || '=' || c.relkind::text || c.relrowsecurity::text || c.relforcerowsecurity::text || coalesce(c.relacl::text, '') || coalesce((select string_agg(a.attname || a.atttypid::text || a.attnotnull::text || coalesce(a.attacl::text, '') || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), ',' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped), '')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${USER_NS}
  union all
  select 'fn:' || p.oid::regprocedure::text || '=' || coalesce(p.proacl::text, '') || p.prosecdef::text || coalesce(p.proconfig::text, '') || md5(p.prosrc) || p.proowner::text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${USER_NS}
  union all
  select 'pol:' || schemaname || '.' || tablename || '.' || policyname || '=' || permissive || roles::text || cmd || coalesce(qual, '') || coalesce(with_check, '') from pg_policies
  union all
  select 'trg:' || t.tgrelid::regclass::text || '.' || t.tgname || '=' || t.tgenabled::text || pg_get_triggerdef(t.oid) from pg_trigger t where not t.tgisinternal
  union all
  select 'nsp:' || n.nspname || '=' || coalesce(n.nspacl::text, '') || n.nspowner::text from pg_namespace n where ${USER_NS}
  union all
  select 'defacl:' || d.defaclrole::text || d.defaclnamespace::text || d.defaclobjtype::text || d.defaclacl::text from pg_default_acl d
  union all
  select 'role:' || r.rolname || '=' || r.rolsuper::text || r.rolinherit::text || r.rolcreaterole::text || r.rolcreatedb::text || r.rolcanlogin::text || r.rolbypassrls::text || coalesce(r.rolpassword, '') from pg_authid r
  union all
  select 'member:' || m.roleid::regrole::text || '>' || m.member::regrole::text || m.admin_option::text from pg_auth_members m
  union all
  select 'setting:' || coalesce(s.setdatabase::text, '') || '.' || coalesce(s.setrole::text, '') || '=' || s.setconfig::text from pg_db_role_setting s
  union all
  select 'ext:' || e.extname || '=' || e.extversion from pg_extension e
  union all
  select 'fdw:' || srvname || coalesce(srvoptions::text, '') from pg_foreign_server
) x;
`;
function checksum(db) {
  const r = psql(db, CHECKSUM, { user: ADMIN });
  if (r.status !== 0) throw new Error(`checksum: ${r.err.split('\n')[0]}`);
  return r.out;
}

function scan(twinDir, out, url) {
  mkdirSync(dirname(out), { recursive: true });
  rmSync(out, { force: true });
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'kerckhoffs.js'), twinDir, '--live-db', '--out', out], { encoding: 'utf8', env: { ...process.env, KERCKHOFFS_LIVE_DATABASE_URL: url }, timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  let text = '';
  let report = null;
  try { text = readFileSync(out, 'utf8'); report = JSON.parse(text); } catch {}
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, text, report };
}

const leaks = (text) => [PASSWORD, encodeURIComponent(PASSWORD)].some((p) => String(text ?? '').includes(p));
// The CLI's password is the word postgres, which reports hold as a role
// name; there only the URL in liveDb.target can show whether it leaked.
const leaked = (s) => (stack === 'stub' ? [s.text, s.out].some(leaks) : String(s.report?.kerckhoffs?.liveDb?.target ?? '').includes(':postgres@'));

// What a twin alone can fail on, before scoring the pair.
function problemsOf(s, before, after) {
  const p = [];
  if (![0, 1].includes(s.status)) p.push(`the scan exited ${s.status}: ${s.out.trim().split('\n')[0] ?? ''}`);
  if (!s.report) return [...p, 'no report was written'];
  if (s.report.status !== 'complete') p.push(`the report is ${s.report.status} (${s.report.reason ?? 'no reason given'})`);
  if (!s.report.kerckhoffs?.liveDb) p.push('the report has no live database run data');
  if (before !== after) p.push('the database changed during the scan');
  if (leaked(s)) p.push('the password reaches the report or output');
  const contradicted = s.report.kerckhoffs?.liveDb?.contradicted ?? [];
  if (contradicted.length) p.push(`contradicted: ${contradicted.map((c) => c.fingerprint).join(', ')}`);
  return p;
}

// A finding only the database shows names its function or table, not a
// line, while defects.json names the line that made the defect. It is
// placed at each defect or expected row of its check whose line names that
// resource, so the pair is scored by the same rule as a static finding.
const forms = (name) => {
  const i = name.indexOf('.');
  const [schema, rest] = [name.slice(0, i), name.slice(i + 1)];
  const q = (x) => `"${x.replaceAll('"', '""')}"`;
  return [schema, q(schema)].flatMap((s) => [rest, q(rest)].map((r) => `${s}.${r}`));
};
const namesResource = (text, name) => forms(name).some((form) => {
  let at = text.indexOf(form);
  for (; at >= 0; at = text.indexOf(form, at + 1)) if (!/^[\w$"]/.test(text.slice(at + form.length))) return true;
  return false;
});
function placeLiveOnly(spec, dir, findings) {
  const rows = [...spec.defects, ...(spec.expected ?? [])];
  const lineOf = (w) => { try { return readFileSync(join(dir, w.file), 'utf8').split('\n')[w.line - 1] ?? ''; } catch { return ''; } };
  return findings.map((f) => {
    if (f.where?.locations?.length || !f.where?.resources?.length) return f;
    const locations = rows.filter((d) => d.check === f.check).flatMap((d) => [d.where].flat())
      .filter((w) => w.line !== undefined && f.where.resources.some((r) => namesResource(lineOf(w), r.name)))
      .map((w) => ({ file: w.file, line: w.line }));
    return { ...f, where: { ...f.where, locations } };
  });
}

const failures = [];
const line = (key, why) => {
  if (why.length) failures.push(key);
  console.log(why.length ? `FAIL ${key}: ${why.join('; ')}` : `PASS ${key}`);
};

for (const name of FIXTURES) {
  const spec = JSON.parse(readFileSync(join(ROOT, 'fixtures', name, 'defects.json'), 'utf8'));
  const reports = {};
  const problems = {};
  for (const twin of ['vulnerable', 'clean']) {
    problems[twin] = [];
    try {
      const dir = join(WORK, 'work', name, twin);
      copyTwin(name, twin, dir);
      const { db, url } = stack === 'stub' ? prepareStub(dir) : prepareSupabase(dir);
      const before = checksum(db);
      const s = scan(dir, join(WORK, stack, name, twin, 'report.json'), url);
      const after = checksum(db);
      problems[twin].push(...problemsOf(s, before, after));
      if (s.report?.status === 'complete') reports[twin] = { ...s.report, findings: placeLiveOnly(spec, dir, s.report.findings.filter((f) => spec.checks.includes(f.check))) };
    } catch (e) {
      problems[twin].push(e.message);
    }
  }
  if (reports.vulnerable && reports.clean) {
    const r = score(spec, { planted: reports.vulnerable, clean: reports.clean });
    if (r.missed.length) problems.vulnerable.push(`missed ${r.missed.join(', ')}`);
    const unread = r.rows.filter((row) => row.caught && !reports.vulnerable.findings.some((f) => row.findings.includes(f.fingerprint) && f.detection.includes('live')));
    if (unread.length) problems.vulnerable.push(`not read live: ${unread.map((row) => row.id).join(', ')}`);
    for (const twin of ['vulnerable', 'clean']) {
      const fps = r.falsePositives.filter((x) => x.twin === (twin === 'vulnerable' ? 'planted' : 'clean'));
      if (fps.length) problems[twin].push(`reported besides the defects: ${fps.map((x) => `${x.check} ${x.message.slice(0, 80)}`).join(' | ')}`);
      const absent = r.expectedRows.filter((e) => !(twin === 'vulnerable' ? e.planted : e.clean));
      if (absent.length) problems[twin].push(`expected and absent: ${absent.map((e) => e.id).join(', ')}`);
    }
  } else {
    // A twin is scored against its pair; without both reports neither is.
    for (const twin of ['vulnerable', 'clean']) if (reports[twin]) problems[twin].push('not scored, since the other twin has no complete report');
  }
  for (const twin of ['vulnerable', 'clean']) line(`${name}/${twin}`, problems[twin]);
}

console.log(failures.length ? `\nlive-db-check (${stack}): ${failures.length} twin(s) failed` : `\nlive-db-check (${stack}): every twin passed`);
process.exit(failures.length ? 1 : 0);
