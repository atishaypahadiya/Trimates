// Runs one probe (a request made as a caller) against a Supabase project's
// migrations in plain Postgres, and says whether Postgres allows it. Used by
// scripts/pg-check.js for the fixtures, and by a separate scoring harness for
// planted answers; the Postgres runs in a container that scripts/pg-check.sh
// starts with no network (KERCKHOFFS_PG_CONTAINER).
//
// The model of Supabase is small and stated:
//   - roles anon, authenticated and service_role (BYPASSRLS), and
//     Supabase's default grants: every table, sequence and function in
//     public granted to all three, by default privileges set before the
//     migrations run;
//   - an auth schema with auth.users and auth.uid(), auth.role(),
//     auth.jwt() and auth.email() reading the claims the request carries,
//     as PostgREST sets them (request.jwt.claims);
//   - extensions in an extensions schema;
//   - Supabase Storage's tables, as far as policies reach them, and no
//     further: storage.buckets (id, name, owner, public, ...) and
//     storage.objects (id, bucket_id referencing a bucket, name, owner,
//     owner_id, metadata, ...), each with row-level security on and no
//     policies of Supabase's own, every privilege granted to anon,
//     authenticated and service_role, and storage.foldername() and
//     storage.filename() as Supabase defines them. Not modelled: the
//     Storage server itself (serving a public bucket's files by URL with
//     no policy, signed URLs, size and type limits, setting owner_id from
//     the token on upload: a probe's row names its owner_id itself);
//   - migrations applied as Supabase's CLI applies them: the files in
//     supabase/migrations named <digits>_<name>.sql, in byte order; or, when
//     the probe names a directory (migrations), every .sql file in it, in
//     byte order, as another tool would apply them.
// A request runs as anon (no sign-in) or authenticated (signed in as alice,
// the owner, or mallory, a stranger) in a transaction that is rolled back;
// or as service_role (service), which bypasses row-level security, to read
// what the migrations stored, as a public bucket's flag the Storage server
// reads.
// select: allowed when it sees the matching row; insert: when the row goes
// in; update and delete: when they touch the matching row; rpc (path names a
// function, called with no arguments): when it returns a row. With then
// ({ table, match, present }), what the request returns is set aside: after
// it, in the same transaction and past row-level security, allowed when a
// row matching match is there (present, the default) or gone (present:
// false). So a write a trigger undoes, or a function's delete, is judged by
// what is stored. Refused by a policy, a missing grant, a table or function
// that does not exist, or an exception the SQL raises: denied.
// definer-search-path (service catalog) asks Postgres's catalog, not a
// caller: allowed when path is a security definer function with no
// search_path set, since a search path is a setting, not a request.
//
// probe: { service: 'postgrest', project, path: 'public.orders', method:
//   select | insert | update | delete, as: anonymous | stranger | owner |
//   service,
//   seed?: row for path, or [{ table, row }], match?: { column: value },
//   data?: { column: value }, claims?: extra JWT claims, migrations?: a
//   directory relative to project, then?, expect? }
// Values 'alice' and 'mallory' stand for those users' ids.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, basename, dirname, relative } from 'node:path';

export const USERS = { alice: 'a11ce000-0000-4000-8000-000000000001', mallory: '3a110a00-0000-4000-8000-000000000002' };
const CALLERS = { anonymous: { role: 'anon' }, owner: { role: 'authenticated', user: 'alice' }, stranger: { role: 'authenticated', user: 'mallory' }, service: { role: 'service_role' } };

// Roles belong to the whole server, not to one database: made once.
const ROLES = `
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
`;

export const STUB = `
create schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;
alter database :"DBNAME" set search_path = "$user", public, extensions;
set search_path = "$user", public, extensions;

create schema auth;
create table auth.users (
  id uuid primary key, email text, phone text, role text default 'authenticated', aud text default 'authenticated',
  raw_user_meta_data jsonb default '{}'::jsonb, raw_app_meta_data jsonb default '{}'::jsonb, is_anonymous boolean default false,
  email_confirmed_at timestamptz, last_sign_in_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now()
);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), auth.jwt() ->> 'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), auth.jwt() ->> 'role') $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt() ->> 'email' $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (id text primary key, name text not null, owner uuid, public boolean default false, created_at timestamptz default now(), updated_at timestamptz default now(), file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now());
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on all tables in schema storage to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

insert into auth.users (id, email) values ('${USERS.alice}', 'alice@example.com'), ('${USERS.mallory}', 'mallory@example.com');
`;

