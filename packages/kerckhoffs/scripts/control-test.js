// Negative controls: a passing fixture test means something only if the same
// test fails when the detector, the source maps or the scorer are wrong. Each
// control mutates a copy of a fixture (under dist/control/) or a report and
// checks that the result fails in the expected way.
//
// Usage: node scripts/control-test.js      exit 0 only when every control
//        behaves as expected (runs scripts/fixture-test.js first)

import { readFileSync, existsSync, writeFileSync, cpSync, rmSync, unlinkSync, mkdirSync, copyFileSync, readdirSync, renameSync, symlinkSync, chmodSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { run as fixtureTest } from './fixture-test.js';
import { scan as scanned, exitCode } from '../bin/kerckhoffs.js';
import { score, passed } from '../core/fixture-score.js';
import { finding } from '../core/finding.js';
import { decodeVlq } from '../lib/sourcemap.js';
import { fixtureJwt, realNames, KEY } from '../fixtures/make.js';
const KEYS_SK = KEY.sk;

// What each check says of each place, before one fault is told once.
const scan = (dir, opts = {}) => scanned(dir, { ...opts, measured: false });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'control');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const spec = (check) => JSON.parse(readFileSync(join(ROOT, 'fixtures', check, 'defects.json'), 'utf8'));
const report = (check, twin) => JSON.parse(readFileSync(join(ROOT, 'dist', 'fixtures', check, twin, 'report.json'), 'utf8'));
const fps = (r) => r.findings.map((f) => f.fingerprint);
// What is by hand on both twins, since the code does not settle it (the expected rows of fixtures/make.js).
const STAYS = new Set(['object-ownership|server.js|GET /api/catalogue/:id', 'unauthenticated-write|next-shop/app/api/newsletter/route.ts|POST /api/newsletter', 'ssrf|next-shop/app/api/webhooks/test/route.ts|POST /api/webhooks/test', 'auth-rate-limit|.|server.js|POST /api/auth/login']);
const beside = (r) => ({ ...r, findings: r.findings.filter((f) => f.severity !== 'info' || !STAYS.has(f.fingerprint)) });
// What is called a problem, without what is left to a person.
const problems = (r) => ({ ...r, findings: r.findings.filter((f) => f.severity !== 'info') });
// What a report says that the clean twin's does not, or says for another reason.
const more = (check, r) => { const say = (f) => `${f.fingerprint} ${f.kerckhoffs.byHand?.why ?? ''}`; const had = new Set(report(check, 'clean').findings.map(say)); return { ...r, findings: r.findings.filter((f) => !had.has(say(f))) }; };
// The fingerprints of what a check judged, without its notes that routes
// in a framework or language are not read.
const judged = (r) => fps(r).filter((x) => !x.includes('|not-read|'));