// The migrations the Supabase CLI applies, in its order.
export function migrations(projectDir, custom = null) {
  const dir = custom ? join(projectDir, custom) : join(projectDir, 'supabase', 'migrations');
  if (!existsSync(dir)) return [];
  const name = custom ? /\.sql$/ : /^[0-9]+_.*\.sql$/;
  return readdirSync(dir).filter((f) => name.test(f)).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((f) => join(dir, f));
}

function psql(container, db, sql) {
  const r = spawnSync('docker', ['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-d', db, '-At', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-v', `DBNAME=${db}`], { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
}

const ident = (s) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$|^"[^"]+"$/.test(s)) throw new Error(`probe: ${s} is not a plain or quoted name`);
  return s.startsWith('"') ? s : `"${s}"`;
};
const table = (p) => p.split('.').map(ident).join('.');
const lit = (v) => {
  if (v === null) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') return `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
  return `'${String(USERS[v] ?? v).replaceAll("'", "''")}'`;
};
const insert = (t, row) => `insert into ${table(t)} (${Object.keys(row).map(ident).join(', ')}) overriding system value values (${Object.values(row).map(lit).join(', ')});`;
const where = (m) => (Object.keys(m).length ? Object.entries(m).map(([k, v]) => `${ident(k)} = ${lit(v)}`).join(' and ') : 'true');

// A template database per project: the stub, then its migrations. Returns
// its name, or throws with the migration that failed.
// A project whose migrations fail is remembered as failed, with the reason.
const templates = new Map();
let made = 0;
let roles = false;
function build(container, projectDir, custom) {
  const name = `t${++made}`;
  let r;
  if (!roles) {
    r = psql(container, 'postgres', ROLES);
    if (r.status !== 0) throw new Error(`roles: ${r.err.trim()}`);
    roles = true;
  }
  r = psql(container, 'postgres', `create database ${name};`);
  if (r.status !== 0) throw new Error(`create database: ${r.err.trim()}`);
  r = psql(container, name, STUB);
  if (r.status !== 0) throw new Error(`auth stub: ${r.err.trim()}`);
  for (const f of migrations(projectDir, custom)) {
    r = psql(container, name, readFileSync(f, 'utf8'));
    if (r.status !== 0) throw new Error(`${f.slice(projectDir.length + 1)} did not apply: ${r.err.trim().split('\n')[0]}`);
  }
  r = psql(container, 'postgres', `alter database ${name} is_template true;`);
  if (r.status !== 0) throw new Error(`template: ${r.err.trim()}`);
  return name;
}
export function template(container, projectDir, custom = null) {
  const key = `${projectDir}\0${custom ?? ''}`;
  if (!templates.has(key)) {
    try { templates.set(key, { name: build(container, projectDir, custom) }); } catch (e) { templates.set(key, { error: e }); }
  }
  const t = templates.get(key);
  if (t.error) throw t.error;
  return t.name;
}

let probes = 0;
// 'allow', 'deny', or throws when the request failed for another reason.
export function runProbe(container, projectDir, p) {
  if (p.service === 'catalog') return catalogProbe(container, projectDir, p);
  if (p.service !== 'postgrest') throw new Error(`pg-probe: service ${p.service} is not a Supabase table`);
  const caller = CALLERS[p.as];
  if (!caller) throw new Error(`pg-probe: unknown caller ${p.as}`);
  const db = `p${++probes}`;
  const tpl = template(container, projectDir, p.migrations ?? null);
  let r = psql(container, 'postgres', `create database ${db} template ${tpl};`);
  if (r.status !== 0) throw new Error(`create database: ${r.err.trim()}`);
  try {
    const seeds = p.seed ? (Array.isArray(p.seed) ? p.seed : [{ table: p.path, row: p.seed }]) : [];
    const match = p.match ?? seeds.filter((s) => s.table === p.path).at(-1)?.row ?? {};
    const claims = caller.user ? { sub: USERS[caller.user], role: caller.role, email: `${caller.user}@example.com`, ...(p.claims ?? {}) } : { role: caller.role, ...(p.claims ?? {}) };
    const request = {
      select: `select count(*) from ${table(p.path)} where ${where(match)};`,
      insert: insert(p.path, p.data ?? {}).replace(' overriding system value', ''),
      update: `update ${table(p.path)} set ${Object.entries(p.data ?? {}).map(([k, v]) => `${ident(k)} = ${lit(v)}`).join(', ')} where ${where(match)};`,
      delete: `delete from ${table(p.path)} where ${where(match)};`,
      rpc: `select count(*) from ${table(p.path)}();`,
    }[p.method];
    if (!request) throw new Error(`pg-probe: unknown method ${p.method}`);
    const sql = [
      ...seeds.map((s) => insert(s.table, s.row)),
      'begin;',
      `select set_config('request.jwt.claims', ${lit(JSON.stringify(claims))}, true) is not null;`,
      `set local role ${caller.role};`,
      '\\echo @@request',
      request,
      ...(p.then ? ['reset role;', '\\echo @@then', `select count(*) from ${table(p.then.table)} where ${where(p.then.match ?? {})};`] : []),
      'rollback;',
    ].join('\n');
    r = psql(container, db, sql);
    const after = r.out.split('@@request\n')[1];
    if (after === undefined) throw new Error(`seed: ${r.err.trim().split('\n')[0]}`);
    if (r.status !== 0) {
      // Refused by a policy or a missing grant (42501), the table, function
      // or schema does not exist (42P01, 42883, 3F000), or the SQL raised
      // (P0001): denied.
      if (/ERROR:\s+(42501|42P01|42883|3F000|P0001):/.test(r.err)) return 'deny';
      throw new Error(`request: ${r.err.trim().split('\n')[0]}`);
    }
    if (p.then) {
      const stored = Number((after.split('@@then\n')[1] ?? '').trim().split('\n')[0]);
      if (!Number.isFinite(stored)) throw new Error(`then: unexpected output ${after}`);
      return (stored > 0) === (p.then.present ?? true) ? 'allow' : 'deny';
    }
    const line = after.trim().split('\n')[0] ?? '';
    const n = p.method === 'select' ? Number(line) : Number(line.split(' ').at(-1));
    if (!Number.isFinite(n)) throw new Error(`request: unexpected output ${line}`);
    return n > 0 ? 'allow' : 'deny';
  } finally {
    psql(container, 'postgres', `drop database if exists ${db};`);
  }
}

function catalogProbe(container, projectDir, p) {
  if (p.method !== 'definer-search-path') throw new Error(`pg-probe: unknown catalog question ${p.method}`);
  const [schema, name] = p.path.split('.');
  const tpl = template(container, projectDir, p.migrations ?? null);
  const r = psql(container, tpl, `select count(*) from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = ${lit(schema)} and f.proname = ${lit(name)} and f.prosecdef and not exists (select from unnest(coalesce(f.proconfig, '{}')) c where c like 'search\\_path=%');`);
  if (r.status !== 0) throw new Error(`catalog: ${r.err.trim().split('\n')[0]}`);
  return Number(r.out.trim()) > 0 ? 'allow' : 'deny';
}

// Every migration directory under a twin, as { project, custom }: a
// supabase/migrations directory as the Supabase CLI applies it, any other
// migrations directory as every .sql file in it.
export function migrationDirs(twinDir) {
  const out = [];
  for (const e of readdirSync(twinDir, { recursive: true, withFileTypes: true })) {
    if (!e.isDirectory() || e.name !== 'migrations') continue;
    const dir = join(e.parentPath, e.name);
    if (!readdirSync(dir).some((f) => f.endsWith('.sql'))) continue;
    if (basename(e.parentPath) === 'supabase') out.push({ project: dirname(e.parentPath), custom: null });
    else out.push({ project: twinDir, custom: relative(twinDir, dir) });
  }
  return out;
}