// A copy of a twin as the fixture test scanned it (renamed manifests, JWTs
// in place), or as it is tracked (`tracked: true`).
function copy(check, name, { tracked = false, twin = 'vulnerable' } = {}) {
  const to = join(OUT, check, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(tracked ? join(ROOT, 'fixtures', check, twin) : join(ROOT, 'dist', 'fixtures', check, 'work', twin), to, { recursive: true });
  if (tracked) realNames(to);
  return to;
}
const scored = (check, dir) => {
  const s = spec(check);
  return score(s, { planted: scan(dir, { only: s.checks }), clean: report(check, 'clean') });
};

// A tiny Base64 VLQ encoder, a third one, for mutating maps.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const vlq = (n) => { let v = n < 0 ? ((-n) << 1) | 1 : n << 1; let o = ''; do { let d = v & 31; v >>>= 5; if (v) d |= 32; o += B64[d]; } while (v); return o; };

const fixtures = fixtureTest();
ok('the fixture test itself passes before any control', fixtures.checks.every(passed) && !fixtures.problems.length && fixtures.checks.every((c) => !c.problems.length));

// ---- secret-in-bundle: source maps ----
const B = 'secret-in-bundle';
const MAP = 'dist/assets/app-3f9a1c2e.js.map';
const BUNDLE = 'dist/assets/app-3f9a1c2e.js';
{
  const d = copy(B, 'map-line-shift');
  const p = join(d, MAP);
  const m = JSON.parse(readFileSync(p, 'utf8'));
  const [first, ...rest] = m.mappings.split(',');
  const f = decodeVlq(first);
  f[2] += 1; // every original line after it moves down one: deltas carry
  m.mappings = [f.map(vlq).join(''), ...rest].join(',');
  writeFileSync(p, JSON.stringify(m));
  const r = scored(B, d);
  ok('map: original lines off by one fail the test', !passed(r) && ['k10a', 'k10b', 'k10c'].every((id) => r.missed.includes(id)), `missed ${r.missed}`);
}
{
  const d = copy(B, 'map-sources-reversed');
  const p = join(d, MAP);
  const m = JSON.parse(readFileSync(p, 'utf8'));
  m.sources.reverse();
  writeFileSync(p, JSON.stringify(m));
  const r = scored(B, d);
  ok('map: sources in the wrong order fail the test', !passed(r) && r.missed.includes('k10a'), `missed ${r.missed}`);
}
{
  const d = copy(B, 'map-removed');
  unlinkSync(join(d, MAP));
  const r = scored(B, d);
  ok('map: without the map, the mapped defects are missed', !passed(r) && ['k10a', 'k10b', 'k10c', 'k10d'].every((id) => r.missed.includes(id)), `missed ${r.missed}`);
}
{
  const d = copy(B, 'map-inline');
  const map = readFileSync(join(d, MAP));
  unlinkSync(join(d, MAP));
  const p = join(d, BUNDLE);
  writeFileSync(p, readFileSync(p, 'utf8').replace(/sourceMappingURL=\S+/, `sourceMappingURL=data:application/json;charset=utf-8;base64,${map.toString('base64')}`));
  const r = scored(B, d);
  ok('map: an inline data-URL map still leads back to the source', r.missed.join() === 'k10d', `missed ${r.missed}`);
}

// ---- secret-in-bundle: no read outside the tree ----
// A map outside the scanned tree whose source name would show up in a
// report if it were ever read.
function outsideMap() {
  const dir = join(OUT, B, 'outside');
  mkdirSync(dir, { recursive: true });
  const m = JSON.parse(readFileSync(join(ROOT, 'dist', 'fixtures', B, 'work', 'vulnerable', MAP), 'utf8'));
  m.sources = m.sources.map(() => 'OUTSIDE_THE_TREE.js');
  writeFileSync(join(dir, 'app.js.map'), JSON.stringify(m));
  return dir;
}
{
  const out = outsideMap();
  const d = copy(B, 'map-symlinked-out');
  unlinkSync(join(d, MAP));
  symlinkSync(join(out, 'app.js.map'), join(d, MAP));
  const r = scan(d, { only: spec(B).checks });
  ok('escape: a symlinked map pointing outside the tree is not read', !JSON.stringify(r).includes('OUTSIDE_THE_TREE') && r.findings.some((f) => f.fingerprint.includes('dist/assets/app-*.js|') && f.kerckhoffs.original === false));
}
{
  const out = outsideMap();
  const d = copy(B, 'map-url-out');
  const p = join(d, BUNDLE);
  const up = '../'.repeat(BUNDLE.split('/').length + 1);
  writeFileSync(p, readFileSync(p, 'utf8').replace(/sourceMappingURL=\S+/, `sourceMappingURL=${up}outside/app.js.map`));
  const r = scan(d, { only: spec(B).checks });
  ok('escape: a sourceMappingURL climbing out of the tree is not followed', !JSON.stringify(r).includes('OUTSIDE_THE_TREE'));
}
{
  const d = copy(B, 'root-symlinked-out');
  const app = join(d, 'frameworks/sveltekit');
  const away = join(OUT, B, 'outside-svelte-kit');
  rmSync(away, { recursive: true, force: true });
  renameSync(join(app, '.svelte-kit'), away);
  symlinkSync(away, join(app, '.svelte-kit'));
  const r = scan(d, { only: spec(B).checks });
  ok('escape: a client root behind a symlinked folder is not read', !fps(r).some((x) => x.includes('frameworks/sveltekit/')));
  ok('escape: a skipped client root makes the report partial, never complete', r.status === 'partial' && /symlink/.test(r.reason ?? ''), `status ${r.status}`);
  let threw = false;
  try { score(spec(B), { planted: report(B, 'vulnerable'), clean: r }); } catch { threw = true; }
  ok('escape: a partial report cannot be scored as clean', threw);
}
{
  const d = copy(B, 'unreadable-bundle');
  const p = join(d, 'frameworks/next/.next/static/chunks/app/page-5e6f7a8b.js');
  chmodSync(p, 0o000);
  const r = scan(d, { only: spec(B).checks });
  chmodSync(p, 0o644);
  ok('gap: a served file that cannot be read makes the report partial', r.status === 'partial' && /: not read/.test(r.reason ?? ''), `status ${r.status}`);
}

// ---- secret-in-bundle: symlinks above the scan root are fine ----
{
  const link = join(OUT, B, 'linked-parent');
  mkdirSync(dirname(link), { recursive: true });
  rmSync(link, { force: true });
  symlinkSync(join(ROOT, 'dist', 'fixtures', B, 'work'), link);
  const r = scored(B, join(link, 'vulnerable'));
  ok('root: the fixture under a symlinked parent folder still scores 9/9', passed(r) && r.caught === 9, `caught ${r.caught}/${r.defects}, precision ${r.precision.toFixed(2)}`);
}
{
  const link = join(OUT, B, 'linked-root');
  rmSync(link, { force: true });
  symlinkSync(join(ROOT, 'dist', 'fixtures', B, 'work', 'vulnerable'), link);
  const r = scored(B, link);
  ok('root: a scan root that is itself a symlink still scores 9/9', passed(r) && r.caught === 9, `caught ${r.caught}/${r.defects}, precision ${r.precision.toFixed(2)}`);
}

// ---- secret-in-bundle: what is served ----
{
  const d = copy(B, 'server-output-served');
  mkdirSync(join(d, 'frameworks/next/.next/static/chunks/leak'), { recursive: true });
  copyFileSync(join(d, 'frameworks/next/.next/server/app/page.js'), join(d, 'frameworks/next/.next/static/chunks/leak/page.js'));
  const r = scan(d, { only: spec(B).checks });
  const n = fps(r).filter((x) => x.includes('.next/static/chunks/leak/')).length;
  ok('scope: the server decoy, copied into .next/static, is reported', n === 3, `${n} findings`);
}
{
  const d = copy(B, 'vite-server-dir');
  mkdirSync(join(d, 'dist/server'), { recursive: true });
  mkdirSync(join(d, 'dist/other'), { recursive: true });
  copyFileSync(join(d, 'server/admin.js'), join(d, 'dist/server/admin.js'));
  copyFileSync(join(d, 'server/admin.js'), join(d, 'dist/other/admin.js'));
  const r = scan(d, { only: spec(B).checks });
  ok("scope: Vite's dist/server is skipped, any other dist/ folder is read", !fps(r).some((x) => x.includes('dist/server/')) && fps(r).some((x) => x.includes('dist/other/')));
}
{
  const d = copy(B, 'no-next-manifest');
  unlinkSync(join(d, 'frameworks/next/package.json'));
  const r = scan(d, { only: spec(B).checks });
  ok('scope: without its manifest, the Next.js app is not read', !fps(r).some((x) => x.includes('frameworks/next/')));
}
{
  const d = copy(B, 'tracked-placeholders', { tracked: true });
  const r = scored(B, d);
  ok('jwt: the tracked fixture, with placeholders only, has no JWT to find', ['k10c', 'k10i'].every((id) => r.missed.includes(id)), `missed ${r.missed}`);
}

// ---- rls-disabled (k01) ----
const R = 'rls-disabled';
const MIG = 'supabase/migrations';
{
  const d = copy(R, 'out-of-order');
  renameSync(join(d, MIG, '20260104000000_debug_checkout.sql'), join(d, MIG, '20260101500000_debug_checkout.sql'));
  const r = scored(R, d);
  ok('order: the disable read before the table exists is not applied, so k01b is missed', !passed(r) && r.missed.join() === 'k01b', `missed ${r.missed}`);
}
{
  const d = copy(R, 'do-block');
  writeFileSync(join(d, MIG, '20260106000000_fix.sql'), "do $$ begin execute 'alter table public.orders enable row level security'; end $$;\n");
  const r = scan(d, { only: [R] });
  ok('gap: a do block that runs row-level-security statements makes the report partial', r.status === 'partial' && /do block/.test(r.reason ?? ''), `status ${r.status}`);
}
{
  // A block that switches row security on by a statement it puts together:
  // the tables it names, or all there are when it takes them from the
  // catalogue, may be closed by it. One it doesn't name is still open.
  const said = (name, sql) => { const d = copy(R, name); writeFileSync(join(d, MIG, '20260106000000_loop.sql'), sql); return scan(d, { only: [R] }).findings.filter((f) => f.where.locations[0].file.startsWith('supabase/')); };
  const of = (list, id) => list.find((f) => f.fingerprint.endsWith(`|${id}`));
  const listed = said('loop-listed', "do $$ declare t text; begin foreach t in array array['orders', 'coupons'] loop execute format('alter table public.%I enable row level security', t); end loop; end $$;\n");
  ok('loop: a table the block names may be closed, so it is by hand', of(listed, 'public.orders')?.severity === 'info' && !!of(listed, 'public.orders').kerckhoffs.byHand && of(listed, 'public.coupons')?.severity === 'info', JSON.stringify(listed.map((f) => [f.fingerprint, f.severity])));
  ok('loop: a table it does not name is still a problem', of(listed, 'public.invoices')?.severity === 'error');
  const all = said('loop-all', "do $$ declare r record; begin for r in select tablename from pg_tables where schemaname = 'public' loop execute format('alter table public.%I enable row level security', r.tablename); end loop; end $$;\n");
  ok('loop: from the catalogue, every table of the schema it names may be closed', all.length === 3 && all.every((f) => f.severity === 'info'), JSON.stringify(all.map((f) => f.severity)));
  const other = said('loop-other-schema', "do $$ declare r record; begin for r in select tablename from pg_tables where schemaname = 'private' loop execute format('alter table private.%I enable row level security', r.tablename); end loop; end $$;\n");
  ok('loop: over another schema closes nothing here', other.length === 3 && other.every((f) => f.severity === 'error'), JSON.stringify(other.map((f) => f.severity)));
  const off = said('loop-disables', "do $$ declare t text; begin foreach t in array array['orders'] loop execute format('alter table public.%I disable row level security', t); end loop; end $$;\n");
  ok('loop: one that switches it off closes nothing', of(off, 'public.orders')?.severity === 'error');
  const later = said('loop-then-off', "do $$ begin execute 'alter table public.orders enable row level security'; end $$;\nalter table public.orders disable row level security;\n");
  ok('loop: switched off again after the block is a problem', of(later, 'public.orders')?.severity === 'error');
}
{
  const d = copy(R, 'unparseable');
  writeFileSync(join(d, MIG, '20260106000000_fix.sql'), 'alter table public.orders enable row level security nowait;\n');
  const r = scan(d, { only: [R] });
  ok('gap: an alter table on row-level security that cannot be read makes the report partial', r.status === 'partial' && /cannot be read/.test(r.reason ?? ''), `status ${r.status}`);
}
{
  const d = copy(R, 'linked-migration');
  const outside = join(OUT, 'linked-migration-target.sql');
  writeFileSync(outside, 'alter table public.orders enable row level security;\n');
  symlinkSync(outside, join(d, MIG, '20260106000000_linked.sql'));
  const r = scan(d, { only: [R] });
  ok('gap: a symlinked migration is not followed and makes the report partial', r.status === 'partial' && /symlink/.test(r.reason ?? ''), `status ${r.status}`);
}
{
  const d = copy(R, 'enable-after');
  writeFileSync(join(d, MIG, '20260106000000_fix.sql'), 'alter table public.orders enable row level security;\nalter table public.coupons enable row level security;\nalter table public.invoices enable row level security;\n');
  // The billing service's migrations, in the directory its brief names.
  writeFileSync(join(d, 'services/billing/db/migrations/003_fix.sql'), 'alter table public.payouts enable row level security;\n');
  const r = scan(d, { only: [R] });
  ok('state: enabling every table in a later migration leaves nothing to report', r.status === 'complete' && r.findings.length === 0, `${r.findings.length} findings`);
}
{
  // supabase.migrations in a brief: outside the brief's directory, or a
  // directory that is not there, is a gap; naming the CLI's own directory
  // reads it once.
  const brief = (d, path) => writeFileSync(join(d, 'services/billing/kerckhoffs.brief.json'), JSON.stringify({ brief: 1, supabase: { migrations: path } }));
  const up = copy(R, 'migrations-path-up');
  brief(up, '../../supabase/migrations');
  const ru = scan(up, { only: [R] });
  ok('migrations path: a .. path is not followed and makes the report partial', ru.status === 'partial' && /supabase\.migrations is not a directory at or below the brief/.test(ru.reason ?? ''), `status ${ru.status}`);
  const gone = copy(R, 'migrations-path-missing');
  brief(gone, 'db/migrate');
  const rg = scan(gone, { only: [R] });
  ok('migrations path: a directory that is not there makes the report partial', rg.status === 'partial' && /names services\/billing\/db\/migrate, which is not a directory/.test(rg.reason ?? ''), `status ${rg.status}`);
  const same = copy(R, 'migrations-path-standard');
  writeFileSync(join(same, 'kerckhoffs.brief.json'), JSON.stringify({ brief: 1, supabase: { migrations: 'supabase/migrations' } }));
  const base = scan(copy(R, 'migrations-path-none'), { only: [R] }).findings.length;
  ok('migrations path: naming supabase/migrations reads it once', scan(same, { only: [R] }).findings.length === base, `${base} without the setting`);
}
{
  const d = copy(R, 'schemas-without-public');
  const p = join(d, 'supabase/config.toml');
  writeFileSync(p, readFileSync(p, 'utf8').replace('schemas = ["public", "graphql_public"]', 'schemas = ["graphql_public"]'));
  // The root project's findings; the billing service has no config.toml.
  ok('exposure: public is exposed even when api.schemas leaves it out', scan(d, { only: [R] }).findings.filter((f) => f.where.locations[0].file.startsWith('supabase/')).length === 3);
}
{
  const d = copy(R, 'private-exposed');
  const p = join(d, 'supabase/config.toml');
  writeFileSync(p, readFileSync(p, 'utf8').replace('schemas = ["public", "graphql_public"]', 'schemas = ["public", "private"]'));
  writeFileSync(join(d, MIG, '20260106000000_grant.sql'), 'grant usage on schema private to anon;\ngrant select on private.audit_log to anon;\n');
  ok('exposure: an exposed schema with usage and a grant makes private.audit_log reachable', fps(scan(d, { only: [R] })).includes(`${R}|supabase|private.audit_log`));
}

// ---- rls-permissive and brief-missing (k02, k03) ----
const RP = 'rls-permissive';
const PCHECKS = [RP, 'brief-missing'];
{
  const d = copy(RP, 'no-brief');
  unlinkSync(join(d, 'kerckhoffs.brief.json'));
  const r = scan(d, { only: PCHECKS });
  // The root project only: apps/media keeps its own brief.
  const root = (f) => f.kerckhoffs?.supabase === 'supabase';
  const missing = r.findings.filter((f) => f.check === 'brief-missing' && root(f)).length;
  const open = r.findings.filter(root).map((f) => f.fingerprint).filter((f) => f.startsWith(`${RP}|`)).sort();
  ok('no brief: the report stays complete, with a brief-missing warning for each of the 18 reachable tables', r.status === 'complete' && missing === 18, `status ${r.status}, ${missing} warnings`);
  ok('no brief: shapes open whatever the intent are still found (k02c, k03b, k03c, k02g\'s writes, and the guestbook nothing now declares public), and only those',
    open.join() === [`${RP}|supabase|public.guestbook|insert`, `${RP}|supabase|public.invoices|select`, `${RP}|supabase|public.orders|insert`, `${RP}|supabase|public.orders|update`, `${RP}|supabase|public.posts|delete`, `${RP}|supabase|public.posts|insert`, `${RP}|supabase|public.posts|update`].join(), open.join(', '));
}
{
  // x02-14: a policy reading auth.users fails closed, a note; granting the
  // role auth.users makes it a policy like any other, and open.
  const notesOf = (r) => Object.values(r.kerckhoffs?.checks ?? {}).flatMap((c) => c.notes ?? []);
  const r = scan(copy(RP, 'auth-users'), { only: PCHECKS });
  ok('auth.users: a policy reading it is a note that it fails closed, not a finding', !fps(r).some((f) => f.includes('support_tickets')) && notesOf(r).some((n) => /^public\.support_tickets, select \(as authenticated\): policy "support_tickets: enterprise plan reads all" at .* reads auth\.users and fails closed: no client role can read auth\.users, so every request this policy guards errors$/.test(n)), notesOf(r).filter((n) => n.includes('auth.users')).join(' | '));
  const g = copy(RP, 'auth-users-granted');
  writeFileSync(join(g, MIG, '20260204000000_grant_auth_users.sql'), 'grant select on auth.users to authenticated;\n');
  const rg = scan(g, { only: PCHECKS });
  ok('auth.users: once the migrations grant the role select on it, the policy is judged, and user_metadata is open', fps(rg).includes(`${RP}|supabase|public.support_tickets|select`) && !notesOf(rg).some((n) => n.includes('fails closed')), fps(rg).filter((f) => f.includes('support')).join());
}
{
  const d = copy(RP, 'unjudgeable');
  writeFileSync(join(d, MIG, '20260204000000_shares.sql'), 'create policy "memberships: shared" on public.memberships for select to authenticated using (user_id in (select owner_id from public.shares));\n');
  const r = scan(d, { only: PCHECKS });
  // Can't verify: read, but not evaluated. Info on an owner table, the run
  // complete, the fingerprint an error would have, a guided fix.
  const f = r.findings.find((x) => x.fingerprint === `${RP}|supabase|public.memberships|select`);
  ok('can\'t verify: a condition that cannot be evaluated on an owner table is info, the report complete, with the reason and a guided fix', r.status === 'complete' && f?.severity === 'info' && /^Can't verify: /.test(f.message) && /user_id in \(select owner_id from public\.shares\)/.test(f.message) && !!f.kerckhoffs.unverified && f.kerckhoffs.fix?.kind === 'guided', `${r.status}; ${f?.severity}: ${(f?.message ?? '').slice(0, 140)}`);
}
{
  const d = copy(RP, 'unjudgeable-undeclared');
  writeFileSync(join(d, MIG, '20260204000000_shares.sql'), 'create policy "wishlists: shared" on public.wishlists for select to authenticated using (user_id in (select owner_id from public.shares));\n');
  const r = scan(d, { only: PCHECKS });
  ok('scope: the same expression on an undeclared table is not a gap', r.status === 'complete', `status ${r.status}`);
}
{
  const d = copy(RP, 'tenant-self-compare');
  writeFileSync(join(d, MIG, '20260204000000_org_notes.sql'), 'drop policy "org_notes: members" on public.org_notes;\ncreate policy "org_notes: members" on public.org_notes for all to authenticated using (exists (select 1 from public.memberships m where m.org_id = org_id and m.user_id = (select auth.uid())));\n');
  const r = scan(d, { only: PCHECKS });
  const hit = r.findings.find((f) => f.fingerprint === `${RP}|supabase|public.org_notes|select`);
  ok('intent: a bare org_id inside the membership subquery compares memberships.org_id with itself, and is reported, with a fix that qualifies the outer column', r.status === 'complete' && !!hit && /compares a column with itself/.test(hit.message) && /m\.org_id = org_notes\.org_id/.test(hit.message), `status ${r.status}`);
}
{
  const d = copy(RP, 'unparseable-policy');
  writeFileSync(join(d, MIG, '20260204000000_bad.sql'), 'create policy "orders: odd" on public.orders for select to authenticated using auth.uid() = user_id;\n');
  const r = scan(d, { only: PCHECKS });
  ok('gap: a create policy that cannot be read makes the report partial', r.status === 'partial' && /create policy/.test(r.reason ?? ''), `status ${r.status}`);
}
{
  const d = copy(RP, 'bad-brief');
  writeFileSync(join(d, 'kerckhoffs.brief.json'), '{ "brief": 1, "tables": { "public.orders": { "access": "public" } } }\n');
  const r = scan(d, { only: PCHECKS });
  ok('gap: a brief that does not match its schema (public without a reason) makes the report partial, with no brief-missing noise', r.status === 'partial' && /brief\.schema\.json/.test(r.reason ?? '') && !r.findings.some((f) => f.check === 'brief-missing' && f.kerckhoffs?.supabase === 'supabase'), `status ${r.status}`);
}
{
  const d = copy(RP, 'server-read');
  writeFileSync(join(d, MIG, '20260204000000_audit.sql'), 'create policy "audit_log: owner reads" on public.audit_log for select to authenticated using ((select auth.uid()) = id);\n');
  ok('intent: any policy that lets a client into a server table is reported, even a scoped one', fps(scan(d, { only: PCHECKS })).includes(`${RP}|supabase|public.audit_log|select`));
}
{
  const d = copy(RP, 'public-read-write');
  writeFileSync(join(d, MIG, '20260204000000_products.sql'), 'create policy "products: anyone adds" on public.products for insert to anon with check (true);\n');
  ok('intent: a write to a public-read table is reported', fps(scan(d, { only: PCHECKS })).includes(`${RP}|supabase|public.products|insert`));
}

// ---- public-key-open-table (k05) ----
const K5 = 'public-key-open-table';
{
  const d = copy(K5, 'loop-perhaps', { tracked: true });
  const open = scan(d, { only: [K5] }).findings.filter((f) => f.severity === 'error');
  const [id, dir] = [open.find((f) => /row-level security is off/.test(f.message))?.where.resources[0].name, 'supabase/migrations'];
  writeFileSync(join(d, dir, '29990101000000_loop.sql'), `do $$ begin execute format('alter table public.%I enable row level security', '${id?.split('.')[1]}'); end $$;\n`);
  const f = scan(d, { only: [K5] }).findings.find((x) => x.where.resources[0].name === id);
  ok('key: a table a block may have closed is by hand', !!id && f?.severity === 'info' && !!f.kerckhoffs.byHand, `${id} ${f?.severity}`);
}
{
  const d = copy(K5, 'no-key');
  writeFileSync(join(d, 'dist/assets/app-7c1e9a4b.js'), 'export const ready = true;\n');
  const r = scan(d, { only: [K5] });
  ok('join: with no key in the shop\'s bundle, its open tables are not this check\'s (only k05c is left)', fps(r).join() === `${K5}|apps/admin/supabase|public.admin_notes`, fps(r).join(', '));
}
{
  const d = copy(K5, 'no-project');
  rmSync(join(d, 'apps/admin/supabase'), { recursive: true });
  rmSync(join(d, 'supabase'), { recursive: true });
  rmSync(join(d, 'apps/worker/supabase'), { recursive: true });
  const r = scan(d, { only: [K5] });
  ok('join: a key with no Supabase project to join is a note, not a finding', r.status === 'complete' && r.findings.length === 0 && r.kerckhoffs.checks[K5].notes.length === 2, `${r.findings.length} findings, ${r.kerckhoffs.checks[K5].notes.length} notes`);
}
{
  const d = copy(K5, 'nearest');
  // The admin app's own project closes admin_notes; the root project's
  // open orders must not be joined to the admin app's key.
  writeFileSync(join(d, 'apps/admin/supabase/migrations/20260302000000_rls.sql'), 'alter table public.admin_notes enable row level security;\n');
  rmSync(join(d, 'dist/assets/app-7c1e9a4b.js'));
  ok('join: a key is joined to the nearest Supabase project only', scan(d, { only: [K5] }).findings.length === 0);
}
for (const signup of [true, false]) {
  const d = copy(K5, `signup-${signup}`, { tracked: true, twin: 'clean' });
  writeFileSync(join(d, 'supabase/migrations/20260302000000_members.sql'), 'create policy "profiles: members read" on public.profiles for select to authenticated using (true);\n');
  if (!signup) { const p = join(d, 'supabase/config.toml'); writeFileSync(p, readFileSync(p, 'utf8').replace('enable_signup = true', 'enable_signup = false')); }
  const hit = fps(scan(d, { only: [K5] })).includes(`${K5}|supabase|public.profiles`);
  ok(`roles: a policy open to authenticated only is reached with the key ${signup ? 'when sign-ups are on' : 'not at all when sign-ups are off'}`, hit === signup);
}

// ---- service-key-in-request (k42) ----
{
  const SK = 'service-key-in-request';
  const d = copy(SK, 'user-route', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("app.get('/api/admin/users', requireAdmin,", "app.get('/api/admin/users', requireUser,"));
  const r = scan(d, { only: [SK] });
  ok('service key: the admin route\'s query behind requireUser instead acts for a user, and is reported; behind requireAdmin it is not', r.status === 'complete' && fps(r).join() === `${SK}|server.js|GET /api/admin/users`, fps(r).join(', '));
  const w = copy(SK, 'wrapped', { twin: 'vulnerable' });
  const g = join(w, 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace("app.get('/api/orders', requireUser, async (req, res) => {", "app.get('/api/orders', requireUser, asyncHandler(async (req, res) => {").replace("  res.json(200, data);\n});", "  res.json(200, data);\n}));"));
  ok('service key: a handler passed through a wrapper is not followed (a documented gap): only k42b is left', fps(scan(w, { only: [SK] })).join() === `${SK}|server.js|PATCH /api/profile`, fps(scan(w, { only: [SK] })).join(', '));
}

// ---- object-ownership (k06) ----
{
  const OO = 'object-ownership';
  const d = copy(OO, 'no-compare', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("  if (!rows[0] || rows[0].user_id !== req.user.id) return res.json(404, { error: 'not found' });\n", "  if (!rows[0]) return res.json(404, { error: 'not found' });\n"));
  const r = beside(scan(d, { only: [OO] }));
  ok('object ownership: without the owner comparison, the invoice read by id is reported', fps(r).join() === `${OO}|server.js|GET /api/invoices/:id`, fps(r).join(', '));
  const m = copy(OO, 'no-migrations', { twin: 'clean' });
  rmSync(join(m, 'db'), { recursive: true });
  ok('object ownership: with no migrations of its own project to show products have no owner, a signed-in product read by id is reported, whatever the sibling next-shop/ migrations say', fps(scan(m, { only: [OO] })).join() === `${OO}|server.js|GET /api/catalogue/:id`, fps(scan(m, { only: [OO] })).join(', '));
}

// ---- unauthenticated-write (k07) ----
{
  const UW = 'unauthenticated-write';
  const d = copy(UW, 'logs-only', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("  if (!session) return res.json(401, { error: 'sign in' });", "  if (!session) console.warn('anonymous cart change');"));
  ok('unauthenticated write: a guard that logs instead of refusing leaves the cart delete open, and it is reported', fps(beside(scan(d, { only: [UW] }))).join() === `${UW}|server.js|DELETE /api/cart/items/:id`, fps(beside(scan(d, { only: [UW] }))).join(', '));
  const m = copy(UW, 'use-after', { twin: 'clean' });
  const g = join(m, 'server.js');
  const text = readFileSync(g, 'utf8');
  const use = "app.use('/api/admin', requireAdmin);\n";
  writeFileSync(g, text.replace(use, '').replace("app.listen(3000", `${use}app.listen(3000`));
  ok('unauthenticated write: app.use registered after the admin route does not guard it, and the route is reported', fps(beside(scan(m, { only: [UW] }))).join() === `${UW}|server.js|DELETE /api/admin/products/:id`, fps(beside(scan(m, { only: [UW] }))).join(', '));
}

// ---- Two projects in one scan never affect each other ----
{
  const OO = 'object-ownership';
  const base = fps(scan(copy(OO, 'siblings-base', { twin: 'clean' }), { only: [OO] }));
  const d = copy(OO, 'siblings', { twin: 'clean' });
  // The sibling declares products with an owner column, and orders with none.
  writeFileSync(join(d, 'next-shop', 'db', 'migrations', '0002_other.sql'), 'create table products (id uuid primary key, user_id uuid not null);\ncreate table invoices (id uuid primary key, pdf_path text not null);\n');
  const got = fps(scan(d, { only: [OO] }));
  ok("object ownership: a sibling project's migrations change nothing in the root project's results", got.join() === base.join(), got.join(', '));
  const shared = copy(OO, 'shared-migrations', { twin: 'clean' });
  rmSync(join(shared, 'next-shop', 'db'), { recursive: true });
  const next = join(shared, 'next-shop', 'app', 'api', 'products', '[id]', 'route.ts');
  writeFileSync(next, readFileSync(next, 'utf8').replace("export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {\n", "export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {\n  const session = await auth(); if (!session) return NextResponse.json({}, { status: 401 });\n").replace("import { db } from '@/lib/db';", "import { db } from '@/lib/db';\nimport { auth } from '@/lib/auth';"));
  ok("object ownership: a project with no migrations of its own sees the ones above it (the root's), so a signed-in read of products is by hand and no problem", scan(shared, { only: [OO] }).findings.every((x) => x.kerckhoffs.byHand), fps(scan(shared, { only: [OO] })).join(', '));

  const CO = 'client-only-auth';
  const two = join(OUT, CO, 'two-apps');
  rmSync(two, { recursive: true, force: true });
  const app = (dir, route, page) => {
    mkdirSync(join(two, dir, 'public'), { recursive: true });
    writeFileSync(join(two, dir, 'package.json'), JSON.stringify({ name: dir, private: true }) + '\n');
    writeFileSync(join(two, dir, 'server.js'), route);
    if (page) writeFileSync(join(two, dir, 'public', 'admin.js'), page);
  };
  const page = "if (localStorage.getItem('isAdmin') !== 'true') location.href = '/';\nconst stats = await (await fetch('/api/admin/stats')).json();\n";
  app('shop-a', "app.get('/api/admin/stats', async (req, res) => res.json(200, { orders: 1 }));\n");
  app('shop-b', "app.get('/api/admin/stats', requireAdmin, async (req, res) => res.json(200, { orders: 1 }));\n", page);
  // Nothing brings requireAdmin in, so on its own page the route is by hand.
  const pair = fps(((r) => ({ ...r, findings: r.findings.filter((x) => !x.kerckhoffs.byHand) }))(scan(two, { only: [CO] })));
  ok("client-only auth: a page in one app is never paired with another app's route of the same path", pair.length === 0, pair.join(', '));
  rmSync(join(two, 'shop-b', 'server.js'));

  // The frameworks a project uses are read again by every scan: the
  // second scan of one directory sees a dependency added after the first.
  const NR = 'object-ownership';
  const again = join(OUT, NR, 'rescan');
  rmSync(again, { recursive: true, force: true });
  mkdirSync(again, { recursive: true });
  writeFileSync(join(again, 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"5.1.0"}}\n');
  const first = scan(again, { only: [NR] }).findings.length;
  writeFileSync(join(again, 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"5.1.0","koa":"3.0.1"}}\n');
  const second = fps(scan(again, { only: [NR] }));
  ok('route frameworks: a second scan of the same directory sees a framework added since the first', first === 0 && second.join() === `${NR}|not-read|.|koa`, `${first} then ${second.join(', ')}`);
  const front = fps(scan(two, { only: [CO] }));
  ok('client-only auth: a front end with no routes of its own is paired with the API beside it', front.join() === `${CO}|shop-a/server.js|GET /api/admin/stats`, front.join(', '));
}

// ---- client-only-auth (k08) ----
{
  const CO = 'client-only-auth';
  const d = copy(CO, 'no-role', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("  if (req.user.role !== 'admin') return res.json(403, { error: 'forbidden' });\n", ''));
  ok('client-only auth: without its role comparison, the users route the admin page calls is reported', fps(scan(d, { only: [CO] })).join() === `${CO}|server.js|GET /api/admin/users`, fps(scan(d, { only: [CO] })).join(', '));
  const j = copy(CO, 'jsx', { twin: 'clean' });
  mkdirSync(join(j, 'src'), { recursive: true });
  writeFileSync(join(j, 'src', 'Billing.js'), "export function Billing() {\n  if (localStorage.getItem('isStaff') !== 'yes') return <p>You can't see this.</p>;\n  fetch('/api/account');\n  return <p>Billing</p>;\n}\n");
  const r = scan(j, { only: [CO] });
  ok('client-only auth: a React page with JSX in a .js file is read as text, and noted, not left unread: the run is complete and the role-less account route it calls is reported', r.status === 'complete' && fps(r).join() === `${CO}|server.js|GET /api/account`, `${r.status} ${fps(r).join(', ')}`);
}

// ---- jwt-unverified (k09) ----
{
  const JW = 'jwt-unverified';
  const d = copy(JW, 'header-only', { twin: 'clean' });
  const f = join(d, 'server', 'session.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("  return jwt.verify(idToken, keyFor(header.kid), { algorithms: ['RS256'] });", '  return jwt.decode(idToken).sub;'));
  const r = scan(d, { only: [JW] });
  ok('jwt: with the verify after the header decode gone, the claims read from it are reported, and the header alone is not', r.findings.length === 1 && r.findings.every((x) => x.where.locations[0].file === 'server/session.js'), fps(r).join(', '));
  const n = copy(JW, 'alg-none', { twin: 'clean' });
  const g = join(n, 'server', 'session.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace("algorithms: ['HS256'], maxAge: '15m'", "algorithms: ['HS256', 'none'], maxAge: '15m'"));
  ok('jwt: a verify whose algorithm list allows none is reported', fps(scan(n, { only: [JW] })).join() === `${JW}|server/session.js|verify-none|1`, fps(scan(n, { only: [JW] })).join(', '));
}

// ---- deny-by-default (k41) ----
{
  const DD = 'deny-by-default';
  const route = "app.get('/reports/sales', async (req, res) => res.json(200, (await db.query('select sum(total_cents) from orders')).rows[0]));\n";
  const d = copy(DD, 'outside', { twin: 'clean' });
  const f = join(d, 'admin', 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("app.listen(3001", `${route}app.listen(3001`));
  ok('deny by default: a route added outside the one /admin mount starts open, and the mount is reported', judged(scan(d, { only: [DD] })).join() === `${DD}|admin/server.js|mounts|/admin`, fps(scan(d, { only: [DD] })).join(', '));
  // Languages not read: the fallbacks when no framework is declared.
  const l = copy(DD, 'languages', { twin: 'clean' });
  rmSync(join(l, 'php-site', 'composer.json'));
  rmSync(join(l, 'rb-api', 'Gemfile'));
  writeFileSync(join(l, 'rb-api', 'config.ru'), "require_relative 'app'\nrun Sinatra::Application\n");
  mkdirSync(join(l, 'go-cli', 'vendor', 'example.com', 'srv'), { recursive: true });
  writeFileSync(join(l, 'go-cli', 'vendor', 'example.com', 'srv', 'srv.go'), 'package srv\n\nimport "net/http"\n\nfunc Run() { http.ListenAndServe(":0", nil) }\n');
  const notes = scan(l, { only: [DD] }).findings.filter((f) => f.fingerprint.includes('|not-read|')).map((f) => `${f.where.locations[0].file}:${f.where.locations[0].line} ${f.message}`).sort();
  ok('languages not read: PHP files with no composer.json and a Rack config.ru are noted where they serve; vendored Go code is not the project\'s', notes.join(' / ') === [
    'go-api/main.go:6 deny-by-default does not read routes in Go, so it did not judge whether its routes need a signed-in caller by default: go-api/main.go:6 imports net/http and serves it. Nothing here says they are safe: check them by hand.',
    'php-site/public/index.php:1 deny-by-default does not read routes in PHP, so it did not judge whether its routes need a signed-in caller by default: php-site/public/index.php:1 is served by PHP directly. Nothing here says they are safe: check them by hand.',
    'py-api/requirements.txt:2 deny-by-default does not read routes in Python, so it did not judge whether its routes need a signed-in caller by default: py-api/requirements.txt:2 depends on fastapi. Nothing here says they are safe: check them by hand.',
    'rb-api/config.ru:1 deny-by-default does not read routes in Ruby, so it did not judge whether its routes need a signed-in caller by default: rb-api/config.ru:1 is a Rack application. Nothing here says they are safe: check them by hand.',
  ].join(' / '), notes.join(' / '));
  const g = copy(DD, 'outside-guarded', { twin: 'clean' });
  const h = join(g, 'admin', 'server.js');
  writeFileSync(h, readFileSync(h, 'utf8').replace("app.listen(3001", `${route.replace("'/reports/sales', ", "'/reports/sales', requireAdmin, ")}app.listen(3001`));
  ok('deny by default: the same route with its own requireAdmin leaves nothing open', judged(scan(g, { only: [DD] })).length === 0, fps(scan(g, { only: [DD] })).join(', '));
}

// ---- secret-in-repo (k12) ----
{
  const SR = 'secret-in-repo';
  const d = copy(SR, 'tracked', { tracked: true, twin: 'clean' });
  writeFileSync(join(d, '.env'), readFileSync(join(d, '.env'), 'utf8').replace('sk_test_', 'sk_live_'));
  const git = (...a) => execFileSync('git', ['-C', d, ...a], { stdio: 'ignore' });
  git('init', '-q');
  git('add', '-f', '.env');
  const r = scan(d, { only: [SR], measured: false });
  const got = r.findings.map((f) => `${f.severity} ${f.where.locations[0].file}:${f.where.locations[0].line}`).sort().join(', ');
  ok('secret in repo: an .env committed before .gitignore covered it is still committed, and its key is an error (the index is read, not git run)', r.status === 'complete' && got === 'error .env:2, warning .env:3, warning .env:7, warning .env:8', got);
  const n = copy(SR, 'negated', { tracked: true, twin: 'clean' });
  mkdirSync(join(n, 'worker'), { recursive: true });
  writeFileSync(join(n, 'worker', '.gitignore'), '!.env\n');
  writeFileSync(join(n, 'worker', '.env'), `STRIPE_WEBHOOK_SECRET_KEY=sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY_WORKER\n`);
  ok('secret in repo: a deeper .gitignore that re-includes .env lets its key into the repository, and it is reported', fps(scan(n, { only: [SR] })).join() === `${SR}|worker/.env|STRIPE_WEBHOOK_SECRET_KEY|1`, fps(scan(n, { only: [SR] })).join(', '));
}

// ---- secret-fallback (k13) ----
{
  const SF = 'secret-fallback';
  const d = copy(SF, 'typescript', { twin: 'clean' });
  writeFileSync(join(d, 'server', 'signing.ts'), "export const signingKey: string = import.meta.env.SIGNING_KEY ?? 'local-signing-key';\n");
  ok('secret fallback: TypeScript is read too, and import.meta.env with a signing key\'s fallback is reported', fps(scan(d, { only: [SF] })).join() === `${SF}|server/signing.ts|SIGNING_KEY|1`, fps(scan(d, { only: [SF] })).join(', '));
  const m = copy(SF, 'moved', { twin: 'clean' });
  renameSync(join(m, 'test', 'auth.test.js'), join(m, 'server', 'auth.js'));
  ok('secret fallback: the test\'s fallback, moved into server code, is reported: tests are exempt by where they are', fps(scan(m, { only: [SF] })).join() === `${SF}|server/auth.js|JWT_SECRET|1`, fps(scan(m, { only: [SF] })).join(', '));
}

// ---- secret-in-url (k43) ----
{
  const SU = 'secret-in-url';
  const d = copy(SU, 'literal', { twin: 'clean' });
  const key = 'sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY_URL';
  writeFileSync(join(d, 'server', 'billing.js'), `export const balance = () => fetch('https://api.billing.example/v1/balance?key=${key}&x=%ZZ');\n`);
  const r = scan(d, { only: [SU] });
  ok('secret in url: a secret key written into a URL literal is reported, a malformed escape beside it is no gap, and the key is not in the finding', r.status === 'complete' && fps(r).join() === `${SU}|server/billing.js|key|1` && !JSON.stringify(r).includes(key), `${r.status} ${fps(r).join(', ')}`);
  const m = copy(SU, 'server-key', { twin: 'clean' });
  const f = join(m, 'public', 'map.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace('import.meta.env.VITE_MAPS_BROWSER_KEY', 'process.env.MAPS_SERVER_KEY'));
  ok('secret in url: the maps key from a server-only variable is a secret, and reported', fps(scan(m, { only: [SU] })).join() === `${SU}|public/map.js|key|1`, fps(scan(m, { only: [SU] })).join(', '));
}

// ---- mass-assignment (k15) ----
{
  const MA = 'mass-assignment';
  const d = copy(MA, 'shapes', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("app.listen(3000", [
    "const prisma = { order: { create: async (x) => x } };",
    "app.post('/api/orders/prisma', requireUser, async (req, res) => res.json(201, await prisma.order.create({ data: req.body })));",
    "app.post('/api/orders/alias', requireUser, async (req, res) => { const data = req.body; res.json(201, await Order.create(data)); });",
    "app.listen(3000",
  ].join('\n')));
  ok('mass assignment: Prisma\'s data: req.body, and the body under another name passed bare, are both reported', fps(more(MA, scan(d, { only: [MA] }))).sort().join() === [`${MA}|server.js|POST /api/orders/alias`, `${MA}|server.js|POST /api/orders/prisma`].join(), fps(scan(d, { only: [MA] })).join(', '));
}

// ---- client-derived-value (k16) ----
{
  const CD = 'client-derived-value';
  const d = copy(CD, 'not-admin', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("'/api/admin/users/:id/role', requireAdmin,", "'/api/admin/users/:id/role', requireUser,"));
  ok('client-derived value: the role route behind requireUser instead of requireAdmin lets a user set a role, and is reported', fps(scan(d, { only: [CD] })).join() === `${CD}|server.js|PATCH /api/admin/users/:id/role`, fps(scan(d, { only: [CD] })).join(', '));
  const o = copy(CD, 'owner', { twin: 'clean' });
  const g = join(o, 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace("app.listen(3000", "app.post('/api/reviews', requireUser, async (req, res) => { const { userId, text } = req.body; res.json(201, await db.from('reviews').insert({ user_id: userId, text })); });\napp.listen(3000"));
  ok('client-derived value: an owner destructured from the body and inserted is reported', fps(scan(o, { only: [CD] })).join() === `${CD}|server.js|POST /api/reviews`, fps(scan(o, { only: [CD] })).join(', '));
}

// ---- input-bounds (k17) ----
{
  const IB = 'input-bounds';
  const d = copy(IB, 'one-sided', { twin: 'clean' });
  const f = join(d, 'server.js');
  let t = readFileSync(f, 'utf8');
  t = t.replace("  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return res.json(400, { error: 'quantity must be 1 to 99' });\n  await db.query('update cart_items", "  if (quantity < 1) return res.json(400, { error: 'at least one' });\n  await db.query('update cart_items");
  t = t.replace('Math.min(Math.max(req.body.seats | 0, 1), 8)', 'Math.max(req.body.seats | 0, 1)');
  writeFileSync(f, t);
  ok('input bounds: a quantity checked on one side only, and seats clamped from below only, are both reported', fps(more(IB, scan(d, { only: [IB] }))).sort().join() === [`${IB}|server.js|PATCH /api/cart/items/:id`, `${IB}|server.js|POST /api/bookings`].join(), fps(scan(d, { only: [IB] })).join(', '));
}

// ---- flow-order (k45) ----
{
  const FO = 'flow-order';
  const d = copy(FO, 'unverified-hook', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("  const event = stripe.webhooks.constructEvent(JSON.stringify(req.body), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);", '  const event = req.body;'));
  ok('flow order: a webhook that trusts the body without verifying it marks orders paid for anyone, and is reported', fps(problems(scan(d, { only: [FO] }))).join() === `${FO}|server.js|POST /api/webhooks/stripe`, fps(scan(d, { only: [FO] })).join(', '));
  const j = copy(FO, 'jwt-verify', { twin: 'vulnerable' });
  const g = join(j, 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace('  const orderId = req.query.order;', '  const orderId = jwt.verify(req.query.token, process.env.LINK_SECRET).orderId;'));
  ok('flow order: a jwt.verify of the link is no confirmed payment: the success page is still reported', fps(scan(j, { only: [FO] })).includes(`${FO}|server.js|GET /checkout/success`), fps(scan(j, { only: [FO] })).join(', '));
}

// ---- ssrf (k18) ----
{
  const SS = 'ssrf';
  const d = copy(SS, 'redirects', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("await fetch(target, { redirect: 'manual' })", 'await fetch(target)'));
  const r = problems(scan(d, { only: [SS] }));
  ok('ssrf: the checked preview, with redirects followed again, is reported for the redirects only', fps(r).join() === `${SS}|server.js|POST /api/preview` && /with redirects followed\./.test(r.findings[0]?.message ?? ''), r.findings.map((x) => x.message.slice(0, 120)).join(' | '));
  const h = copy(SS, 'no-host', { twin: 'clean' });
  const g = join(h, 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace(" if (src.protocol !== 'https:' || !IMAGE_HOSTS.has(src.hostname)) return res.json(400, { error: 'not allowed' });", ''));
  ok('ssrf: the image proxy with redirects off but no host check is reported for the missing check', fps(problems(scan(h, { only: [SS] }))).join() === `${SS}|server.js|GET /api/image` && /no check of the host/.test(problems(scan(h, { only: [SS] })).findings[0]?.message ?? ''), fps(beside(scan(h, { only: [SS] }))).join(', '));
}

// ---- Next.js forms: what keeps their decoys quiet ----
{
  const d = copy('csrf', 'next-no-middleware', { twin: 'clean' });
  rmSync(join(d, 'next-shop', 'middleware.ts'));
  const got = fps(scan(d, { only: ['csrf'] }));
  ok("csrf: without middleware.ts's Sec-Fetch-Site check, the App Router PUT /api/settings/theme is reported; the server action never is", got.join() === 'csrf|next-shop/app/api/settings/theme/route.ts|unguarded', got.join(', '));
  // serverActions.allowedOrigins: a wildcard widens Next.js's Origin check.
  const ao = (name, edit) => {
    const dir = copy('csrf', `allowed-origins-${name}`, { twin: 'clean' });
    const cfg = join(dir, 'next-shop', 'next.config.ts');
    writeFileSync(cfg, edit(readFileSync(cfg, 'utf8')));
    return { dir, r: scan(dir, { only: ['csrf'], measured: false }) };
  };
  const AO = 'csrf|next-shop/next.config.ts|serverActions.allowedOrigins';
  const local = ao('localhost', (t) => t.replace("'shop-preview.example.com',", "'*.localhost',"));
  ok("csrf: a wildcard under localhost (a suffix only by the list's default rule, which no one outside the machine can use) is info, not a warning", local.r.findings.length === 1 && local.r.findings[0].severity === 'info' && fps(local.r).join() === `${AO}|*.localhost`, local.r.findings.map((f) => `${f.severity} ${f.fingerprint}`).join(', '));
  const dev = ao('dev', (t) => t.replace('const config: NextConfig = {', "const config: NextConfig = {\n  allowedDevOrigins: ['*.tunnel.example.com'],"));
  ok("csrf: a wildcard in allowedDevOrigins, a different setting, is not judged", fps(dev.r).length === 0, fps(dev.r).join(', '));
  const every = ao('every', (t) => t.replace("'shop-preview.example.com',", "'*.*', '**.ck',"));
  ok("csrf: '*.*' (every two-label name) and '**.ck' (under a wildcard rule) are warnings, each saying why", every.r.findings.length === 2 && every.r.findings.every((f) => f.severity === 'warning') && /every host of exactly 2 labels/.test(every.r.findings[0].message) && /rule \*\.ck makes every name one label under ck a public suffix/.test(every.r.findings[1].message), every.r.findings.map((f) => `${f.severity}: ${f.message.slice(0, 160)}`).join(' / '));
  const variable = ao('variable', (t) => t.replace("'shop-preview.example.com',", "process.env.PREVIEW_HOST, '*.vercel.app',"));
  ok('csrf: a non-literal allowedOrigins entry is noted, and a literal wildcard beside it still reported', fps(variable.r).join() === `${AO}|*.vercel.app` && JSON.stringify(variable.r).includes('an entry of serverActions.allowedOrigins that is not a string literal is not read'), fps(variable.r).join(', '));
  const nocookie = ao('no-cookie', (t) => t.replace("'shop-preview.example.com',", "'*.vercel.app',"));
  for (const f of ['lib/auth.ts']) writeFileSync(join(nocookie.dir, 'next-shop', f), "// Bearer tokens only.\nexport async function auth() { return null; }\n");
  ok('csrf: a project that knows no user by cookie is not judged for allowedOrigins', !fps(scan(nocookie.dir, { only: ['csrf'] })).some((x) => x.startsWith(AO)), fps(scan(nocookie.dir, { only: ['csrf'] })).join(', '));
  const u = copy('unauthenticated-write', 'next-matcher', { twin: 'clean' });
  const mw = join(u, 'next-shop', 'middleware.ts');
  writeFileSync(mw, readFileSync(mw, 'utf8').replace("'/api/cart/:path*', ", ''));
  const cart = join(u, 'next-shop', 'app', 'api', 'cart', 'items', '[id]', 'route.ts');
  ok('unauthenticated-write: with /api/cart out of the matcher, session!.user.id still stops a stranger: it throws before the delete', !fps(scan(u, { only: ['unauthenticated-write'] })).some((x) => x.includes('cart')));
  writeFileSync(cart, readFileSync(cart, 'utf8').replace('session!.user.id', 'session?.user.id'));
  const got2 = fps(beside(scan(u, { only: ['unauthenticated-write'] })));
  ok('unauthenticated-write: with /api/cart out of the matcher, the App Router DELETE /api/cart/items/:id is reported', got2.join() === 'unauthenticated-write|next-shop/app/api/cart/items/[id]/route.ts|DELETE /api/cart/items/:id', got2.join(', '));
  writeFileSync(mw, readFileSync(mw, 'utf8').replace("export const config = {", "// export const config = { matcher: ['/:path*'] };\nexport const config = {"));
  ok('unauthenticated-write: a matcher in a comment is not read', fps(beside(scan(u, { only: ['unauthenticated-write'] }))).join() === got2.join());
}

// ---- csrf (k19) ----
{
  const CS = 'csrf';
  const d = copy(CS, 'cookie-api', { twin: 'clean' });
  const f = join(d, 'api', 'server', 'bearer.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("const t = (req.headers.authorization ?? '').replace(/^Bearer /, '');", "const t = (req.headers.authorization ?? '').replace(/^Bearer /, '') || req.cookies?.token;"));
  ok('csrf: the bearer API that also takes its token from a cookie is exposed, and its POST is reported', fps(scan(d, { only: [CS] })).join() === `${CS}|api/server.js|unguarded`, fps(scan(d, { only: [CS] })).join(', '));
  const m = copy(CS, 'late-guard', { twin: 'clean' });
  const g = join(m, 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace('app.use(sameOrigin);\n', '').replace("app.listen(3000", "app.use(sameOrigin);\napp.listen(3000"));
  ok('csrf: the same-origin check registered after the routes guards none of them, and they are reported', fps(scan(m, { only: [CS] })).join() === `${CS}|server.js|unguarded`, fps(scan(m, { only: [CS] })).join(', '));
}

// ---- Security headers (k20 to k26) ----
{
  const HS = 'security-headers';
  const ALL = ['csp-missing', 'csp-unsafe', 'frame-ancestors', 'hsts', 'nosniff', 'referrer-policy', 'stack-headers'];
  const d = copy(HS, 'helmet-off', { twin: 'clean' });
  const f = join(d, 'helmet-api', 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace('app.use(helmet());', 'app.use(helmet({ xContentTypeOptions: false }));'));
  ok('security-headers: helmet() with nosniff turned off leaves the API without it, and it is reported', fps(scan(d, { only: ALL })).join() === 'nosniff|helmet-api|none', fps(scan(d, { only: ALL })).join(', '));
  const y = copy(HS, 'hsts-short', { twin: 'clean' });
  const g = join(y, 'firebase', 'firebase.json');
  writeFileSync(g, readFileSync(g, 'utf8').replace('max-age=63072000', 'max-age=31535999'));
  ok('security-headers: HSTS one second under a year is reported', fps(scan(y, { only: ALL })).join() === 'hsts|firebase|firebase/firebase.json#**', fps(scan(y, { only: ALL })).join(', '));
  const n = copy(HS, 'plain-table', { twin: 'clean' });
  writeFileSync(join(n, 'plain', 'vercel.json'), '{ "cleanUrls": true }\n');
  ok('security-headers: a static site whose vercel.json sets no headers stays unjudged (no table to anchor a fix)', fps(scan(n, { only: ALL })).join() === '', fps(scan(n, { only: ALL })).join(', '));
}

// ---- cookie-flags (k27) ----
{
  const CF = 'cookie-flags';
  const d = copy(CF, 'httponly-off', { twin: 'clean' });
  const f = join(d, 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("res.cookie('__Host-session', token, { secure: true, httpOnly: true,", "res.cookie('__Host-session', token, { secure: true, httpOnly: false,"));
  ok('cookie-flags: the session cookie with httpOnly: false is reported', fps(scan(d, { only: [CF] })).join() === `${CF}|server.js|__Host-session|1`, fps(scan(d, { only: [CF] })).join(', '));
  const v = copy(CF, 'const-options', { twin: 'clean' });
  const g = join(v, 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace("res.cookie('__Host-session', token, { secure: true, httpOnly: true, sameSite: 'lax', path: '/' });", "const base = { httpOnly: true, path: '/' };\n  const opts = { ...base, secure: true };\n  res.cookie('__Host-session', token, opts);"));
  ok('cookie-flags: options from file constants, spread included, are read, and the missing SameSite is reported', fps(scan(v, { only: [CF] })).join() === `${CF}|server.js|__Host-session|1`, fps(scan(v, { only: [CF] })).join(', '));
  const u = copy(CF, 'imported-options', { twin: 'vulnerable' });
  const h = join(u, 'session', 'server.js');
  writeFileSync(h, readFileSync(h, 'utf8').replace(/app\.use\(session\(\{.*\}\)\);/, "app.use(session(sessionOptions));").replace("import session from 'express-session';", "import session from 'express-session';\nimport { sessionOptions } from './config.js';"));
  const r = scan(u, { only: [CF] });
  ok('cookie-flags: express-session options imported from another file are by hand', ((all) => all.length === 1 && all[0].kerckhoffs.byHand)(r.findings.filter((x) => x.where.locations[0].file === 'session/server.js')), fps(r).join(', '));
}

// ---- Rate limits (k28 to k30, k46) ----
{
  const RL = 'rate-limits';
  const LIM = ['auth-rate-limit', 'limiter-unmounted', 'limiter-spoofable-key', 'costly-unlimited'];
  const d = copy(RL, 'unmounted', { twin: 'clean' });
  const f = join(d, 'login', 'server.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("app.post('/api/login', loginLimiter, ", "app.post('/api/login', "));
  const r = beside(scan(d, { only: LIM }));
  ok('rate-limits: the login limiter taken off its route is reported unmounted, naming POST /api/login, and the route is not reported twice', fps(r).join() === 'limiter-unmounted|login|login/server.js|loginLimiter' && r.findings[0].where.endpoints?.[0]?.route === '/api/login', fps(r).join(', '));
  const k = copy(RL, 'header-key', { twin: 'clean' });
  const g = join(k, 'reset', 'server.js');
  writeFileSync(g, readFileSync(g, 'utf8').replace('keyGenerator: (req) => req.socket.remoteAddress', "keyGenerator: (req) => req.get('X-Forwarded-For') ?? req.socket.remoteAddress"));
  ok("rate-limits: an express-rate-limit keyGenerator reading X-Forwarded-For is reported", fps(beside(scan(k, { only: LIM }))).join() === 'limiter-spoofable-key|reset|reset/server.js|otpLimiter', fps(beside(scan(k, { only: LIM }))).join(', '));
  const u = copy(RL, 'use-before', { twin: 'vulnerable' });
  const h = join(u, 'server.js');
  writeFileSync(h, readFileSync(h, 'utf8').replace("app.post('/api/signup',", "app.use('/api/signup', rateLimit({ windowMs: 60 * 60 * 1000, limit: 10 }));\napp.post('/api/signup',"));
  ok('rate-limits: a limiter app.use-d on the path before the route limits it', !fps(beside(scan(u, { only: LIM }))).some((x) => x.startsWith('auth-rate-limit|.|')), fps(beside(scan(u, { only: LIM }))).join(', '));
  const v = scan(copy(RL, 'notes', { twin: 'vulnerable' }), { only: LIM });
  ok('rate-limits: the Supabase auth sign-in is by hand, as the service has limits of its own', v.findings.some((f) => f.fingerprint === 'auth-rate-limit|.|server.js|POST /api/auth/login' && /managed auth service/.test(f.kerckhoffs.byHand?.why ?? '')));
}

// ---- Injection (k31 to k35) ----
{
  const IJ = 'injection';
  const ALL = ['sql-concat', 'shell-exec', 'html-sink', 'unsafe-url-scheme', 'dynamic-eval'];
  const variant = (name, file, from, to) => {
    const d = copy(IJ, name, { twin: 'clean' });
    const f = join(d, file);
    const before = readFileSync(f, 'utf8');
    if (!before.includes(from)) throw new Error(`control ${name}: ${from} not in ${file}`);
    writeFileSync(f, before.replace(from, to));
    return fps(more(IJ, scan(d, { only: ALL }))).join();
  };
  let got = variant('plus', 'server.js', `db.query("select id, name from products where name ilike '%' || $1 || '%'", [q])`, `db.query("select id, name from products where name ilike '%" + q + "%'")`);
  ok('injection: SQL joined with + is reported', got === 'sql-concat|server.js|1', got);
  got = variant('shell-true', 'server.js', "execFile('zip', ['-j', `exports/${name}.zip`, `invoices/${name}.pdf`], ", "execFile(`zip -j exports/${name}.zip invoices/${name}.pdf`, [], { shell: true }, ");
  ok('injection: execFile with shell: true and a built command is reported', got === 'shell-exec|server.js|1', got);
  got = variant('redirect', 'server.js', "res.redirect(URL.canParse(next, 'https://shop.example.test') && new URL(next, 'https://shop.example.test').origin === 'https://shop.example.test' ? next : '/');", 'res.redirect(next);');
  ok('injection: a redirect to the request\'s next with no check is reported', got === 'unsafe-url-scheme|server.js|1', got);
  // The fix it names, run as it is written: it must stop what a browser reads
  // as another site, let a path of this one through, and leave nothing to report.
  const line = /(const to = typeof next .*?) then redirect to (.*?: '\/')\./.exec(scan(join(OUT, IJ, 'redirect'), { only: ['unsafe-url-scheme'] }).findings[0]?.kerckhoffs.fix.note ?? '');
  const led = (next) => { try { return new Function('next', 'origin', `${line[1]} return ${line[2]};`)(next, 'https://shop.example'); } catch (e) { return `throws ${e.code ?? e.name}`; } };
  const out = ['//other.example', '/\\other.example', '\\\\other.example', '/\t/other.example', 'https://other.example', 'javascript:alert(1)', 'http://[', 'http://%5B', undefined, ['/a']];
  const passed = out.filter((n) => led(n) !== '/');
  // On a page served over http a browser reads https:other.example as another site, and over https as a path.
  const from = (n) => new URL(led(n), 'http://shop.example/login').host;
  ok('injection: the fix it names for a redirect holds on a page served over http too', !!line && ['https:other.example', 'https:/other.example', '/.//other.example', '/%2e//other.example'].every((n) => from(n) === 'shop.example'), JSON.stringify([line, from('https:other.example')]));
  ok('injection: the fix it names for a redirect lets no other site through, and never throws', !!line && !passed.length, JSON.stringify([line, passed.map((n) => [n, led(n)])]));
  ok('injection: and still lets a path of the site itself through', !!line && new URL(led('/orders?page=2#top'), 'https://shop.example').href === 'https://shop.example/orders?page=2#top');
  const example = /res\.redirect\((.*new URL\(next.*? : '\/')\);/.exec(readFileSync(join(ROOT, 'fixtures', IJ, 'clean', 'server.js'), 'utf8'))?.[1];
  const shown = (next) => { try { return new Function('next', `return ${example};`)(next); } catch (e) { return `throws ${e.code ?? e.name}`; } };
  ok('injection: and the example app does as it says', !!example && out.every((n) => typeof n !== 'string' || shown(n) === '/') && shown('/orders?page=2#top') === '/orders?page=2#top', JSON.stringify([example, out.map(shown)]));
  got = variant('timer', 'server.js', "setTimeout(() => console.log('warm'), 100);", "app.post('/api/later', async (req, res) => { setTimeout(`notify(${req.body.id})`, 100); res.json(202, {}); });");
  ok('injection: setTimeout given a built string is reported', got === 'dynamic-eval|server.js|1', got);
  got = variant('vhtml', 'src/reviews.js', "list.innerHTML = '';", "list.insertAdjacentHTML('beforeend', reviews.map((r) => r.text).join(''));");
  ok('injection: insertAdjacentHTML with built markup is reported', got === 'html-sink|src/reviews.js|1', got);
  got = variant('ident', 'server.js', "order by ${SORTS[req.query.sort] ?? 'name'}", 'order by ${req.query.sort}');
  ok('injection: a sort column straight from the query string is reported', got === 'sql-concat|server.js|1', got);
}

// ---- Dependencies (k37, k48, k49) ----
{
  const DP = 'dependencies';
  const ALL = ['missing-package', 'lockfile-missing', 'sri-missing'];
  const d = copy(DP, 'ignored-lock', { twin: 'clean' });
  writeFileSync(join(d, '.gitignore'), 'admin/package-lock.json\n');
  ok('dependencies: a lockfile .gitignore keeps out of git is reported missing', fps(scan(d, { only: ALL })).join() === 'lockfile-missing|admin', fps(scan(d, { only: ALL })).join(', '));
  const y = copy(DP, 'yarn', { twin: 'clean' });
  rmSync(join(y, 'package-lock.json'));
  const yarn = (names) => '# yarn lockfile v1\n\n' + names.map((n) => `"${n}@^1.0.0":\n  version "1.0.0"\n`).join('\n');
  writeFileSync(join(y, 'yarn.lock'), yarn(['@supabase/supabase-js', 'chart.js', 'debug']));
  ok('dependencies: a yarn.lock that resolved every name gives nothing', fps(scan(y, { only: ALL })).join() === '', fps(scan(y, { only: ALL })).join(', '));
  writeFileSync(join(y, 'yarn.lock'), yarn(['@supabase/supabase-js', 'debug']));
  ok('dependencies: a name yarn.lock never resolved is reported', fps(scan(y, { only: ALL })).join() === 'missing-package|package.json|chart.js', fps(scan(y, { only: ALL })).join(', '));
  const b = copy(DP, 'bun', { twin: 'clean' });
  rmSync(join(b, 'package-lock.json'));
  writeFileSync(join(b, 'bun.lockb'), Buffer.from([0x23, 0x21, 0x2f, 0x75, 0x00, 0xff]));
  const r = scan(b, { only: ALL });
  const l = copy(DP, 'linked-lock', { twin: 'vulnerable' });
  symlinkSync(join(l, 'package-lock.json'), join(l, 'admin', 'package-lock.json'));
  ok('dependencies: a lockfile reached through a symlink is not read or counted', fps(scan(l, { only: ALL })).includes('lockfile-missing|admin'), fps(scan(l, { only: ALL })).join(', '));
  ok('dependencies: a binary bun.lockb counts as a lockfile, is not compared, and says so', fps(r).join() === '' && r.kerckhoffs.checks[ALL.join('+')].notes.some((n) => n.startsWith('bun.lockb: binary')), fps(r).join(', '));
}

// ---- cors-origin (k38) ----
{
  const CO = 'cors-origin';
  const variant = (name, file, from, to) => {
    const d = copy(CO, name, { twin: 'clean' });
    const f = join(d, file);
    const before = readFileSync(f, 'utf8');
    if (!before.includes(from)) throw new Error(`control ${name}: ${from} not in ${file}`);
    writeFileSync(f, before.replace(from, to));
    return fps(scan(d, { only: [CO] })).join();
  };
  let got = variant('no-vary', 'server.js', " res.setHeader('Vary', 'Origin');", '');
  ok('cors-origin: an allow-listed Origin sent without Vary: Origin is reported', got === `${CO}|server.js|1`, got);
  got = variant('prefix', 'server.js', 'ALLOWED_ORIGINS.has(origin)', "origin?.startsWith('http://127.0.0.1')");
  ok('cors-origin: an Origin matched by prefix is reported', got === `${CO}|server.js|1`, got);
  got = variant('fn-any', 'partner/server.js', 'cb(null, !origin || PARTNERS.includes(origin))', 'cb(null, true)');
  ok('cors-origin: an origin function that answers true for any origin is reported', got === `${CO}|partner/server.js|1`, got);
  got = variant('null', 'api/server.js', "origin: ['http://127.0.0.1:3000']", "origin: ['http://127.0.0.1:3000', 'null']");
  ok("cors-origin: 'null' in the origin list is reported", got === `${CO}|api/server.js|1`, got);
}

// ---- Errors and logs (k39, k40, k47) ----
{
  const EL = 'errors-and-logs';
  const ALL = ['error-detail', 'debug-mode', 'secret-in-log'];
  const variant = (name, file, from, to) => {
    const d = copy(EL, name, { twin: 'clean' });
    const f = join(d, file);
    const before = existsSync(f) ? readFileSync(f, 'utf8') : '';
    if (from && !before.includes(from)) throw new Error(`control ${name}: ${from} not in ${file}`);
    writeFileSync(f, from ? before.replace(from, to) : to);
    return fps(scan(d, { only: ALL })).join();
  };
  let got = variant('errorhandler', 'server.js', "if (process.env.NODE_ENV === 'development') app.use(errorhandler());", 'app.use(errorhandler());');
  ok('errors-and-logs: errorhandler() mounted for every environment is reported', got === 'debug-mode|server.js|1', got);
  got = variant('string-err', 'server.js', "res.json(500, { error: 'Something went wrong', ref })", 'res.json(500, { error: String(e), ref })');
  ok('errors-and-logs: a caught error turned into text and sent is reported', got === 'error-detail|server.js|1', got);
  got = variant('password', 'server.js', "console.log('order by', req.user.id);", "logger.info({ user: req.user.id, password: req.body.password });");
  ok('errors-and-logs: a password from the body written to the log is reported', got === 'secret-in-log|server.js|1', got);
  got = variant('procfile', 'web/Procfile', null, 'web: npm run dev\n');
  {
    const d = copy(EL, 'start-env', { twin: 'clean' });
    const f = join(d, 'web', 'package.json');
    writeFileSync(f, readFileSync(f, 'utf8').replace('"start": "NODE_ENV=production node server.js"', '"start": "SESSION_SECRET=fixture-inline-value NODE_ENV=development node server.js"'));
    const r = scan(d, { only: ALL });
    ok('errors-and-logs: a development start script is reported naming only the token, not the inline values beside it', fps(r).join() === 'debug-mode|web/package.json|1' && !JSON.stringify(r).includes('fixture-inline-value') && r.findings[0].message.includes('NODE_ENV=development'), fps(r).join(', '));
  }
  ok('errors-and-logs: a Procfile web process running the dev script is reported', got === 'debug-mode|web/Procfile|1', got);
}

// ---- known-vuln-dependency (k36): advisory files from the owner's tooling ----
{
  const KV = 'known-vuln-dependency';
  const only = [KV];
  // Without an advisory file: one info finding, and the run passes.
  let d = copy(KV, 'no-config');
  unlinkSync(join(d, 'kerckhoffs.config.json'));
  let r = scan(d, { only });
  ok('known-vuln-dependency: with no advisory file configured, one info says most dependencies were not checked, and the run passes', r.findings.length === 1 && r.findings[0].severity === 'info' && /not checked against advisories/.test(r.findings[0].message) && exitCode(r) === 0, r.findings.map((f) => `${f.severity}: ${f.message.slice(0, 80)}`).join(' | '));
  // A configured file that is gone, or not an advisory file: partial.
  d = copy(KV, 'missing-file');
  unlinkSync(join(d, 'audit.json'));
  r = scan(d, { only });
  ok('known-vuln-dependency: a configured advisory file that is missing makes the run partial', r.status === 'partial' && /audit\.json/.test(r.reason), `${r.status}`);
  d = copy(KV, 'not-advisories');
  writeFileSync(join(d, 'audit.json'), '{"name":"not an audit"}\n');
  r = scan(d, { only });
  ok('known-vuln-dependency: a configured file in neither format makes the run partial', r.status === 'partial' && /neither npm audit/.test(r.reason), r.reason);
  // npm audit's older format (report version 1) is read too.
  d = copy(KV, 'audit-v1');
  writeFileSync(join(d, 'audit.json'), JSON.stringify({ advisories: { 1: { module_name: 'lodash', vulnerable_versions: '<4.17.21', patched_versions: '>=4.17.21', title: 'Command Injection in lodash', url: 'https://github.com/advisories/GHSA-35jh-r3h4-6jhm', severity: 'high', cves: ['CVE-2021-23337'] } } }));
  r = scan(d, { only });
  ok('known-vuln-dependency: npm audit report version 1 is read', fps(r).includes('known-vuln-dependency|package-lock.json|lodash|4.17.20') && r.findings.find((f) => /lodash 4\.17\.20/.test(f.message))?.severity === 'error', fps(r).join());
  // An advisory with no fix is info; one an advisory file names for a
  // lockfile it does not speak for is a note, not a finding.
  d = copy(KV, 'no-fix');
  const audit = JSON.parse(readFileSync(join(d, 'audit.json'), 'utf8'));
  audit.vulnerabilities.lodash.fixAvailable = false;
  writeFileSync(join(d, 'audit.json'), JSON.stringify(audit));
  r = scan(d, { only });
  const lodash = r.findings.find((f) => f.fingerprint === 'known-vuln-dependency|package-lock.json|lodash|4.17.20');
  ok('known-vuln-dependency: an advisory with no fix published is info', lodash?.severity === 'info' && /No fix is published/.test(lodash.message), lodash?.severity);
  d = copy(KV, 'osv-elsewhere');
  const osv = JSON.parse(readFileSync(join(d, 'legacy/osv-scanner.json'), 'utf8'));
  osv.results[0].source.path = '/home/owner/other-app/yarn.lock';
  renameSync(join(d, 'legacy/osv-scanner.json'), join(d, 'osv-scanner.json'));
  writeFileSync(join(d, 'osv-scanner.json'), JSON.stringify(osv));
  writeFileSync(join(d, 'kerckhoffs.config.json'), JSON.stringify({ advisories: ['audit.json', 'osv-scanner.json'] }));
  r = scan(d, { only });
  ok('known-vuln-dependency: an osv-scanner file whose source is no lockfile here falls back to the lockfiles beside it, and its versions decide', !fps(r).some((x) => x.includes('yarn.lock')) && fps(r).includes('known-vuln-dependency|package-lock.json|lodash|4.17.20'), fps(r).join());
  // The control: the same pair with the advisory file emptied reports nothing.
  d = copy(KV, 'empty-audit');
  writeFileSync(join(d, 'audit.json'), JSON.stringify({ auditReportVersion: 2, vulnerabilities: {}, metadata: {} }));
  writeFileSync(join(d, 'legacy/osv-scanner.json'), JSON.stringify({ results: [] }));
  r = scan(d, { only });
  ok('known-vuln-dependency: control: with advisory files that name nothing, nothing is reported', r.findings.length === 0 && r.status === 'complete', fps(r).join());
  // An advisory path outside the root is refused by the config schema.
  d = copy(KV, 'outside');
  writeFileSync(join(d, 'kerckhoffs.config.json'), JSON.stringify({ advisories: ['../audit.json'] }));
  r = scan(d, { only });
  ok('known-vuln-dependency: an advisory path outside the scan root refuses the scan (config schema)', r.status === 'refused', r.status);
}

// ---- dependency-advisory (k70): Kerckhoffs's own advisory table ----
{
  const DA = 'dependency-advisories';
  const only = ['dependency-advisory'];
  const ghsas = (r, pkg, version) => r.findings.filter((f) => f.kerckhoffs.advisory.package === pkg && f.kerckhoffs.advisory.version === version).map((f) => f.kerckhoffs.advisory.ghsa).sort();
  const planted = scan(copy(DA, 'as-planted'), { only });
  // The same pins in a yarn.lock beside it: found again, at its own lines.
  let d = copy(DA, 'yarn');
  writeFileSync(join(d, 'yarn.lock'),'# yarn lockfile v1\n\n\nnext@^14.2.24:\n  version "14.2.24"\n\naxios@^1.11.0:\n  version "1.11.0"\n');
  let r = scan(d, { only });
  const yarnNext = r.findings.filter((f) => f.where.locations[0].file === 'yarn.lock' && f.kerckhoffs.advisory.package === 'next');
  ok('dependency-advisory: a yarn.lock is read like package-lock.json, located at the line that pins the package', yarnNext.length === ghsas(planted, 'next', '14.2.24').length && yarnNext.every((f) => f.where.locations[0].line === 4) && r.findings.filter((f) => f.where.locations[0].file === 'yarn.lock').length === yarnNext.length + ghsas(planted, 'axios', '1.11.0').length, `${yarnNext.length} next findings in yarn.lock`);
  // One package at one version under two paths is one finding per advisory.
  d = copy(DA, 'nested');
  const lock = JSON.parse(readFileSync(join(d, 'package-lock.json'), 'utf8'));
  lock.packages['node_modules/some-sdk/node_modules/axios'] = { version: '1.11.0', license: 'MIT' };
  lock.packages['node_modules/old-sdk/node_modules/axios'] = { version: '0.21.1', license: 'MIT' };
  writeFileSync(join(d, 'package-lock.json'), JSON.stringify(lock, null, 2));
  r = scan(d, { only });
  ok('dependency-advisory: a version pinned under two paths is reported once per advisory; another version is reported on its own', JSON.stringify(ghsas(r, 'axios', '1.11.0')) === JSON.stringify(ghsas(planted, 'axios', '1.11.0')) && ghsas(r, 'axios', '0.21.1').length > 0 && new Set(fps(r)).size === fps(r).length, `${ghsas(r, 'axios', '1.11.0').length} and ${ghsas(r, 'axios', '0.21.1').length}`);
  // A pin that is not a version is a note, never a guess.
  d = copy(DA, 'not-a-version');
  writeFileSync(join(d, 'package-lock.json'), readFileSync(join(d, 'package-lock.json'), 'utf8').replace('"version": "14.2.24"', '"version": "github:vercel/next.js#canary"'));
  r = scan(d, { only });
  ok('dependency-advisory: a pin that is not a version gives no finding for it, and the run stays complete', !r.findings.some((f) => f.kerckhoffs.advisory.package === 'next') && ghsas(r, 'axios', '1.11.0').length === ghsas(planted, 'axios', '1.11.0').length && r.status === 'complete', `${r.status}, ${r.findings.length}`);
  // next 11.x for CVE-2025-29927: no patch on the line, the nearest named.
  d = copy(DA, 'next-11');
  writeFileSync(join(d, 'package-lock.json'), readFileSync(join(d, 'package-lock.json'), 'utf8').replace('"version": "14.2.24"', '"version": "11.1.4"'));
  // A lockfile that package.json no longer asks for is left to a person, which is not what this control is about.
  writeFileSync(join(d, 'package.json'), readFileSync(join(d, 'package.json'), 'utf8').replace(/("next": *")[^"]*/, '$1^11.1.4'));
  r = scan(d, { only });
  const mw = r.findings.find((f) => f.kerckhoffs.advisory.ghsa === 'GHSA-f82v-jwr5-mffw');
  ok('dependency-advisory: next 11.1.4 gives CVE-2025-29927 as an error with fixedIn null, saying the line has no patch and naming 12.3.5', mw?.severity === 'error' && mw.kerckhoffs.advisory.fixedIn === null && /has no patch/.test(mw.message) && /12\.3\.5/.test(mw.message), mw?.message);
  d = copy(DA, 'next-11-1-3');
  writeFileSync(join(d, 'package-lock.json'), readFileSync(join(d, 'package-lock.json'), 'utf8').replace('"version": "14.2.24"', '"version": "11.1.3"'));
  r = scan(d, { only });
  ok('dependency-advisory: control: next 11.1.3, below the no-patch line, is not given CVE-2025-29927', !r.findings.some((f) => f.kerckhoffs.advisory.ghsa === 'GHSA-f82v-jwr5-mffw'), fps(r).filter((x) => x.includes('next')).join());
  // The control: without a lockfile, nothing is reported.
  d = copy(DA, 'no-lockfile');
  unlinkSync(join(d, 'package-lock.json'));
  r = scan(d, { only });
  ok('dependency-advisory: control: with no lockfile, nothing is reported', r.findings.length === 0, fps(r).join());
}

// ---- Can't verify: conditions Kerckhoffs cannot evaluate ----
{
  // A split entry whose write half is server: an update admitting clients
  // under such a condition is the server warning, naming the writes.
  const d = copy(RP, 'unverified-split');
  const B = join(d, 'apps', 'backoffice');
  const f = join(B, 'kerckhoffs.brief.json');
  const b = JSON.parse(readFileSync(f, 'utf8'));
  b.tables['public.notes'] = { read: { access: 'owner', owner: 'user_id' }, write: { access: 'server', reason: 'Notes are written by the import job.' } };
  writeFileSync(f, JSON.stringify(b, null, 2));
  writeFileSync(join(B, 'supabase', 'migrations', '20260402000000_edit.sql'), 'create policy "notes: edit" on public.notes for update to authenticated using (private.is_staff());\n');
  const r = scan(d, { only: PCHECKS });
  const w = r.findings.find((x) => x.fingerprint === `${RP}|apps/backoffice/supabase|public.notes|update`);
  ok('can\'t verify: on a write half declared server, an update admitting clients under such a condition is a warning naming the writes', r.status === 'complete' && w?.severity === 'warning' && /the brief says writes are server-only, but policy "notes: edit" admits clients when private\.is_staff\(\); Kerckhoffs can't evaluate the condition; either the brief or the policy is wrong\./.test(w.message), `${w?.severity}: ${w?.message}`);
}
{
  // Buckets: info on an owner bucket, a warning on a server one.
  const d = copy(RP, 'unverified-buckets', { twin: 'clean' });
  writeFileSync(join(d, 'apps', 'media', 'supabase', 'migrations', '20260302000000_crew.sql'), "create policy \"avatars: crew\" on storage.objects for select to authenticated using (bucket_id = 'avatars' and private.crew(name));\ncreate policy \"exports: crew\" on storage.objects for select to authenticated using (bucket_id = 'exports' and private.crew(name));\n");
  const r = scan(d, { only: PCHECKS });
  const at = (b) => r.findings.find((x) => x.fingerprint === `${RP}|apps/media/supabase|storage.objects:${b}|select`);
  ok('can\'t verify: on an owner bucket the condition is info; on a server bucket, a warning', r.status === 'complete' && at('avatars')?.severity === 'info' && at('exports')?.severity === 'warning' && at('avatars').kerckhoffs.bucket === 'avatars', `avatars ${at('avatars')?.severity}, exports ${at('exports')?.severity}`);
}
{
  // public-key-open-table mirrors rls-permissive: a key joined with a
  // condition that cannot be evaluated is can't verify, never an error: a
  // warning on a public-read table's writes (server-only), info on an owner
  // table; the fingerprint an error would have.
  const d = copy('public-key-open-table', 'unverified-key', { tracked: true, twin: 'clean' });
  writeFileSync(join(d, 'supabase/migrations/20260302000000_editors.sql'), 'create policy "products: editors add" on public.products for insert to authenticated with check (public.is_editor());\ncreate policy "orders: support reads" on public.orders for select to authenticated using (public.is_support());\n');
  const r = scan(d, { only: ['public-key-open-table', RP] });
  const k = (tbl) => r.findings.find((x) => x.fingerprint === `public-key-open-table|supabase|${tbl}`);
  ok('can\'t verify: the key joined with a public-read table\'s writes under such a condition is a warning, the brief or the policy wrong; rls-permissive warns too', k('public.products')?.severity === 'warning' && /either the brief or the policy is wrong/.test(k('public.products').message) && k('public.products').kerckhoffs.fix?.kind === 'guided' && r.findings.some((x) => x.fingerprint === `${RP}|supabase|public.products|insert` && x.severity === 'warning'), `${k('public.products')?.severity}: ${k('public.products')?.message?.slice(0, 160)}`);
  ok('can\'t verify: the key joined with an owner table under such a condition is info, and the run is complete', r.status === 'complete' && k('public.orders')?.severity === 'info' && /^Can't verify: /.test(k('public.orders').message) && !!k('public.orders').kerckhoffs.unverified, `${r.status}, ${k('public.orders')?.severity}`);
}

// ---- firebase-open-rules and firebase-rules-permissive (k04) ----
const FO = 'firebase-open-rules';
const FP = 'firebase-rules-permissive';
const FPCHECKS = [FP, 'brief-missing'];
const edit = (p, from, to) => { const t = readFileSync(p, 'utf8'); if (!t.includes(from)) throw new Error(`control: ${from} is not in ${p}`); writeFileSync(p, t.replace(from, to)); };
{
  const d = copy(FO, 'time');
  const at = (iso) => fps(scan(d, { only: [FO], started: new Date(iso) })).some((x) => x.startsWith(`${FO}|apps/prototype/`));
  ok('time: test mode is judged at the scan\'s start: open in 2098, a note and no finding in 2100', at('2098-12-31T00:00:00Z') && !at('2100-01-02T00:00:00Z'));
  const r = scan(d, { only: [FO], started: new Date('2100-01-02T00:00:00Z') });
  ok('time: the expired rule\'s note says to write real rules, not extend the date', r.kerckhoffs.checks[FO].notes.some((n) => n.startsWith('apps/prototype/firestore.rules:6: test mode expired') && /do not extend the date/.test(n)));
}
{
  const d = copy(FO, 'no-config');
  rmSync(join(d, 'apps/shop/firebase.json'));
  const r = scan(d, { only: [FO] });
  ok('deploy: without firebase.json, the shop\'s rules are read by their conventional names, and legacy/firestore.rules with them',
    fps(r).some((x) => x.startsWith(`${FO}|apps/shop/legacy/firestore.rules|`)) && fps(r).some((x) => x.startsWith(`${FO}|apps/shop/storage.rules|`)) && r.kerckhoffs.checks[FO].notes.some((n) => /pasted into the Firebase console/.test(n)));
}
{
  const d = copy(FO, 'named-missing');
  writeFileSync(join(d, 'apps/shop/firebase.json'), '{ "firestore": { "rules": "rules/firestore.rules" } }\n');
  const r = scan(d, { only: [FO] });
  ok('deploy: firebase.json naming a rules file that is not there makes the report partial', r.status === 'partial' && /apps\/shop\/firebase\.json: names firestore rules at apps\/shop\/rules\/firestore\.rules, which is not there/.test(r.reason), `${r.status}: ${r.reason}`);
}
{
  const d = copy(FO, 'comments');
  const p = join(d, 'apps/shop/firebase.json');
  writeFileSync(p, `// Kerckhoffs fixture\n/* firebase-tools reads this file with comments allowed */\n${readFileSync(p, 'utf8')}`);
  const q = join(d, 'apps/shop/database.rules.json');
  writeFileSync(q, readFileSync(q, 'utf8').replace('"rules": {', '"rules": { // comments are allowed here too'));
  const r = scan(d, { only: [FO] });
  ok('json: comments in firebase.json and database.rules.json are read past, as firebase-tools and the emulator do', r.status === 'complete' && fps(r).join() === fps(report(FO, 'vulnerable')).join(), `${r.status}: ${r.reason ?? ''}`);
}
{
  const d = copy(FO, 'unparseable');
  edit(join(d, 'apps/internal/firestore.rules'), 'allow read, write: if request.auth != null;', 'allow read, write: if (request.auth != null;');
  const r = scan(d, { only: [FO] });
  const others = fps(report(FO, 'vulnerable')).filter((x) => !x.includes('apps/internal/'));
  ok('isolation: rules that cannot be parsed are a gap naming the line and column, and every other project is still read',
    r.status === 'partial' && /apps\/internal\/firestore\.rules: not read, it could not be parsed as rules \(line 6, column [0-9]+: expected/.test(r.reason) && others.every((x) => fps(r).includes(x)), `${r.status}: ${r.reason}`);
  ok('isolation: the parse error quotes nothing from the file', !/request\.auth/.test(r.reason));
}
{
  const d = copy(FO, 'broken-config');
  writeFileSync(join(d, 'apps/guest/firebase.json'), '{ "firestore": ');
  const r = scan(d, { only: [FO] });
  ok('isolation: a firebase.json that is not JSON is a gap, and the other projects are still read', r.status === 'partial' && /apps\/guest\/firebase\.json: not read, it is not valid JSON/.test(r.reason) && fps(r).some((x) => x.startsWith(`${FO}|apps/shop/`)), `${r.status}: ${r.reason}`);
}
{
  const d = copy(FO, 'anonymous-undeclared');
  edit(join(d, 'apps/guest/kerckhoffs.brief.json'), '"anonymousAuth": true,', '');
  ok('anonymousAuth: undeclared, request.auth != null on one collection is not open whatever the intent', !fps(scan(d, { only: [FO] })).some((x) => x.startsWith(`${FO}|apps/guest/`)));
  edit(join(d, 'apps/guest/kerckhoffs.brief.json'), '"brief": 1,', '"brief": 1, "anonymousAuth": false,');
  ok('anonymousAuth: declared off, the same', !fps(scan(d, { only: [FO] })).some((x) => x.startsWith(`${FO}|apps/guest/`)));
}
{
  const d = copy(FO, 'brief-public');
  edit(join(d, 'apps/shop/kerckhoffs.brief.json'), '"orders/{orderId}": {\n      "access": "owner",\n      "owner": "owner"\n    }', '"orders/{orderId}": {\n      "access": "public",\n      "reason": "A public order board."\n    }');
  // A brief explains a finding and never erases it (AUZ-07).
  const orders = () => scan(d, { only: [FO] }).findings.filter((x) => x.fingerprint.includes('/orders/'));
  const shape = (fs) => fs.map((x) => `${x.severity}:${x.kerckhoffs.methods.join()}`).sort().join(' ');
  const pub = orders();
  ok('brief: if true on a path the brief declares public is an error for its writes and info for its reads', shape(pub) === 'error:create,update,delete info:get,list', shape(pub));
  ok('brief: both carry the brief\'s access and reason', pub.length === 2 && pub.every((x) => x.message.includes('"A public order board."') && x.kerckhoffs.access === 'public'), pub.map((x) => x.message).join(' | '));
  edit(join(d, 'apps/shop/kerckhoffs.brief.json'), '"access": "public",\n      "reason": "A public order board."', '"access": "public-read",\n      "reason": "A public order board."');
  const pr = orders();
  ok('brief: declared public-read, the same rule is an error for its writes and info for its reads', shape(pr) === 'error:create,update,delete info:get,list' && pr.every((x) => x.message.includes('"A public order board."')), shape(pr));
  edit(join(d, 'apps/shop/kerckhoffs.brief.json'), '"access": "public-read",\n      "reason": "A public order board."', '"access": "signed-in-read",\n      "reason": "A public order board."');
  ok('brief: declared signed-in-read, if true is an error for every method (anyone, not only signed-in users)', shape(orders()) === 'error:get,list,create,update,delete', shape(orders()));
}
{
  const d = copy(FO, 'catch-all-declared');
  writeFileSync(join(d, 'apps/internal/kerckhoffs.brief.json'), '{ "brief": 1, "firestore": { "{document=**}": { "access": "signed-in", "reason": "An internal tool: every signed-in employee reads and writes everything." } } }\n');
  const fs = scan(d, { only: [FO] }).findings.filter((x) => x.fingerprint.startsWith(`${FO}|apps/internal/`));
  ok('brief: a catch-all for any signed-in user, declared signed-in, is not an error', !fs.some((x) => x.severity === 'error'), fs.map((x) => x.severity).join());
  const w = fs.find((x) => x.fingerprint.includes('|catch-all|'));
  ok('brief: the same catch-all is still a warning (it grants writes), with the brief\'s reason', fs.length === 1 && w?.severity === 'warning' && w.message.includes('every signed-in employee reads and writes everything') && w.message.includes('overrides every narrower rule beneath it') && w.kerckhoffs.access === 'signed-in', w?.message);
  edit(join(d, 'apps/internal/firestore.rules'), 'allow read, write: if request.auth != null;', 'allow read: if true;');
  writeFileSync(join(d, 'apps/internal/kerckhoffs.brief.json'), '{ "brief": 1, "firestore": { "{document=**}": { "access": "public-read", "reason": "Everything here is published." } } }\n');
  const rs = scan(d, { only: [FO] }).findings.filter((x) => x.fingerprint.startsWith(`${FO}|apps/internal/`));
  ok('brief: a read-only catch-all declared public-read is info, with the brief\'s reason, never dropped', rs.length === 1 && rs[0].severity === 'info' && rs[0].message.includes('Everything here is published.') && rs[0].kerckhoffs.methods.join() === 'get,list', rs.map((x) => `${x.severity} ${x.kerckhoffs.methods}`).join('; '));
  edit(join(d, 'apps/internal/firestore.rules'), 'allow read: if true;', 'allow read, write: if false;');
  ok('brief: a catch-all that grants nothing (if false) is not reported', !fps(scan(d, { only: [FO] })).some((x) => x.startsWith(`${FO}|apps/internal/`)));
}
{
  const d = copy(FO, 'unknown-not-open');
  edit(join(d, 'apps/shop/firestore.rules'), 'allow read, write: if true;', 'allow read, write: if get(/databases/$(database)/documents/flags/open).data.on == true;');
  const r = scan(d, { only: [FO] });
  ok('scope: a rule that reads another document is not open whatever the intent, and is no gap here', r.status === 'complete' && !fps(r).some((x) => x.includes('/orders/')));
}
{
  const d = copy(FP, 'v2');
  edit(join(d, 'apps/legacy/firestore.rules'), 'service cloud.firestore {', "rules_version = '2';\nservice cloud.firestore {");
  const f = scan(d, { only: FPCHECKS }).findings.find((x) => x.fingerprint.startsWith(`${FP}|apps/legacy/firestore.rules|users/{userId}|`));
  ok('version: under rules_version 2 the recursive wildcard matches zero segments, reaches the user document, and is reported (x04-24 is a decoy only under version 1)', f?.kerckhoffs.methods.join() === 'get,list' && f.kerckhoffs.fix.kind === 'guided', f?.kerckhoffs.methods.join());
}
{
  // A clean twin never needs a dummy condition: the public-read datasets
  // keep a plain if true, reported as info with the brief's reason, and
  // the run still exits 0.
  const d = copy(FO, 'clean-expected-info', { twin: 'clean' });
  const r = scan(d, { only: [FO] });
  const f = r.findings.find((x) => x.fingerprint.startsWith(`${FO}|apps/open-data/firestore.rules|/datasets/`));
  ok('info: the clean twin\'s plain public-read is info with the brief\'s reason, and the run exits 0', f?.severity === 'info' && f.message.includes('"Published under an open licence."') && r.findings.every((x) => x.severity === 'info') && exitCode(r) === 0, `${f?.severity}, exit ${exitCode(r)}`);
}
{
  // A role check beside one any signed-in user passes is no restriction:
  // the catch-all is open (an error) with no brief, and a warning when the
  // brief declares it signed-in; never the role-restricted info.
  const d = copy(FO, 'catch-all-role-or-signed-in');
  edit(join(d, 'apps/backoffice/firestore.rules'), 'match /{document=**} {\n      allow read, write: if request.auth.token.admin == true;', 'match /{document=**} {\n      allow read, write: if request.auth.token.admin == true || request.auth != null;');
  const at = () => scan(d, { only: [FO] }).findings.filter((x) => x.fingerprint.startsWith(`${FO}|apps/backoffice/`)).map((x) => x.severity).sort().join();
  ok('catch-all: a role check or-ed with request.auth != null admits any signed-in user: open, an error', at() === 'error', at());
  writeFileSync(join(d, 'apps/backoffice/kerckhoffs.brief.json'), '{ "brief": 1, "firestore": { "{document=**}": { "access": "signed-in", "reason": "Every member of staff works every record." } } }\n');
  ok('catch-all: the same, declared signed-in, is a warning (it certainly admits any signed-in user)', at() === 'warning', at());
}
{
  // An explained grant (info in open-rules) does not excuse the same rule
  // on a narrower path it reaches: .read: true on a public-read parent still
  // breaks the owner-only entries below it.
  const d = copy(FP, 'explained-parent');
  edit(join(d, 'apps/journal/kerckhoffs.brief.json'), '"access": "signed-in",\n      "reason": "Any signed-in user may see which journals exist."', '"access": "public-read",\n      "reason": "Anyone may see which journals exist."');
  edit(join(d, 'apps/journal/database.rules.json'), '".write": "auth != null",', '".read": true,');
  const f = scan(d, { only: FPCHECKS }).findings.find((x) => x.fingerprint.startsWith(`${FP}|apps/journal/database.rules.json|journals/$uid/entries/$entryId|`));
  ok('brief: a read the brief explains on a parent is still an error on the owner-only path below it', f?.severity === 'error' && f.kerckhoffs.methods.join() === 'read', f?.message);
  ok('brief: .read: true lets anyone in, and the message says so, not only signed-in users', f?.message.includes('anyone, with no sign-in, can read other users\' data') && !f.message.includes('any signed-in user') && f.kerckhoffs.callers.join() === 'anyone', f?.message);
}
{
  const d = copy(FP, 'no-brief');
  rmSync(join(d, 'apps/shop/kerckhoffs.brief.json'));
  const r = scan(d, { only: FPCHECKS });
  const warnings = r.findings.filter((f) => f.check === 'brief-missing' && f.where.locations[0].file.startsWith('apps/shop/'));
  // Seven: products' if true is firebase-open-rules' once nothing declares
  // it public, and audit grants nothing.
  ok('no brief: the report stays complete, with a brief-missing warning for each of the shop\'s 7 granting paths, and no judgement', r.status === 'complete' && warnings.length === 7 && !r.findings.some((f) => f.check === FP && f.where.locations[0].file.startsWith('apps/shop/')), `${r.status}, ${warnings.length} warnings`);
  const drafts = warnings.find((f) => f.kerckhoffs.path === 'drafts/{userId}');
  ok('no brief: the warning says any signed-in user gets through today, and that anonymous sign-in cannot be judged from the repository', /Any signed-in user can read, list, create, change and delete documents here today/.test(drafts?.message) && /cannot be judged from the repository/.test(drafts?.message));
}
{
  const d = copy(FP, 'unjudgeable');
  edit(join(d, 'apps/shop/firestore.rules'), 'allow read, write: if isOwner(userId);\n    }\n    match /orders', 'allow read, write: if exists(/databases/$(database)/documents/admins/$(request.auth.uid));\n    }\n    match /orders');
  const r = scan(d, { only: FPCHECKS });
  ok('gap: a rule that reads another document, on a briefed path, makes the report partial and names the rule', r.status === 'partial' && /profiles\/\{userId\} \(owner\): get by a signed-in user who is not the owner could not be judged against the brief: `?allow read, write: if exists/.test(r.reason) && /it reads another document \(exists\(\)\)/.test(r.reason), `${r.status}: ${r.reason}`);
}
{
  // A rules file is input: one built to be slow must still scan quickly,
  // and on a briefed path what cannot be evaluated is a gap, not a verdict.
  const hostile = {
    'helpers that fan out to 2^20 calls': [/too many steps/, `${['function f19(x) { return x == \'never\'; }', ...Array.from({ length: 19 }, (_, k) => `function f${18 - k}(x) { return f${19 - k}(x) || f${19 - k}(x); }`)].join('\n    ')}\n    match /profiles/{userId} {\n      allow read, write: if f0(userId);`],
    'a string doubled by let 40 times': [/value too large/, `function grow(s0) { ${Array.from({ length: 40 }, (_, i) => `let s${i + 1} = s${i} + s${i};`).join(' ')} return s40.size() > 0; }\n    match /profiles/{userId} {\n      allow read, write: if grow(userId);`],
    'a backtracking pattern': [/does not run/, `match /profiles/{userId} {\n      allow read, write: if '${'a'.repeat(40)}!'.matches('(a+)+');`],
    'bounded repeats that cost what unbounded ones do': [/does not run/, `match /profiles/{userId} {\n      allow read, write: if '${'a'.repeat(200)}!'.matches('a{0,200}a{0,200}a{0,200}a{0,200}b');`],
  };
  for (const [label, [why, rules]] of Object.entries(hostile)) {
    const d = copy(FP, `hostile-${label.split(' ')[1]}`);
    edit(join(d, 'apps/shop/firestore.rules'), '    match /profiles/{userId} {\n      allow read, write: if isOwner(userId);', `    ${rules}`);
    const t0 = Date.now();
    const r = scan(d, { only: FPCHECKS });
    const ms = Date.now() - t0;
    ok(`cost: ${label} on a briefed path is a gap, and the scan finishes quickly`, r.status === 'partial' && /profiles\/\{userId\} \(owner\)/.test(r.reason) && why.test(r.reason) && ms < 10000, `${r.status} in ${ms} ms: ${(r.reason ?? '').slice(0, 160)}`);
  }
}
{
  const d = copy(FP, 'unjudgeable-undeclared');
  edit(join(d, 'apps/shop/firestore.rules'), 'allow read, write: if isOwner(userId);\n    }\n    match /products', 'allow read, write: if exists(/databases/$(database)/documents/admins/$(request.auth.uid));\n    }\n    match /products');
  ok('scope: the same rule on an undeclared path is not a gap', scan(d, { only: FPCHECKS }).status === 'complete');
}
{
  const d = copy(FP, 'bad-brief');
  writeFileSync(join(d, 'apps/shop/kerckhoffs.brief.json'), '{ "brief": 1, "firestore": { "audit/{entryId}": { "access": "server" } } }\n');
  const r = scan(d, { only: FPCHECKS });
  ok('gap: a brief that does not match its schema (server without a reason) makes the report partial, with no brief-missing noise', r.status === 'partial' && /brief\.schema\.json/.test(r.reason) && !r.findings.some((f) => f.check === 'brief-missing' && f.where.locations[0].file.startsWith('apps/shop/')), `${r.status}`);
}
{
  const d = copy(FP, 'server-scoped');
  edit(join(d, 'apps/shop/firestore.rules'), 'allow read, write: if false;', 'allow read: if request.auth != null && request.auth.uid == resource.data.owner;');
  ok('intent: any rule that lets a client into a server path is reported, even a scoped one', fps(scan(d, { only: FPCHECKS })).some((x) => x.startsWith(`${FP}|apps/shop/firestore.rules|audit/{entryId}|`)));
}
{
  const d = copy(FP, 'public-read-write');
  edit(join(d, 'apps/shop/firestore.rules'), 'allow write: if false;', 'allow write: if request.auth != null;');
  const f = scan(d, { only: FPCHECKS }).findings.find((x) => x.fingerprint.startsWith(`${FP}|apps/shop/firestore.rules|products/{productId}|`));
  ok('intent: a signed-in write to a public-read path is reported, with an auto fix of if false', f?.kerckhoffs.fix.kind === 'auto' && /allow write: if false;/.test(f.kerckhoffs.fix.edits[0].replace));
}
{
  const d = copy(FP, 'hand-over');
  edit(join(d, 'apps/shop/firestore.rules'), 'allow update: if isSignedIn() && request.resource.data.owner == request.auth.uid;', 'allow update: if isSignedIn() && resource.data.owner == request.auth.uid;');
  const f = scan(d, { only: FPCHECKS }).findings.find((x) => x.fingerprint === `${FP}|apps/shop/firestore.rules|orders/{orderId}|update`);
  ok('intent: an update that checks only the stored owner lets the owner hand the document to someone else, and says so', /the owner can change a document so that it belongs to someone else/.test(f?.message), f?.message);
}
{
  const d = copy(FP, 'wildcard-names');
  edit(join(d, 'apps/shop/kerckhoffs.brief.json'), '"drafts/{userId}": { "access": "owner", "owner": "{userId}" }', '"drafts/{uid}": { "access": "owner", "owner": "{uid}" }');
  const f = scan(d, { only: FPCHECKS }).findings.find((x) => x.fingerprint.startsWith(`${FP}|apps/shop/firestore.rules|drafts/{uid}|`));
  ok('brief: wildcard names need not match the rules\'; the fix uses the rules\' own name', f?.kerckhoffs.fix.kind === 'auto' && /request\.auth\.uid == userId;/.test(f.kerckhoffs.fix.edits[0].replace), f?.kerckhoffs.fix.edits?.[0].replace);
}
{
  const d = copy(FP, 'recursive-culprit');
  edit(join(d, 'apps/shop/firestore.rules'), '    match /drafts/{userId} {\n      allow read, write: if isSignedIn();', '    match /drafts/{userId} {\n      allow read, write: if isOwner(userId);\n    }\n    match /drafts/{path=**} {\n      allow read: if isSignedIn();');
  const f = scan(d, { only: FPCHECKS }).findings.find((x) => x.fingerprint.startsWith(`${FP}|apps/shop/firestore.rules|drafts/{userId}|`));
  ok('fix: a rule that also covers other paths (a recursive wildcard) gets a guided fix, not a rewrite', f?.kerckhoffs.fix.kind === 'guided', f?.kerckhoffs.fix.kind);
}
{
  const { apply } = await import('../lib/fix.js');
  const { autoProblems } = await import('./fix-test.js');
  const d = copy(FP, 'bad-fix');
  const before = scan(d, { only: FPCHECKS });
  const f = before.findings.find((x) => x.fingerprint.startsWith(`${FP}|apps/shop/firestore.rules|drafts/{userId}|`));
  // The fix as an agent might write it: the helper inlined, nothing scoped.
  const bad = JSON.parse(JSON.stringify(f.kerckhoffs.fix).replace(' && request.auth.uid == userId', ''));
  apply(d, [bad]);
  ok('fix test: a rewrite that inlines isSignedIn() without scoping it leaves k04k reported, so the fix test would fail it', autoProblems(d, f, before, FPCHECKS).includes('still reported'));
}
{
  const { guidedProblems } = await import('./fix-test.js');
  const d = copy(FO, 'guided-incomplete');
  const f = scan(d, { only: [FO] }).findings.find((x) => x.fingerprint.includes('/orders/'));
  ok('fix test: k04b\'s guided fix lists every place that names orders', guidedProblems(d, f).length === 0, guidedProblems(d, f).join('; '));
  f.kerckhoffs.fix.locations = f.kerckhoffs.fix.locations.filter((l) => l.file !== 'apps/shop/src/db.js');
  ok('fix test: without the client query in src/db.js, k04b\'s guided fix fails the completeness check', guidedProblems(d, f).some((p) => /apps\/shop\/src\/db\.js:4/.test(p)));
}

// ---- the fix test (ground rule 7) ----
{
  const { apply } = await import('../lib/fix.js');
  const d = copy(RP, 'bad-fix');
  const before = scan(d, { only: PCHECKS });
  const f = before.findings.find((x) => x.fingerprint === `${RP}|supabase|public.org_files|select`);
  // The fix as an agent might get it wrong: the outer column left bare.
  const bad = JSON.parse(JSON.stringify(f.kerckhoffs.fix).replaceAll('org_files.org_id', 'org_id'));
  apply(d, [bad]);
  ok('fix test: a fix with the outer column bare leaves k02e reported, so the fix test would fail it', fps(scan(d, { only: PCHECKS })).includes(f.fingerprint));
  const refused = (fix) => { try { apply(d, [fix]); return null; } catch (e) { return e.message; } };
  const overlap = refused({ kind: 'auto', edits: [{ file: 'kerckhoffs.brief.json', line: 2, column: 1, length: 5, replace: '' }, { file: 'kerckhoffs.brief.json', line: 2, column: 3, length: 1, replace: '' }] });
  ok('fix test: overlapping edits are refused, not applied in some order', /overlapping/.test(overlap ?? ''), overlap ?? 'applied');
  const past = refused({ kind: 'auto', edits: [{ file: 'kerckhoffs.brief.json', line: 1, column: 3, length: 1, replace: '' }] });
  ok('fix test: an edit whose column is past the end of its line is refused', /outside the file/.test(past ?? ''), past ?? 'applied');
  const guided = refused({ kind: 'guided', locations: [{ file: 'kerckhoffs.brief.json' }], note: 'x' });
  ok('fix test: a guided fix is never applied', /guided/.test(guided ?? ''), guided ?? 'applied');
  const output = refused({ kind: 'auto', edits: [{ file: 'dist/assets/app.js', line: 1, column: 1, length: 0, replace: '' }] });
  ok('fix test: an edit to build output is refused', /build output/.test(output ?? ''), output ?? 'applied');
}
{
  // Ground rule 7's control: an auto rename while client code still reads
  // the old name leaves the app broken, and the fix test must say so.
  const { apply } = await import('../lib/fix.js');
  const { autoProblems } = await import('./fix-test.js');
  const P11 = 'secret-public-prefix';
  const d = copy(P11, 'rename-breaks');
  const before = scan(d, { only: [P11] });
  const f = before.findings.find((x) => x.kerckhoffs.variable === 'VITE_JWT_SECRET');
  ok('fix test: k11b is an auto rename while no code reads it', f?.kerckhoffs.fix.kind === 'auto');
  writeFileSync(join(d, 'src', 'session.js'), 'export const secret = import.meta.env.VITE_JWT_SECRET;\n');
  apply(d, [f.kerckhoffs.fix]);
  const problems = autoProblems(d, f, before, [P11]);
  ok('fix test: an auto rename while a client file still reads the old name fails the test', problems.some((p) => /broken: src\/session\.js:1/.test(p)), problems.join('; ') || 'passed');
  const fresh = copy(P11, 'rename-guided');
  writeFileSync(join(fresh, 'src', 'session.js'), 'export const secret = import.meta.env.VITE_JWT_SECRET;\n');
  const g = scan(fresh, { only: [P11] }).findings.find((x) => x.kerckhoffs.variable === 'VITE_JWT_SECRET');
  ok('fix test: with a client read, k11b becomes guided and lists the read', g?.kerckhoffs.fix.kind === 'guided' && g.kerckhoffs.fix.locations.some((l) => l.file === 'src/session.js' && l.line === 1));
}
{
  // A guided fix that leaves out a reference fails the completeness check.
  const { guidedProblems } = await import('./fix-test.js');
  const d = copy('secret-in-bundle', 'guided-incomplete');
  const f = scan(d, { only: ['secret-in-bundle'] }).findings.find((x) => x.where.locations[0].file.startsWith('frameworks/next/'));
  ok('fix test: k10f\'s guided fix is complete as the check writes it', guidedProblems(d, f).length === 0, guidedProblems(d, f).join('; '));
  f.kerckhoffs.fix.locations = f.kerckhoffs.fix.locations.filter((l) => l.file !== 'frameworks/next/app/admin/page.js');
  ok('fix test: a guided fix missing one reference (process.env[...] in app/admin/page.js) fails', guidedProblems(d, f).some((p) => /app\/admin\/page\.js:2/.test(p)));
}

// ---- k11 ----
const P = 'secret-public-prefix';
{
  const d = copy(P, 'no-next');
  unlinkSync(join(d, 'frameworks/next/package.json'));
  const r = scan(d, { only: [P] });
  ok('prefix: without the Next.js manifest, nothing in that app is reported', !fps(r).some((x) => x.includes('frameworks/next/')));
}
{
  const d = copy(P, 'pk-to-sk');
  const p = join(d, '.env');
  writeFileSync(p, readFileSync(p, 'utf8').replace('VITE_STRIPE_PUBLISHABLE_KEY=pk_test_', 'VITE_STRIPE_PUBLISHABLE_KEY=sk_test_'));
  ok('prefix: a secret value under a publishable name is reported (value beats name)', fps(scan(d, { only: [P] })).includes(`${P}|.env#VITE_STRIPE_PUBLISHABLE_KEY`));
}
{
  // A legacy service_role JWT under a name that does not say so: caught by
  // its role claim, described without a prefix it does not have.
  const d = copy(P, 'jwt-by-value');
  const jwt = fixtureJwt('service_role');
  appendFileSync(join(d, '.env'), `VITE_SUPABASE_KEY=${jwt}\n`);
  let r = null;
  try { r = scan(d, { only: [P] }); } catch (e) { ok('prefix: a service_role JWT by value does not stop the scan', false, e.message); }
  const f = r?.findings.find((x) => x.kerckhoffs.variable === 'VITE_SUPABASE_KEY');
  ok('prefix: a service_role JWT under VITE_SUPABASE_KEY is reported by value, by its role claim', f?.kerckhoffs.basis === 'value' && f.kerckhoffs.secret.role === 'service_role' && !JSON.stringify(r).includes(jwt));
}
{
  const d = copy(P, 'env-prefix-var');
  writeFileSync(join(d, 'frameworks/vite-env-prefix/vite.config.js'), 'const p = "APP_";\nexport default { envPrefix: p };\n');
  const r = scan(d, { only: [P] });
  ok('prefix: a non-literal envPrefix falls back to VITE_ and says so', fps(r).includes(`${P}|frameworks/vite-env-prefix/.env#VITE_STRIPE_SECRET_KEY`) && JSON.stringify(r).includes('not a literal'));
}

// ---- encodings (lib/isolate.js decode) ----
// A file's encoding is no gap. Text that is not UTF-8 is decoded and
// scanned: the key planted in it is reported, at its line, and the run is
// complete. A binary file under a text name is skipped with a note naming
// it and the reason, and the run is complete. Either way every other
// planted finding is still reported.
{
  const u16 = (t, be) => { const b = Buffer.from(t, 'utf16le'); return be ? b.swap16() : b; };
  const KINDS = {
    'bytes that are not UTF-8': (t, c) => Buffer.concat([Buffer.from(`${c} `), Buffer.from([0xff, 0xfe, 0xc3, 0x28, 0x0a]), Buffer.from(t)]),
    'UTF-16 little-endian with a byte order mark': (t, c) => Buffer.concat([Buffer.from([0xff, 0xfe]), u16(`${c} café\n${t}`, false)]),
    'UTF-16 big-endian with a byte order mark': (t, c) => Buffer.concat([Buffer.from([0xfe, 0xff]), u16(`${c} café\n${t}`, true)]),
    'UTF-16 little-endian without a byte order mark': (t, c) => u16(`${c} café\n${t}`, false),
    'UTF-16 big-endian without a byte order mark': (t, c) => u16(`${c} café\n${t}`, true),
    'Latin-1': (t, c) => Buffer.from(`${c} café\n${t}`, 'latin1'),
  };
  const BINARY = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 131 + 7) % 256))]);
  const eq = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const notesOf = (r) => r.kerckhoffs?.scope?.notes ?? [];
  const rest = (check, r) => fps(report(check, 'vulnerable')).every((fp) => fps(r).includes(fp));
  let n = 0;
  for (const [kind, make] of Object.entries(KINDS)) {
    n++;
    // An .env file: the planted key is on line 2.
    let d = copy(P, `enc-env-${n}`);
    writeFileSync(join(d, '.env.local'), make(`VITE_STRIPE_SECRET_KEY=${KEYS_SK}\n`, '#'));
    let r = scan(d, { only: [P] });
    let f = r.findings.find((x) => x.fingerprint === `${P}|.env.local#VITE_STRIPE_SECRET_KEY`);
    ok(`encoding: an .env file in ${kind} is scanned, and the run is complete`, r.status === 'complete' && f?.where.locations[0].line === 2 && rest(P, r), `${r.status}: ${r.reason ?? ''}; line ${f?.where.locations[0].line}`.slice(0, 300));
    // A migration: its table without RLS is reported from that file.
    d = copy(R, `enc-migration-${n}`);
    const file = `${MIG}/20260199000000_encoded.sql`;
    writeFileSync(join(d, file), make('create table public.encoded_later (id int);\n', '--'));
    r = scan(d, { only: [R] });
    f = r.findings.find((x) => x.where.locations[0].file === file);
    ok(`encoding: a migration in ${kind} is scanned, and the run is complete`, r.status === 'complete' && f?.where.locations[0].line === 2 && rest(R, r), `${r.status}: ${r.reason ?? ''}; line ${f?.where.locations[0].line}`.slice(0, 300));
  }
  // A JavaScript file: a route in UTF-16 is read as the same route in UTF-8.
  {
    const src = "const express = require('express');\nconst app = express();\n// café\napp.post('/api/orders', (req, res) => { db.orders.insert(req.body); res.send('ok'); });\napp.listen(3000);\n";
    const dirs = Object.fromEntries(['utf8', 'utf16', 'latin1'].map((k) => [k, join(OUT, 'enc-js', k)]));
    for (const [k, dir] of Object.entries(dirs)) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), '{"dependencies":{"express":"4.19.2"}}');
      writeFileSync(join(dir, 'server.js'), k === 'utf8' ? src : k === 'utf16' ? u16(src, false) : Buffer.from(src, 'latin1'));
    }
    const [a, b, c] = Object.values(dirs).map((dir) => scan(dir));
    ok('encoding: a server file in UTF-16 or Latin-1 gives the findings of the same file in UTF-8', a.findings.length > 0 && b.status === 'complete' && c.status === 'complete' && eq(fps(a), fps(b)) && eq(fps(a), fps(c)) && eq(a.findings.map((x) => x.where), b.findings.map((x) => x.where)) && eq(a.findings.map((x) => x.where), c.findings.map((x) => x.where)), `${a.findings.length}, ${b.findings.length}, ${c.findings.length} findings; ${b.status}, ${c.status}`);
  }
  // Binary under a text name. A kind a check exists to read (.env files,
  // migrations, Firebase rules, manifests) is a gap: the run is partial and
  // names the file and the reason, with no note. A file a sweep of the tree
  // met is skipped with a note and a count, and the run is as it was.
  const skippedNotes = (r, file) => notesOf(r).filter((x) => x.startsWith(`${file}: skipped, a binary file`));
  for (const [check, file] of [[P, '.env.local'], [P, 'frameworks/astro/.env.production'], [R, `${MIG}/20260199000000_binary.sql`], [P, 'frameworks/next/package.json'], [FO, 'apps/prototype/firestore.rules']]) {
    const d = copy(check, `enc-binary-${file.replace(/\W+/g, '-')}`);
    writeFileSync(join(d, file), BINARY);
    const r = scan(d);
    const named = (r.reason ?? '').split('; ').filter((x) => x.replace(/^not everything could be read: /, '').startsWith(`${file}: not read, a binary file`));
    ok(`encoding: a binary ${file} is a gap: the run is partial and names it`, r.status === 'partial' && named.length === 1 && skippedNotes(r, file).length === 0 && !r.reason.includes(ROOT), `${r.status}: ${r.reason ?? ''}`.slice(0, 300));
  }
  for (const [check, file] of [[P, 'frameworks/next/src/blob.js'], [P, 'docs/notes.md'], [R, 'public/index.html']]) {
    const d = copy(check, `enc-binary-${file.replace(/\W+/g, '-')}`);
    mkdirSync(dirname(join(d, file)), { recursive: true });
    writeFileSync(join(d, file), BINARY);
    const r = scan(d);
    const base = scan(copy(check, 'enc-binary-base'));
    ok(`encoding: a binary ${file} is skipped with a note and counted, and is no gap`, r.status === base.status && r.reason === base.reason && skippedNotes(r, file).length === 1 && r.kerckhoffs.scope.skipped === 1 && base.kerckhoffs.scope.skipped === undefined && eq(fps(r), fps(base)), `${r.status}: ${r.reason ?? ''}; notes ${JSON.stringify(notesOf(r))}`.slice(0, 300));
  }
}

// ---- per-file isolation (ground rule 8) ----
// A malformed or unreadable file is that file's gap: the report is partial,
// names the file, carries no value and no absolute path, and every other
// file is still read (the planted findings are all still reported).
{
  const isolated = (label, r, file, planted) => {
    const named = r.status === 'partial' && r.reason.includes(`${file}: not read`) ;
    const clean = !r.reason?.includes(ROOT) && !r.reason?.includes(KEYS_SK);
    const rest = planted.every((fp) => fps(r).includes(fp));
    ok(`isolation: ${label} is a gap, not a crash; the rest is still read`, named && clean && rest, `${r.status}: ${r.reason ?? ''}`.slice(0, 300));
  };
  const plantedOf = (check) => fps(report(check, 'vulnerable'));
  const scanOrCrash = (d, only) => { try { return scan(d, { only }); } catch (e) { return { status: 'crashed', reason: e.message, findings: [] }; } };

  // .env: unreadable.
  let d = copy(P, 'iso-env-mode');
  chmodSync(join(d, '.env'), 0o000);
  const envMode = scanOrCrash(d, [P]);
  chmodSync(join(d, '.env'), 0o644);
  isolated('an .env file that cannot be opened', envMode, '.env', plantedOf(P).filter((fp) => !fp.startsWith(`${P}|.env#`)));

  // package.json that is not JSON: which of the app's variables reach the
  // client is unknown, so the app is a gap, not an app with no framework.
  d = copy(P, 'iso-manifest');
  writeFileSync(join(d, 'frameworks/next/package.json'), '{ "dependencies": { "next": ');
  isolated('a package.json that is not JSON', scanOrCrash(d, [P]), 'frameworks/next/package.json', plantedOf(P).filter((fp) => !fp.includes('frameworks/next/')));

  // Migration: a string never closed.
  d = copy(R, 'iso-migration');
  writeFileSync(join(d, MIG, '20260199000000_broken.sql'), "create table public.later (id int);\ninsert into public.later values ('never closed);\n");
  isolated('a migration with a string never closed', scanOrCrash(d, [R]), `${MIG}/20260199000000_broken.sql`, plantedOf(R));

  // Bundle: a served source map that is not JSON, and a served file that
  // cannot be opened. The bundle's keys are still reported.
  d = copy(B, 'iso-map');
  writeFileSync(join(d, MAP), `{"version":3,"sources":["src/a.js"],"sourcesContent":["${KEYS_SK}"`);
  const bundleKeys = plantedOf(B).filter((fp) => fp.startsWith(`${B}|`) && !fp.includes('.map'));
  isolated('a served source map that is not JSON', scanOrCrash(d, spec(B).checks), MAP, bundleKeys);
  // A parser's message quotes the text around the fault; none of it, quoted
  // or not, long or short, reaches the report.
  d = copy(B, 'iso-map-quote');
  writeFileSync(join(d, MAP), '{"version":3, zq7Leak, "sources":[]}');
  const quoted = scanOrCrash(d, spec(B).checks);
  ok('isolation: nothing a parser quotes from a broken file reaches the reason', quoted.status === 'partial' && quoted.reason.includes(`${MAP}: not read`) && !quoted.reason.includes('zq7Leak') && !quoted.reason.includes('version'), quoted.reason);
  d = copy(B, 'iso-bundle-mode');
  chmodSync(join(d, BUNDLE), 0o000);
  const bundleMode = scanOrCrash(d, spec(B).checks);
  chmodSync(join(d, BUNDLE), 0o644);
  ok('isolation: a served bundle that cannot be opened is a gap, and the other apps are still read',
    bundleMode.status === 'partial' && bundleMode.reason.includes(BUNDLE) && fps(bundleMode).some((fp) => fp.includes('frameworks/next/')), `${bundleMode.status}: ${bundleMode.reason}`);

  // An error that escapes a check stops that check only.
  const thrower = { CHECK: 'throws', run: () => { throw new Error(`boom at ${ROOT}/x reading "${KEYS_SK}"`); } };
  const { CHECKS: modules } = await import('../bin/kerckhoffs.js');
  const r = scan(copy(P, 'iso-net'), { modules: [thrower, ...modules], only: ['throws', P], measured: false });
  ok('isolation: a check that throws makes the report partial, names the check, and the others still run',
    r.status === 'partial' && r.reason.startsWith('not everything could be read: throws: stopped') && !r.reason.includes(ROOT) && !r.reason.includes(KEYS_SK) && plantedOf(P).every((fp) => fps(r).includes(fp)), r.reason);
  // Contained, it moves the exit code as a partial report does: 1 when the
  // other checks fail the run, 3 when they do not; never 70, which is for
  // failures outside the checks.
  const quiet = scan(copy(P, 'iso-net-clean', { twin: 'clean' }), { modules: [thrower, ...modules], only: ['throws', P] });
  ok('isolation: a check that throws exits 1 beside failing findings and 3 without them, never 70', exitCode(r) === 1 && quiet.status === 'partial' && exitCode(quiet) === 3, `${exitCode(r)}, ${quiet.status} ${exitCode(quiet)}`);
}

// ---- scope: kerckhoffs.config.json ----
{
  const cfg = (d, text) => writeFileSync(join(d, 'kerckhoffs.config.json'), text);
  let d = copy(P, 'scope-not-json');
  cfg(d, '{ "exclude": ');
  let r = scan(d, { only: [P] });
  ok('scope: a config that is not JSON refuses the scan', r.status === 'refused' && r.findings.length === 0 && r.reason.includes('kerckhoffs.config.json'), r.reason);
  for (const bad of ['../outside', '/etc', 'a/../b', '*.env', '.']) {
    d = copy(P, `scope-bad-${bad.replace(/[^a-z]/g, '_')}`);
    cfg(d, JSON.stringify({ exclude: [bad] }));
    r = scan(d, { only: [P] });
    ok(`scope: an exclude entry ${JSON.stringify(bad)} refuses the scan`, r.status === 'refused', r.status);
  }
  d = copy(P, 'scope-unknown-key');
  cfg(d, JSON.stringify({ excludes: ['frameworks/'] }));
  ok('scope: an unknown key (a misspelt exclude) refuses the scan', scan(d, { only: [P] }).status === 'refused');

  d = copy(P, 'scope-exclude');
  cfg(d, JSON.stringify({ exclude: ['frameworks/next/', 'no/such/dir'] }));
  r = scan(d, { only: [P] });
  const all = fps(report(P, 'vulnerable'));
  const next = all.filter((fp) => fp.includes('frameworks/next/'));
  ok('scope: an excluded directory is not read; everything else is', r.status === 'complete' && next.length > 0 && next.every((fp) => !fps(r).includes(fp)) && all.filter((fp) => !next.includes(fp)).every((fp) => fps(r).includes(fp)));
  ok('scope: the report names the config and each excluded path, and notes an entry that matches nothing',
    r.kerckhoffs.scope.config === 'kerckhoffs.config.json' && r.kerckhoffs.scope.exclude.join() === 'frameworks/next,no/such/dir' && r.kerckhoffs.scope.notes.some((n) => n.includes('no/such/dir matches nothing')));

  d = copy(P, 'scope-file');
  cfg(d, JSON.stringify({ exclude: ['.env'] }));
  r = scan(d, { only: [P] });
  ok('scope: an excluded file is not read, and its sibling env files are', !fps(r).some((fp) => fp.startsWith(`${P}|.env#`)) && fps(r).some((fp) => fp.includes('frameworks/next/')));

  d = copy(P, 'scope-nested');
  writeFileSync(join(d, 'frameworks/next/kerckhoffs.config.json'), JSON.stringify({ exclude: ['.env'] }));
  r = scan(d, { only: [P] });
  ok('scope: a config below the scan root is not read', r.status === 'complete' && next.every((fp) => fps(r).includes(fp)) && r.kerckhoffs.scope.config === null);

  d = copy(B, 'scope-map');
  cfg(d, JSON.stringify({ exclude: ['src/'] }));
  r = scan(d, { only: spec(B).checks });
  ok('scope: a guided fix lists no location in an excluded path', r.findings.every((f) => !(f.kerckhoffs.fix?.locations ?? []).some((l) => l.file.startsWith('src/'))) && r.findings.some((f) => f.kerckhoffs.fix?.kind === 'guided'));
}

// ---- scorer ----
{
  const s = spec(B);
  const v = report(B, 'vulnerable');
  v.findings = v.findings.filter((f) => !f.where.locations.some((l) => l.file === 'src/lib/stripe.js'));
  const r = score(s, { planted: v, clean: report(B, 'clean') });
  ok('scorer: a dropped finding is missed', r.missed.join() === 'k10a', `missed ${r.missed}`);
}
{
  const s = spec(B);
  const v = report(B, 'vulnerable');
  const f = v.findings.find((x) => x.where.locations.some((l) => l.file === 'src/lib/stripe.js'));
  f.where.locations = f.where.locations.slice(0, 1);
  const r = score(s, { planted: v, clean: report(B, 'clean') });
  ok('scorer: the bundle place alone, without the original source, does not catch', r.missed.includes('k10a'));
}
{
  const s = spec(B);
  const c = report(B, 'clean');
  c.findings.push({ ...report(B, 'vulnerable').findings[0], fingerprint: 'x', where: { locations: [s.decoys.find((x) => x.id === 'x10-07').where] } });
  const r = score(s, { planted: report(B, 'vulnerable'), clean: c });
  ok('scorer: a finding on a decoy is a named false positive', !passed(r) && r.decoysReported.join() === 'x10-07');
}
{
  const s = spec('ssrf');
  const [v, c] = [report('ssrf', 'vulnerable'), report('ssrf', 'clean')];
  const at = (f) => f.fingerprint === 'ssrf|server.js|GET /api/image';
  const gone = score(s, { planted: v, clean: { ...c, findings: c.findings.filter((f) => !at(f)) } });
  ok('scorer: what the clean twin leaves to a person has to be there', !passed(gone) && gone.expectedMissing.join() === 'k18b', gone.expectedMissing.join());
  const raised = score(s, { planted: v, clean: { ...c, findings: c.findings.map((f) => (at(f) ? { ...f, severity: 'error' } : f)) } });
  ok('scorer: and called a problem there, it is a false positive', !passed(raised) && raised.falsePositives.length === 1);
}
{
  let threw = false;
  try { score(spec(B), { planted: report(B, 'vulnerable'), clean: { ...report(B, 'clean'), status: 'refused', reason: 'test', findings: [] } }); } catch { threw = true; }
  ok('scorer: a refused (empty) report cannot be scored as clean', threw);
}

// ---- leak guard ----
{
  const jwt = fixtureJwt('service_role');
  let msg = '';
  try { finding({ specialist: 'kerckhoffs', check: 't', severity: 'error', fingerprint: 't|x', message: `key ${jwt}`, floor: 'security', detection: ['static'], where: { locations: [{ file: 'a.js' }] } }, { forbidden: [jwt] }); } catch (e) { msg = e.message; }
  ok('leak guard: a finding carrying a JWT it read is refused, without echoing it', /secret material/.test(msg) && !msg.includes('eyJ'));
}

// ---- Supabase Storage buckets (apps/media) ----
{
  const M = join('apps', 'media');
  const MIGS = join(M, 'supabase', 'migrations');
  const media = (name, edit) => {
    const d = copy(RP, name);
    edit(d);
    return scan(d, { only: PCHECKS });
  };
  const ofMedia = (r) => r.findings.filter((f) => f.kerckhoffs?.supabase === 'apps/media/supabase');
  const sql = (d) => join(d, MIGS, '20260301000000_storage.sql');
  const swap = (d, from, to) => { const t = readFileSync(sql(d), 'utf8'); if (!t.includes(from)) throw new Error(`control: ${from} not found`); writeFileSync(sql(d), t.replace(from, to)); };
  // A policy that tests no bucket covers every bucket: found on each owner
  // bucket, with a guided fix, never an auto one.
  let r = media('bucket-every', (d) => swap(d, "using (bucket_id = 'avatars');", 'using (auth.uid() is not null);'));
  const every = ofMedia(r).filter((f) => f.check === RP && f.kerckhoffs.policies?.includes('avatars: read'));
  ok('buckets: a storage.objects policy that tests no bucket is judged for every bucket, with a guided fix', r.status === 'complete' && ['avatars', 'invoices'].every((b) => every.some((f) => f.kerckhoffs.bucket === b)) && every.every((f) => f.kerckhoffs.fix?.kind === 'guided'), every.map((f) => `${f.kerckhoffs.bucket}:${f.kerckhoffs.fix?.kind}`).join(', '));
  // A later migration that makes a bucket public is followed.
  r = media('bucket-made-public', (d) => writeFileSync(join(d, MIGS, '20260302000000_public.sql'), "update storage.buckets set public = true where id = 'avatars';\n"));
  ok('buckets: update storage.buckets set public = true makes the bucket public', ofMedia(r).some((f) => f.fingerprint.endsWith('storage.objects:avatars|public')), ofMedia(r).map((f) => f.fingerprint).join(', '));
  // Reads and writes declared separately: anyone reads avatars, so the
  // bucket-only select is what the brief allows; the upload stays judged.
  r = media('bucket-halves', (d) => {
    const f = join(d, M, 'kerckhoffs.brief.json');
    const b = JSON.parse(readFileSync(f, 'utf8'));
    b.supabase.buckets.avatars = { read: { access: 'public', reason: 'Profile pictures.' }, write: { access: 'owner', folder: 1 } };
    writeFileSync(f, JSON.stringify(b, null, 2));
  });
  ok('buckets: with avatars read public and write owner, the bucket-only select is not reported', r.status === 'complete' && !ofMedia(r).some((f) => f.kerckhoffs.bucket === 'avatars' && f.check === RP), ofMedia(r).map((f) => f.fingerprint).join(', '));
  // A bucket test under a top-level or does not confine the policy: and
  // binds tighter, so it holds in every bucket.
  r = media('bucket-under-or', (d) => swap(d, "using (bucket_id = 'avatars');", "using (bucket_id = 'avatars' and auth.uid() is not null or true);"));
  ok('buckets: bucket_id = \'avatars\' and ... or true is judged for every bucket, not avatars alone', ofMedia(r).some((f) => f.kerckhoffs.bucket === 'invoices' && f.kerckhoffs.policies?.includes('avatars: read')), ofMedia(r).map((f) => f.fingerprint).join(', '));
  // On conflict do nothing keeps a bucket already there as it was.
  r = media('bucket-conflict-nothing', (d) => writeFileSync(join(d, MIGS, '20260302000000_again.sql'), "insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false) on conflict (id) do nothing;\n"));
  ok('buckets: a later insert on conflict do nothing leaves invoices public', ofMedia(r).some((f) => f.fingerprint.endsWith('storage.objects:invoices|public')), ofMedia(r).map((f) => f.fingerprint).join(', '));
  // An update through an alias, or of only storage.buckets, is followed.
  r = media('bucket-update-alias', (d) => writeFileSync(join(d, MIGS, '20260302000000_alias.sql'), "update only storage.buckets as b set public = true where b.id = 'avatars';\n"));
  ok('buckets: update only storage.buckets as b set public = true where b.id = ... makes the bucket public', r.status === 'complete' && ofMedia(r).some((f) => f.fingerprint.endsWith('storage.objects:avatars|public')), ofMedia(r).map((f) => f.fingerprint).join(', '));
  const declare = (d, id) => { const f = join(d, M, 'kerckhoffs.brief.json'); const b = JSON.parse(readFileSync(f, 'utf8')); b.supabase.buckets[id] = { access: 'owner', folder: 1 }; writeFileSync(f, JSON.stringify(b, null, 2)); };
  // An update of a bucket no migration inserted, then an insert of it
  // public on conflict do nothing: whether it was there is not known, so
  // it is public.
  r = media('bucket-phantom', (d) => declare(d, 'scans') ?? writeFileSync(join(d, MIGS, '20260302000000_phantom.sql'), "update storage.buckets set public = false where id = 'scans';\ninsert into storage.buckets (id, name, public) values ('scans', 'scans', true) on conflict (id) do nothing;\n"));
  ok('buckets: an update of an unknown bucket does not mask a later public insert on conflict do nothing', ofMedia(r).some((f) => f.fingerprint.endsWith('storage.objects:scans|public')), ofMedia(r).map((f) => f.fingerprint).join(', '));
  // A select of storage.buckets in a function changes nothing.
  r = media('bucket-read-function', (d) => writeFileSync(join(d, MIGS, '20260302000000_count.sql'), "create function public.bucket_count() returns bigint language sql as $$ select count(*) from storage.buckets $$;\n"));
  ok('buckets: a function that only reads storage.buckets leaves the report complete', r.status === 'complete', `${r.status}: ${(r.reason ?? '').slice(0, 120)}`);
  // An update of storage.buckets that does not set public changes no flag.
  r = media('bucket-update-other', (d) => writeFileSync(join(d, MIGS, '20260302000000_limit.sql'), "update storage.buckets set file_size_limit = 1048576 where id = 'avatars';\n"));
  ok('buckets: an update that sets only file_size_limit leaves the report complete', r.status === 'complete', `${r.status}: ${(r.reason ?? '').slice(0, 120)}`);
  // A public flag in another spelling Postgres takes is read as one.
  r = media('bucket-public-yes', (d) => { declare(d, 'scans'); writeFileSync(join(d, MIGS, '20260302000000_scans.sql'), "insert into storage.buckets (id, name, public) values ('scans', 'scans', 'yes'::boolean);\n"); });
  ok('buckets: public spelled \'yes\'::boolean makes the bucket public', ofMedia(r).some((f) => f.fingerprint.endsWith('storage.objects:scans|public')), ofMedia(r).map((f) => f.fingerprint).join(', '));
  // What cannot be read could make a bucket public: the report is partial.
  for (const [name, text] of [
    ['bucket-on-conflict', "insert into storage.buckets (id, name, public) values ('avatars', 'avatars', false) on conflict (id) do update set public = excluded.public;\n"],
    ['bucket-public-expr', "update storage.buckets set public = (id = 'avatars') where id = 'avatars';\n"],
    ['bucket-update-row', "update storage.buckets set (public) = row(true) where id = 'avatars';\n"],
    ['bucket-in-cte', "with x as (update storage.buckets set public = true where id = 'avatars' returning id) select * from x;\n"],
    ['bucket-in-do', "do $$ begin update storage.buckets set public = true where id = 'avatars'; end $$;\n"],
    ['bucket-in-function', "create function public.open_avatars() returns void language sql as $$ update storage.buckets set public = true where id = 'avatars' $$;\n"],
        ['bucket-in-do-comment', "do $$ begin update /* the flag */ storage.buckets set public = true where id = 'avatars'; end $$;\n"],
    ['bucket-in-function-path', "create function public.open_avatars() returns void language sql set search_path = storage as $$ update buckets set public = true where id = 'avatars' $$;\n"],
    ['bucket-trigger', "create trigger open_all before insert on storage.buckets for each row execute function public.make_public();\n"],
        ['bucket-public-param', "insert into storage.buckets (id, name, public) values ('scans', 'scans', current_setting('app.public')::boolean);\n"],
  ]) {
    r = media(name, (d) => writeFileSync(join(d, MIGS, '20260302000000_more.sql'), text));
    ok(`buckets: ${text.trim().slice(0, 60)}... cannot be read, so the report is partial`, r.status === 'partial' && /storage\.buckets/.test(r.reason ?? ''), `${r.status}: ${(r.reason ?? '').slice(0, 120)}`);
  }
  // An update whose using and with check test different buckets can move
  // a file between them: a gap, never one bucket's verdict alone.
  r = media('bucket-move', (d) => writeFileSync(join(d, MIGS, '20260302000000_move.sql'), "create policy \"avatars: move\" on storage.objects for update to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text) with check (bucket_id = 'exports');\n"));
  ok('buckets: an update whose using and with check test different buckets is a gap, the report partial', r.status === 'partial' && /policy "avatars: move" on storage\.objects tests bucket avatars in using and bucket exports in with check/.test(r.reason ?? ''), `${r.status}: ${(r.reason ?? '').slice(0, 120)}`);
  // No brief: a brief-missing warning per bucket, and the report complete.
  r = media('bucket-no-brief', (d) => unlinkSync(join(d, M, 'kerckhoffs.brief.json')));
  const missing = ofMedia(r).filter((f) => f.check === 'brief-missing').map((f) => f.kerckhoffs.bucket).sort();
  ok('buckets: with no brief, a brief-missing warning for each of the three buckets', r.status === 'complete' && missing.join() === 'avatars,exports,invoices', missing.join());
}

// ---- publicWhen: every value of the flag is tried ----
// A write must reach no stored document, public or not; a read none that
// is not public, whatever its flag holds (null too). A rule open for only
// one such value is still found.
{
  const FRP = 'firebase-rules-permissive';
  const mutate = (name, from, to) => {
    const d = copy(FRP, name, { twin: 'clean' });
    const f = join(d, 'apps', 'cookbook', 'firestore.rules');
    const text = readFileSync(f, 'utf8');
    if (!text.includes(from)) return null;
    writeFileSync(f, text.replace(from, to));
    return scan(d, { only: spec(FRP).checks });
  };
  const hit = (r, method) => r?.status === 'complete' && r.findings.some((f) => f.check === FRP && f.kerckhoffs?.path === 'recipes/{recipeId}' && f.kerckhoffs.methods.includes(method));
  let r = mutate('flag-write-private', 'allow delete: if request.auth != null && resource.data.author == request.auth.uid;', 'allow delete: if resource.data.isPublic == false;');
  ok('publicWhen: a delete open on every document that is not public is found (the write is tried with private documents too)', hit(r, 'delete'), r ? `${r.status}, ${r.findings.length} findings` : 'rule not found');
  r = mutate('flag-read-null', 'allow get: if resource.data.isPublic == true || (request.auth != null && resource.data.author == request.auth.uid);', 'allow get: if resource.data.isPublic != false;');
  ok('publicWhen: a get open where the flag is null is found (a read is tried with every value but the public one)', hit(r, 'get'), r ? `${r.status}, ${r.findings.length} findings` : 'rule not found');
}

// ---- Briefs: read and write declared separately ----
// An old brief and the same brief with each public-read entry written as
// read public, write server (and signed-in-read as read signed-in, write
// server) are the same intent, so every twin that has one must give the
// same findings: same check, severity, fingerprint, places, rules and fix,
// and the same status. Messages quote the brief as written, so only the
// row-level security checks' messages, which do not, are compared too;
// places inside the rewritten brief are not.
{
  const briefs = (dir) => readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('kerckhoffs.brief.json')).map((f) => join(dir, f));
  const split = (e) => (e?.access === 'public-read' ? { read: { access: 'public', ...(e.reason ? { reason: e.reason } : {}) }, write: { access: 'server' }, ...(e.note ? { note: e.note } : {}) }
    : e?.access === 'signed-in-read' ? { read: { access: 'signed-in', ...(e.reason ? { reason: e.reason } : {}) }, write: { access: 'server' }, ...(e.note ? { note: e.note } : {}) } : null);
  // Places in the brief itself move when it is rewritten; they are left out.
  const inBrief = (l) => l.file?.endsWith('kerckhoffs.brief.json');
  const fixOf = (fx) => (fx?.locations ? { ...fx, locations: fx.locations.filter((l) => !inBrief(l)) } : fx ?? null);
  const shape = (r, messages) => ({ status: r.status, findings: r.findings.map((f) => ({ check: f.check, severity: f.severity, fingerprint: f.fingerprint, where: { ...f.where, locations: f.where.locations.filter((l) => !inBrief(l)) }, rules: f.rules, fix: fixOf(f.kerckhoffs?.fix), ...(messages ? { message: f.message } : {}) })).sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : 1)) });
  for (const check of ['rls-permissive', 'public-key-open-table', 'firebase-open-rules', 'firebase-rules-permissive']) {
    for (const twin of ['vulnerable', 'clean']) {
      const before = copy(check, `brief-whole-${twin}`, { twin });
      const after = copy(check, `brief-split-${twin}`, { twin });
      let converted = 0;
      for (const f of briefs(after)) {
        const b = JSON.parse(readFileSync(f, 'utf8'));
        for (const section of ['tables', 'firestore', 'storage', 'database']) for (const [k, e] of Object.entries(b[section] ?? {})) { const s2 = split(e); if (s2) { b[section][k] = s2; converted++; } }
        writeFileSync(f, JSON.stringify(b, null, 2) + '\n');
      }
      if (!converted) continue;
      const messages = check.startsWith('rls-') || check === 'public-key-open-table';
      const x = shape(scan(before, { only: spec(check).checks }), messages);
      const y = shape(scan(after, { only: spec(check).checks }), messages);
      ok(`${check} (${twin}): ${converted} public-read or signed-in-read entr${converted === 1 ? 'y' : 'ies'} written as read and write halves give the same report`, JSON.stringify(x) === JSON.stringify(y), `${x.findings.length} vs ${y.findings.length} findings, status ${x.status} vs ${y.status}`);
    }
  }
}

rmSync(OUT, { recursive: true, force: true });
console.log(failed ? `\n${failed} control(s) did not behave as expected` : '\nevery control behaved as expected');
process.exit(failed ? 1 : 0);
