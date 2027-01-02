// Unit tests for the parts the fixtures cannot pin down alone: the Base64
// VLQ decoder against known values, and the source-map lookup against
// Node's own implementation (node:module SourceMap) on every fixture map, so
// the decoder is checked by code Kerckhoffs did not write. Also key
// classification, the hash-free file names fingerprints use, the SQL and
// Firebase rules readers, the policy and rule evaluators, and the command
// line's exit codes.
//
// Usage: node scripts/unit-test.js      exit 0 only when everything passes

import { alike } from '../lib/alike.js';
import { comesFrom, conditionsAt, holdsOwn, keptIn, sizedBy, switchedBy } from '../lib/lets-through.js';
import { holdsOrigin } from '../lib/origin-pattern.js';
import { readFileSync, readdirSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceMap } from 'node:module';
import { decodeVlq, parse, originalPosition } from '../lib/sourcemap.js';
import { classify, findKeys, keyPhrase } from '../lib/keys.js';
import { open as openGit, applyDelta } from '../lib/gitobjects.js';
import { resolver } from '../lib/issuers.js';
import { findKeysWindowed } from '../lib/keys.js';
import { BUDGETS } from '../checks/secret-in-history.js';
import { secretToken } from '../checks/secret-public-prefix.js';
import { keyPhrase as phraseOf, classifyNamed } from '../lib/keys.js';
import { parse as parseYaml, plain as plainYaml, MAX_EXPANDED } from '../lib/yaml.js';
import { readCompose } from '../lib/compose.js';
import { parse as parseEnv, written, urlOnly } from '../lib/env.js';
import { globMatcher } from '../lib/git.js';
import { queryParams, paramsIn } from '../checks/secret-in-url.js';
import { elementAt, followed } from '../checks/injection.js';
import { unhashed } from '../lib/bundle.js';
import { fixtureJwt } from '../fixtures/make.js';
import { validate } from '../core/schema.js';
import { briefFor } from '../lib/brief.js';
import { CHECKS as EVERY_CHECK, mergeLive, namesOf, scan as scanned } from '../bin/kerckhoffs.js';
import { LIVE_CHECKS } from '../checks/live.js';
import { CHECK as WORD_CHECK } from '../lib/word.js';
import { CHECK as NOTES_CHECK } from '../lib/app/notes.js';
import { harmOf, KINDS } from '../lib/harm.js';
import { add, doubted, each, meaningsIn, means, partsOf, put, redoubt, reword, say, spoken, swap } from '../lib/said.js';
import { aside } from '../lib/quiet.js';
import { MEASURED, TURNED_DOWN, turnDown } from '../lib/turned-down.js';
import { gathered } from '../lib/gathered.js';
import { weigh } from '../lib/app/weigh.js';
import { lex, pretty } from '../lib/sql.js';
import { tokenize } from '../lib/js.js';
import { routesIn, middlewareOf, authenticatedAt, guardAt, readJs } from '../lib/routes.js';
import { ignoredBy, excludedBy, configValue, tracked } from '../lib/git.js';
import { bodyIn } from '../lib/body.js';
import { apply } from '../lib/fix.js';
import { liveKeysIn } from '../checks/live-key-in-tests.js';
import { satisfies, osvCovers } from '../lib/semver.js';
import { quoteIdent, scramFinal, md5Password, frame, framer, parseDatabaseUrl, saslprep } from '../lib/pgwire.js';
import { lockedPackages } from '../lib/lockfile.js';
import { covers as advisoryCovers, readTable } from '../checks/dependency-advisory.js';
import http, { createServer } from 'node:http';
import { besideLoopback, privateAddress, parseTarget, resolveLoopback, client, limitHeaders, fallen, roundTiming, controlledTiming, delayVerdict, parseSetCookie, MAX_BODY, ROUTE_MOST } from '../lib/live.js';
import { pace } from '../lib/pace.js';
import { giveTime } from '../lib/room.js';
import { formTokenOf, lacksFormToken, withFormToken } from '../lib/form-token.js';
import { unsafeScripts, probe, hasStack, metaCsp, textOf, shown, ENV_LINE, DRIVER, RATE_BUDGET, LIVE_CHECKS } from '../checks/live.js';
import { csp } from '../lib/headers.js';
import { isPublicSuffix, section as pslSection, PSL_FILE } from '../lib/psl.js';
import { wildcardReach } from '../checks/csrf.js';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { scanLive } from '../bin/kerckhoffs.js';
import { routeFileOf, readNext, matcherRegex, readMiddleware, covers } from '../lib/next.js';
import { unreadFrameworks } from '../lib/route-frameworks.js';
import { decode, Binary } from '../lib/isolate.js';
import { rollbackUnsafe } from '../lib/rollback.js';
import { byHand } from '../lib/by-hand.js';
import { finding } from '../core/finding.js';
import { checked } from '../lib/extension.js';

// What the checks read, before how often each was right is weighed.
const scan = (dir, opts = {}) => scanned(dir, { measured: false, ...opts });
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Base64 VLQ: values from the encoding's definition (5 bits per digit, the
// 6th bit continues, the lowest bit of the first digit is the sign).
const VECTORS = { A: [0], C: [1], D: [-1], e: [15], f: [-15], gB: [16], hB: [-16], '2H': [123], AAAA: [0, 0, 0, 0], AACA: [0, 0, 1, 0], 'gBACA': [16, 0, 1, 0] };
for (const [text, want] of Object.entries(VECTORS)) ok(`vlq ${text}`, same(decodeVlq(text), want), `got ${decodeVlq(text)}`);
let threw = false; try { decodeVlq('g'); } catch { threw = true; }
ok('vlq: a number cut off mid-way is an error', threw);

// Source-map lookups against node:module SourceMap, at every column of every
// fixture bundle's first line.
const maps = readdirSync(join(ROOT, 'fixtures'), { recursive: true }).filter((f) => f.endsWith('.js.map'));
ok('fixture maps found', maps.length > 0, `${maps.length}`);
for (const f of maps) {
  const json = readFileSync(join(ROOT, 'fixtures', f), 'utf8');
  const ours = parse(json);
  const node = new SourceMap(JSON.parse(json));
  const width = readFileSync(join(ROOT, 'fixtures', f.replace(/\.map$/, '')), 'utf8').split('\n')[0].length;
  let compared = 0;
  let differ = 0;
  let mapped = 0;
  for (let col = 0; col < width; col++) {
    const a = originalPosition(ours, 0, col);
    const e = node.findEntry(0, col);
    const b = e && e.originalSource !== undefined ? { source: e.originalSource, line: e.originalLine, column: e.originalColumn } : null;
    // Node resolves source names to URLs; compare by the name's tail.
    const match = (!a && !b) || (a && b && b.source.endsWith(a.source.replace(/^(\.\.\/)+/, '')) && a.line === b.line && a.column === b.column);
    compared++;
    if (a && b) mapped++;
    if (!match) differ++;
  }
  ok(`lookup matches node:module on ${relative(ROOT, join(ROOT, 'fixtures', f))}`, differ === 0 && mapped > compared / 2, `${compared} columns, ${mapped} mapped by both, ${differ} differ`);
}

// Keys.
ok('classify: Stripe secret', classify('sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY')?.kind === 'secret key' && classify('sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY').public === false);
ok('classify: Stripe publishable is public', classify('pk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY')?.public === true);
ok('classify: under 12 characters after the prefix is not a key', classify('sk_live_x') === null && classify('pk_test_abc') === null);
ok('classify: service_role JWT by role claim', classify(fixtureJwt('service_role'))?.role === 'service_role' && classify(fixtureJwt('service_role')).public === false);
ok('classify: anon JWT is public', classify(fixtureJwt('anon'))?.public === true);
ok('classify: a JWT with another role is not a key', classify(fixtureJwt('authenticated')) === null);
ok('classify: not a JWT payload', classify('eyJhbGciOiJub25lIn0.eyJub3QganNvbg.x') === null);
ok('findKeys: risk_test_level is not sk_test_', findKeys('var risk_test_level=3').length === 0);
ok('findKeys: a key after a quote is found', findKeys('a="sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY"').length === 1);
ok('findKeys: never returns more than it matched', findKeys(`x=${fixtureJwt('service_role')};`)[0]?.length === fixtureJwt('service_role').length);

// Hash-free names.
const U = { 'dist/assets/app-3f9a1c2e.js': 'dist/assets/app-*.js', 'dist/assets/app-3f9a1c2e.js.map': 'dist/assets/app-*.js.map', 'build/static/js/main.4d5e6f7a.js': 'build/static/js/main.*.js', '_astro/checkout.B1c2D3e4.js': '_astro/checkout.*.js', 'nodes/2.Ab12Cd34.js': 'nodes/2.*.js', 'dist/assets/checkout-flow.js': 'dist/assets/checkout-flow.js', 'dist/index.html': 'dist/index.html' };
for (const [a, b] of Object.entries(U)) ok(`unhashed ${a}`, unhashed(a) === b, unhashed(a));

// SQL: the lexer, the splitter, config.toml, the migration reader.
{
  const { lex, statements, render } = await import('../lib/sql.js');
  const { readConfig } = await import('../lib/supabase.js');
  const kinds = (t) => lex(t).map((x) => `${x.type}:${x.value}`).join(' ');
  ok('lex: nested block comments are skipped', kinds('a /* x /* y */ z */ b') === 'word:a word:b');
  ok('lex: line comments are skipped', kinds('a -- b; c\nd') === 'word:a word:d');
  ok("lex: '' inside a string", kinds("'it''s'") === "string:it's");
  ok("lex: E'' strings take backslash escapes", kinds("E'a\\'b'") === "string:a'b");
  ok('lex: a $tag$ body holds ; and quotes', kinds("$f$ a; 'b $$ $f$") === "dollar: a; 'b $$ ");
  ok('lex: $1 is a parameter, not a body', kinds('$1') === 'param:$1');
  ok('lex: "quoted" identifiers keep case and "" is a quote', kinds('"Ab""c"') === 'ident:Ab"c');
  ok('lex: words fold to lower case', kinds('CREATE Table') === 'word:create word:table');
  ok('statements: ; inside strings, bodies and comments does not split', statements("select ';'; do $$ a; b $$; -- c;\nselect 1").length === 3);
  ok('statements: lines are the first token\'s', JSON.stringify(statements('\n\n  select 1;\nselect 2').map((x) => x.line)) === '[3,4]');
  ok('render: spacing is normalised', render(lex('( select  auth.uid( ) ) =  user_id')) === '(select auth.uid())=user_id');
  let threw = false; try { lex("select 'x"); } catch { threw = true; }
  ok('lex: an unclosed string is an error', threw);
  const plain = ({ auth, ...rest }) => JSON.stringify(rest);
  const c = readConfig('[api]\nenabled = true # on\nschemas = [\n  "public", # main\n  "api"\n]\n[auth]\nenable_signup = false\n');
  ok('config.toml: a multi-line array with comments, and a boolean', plain(c) === '{"schemas":["public","api"],"signup":false}', plain(c));
  const cfg = (s) => { try { return plain(readConfig(s)); } catch { return 'throws'; } };
  const a = readConfig('[auth]\nsite_url = "https://shop.example.test"\nadditional_redirect_urls = [\n  "https://a.example.test",\n]\njwt_expiry = 7200\n[auth.email]\nenable_confirmations = false\n');
  const av = (k) => JSON.stringify(a.auth.get(k));
  ok('config.toml: auth settings kept as written, each with the line its key is on', av('auth.site_url') === '{"value":{"s":"https://shop.example.test"},"line":2}' && av('auth.additional_redirect_urls') === '{"value":[{"s":"https://a.example.test"}],"line":3}' && av('auth.jwt_expiry') === '{"value":"7200","line":6}' && av('auth.email.enable_confirmations') === '{"value":"false","line":8}', [...a.auth].map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' '));
  ok('config.toml: a dotted key at the top level', cfg('api.schemas = ["x"]') === '{"schemas":["x"],"signup":true}');
  ok('config.toml: quoted table and key names', cfg('["api"]\n"schemas" = ["y"]') === '{"schemas":["y"],"signup":true}');
  ok('config.toml: auth.email.enable_signup is another key', cfg('[auth]\nenable_signup = false\n[auth.email]\nenable_signup = true') === '{"schemas":["public","storage","graphql_public"],"signup":false}');
  ok('config.toml: a header-like line inside another key\'s multi-line string is not a header', cfg('[api]\nnote = """\n[db]\n"""\nschemas = ["q"]') === '{"schemas":["q"],"signup":true}');
  ok('config.toml: a header-like line inside another key\'s multi-line array is not a header', cfg('[api]\nx = [\n[1],\n]\nschemas = ["s"]') === '{"schemas":["s"],"signup":true}');
  ok('config.toml: escapes in a quoted key are decoded', cfg('[api]\n"sch\\u0065mas" = ["r"]') === '{"schemas":["r"],"signup":true}');
  ok('config.toml: a bracket inside a string in another array does not end it early', cfg('[api]\nx = ["]",\n"[db]"]\nschemas = ["t"]') === '{"schemas":["t"],"signup":true}');
  ok('config.toml: an escaped quote does not close a multi-line string', cfg('[api]\nnote = """a \\""" b\n[db]\n"""\nschemas = ["u"]') === '{"schemas":["u"],"signup":true}');
  ok('config.toml: an inline table that sets the key is read', cfg('api = { schemas = ["z"] }') === '{"schemas":["z"],"signup":true}');
  ok('config.toml: a value never closed throws', cfg('[api]\nnote = """\nschemas = ["v"]') === 'throws');
  ok('config.toml: # after a line-ending backslash in a multi-line string is text, not a comment', cfg('[api]\nnote = """\\\n#"""\nschemas = ["w"]') === '{"schemas":["w"],"signup":true}');
  ok('config.toml: a key of ours defined twice throws', cfg('[api]\nschemas = ["a"]\nschemas = ["b"]') === 'throws');
  ok('config.toml: defaults when the keys are absent', plain(readConfig('[db]\nport = 54322\n')) === '{"schemas":["public","storage","graphql_public"],"signup":true}');
}
{
  const { read, reachable } = await import('../lib/migrations.js');
  const dir = join(ROOT, 'dist', 'unit', 'migrations');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  const sql = [
    'create table orders (id int, user_id uuid);',
    'set search_path to app, public;',
    'create schema app;',
    'create table things (id int);',
    'alter table public.orders rename to purchases;',
    'alter default privileges in schema app grant select on tables to anon;',
    'create table app.later (id int);',
    'create policy "p" on purchases for select to authenticated using (true);',
    'alter policy "p" on purchases rename to "q";',
    'alter table purchases enable row level security, add column note text;',
  ].join('\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '1_a.sql'), sql);
  const project = { migrations: ['supabase/migrations/1_a.sql'], exposed: ['public', 'storage', 'app'] };
  const st = read(dir, project);
  const t = st.tables;
  ok('migrations: rename follows the table', t.has('public.purchases') && !t.has('public.orders'));
  ok('migrations: set search_path decides where an unqualified table goes', t.has('app.things'));
  ok('migrations: a policy follows its rename', t.get('public.purchases')?.policies.has('q'));
  ok('migrations: one action of a multi-action alter table is read', t.get('public.purchases')?.rls.on === true && t.get('public.purchases').columns.has('note'));
  ok('migrations: alter default privileges grants later tables', t.get('app.later')?.grants.get('anon').has('select') && !t.get('app.things').grants.get('anon').has('select'));
  ok('migrations: a schema without usage is not reachable', !reachable(project, st.schemaUsage, t.get('app.later'), 'anon'));
  ok('migrations: nothing here is a gap', st.gaps.length === 0, st.gaps.join('; '));
  const two = (a, b) => {
    writeFileSync(join(dir, 'supabase', 'migrations', '1_a.sql'), a);
    writeFileSync(join(dir, 'supabase', 'migrations', '2_b.sql'), b);
    return read(dir, { migrations: ['supabase/migrations/1_a.sql', 'supabase/migrations/2_b.sql'], exposed: ['public'] });
  };
  let s2 = two('create schema app; set local search_path to app; create table x (id int);', 'create table y (id int);');
  ok('migrations: set local search_path ends with its file', s2.tables.has('app.x') && s2.tables.has('public.y'));
  s2 = two('create table c (a int, b int); alter table c drop column a, rename column b to d;', 'create table e (like c); create table f (x int) inherits (c);');
  ok('migrations: columns follow drop and rename', [...s2.tables.get('public.c').columns].join() === 'd' && s2.tables.get('public.c').columnsKnown);
  ok('migrations: like and inherits leave a table\'s columns not known', !s2.tables.get('public.e').columnsKnown && !s2.tables.get('public.f').columnsKnown);
  s2 = two('create schema app; set search_path to app;', 'create table y (id int);');
  ok('migrations: a session set search_path carries into later files, with a note', s2.tables.has('app.y') && s2.notes.some((n) => /set by an earlier migration/.test(n)));
  s2 = two('alter default privileges for role other_owner in schema public revoke all on tables from anon, authenticated;', 'create table y (id int);');
  ok('migrations: default privileges for another role do not apply to tables the migrations create', s2.tables.get('public.y').grants.get('anon').size > 0);
  s2 = two("do 'begin execute ''alter table public.y disable row level security''; end';", 'select 1;');
  ok('migrations: a do block with a quoted body that talks about row-level security is a gap', s2.gaps.some((g) => /do block/.test(g)));
  s2 = two('set role other_owner;', 'select 1;');
  ok('migrations: set role is a gap', s2.gaps.some((g) => /set role/.test(g)));
  rmSync(join(dir, 'supabase', 'migrations', '2_b.sql'));
  rmSync(dir, { recursive: true, force: true });
}

// Policy shapes: the via and tenant subqueries are read at depth 0.
{
  const { judge } = await import('../lib/policy.js');
  const { lex } = await import('../lib/sql.js');
  const brief = { tables: { 'public.orders': { access: 'owner', owner: 'user_id' }, 'public.order_items': { access: 'owner', via: { column: 'order_id', parent: 'public.orders' } } } };
  const items = { schema: 'public', name: 'order_items' };
  const tables = new Map([
    ['public.orders', { columns: new Set(['id', 'user_id', 'total_cents']), columnsKnown: true }],
    ['public.memberships', { columns: new Set(['org_id', 'user_id']), columnsKnown: true }],
    ['public.unknown_cols', { columns: new Set(['id']), columnsKnown: false }],
  ]);
  const kind = (sql) => judge(lex(sql), brief.tables['public.order_items'], items, { brief, tables }).kind;
  const tenantEntry = { access: 'tenant', tenant: 'org_id', members: { table: 'public.memberships', tenant: 'org_id', user: 'user_id' } };
  const tkind = (sql, tbl = tables) => judge(lex(sql), tenantEntry, { schema: 'public', name: 'org_notes' }, { brief, tables: tbl }).kind;
  ok('policy: tenant membership with the outer column qualified is ok', tkind('exists (select 1 from public.memberships m where m.org_id = org_notes.org_id and m.user_id = (select auth.uid()))') === 'ok');
  ok('policy: a bare org_id inside the subquery is the membership table\'s own, so it is open', tkind('exists (select 1 from public.memberships m where m.org_id = org_id and m.user_id = (select auth.uid()))') === 'open');
  ok('policy: a bare user_id the inner table lacks is the outer row\'s, so it is not membership', tkind('exists (select 1 from public.memberships m where m.org_id = org_notes.org_id and owner_id = (select auth.uid()))') === 'open');
  ok('policy: bare names with the inner table\'s columns not known are unknown', tkind('exists (select 1 from public.memberships m where m.org_id = org_id and m.user_id = (select auth.uid()))', new Map()) === 'unknown');
  ok('policy: select 1 union select ... is unknown, not ok', kind('exists (select 1 union select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))') === 'unknown');
  ok('policy: a quoted name with a dot is not a schema-qualified table', kind('exists (select 1 from "public.orders" o where o.id = order_id and o.user_id = (select auth.uid()))') === 'unknown');
  ok('policy: the via shape with the parent\'s owner is ok', kind('exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))') === 'ok');
  ok('policy: the via shape without the owner is open', kind('exists (select 1 from public.orders o where o.id = order_id)') === 'open');
  ok('policy: a nested from in the select list is not taken for the outer one', kind('exists (select (select 1 from public.orders o where o.user_id = (select auth.uid())) from public.shares o where o.id = order_id)') === 'unknown');
  ok('policy: a where inside a nested group is not taken for the outer one', kind('exists (select 1 from (select * from public.orders where true) o where o.id = order_id)') === 'unknown');
  ok('policy: a top-level or in the subquery\'s where is unknown', kind('exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()) or true)') === 'unknown');
  ok('policy: a join is unknown', kind('exists (select 1 from public.orders o join public.shares s on s.id = o.id where o.id = order_id and o.user_id = (select auth.uid()))') === 'unknown');
}

// Firebase rules: the reader, the path matcher and the evaluator.
{
  const { parseRules, parseExpr, parseJson, stripComments, RulesSyntax } = await import('../lib/firebase-rules.js');
  const { matchPath, keySegments } = await import('../lib/firebase.js');
  const { decide, testModeDate, OWNER, CALLER, ANY } = await import('../lib/firebase-eval.js');
  const rules = (body, version = "rules_version = '2';\n") => parseRules(`${version}service cloud.firestore {\n  match /databases/{database}/documents {\n${body}\n  }\n}\n`);
  const ast = rules('    function isOwner(u) { let me = request.auth.uid; return request.auth != null && me == u; }\n    match /users/{userId} {\n      allow read, write: if isOwner(userId);\n      match /notes/{noteId} { allow get; }\n    }');
  const users = ast.services[0].body.matches[0].body.matches[0];
  ok('rules: a service, nested matches, functions with let, and an allow with no condition are read', ast.version === '2' && users.path.map((s) => s.kind).join() === 'lit,var' && users.body.allows[0].methods.join() === 'read,write' && users.body.matches[0].body.allows[0].cond === null);
  ok('rules: an allow keeps its line, column and span', users.body.allows[0].line === 6 && users.body.allows[0].column === 7);
  ok('rules: no rules_version is version 1', rules('', '').version === '1');
  const syntax = (text) => { try { parseRules(text); return null; } catch (e) { return e; } };
  const e = syntax("service cloud.firestore { match /a/{b} { allow read: if request.auth.uid == 'sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY' && ; } }");
  ok('rules: a syntax error names the line and column and quotes nothing', e instanceof RulesSyntax && /^line 1, column [0-9]+: expected an expression$/.test(e.message) && !e.message.includes('sk_test_'), e?.message);
  ok('rules: an unknown method is an error', syntax('service cloud.firestore { match /a { allow peek: if true; } }') instanceof RulesSyntax);
  ok('rules: a path literal with $(...) parts is read', parseExpr('get(/databases/$(database)/documents/users/$(request.auth.uid)).data.admin == true').t === 'bin');
  {
    const lit = parseExpr('firestore.exists(/databases/(default)/documents/teams/$(teamId))').args[0];
    ok('rules: a database named in parentheses, /databases/(default)/..., is a literal path segment', lit.t === 'path' && lit.parts[1] === '(default)' && typeof lit.parts[3] === 'string');
    ok('rules: an unclosed or empty parenthesised segment is still a syntax error', syntax('service firebase.storage { match /b { allow read: if firestore.exists(/databases/(default/documents/a); } }') instanceof RulesSyntax && syntax('service firebase.storage { match /b { allow read: if firestore.exists(/databases/()/documents/a); } }') instanceof RulesSyntax);
  }
  {
    const { failsClosed } = await import('../lib/policy.js');
    const { lex } = await import('../lib/sql.js');
    const table = (using) => ({ policies: new Map([['p', { cmd: 'select', roles: ['authenticated'], permissive: true, using: lex(using), check: null }]]) });
    const closed = (using, grants) => failsClosed(table(using), 'authenticated', 'select', grants).length > 0;
    ok('auth.users: a subquery from auth.users (or join, or quoted) fails closed', closed('exists (select 1 from auth.users u where u.id = auth.uid())') && closed('exists (select 1 from public.a join "auth"."users" u on true)'));
    ok('auth.users: a string literal that mentions it does not', !closed("true or note = 'x from auth.users'"));
    ok('auth.users: a grant of select on it to the role means it does not', !closed('exists (select 1 from auth.users)', new Map([['authenticated', new Set(['select'])], ['public', new Set()]])));
  }
  ok('rules: === and /regex/ are read in Realtime Database rules only', parseExpr("auth.uid === $uid && auth.token.email.matches(/.*@example[.]com$/)", { mode: 'database' }).t === 'bin' && syntax('service cloud.firestore { match /a { allow read: if a === b; } }') instanceof RulesSyntax);
  const json = '{\n  // a comment\n  "rules": { /* another */ ".read": "auth != null" }\n}\n';
  const stripped = stripComments(json);
  ok('json: comments are blanked, every position kept', stripped.length === json.length && stripped.split('\n').length === json.split('\n').length && !stripped.includes('comment'));
  const read = parseJson(stripped).entries[0].value.entries[0];
  ok('json: keys and values keep their line and column', read.at.line === 3 && read.value.line === 3 && read.value.column === json.split('\n')[2].indexOf('"auth') + 1);
  ok('json: "//" inside a string is not a comment', stripComments('{"a": "http://x"}') === '{"a": "http://x"}');

  const seg = (k) => keySegments(k);
  ok('paths: {x=**} matches zero segments under version 2 and not under version 1', !!matchPath(seg('users/{u}/{rest=**}'), ['users', 'a'], true) && !matchPath(seg('users/{u}/{rest=**}'), ['users', 'a'], false));
  ok('paths: a recursive wildcard in the middle (collection groups) matches', !!matchPath(seg('{path=**}/posts/{p}'), ['a', 'b', 'posts', 'p1'], true));
  ok('paths: wildcards bind to their segments', matchPath(seg('users/{u}/notes/{n}'), ['users', 'a', 'notes', 'b'], true)?.get('n') === 'b');

  const cond = (text) => parseExpr(text);
  const probe = (over = {}) => ({ service: 'firestore', path: ['databases', '(default)', 'documents', 'docs', OWNER], vars: new Map([['id', OWNER]]), method: 'get', caller: 'signed-in', now: Date.UTC(2026, 10, 17), existing: new Map(), fixed: new Map(), ...over });
  const v = (text, over) => decide(cond(text), probe(over)).verdict;
  ok('eval: the owner wildcard denies a stranger and an anonymous caller', v('request.auth != null && request.auth.uid == id') === 'deny' && v('request.auth.uid == id', { caller: 'anonymous' }) === 'deny');
  ok('eval: request.auth != null lets a stranger through, not an anonymous caller', v('request.auth != null') === 'allow' && v('request.auth != null', { caller: 'anonymous' }) === 'deny');
  ok('eval: an error is false at the top, and true || error is true', v('request.auth.uid == id', { caller: 'anonymous' }) === 'deny' && v('true || request.auth.uid == 1', { caller: 'anonymous' }) === 'allow');
  ok('eval: what the caller writes is the caller\'s choice', v('request.resource.data.owner == request.auth.uid', { method: 'update', existing: new Map([['owner', OWNER]]) }) === 'allow');
  ok('eval: a fixed field of the new data is not', v('request.resource.data.owner == request.auth.uid', { method: 'create', existing: null, fixed: new Map([['owner', OWNER]]) }) === 'deny');
  ok('eval: two tests of one written field must agree', v("request.resource.data.owner == request.auth.uid && request.resource.data.owner == 'someone else'", { method: 'update' }) === 'deny');
  ok('eval: another document is unknown, and says why', decide(cond('get(/databases/$(database)/documents/a/b).data.x == 1'), probe()).why === 'it reads another document (get())');
  ok('eval: Storage reading Firestore is another document, and says why', decide(cond('firestore.exists(/databases/(default)/documents/teams/$(id))'), probe()).why === 'it reads a Firestore document (firestore.exists())');
  ok('eval: the stored document\'s other fields are unknown', v('resource.data.visibility == "public"') === 'unknown');
  ok('eval: ANY stored document: some document lets its owner through', v('request.auth.uid == resource.data.owner', { existing: ANY }) === 'allow');
  ok('eval: test mode is open before its date and closed after', v('request.time < timestamp.date(2099, 1, 1)', { caller: 'anonymous' }) === 'allow' && v('request.time < timestamp.date(2020, 1, 1)', { caller: 'anonymous' }) === 'deny');
  ok('eval: the test-mode date is read either way round', testModeDate(cond('timestamp.date(2099, 1, 1) > request.time')) === '2099-01-01' && testModeDate(parseExpr('now < 4070908800000', { mode: 'database' })) === '2099-01-01');
  ok('eval: an anonymous sign-in has the anonymous provider', v("request.auth.token.firebase.sign_in_provider != 'anonymous'", { caller: 'anonymous-sign-in' }) === 'deny');
  ok('eval: a stranger\'s token claims are unknown', v('request.auth.token.admin == true') === 'unknown');
  ok('eval: string methods and regular expressions run whole-string', v("'a@example.com'.matches('.*@example[.]com')") === 'allow' && v("'a@example.com.evil'.matches('.*@example[.]com')") === 'deny');
  ok('eval: functions nest at most 20 deep', (() => {
    const deep = parseRules('service cloud.firestore { match /a { function f(n) { return f(n); } allow read: if f(1); } }').services[0].body.matches[0];
    return decide(deep.body.allows[0].cond, probe(), [new Map(deep.body.functions.map((x) => [x.name, x]))]).verdict === 'unknown';
  })());
  const db = (text, over) => decide(parseExpr(text, { mode: 'database' }), probe({ service: 'database', vars: new Map([['$uid', OWNER]]), method: 'write', existing: new Map([['owner', OWNER]]), ...over })).verdict;
  ok('eval (database): auth.uid === $uid denies a stranger; auth != null lets one through', db('auth != null && auth.uid === $uid') === 'deny' && db('auth != null') === 'allow');
  ok('eval (database): data is the stored node, newData what the caller writes', db("data.child('owner').val() === auth.uid") === 'deny' && db("newData.child('owner').val() === auth.uid") === 'allow');
  ok('eval (database): root reads another path, and is unknown', db("root.child('admins').child(auth.uid).exists()") === 'unknown');
  {
    const helpers = Array.from({ length: 20 }, (_, i) => `function f${i}(x) { return ${i === 19 ? "x == 'never'" : `f${i + 1}(x) || f${i + 1}(x)`}; }`).join(' ');
    const wide = parseRules(`service cloud.firestore { match /a { ${helpers} allow read: if f0('x'); } }`).services[0].body.matches[0];
    const t0 = Date.now();
    const r = decide(wide.body.allows[0].cond, probe(), [new Map(wide.body.functions.map((x) => [x.name, x]))]);
    ok('eval: helpers that fan out to 2^20 calls stop at the step budget, as unknown, quickly', r.verdict === 'unknown' && /too many steps/.test(r.why) && Date.now() - t0 < 5000, `${r.verdict} in ${Date.now() - t0} ms`);
  }
  {
    const { riskyRegex } = await import('../lib/firebase-eval.js');
    ok('eval: a repeated group, a back-reference or many repeats of any kind is not run', riskyRegex('(a+)+$') && riskyRegex('(a|aa)*') && riskyRegex('(x)\\1') && riskyRegex('.*.*.*.*x') && riskyRegex('a{0,200}a{0,200}a{0,200}a{0,200}b') && riskyRegex('a?a?a?a?a') && !riskyRegex('.*@example[.]com') && !riskyRegex('[a-z]+_(draft|final)'));
    const t1 = Date.now();
    const doubling = Array.from({ length: 40 }, (_, i) => `let s${i + 1} = s${i} + s${i};`).join(' ');
    const grow = parseRules(`service cloud.firestore { match /a { function f(s0) { ${doubling} return s40.size() > 0 && [s40].hasAny([s40]); } allow read: if f('ab'); } }`).services[0].body.matches[0];
    const g = decide(grow.body.allows[0].cond, probe(), [new Map(grow.body.functions.map((x) => [x.name, x]))]);
    ok('eval: a string doubled by let 40 times stops at the size limit, as unknown, quickly', g.verdict === 'unknown' && /too large/.test(g.why) && Date.now() - t1 < 1000, `${g.verdict}: ${g.why} in ${Date.now() - t1} ms`);
    const t0 = Date.now();
    ok('eval: such a pattern on a string built to make it backtrack is unknown, quickly', v(`'${'a'.repeat(40)}!'.matches('(a+)+')`) === 'unknown' && Date.now() - t0 < 1000);
    ok('eval: any pattern on a string over 256 characters is unknown', v(`'${'a'.repeat(300)}'.matches('a*')`) === 'unknown');
  }
  void CALLER;
}

// Brief column names: as Postgres stores them, quoted camelCase included;
// anything that is not an identifier is still refused.
{
  const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'brief.schema.json'), 'utf8'));
  const brief = (owner, table = 'public.Post') => ({ brief: 1, tables: { [table]: { access: 'owner', owner } } });
  ok('brief: a quoted camelCase owner column (authorId) is accepted', validate(schema, brief('authorId')).length === 0);
  ok('brief: a lower-case owner column is accepted, as before', validate(schema, brief('user_id', 'public.orders')).length === 0);
  ok('brief: a column with a space is refused', validate(schema, brief('author id')).length > 0);
  ok('brief: a column starting with a digit is refused', validate(schema, brief('1author')).length > 0);
  const prot = (c) => validate(schema, { brief: 1, supabase: { protectedColumns: [c] } }).length === 0;
  ok('brief: a protected column with a quote, semicolon and COMMIT is accepted', prot('role";commit;--'));
  ok('brief: an empty protected column or one with a NUL is refused', !prot('') && !prot('a\u0000b'));
  const dir = join(ROOT, 'dist', 'unit-brief-bytes');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'kerckhoffs.brief.json'), JSON.stringify({ brief: 1, supabase: { protectedColumns: ['é'.repeat(32)] } }));
  const long = briefFor(dir, '.');
  ok('brief: a protected column over 63 bytes in UTF-8 is a gap', long.brief === null && long.gaps.some((g) => g.includes('63 bytes')), JSON.stringify(long.gaps));
  writeFileSync(join(dir, 'kerckhoffs.brief.json'), JSON.stringify({ brief: 1, supabase: { protectedColumns: ['é'.repeat(31)] } }));
  ok('brief: a protected column of 62 bytes is read', briefFor(dir, '.').brief !== null);
  rmSync(dir, { recursive: true, force: true });
}

// A check that did not run says so in a form a caller can read, not only in its words.
{
  const dir = join(ROOT, 'dist', 'unit-not-judged');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'unit-not-judged', dependencies: { koa: '3.0.1' } }, null, 2));
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ name: 'unit-not-judged', lockfileVersion: 3, packages: { '': { name: 'unit-not-judged' }, 'node_modules/koa': { version: '3.0.1' }, 'node_modules/a': { version: '1.0.0' } } }, null, 2));
  writeFileSync(join(dir, 'src', 'index.js'), "import Koa from 'koa';\nconst app = new Koa();\napp.use((ctx) => { ctx.body = 'ok'; });\nexport default app;\n");
  const r = await scan(dir);
  const of = (check) => r.findings.filter((f) => f.check === check).map((f) => f.kerckhoffs?.notJudged);
  ok('not judged: a route check on a framework it does not read', same(of('object-ownership'), [{ what: 'routes', framework: 'Koa' }]), JSON.stringify(of('object-ownership')));
  ok('not judged: dependencies with no advisory file', same(of('known-vuln-dependency'), [{ what: 'advisories', packages: 2 }]), JSON.stringify(of('known-vuln-dependency')));
  ok('not judged: a finding that judged something has no such mark', r.findings.filter((f) => f.severity !== 'info').every((f) => !f.kerckhoffs?.notJudged));
  rmSync(dir, { recursive: true, force: true });
}

// A brief column that differs from the table's only by case is a note.
{
  const dir = join(ROOT, 'dist', 'unit-case');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "unit-case"\n');
  writeFileSync(join(dir, 'kerckhoffs.brief.json'), JSON.stringify({ brief: 1, tables: { 'public.Post': { access: 'owner', owner: 'authorid' } } }));
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_post.sql'), 'create table public."Post" ("id" text primary key, "authorId" uuid not null);\nalter table public."Post" enable row level security;\n');
  const r = await scan(dir);
  ok('brief: an owner column that differs from the table\'s only by case is noted', JSON.stringify(r.kerckhoffs ?? {}).includes('no column authorid; authorId differs only by case'), JSON.stringify(r.kerckhoffs ?? {}).slice(0, 300));
  rmSync(dir, { recursive: true, force: true });
}

// publicWhen: refused in a write half (a reading gap, the run partial);
// on a Storage path, a note that the entry is not judged.
{
  const dir = join(ROOT, 'dist', 'unit-flag');
  const brief = (b) => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'kerckhoffs.brief.json'), JSON.stringify({ brief: 1, ...b })); };
  const flag = { field: 'isPublic', equals: true };
  brief({ firestore: { 'recipes/{id}': { read: { access: 'owner', owner: 'author' }, write: { access: 'owner', owner: 'author', publicWhen: flag } } } });
  writeFileSync(join(dir, 'firebase.json'), '{ "firestore": { "rules": "firestore.rules" } }\n');
  writeFileSync(join(dir, 'firestore.rules'), "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /recipes/{id} {\n      allow read: if false;\n    }\n  }\n}\n");
  let r = await scan(dir);
  ok('brief: publicWhen in a write half is refused, and the run is partial', r.status === 'partial' && /publicWhen makes rows or documents public to read, never to write, so it cannot be in a write half \(recipes\/\{id\}\)/.test(r.reason), r.reason);
  brief({ storage: { 'photos/{userId}/{file=**}': { access: 'owner', owner: '{userId}', publicWhen: flag } } });
  writeFileSync(join(dir, 'firebase.json'), '{ "storage": { "rules": "storage.rules" } }\n');
  writeFileSync(join(dir, 'storage.rules'), "rules_version = '2';\nservice firebase.storage {\n  match /b/{bucket}/o {\n    match /photos/{userId}/{file=**} {\n      allow read: if request.auth != null && request.auth.uid == userId;\n    }\n  }\n}\n");
  r = await scan(dir);
  ok('brief: publicWhen on a Storage path is a note that the entry is not judged', r.status === 'complete' && JSON.stringify(r.kerckhoffs ?? {}).includes('publicWhen is judged for Cloud Firestore documents only'), r.status);
  rmSync(dir, { recursive: true, force: true });
}

{
  const why = (body, language, opts) => rollbackUnsafe(body, language, opts);
  const has = (body, re, language = 'plpgsql', opts) => why(body, language, opts).some((r) => re.test(r));
  ok('rollback: nextval and setval move a sequence', has("perform nextval('s')", /sequence/) && has("select setval('s', 1)", /sequence/));
  ok('rollback: dblink and any dblink_* call', has("select * from dblink('c', 'select 1') as t(x int)", /dblink/) && has("perform dblink_connect('c')", /dblink/));
  ok('rollback: a write to a foreign table, known only from the caller', has('insert into remote.orders values (1)', /foreign/, 'plpgsql', { foreignTables: ['remote.orders'] })
    && has('with d as (delete from orders returning 1) select 1', /foreign/, 'plpgsql', { foreignTables: ['public.orders'] })
    && !why('insert into remote.orders values (1)', 'plpgsql').length);
  ok('rollback: pg_net, the http extension and extensions.http*', has("perform net.http_get('u')", /pg_net/) && has("select http_put('u', 'b', 't')", /HTTP/) && has("select extensions.http_head('u')", /HTTP/));
  ok('rollback: COPY to a program or a server file', has("copy t to program 'x'", /PROGRAM/) && has("copy t from '/x'", /server file/) && !why('copy t from stdin').length);
  ok('rollback: lo_import and lo_export', has("select lo_import('/x')", /large object/) && has("select lo_export(1, '/x')", /large object/));
  ok('rollback: server files', ['pg_file_write', 'pg_file_rename', 'pg_file_unlink'].every((f) => has(`select ${f}('a', 'b')`, /server file/)));
  ok('rollback: session advisory locks, not the _xact_ ones', has('perform pg_try_advisory_lock_shared(1)', /advisory/) && !why('perform pg_try_advisory_xact_lock(1)').length);
  ok('rollback: server and backend control', ['pg_terminate_backend(1)', 'pg_cancel_backend(1)', 'pg_reload_conf()', 'pg_rotate_logfile()'].every((c) => why(`perform ${c}`).length === 1));
  ok('rollback: set_config not local, and SET without LOCAL', has("perform set_config('a.b', '1', false)", /session/) && has("perform set_config('a.b', '1', v_local)", /session/)
    && has("begin set role postgres; end", /session/) && !why("set local role authenticated; set transaction read only; perform set_config('a.b', '1', 'on')").length);
  ok('rollback: EXECUTE of anything but one literal is dynamic', has('execute v', /dynamic/) && has("execute 'select ' || v", /dynamic/) && has("execute format('select %s', v) into r", /dynamic/));
  ok('rollback: a literal given to EXECUTE is read as a body', has("execute $q$select nextval('s')$q$ into r", /sequence/) && !why("execute 'select 1' into r using v").length);
  ok('rollback: languages other than sql and plpgsql are not read', has('return 1', /not read/, 'plpython3u') && has('x', /not read/, 'C'));
  ok('rollback: names are matched case-insensitively, quoted or qualified', has("select PG_CATALOG.\"NEXTVAL\"('s')", /sequence/) && has('perform "net"."http_post"(\'u\')', /pg_net/));
  ok('rollback: names in strings and comments are not calls', !why("select 'nextval(s)' /* dblink( */ -- pg_reload_conf(\n").length);
  ok('rollback: notify, xact locks, temp tables and ordinary writes are not reasons',
    !why("perform pg_notify('c', 'p'); notify c; perform pg_advisory_xact_lock(1); create temp table t (x int); insert into public.t values (1); update public.t set x = 2; delete from public.t").length);
  ok('rollback: grant execute and a trigger that executes a function are not dynamic', !why('grant execute on function f() to anon; create trigger t before insert on x for each row execute function f()', 'sql').length);
  ok('rollback: a DO block is read in its language', has("begin do $d$ begin perform nextval('s'); end $d$; end", /sequence/)
    && has('do language plpython3u $$x$$', /not read/) && !why("insert into t values (1) on conflict (a) do update set b = 1").length);
  ok('rollback: COPY to a dollar-quoted file name', has('copy t to $$/x$$', /server file/));
  ok('rollback: FOR ... IN EXECUTE of one literal is read', !why("for r in execute 'select 1' loop null; end loop").length);
  ok('rollback: a U& name cannot be read', has('select U&"\\006Eextval"(1)', /U&/));
  ok('rollback: an E\'\' body with escapes cannot be read', has("execute E'select 1,\\nnextval(''s'')'", /cannot be read/)
    && has("execute E'-- a\\nselect nextval(''s'')'", /cannot be read/) && has("do E'begin perform\\tnextval(''s''); end'", /cannot be read/)
    && has("execute E'select nextval(''s'')'", /sequence/));
  ok('rollback: a statement after BEGIN ATOMIC', has("begin atomic set app.x = '1'; end", /session/));
  ok('rollback: every table TRUNCATE names is checked for a foreign one', has('truncate public.a, remote.x', /foreign/, 'plpgsql', { foreignTables: ['remote.x'] })
    && has('truncate table only public.a *, only remote.x', /foreign/, 'plpgsql', { foreignTables: ['remote.x'] })
    && !why('truncate public.a, public.b', 'plpgsql', { foreignTables: ['remote.x'] }).length);
  ok('rollback: a carriage return ends a -- comment', has("-- c\rselect nextval('s')", /sequence/) && has("select 1 -- c\r\nselect nextval('s')", /sequence/));
  ok('rollback: MERGE\'s do nothing is no DO block', !why('merge into public.t using public.s on t.id = s.id when matched then do nothing when not matched then insert (id) values (s.id)').length
    && has("begin do $d$ begin perform nextval('s'); end $d$; end", /sequence/));
  ok('rollback: a name that is an Object key is no reason', JSON.stringify(why('insert into constructor (a) values (1); select tostring(1), constructor(1)')) === '[]');
}

// The command line's exit codes (research/finding1-requirements.md).
const UNIT = join(ROOT, 'dist', 'unit');
// The app of a test is thrown away after, and asked from nowhere but loopback.
const COPY = { copy: true, interfaces: () => ({}) };
// One that listens on the other loopback address too, which stands for the address other machines ask from.
const BESIDE = { copy: true, interfaces: () => ({ lo: [{ address: '::1', family: 'IPv6', internal: false }] }) };
rmSync(UNIT, { recursive: true, force: true });
mkdirSync(join(UNIT, 'empty'), { recursive: true });
const cli = (...args) => spawnSync(process.execPath, [join(ROOT, 'bin', 'kerckhoffs.js'), ...args], { cwd: ROOT, encoding: 'utf8' }).status;
ok('exit 64: no directory given', cli() === 64, `got ${cli()}`);
ok('exit 64: --out without a file', cli(join(UNIT, 'empty'), '--out') === 64);
ok('exit 2: a directory that does not exist is refused', cli(join(UNIT, 'missing'), '--out', join(UNIT, 'missing.json')) === 2);
ok('exit 3: an empty directory is partial, since no file was read', cli(join(UNIT, 'empty'), '--out', join(UNIT, 'empty.json')) === 3);
// pretty: SQL as written, for messages; strings untouched.
{
  const cases = [
    ['user_id in(select owner_id from public.shares)', 'user_id in (select owner_id from public.shares)'],
    ['private.is_staff()or true', 'private.is_staff() or true'],
    ["(storage.foldername(name))[1]=(select auth.uid())::text", '(storage.foldername(name))[1] = (select auth.uid())::text'],
    ["metadata->>'a=b' = 'x,y'", "metadata ->> 'a=b' = 'x,y'"],
    ['exists(select 1 from m where m.org_id = t.org_id)', 'exists (select 1 from m where m.org_id = t.org_id)'],
  ];
  for (const [sql, want] of cases) ok(`pretty: ${sql}`, pretty(lex(sql)) === want, pretty(lex(sql)));
}
// lib/js.js: tokens.
{
  const v = (src) => tokenize(src).map((t) => `${t.type}:${t.value}`).join(' ');
  ok('js: a division is not a regular expression', v('a / b / c') === 'name:a punct:/ name:b punct:/ name:c', v('a / b / c'));
  ok('js: a regular expression after = and return', v('x = /a\\/b[/]/g; return /c/') === 'name:x punct:= regex:/a\\/b[/]/g punct:; name:return regex:/c/', v('x = /a\\/b[/]/g; return /c/'));
  ok('js: comments are dropped, strings keep their contents', v("// a\n/* b */ 'it\\'s' \"q\"") === "str:it's str:q");
  const t = tokenize('`select * from t where id = ${req.params.id} and x = ${`${y}`}`')[0];
  ok('js: a template literal keeps its text and tokenizes its holes, nested ones too', t.type === 'tpl' && t.value === 'select * from t where id = ${} and x = ${}' && t.holes.length === 2 && t.holes[0].map((x) => x.value).join('') === 'req.params.id' && t.holes[1][0].type === 'tpl', JSON.stringify(t.value));
  let threw = null;
  try { tokenize("const a = 'never closed\n"); } catch (e) { threw = e; }
  ok('js: a string never closed is a Plain error naming the line, quoting nothing', threw?.constructor?.name === 'Plain' && /line 1/.test(threw.message) && !threw.message.includes('never closed\n'), threw?.message);
  const pos = tokenize('a\n  bb');
  ok('js: tokens carry line and column', pos[1].line === 2 && pos[1].column === 3);
}
// lib/routes.js: routes, middleware, guards.
{
  const src = [
    "app.use('/api/admin', requireAdmin);",
    "app.get('/api/orders/:id', requireUser, async (req, res) => { res.end(); });",
    "app.post('/api/login', login);",
    "async function login(req, res) { if (!req.user) return res.end(); db.write(); }",
    "app.delete('/api/products/:id', async (req, res) => { const session = await getSession(req); if (session) { check(); } db.remove(); });",
    "app.get('/api/admin/stats', (req, res) => res.end('x'));",
    "router.put(`/api/x`, wrap(handler));",
    "const user = await requireUser(req);",
  ].join('\n');
  const tokens = tokenize(src);
  const { routes, uses } = routesIn('server.js', src, tokens);
  const by = (m, p) => routes.find((r) => r.method === m && r.path === p);
  ok('routes: methods, paths and lines are read', routes.length === 5 && by('GET', '/api/orders/:id')?.line === 2 && by('DELETE', '/api/products/:id')?.line === 5, routes.map((r) => `${r.method} ${r.path}`).join(', '));
  ok('routes: middleware between the path and the handler', by('GET', '/api/orders/:id').middleware.map((m) => m.name).join() === 'requireUser');
  ok('routes: a named handler is found in the same file, with its parameters', by('POST', '/api/login').handler?.name === 'login' && by('POST', '/api/login').handler.req === 'req');
  ok('routes: a handler passed through a wrapper is not followed', by('PUT', '/api/x').handler === null);
  ok('routes: app.use with a prefix applies to the routes under it, after it', middlewareOf(by('GET', '/api/admin/stats'), uses).some((m) => m.name === 'requireAdmin') && !middlewareOf(by('GET', '/api/orders/:id'), uses).some((m) => m.name === 'requireAdmin'));
  const login = by('POST', '/api/login');
  const write = tokens.findIndex((t) => t.value === 'write');
  ok('routes: if (!req.user) return guards what follows it', authenticatedAt(login, uses, tokens, write));
  const del = by('DELETE', '/api/products/:id');
  const remove = tokens.findIndex((t) => t.value === 'remove');
  const checkAt = tokens.findIndex((t) => t.value === 'check');
  ok('routes: a check inside if (session) { } protects that block only', authenticatedAt(del, uses, tokens, checkAt) && !authenticatedAt(del, uses, tokens, remove));
  {
    const b = "app.post('/v', async (req, res) => { const session = sessionOf(req); if (session) db.insert(1); db.update(2); });";
    const bt = tokenize(b);
    const { routes: br, uses: bu } = routesIn('server.js', b, bt);
    const at = (n) => bt.findIndex((t) => t.value === n);
    ok('routes: a braceless if (session) stmt; protects that statement only', authenticatedAt(br[0], bu, bt, at('insert')) && !authenticatedAt(br[0], bu, bt, at('update')));
  }
  {
    const dir = join(UNIT, 'jsx');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'page.js'), "export const Page = () => <p>Don't</p>;\n");
    writeFileSync(join(dir, 'broken.js'), "export const Page = () => <p>{'unclosed}</p>;\n");
    writeFileSync(join(dir, 'server.js'), "app.get('/x', requireUser, async (req, res) => { res.end(`unclosed); });\n");
    const notes = [];
    let threw = null;
    try { readJs(dir, 'server.js', notes); } catch (e) { threw = e; }
    ok('routes: JSX in a .js file is read; a client file the tokenizer cannot read is noted and skipped; a server file stays unread', readJs(dir, 'page.js', notes)?.tokens.some((t) => t.value === 'Page') && readJs(dir, 'broken.js', notes) === null && notes.length === 1 && threw !== null, notes.join('; '));
  }
  const last = tokenize('const user = await requireUser(req); db.write();');
  ok('routes: const user = await requireUser(req) guards what follows', guardAt(last, 0, last.length - 1) >= 0 && guardAt(last, 0, last.length - 1) < last.findIndex((t) => t.value === 'write'));
  // A guard inside a top-level try counts when it leaves the function
  // whichever way it goes.
  const guards = (src) => { const t = tokenize(src); const g = guardAt(t, 0, t.length - 1); return g >= 0 && g < t.findIndex((x) => x.value === 'write'); };
  for (const [label, src, want] of [
    ['a throw to a catch that returns', "try { const session = await auth(); if (!session) throw new Error('x'); db.write(); } catch { return null; }", true],
    ['a throw to a catch that rethrows', "try { const session = await auth(); if (!session) throw new Error('x'); } catch (e) { log(e); throw e; } db.write();", true],
    ['a throw with no catch (try ... finally)', "try { const session = await auth(); if (!session) throw new Error('x'); } finally { done(); } db.write();", true],
    ['a return, whatever the catch does', "try { const session = await auth(); if (!session) return null; } catch (e) { log(e); } db.write();", true],
    ['a refusing call, to a catch that returns', 'try { const u = await requireUser(req); db.write(); } catch { return null; }', true],
    ['a throw to a catch that only logs', "try { const session = await auth(); if (!session) throw new Error('x'); } catch (e) { log(e); } db.write();", false],
    ['a refusing call, to a catch that only logs', 'try { const u = await requireUser(req); } catch (e) { log(e); } db.write();', false],
    ['a throw to a catch that returns only in a branch', "try { const session = await auth(); if (!session) throw new Error('x'); } catch (e) { if (e.fatal) return null; } db.write();", false],
    ['a guard in an if block inside the try', "try { if (flag) { const session = await auth(); if (!session) return null; } } catch { return null; } db.write();", false],
  ]) ok(`routes: in a top-level try, ${label} ${want ? 'guards' : 'does not guard'} the write`, guards(src) === want);
}
// ---- lib/body.js ----
{
  const src = "async (req, res) => { const { total, items: list, ...rest } = req.body; const all = req.body; const ok = schema.parse(req.body); const n = req.body.quantity; const j = await req.json(); const c = Number(req.body.cents); const m = f(req.body.x); }";
  const t = tokenize(src);
  const b = bodyIn(t, 0, t.length - 1, 'req');
  ok('body: fields (with renames, and const x = req.body.f or Number(req.body.f), not f(req.body.x)), a rest binding, wholes, direct reads and await req.json() are read; a schema\'s result is not the body', [...b.fields.keys()].join() === 'total,list,n,c' && b.fields.get('list').field === 'items' && b.fields.get('c').field === 'cents' && [...b.wholes.keys()].join() === 'rest,all,j' && b.wholes.get('rest').rest && b.direct.map((d) => d.field).join() === 'quantity,cents,x', `${[...b.fields.keys()]} | ${[...b.wholes.keys()]} | ${b.direct.map((d) => d.field)}`);
}

// ---- lib/migrations.js: functions, views, column grants ----
{
  const { projects } = await import('../lib/supabase.js');
  const { read, callable, writableColumns, reachable } = await import('../lib/migrations.js');
  const dir = join(UNIT, 'migrations-060');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_a.sql'), [
    'create table public.t (id int primary key, name text, role text);',
    'alter table public.t enable row level security;',
    'revoke update on table public.t from authenticated;',
    'grant update (name) on table public.t to authenticated;',
    'revoke update (name) on table public.t from anon;',
    'create function public.a() returns int language sql as $$ select 1 $$;',
    'revoke execute on function public.a() from public;',
    'create function public.b() returns int language sql as $$ select 1 $$;',
    'revoke execute on function public.b() from public, anon, authenticated;',
    'grant execute on function public.b() to authenticated;',
    'alter default privileges in schema public revoke execute on functions from anon, authenticated;',
    'alter default privileges revoke execute on functions from public;',
    'create function public.c() returns int language sql security definer as $$ select 1 $$;',
    'alter function public.c() set search_path = \'\';',
    "create view public.v with (security_invoker = on) as select t.id from public.t t join auth.users u on u.id = t.id, public.t t2;",
    'create or replace view public.v as select id from public.t;',
    '',
  ].join('\n'));
  const p = projects(dir)[0];
  const st = read(dir, p);
  const fn = (n) => st.functions.get(`public.${n}`);
  const t = st.tables.get('public.t');
  ok('migrations: grant and revoke execute on functions are read, not gaps', !st.gaps.length, st.gaps.join('; '));
  ok('migrations: revoking execute from public leaves Supabase\'s grants to anon and authenticated', callable(p, st.schemaUsage, fn('a'), 'anon') && callable(p, st.schemaUsage, fn('a'), 'authenticated'));
  ok('migrations: execute revoked from all three, then granted to authenticated', !callable(p, st.schemaUsage, fn('b'), 'anon') && callable(p, st.schemaUsage, fn('b'), 'authenticated'));
  ok('migrations: default privileges revoked globally from public and in public from the API roles: a later function is callable by none', !callable(p, st.schemaUsage, fn('c'), 'anon') && !callable(p, st.schemaUsage, fn('c'), 'authenticated'));
  ok('migrations: security definer and a search_path set by alter function', fn('c').definer && fn('c').searchPath);
  const w = writableColumns(t, 'authenticated', 'update');
  ok('migrations: a table revoke and a column grant leave update on that column only; a column revoke leaves the table grant', w !== '*' && [...w].join() === 'name' && writableColumns(t, 'anon', 'update') === '*' && reachable(p, st.schemaUsage, t, 'authenticated', ['update']));
  const v = st.relations.get('public.v');
  {
    const od = join(UNIT, 'migrations-overload');
    mkdirSync(join(od, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(od, 'supabase', 'migrations', '20260101000000_a.sql'), 'create function public.f(a int) returns int language sql as $$ select 1 $$;\ncreate or replace function public.f(b integer default 1) returns int language sql security definer as $$ select 2 $$;\ncreate function public.f(text) returns int language sql as $$ select 3 $$;\n');
    const os = read(od, projects(od)[0]);
    ok('migrations: a function replaced under other argument names stays one; an overload is a gap and the name is marked', os.functions.get('public.f').definer === true && os.functions.get('public.f').overloaded && os.gaps.length === 1 && /overloads/.test(os.gaps[0]), os.gaps.join('; '));
  }
  ok('migrations: create or replace view takes the new statement\'s options (security_invoker gone) and reads', v && !v.invoker && v.reads.map((r) => `${r.schema}.${r.name}`).join() === 'public.t');
}

// ---- checks/privilege-columns.js and auth-config.js: review cases ----
{
  const { run: runColumns } = await import('../checks/privilege-columns.js');
  const { run: runAuth } = await import('../checks/auth-config.js');
  const dir = join(UNIT, 'privilege-review');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), "[auth]\nsite_url = \"https://shop.example.test\"\nadditional_redirect_urls = [\"http://localhost:*@evil.example.test/cb\", \"http://localhost:*/cb\", \"http://127.0.0.1:3000/cb\"]\n");
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_a.sql'), "create table public.a (id uuid primary key, role text);\nalter table public.a enable row level security;\ncreate policy \"a or\" on public.a for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id or role = 'member');\ncreate table public.b (id uuid primary key, role text);\nalter table public.b enable row level security;\ncreate policy \"b sub\" on public.b for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id and exists (select 1 from public.a where role = 'member'));\ncreate table public.c (id uuid primary key, role text);\nalter table public.c enable row level security;\ncreate policy \"c cmp\" on public.c for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);\ncreate function public.guard() returns trigger language plpgsql as $$ begin if new.role = 'admin' then raise notice 'x'; end if; return new; end $$;\ncreate trigger c_guard before update on public.c for each row execute function public.guard();\ncreate table public.d (id uuid primary key, role text);\nalter table public.d enable row level security;\ncreate policy \"d pin\" on public.d for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id and d.role = 'member');\ncreate table public.e (id uuid primary key, role text);\nalter table public.e enable row level security;\ncreate policy \"e upd\" on public.e for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);\ncreate function public.keep() returns trigger language plpgsql as $$ begin new.role := old.role; return new; end $$;\ncreate trigger e_keep before update on public.e for each row execute function public.keep();\n" + ['a', 'b', 'c', 'd', 'e'].map((x) => `create policy "${x} sel" on public.${x} for select to authenticated using ((select auth.uid()) = id);\n`).join(''));
  const sev = Object.fromEntries(runColumns(dir).findings.map((f) => [f.kerckhoffs.table, f.severity]));
  ok('privilege columns: a check with or pins nothing', sev['public.a'] === 'error', JSON.stringify(sev));
  ok('privilege columns: the column in a subquery is another table\'s', sev['public.b'] === 'error', JSON.stringify(sev));
  ok('privilege columns: a trigger that compares new.role (if new.role = ...) does not lower the finding', sev['public.c'] === 'error', JSON.stringify(sev));
  ok('privilege columns: the column qualified by its own table and compared with a constant is pinned', !('public.d' in sev), JSON.stringify(sev));
  ok('privilege columns: a trigger whose function assigns new.role := makes it info', sev['public.e'] === 'info', JSON.stringify(sev));
  const urls = runAuth(dir).findings.map((f) => f.message);
  {
    const vdir = join(UNIT, 'privilege-unseen');
    mkdirSync(join(vdir, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(vdir, 'supabase', 'migrations', '20260101000000_a.sql'), [
      'create table public.u (id uuid primary key, role text);',
      'alter table public.u enable row level security;',
      'create policy "u upd" on public.u for update to authenticated using ((select auth.uid()) = id);',
      'create table public.o (id bigint primary key, user_id uuid);',
      'alter table public.o enable row level security;',
      'create schema private;',
      'create view public.inner_inv with (security_invoker = true) as select id, user_id from public.o;',
      'create view public.over_inv as select id from public.inner_inv;',
      'create view private.inner_def as select id, user_id from public.o;',
      'create view public.over_def as select id from private.inner_def;',
      '',
    ].join('\n'));
    const f = runColumns(vdir).findings;
    ok('privilege columns: an update policy with no select policy is a warning, naming the unfiltered update', f.length === 1 && f[0].severity === 'warning' && /no filter/.test(f[0].message), f.map((x) => x.severity).join());
    const { run: runViews } = await import('../checks/views.js');
    const v = runViews(vdir).findings.filter((x) => x.check === 'view-bypasses-rls').map((x) => x.kerckhoffs.table);
    ok('views: a view over a security_invoker view bypasses nothing; over a view without it, in private, it does', v.join() === 'public.over_def', v.join());
  }
  ok('auth config: localhost:*@host is that host, and a wildcard port on localhost is a wildcard too; a literal port is not', urls.length === 2 && urls.some((u) => u.includes('@evil.example.test')) && urls.some((u) => u.includes('localhost:*/cb')) && !urls.some((u) => u.includes('127.0.0.1')), urls.join(' | '));
}

{
  const { run: runColumns } = await import('../checks/privilege-columns.js');
  const dir = join(UNIT, 'privilege-pins');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  const cases = {
    p1: ["(select auth.uid()) = id and role = 'member'", true],
    p2: ["(select auth.uid()) = id and role = 'member'::text", true],
    p3: ["(select auth.uid()) = id and role in ('a', 'b')", true],
    p4: ["((select auth.uid()) = id and (role = 'member'))", true],
    p5: ["(select auth.uid()) = id and p5.role = (select role from public.p1 where id = (select auth.uid()))", true],
    n1: ["(select auth.uid()) = id and (role = 'member') = false", false],
    n2: ["(select auth.uid()) = id and coalesce(role = 'member', true)", false],
    n3: ["(select auth.uid()) = id and case when role = 'member' then true else true end", false],
    n4: ["(select auth.uid()) = id and role = 'member' is not false", false],
    n5: ["(select auth.uid()) = id and not role = 'admin'", false],
    n6: ["(select auth.uid()) = id and role <> 'admin'", false],
    n7: ["(select auth.uid()) = id and other.role = 'member'", false],
  };
  
  let sql = '';
  for (const [n, [chk]] of Object.entries(cases)) sql += `create table public.${n} (id uuid primary key, role text);\nalter table public.${n} enable row level security;\ncreate policy "${n}" on public.${n} for update to authenticated using ((select auth.uid()) = id) with check (${chk});\n`;
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_a.sql'), sql);
  const hit = new Set(runColumns(dir).findings.map((f) => f.kerckhoffs.table.split('.')[1]));
  for (const [n, [chk, pinned]] of Object.entries(cases)) ok(`privilege columns: ${pinned ? 'pinned' : 'not pinned'} by ${chk}`, pinned ? !hit.has(n) : hit.has(n));
  const signed = { s1: 'balance = -1', s2: 'balance in (-1, 0, 2.5)', s3: 'balance = (0)::numeric', s4: 'balance::numeric = 0', s5: 'balance::pg_catalog.numeric = 0' };
  sql = '';
  for (const [n, chk] of Object.entries(signed)) sql += `create table public.${n} (id uuid primary key, balance numeric);\nalter table public.${n} enable row level security;\ncreate policy "${n}" on public.${n} for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id and ${chk});\n`;
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000001_b.sql'), sql);
  const hit2 = new Set(runColumns(dir).findings.map((f) => f.kerckhoffs.table.split('.')[1]));
  ok('privilege columns: a signed number, or a bracketed one with a cast, pins the column', Object.keys(signed).every((n) => !hit2.has(n)), [...hit2].join());
  const lossy = { l1: 'balance::integer = 0', l2: 'balance::numeric(3, 0) = 0' };
  sql = '';
  for (const [n, chk] of Object.entries(lossy)) sql += `create table public.${n} (id uuid primary key, balance numeric);\nalter table public.${n} enable row level security;\ncreate policy "${n}" on public.${n} for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id and ${chk});\n`;
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000002_c.sql'), sql);
  const hit3 = new Set(runColumns(dir).findings.map((f) => f.kerckhoffs.table.split('.')[1]));
  ok('privilege columns: a cast of the column that rounds pins nothing', Object.keys(lossy).every((n) => hit3.has(n)), [...hit3].join());
}

// ---- lib/git.js ----
{
  // A check that is added needs a kind of harm, or whoever orders reports has nowhere to put its own.
  const all = [...new Set([...EVERY_CHECK.flatMap(namesOf), ...LIVE_CHECKS, WORD_CHECK, NOTES_CHECK])];
  const none = all.filter((check) => !KINDS.includes(harmOf({ check })));
  ok('harm: every check has a kind', all.length > 60 && !none.length, none.join(', '));
  const app = (extra) => ({ 'package.json': '{"type":"module","dependencies":{"express":"4.21.0","rate-limiter-flexible":"5.0.0","bcrypt":"5.1.1"}}', 'server.js': `import express from 'express';\nimport bcrypt from 'bcrypt';\nimport { RateLimiterMemory } from 'rate-limiter-flexible';\nconst app = express();\nconst limiter = new RateLimiterMemory({ points: 5, duration: 60 });\napp.post('/${extra}', async (req, res) => { await limiter.consume(req.headers['x-forwarded-for']); res.json({}); });\napp.listen(3000);\n` });
  for (const [path, want] of [['login', 'data'], ['herons', 'down']]) {
    const dir = join(UNIT, `harm-${path}`);
    mkdirSync(dir, { recursive: true });
    for (const [f, text] of Object.entries(app(path))) writeFileSync(join(dir, f), text);
    const f = scanned(dir).findings.find((x) => x.check === 'limiter-spoofable-key');
    ok(`harm: a limit that a caller gets around is worth what stands behind it: /${path}`, f?.kerckhoffs.harm === want, JSON.stringify(f?.kerckhoffs));
  }
  ok('harm: a Google key that strangers can use is paid for by the account', harmOf({ check: 'google-api-key' }) === 'money');
  for (const [what, ext, want] of [['a key for tests', { secret: { test: true } }, 'practice'], ['a key nothing is known of', {}, 'data'], ['what was not judged', { notJudged: { what: 'routes' } }, 'none']]) ok(`harm: ${what}`, harmOf({ check: 'secret-in-repo', kerckhoffs: ext }) === want);
}
{
  // The parts of a report stay what they are when a later look changes its words in one place.
  const made = () => doubted(say({ message: '' }, [['what', 'The heron stands. It waits.']]), 'nobody asked');
  const names = (f) => partsOf(f).map(([n, t]) => `${n}:${t.trim()}`).join('|');
  const DOUBT = 'doubt:This is not counted as a problem: nobody asked.';
  for (const [what, f, want, plain] of [
    ['a word in what was found', swap(made(), 'heron', 'stork'), `lead:Check by hand:|what:The stork stands. It waits.|${DOUBT}`, 'The stork stands. It waits.'],
    ['a word in the doubt', swap(made(), 'nobody', 'no one'), `lead:Check by hand:|what:The heron stands. It waits.|${DOUBT.replace('nobody', 'no one')}`, 'The heron stands. It waits.'],
    ['a sentence before the doubt', put(made(), ' It fishes.'), `lead:Check by hand:|what:The heron stands. It waits.|more:It fishes.|${DOUBT}`, 'The heron stands. It waits. It fishes.'],
    ['the same, by the whole message', reword(made(), made().message.replace(' This is', ' It fishes. This is')), `lead:Check by hand:|what:The heron stands. It waits.|more:It fishes.|${DOUBT}`, 'The heron stands. It waits. It fishes.'],
    ['nothing at all', swap(made(), 'crane', 'stork'), names(made()), 'The heron stands. It waits.'],
    ['a sentence after it all', add(made(), ' Seen twice.', 'harm'), `${names(made())}|harm:Seen twice.`, 'The heron stands. It waits.'],
  ]) ok(`said: ${what} leaves every other part as it is`, names(f) === want && spoken(f).plain === plain && f.message === partsOf(f).map(([, t]) => t).join(''), names(f));
}
{
  // A look asks what a sentence stands for: where that is told by its words, changing them changes what is reported.
  const f = () => doubted({ message: 'src/a.ts:3 is open.' }, `${means('kept', 'made by keep() (line 1)', { name: 'keep' })}, and ${means('kept', 'made by keep() (line 12)', { name: 'keep', far: true })}`);
  ok('said: each sentence of a kind is told apart, in order', meaningsIn('kept', f().message).map((m) => m.far ?? false).join() === 'false,true');
  ok('said: each is written anew where it stands', each(f(), 'kept', (m) => (m.far ? 'made far off' : m.text)).message.endsWith('made by keep() (line 1), and made far off.'), each(f(), 'kept', (m) => (m.far ? 'made far off' : m.text)).message);
  const other = redoubt(f(), ' Nothing is open.');
  ok('said: another reason takes the place of the one that stood there', other.message === 'Check by hand: src/a.ts:3 is open. Nothing is open.' && partsOf(other).map(([n]) => n).join() === 'lead,what,doubt', other.message);
  const readsWords = /\/[a-z]*\.(?:exec|test)\(\w+\.message\)|\.message\.(?:match|matchAll|startsWith|endsWith)\(|\.message\.replace\(\/|\bswap\(\w+, \//;
  const found = ['lib', 'lib/app', 'checks'].flatMap((d) => readdirSync(join(ROOT, d)).filter((n) => n.endsWith('.js')).flatMap((n) => readFileSync(join(ROOT, d, n), 'utf8').split('\n').flatMap((l, k) => (readsWords.test(l) ? [`${d}/${n}:${k + 1}`] : []))));
  ok('said: no look reads the words of a report (ask for what they stand for: lib/sentences.js)', found.length === 0, found.join(', '));
}
{
  const dir = join(UNIT, 'git');
  mkdirSync(join(dir, 'server', 'logs'), { recursive: true });
  mkdirSync(join(dir, 'build'), { recursive: true });
  writeFileSync(join(dir, '.gitignore'), "# comment\n/build\n*.log\nlogs/\n.env*\n!.env.example\ndocs/**/draft.md\nsecret/\n!secret/keep.txt\n");
  writeFileSync(join(dir, 'server', '.gitignore'), '!.env\n');
  const ig = ignoredBy(dir);
  const cases = [['build/app.js', true], ['server/build/app.js', false], ['a/b/c.log', true], ['server/logs/x.txt', true], ['logs', false], ['.env', true], ['.env.local', true], ['.env.example', false], ['server/.env', false], ['docs/a/b/draft.md', true], ['docs/draft.md', true], ['secret/keep.txt', true], ['src/app.js', false]];
  const wrong = cases.filter(([p, want]) => ig(p) !== want).map(([p, want]) => `${p} should${want ? '' : ' not'} be ignored`);
  ok('git: .gitignore rules (anchors, globs, **, directories, negation, a deeper file, an ignored directory)', !wrong.length, wrong.join('; '));
  {
    const evil = join(UNIT, 'git-evil');
    mkdirSync(evil, { recursive: true });
    writeFileSync(join(evil, '.gitignore'), `${'a**'.repeat(40)}b\n${'*a'.repeat(200)}*b\n[a-c]x?.log\n`);
    const started = Date.now();
    const igEvil = ignoredBy(evil);
    const long = `${'a/'.repeat(150)}${'a'.repeat(600)}`;
    const verdicts = [igEvil(long), igEvil('bx1.log'), igEvil('dx1.log')];
    const ms = Date.now() - started;
    ok('git: a .gitignore built to backtrack cannot stall a scan (no regular expressions), and classes still match', ms < 2000 && verdicts.join() === 'false,true,false', `${ms} ms, ${verdicts.join()}`);
  }
  ok('git: no .git at the root: no index, said so', tracked(dir).paths === null && /no \.git/.test(tracked(dir).reason));
  const run = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  writeFileSync(join(dir, '.env'), 'X=1\n');
  writeFileSync(join(dir, 'src.js'), '1\n');
  writeFileSync(join(dir, 'a-name-long-enough-to-need-more-padding.txt'), '1\n');
  run('init', '-q');
  run('add', '-f', '.env', 'src.js', 'a-name-long-enough-to-need-more-padding.txt', 'server/.gitignore');
  const t = tracked(dir);
  ok('git: the index lists what was added, an ignored file forced in included, and nothing else', t.paths && [...t.paths].sort().join() === '.env,a-name-long-enough-to-need-more-padding.txt,server/.gitignore,src.js', t.paths ? [...t.paths].join(',') : t.reason);
  run('update-index', '--index-version', '4');
  ok('git: an index in version 4 is not read, and says so', tracked(dir).paths === null && /version 4/.test(tracked(dir).reason));
  const cv = [
    ['[core]\n\texcludesFile = a/b\n', 'a/b'],
    ['[Core]\n  ExcludesFile=x ; comment\n', 'x'],
    ['[core]\nexcludesfile = "~/with space" # comment\n', '~/with space'],
    ['[core]\nexcludesfile = "a\\"b"\n', 'a"b'],
    ['[core]\nexcludesfile = first\n[core]\nexcludesfile = second\n', 'second'],
    ['[core "sub"]\nexcludesfile = no\n', undefined],
    ['[user]\nexcludesfile = no\n', undefined],
  ];
  const cvWrong = cv.filter(([text, want]) => configValue(text, 'core', 'excludesfile') !== want).map(([text, want]) => `${JSON.stringify(text)}: ${configValue(text, 'core', 'excludesfile')} for ${want}`);
  ok('git: config values (any case, # and ; comments, quotes and escapes, the last one wins, subsections apart)', !cvWrong.length, cvWrong.join('; '));
  {
    const home = join(UNIT, 'git-home');
    mkdirSync(join(home, '.config', 'git'), { recursive: true });
    writeFileSync(join(home, '.gitconfig'), '[core]\n\texcludesFile = ~/global-ignore\n');
    writeFileSync(join(home, 'global-ignore'), 'notes.txt\n');
    writeFileSync(join(home, '.config', 'git', 'ignore'), 'xdg.txt\n');
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'local.txt\n!build/kept.js\nscratch/\n');
    const ex = excludedBy(dir, { HOME: home });
    const cases = [['.env', '.gitignore'], ['build/kept.js', '.gitignore'], ['local.txt', '.git/info/exclude'], ['scratch/a/b.txt', '.git/info/exclude'], ['notes.txt', 'core.excludesFile'], ['xdg.txt', null], ['src.js', null]];
    const exWrong = cases.filter(([p, want]) => ex(p) !== want).map(([p, want]) => `${p}: ${ex(p)}, not ${want}`);
    ok('git: excludedBy names what keeps a path out: .gitignore over .git/info/exclude over core.excludesFile from ~/.gitconfig', !exWrong.length, exWrong.join('; '));
    const xdg = excludedBy(dir, { HOME: join(UNIT, 'git-nohome'), XDG_CONFIG_HOME: join(home, '.config') });
    ok('git: with core.excludesFile unset, $XDG_CONFIG_HOME/git/ignore is read', xdg('xdg.txt') === 'core.excludesFile' && xdg('notes.txt') === null);
    writeFileSync(join(home, 'only.gitconfig'), '[core]\nexcludesFile = only-ignore\n');
    writeFileSync(join(dir, 'only-ignore'), 'only.txt\n');
    const only = excludedBy(dir, { HOME: home, GIT_CONFIG_GLOBAL: join(home, 'only.gitconfig') });
    ok('git: $GIT_CONFIG_GLOBAL replaces ~/.gitconfig, and a relative path is read against the working tree', only('only.txt') === 'core.excludesFile' && only('notes.txt') === null);
    writeFileSync(join(dir, '.git', 'config'), `${readFileSync(join(dir, '.git', 'config'), 'utf8')}[core]\n\texcludesFile =\n`);
    ok('git: .git/config overrides the global value (here, empty: no excludes file)', excludedBy(dir, { HOME: home })('notes.txt') === null);
    const none = join(UNIT, 'git-norepo');
    mkdirSync(none, { recursive: true });
    writeFileSync(join(none, '.gitignore'), '.env\n');
    const nr = excludedBy(none, { HOME: home });
    ok('git: no .git directory at the root: .gitignore only, no exclude files', nr('.env') === '.gitignore' && nr('notes.txt') === null);
  }
}

// ---- Versions, ranges and lockfiles (known-vuln-dependency, k36) ----
{
  const cases = [['4.17.20', '<4.17.21', true], ['4.17.21', '<4.17.21', false], ['4.0.0', '>=3.7.0 <4.17.19', true], ['4.17.19', '>=3.7.0 <4.17.19', false], ['2.0.0', '<1.2.6 || >=2.0.0 <2.0.1', true], ['1.5.0', '1.x', true], ['2.0.0', '1.x', false], ['1.4.0', '^1.2.3', true], ['0.3.0', '^0.2.3', false], ['1.3.0', '~1.2.3', false], ['2.9.9', '1.0.0 - 2.x', true], ['1.2.6', '1.0.0 - 1.2.5', false], ['1.0.0-beta.2', '<1.0.0', true], ['1.0.0', 'nonsense', null]];
  const wrong = cases.filter(([v, r, want]) => satisfies(v, r) !== want);
  ok('semver: npm ranges as advisory files write them', !wrong.length, wrong.map((c) => c.join(' ')).join('; '));
  const a = { ranges: [{ type: 'SEMVER', events: [{ introduced: '3.7.0' }, { fixed: '4.17.19' }] }, { type: 'SEMVER', events: [{ introduced: '0' }, { last_affected: '1.0.0' }] }] };
  ok('semver: OSV ranges (introduced, fixed, last_affected)', osvCovers(a, '4.17.18') && !osvCovers(a, '4.17.19') && !osvCovers(a, '3.6.0') && osvCovers(a, '1.0.0') && !osvCovers(a, '1.0.1') && osvCovers({ versions: ['9.9.9'] }, '9.9.9'));
  const pnpm9 = "lockfileVersion: '9.0'\n\npackages:\n\n  lodash@4.17.20:\n    resolution: {integrity: sha512-x}\n\n  '@scope/pkg@1.2.3(react@18.0.0)':\n    resolution: {integrity: sha512-y}\n";
  const pnpm6 = "lockfileVersion: '6.0'\n\npackages:\n\n  /lodash@4.17.20:\n    resolution: {integrity: sha512-x}\n";
  const berry = '__metadata:\n  version: 6\n\n"lodash@npm:^4.17.15, lodash@npm:^4.17.20":\n  version: 4.17.20\n  resolution: "lodash@npm:4.17.20"\n';
  const v1 = '# yarn lockfile v1\n\n\n"@scope/a@^1.0.0", "@scope/a@^1.1.0":\n  version "1.1.0"\n';
  const lockV1 = JSON.stringify({ lockfileVersion: 1, dependencies: { lodash: { version: '4.17.20', dependencies: { minimist: { version: '1.2.5' } } } } }, null, 2);
  const names = (f, t) => (lockedPackages(f, t) ?? []).map((p) => `${p.name}@${p.version}:${p.line}`).join(' ');
  ok('lockfile: pnpm 9 and 6 keys, scoped names, peer suffixes', names('pnpm-lock.yaml', pnpm9) === 'lodash@4.17.20:5 @scope/pkg@1.2.3:8' && names('pnpm-lock.yaml', pnpm6) === 'lodash@4.17.20:5', `${names('pnpm-lock.yaml', pnpm9)} | ${names('pnpm-lock.yaml', pnpm6)}`);
  ok('lockfile: yarn berry and v1, scoped names', names('yarn.lock', berry) === 'lodash@4.17.20:4' && names('yarn.lock', v1) === '@scope/a@1.1.0:4', `${names('yarn.lock', berry)} | ${names('yarn.lock', v1)}`);
  ok('lockfile: package-lock v1 nested dependencies', names('package-lock.json', lockV1) === 'lodash@4.17.20:4 minimist@1.2.5:7', names('package-lock.json', lockV1));
}

// ---- The advisory table's ranges (dependency-advisory, k70) ----
{
  const table = readTable();
  // A range the reader can't parse would hide a match, so every range of
  // every row must read, for every version any row names.
  const versions = [...new Set(table.rows.flatMap((r) => [...r.fixed, ...[r.affected].flat().flatMap((a) => a.match(/\d[^\s,]*/g)), ...(r.noFix ?? []).map((n) => n.nearest)]))];
  const unread = table.rows.flatMap((r) => versions.filter((v) => advisoryCovers(r, v) === undefined).map((v) => `${r.ghsa} at ${v}`));
  ok('dependency-advisory: every range in the table reads, at every version the table names', versions.length > 50 && !unread.length, unread.slice(0, 5).join('; '));
  const row = { affected: ['>= 12.0.0, < 12.3.5', '>= 14.0.0, < 14.2.25'], fixed: ['14.2.25', '12.3.5'], noFix: [{ range: '>= 11.1.4, < 12.0.0', nearest: '12.3.5', note: 'n' }] };
  const at = (v) => JSON.stringify(advisoryCovers(row, v) ?? null);
  ok('dependency-advisory: fixedIn is the lowest fixed version above the pinned one', at('12.1.0') === '{"fixedIn":"12.3.5"}' && at('14.2.24') === '{"fixedIn":"14.2.25"}', `${at('12.1.0')} ${at('14.2.24')}`);
  ok('dependency-advisory: a no-patch line gives fixedIn null and its nearest; outside every range is null', JSON.parse(at('11.1.4')).fixedIn === null && JSON.parse(at('11.1.4')).noFix?.nearest === '12.3.5' && at('11.1.3') === 'null' && at('12.3.5') === 'null' && at('14.2.25') === 'null', `${at('11.1.4')} ${at('11.1.3')}`);
  ok('dependency-advisory: a prerelease is ordered by semver precedence, not excluded', advisoryCovers({ affected: '>= 15.1.0-canary.0, < 15.1.9', fixed: ['15.1.9'] }, '15.1.0-canary.3')?.fixedIn === '15.1.9' && advisoryCovers({ affected: '>= 15.1.0-canary.0, < 15.1.9', fixed: ['15.1.9'] }, '15.1.9-canary.0')?.fixedIn === '15.1.9' && advisoryCovers({ affected: '>= 15.1.0, < 15.1.9', fixed: ['15.1.9'] }, '15.1.0-canary.3') === null);
}

// ---- Live mode's transport (lib/live.js; docs/decisions.md D1) ----
{
  const t = (u) => { const r = parseTarget(u); return r.target ? 'ok' : r.refuse ? 'refuse' : 'usage'; };
  const cases = [['http://127.0.0.1:3000', 'ok'], ['http://[::1]:3000/app', 'ok'], ['https://localhost:8443', 'ok'], ['http://127.0.0.2', 'refuse'], ['http://0.0.0.0:80', 'refuse'], ['http://[::ffff:127.0.0.1]', 'refuse'], ['http://10.0.0.1', 'refuse'], ['http://localhost.example.com', 'refuse'], ['http://2130706433', 'ok'], ['file:///etc/passwd', 'refuse'], ['http://a:b@127.0.0.1', 'refuse'], ['127.0.0.1:3000', 'usage'], ['not a url', 'usage'], ['', 'usage'], ['--out', 'usage']];
  const wrong = cases.filter(([u, want]) => t(u) !== want);
  ok('live: a target is http(s) on 127.0.0.1, ::1 or localhost; anything else is refused, and a non-URL is bad usage', !wrong.length, wrong.map(([u, w]) => `${u}: ${t(u)}, not ${w}`).join('; '));
  // 2130706433 is 127.0.0.1 written as a number: URL parsing normalises it,
  // and it is loopback. 127.0.0.1:3000 has no scheme: not a URL.
  const fake = (addrs) => async () => addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  let threw = null;
  try { await resolveLoopback('localhost', fake(['127.0.0.1', '10.0.0.5'])); } catch (e) { threw = e.message; }
  ok('live: localhost resolving to anything but 127.0.0.1 or ::1 is refused', /not only 127\.0\.0\.1/.test(threw ?? ''), threw);
  ok('live: an IP literal is never resolved', await resolveLoopback('127.0.0.1', async () => { throw new Error('resolved'); }) === '127.0.0.1');

  // A local server: counts requests, redirects /away off loopback.
  let hits = 0;
  const paths = [];
  const server = createServer((req, res) => {
    hits++;
    paths.push(req.url);
    if (req.url === '/away') { res.writeHead(302, { location: 'http://example.invalid/stolen' }); res.end(); return; }
    if (req.url === '/login') { res.writeHead(200, { 'set-cookie': 'session=s1; Path=/; HttpOnly', 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ cookie: req.headers.cookie ?? null }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  let lookups = 0;
  const counting = async () => { lookups++; return [{ address: '127.0.0.1', family: 4 }]; };
  const c = client(parseTarget(`http://localhost:${port}`).target, { resolver: counting, changes: true });
  const away = await c.request({ path: '/away' });
  await c.request({ path: '/' });
  await c.request({ path: '/' });
  ok('live: the host is resolved again before every request', lookups === 3, `${lookups} lookups for 3 requests`);
  ok('live: a redirect off loopback is never followed: the 302 is the answer', away.status === 302 && hits === 3, `status ${away.status}, ${hits} requests reached the server`);
  {
    // The system may pick the very port that is asked as the one to ask from, where nobody listens. By IPv6, since macOS refuses it by IPv4.
    const empty = await new Promise((r) => { const one = createServer().listen(0, '::1', () => { const at = one.address().port; one.close(() => r(at)); }); });
    const { request } = http;
    http.request = (o, then) => request({ ...o, localAddress: '::1', localPort: o.port }, then);
    const got = await client(parseTarget(`http://[::1]:${empty}`).target).request({ path: '/' }).then(() => 'an answer', (e) => e.code).finally(() => { http.request = request; });
    ok('live: a connection that meets itself is one that nobody took', got === 'ECONNREFUSED', got);
  }
  const s = await c.signIn('a', { signIn: { method: 'POST', path: '/login', body: { email: '{username}', password: '{password}' } }, accounts: { a: { username: 'KERCKHOFFS_LIVE_T_USER', password: 'KERCKHOFFS_LIVE_T_PASS' } } }, { KERCKHOFFS_LIVE_T_USER: 'a@example.test', KERCKHOFFS_LIVE_T_PASS: 'fixture{username}' });
  const me = await c.request({ path: '/', as: 'a' });
  ok('live: an account signs in with credentials from the variables the brief names, and its cookie goes back', s.ok && me.json?.cookie === 'session=s1');
  {
    // An app whose own limit turns Trimates away: that says nothing of what stands behind it.
    const dir = join(UNIT, 'live-turned-away');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(dir, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/', (req, res) => res.send('<p>hi</p>'));\napp.get('/reeds/:id', (req, res) => res.json({ id: req.params.id }));\napp.put('/reeds/:id', (req, res) => res.json({ ok: true }));\napp.get('/fetch-url', async (req, res) => res.json({}));\napp.post('/login', (req, res) => res.json({}));\napp.listen(3000);\n");
    let left = 0;
    let after = null;
    const app = createServer((q, r) => {
      if (left-- > 0) { r.writeHead(429, after === null ? {} : { 'retry-after': after }); r.end(); return; }
      r.writeHead(200, {});
      r.end();
    });
    await new Promise((up) => app.listen(0, '127.0.0.1', up));
    const own = `http://127.0.0.1:${app.address().port}`;
    const ask = async (n, wait, only = null) => { left = n; after = wait; return probe(dir, { ...COPY, target: parseTarget(own).target, only, env: {} }); };
    const shut = await ask(Infinity, null);
    const judged = shut.probed;
    for (const check of ['served-dotfiles', 'error-detail', 'unauthenticated-write', 'cors-origin', 'cookie-flags', 'stack-headers', 'csp-missing', 'nosniff', 'ssrf', 'auth-rate-limit', 'limiter-spoofable-key']) {
      const rows = judged.filter((p) => p.check === check && p.outcome !== 'skipped');
      ok(`live: an app that answers 429 to everything rules out nothing (${check})`, rows.length > 0 && rows.every((p) => p.outcome === 'unclear' && /429/.test(p.reason)), JSON.stringify(rows.slice(0, 3)));
    }
    ok('live: and in no other check either', !judged.some((p) => ['seen', 'not-seen'].includes(p.outcome)), JSON.stringify(judged.filter((p) => p.outcome === 'not-seen')));
    const open = await ask(0, null);
    ok('live: what was judged keeps the status it was judged by', open.probed.filter((p) => p.check === 'error-detail' && p.outcome === 'not-seen').every((p) => p.answered === 200) && open.probed.some((p) => p.check === 'error-detail' && p.outcome === 'not-seen'), JSON.stringify(open.probed.filter((p) => p.check === 'error-detail')));
    await new Promise((down) => app.close(down));
  }
  {
    // An app that says how many requests it allows: the probe stays under that, and nothing is turned away.
    const dir = join(UNIT, 'live-turned-away');
    let left = 12;
    let ends = Date.now() + 1000;
    const came = [];
    const app = createServer((q, r) => {
      if (Date.now() >= ends) { left = 12; ends = Date.now() + 1000; }
      const ok = left > 0;
      left = Math.max(0, left - 1);
      came.push({ url: q.url, ok });
      r.writeHead(ok ? 200 : 429, { 'x-ratelimit-limit': 12, 'x-ratelimit-remaining': left, 'x-ratelimit-reset': Math.ceil((ends - Date.now()) / 1000) });
      r.end();
    });
    await new Promise((up) => app.listen(0, '127.0.0.1', up));
    const p = await probe(dir, { ...COPY, target: parseTarget(`http://127.0.0.1:${app.address().port}`).target, only: ['served-dotfiles', 'error-detail', 'unauthenticated-write', 'cors-origin'], env: {} });
    await new Promise((down) => app.close(down));
    ok('live: an app that says how many requests it allows is asked no more than that', came.length > 12 && came.every((c) => c.ok) && p.notes.some((n) => /waited \d+ s before it asked more/.test(n)), `${came.length} ${came.filter((c) => !c.ok).length}`);
    let now = 0;
    const waits = [];
    const limit = pace({ now: () => now, sleep: async (ms) => { waits.push(ms); now += ms; }, may: () => true });
    const used = async (reset) => { limit.heard('GET /a', 200, { 'x-ratelimit-limit': '9', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }); await limit.room('GET /a'); };
    await used(3600);
    ok('live: a limit that lasts longer than a minute is not waited for', waits.length === 0, String(waits));
    for (let n = 0; n < 4; n++) { await used(50); now += 60_000; }
    ok('live: all waits of a run together are two minutes at most', waits.length === 2, String(waits));
    const waitsFor = async (next, heard) => {
      const told = [];
      const l = pace({ now: () => 1000, sleep: async (ms) => { told.push(ms); } });
      for (const [at, limit, left, reset] of heard) l.heard(at, left < 0 ? 429 : 200, { 'x-ratelimit-limit': String(limit), 'x-ratelimit-remaining': String(Math.max(0, left)), 'x-ratelimit-reset': String(reset), ...(left < 0 ? { 'retry-after': String(reset) } : {}) });
      await l.room(next);
      return told.join();
    };
    const wide = [['GET /a', 120, 1, 30], ['GET /b', 120, 0, 30]];
    for (const [what, next, heard, want] of [
      ["the app's own limit is waited for on a route not asked before", 'GET /c', wide, '30300'],
      ["one route's long limit does not switch that off", 'GET /c', [...wide, ['POST /long', 3, 0, 300]], '30300'],
      ["nor on the route that has it", 'POST /long', [...wide, ['POST /long', 3, 0, 300]], '30300'],
      ["one route's limit does not hold back another", 'GET /c', [['GET /a', 120, 81, 30], ['POST /own', 10, 1, 50], ['POST /own', 10, 0, 50], ['GET /b', 120, 80, 30]], ''],
      ['but it does hold back its own', 'POST /own', [['POST /own', 10, 1, 50], ['POST /own', 10, 0, 50]], '50300'],
      ['two routes with a limit alike are not taken for one', 'GET /c', [['POST /x', 10, 9, 50], ['POST /y', 10, 9, 50], ['POST /y', 10, 0, 50]], ''],
      ['a 429 on one route is of that route', 'GET /c', [['POST /x', 5, -1, 20]], ''],
      ['and on two it is of the app', 'GET /c', [['POST /x', 5, -1, 20], ['GET /y', 7, -1, 20]], '20300'],
    ]) { const got = await waitsFor(next, heard); ok(`live: ${what}`, got === want, `${got} for ${want}`); }
  }
  {
    // A guard of forged requests that stands before the sign-in: its 403 says nothing of who may.
    const dir = join(UNIT, 'live-form-token');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(dir, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/', (req, res) => res.send('<p>hi</p>'));\napp.put('/reeds/:id', (req, res) => res.json({ ok: true }));\napp.delete('/gulls/:id', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n");
    {
      const TOKEN = 'tok-3f+9/==';
      const ask = async ({ page = true, copy = true, once = false } = {}) => {
        const came = [];
        let fresh = 0;
        const app = createServer((q, r) => {
          let text = '';
          q.on('data', (c) => { text += c; });
          q.on('end', () => {
            const say = (status, type, body, more = {}) => { r.writeHead(status, { 'content-type': type, ...more }); r.end(body); };
            came.push(`${q.method} ${q.url}`);
            if (q.method === 'GET') fresh = 1;
            if (q.method === 'GET') return say(200, 'text/html', page ? `<form><input type="hidden" name="_csrf" value="${TOKEN.replace('+', '&#43;')}"></form>` : '<p>hi</p>', { 'set-cookie': 'visit=one; Path=/; SameSite=Lax; HttpOnly' });
            const given = q.headers['x-csrf-token'] === TOKEN && q.headers.cookie === 'visit=one' && !(once && fresh === 0);
            fresh = 0;
            if (!given) return say(403, 'application/json', '{"error":"csrf_invalid"}');
            if (q.url.startsWith('/gulls')) return say(401, 'application/json', '{"error":"sign in"}');
            return /^\/reeds\/[^/]+$/.test(q.url) ? say(200, 'application/json', '{"ok":true}') : say(404, 'application/json', '{}');
          });
        });
        await new Promise((up) => app.listen(0, '127.0.0.1', up));
        const p = await probe(dir, { target: parseTarget(`http://127.0.0.1:${app.address().port}`).target, only: ['unauthenticated-write'], copy, env: {} });
        await new Promise((down) => app.close(down));
        return { came, p, of: (route) => p.probed.find((x) => x.route === route) ?? {} };
      };
      const got = await ask();
      ok('live: a form token is taken from a page, and the sign-in behind it is what answers', got.of('/gulls/:id').outcome === 'not-seen', JSON.stringify(got.p.probed));
      ok('live: and a write that is open behind the token is not taken for refused', got.of('/reeds/:id').outcome === 'unclear' && /answers a stranger 200/.test(got.of('/reeds/:id').reason), JSON.stringify(got.of('/reeds/:id')));
      ok('live: the token is asked for once, and is in no note and no finding', got.came.filter((c) => c.startsWith('PUT /reeds/kerckhoffs-probe')).length === 2 && !JSON.stringify(got.p).includes(TOKEN), got.came.join(' '));
      const again = await ask({ once: true });
      ok('live: a token that serves one request is taken anew', again.of('/gulls/:id').outcome === 'not-seen' && !again.of('/reeds/:id').lacked, JSON.stringify(again.p.probed));
      const none = await ask({ page: false });
      ok('live: a refusal for the missing token is said as that, where no page gives one', ['/reeds/:id', '/gulls/:id'].every((x) => none.of(x).outcome === 'unclear' && none.of(x).lacked === 'form-token' && /so the sign-in was not tried/.test(none.of(x).reason)), JSON.stringify(none.p.probed));
      const shut = await ask({ copy: false });
      ok('live: where it is no copy the write is not sent, with a token or without', shut.came.every((c) => c.startsWith('GET ')) && ['/reeds/:id', '/gulls/:id'].every((x) => shut.of(x).outcome === 'skipped'), shut.came.join(' '));
    }
    const came = [];
    const app = createServer((q, r) => { came.push(`${q.method} ${q.url}`); q.resume(); r.writeHead(q.method === 'GET' ? 200 : 403, { 'content-type': 'application/json' }); r.end(q.method === 'GET' ? '{}' : '{"error":"csrf_invalid"}'); });
    await new Promise((up) => app.listen(0, '127.0.0.1', up));
    const none = await probe(dir, { ...COPY, target: parseTarget(`http://127.0.0.1:${app.address().port}`).target, only: ['unauthenticated-write'], env: {} });
    const row = (route) => none.probed.find((x) => x.route === route) ?? {};
    ok('live: a refusal for the missing token is said as that', ['/reeds/:id', '/gulls/:id'].every((x) => row(x).outcome === 'unclear' && row(x).lacked === 'form-token' && /so the sign-in was not tried/.test(row(x).reason)), JSON.stringify(none.probed));
    ok('live: and no token is taken to ask again', ['PUT /reeds/', 'DELETE /gulls/'].every((x) => came.filter((c) => c.startsWith(x)).length === 1), came.join(' '));
    writeFileSync(join(dir, 'server.js'), "import express from 'express';\nconst app = express();\napp.post('/login', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n");
    const shut = await probe(dir, { ...COPY, target: parseTarget(`http://127.0.0.1:${app.address().port}`).target, only: ['auth-rate-limit', 'limiter-spoofable-key'], env: {} });
    await new Promise((down) => app.close(down));
    ok('live: and one round of them is enough, as each counts against a limit of the whole app', came.filter((c) => c === 'POST /login').length === 21, String(came.filter((c) => c === 'POST /login').length));
    ok('live: attempts refused for the missing token show no sign-in without a limit', !shut.findings.length && shut.probed.length > 0 && shut.probed.every((x) => x.outcome === 'unclear'), JSON.stringify([shut.findings.map((f) => f.message), shut.probed]));
    const login = async (answer) => {
      let n = 0;
      const own = createServer((q, r) => { q.resume(); const [status, body] = q.method === 'GET' ? [200, {}] : q.url === '/login' ? answer(n++) : [404, {}]; r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(body)); });
      await new Promise((up) => own.listen(0, '127.0.0.1', up));
      const got = await probe(dir, { ...COPY, target: parseTarget(`http://127.0.0.1:${own.address().port}`).target, only: ['auth-rate-limit'], env: {} });
      await new Promise((down) => own.close(down));
      return got;
    };
    // An address a person gives, and their running app, are only looked at: whatever the flags, the brief or the accounts say.
    const looked = join(UNIT, 'live-only-looked-at');
    mkdirSync(looked, { recursive: true });
    writeFileSync(join(looked, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(looked, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/', (req, res) => res.send('<p>hi</p>'));\napp.post('/login', (req, res) => res.json({ ok: true }));\napp.post('/orders', (req, res) => res.json({ ok: true }));\napp.post('/fetch-url', (req, res) => res.json({ ok: true }));\n" + ['put', 'patch', 'delete', 'post'].map((m) => `app.${m}('/orders/:id', (req, res) => res.json({ ok: true }));\n`).join('') + 'app.listen(3000);\n');
    writeFileSync(join(looked, 'kerckhoffs.brief.json'), JSON.stringify({ brief: 1, live: { signIn: { method: 'POST', path: '/login', body: { u: '{username}', p: '{password}' } }, accounts: { a: { username: 'KERCKHOFFS_LIVE_AU', password: 'KERCKHOFFS_LIVE_AP' }, b: { username: 'KERCKHOFFS_LIVE_BU', password: 'KERCKHOFFS_LIVE_BP' } }, examples: { 'POST /orders': { body: { total: 5, quantity: 1 } }, 'PUT /orders/:id': { body: { total: 5, quantity: 1 } } } } }));
    const ACCOUNTS = { KERCKHOFFS_LIVE_AU: 'a', KERCKHOFFS_LIVE_AP: 'pa', KERCKHOFFS_LIVE_BU: 'b', KERCKHOFFS_LIVE_BP: 'pb' };
    const asks = async (opts) => {
      const got = [];
      const own = createServer((q, r) => { got.push(`${q.method} ${q.url}`); q.resume(); q.on('end', () => { r.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=1; Path=/' }); r.end('{"ok":true}'); }); });
      await new Promise((up) => own.listen(0, '127.0.0.1', up));
      const r = await scanLive(looked, `http://127.0.0.1:${own.address().port}`, { env: ACCOUNTS, measured: false, ...opts });
      await new Promise((down) => own.close(down));
      return { changing: got.filter((x) => !/^(?:GET|HEAD|OPTIONS) /.test(x)), all: got.length, k: r.report?.kerckhoffs ?? r.kerckhoffs ?? r };
    };
    for (const [what, o] of [['alone', {}], ['alone, with requests only', { requestsOnly: true }], ['with a made-up word for a copy', { copy: 'f'.repeat(32) }], ['with an empty word', { copy: '' }], ...LIVE_CHECKS.map((c) => [`with ${c} alone`, { only: [c] }])]) {
      const a = await asks(o);
      ok(`live ${what}: an app that is no copy gets no request that could change something`, !a.changing.length && (a.all > 0 || o.only || o.copy !== undefined && a.k.status === 'refused'), `${a.all}: ${a.changing.slice(0, 5).join(', ')} ${a.k.reason ?? ''}`);
    }
    const plainly = await asks({});
    const rows = plainly.k.live?.probed ?? [];
    ok('live: what was not sent there is skipped, and says why', plainly.all > 0 && ['auth-rate-limit', 'limiter-spoofable-key', 'unauthenticated-write'].every((c) => rows.some((p) => p.check === c && p.outcome === 'skipped' && /only to a throwaway copy/.test(p.reason))) && !rows.some((p) => p.method !== 'GET' && ['seen', 'not-seen'].includes(p.outcome) && p.check !== 'cors-origin'), JSON.stringify(rows.filter((p) => p.method !== 'GET')).slice(0, 700));
    ok('live: and that reading a page whose code is not followed may change something is told there as not checked', (plainly.k.live?.notes ?? []).some((n) => /^live: Not checked: whether reading .*GET \/.* changes something/.test(n)), JSON.stringify(plainly.k.live?.notes));
    const word = 'a'.repeat(32);
    const told = (plainly.k.live?.notes ?? []).filter((n) => /throwaway copy/.test(n));
    ok('live: one sentence says what was not tried there, and that Trimates tries it in a copy', told.length === 1 && /sign in/.test(told[0]) && /wrong passwords/.test(told[0]) && /Trimates tries (?:these|them) in a throwaway copy/.test(told[0]), told.join(' | '));
    const inCopy = await asks({ copy: word, copyAt: { at: '/copy/word', uid: 1000, read: () => word, stat: (f) => ({ uid: 0, mode: 0o440, isFile: () => f === '/copy/word', isDirectory: () => f === '/copy' }) } });
    ok('live: and in a copy they are sent', inCopy.changing.length > 20, String(inCopy.changing.length));
    // What a missing or used token turned away is no attempt: it tells neither of a limit nor of none.
    const doors = join(UNIT, 'live-one-time');
    mkdirSync(doors, { recursive: true });
    writeFileSync(join(doors, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(doors, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/login', (req, res) => res.send('<p>hi</p>'));\napp.post('/login', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n");
    const guarded = async ({ limit = Infinity, once = true, pages = Infinity, strict = false, byHeader = false }) => {
      const live = new Set();
      const counts = new Map();
      let given = 0;
      let reached = 0;
      const own = createServer((q, r) => { q.resume(); q.on('end', () => {
        const say = (status, type, body) => { r.writeHead(status, { 'content-type': type, 'set-cookie': 'visit=one; Path=/' }); r.end(body); };
        if (q.url !== '/login') return say(404, 'application/json', '{}');
        if (q.method === 'GET') { if (++given > pages) return say(200, 'text/html', '<p>later</p>'); live.add(`t${given}`); return say(200, 'text/html', `<input type="hidden" name="_csrf" value="t${given}">`); }
        const t = q.headers['x-csrf-token'];
        if (!live.has(t) || strict && q.headers['x-forwarded-for']) return say(403, 'application/json', '{"error":"csrf_invalid"}');
        if (once) live.delete(t);
        reached++;
        const who = byHeader && q.headers['x-forwarded-for'] || 'one';
        counts.set(who, (counts.get(who) ?? 0) + 1);
        return counts.get(who) > limit ? say(429, 'application/json', '{}') : say(401, 'application/json', '{"error":"invalid credentials"}');
      }); });
      await new Promise((up) => own.listen(0, '127.0.0.1', up));
      const got = await probe(doors, { target: parseTarget(`http://127.0.0.1:${own.address().port}`).target, only: ['auth-rate-limit', 'limiter-spoofable-key'], copy: true, env: {}, interfaces: () => ({}) });
      await new Promise((down) => own.close(down));
      const row = (check) => got.probed.find((x) => x.check === check) ?? {};
      return { reached, limit: row('auth-rate-limit'), key: row('limiter-spoofable-key'), none: got.findings.filter((f) => f.check === 'auth-rate-limit').map((f) => f.message), spoof: got.findings.filter((f) => f.check === 'limiter-spoofable-key').length };
    };
    for (const [what, o] of [['one-time tokens and a limit of 50', { limit: 50 }], ['one-time tokens and a limit of 10', { limit: 10 }], ['a lasting token and a limit of 50', { limit: 50, once: false }]]) {
      const g = await guarded(o);
      ok(`live: ${what}: the limit is met`, !g.none.length && g.limit.outcome === 'not-seen' && !g.spoof, JSON.stringify(g));
    }
    // A form's sign-in sends whoever gives a wrong password back to its page.
    for (const [what, o, limit, key, spoof] of [
      ['a limit told in headers', { max: 10, told: true }, 'not-seen', 'not-seen', 0],
      ['a limit met by a 429 alone', { max: 10 }, 'not-seen', 'not-seen', 0],
      ['a limit that counts by what the caller writes, as far as the app\'s own machine shows', { max: 10, told: true, byHeader: true }, 'not-seen', 'unclear', 1],
      ['no limit in sight', {}, 'unclear', 'unclear', 0],
      ['a limit past the round that is asked', { max: 50 }, 'unclear', 'unclear', 0],
      ['a redirect that the app gives for every path, with a limit for all of it', { max: 10, told: true, all: true }, 'unclear', 'unclear', 0],
    ]) {
      const counts = new Map();
      const own = createServer((q, r) => { q.resume(); q.on('end', () => {
        const who = o.byHeader && q.headers['x-forwarded-for'] || 'one';
        const login = o.all || q.url === '/login';
        const n = (counts.get(who) ?? 0) + (login ? 1 : 0); counts.set(who, n);
        const over = login && n > (o.max ?? Infinity);
        r.writeHead(over ? 429 : login ? 302 : 404, { ...(login && !over ? { location: '/login?error=1' } : {}), ...(login && o.told ? { 'ratelimit-limit': o.max, 'ratelimit-remaining': Math.max(0, o.max - n), 'ratelimit-reset': 60 } : {}) }); r.end(); }); });
      await new Promise((up) => own.listen(0, '127.0.0.1', up));
      const got = await probe(doors, { target: parseTarget(`http://127.0.0.1:${own.address().port}`).target, only: ['auth-rate-limit', 'limiter-spoofable-key'], copy: true, env: {}, interfaces: () => ({}), sleep: async () => {} });
      await new Promise((down) => own.close(down));
      const row = (check) => got.probed.find((x) => x.check === check)?.outcome;
      ok(`live: a sign-in that answers with a redirect, and ${what}`, row('auth-rate-limit') === limit && row('limiter-spoofable-key') === key && got.findings.filter((f) => f.check === 'limiter-spoofable-key').length === spoof && !got.findings.some((f) => f.check === 'auth-rate-limit'), JSON.stringify([got.probed, got.findings.map((f) => f.message.slice(0, 140))]));
    }
    const open = await guarded({});
    ok('live: one-time tokens and no limit: as many attempts as are told got past the token', open.none.length === 1 && /answered 105 wrong sign-in attempts/.test(open.none[0]) && open.reached >= 105, JSON.stringify(open));
    const few = await guarded({ limit: 50, pages: 30 });
    ok('live: too few attempts past the token are unclear, and say so', !few.none.length && few.limit.outcome === 'unclear' && few.limit.lacked === 'form-token' && /^only \d+ of its attempts got past the form token/.test(few.limit.reason), JSON.stringify(few));
    const turned = await guarded({ limit: 10, strict: true });
    ok('live: a made-up address refused for the token did not get past the limit', !turned.spoof && turned.key.outcome === 'unclear' && turned.key.lacked === 'form-token', JSON.stringify(turned));
    const keyed = await guarded({ limit: 10, byHeader: true });
    ok('live: and one that got past token and limit still counts', keyed.spoof === 1, JSON.stringify(keyed));
    const before = await login((n) => (n < 9 ? [403, { error: 'csrf_invalid' }] : [429, {}]));
    ok('live: a limit that stands before the token is still met', before.probed[0].outcome === 'not-seen', JSON.stringify(before.probed));
    {
      const out = join(UNIT, 'live-cookie-cleared');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
      writeFileSync(join(out, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/about', (req, res) => res.send('hi'));\napp.get('/logout', (req, res) => res.send('bye'));\napp.listen(3000);\n");
      const PAST = 'Expires=Thu, 01 Jan 1970 00:00:00 GMT';
      for (const [what, cookies, found] of [
        ['one that is cleared as Fastify and Express do', { '/logout': [`sid=; Path=/; ${PAST}`] }, 0],
        ['one that is cleared by Max-Age alone', { '/logout': ['sid=gone; Path=/; Max-Age=0'] }, 0],
        ['one that is cleared by a date alone', { '/logout': [`sid=gone; Path=/; ${PAST}`] }, 0],
        ['one that is set', { '/logout': ['sid=abc; Path=/'] }, 1],
        ['one whose Max-Age outweighs a date in the past', { '/logout': [`sid=abc; Path=/; Max-Age=600; ${PAST}`] }, 1],
        ['one that is cleared and then set in the same answer', { '/logout': [`sid=; Path=/; ${PAST}`, 'sid=abc; Path=/'] }, 1],
        ['one that is cleared on one page and set on another', { '/about': [`sid=; Path=/; ${PAST}`], '/logout': ['sid=abc; Path=/'] }, 1],
      ]) {
        const own = createServer((q, r) => { q.resume(); r.writeHead(200, { 'content-type': 'text/html', ...(cookies[q.url] ? { 'set-cookie': cookies[q.url] } : {}) }); r.end('<p>x</p>'); });
        await new Promise((up) => own.listen(0, '127.0.0.1', up));
        const got = await probe(out, { target: parseTarget(`http://127.0.0.1:${own.address().port}`).target, only: ['cookie-flags'], env: {} });
        await new Promise((down) => own.close(down));
        ok(`live: cookie-flags ${found ? 'tells of' : 'says nothing of'} ${what}`, got.findings.length === found, JSON.stringify(got.findings.map((f) => f.message.slice(0, 120))));
      }
      const many = join(UNIT, 'live-page-order');
      mkdirSync(many, { recursive: true });
      writeFileSync(join(many, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"hono":"4.13.28"}}\n');
      writeFileSync(join(many, 'index.js'), `import { Hono } from 'hono'\nimport { jwt } from 'hono/jwt'\nconst app = new Hono()\napp.get('/', (c) => c.html('<p>hi</p>'))\n${Array.from({ length: 25 }, (_, i) => `app.get('/api/list${i}', (c) => c.json([]))`).join('\n')}\napp.get('/mine', jwt({ secret: process.env.S, alg: 'HS256' }), (c) => c.html('<p>me</p>'))\napp.get('/plain', (c) => c.text('ok'))\napp.get('/about', (c) => c.html('<p>about</p>'))\nexport default app\n`);
      const asked = [];
      const own = createServer((q, r) => { asked.push(q.url); r.writeHead(200, { 'content-type': 'text/html' }); r.end('<p>x</p>'); });
      await new Promise((up) => own.listen(0, '127.0.0.1', up));
      await probe(many, { target: parseTarget(`http://127.0.0.1:${own.address().port}`).target, only: ['csp-missing'], env: {} });
      await new Promise((down) => own.close(down));
      const first = asked.slice(0, 20);
      ok('live: of many pages those open to everybody that answer HTML are read first', first[0] === '/' && first[1] === '/about' && first[2] === '/plain' && first.length === 20 && !asked.includes('/mine'), asked.join(' '));
    }
    {
      // What can hurt people is asked first: where the time ends early, it is the headers of pages that are left over.
      const whole = join(UNIT, 'live-harm-first');
      mkdirSync(whole, { recursive: true });
      writeFileSync(join(whole, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
      writeFileSync(join(whole, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/', (req, res) => res.send('<p>hi</p>'));\napp.get('/about', (req, res) => res.send('<p>about</p>'));\napp.get('/health', (req, res) => res.send('ok'));\napp.post('/login', (req, res) => res.json({ ok: true }));\napp.post('/notes', (req, res) => res.json({ ok: true }));\napp.put('/notes/:id', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n");
      const came = [];
      const own = createServer((q, r) => { came.push({ at: `${q.method} ${q.url}`, origin: q.headers.origin }); q.resume(); r.writeHead(q.url === '/login' ? 401 : 200, { 'content-type': 'text/html' }); setTimeout(() => r.end('<p>x</p>'), 6); });
      await new Promise((up) => own.listen(0, '127.0.0.1', up));
      const target = parseTarget(`http://127.0.0.1:${own.address().port}`).target;
      const first = (f) => came.findIndex(f);
      const all = await probe(whole, { ...COPY, target, env: {} });
      const order = [first((c) => c.at === 'GET /.env'), first((c) => c.at === 'POST /login'), first((c) => c.at === 'POST /notes'), first((c) => c.origin && c.at.startsWith('OPTIONS')), came.findLastIndex((c) => c.at === 'GET /about'), first((c) => c.at.startsWith('PUT /notes/'))];
      ok('live: files and records first, then the sign-in and its limits, then the rest, the headers of pages, and last the writes to a route whose code is not followed', order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), JSON.stringify(order));
      const made = /^(?:PUT|PATCH|DELETE|POST) \/notes\/./;
      const tail = came.slice(first((c) => made.test(c.at)));
      ok('live: nothing else is asked after the first of those writes', tail.length > 1 && tail.every((c) => made.test(c.at)), tail.map((c) => c.at).join(' '));
      came.length = 0;
      const without = await probe(whole, { ...COPY, target, env: {}, unfollowed: 'leave' });
      ok('live: they can be left for after the count, and are told as not asked yet', !came.some((c) => made.test(c.at)) && without.probed.some((x) => x.check === 'unauthenticated-write' && x.outcome === 'skipped' && /asked last/.test(x.reason)), JSON.stringify(without.probed.filter((x) => x.route.includes(':'))));
      came.length = 0;
      const alone = await probe(whole, { ...COPY, target, env: {}, unfollowed: 'only' });
      ok('live: and asked alone then', came.some((c) => made.test(c.at)) && came.every((c) => made.test(c.at) || c.at === 'GET /') && alone.probed.every((x) => x.route.includes(':') && x.method !== 'GET'), came.map((c) => c.at).join(' '));
      {
        const shop = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
          const login = q.url === '/login'; const good = b.includes('right');
          r.writeHead(login && !good ? 401 : 200, { 'content-type': 'application/json', ...(login && good ? { 'set-cookie': 'sid=1; Path=/; HttpOnly; SameSite=Lax' } : {}) }); r.end(login ? '{"ok":true}' : '{"qty":1}'); }); });
        await new Promise((up) => shop.listen(0, '127.0.0.1', up));
        const acc = { username: 'KERCKHOFFS_LIVE_U', password: 'KERCKHOFFS_LIVE_P' };
        const asked = { ...COPY, target: parseTarget(`http://127.0.0.1:${shop.address().port}`).target, env: { KERCKHOFFS_LIVE_U: 'a', KERCKHOFFS_LIVE_P: 'right' },
          live: { signIn: { method: 'POST', path: '/login', body: { u: '{username}', p: '{password}' } }, accounts: { a: acc, b: acc }, examples: { 'PUT /notes/:id': { body: { qty: 1 } } } } };
        const row = (x) => `${x.check} ${x.method} ${x.route}`;
        const left = new Set((await probe(whole, { ...asked, unfollowed: 'leave' })).probed.filter((x) => /asked last/.test(x.reason ?? '')).map(row));
        const then = (await probe(whole, { ...asked, unfollowed: 'only' })).probed.map(row);
        await new Promise((down) => shop.close(down));
        ok('live: what is asked alone then was each named before as not asked yet, the example requests too', then.some((x) => x.startsWith('mass-assignment')) && then.every((x) => left.has(x)), JSON.stringify(then.filter((x) => !left.has(x))));
      }
      // A limit for the whole app that the sign-in attempts use up, and that names no time.
      for (const [told, why] of [[false, 'names no time'], [true, 'names the time, after two waits already']]) {
        let n = 0; let waits = 0; let turned = 0;
        const held = createServer((q, r) => { q.resume(); q.on('end', () => {
          const over = ++n > 100; if (over) turned++;
          r.writeHead(over ? 429 : q.url === '/login' ? 401 : 200, { 'content-type': 'application/json', ...(over && told ? { 'retry-after': '55' } : {}) }); r.end('{"a":1}'); }); });
        await new Promise((up) => held.listen(0, '127.0.0.1', up));
        const sleep = async (ms) => { waits++; if (ms >= 50_000 && (!told || waits > 2)) n = 0; };
        const late = await probe(whole, { ...COPY, sleep, target: parseTarget(`http://127.0.0.1:${held.address().port}`).target, env: {} });
        await new Promise((down) => held.close(down));
        const row = late.probed.find((x) => x.check === 'unauthenticated-write' && x.route === '/notes/:id');
        ok(`live: the last writes are still answered where a limit ${why}`, turned > 0 && row?.answered !== 429 && !/429/.test(row?.reason ?? '429'), JSON.stringify([waits, row]));
      }
      ok('live: and every check still has its say', ['served-dotfiles', 'unauthenticated-write', 'auth-rate-limit', 'error-detail', 'cors-origin', 'csp-missing'].every((c) => all.probed.some((x) => x.check === c)), [...new Set(all.probed.map((x) => x.check))].join(' '));
      came.length = 0;
      giveTime(0.4, performance.now(), true);
      const short = await probe(whole, { ...COPY, target, env: {} });
      giveTime(null);
      await new Promise((down) => own.close(down));
      ok('live: a short time leaves over the headers, and the writes that come last', !came.some((c) => c.at.startsWith('PUT /notes/')) && !came.some((c) => c.at === 'GET /about' && !c.origin) && short.left?.routes.some((r) => r.path === '/about') && !short.probed.some((x) => x.check === 'unauthenticated-write' && x.route === '/notes/:id') && short.left.routes.some((r) => r.path === '/notes/:id') && !short.probed.some((x) => x.check === 'csp-missing'), JSON.stringify([came.length, short.left, short.probed]));
    }
    for (const [what, answer] of [
      ['a refusal that only carries a new form token', () => [401, { error: 'invalid credentials', csrfToken: 'f00d' }]],
      ['a token refused at the last attempt alone', (n) => (n !== 104 ? [401, { error: 'invalid credentials' }] : [403, { error: 'csrf_invalid' }])],
    ]) { const got = await login(answer); ok(`live: ${what} does not hide a sign-in without a limit`, got.findings.some((f) => f.check === 'auth-rate-limit'), JSON.stringify(got.probed)); }
    for (const [text, cookies, want] of [
      ['<input name="_csrf" value="a&#43;b">', [], ['_csrf', 'a+b']], ["<meta content='t1' name='csrf-token'>", [], ['csrf-token', 't1']], ['<input type=hidden name=authenticity_token value=t2>', [], ['authenticity_token', 't2']],
      ['<p>hi</p>', [{ name: 'XSRF-TOKEN', value: 'a%3Db' }], ['XSRF-TOKEN', 'a=b']], ['<input name="email" value="x">', [{ name: 'sid', value: 'y' }], null], ['<input name="_csrf" value="">', [], null], ['<input name="_csrf" value="a\r\nx: y">', [], null],
    ]) { const t = formTokenOf({ text, cookies }); ok(`live: the form token of ${text.slice(0, 40)}`, want ? t?.field === want[0] && t.value === want[1] : t === null, JSON.stringify(t)); }
    { const o = withFormToken({ method: 'POST', body: { a: 1 }, as: 'a' }, { field: '_csrf', value: 't', cookie: 'c=1' }); ok('live: a signed-in caller keeps the cookie it has', !o.headers.cookie && o.body._csrf === 't' && o.headers['x-csrf-token'] === 't', JSON.stringify(o)); }
    for (const [text, want] of [
      ['{"error":"csrf_invalid"}', true], ['{"code":"EBADCSRFTOKEN"}', true], ['{"message":"invalid csrf token"}', true], ['{"errors":[{"message":"CSRF token mismatch."}]}', true],
      ['ForbiddenError: invalid csrf token', true], ['<title>403 Forbidden</title><h1>Forbidden</h1><p>CSRF verification failed. Request aborted.</p>', true], ['Missing authenticity token', true],
      ['The required antiforgery form field "__RequestVerificationToken" is not present.', true], ['The required antiforgery cookie "__RequestVerificationToken" is not present.', true], ['Invalid request verification token', true], ['{"error":"request_verification_token is missing"}', true],
      ['Invalid verification token', false], ['Verification token expired', false], ['Invalid or expired verification token', false], ['{"error":"verification_token is required"}', false], ['Verification token not found', false],
      ['{"error":"invalid credentials","csrfToken":"f00d"}', false], ['{"csrf_token":"invalid-f00d","error":"Unauthorized"}', false], ['{"error":"Invalid password","meta":{"xsrf":"f00d"}}', false],
      ['<form><input type="hidden" name="_csrf" value="expired"><p>Invalid password</p></form>', false], ['<meta name="csrf-token" content="missing"><p>Sign in</p>', false],
      ['<script>window.csrf = "x"; var invalid = 1</script><p>Wrong password</p>', false], ['<p>Invalid password.</p><p>This page is protected by CSRF tokens.</p>', false], ['{"error":"Invalid or expired token"}', false],
    ]) ok(`live: a refusal for the form token is told from an answer that only holds one (${text.slice(0, 50)})`, lacksFormToken({ status: 403, text }) === want);
  }
  {
    // A sign-in that is slow, or breaks off, while its many attempts are under way.
    const dir = join(UNIT, 'live-slow');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(dir, 'server.js'), "import express from 'express';\nconst app = express();\napp.post('/login', (req, res) => res.json({}));\napp.listen(3000);\n");
    const ask = async (seconds, answer) => {
      let n = 0;
      const app = createServer((q, r) => { q.resume(); if (q.url !== '/login') { r.writeHead(404); r.end(); return; } n++; answer(q, r, n); });
      await new Promise((up) => app.listen(0, '127.0.0.1', up));
      if (seconds) giveTime(seconds, performance.now(), true);
      try { const p = await probe(dir, { ...COPY, target: parseTarget(`http://127.0.0.1:${app.address().port}`).target, only: ['auth-rate-limit', 'limiter-spoofable-key'], env: {} }); return { p, n }; } finally { giveTime(null); app.closeAllConnections(); await new Promise((down) => app.close(down)); }
    };
    const slow = await ask(1, (q, r) => setTimeout(() => { r.writeHead(401); r.end(); }, 100));
    ok('live: a slow sign-in under way when the time is over is left, and named', slow.n < 15 && slow.p.left?.routes.some((x) => x.method === 'POST' && x.path === '/login') && !slow.p.findings.length, `${slow.n} ${JSON.stringify([slow.p.left, slow.p.gaps])}`);
    ok('live: and nothing is said to be judged there', !slow.p.probed.some((x) => ['seen', 'not-seen'].includes(x.outcome)), JSON.stringify(slow.p.probed));
    const counted = (then) => (q, r, n) => { if (q.headers['x-forwarded-for']) { then(r); return; } r.writeHead(401, { 'x-ratelimit-limit': '50', 'x-ratelimit-remaining': String(50 - n), 'x-ratelimit-reset': '900' }); r.end(); };
    for (const [what, seconds, then] of [['the time is over', 1, (r) => setTimeout(() => { r.writeHead(401); r.end(); }, 1100)], ['the app breaks off', null, (r) => r.destroy()]]) {
      const half = await ask(seconds, counted(then));
      const row = half.p.probed.find((x) => x.check === 'limiter-spoofable-key');
      ok(`live: a limiter asked only halfway since ${what} is not said to be fine`, row?.outcome === 'unclear' && !!row.reason, JSON.stringify(half.p.probed));
      ok(`live: and the limit it met before ${what} stays met`, half.p.probed.find((x) => x.check === 'auth-rate-limit')?.outcome === 'not-seen', JSON.stringify(half.p.probed));
    }
  }
  {
    // Two projects with routes under one directory: which the target
    // serves is unknown, so no route is probed (a 404 from the other
    // project's route would read as a finding).
    const two = join(UNIT, 'live-two');
    for (const [dir, route] of [['shop-a', "app.delete('/api/orders/:id', async (req, res) => { await db.query('delete from orders where id = $1', [req.params.id]); res.json(200, {}); });"], ['shop-b', "app.delete('/api/carts/:id', async (req, res) => { await db.query('delete from carts where id = $1', [req.params.id]); res.json(200, {}); });"]]) {
      mkdirSync(join(two, dir), { recursive: true });
      writeFileSync(join(two, dir, 'package.json'), '{"name":"x","private":true}\n');
      writeFileSync(join(two, dir, 'server.js'), `${route}\n`);
    }
    const before = paths.length;
    const p = await probe(two, { ...COPY, target: parseTarget(`http://127.0.0.1:${port}`).target, only: ['unauthenticated-write'] });
    ok('live: with routes in two projects, the route probes are not run and the run says so', p.findings.length === 0 && p.gaps.some((g) => /2 projects \(shop-a, shop-b\)/.test(g)) && !paths.slice(before).some((x) => x.startsWith('/api/')), `${p.gaps.join('; ')}; sent ${paths.slice(before).join(' ')}`);
  }
  {
    // The server above answers every path the same way: nothing shows that a
    // followed route was reached. A route that was not read is named.
    const one = join(UNIT, 'live-hono-app');
    mkdirSync(one, { recursive: true });
    writeFileSync(join(one, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"hono":"4.13.28"}}\n');
    writeFileSync(join(one, 'server.js'), "import { Hono } from 'hono';\nconst app = new Hono();\napp.put('/notes/:id', async (c) => { const found = notes.get(c.req.param('id')); if (!found) return c.json({ error: 'none' }, 404); found.title = 'x'; return c.json(found); });\nconst notes = new Map();\napp.get(process.env.HEALTH_PATH, (c) => c.text('ok'));\nexport default app;\n");
    const before = paths.length;
    const p = await probe(one, { ...COPY, target: parseTarget(`http://127.0.0.1:${port}`).target, only: ['unauthenticated-write'] });
    const at = p.probed.find((q) => q.route === '/notes/:id');
    ok('live: a followed app that answers any path alike leaves the route unclear', p.findings.length === 0 && at?.outcome === 'unclear' && /as the app does for a path it does not have/.test(at.reason ?? '') && paths.slice(before).some((x) => x.includes('kerckhoffs-no-such-path')), JSON.stringify(p.probed));
    ok('live: a route that could not be read is named and sent nothing', p.notes.some((n) => /server\.js:5\) is not sent anything: /.test(n)), p.notes.join('; '));
  }
  {
    // An Express app served under another path than its file says, by what
    // stands in front of it. Express answers the path as written with its own
    // 404, which is not the handler's.
    const one = join(UNIT, 'live-express-mounted');
    mkdirSync(one, { recursive: true });
    writeFileSync(join(one, 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"5.2.1"}}\n');
    writeFileSync(join(one, 'server.js'), "const router = require('express')();\nrouter.post('/host/:host', async (req, res) => { await db.query('update hosts set seen = now() where id = $1', [req.params.host]); res.json({}); });\nrouter.delete('/orders/:id', async (req, res) => { const { rowCount } = await db.query('delete from orders where id = $1', [req.params.id]); if (!rowCount) return res.status(404).json({ error: 'no such order' }); res.json({}); });\nrouter.post('/login', async (req, res) => { const user = await users.check(req.body.email, req.body.password); if (!user) return res.status(401).json({ error: 'wrong' }); req.session.user = user.id; res.json({}); });\nmodule.exports = router;\n");
    const express = createServer((req, res) => {
      const own = req.method === 'DELETE' && /^\/orders\/[^/]+$/.test(req.url);
      res.writeHead(404, { 'content-type': own ? 'application/json' : 'text/html; charset=utf-8' });
      res.end(own ? '{"error":"no such order"}' : `<pre>Cannot ${req.method} ${req.url}</pre>`);
    });
    await new Promise((done) => express.listen(0, '127.0.0.1', done));
    const p = await probe(one, { ...COPY, target: parseTarget(`http://127.0.0.1:${express.address().port}`).target, only: ['unauthenticated-write', 'auth-rate-limit'] });
    express.close();
    const on = (check, route) => p.probed.find((q) => q.check === check && q.route === route);
    ok("live: the app's own 404 for a path it does not have proves nothing of an Express route", !p.findings.some((f) => f.where.endpoints.some((e) => e.route === '/host/:host')) && on('unauthenticated-write', '/host/:host')?.outcome === 'unclear' && !p.findings.some((f) => f.check === 'auth-rate-limit') && on('auth-rate-limit', '/login')?.outcome === 'unclear', JSON.stringify([p.probed, p.findings.map((f) => f.message)]));
    ok("live: nor does a 404 of the handler's own: a guard that hides the route answers the same", !p.findings.some((f) => f.check === 'unauthenticated-write') && on('unauthenticated-write', '/orders/:id')?.outcome === 'unclear' && /a guard that hides the route/.test(on('unauthenticated-write', '/orders/:id')?.reason ?? ''), JSON.stringify(p.probed));
  }
  {
    // What a stranger is told, beside what a signed-in person is told twice.
    const told = (v, status = 200, path = '/x') => ({ status, path, text: typeof v === 'string' ? v : JSON.stringify(v), json: typeof v === 'string' ? null : v });
    const at = (s) => `2026-01-02T03:04:${s}Z`;
    const u = (n) => `00000000-0000-4000-8000-00000000000${n}`;
    const rows = [
      ['a new id each time', { id: 41 }, { id: 42 }, { id: 43 }, true],
      ['a time in it', { ok: true, at: at('05') }, { ok: true, at: at('06') }, { ok: true, at: at('07') }, true],
      ['a new id and nobody as its maker', { id: u(1), createdBy: null }, { id: u(2), createdBy: 'ann' }, { id: u(3), createdBy: 'ann' }, true],
      ['a new row in a wrapper, its maker left out', { data: { id: 1, tags: [] } }, { data: { id: 2, tags: [], userId: 7 } }, { data: { id: 3, tags: [], userId: 7 } }, true],
      ['a time that did not move between the two', { id: 41, at: at('05') }, { id: 42, at: at('06') }, { id: 43, at: at('06') }, true],
      ['the same as a number', { id: 41, at: Date.now() - 9 }, { id: 42, at: Date.now() }, { id: 43, at: Date.now() }, true],
      ['nobody as its maker, and only a time that is new', { at: at('05'), createdBy: null }, { at: at('06'), createdBy: 'ann' }, { at: at('07'), createdBy: 'ann' }, false],
      ['a number that went up, in words', 'Saved as 41', 'Saved as 42', 'Saved as 43', true],
      ['the same words', { deleted: 0 }, { deleted: 0 }, { deleted: 0 }, true],
      ['nothing done', { ok: true, queued: false }, { ok: true, queued: true }, { ok: true, queued: true }, false],
      ['nothing done, beside a time', { ok: true, queued: false, at: at('05') }, { ok: true, queued: true, at: at('06') }, { ok: true, queued: true, at: at('07') }, false],
      ['nobody as its maker and nothing new', { ok: true, createdBy: null }, { ok: true, createdBy: 'ann' }, { ok: true, createdBy: 'ann' }, false],
      ['no id', { id: null }, { id: 42 }, { id: 43 }, false],
      ['an id of nothing', { id: 0 }, { id: 42 }, { id: 43 }, false],
      ['a word for an id', { id: 'none' }, { id: u(2) }, { id: u(3) }, false],
      ['another field', { id: 41, message: 'sign in to keep it' }, { id: 42 }, { id: 43 }, false],
      ['other words', 'Please sign in', 'Saved as 42', 'Saved as 43', false],
      ['a list, and none of it', { items: [] }, { items: [{ id: 1 }] }, { items: [{ id: 2 }] }, false],
    ];
    const wrong = rows.filter(([, s, a, b, want]) => alike(told(s), told(a), told(b)) !== want).map((r) => r[0]);
    ok('live: a stranger is answered as a signed-in person where only what changes for that person too is another', wrong.length === 0 && !alike(told({ id: 1 }, 201), told({ id: 2 }), told({ id: 3 })), wrong.join('; '));
    let deep = {}; for (let i = 0; i < 20000; i++) deep = { deep };
    ok('live: an answer nested past reason is not compared', alike({ ...told('a'), json: deep }, { ...told('b'), json: deep }, { ...told('c'), json: deep }) === false);
  }
  {
    // In a copy the code was read once already: what was seen there, joined to that, is what one run makes of both.
    const dir = join(UNIT, 'live-apart');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"fastify":"5.2.0"}}\n');
    writeFileSync(join(dir, 'server.js'), "import Fastify from 'fastify';\nimport { find } from './find.js';\nconst app = Fastify();\napp.get('/herons/:id', async (req, reply) => { try { return find(req.params.id); } catch (e) { return reply.code(500).send(e.stack); } });\napp.get('/', async (req, reply) => reply.type('text/html').send('<p>hi</p>'));\napp.listen({ port: 3000 });\n");
    writeFileSync(join(dir, 'find.js'), "export function find(id) { throw new Error(id); }\n");
    const app = createServer((q, r) => { const bad = q.url.startsWith('/herons/kerck'); r.writeHead(bad ? 500 : 200, { 'content-type': bad ? 'text/plain' : 'text/html', 'x-powered-by': 'Express' }); r.end(bad ? 'Error: no\n    at find (/srv/app/server.js:3:12)' : '<p>hi</p>'); });
    await new Promise((up) => app.listen(0, '127.0.0.1', up));
    const url = `http://127.0.0.1:${app.address().port}`;
    const whole = await scanLive(dir, url, { env: {}, measured: false });
    const apart = await scanLive(dir, url, { env: {}, measured: false, requestsOnly: true });
    // What a check says that it could not read is said where none runs as well.
    const big = join(UNIT, 'live-apart-big');
    mkdirSync(big, { recursive: true });
    writeFileSync(join(big, 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(big, 'server.js'), `const express = require('express');\nconst app = express();\napp.get('/herons', (req, res) => { res.json({ a: 1 }); });\napp.listen(3000);\n//${'x'.repeat(1_600_000)}\n`);
    const torn = join(UNIT, 'live-apart-torn');
    mkdirSync(torn, { recursive: true });
    writeFileSync(join(torn, 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(torn, 'server.js'), "const express = require('express');\nconst app = express();\napp.get('/herons', (req, res) => { res.json({ a: 1 }); });\nconst s = `never closed ${;\napp.listen(3000);\n");
    ok('a scan of one check says nothing of a large file that it did not have to follow', scanned(big, { only: ['nosniff'] }).status === 'complete');
    for (const [what, at] of [['too large to follow', big], ['that cannot be read', torn]]) {
      const [all, asked] = [await scanLive(at, url, { env: {} }), await scanLive(at, url, { env: {}, requestsOnly: true })];
      ok(`live: requests only: a route file ${what} makes the report partial, as a whole run does`, all.status === 'partial' && asked.status === 'partial' && /server\.js: /.test(asked.reason) && asked.reason === all.reason, `${all.reason}\n--\n${asked.reason}`);
    }
    await new Promise((down) => app.close(down));
    // Alike faults are one report, and each of its places is still written by itself, as it was before.
    const alike = join(UNIT, 'places');
    mkdirSync(alike, { recursive: true });
    writeFileSync(join(alike, 'package.json'), '{"name":"x","private":true,"dependencies":{"express":"4.21.0"}}\n');
    writeFileSync(join(alike, 'server.js'), `const express = require('express');\nconst app = express();\n${['a', 'b', 'c'].map((p) => `app.get('/${p}', async (req, res) => { try { res.json(await db.${p}()); } catch (err) { res.status(500).json({ error: err.message }); } });`).join('\n')}\napp.listen(3000);\n`);
    const [plain, placed] = [scanned(alike), scanned(alike, { places: true })];
    const { asRead, ...rest } = placed.kerckhoffs;
    ok('--places: each place of one report is written by itself, with none of its words', plain.findings.filter((f) => f.check === 'error-detail').length === 1 && asRead.places.filter((p) => p.check === 'error-detail').map((p) => p.where.locations[0].line).join() === '3,4,5' && !JSON.stringify(asRead).includes('err.message'), JSON.stringify(asRead).slice(0, 400));
    // What the scan itself makes of several checks' notes was read on this machine like the rest.
    const noted = join(UNIT, 'places-noted');
    mkdirSync(noted, { recursive: true });
    writeFileSync(join(noted, 'package.json'), '{"name":"x","private":true,"type":"module","dependencies":{"fastify":"5.2.0","herons-gate":"1.0.0"}}\n');
    writeFileSync(join(noted, 'server.js'), "import Fastify from 'fastify';\nimport { gate } from 'herons-gate';\nconst app = Fastify();\napp.post('/herons', { preHandler: gate }, async (req) => db.herons.insert(req.body));\napp.listen({ port: 3000 });\n");
    const full = scanned(noted, { places: true });
    const at = (f) => JSON.stringify([f.check, f.where.locations?.[0] ? `${f.where.locations[0].file}:${f.where.locations[0].line}` : null]);
    const listed = new Set(full.kerckhoffs.asRead.places.map(at));
    ok('--places: no finding of the report is without its place, those that the scan itself makes included', full.findings.some((f) => f.check === 'routes-not-judged') && full.findings.every((f) => listed.has(at(f))), full.findings.filter((f) => !listed.has(at(f))).map(at).join(' ') || full.findings.map(at).join(' '));
    ok('--places: the rest of the report is as it is without it', plain.kerckhoffs.asRead === undefined && JSON.stringify(placed.findings) === JSON.stringify(plain.findings) && Object.keys(rest).join() === Object.keys(plain.kerckhoffs).join());
    const own = scanned(dir, { measured: false }).findings;
    mergeLive(own, structuredClone(apart.findings), new Map(Object.entries(apart.kerckhoffs.live.answersAt).map(([at, lines]) => [at, new Set(lines)])));
    const told = (f) => f.map((x) => [x.check, x.severity, x.detection.join('+'), x.message, JSON.stringify(x.where)].join(' ')).sort().join('\n');
    ok('live: requests only: no check of the code runs, and the routes are still listed', apart.findings.length > 0 && apart.findings.every((f) => f.detection.join() === 'live') && apart.kerckhoffs.live.apart === true && Object.keys(apart.kerckhoffs.checks).length === 0 && apart.kerckhoffs.routes.length === whole.kerckhoffs.routes.length, JSON.stringify([apart.status, apart.reason, apart.kerckhoffs.checks]));
    ok('live: requests only: joined to the same code read elsewhere, it is the report of one whole run', told(own) === told(whole.findings) && whole.findings.some((f) => f.detection.join('+') === 'static+live'), `${told(own)}\n--\n${told(whole.findings)}`);
  }
  {
    // The pinned Public Suffix List: the file is the one vendor/publicsuffix/README.md names.
    const readme = readFileSync(join(dirname(PSL_FILE), 'README.md'), 'utf8');
    const hash = createHash('sha256').update(readFileSync(PSL_FILE)).digest('hex');
    ok('psl: the bundled list has the SHA-256 its README records', readme.includes(hash), hash);
    const cases = [['com', true, 'icann'], ['co.uk', true, 'icann'], ['vercel.app', true, 'private'], ['github.io', true, 'private'], ['example.com', false, null], ['foo.ck', true, 'icann'], ['www.ck', false, null], ['localhost', true, null], ['VERCEL.APP', true, 'private']];
    const bad = cases.filter(([d, p, sec]) => isPublicSuffix(d) !== p || pslSection(d) !== sec);
    ok("psl: exact, wildcard (*.ck) and exception (!www.ck) rules, both sections, the default rule, and case", bad.length === 0, bad.map((x) => x[0]).join(', '));
    const reach = [['*', 'none'], ['**', 'none'], ['app-*.example.com', 'none'], ['app.**.example.com', 'none'], ['*.vercel.app', 'public'], ['**.co.uk', 'public'], ['*.com', 'public'], ['*.example.com', 'domain'], ['*.my-proxy.com:8443', 'domain'], ['*.localhost', 'domain'], ['*.*', 'public'], ['**.*', 'public'], ['**.ck', 'public'], ['*.*.ck', 'public'], ['*.ck', 'domain']];
    const wrong = reach.filter(([e, k]) => wildcardReach(e).kind !== k);
    ok("csrf: allowedOrigins wildcards read as Next.js matches them (bare and malformed match nothing; a public suffix's hosts are anyone's)", wrong.length === 0, wrong.map(([e]) => `${e}: ${wildcardReach(e).kind}`).join(', '));
  }
  const missing = await c.signIn('b', { signIn: { method: 'POST', path: '/login', body: {} }, accounts: { b: { username: 'KERCKHOFFS_LIVE_B_USER', password: 'KERCKHOFFS_LIVE_B_PASS' } } }, {});
  ok('live: an account whose variables are not set is not signed in, and the reason names the variable', !missing.ok && /KERCKHOFFS_LIVE_B_USER is not set/.test(missing.why), missing.why);
  const before2 = hits;
  const other = await c.signIn('b', { signIn: { method: 'POST', path: '/login', body: { p: '{password}' } }, accounts: { b: { username: 'KERCKHOFFS_LIVE_B_USER', password: 'AWS_SECRET_ACCESS_KEY' } } }, { KERCKHOFFS_LIVE_B_USER: 'b', AWS_SECRET_ACCESS_KEY: 'x' });
  ok('live: a brief naming a variable outside KERCKHOFFS_LIVE_ is not read, and nothing is sent', !other.ok && /AWS_SECRET_ACCESS_KEY does not start with KERCKHOFFS_LIVE_/.test(other.why) && hits === before2, other.why);
  ok('live: the request log holds method, path, caller and status only', c.log.every((x) => Object.keys(x).sort().join() === 'as,method,path,status'));
  // localhost resolving off loopback: refused before anything is sent.
  const before = hits;
  const r = await scanLive(join(ROOT, 'fixtures', 'csrf', 'clean'), `http://localhost:${port}`, { resolver: fake(['192.0.2.10']) });
  ok('live: a target that resolves off loopback refuses the scan, and nothing is sent', r.status === 'refused' && hits === before, `${r.status}, ${hits - before} requests`);
  await new Promise((done) => server.close(done));

  // The shared timing rule, for auth-rate-limit (CONTRACT.md, Live).
  const h = limitHeaders({ 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '7', 'ratelimit-reset': '60', 'retry-after': '30' });
  ok('live: rate-limit headers are read in both spellings, with Retry-After as sent', JSON.stringify(h.counters) === '{"":{"remaining":7,"limit":10,"reset":60}}' && h.retryAfter === '30', JSON.stringify(h));
  const d7 = limitHeaders({ ratelimit: 'limit=100, remaining=42, reset=60', 'ratelimit-policy': '100;w=60' }).counters;
  const d8 = limitHeaders({ ratelimit: '"otp";r=9;t=60, "day";r=99;t=3600', 'ratelimit-policy': '"otp";q=10;w=60, "day";q=100;w=86400' }).counters;
  ok('live: the single RateLimit field is read in both forms, with RateLimit-Policy giving the limit', JSON.stringify(d7) === '{"":{"remaining":42,"limit":100,"reset":60}}' && JSON.stringify(d8) === '{"otp":{"remaining":9,"limit":10,"reset":60},"day":{"remaining":99,"limit":100,"reset":3600}}', `${JSON.stringify(d7)} ${JSON.stringify(d8)}`);
  ok('live: a count falls when any policy\'s remaining drops, and only then', fallen(d8, limitHeaders({ ratelimit: '"otp";r=9;t=60, "day";r=98;t=3600' }).counters)?.policy === 'day' && fallen(d8, d8) === null && fallen(null, d8) === null);
  const odd = limitHeaders({ ratelimit: '"__proto__";r=1;t=1, "constructor";r=2;t=2, "a b";r=3', 'ratelimit-policy': '"__proto__";q=5' });
  ok('live: a policy name the target sends never reaches a prototype, and names outside letters, digits, _ - . are not read', Object.keys(odd.counters).sort().join() === '__proto__,constructor' && odd.counters.constructor?.remaining === 2 && odd.counters.__proto__?.limit === 5 && ({}).remaining === undefined && ({}).reset === undefined && Object.getPrototypeOf(odd.counters) === null, JSON.stringify(odd.counters));
  ok('live: a rate-limit header that is not a whole number is not read', JSON.stringify(limitHeaders({ 'ratelimit-remaining': 'many' }).counters) === '{}' && limitHeaders({}).retryAfter === null);
  const burst = (last) => [...Array(15).fill(1), ...last];
  ok('live: a round is not slowed when the median of its last five is within 1.5 times its first plus 50 ms', !roundTiming(100, burst([100, 200, 200, 200, 900])).slowed && roundTiming(100, burst([100, 201, 201, 201, 900])).slowed, `${roundTiming(100, burst([100, 200, 200, 200, 900])).median}`);
  const capped = [0, 1, 2, 3, 4].map((i) => ({ first: i ? 300 : 2, burst: Array(20).fill(300) }));
  const ctl = controlledTiming(capped, [5, 5, 5, 5, 5], 5);
  ok('live: with a control, each round is judged against the probe\'s very first attempt, all less the control: a capped delay slows every round', ctl.baseline === 0 && ctl.rounds.every((x) => x.slowed && x.net === 295), JSON.stringify(ctl));
  ok('live: a control that slows against its own first time is not used', controlledTiming(capped, [5, 5, 300, 5, 5], 5) === null && controlledTiming(capped, [300, 300, 300, 300, 300], 5) === null);
  const round = (slowed) => ({ first: 1, median: slowed ? 300 : 1, slowed });
  ok('live: five rounds, none slowed, is no limit; all slowed is a delay; a mix is unreliable; fewer than five is not judged',
    delayVerdict([0, 0, 0, 0, 0].map(() => round(false))) === 'none' && delayVerdict([1, 1, 1, 1, 1].map(() => round(true))) === 'delay'
    && delayVerdict([1, 0, 1, 0, 1].map((x) => round(!!x))) === 'mixed' && delayVerdict([round(false)]) === null);

  // The probe end to end: a server answering by route (respond(url, name,
  // n for this name, total for this route, request headers) gives status,
  // headers and a wait), and a project declaring its routes. Requests in
  // flight are counted: bursts are one at a time.
  let most = 0;
  const probeLimits = async (name, posts, gets, respond, only = ['auth-rate-limit'], rateBudget = RATE_BUDGET) => {
    const seen = new Map();
    let inFlight = 0;
    const server = createServer((req, res) => {
      inFlight++;
      most = Math.max(most, inFlight);
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', async () => {
        let who = '';
        try { who = JSON.parse(raw).username ?? ''; } catch { /* not JSON */ }
        const key = `${req.url} ${who}`;
        const n = (seen.get(key) ?? 0) + 1;
        seen.set(key, n);
        const total = [...seen].filter(([k]) => k.startsWith(`${req.url} `)).reduce((a, [, v]) => a + v, 0);
        const { status = 401, headers = {}, wait = 0 } = req.url.includes('kerckhoffs-no-such-path') ? { status: 404 } : respond(req.url, who, n, total, req.headers) ?? {};
        await new Promise((done) => setTimeout(done, wait));
        inFlight--;
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end('{"error":"wrong"}');
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const dir = join(UNIT, name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true}\n');
    writeFileSync(join(dir, 'server.js'), [...posts.map((x) => `app.post('${x}', async (req, res) => res.json(401, {}));`), ...gets.map((x) => `app.get('${x}', async (req, res) => res.json(200, { ok: true }));`)].join('\n') + '\n');
    const beside = createServer((...both) => server.emit('request', ...both));
    await new Promise((r, no) => beside.once('error', no).listen(server.address().port, '::1', r));
    const p = await probe(dir, { ...BESIDE, target: parseTarget(`http://127.0.0.1:${server.address().port}`).target, only, rateBudget });
    await new Promise((done) => beside.close(done));
    await new Promise((done) => server.close(done));
    const on = (path, check = 'auth-rate-limit') => p.findings.filter((f) => f.check === check && f.where.endpoints?.[0]?.route === path);
    const one = (path, severity, re, check) => on(path, check).length === 1 && on(path, check)[0].severity === severity && re.test(on(path, check)[0].message);
    return { p, seen, on, one, msg: (path, check) => on(path, check)[0]?.message ?? p.notes.join(' | ') };
  };
  const ramp = (n, step, cap) => Math.min(Math.max(0, n - 3) * step, cap);
  {
    // No route to use as a control: each round against its own first.
    const { p, seen, on, one, msg } = await probeLimits('live-limits', ['/api/login/none', '/api/otp/delay', '/api/verify/mixed', '/api/token/counted', '/api/session/retry'], [], (url, who, n, total) => {
      if (url === '/api/otp/delay') return { wait: ramp(n, 10, 200) };
      if (url === '/api/verify/mixed' && /-[135]$/.test(who)) return { wait: ramp(n, 10, 200) };
      if (url === '/api/token/counted') return { headers: { 'ratelimit-limit': '1000', 'ratelimit-remaining': String(1000 - total) } };
      if (url === '/api/session/retry' && total > 3) return { headers: { 'retry-after': '30' } };
      return {};
    });
    ok('live: no 429, no header and no round slowed: a finding, with every round as evidence', one('/api/login/none', 'error', /nothing limits guessing/) && on('/api/login/none')[0].kerckhoffs.live.timing.rounds.length === 5 && on('/api/login/none')[0].kerckhoffs.live.timing.control === null, msg('/api/login/none'));
    ok('live: every round slowed: limited by a delay, info, which says parallel clients are not stopped', one('/api/otp/delay', 'info', /limited by a delay\. A delay slows a single client, but does not stop parallel ones\./), msg('/api/otp/delay'));
    ok('live: some rounds slowed and some not: "Timing unreliable", info', one('/api/verify/mixed', 'info', /^Timing unreliable: .* 3 of 5 rounds slowed/), msg('/api/verify/mixed'));
    ok('live: a falling RateLimit-Remaining is a limit, judged by count: no finding, a note, and no timing', !on('/api/token/counted').length && p.notes.some((n) => /\/api\/token\/counted is limited: RateLimit-Remaining fell from 999 to 998/.test(n)) && seen.get('/api/token/counted kerckhoffs-probe-1') === 2, msg('/api/token/counted'));
    ok('live: a Retry-After on a 4xx answer is a limit, judged by count: no finding', !on('/api/session/retry').length && !seen.has('/api/session/retry kerckhoffs-probe-2'));
    ok('live: without a route to use as a control, the note says so and each round is compared with its own first', p.notes.some((n) => /\/api\/login\/none: the app has no route to use as a control .* so each round is compared with its own first attempt, as before/.test(n)), p.notes.join(' | '));
    const probedAs = (route, check = 'auth-rate-limit') => p.probed.find((x) => x.check === check && x.method === 'POST' && x.route === route);
    ok('live: probed lists each sign-in route the check ran on, seen where it found something and not-seen where it was limited', probedAs('/api/login/none')?.outcome === 'seen' && probedAs('/api/otp/delay')?.outcome === 'seen' && probedAs('/api/token/counted')?.outcome === 'not-seen' && probedAs('/api/session/retry')?.outcome === 'not-seen', JSON.stringify(p.probed));
    ok('live: probed says a route with unreliable timing was not judged, and why', probedAs('/api/verify/mixed')?.outcome === 'unclear' && /timing was unreliable/.test(probedAs('/api/verify/mixed')?.reason ?? ''), JSON.stringify(probedAs('/api/verify/mixed')));
    ok('live: probed names only routes in the route table: one the code no longer has is not there', !p.probed.some((x) => x.route === '/api/login/gone') && p.probed.every((x) => ['seen', 'not-seen', 'skipped', 'unclear'].includes(x.outcome)), JSON.stringify(p.probed));
  }
  {
    // A control route, GET /api/health, and the header forms.
    const spoofSeen = new Map();
    const { p, on, one, msg } = await probeLimits('live-limits-control', ['/api/session/capped', '/api/login/redirect-retry', '/api/token/draft7', '/api/otp/draft8', '/api/register/spoof', '/api/login/error-retry'], ['/api/health'], (url, who, n, total, headers) => {
      if (url === '/api/health') return { status: 200 };
      if (url === '/api/session/capped') return { wait: ramp(total, 10, 100) };
      if (url === '/api/login/redirect-retry') return { status: 200, headers: { 'retry-after': '30' } };
      if (url === '/api/login/error-retry') return { status: 500, headers: { 'retry-after': '30' } };
      if (url === '/api/token/draft7') return { headers: { ratelimit: `limit=100, remaining=${100 - total}, reset=60`, 'ratelimit-policy': '100;w=60' } };
      if (url === '/api/otp/draft8') return { headers: { ratelimit: `"otp";r=${100 - total};t=60`, 'ratelimit-policy': '"otp";q=100;w=60' } };
      if (url === '/api/register/spoof') { const k = headers['x-forwarded-for'] ?? 'socket'; spoofSeen.set(k, (spoofSeen.get(k) ?? 0) + 1); return { headers: { 'ratelimit-limit': '100', 'ratelimit-remaining': String(100 - spoofSeen.get(k)) } }; }
      return {};
    }, ['auth-rate-limit', 'limiter-spoofable-key']);
    const t = on('/api/session/capped')[0]?.kerckhoffs.live.timing;
    ok('live: a delay per address, capped, against the first attempt less a control: limited by a delay, not a mix', one('/api/session/capped', 'info', /limited by a delay\..*/) && t?.control === '/api/health' && t.rounds.every((x) => x.slowed && x.control !== undefined), msg('/api/session/capped'));
    ok('live: a Retry-After on a 2xx answer is not a limit, and a note says so', one('/api/login/redirect-retry', 'error', /nothing limits guessing/) && p.notes.some((n) => /\/api\/login\/redirect-retry sent Retry-After on a 200 answer; it is read as a limit only on a 4xx answer, never a 5xx/.test(n)), msg('/api/login/redirect-retry'));
    ok('live: a 5xx with Retry-After is an error, not a limit: judged by timing, a finding, and a note says so', one('/api/login/error-retry', 'error', /nothing limits guessing/) && p.notes.some((n) => /\/api\/login\/error-retry sent Retry-After on a 500 answer; it is read as a limit only on a 4xx answer, never a 5xx/.test(n)) && p.probed.find((x) => x.check === 'auth-rate-limit' && x.route === '/api/login/error-retry')?.outcome === 'seen', msg('/api/login/error-retry'));
    ok('live: the single RateLimit field, limit=, remaining=, reset=, falling: a limit, no finding', !on('/api/token/draft7').length && p.notes.some((n) => /\/api\/token\/draft7 is limited: RateLimit-Remaining fell from 99 to 98, limit 100, reset 60/.test(n)), p.notes.join(' | '));
    ok('live: the single RateLimit field as named items, with RateLimit-Policy: a limit, no finding', !on('/api/otp/draft8').length && p.notes.some((n) => /\/api\/otp\/draft8 is limited: RateLimit-Remaining \(policy otp\) fell from 99 to 98, limit 100, reset 60/.test(n)), p.notes.join(' | '));
    ok('live: a limit shown only in headers that gives a spoofed X-Forwarded-For a fresh count: limiter-spoofable-key', one('/api/register/spoof', 'error', /gets a fresh count \(99 remaining\), and one without it goes on falling \(97\)/, 'limiter-spoofable-key'), msg('/api/register/spoof', 'limiter-spoofable-key'));
    ok('live: a limit shown only in headers, keyed on the socket: no limiter-spoofable-key', !on('/api/token/draft7', 'limiter-spoofable-key').length && !on('/api/otp/draft8', 'limiter-spoofable-key').length);
  }
  {
    // The same trick asked from another address, in a copy only. ::1 stands for it here, so that nothing listens on the network.
    const POSTS = ['/api/login/near', '/api/login/far', '/api/login/near-refused', '/api/login/far-refused'];
    const dir = join(UNIT, 'live-limits-beside');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true}\n');
    writeFileSync(join(dir, 'server.js'), `${POSTS.map((x) => `app.post('${x}', async (req, res) => res.json(401, {}));`).join('\n')}\n`);
    const ask = async ({ both, used = 0, more = '', files = {}, copy = true, first = 0, common = Infinity, off = () => false, isPrivate, cuts = () => false, takes = (list) => list[0], interfaces = () => ({ lo: [{ address: '::1', family: 'IPv6', internal: false }] }) }) => {
      for (const f of ['deploy', 'Dockerfile']) rmSync(join(dir, f), { recursive: true, force: true });
      for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
      writeFileSync(join(dir, 'server.js'), `${more}${POSTS.map((x) => `app.post('${x}', async (req, res) => res.json(401, {}));`).join('\n')}\n`);
      const counts = new Map();
      const all = new Map();
      const from = [];
      const answer = (req, res) => {
        const at = req.socket.remoteAddress.replace('::ffff:', '');
        const said = req.headers['x-forwarded-for'];
        if (cuts(said)) { req.socket.destroy(); return; }
        const who = said && (req.url.includes('far') || at === '127.0.0.1') ? takes(said.split(', ')) : at;
        const n = (counts.get(`${req.url} ${who}`) ?? (at === '::1' ? first : said ? 0 : used)) + 1;
        counts.set(`${req.url} ${who}`, n);
        from.push({ at, url: req.url, said });
        all.set(req.url, (all.get(req.url) ?? 0) + 1);
        const most = req.url.endsWith('refused') ? 5 : 100;
        req.resume();
        res.writeHead(req.url.includes('no-such') ? 404 : n > most || all.get(req.url) > common ? 429 : off(said) ? 503 : 401, { 'content-type': 'application/json', ...(most === 100 ? { 'ratelimit-limit': '100', 'ratelimit-remaining': String(Math.max(0, 100 - n)) } : {}) });
        res.end('{"error":"wrong"}');
      };
      const one = createServer(answer);
      await new Promise((r) => one.listen(0, '127.0.0.1', r));
      const { port } = one.address();
      const two = createServer(answer);
      if (both) await new Promise((r, no) => two.once('error', no).listen(port, '::1', r));
      const p = await probe(dir, { target: parseTarget(`http://127.0.0.1:${port}`).target, only: ['auth-rate-limit', 'limiter-spoofable-key'], copy, interfaces, ...(isPrivate ? { isPrivate } : {}), env: {} });
      one.close();
      if (both) two.close();
      const f = (path) => p.findings.find((x) => x.check === 'limiter-spoofable-key' && x.where.endpoints[0].route === path);
      return { from, notes: p.notes.filter((x) => / was asked \d+ times? from /.test(x)), said: POSTS.map((path) => `${f(path)?.severity} ${f(path)?.kerckhoffs.live.beside ?? 'seen'} ${p.probed.find((x) => x.check === 'limiter-spoofable-key' && x.route === path)?.outcome}`), f };
    };
    const open = await ask({ both: true });
    ok('live, in a copy: a header believed only from the app\'s own machine weighs little and is not seen; one believed from elsewhere is', open.said.join() === 'info own not-seen,error seen seen,info own not-seen,error seen seen', open.said.join());
    ok('live, in a copy: each says in its words which it was', /only for a request from the app's own machine/.test(open.f('/api/login/near')?.message) && /any caller writes\. Asked from another address, it did the same\./.test(open.f('/api/login/far')?.message), open.f('/api/login/far')?.message);
    const beside = open.from.filter((x) => x.at === '::1');
    const asked = POSTS.map((u) => beside.filter((x) => x.url === u).length).join();
    ok('live, in a copy: no more than seven requests where the count is told, and as many again where it is not', asked === '3,7,7,14', asked);
    ok('live, in a copy: a note says how often each was asked from there, and names no check', open.notes.length === 4 && /\/api\/login\/near was asked 3 times from ::1,/.test(open.notes[0]) && !open.notes.some((x) => x.includes('limiter-')), open.notes.join(' | '));
    const control = open.from.filter((x) => x.url === '/api/login/near-refused').at(-1);
    ok('live, in a copy: before a refusal from there is laid to the caller, the trick is tried once more where it works', control.at === '127.0.0.1' && control.said && open.from.filter((x) => x.said === control.said).length === 1, JSON.stringify(control));
    ok('live, in a copy: every address made up for it is one kept for documents, and none leads a request twice', open.from.every((x) => !x.said || x.said.split(', ').every((a) => /^(?:192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/.test(a))) && (() => { const led = beside.filter((x) => x.said).map((x) => x.said.split(', ')[0]); return new Set(led).size === led.length; })());
    // From the own machine: a path the app does not have, the route, five let through, a refusal, and two to see the trick. What is
    // left of a limit for all callers together is then used up from the other address.
    const shared = await ask({ both: true, common: 13 });
    ok('live, in a copy: a refusal that a limit for all callers gives says nothing of the header', shared.said.slice(2).every((x) => x === 'info unknown unclear') && /something other than the caller's address/.test(shared.f('/api/login/far-refused').message), `${shared.said.join()} ${shared.f('/api/login/far-refused')?.message}`);
    // As an app that trusts so many proxies takes it: counted from the end, and the first where there are fewer.
    for (const hops of [1, 2, 3]) {
      const proxied = await ask({ both: true, takes: (list) => list.at(-hops) ?? list[0] });
      ok(`live, in a copy: an address counted from the end, past ${hops} of the app's own proxies, is not called open to any caller`, proxied.said.join() === 'info own not-seen,info unknown unclear,info own not-seen,info unknown unclear' && /counted from the end of the list/.test(proxied.f('/api/login/far').message), `${proxied.said.join()} ${proxied.f('/api/login/far').message}`);
    }
    const cut = await ask({ both: true, cuts: (said) => said?.includes(',') });
    ok('live, in a copy: a connection that breaks while it is asked again loses no finding, and is never a route where nothing was seen', cut.said.join() === 'info own not-seen,info unknown unclear,info own not-seen,info unknown unclear' && /it could not be asked from there/.test(cut.f('/api/login/far')?.message), `${cut.said.join()} ${cut.f('/api/login/far')?.message}`);
    // Used up by all callers together only while the header with several addresses is asked.
    const late = await ask({ both: true, common: 18 });
    ok('live, in a copy: a limit for all callers that runs out then is not laid to where the address is counted from', late.said[3] === 'info unknown unclear' && /something other than the caller's address/.test(late.f('/api/login/far-refused').message), `${late.said.join()} ${late.f('/api/login/far-refused')?.message}`);
    const whole = await ask({ both: true, takes: (list) => list.join() });
    ok('live, in a copy: a limiter that counts by the whole header is open to any caller, whatever a proxy adds', whole.said.join() === 'info own not-seen,error seen seen,info own not-seen,error seen seen', whole.said.join());
    const inside = await ask({ both: true, isPrivate: () => true });
    ok('live, in a copy: what works from a private address is not seen, since an app may believe those alone', inside.said.join() === 'info own not-seen,info unknown unclear,info own not-seen,info unknown unclear' && /a private one/.test(inside.f('/api/login/far').message), inside.said.join());
    const nets = (...all) => () => ({ x: all.map((address) => ({ address, family: address.includes(':') ? 'IPv6' : 'IPv4', internal: address === '127.0.0.1' })) });
    ok('live: of this machine\'s own addresses one that is not private comes first, and loopback never', besideLoopback(nets('127.0.0.1', '192.168.5.15', '198.51.100.7')) === '198.51.100.7' && besideLoopback(nets('127.0.0.1', 'fe80::1', '192.168.5.15')) === '192.168.5.15' && besideLoopback(nets('127.0.0.1', 'fe80::1')) === null);
    ok('live: private addresses are told from the others', ['10.1.2.3', '172.16.0.1', '172.31.9.9', '192.168.64.5', '169.254.1.1', '100.64.0.1', 'fd00::1', 'fe80::1'].every(privateAddress) && !['172.32.0.1', '100.128.0.1', '11.0.0.1', '198.51.100.7', '2001:db8::1'].some(privateAddress));
    // An app that listens only on its own machine is asked there again, as a proxy beside it would pass the header on.
    const nginx = (value) => ({ 'deploy/nginx.conf': `server {\n  location / {\n    proxy_pass http://127.0.0.1:3000;\n    proxy_set_header X-Forwarded-For ${value};\n  }\n}\n` });
    const ADDS = nginx('$proxy_add_x_forwarded_for');
    const shut = await ask({ both: false, files: ADDS });
    ok('live, in a copy: an app on its own machine alone that takes the first address, behind a proxy of the project that adds to the header, is open to any caller', shut.said.every((x) => x === 'error seen seen') && /listens only on its own machine, so it was asked again as a proxy there would pass it on.*The proxy of this project adds to the header: deploy\/nginx\.conf:4\./.test(shut.f('/api/login/far').message), `${shut.said.join()} ${shut.f('/api/login/far')?.message}`);
    ok('live, in a copy: what it is asked as a proxy would pass it on comes from the machine itself, and no more often than the limit took', shut.from.every((x) => x.at === '127.0.0.1') && shut.from.filter((x) => x.url === '/api/login/far' && x.said?.includes(',')).length === 3 && shut.from.filter((x) => x.url === '/api/login/far-refused' && x.said?.includes(',')).length === 6, String(shut.from.filter((x) => x.url === '/api/login/far-refused' && x.said?.includes(',')).length));
    for (const [name, files, re] of [
      ['behind a proxy that writes the header anew', nginx('$remote_addr'), /writes the header anew, as the one at deploy\/nginx\.conf:4 does\./],
      ['behind one of each', { ...ADDS, 'deploy/other.conf': nginx('$remote_addr')['deploy/nginx.conf'] }, /writes the header anew, as the one at deploy\/other\.conf:4 does\./],
      ['behind one that adds, with a Caddyfile beside it that says nothing of the header', { ...ADDS, 'deploy/Caddyfile': 'shop.example.com {\n  reverse_proxy 127.0.0.1:3000\n}\n' }, /writes the header anew, as the one at deploy\/Caddyfile:2 does\./],
      ['behind one that adds, with another beside it that was not read for this', { ...ADDS, 'deploy/compose.yml': 'services:\n  edge:\n    image: traefik:v3\n' }, /only behind a proxy that writes the header anew\. One that adds/],
      ['with no proxy in the project', {}, /only behind a proxy that writes the header anew\. One that adds/],
      ['where the line that adds is a remark', { 'deploy/nginx.conf': '# proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n' }, /only behind a proxy that writes the header anew\. One that adds/],
    ]) { const got = await ask({ both: false, files }); ok(`live, in a copy: one that takes the first address, ${name}, is left to a person`, got.said.every((x) => x === 'info unknown unclear') && re.test(got.f('/api/login/far').message), `${got.said.join()} ${got.f('/api/login/far')?.message}`); }
    // Four attempts from this machine were counted before, as when test accounts signed in.
    const atLast = (list) => list.at(-1);
    const before = await ask({ both: false, used: 4, takes: atLast, files: ADDS });
    ok('live, in a copy: attempts that were counted before the first one make no app open that is not', before.said.slice(2).every((x) => x === 'info last not-seen'), before.said.join());
    const lastOne = await ask({ both: false, takes: atLast });
    ok('live, in a copy: one that takes the last address is right behind a proxy: a note, and not seen', lastOne.said.every((x) => x === 'info last not-seen') && /as the code sets it\..*That is right behind a proxy that adds the address it was asked from\./.test(lastOne.f('/api/login/far').message) && !lastOne.f('/api/login/far').kerckhoffs.byHand, `${lastOne.said.join()} ${lastOne.f('/api/login/far')?.message}`);
    // As proxy-addr takes it: the last address that it does not trust.
    const notOf = (trusts) => (list) => list.findLast((a) => !trusts.test(a)) ?? list[0];
    const OPEN = { Dockerfile: 'FROM node:24\nENV HOST=0.0.0.0\n' };
    for (const [name, takes, want, re] of [
      ['takes the last address', atLast, 'info unknown unclear', /sets another address to listen on at Dockerfile:2, where a caller may reach it past that/],
      ['trusts private addresses too', notOf(/^(?:127|10)\./), 'info unknown unclear', /sets another address to listen on at Dockerfile:2/],
      ['trusts its own machine alone', notOf(/^127\./), 'info last not-seen', /it believes only a proxy that runs there/],
    ]) { const got = await ask({ both: false, takes, files: OPEN }); ok(`live, in a copy: an app that the project has listen elsewhere too, and that ${name}: ${want.split(' ')[1] === 'last' ? 'a note' : 'left to a person'}`, got.said.every((x) => x === want) && re.test(got.f('/api/login/far').message), `${got.said.join()} ${got.f('/api/login/far')?.message}`); }
    // A route that is switched off answers 503, and its limiter counts all the same.
    const ofOwn = notOf(/^127\./);
    const offNear = await ask({ both: false, takes: ofOwn, off: () => true });
    ok('live, in a copy: where a count is told it is gone by, whatever the status; elsewhere the status is named', offNear.said.join() === 'info last not-seen,info last not-seen,info unknown unclear,info unknown unclear' && /it believes only a proxy that runs there/.test(offNear.f('/api/login/far').message) && /whether it works for any caller is not known: it answered 503 there/.test(offNear.f('/api/login/far-refused').message), `${offNear.said.join()} ${offNear.f('/api/login/far')?.message} ${offNear.f('/api/login/far-refused')?.message}`);
    const offFar = await ask({ both: true, off: () => true });
    ok('live, in a copy: the same from another address', offFar.said.join() === 'info own not-seen,error seen seen,info unknown unclear,info unknown unclear' && /it answered 503 there/.test(offFar.f('/api/login/far-refused').message), `${offFar.said.join()} ${offFar.f('/api/login/far')?.message}`);
    const offListed = await ask({ both: true, off: (said) => said?.includes(',') });
    ok('live, in a copy: a 503 to a header with several addresses is named as that', offListed.said.join() === 'info own not-seen,error seen seen,info own not-seen,info unknown unclear' && /it answered 503 there/.test(offListed.f('/api/login/far-refused').message), `${offListed.said.join()} ${offListed.f('/api/login/far-refused')?.message}`);
    for (const hops of [2, 3]) {
      const further = await ask({ both: false, takes: (list) => list.at(-hops) ?? list[0] });
      ok(`live, in a copy: one that takes address ${hops} from the end is left to a person, since behind one proxy a caller writes that one`, further.said.every((x) => x === 'info unknown unclear') && /^Check by hand: .*and not the last one\. That is right only behind as many proxies/.test(further.f('/api/login/far').message), `${further.said.join()} ${further.f('/api/login/far')?.message}`);
    }
    const told = await ask({ both: false, more: "const host = process.env.HOSTNAME;\n" });
    ok('live, in a copy: an app that may listen there only because the copy tells it to is left to a person, and not asked again', told.said.every((x) => x === 'info unknown unclear') && /may do so only because the copy tells it to/.test(told.f('/api/login/far').message) && !told.from.some((x) => x.said?.includes(',')), `${told.said.join()} ${told.f('/api/login/far')?.message}`);
    const full = await ask({ both: false, common: 18 });
    ok('live, in a copy: a limit for all callers that runs out as the app is asked there again is not laid to the header', full.said.slice(2).every((x) => x === 'info unknown unclear') && /something other than the caller's address/.test(full.f('/api/login/far-refused').message), `${full.said.join()} ${full.f('/api/login/far-refused')?.message}`);
    ok('live, in a copy: what can\'t be told is to be checked by hand, with the reason', /^Check by hand: .*This is not counted as a problem: whether it works for any caller is not known: /.test(told.f('/api/login/far').message) && !!told.f('/api/login/far').kerckhoffs.byHand, told.f('/api/login/far').message);
    const used = await ask({ both: true, first: 5 });
    ok('live, in a copy: a limit used up before the first attempt from there tells nothing, and is not asked on', used.said.slice(2).every((x) => x === 'info unknown unclear') && used.from.filter((x) => x.at === '::1' && x.url.endsWith('refused')).length === 2, used.said.join());
    const none = await ask({ both: true, interfaces: () => ({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] }) });
    ok('live, in a copy: with no other address nothing is asked from one', none.said.every((x) => x === 'info unknown unclear') && none.from.every((x) => x.at === '127.0.0.1') && !none.notes.length, none.said.join());
    const mine = await ask({ both: true, copy: false });
    ok('live: outside a copy no sign-in is tried, from this address or another', !mine.from.some((x) => POSTS.includes(x.url)) && mine.said.every((x) => x === 'undefined seen skipped'), mine.said.join());
  }
  {
    // A control that answers 503 with Retry-After is an error, not a refusal: it is still used.
    const { p, one, on, msg } = await probeLimits('live-limits-control-5xx', ['/api/login/none'], ['/api/health'], (url) => (url === '/api/health' ? { status: 503, headers: { 'retry-after': '30' } } : {}));
    ok('live: a control route answering 503 with Retry-After is not read as refused', one('/api/login/none', 'error', /nothing limits guessing/) && on('/api/login/none')[0].kerckhoffs.live.timing.control === '/api/health' && !p.notes.some((n) => /was refused/.test(n)), msg('/api/login/none'));
  }
  {
    const ROUTES = ['/api/login/gone', '/api/login/moved', '/api/login/later', '/api/login/real'];
    const { p, seen, on, one, msg } = await probeLimits('live-limits-unanswered', ROUTES, [], (url, who, n, total) => ({ status: url === '/api/login/gone' ? 404 : url === '/api/login/moved' ? 302 : url === '/api/login/later' && total > 30 ? 404 : 401 }), ['auth-rate-limit', 'limiter-spoofable-key']);
    const at = (route, check = 'auth-rate-limit') => p.probed.find((x) => x.check === check && x.route === route);
    ok('live: a sign-in route that answers 404, or sends the caller elsewhere without a limit in sight, shows nothing of its limit', [['gone', 1], ['moved', 21]].every(([x, n]) => !on(`/api/login/${x}`).length && at(`/api/login/${x}`)?.outcome === 'unclear' && at(`/api/login/${x}`, 'limiter-spoofable-key')?.outcome === 'unclear' && seen.get(`/api/login/${x} kerckhoffs-probe-1`) === n) && /answered 404/.test(at('/api/login/gone').reason) && /answered 302/.test(at('/api/login/moved').reason), JSON.stringify(p.probed));
    ok('live: nor does one that answers 404 after some attempts, which may be how it turns them away', !on('/api/login/later').length && at('/api/login/later')?.outcome === 'unclear' && /after 30 attempts/.test(at('/api/login/later').reason) && at('/api/login/later', 'limiter-spoofable-key')?.outcome === 'unclear', JSON.stringify(at('/api/login/later')));
    ok('live: one that refuses every attempt with 401 is still found to have no limit', one('/api/login/real', 'error', /nothing limits guessing/), msg('/api/login/real'));
  }
  {
    const dir = join(UNIT, 'live-elsewhere');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true}\n');
    writeFileSync(join(dir, 'server.js'), "const requireUser = (req, res, next) => (req.session.userId ? next() : res.status(401).json({}));\napp.delete('/orders/:id', requireUser, async (req, res) => { await db.query('delete from orders where id = $1 and user_id = $2', [req.params.id, req.session.userId]); res.json({ ok: true }); });\n");
    const LIVE = { signIn: { method: 'POST', path: '/login', body: { u: '{username}', p: '{password}' } }, accounts: { a: { username: 'KERCKHOFFS_LIVE_A_U', password: 'KERCKHOFFS_LIVE_A_P' }, b: { username: 'KERCKHOFFS_LIVE_B_U', password: 'KERCKHOFFS_LIVE_B_P' } } };

    const env = { KERCKHOFFS_LIVE_A_U: 'a', KERCKHOFFS_LIVE_A_P: 'x', KERCKHOFFS_LIVE_B_U: 'b', KERCKHOFFS_LIVE_B_P: 'x' };
    const visit = async (cookies) => {
      const came = [];
      const server = createServer((req, res) => {
        if (req.headers['sec-fetch-site']) came.push(req.headers.cookie ?? '');
        const json = (status, body, more = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...more }); res.end(JSON.stringify(body)); };
        if (req.url === '/login') return json(200, { ok: true }, { 'set-cookie': cookies });
        if (req.url.includes('no-such-path')) return json(404, {});
        return json(...(/sid=/.test(req.headers.cookie ?? '') ? [200, { ok: true }] : [401, {}]));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const p = await probe(dir, { ...COPY, target: parseTarget(`http://127.0.0.1:${server.address().port}`).target, only: ['csrf'], env, live: LIVE });
      await new Promise((done) => server.close(done));
      return { came, found: p.findings.length, at: p.probed.find((x) => x.check === 'csrf') };
    };
    const [none, bare, lax, mixed] = [await visit(['sid=1; SameSite=None; Secure']), await visit(['sid=1']), await visit(['sid=1; SameSite=Lax', 'seen=1; SameSite=strict']), await visit(['sid=1; SameSite=Lax', 'theme=dark'])];
    ok('live: a route another site can reach with the cookie is found, with SameSite=None and with none', none.found === 1 && bare.found === 1, JSON.stringify([none, bare]));
    ok('live: a cookie a browser keeps back is not sent for it, and the route is said to be skipped and why', lax.found === 0 && !lax.came.length && lax.at?.outcome === 'skipped' && /SameSite Lax or Strict/.test(lax.at.reason), JSON.stringify(lax));
    ok('live: of several cookies only those a browser would add are sent', mixed.found === 0 && mixed.came.length > 0 && mixed.came.every((c) => c === 'theme=dark') && mixed.at?.outcome === 'not-seen', JSON.stringify(mixed));
  }
  {
    const dir = join(UNIT, 'live-moved-page');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true}\n');
    writeFileSync(join(dir, 'server.js'), "app.get('/', (req, res) => res.redirect('/en'));\napp.get('/about', (req, res) => res.send('<p>about</p>'));\n");
    const came = [];
    const moved = (page) => createServer((req, res) => { came.push(req.url); res.writeHead(req.url === '/' ? 301 : page, { 'content-type': 'text/html', 'x-powered-by': 'Express', ...(req.url === '/' ? { location: '/en' } : {}) }); res.end('<!doctype html><html><p>Moved</p></html>'); });
    const look = async (page) => {
      const server = moved(page);
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const p = await probe(dir, { target: parseTarget(`http://127.0.0.1:${server.address().port}`).target, only: ['csp-missing', 'nosniff', 'referrer-policy', 'stack-headers'] });
      await new Promise((done) => server.close(done));
      return { on: (check) => p.findings.filter((f) => f.check === check).flatMap((f) => f.where.endpoints.map((e) => e.route)), at: (check) => p.probed.find((x) => x.check === check && x.route === '/') };
    };
    const { on, at } = await look(200);
    const PAGE = ['csp-missing', 'nosniff', 'referrer-policy'];
    ok('live: a redirect is no page: what it lacks is not held against the app, and the page beside it is still read', PAGE.every((c) => on(c).join() === '/about'), PAGE.map((c) => `${c}: ${on(c)}`).join('; '));
    ok('live: of a redirect the run says that no page was read', PAGE.every((c) => at(c)?.outcome === 'unclear' && /answered 301/.test(at(c).reason)) && !came.includes('/en'), JSON.stringify(PAGE.map(at)));
    ok('live: a header that names the server is seen on a redirect too', on('stack-headers').includes('/'));
  }
  {
    // The same capped delay with no control: the old comparison, a mix.
    const { p, one, msg } = await probeLimits('live-limits-nocontrol', ['/api/session/capped'], [], (url, who, n, total) => ({ wait: ramp(total, 10, 100) }));
    ok('live: a capped delay per address with no control reads as a mix, and the note says no control was used', one('/api/session/capped', 'info', /^Timing unreliable: .*No control was used: the app has no route to use as a control/) && p.notes.some((n) => /no route to use as a control/.test(n)), msg('/api/session/capped'));
  }
  {
    // A delay that covers the control too: the control is not used.
    let all = 0;
    const { p, one, msg } = await probeLimits('live-limits-covered', ['/api/session/capped'], ['/api/health'], () => ({ status: 200, wait: ramp(++all, 10, 100) }));
    ok('live: a control slowed by the same delay is not used, and the note says so', one('/api/session/capped', 'info', /^Timing unreliable: .*the control GET \/api\/health slowed too/) && p.notes.some((n) => /the control GET \/api\/health slowed too/.test(n)), msg('/api/session/capped'));
  }
  {
    // A request budget, not a route cap: a limited route costs what it
    // sent, and a route the budget does not reach is named, never dropped.
    const { p, seen, on, one, msg } = await probeLimits('live-limits-budget', ['/api/token/counted', '/api/login/none', '/api/otp/untested'], [], (url, who, n, total) => (url === '/api/token/counted' ? { headers: { 'ratelimit-limit': '1000', 'ratelimit-remaining': String(1000 - total) } } : {}), ['auth-rate-limit'], 216);
    const f = on('/api/otp/untested')[0];
    ok('live: a sign-in route the request budget does not reach is info "Not tested", naming it and the routes before it, with no request sent to it',
      one('/api/otp/untested', 'info', /^Not tested: POST \/api\/otp\/untested was sent no sign-in attempts\. The rate-limit probe's budget of 216 requests \(at most 113 a route\) had 109 left after the 2 sign-in routes before it \(POST \/api\/token\/counted, POST \/api\/login\/none\)/)
      && f.kerckhoffs.live.requests.length === 0 && ![...seen.keys()].some((k) => k.startsWith('/api/otp/untested ')) && one('/api/login/none', 'error', /nothing limits guessing/), msg('/api/otp/untested'));
    ok('live: a "not tested" finding is a valid finding/1 with its extension', validate('finding-kerckhoffs', f).length === 0, JSON.stringify(validate('finding-kerckhoffs', f)).slice(0, 300));
    ok('live: the default budget is the old five routes at their most', RATE_BUDGET === 5 * ROUTE_MOST && ROUTE_MOST === 1 + 5 * 22 + 2);
  }
  ok('live: sign-in bursts are sent one request at a time', most === 1, `${most} in flight at once`);

  // A hostile target: what it sends is data, never keys, patterns that
  // backtrack, or file paths, and a request it makes unreadable fails alone.
  {
    const MB = 1024 * 1024;
    const server = createServer((req, res) => {
      if (req.url === '/proto') { res.writeHead(200, { 'content-type': 'application/json', __proto__: 'x', constructor: 'y', 'set-cookie': ['s=1; __proto__=x; constructor; HttpOnly'] }); res.end('{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"token":"t"}'); return; }
      if (req.url === '/big-header') { res.writeHead(200, { 'x-big': 'a'.repeat(MB) }); res.end('ok'); return; }
      if (req.url === '/big-body') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const chunk = Buffer.alloc(64 * 1024, 'a');
        let sent = 0;
        const pump = () => { while (sent < 50 * MB) { sent += chunk.length; if (!res.write(chunk)) { res.once('drain', pump); return; } } res.end(); };
        res.on('close', () => { sent = 50 * MB; });
        pump();
        return;
      }
      if (req.url === '/trickle') { res.writeHead(200, { 'content-type': 'text/plain' }); const t = setInterval(() => res.write('a'), 50); res.on('close', () => clearInterval(t)); return; }
      res.writeHead(404); res.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { target } = parseTarget(`http://127.0.0.1:${server.address().port}`);
    const http = client(target, { timeoutMs: 1000, changes: true });
    const p = await http.request({ path: '/proto' });
    ok('live: header names __proto__ and constructor are plain keys on an object with no prototype, and nothing is polluted',
      Object.getPrototypeOf(p.headers) === null && p.headers.constructor === 'y' && ({}).polluted === undefined && Object.getPrototypeOf(p.cookies[0].attrs) === null && p.cookies[0].attrs.httponly === true && typeof p.cookies[0].attrs.constructor !== 'function' && ({}).polluted === undefined,
      JSON.stringify(Object.keys(p.headers)));
    ok('live: JSON keys __proto__ and constructor stay data', Object.hasOwn(p.json, '__proto__') && ({}).polluted === undefined && Object.getPrototypeOf(csp('__proto__ a; constructor b')) === null && csp('__proto__ a').__proto__[0] === 'a');
    const t0 = Date.now();
    const big = await http.request({ path: '/big-body' });
    ok('live: a 50 MB body is read to 1 MB, marked cut and not parsed', big.cut === true && big.text.length === MAX_BODY && big.json === null && Date.now() - t0 < 5000, `${big.text.length} bytes, ${Date.now() - t0} ms`);
    const err = await http.request({ path: '/big-header' }).then(() => null, (e) => e);
    ok('live: a 1 MB header value is an error for that request only, saying so without the value', err?.code === 'HPE_HEADER_OVERFLOW' && /headers are over 16 KB/.test(err.message) && !err.message.includes('aaaa'), err?.message);
    const t1 = Date.now();
    const slow = await http.request({ path: '/trickle' }).then(() => null, (e) => e);
    ok('live: a body trickled a byte at a time ends at the deadline', /no complete answer in 1 s/.test(slow?.message ?? '') && Date.now() - t1 < 3000, `${slow?.message}, ${Date.now() - t1} ms`);
    ok('live: the client still answers after each of these', (await http.request({ path: '/proto' })).status === 200);
    await new Promise((done) => server.close(done));

    // Every pattern run on what the target sent, on the inputs that make
    // the patterns before the sweep quadratic (seconds on 64 KB, kept here
    // to show the inputs bite): each now well under a second on 1 MB.
    const time = (fn) => { const s = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - s) / 1e6; };
    const K64 = 64 * 1024;
    const before = {
      stack: /\n\s+at [^\n]*(?:\(|\s)(?:\/|[A-Za-z]:\\|node:|file:)[^\n]*:\d+:\d+\)?/,
      env: /^\s*(?:export\s+)?[A-Z][A-Z0-9_]*\s*=/m,
      meta: /<meta[^>]+http-equiv=["']?content-security-policy/i,
    };
    const blank = '\n'.repeat(MB);
    const slashes = `\n  at${' /'.repeat(MB / 2)}`;
    const metas = '<meta '.repeat(MB / 6);
    const oldMs = time(() => before.stack.test(blank.slice(0, K64))) + time(() => before.env.test(blank.slice(0, K64))) + time(() => before.meta.test(metas.slice(0, K64)));
    const cases = [
      ['hasStack, 1 MB of blank lines', () => hasStack(blank)],
      ['hasStack, "at" and 1 MB of " /"', () => hasStack(slashes)],
      ['hasStack, one line of 1 MB', () => hasStack(`\n  at ${'a'.repeat(MB)}`)],
      ['the .env pattern, 1 MB of blank lines', () => ENV_LINE.test(blank)],
      ['the .env pattern, 1 MB of " \\n"', () => ENV_LINE.test(' \n'.repeat(MB / 2))],
      ['the .env pattern, long almost-lines', () => ENV_LINE.test(`export ${'A'.repeat(1016)}\n`.repeat(MB / 1024))],
      ['the driver pattern, 1 MB of \'relation "\'', () => DRIVER.test('relation "'.repeat(MB / 10))],
      ['metaCsp, 1 MB of "<meta" with no ">"', () => metaCsp(metas)],
      ['metaCsp, 1 MB of short meta tags', () => metaCsp('<meta a>'.repeat(MB / 8))],
      ['textOf, a JSON body nested 100 000 deep', () => textOf({ text: '', json: JSON.parse('['.repeat(100000) + ']'.repeat(100000)) })],
      ['shown, a 1 MB value', () => shown('a'.repeat(MB))],
    ];
    for (const [what, fn] of cases) { const ms = time(fn); ok(`live: ${what}: linear (${ms.toFixed(0)} ms)`, ms < 1000); }
    ok('live: the patterns before the sweep are slow on 64 KB of the same input (the inputs bite)', oldMs > 1000, `${oldMs.toFixed(0)} ms`);
    ok('live: a stack frame is still found, with or without parentheses, and a line of "at" with no location is not', hasStack('Error: x\n    at handler (/app/server.js:12:5)') && hasStack('Error\n    at /app/a b/x.js:1:2') && hasStack('E\n\tat async Promise.all (index 0)\n    at async run (file:///app/x.mjs:9:3)') && hasStack('E\n    at f (node:internal/x:1:2)') && hasStack('E\n    at f (C:\\app\\x.js:3:4)') && !hasStack('meet us\n    at the station') && !hasStack('at /x.js:1:2') && ENV_LINE.test('# c\nexport API_KEY=x') && ENV_LINE.test('\tDB_URL =x') && !ENV_LINE.test('export\nA=1'.replace('A=1', 'a=1')));
    ok('live: a meta Content-Security-Policy is still found, and one outside a meta tag is not', metaCsp('<head><META http-equiv="Content-Security-Policy" content="x">') && metaCsp("<meta http-equiv=content-security-policy content=x>") && !metaCsp('<p>http-equiv="content-security-policy"</p><meta charset=utf-8>'));
    ok('live: a header value reaches a message only as short printable ASCII', shown('Express') === 'Express' && shown('a'.repeat(81)) === '(a value of 81 characters, not shown)' && shown('x\u0000y') === '(a value of 3 characters, not shown)');
  }
  ok('live: Set-Cookie attributes are read case-insensitively', parseSetCookie(['session=x; Path=/; HTTPONLY; SameSite=Lax'])[0].attrs.httponly === true);
  ok('live: script policies: unsafe-inline without a nonce is unsafe; with a nonce or strict-dynamic it is not; unsafe-eval always is', unsafeScripts("script-src 'self' 'unsafe-inline'") && !unsafeScripts("script-src 'self' 'unsafe-inline' 'nonce-abc'") && !unsafeScripts("default-src 'self'") && unsafeScripts("default-src 'self' 'unsafe-eval'"));
}

// ---- live: a sighting proves the place it was seen at

{
  const dir = join(UNIT, 'live-places');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true}\n');
  writeFileSync(join(dir, 'server.js'), 'one();\ntwo();\nthree();\n');
  const at = (line, detection, more = {}) => finding({ specialist: 'kerckhoffs', check: 'mass-assignment', severity: 'warning', fingerprint: `mass-assignment|${line}|${detection}`, message: `Of line ${line}.`, floor: 'security', detection: [detection], rules: [], where: { locations: [{ file: 'server.js', line }], endpoints: [{ method: 'POST', route: `/r${line}` }] }, extension: { ...more } });
  const check = { NAME: 'mass-assignment', run: () => ({ findings: [1, 2, 3].map((n) => aside(at(n, 'static'), 'what it writes was not followed')), run: {} }) };
  const seen = { target: 'http://127.0.0.1:1', requests: 1, notes: [], gaps: [], probed: [], answersAt: new Map(), findings: [at(3, 'live', { live: { requests: [] } })] };
  for (const measured of [true, false]) {
    const plain = scanned(dir, { modules: [check], measured }).findings;
    const got = scanned(dir, { modules: [check], measured, live: seen }).findings;
    const lines = (all) => all.map((f) => `${f.where.locations.map((l) => l.line).join('+')} ${f.detection.join('+')}`).join(', ');
    ok(`live: of three places under one doubt, the one it was seen at is proved and the others stay one report${measured ? '' : ', unmeasured'}`, lines(plain) === '1+2+3 static' && lines(got) === '1+2 static, 3 static+live' && got.every((f) => f.kerckhoffs.aside === undefined), `${lines(plain)} | ${lines(got)}`);
  }
}

// ---- live-key-in-tests (k44): values assembled in memory, never written ----
{
  // A live-shaped value exists only here, joined from parts at run time;
  // no tracked file and no file on disk ever holds it (docs/decisions.md D7).
  const live = ['sk', 'live', 'KERCKHOFFS', 'FIXTURE', 'NOT', 'A', 'KEY'].join('_');
  const restricted = ['rk', 'live', 'KERCKHOFFS', 'FIXTURE'].join('_');
  const test = ['sk', 'test', 'KERCKHOFFS', 'FIXTURE'].join('_');
  const pub = ['pk', 'live', 'KERCKHOFFS', 'FIXTURE'].join('_');
  const found = liveKeysIn('tests/pay.test.js', `const a = '${test}';\nconst b = '${live}';\nconst c = '${pub}';\nconst d = "${restricted}";\n`);
  ok('live-key-in-tests: live secret and restricted keys are reported, a test key and a publishable key are not', found.length === 2 && found[0].where.locations[0].line === 2 && found[1].where.locations[0].line === 4 && found.every((f) => f.severity === 'warning'), found.map((f) => f.fingerprint).join(', '));
  ok('live-key-in-tests: a finding names issuer, prefix and length, never the value', found.every((f) => !JSON.stringify(f).includes(live) && !JSON.stringify(f).includes(restricted)) && found[0].kerckhoffs.secret.prefix === 'sk_live_' && found[0].kerckhoffs.secret.length === live.length);
  ok('live-key-in-tests: risk_live_... is not read as a key', liveKeysIn('tests/a.test.js', `x = 'ris${live.slice(1)}'`).length === 0);
}

// ---- The shared edit unit (lib/fix.js apply) ----
{
  const dir = join(UNIT, 'edits');
  mkdirSync(dir, { recursive: true });
  const at = (name, text, edits) => { writeFileSync(join(dir, name), text); apply(dir, [{ kind: 'auto', edits }]); return readFileSync(join(dir, name), 'utf8'); };
  // \u{1F512} is two UTF-16 code units: the column after it is 4, not 3.
  ok('edits: column and length count UTF-16 code units', at('a.js', 'x\n\u{1F512}=true;\n', [{ file: 'a.js', line: 2, column: 4, length: 4, replace: 'false' }]) === 'x\n\u{1F512}=false;\n');
  ok('edits: a replacement may remove an astral character by its two code units', at('b.js', '\u{1F512}ab\n', [{ file: 'b.js', line: 1, column: 1, length: 2, replace: '' }]) === 'ab\n');
  ok('edits: columns count after a byte order mark, which is kept', at('c.js', '\uFEFFconst x = 1;\n', [{ file: 'c.js', line: 1, column: 11, length: 1, replace: '2' }]) === '\uFEFFconst x = 2;\n');
  ok('edits: lines end at \\n, so a CRLF file keeps its \\r', at('d.js', 'a\r\nb = 1;\r\n', [{ file: 'd.js', line: 2, column: 5, length: 1, replace: '2' }]) === 'a\r\nb = 2;\r\n');
  apply(dir, [{ kind: 'auto', edits: [{ create: 'sub/new.sql', content: 'select 1;\n' }] }]);
  ok('edits: create makes a new file, directories included', readFileSync(join(dir, 'sub', 'new.sql'), 'utf8') === 'select 1;\n');
  let refused = null;
  try { apply(dir, [{ kind: 'auto', edits: [{ create: 'sub/new.sql', content: 'select 2;\n' }] }]); } catch (e) { refused = e.message; }
  ok('edits: create refuses a file that exists, and leaves it as it was', /already exists/.test(refused ?? '') && readFileSync(join(dir, 'sub', 'new.sql'), 'utf8') === 'select 1;\n', refused);
  apply(dir, [{ kind: 'auto', edits: [{ remove: 'sub/new.sql' }] }]);
  ok('edits: remove deletes the file', !readdirSync(join(dir, 'sub')).includes('new.sql'));
  for (const bad of ['/etc/x', '../x', 'a/../../x', 'C:/x', 'a\\b', './a']) {
    let msg = null;
    try { apply(dir, [{ kind: 'auto', edits: [{ create: bad, content: '' }] }]); } catch (e) { msg = e.message; }
    ok(`edits: ${JSON.stringify(bad)} is refused, not relative to the project root`, /not a path relative/.test(msg ?? ''), msg);
  }
  let outside = null;
  try { at('e.js', 'ab\n', [{ file: 'e.js', line: 1, column: 5, length: 1, replace: 'x' }]); } catch (e) { outside = e.message; }
  ok('edits: a column past its line is refused', /outside the file/.test(outside ?? ''), outside);
}

// Next.js App Router (lib/next.js).
{
  const paths = [
    ['app/api/orders/[id]/route.ts', '/api/orders/:id', ''],
    ['app/(shop)/api/cart/route.js', '/api/cart', ''],
    ['app/@modal/(.)photo/[id]/route.ts', '/photo/:id', ''],
    ['app/docs/[...slug]/route.ts', '/docs/:slug*', ''],
    ['app/files/[[...path]]/route.mts', '/files/:path*', ''],
    ['src/app/route.ts', '/', ''],
    ['web/src/app/api/x/route.ts', '/api/x', 'web'],
    ['app/_lib/route.ts', null, null],
    ['app/api/page.tsx', null, null],
    ['app/api/route.d.ts', null, null],
  ];
  const got = paths.map(([f]) => routeFileOf(f));
  ok('next: route files map to route templates ((group), @slot and (.) leave no segment; [id], [...x], [[...x]]; _private and non-route files are not routes)', paths.every(([, path, project], i) => (path === null ? got[i] === null : got[i]?.path === path && got[i]?.project === project)), JSON.stringify(got));

  const text = [
    "import { NextResponse } from 'next/server';",
    'export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {',
    '  const { id } = await params;',
    "  const expand = request.nextUrl.searchParams.get('expand');",
    '  return NextResponse.json({ id, expand });',
    '}',
    'export const DELETE = async (req: Request, ctx: { params: Promise<{ id: string }> }) => {',
    '  const body = await req.json();',
    '  return Response.json([(await ctx.params).id, body]);',
    '};',
    'function helper() {}',
  ].join('\n');
  const n = readNext('app/api/orders/[id]/route.ts', tokenize(text));
  const body = (r) => n.tokens.slice(r.handler.from, r.handler.to + 1).map((t) => t.value).join(' ');
  ok('next: exported GET and const DELETE are routes, with TypeScript annotations', n.routes.map((r) => `${r.method} ${r.path} ${r.line}`).join(',') === 'GET /api/orders/:id 2,DELETE /api/orders/:id 7', n.routes.map((r) => `${r.method} ${r.path} ${r.line}`).join(','));
  ok('next: await params, nextUrl.searchParams.get, await req.json() and (await ctx.params) become req.params, req.query.x and req.body', /= request \. params ;/.test(body(n.routes[0])) && /request \. query \. expand/.test(body(n.routes[0])) && /= req \. body ;/.test(body(n.routes[1])) && /req \. params \. id/.test(body(n.routes[1])), `${body(n.routes[0])} | ${body(n.routes[1])}`);
  const p = n.tokens.find((t, i) => t.value === 'params' && n.tokens[i - 2]?.value === 'request');
  ok('next: a rewritten token keeps the place of the token it stands for', p?.line === 3 && text.split('\n')[2].slice(p.column - 1).startsWith('params'), JSON.stringify({ line: p?.line, column: p?.column }));

  const actions = [
    "'use server';",
    'export async function createOrder(prev: State, formData: FormData) {',
    "  await db.insert({ qty: formData.get('quantity'), ...Object.fromEntries(formData) });",
    '}',
    'export async function rename({ id, name }: { id: string; name: string }) { await db.update(id, name); }',
    'export function notAnAction() {}',
  ].join('\n');
  const a = readNext('app/actions.ts', tokenize(actions));
  ok('next: a use server file\'s exported async functions are POST server actions; formData.get, Object.fromEntries(formData) and a destructured argument read req.body', a.routes.map((r) => r.path).join(',') === 'server action createOrder (app/actions.ts),server action rename (app/actions.ts)' && a.routes.every((r) => r.method === 'POST') && /req \. body \. quantity .* \.\.\. req \. body/.test(a.tokens.slice(a.routes[0].handler.from, a.routes[0].handler.to + 1).map((t) => t.value).join(' ')) && /^const \{ id , name \} = req \. body ;/.test(a.tokens.slice(a.routes[1].handler.from, a.routes[1].handler.to + 1).map((t) => t.value).join(' ')), a.routes.map((r) => a.tokens.slice(r.handler.from, r.handler.to + 1).map((t) => t.value).join(' ')).join(' | '));
  const page = "export default function Page() {\n  async function add(formData: FormData) {\n    'use server';\n    await db.insert(formData.get('sku'));\n  }\n  return <form action={add}><input name=\"sku\" /></form>;\n}\n";
  const ip = readNext('app/cart/page.tsx', tokenize(page, { jsx: true }));
  ok('next: an inline use server function in a .tsx page is a server action, its body after the directive', ip.routes.length === 1 && ip.routes[0].path === 'server action add (app/cart/page.tsx)' && ip.tokens[ip.routes[0].handler.from].value === 'await', JSON.stringify(ip.routes.map((r) => r.path)));
  ok('next: a file that is neither a route file nor uses server is not Next.js', readNext('lib/db.ts', tokenize('export async function GET() {}')) === null);

  const m = (pat, path) => matcherRegex(pat).test(path);
  ok('next: matchers: :path* matches the prefix and below; a negative lookahead excludes; a plain :id is one segment', m('/api/:path*', '/api') && m('/api/:path*', '/api/a/b') && !m('/api/:path*', '/apix') && m('/((?!_next/static|favicon.ico).*)', '/api/x') && !m('/((?!_next/static|favicon.ico).*)', '/_next/static/a.js') && m('/dashboard/:id', '/dashboard/x') && !m('/dashboard/:id', '/dashboard/x/y'));
  const auth = readMiddleware('middleware.ts', "export function middleware(request) {\n  if (!request.cookies.get('session')) return NextResponse.redirect(new URL('/login', request.url));\n}\nexport const config = { matcher: ['/api/orders/:path*', { source: '/account/:path*' }] };\n");
  const headersOnly = readMiddleware('middleware.ts', "export function middleware(request) {\n  const res = NextResponse.next();\n  res.headers.set('x-frame-options', 'DENY');\n  return res;\n}\n");
  const dynamic = readMiddleware('middleware.ts', "export function middleware(request) { if (!request.cookies.get('s')) return NextResponse.redirect('/login'); }\nexport const config = { matcher: PATHS };\n");
  ok('next: middleware that reads a session and redirects without one authenticates the routes its matcher covers, and only those', auth.auth && covers(auth, '/api/orders/:id') && covers(auth, '/account') && !covers(auth, '/api/products/:id'), JSON.stringify(auth));
  ok('next: middleware that only sets headers authenticates nothing; no matcher means every path', !headersOnly.auth && headersOnly.matchers === null && covers(headersOnly, '/anything'));
  ok('next: a matcher that is not a literal is noted and matches no route', !covers(dynamic, '/api/x') && /not a literal/.test(dynamic.note ?? ''), dynamic.note);
  const mw = (body, config = "export const config = { matcher: ['/api/:path*'] };") => readMiddleware('middleware.ts', `export async function middleware(request) {\n${body}\n}\n${config}\n`);
  const commented = mw("  if (!request.cookies.get('session')) return NextResponse.redirect(new URL('/login', request.url));", "// matcher: ['/:path*'] was the old setting\nexport const config = { other: { matcher: ['/:path*'] }, matcher: ['/api/orders/:path*'] };");
  ok('next: the matcher is the exported config\'s own key, read from tokens: a comment or a nested object\'s matcher is not it', covers(commented, '/api/orders/:id') && !covers(commented, '/admin'), commented.note);
  const conditional = mw("  if (!request.cookies.get('session')) return NextResponse.redirect(new URL('/login', request.url));", "export const config = { matcher: ['/api/orders/:path*', { source: '/api/admin/:path*', missing: [{ type: 'header', key: 'next-router-prefetch' }] }] };");
  ok('next: a matcher entry with has or missing runs on only some requests: it matches nothing, and a note says so', covers(conditional, '/api/orders/:id') && !covers(conditional, '/api/admin/users') && /has missing|has, missing|missing, so/.test(conditional.note ?? ''), conditional.note);
  const theme = mw("  if (!request.cookies.get('theme')) return NextResponse.redirect(new URL('/welcome', request.url));");
  const elsewhere = mw("  const session = request.cookies.get('session');\n  if (!session) console.log('anonymous');\n  if (request.geo?.country === 'XX') return new Response('no', { status: 403 });");
  const through = mw("  const token = request.cookies.get('session')?.value;\n  if (token && (await verifySession(token))) return NextResponse.next();\n  return NextResponse.redirect(new URL('/login', request.url));");
  ok('next: a redirect on a cookie that is not a session, or a 403 in a branch that does not test the session, is not authentication; letting a verified session through and refusing the rest is', !theme.auth && !elsewhere.auth && through.auth, JSON.stringify([theme.auth, elsewhere.auth, through.auth]));
  const clerkAll = readMiddleware('middleware.ts', "import { clerkMiddleware } from '@clerk/nextjs/server';\nexport default clerkMiddleware(async (auth) => { await auth.protect(); });\n");
  const clerkSome = readMiddleware('middleware.ts', "import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';\nconst isProtected = createRouteMatcher(['/dashboard(.*)']);\nexport default clerkMiddleware(async (auth, req) => { if (isProtected(req)) await auth.protect(); });\n");
  ok('next: Clerk protect() counts when it is unconditional; under a condition it is noted and authenticates nothing', clerkAll.auth && !clerkSome.auth && /only under a condition/.test(clerkSome.note ?? ''), clerkSome.note);

  const dir = join(UNIT, 'frameworks-routes');
  const proj = (name, deps, dirs = []) => { mkdirSync(join(dir, name), { recursive: true }); writeFileSync(join(dir, name, 'package.json'), JSON.stringify({ name, dependencies: deps }, null, 2)); for (const d of dirs) mkdirSync(join(dir, name, d), { recursive: true }); };
  proj('api', { fastify: '^5.0.0' });
  proj('pages', { next: '15.0.0' }, ['pages/api']);
  proj('app', { next: '15.0.0' }, ['app/api']);
  proj('kit', { '@sveltejs/kit': '^2.0.0' });
  proj('kit-routes', { '@sveltejs/kit': '^2.0.0' }, ['src/routes']);
  const u = unreadFrameworks(dir).map((x) => `${x.project}:${x.id}:${x.line}`).sort().join(',');
  ok('frameworks: Fastify, the Pages Router (with pages/api) and SvelteKit (with src/routes) are named as not read; the App Router and a SvelteKit project with no routes are not', u === 'api:fastify:4,kit-routes:sveltekit:4,pages:next-pages:4', u);
}

// decode: a file's text whatever its encoding, or Binary.
{
  const text = "const a = 'café';\nconst b = 2;\n";
  const u16 = (t, be) => { const b = Buffer.from(t, 'utf16le'); return be ? b.swap16() : b; };
  const kind = (buf) => { try { return decode(buf); } catch (e) { return e instanceof Binary ? `Binary: ${e.message}` : `threw ${e.name}`; } };
  ok('decode: UTF-8 is read as it is', kind(Buffer.from(text)) === text);
  ok('decode: a UTF-8 byte order mark is dropped', kind(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])) === text);
  ok('decode: UTF-16 little-endian with a byte order mark is read exactly', kind(Buffer.concat([Buffer.from([0xff, 0xfe]), u16(text, false)])) === text);
  ok('decode: UTF-16 big-endian with a byte order mark is read exactly', kind(Buffer.concat([Buffer.from([0xfe, 0xff]), u16(text, true)])) === text);
  ok('decode: UTF-16 little-endian without a byte order mark is read exactly', kind(u16(text, false)) === text);
  ok('decode: UTF-16 big-endian without a byte order mark is read exactly', kind(u16(text, true)) === text);
  ok('decode: UTF-16 that is all ASCII (valid UTF-8 byte for byte) is still read as UTF-16', kind(u16('const b = 2;\n', false)) === 'const b = 2;\n');
  ok('decode: UTF-16 of an odd length loses only its last byte', kind(Buffer.concat([u16(text, true), Buffer.from([0x00])])).startsWith(text));
  ok('decode: Latin-1 keeps its ASCII, lines and columns; each other byte is U+FFFD', kind(Buffer.from(text, 'latin1')) === text.replace('é', '�'));
  ok('decode: stray bytes in UTF-8 text become U+FFFD and the rest is kept', kind(Buffer.concat([Buffer.from('a = 1 // '), Buffer.from([0xff, 0xfe, 0xc3, 0x28]), Buffer.from('\ncafé\n')])) === 'a = 1 // ���(\ncafé\n');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 131 + 7) % 256))]);
  ok('decode: bytes that are not UTF-8, one in ten of them control characters, are Binary, with the reason', kind(png) === 'Binary: a binary file (not UTF-8, and more than one byte in twenty is a control character)', kind(png).slice(0, 80));
  ok('decode: UTF-32 with a byte order mark is Binary, not misread as UTF-16', kind(Buffer.from([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0, 0x62, 0, 0, 0])).startsWith('Binary: '));
  ok('decode: a binary file that begins like a UTF-16 byte order mark is Binary', kind(Buffer.concat([Buffer.from([0xff, 0xfe]), png])).startsWith('Binary: '));
  ok('decode: UTF-8 text with a NUL in it is read as before', kind(Buffer.from('a\0b café\n')) === 'a\0b café\n');
  ok('decode: an empty file is empty text', kind(Buffer.alloc(0)) === '');
  // Text that whatever loads the file would read is never hidden by a guess
  // at the encoding or by a few bytes placed to look binary.
  const later = 'MARKER_LINE=1\n';
  const pad = (n) => u16('// padding line\n'.repeat(n), false);
  ok('decode: UTF-8 text after UTF-16 padding, all of it valid UTF-8, is read as UTF-8', kind(Buffer.concat([pad(600), Buffer.from(later)])).includes(later));
  ok('decode: UTF-8 text after a UTF-16 byte order mark is read, not turned into other characters', kind(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(later)])).includes(later));
  ok('decode: UTF-8 text after a byte order mark and as much UTF-16 padding is not passed off as UTF-16: it is Binary, which the report names', kind(Buffer.concat([Buffer.from([0xff, 0xfe]), pad(2), Buffer.from(later.repeat(2))])).startsWith('Binary: '));
  ok('decode: text with a stray NUL and a byte that is not UTF-8 is read, not skipped', kind(Buffer.concat([Buffer.from([0xff, 0x00, 0x0a]), Buffer.from(later.repeat(4))])).includes(later));
  ok('decode: a NUL far into text that is not UTF-8 changes nothing', kind(Buffer.concat([Buffer.from('café\n'.repeat(3000), 'latin1'), Buffer.from([0x00]), Buffer.from(later)])).includes(later));
  ok('decode: binary data that begins after 8000 bytes of text is still Binary', kind(Buffer.concat([Buffer.from('a\n'.repeat(4000)), ...Array(40).fill(png)])).startsWith('Binary: '));
}

// Keys of every issuer lib/keys.js knows, built here from the documented
// prefix and the fixture mark, so no key-shaped value is committed in full.
{
  const M = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
  const k = (...parts) => parts.join('');
  const cases = [
    [k('whsec', '_', M), 'a Stripe webhook signing secret'],
    [k('sk-ant-admin01-', M), 'an Anthropic Admin API key'],
    [k('sk-ant-api03-', M), 'an Anthropic API key'],
    [k('sk-proj-', M), 'an OpenAI project API key'],
    [k('sk-svcacct-', M), 'an OpenAI service account key'],
    [k('sk-admin-', M), 'an OpenAI admin key'],
    [k('ghp', '_', M, 'abcdef12'), 'a GitHub personal access token (classic)'],
    [k('github_pat', '_', M, '_', M), 'a GitHub fine-grained personal access token'],
    [k('ghs', '_', M, 'abcdef12'), 'a GitHub App installation access token'],
    [k('AKIA', 'KERCKHOFFS0FIXTURE'.slice(0, 16)), 'an AWS access key ID'],
    [k('ASIA', 'KERCKHOFFS0FIXTURE'.slice(0, 16)), 'an AWS temporary access key ID'],
    [k('xoxb-', '1234567890-', M.replace(/_/g, '')), 'a Slack bot token'],
    [k('xapp-', '1-', M.replace(/_/g, '')), 'a Slack app-level token'],
    [k('SG.', M, '.', M), 'a SendGrid API key'],
    [k('-----BEGIN OPENSSH PRIVATE KEY-----\n', M, '\n', M, '\n-----END OPENSSH PRIVATE KEY-----'), 'an OpenSSH private key'],
    [k('-----BEGIN EC PRIVATE KEY-----\\n', M, '\\n', M, '\\n-----END EC PRIVATE KEY-----'), 'an EC private key'],
    [k('mongodb+srv://app:', M, '@cluster0.fixture.mongodb.net/shop'), 'a MongoDB connection string with a password'],
    [k('rediss://default:', M, '@cache.fixture.internal:6380'), 'a Redis connection string with a password'],
  ];
  for (const [value, phrase] of cases) {
    const found = findKeys(`const v = "${value}";`);
    ok(`keys: ${phrase} is recognised by its documented prefix, the secret part included`, found.length === 1 && (found[0].value === value || (value.startsWith(found[0].value) && found[0].value.includes(M))) && keyPhrase(found[0].key) === phrase && !found[0].key.public, found.map((f) => keyPhrase(f.key)).join(', '));
  }
  const not = [
    ['AWS documented example ID', k('AKIA', 'IOSFODNN7EXAMPLE')],
    ['a PEM block with its body elided', '-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----'],
    ['an encrypted private key, which needs its passphrase', k('-----BEGIN ENCRYPTED PRIVATE KEY-----\n', M, M, '\n-----END ENCRYPTED PRIVATE KEY-----')],
    ['a public key', k('-----BEGIN PUBLIC KEY-----\n', M, M, '\n-----END PUBLIC KEY-----')],
    ['a database URL on localhost', 'postgres://app:hunter2hunter2@localhost:5432/app'],
    ['a database URL on a one-label container host', 'postgres://app:hunter2hunter2@db:5432/app'],
    ['a database URL with a placeholder password', 'postgres://app:[YOUR-PASSWORD]@db.fixture.supabase.co:5432/postgres'],
    ['a database URL with the password from the environment', 'postgres://app:${DB_PASSWORD}@db.fixture.internal/app'],
    ['a database URL on a documentation host', 'postgres://app:hunter2hunter2@db.example.com/app'],
    ['a database URL with no password', 'postgres://app@db.fixture.internal/app'],
    ['a GitHub token of one repeated character', k('ghp', '_', 'x'.repeat(36))],
    ['an sk- key of a kind OpenAI does not document', k('sk-', M)],
  ];
  for (const [what, value] of not) ok(`keys: not a key: ${what}`, findKeys(`x = "${value}"`).length === 0);
  const google = findKeys(`x = "${k('AIza', 'Sy', M, '12345')}"`);
  ok('keys: a Google API key is recognised, and public until the project says otherwise', google.length === 1 && google[0].key.issuer === 'google' && google[0].key.public === true);
  ok('keys: a candidate inside a longer identifier is not read (xghp_...)', findKeys(k('xghp', '_', M, 'abcdef12')).length === 0);
}

// The git object reader, against objects git itself wrote: loose, packed
// with offset deltas, and packed with reference deltas. Every object read is
// checked against its id, a SHA-1 of what git stored, so a wrong byte fails.
{
  const repo = join(UNIT, 'git-objects');
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Kerckhoffs unit', '-c', 'user.email=unit@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  let body = '';
  for (let i = 0; i < 40; i++) {
    body += `line ${i}: ${'lorem ipsum '.repeat(i % 7 + 1)}\n`;
    writeFileSync(join(repo, 'notes.txt'), body);
    writeFileSync(join(repo, `f${i % 5}.js`), `export const n = ${i};\n${body}`);
    git('add', '-A');
    git('commit', '-q', '-m', `commit ${i}`);
  }
  git('tag', '-a', 'v1', '-m', 'a tag');
  const verify = (label) => {
    const ids = git('cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)').trim().split('\n').map((l) => l.split(' '));
    const r = openGit(repo);
    let wrong = 0;
    for (const [id, type] of ids) {
      const o = r.read(id);
      const h = o && createHash('sha1').update(`${o.type} ${o.data.length}\0`).update(o.data).digest('hex');
      if (!o || o.type !== type || h !== id) wrong++;
    }
    const heads = r.refs();
    r.close();
    ok(`git objects: ${label}: every object reads back to its id`, wrong === 0 && ids.length > 120, `${ids.length} objects, ${wrong} wrong`);
    ok(`git objects: ${label}: the refs name main and the tag`, heads.includes(git('rev-parse', 'main').trim()) && heads.includes(git('rev-parse', 'v1').trim()));
  };
  verify('loose');
  git('-c', 'pack.depth=50', 'repack', '-adfq');
  git('pack-refs', '--all');
  verify('packed, offset deltas');
  git('-c', 'repack.useDeltaBaseOffset=false', 'repack', '-adfq');
  verify('packed, reference deltas');
  ok('git objects: a delta that copies past its base is refused', (() => { try { applyDelta(Buffer.from('abc'), Buffer.from([3, 10, 0x90, 10])); return false; } catch { return true; } })());
  {
    // A blob that declares 20 MB is not inflated when the caller allows 1 MB;
    // one whose content runs past the size it declares is refused.
    const bomb = join(UNIT, 'git-bomb');
    rmSync(bomb, { recursive: true, force: true });
    const put = (body, declared = body.length) => {
      const data = Buffer.concat([Buffer.from(`blob ${declared}\0`), body]);
      const id = createHash('sha1').update(data).digest('hex');
      mkdirSync(join(bomb, '.git', 'objects', id.slice(0, 2)), { recursive: true });
      writeFileSync(join(bomb, '.git', 'objects', id.slice(0, 2), id.slice(2)), deflateSync(data));
      return id;
    };
    const big = put(Buffer.alloc(20 * 1024 * 1024));
    const lying = put(Buffer.alloc(5 * 1024 * 1024), 10);
    const r = openGit(bomb);
    const o = r.read(big, 1024 * 1024);
    ok('git objects: a blob over the limit is not inflated, and says its size', o?.type === 'blob' && o.data === null && o.size === 20 * 1024 * 1024);
    ok('git objects: an object larger than its header says is refused', (() => { try { r.read(lying); return false; } catch (e) { return /larger than its header/.test(e.message); } })());
    r.close();
  }
  {
    // A small file stored as a delta of a large one: the base is over the
    // file limit, the file is not, and it is read.
    const repo2 = join(UNIT, 'git-delta-base');
    rmSync(repo2, { recursive: true, force: true });
    mkdirSync(repo2, { recursive: true });
    const g = (...args) => execFileSync('git', ['-C', repo2, '-c', 'user.name=Kerckhoffs unit', '-c', 'user.email=unit@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    g('init', '-q', '-b', 'main');
    const line = (i) => `line ${i} ${'abcdefghij'.repeat(i % 9 + 1)}\n`;
    writeFileSync(join(repo2, 'big.txt'), Array.from({ length: 18000 }, (_, i) => line(i)).join(''));
    g('add', '-A'); g('commit', '-q', '-m', 'big');
    writeFileSync(join(repo2, 'big.txt'), Array.from({ length: 15000 }, (_, i) => line(i)).join(''));
    g('add', '-A'); g('commit', '-q', '-m', 'small');
    g('-c', 'pack.depth=50', 'repack', '-adfq');
    const small = g('rev-parse', 'main:big.txt').trim();
    const pack = readdirSync(join(repo2, '.git', 'objects', 'pack')).find((f) => f.endsWith('.idx'));
    const stored = g('verify-pack', '-v', join('.git', 'objects', 'pack', pack)).split('\n').find((l) => l.startsWith(small)) ?? '';
    ok('git objects: git stored the small file as a delta of the 1.1 MB one (the case below needs it)', / 1 [0-9a-f]{40}$/.test(stored.trim()), stored);
    const r = openGit(repo2);
    const o = r.read(small, 1024 * 1024);
    r.close();
    ok('git objects: a file under the limit whose delta base is over it is read', o?.data?.length < 1024 * 1024 && createHash('sha1').update(`blob ${o.data.length}\0`).update(o.data).digest('hex') === small);
  }
  ok('git objects: no .git gives a reason, not an error', openGit(join(UNIT, 'no-such-repo')).reason === 'no .git at the scan root');
}

// Keys of a shared shape, decided from the project (lib/issuers.js).
{
  const M = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
  const sk = ['sk', 'test', M].join('_');
  const gkey = ['AIza', 'Sy', M, '12345'].join('');
  const project = (name, files) => {
    const dir = join(UNIT, 'issuers', name);
    rmSync(dir, { recursive: true, force: true });
    for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
    return dir;
  };
  const pkg = (deps) => JSON.stringify({ name: 'x', dependencies: deps });
  const key = classify(sk);
  const both = resolver(project('both', { 'package.json': pkg({ stripe: '1', '@clerk/nextjs': '1' }) }));
  ok('issuers: a CLERK_ name says Clerk', phraseOf(both(key, { file: 'a.js', variable: 'CLERK_SECRET_KEY' })) === 'a Clerk secret key');
  ok('issuers: a STRIPE_ name says Stripe', phraseOf(both(key, { file: 'a.js', variable: 'STRIPE_SECRET_KEY' })) === 'a Stripe secret key');
  ok("issuers: an @clerk import says Clerk when the name does not", phraseOf(both(key, { file: 'a.js', variable: 'SECRET', text: "import { clerkClient } from '@clerk/nextjs/server';" })) === 'a Clerk secret key');
  ok('issuers: both dependencies and no other sign name both issuers', phraseOf(both(key, { file: 'a.js' })) === 'a Stripe or Clerk secret key');
  const clerkOnly = resolver(project('clerk-only', { 'package.json': pkg({ '@clerk/clerk-react': '1' }) }));
  ok('issuers: a Clerk dependency alone says Clerk', clerkOnly(key, { file: 'src/a.js' }).by.join() === 'clerk');
  const none = resolver(project('none', { 'README.md': 'x' }));
  ok('issuers: no sign at all names both issuers', none(key, { file: 'a.js' }).by.join() === 'stripe,clerk');
  ok('issuers: a restricted key is Stripe only, never decided', none(classify(['rk', 'test', M].join('_')), {}).by === undefined);
  const g = classify(gkey);
  ok('issuers: a Google key is public in a project with no Gemini sign', none(g, {}).public === true);
  ok('issuers: a dependency on @google/genai makes it secret', resolver(project('genai', { 'package.json': pkg({ '@google/genai': '1' }) }))(g, {}).public === false);
  ok('issuers: a call to generativelanguage.googleapis.com makes it secret', resolver(project('host', { 'src/a.js': "fetch('https://generativelanguage.googleapis.com/v1beta/models')" }))(g, {}).public === false);
  ok('issuers: a GEMINI_ name in an environment file makes it secret', /names GEMINI_API_KEY/.test(resolver(project('name', { '.env.local': 'GEMINI_API_KEY=' }))(g, {}).gemini ?? ''));
  const fb = project('firebase', { 'package.json': pkg({ firebase: '11' }), 'src/a.js': `import { initializeApp } from 'firebase/app';\ninitializeApp({ apiKey: '${gkey}' });\n` });
  const routed = scan(project('routes', { 'server.js': "const app = require('express')();\napp.get('/', (req, res) => res.send('home'));\napp.post('/api/login', login);\napp.get('/api/orders/:id', requireUser, (req, res) => res.json({}));\napp.get('/files/*', serveFile);\n", 'other.js': "const app = require('express')();\napp.get('/', (req, res) => res.send('again'));\n" }), { only: ['nosniff'] });
  ok('routes: the report lists each route the code shows once, with whether it is signed in, and none with a wildcard', JSON.stringify(routed.kerckhoffs.routes) === JSON.stringify([{ method: 'GET', path: '/', signedIn: false }, { method: 'POST', path: '/api/login', signedIn: false }, { method: 'GET', path: '/api/orders/:id', signedIn: true }]), JSON.stringify(routed.kerckhoffs.routes));
  const fbr = scan(fb, { only: ['google-api-key'] });
  ok('google-api-key: a key passed to initializeApp is a Firebase config: info', fbr.findings.length === 1 && fbr.findings[0].severity === 'info' && !JSON.stringify(fbr).includes(M));
  writeFileSync(join(fb, 'package.json'), pkg({ firebase: '11', '@google/generative-ai': '1' }));
  const gem = scan(fb, { only: ['google-api-key', 'secret-in-repo'] });
  ok('google-api-key: in a project that uses Gemini, the same key is an error from secret-in-repo instead', gem.findings.length === 1 && gem.findings[0].check === 'secret-in-repo' && gem.findings[0].severity === 'error' && /Gemini API \(package\.json depends on @google\/generative-ai\)/.test(gem.findings[0].message), gem.findings.map((f) => `${f.check} ${f.severity}`).join());
}

// What the checks on answers and settings say of code that no route reader
// follows: beside each case that is right, a near twin that is still a problem.
const saidOf = (() => {
  let n = 0;
  return (check, files, tell = null, opts = {}) => {
    const dir = join(UNIT, 'answers', String(n += 1));
    rmSync(dir, { recursive: true, force: true });
    for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
    const { findings } = scan(dir, { only: [check], ...opts });
    return findings.filter((f) => f.where.locations?.[0]?.file).map((f) => tell?.(f) ?? `${f.kerckhoffs?.byHand || f.severity === 'info' ? 'hand' : 'problem'} ${f.where.locations[0].file}:${f.where.locations[0].line}`).sort().join(', ');
  };
})();
const whyOf = (check, files) => saidOf(check, files, (f) => f.kerckhoffs?.byHand?.why ?? '');
const saysOf = (name, check, files, expected, wording = null) => {
  const got = saidOf(check, files);
  const text = wording ? saidOf(check, files, (f) => f.message) : '';
  ok(`${check}: ${name}`, got === expected && (!wording || wording.test(text)), got !== expected ? got || 'nothing' : text);
};
{
  const pkg = { 'package.json': '{"name":"x"}' };
  const page = '<!doctype html><html><head><title>x</title></head><body><script src="/a.js"></script></body></html>';
  const node = (extra = '', listen = 'listen(3000)') => `import { createServer } from 'node:http';\ncreateServer((req, res) => {\n  res.setHeader('Content-Type', 'text/html');\n${extra}  res.end('<!doctype html><p>hi</p>');\n}).${listen};\n`;
  const csp = (value) => ({ ...pkg, 'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value }] }] }, null, 1), 'index.html': page });
  // places: where the thing a report speaks of stands
  const both = (own, more = '') => `import { createServer } from 'node:http';\nimport { Server } from 'socket.io';\nimport { serve } from '@hono/node-server';\nimport { Hono } from 'hono';\nconst plain = createServer(${own});\nnew Server(plain);\nplain.listen(4000);\nconst inner = new Hono();\nconst app = new Hono();\n${more}app.route('/in', inner);\napp.get('/', (c) => c.text('hi'));\nserve({ fetch: app.fetch, port: 3000 });\n`;
  saysOf('a server that only carries sockets is not where the answers come from', 'nosniff', { ...pkg, 'src/index.js': both('') }, 'problem src/index.js:9');
  saysOf('a server that answers by itself is', 'nosniff', { ...pkg, 'src/index.js': both("(req, res) => res.end('x')") }, 'problem src/index.js:5');
  for (const how of ['on', 'once', 'prependListener', 'prependOnceListener']) saysOf(`a server whose answers are given to it later is, with ${how}()`, 'nosniff', { ...pkg, 'src/index.js': both('', `plain.${how}('request', (req, res) => res.end('x'));\n`) }, 'problem src/index.js:5');
  const app = { 'package.json': '{"name":"x","private":true,"scripts":{"start":"node a.js"},"dependencies":{"hono":"^4.0.0"}}', 'a.js': "import { Hono } from 'hono';\nexport default new Hono();\n" };
  saysOf('a lockfile that .gitignore keeps out is named with the rule', 'lockfile-missing', { ...app, '.gitignore': 'node_modules\npnpm-lock.yaml\n' }, 'problem package.json:1', /\.gitignore keeps pnpm-lock\.yaml out of git/);
  saysOf('a .gitignore that names none is not brought up', 'lockfile-missing', { ...app, '.gitignore': 'node_modules\n*.log\n' }, 'problem package.json:1', /^(?![^]*gitignore)/);
  const by = (manager) => app['package.json'].replace('"private"', `"packageManager":"${manager}","private"`);
  saysOf('a lockfile of another package manager than the one named is not brought up', 'lockfile-missing', { ...app, 'package.json': by('npm@11.0.0'), '.gitignore': 'yarn.lock\npnpm-lock.yaml\n' }, 'problem package.json:1', /^(?![^]*gitignore)/);
  saysOf('only the lockfile of the package manager that is named is', 'lockfile-missing', { ...app, 'package.json': by('pnpm@10.0.0'), '.gitignore': 'yarn.lock\npnpm-lock.yaml\n' }, 'problem package.json:1', /\.gitignore keeps pnpm-lock\.yaml out of git/);
  saysOf('the package manager may be named in the root above', 'lockfile-missing', { 'package.json': '{"name":"all","private":true,"packageManager":"npm@11.0.0","workspaces":["apps/*"]}', 'apps/a/package.json': app['package.json'], 'apps/a/a.js': app['a.js'], '.gitignore': 'yarn.lock\n' }, 'problem apps/a/package.json:1', /^(?![^]*gitignore)/);
  const open = (file) => ({ 'package.json': '{"name":"x","dependencies":{"hono":"^4.0.0","@hono/node-server":"^1.0.0"}}', 'src/index.js': "import { Hono } from 'hono';\nimport { boats } from './boats.js';\nimport { crew } from './crew.js';\nconst app = new Hono();\napp.route('/', crew);\napp.route('/', boats);\nexport default app;\n", 'src/crew.js': `import { Hono } from 'hono';\nexport const crew = new Hono();\ncrew.use('/crew/*', async (c, next) => { if (!(await sessionOf(c.req.header('authorization')))) return c.json({ error: 'sign in' }, 401); await next(); });\ncrew.get('/crew/list', async (c) => c.json(await db.crew.findMany()));\n${file === 'crew' ? "crew.get('/boats', async (c) => c.json(await db.boats.findMany()));\ncrew.post('/boats', async (c) => c.json(await db.boats.create({ data: await c.req.json() })));\n" : ''}`, 'src/boats.js': `import { Hono } from 'hono';\nexport const boats = new Hono();\n${file === 'boats' ? "boats.get('/boats', async (c) => c.json(await db.boats.findMany()));\nboats.post('/boats', async (c) => c.json(await db.boats.create({ data: await c.req.json() })));\n" : ''}` });
  for (const [file, shown] of [['boats', /GET \/boats \(src\/boats\.js:3\), POST \/boats \(src\/boats\.js:4\)/], ['crew', /GET \/boats \(line 5\), POST \/boats \(line 6\)/]]) {
    const text = saidOf('deny-by-default', open(file), (f) => f.message);
    ok(`deny-by-default: an open route in ${file === 'crew' ? 'the same file is named by its line' : 'another file is named with that file'}`, shown.test(text), text);
  }
  // places: end
  saysOf('a server of a test alone is not the project\'s server', 'nosniff', { ...pkg, 'test/stub.test.js': node() }, 'hand test/stub.test.js:2');
  saysOf('a server of the app is', 'nosniff', { ...pkg, 'src/server.js': node() }, 'problem src/server.js:2');
  saysOf('a header another file names with a value is to be looked at', 'nosniff', { ...pkg, 'src/server.js': node(), 'src/headers.js': "export const SAFE = { 'X-Content-Type-Options': 'nosniff' };\n" }, 'hand src/server.js:2');
  saysOf('a header that is only read elsewhere is still missing', 'nosniff', { ...pkg, 'src/server.js': node(), 'src/look.js': "export const seen = (res) => res.headers.get('X-Content-Type-Options');\n" }, 'problem src/server.js:2');
  saysOf('a header a proxy sets, in a folder that no package.json covers', 'nosniff', { 'web/package.json': '{"name":"x"}', 'web/src/server.js': node(), 'proxy/Caddyfile': 'example.com {\n\theader {\n\t\tX-Content-Type-Options "nosniff"\n\t}\n\treverse_proxy web:3000\n}\n' }, 'hand web/src/server.js:2');
  saysOf('a file whose own function is called serve, listening on this machine alone', 'nosniff', { ...pkg, 'src/server.js': `${node('', "listen(3000, '127.0.0.1')")}\nasync function serve(work) { return work; }\nserve(1);\n` }, 'hand src/server.js:2');
  saysOf('a server that listens on this machine alone is to be looked at', 'nosniff', { ...pkg, 'src/server.js': node('', "listen(3000, '127.0.0.1')") }, 'hand src/server.js:2');
  saysOf('a server that sends only JSON needs no Referrer-Policy', 'referrer-policy', { ...pkg, 'src/server.js': "import { createServer } from 'node:http';\ncreateServer((req, res) => { res.end(JSON.stringify({ ok: true })); }).listen(3000);\n" }, 'hand src/server.js:2');
  saysOf('one that sends a page does', 'referrer-policy', { ...pkg, 'src/server.js': node() }, 'problem src/server.js:2');
  saysOf("base-uri 'self' keeps a base tag from another host", 'csp-missing', csp("default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"), '');
  const none = saidOf('csp-missing', csp("default-src 'self'; script-src 'nonce-abc' 'strict-dynamic'; object-src 'none'; frame-ancestors 'none'"));
  ok('csp-missing: a policy with a nonce and no base-uri is still a problem', /^problem vercel\.json:/.test(none), none);
}
{
  const app = (body) => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5' } }), 'src/login.js': body });
  saysOf('a cookie put on the request is not sent to a browser', 'cookie-flags', app("export function proxy(request) {\n  request.cookies.set('session', 'v');\n}\n"), 'hand src/login.js:2');
  saysOf('the same on the answer is', 'cookie-flags', app("export function login(req, res) {\n  res.cookie('session', token);\n}\n"), 'problem src/login.js:2');
  saysOf('only the prefix is missing', 'cookie-flags', app("export function login(req, res) {\n  res.cookie('session', token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });\n}\n"), 'hand src/login.js:2');
  {
    const told = (code) => saidOf('cookie-flags', app(code), (f) => `${f.message} | ${f.kerckhoffs.fix.note}`);
    const strict = told("export function login(req, res) {\n  res.cookie('session', token, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' });\n}\n");
    ok('cookie-flags: the advice names only what is missing, and loosens nothing that stands there', /Rename the cookie/.test(strict) && !/sameSite|secure: true|No script/i.test(strict.split(' | ')[1]), strict);
    const open = told("export function login(req, res) {\n  res.cookie('session', token, { secure: true, sameSite: 'lax', path: '/' });\n}\n");
    ok('cookie-flags: HttpOnly is advised with what it takes from the browser', /see first that none of the project's own does/.test(open) && /Set \{ httpOnly: true \}/.test(open), open);
    const session = told("import session from 'express-session';\napp.use(session({ name: 'sid', secret: s, cookie: { httpOnly: true, sameSite: 'lax' } }));\n");
    ok('cookie-flags: a session of Express is told with the proxy it has to trust before it is Secure', /trust proxy/.test(session) && !/trust proxy/.test(strict + open), session);
  }
  saysOf('HttpOnly is missing too', 'cookie-flags', app("export function login(req, res) {\n  res.cookie('session', token, { secure: true, sameSite: 'lax', path: '/' });\n}\n"), 'problem src/login.js:2');
  const cookieFrom = (options, more) => ({ 'package.json': '{"name":"x"}', 'src/login.ts': `import { base, kept } from './cookie-options';\nexport function login(req, res, given) {\n  res.cookie('theme', 'dark', ${options});\n}\n`, 'src/cookie-options.ts': more });
  const LAXLY = "export const base = (long) => ({ path: '/', sameSite: 'lax', maxAge: long });\nexport const kept = { path: '/', sameSite: 'strict' };\n";
  for (const from of ['base(9)', 'kept', '{ ...base(9), httpOnly: true }']) {
    saysOf(`cookie options from another file, ${from}, that set SameSite`, 'cookie-flags', cookieFrom(from, LAXLY), '');
    saysOf(`the same, ${from}, that do not`, 'cookie-flags', cookieFrom(from, LAXLY.replace(/, sameSite: '\w+'/g, '')), 'problem src/login.ts:3');
  }
  saysOf('cookie options that are handed over are said not to have been followed, and nothing else', 'cookie-flags', cookieFrom('given', LAXLY), 'hand src/login.ts:3', /with given, and what that holds was not followed: see that it gives SameSite\./);
  saysOf('a function handed over that only shares its name with one elsewhere', 'cookie-flags', cookieFrom('given(9)', `${LAXLY}export const given = (long) => ({ sameSite: 'lax', maxAge: long });\n`), 'hand src/login.ts:3', /was not followed/);
  saysOf('the same spread beside others', 'cookie-flags', cookieFrom('{ ...given, httpOnly: true }', LAXLY), 'hand src/login.ts:3', /names no SameSite itself: see whether what it spreads/);
  const whole = (line, type) => { return { 'package.json': '{"name":"x"}', 'src/named.ts': 'export const named = (o) => o;\n', 'src/serve.ts': `import { named } from './named';\nexport function serve(req, res, list${type}) {\n${line}\n  res.setHeader('Vary', 'Origin');\n}\n` }; };
  const SENT = "  if (origin && list.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);";
  const TEXT = "  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';\n";
  saysOf('the Origin is one of a list handed over, read behind typeof', 'cors-origin', whole(TEXT + SENT, ': string[]'), '');
  saysOf('the same of a text handed over, which a part of an origin is in', 'cors-origin', whole(TEXT + SENT, ': string'), 'hand src/serve.ts:4', /which origins that lets through was not followed\. See that it compares/);
  saysOf('what another function gives back is said not to have been followed', 'cors-origin', whole("  const origin = named(req.headers.origin);\n  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);", ''), 'hand src/serve.ts:4', /as named\(\) gives it, and which origins that lets through was not followed/);
  saysOf('the Origin as it is, with credentials', 'cors-origin', whole("  const origin = req.headers.origin;\n  res.setHeader('Access-Control-Allow-Origin', origin);\n  res.setHeader('Access-Control-Allow-Credentials', 'true');", ''), 'problem src/serve.ts:4', /no check of it against a list was found/);
  const corsWith = (origin, more = '') => ({ 'package.json': '{"name":"x"}', 'src/serve.ts': `import cors from 'cors';\nimport express from 'express';\nconst app = express();\napp.use(cors({ origin: ${origin}, credentials: true }));\n${more}` });
  saysOf('every origin only where it is not production', 'cors-origin', corsWith("process.env.NODE_ENV === 'production' ? false : true"), '');
  saysOf('every origin in production', 'cors-origin', corsWith("process.env.NODE_ENV === 'production' ? true : false || true"), 'hand src/serve.ts:4');
  for (const [what, origin, expected] of [
    ['closed by a list in production', "process.env.NODE_ENV === 'production' ? ['https://app.example'] : true", ''],
    ['a list in production that a setting fills', "process.env.NODE_ENV === 'production' ? [process.env.ORIGIN] : true", 'hand src/serve.ts:4'],
    ['production asked beside something else', "process.env.LOCKED && process.env.NODE_ENV === 'production' ? false : true", 'hand src/serve.ts:4'],
    ['one question inside another', "process.env.OPEN ? true : process.env.NODE_ENV === 'production' ? false : true", 'hand src/serve.ts:4'],
    ['a name that only ends like it', "settings.MY.NODE_ENV === 'production' ? false : true", 'hand src/serve.ts:4'],
  ]) saysOf(`every origin, ${what}`, 'cors-origin', corsWith(origin), expected);
  const laxly = (cookie, more = '', options = "{ sameSite: 'lax', httpOnly: true, secure: true }") => corsWith('true', `${more}app.post('/enter', (req, res) => { res.cookie('${cookie}', make(), ${options}); res.end(); });\n`);
  const whyHeld = (files) => saidOf('cors-origin', files, (f) => f.kerckhoffs?.byHand?.why ?? 'a problem');
  for (const [what, files, held] of [
    ['the cookie of the sign-in', laxly('session'), true],
    ['a cookie that is something else', laxly('last_visit'), false],
    ['a session library whose SameSite is not set', laxly('session', "import session from 'express-session';\napp.use(session({ secret: process.env.SECRET }));\n"), false],
    ['a cookie for every subdomain', laxly('session', '', "{ sameSite: 'lax', httpOnly: true, secure: true, domain: '.app.example' }"), false],
    ['a subdomain for each customer', laxly('session', "app.use((req, res, next) => { req.tenant = req.hostname.split('.')[0]; next(); });\n"), false],
  ]) ok(`cors-origin: a Lax cookie holds other sites back, ${what}`, /SameSite Lax/.test(whyHeld(files)) === held, whyHeld(files));
  const branch = (test) => whole(`  const origin = ${test} ? req.headers.origin : '';\n${SENT}`, ': string[]');
  saysOf('the Origin where there is one', 'cors-origin', branch('req.headers.origin'), '');
  saysOf('the Origin where something else is so', 'cors-origin', branch('req.query.open'), 'hand src/serve.ts:4');
  saysOf('cookie options a spread may take back', 'cookie-flags', cookieFrom("{ sameSite: 'lax', ...base(9) }", "export const base = (long) => ({ sameSite: false, maxAge: long });\nexport const kept = {};\n"), 'problem src/login.ts:3');
  saysOf('the same the other way round', 'cookie-flags', cookieFrom("{ ...base(9), sameSite: 'lax' }", "export const base = (long) => ({ sameSite: false, maxAge: long });\nexport const kept = {};\n"), '');
  saysOf('cookie options a spread that was not read may take back', 'cookie-flags', cookieFrom("{ sameSite: 'lax', ...given }", LAXLY), 'hand src/login.ts:3');
  saysOf('a function that gives back one of two', 'cookie-flags', cookieFrom('base(9)', "const plain = { path: '/' };\nexport const base = (long) => { if (long) return plain; return { sameSite: 'lax' }; };\nexport const kept = {};\n"), 'hand src/login.ts:3');
  const lamps = (route, more = '') => ({ 'package.json': '{"name":"lamps","type":"module","dependencies":{"hono":"4","stripe":"*","pg":"*","bcryptjs":"*"}}', 'src/index.ts': `import { Hono } from 'hono'\nimport { compare } from 'bcryptjs'\nimport pg from 'pg'\nconst db = new pg.Pool()\nconst app = new Hono()\n${more}${route}export default app\n` });
  const textOf = (check, files) => saidOf(check, files, (f) => f.message);
  const reads = (name, check, files, wanted, not = null) => { const text = textOf(check, files); ok(`${check}: says ${name}`, wanted.test(text) && !not?.test(text), text || 'nothing'); };
  const order = (test) => lamps(`app.post('/orders', async (c) => {\n  const { quantity } = await c.req.json()\n  ${test}\n  await db.query('insert into orders (quantity) values ($1)', [quantity])\n  return c.json({ ok: true })\n})\n`);
  reads('that both ends are open', 'input-bounds', order(''), /no check of both a lowest and a highest value was found/);
  reads('only that the highest value is open where the lowest is held', 'input-bounds', order("if (typeof quantity !== 'number' || quantity < 1) return c.json({ error: 'no' }, 400)"), /no check of a highest value was found/, /-3/);
  const elsewhere = (given) => order(`const { slip } = await c.req.json()\n  const told = look(${given})\n  if (!told.paid) return c.json({ error: 'no' }, 400)`);
  reads('nothing of a refusal that is about something else', 'input-bounds', elsewhere('slip'), /whether something on the way holds it between a lowest and a highest value was not judged/, /answers 400|no check of/);
  for (const given of ['slip, quantity', 'await c.req.json()', 'slip, c']) reads(`the refusal that may be about the number too (${given})`, 'input-bounds', elsewhere(given), /answers 400 before that: whether that is for a number/);
  const page = (body) => ({ 'package.json': '{"name":"a"}', 'public/a.html': `<html><body><div id="x"></div><script>\nconst esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');\nfunction row(d) {\n${body}\n}\nfetch('/reeds').then((r) => r.json()).then((d) => { document.getElementById('x').innerHTML = row(d); });\n</script></body></html>\n` });
  reads('that every piece goes through the escape', 'html-sink', page('  let s = `<b>${esc(d.name)}</b>`;\n  if (d.more) s += `<i>${esc(d.more)}</i>`;\n  return s;'), /all 2 pieces that row\(\) puts in go through such a function: see/);
  reads('the pieces of a builder that stands in the same function', 'html-sink', page('  const one = (m) => `<li>${esc(m.a)}${m.b}</li>`;\n  return `<ul>${esc(d.name)}${d.all.map(one).join("")}</ul>`;'), /these do not: `m\.b` \(line 4\)/, /all \d|map\(one\)/);
  reads('the one piece that does not', 'html-sink', page('  let s = `<b>${esc(d.name)}</b>`;\n  s += `<i>${d.more}</i>`;\n  return s;'), /of 2 pieces that row\(\) puts in, 1 goes through such a function, and these do not: `d\.more` \(line 5\)/, /all 2/);
  for (const [how, body] of [['added to a string', "  return '<b>' + esc(d.name) + d.more + '</b>';"], ['added by s = s + x', "  let s = '<b>' + esc(d.name);\n  s = s + d.more;\n  return s;"], ['put in a list', "  const s = ['<b>' + esc(d.name)];\n  s.push(d.more);\n  return s.join('');"], ['held in a name first', '  const t = d.more;\n  return `<b>${esc(d.name)}${t}</b>`;'], ['handed to another function with the list', "  const s = [`<b>${esc(d.name)}</b>`];\n  fill(s, d.more);\n  return s.join('');"], ['made by another function', '  const s = `<b>${esc(d.name)}</b>`;\n  return wrap(s, d.more);']]) reads(`no more than was read of a piece ${how}`, 'html-sink', page(body), /and these do not: /, /all \d pieces|the one piece/);
  reads('that the pieces of a list all go through it', 'html-sink', page("  const s = ['<b>' + esc(d.name)];\n  s.push(esc(d.more));\n  return s.join('');"), /all 2 pieces that row\(\) puts in go through/);
  reads('a piece that is joined on, and one behind a default', 'html-sink', page("  let s = '<b>' + esc(d.name) + d.a + '</b>';\n  s += d.more || '-';\n  return s;"), /these do not: `d\.a` \(line 4\), `d\.more` \(line 5\)/, /all \d/);
  const done = (srv) => ({ 'package.json': '{"name":"a","dependencies":{"react":"19.0.0","@tanstack/react-query":"5.0.0"}}', 'client/Done.tsx': "import { useQuery } from '@tanstack/react-query';\nexport function Done() {\n  const { data } = useQuery({ queryKey: ['x'], queryFn: load });\n  const go = () => { window.location.href = data.successUrl; };\n  return <button onClick={go}>On</button>;\n}\n", 'server/buy.ts': srv });
  reads('the function that by its name looks at the address', 'unsafe-url-scheme', done("export function assertAllowedSuccessUrl(url) {\n  if (!url) throw new Error('no');\n}\n"), /by its name assertAllowedSuccessUrl\(\) at server\/buy\.ts:1 looks at it: see whether everything that is stored there goes through that/);
  const askedBy = (test) => done(`export function assertAllowedSuccessUrl(url) {\n  const u = new URL(url);\n  if (${test}) throw new Error('no');\n}\n`);
  reads('what it asks, with two addresses in it', 'unsafe-url-scheme', askedBy("u.protocol !== 'https:' && u.protocol !== 'http:'"), /looks at it and refuses where `u\.protocol !== 'https:' && u\.protocol !== 'http:'` \(line 3\)/, /looks like a key/);
  reads('that a part is not shown where it looks like a key', 'unsafe-url-scheme', askedBy("u.protocol !== 'https:' || u.hash !== 'k9Lm2QxTr7Vw4Zp1'"), /refuses where something at line 3 \(a part of the line isn't shown, because it looks like a key\)/, /k9Lm2/);
  reads('nothing of a function that is not named for a check', 'unsafe-url-scheme', done('export function makeSuccessUrl(x) { return x; }\n'), /what the server puts there was not followed\./, /by its name/);
  const pays = (call) => lamps(`app.post('/orders/:id/paid', async (c) => {\n  ${call}\n  await db.query("update orders set status = 'paid' where id = $1", [c.req.param('id')])\n  return c.json({ ok: true })\n})\n`);
  const through = (call) => { const files = pays(call); return { ...files, 'src/index.ts': `import { gateway } from '@lamps/gateway'\n${files['src/index.ts']}` }; };
  reads('which call of the project said that it is paid', 'flow-order', through("const pix = await gateway.checkPix(c.req.param('id'))\n  if (pix.status !== 'PAID') return c.json({ error: 'no' }, 402)"), /marks something as paid .*what checkPix\(\) answers \(src\/index\.ts:\d+\) says that it is paid/, /no lookup of the payment/);
  reads('of a request that says so itself', 'flow-order', through("const pix = await c.req.json()\n  if (pix.status !== 'PAID') return c.json({ error: 'no' }, 402)"), /marks something as paid/, /answers/);
  reads('of a call whose answer is not looked at', 'flow-order', through("const pix = await gateway.checkPix(c.req.param('id'))\n  if (!pix) return c.json({ error: 'no' }, 402)"), /marks something as paid/, /says that it is paid/);
  reads('that no payment was looked up', 'flow-order', pays(''), /no lookup of the payment/);
  reads('that the payment is taken, where it is, and its answer not looked at', 'flow-order', pays("await fetch(`https://api.pay.example/v2/checkout/orders/${c.req.query('token')}/capture`, { method: 'POST' })"), /looks like a call to take the payment, and no test of what it answers was seen/, /no lookup of the payment/);
  const shop = (body, more = '') => ({ 'package.json': '{"name":"shop","dependencies":{"express":"5","stripe":"*","knex":"*"}}', 'src/shop.js': `const express = require('express')\nconst db = require('./db')\n${more}const router = express.Router()\nrouter.post('/checkout/order', async (req, res) => {\n${body}\n  res.json({ ok: true })\n})\nmodule.exports = router\n`, 'src/db.js': "module.exports = require('knex')({})\n" });
  const gift = (test, write) => shop(`  const { gift, id } = req.body\n  const order = await db('orders').where({ id }).first()\n  if (${test}) {\n    ${write}\n  }`);
  for (const [what, files, expected, text] of [
    ['a new row for an amount of 0', gift('gift === 0', "await db('orders').insert({ amount: gift, status: 'paid' })"), 'hand src/shop.js:4', /a new row whose amount is 0/],
    ['the same where the 0 is only one of two ways', gift('gift === 0 || order.free', "await db('orders').insert({ amount: gift, status: 'paid' })"), 'problem src/shop.js:4'],
    ['a new row for another amount than the one that is 0', gift('gift === 0', "await db('orders').insert({ amount: order.total, status: 'paid' })"), 'problem src/shop.js:4'],
    ['an order that was there, where the request says 0', gift('gift === 0', "await db('orders').where({ id }).update({ status: 'paid' })"), 'problem src/shop.js:4'],
    ['an order that was there, whose own total is 0', gift('order.total === 0', "await db('orders').where({ id }).update({ status: 'paid' })"), 'hand src/shop.js:4', /only where total is 0/],
  ]) saysOf(`paid, ${what}`, 'flow-order', files, expected, text);
  const told = (check, from = 'req.body') => shop(`  ${check}\n  let event\n  event = ${from}\n  const [kind, outcome] = event.type.split('.')\n  if (kind !== 'payment_intent') return res.status(400).end()\n  await db('orders').where({ intent: event.data.object.id }).update({ status: outcome })`, "const stripe = require('stripe')(process.env.STRIPE_KEY)\n");
  saysOf('the state of a payment as an unsigned event says it', 'flow-order', told(''), 'problem src/shop.js:5', /sets the state of a payment to what the body of the request says \(src\/shop\.js:11\)/);
  saysOf('the same with its check commented out', 'flow-order', told("// stripe.webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], process.env.STRIPE_SECRET)"), 'problem src/shop.js:5');
  saysOf('the same of an event whose signature was checked', 'flow-order', told('', "stripe.webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], process.env.STRIPE_SECRET)"), '');
  saysOf('a state the body names where nothing is a payment', 'flow-order', { ...told(''), 'src/shop.js': told('')['src/shop.js'].replace("'payment_intent'", "'lamp'") }, '');
  const post = (path, body, more = '') => ({ 'package.json': '{"name":"shop","dependencies":{"express":"5","jsonwebtoken":"9","bcrypt":"5"}}', 'src/shop.js': `const express = require('express')\nconst jwt = require('jsonwebtoken')\nconst db = require('./db')\n${more}const router = express.Router()\nrouter.post('${path}', async (req, res) => {\n${body}\n  res.json({ ok: true })\n})\nmodule.exports = router\n`, 'src/db.js': 'module.exports = {}\n' });
  const limitless = (name, files, expected, want, not) => {
    saysOf(name, 'auth-rate-limit', files, `${expected} src/shop.js:5`, want);
    if (not) ok(`auth-rate-limit: ${name}, and says no more`, !not.test(saidOf('auth-rate-limit', files, (f) => f.message)));
  };
  limitless('a session that is a talk, whose body is handed on whole', post('/sessions/:id/clone', '  await db.clone(req.params.id, req.body)'), 'hand', /has the word sessions in its address/, /is a part of signing in, and/);
  limitless('a session that takes a password', post('/sessions', '  const { email, password } = req.body\n  await db.check(email, password)'), 'problem', /try passwords/);
  limitless('a session that is opened for a person, whose body is handed on whole', post('/sessions', '  const user = await db.find(req.body)\n  req.session.userId = user.id'), 'problem');
  limitless('a refresh that makes a token, whose body is handed on whole', post('/refresh', '  const user = await db.find(req.body)\n  res.cookie("sid", jwt.sign({ id: user.id }, process.env.KEY))'), 'problem');
  limitless('a code of another service', post('/login/:provider', '  const { code } = req.body\n  await db.exchange(req.params.provider, code)'), 'hand', /sign-in through another service/, /try (?:codes|passwords)/);
  limitless('a code that is sent by phone, beside the name of another service', post('/login/:provider/verify-otp', '  const { phone, code } = req.body\n  await db.exchange(phone, code)'), 'problem', /try codes/);
  limitless('a password beside the name of another service', post('/login/:provider', '  const { email, password } = req.body\n  await db.check(req.params.provider, email, password)'), 'problem', /try passwords/);
  limitless('a sign-in that asks for no proof', post('/login', '  const { email } = req.body\n  req.session.user = await db.find(email)'), 'hand', /nothing it is sent was seen to be a secret/, /try passwords/);
  limitless('a sign-in that is sent a password beside the address', post('/login', '  const { email, password } = req.body\n  req.session.user = await db.find(email, password)'), 'problem', /try passwords/);
  const keyed = (path) => post(path, "  await limiter.consume(req.headers['x-forwarded-for'])\n  await db.keep(req.body.password)", "const { RateLimiterMemory } = require('rate-limiter-flexible')\nconst limiter = new RateLimiterMemory({ points: 5, duration: 60 })\n");
  const grades = (path) => saidOf('limiter-spoofable-key', keyed(path), (f) => f.severity);
  ok('limiter-spoofable-key: an error where the limit guards a sign-in', grades('/login') === 'error', grades('/login'));
  ok('limiter-spoofable-key: a warning where all it guards is how often a thing is sent', grades('/reports') === 'warning', grades('/reports'));
  const action = (schema) => ({ 'package.json': '{"name":"shop","dependencies":{"next":"15"}}', 'app/verify/actions.ts': `'use server';\nimport { schema, signIn } from './lib';\nexport async function verifyEmailAction(form: FormData) {\n  const result = schema.safeParse(Object.fromEntries(form));\n  const { ${schema} } = result.data;\n  return signIn({ ${schema} });\n}\n`, 'app/verify/lib.ts': 'export const schema = null as any;\nexport const signIn = async (o: any) => fetch("https://api.example.com/in", { method: "POST", body: JSON.stringify(o) });\n' });
  saysOf('an action sent a password beside a code', 'auth-rate-limit', action('email, password, code'), 'problem app/verify/actions.ts:3', /try passwords/);
  const passesOn = (more = '') => ({ 'package.json': '{"name":"shop","dependencies":{"next":"15","ky":"1"}}', 'lib/api.ts': "import ky from 'ky';\nexport const api = ky.create({ prefixUrl: process.env.API_URL });\n", 'lib/sign-in.ts': "import { api } from './api';\nexport async function signIn(body) {\n  return api.post('sessions', { json: body }).json();\n}\n", 'app/login/actions.ts': `'use server';\nimport { signIn } from '../../lib/sign-in';\n${more ? "import bcrypt from 'bcrypt';\n" : ''}export async function loginAction(form: FormData) {\n  const { email, password } = Object.fromEntries(form);\n  ${more}return signIn({ email, password });\n}\n` });
  reads('of an action that passes a password on where the limit belongs', 'auth-rate-limit', passesOn(), /passes what it is sent on to an API \(lib\/sign-in\.ts:3\)/, /try passwords/);
  ok('auth-rate-limit: such an action is a warning', saidOf('auth-rate-limit', passesOn(), (f) => f.severity) === 'warning');
  ok('auth-rate-limit: one that compares the password itself is an error', saidOf('auth-rate-limit', passesOn('if (!(await bcrypt.compare(password, await hashOf(email)))) return;\n  '), (f) => f.severity) === 'error');
  for (const [path, grade] of [['/register', 'warning'], ['/login', 'error']]) ok(`auth-rate-limit: ${path} is ${grade}`, saidOf('auth-rate-limit', post(path, '  const { email, password } = req.body\n  await db.add(email, password)'), (f) => f.severity) === grade);
  saysOf('an action sent a code alone', 'auth-rate-limit', action('email, code'), 'problem app/verify/actions.ts:3', /try codes/);
  const counted = (key, more = '') => ({ 'package.json': '{"name":"lamps","dependencies":{"fastify":"5","@fastify/rate-limit":"10"}}', 'src/index.ts': `import Fastify from 'fastify'\nimport rateLimit from '@fastify/rate-limit'\nconst app = Fastify({ ${more} })\nawait app.register(rateLimit, { max: 5, timeWindow: 60000${key} })\napp.post('/login', async (req) => {\n  const { password } = req.body as any\n  return { ok: password === process.env.DOOR }\n})\nawait app.listen({ port: 3000 })\n` });
  reads('the setting that hands the address to the sender', 'limiter-spoofable-key', counted('', 'trustProxy: true'), /because trustProxy is on \(src\/index\.ts:3\)/, /limits by the address of/);
  reads('a header read in the code, and no setting', 'limiter-spoofable-key', counted(", keyGenerator: (req) => String(req.headers['x-forwarded-for'])"), /limits by the header x-forwarded-for/, /trustProxy is on/);
  const heldBy = (who, more = {}) => ({ 'package.json': '{"name":"a","type":"module","dependencies":{"hono":"4.6.0"}}', 'src/who.ts': who, 'src/a.ts': "import { Hono } from 'hono';\nimport { who } from './who';\nimport { send } from './send';\nconst hits = new Map();\nconst over = (k) => { const n = (hits.get(k) ?? 0) + 1; hits.set(k, n); return n > 5; };\nconst app = new Hono();\nconst limit = async (c, next) => {\n  if (over(who(c))) return c.json({}, 429);\n  await next();\n};\napp.post('/login', limit, async (c) => {\n  const { email, password } = await c.req.json();\n  return c.json(await send(email, password));\n});\nexport default app;\n", ...more });
  reads('where the header is read, and not the one beside it that nothing counts by', 'limiter-spoofable-key', heldBy("// x-forwarded-for\nexport function spare(c) { return c.req.header('x-real-ip'); }\nexport function who(c) {\n  return c.req.header('x-forwarded-for') ?? 'one';\n}\n"), /src\/a\.ts:8; that header is named at src\/who\.ts:4\)/, /who\.ts:[12]\b/);
  reads('each place where two read it, and picks none', 'limiter-spoofable-key', heldBy("export function who(c) {\n  return c.req.header('x-forwarded-for') ?? 'one';\n}\n", { 'src/log.ts': "export const from = (c) => c.req.header('x-forwarded-for');\n" }), /named at src\/log\.ts:1, src\/who\.ts:2, and which of them it goes by was not told\)/);
  const sendsOn = (more) => ({ 'package.json': '{"name":"a","type":"module","dependencies":{"hono":"4.6.0"}}', 'src/a.ts': `import { Hono } from 'hono';\nimport { fill } from './gone';\nconst app = new Hono();\nconst place = { home: '/start' };\nfill(place);\n${more}\napp.get('/out', (c) => c.redirect(place.home));\nexport default app;\n` });
  reads('where an address is written', 'unsafe-url-scheme', sendsOn(''), /is written in the code or made by it \(at src\/a\.ts:4\), but what holds it is handed on at src\/a\.ts:5/);
  reads('that it starts with the request where one route writes it, for all that is written in the code', 'unsafe-url-scheme', sendsOn("app.post('/set', async (c) => { place.home = c.req.query('to'); return c.json({}); });"), /starts with the request \(src\/a\.ts:6\)/, /is written in the code/);
  const behindSetting = (key) => ({ 'package.json': '{"name":"lamps","dependencies":{"hono":"4","hono-rate-limiter":"0.4"}}', 'src/index.ts': `import { Hono } from 'hono'\nimport { rateLimiter } from 'hono-rate-limiter'\nconst app = new Hono()\napp.use(rateLimiter({ windowMs: 60000, limit: 5, keyGenerator: (c) => ${key} }))\napp.post('/login', async (c) => {\n  const { password } = await c.req.json()\n  return c.json({ ok: password === process.env.DOOR })\n})\nexport default app\n` });
  const SENT_BY = "(c.req.header('x-forwarded-for') ?? '').split(',')[0]";
  reads('a header read only where a setting says so', 'limiter-spoofable-key', behindSetting(`(process.env.TRUST_PROXY === 'true' ? ${SENT_BY} : 'one')`), /reads the header only where TRUST_PROXY is set/, /trustProxy is on/);
  reads('a header read whatever a setting says', 'limiter-spoofable-key', behindSetting(`(process.env.TRUST_PROXY === 'true' ? ${SENT_BY} : ${SENT_BY})`), /limits by the header x-forwarded-for/, /only where TRUST_PROXY/);
  const inHand = (path, text) => ({ ...lamps(''), 'src/index.ts': `import { Hono } from 'hono'\nimport { Pool } from 'pg'\nimport { requireAdmin } from './guards'\nconst db = new Pool()\nconst app = new Hono()\n${path}\n  const { role, userId } = await c.req.json()\n  ${text}\n  return c.json({ ok: true })\n})\nexport default app\n`, 'src/guards.ts': "export const requireAdmin = async (c) => { console.log(c.req.path); return null }\n" });
  const PROMOTE = "await db.query('update members set role = $1 where id = $2', [role, c.req.param('id')])";
  reads('which guard the handler asks at its top', 'client-derived-value', inHand("app.put('/members/:id', async (c) => {\n  const no = await requireAdmin(c); if (no) return no", PROMOTE), /requireAdmin stands in front \(src\/index\.ts:7\)/, /No check/);
  reads('of a guard that is asked only after the write that none stood before it', 'client-derived-value', inHand("app.put('/members/:id', async (c) => {", `${PROMOTE}\n  await requireAdmin(c)`), /No check that the sender may choose it was found before that/, /stands in front/);
  reads('that an owner picks the rows', 'client-derived-value', inHand("app.delete('/notes/:id', async (c) => {", "await db.query('delete from notes where id = $1 and user_id = $2', [c.req.param('id'), userId])"), /picks the rows it changes by userId/, /writes userId/);
  reads('that an owner is written', 'client-derived-value', inHand("app.put('/notes/:id', async (c) => {", "await db.query('update notes set user_id = $2 where id = $1', [c.req.param('id'), userId])"), /writes userId/, /picks the rows/);
  reads('that an owner a service calls back with comes from the record', 'client-derived-value', inHand("app.put('/webhooks/notes/:id', async (c) => {", "await db.query('update notes set user_id = $2 where id = $1', [c.req.param('id'), userId])"), /Take the owner from the record that was made/, /from the session/);
  reads('that an owner on a route for people comes from the session', 'client-derived-value', inHand("app.put('/notes/:id', async (c) => {", "await db.query('update notes set user_id = $2 where id = $1', [c.req.param('id'), userId])"), /Take the owner from the session/, /from the record that was made/);
  const LOGIN_BODY = '  const { email, password } = req.body\n  await db.check(email, password)';
  const named = (limit) => { const files = post('/login', LOGIN_BODY); return { ...files, 'src/shop.js': files['src/shop.js'].replace("'/login', ", `'/login', ${limit}`) }; };
  reads('not that none was found where a layer is named for one', 'auth-rate-limit', named('loginLimiter, '), /^(?!.*no rate limit was found)/, /no rate limit was found/);
  reads('that none was found where there is no such layer', 'auth-rate-limit', named('audit, '), /no rate limit was found/);
  reads('of a log-in that reads an address alone that no password was seen', 'auth-rate-limit', lamps("app.post('/dev/login', async (c) => {\n  const { email } = await c.req.json()\n  const { rows } = await db.query('select id from members where email = $1', [email])\n  return c.json({ token: rows[0].id })\n})\n"), /No password, code or token was seen/, /try passwords/);
  // Something turns callers away before it, and what for was not judged: said in both readers.
  const gate = (status, test = 'body.size > 9') => `if (${test}) return c.json({ error: 'no' }, ${status})`;
  const asked = (path, first, write) => lamps(`app.post('${path}', async (c) => {\n  const body = await c.req.json()\n  ${first}\n  ${write}\n  return c.json({ ok: true })\n})\n`);
  const older = (path, first, write) => post(path, `  ${first}\n  ${write}`);
  const turn = (status) => `if (req.body.size > 9) return res.status(${status}).end()`;
  for (const [check, status, late, said, none, follow_, old] of [
    ['client-derived-value', 403, 404, 'a value the sender may not choose', /No check that the sender may choose it/, "await db.query('insert into orders (total) values ($1)', [body.total])", "await db.insert({ total: req.body.total })"],
    ['input-bounds', 400, 404, 'a number that is too low or too high', /no check of both a lowest and a highest/, "await db.query('insert into orders (quantity) values ($1)', [body.quantity])", "await db.insert({ total: 3 * req.body.quantity })"],
    ['mass-assignment', 400, 404, "a field that is not the sender's to set", /nothing that takes the fields out/, null, "await db.insert(req.body)"],
  ]) for (const [reader, make, turned, write] of [['followed', asked, gate, follow_], ['read', older, turn, old]]) if (write) {
    const at = reader === 'followed' ? 'src\\/index\\.ts:\\d+' : 'src\\/shop\\.js:6';
    reads(`what is refused before it, where the route is ${reader}`, check, make('/orders', turned(status), write), new RegExp(`${at} answers ${status} before that.*whether that is for ${said}`), none);
    reads(`that none was found where nothing is refused, and the route is ${reader}`, check, make('/orders', '', write), none, /answers \d+ before/);
    reads(`that none was found where the refusal comes after, and the route is ${reader}`, check, make('/orders', '', `${write}\n  ${turned(status)}`), none, /answers \d+ before/);
  }
  reads('who is turned away before a paid call', 'costly-unlimited', post('/ask', `  ${turn(403)}\n  await openai.chat.completions.create({ model: 'x', messages: [] })`, "const OpenAI = require('openai')\nconst openai = new OpenAI()\n"), /no rate limit was found before that\. src\/shop\.js:\d+ answers 403 before it/);
  reads('which answer of 429 stands before a paid call', 'costly-unlimited', asked('/ask', gate(429), "await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: JSON.stringify(body) })"), /src\/index\.ts:\d+ answers 429 before that: whether that holds back/, /no rate limit was found/);
  reads('of a status that is only compared nothing', 'costly-unlimited', post('/ask', "  if (req.body.size === 403) await db.log()\n  await openai.chat.completions.create({ model: 'x', messages: [] })", "const OpenAI = require('openai')\nconst openai = new OpenAI()\n"), /no rate limit was found before that\. With none/, /answers 403/);
  const signs = (path) => lamps(`app.post('${path}', async (c) => {\n  const { password } = await c.req.json()\n  const { rows } = await db.query('select * from lamps where id = $1', [c.req.param('id') ?? 1])\n  if (!(await compare(password, rows[0].password_hash))) return c.json({ error: 'no' }, 401)\n  return c.json({ ok: true })\n})\n`);
  reads('what a sign-in can be used for', 'auth-rate-limit', signs('/login'), /POST \/login is a part of signing in, and no rate limit was found .* a script can try passwords/);
  reads('of another route only that it compares a password', 'auth-rate-limit', signs('/lamps/:id'), /POST \/lamps\/:id compares a password or a code/, /signing in/);
  const visits = (sql) => ({ 'package.json': '{"name":"lamps","type":"module","dependencies":{"hono":"4","pg":"*"}}', 'src/index.ts': `import { Hono } from 'hono'\nimport { getCookie } from 'hono/cookie'\nimport pg from 'pg'\nconst db = new pg.Pool()\nconst app = new Hono()\napp.get('/lamps', async (c) => {\n  const { rows } = await db.query('select user_id from sessions where id = $1', [getCookie(c, 'sid')])\n  if (!rows.length) return c.json({ error: 'sign in' }, 401)\n  await db.query(${JSON.stringify(sql)}, [rows[0].user_id])\n  return c.json([])\n})\nexport default app\n` });
  for (const [what, sql, expected] of [
    ['notes when somebody was last here', 'insert into visits (user_id, last_seen_at) values ($1, now()) on conflict (user_id) do update set last_seen_at = now()', ''],
    ['notes that and a name', "insert into visits (user_id, name, last_seen_at) values ($1, 'x', now()) on conflict (user_id) do update set last_seen_at = now()", 'hand src/index.ts:6'],
    ['puts in a vote', 'insert into votes (user_id, lamp_id, updated_at) values ($1, 7, now()) on conflict (user_id, lamp_id) do update set updated_at = now()', 'hand src/index.ts:6'],
    ['puts off the end of a session that is used', "update sessions set last_seen_at = now(), expires_at = now() + interval '1 day' where user_id = $1", ''],
    ['puts off the end of something else', "update plans set updated_at = now(), expires_at = now() + interval '1 year' where user_id = $1", 'hand src/index.ts:6'],
  ]) saysOf(`a GET that ${what}`, 'csrf', visits(sql), expected);
  const counts = (step) => ({ ...lamps(`app.post('/lamps', async (c) => {\n  if (kept(c.req.header('x-berth') ?? '')) return c.json({ error: 'no' }, 403)\n  return c.json({ ok: true })\n})\n`, "import { kept } from './kept'\n"), 'src/kept.ts': `const all = new Map<string, { at: number; seen: number }>()\nexport function kept(name: string) {\n  const one = all.get(name) ?? { at: Date.now(), seen: 0 }\n  ${step}\n}\n` });
  saysOf('a count of its own that turns away with a 403', 'limiter-spoofable-key', counts('one.seen += 1\n  all.set(name, one)\n  return one.seen > 20'), 'hand src/index.ts:7');
  saysOf('how old something kept is', 'limiter-spoofable-key', counts('return (Date.now() - one.at) / 1000 > 300'), '');
  const enters = (route, more = '') => ({ 'package.json': '{"name":"lamps","type":"module","dependencies":{"hono":"4","pg":"*"}}', 'src/index.ts': `import { Hono } from 'hono'\nimport { getCookie, setCookie } from 'hono/cookie'\nimport pg from 'pg'\nconst db = new pg.Pool()\nconst app = new Hono()\napp.post('/enter', async (c) => {\n  const { rows } = await db.query('insert into sessions (user_id) select id from users where secret = $1 returning id', [(await c.req.json()).secret])\n  setCookie(c, 'sid', rows[0].id, { httpOnly: true, secure: true, sameSite: 'Lax'${more} })\n  return c.json({ ok: true })\n})\napp.${route}('/lamps', async (c) => {\n  const { rows } = await db.query('select user_id from sessions where id = $1', [getCookie(c, 'sid')])\n  if (!rows.length) return c.json({ error: 'sign in' }, 401)\n  await db.query('delete from lamps where user_id = $1', [rows[0].user_id])\n  return c.json({ ok: true })\n})\nexport default app\n` });
  saysOf('a POST behind a Lax cookie', 'csrf', enters('post'), '');
  for (const [what, files] of [['a GET', enters('get')], ['a route for every method', enters('all')], ['a POST, the cookie sent to every subdomain', enters('post', ", domain: '.lamps.example'")]]) ok(`csrf: ${what} behind a Lax cookie is still said`, /^(?:hand|problem) /.test(saidOf('csrf', files, (f) => `${f.severity === 'info' ? 'hand' : 'problem'} ${f.message}`)), 'nothing');
  const kept = (more) => ({ 'package.json': '{"name":"lamps","type":"module","dependencies":{"hono":"4","pg":"*","better-auth":"*"}}', 'src/index.ts': `import { Hono } from 'hono'\nimport { betterAuth } from 'better-auth'\nimport pg from 'pg'\nconst db = new pg.Pool()\nconst auth = betterAuth({ database: db${more} })\nconst app = new Hono()\napp.post('/lamps', async (c) => {\n  const session = await auth.api.getSession({ headers: c.req.raw.headers })\n  if (!session) return c.json({ error: 'sign in' }, 401)\n  await db.query('delete from lamps where user_id = $1', [session.user.id])\n  return c.json({ ok: true })\n})\nexport default app\n` });
  saysOf('a library whose own cookie is Lax', 'csrf', kept(''), '');
  ok('csrf: the same cookie sent to every subdomain is still said', !!saidOf('csrf', kept(', advanced: { crossSubDomainCookies: { enabled: true } }'), (f) => f.message), 'nothing');
  const mounts = (from, use) => ({ 'package.json': '{"name":"all","workspaces":["core","web"]}', 'core/package.json': '{"name":"@lamps/core","dependencies":{"hono":"4"}}', 'core/src/limits.ts': "import { rateLimit } from './made'\nexport const lampLimit = rateLimit({ max: 5 })\n", 'core/src/made.ts': "export const rateLimit = ({ max }) => { const seen = new Map(); return async (c, next) => { const n = (seen.get('all') ?? 0) + 1; seen.set('all', n); if (n > max) return c.json({ error: 'later' }, 429); await next() } }\n", 'core/src/index.ts': "import { Hono } from 'hono'\nexport const core = new Hono()\ncore.get('/core', (c) => c.json({ ok: true }))\n", 'web/package.json': '{"name":"@lamps/web","dependencies":{"hono":"4","@lamps/core":"*"}}', 'web/src/index.ts': `import { Hono } from 'hono'\nimport { lampLimit } from '${from}'\nconst app = new Hono()\n${use}app.post('/lamps', (c) => c.json({ ok: true }))\nexport default app\n` });
  const unmounted = (files) => saidOf('limiter-unmounted', files, (f) => f.message);
  ok('limiter-unmounted: a limiter another package brings in and mounts is used', !/defines the limiter/.test(unmounted(mounts('@lamps/core/src/limits', "app.use('/lamps', lampLimit)\n"))), unmounted(mounts('@lamps/core/src/limits', "app.use('/lamps', lampLimit)\n")));
  for (const [what, files] of [['brings in and leaves', mounts('@lamps/core/src/limits', '')], ['has of its own by that name', mounts('./limits', "app.use('/lamps', lampLimit)\n")]]) ok(`limiter-unmounted: one that another package ${what} is not`, /defines the limiter lampLimit/.test(unmounted(files)), unmounted(files) || 'nothing');
  const asks = (at) => lamps(`app.post('/lamps/tell', async (c) => {\n  const { text } = await c.req.json()\n  await fetch(${at}, { method: 'POST', body: JSON.stringify({ text }) })\n  return c.json({ ok: true })\n})\n`, "import { wrap } from 'wrapped'\n");
  reads('of an address beside that of a paid service only that', 'costly-unlimited', asks("wrap({ mail: 'https://api.resend.com/emails' }).lampUrl"), /did not judge .* is kept beside that of a paid API, and which of them it calls could not be told/, /\), and no rate limit was found/);
  reads('of a paid service that it is one', 'costly-unlimited', asks("'https://api.resend.com/emails'"), /calls a paid API/, /same place/);
  const looks = (where) => ({ 'package.json': '{"name":"lamps","type":"module","dependencies":{"hono":"4","@prisma/client":"*"}}', 'src/index.ts': `import { Hono } from 'hono'\nimport { PrismaClient } from '@prisma/client'\nconst prisma = new PrismaClient()\nconst app = new Hono()\napp.post('/lamps/open', async (c) => {\n  const { id, pin } = await c.req.json()\n  const lamp = await prisma.lamp.findFirst({ where: ${where} })\n  return lamp ? c.json(lamp) : c.json({ error: 'no' }, 404)\n})\nexport default app\n` });
  saysOf('a code that is looked up', 'auth-rate-limit', looks('{ id, pin }'), 'hand src/index.ts:5');
  const gives = (before) => lamps(`app.put('/members/:id', ${before}async (c) => {\n  const { role } = await c.req.json()\n  await db.query('update members set role = $1 where id = $2', [role, c.req.param('id')])\n  return c.json({ ok: true })\n})\n`, "import { requireAdmin } from './guards'\n");
  reads('which guard stands in front', 'client-derived-value', { ...gives('requireAdmin, '), 'src/guards.ts': "export const requireAdmin = async (c, next) => { console.log(c.req.path); await next() }\n" }, /requireAdmin stands in front \(src\/index\.ts:7\), and whether it lets by only those/, /No check/);
  reads('that none was found', 'client-derived-value', gives(''), /No check that the sender may choose it was found before that/);
  const held = signs('/lamps/:id');
  held['src/index.ts'] = held['src/index.ts'].replace("'/lamps/:id', async", "'/lamps/:id', ipLimiter(), async").replace("import pg", "import { ipLimiter } from './limits'\nimport pg");
  held['src/limits.ts'] = "export const ipLimiter = () => async (c, next) => { console.log(c.req.header('x-forwarded-for')); await next() }\n";
  reads('which limiter runs on the way', 'auth-rate-limit', held, /ipLimiter stands before it \(src\/index\.ts:7\)\. How many tries it lets by/, /no rate limit was found/);
  const answers = lamps(`app.put('/members/:id', async (c) => {\n  const { role } = await c.req.json()\n  const [kept] = await db.update(members).set({ role }).where(eq(members.id, c.req.param('id'))).returning()\n  return c.json({ seal: seal(kept.seal) })\n})\n`, "import { drizzle } from 'drizzle-orm/node-postgres'\nimport { eq } from 'drizzle-orm'\nimport { pgTable, text } from 'drizzle-orm/pg-core'\nimport { seal } from './seal'\nconst members = pgTable('members', { id: text('id'), role: text('role'), seal: text('seal') })\n").valueOf();
  answers['src/index.ts'] = answers['src/index.ts'].replace(/const db = .*/, 'const db = drizzle(process.env.DATABASE_URL)');
  answers['src/seal.ts'] = 'export function seal(text: string) {\n  return text.slice(0, 4)\n}\n';
  reads('the line of the write, not of what is done with its answer', 'client-derived-value', answers, /\(src\/index\.ts:\d+\)/, /src\/seal\.ts/);
  saysOf('a Map of this scope is no cookie jar', 'cookie-flags', app("export function keep() {\n  const cookies = new Map();\n  cookies.set('session', 'v');\n}\n"), '');
  saysOf('a Map of another function by the same name', 'cookie-flags', app("function keep() {\n  const cookieStore = new Map();\n  return cookieStore;\n}\nexport async function login() {\n  cookieStore.set('session', 'v');\n}\n"), 'problem src/login.js:6');
  saysOf('the cookies of an answer, beside a Map of that name', 'cookie-flags', app("const cookies = new Map();\nexport function login(response) {\n  response.cookies.set('session', 'v');\n}\n"), 'problem src/login.js:3');
  saysOf('the same behind ?.', 'cookie-flags', app("const cookies = new Map();\nexport function login(response) {\n  response?.cookies?.set('session', 'v');\n}\n"), 'problem src/login.js:3');
  saysOf('a store of the framework inside, a Map outside', 'cookie-flags', app("const cookieStore = new Map();\nexport async function login() {\n  const cookieStore = await cookies();\n  cookieStore.set('session', 'v');\n}\n"), 'problem src/login.js:4');
  for (const [name, params, line] of [
    ['a parameter taken out of an object', '{ cookies }', ''],
    ['one taken out under another name', '{ jar: cookies }', ''],
    ['one with a default', '{ cookies = fallback }', ''],
    ['one taken out of a list', '[, cookies]', ''],
    ['a const taken out of an object', 'event', 'const { cookies } = event;'],
    ['a const taken out of a list', 'event', 'const [cookies] = event;'],
  ]) saysOf(`${name}, beside a Map of that name`, 'cookie-flags', app(`const cookies = new Map();\nexport function login(${params}) {\n  ${line} cookies.set('session', 'v');\n}\n`), 'problem src/login.js:3');
  saysOf('a Map that is given another value later', 'cookie-flags', app("let cookies = new Map();\nexport function login(event) {\n  cookies = event.cookies; cookies.set('session', 'v');\n}\n"), 'problem src/login.js:3');
  saysOf('a parameter that is a Map', 'cookie-flags', { 'package.json': '{"name":"x"}', 'src/a.ts': "export function keep(cookies: Map<string, string>): void {\n  cookies.set('session', 'v');\n}\n" }, 'hand src/a.ts:2');
}
{
  const echo = (test, extra = '') => ({ 'src/server.js': `${extra}export function handle(req, res) {\n  const origin = req.headers.origin;\n  if (${test}) {\n    res.setHeader('Access-Control-Allow-Origin', origin);\n    res.setHeader('Access-Control-Allow-Credentials', 'true');\n    res.setHeader('Vary', 'Origin');\n  }\n  res.setHeader('Set-Cookie', 'session=1');\n}\n` });
  const LIST = "const ALLOWED = new Set(['https://app.example.com']);\n";
  saysOf('a function that asks a list about the Origin guards it', 'cors-origin', echo('isAllowed(origin)', `${LIST}function isAllowed(o) { return ALLOWED.has(o); }\n`), '');
  const loose = saidOf('cors-origin', echo('isAllowed(origin)', "function isAllowed(o) { return o.startsWith('https://app.example'); }\n"));
  ok('cors-origin: one that asks only how it starts does not', /^problem src\/server\.js:/.test(loose), loose);
  saysOf('an app that asks nothing', 'cors-origin', echo('origin'), 'problem src/server.js:4');
  saysOf('a start with a scheme, a host and a colon leaves only the port open', 'cors-origin', echo("origin.startsWith('http://localhost:')"), '');
  const open = saidOf('cors-origin', echo("origin.startsWith('http://localhost')"));
  ok('cors-origin: without the colon another host fits it', /^problem src\/server\.js:/.test(open), open);
  const asked = (body, top = '') => saidOf('cors-origin', echo('isAllowed(origin)', `${top}function isAllowed(o) { ${body} }\n`));
  const kind = (said) => said.split(' ')[0] || 'nothing';
  for (const [name, body, expected, top] of [
    ['typeof is no comparison', "return typeof o === 'string';", 'hand'],
    ['a list asked about something else is none', "return ALLOWED.has('https://app.example.com');", 'hand', LIST],
    ['a list asked about the host alone is left to a person', 'return ALLOWED.has(new URL(o).hostname);', 'hand', LIST],
    ['the end of the host is loose', "return o === 'https://app.example.com' || new URL(o).hostname.endsWith('example.com');", 'problem'],
    ['the end of a lower-cased origin is loose', "return o === 'https://app.example.com' || o.toLowerCase().endsWith('example.com');", 'problem'],
    ['the end of a name made from it is loose', "const host = new URL(o).hostname; return o === 'https://app.example.com' || host.endsWith('example.com');", 'problem'],
    ['the end of a name taken out of it is loose', "const { hostname } = new URL(o); return o === 'https://app.example.com' || hostname.endsWith('example.com');", 'problem'],
    ['a loose test behind ?. is loose', "return o === 'https://app.example.com' || o?.endsWith('example.com');", 'problem'],
    ['a loose test on the next line is loose', "return o === 'https://app.example.com' ||\n    o.endsWith('example.com');", 'problem'],
    ['a function that ends in true lets all through', "if (o === 'https://app.example.com') log(o);\n  return true;", 'hand'],
    ['a pattern open at its end is loose', "return ALLOWED.has(o) || /^https:\\/\\/app\\.example/.test(o);", 'problem', LIST],
    ['a named pattern open at its end is loose', 'return ALLOWED.has(o) || RE.test(o);', 'problem', `${LIST}const RE = /example\\.com/;\n`],
    ['a named pattern for all of it is exact', 'return ALLOWED.has(o) || RE.test(o);', 'nothing', `${LIST}const RE = /^https:\\/\\/app\\.example\\.com$/;\n`],
    ['a pattern from elsewhere is not read', 'return ALLOWED.has(o) || RE.test(o);', 'hand', `import { RE } from './re.js';\n${LIST}`],
    ['the host beside the list is not read', 'return ALLOWED.has(o) || HOSTS.has(new URL(o).hostname);', 'hand', `${LIST}const HOSTS = new Set(['app.example.com']);\n`],
    ['a switch beside the list lets all through', 'return DEV || ALLOWED.has(o);', 'hand', `${LIST}const DEV = process.env.DEV;\n`],
    ['a switch in front of the list lets none through', 'if (!o || OFF) return false;\n  return ALLOWED.has(o);', 'nothing', `${LIST}const OFF = process.env.OFF;\n`],
    ['a setting searched as one text', 'return process.env.ORIGINS.includes(o);', 'hand'],
    ['a helper asked by a helper is read too', 'return second(o);', 'problem', "const second = (x) => x.endsWith('example.com');\n"],
    ['a comparison of the whole of it is exact', "return o === 'https://app.example.com';", 'nothing'],
    ['a list asked about an alias is exact', 'const given = o; return ALLOWED.has(given);', 'nothing', LIST],
  ]) { const got = asked(body, top); ok(`cors-origin: ${name}`, kind(got) === expected, got || 'nothing'); }
  const EXACT = `${LIST}const listed = (o) => ALLOWED.has(o);\n`;
  const LOOSER = "const ours = (o) => o.endsWith('example.com');\n";
  for (const [name, test, top, expected] of [
    ['two helpers, one of them loose', 'listed(origin) || ours(origin)', EXACT + LOOSER, 'problem'],
    ['two helpers, one from elsewhere', 'listed(origin) || other(origin)', `import { other } from './other.js';\n${EXACT}`, 'hand'],
    ['two helpers, both exact', 'listed(origin) || same(origin)', `${EXACT}const same = (o) => o === 'https://b.example.com';\n`, 'nothing'],
    ['a helper from elsewhere beside the list', 'ALLOWED.has(origin) || other(origin)', `import { other } from './other.js';\n${LIST}`, 'hand'],
    ['a test that decides nothing of the header', "listed(origin)) log('known'); if (true", EXACT, 'hand'],
  ]) { const got = saidOf('cors-origin', echo(test, top)); ok(`cors-origin: ${name}`, kind(got) === expected, got || 'nothing'); }
  const early = saidOf('cors-origin', { 'src/server.js': `${EXACT}export function handle(req, res) {\n  const origin = req.headers.origin;\n  if (!origin || !listed(origin)) { res.statusCode = 403; return res.end(); }\n  res.setHeader('Access-Control-Allow-Origin', origin);\n  res.setHeader('Vary', 'Origin');\n}\n` });
  ok('cors-origin: an answer given before it to every other origin', early === '', early);
  const arrow = saidOf('cors-origin', echo('isAllowed(origin)', `${LIST}const isAllowed = (o) => ALLOWED.has(o) ||\n  o.endsWith('example.com');\n`));
  ok('cors-origin: an arrow function is read to its end', kind(arrow) === 'problem', arrow || 'nothing');
  const inline = saidOf('cors-origin', echo("ALLOWED.has(origin) || new URL(origin).hostname.endsWith('example.com')", LIST));
  ok('cors-origin: a loose test beside the list, in the handler itself', kind(inline) === 'problem', inline || 'nothing');
  const cors = (body, top = '') => saidOf('cors-origin', { 'src/server.js': `import cors from 'cors';\n${top}app.use(cors({ credentials: true, origin: ${body} }));\n` });
  for (const [name, body, expected] of [
    ['a pattern the origin is matched with', '(o, cb) => cb(null, o.match(/example\\.com/) !== null)', 'problem'],
    ['a pattern that tidies the origin before it is tested', "(o, cb) => cb(null, LIST.includes(o.replace(/\\.evil/, '')))", 'problem'],
    ['a loose test behind ?.', "(o, cb) => cb(null, o?.endsWith('example.com'))", 'problem'],
    ['a loose test on the host', "(o, cb) => cb(null, new URL(o).hostname.endsWith('example.com'))", 'problem'],
    ['a pattern that tidies a setting', "process.env.FRONTEND_URL.replace(/\\/+$/, '')", 'nothing'],
  ]) { const got = cors(body); ok(`cors-origin: ${name}`, kind(got) === expected, got || 'nothing'); }
  const bearer = (more = {}, line = '') => saidOf('cors-origin', { 'package.json': JSON.stringify({ name: 'x', dependencies: more.deps ?? {} }), 'src/server.js': `export function handle(req, res) {\n  const user = verify(req.headers.authorization);\n  ${line}\n  res.setHeader('Access-Control-Allow-Origin', req.headers.origin);\n  res.setHeader('Access-Control-Allow-Credentials', 'true');\n}\n`, ...more.files });
  ok('cors-origin: callers known by a token alone are left to a person', kind(bearer()) === 'hand', bearer());
  for (const [name, more, line] of [
    ['a cookie named in a string', {}, "res.setHeader('Set-Cookie', 'sid=1');"],
    ['a cookie named in a template', {}, 'res.append(`cookie-${user}`, 1);'],
    ['a dependency that keeps sessions', { deps: { 'express-session': '1' } }],
    ['a cookie set in another file', { files: { 'src/login.js': "export const login = (req, res) => res.cookie('sid', '1');\n" } }],
  ]) { const got = bearer(more, line); ok(`cors-origin: ${name} may sign them in`, got.includes('problem src/server.js'), got || 'nothing'); }
}
{
  const pkg = (scripts, more = {}) => JSON.stringify({ name: 'x', scripts, ...more }, null, 1);
  const DEV = 'FROM node:22\nCOPY . .\nCMD ["npm", "run", "dev"]\n';
  saysOf('an image that runs dev is a problem', 'debug-mode', { Dockerfile: DEV }, 'problem Dockerfile:3');
  saysOf('the image named for development is to be looked at', 'debug-mode', { 'Dockerfile.dev': DEV }, 'hand Dockerfile.dev:3');
  saysOf('so is one the source is mounted over', 'debug-mode', { Dockerfile: DEV, 'compose.yml': 'services:\n  web:\n    build: .\n    volumes:\n      - .:/app\n' }, 'hand Dockerfile:3');
  saysOf('a volume for data is no such mount', 'debug-mode', { Dockerfile: DEV, 'compose.yml': 'services:\n  web:\n    build: .\n    volumes:\n      - data:/app/data\n' }, 'problem Dockerfile:3');
  saysOf('a stage for development that the last one is not built from', 'debug-mode', { Dockerfile: 'FROM node:22 AS dev\nCMD ["npm", "run", "dev"]\nFROM node:22\nCMD ["node", "server.js"]\n' }, '');
  saysOf('one that the last one is built from', 'debug-mode', { Dockerfile: 'FROM node:22 AS base\nENV NODE_ENV=development\nFROM base\nCMD ["node", "server.js"]\n' }, 'problem Dockerfile:2');
  saysOf('vite preview serves what was built', 'debug-mode', { 'package.json': pkg({ start: 'vite preview' }, { license: 'UNLICENSED' }) }, '');
  saysOf('vite as start, beside a build of the site, is to be looked at', 'debug-mode', { 'package.json': pkg({ start: 'vite', build: 'vite build' }) }, 'hand package.json:4');
  saysOf('unless a Procfile runs it', 'debug-mode', { 'package.json': pkg({ start: 'vite', build: 'vite build' }), Procfile: 'web: npm start\n' }, 'problem package.json:4');
  saysOf('nodemon alone turns no development mode on', 'debug-mode', { 'package.json': pkg({ start: 'nodemon server.js' }) }, 'hand package.json:4');
  saysOf('with NODE_ENV=development it is on', 'debug-mode', { 'package.json': pkg({ start: 'NODE_ENV=development nodemon server.js' }) }, 'problem package.json:4');
  const maps = 'export default {\n  build: { sourcemap: true },\n};\n';
  saysOf('maps of a site', 'debug-mode', { 'vite.config.js': maps }, 'problem vite.config.js:2');
  saysOf('maps of a project with an open licence', 'debug-mode', { 'vite.config.js': maps, 'package.json': pkg({}, { license: 'MIT' }) }, 'hand vite.config.js:2');
  saysOf('the ISC that npm init writes is no such sign', 'debug-mode', { 'vite.config.js': maps, 'package.json': pkg({}, { license: 'ISC' }) }, 'problem vite.config.js:2');
}
{
  const route = (inside, top = '') => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5' } }), 'src/route.js': `${top}export async function get(req, res) {\n  try { await load(req); } catch (error) {\n    ${inside}\n  }\n}\n` });
  const at = (n) => `src/route.js:${n}`;
  const own = "class RateError extends Error {}\nexport const bad = (v) => { throw new RateError(`Invalid rate: ${String(v)}`); };\n";
  const wrap = 'class RateError extends Error {}\nexport const bad = (err) => { throw new RateError(err.message); };\n';
  const tested = 'if (error instanceof RateError) return res.status(400).json({ error: error.message });';
  saysOf('the text of the project\'s own class', 'error-detail', route(tested, own), '');
  saysOf('a class that repeats another error\'s text', 'error-detail', route(tested, wrap), `problem ${at(5)}`);
  saysOf('no class is asked for', 'error-detail', route('res.status(500).json({ error: error.message });', own), `problem ${at(5)}`);
  saysOf('the error only chooses between two texts', 'error-detail', route("res.status(500).send(error instanceof RateError ? 'Bad rate' : 'It failed');", own), '');
  saysOf('a function that answers with fixed text', 'error-detail', route('res.status(500).json({ error: describe(error) });', "const describe = (error) => (error.code === 'ENOSPC' ? 'The disk is full' : 'It failed');\n"), '');
  saysOf('a function that gives its text back', 'error-detail', route('res.status(500).json({ error: describe(error) });', 'const describe = (error) => `It failed: ${error.message}`;\n'), `problem ${at(4)}`);
  saysOf('a function that gathers the texts in a list first', 'error-detail', route('res.status(500).json({ error: describe(error) });', "function describe(error) { const all = []; let at = error; while (at) { all.push(at.message); at = at.cause; } return all.join(', '); }\n"), `problem ${at(4)}`);
  saysOf('fixed text in production for part of it', 'error-detail', route("res.status(500).json({ error: process.env.NODE_ENV === 'production' && error.status >= 500 ? 'It failed' : error.message });"), `hand ${at(3)}`);
  const guarded = (test) => ({ 'package.json': '{"name":"x"}', 'app/api/hook/route.ts': `export async function POST(request) {\n  ${test}\n  try { await load(); } catch (error) {\n    return Response.json({ error: error.message }, { status: 500 });\n  }\n}\n` });
  saysOf('a caller that knows a secret', 'error-detail', guarded("if (request.headers.get('x-key') !== process.env.HOOK_SECRET) return new Response(null, { status: 401 });"), 'hand app/api/hook/route.ts:4');
  saysOf('a test that the secret is set lets anyone in', 'error-detail', guarded("if (process.env.HOOK_SECRET === undefined) return new Response(null, { status: 500 });"), 'problem app/api/hook/route.ts:4');
  saysOf('a hook of the development server', 'error-detail', { 'package.json': '{"name":"x"}', 'plugin.js': "export const plugin = () => ({\n  configureServer(server) {\n    server.middlewares.use('/x', async (req, res) => {\n      try { await make(); } catch (error) { res.end(`Failed: ${error}`); }\n    });\n  },\n});\n" }, 'hand plugin.js:4');
  const sent = (body) => ({ 'package.json': '{"name":"x"}', 'src/server.js': `export function get(req, res) {\n  ${body}\n}\n` });
  saysOf('an answer inside a call that void or a condition stands before', 'error-detail', sent('void load().catch((error) => { res.status(500).json({ error: error.message }); });'), 'problem src/server.js:2');
  saysOf('an answer inside what a condition waits for', 'error-detail', sent('if (load().catch((error) => { res.status(500).json({ error: error.message }); })) done();'), 'problem src/server.js:2');
  saysOf('each of a list of errors', 'error-detail', sent('try { a(); } catch (error) { log(error); } const failed = load(); res.json({ errors: failed.map((error) => error.message) });'), 'hand src/server.js:2');
  saysOf('an error that a call gave back', 'error-detail', sent('try { a(); } catch (error) { log(error); } const error = check(req); res.json({ error: String(error) });'), 'hand src/server.js:2');
  saysOf('a text by the name of an error', 'error-detail', sent("const error = req.ok ? 'Fine' : 'It failed'; res.json({ error: String(error) });"), '');
  const action = (more = {}) => ({ 'package.json': '{"name":"x"}', 'src/actions/save.ts': "'use server';\nexport async function save(form) {\n  try { await write(form); } catch (error) {\n    return { error: error.message };\n  }\n}\n", ...more });
  const told = (inside) => ({ 'package.json': '{"name":"x"}', 'src/server.js': `import { app, db, run, stripe, supabase, upload, KEY, SQL } from './app.js';\napp.get('/a', async (req, res) => { ${inside} });\n` });
  const ts = (line, more = {}) => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5' } }), 'src/server.ts': `import { app, run } from './app';\n${line}\n`, ...more });
  const [bad, hand] = ['problem src/server.js:2', 'hand src/server.js:2'];
  saysOf('an error caught with a type', 'error-detail', ts('export async function get(req, res) { try { await run(); } catch (error: any) { res.status(500).json({ error: error.message }); } }'), 'problem src/server.ts:2');
  saysOf('its text put in a name first', 'error-detail', told("try { await run(); } catch (error) { const said = error instanceof Error ? error.message : 'It failed'; res.status(500).json({ error: said }); }"), bad);
  saysOf('a name that has only a fixed text', 'error-detail', told("try { await run(); } catch (error) { const said = error.code === 'ENOSPC' ? 'The disk is full' : 'It failed'; res.status(500).json({ error: said }); }"), '');
  saysOf('its text taken out of it', 'error-detail', told('try { await run(); } catch (error) { const { message } = error; res.status(500).json({ message }); }'), bad);
  saysOf('its code taken out of it', 'error-detail', told('try { await run(); } catch (error) { const { code } = error; res.status(500).json({ code }); }'), '');
  saysOf('its text taken where it is caught', 'error-detail', told('try { await run(); } catch ({ message }) { res.status(500).json({ message }); }'), bad);
  saysOf('an error middleware that leaves the request alone', 'error-detail', ts('app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ error: err.message }); });'), 'problem src/server.ts:2');
  saysOf('one that answers with a fixed text', 'error-detail', ts("app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { console.error(err); res.status(500).json({ error: 'It failed' }); });"), '');
  saysOf('a callback that is given the error first', 'error-detail', told('db.query(SQL, (err, rows) => { if (err) return res.status(500).json({ error: err.message }); res.json(rows); });'), bad);
  saysOf('what a middleware run by hand passed on', 'error-detail', told('upload(req, res, (err) => { if (err) return res.status(400).json({ error: err.message }); res.json({ ok: true }); });'), hand);
  saysOf('the second function of then()', 'error-detail', told('run().then((rows) => { res.json(rows); }, (err) => { res.status(500).json(err); });'), bad);
  saysOf('an error the database gave back', 'error-detail', told("const { data, error } = await supabase.from('orders').select('*'); if (error) return res.status(500).json({ error: error.message }); res.json(data);"), bad);
  saysOf('only whether it gave one back', 'error-detail', told("const { count, error } = await supabase.from('orders').select('id'); res.json({ ok: !error, count });"), '');
  saysOf('a file that names the type of a function too', 'error-detail', ts('type Done = (rows: string[]) => void; export async function get(req, res) { try { await run(); } catch (error) { const said = error.message; res.status(500).json({ error: said }); } }'), 'problem src/server.ts:2');
  saysOf('names that are given to each other', 'error-detail', told('try { await run(); } catch (err) { let last = err; err = last; res.status(500).json({ error: err.message }); }'), bad);
  saysOf('texts that are given to each other', 'error-detail', told('try { await run(); } catch (err) { let one = err.message; let two = one; one = two; res.status(500).json({ error: two }); }'), bad);
  saysOf('functions that call each other', 'error-detail', { ...told('try { await run(); } catch (err) { res.status(500).json({ error: one(err) }); }'), 'src/more.js': "export * from './other.js';\n", 'src/other.js': "export * from './more.js';\n", 'src/app.js': "export * from './more.js';\nexport const app = 1;\n" }, bad);
  const inClass = (part, top = own) => route(`const said = error.${part}; if (error instanceof RateError) return res.status(400).json({ error: said });`, top);
  saysOf('the text of the project\'s own class, put in a name first', 'error-detail', inClass('message'), '');
  saysOf('the stack of that class, put in a name first', 'error-detail', inClass('stack'), `problem ${at(5)}`);
  saysOf('what caused it, put in a name first', 'error-detail', inClass('cause'), `problem ${at(5)}`);
  saysOf('the class of a package, put in a name first', 'error-detail', inClass('message', "import { RateError } from 'rates';\n\n"), `hand ${at(5)}`);
  const raising = (way) => route(tested, `class RateError extends Error {}\n${way}\n`);
  saysOf('a class raised by a function that this file alone calls, with fixed texts', 'error-detail', raising("const fail = (said) => { throw new RateError(said); }; fail('Too many');"), '');
  for (const way of ['export { fail };', 'export default fail;', 'module.exports = { fail };', 'exports.fail = fail;', 'each(fail);']) saysOf(`the same with ${way}`, 'error-detail', raising(`const fail = (said) => { throw new RateError(said); }; fail('Too many'); ${way}`), `hand ${at(5)}`);
  const plugin = (options, use = 'const id = req.cookies.id;', call = 'app.register(sharing, OPTIONS);') => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { fastify: '5', '@fastify/cors': '11' } }), 'src/app.js': `import sharing from '@fastify/cors';\n${call.replace('OPTIONS', options)}\napp.get('/me', async (req) => { ${use} return id; });\n` });
  saysOf('every origin, with credentials, given to the Fastify plugin', 'cors-origin', plugin('{ origin: true, credentials: true }'), 'problem src/app.js:2');
  saysOf('a list of origins given to it', 'cors-origin', plugin("{ origin: ['https://a.example'], credentials: true }"), '');
  saysOf('the same in a project that uses no cookie', 'cors-origin', plugin('{ origin: true, credentials: true }', 'const id = req.headers.authorization;'), 'hand src/app.js:2');
  saysOf('every origin with no credentials', 'cors-origin', plugin('{ origin: true }'), 'hand src/app.js:2');
  saysOf('another plugin that has an origin', 'cors-origin', plugin('{ origin: true, credentials: true }', 'const id = req.cookies.id;', 'app.register(proxy, OPTIONS);'), '');
  saysOf('options that are named first', 'cors-origin', plugin('{ origin: true, credentials: true }', 'const id = req.cookies.id;', 'const opts = OPTIONS; app.use(cors(opts));'), 'problem src/app.js:2');
  saysOf('named options that cors is not given', 'cors-origin', plugin('{ origin: true, credentials: true }', 'const id = req.cookies.id;', 'const opts = OPTIONS; proxy(opts);'), '');
  const matched = (re) => plugin(`{ origin: (origin, done) => { if (!origin) return done(null, true); if (origin.match(${re})) return done(null, true); done(new Error('no'), false); }, credentials: true }`);
  saysOf('an origin matched from end to end', 'cors-origin', matched('/^http:\\/\\/localhost:\\d+$/'), '');
  saysOf('one matched with an open end', 'cors-origin', matched('/^http:\\/\\/localhost/'), 'problem src/app.js:2');
  saysOf('one of two patterns with an open end', 'cors-origin', matched('/^https:\\/\\/a\\.example|b\\.example$/'), 'problem src/app.js:2');
  const bearer = 'const id = req.headers.authorization;';
  saysOf('beside a file that cannot be read', 'cors-origin', { ...plugin('{ origin: true, credentials: true }', bearer), 'src/broken.js': 'const cookie = `open' }, 'problem src/app.js:2');
  saysOf('beside a package.json that cannot be read', 'cors-origin', { ...plugin('{ origin: true, credentials: true }', bearer), 'package.json': '{ "name": ' }, 'problem src/app.js:2');
  saysOf('a cookie package among those for development', 'cors-origin', { ...plugin('{ origin: true, credentials: true }', bearer), 'package.json': '{"name":"x","devDependencies":{"cookie-parser":"1"}}' }, 'problem src/app.js:2');
  const why = (options, name, said) => { const got = whyOf('cors-origin', plugin(options)); ok(`cors-origin: ${name}`, said.test(got), got); };
  why('{ origin: true }', 'credentials that are not there', /with no credentials/);
  why('{ origin: true, credentials: false }', 'credentials that are false', /with no credentials/);
  for (const given of ['credentials', "'credentials': true", '...shared', '[name]: true', 'credentials: allowed']) why(`{ origin: true, ${given} }`, `credentials given as ${given}`, given.includes(': true') && !given.startsWith('[') ? /^$/ : /was not seen/);
  const patterns = {
    exact: ['^https:\\/\\/shop\\.example$', '^https?:\\/\\/localhost(:\\d+)?$', '^http:\\/\\/localhost:.*$', '^https:\\/\\/[a-z0-9-]+\\.shop\\.example$', '^https:\\/\\/.*\\.shop\\.example$', '^https:\\/\\/([\\w-]+\\.)*shop\\.example$', '^https:\\/\\/(?:www|app)\\.shop\\.example$', '^http:\\/\\/192\\.168\\.\\d+\\.\\d+:3000$', '^https:\\/\\/a\\.example$|^https:\\/\\/b\\.example$'],
    loose: ['^.*$', '.*', '^https:\\/\\/.*shop\\.example$', '^https:\\/\\/[^/]+shop\\.example$', '^https:\\/\\/[a-z-]*shop\\.example$', '^https:\\/\\/www.shop\\.example$', '^https:\\/\\/shop\\.example.*$', '^https:\\/\\/shop\\.[a-z]+$', '^https:\\/\\/[a-z]+\\.example$', '^https:\\/\\/[a-z]+\\.co\\.uk$', '^https:\\/\\/a\\.example|b\\.example$', '^https:\\/\\/(.*)?shop\\.example$'],
    unsure: ['^https:\\/\\/(?!evil).*\\.shop\\.example$', '^(https:\\/\\/)\\1$'],
  };
  for (const [how, all] of Object.entries(patterns)) for (const re of all) ok(`origin-pattern: ${re} is ${how}`, holdsOrigin(re) === how, holdsOrigin(re));
  const asked = (test) => plugin(`{ origin: (origin, done) => { const other = 'x'; if (${test}) return done(null, true); done(new Error('no'), false); }, credentials: true }`);
  const [strict, wide] = ['/^https:\\/\\/shop\\.example$/', '/^https:\\/\\/.*shop\\.example$/'];
  saysOf('a pattern closed at both ends and wide between them', 'cors-origin', matched(wide), 'problem src/app.js:2');
  saysOf('the same asked by test()', 'cors-origin', asked(`${wide}.test(origin)`), 'problem src/app.js:2');
  saysOf('the same as the origin', 'cors-origin', plugin(`{ origin: ${wide}, credentials: true }`), 'problem src/app.js:2');
  saysOf('the same in a list', 'cors-origin', plugin(`{ origin: [${strict}, ${wide}], credentials: true }`), 'problem src/app.js:2');
  saysOf('a strict one in a list', 'cors-origin', plugin(`{ origin: [${strict}], credentials: true }`), '');
  saysOf('a pattern that was not worked out', 'cors-origin', matched('/^https:\\/\\/(?!evil).*\\.shop\\.example$/'), 'hand src/app.js:2');
  for (const end of ['=== 0', '!== -1', '>= 0']) saysOf(`search() ${end}`, 'cors-origin', asked(`origin.search(${strict}) ${end}`), '');
  saysOf('search() as it stands, which is 0 where it matches', 'cors-origin', asked(`origin.search(${strict})`), 'problem src/app.js:2');
  saysOf('match() of something else', 'cors-origin', asked(`other.match(${strict}) || true`), 'problem src/app.js:2');
  saysOf('options given to a Nest app', 'cors-origin', plugin('{ origin: true, credentials: true }', 'const id = req.cookies.id;', 'app.enableCors(OPTIONS);'), 'problem src/app.js:2');
  saysOf('every origin where a setting is missing', 'cors-origin', plugin('{ origin: process.env.WEB || true, credentials: true }'), 'hand src/app.js:2');
  const twice = (first, second) => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5' } }), 'src/route.js': `${own}export async function get(req, res) {\n  try { await load(req); } catch (error) {\n    ${first}\n    ${second}\n    if (error instanceof RateError) return res.status(400).json({ error: said });\n  }\n}\n` });
  saysOf('a name that only the project\'s own error fills', 'error-detail', twice('let said = error.message;', 'await tidy();'), '');
  saysOf('one that a nested catch fills again', 'error-detail', twice('let said = error.message;', 'try { await tidy(); } catch (other) { said = other.message; }'), `problem ${at(7)}`);
  saysOf('one that a nested catch of the same name fills again', 'error-detail', twice('let said = error.message;', 'try { await tidy(); } catch (error) { said = error.message; }'), `problem ${at(7)}`);
  saysOf('one that holds the stack in one of two cases', 'error-detail', twice('let said = error.message;', 'if (req.query.all) said = error.stack;'), `problem ${at(7)}`);
  saysOf('one filled before another error was put in its place', 'error-detail', twice('let said = error.message;', 'error = new RateError(`Too many`);'), `problem ${at(7)}`);
  saysOf('each error of a list that an error has', 'error-detail', told('try { await run(); } catch (err) { log(err.message); for (const error of err.errors) res.send(error.message); }'), hand);
  saysOf('each of a list, where such an error is caught elsewhere', 'error-detail', told('try { await run(); } catch (error) { log(error); } for (const error of await all()) res.send(error.message);'), hand);
  for (const way of ['(error as Error).stack', 'error!.stack', '(error).stack', "error['stack']", '((error as any)).cause', 'error[req.query.part]']) {
    const file = { ...inClass('message') };
    const typed = (line) => ({ 'package.json': file['package.json'], 'src/route.ts': file['src/route.js'].replace('const said = error.message; ', '').replace('error: said', line) });
    saysOf(`the project's own class, read as ${way}`, 'error-detail', typed(`error: ${way}`), 'problem src/route.ts:5');
    saysOf(`the same put in a name first, read as ${way}`, 'error-detail', { 'package.json': file['package.json'], 'src/route.ts': file['src/route.js'].replace('error.message;', `${way};`) }, 'problem src/route.ts:5');
  }
  const top = (inside) => raising(`const SAID = 'Too many'; const go = async (list) => { ${inside} };`);
  saysOf('a class raised with a fixed text of the file', 'error-detail', top('throw new RateError(SAID);'), '');
  for (const [what, inside] of [['a const', 'const SAID = await list.text(); throw new RateError(SAID);'], ['a catch clause', 'try { await list.run(); } catch (SAID) { throw new RateError(SAID); }'], ['a name taken out of something', 'const { SAID } = await list.json(); throw new RateError(SAID);'], ['a loop', 'for (const SAID of list) throw new RateError(SAID);'], ['a var further in', 'if (list) { var SAID = await list.text(); } throw new RateError(SAID);']]) saysOf(`the same name taken by ${what}`, 'error-detail', top(inside), `hand ${at(5)}`);
  saysOf('a text handed to a function that puts another in its place', 'error-detail', raising("const fail = (said, cause) => { said = cause.text; throw new RateError(said); }; fail('Too many', req);"), `hand ${at(5)}`);
  const failing = (body, from = 'fail(res, error)') => ts(`import { fail } from './fail';\nexport async function get(req, res) { try { await run(); } catch (error) { ${from}; } }`, { 'src/fail.ts': `export function fail(res, error) {\n  ${body}\n}\n` });
  saysOf('a function that is handed what was caught', 'error-detail', failing('res.status(500).json({ error: error.message });'), 'problem src/fail.ts:2');
  saysOf('the same handed a text of the project', 'error-detail', failing('res.status(500).json({ error });', "fail(res, 'It failed')"), '');
  saysOf('an action that names the text first', 'error-detail', { 'package.json': '{"name":"x"}', 'src/save.ts': "'use server';\nexport async function save(form) {\n  try { await write(form); } catch (error) {\n    const message = error instanceof Error ? error.message : 'Unknown';\n    return { error: message };\n  }\n}\n" }, 'problem src/save.ts:5');
  const last = (inside) => told(`try { await run(); } catch (err) { const status = err.status || 500; ${inside} }`);
  saysOf('only an error with a status of its own', 'error-detail', last("const said = status >= 500 ? 'It failed' : err.message; res.status(status).json({ error: said });"), hand);
  saysOf('the other way round it is the server\'s own', 'error-detail', last("const said = status >= 500 ? err.message : 'It failed'; res.status(status).json({ error: said });"), bad);
  saysOf('a fixed text put over it in production', 'error-detail', last("let said = err.message; if (process.env.NODE_ENV === 'production') said = 'It failed'; res.status(status).json({ error: said });"), hand);
  const words = (raised) => ts(`export async function get(req, res) { try { await run(); } catch (error) { const said = error.message; if (said.includes('not found')) return res.status(404).json({ error: said }); res.status(500).end(); } }`, { 'src/find.ts': `export const find = (row) => { if (!row) throw new Error('${raised}'); return row; };\n` });
  saysOf('an error picked by words the project raises', 'error-detail', words('Seat not found'), 'hand src/server.ts:2');
  saysOf('by words that no one here raises', 'error-detail', words('No seat'), 'problem src/server.ts:2');
  const hook = (more) => told(`let event; try { ${more} event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], KEY); } catch (err) { return res.status(400).send(\`Webhook Error: \${err.message}\`); }`);
  saysOf('what the check of a signature says', 'error-detail', hook(''), hand);
  saysOf('beside a query that can fail too', 'error-detail', hook('await db.query(SQL);'), bad);
  const adminOnly = (role) => ({ 'package.json': '{"name":"x"}', 'src/set.ts': `'use server';\nexport async function set(form) {\n  try {\n    await requireRole(['${role}']);\n    await write(form);\n  } catch (error) { return { error: error.message }; }\n}\n` });
  saysOf('an action that asks for the role of an administrator', 'error-detail', adminOnly('admin'), 'hand src/set.ts:6');
  saysOf('one that asks for a role that anyone has', 'error-detail', adminOnly('member'), 'problem src/set.ts:6');
  const shownCode = 'module.exports = function save() {\n  return (req, res) => {\n    store.rows.insert(req.body).catch((err) => { res.status(500).json(err); });\n  };\n};\n';
  saysOf('code that is shown and cannot run', 'error-detail', { 'package.json': '{"name":"x"}', 'data/fix.js': shownCode }, 'hand data/fix.js:3');
  saysOf('the same with what it uses', 'error-detail', { 'package.json': '{"name":"x"}', 'data/fix.js': `const store = require('./store');\n${shownCode}` }, 'problem data/fix.js:4');
  saysOf('an action that no file imports', 'error-detail', action(), 'problem src/actions/save.ts:4');
  saysOf('one that another file has taken the place of', 'error-detail', action({ 'src/save.ts': 'export async function save(form) { await write(form); }\n', 'src/page.ts': "import { save } from './save';\nsave();\n" }), 'hand src/actions/save.ts:4');
  const local = "import http from 'node:http';\nhttp.createServer(async (req, res) => {\n  try { await load(); } catch (error) { res.end(String(error)); }\n}).listen(3000, '127.0.0.1');\n";
  saysOf('a server on this machine alone, which a proxy may stand in front of', 'error-detail', { 'package.json': '{"name":"x"}', 'server.js': local }, 'problem server.js:3');
  saysOf('the same started by a script', 'error-detail', { 'package.json': '{"name":"x"}', 'scripts/preview.js': local }, 'hand scripts/preview.js:3');
}
{
  const shop = (use, field = 'z.number()', name = 'amount') => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5', zod: '4' } }), 'src/schema.ts': `import { z } from 'zod';\nexport const saleSchema = z.object({\n  ${name}: ${field},\n});\n`, 'src/use.ts': `import { saleSchema } from './schema';\n${use}` });
  const problem = 'problem src/schema.ts:3';
  const hand = 'hand src/schema.ts:3';
  saysOf('a schema a request is read with', 'input-bounds', shop('export const post = (req, res) => save(saleSchema.parse(req.body));\n'), problem);
  saysOf('a schema another server\'s answer is read with', 'input-bounds', shop("export async function sales() {\n  const res = await fetch('https://api.example.com/sales');\n  return saleSchema.parse(await res.json());\n}\n"), hand);
  saysOf('one that a function of the project reads an answer with', 'input-bounds', shop("async function apiGet(path, schema) {\n  const res = await fetch(path);\n  return schema.parse(await res.json());\n}\nexport const sales = () => apiGet('/sales', saleSchema);\n"), hand);
  saysOf('the same function, reading the body it is sent', 'input-bounds', shop('async function read(req, schema) {\n  return schema.parse(await req.json());\n}\nexport const post = (req) => read(req, saleSchema);\n'), problem);
  saysOf('both a request and an answer', 'input-bounds', shop('export const post = (req) => saleSchema.parse(req.body);\nexport const docs = { responses: { 200: saleSchema } };\n'), problem);
  saysOf('only what the app answers', 'input-bounds', shop('export const docs = { responses: { 200: saleSchema } };\n'), hand);
  saysOf('a list of it that a request is read with', 'input-bounds', shop("import { z } from 'zod';\nconst many = z.array(saleSchema);\nexport const post = (req) => many.parse(req.body);\n"), problem);
  saysOf('a value whose origin was not found is taken for input', 'input-bounds', shop('export const make = (data) => saleSchema.parse(data);\n'), problem);
  saysOf('a part of the body by a name that sounds like a setting', 'input-bounds', shop('export const post = (req) => { const { config } = req.body; return saleSchema.parse(config); };\n'), problem);
  saysOf('a setting that is handed in is left to a person', 'input-bounds', shop('export const check = (config) => saleSchema.parse(config);\n'), hand);
  saysOf('what a middleware kept on the answer', 'input-bounds', shop('export const post = (req, res) => saleSchema.parse(res.locals.sale);\n'), problem);
  saysOf('the settings of the process', 'input-bounds', shop('export const settings = saleSchema.parse(process.env);\n'), hand);
  saysOf('nothing uses it', 'input-bounds', shop('export const x = 1;\n'), hand);
  saysOf('only the upper bound is missing', 'input-bounds', shop('export const post = (req) => saleSchema.parse(req.body);\n', 'z.number().positive()'), hand);
  saysOf('and the field gives its sender something', 'input-bounds', shop('export const post = (req) => saleSchema.parse(req.body);\n', 'z.number().positive()', 'discount'), problem);
  saysOf('a test file', 'input-bounds', { 'src/a.test.ts': "import { z } from 'zod';\nz.object({ amount: z.number() }).parse(req.body);\n" }, 'hand src/a.test.ts:2');
  const wallet = (body, line = "router.post('/wallet', signedIn, addFunds);") => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5' } }), 'src/wallet.js': `exports.addFunds = async (req, res) => {\n  ${body}\n  await Wallet.increment({ balance: amount }, { where: { user: req.user.id } });\n  res.json({ ok: true });\n};\n`, 'src/routes.js': `const router = require('express').Router();\nconst { addFunds } = require('./wallet');\n${line}\nmodule.exports = router;\n` });
  const taken = 'const { amount } = req.body;';
  saysOf('a handler that its route takes from another file', 'input-bounds', wallet(taken), 'problem src/wallet.js:3');
  saysOf('one that refuses what is not above zero', 'input-bounds', wallet(`${taken} if (amount <= 0) return res.status(400).end();`), '');
  saysOf('one that only asks whether there is enough', 'input-bounds', wallet(`${taken} if (amount > req.user.saved) return res.status(400).end();`), 'problem src/wallet.js:3');
  saysOf('one that hands it to a function', 'input-bounds', wallet(`${taken} if (!sound(amount)) return res.status(400).end();`), 'hand src/wallet.js:3');
  saysOf('one behind a schema, which is judged where it is written', 'input-bounds', wallet(taken, "router.post('/wallet', signedIn, validate(fundsSchema), addFunds);"), '');
  saysOf('one behind a check for staff', 'input-bounds', wallet(taken, "router.post('/wallet', signedIn, requireRole('admin'), addFunds);"), 'hand src/wallet.js:3');
  saysOf('one that no route was seen to take', 'input-bounds', wallet(taken, ''), 'hand src/wallet.js:3');
  const handler = (guard) => ({ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '5' } }), 'server.js': `const app = require('express')();\napp.post('/products', ${guard}async (req, res) => {\n  const { price } = req.body;\n  await db.product.create({ data: { price } });\n  res.end();\n});\n` });
  saysOf('a handler that staff alone reach', 'input-bounds', handler('requireOwner, '), 'hand server.js:4');
  saysOf('one that anyone signed in reaches', 'input-bounds', handler('requireUser, '), 'problem server.js:4');
}

// GPT review of a3f3f642: each a hole that a rule meant for a false alarm
// passed over, beside what the rule is for.
{
  const SCHEMA = 'model User {\n  id String @id\n  email String\n  phone String\n  password String\n}\nmodel Note {\n  id String @id\n  published Boolean\n  customer Customer @relation(fields: [customerId], references: [id])\n  customerId String\n}\nmodel Customer {\n  id String @id\n  email String\n  phone String\n  notes Note[]\n}\nmodel Item {\n  id String @id\n}\nmodel Order {\n  id String @id\n  userId String\n}\n';
  const DEPS = '{"name":"x","dependencies":{"express":"5","@prisma/client":"6","pg":"8"}}';
  const SEEN = 'function seen(req, res, next) {\n  if (!req.user) return res.status(401).end();\n  next();\n}';
  const serve = (body, before = '', more = {}) => ({ 'package.json': DEPS, 'prisma/schema.prisma': SCHEMA, 'server.js': `const express = require('express');\nconst { Pool } = require('pg');\nconst { PrismaClient } = require('@prisma/client');\nconst db = new Pool();\nconst prisma = new PrismaClient();\nconst app = express();\n${before}\n${body}\napp.listen(3000);\n`, ...more });
  const has = (name, check, files, want, opts) => { const got = saidOf(check, files, (f) => (f.kerckhoffs?.byHand || f.severity === 'info' ? 'hand' : 'problem'), opts); ok(`review: ${name}`, got === want, got || 'nothing'); };

  const list = (value, more = '') => serve(`app.get('/a', async (req, res) => { ${more} const r = await db.query('SELECT * FROM items LIMIT ' + ${value}); res.json(r.rows); });`);
  has('a parameter called size', 'sql-concat', list('req.query.size'), 'problem');
  has('a field called length of the body', 'sql-concat', list('body.length', 'const body = req.body;'), 'problem');
  has('how many a set holds', 'sql-concat', list('wanted.size', 'const wanted = new Set(req.query.ids);'), '');
  has('how long a list from the request is', 'sql-concat', list('ids.length', 'const ids = String(req.query.ids).split(",");'), '');
  const sorted = (opts) => serve(`app.get('/a', async (req, res) => { const opts = ${opts}; const r = await db.query('SELECT * FROM items ORDER BY ' + opts.sort); res.json(r.rows); });`);
  has('a spread after the name takes its place', 'sql-concat', sorted("{ sort: 'id', ...req.query }"), 'problem');
  has('a spread before it does not', 'sql-concat', sorted("{ ...req.query, sort: 'id' }"), '');

  const cleared = (head) => serve(`app.delete('/items', async (req, res) => { ${head} await prisma.item.deleteMany(); res.end(); });`);
  has('a cookie that holds a preference', 'unauthenticated-write', cleared('const locale = req.cookies.locale; if (!locale) return res.status(400).end();'), 'problem');
  has('one that is read by a call', 'unauthenticated-write', cleared("const look = req.cookies.get('theme'); if (!look) return res.status(400).end();"), 'problem');
  has('one that holds a session', 'unauthenticated-write', cleared('const sid = req.cookies.sid; if (!sid) return res.status(401).end();'), 'hand');

  const signed = (does, head) => serve(`${does}\napp.get('/customers', async (req, res) => { ${head} res.json(await prisma.customer.findMany()); });`);
  const TELLS = "function verifySignature(req) { return req.headers['x-sig'] === process.env.SIG; }";
  has('a signature check whose answer is thrown away', 'unauthenticated-read', signed(TELLS, 'verifySignature(req);'), 'hand');
  has('one whose answer is asked for', 'unauthenticated-read', signed(TELLS, 'if (!verifySignature(req)) return res.status(401).end();'), '');
  has('one that throws', 'unauthenticated-read', signed("function verifySignature(req) { if (req.headers['x-sig'] !== process.env.SIG_SECRET) throw new Error('no'); }", 'verifySignature(req);'), '');

  const order = (line) => serve("app.get('/orders/:id', requireUser, async (req, res) => {\n  const { id } = req.params;\n  res.json(await prisma.order.findUnique({ where: { id } }));\n});", `function requireUser(req, res, next) {\n  if (!req.user) return res.status(401).end();\n  ${line}\n  next();\n}`);
  const unowned = saidOf('object-ownership', order(''));
  has('an id that is only logged', 'object-ownership', order('console.log(req.params.id);'), unowned ? 'problem' : 'never');
  has('an id that is held to the caller', 'object-ownership', order("if (!req.user.orders.includes(req.params.id)) return res.status(403).end();"), 'hand');

  const page = (dir) => ({ 'package.json': '{"name":"x","dependencies":{"next":"15","@prisma/client":"6"}}', 'prisma/schema.prisma': SCHEMA, 'lib/db.ts': "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n", [`${dir}/route.ts`]: "import { prisma } from '@/lib/db';\nexport async function GET() { return Response.json(await prisma.user.findMany()); }\n", 'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./*"]}}}' });
  has('a route for stories', 'password-hash-sent', page('app/api/stories'), 'problem');
  has('a route for tests', 'password-hash-sent', page('app/api/tests/[id]'), 'problem');
  has('an app kept among the tests', 'password-hash-sent', page('tests/app/api/users'), '');

  const decodes = (token) => serve(`app.get('/a', async (req, res) => { const token = ${token}; const u = jwt.decode(token); res.json(await db.query('select * from t where u = $1', [u.sub])); });`, "const jwt = require('jsonwebtoken');\nconst axios = require('axios');");
  has('a token of its own, or else the caller\'s', 'jwt-unverified', decodes("(await axios.get('https://id.example.com/t')).data.token ?? req.headers.authorization"), 'problem');
  has('a token of its own', 'jwt-unverified', decodes("(await axios.get('https://id.example.com/t')).data.token"), 'hand');

  const notes = (where) => serve(`app.get('/notes', async (req, res) => { res.json(await prisma.note.findMany({ where: { ${where} }, include: { customer: true } })); });`);
  has('rows asked for as not published', 'unauthenticated-read', notes('published: false'), 'hand');
  has('rows asked for as published', 'unauthenticated-read', notes('published: true'), 'hand');

  const people = (asked, more = {}) => serve(`app.get('/users', seen, async (req, res) => { res.json(await prisma.user.findMany(${asked})); });`, SEEN, more);
  has('a search among everybody\'s mail addresses', 'password-hash-sent', people('{ where: { email: { contains: req.query.q } } }'), 'problem');
  const BARE = 'new PrismaClient()';
  const LEAN = 'new PrismaClient({ omit: { user: { password: true } } })';
  const client = (made) => ({ 'lib/other.js': `const { PrismaClient } = require('@prisma/client');\nexports.other = ${made};\n` });
  has('a column that only another client leaves out', 'password-hash-sent', people('', client(LEAN)), 'problem');
  const lean = people('', client(LEAN));
  has('a column that every client leaves out', 'password-hash-sent', { ...lean, 'server.js': lean['server.js'].replace(BARE, LEAN) }, '');
  has('a script\'s own client is not one that answers', 'password-hash-sent', { ...lean, 'server.js': lean['server.js'].replace(BARE, LEAN), 'prisma/seed.js': `const { PrismaClient } = require('@prisma/client');\nconst p = ${BARE};\n` }, '');
  has('a column asked for with omit: false', 'password-hash-sent', people('{ omit: { password: false } }'), 'problem');

  const kept = (dir) => ({ 'package.json': DEPS, [`${dir}/db.ts`]: `export const url = 'postgres://app:${['q7Vx', 'R2mK', '9bTz', 'W4pL'].join('')}@db.internal:5432/app';\n` });
  has('a password in a folder called contests', 'secret-in-repo', kept('src/contests'), 'problem');
  has('one in a folder called latest', 'secret-in-repo', kept('src/latest'), 'problem');
  has('one among the integration tests', 'secret-in-repo', kept('src/integration-tests'), 'hand');

  const mounted = (inside) => serve(`app.use('/admin', requireUser);\napp.delete('/orders/:id', async (req, res) => {\n${inside}  await prisma.order.delete({ where: { id: req.params.id } });\n  res.end();\n});`, 'function requireUser(req, res, next) { if (!req.user) return res.status(401).end(); next(); }');
  has('the guard of other routes is no guard of this one', 'deny-by-default', mounted(''), 'problem', { measured: true });
  has('words of a check in the open route itself', 'deny-by-default', mounted("  if (req.get('x-app') !== process.env.APP) return res.status(403).end();\n"), 'hand', { measured: true });

  // The second review: each with a twin whose code does what the word says.
  const long = { ...people(''), 'server.js': `${people('')['server.js']}\n${'// a line that is short\n'.repeat(70000)}` };
  for (const check of ['password-hash-sent', 'unauthenticated-read']) {
    const at = join(UNIT, `long-${check}`);
    for (const [f, text] of Object.entries(long)) { mkdirSync(join(at, f, '..'), { recursive: true }); writeFileSync(join(at, f), text); }
    const got = scan(at, { only: [check] });
    ok(`review: a file too large to follow makes ${check} partial`, got.status === 'partial' && /server\.js: too large to follow/.test(got.reason), `${got.status} ${got.reason ?? ''}`.slice(0, 200));
  }

  const sqlFn = (name, returns, body) => `create function public.${name}() returns ${returns} language sql security definer set search_path = '' as $$ ${body} $$;\n`;
  const definer = (helper) => ({ 'package.json': DEPS, 'supabase/config.toml': '[auth]\nenable_signup = true\n', 'supabase/migrations/20260101000000_a.sql': `create table public.links (id uuid primary key, org text);\nalter table public.links enable row level security;\n${sqlFn('ok', 'boolean', helper)}${sqlFn('f', 'setof text', 'select org from public.links where public.ok()')}` });
  has('a caller asked about in a comment only', 'function-definer-exposed', definer('select true /* auth.uid() */'), 'problem');
  has('a caller asked about in the helper', 'function-definer-exposed', definer('select auth.uid() is not null'), 'hand');
  has('a caller named in a string only', 'function-definer-exposed', definer("select 'auth.uid()' <> ''"), 'problem');

  const twoClients = (own, other) => { const got = people('', client(other)); return { ...got, 'prisma/client.js': `const { PrismaClient } = require('@prisma/client');\nexports.prisma = ${own};\n`, 'server.js': got['server.js'].replace("const { PrismaClient } = require('@prisma/client');\n", '').replace(`const prisma = ${BARE};`, "const { prisma } = require('./prisma/client.js');") }; };
  has('the client that answers is kept in a folder called prisma', 'password-hash-sent', twoClients(BARE, LEAN), 'problem');
  has('the same, and it leaves the column out', 'password-hash-sent', twoClients(LEAN, LEAN), '');

  has('several accounts by their mail addresses', 'password-hash-sent', people("{ where: { email: { in: ['a@example.org', 'b@example.org'] } } }"), 'problem');
  has('several accounts by the addresses that were sent', 'password-hash-sent', people('{ where: { email: { in: req.body.emails } } }'), 'problem');

  has('a token of its own, or else the caller\'s, in brackets', 'jwt-unverified', decodes("((await axios.get('https://id.example.com/t')).data.token\n ?? req.headers.authorization)"), 'problem');
  has('a token of its own, in brackets', 'jwt-unverified', decodes("((await axios.get('https://id.example.com/t')).data.token)"), 'hand');

  has('a signature check whose answer is kept and never read', 'unauthenticated-read', signed(TELLS, 'const valid = verifySignature(req);'), 'hand');
  has('one whose answer is kept and only logged', 'unauthenticated-read', signed(TELLS, 'const valid = verifySignature(req); console.log(valid);'), 'hand');
  has('one whose answer is kept and asked for', 'unauthenticated-read', signed(TELLS, 'const valid = verifySignature(req); if (!valid) return res.status(401).end();'), '');

  const login = (first, sent = 'email, password') => serve(`app.post('/login', async (req, res) => { const { ${sent} } = req.body; ${first} const user = await prisma.user.findUnique({ where: { email } }); if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).end(); res.json({ token: jwt.sign({ id: user.id }, process.env.K) }); });`, "const bcrypt = require('bcryptjs');\nconst jwt = require('jsonwebtoken');\nconst tries = new Map();");
  const unlimited = saidOf('auth-rate-limit', login(''));
  ok('review: a sign-in that nothing counts is said', !!unlimited, unlimited || 'nothing');
  has('the number 429, and no counting', 'auth-rate-limit', login('const retryStatus = 429;'), 'problem');
  has('an answer of 429 for something that is not a count', 'auth-rate-limit', login("if (req.query.demo) return res.status(429).end();"), 'problem');
  has('tries that are counted, and turned away', 'auth-rate-limit', login('const n = (tries.get(req.ip) ?? 0) + 1; tries.set(req.ip, n); if (n > 5) return res.status(429).end();'), 'hand');
  has('a grant_type that nothing reads', 'auth-rate-limit', login('', 'grant_type, email, password'), 'problem');

  const link = (before, value) => ({ 'package.json': DEPS, 'link.js': `${before}\nexport function link(session) { const url = new URL('https://example.com/a'); url.searchParams.set('token', ${value}); return fetch(url); }\n` });
  has('a real token, beside a dummy of that name elsewhere', 'secret-in-url', link("function demo() { const token = 'dummy'; return token; }", 'session.token'), 'problem');
  has('the dummy itself', 'secret-in-url', link("const token = 'dummy';", 'token'), 'hand');

  const seats = (columns, check) => ({ 'package.json': DEPS, 'supabase/config.toml': '[auth]\nenable_signup = true\n', 'supabase/migrations/20260101000000_a.sql': `create table public.api_keys (id uuid primary key, org_id uuid, key_hash text, ${columns}scopes text[], constraint c check (scopes <@ array['read:all','admin:all']::text[]));\nalter table public.api_keys enable row level security;\ncreate policy k on public.api_keys for insert to authenticated with check (${check});\n` });
  const ORG = "org_id::text = (auth.jwt() ->> 'org_id')";
  has('the scopes of a key', 'privilege-column-writable', seats('', ORG), 'hand');
  has('the scopes of a key, beside a role that is held', 'privilege-column-writable', seats('role text, ', `${ORG} and role = 'member'`), 'hand');
  has('the role is held, and so are the scopes', 'privilege-column-writable', seats('role text, ', `${ORG} and role = 'member' and scopes = '{read:all}'`), '');

  has('an id that is only read', 'object-ownership', order('const id = req.params.id;'), 'problem');
  has('an id that is asked for, and not whose it is', 'object-ownership', order('if (!req.params.id) return res.status(400).end();'), 'problem');

  const mail = (guard) => ({ 'package.json': DEPS, 'server.js': `import express from 'express';\nconst app = express();\napp.use(express.urlencoded());\nasync function requireUser(req, res, next) {\n  req.user = await sessions.get(req.cookies.sid);\n${guard}  if (!req.user) return res.status(401).end();\n  next();\n}\napp.post('/email', requireUser, async (req, res) => {\n  await db.user.update({ where: { id: req.user.id }, data: { email: req.body.email } });\n  res.json({});\n});\napp.listen(3000);\n` });
  const forged = saidOf('csrf', mail(''));
  has('an Origin that is only logged', 'csrf', mail('  console.log(req.headers.origin);\n'), forged ? 'problem' : 'never');
  has('an Origin that is kept and not compared', 'csrf', mail('  const origin = req.headers.origin;\n'), 'problem');
  has('an Origin that is compared', 'csrf', mail('  if (req.headers.origin !== process.env.APP_URL) return res.status(403).end();\n'), '');
  has('an Origin that is kept, and compared', 'csrf', mail("  const origin = req.get('origin');\n  if (!ALLOWED.includes(origin)) return res.status(403).end();\n"), '');

  const post = (guard) => ({ 'package.json': '{"name":"x","dependencies":{"next":"15","next-auth":"4"}}', 'app/api/posts/route.js': `import { getServerSession } from 'next-auth';\nexport async function POST(req) {\n  const session = await getServerSession();\n  if (!session) return new Response(null, { status: 401 });\n  const { userId, title } = await req.json();\n${guard}  await db.post.create({ data: { userId, title } });\n  return Response.json({});\n}\n` });
  has('an owner that is turned away where it is the caller', 'client-derived-value', post('  if (session.user.id === userId) return new Response(null, { status: 403 });\n'), 'problem');
  has('an owner that is turned away where it is another', 'client-derived-value', post('  if (session.user.id !== userId) return new Response(null, { status: 403 });\n'), '');

  const secret = (guard) => ({ 'package.json': DEPS, 'auth.js': `const jwt = require('jsonwebtoken');\n${guard}\nconst key = process.env.JWT_SECRET || 'made-in-dev';\nexports.sign = (user) => jwt.sign({ id: user.id }, key);\n` });
  has('one value of a secret is refused', 'secret-fallback', secret("if (process.env.JWT_SECRET === 'blocked') throw new Error('no');"), 'problem');
  has('a secret that is missing is refused', 'secret-fallback', secret("if (!process.env.JWT_SECRET) throw new Error('no');"), '');

  has('a size inside the body', 'sql-concat', list('req.body.page.size'), 'problem');
  has('a length two steps down', 'sql-concat', list('body.page.length', 'const { body } = req;'), 'problem');

  const dir = join(UNIT, 'too-long');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), DEPS);
  writeFileSync(join(dir, 'server.js'), `const app = require('express')();\napp.post('/a', (req, res) => { res.json(eval(req.body.expression)); });\n${'// a line that is short\n'.repeat(70000)}`);
  const r = scan(dir, { only: ['dynamic-eval'] });
  ok('review: a file too large to follow makes the run partial', r.status === 'partial' && /server\.js: too large to follow/.test(r.reason), `${r.status} ${r.reason ?? ''}`.slice(0, 200));
}

// Large file versions: searched in 1 MB windows that overlap by 8 KB, each
// key counted once by its position.
{
  const M = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
  const size = 1024 * 1024;
  const step = size - 8 * 1024;
  const edge = ['sk', 'test', M, 'edge'].join('_');
  const inOverlap = ['sk', 'test', M, 'overlap'].join('_');
  const text = Array.from({ length: 3 * size }, () => ' ');
  const put = (at, v) => { for (let i = 0; i < v.length; i++) text[at + i] = v[i]; };
  put(size - 30, edge);
  put(step + 100, inOverlap);
  const joined = text.join('');
  const found = findKeysWindowed(joined);
  ok('windows: a key across a window\'s edge is found whole, once, at its position', found.filter((k) => k.value === edge).length === 1 && found.find((k) => k.value === edge).index === size - 30, found.map((k) => `${k.index}:${k.length}`).join());
  ok('windows: a key inside the overlap is counted once', found.filter((k) => k.value === inOverlap).length === 1);
  ok('windows: no piece of a key is reported as a key of its own', found.length === 2);

  const repo = join(UNIT, 'history-large');
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  const g = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Kerckhoffs unit', '-c', 'user.email=unit@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'package-lock.json'), joined);
  g('add', '-A'); g('commit', '-q', '-m', 'a 3 MB version with a key on a window boundary');
  writeFileSync(join(repo, 'package-lock.json'), '{}');
  g('add', '-A'); g('commit', '-q', '-m', 'small');
  const r = scan(repo, { only: ['secret-in-history'] });
  ok('history: a 3 MB version is read: its key on a window boundary is found, once, and the run is complete', r.status === 'complete' && r.findings.length === 2 && !JSON.stringify(r).includes(M), `${r.status} ${r.reason ?? ''} ${r.findings.length}`);
  g('gc', '-q');
  const packed = scan(repo, { only: ['secret-in-history'] });
  ok('history: the same, read from a pack', packed.status === 'complete' && packed.findings.length === 2);

  writeFileSync(join(repo, 'package-lock.json'), joined);
  const still = scan(repo, { only: ['secret-in-history'] });
  ok('history: a key still in a current file over 1 MB, which secret-in-repo does not read, is reported, saying where it is', still.findings.length === 2 && still.findings.every((f) => /still in package-lock\.json, a file over 1 MB that secret-in-repo does not read/.test(f.message)));
  writeFileSync(join(repo, 'package-lock.json'), '{}');

  writeFileSync(join(repo, 'big.json'), '1,'.repeat(33 * size));
  g('add', '-A'); g('commit', '-q', '-m', 'over 64 MB');
  const big = scan(repo, { only: ['secret-in-history'] });
  ok('history: a version over 64 MB makes the run partial and is named', big.status === 'partial' && /1 file version over 64 MB in history not read: big\.json \([0-9a-f]{12}, 66\.0 MB\)/.test(big.reason), big.reason);
  rmSync(repo, { recursive: true, force: true });
}

// secret-in-history's two budgets: lockfiles, and everything else. History
// is read newest first, so past a budget the oldest versions go unread and
// the reason names where reading stopped. The budgets are lowered here so
// no test writes a gigabyte.
const M5 = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
const gitRepo = (name) => {
  const repo = join(UNIT, name);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  const g = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Kerckhoffs unit', '-c', 'user.email=unit@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  // Commits are ordered by time, then id: distinct dates keep the order
  // fixed when a test runs within one second.
  let when = 1767000000;
  const commit = (files, message) => {
    for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(repo, f)), { recursive: true }); if (t === null) rmSync(join(repo, f)); else writeFileSync(join(repo, f), t); }
    g('add', '-A');
    const date = `${when += 60} +0000`;
    execFileSync('git', ['-C', repo, '-c', 'user.name=Kerckhoffs unit', '-c', 'user.email=unit@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    return g('rev-parse', 'HEAD');
  };
  return { repo, g, commit };
};
const key5 = (tag) => ['sk', 'test', M5, tag].join('_');
const fileOf = (f) => f.where.locations[0].file;
{
  const { repo, commit } = gitRepo('history-budgets');
  const filler = (n, tag) => `${tag}\n${'x'.repeat(60 * 1024)}\n${n}\n`;
  commit({ 'yarn.lock': `# yarn lockfile v1\nregistry-token "${key5('yarn')}"\n`, 'server.js': `export const k = '${key5('server')}';\n` }, 'old keys');
  commit({ 'yarn.lock': '# yarn lockfile v1\n', 'server.js': 'export const k = process.env.K;\n' }, 'old keys out');
  const churn = [];
  for (let i = 0; i < 3; i++) churn.push(commit({ 'package-lock.json': filler(i, '{"lockfileVersion": 3}'), 'notes.md': filler(i, '# notes') }, `churn ${i}`));
  commit({ 'bun.lock': `{ "lockfileVersion": 1, "token": "${key5('bun')}" }\n`, 'config.js': `export const k = '${key5('config')}';\n` }, 'new keys');
  commit({ 'bun.lock': '{ "lockfileVersion": 1 }\n', 'config.js': 'export const k = process.env.K;\n' }, 'new keys out');
  const saved = { ...BUDGETS };
  try {
    BUDGETS.lockfiles = 100 * 1024;
    const r = scan(repo, { only: ['secret-in-history'] });
    ok('history budgets: past the lockfile budget, newest first: the new lockfile key is found, the old one is not, and the reason names where reading stopped', r.status === 'partial' && r.reason.includes(`history is read newest first, so 4 lockfile versions from commit ${churn[1].slice(0, 12)}`) && !/other than lockfiles/.test(r.reason) && r.findings.map(fileOf).sort().join() === 'bun.lock,config.js,server.js', `${r.reason} | ${r.findings.map(fileOf)}`);
    Object.assign(BUDGETS, saved, { other: 100 * 1024 });
    const o = scan(repo, { only: ['secret-in-history'] });
    ok('history budgets: past the other budget, the old key is unread, lockfiles are all read, and the reason names the commit', o.status === 'partial' && o.reason.includes(`so 4 file versions from commit ${churn[1].slice(0, 12)}`) && !/the lockfile budget/.test(o.reason) && o.findings.map(fileOf).sort().join() === 'bun.lock,config.js,yarn.lock', `${o.reason} | ${o.findings.map(fileOf)}`);
    Object.assign(BUDGETS, saved);
    const full = scan(repo, { only: ['secret-in-history'] });
    ok('history budgets: under both, the run is complete and every key is found', full.status === 'complete' && full.findings.length === 4);
    writeFileSync(join(repo, 'yarn.lock'), `# yarn lockfile v1\nregistry-token "${key5('yarn')}"\n`);
    writeFileSync(join(repo, 'bun.lock'), `{ "lockfileVersion": 1, "token": "${key5('bun')}" }\n`);
    const now = scan(repo, { only: ['secret-in-history', 'secret-in-repo'] });
    ok('secret-in-repo reads the current yarn.lock and bun.lock, and history leaves those keys to it', ['yarn.lock', 'bun.lock'].every((f) => now.findings.some((x) => x.check === 'secret-in-repo' && fileOf(x) === f) && !now.findings.some((x) => x.check === 'secret-in-history' && fileOf(x) === f)) && !JSON.stringify(now).includes(M5), now.findings.map((x) => `${x.check} ${fileOf(x)}`).join());
  } finally {
    Object.assign(BUDGETS, saved);
    rmSync(repo, { recursive: true, force: true });
  }
}

// Pushed or not: a key only in commits no remote branch reaches is to be
// taken out before pushing; one a remote branch reaches, or in a clone with
// no remote branch, is to be rotated.
{
  const { repo, g, commit } = gitRepo('history-remotes');
  commit({ 'a.js': `export const k = '${key5('pushed')}';\n` }, 'pushed key');
  const pushedAt = commit({ 'a.js': 'export const k = process.env.K;\n' }, 'pushed key out');
  commit({ 'b.js': `export const k = '${key5('local')}';\n` }, 'local key');
  commit({ 'b.js': 'export const k = process.env.K;\n' }, 'local key out');
  const none = scan(repo, { only: ['secret-in-history'] });
  ok('remotes: with no remote branch, every key is to be rotated', none.findings.length === 2 && none.findings.every((f) => !/has not been pushed/.test(f.message)));
  g('update-ref', 'refs/remotes/origin/main', pushedAt);
  const r = scan(repo, { only: ['secret-in-history'] });
  const by = Object.fromEntries(r.findings.map((f) => [fileOf(f), f]));
  ok('remotes: a key a remote branch reaches is to be rotated', /Rotate the key/.test(by['a.js']?.message) && !/has not been pushed/.test(by['a.js']?.message));
  ok('remotes: a key only in local commits is to be taken out before pushing', /has not been pushed, as far as this clone knows/.test(by['b.js']?.message) && /git rebase -i/.test(by['b.js']?.kerckhoffs.fix.note), by['b.js']?.message);
  const saved = { ...BUDGETS };
  try {
    BUDGETS.other = 100;
    const cut = scan(repo, { only: ['secret-in-history'] });
    ok('remotes: when a budget leaves versions unread, the local key is still found but not called unpushed', cut.findings.length === 1 && fileOf(cut.findings[0]) === 'b.js' && !/has not been pushed/.test(cut.findings[0].message), cut.findings.map((f) => `${fileOf(f)} ${f.message.slice(0, 60)}`).join());
  } finally { Object.assign(BUDGETS, saved); }
  g('pack-refs', '--all');
  const packed = scan(repo, { only: ['secret-in-history'] });
  ok('remotes: a packed remote branch counts the same', packed.findings.filter((f) => /has not been pushed/.test(f.message)).map(fileOf).join() === 'b.js');
  g('update-ref', 'refs/remotes/origin/main', g('rev-parse', 'HEAD'));
  const all = scan(repo, { only: ['secret-in-history'] });
  ok('remotes: once a remote branch has every commit, both keys are to be rotated', all.findings.length === 2 && all.findings.every((f) => !/has not been pushed/.test(f.message)));
  rmSync(repo, { recursive: true, force: true });
}

// history.since: a commit (full or abbreviated) or a date; versions
// introduced before it are left out, in a note; a commit that is not there
// refuses the scan.
{
  const { repo, commit } = gitRepo('history-since');
  commit({ 'a.js': `export const k = '${key5('early')}';\n` }, 'early key');
  commit({ 'a.js': 'export const k = process.env.K;\n' }, 'early key out');
  const cutAt = commit({ 'b.js': `export const k = '${key5('late')}';\n` }, 'late key');
  commit({ 'b.js': 'export const k = process.env.K;\n' }, 'late key out');
  const withSince = (since) => { writeFileSync(join(repo, 'kerckhoffs.config.json'), JSON.stringify({ history: { since } })); return scan(repo, { only: ['secret-in-history'] }); };
  for (const [label, value] of [['a full commit id', cutAt], ['an abbreviated commit id', cutAt.slice(0, 9)], ['a date', new Date((1767000000 + 170) * 1000).toISOString().slice(0, 19) + 'Z']]) {
    const r = withSince(value);
    ok(`since: ${label} leaves out the earlier versions, in a note, not a gap`, r.status === 'complete' && r.findings.map(fileOf).join() === 'b.js' && JSON.stringify(r.kerckhoffs).includes(`history.since in kerckhoffs.config.json is ${value}: 2 earlier commits not read`), `${r.status} ${r.findings.map(fileOf)} ${r.reason ?? ''}`);
  }
  const later = new Date((1767000000 + 150) * 1000).toISOString().slice(0, 19) + 'Z';
  writeFileSync(join(repo, 'c.js'), `export const k = '${key5('backdated')}';\n`);
  execFileSync('git', ['-C', repo, 'add', '-A']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=u', '-c', 'user.email=u@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'backdated'], { env: { ...process.env, GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000' } });
  commit({ 'c.js': 'export const k = process.env.K;\n' }, 'backdated key out');
  const back = withSince(later);
  ok('since: a commit backdated on top of newer history is still read', back.findings.some((f) => fileOf(f) === 'c.js'), back.findings.map(fileOf).join());
  const unknown = withSince('0000000deadbeef');
  ok('since: a commit that is not in .git refuses the scan', unknown.status === 'refused' && /history\.since is 0000000deadbeef, which is no commit in \.git/.test(unknown.reason), unknown.reason);
  const bad = withSince('2026-02-30');
  ok('since: a date that does not exist refuses the scan', bad.status === 'refused' && /which is not a date/.test(bad.reason), bad.reason);
  const tree = execFileSync('git', ['-C', repo, 'rev-parse', `${cutAt}^{tree}`], { encoding: 'utf8' }).trim();
  const notCommit = withSince(tree);
  ok('since: an id that is not a commit refuses the scan', notCommit.status === 'refused' && /which is a tree, not a commit/.test(notCommit.reason), notCommit.reason);
  rmSync(repo, { recursive: true, force: true });
}

// .git files, commondir and alternates, as git writes them: a worktree and
// a clone made with --shared. What they name but is not there is a gap.
{
  const { repo, g, commit } = gitRepo('history-layout');
  commit({ 'a.js': `export const k = '${key5('layout')}';\n` }, 'key');
  commit({ 'a.js': 'export const k = process.env.K;\n' }, 'key out');
  const wt = join(UNIT, 'history-layout-wt');
  rmSync(wt, { recursive: true, force: true });
  g('worktree', 'add', '-q', wt, '-b', 'side');
  const w = scan(wt, { only: ['secret-in-history'] });
  ok('layout: a worktree (.git file, commondir) is read through to the shared objects', w.status === 'complete' && w.findings.length === 1, `${w.status} ${w.reason ?? ''}`);
  const shared = join(UNIT, 'history-layout-shared');
  rmSync(shared, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', '--shared', repo, shared]);
  const sh = scan(shared, { only: ['secret-in-history'] });
  ok('layout: a clone made with --shared reads its alternate store', sh.status === 'complete' && sh.findings.length === 1, `${sh.status} ${sh.reason ?? ''}`);
  writeFileSync(join(shared, '.git', 'objects', 'info', 'alternates'), `${join(UNIT, 'gone', 'objects')}\n`);
  const gone = scan(shared, { only: ['secret-in-history'] });
  ok('layout: an alternate store that is not there is named, and the run is partial', gone.status === 'partial' && /objects\/info\/alternates names .*gone\/objects, which is not here, so the objects stored there were not read/.test(gone.reason), gone.reason);
  writeFileSync(join(wt, '.git'), 'gitdir: ../nowhere/.git/worktrees/x\n');
  const lost = scan(wt, { only: ['secret-in-history'] });
  ok('layout: a .git file naming a directory that is not there is a gap, named', lost.status === 'partial' && /\.git names \.\.\/nowhere\/\.git\/worktrees\/x as its git directory, which is not here/.test(lost.reason), lost.reason);
  for (const d of [wt, shared]) rmSync(d, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
}

// Objects the history names but .git does not hold: in a partial clone, a
// named reason with how to fetch them; otherwise, damage, named as such.
{
  const { repo, g, commit } = gitRepo('history-partial');
  commit({ 'a.js': `export const k = '${key5('partial')}';\n` }, 'key');
  commit({ 'a.js': 'export const k = process.env.K;\n' }, 'key out');
  const blob = g('rev-parse', 'HEAD~1:a.js');
  rmSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  const damaged = scan(repo, { only: ['secret-in-history'] });
  ok('partial clones: a missing object in a full clone is a gap that says to run git fsck', damaged.status === 'partial' && /1 object named by a commit or tree is not in \.git, so what it holds was not read; git fsck says which/.test(damaged.reason), damaged.reason);
  g('config', 'extensions.partialClone', 'origin');
  const partial = scan(repo, { only: ['secret-in-history'] });
  ok('partial clones: extensions.partialClone names the reason and the fix', partial.status === 'partial' && /this is a partial clone \(extensions\.partialClone is set in \.git\/config\), so 1 object it never fetched was not read; fetch them \(remove the remote's partialclonefilter setting, then git fetch --refetch\) or clone in full/.test(partial.reason), partial.reason);
  rmSync(repo, { recursive: true, force: true });
}

// The seven issuers of 0.5.1: Vercel by its documented prefixes; Resend,
// Twilio, Upstash, Pinecone, Mailgun and Postmark by the names their
// documentation gives (no documented prefix); identifiers and documented
// test values are not secrets.
{
  const tail = 'KERCKHOFFSFIXTURENOTAKEY';
  for (const [prefix, kind] of [['vcp', 'personal access token'], ['vci', 'integration token'], ['vca', 'app access token'], ['vcr', 'app refresh token'], ['vck', 'AI Gateway API key']]) {
    const found = findKeysWindowed(`t = "${[prefix, tail].join('_')}"`);
    ok(`issuers: Vercel's ${prefix}_ is read as its ${kind}`, found.length === 1 && found[0].key.issuer === 'vercel' && found[0].key.kind === kind);
  }
  ok('issuers: a word that starts vcp_ but is short is not a key', findKeysWindowed('vcp_abc').length === 0);
  const names = ['RESEND_API_KEY', 'TWILIO_AUTH_TOKEN', 'TWILIO_API_SECRET', 'UPSTASH_REDIS_REST_TOKEN', 'QSTASH_TOKEN', 'QSTASH_CURRENT_SIGNING_KEY', 'PINECONE_API_KEY', 'MAILGUN_API_KEY', 'POSTMARK_SERVER_TOKEN', 'POSTMARK_ACCOUNT_TOKEN', 'VERCEL_TOKEN', 'AI_GATEWAY_API_KEY', 'BLOB_READ_WRITE_TOKEN'];
  const missed = names.filter((n) => !secretToken(n, M5));
  ok('issuers: every documented secret name of the name-only issuers is a secret name', !missed.length, missed.join());
  ok('issuers: the same names behind a public prefix are caught', secretToken('RESEND_API_KEY', M5) === "Resend's API key");
  ok('issuers: names the documentation gives identifiers are not secrets', ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY', 'PINECONE_API_KEY_ID', 'UPSTASH_REDIS_REST_URL'].every((n) => !secretToken(n, M5)));
  ok('issuers: a Twilio SID is an identifier, even under a secret name', !secretToken('TWILIO_API_SECRET', `SK${'0123456789abcdef'.repeat(2)}`) && !secretToken('APP_SECRET', `AC${'0123456789abcdef'.repeat(2)}`));
  ok("issuers: Postmark's documented test token is not a secret", !secretToken('POSTMARK_SERVER_TOKEN', 'POSTMARK_API_TEST'));
  const fb = join(UNIT, 'firebase-env');
  rmSync(fb, { recursive: true, force: true });
  mkdirSync(fb, { recursive: true });
  const gkey = ['AIza', 'Sy', M5, '12345'].join('');
  writeFileSync(join(fb, 'package.json'), JSON.stringify({ name: 'x', dependencies: { firebase: '11' } }));
  writeFileSync(join(fb, '.env.local'), `VITE_FIREBASE_API_KEY=${gkey}\nVITE_MAPS_API_KEY=${gkey.replace('12345', '67890')}\n`);
  const r = scan(fb, { only: ['google-api-key'] });
  ok('google-api-key: a Firebase key in an environment file is info, and another Google key beside it is not', r.findings.length === 1 && r.findings[0].severity === 'info' && /VITE_FIREBASE_API_KEY, a Firebase config's apiKey/.test(r.findings[0].message) && !JSON.stringify(r).includes(M5), r.findings.map((f) => f.message.slice(0, 80)).join());
  writeFileSync(join(fb, 'package.json'), JSON.stringify({ name: 'x', dependencies: { firebase: '11', '@google/genai': '1' } }));
  ok('google-api-key: in a Gemini project the env key is not info here (it is a secret)', scan(fb, { only: ['google-api-key'] }).findings.length === 0);
  rmSync(fb, { recursive: true, force: true });
  const resendWebhook = resolver(UNIT)(classify(`whsec_${tail}12`), { variable: 'RESEND_WEBHOOK_SECRET' });
  ok('issuers: a whsec_ secret under a RESEND name is named Resend\'s', phraseOf(resendWebhook) === 'a Resend webhook signing secret');
}

// The YAML subset reader (lib/yaml.js): each construct it takes, against
// values worked out from YAML 1.2.2; each construct it refuses, with its
// line; and the bounds on aliases and nesting.
{
  const y = (text) => { const r = parseYaml(text); return r.error ? `line ${r.error.line}: ${r.error.message}` : JSON.stringify(plainYaml(r.value)); };
  const takes = [
    ['block mappings and sequences, a compact map in a list, a nested list', 'a: 1\nb:\n  c: x # comment\nlist:\n- one\n- two: 2\n  three: 3\n-   - nested\n', { a: '1', b: { c: 'x' }, list: ['one', { two: '2', three: '3' }, ['nested']] }],
    ['flow mappings and sequences, nested, with an empty value', 'svc: { image: "x:1", ports: [ "80:80", 443 ], env: {A: 1, B: } }\nurl: http://a.b/c?d=e#f\n', { svc: { image: 'x:1', ports: ['80:80', '443'], env: { A: '1', B: null } }, url: 'http://a.b/c?d=e#f' }],
    ['a literal block scalar keeps lines and extra indentation', 'lit: |\n  a\n   b\n\n  c\n', { lit: 'a\n b\n\nc\n' }],
    ['a folded block scalar folds lines, keeps blank and more-indented ones, and strips with -', 'fold: >-\n  one\n  two\n\n  three\n    more\n  end\n', { fold: 'one two\nthree\n  more\nend' }],
    ['keep (+) and an indentation indicator', 'keep: |+\n  x\n\nind: |2-\n    two\n   one\nnext: 1\n', { keep: 'x\n\n', ind: '  two\n one', next: '1' }],
    ['double-quoted escapes and an escaped line break', 'k: "\\x41\\u00e9 \\"q\\" end\\\n   joined"\n', { k: 'Aé "q" endjoined' }],
    ['quoted scalars over lines, and a doubled single quote', 'k: "a\n  b\n\n  c"\ns: \'it\'\'s\'\n', { k: 'a b\nc', s: "it's" }],
    ['a plain scalar over lines', 'k: this is\n  folded text\n\n  para\nj: 2\n', { k: 'this is folded text\npara', j: '2' }],
    ['no type conversion: on, yes, no and ~ stay strings', 'on:\n  push:\n    branches: [main]\nyes: no\nn: ~\n', { on: { push: { branches: ['main'] } }, yes: 'no', n: '~' }],
    ['a sequence at its key\'s indentation', 'environment:\n- A=1\n- B\n', { environment: ['A=1', 'B'] }],
    ['a leading --- and a closing ...', '--- \nx: 1\n...\n', { x: '1' }],
    ['an anchor on the line before its mapping, and an alias to it', 'x-env: &env\n  A: 1\ns:\n  environment: *env\n', { 'x-env': { A: '1' }, s: { environment: { A: '1' } } }],
    ['merge keys: the mapping\'s own keys win, then the first map named', 'base: &b\n  A: 1\n  B: 2\nother: &o\n  B: 9\n  C: 3\nsvc:\n  <<: [*b, *o]\n  A: own\n', { base: { A: '1', B: '2' }, other: { B: '9', C: '3' }, svc: { A: 'own', B: '2', C: '3' } }],
  ];
  for (const [name, text, want] of takes) ok(`yaml: ${name}`, y(text) === JSON.stringify(want), y(text));
  const refuses = [
    ['a tag', 'a: 1\nb: !reset []\n', 2, 'a tag (!)'],
    ['a directive', '%YAML 1.2\n---\na: 1\n', 1, 'a directive (%YAML or %TAG)'],
    ['a second document', 'a: 1\n---\nb: 2\n', 2, 'more than one document'],
    ['a complex key', '? a\n: b\n', 1, 'a complex key (?)'],
    ['a tab in indentation', 'a:\n\tb: 1\n', 2, 'a tab in indentation'],
    ['a duplicate key', 'a: 1\nb: 2\na: 3\n', 3, 'a duplicate key'],
    ['an alias to an anchor not defined before it', 'a: *nope\nb: &nope 1\n', 1, 'an alias to an anchor not defined before it'],
    ['a mapping on its key\'s line', 'a: b: c\n', 1, 'a block mapping on the same line as its key'],
    ['a merge key whose value is not a mapping', 'a: &a 1\nb:\n  <<: *a\n', 3, 'a merge key (<<) whose value is not a mapping or a list of them'],
    ['an unclosed flow collection', 'a: [1, 2\n', 1, 'a flow collection that is not closed'],
  ];
  for (const [name, text, line, message] of refuses) {
    const r = parseYaml(text);
    ok(`yaml: refuses ${name}, naming line ${line}`, r.error?.line === line && r.error.message === message, JSON.stringify(r.error));
  }
  const laughs = ['a: &a [x,x,x,x,x,x,x,x,x,x]', ...'bcde'.split('').map((c, i) => `${c}: &${c} [${Array(10).fill(`*${'abcde'[i]}`).join(',')}]`)].join('\n');
  const t0 = Date.now();
  const lol = parseYaml(laughs);
  ok(`yaml: aliases that expand past ${MAX_EXPANDED} nodes are refused, quickly`, /expand past/.test(lol.error?.message ?? '') && Date.now() - t0 < 1000, JSON.stringify(lol.error));
  const deep = parseYaml(`${Array.from({ length: 70 }, (_, i) => `${' '.repeat(i)}k:`).join('\n')} v\n`);
  ok('yaml: nesting past 64 levels is refused', /nesting deeper/.test(deep.error?.message ?? ''));
  const lines = parseYaml('a:\n  b: 1\n  c:\n    - x\n');
  ok('yaml: keys and scalars keep their lines', lines.value.entries[0].value.entries[1].line === 3 && lines.value.entries[0].value.entries[1].value.items[0].line === 4);
  const resetOpts = { tags: ['reset', 'override'] };
  const t = parseYaml('a: !reset { X: 1 }\nb: !override\n  Y: 2\nc: [1, !reset 2]\n', resetOpts);
  ok('yaml: with the Compose tags allowed, !reset is an empty value and !override the value itself', !t.error && JSON.stringify(plainYaml(t.value)) === '{"a":null,"b":{"Y":"2"},"c":["1",null]}', JSON.stringify(t.error ?? plainYaml(t.value)));
  ok('yaml: without them, and for any other tag or a tag on a key, a tag is an error', parseYaml('a: !reset 1\n').error?.message === 'a tag (!)' && parseYaml('a: !reference 1\n', resetOpts).error?.message === 'a tag (!)' && parseYaml('!reset a: 1\n', resetOpts).error?.message === 'a tag on a key');
  ok('yaml: an error message never quotes the file', !/secretvalue/.test(JSON.stringify(parseYaml('a: !secretvalue x\n').error)) && !/secretname/.test(JSON.stringify(parseYaml('*secretname: 1\n').error)));
}

// What a variable's value holds as written (lib/env.js, written), in
// Compose's syntax and dotenv-expand's, and whether that text is only URL
// punctuation and host names (urlOnly), as 0.5.3 decides.
{
  const W = [
    ['compose', '', '${NAME}', null], ['compose', '', '$NAME', null], ['compose', '', '${NAME:?set it}', null],
    ['compose', '', '${NAME:-default-text}', 'default-text'], ['compose', '', '${NAME:+alt}', 'alt'], ['compose', '', '${A:-${B:-deep}}', 'deep'],
    ['compose', '', 'pa$$word', 'pa$word'], ['compose', '', '$${NAME}', '${NAME}'], ['compose', '', 'x${A}y', 'xy'],
    ['dotenv', '', '${NAME}', null], ['dotenv', '"', 'a\\$b', 'a$b'], ['dotenv', '', '${NAME:-d}', 'd'], ['dotenv', '', 'pa$$WORD', 'pa$'], ['dotenv', '', '$Xk9pQ2vLm', '$Xk9pQ2vLm'], ['dotenv', '', '$abcdef', '$abcdef'], ['compose', '', '$NAMEsuffix', '$NAMEsuffix'], ['dotenv', '', '$2b$12$abc', '$2b$12$abc'],
    ['dotenv', "'", '${NAME}', '${NAME}'], ['dotenv', '`', '$NAME', '$NAME'], ['compose', "'", '${NAME}', '${NAME}'],
  ];
  for (const [dialect, quote, value, want] of W) ok(`written: ${dialect}${quote ? ` ${quote}quoted${quote}` : ''} ${value} is ${JSON.stringify(want)}`, written(value, { dialect, quote }) === want, JSON.stringify(written(value, { dialect, quote })));
  const U = [
    [':', true], ['', true], ['postgres://:@db:5432/app', true], ['postgresql://:@db.internal:5432/app_db-1', true], ['mongodb+srv://:@cluster0.example.net/shop', true],
    ['redis://:@cache:6379', true], ['rediss://:@cache:6380/0', true], ['amqp://:@mq:5672', true], ['postgres://:@[::1]:5432/app', true], ['https:///', true], [':@db', true],
    ['postgres://admin:@db/app', false], ['postgres://:pw@db/app', false], ['postgres://:@db/app/extra', false], [`postgres://:@db/${'a'.repeat(64)}`, false], ['postgres://:@db/app.db', false],
    ['postgres://:@db/app?sslmode=require', false], ['https://h/app', false], ['http://:@h/x', false], ['https://hooks.example.test/services//tok', false],
    ['redis', false], ['hunter2', false], [`postgres://:@${'a'.repeat(64)}.example.net/app`, false], ['postgres://:@-db-/app', false], ['postgres://:@db:123456/app', false], ['postgres://:@db/app#frag', false], ['postgres://:@[0123456789abcdef0123456789abcdef]/app', false],
  ];
  for (const [text, want] of U) ok(`urlOnly: ${JSON.stringify(text.length > 50 ? `${text.slice(0, 47)}...` : text)} is ${want ? 'only URL parts' : 'written text'}`, urlOnly(text) === want);
  ok('env: parse keeps the quote each value was written in', parseEnv('A="x"\nB=\'y\'\nC=`z`\nD=w # c\n').map((v) => v.quote).join('|') === '"|\'|`|');
}

// Compose files (lib/compose.js): what a service names, relative to the
// compose file, and what is left out with a note.
{
  const dir = join(UNIT, 'compose');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'deploy', 'api'), { recursive: true });
  mkdirSync(join(dir, 'docker'), { recursive: true });
  writeFileSync(join(dir, 'docker', 'Dockerfile-dev'), 'FROM node:22\nCOPY . .\n');
  writeFileSync(join(dir, 'deploy', 'api', '.env'), `API_SECRET=${M5}\n`);
  writeFileSync(join(dir, 'deploy', 'compose.yaml'), [
    'services:',
    '  api:',
    '    build: { context: ./api, dockerfile: ../../docker/Dockerfile-dev, args: [ NPM_TOKEN, "NODE_ENV=production" ] }',
    '    env_file: [ { path: ./api/.env, required: false }, ../../outside.env ]',
    '    environment: [ "A=1", B ]',
    '  remote:',
    '    build: https://github.com/kerckhoffs-fixture/x.git',
    '  missing:',
    '    build: ./nowhere',
    '',
  ].join('\n'));
  const c = readCompose(dir, 'deploy/compose.yaml');
  const api = c.services.find((x) => x.name === 'api');
  ok('compose: a build\'s context and Dockerfile are read relative to the compose file', api.build?.context === 'deploy/api' && api.build.dockerfile === 'docker/Dockerfile-dev', JSON.stringify(api.build));
  ok('compose: list-form args and environment', api.build.args.map((a) => `${a.name}=${a.value}`).join() === 'NPM_TOKEN=null,NODE_ENV=production' && api.environment.map((v) => v.name).join() === 'A,B');
  ok('compose: env_file in its long form, and one outside the root left out with a note', api.envFiles.map((e) => e.path).join() === 'deploy/api/.env' && c.notes.some((n) => /an env_file outside the scan root/.test(n)) && !c.notes.some((n) => /outside\.env/.test(n)));
  ok('compose: a remote context and a context that is not there are notes', c.notes.some((n) => /remote is remote/.test(n)) && c.notes.some((n) => /build context of missing is not a directory under the scan root/.test(n)), c.notes.join(' | '));
  mkdirSync(join(UNIT, 'compose-outside'), { recursive: true });
  writeFileSync(join(UNIT, 'compose-outside', '.env'), `API_SECRET=${M5}\n`);
  symlinkSync(join(UNIT, 'compose-outside'), join(dir, 'linked'));
  writeFileSync(join(dir, 'compose.yaml'), 'services:\n  linked:\n    build: { context: ./linked, dockerfile: ../docker/Dockerfile-dev }\n');
  const linked = readCompose(dir, 'compose.yaml');
  ok('compose: a build context that is a link out of the root is a note, never walked', !linked.services[0].build && linked.notes.some((n) => /not a directory under the scan root/.test(n)), linked.notes.join(' | '));
  writeFileSync(join(dir, 'compose.yaml'), 'services:\n  app:\n    environment:\n      DB_PASSWORD: ${DB_PASSWORD}\n      APP_SECRET: ${APP_SECRET:?set it}\n      JWT_SECRET: ${JWT_SECRET:-a-default-written-here}\n      SESSION_SECRET: prefix${SUFFIX}\n      COOKIE_SECRET: pa$$word-literal\n      API_SECRET: ${API_SECRET:-${FALLBACK_SECRET}}\n      SIGNING_SECRET: ${KEY:+written-alternative}\n      LITERAL_SECRET: $${not-a-variable}\n  reset:\n    environment: !reset\n      RESET_SECRET: still-written-here\n      "ODD NAME SECRET": value-here\n');
  const interp = scan(dir, { only: ['secret-in-repo'] }).findings.filter((f) => fileOf(f) === 'compose.yaml').map((f) => f.kerckhoffs.variable).sort().join();
  const odd = readCompose(dir, 'compose.yaml');
  ok('compose: a variable name outside the shell\'s shape is a note that never quotes it', odd.notes.some((n) => /compose\.yaml:\d+: a variable whose name is not a shell name/.test(n)) && !odd.notes.some((n) => /ODD NAME/.test(n)));
  ok('secret-in-repo: in compose, what is written is judged: defaults, alternatives, text around variables, $$, values under !reset; a variable alone is not', interp === 'COOKIE_SECRET,JWT_SECRET,LITERAL_SECRET,RESET_SECRET,SESSION_SECRET,SIGNING_SECRET', interp);
  rmSync(join(dir, 'compose.yaml'));
  const r = scan(dir, { only: ['dockerfile-copies-env', 'secret-build-arg'] });
  ok('dockerfile: a Dockerfile only a compose file names is judged against that context', r.findings.some((f) => f.check === 'dockerfile-copies-env' && /deploy\/api\/\.env is in it/.test(f.message)), r.findings.map((f) => f.message.slice(0, 80)).join(' | '));
  ok('secret-build-arg: a secret arg compose passes is reported at the compose file', r.findings.some((f) => f.check === 'secret-build-arg' && fileOf(f) === 'deploy/compose.yaml' && /build: secrets:/.test(f.message)));
  writeFileSync(join(dir, 'compose.override.yaml'), 'services:\n  api:\n    environment: !reset []\n    build: !override\n      context: .\n');
  const tagged = scan(dir, { only: ['secret-in-repo', 'dockerfile-copies-env'] });
  ok("compose: Compose's !reset and !override are read, not a gap", tagged.status !== 'partial', tagged.reason);
  writeFileSync(join(dir, 'compose.override.yaml'), 'services:\n  api:\n    build: !reset\n');
  ok('compose: build: !reset builds nothing', readCompose(dir, 'compose.override.yaml').services[0].build === null);
  writeFileSync(join(dir, 'compose.override.yaml'), 'services:\n  api:\n    environment: !reset []\n    labels: !reference [x]\n');
  const p = scan(dir, { only: ['secret-in-repo', 'dockerfile-copies-env'] });
  ok('compose: any other tag makes the run partial, naming the file and line once', p.status === 'partial' && (p.reason.match(/compose\.override\.yaml:4: not read: a tag \(!\)/g) ?? []).length === 1, p.reason);
  rmSync(dir, { recursive: true, force: true });
  rmSync(join(UNIT, 'compose-outside'), { recursive: true, force: true });
}

// Keys known by their issuers' example shapes (0.5.2): Resend re_, Upstash
// sig_, and Pinecone's documented pckey_ format. Short re_ words are not keys.
{
  const resend = ['re', 'KRKHOFFS', 'FIXTURENOTAKEY1234567890'].join('_');
  const qstash = ['sig', 'KERCKHOFFSFIXTURENOTAKEY1234'].join('_');
  const pinecone = ['pckey', 'kerckhoffs-fixture', '0123456789abcdef'.repeat(2)].join('_');
  ok('issuers: a Resend key in the shape of its example', classify(resend)?.issuer === 'resend');
  ok('issuers: a QStash signing key in the shape of its example', classify(qstash)?.kind === 'QStash signing key');
  ok('issuers: a Pinecone key in its documented format, with pckey_ as its prefix', classify(pinecone)?.issuer === 'pinecone' && classify(pinecone).prefix === 'pckey_');
  ok('issuers: re_ words in code are not keys', findKeys('re_compile = re.compile(x); k = "re_abc123"; d = "re_xxxxxxxxx"; r = re_' + 'matchall_of_the_words').length === 0);
  ok('issuers: pcsk_, whose one example is pcsk_abc123, is not read by value', classify(['pcsk', 'abc123def456ghi789jkl012'].join('_')) === null);
  ok('issuers: a re_ value of another shape is a key under a Resend name only', classifyNamed('re_abcdefghijklmnop', 'RESEND_API_KEY')?.issuer === 'resend' && classifyNamed('re_abcdefghijklmnop', 'REGEX_NAME') === null && classifyNamed('re_aud_1', 'RESEND_AUDIENCE_ID') === null);
  const local = ['sig', '7kYjw48mhY7kAjqNGcy6cr29RJ6r'].join('_');
  ok("issuers: Upstash's published local signing key is not a key, by value or by name", classify(local) === null && !secretToken('QSTASH_CURRENT_SIGNING_KEY', local));
  const env = join(UNIT, 'issuer-wording');
  rmSync(env, { recursive: true, force: true });
  mkdirSync(env, { recursive: true });
  writeFileSync(join(env, '.env'), `TWILIO_AUTH_TOKEN=${M5}\nAPP_SECRET=${M5}\n`);
  const w = scan(env, { only: ['secret-in-repo'] }).findings.map((f) => f.message);
  ok("secret-in-repo: an issuer's name keeps its case in the message, a word token is lower case", w.some((m) => /a name that says Twilio's auth token,/.test(m)) && w.some((m) => /a name that says secret,/.test(m)), w.join(' | ').slice(0, 300));
  rmSync(env, { recursive: true, force: true });
}

// secret-in-history: a parent missing from a clone that is not marked
// shallow is a gap.
{
  const repo = join(UNIT, 'history-bounds');
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  const g = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Kerckhoffs unit', '-c', 'user.email=unit@kerckhoffs.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'data.json'), '[1]');
  g('add', '-A'); g('commit', '-q', '-m', 'first');
  writeFileSync(join(repo, 'data.json'), '[]');
  g('add', '-A'); g('commit', '-q', '-m', 'second');
  const first = g('rev-list', '--max-parents=0', 'main').trim();
  rmSync(join(repo, '.git', 'objects', first.slice(0, 2), first.slice(2)));
  const r2 = scan(repo, { only: ['secret-in-history'] });
  ok('history: a missing parent in a clone not marked shallow is a gap', r2.status === 'partial' && /not marked shallow/.test(r2.reason) && !r2.findings.length);
  writeFileSync(join(repo, '.git', 'shallow'), `${g('rev-parse', 'main').trim()}\n`);
  const r3 = scan(repo, { only: ['secret-in-history'] });
  const { partly, short = [], notes = [] } = r3.kerckhoffs.scope;
  ok('history: a shallow clone is no finding, and is counted and said among what was read in part, with how to fetch the rest', r3.status === 'complete' && !r3.findings.length && partly === 1 && short.length === 1 && /git fetch --unshallow/.test(short[0]) && /fetch-depth: 0/.test(short[0]) && notes.includes(short[0]), JSON.stringify([r3.status, r3.findings.length, r3.kerckhoffs.scope]).slice(0, 400));
}

// .dockerignore patterns through the shared glob: a name without ** is
// matched from the context root, as Docker does.
{
  ok('glob: .env matches the root .env only', globMatcher('.env')('.env') && !globMatcher('.env')('api/.env'));
  ok('glob: **/.env* matches at any depth', globMatcher('**/.env*')('.env') && globMatcher('**/.env*')('a/b/.env.local'));
  ok('glob: * stops at a slash', globMatcher('*.env')('x.env') && !globMatcher('*.env')('a/x.env'));
}

// URL parameters, including fragments.
{
  const params = (src) => tokenize(src).filter((t) => t.type === 'str' || t.type === 'tpl').flatMap((t) => queryParams(t).map((q) => `${q.param}${q.fragment ? '#' : '?'}`));
  ok('url: a fragment after a path is a fragment', params('x = `/app#access_token=${t}`').join() === 'access_token#');
  ok('url: a string that is a fragment is one', params('location.hash = `#access_token=${t}`').join() === 'access_token#');
  ok('url: a colour is not a fragment', params('c = "#fff"').length === 0);
  ok('url: a query parameter after a fragment is still the fragment', params('u = "/a?x=1#y=2"').join() === 'x?,y#');
}

// The element an href is on: only one that is followed runs a javascript: address.
{
  const on = (src) => { const tag = elementAt(src, src.indexOf('href')); return `${tag}:${followed(tag) ? 'link' : 'not a link'}`; };
  const cases = [
    ['<a href={site.url}>x</a>', 'a:link'],
    ['<svg><image href={avatarUrl} /></svg>', 'image:not a link'],
    ['<svg><use href={iconUrl} /></svg>', 'use:not a link'],
    ['<link rel="preload" href={fontUrl} />', 'link:not a link'],
    ['<Link className="x" href={profile.website}>x</Link>', 'Link:link'],
    ['<ui.Anchor href={site.url} />', 'ui.Anchor:link'],
    ['<a\n  title="a > b"\n  onClick={() => go(a > b)}\n  href={site.url}>x</a>', 'a:link'],
    ['<area shape="rect" href={mapUrl} />', 'area:link'],
    ['<template><image :href="avatarUrl" /></template>', 'image:not a link'],
    ['<template><v-btn :href="profile.website">x</v-btn></template>', 'v-btn:link'],
    ['<router-link :href="returnTo">x</router-link>', 'router-link:link'],
  ];
  for (const [src, want] of cases) ok(`url scheme: ${src.split('\n')[0]}`, on(src) === want, on(src));
}

// Where URLSearchParams goes: only one that reaches a URL puts a secret in it.
{
  const reach = (src) => [...paramsIn(tokenize(src))].filter((q) => q.how === 'in URLSearchParams').map((q) => `${q.param}:${q.reach}`).join();
  const cases = [
    ['the body of a POST, as Turnstile documents', 'const form = new URLSearchParams({ secret: env.S, response: token }); fetch(u, { method: "POST", body: form });', 'secret:body,response:body'],
    ['a template after ?', 'const qs = new URLSearchParams({ api_key: k }); fetch(`https://x.example/s?${qs}`);', 'api_key:url'],
    ['inline in a template after ?', 'fetch(`https://x.example/s?${new URLSearchParams({ api_key: k })}`);', 'api_key:url'],
    ['a string after ?, joined with +', 'fetch("https://x.example/s?" + new URLSearchParams({ api_key: k }));', 'api_key:url'],
    ['assigned to url.search', 'u.search = new URLSearchParams({ token: t }).toString();', 'token:url'],
    ['passed to new URL', 'const p = new URLSearchParams({ token: t }); const u = new URL(base + p);', 'token:url'],
    ['turned into a string, then joined to an address', 'const p = new URLSearchParams({ token: t }); const q = p.toString(); fetch(base + "?" + q);', 'token:url'],
    ['String() of it in a template after ?', 'const p = new URLSearchParams({ token: t }); fetch(`${base}?${String(p)}`);', 'token:url'],
    ['handed to a function the code does not show', 'const p = new URLSearchParams({ api_key: k }); send(p);', 'api_key:unknown'],
    ['returned', 'function f() { const p = new URLSearchParams({ api_key: k }); return p; }', 'api_key:unknown'],
    ['used nowhere', 'const p = new URLSearchParams({ api_key: k });', 'api_key:unknown'],
    ['in a body and in a URL', 'const p = new URLSearchParams({ token: t }); fetch(u, { body: p }); log(`https://x.example/?${p}`);', 'token:url'],
    ['a template with no ? before it', 'const p = new URLSearchParams({ token: t }); log(`sent ${p} ok?`);', 'token:unknown'],
    // Grosher's waitlist.ts at 43e13d9: a field set on the form before it is posted sends it nowhere.
    ['changed in place, then the body of a POST', 'const form = new URLSearchParams({ secret: env.S, response: token }); form.set("remoteip", ip); fetch(u, { method: "POST", body: form });', 'secret:body,response:body'],
    ...['set', 'append', 'delete', 'get', 'getAll', 'has', 'sort', 'keys', 'values', 'entries'].map((m) => [`read or changed with ${m}(), then posted`, `const p = new URLSearchParams({ secret: s }); p.${m}("x"); fetch(u, { body: p });`, 'secret:body']),
    // A value read out of it can go anywhere: only a read whose result is thrown away sends nothing.
    ['a value read out of it and put in a URL', 'const p = new URLSearchParams({ secret: s }); fetch(u, { body: p }); log(`https://x.example/?k=${p.get("secret")}`);', 'secret:unknown'],
    ['a value read out of it and kept', 'const p = new URLSearchParams({ secret: s }); const v = p.get("secret"); fetch(u, { body: p });', 'secret:unknown'],
    ['its values handed to a callback', 'const p = new URLSearchParams({ secret: s }); p.forEach((v) => send(v)); fetch(u, { body: p });', 'secret:unknown'],
    ['changed in place, then put in a URL', 'const p = new URLSearchParams({ token: t }); p.append("a", "b"); fetch(`https://x.example/s?${p}`);', 'token:url'],
    ['changed in place and used nowhere else', 'const p = new URLSearchParams({ api_key: k }); p.set("a", "b");', 'api_key:unknown'],
    ['a method that is not one of URLSearchParams\' own', 'const p = new URLSearchParams({ api_key: k }); p.send(); fetch(u, { body: p });', 'api_key:unknown'],
  ];
  for (const [name, src, want] of cases) { const got = reach(src); ok(`url: URLSearchParams ${name}`, got === want, got); }
  // A JSX attribute's braces are not a statement's.
  const jsx = [...paramsIn(tokenize('const p = new URLSearchParams({ token: t }); fetch(u, { body: p }); const a = <a href={p.get("token")}>x</a>;', { jsx: true }))].filter((q) => q.how === 'in URLSearchParams').map((q) => `${q.param}:${q.reach}`).join();
  ok('url: URLSearchParams a value read out of it into JSX', jsx === 'token:unknown', jsx);
}

// The Postgres client's parts that need no server.
{
  ok('pgwire: a plain name is quoted all the same', quoteIdent('users') === '"users"');
  ok('pgwire: a double quote inside is doubled', quoteIdent('a"b') === '"a""b"');
  ok('pgwire: a semicolon and COMMIT stay inside one identifier', quoteIdent('x"; COMMIT; --') === '"x""; COMMIT; --"');
  ok('pgwire: COMMIT alone is an identifier', quoteIdent('COMMIT') === '"COMMIT"');
  let nul = false;
  try { quoteIdent('a\0b'); } catch { nul = true; }
  ok('pgwire: a NUL byte is refused', nul);

  // RFC 7677, section 3.
  const { clientFinal, serverSignature } = await scramFinal({
    password: 'pencil',
    clientFirstBare: 'n=user,r=rOprNGfwEbeRWgbNEkqO',
    serverFirst: 'r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096',
  });
  ok('pgwire: SCRAM client-final matches RFC 7677', clientFinal === 'c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=', clientFinal);
  ok('pgwire: SCRAM server signature matches RFC 7677', serverSignature.toString('base64') === '6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=');
  let stolen = false;
  try { await scramFinal({ password: 'pencil', clientFirstBare: 'n=,r=abc', serverFirst: 'r=xyz123,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096' }); } catch { stolen = true; }
  ok('pgwire: a server nonce that does not extend the client\'s is refused', stolen);

  ok('pgwire: SASLprep maps U+200B to a space and drops U+200C, as Postgres does', saslprep('a\u200bb\u200cc') === 'a bc');
  ok('pgwire: MD5 digest', md5Password('user', 'pencil', Buffer.from([1, 2, 3, 4])) === 'md54376eb6913b38f9aaff38dc7cf19ca76');

  ok('pgwire: a typed message is type, length with itself, payload', frame('Q', Buffer.from('SELECT 1\0')).equals(Buffer.from([0x51, 0, 0, 0, 13, ...Buffer.from('SELECT 1\0')])));
  ok('pgwire: Sync is five bytes', frame('S').equals(Buffer.from([0x53, 0, 0, 0, 4])));
  ok('pgwire: the startup message has no type byte', frame('', Buffer.from([0, 3, 0, 0, 0])).equals(Buffer.from([0, 0, 0, 9, 0, 3, 0, 0, 0])));
  const stream = Buffer.concat([frame('Z', Buffer.from('I')), frame('C', Buffer.from('SELECT 1\0'))]);
  const push = framer();
  const got = [...push(stream.subarray(0, 3)), ...push(stream.subarray(3, 9)), ...push(stream.subarray(9))];
  ok('pgwire: messages split across chunks come out whole', got.length === 2 && got[0].type === 'Z' && got[0].body.toString() === 'I' && got[1].type === 'C' && got[1].body.toString() === 'SELECT 1\0');
  let big = false;
  try { framer(100)(Buffer.from([0x44, 0, 0, 1, 0])); } catch { big = true; }
  ok('pgwire: a message declared over the limit is refused before it is buffered', big);

  ok('pgwire: a remote host is refused', !!parseDatabaseUrl('postgres://u@192.0.2.10/db').refuse);
  ok('pgwire: a host parameter naming another host is refused', !!parseDatabaseUrl('postgres://u@127.0.0.1/db?host=192.0.2.10').refuse);
  ok('pgwire: another scheme is a usage error', !!parseDatabaseUrl('mysql://u@127.0.0.1/db').usage);
  const parsed = parseDatabaseUrl('postgresql://us%40er:p%3Aw@localhost:6543/app').target;
  ok('pgwire: user and password are percent-decoded, and the report URL has no password', parsed.user === 'us@er' && parsed.password === 'p:w' && parsed.port === 6543 && !parsed.url.includes('p%3Aw'), parsed.url);
  const inQuery = parseDatabaseUrl('postgres://u@127.0.0.1/db?sslmode=disable&password=q%2Bw+x&sslpassword=zz9#frag').target;
  ok('pgwire: password= in the query signs in, decoded as libpq does', inQuery.password === 'q+w+x', inQuery.password);
  ok('pgwire: the report URL drops password=, sslpassword= and the fragment', !/q%2Bw|q\+w|zz9|frag/.test(inQuery.url) && inQuery.url.includes('sslmode=disable'), inQuery.url);
  ok('pgwire: query passwords are secrets in every form', ['q+w+x', 'q%2Bw+x', 'zz9'].every((s) => inQuery.secrets.includes(s)));
  const early = parseDatabaseUrl('postgres://u:12/rest@127.0.0.1/db');
  ok('pgwire: an unencoded / in the password is a usage error that echoes none of it', !!early.usage && !/12|rest/.test(early.usage), JSON.stringify(early));
  // Built from parts so the self-scan does not read a remote URL with a password.
  const hashed = parseDatabaseUrl(['postgres://u', '12#x9q@192.0.2.10/db'].join(':'));
  ok('pgwire: an unencoded # in the password echoes none of it', !!hashed.usage && !/12|x9q/.test(hashed.usage), JSON.stringify(hashed));
}

// A FATAL error closes the connection without ReadyForQuery; its SQLSTATE stands.
{
  const { createServer: tcpServer } = await import('node:net');
  const { connect: pgConnect } = await import('../lib/pgwire.js');
  const fatal = (code) => Buffer.concat([Buffer.from('SFATAL\0'), Buffer.from(`C${code}\0`), Buffer.from('Mterminating connection\0'), Buffer.from([0])]);
  const srv = tcpServer((s) => {
    let started = false;
    s.on('data', () => {
      if (!started) { started = true; s.write(Buffer.concat([frame('R', Buffer.from([0, 0, 0, 0])), frame('Z', Buffer.from('I'))])); return; }
      s.end(frame('E', fatal('57P01')));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const c = await pgConnect(`postgres://u@127.0.0.1:${srv.address().port}/db`);
  let code = null;
  try { await c.query('SELECT 1'); } catch (e) { code = e.code; }
  ok('pgwire: a FATAL error before the close keeps its SQLSTATE', code === '57P01', code);
  await c.close();
  await new Promise((r) => srv.close(r));

  let sentPassword = false;
  const downgrade = tcpServer((s) => {
    let step = 0;
    s.on('data', (d) => {
      step += 1;
      if (step === 1) s.write(frame('R', Buffer.concat([Buffer.from([0, 0, 0, 10]), Buffer.from('SCRAM-SHA-256\0\0')])));
      else if (step === 2) s.write(frame('R', Buffer.from([0, 0, 0, 3])));
      else if (d[0] === 0x70) sentPassword = true;
    });
  });
  await new Promise((r) => downgrade.listen(0, '127.0.0.1', r));
  let refusal = null;
  try { await pgConnect(`postgres://u:${'pw'}9@127.0.0.1:${downgrade.address().port}/db`, { timeoutMs: 2000 }); } catch (e) { refusal = e.code; }
  ok('pgwire: a cleartext request after SCRAM has started is refused, and no password is sent', refusal === 'SCRAM' && !sentPassword, refusal);
  await new Promise((r) => downgrade.close(r));
}

// --live-db G03, on a stand-in for the database: what probe records of a
// static finding the database gives none of. Only a function out of reach of
// every role the finding names, in every overload, or missing, is case (a);
// a body not read, an invoker function or an overload in reach is not.
{
  const { probe } = await import('../checks/live-db.js');
  const dir = join(UNIT, 'live-db-g03');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "unit"\n[api]\nschemas = ["public"]\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_f.sql'), [
    'create table public.t (id int primary key);',
    'alter table public.t enable row level security;',
    "create function public.by_lang() returns void language plpgsql security definer set search_path = '' as $$ begin delete from public.t; end $$;",
    "create function public.two() returns void language plpgsql security definer set search_path = '' as $$ begin delete from public.t; end $$;",
    'create function public.nopath() returns void language plpgsql security definer as $$ begin perform 1; end $$;',
    "create function public.shut() returns void language plpgsql security definer set search_path = '' as $$ begin delete from public.t; end $$;",
    "create function public.unused() returns void language plpgsql security definer set search_path = '' as $$ begin delete from public.t; end $$;",
    "create function public.gone() returns void language plpgsql security definer set search_path = '' as $$ begin delete from public.t; end $$;",
  ].join('\n'));
  const row = (name, { definer = 't', path = 't', language = 'plpgsql', ex = 't', us = 't', args = '' } = {}) => ['public', name, definer, path, language, 'begin delete from public.t; end', 'f', ex, ex, us, us, args];
  const fns = [row('by_lang', { language: 'plv8' }), row('two', { definer: 'f', args: 'a integer' }), row('two', { ex: 'f', args: 'a text' }), row('nopath', { definer: 'f' }), row('shut', { ex: 'f', args: 'a integer' }), row('shut', { ex: 'f', args: 'a text' }), row('unused', { us: 'f' })];
  const db = { execute: async (sql) => ({ rows: sql.includes('p.prosecdef') ? fns : [] }) };
  const out = await probe(dir, { db });
  const entry = (check, fn) => [...out.read].find(([k, e]) => k.startsWith(`${check}|`) && new RegExp(`public\\.${fn}\\b`).test(e.why))?.[1];
  const lang = entry('function-definer-exposed', 'by_lang');
  ok('live-db: a body in a language not read is recorded, never out of reach', lang && !lang.unreachable && /not read/.test(lang.why) && out.notes.some((n) => n.startsWith('public.by_lang:')), JSON.stringify(lang));
  const two = entry('function-definer-exposed', 'two');
  ok('live-db: the reason names what the database says of each overload, and one in reach is not case (a)', /2 functions named public\.two/.test(two?.why) && /public\.two\(a integer\) is security invoker/.test(two.why) && /public\.two\(a text\) may not be called by/.test(two.why) && !two.unreachable, two?.why);
  const nopath = entry('function-search-path', 'nopath');
  ok('live-db: an invoker function in the database is recorded against its static search_path finding, not as case (a)', nopath?.why === 'the database says public.nopath is security invoker' && !nopath.unreachable, JSON.stringify(nopath));
  ok('live-db: every overload executable by no role the finding names is case (a)', entry('function-definer-exposed', 'shut')?.unreachable === true);
  ok('live-db: a schema none of its roles may use is case (a)', entry('function-definer-exposed', 'unused')?.unreachable === true);
  const gone = entry('function-definer-exposed', 'gone');
  ok('live-db: a function the database lacks is case (a)', gone?.why === 'the database has no function public.gone' && gone.unreachable === true, JSON.stringify(gone));
  const only = await probe(dir, { db, only: ['function-search-path'] });
  ok('live-db: --only leaves other checks out of what is recorded', only.read.size === 1 && [...only.read.keys()][0].startsWith('function-search-path|'), JSON.stringify([...only.read.keys()]));
}

// What a body names, for the attempts to follow: calls, reads, writes, and an
// insert's column list (none for default values, unknown for a bare values).
{
  const { touches } = await import('../lib/rollback.js');
  const t = touches("insert into public.visits (id, at) values (1, now()); insert into public.log default values; insert into t values (1); update only public.a set x = 1 from public.b; select * from public.f() join c on true; perform auth.uid(); execute 'delete from public.d'");
  ok('touches: an insert\'s column list, default values and a bare values', JSON.stringify(t.writes.filter((w) => w.kind === 'insert').map((w) => w.columns)) === '[["id","at"],[],null]', JSON.stringify(t.writes));
  ok('touches: update and an executed literal\'s delete are writes', t.writes.some((w) => w.kind === 'update' && w.table === 'a') && t.writes.some((w) => w.kind === 'delete' && w.table === 'd'));
  ok('touches: from and join read tables, never a function in from', ['b', 'c'].every((x) => t.reads.some((r) => r.table === x)) && !t.reads.some((r) => r.table === 'f'), JSON.stringify(t.reads));
  ok('touches: calls are named with their schema, an insert target is no call', t.calls.some((c) => c.schema === 'public' && c.name === 'f') && t.calls.some((c) => c.schema === 'auth' && c.name === 'uid') && !t.calls.some((c) => c.name === 'visits'), JSON.stringify(t.calls));
  ok('touches: a body in another language names nothing', JSON.stringify(touches('delete from t', 'plv8')) === '{"calls":[],"reads":[],"writes":[],"ops":[],"names":[]}');
  const tables = (body) => touches(body).reads.map((r) => r.table).sort().join();
  ok('touches: every item of a comma list is read', tables('select 1 from public.a, public.b x, only c where true') === 'a,b,c', tables('select 1 from public.a, public.b x, only c where true'));
  ok('touches: a delete\'s and a merge\'s using list is read', tables('delete from public.a using public.b, c where a.id = b.id') === 'a,b,c' && tables('merge into t using s on t.id = s.id when matched then delete') === 's', tables('delete from public.a using public.b, c where a.id = b.id'));
  ok('touches: a parenthesised join and a subquery in from are read', tables('select 1 from (public.a join public.c on true) left join (select * from d) q on true, e') === 'a,c,d,e', tables('select 1 from (public.a join public.c on true) left join (select * from d) q on true, e'));
  ok('touches: a join\'s using columns, extract\'s from and a column alias list are no relations', tables('select extract(year from created) from a join b using (id), f(x) as g(h, i)') === 'a,b', tables('select extract(year from created) from a join b using (id), f(x) as g(h, i)'));
  ok('touches: a from list ends at where, and a subquery in where is read', tables('select 1 from a where x in (select y from b) and c = 1') === 'a,b');
}

// --live-db G03 attempts, on a stand-in for the database: a function is
// skipped when anything it reaches can't be rolled back: an identity column
// it doesn't give, a trigger or its WHEN condition, a check constraint, an
// index expression or a domain on a table it writes, a domain it casts to,
// or the policy of any table in a from list. Any other is called as anon and
// as authenticated, each from BEGIN and both SET LOCAL timeouts to ROLLBACK.
{
  const { probe, REACH } = await import('../checks/live-db.js');
  const dir = join(UNIT, 'live-db-attempts');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "unit"\n[api]\nschemas = ["public"]\n');
  const fn = (oid, name, body, { args = '', trigger = 'f', language = 'sql', kind = 'f', argCalls = '[]', composite = 'f', types = '' } = {}) => [oid, 'public', name, kind, language, body, 'f', args ? 't' : 'f', 'f', trigger, 'f', args, argCalls, '[]', composite, types];
  const rel = (oid, name, kind = 'r') => [oid, 'public', name, kind, 'f', '[]', '[]'];
  const NEXTVAL = '[["pg_catalog","nextval","1574"]]';
  const rows = {
    routines: [
      fn('1', 'visit', 'insert into public.visits default values'),
      fn('2', 'give', 'insert into public.visits (id) values (1)'),
      fn('3', 'touch', 'update public.t set n = 1'),
      fn('4', 'hook', 'begin perform net.http_post(\'https://example.test\'); return new; end', { trigger: 't', language: 'plpgsql' }),
      fn('5', 'with_args', 'select 1', { args: 'a integer' }),
      fn('6', 'drawn', 'select n', { argCalls: NEXTVAL }),
      fn('7', 'upsert', 'insert into public.t (n) values (1) on conflict (n) do update set n = 2'),
      fn('8', 'op', 'select 1 where 2 <#> 3'),
      fn('9', 'seq', "select nextval('public.s')"),
      fn('20', 'parent', 'delete from public.parent'),
      fn('21', 'temp', 'insert into scratch values (1)'),
      fn('22', 'locks', 'select 1 from public.visits for update'),
      fn('30', 'checked', 'insert into public.ledger (id) values (1)'),
      fn('31', 'guarded', 'update public.t2 set n = 1'),
      fn('32', 'indexed', 'insert into public.ix (id) values (1)'),
      fn('33', 'safe_trg', 'begin return new; end', { trigger: 't', language: 'plpgsql' }),
      fn('34', 'domained', 'insert into public.dom_t (id) values (1)'),
      fn('35', 'casts', 'select 1::posint'),
      fn('36', 'listed', 'select 1 from public.a, public.b'),
      fn('37', 'joined', 'select 1 from (public.a join public.b on true)'),
      fn('38', 'proc', 'insert into public.a values (1)', { kind: 'p' }),
      fn('39', 'row', 'select * from public.a', { composite: 't' }),
      fn('41', 'returns_domain', 'select 1', { types: '40' }),
    ],
    relations: [rel('10', 'visits'), rel('11', 't'), rel('12', 'parent', 'p'), rel('13', 'parent_1'), rel('14', 'ledger'), rel('15', 'a'), rel('16', 'b'), rel('17', 'dom_t'), rel('18', 't2'), rel('19', 'ix')],
    defaults: [['10', 'id', 't', 'f', '[]', '[]']],
    triggers: [['11', 'notify', '4', 'public', 'hook', 'f', 'f', 't', 'f', '[]', '[]'], ['13', 'gone', '9001', 'public', 'dblink_exec', 'f', 't', 'f', 'f', '[]', '[]'], ['18', 'when', '33', 'public', 'safe_trg', 'f', 'f', 't', 'f', NEXTVAL, '[]']],
    children: [['12', '13']],
    operators: [['<#>', '9']],
    policies: [['16', 'remote', '[["public","dblink_exec","9002"]]', '[]']],
    constraints: [['14', '0', 'positive', NEXTVAL, '[]']],
    indexes: [['19', 'ix_expr', '[["public","seq","9"]]', '[]']],
    types: [['40', 'public', 'posint', '23', '0', '0', NEXTVAL, '[]']],
    columnTypes: [['17', '40']],
  };
  const sent = [];
  const db = { execute: async (sql) => {
    sent.push(sql);
    const key = Object.keys(REACH).find((k) => REACH[k] === sql);
    return { rows: key ? rows[key] ?? [] : [] };
  } };
  const out = await probe(dir, { db, only: ['function-definer-exposed'] });
  const why = (name) => out.skipped.find((s) => s.target === `public.${name}`)?.why ?? '';
  ok('live-db attempts: an insert that leaves an identity column to its default is skipped for the sequence', /draws a sequence/.test(why('visit')), why('visit'));
  ok('live-db attempts: a trigger on a table the function writes is followed', /whose trigger "notify" runs public\.hook, where net\.http_post sends HTTP/.test(why('touch')), why('touch'));
  ok('live-db attempts: a trigger function and a function with arguments are skipped', /returns trigger/.test(why('hook')) && /takes arguments \(a integer\)/.test(why('with_args')));
  ok('live-db attempts: an upsert\'s do update is an update, and its table\'s update trigger is followed', /updates public\.t, whose trigger "notify" runs public\.hook/.test(why('upsert')), why('upsert'));
  ok('live-db attempts: an operator the project defines is followed to its function', /uses the operator <#>, which runs public\.seq, where nextval moves a sequence/.test(why('op')), why('op'));
  ok('live-db attempts: a write reaches the partitions under a table, and a trigger function outside the catalogue read is judged by name', /reaches public\.parent_1 under it, whose trigger "gone" runs public\.dblink_exec, where dblink_exec works over a dblink connection/.test(why('parent')), why('parent'));
  ok('live-db attempts: a write to a table the catalogue doesn\'t show is skipped, a row lock is no write', /inserts into scratch, where the catalogue shows no such table/.test(why('temp')) && !why('locks'), `${why('temp')} | ${why('locks')}`);
  ok('live-db attempts: an argument default a bare call would run is followed', /^its argument defaults, where nextval moves a sequence$/.test(why('drawn')), why('drawn'));
  ok('live-db attempts: a check constraint on a table the function writes is followed', /inserts into public\.ledger, whose constraint "positive", where nextval moves a sequence/.test(why('checked')), why('checked'));
  ok('live-db attempts: a trigger\'s WHEN condition is followed, though its function is safe', /updates public\.t2, under the WHEN condition of its trigger "when", where nextval moves a sequence/.test(why('guarded')), why('guarded'));
  ok('live-db attempts: an index expression is followed', /inserts into public\.ix, whose index "ix_expr", which calls public\.seq, where nextval/.test(why('indexed')), why('indexed'));
  ok('live-db attempts: a domain\'s check is followed from a column, a cast and a result type', /inserts into public\.dom_t, whose column type public\.posint, whose check or default, where nextval/.test(why('domained')) && /^names the type public\.posint, whose check or default, where nextval/.test(why('casts')) && /^its argument or result type public\.posint/.test(why('returns_domain')), `${why('domained')} | ${why('casts')} | ${why('returns_domain')}`);
  ok('live-db attempts: the policy of a table later in a from list, or inside a parenthesised join, is followed', /reads public\.b, under its policy "remote", where dblink_exec/.test(why('listed')) && /reads public\.b, under its policy "remote"/.test(why('joined')), `${why('listed')} | ${why('joined')}`);
  ok('live-db attempts: a procedure is listed as skipped, never called', /procedure/.test(why('proc')) && !out.attempts.some((a) => a.target === 'public.proc'), why('proc'));
  const calls = out.attempts.filter((a) => a.target === 'public.give');
  ok('live-db attempts: an insert that gives the identity column is called, as anon and as authenticated', calls.map((a) => a.as).join() === 'anon,authenticated' && out.attempts.every((a) => ['public.give', 'public.locks', 'public.row'].includes(a.target)), JSON.stringify(out.attempts));
  const callOf = (name) => sent.find((s) => s.includes(`"public"."${name}"()`)) ?? '';
  ok('live-db attempts: a row result carries something only when one of its columns does', /json_each_text\(pg_catalog\.row_to_json\(kerckhoffs_result\)\)/.test(callOf('row')) && !/row_to_json/.test(callOf('give')), callOf('row'));
  const tx = sent.slice(sent.indexOf('BEGIN'));
  ok('live-db attempts: each call opens with both SET LOCAL timeouts and ends with ROLLBACK', tx[1] === "SET LOCAL statement_timeout = '5s'" && tx[2] === "SET LOCAL lock_timeout = '2s'" && tx.filter((s) => s === 'BEGIN').length === out.attempts.length && tx.filter((s) => s === 'ROLLBACK').length === out.attempts.length && tx.at(-1) === 'ROLLBACK' && tx.some((s) => s.includes('"public"."give"()')), tx.join(' | '));
}

// --live-db G05, on a stand-in for the database: policies as Postgres writes
// them back (= any of an array, a cast column, a multi-word cast) pin the
// column as their migration spelling does; a trigger the catalogue shows
// resetting the column makes the finding info; a table with row-level
// security off is not judged; a static finding on a table the database
// lacks is case (a).
{
  const { probe } = await import('../checks/live-db.js');
  const dir = join(UNIT, 'live-db-g05');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "unit"\n[api]\nschemas = ["public"]\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_t.sql'), [
    'create table public.gone (id uuid primary key, role text);',
    'alter table public.gone enable row level security;',
    'create policy "gone: owner updates" on public.gone for update to authenticated using (auth.uid() = id);',
    'create table public.kept (id uuid primary key, role text);',
    'alter table public.kept enable row level security;',
    'create policy "kept: owner updates" on public.kept for update to authenticated using (auth.uid() = id);',
    'create function public.keep_role() returns trigger language plpgsql as $$ begin new.role := old.role; return new; end $$;',
    'create trigger keep_role before update on public.kept for each row execute function public.keep_role();',
  ].join('\n'));
  const owner = '(( SELECT auth.uid() AS uid) = id)';
  const checks = {
    any_array: `(${owner} AND (role = ANY (ARRAY['member'::text, 'guest'::text])))`,
    any_literal: `((id = ( SELECT auth.uid() AS uid)) AND (role = ANY ('{member,guest}'::text[])))`,
    cast_column: `(((role)::text = 'member'::text) AND ${owner})`,
    varchar: `((role = 'member'::character varying(20)) AND ${owner})`,
    varchar_in: `(((role)::text = ANY ((ARRAY['a'::character varying, 'b'::character varying])::text[])) AND ${owner})`,
    numeric: `(${owner} AND (role = (0)::numeric))`,
    numeric_neg: `((role = ('-1'::integer)::numeric) AND ${owner})`,
    numeric_any: `((role = ANY (ARRAY[('-1'::integer)::numeric, 2.5])) AND ${owner})`,
    double: `((role = (1)::double precision) AND ${owner})`,
    enum_schema: `((role = 'free'::billing.plan_t) AND ${owner})`,
    enum_quoted: `((role = 'free'::"Odd"."Plan T") AND ${owner})`,
    enum_any: `((role = ANY (ARRAY['free'::billing.plan_t, 'pro'::billing.plan_t])) AND ${owner})`,
    not_constant: `((role = (id)::numeric) AND ${owner})`,
    narrowed: `(((role)::character varying(5) = 'membe'::text) AND ${owner})`,
    rounded: `(((role)::integer = 0) AND ${owner})`,
    open: null,
    reset: null,
    off: null,
  };
  const names = Object.keys(checks);
  const rows = {
    tables: names.map((n) => ['public', n, n === 'off' ? 'f' : 't', 't', 't', 't', 't', 't', 't']),
    columns: names.flatMap((n) => [['public', n, 'id', 't', 't', 't', 't'], ['public', n, 'role', 't', 't', 't', 't']]),
    policies: names.flatMap((n) => [['public', n, 'reads', 'PERMISSIVE', '["authenticated"]', 'SELECT', owner, null], ['public', n, 'updates', 'PERMISSIVE', '["authenticated"]', 'UPDATE', owner, checks[n]]]),
    triggers: [['public', 'reset', 'keep_role', 'f', 't', '[]', '9001', 'begin new.role := old.role; return new; end']],
  };
  const db = { execute: async (sql) => ({ rows: sql.includes('pg_trigger') ? rows.triggers : sql.includes('pg_policies') ? rows.policies : sql.includes('has_any_column_privilege') ? rows.tables : sql.includes('has_column_privilege') ? rows.columns : [] }) };
  const out = await probe(dir, { db, only: ['privilege-column-writable'] });
  const by = Object.fromEntries(out.findings.map((f) => [f.kerckhoffs.table, f]));
  ok('live-db: a policy written back with = any, a cast column or a multi-word cast pins the column', ['any_array', 'any_literal', 'cast_column', 'varchar', 'varchar_in'].every((n) => !by[`public.${n}`]), Object.keys(by).join());
  ok('live-db: a bracketed constant with its casts, (0)::numeric or (\'-1\'::integer)::numeric, alone or in an array, pins the column', ['numeric', 'numeric_neg', 'numeric_any', 'double'].every((n) => !by[`public.${n}`]), Object.keys(by).join());
  ok('live-db: a cast to a schema-qualified type, quoted or not, pins the column', ['enum_schema', 'enum_quoted', 'enum_any'].every((n) => !by[`public.${n}`]), Object.keys(by).join());
  ok('live-db: a bracketed column with a cast is no constant', by['public.not_constant']?.severity === 'error', Object.keys(by).join());
  ok('live-db: a cast of the column that can lose something, to varchar(5) or integer, pins nothing', by['public.narrowed']?.severity === 'error' && by['public.rounded']?.severity === 'error', Object.keys(by).join());
  ok('live-db: an owner-only update policy leaves role open, found live', by['public.open']?.severity === 'error' && JSON.stringify(by['public.open'].detection) === '["live"]' && by['public.open'].kerckhoffs.liveDb.catalogue.update.authenticated === true);
  ok('live-db: a trigger whose body resets the column makes the finding info', by['public.reset']?.severity === 'info');
  ok('live-db: a table with row-level security off is not judged', !by['public.off']);
  const goneT = [...out.read.values()];
  ok('live-db: a static finding on a table the database lacks is case (a)', goneT.length === 1 && goneT[0].why === 'the database has no table public.gone' && goneT[0].unreachable === true, JSON.stringify(goneT));
  ok('live-db: nothing is a gap', out.gaps.length === 0, out.gaps.join('; '));
  const { run: staticColumns } = await import('../checks/privilege-columns.js');
  const kept = staticColumns(dir).findings.find((f) => f.kerckhoffs.table === 'public.kept');
  ok('live-db: a static info finding the database doesn\'t bear out is a note, never recorded for settle', kept?.severity === 'info' && ![...out.read.keys()].some((k) => k.endsWith(kept.fingerprint)) && out.notes.some((n) => n.includes(kept.fingerprint) && n.includes('the database has no table public.kept')), JSON.stringify(out.notes));
}

// --live-db G05 attempts, on a stand-in for the database: a protected column
// is updated on a row made in the transaction and inserted, as the
// authenticated test user, each from BEGIN and both SET LOCAL timeouts to
// ROLLBACK, the key given past its identity and every value a parameter; a
// column whose row needs a reference to another table is skipped.
{
  const { probe, REACH, SHAPES, TYPES } = await import('../checks/live-db.js');
  const dir = join(UNIT, 'live-db-writes');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "unit"\n[api]\nschemas = ["public"]\n');
  const owner = '(( SELECT auth.uid() AS uid) = user_id)';
  const yes = ['t', 't', 't', 't'];
  const g05 = {
    tables: ['w', 'fk'].map((n) => ['public', n, 't', 't', 't', ...yes]),
    columns: ['w', 'fk'].flatMap((n) => ['id', 'user_id', 'role'].map((c) => ['public', n, c, ...yes])),
    policies: ['w', 'fk'].flatMap((n) => [['public', n, 'reads', 'PERMISSIVE', '["authenticated"]', 'SELECT', owner, null], ['public', n, 'updates', 'PERMISSIVE', '["authenticated"]', 'UPDATE', owner, null]]),
  };
  const reach = {
    relations: [['100', 'auth', 'users', 'r', 'f', '[]', '[]'], ['101', 'public', 'w', 'r', 'f', '[]', '[]'], ['102', 'public', 'fk', 'r', 'f', '[]', '[]']],
    defaults: [['101', 'id', 't', 'f', '[]', '[]'], ['102', 'id', 't', 'f', '[]', '[]']],
  };
  const shape = (n, refs) => [['public', n, 'id', '20', 't', 'f', 't', 'f', 't', '[]'], ['public', n, 'user_id', '2950', 't', 'f', 'f', 'f', 'f', refs], ['public', n, 'role', '25', 't', 't', 'f', 'f', 'f', '[]']];
  const shapes = [...shape('w', '[["auth","users"]]'), ...shape('fk', '[["public","other"]]')];
  const types = [['20', 'pg_catalog', 'int8', 'b', '0', '[]'], ['25', 'pg_catalog', 'text', 'b', '0', '[]'], ['2950', 'pg_catalog', 'uuid', 'b', '0', '[]']];
  const sent = [];
  let holding = 0;
  let refuse = null;
  let updated = 'UPDATE 1';
  const db = { execute: async (sql, params = []) => {
    sent.push({ sql, params });
    if (refuse && /^(UPDATE|INSERT) /.test(sql) && sql.includes('"public"."w"') && !sql.includes('RETURNING')) throw Object.assign(new Error('refused'), { code: refuse });
    if (updated !== 'UPDATE 1' && sql.startsWith('SELECT pg_catalog.count(*)')) return { rows: [['0']] };
    if (sql.startsWith('UPDATE') && sql.includes('"public"."w"')) return { rows: [], command: updated };
    const key = Object.keys(REACH).find((k) => REACH[k] === sql);
    if (key) return { rows: reach[key] ?? [] };
    if (sql === SHAPES) return { rows: shapes };
    if (sql === TYPES) return { rows: types };
    if (sql.includes('pg_policies')) return { rows: g05.policies };
    if (sql.includes('has_any_column_privilege')) return { rows: g05.tables };
    if (sql.includes('has_column_privilege')) return { rows: g05.columns };
    if (sql.startsWith('SELECT pg_catalog.max(')) return { rows: [['5']] };
    if (sql.includes('RETURNING')) return { rows: [['6']], command: 'INSERT 0 1' };
    if (sql.startsWith('SELECT pg_catalog.count(*)')) return { rows: [[String(holding++ % 2)]] };
    if (sql.startsWith('UPDATE')) return { rows: [], command: 'UPDATE 1' };
    if (sql.startsWith('INSERT')) return { rows: [], command: 'INSERT 0 1' };
    return { rows: [] };
  } };
  const out = await probe(dir, { db, only: ['privilege-column-writable'] });
  const writes = out.attempts.filter((a) => a.target === 'public.w.role');
  ok('live-db writes: a protected column is updated and inserted as authenticated, and allowed when a row then holds the probe value', writes.map((a) => `${a.kind}:${a.as}:${a.outcome}`).join() === 'update:authenticated:allowed,insert:authenticated:allowed', JSON.stringify(out.attempts));
  ok('live-db writes: a row that must reference another table is skipped, never written', /its column user_id references public\.other/.test(out.skipped.find((s) => s.target === 'public.fk.role')?.why) && !sent.some((s) => s.sql.includes('"public"."fk"')), JSON.stringify(out.skipped));
  const tx = sent.map((s) => s.sql).filter((s) => !/^select\s/.test(s));
  const begins = tx.flatMap((s, i) => (s === 'BEGIN' ? [i] : []));
  ok('live-db writes: each write opens with both SET LOCAL timeouts and ends with ROLLBACK', begins.length === 2 && begins.every((i) => tx[i + 1] === "SET LOCAL statement_timeout = '5s'" && tx[i + 2] === "SET LOCAL lock_timeout = '2s'") && tx.filter((s) => s === 'ROLLBACK').length === 2 && tx.at(-1) === 'ROLLBACK', tx.join(' | '));
  ok('live-db writes: the update names its row by key, past an identity given explicitly', tx.includes('INSERT INTO "public"."w" ("id", "user_id") OVERRIDING SYSTEM VALUE VALUES ($1, $2) RETURNING "id"::pg_catalog.text') && tx.includes('UPDATE "public"."w" SET "role" = $1 WHERE "id" operator(pg_catalog.=) $2') && tx.includes('INSERT INTO "public"."w" ("id", "user_id", "role") OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3)'), tx.join(' | '));
  ok('live-db writes: no value is in the SQL text, the probe and the next key travel as parameters', !sent.some((s) => /kerckhoffs-probe|'[0-9a-f]{8}-/.test(s.sql)) && sent.some((s) => s.params[0] === 'kerckhoffs-probe-admin') && sent.some((s) => s.params[0] === '6'), '');
  const loose = [SHAPES, TYPES].flatMap((sql) => {
    const bare = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/operator\(pg_catalog\.[^)]+\)/g, ' ');
    return [...[...bare.matchAll(/::\s*([\w."]+)/g)].map((m) => m[1]).filter((t) => !t.startsWith('pg_catalog.')), ...[...bare.matchAll(/([\w."]+)\s*\(/g)].map((m) => m[1]).filter((f) => !f.startsWith('pg_catalog.') && !['exists', 'coalesce', 'any'].includes(f)), ...[...bare.replace(/::/g, ' ').replace(/\$\d+/g, ' ').matchAll(/[=<>!~&|+\-*/%^#@]+/g)].map((m) => m[0])];
  });
  ok('live-db writes: the column and type reads name only pg_catalog\'s operators, functions and types', !loose.length, loose.join(' '));
  const outcomes = (o) => o.attempts.filter((a) => a.target === 'public.w.role').map((a) => `${a.kind}:${a.outcome}${a.sqlstate ? `:${a.sqlstate}` : ''}`).join();
  refuse = '23514';
  const checked = await probe(dir, { db, only: ['privilege-column-writable'] });
  ok('live-db writes: a check constraint that refuses the probe value leaves both writes undecided, with a note', outcomes(checked) === 'update:undecided:23514,insert:undecided:23514' && checked.notes.some((n) => n.includes('public.w.role') && n.includes('check constraint')), `${outcomes(checked)} ${JSON.stringify(checked.notes)}`);
  refuse = '42501';
  ok('live-db writes: a privilege or policy that refuses the write is a denial', outcomes(await probe(dir, { db, only: ['privilege-column-writable'] })) === 'update:denied:42501,insert:denied:42501');
  refuse = null;
  updated = 'UPDATE 0';
  const missed = await probe(dir, { db, only: ['privilege-column-writable'] });
  ok('live-db writes: an update that reached no row, under a policy that lets authenticated update some, is undecided', outcomes(missed).startsWith('update:undecided,') && missed.notes.some((n) => n.includes('public.w.role') && n.includes('reached no row')), `${outcomes(missed)} ${JSON.stringify(missed.notes)}`);
  g05.policies = g05.policies.filter((x) => x[5] !== 'UPDATE');
  ok('live-db writes: an update that reached no row, with no policy that lets authenticated update any, is denied', outcomes(await probe(dir, { db, only: ['privilege-column-writable'] })).startsWith('update:denied,'));
}

// --live-db's catalogue reads run outside a transaction, so none may resolve
// an operator, function or type through search_path, where the project's own
// (public.& (smallint, integer)) could be picked.
{
  const { probe } = await import('../checks/live-db.js');
  const sent = [];
  await probe(join(UNIT, 'live-db-g05'), { db: { execute: async (sql) => { sent.push(sql); return { rows: [] }; } } });
  const KEYWORDS = new Set(['exists', 'coalesce', 'array', 'any', 'join', 'in', 'and', 'or', 'not']);
  const loose = sent.flatMap((sql) => {
    const bare = sql.replace(/'(?:[^']|'')*'/g, "''");
    const casts = [...bare.matchAll(/::\s*([\w."]+)/g)].map((m) => m[1]).filter((t) => !t.startsWith('pg_catalog.'));
    const calls = [...bare.replace(/operator\(pg_catalog\.[^)]+\)/g, ' ').matchAll(/([\w."]+)\s*\(/g)].map((m) => m[1]).filter((f) => !f.startsWith('pg_catalog.') && !KEYWORDS.has(f.toLowerCase()));
    const ops = [...bare.replace(/operator\(pg_catalog\.[^)]+\)/g, ' ').replace(/::/g, ' ').replace(/\$\d+/g, ' ').matchAll(/[=<>!~&|+\-*/%^#@]+/g)].map((m) => m[0]);
    return [...casts.map((c) => `::${c}`), ...calls.map((c) => `${c}(`), ...ops];
  });
  ok('live-db: catalogue reads name only pg_catalog\'s operators, functions and types', sent.length >= 5 && !loose.length, loose.join(' '));
}

// --live-db's merge, by the contradiction rule's whitelist: case (a), the
// catalogue showing the target out of reach, and case (b), every target
// tried and every attempt a clean deny (42501), each only while no attempt
// on the targets is anything but a clean deny. Everything else is undecided,
// and an undecided static error or warning says why and stands.
{
  const { mergeLiveDb } = await import('../bin/kerckhoffs.js');
  const ext = JSON.parse(readFileSync(join(ROOT, 'schema', 'finding-kerckhoffs.schema.json'), 'utf8'));
  const fnCat = { prosecdef: true, searchPath: true, execute: { anon: true, authenticated: true }, usage: { anon: true, authenticated: true } };
  const colCat = { update: { anon: false, authenticated: true }, insert: { anon: false, authenticated: false }, policies: [] };
  const call = (target, as, outcome, sqlstate) => ({ check: 'function-definer-exposed', target, as, kind: 'call', outcome, ...(sqlstate ? { sqlstate } : {}) });
  const write = (target, outcome, sqlstate, kind = 'update') => ({ check: 'privilege-column-writable', target, as: 'authenticated', kind, outcome, ...(sqlstate ? { sqlstate } : {}) });
  const fnF = (name, severity, detection, liveDb, check = 'function-definer-exposed') => ({ check, severity, fingerprint: `fp-${name}`, message: `${name} is exposed.`, detection, where: {}, kerckhoffs: { supabase: 'supabase', function: `public.${name}`, roles: ['anon', 'authenticated'], ...(liveDb ? { liveDb } : {}) } });
  const colF = (table, severity, detection, liveDb, unverified, cols = ['plan']) => ({ check: 'privilege-column-writable', severity, fingerprint: `fp-${table}`, message: `${table} is writable.`, detection, where: {}, kerckhoffs: { supabase: 'supabase', table: `public.${table}`, roles: ['authenticated'], commands: ['update'], columns: cols, ...(unverified ? { unverified } : {}), ...(liveDb ? { liveDb } : {}) } });
  const key = (f) => `${f.check}|${f.fingerprint}`;
  const STANDS = /Read live, the database couldn't disprove it: .+; the finding stands\.$/;
  const undecided = (f, all) => !f.kerckhoffs.liveDb.contradicts && !all.some((x) => x.fingerprint === f.fingerprint) && STANDS.test(f.message) && !/not reproduced|wasn't reproduced|was not reproduced/i.test(f.message);

  // Case (b) and what blocks it, on findings the database also gives.
  const merged = (name, attempts) => [fnF(name, 'error', ['static']), fnF(name, 'error', ['live'], { catalogue: fnCat, attempts })];
  const pairs = {
    denied: merged('denied', [call('public.denied', 'anon', 'denied', '42501'), call('public.denied', 'authenticated', 'denied', '42501')]),
    raise: merged('raise', [call('public.raise', 'anon', 'denied', '42501'), call('public.raise', 'authenticated', 'denied', 'P0001')]),
    empty: merged('empty', [call('public.empty', 'anon', 'denied'), call('public.empty', 'authenticated', 'denied')]),
    open: merged('open', [call('public.open', 'anon', 'denied', '42501'), call('public.open', 'authenticated', 'allowed')]),
    slow: merged('slow', [call('public.slow', 'anon', 'timed-out', '57014'), call('public.slow', 'authenticated', 'denied', '42501')]),
    over: merged('over', [call('public.over', 'anon', 'denied', '42501'), call('public.over', 'authenticated', 'denied', '42501')]),
  };
  const findings = Object.values(pairs).map(([st]) => st);
  const all = mergeLiveDb(findings, Object.values(pairs).map(([, lf]) => lf), { skipped: [{ target: 'public.over', why: 'it takes arguments (a integer), and only a function callable without any is called' }] });
  const [denied, raise, empty, open, slow, over] = findings;
  ok('live-db merge: case (b), a static error whose every call was refused with 42501, keeps fingerprint and severity, is flagged and listed', denied.severity === 'error' && denied.detection.includes('live') && denied.kerckhoffs.liveDb.contradicts === true && denied.message.startsWith('denied is exposed. ') && /42501/.test(denied.message) && all.some((x) => x.fingerprint === 'fp-denied' && /42501/.test(x.why)), denied.message);
  ok('live-db merge: a refusal with P0001 is no clean deny, so the finding is undecided and names it', undecided(raise, all) && /P0001, not a permission error/.test(raise.message), raise.message);
  ok('live-db merge: calls that raised no error and showed no row are undecided, never case (b)', undecided(empty, all) && /no row of a table was changed or returned/.test(empty.message), empty.message);
  ok('live-db merge: one allowed call confirms, and the message is unchanged', !open.kerckhoffs.liveDb.contradicts && open.message === 'open is exposed.' && !all.some((x) => x.fingerprint === 'fp-open'));
  ok('live-db merge: a timed-out call is undecided and says it timed out', undecided(slow, all) && /timed out \(57014/.test(slow.message), slow.message);
  ok('live-db merge: a function with an overload that was never called is undecided, though the call made was refused', undecided(over, all) && /overload that was not called/.test(over.message), over.message);
  ok('live-db merge: only case (b) was listed', all.length === 1, JSON.stringify(all));

  // Case (a) and what blocks it, on static findings the database gives none of.
  const statics = {
    revoked: fnF('revoked', 'error', ['static']),
    leaky: fnF('leaky', 'error', ['static']),
    hollow: fnF('hollow', 'error', ['static']),
    invoker: fnF('invoker', 'warning', ['static'], null, 'function-search-path'),
    asks: fnF('asks', 'error', ['static']),
    off: colF('off', 'error', ['static']),
  };
  const read = new Map([
    [key(statics.revoked), { catalogue: { ...fnCat, execute: { anon: false, authenticated: false } }, why: 'the database says public.revoked may not be called by anon or authenticated', unreachable: true }],
    [key(statics.leaky), { catalogue: { ...fnCat, execute: { anon: false, authenticated: false } }, why: 'the database says public.leaky may not be called by anon or authenticated', unreachable: true }],
    [key(statics.hollow), { catalogue: { ...fnCat, execute: { anon: false, authenticated: false } }, why: 'the database says public.hollow may not be called by anon or authenticated', unreachable: true }],
    [key(statics.invoker), { catalogue: { ...fnCat, prosecdef: false }, why: 'the database says public.invoker is security invoker', unreachable: false }],
    [key(statics.asks), { catalogue: fnCat, why: 'the database says public.asks has a body that asks who is calling or touches no table', unreachable: false }],
    [key(statics.off), { catalogue: null, why: 'row-level security is off on public.off in the database, so no column of it was judged or tried', unreachable: false }],
  ]);
  const attempts = [
    call('public.revoked', 'anon', 'denied', '42501'), call('public.revoked', 'authenticated', 'denied', '42501'),
    call('public.leaky', 'anon', 'denied', '42501'), call('public.leaky', 'authenticated', 'allowed'),
    call('public.hollow', 'anon', 'denied'), call('public.hollow', 'authenticated', 'undecided'),
    call('public.invoker', 'anon', 'denied', '42501'), call('public.invoker', 'authenticated', 'denied', '42501'),
    call('public.asks', 'anon', 'denied', '42501'), call('public.asks', 'authenticated', 'allowed'),
  ];
  const list = Object.values(statics);
  const all2 = mergeLiveDb(list, [], { read, attempts });
  const { revoked, leaky, hollow, invoker, asks, off } = statics;
  ok('live-db merge: case (a), out of reach with every call refused with 42501, is contradicted, not live, and carries what the database answered', revoked.severity === 'error' && JSON.stringify(revoked.detection) === '["static"]' && revoked.kerckhoffs.liveDb.contradicts === true && revoked.kerckhoffs.liveDb.catalogue.execute.anon === false && revoked.kerckhoffs.liveDb.attempts.length === 2 && revoked.message.includes('may not be called') && all2.some((x) => x.fingerprint === 'fp-revoked'), revoked.message);
  ok('live-db merge: a catalogue out of reach with an allowed call is undecided', undecided(leaky, all2) && /the call as authenticated was allowed/.test(leaky.message), leaky.message);
  ok('live-db merge: a catalogue out of reach with an empty or undecided call is undecided, never case (a)', undecided(hollow, all2) && /was undecided/.test(hollow.message), hollow.message);
  ok('live-db merge: a search_path finding on an invoker function is undecided, whatever the calls of another check did', undecided(invoker, all2) && invoker.message.includes('is security invoker') && invoker.kerckhoffs.liveDb.attempts.length === 0, invoker.message);
  ok('live-db merge: a body the database reads as asking who calls, with a call allowed, is undecided', undecided(asks, all2) && /asks who is calling.*the call as authenticated was allowed/.test(asks.message), asks.message);
  ok('live-db merge: row-level security off is undecided, never case (a)', undecided(off, all2) && /row-level security is off/.test(off.message), off.message);
  ok('live-db merge: only case (a) was listed', all2.length === 1 && all2[0].fingerprint === 'fp-revoked', JSON.stringify(all2));

  // Columns: the union of the static and live columns, and refusals that
  // settle nothing.
  const w = (table, col, outcome, sqlstate, kind) => write(`public.${table}.${col}`, outcome, sqlstate, kind);
  const scan = [w('more', 'role', 'denied', '42501'), w('more', 'credits', 'allowed'), w('fewer', 'role', 'denied', '42501'), w('fewer', 'plan', 'denied', '42501'), w('fewer2', 'role', 'denied', '42501'), w('fewer2', 'plan', 'allowed'), w('missed', 'role', 'denied'), w('chk', 'role', 'undecided', '23514'), w('chk', 'role', 'undecided', '23514', 'insert'), w('untried', 'role', 'denied', '42501')];
  const more = colF('more', 'error', ['static'], null, null, ['role']);
  const fewer = colF('fewer', 'error', ['static'], null, null, ['role', 'plan']);
  const fewer2 = colF('fewer2', 'error', ['static'], null, null, ['role', 'plan']);
  const missed = colF('missed', 'error', ['static'], null, null, ['role']);
  const chk = colF('chk', 'error', ['static'], null, null, ['role']);
  const untried = colF('untried', 'error', ['static'], null, null, ['role', 'plan']);
  const cols = [more, fewer, fewer2, missed, chk, untried];
  const lcol = (table, c) => colF(table, 'error', ['live'], { catalogue: colCat, attempts: [] }, null, c);
  const all3 = mergeLiveDb(cols, [lcol('more', ['role', 'credits']), lcol('fewer', ['role']), lcol('fewer2', ['role']), lcol('missed', ['role']), lcol('chk', ['role']), lcol('untried', ['role'])], { attempts: scan });
  ok('live-db merge: a column the database adds that was allowed confirms, and its attempt is the finding\'s', !more.kerckhoffs.liveDb.contradicts && more.kerckhoffs.liveDb.attempts.some((a) => a.target === 'public.more.credits' && a.outcome === 'allowed') && more.message === 'more is writable.', more.message);
  ok('live-db merge: a static column the database no longer flags still counts, so every write refused with 42501 is case (b)', fewer.kerckhoffs.liveDb.contradicts === true && fewer.kerckhoffs.liveDb.attempts.length === 2 && /update of plan as authenticated denied \(42501\)/.test(fewer.message) && all3.some((x) => x.fingerprint === 'fp-fewer'), fewer.message);
  ok('live-db merge: an allowed write on a static column the database no longer flags confirms', !fewer2.kerckhoffs.liveDb.contradicts && !all3.some((x) => x.fingerprint === 'fp-fewer2'));
  ok('live-db merge: an update that reached no row is undecided, never case (b)', undecided(missed, all3) && /the update of role reached no row/.test(missed.message), missed.message);
  ok('live-db merge: a write a check constraint refused (23514) is undecided', undecided(chk, all3) && /23514/.test(chk.message) && chk.severity === 'error', chk.message);
  ok('live-db merge: a column never tried is undecided, though the one tried was refused', undecided(untried, all3) && /the update of plan was not tried/.test(untried.message), untried.message);
  ok('live-db merge: only fewer was listed', all3.length === 1, JSON.stringify(all3));

  // Info findings: settled by attempts, never contradicted or undecided.
  const teams = colF('teams', 'info', ['static'], null, 'a trigger may reset it');
  const half = colF('half', 'info', ['static'], null, 'a trigger may reset it');
  const quiet = colF('quiet', 'info', ['static'], null, 'a trigger may reset it');
  const infos = [teams, half, quiet];
  const all4 = mergeLiveDb(infos, [
    colF('teams', 'info', ['live'], { catalogue: colCat, attempts: [write('public.teams.plan', 'allowed'), write('public.teams.other', 'denied')] }),
    colF('half', 'info', ['live'], { catalogue: colCat, attempts: [write('public.half.plan', 'undecided')] }),
    colF('quiet', 'info', ['live'], { catalogue: colCat, attempts: [write('public.quiet.plan', 'denied', '42501')] }),
  ]);
  ok('live-db merge: an unverified info finding settled by the attempt on its own column loses unverified and says so', teams.severity === 'info' && !('unverified' in teams.kerckhoffs) && /update of plan as authenticated allowed/.test(teams.message) && !teams.message.includes('other') && !teams.kerckhoffs.liveDb.contradicts, teams.message);
  ok('live-db merge: an undecided attempt settles nothing', half.kerckhoffs.unverified === 'a trigger may reset it' && half.message === 'half is writable.');
  ok('live-db merge: an info finding is never contradicted', !quiet.kerckhoffs.liveDb.contradicts && !all4.length && !STANDS.test(quiet.message), quiet.message);

  const bad = [denied, revoked, off, teams].flatMap((f) => validate(ext.properties.liveDb, f.kerckhoffs.liveDb, ext, 'liveDb'));
  ok('live-db merge: liveDb fits the schema, a null catalogue included', !bad.length, bad.join('; '));
}

// ---- Dependencies: which lockfile covers a manifest, and which manifests are installed ----
{
  const project = (name, files) => {
    const dir = join(UNIT, `dep-${name}`);
    for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }
    const r = scan(dir, { only: ['missing-package', 'lockfile-missing', 'sri-missing'] });
    return { r, said: r.findings.map((f) => `${f.severity} ${f.fingerprint}`).sort().join(', ') };
  };
  const npm = (packages) => ({ lockfileVersion: 3, packages: Object.fromEntries(Object.entries(packages).map(([k, v]) => [k, { version: v }])) });
  const pnpm = (key) => `lockfileVersion: '9.0'\n\npackages:\n\n  ${key}:\n    resolution: {}\n`;
  const app = (deps, more = {}) => ({ name: 'a', private: true, scripts: { start: 'node a.js' }, dependencies: deps, ...more });
  const both = app({ zod: '^3.0.0', stripe: '^14.0.0' });
  const old = npm({ 'node_modules/zod': '3.0.0' });
  let p = project('two-locks', { 'package.json': both, 'package-lock.json': old, 'pnpm-lock.yaml': pnpm('stripe@14.0.0') });
  ok('dependencies: a package the other lockfile beside it records is not missing, and the one behind is noted', p.said === '' && Object.values(p.r.kerckhoffs.checks).some((c) => c.notes?.some((n) => /^package-lock\.json: does not record 1 /.test(n))), p.said);
  p = project('two-locks-neither', { 'package.json': both, 'package-lock.json': old, 'pnpm-lock.yaml': pnpm('zod@3.0.0') });
  ok('dependencies: a package neither lockfile records is missing', p.said === 'warning missing-package|package.json|stripe', p.said);
  const nested = { 'package.json': { name: 'r', private: true, workspaces: ['apps/*'] }, 'apps/web/package.json': both, 'apps/web/package-lock.json': old };
  p = project('root-lock', { ...nested, 'package-lock.json': npm({ 'node_modules/zod': '3.0.0', 'node_modules/stripe': '14.0.0' }) });
  ok('dependencies: a stale lockfile inside a workspace does not outweigh the root\'s', p.said === '', p.said);
  p = project('root-lock-neither', { ...nested, 'package-lock.json': old });
  ok('dependencies: a package neither the workspace nor its root records is missing', p.said === 'warning missing-package|apps/web/package.json|stripe', p.said);
  p = project('root-lock-stranger', { ...nested, 'package.json': { name: 'r', private: true }, 'package-lock.json': npm({ 'node_modules/stripe': '14.0.0' }) });
  ok('dependencies: the lockfile of a root that does not take the package in says nothing of it', p.said === 'warning missing-package|apps/web/package.json|stripe', p.said);
  p = project('unread-lock', { 'package.json': both, 'package-lock.json': old, 'bun.lockb': Buffer.from([0x23, 0x21, 0x00, 0xff]) });
  ok('dependencies: with a second lockfile that cannot be read, a missing package is to be checked by hand', p.said === 'info missing-package|package.json|stripe' && /could not be read/.test(p.r.findings[0].kerckhoffs.byHand?.why), p.said);
  p = project('owned-scope', { 'package.json': app({ '@types/node': '20.0.0', '@types/pg': '8.0.0', '@acmee/ui': '1.0.0' }), 'package-lock.json': npm({ 'node_modules/@types/node': '20.0.0' }) });
  ok('dependencies: a name under a scope the lockfile already has is by hand, one under an unknown scope a problem', p.said === 'info missing-package|package.json|@types/pg, warning missing-package|package.json|@acmee/ui', p.said);
  const vendored = { 'vendor/glob/package.json': app({ tinyglobby: '0.2.17' }, { scripts: undefined }), 'vendor/glob/index.cjs': '' };
  p = project('vendored', { ...vendored, 'package.json': app({ glob: 'file:vendor/glob' }), 'package-lock.json': npm({ 'vendor/glob': '1.0.0', 'node_modules/tinyglobby': '0.2.17' }) });
  ok('dependencies: a folder the root lockfile installs is covered by it', p.said === '', p.said);
  p = project('vendored-apart', { ...vendored, 'package.json': app({ zod: '3.0.0' }), 'package-lock.json': old });
  ok('dependencies: a folder the root lockfile does not install has no lockfile', p.said === 'warning lockfile-missing|vendor/glob', p.said);
  p = project('aube', { 'package.json': both, 'aube-lock.yaml': pnpm('zod@3.0.0') });
  ok('dependencies: aube\'s lockfile, which is in pnpm\'s format, counts and is read', p.said === 'warning missing-package|package.json|stripe', p.said);
  const lone = app({ jest: '^29.0.0' }, { scripts: undefined });
  p = project('lone', { 'package.json': app({ zod: '3.0.0' }), 'package-lock.json': old, 'admin/package.json': lone, 'lib/package.json': { name: 'l', main: 'a.js', dependencies: { ms: '2.0.0' } } });
  ok('dependencies: one manifest with nothing beside it may be all that a server is given, and is a problem', p.said === 'warning lockfile-missing|admin', p.said);
  p = project('places', {
    'package.json': app({ zod: '3.0.0' }), 'package-lock.json': old,
    'test/fixture/web/package.json': lone, 'examples/vite/package.json': app({ vite: '^8.0.0' }), 'packages/cli/templates/next/package.json': app({ next: '^15.0.0' }),
    'rules/no-jest/package.json': lone, 'rules/no-radix/package.json': lone, 'scripts/i18n/package.json': app({ '@types/node': '^25.0.0' }),
    'deploy/api/package.json': app({ fastify: '^5.0.0' }), 'runner/package.json': lone, 'runner/run.js': '', 'templates-service/package.json': app({ next: '^15.0.0' }),
    'ui/package.json': { name: 'ui', publishConfig: { access: 'public' }, dependencies: { zod: '^3.0.0' } },
  });
  ok('dependencies: fixtures, examples, templates, type declarations and a set of manifests with nothing beside them are by hand; what is deployed is a problem', p.said === [...['examples/vite', 'packages/cli/templates/next', 'rules/no-jest', 'rules/no-radix', 'scripts/i18n', 'test/fixture/web', 'ui'].map((d) => `info lockfile-missing|${d}`), ...['deploy/api', 'runner', 'templates-service'].map((d) => `warning lockfile-missing|${d}`)].join(', '), p.said);
}

// ---- jwt-unverified: whose token it is, and whether the code runs ----
{
  const judge = (name, files) => {
    const dir = join(UNIT, `jwt-${name}`);
    for (const [f, body] of Object.entries({ 'package.json': '{"name":"a","private":true}', ...files })) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), body); }
    return scan(dir, { only: ['jwt-unverified'] }).findings.map((f) => `${f.severity} ${f.where.locations[0].file}:${f.where.locations[0].line}`).join(', ');
  };
  const page = "import { jwtDecode } from 'jwt-decode';\nimport { api } from '@/lib/api';\nexport default function Page() {\n  const token = localStorage.getItem('token') || '';\n  const id = jwtDecode(token).sub;\n  return () => api.post('/salons', { id });\n}\n";
  ok('jwt: a page marked use client is the client, whatever it posts', judge('use-client', { 'app/page.jsx': `'use client';\n${page.replace("localStorage.getItem('token') || ''", 'readToken()')}` }).startsWith('info '));
  ok('jwt: a token read from the device\'s own storage is not a caller\'s', judge('storage', { 'src/a.js': page }).startsWith('info '));
  const store = (from) => `import * as SecureStore from 'expo-secure-store';\nimport { jwtDecode } from 'jwt-decode';\nexport const useAuth = create((set) => ({\n  restore: async () => {\n    try {\n      const stored = ${from};\n      if (stored) { const d = jwtDecode(stored); if (d.exp > 1) return; }\n    } catch (e) { console.error(e); }\n  },\n  login: async (c) => { await api.post('/auth/login', c); },\n}));\n`;
  ok('jwt: nor one a phone app stored', judge('phone', { 'src/a.js': store("await SecureStore.getItemAsync('token')") }).startsWith('info '));
  const action = (body) => `'use server';\nimport { decodeJwt } from 'jose';\nimport { cookies, headers } from 'next/headers';\nexport async function login(state, form) {\n${body}\n}\n`;
  const answer = "  const res = await fetch('https://api.example/login', { method: 'POST', headers: { a: 'b' }, body: form });\n  const result = await res.json();\n  const role = decodeJwt(result.data.token).role;\n  request.headers.get('x');\n  return role;";
  ok('jwt: a token this server was just answered with is not the caller\'s', judge('answer', { 'app/actions.js': action(answer) }) === 'info app/actions.js:7', judge('answer', { 'app/actions.js': action(answer) }));
  const asked = (from) => judge('asked', { 'server.js': `import { jwtDecode } from 'jwt-decode';\nimport http from 'node:http';\nconst cached = localStorage.getItem('t');\nhttp.createServer(async (req, res) => {\n${from}\n  res.end(jwtDecode(token).sub);\n}).listen(1);\n` });
  ok('jwt: a token from the request is the caller\'s', asked('  const token = req.headers.authorization;') === 'error server.js:6', asked('  const token = req.headers.authorization;'));
  ok('jwt: and so is one from the body of the request, read as an answer is', asked('  const request = req;\n  const { token } = await request.json();\n  req.headers.a;') === 'error server.js:8');
  ok('jwt: and one that falls back from storage to the request', asked("  const token = localStorage.getItem('t') ?? req.headers.authorization;") === 'error server.js:6');
  ok('jwt: and one that is given another value later', asked("  let token = localStorage.getItem('t');\n  if (!token) { token = req.headers.authorization; }") === 'error server.js:7');
  const param = "import { jwtDecode } from 'jwt-decode';\nconst token = localStorage.getItem('t');\nexport function who(token) {\n  return jwtDecode(token).sub;\n}\nexport const h = (req) => who(req.headers.authorization);\n";
  ok('jwt: a parameter is not the stored value of the same name', judge('param', { 'server.js': param }) === 'error server.js:4', judge('param', { 'server.js': param }));
  const decodes = "const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());\nrequest.headers.a;\n";
  ok('jwt: a test that reads a token it was given is not judged', judge('spec', { 'e2e/login.spec.ts': decodes, 'tests/a.ts': `import { it } from 'vitest';\n${decodes}` }).startsWith('info '));
  ok('jwt: a route in a directory named test is', judge('test-route', { 'app/api/test/route.ts': `export async function GET(request) {\n  const token = request.headers.get('authorization');\n  ${decodes}}\n` }) === 'error app/api/test/route.ts:3');
  const late = (name) => `import jwt from 'jsonwebtoken';\nexport const ${name} = async (req, res) => {\n  const u = jwt.verify(req.headers.authorization, process.env.K, { ignoreExpiration: true });\n  res.json(await end(u.sid));\n};\n`;
  const served = (name) => ({ 'controller.js': late(name), 'server.js': `import { ${name} } from './controller.js';\napp.post('/x', ${name});\napp.listen(1);\n` });
  ok('jwt: an expired token let into a sign-out is by hand, and into a refresh a problem', judge('logout', served('logout')) === 'info controller.js:3' && judge('refresh', served('refresh')) === 'error controller.js:3', `${judge('logout', served('logout'))} ${judge('refresh', served('refresh'))}`);
  const routes = "import { refresh } from '../controller.js';\nexport default undefined;\nexport async function routes(app) { app.post('/refresh', refresh); }\n".replace('export default undefined;\n', '');
  const parts = { 'src/controller.js': late('refresh'), 'src/routes/auth.js': routes };
  ok('jwt: code only a routes file nothing loads uses is by hand', judge('dead', { ...parts, 'src/server.js': "import x from './x.js';\napp.listen(1);\n" }) === 'info src/controller.js:3');
  ok('jwt: and a problem once the server loads that file', judge('alive', { ...parts, 'src/server.js': "import { routes } from './routes/auth.js';\nroutes(app);\napp.listen(1);\n" }) === 'error src/controller.js:3');
  ok('jwt: or loads its directory', judge('autoload', { ...parts, 'src/server.js': "for (const f of readdirSync(join(here, 'routes'))) app.register(await import(f));\napp.listen(1);\n" }) === 'error src/controller.js:3');
  // One controller with a skipped expiry check, and what else is in the project.
  const kept = (name, files) => judge(`kept-${name}`, { 'src/controller.js': late('refresh'), 'src/server.js': "import x from './x.js';\napp.listen(1);\n", ...files }).split(' ')[0];
  const auth = (more = '') => `import { refresh } from '../controller.js';\n${more}export async function routes(app) { app.post('/refresh', refresh); }\n`;
  let got = kept('cycle', { 'src/server.js': "import { routes } from './routes/auth.js';\nexport const app = make();\nroutes(app);\napp.listen(1);\n", 'src/routes/auth.js': auth("import { app } from '../server.js';\n") });
  ok('loaded: a server and its routes that import each other are loaded', got === 'error', got);
  got = kept('closed-cycle', { 'src/routes/auth.js': auth("import { b } from './b.js';\n"), 'src/routes/b.js': "import { routes } from './auth.js';\nexport const b = () => routes;\n" });
  ok('loaded: files that only import each other show no end that is dead, so they count as loaded', got === 'error', got);
  const dynamic = (load) => ({ 'src/routes/auth.js': auth(), 'src/server.js': `import path from 'node:path';\nconst dir = path.join(__dirname, 'modules');\nconst load = async (n) => ${load};\napp.listen(1);\n` });
  for (const [how, load, want] of [
    ['a template', 'import(`./routes/${n}.js`)', 'error'], ['a sum', "require('./routes/' + n)", 'error'], ['a variable', 'import(n)', 'error'], ['path.join with a fixed part', "require(path.join(__dirname, 'routes', n))", 'error'],
    ['path.join with nothing fixed', 'require(path.join(n, n))', 'error'], ['path.join of a name', 'require(path.join(dir, n))', 'error'],
    ['a call inside a call', "require(path.join(root(), 'routes', n))", 'error'], ['a template with no directory', 'import(`./${n}.js`)', 'error'], ['a string and a choice', "require('./modules/a.js' && n)", 'error'], ['a comment first', "import(/* a */ './routes/auth.js')", 'error'], ['an alias', 'import(`@/routes/${n}`)', 'error'],
    ['a template of another directory', 'import(`./modules/${n}.js`)', 'info'], ['a sum on another directory', "require('./modules/' + n)", 'info'],
  ]) {
    got = kept(`dynamic-${how.replace(/\W/g, '-')}`, dynamic(load));
    ok(`loaded: a path made at run time from ${how} ${want === 'error' ? 'may load the file' : 'does not load this one'}`, got === want, got);
  }
  got = kept('bound-twice', { 'src/routes/auth.js': auth(), 'src/server.js': "const a = () => { const dir = './modules/'; return import(dir + 'x.js'); };\nconst b = (n) => { const dir = './routes/'; return import(dir + n); };\napp.listen(1);\n" });
  ok('loaded: a name bound twice may load any file', got === 'error', got);
  for (const [how, files] of [
    ['a script that goes on after a semicolon', { 'package.json': '{"name":"a","private":true,"scripts":{"job":"node src/job;echo done"}}' }],
    ['a script that goes on after &&', { 'package.json': '{"name":"a","private":true,"scripts":{"job":"node src/job&&echo done"}}' }],
    ['a list with no quotes', { 'compose.yaml': 'services:\n  a:\n    command: [node, src/job]\n' }],
    ['a script in package.json', { 'package.json': '{"name":"a","private":true,"scripts":{"job":"node src/job.js"}}' }],
    ['a serverless handler', { 'serverless.yml': 'functions:\n  a:\n    handler: job.main\n' }],
    ['a SAM template', { 'template.yaml': 'Resources:\n  A:\n    Properties:\n      CodeUri: src/\n      Handler: job.main\n' }],
    ['a bare name in quotes', { 'fly.toml': '[processes]\napp = "job"\n' }],
  ]) {
    got = kept(`manifest-${how.replace(/\W/g, '-')}`, { 'src/job.js': "import { refresh } from './controller.js';\nexport const main = refresh;\n", ...files });
    ok(`loaded: a file named by ${how} is loaded`, got === 'error', got);
  }
  got = kept('manifest-root', { 'job.js': "import { refresh } from './src/controller.js';\nexport const main = refresh;\n", 'package.json': '{"name":"a","private":true,"scripts":{"job":"node job.js"}}' });
  ok('loaded: a file at the root, named without a directory, is loaded', got === 'error', got);
  got = kept('manifest-other', { 'src/job.js': "import { refresh } from './controller.js';\nexport const main = refresh;\n", 'serverless.yml': 'functions:\n  a:\n    handler: cronjob.main\n    description: jobless\n' });
  ok('loaded: a longer name that holds the file\'s is not it', got === 'info', got);
}

// ---- Supabase: who a function asks, and whether a role is a power ----
{
  const judge = (name, sql) => {
    const dir = join(UNIT, `sql-${name}`);
    mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "a"\n');
    writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_a.sql'), sql);
    const r = scan(dir, { only: ['function-definer-exposed', 'privilege-column-writable'] });
    return r.status === 'complete' ? r.findings.map((f) => `${f.severity} ${f.kerckhoffs.function ?? `${f.kerckhoffs.table} ${f.kerckhoffs.commands}`}`).sort().join(', ') : r.reason;
  };
  const table = 'create table public.links (id uuid primary key, org text, token_hash text);\nalter table public.links enable row level security;\n';
  const fn = (name, args, returns, body, language = 'sql') => `create function public.${name}(${args}) returns ${returns} language ${language} security definer set search_path = '' as $$ ${body} $$;\n`;
  const caller = fn('caller_role', '', 'text', 'select r.role from public.roles r where r.id = auth.uid()');
  let got = judge('through', `${table}${caller}${fn('kind', '', 'text', 'select l.org from public.links l where l.id::text = public.caller_role()')}${fn('guarded', '', 'void', 'begin perform public.demand(); delete from public.links; end', 'plpgsql')}${fn('demand', '', 'void', "begin if auth.uid() is null then raise exception 'no'; end if; end", 'plpgsql')}`);
  ok('functions: a body that asks through another function asks who is calling; whether one it performs stops the caller is by hand', got === 'info public.guarded', got);
  for (const [how, body, language = 'sql'] of [
    ['sets a column to its answer', 'update public.links set org = public.caller_role()'],
    ['sets a second column to it', "update public.links set token_hash = 'a', org = public.caller_role() where id is not null"],
    ['sets it when a row is there already', "insert into public.links values ('1') on conflict (id) do update set org = public.caller_role()"],
    ['sets a flag from it and another', "update public.links set seen = token_hash = 'a' and org = public.caller_role()"],
    ['begins a statement with it', 'declare w text; begin w = public.caller_role(); delete from public.links; end', 'plpgsql'],
    ['only shows the comparison', 'select l.org = public.caller_role() from public.links l'],
  ]) {
    got = judge(`answer-${how.replace(/\W/g, '-')}`, table + caller + fn('f', '', 'void', body, language));
    ok(`functions: one that ${how} asks nobody`, got === 'error public.f', got);
  }
  got = ['where l.org = public.caller_role()', 'join public.x x on x.org = public.caller_role()', "where l.id is not null and (l.org = (select public.caller_role()) or l.org = 'a')"].map((q, k) => judge(`condition-${k}`, table + caller + fn('f', '', 'setof text', `select l.org from public.links l ${q}`))).join('');
  ok('functions: one that compares it in a condition does, and with an or beside it is by hand', got === 'info public.f', got);
  const wipe = fn('f', '', 'void', 'delete from public.links') + fn('g', '', 'void', 'delete from public.links');
  got = judge('revoked-not-from-public', `${table}${wipe}revoke all on function public.f() from anon, authenticated;\nrevoke all on function public.g() from public, anon, authenticated;\n`);
  ok('functions: one taken from anon and authenticated and not from public is still open to both', got === 'error public.f', got);
  const loop = (names, what) => `do $$ declare x text; begin foreach x in array array[${names}] loop execute format('${what}', x); end loop; end $$;\n`;
  const away = 'revoke execute on function %s from public, anon, authenticated';
  for (const [how, sql, want] of [
    ['names it is by hand, and the others are not', wipe + loop("'public.f()'", away), 'error public.g, info public.f'],
    ['takes it from the catalogue is by hand', `${wipe}do $$ declare x record; begin for x in select p.oid::regprocedure as sig from pg_proc p loop execute format('${away}', x.sig); end loop; end $$;\n`, 'info public.f, info public.g'],
    ['only grants changes nothing', wipe + loop("'public.f()'", 'grant execute on function %s to service_role'), 'error public.f, error public.g'],
    ['comes before it is made changes nothing', loop("'public.f()'", away) + wipe, 'error public.f, error public.g'],
    ['is followed by a grant to anyone changes nothing', `${wipe}${loop("'public.f()'", away)}grant execute on function public.f() to anon;\n`, 'error public.f, error public.g'],
  ]) {
    got = judge(`block-${how.replace(/\W/g, '-')}`, table + sql);
    ok(`functions: a do block that revokes and ${how}`, got === want, got);
  }
  got = judge('answer-logged', table + fn('next_org', '', 'text', "declare o text; begin insert into public.seen values (auth.uid()); return 'a'; end", 'plpgsql') + fn('f', '', 'void', 'delete from public.links where org = public.next_org()'));
  ok('functions: a condition on a function that writes, and may only note the caller, is by hand', got.includes('info public.f'), got);
  got = judge('noted', `${table}${fn('note', '', 'void', 'insert into public.seen values (auth.uid())')}${fn('wipe', '', 'void', 'begin perform public.note(); delete from public.links; end', 'plpgsql')}`);
  ok('functions: one that only notes who called does not', got === 'error public.wipe, info public.note', got);
  const preview = (where, after = "if not found then return; end if;") => fn('preview', '_token text, _email text', 'setof text', `declare l public.links; begin select * into l from public.links x where x.token_hash = ${where}; ${after} return next l.org; end`, 'plpgsql');
  got = [preview("encode(extensions.digest(_token, 'sha256'), 'hex')"), preview('_token'), preview('public.sha256_hex(_email)'), preview('public.sha256_hex(_token)', '')].map((f, k) => judge(`secret-${k}`, table + f)).join(', ');
  ok('functions: a stored hash compared with that of an argument is by hand; one compared as it is, the hash of an address, or no stop after it, is a problem', got === 'info public.preview, error public.preview, error public.preview, error public.preview', got);
  const helper = fn('in_org', '_u uuid', 'boolean', 'select exists (select 1 from public.links l where l.id = _u)');
  got = judge('policy-helper', `${table}${helper}create policy a on public.links for select to authenticated using (public.in_org(auth.uid()));`);
  ok('functions: a yes-or-no question a policy asks is by hand', got === 'info public.in_org', got);
  ok('functions: and a problem when no policy asks it', judge('no-policy', table + helper) === 'error public.in_org');

  const roles = (policy, type = 'public.app_role', values = "'admin', 'user'") => `create type public.app_role as enum (${values});\ncreate table public.user_roles (id uuid primary key, user_id uuid not null references auth.users (id), role ${type} not null, unique (user_id, role));\nalter table public.user_roles enable row level security;\ncreate policy r on public.user_roles for select to authenticated using (auth.uid() = user_id);\ncreate policy w on public.user_roles for insert to authenticated with check (${policy});\n`;
  const has = (body) => `create function public.has_role(_u uuid, _r public.app_role) returns boolean language sql security definer set search_path = '' as $$ ${body} $$;\n`;
  const held = has('select exists (select 1 from public.user_roles where user_id = _u and role = _r)');
  const writes = (name, sql) => judge(name, sql).split(', ').filter((x) => x.includes('user_roles')).join();
  const open = 'error public.user_roles insert';
  ok('privilege columns: a policy that asks for admin by a function that looks for it lets nobody raise themselves', writes('gate-fn', roles("public.has_role(auth.uid(), 'admin')") + held) === '');
  const profiles = (more = '') => `create table public.profiles (id uuid primary key references auth.users (id), role text, is_admin boolean${more});\n`;
  const own = (q, more) => profiles(more) + roles(q);
  const byHand = 'info public.user_roles insert';
  ok('privilege columns: and by a query of its own', writes('gate-query', own("exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')")) === '');
  for (const [how, q, want, more = '', after = ''] of [
    ['a power named only in the select list of an exists', "exists (select p.role = 'admin' from public.profiles p where p.id = auth.uid())", open],
    ['one in a query of the select list', "exists (select (select 1 from public.profiles q where q.role = 'admin') from public.profiles p where p.id = auth.uid())", open],
    ['one in an outer join', "exists (select 1 from public.a a left join public.profiles p on p.role = 'admin' where a.id = auth.uid())", open],
    ['a union that lets the rest in', "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' union select 1)", open],
    ['the caller named without a comparison', "exists (select auth.uid() from public.profiles p where p.role = 'admin')", open],
    ['a power in the condition of a join', "exists (select 1 from public.profiles p join public.profiles q on q.id = auth.uid() and q.is_admin)", byHand],
    ['a role of another row than the caller\'s', "exists (select 1 from public.profiles a join public.profiles b on true where a.id = auth.uid() and b.role = 'admin')", byHand],
    ['one with the second table after a comma', "exists (select 1 from public.profiles a, public.profiles b where a.id = auth.uid() and b.role = 'admin')", byHand],
    ['a second table after a comma that is an organisation\'s', "exists (select 1 from public.profiles a, public.seats b where b.user_id = auth.uid() and b.role = 'admin')", byHand],
    ['the role of the row being written', "exists (select 1 from public.profiles p where p.id = auth.uid() and user_roles.role = 'admin')", byHand],
    ['the caller compared with the row being written', "exists (select 1 from public.profiles p where user_roles.user_id = auth.uid() and p.role = 'admin')", byHand],
    ['a count, which is always there', "exists (select count(*) from public.profiles p where p.id = auth.uid() and p.role = 'admin')", byHand],
    ['a row the caller made, not theirs', "exists (select 1 from public.profiles p where p.made_by = auth.uid() and p.role = 'admin')", byHand, ', made_by uuid'],
    ['one more condition, which only narrows', "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'superadmin') and p.active limit 1)", '', ', active boolean'],
    ['the caller\'s own role compared with admin', "(select role from public.profiles where id = (select auth.uid())) = 'admin'", ''],
    ['a query of a table that is not in the migrations', "exists (select 1 from public.elsewhere p where p.id = auth.uid() and p.role = 'admin')", byHand],
    ['the owner of any organisation', "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner')", byHand],
    ['the admin of any organisation', "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')", byHand, ', org_id uuid'],
    ['the owner of the row\'s own organisation', "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.org_id = user_roles.org_id)", '', ', org_id uuid', 'alter table public.user_roles add column org_id uuid;\n'],
  ]) {
    got = writes(`gate-${how.replace(/\W/g, '-')}`, own(q, more) + after);
    ok(`privilege columns: ${how}: ${want === open ? 'a problem' : want ? 'by hand' : 'a gate'}`, got === want, got);
  }
  const lead = (using, check) => judge(`update-${using.length}-${check.length}`, `${profiles(', org_id uuid')}create table public.seats (id uuid primary key, user_id uuid, org_id uuid, role text);\nalter table public.seats enable row level security;\ncreate policy r on public.seats for select to authenticated using (user_id = auth.uid());\ncreate policy u on public.seats for update to authenticated using (${using})${check && ` with check (${check})`};\n`);
  const tied = "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.org_id = seats.org_id)";
  got = [lead(tied, ''), lead(tied, tied), lead('user_id is not null', tied), lead(tied, 'user_id is not null')].join(' / ');
  ok('privilege columns: a power over the row\'s organisation must be asked of the row as it is written; asked of the old row alone it is by hand', got === ' /  /  / info public.seats update', got);
  const admin = "exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')";
  const update = (name, using, check, kind = 'permissive') => `create policy ${name} on public.seats as ${kind} for update to authenticated using (${using}) with check (${check});\n`;
  const pair = (name, ...policies) => judge(`pair-${name}`, `${profiles()}create table public.seats (id uuid primary key, user_id uuid, role text);\nalter table public.seats enable row level security;\ncreate policy r on public.seats for select to authenticated using (user_id = auth.uid());\n${policies.join('')}`);
  const mine = update('own', 'user_id = auth.uid()', "user_id = auth.uid() and role = 'member'");
  const openCheck = 'error public.seats update';
  for (const [how, want, ...policies] of [
    ['with an open check, beside one that lets owners in', openCheck, update('adm', admin, 'true'), mine],
    ['with an open check, beside an owner policy that pins nothing', openCheck, update('adm', admin, 'true'), update('own', 'user_id = auth.uid()', 'user_id = auth.uid()')],
    ['with an open check, alone', 'info public.seats update', update('adm', admin, 'true')],
    ['and in the check, beside one that lets owners in and pins the role', '', update('adm', admin, admin), mine],
    ['of a restrictive policy, beside an owner policy that pins nothing', '', update('adm', admin, 'true', 'restrictive'), update('own', 'user_id = auth.uid()', 'user_id = auth.uid()')],
  ]) {
    got = pair(how.replace(/\W/g, '-'), ...policies);
    ok(`privilege columns: a power asked for in using ${how}: ${want ? want.split(' ')[0] : 'a gate'}`, got === want, got);
  }
  const all = (name, using, check = '') => judge(`all-${name}`, `${profiles()}create table public.seats (id uuid primary key, user_id uuid, role text);\nalter table public.seats enable row level security;\ncreate policy a on public.seats for all to authenticated using (${using})${check && ` with check (${check})`};\n`);
  got = [all('open', 'user_id = auth.uid()'), all('pinned', "user_id = auth.uid() and role = 'member'"), all('admin', admin), all('checked', 'user_id = auth.uid()', 'false and role = null')].join(' / ');
  ok('privilege columns: using is the check of a for all policy that has none, for an insert too', got === 'error public.seats insert, error public.seats update /  /  / ', got);
  const keys = (name, scopes, check) => judge(`keys-${name}`, `${profiles()}create table public.api_keys (id uuid primary key, org_id uuid, key_hash text, scopes text[], constraint c check (scopes <@ array[${scopes}]::text[]));\nalter table public.api_keys enable row level security;\ncreate policy k on public.api_keys for insert to authenticated with check (${check});\n`);
  got = [keys('admin', "'read:all','admin:all'", "org_id::text = (auth.jwt() ->> 'org_id')"), keys('plain', "'read:all','write:all'", "org_id::text = (auth.jwt() ->> 'org_id')"), keys('gated', "'read:all','admin:all'", admin)].join(' / ');
  ok('privilege columns: the scopes of a key that may hold admin are by hand, unless the policy asks for an admin', got === 'info public.api_keys insert /  / ', got);
  const review = (name, seen, check = 'user_id = auth.uid()', grant = '') => judge(`review-${name}`, `${profiles()}${held}create table public.reviews (id uuid primary key, user_id uuid, body text, is_published boolean);\nalter table public.reviews enable row level security;\ncreate policy r on public.reviews for select to authenticated using (${seen});\ncreate policy u on public.reviews for update to authenticated using (user_id = auth.uid()) with check (${check});\n${grant}`).split(', ').filter((x) => x.includes('public.reviews')).join(', ');
  const past = "is_published or auth.uid() = user_id or public.has_role(auth.uid(), 'admin')";
  got = [review('hidden', past), review('own-post', 'is_published or auth.uid() = user_id'), review('pinned', past, 'user_id = auth.uid() and is_published = false'), review('columns', past, undefined, 'revoke update on public.reviews from anon, authenticated;\ngrant update (body) on public.reviews to authenticated;\n')].join(' / ');
  ok('privilege columns: what hides a row from all but its owner and an admin, which the owner may set, is by hand; an author\'s own post is not', got === 'info public.reviews update /  /  / ', got);
  got = writes('gate-same-name', `${roles("public.has_role(auth.uid(), 'admin')")}${held.replace('_u uuid', 'user_id uuid').replace('user_id = _u', 'user_id = user_id')}`);
  ok('privilege columns: an argument named as the column it is compared with is the column', got === byHand || got === open, got);
  got = writes('gate-overload', `${roles("public.has_role(auth.uid(), 'admin')")}${held}create function public.has_role(_u uuid, _r text) returns boolean language sql as $$ select true $$;`);
  ok('privilege columns: an overloaded helper is by hand at most', ['info public.user_roles insert', open].includes(got) || /overload/.test(judge('gate-overload', `${roles("public.has_role(auth.uid(), 'admin')")}${held}create function public.has_role(_u uuid, _r text) returns boolean language sql as $$ select true $$;`)), got);
  ok('privilege columns: a function that asks for a role anyone has is no such gate', writes('gate-user', roles("public.has_role(auth.uid(), 'user')") + held) === open);
  ok('privilege columns: nor one that asks for admin or the owner of the row', writes('gate-or', roles("public.has_role(auth.uid(), 'admin') or user_id = auth.uid()") + held) === open);
  ok('privilege columns: nor one whose body asks something else', writes('gate-else', roles("public.has_role(auth.uid(), 'admin')") + has('select true')) === open);
  got = writes('gate-unread', roles('private.is_admin()'));
  ok('privilege columns: a gate that is not in the migrations is by hand', got === 'info public.user_roles insert', got);
  got = writes('gate-above', roles("public.has_role(auth.uid(), 'admin')", 'public.app_role', "'owner', 'admin', 'user'") + held);
  ok('privilege columns: and so is an admin who can become the owner', got === 'info public.user_roles insert', got);

  const chat = (check) => `create table public.messages (id uuid primary key, user_id uuid not null references auth.users (id), role text not null ${check});\nalter table public.messages enable row level security;\ncreate policy a on public.messages for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());\n`;
  got = [chat("check (role in ('user', 'assistant', 'system'))"), chat("check (role in ('user', 'assistant', 'admin'))"), chat(''), `${chat("check (role in ('user', 'assistant'))")}alter table public.messages drop constraint messages_role_check;`].map((x, k) => judge(`chat-${k}`, x)).join(' / ');
  ok('privilege columns: a role that is who speaks in a chat is by hand; one that may be admin, or anything, is', got === `info public.messages insert, info public.messages update / ${Array(3).fill('error public.messages insert, error public.messages update').join(' / ')}`, got);

  const said = (name, more, check = "check (role in ('user', 'assistant'))") => judge(name, chat(check) + more);
  const both = 'error public.messages insert, error public.messages update';
  const chatOnly = 'info public.messages insert, info public.messages update';
  for (const [how, more, want] of [
    ['dropped and added again without its check', "alter table public.messages drop column role; alter table public.messages add column role text;", both],
    ['given another type', "create type public.any_role as enum ('admin', 'user');\nalter table public.messages drop constraint messages_role_check;\nalter table public.messages alter column role type public.any_role using role::public.any_role;", both],
    ['altered in a form that is not read', 'alter table public.messages alter column role add generated always as identity;', both],
    ['added again if it does not exist', 'alter table public.messages add column if not exists role text;', chatOnly],
    ['given a default', "alter table public.messages alter column role set default 'user';", chatOnly],
  ]) {
    got = said(`column-${how.replace(/\W/g, '-')}`, more);
    ok(`migrations: a column ${how} ${want === both ? 'may hold anything' : 'holds what it did'}`, got === want, got);
  }
  got = judge('column-retyped', `create type public.who as enum ('user', 'assistant');\ncreate type public.any_role as enum ('admin', 'user');\n${chat('').replace('role text', 'role public.who')}alter table public.messages alter role set data type public.any_role;`);
  ok('migrations: a new type takes the place of the old one', got === both, got);
  got = judge('column-table-check', `${chat('').replace('role text not null ', "role text not null, constraint said check (role in ('user', 'assistant'))")}alter table public.messages drop column role;\nalter table public.messages add column role text;`);
  ok('migrations: a dropped column takes the constraints of the table that name it along', got === both, got);
  got = judge('enum-renamed', `create type public.who as enum ('user', 'assistant');\n${chat('').replace('role text', 'role public.who')}alter type public.who rename value 'user' to 'admin';`);
  ok('migrations: a value renamed in an enum is not missed', got === both, got);

  const people = "create type public.user_role as enum ('admin', 'member');\ncreate table public.users (id uuid primary key, org uuid, email text not null unique, role public.user_role not null);\nalter table public.users enable row level security;\n";
  got = judge('circular', `${people}create policy o on public.users for all using (org = (select org from public.users where id = auth.uid()));`);
  ok('privilege columns: a policy that reads its own table fails today, and is by hand', got === 'info public.users insert, info public.users update', got);
  got = judge('not-circular', `${people}create policy o on public.users for all using (org = (select org from public.members where id = auth.uid()));`);
  ok('privilege columns: one that reads another table does not', got === 'error public.users insert, error public.users update', got);
  const crash = (more = '') => `${people}create table public.crashes (id uuid primary key, user_id uuid not null references auth.users (id)${more}, role public.user_role not null, report text);\nalter table public.crashes enable row level security;\ncreate policy o on public.crashes for insert with check (user_id = auth.uid());\n`;
  got = judge('copy-exists', crash().replace('create type', 'create type if not exists'));
  ok('privilege columns: an enum written with if not exists is read too', got === 'info public.crashes insert', got);
  got = [crash(), crash(' unique'), `${crash()}create function public.may() returns boolean language sql as $$ select exists (select 1 from public.crashes where user_id = auth.uid() and role = 'admin') $$;`].map((x, k) => judge(`copy-${k}`, x)).join(' / ');
  ok('privilege columns: a role that looks like a copy of the one on the person\'s own row is by hand, unless it is one for each person or something reads it', got === 'info public.crashes insert / error public.crashes insert / error public.crashes insert', got);
}

// --live-db: what only the migrations say may be older than the database, so it
// lowers a finding there and never drops it.
{
  const { probe } = await import('../checks/live-db.js');
  const dir = join(UNIT, 'live-db-older');
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "unit"\n[api]\nschemas = ["public"]\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_t.sql'), [
    'create table public.profiles (id uuid primary key, role text);',
    "create table public.chat (id uuid primary key, role text check (role in ('user', 'assistant')));",
    "create function public.is_boss() returns boolean language sql as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;",
    'create function private.org() returns text language sql as $$ select id::text from public.profiles where id = auth.uid() $$;',
  ].join('\n'));
  const own = '(id = auth.uid())';
  const direct = "(EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text))))";
  const flag = '(EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND p.is_admin)))';
  const live = { chat: own, helped: 'is_boss()', direct, flag, plain: own };
  const cols = (n) => ['id', 'role', ...(n === 'profiles' ? ['is_admin'] : [])].map((c) => ['public', n, c, 't', 't', 't', 't']);
  const probed = (extra = []) => probe(dir, { only: ['privilege-column-writable', 'function-definer-exposed'], db: { execute: async (sql) => ({ rows: sql.includes('pg_trigger') ? [] : sql.includes('p.prosecdef')
    ? [['public', 'mine', 't', 't', 'sql', 'select id from public.profiles where id::text = private.org()', 'f', 't', 't', 't', 't', '']]
    : sql.includes('pg_policies') ? Object.entries(live).flatMap(([n, q]) => [['public', n, 'reads', 'PERMISSIVE', '["authenticated"]', 'SELECT', own, null], ['public', n, 'updates', 'PERMISSIVE', '["authenticated"]', 'UPDATE', q, null]])
      : sql.includes('has_any_column_privilege') ? [...Object.keys(live), 'profiles'].map((n) => ['public', n, 't', 't', 't', 't', 't', 't', 't']) : sql.includes('has_column_privilege') ? [...Object.keys(live).flatMap(cols), ...extra] : [] }) } });
  const got = Object.fromEntries((await probed(cols('profiles'))).findings.map((f) => [f.kerckhoffs.table ?? f.kerckhoffs.function, f.severity]));
  ok('live-db: a chat role, a policy\'s helper and a function\'s helper known only from the migrations are by hand; a policy that asks for a role or a flag itself, of a table that was read, is a gate', JSON.stringify(got) === JSON.stringify({ 'public.mine': 'info', 'public.chat': 'info', 'public.helped': 'info', 'public.plain': 'error' }), JSON.stringify(got));
  const flagged = async (extra) => (await probed(extra)).findings.find((f) => f.kerckhoffs.table === 'public.flag');
  const tenant = await flagged([...cols('profiles'), ['public', 'profiles', 'org_id', 't', 't', 't', 't']]);
  const unread = await flagged([]);
  ok('live-db: a table whose columns were not read is not known to belong to nobody', unread?.severity === 'info', unread?.severity);
  ok('live-db: a table that belongs to organisations in the database, and not in the migrations, makes its admin no gate', tenant?.severity === 'info', tenant?.severity);
}

// SQL written for Supabase and kept outside supabase/, applied by hand or by
// another tool.
{
  const { projects } = await import('../lib/supabase.js');
  const { run: functionsIn } = await import('../checks/functions.js');
  const dirOf = (name) => join(UNIT, 'sql-elsewhere', name);
  const sql = "create table public.orders (id uuid primary key, user_id uuid references auth.users (id));\nalter table public.orders enable row level security;\ncreate policy own on public.orders for select to authenticated using (user_id = auth.uid());\n";
  const open = "create function public.wipe() returns void language sql security definer set search_path = '' as $$ delete from public.orders $$;\n";
  const client = JSON.stringify({ name: 'a', dependencies: { '@supabase/supabase-js': '2.0.0' } });
  const plain = JSON.stringify({ name: 'a', dependencies: { pg: '8.0.0' } });
  const make = (name, files) => {
    for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dirOf(name), f)), { recursive: true }); writeFileSync(join(dirOf(name), f), text); }
    return projects(dirOf(name)).map((p) => `${p.dir}: ${p.migrations.map((f) => f.slice(p.dir.length + 1)).join(' ')}`).join('; ');
  };
  for (const [how, want, files] of [
    ['numbered files in the order of their names, without the way back', 'packages/db/migrations: 001_a.sql 002_b.sql', { 'package.json': client, 'packages/db/migrations/002_b.sql': open, 'packages/db/migrations/001_a.sql': sql, 'packages/db/migrations/002_b.down.sql': 'drop function public.wipe();', 'packages/db/migrations/down/001_a.sql': sql }],
    ['a schema.sql with nothing numbered by it', 'db: schema.sql', { 'package.json': client, 'db/schema.sql': sql + open, 'db/seed.sql': "insert into auth.users values ('1');" }],
    ['the numbered files and not a schema.sql that repeats them', 'database/migrations: 001_a.sql', { 'package.json': client, 'database/schema.sql': sql, 'database/migrations/001_a.sql': sql }],
    ['nothing where no Supabase client is used', '', { 'package.json': plain, 'db/migrations/001_a.sql': sql + open }],
    ['nothing where the package it is in has no client, though another has', '', { 'package.json': plain, 'web/package.json': client, 'gateway/package.json': plain, 'gateway/sql/schema.sql': sql + open }],
    ['what a workspace of several packages keeps by them', 'database: schema.sql', { 'package.json': plain, 'web/package.json': client, 'database/schema.sql': sql + open }],
    ['nothing where only a comment has its names', '', { 'package.json': client, 'db/migrations/001_a.sql': '-- not granted to authenticated\ncreate table orders (id int);' }],
    ['nothing where the SQL has none of its names', '', { 'package.json': client, 'db/migrations/001_a.sql': 'create table orders (id int);' }],
    ['nothing in a test or an example', '', { 'package.json': client, 'test/db/migrations/001_a.sql': sql + open, 'examples/shop/schema.sql': sql + open }],
    ['only the CLI\'s own where it has migrations', 'supabase: migrations/20260101000000_a.sql', { 'package.json': client, 'supabase/migrations/20260101000000_a.sql': sql, 'db/migrations/001_a.sql': sql + open }],
  ]) {
    const got = make(how.replace(/\W/g, '-'), files);
    ok(`supabase: SQL outside supabase/: ${how}`, got === want, got);
  }
  const found = functionsIn(dirOf('a-schema-sql-with-nothing-numbered-by-it')).findings.map((f) => `${f.severity} ${f.kerckhoffs.function}`).join();
  ok('supabase: a function that anyone may call there is a problem', /^error /.test(found), found);
  const { run: policiesIn } = await import('../checks/rls-permissive.js');
  const form = "insert into storage.buckets (id, name, public) values ('docs', 'docs', false);\ncreate table public.signups (id uuid primary key, email text);\nalter table public.signups enable row level security;\ncreate policy join_in on public.signups for insert to anon with check (true);\ncreate policy fix_it on public.signups for update to anon using (true);\n";
  const forms = (name, files) => { make(name, { 'package.json': client, ...files }); return policiesIn(dirOf(name)).findings.map((f) => `${f.severity} ${f.check}${f.kerckhoffs.commands ? ` ${f.kerckhoffs.commands}` : ''}`).sort().join(', '); };
  let got = forms('form', { 'db/schema.sql': sql.split('create policy')[0] + form });
  ok('supabase: there, a form open to all and a table no brief names are by hand; an update open to all is a problem', got === 'error rls-permissive update, info brief-missing, info brief-missing, info brief-missing, info rls-permissive insert', got);
  got = forms('form-briefed', { 'db/schema.sql': form, 'kerckhoffs.brief.json': JSON.stringify({ brief: 1, tables: {} }) });
  ok('supabase: where there is a brief, what it leaves out is a warning there too', got === 'error rls-permissive insert, error rls-permissive update, warning brief-missing, warning brief-missing', got);
  got = forms('form-cli', { 'supabase/migrations/20260101000000_a.sql': form });
  ok('supabase: and in the CLI\'s own migrations nothing changes', got === 'error rls-permissive insert, error rls-permissive update, warning brief-missing, warning brief-missing', got);
}

// ---- dependency-advisory: a lockfile of a test's own app ----
{
  const dir = join(UNIT, 'advisory-place');
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/next': { version: '14.1.0' } } });
  for (const at of ['', 'builder/test/shop/', 'latest/']) { mkdirSync(join(dir, at), { recursive: true }); writeFileSync(join(dir, at, 'package.json'), '{"name":"a","private":true}'); writeFileSync(join(dir, at, 'package-lock.json'), lock); }
  const by = new Map();
  for (const f of scan(dir, { only: ['dependency-advisory'] }).findings) by.set(fileOf(f), (by.get(fileOf(f)) ?? new Set()).add(f.severity));
  const got = [...by].map(([f, s]) => `${f} ${[...s]}`).sort().join(', ');
  ok('dependency-advisory: a version pinned only for a test\'s own app is by hand, anywhere else a problem', got === 'builder/test/shop/package-lock.json info, latest/package-lock.json error, package-lock.json error', got);
}

{
  const said = byHand(finding({ specialist: 'kerckhoffs', check: 'csrf', severity: 'error', fingerprint: 'csrf|a.js', message: 'Said.', detection: ['static'], rules: ['CSR-01'], where: { locations: [{ file: 'a.js', line: 1 }] }, extension: checked({ strength: 'MUST', cwe: ['CWE-352'], asvs: ['v5.0.0-3.5.1'], top10: ['A01:2025'], fix: { kind: 'guided', locations: [{ file: 'a.js', line: 1 }], note: 'n' } }, 'a.js') }), 'the cookie is set elsewhere');
  checked(said.kerckhoffs, 'a.js');
  ok('by hand: a finding on any framework can be left to a person, with the reason and no framework', said.severity === 'info' && /^Check by hand: Said\. .*the cookie is set elsewhere\.$/.test(said.message) && said.kerckhoffs.byHand.why === 'the cookie is set elsewhere', said.message);
}

{
  // Each pair: code that is guarded somewhere the route itself does not show,
  // and its near twin that is not. want: what is said of the first.
  const guarded = (check, name, want, files, twin) => {
    const said = (which, extra) => {
      const dir = join(UNIT, `guards-${check}-${name.replace(/\W+/g, '-')}-${which}`);
      for (const [file, text] of Object.entries({ 'package.json': '{"dependencies":{"express":"4","next":"15"}}', ...files, ...extra })) { if (text === null) continue; mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), text); }
      const found = scan(dir, { only: [check] }).findings.filter((f) => f.check === check);
      return !found.length ? 'none' : found.some((f) => f.severity !== 'info') ? 'problem' : 'by hand';
    };
    const got = [said('a', {}), said('b', twin)];
    ok(`${check}: ${name}`, got[0] === want && got[1] === 'problem', got.join(', '));
  };
  const LIMITER = "const seen = new Map();\nexport function allow(key) { const n = (seen.get(key) ?? 0) + 1; seen.set(key, n); return n <= 5; }\nexport function refuse(req) { if (!allow(req.headers.get('x-real-ip'))) return Response.json({}, { status: 429 }); return null; }\n";
  const LOGIN = "import { refuse } from '../../../lib/slow';\nexport async function POST(req) {\n  const no = refuse(req);\n  if (no) return no;\n  const { email, password } = await req.json();\n  return Response.json(await check(email, password));\n}\n";
  guarded('auth-rate-limit', 'a limit in a helper the handler calls', 'by hand', { 'lib/slow.js': LIMITER, 'app/api/login/route.js': LOGIN }, { 'lib/slow.js': 'export function refuse(req) { console.log(req.url); return null; }\n' });
  const AUTH_ROUTER = "import { Router } from 'express';\nconst router = Router();\nrouter.post('/login', async (req, res) => { res.json(await check(req.body.email, req.body.password)); });\nexport default router;\n";
  const mount = (layer) => `import express from 'express';\n${layer && "import rateLimit from 'express-rate-limit';\n"}import authRouter from './routes/auth.js';\nconst app = express();\n${layer && 'const slow = rateLimit({ windowMs: 1000, max: 5 });\n'}app.use('/auth', ${layer}authRouter);\napp.listen(3000);\n`;
  guarded('auth-rate-limit', 'a limiter before the router where another file mounts it', 'none', { 'routes/auth.js': AUTH_ROUTER, 'server.js': mount('slow, ') }, { 'server.js': mount('') });
  guarded('auth-rate-limit', 'a sign-in that takes nothing a script could try', 'none', { 'app/login/actions.js': "'use server';\nexport async function login() {\n  const url = await startOAuth('github');\n  redirect(url);\n}\n" }, { 'app/login/actions.js': "'use server';\nexport async function login(formData) {\n  const ok = await check(formData.get('email'), formData.get('password'));\n  return ok;\n}\n" });

  const MAIL = (guard) => `import { mustRun } from '../../../lib/who';\nexport async function POST(req) {\n${guard}  const { to } = await req.json();\n  await resend.emails.send({ to, subject: 'Hi', text: 'Hi' });\n  return Response.json({});\n}\n`;
  const SECRET = "export function mustRun(req) { if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) throw new Error('no'); }\n";
  guarded('costly-unlimited', 'a program proves itself with a secret first', 'none', { 'lib/who.js': SECRET, 'app/api/digest/route.js': MAIL('  mustRun(req);\n') }, { 'app/api/digest/route.js': MAIL('') });

  const WRITES = (method, first = '') => `import { Router } from 'express';\nimport { requireUser } from '../auth.js';\nconst router = Router();\nrouter.${method}('/email', requireUser, async (req, res) => {\n${first}  await db.user.update({ where: { id: req.user.id }, data: { email: req.body.email } });\n  res.json({});\n});\nexport default router;\n`;
  const COOKIE = "export async function requireUser(req, res, next) { req.user = await sessions.get(req.cookies.sid); if (!req.user) return res.status(401).end(); next(); }\n";
  const BEARER = "export async function requireUser(req, res, next) { req.user = await verify(req.headers.authorization); if (!req.user) return res.status(401).end(); next(); }\n";
  const APP = (layer = '', reads = 'express.urlencoded()') => `import express from 'express';\nimport account from './routes/account.js';\nimport { sameSite } from './origin.js';\nconst app = express();\napp.use(${reads});\napp.use('/account', ${layer}account);\napp.listen(3000);\n`;
  const ORIGIN = "export function sameSite(req, res, next) { if (req.headers.origin !== process.env.APP_URL) return res.status(403).end(); next(); }\n";
  const site = { 'origin.js': ORIGIN, 'auth.js': COOKIE, 'server.js': APP(), 'routes/account.js': WRITES('post') };
  guarded('csrf', 'a route that knows its caller by a header, not a cookie', 'none', { ...site, 'auth.js': BEARER, 'theme.js': "export const theme = (req) => req.cookies.theme;\n" }, { 'auth.js': COOKIE });
  guarded('csrf', 'the Origin is compared before the router where another file mounts it', 'none', { ...site, 'server.js': APP('sameSite, ') }, { 'server.js': APP() });
  guarded('csrf', 'an app that reads JSON bodies alone', 'by hand', { ...site, 'server.js': APP('', 'express.json()') }, { 'server.js': APP() });
  guarded('csrf', 'a method no form can send is left to a person', 'by hand', { ...site, 'routes/account.js': WRITES('put') }, { 'routes/account.js': WRITES('post') });
  guarded('csrf', 'a cookie the code sets SameSite=Lax is left to a person', 'by hand', { ...site, 'login.js': "export const signIn = (res, sid) => res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax' });\n" }, { 'login.js': "export const signIn = (res, sid) => res.cookie('sid', sid, { httpOnly: true, sameSite: 'none', secure: true });\n" });

  const RENAME = (guard) => `'use server';\nimport { getCurrentUser } from '../lib/me';\nexport async function rename(formData) {\n${guard}  await db.team.update({ where: { id: 1 }, data: { name: formData.get('name') } });\n}\n`;
  const ME = "import { getServerSession } from 'next-auth';\nexport async function getCurrentUser() { const session = await getServerSession(); const dbUser = await db.user.findUnique({ where: { id: session?.user?.id } }); return { dbUser }; }\n";
  guarded('unauthenticated-write', 'the caller comes out of a helper and is asked for', 'none', { 'lib/me.js': ME, 'app/actions.js': RENAME('  const { dbUser } = await getCurrentUser();\n  if (!dbUser) return;\n') }, { 'app/actions.js': RENAME('  const { dbUser } = await getCurrentUser();\n  console.log(dbUser);\n') });
  guarded('unauthenticated-write', 'a cookie taken off the answer is no write', 'none', { 'app/api/theme/route.js': "import { cookies } from 'next/headers';\nexport async function DELETE() {\n  const jar = await cookies();\n  jar.delete('theme');\n  return Response.json({});\n}\n" }, { 'app/api/theme/route.js': "import { cookies } from 'next/headers';\nexport async function DELETE(req) {\n  const jar = await cookies();\n  const theme = jar.get('theme');\n  await db.theme.delete({ where: { id: theme.value } });\n  return Response.json({});\n}\n" });

  const NOTE = (guard) => `import { getServerSession } from 'next-auth';\nimport { assertOwner } from '../../../../lib/own';\nexport async function DELETE(req, { params }) {\n  const session = await getServerSession();\n  if (!session) return new Response(null, { status: 401 });\n  const { id } = await params;\n${guard}  await db.note.delete({ where: { id } });\n  return Response.json({});\n}\n`;
  const OWN = "export async function assertOwner(session, noteId) { const note = await db.note.findUnique({ where: { id: noteId } }); if (note.ownerId !== session.user.id) throw new Error('no'); }\n";
  guarded('object-ownership', 'a helper is handed the id and the caller, and refuses', 'by hand', { 'lib/own.js': OWN, 'app/api/notes/[id]/route.js': NOTE('  await assertOwner(session, id);\n') }, { 'app/api/notes/[id]/route.js': NOTE('') });

  const POSTS = (guard) => `import { getServerSession } from 'next-auth';\nexport async function POST(req) {\n  const session = await getServerSession();\n  if (!session) return new Response(null, { status: 401 });\n  const { userId, title } = await req.json();\n${guard}  await db.post.create({ data: { userId, title } });\n  return Response.json({});\n}\n`;
  guarded('client-derived-value', 'an owner held to the caller first', 'none', { 'app/api/posts/route.js': POSTS('  if (session.user.id !== userId) return new Response(null, { status: 403 });\n') }, { 'app/api/posts/route.js': POSTS('') });
  const STATE = (table) => `import { getServerSession } from 'next-auth';\nexport async function POST(req) {\n  const session = await getServerSession();\n  if (!session) return new Response(null, { status: 401 });\n  const { id, status } = await req.json();\n  await db.${table}.update({ where: { id, userId: session.user.id }, data: { status } });\n  return Response.json({});\n}\n`;
  guarded('client-derived-value', 'the state of something nobody pays for is left to a person', 'by hand', { 'app/api/x/route.js': STATE('task') }, { 'app/api/x/route.js': STATE('order') });

  const FIND = (call) => `import express from 'express';\nconst app = express();\napp.use(express.json());\napp.post('/tasks', requireUser, async (req, res) => {\n  const taskId = req.body;\n  await db.task.${call};\n  res.json({});\n});\n`;
  guarded('mass-assignment', 'the body as one value of a where', 'none', { 'server.js': FIND("update({ where: { id: taskId }, data: { done: true } })") }, { 'server.js': FIND('update({ where: { id: 1 }, data: taskId })') });

  const DONE = (call) => `import express from 'express';\nimport Stripe from 'stripe';\nconst app = express();\napp.get('/checkout/success', requireUser, async (req, res) => {\n  const order = await db.order.${call};\n  res.json(order);\n});\n`;
  guarded('flow-order', 'a paid order that is looked up and not marked', 'none', { 'server.js': DONE("findFirst({ where: { id: req.query.id, status: 'paid' } })") }, { 'server.js': DONE("update({ where: { id: req.query.id }, data: { status: 'paid' } })") });

  const OPEN = (routes) => `import express from 'express';\nconst app = express();\n${routes}app.use('/api/orders', requireAuth);\napp.get('/api/orders', async (req, res) => res.json(await db.order.findMany()));\n`;
  guarded('deny-by-default', 'only a health check is before the guard', 'by hand', { 'server.js': OPEN("app.get('/health', (req, res) => res.json({ ok: true }));\n") }, { 'server.js': OPEN("app.get('/api/customers', async (req, res) => res.json(await db.customer.findMany()));\n") });
}

{
  // Each pair the other way round: code with a hole that was not said, and
  // its near twin that is safe, or that only a person can judge.
  const caught = (check, name, files, twin, want = 'none') => {
    const said = (which, extra) => {
      const dir = join(UNIT, `caught-${check}-${name.replace(/\W+/g, '-')}-${which}`);
      for (const [file, text] of Object.entries({ 'package.json': '{"dependencies":{"express":"4","next":"15"}}', ...files, ...extra })) { if (text === null) continue; mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), text); }
      const found = scan(dir, { only: [check] }).findings.filter((f) => f.check === check);
      return !found.length ? 'none' : found.some((f) => f.severity !== 'info') ? 'problem' : 'by hand';
    };
    const got = [said('a', {}), said('b', twin)];
    ok(`${check}: ${name}`, got[0] === 'problem' && got[1] === want, got.join(', '));
  };
  const APP = (lines) => `const express = require('express');\nconst session = require('express-session');\nconst account = require('./controllers/account');\nconst { isSignedIn } = require('./guard');\nconst app = express();\napp.use(express.urlencoded());\napp.use(session({ secret: process.env.S }));\n${lines}app.listen(3000);\n`;
  const GUARD = "exports.isSignedIn = (req, res, next) => { if (!req.session.user) return res.status(401).end(); next(); };\n";
  const UNLINK = "exports.unlink = async (req, res) => { const user = await User.findById(req.session.user.id); user[req.params.provider] = undefined; await user.save(); res.redirect('/'); };\n";
  caught('csrf', 'a GET that changes something, its handler in another file', { 'server.js': APP("app.get('/account/unlink/:provider', isSignedIn, account.unlink);\n"), 'guard.js': GUARD, 'controllers/account.js': UNLINK }, { 'controllers/account.js': "exports.unlink = async (req, res) => { const user = await User.findById(req.session.user.id); res.render('unlink', { user, provider: req.params.provider }); };\n" });
  caught('csrf', 'a GET that changes what the request names, beside one that carries a mailed token', { 'server.js': APP("app.get('/account/unlink/:provider', isSignedIn, account.unlink);\n"), 'guard.js': GUARD, 'controllers/account.js': UNLINK }, { 'server.js': APP("app.get('/account/verify/:token', isSignedIn, account.unlink);\n") }, 'by hand');
  const RUNS = "import { getUser } from './me';\nexport function signedIn(schema, action) {\n  return async (prev, formData) => {\n    const user = await getUser();\n    if (!user) throw new Error('sign in');\n    return action(schema.parse(Object.fromEntries(formData)), formData, user);\n  };\n}\n";
  const ME = "import { cookies } from 'next/headers';\nexport async function getUser() { const sid = (await cookies()).get('session'); return sid ? db.query.users.findFirst({ where: eq(users.sid, sid.value) }) : null; }\n";
  const TEAM = (asks) => `'use server';\nimport { signedIn } from '../lib/run';\nimport { getTeam } from '../lib/team';\nexport const removeMember = signedIn(schema, async (data, _, user) => {\n  const { memberId } = data;\n  const team = await getTeam(user.id);\n${asks}  await db.delete(teamMembers).where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, team.id)));\n  return { ok: true };\n});\n`;
  const team = { 'lib/run.js': RUNS, 'lib/me.js': ME, 'lib/team.js': 'export const getTeam = (id) => db.query.teams.findFirst({ where: eq(teams.userId, id) });\n', 'app/page.jsx': "export default function Page({ user }) { return user.role === 'owner' ? <Invite /> : null; }\n" };
  caught('object-ownership', 'any member removes any other, and the role is only looked at on the page', { ...team, 'app/actions.js': TEAM('') }, { 'app/actions.js': TEAM("  if (team.role !== 'owner') return { error: 'owners only' };\n") }, 'by hand');
  caught('object-ownership', 'the role is only written to the log', { ...team, 'app/actions.js': TEAM("  console.log(team.role === 'owner');\n") }, { 'app/actions.js': TEAM("  if (team.role !== 'owner') return { error: 'owners only' };\n") }, 'by hand');
  const INVITE = (role) => `'use server';\nimport { signedIn } from '../lib/run';\nimport { getTeam } from '../lib/team';\nexport const invite = signedIn(schema, async (data, _, user) => {\n  const { email, role } = data;\n  const team = await getTeam(user.id);\n  await db.insert(invitations).values({ teamId: team.id, email, role${role} });\n  return { ok: true };\n});\n`;
  caught('object-ownership', 'any member invites with the role they choose', { ...team, 'app/actions.js': INVITE('') }, { 'app/actions.js': INVITE(": 'member'") });

  const ROOMS = "import type { Express, Request, Response, NextFunction } from 'express';\nimport { checkAuth } from './auth';\nimport { readRoom } from './rooms';\nfunction isMember(req: Request, res: Response, next: NextFunction) {\n  if (!memberOf(req.user_id, Number(req.params.channel_id))) return res.status(401).end();\n  next();\n}\nexport function bind(app: Express) {\n  app.use(checkAuth);\n  app.get('/channels/:channel_id/:room_id/messages', isMember, readRoom);\n}\n";
  const READ = (sql, args) => `import type { Request, Response } from 'express';\nexport function readRoom(req: Request, res: Response) {\n  const rows = db.prepare('select content from messages where room_id = ?${sql}').all(${args});\n  res.json(rows);\n}\n`;
  caught('object-ownership', 'the guard is shown the channel, and the handler reads by a room nothing ties to it', { 'api.ts': ROOMS, 'rooms.ts': READ('', 'Number(req.params.room_id)') }, { 'rooms.ts': READ(' and channel_id = ?', 'Number(req.params.room_id), Number(req.params.channel_id)') });

  caught('object-ownership', 'the channel that the guard was shown is only written to the log', { 'api.ts': ROOMS, 'rooms.ts': READ('', 'Number(req.params.room_id)').replace('  const rows', '  console.log(req.params.channel_id);\n  const rows') }, { 'rooms.ts': READ(' and channel_id = ?', 'Number(req.params.room_id), Number(req.params.channel_id)') });
  const INVOICE = "exports.show = async (req, res) => { const invoice = await db.invoice.findUnique({ where: { id: req.params.id } }); if (!own(invoice, req.session.user)) return res.status(404).end(); res.json(invoice); };\n";
  caught('object-ownership', 'a record by its id alone, beside a handler in another file that asks whose it is after the read', { 'server.js': APP("app.get('/invoices/:id', isSignedIn, async (req, res) => { res.json(await db.invoice.findUnique({ where: { id: req.params.id } })); });\n"), 'guard.js': GUARD, 'controllers/account.js': INVOICE }, { 'server.js': APP("app.get('/invoices/:id', isSignedIn, account.show);\n") });
  const HOSPITAL = (guard) => `import { Router } from 'express';\nimport { PrismaClient } from '@prisma/client';\nimport { checkToken } from '../token';\nconst prisma = new PrismaClient();\nconst router = Router();\nrouter.post('/', ${guard}async (req, res) => {\n  const { name, address } = req.body;\n  res.json(await prisma.hospital.create({ data: { name, address } }));\n});\nexport default router;\n`;
  const TOKEN = "import jwt from 'jsonwebtoken';\nexport function checkToken(req, res, next) { try { req.who = jwt.verify(req.headers.authorization, process.env.JWT_KEY); next(); } catch { res.status(401).end(); } }\n";
  const MOUNT = (layer) => `import express from 'express';\nimport hospitals from './routes/hospitals';\nimport { checkToken } from './token';\nconst app = express();\napp.use(express.json());\napp.use('/hospitals', ${layer}hospitals);\napp.listen(3000);\n`;
  caught('unauthenticated-write', 'a POST that adds a row and asks nobody, in an app that signs people in', { 'token.ts': TOKEN, 'index.ts': MOUNT(''), 'routes/hospitals.ts': HOSPITAL('') }, { 'index.ts': MOUNT('checkToken, ') });
  caught('unauthenticated-write', 'the same POST, beside one in an app that has no accounts at all', { 'token.ts': TOKEN, 'index.ts': MOUNT(''), 'routes/hospitals.ts': HOSPITAL('') }, { 'token.ts': 'export function checkToken(req, res, next) { next(); }\n' }, 'by hand');
  const NEXT_POST = (guard) => `import { addSupplier } from '../../../lib/suppliers';\nimport { auth } from '../../../auth';\nexport async function POST(request) {\n${guard}  const body = await request.json();\n  return Response.json(await addSupplier(body.name));\n}\n`;
  const next = { 'auth.js': "import NextAuth from 'next-auth';\nexport const { auth } = NextAuth({});\n", 'lib/suppliers.js': 'export const addSupplier = (name) => prisma.supplier.create({ data: { name } });\n' };
  caught('unauthenticated-write', 'a Next.js POST that writes in a function it calls and asks nobody', { ...next, 'app/api/suppliers/route.js': NEXT_POST('') }, { 'app/api/suppliers/route.js': NEXT_POST('  if (!(await auth())) return new Response(null, { status: 401 });\n') });
  const ACTION = (body) => `'use server';\nimport { auth } from '../auth';\nexport async function addSupplier(formData) {\n${body}}\n`;
  const ADD = "  await prisma.supplier.create({ data: { name: formData.get('name') } });\n";
  caught('unauthenticated-write', 'a server action that writes and asks nobody', { ...next, 'app/actions.js': ACTION(ADD) }, { 'app/actions.js': ACTION(`  const session = await auth();\n  if (!session) return;\n${ADD}`) });

  const UPLOAD = (guard, storage = "multer.diskStorage({ destination: 'uploads/' })") => `import express from 'express';\nimport multer from 'multer';\nimport { checkToken } from '../token';\nconst router = express.Router();\nconst upload = multer({ storage: ${storage} });\nrouter.post('/', ${guard}upload.single('image'), (req, res) => { res.send(req.file.path); });\nexport default router;\n`;
  caught('unauthenticated-write', 'an upload that is kept on the disk for whoever sends it', { 'token.ts': TOKEN, 'index.ts': MOUNT(''), 'routes/hospitals.ts': UPLOAD('') }, { 'routes/hospitals.ts': UPLOAD('checkToken, ') });
  caught('unauthenticated-write', 'an upload kept on the disk, beside one held in memory for the handler', { 'token.ts': TOKEN, 'index.ts': MOUNT(''), 'routes/hospitals.ts': UPLOAD('') }, { 'routes/hospitals.ts': UPLOAD('', 'multer.memoryStorage()') });
  const CALLED = (guard, storage = "multer.diskStorage({ destination: 'uploads/' })") => `import express from 'express';\nimport multer from 'multer';\nimport { checkToken } from '../token';\nconst router = express.Router();\nconst upload = multer({ storage: ${storage} }).array('file');\nrouter.post('/', ${guard}(req, res) => { upload(req, res, (err) => { if (err) return res.status(500).json(err); res.json(req.files); }); });\nexport default router;\n`;
  caught('unauthenticated-write', 'an upload the handler itself calls, kept on the disk, beside one held in memory', { 'token.ts': TOKEN, 'index.ts': MOUNT(''), 'routes/hospitals.ts': CALLED('') }, { 'routes/hospitals.ts': CALLED('', 'multer.memoryStorage()') });
  caught('unauthenticated-write', 'an upload the handler itself calls, beside one behind a check', { 'token.ts': TOKEN, 'index.ts': MOUNT(''), 'routes/hospitals.ts': CALLED('') }, { 'routes/hospitals.ts': CALLED('checkToken, ') });
  const PAYEE = (value) => `import express from 'express';\nimport jwt from 'jsonwebtoken';\nconst app = express();\nconst payees = new Map();\napp.get('/payee/:name', (req, res) => res.json(payees.get(req.params.name)));\napp.post('/payee', async (req, res) => {\n  const { name, wallet } = req.body;\n  ${value}\n  res.json({});\n});\n`;
  caught('unauthenticated-write', 'a row for whoever sends it, beside one of that name in memory, which a person has to judge', { 'server.js': PAYEE('await prisma.payee.create({ data: { name, wallet } });') }, { 'server.js': PAYEE('payees.set(name, { name, wallet });') }, 'by hand');
  caught('unauthenticated-write', 'a row for whoever sends it, beside a cache of what the server worked out', { 'server.js': PAYEE('await prisma.payee.create({ data: { name, wallet } });') }, { 'server.js': PAYEE('payees.set(name, { at: Date.now() });') });
  const EDGE = (asks) => `import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';\nconst supabase = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));\nconst DATA_KEY = Deno.env.get('DATA_KEY');\nDeno.serve(async (req) => {\n${asks}  const rows = await (await fetch('https://data.example/v1', { headers: { 'x-api-key': DATA_KEY } })).json();\n  await supabase.from('standings').upsert(rows);\n  return new Response('ok');\n});\n`;
  const edge = { 'supabase/config.toml': '[functions.fill-standings]\nverify_jwt = false\n', 'supabase/functions/fill-standings/index.ts': EDGE('') };
  caught('unauthenticated-write', 'an edge function that takes no token, spends a paid key and writes with the service role', edge, { 'supabase/functions/fill-standings/index.ts': EDGE("  if (req.headers.get('x-cron-secret') !== Deno.env.get('CRON_SECRET')) return new Response(null, { status: 401 });\n") });
  caught('unauthenticated-write', 'the same edge function where Supabase checks the token', edge, { 'supabase/config.toml': '[functions.fill-standings]\nverify_jwt = true\n' });

  const DAY = (asks) => `'use server';\nimport { getUser } from '../lib/me';\nexport async function addDay(planId, label) {\n  const user = await getUser();\n  if (!user) return;\n${asks}  await db.insert(days).values({ programId: planId, label });\n}\nexport async function renameDay(dayId, label) {\n  const user = await getUser();\n  if (!user) return;\n  const [day] = await db.select({ userId: plans.userId }).from(days).innerJoin(plans, eq(days.programId, plans.id)).where(eq(days.id, dayId));\n  if (day.userId !== user.id) return;\n  await db.update(days).set({ label }).where(eq(days.id, dayId));\n}\n`;
  caught('object-ownership', 'a row put under a parent that is only checked in the action beside it', { 'lib/me.js': ME, 'app/actions.js': DAY('') }, { 'app/actions.js': DAY("  const [plan] = await db.select().from(plans).where(and(eq(plans.id, planId), eq(plans.userId, user.id)));\n  if (!plan) return;\n") });
  const BILLING = (asks, plan = "  if (team.role !== 'owner') return;\n") => `'use server';\nimport { getUser } from '../lib/me';\nimport { getTeam } from '../lib/team';\nexport async function changePlan(form) {\n  const user = await getUser();\n  if (!user) return;\n  const team = await getTeam(user.id);\n${plan}  await stripe.checkout.sessions.create({ customer: team.customerId });\n}\nexport async function openPortal() {\n  const user = await getUser();\n  if (!user) return;\n  const team = await getTeam(user.id);\n${asks}  await stripe.billingPortal.sessions.create({ customer: team.customerId });\n}\n`;
  const bills = { 'lib/me.js': ME, 'lib/team.js': team['lib/team.js'], 'app/page.jsx': team['app/page.jsx'], 'app/actions.js': BILLING('') };
  caught('object-ownership', 'any member opens the billing page, and only the action that changes the plan asks for the owner', bills, { 'app/actions.js': BILLING("  if (team.role !== 'owner') return;\n") }, 'by hand');
  caught('object-ownership', 'the same page where no action treats the owner as more than a member', bills, { 'app/actions.js': BILLING('', '') });

  const PLAIN = 'await prisma.payee.create({ data: { name, wallet } });';
  caught('unauthenticated-write', 'a row for whoever sends it, beside the start of a sign-in from a terminal', { 'server.js': PAYEE(PLAIN) }, { 'server.js': PAYEE('await db.insert(cliAuthRequests).values({ name });') }, 'by hand');
  caught('unauthenticated-write', 'a row for whoever sends it, beside a call to an API that asks for itself', { 'server.js': PAYEE(PLAIN) }, { 'server.js': PAYEE('await apiClient.delete(`payees/${name}`);') });
  caught('unauthenticated-write', 'a row for whoever sends it, beside one that a mailed token opens', { 'server.js': PAYEE(PLAIN) }, { 'server.js': PAYEE('const { poll_token } = req.body;\n  await prisma.payee.delete({ where: { hash: hashOf(poll_token) } });').replace('{ name, wallet } = req.body', '{ poll_token: name, wallet } = req.body') }, 'by hand');

  const SLOW = "export const slow = () => Response.json({}, { status: 429 });\nconst counts = new Map();\nexport const tooMany = (ip) => { const n = (counts.get(ip) ?? 0) + 1; counts.set(ip, n); return n > 5; };\n";
  const LOGIN = (first, last) => `import { slow, tooMany } from '../../../lib/slow';\nexport async function POST(req) {\n  const { email, password } = await req.json();\n${first}  const user = await signIn(email, password);\n${last}  return Response.json(user);\n}\n`;
  caught('auth-rate-limit', 'a sign-in that nothing counts, beside one that counts after the password was tried', { 'lib/slow.js': SLOW, 'app/api/login/route.js': LOGIN('', '') }, { 'app/api/login/route.js': LOGIN('', "  if (tooMany(req.ip)) return slow();\n") }, 'by hand');
  caught('auth-rate-limit', 'a sign-in that nothing counts, beside one that counts before the password is tried', { 'lib/slow.js': SLOW, 'app/api/login/route.js': LOGIN('', '') }, { 'app/api/login/route.js': LOGIN("  if (tooMany(req.ip)) return slow();\n", '') }, 'by hand');

  const EMAIL = "import { Router } from 'express';\nimport { requireUser } from '../auth.js';\nconst router = Router();\nrouter.post('/email', requireUser, async (req, res) => {\n  await db.user.update({ where: { id: req.user.id }, data: { email: req.body.email } });\n  res.json({});\n});\nexport default router;\n";
  const site = { 'auth.js': "export async function requireUser(req, res, next) { req.user = await sessions.get(req.cookies.sid); if (!req.user) return res.status(401).end(); next(); }\n", 'routes/account.js': EMAIL };
  const LAX = (name) => `export const put = (res, value) => res.cookie('${name}', value, { sameSite: 'lax' });\n`;
  caught('csrf', 'the cookie that is SameSite=Lax is not the session\'s', { ...site, 'theme.js': LAX('theme') }, { 'theme.js': LAX('session') }, 'by hand');
  caught('csrf', 'a session cookie whose settings a function gives back, and a test that sets one without', { ...site, 'theme.js': LAX('theme') }, { 'theme.js': "export const sessionCookie = (value) => ({ name: 'session', value, sameSite: 'lax' });\nexport const put = async (value) => (await cookies()).set(sessionCookie(value));\n", 'theme.test.js': "cookies().set({ name: 'session', value: 'junk' });\n" }, 'by hand');
  caught('csrf', 'the route takes its caller from the Authorization header, as express-jwt does', site, { 'routes/account.js': EMAIL.replace("'../auth.js';", "'../auth.js';\nimport { expressjwt } from 'express-jwt';").replace("'/email', requireUser", "'/email', expressjwt({ secret: process.env.KEY, algorithms: ['HS256'] }), requireUser") });
  caught('csrf', 'a route that renews the session and does nothing more', site, { 'routes/account.js': EMAIL.replace("'/email'", "'/refresh'") }, 'by hand');
  caught('csrf', 'a cookie whose part in signing in could not be told', { ...site, 'theme.js': LAX('theme') }, { 'theme.js': LAX('app') }, 'by hand');
}

// What a check says of a small project: 'problem', 'by hand' or 'nothing',
// for each case beside its near twin, which must still be a problem.
const said = (check, files, only = () => true) => {
  const dir = join(UNIT, 'said');
  rmSync(dir, { recursive: true, force: true });
  for (const [path, text] of Object.entries({ 'package.json': '{"name":"unit-said"}', ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const of = scan(dir, { only: [check] }).findings.filter((f) => f.check === check && only(f));
  return of.some((f) => f.severity !== 'info') ? 'problem' : of.some((f) => f.kerckhoffs?.byHand) ? 'by hand' : of.length ? 'info' : 'nothing';
};
const says = (check, name, files, want, only) => { const got = said(check, files, only); ok(`${check}: ${name}`, got === want, `said ${got}`); };

// Stages of a Dockerfile.
{
  const env = { '.env': 'API_SECRET=k3Jx9QpL2vTz\n', 'server.js': '' };
  const build = 'FROM node:22 AS build\nWORKDIR /app\nCOPY . .\nRUN npm run build\nFROM nginx\n';
  const C = 'dockerfile-copies-env';
  says(C, 'an env file that stays in the build stage is not in the image', { ...env, Dockerfile: `${build}COPY --from=build /app/dist /usr/share/nginx/html\n` }, 'nothing');
  says(C, 'one the last stage takes along with the whole directory is', { ...env, Dockerfile: `${build}COPY --from=build /app /srv\n` }, 'problem');
  says(C, 'one a stage in between hands on is', { ...env, Dockerfile: 'FROM node:22 AS a\nWORKDIR /app\nCOPY . .\nFROM node:22 AS b\nCOPY --from=a /app /two\nFROM nginx\nCOPY --from=b /two /srv\n' }, 'problem');
  says(C, 'a last stage built on the one that copies holds it', { ...env, Dockerfile: 'FROM node:22 AS build\nCOPY . .\nFROM build\nCMD ["node"]\n' }, 'problem');
  says(C, 'the standalone output of Next.js carries .env', { ...env, Dockerfile: `${build}COPY --from=build /app/.next/standalone ./\n` }, 'problem');
  says(C, 'and not an env file Next.js does not read', { '.env.docker': 'API_SECRET=k3Jx9QpL2vTz\n', Dockerfile: `${build}COPY --from=build /app/.next/standalone ./\n` }, 'nothing');
  says(C, 'the stage a compose file names is shipped', { ...env, Dockerfile: `${build}COPY --from=build /app/dist /srv\n`, 'compose.yaml': 'services:\n  a:\n    build:\n      context: .\n      target: build\n' }, 'problem');
  says(C, 'a stage nothing takes from is left to a person', { ...env, Dockerfile: 'FROM node:22 AS tools\nCOPY . .\nFROM nginx\n' }, 'by hand');
  says(C, 'the last stage copies an env file whose name a variable ends', { ...env, Dockerfile: `FROM node:22 AS build\nWORKDIR /app\nCOPY . .\nFROM node:22\nARG APP_ENV\nCOPY --from=build /app/dist /srv\nCOPY .env.$APP_ENV .env\n` }, 'problem');
  says(C, 'the same with braces', { 'server.js': '', Dockerfile: 'FROM node:22\nCOPY .env.${APP_ENV} ./.env\n' }, 'problem');
  says(C, 'a variable names the whole file, which becomes .env', { 'server.js': '', Dockerfile: 'FROM node:22\nCOPY $CONFIG .env\n' }, 'by hand');
  says(C, 'the name is filled in as an example', { 'server.js': '', Dockerfile: 'FROM node:22\nARG KIND=example\nCOPY .env.$KIND .env\n' }, 'by hand');
  says(C, 'the same copy in a stage that is not shipped', { 'server.js': '', Dockerfile: 'FROM node:22 AS build\nWORKDIR /app\nCOPY .env.$APP_ENV .env\nFROM nginx\nCOPY --from=build /app/dist /srv\n' }, 'nothing');
  says(C, 'a variable in another name is no env file', { 'server.js': '', Dockerfile: 'FROM node:22\nCOPY conf.$APP_ENV.json conf.json\n' }, 'nothing');
  const A = 'secret-build-arg';
  const arg = 'FROM node:22 AS build\nARG NPM_TOKEN\nRUN npm ci\nFROM node:22\nCOPY --from=build /app/dist /app\n';
  says(A, 'an argument of a stage that is not shipped is not in the image', { Dockerfile: arg }, 'nothing');
  says(A, 'the same argument passed by a workflow is kept by the build', { Dockerfile: arg, '.github/workflows/image.yml': 'jobs:\n  a:\n    steps:\n      - uses: docker/build-push-action@v6\n        with:\n          build-args: |\n            NPM_TOKEN=${{ secrets.NPM_TOKEN }}\n' }, 'problem');
  says(A, 'an argument of the shipped stage is in its history', { Dockerfile: 'FROM node:22 AS build\nFROM node:22\nARG NPM_TOKEN\n' }, 'problem');
  says(A, "PostHog's project key is public", { Dockerfile: 'FROM node:22\nARG POSTHOG_API_KEY\n' }, 'by hand');
  says(A, 'and its personal key is not', { Dockerfile: 'FROM node:22\nARG POSTHOG_PERSONAL_API_KEY\n' }, 'problem');
}

// secret-fallback: what the name and the code around it say.
{
  const C = 'secret-fallback';
  const of = (line, more = {}) => ({ 'src/config.js': `${line}\n`, ...more });
  const jwt = "export const secret = process.env.JWT_SECRET || 'made-in-dev';";
  says(C, 'JWT_EXPIRES_IN with a length of time is no secret', of("export const x = process.env.JWT_EXPIRES_IN || '7d';"), 'nothing');
  for (const [name, value] of [['JWT_EXPIRES_IN', 'made-in-dev'], ['API_KEY_PREFIX', 'db_id_'], ['PASSWORD_RESET_TTL_MINUTES', '45']]) says(C, `${name} is about a secret, which only its name says`, of(`export const x = process.env.${name} || '${value}';`), 'by hand');
  for (const [name, value] of [['JWT_SECRET_ID', 'k3Jx9QpL2vTz'], ['JWT_SECRET_ID', '7'], ['API_KEY_PREFIX', 'k3Jx9QpL2vTz'], ['JWT_ISSUER', 'k3Jx9QpL2vTz'], ['SECRET_IN', 'made-in-dev'], ['JWT_ALG', 'k3Jx9QpL2vTz']]) says(C, `${name} with a value that its name does not fit`, of(`export const x = process.env.${name} || '${value}';`), 'by hand');
  for (const [name, value] of [['JWT_ISSUER', 'https://shop.example'], ['JWT_ALG', 'HS256'], ['JWT_EXPIRES_IN', '3600']]) says(C, `${name} with one that it fits`, of(`export const x = process.env.${name} || '${value}';`), 'by hand');
  says(C, 'a length of time under the name of a secret', of("export const x = process.env.JWT_REFRESH || '30 days';"), 'by hand');
  says(C, 'a secret of digits is one', of("export const x = process.env.JWT_SECRET || '123456';"), 'problem');
  says(C, 'a check above it that stops production', of(`if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('unset');\n${jwt}`), 'nothing');
  says(C, 'a check that only warns stops nothing', of(`if (!process.env.JWT_SECRET) console.warn('unset');\n${jwt}`), 'problem');
  says(C, 'a check that another setting can turn off', of(`if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET && !process.env.POOL_ID) process.exit(1);\n${jwt}`), 'problem');
  says(C, 'a check for development alone', of(`if (process.env.NODE_ENV === 'development' && !process.env.JWT_SECRET) throw new Error('unset');\n${jwt}`), 'problem');
  says(C, 'a function that leaves with the real one in production', of("export function secret() {\n  if (process.env.NODE_ENV === 'production') {\n    const s = process.env.JWT_SECRET?.trim();\n    if (!s || s.length < 32) { throw new Error('unset'); }\n    return s;\n  }\n  return process.env.JWT_SECRET || 'made-in-dev';\n}"), 'nothing');
  says(C, 'a list of settings compared with the literal before it exits', of(`${jwt}\nif (config.env === 'production') {\n  const missing = [];\n  for (const v of all) { if (!v || v === 'made-in-dev') { missing.push(v); } }\n  if (missing.length) { process.exit(1); }\n}`), 'nothing');
  const check = "import { secret } from './config.js';\nexport function assertSecret() {\n  if (process.env.NODE_ENV === 'production' && secret === 'made-in-dev') { throw new Error('default'); }\n}\n";
  says(C, 'a check in another file that is always called', of(jwt, { 'src/check.js': check, 'src/index.js': "import { assertSecret } from './check.js';\nassertSecret();\n" }), 'by hand');
  says(C, 'a check that an option can skip', of(jwt, { 'src/check.js': check, 'src/index.js': "import { assertSecret } from './check.js';\nif (!options.skip) { assertSecret(); }\n" }), 'problem');
  says(C, 'a check nobody calls', of(jwt, { 'src/check.js': check }), 'problem');
  const schema = (more) => ({ 'src/env.js': `import { z } from 'zod';\nexport const env = z.object({ JWT_SECRET: z.string().min(32)${more}, PORT: z.string() }).parse(process.env);\n` });
  says(C, 'a schema that requires it', of(jwt, schema('')), 'by hand');
  says(C, 'a schema that has it optional', of(jwt, schema('.optional()')), 'problem');
  says(C, 'the one place that verifies refuses to without it', of(jwt, { 'src/auth.js': "export const auth = async (c, next) => {\n  const secret = process.env.JWT_SECRET;\n  if (!secret) { return c.json({ error: 'x' }, 500); }\n  await verify(c, secret);\n};\n" }), 'by hand');
  says(C, 'the settings of a test runner', { 'playwright.config.ts': "export default { env: { ENCRYPTION_KEY: process.env.ENCRYPTION_KEY ?? 'only-for-tests' } };\n" }, 'by hand');
  says(C, "words where another company's key goes", of("export const key = process.env.DEEPGRAM_API_KEY ?? 'your-deepgram-key-here';"), 'by hand');
  says(C, "words where the app's own key goes", of("export const key = process.env.ADMIN_API_KEY ?? 'change-me-here';"), 'problem');
  says(C, 'a value the browser gets anyway', of("export const key = import.meta.env.VITE_API_KEY || 'dev-key-change-me';"), 'by hand');
  says(C, 'the login of a test account', of("export const p = process.env.SHOP_TEST_PASSWORD || 'Shop2026!';"), 'by hand');
  const seed = "export const seed = () => add(process.env.SEED_ADMIN_PASSWORD || 'Welcome2026');\n";
  says(C, 'a seed somebody runs', { 'db/seed.js': seed }, 'by hand');
  says(C, 'a script another file of the same name is imported beside', { 'scripts/seed/common.js': seed, 'src/common.js': '', 'src/server.js': "import './common.js';\n" }, 'by hand');
  const pg = (value) => ({ 'src/db.js': "export const p = process.env.POSTGRES_PASSWORD || 'postgres';\n", 'compose.yaml': `services:\n  db:\n    image: postgres:17\n    environment:\n      POSTGRES_PASSWORD: ${value}\n` });
  says(C, 'a database that does not start without the variable', pg('${POSTGRES_PASSWORD}'), 'by hand');
  says(C, 'a database with the same default', pg('${POSTGRES_PASSWORD:-postgres}'), 'problem');
  says(C, 'a seed the server runs when it starts', { 'db/seed.js': seed, 'src/server.js': "import { seed } from '../db/seed.js';\nseed();\n" }, 'problem');
}

// Keys that were thought up. Every value is put together here, so no file
// holds one in a live format.
{
  const R = 'secret-in-repo';
  const words = ['sk', 'live', 'website', 'secret', '4173'].join('_');
  const drawn = ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_');
  const url = (password, host) => `postgres${'://'}shop:${password}@${host}:5432/shop`;
  says(R, 'words with a live prefix are no key', { 'src/pay.js': `export const k = '${words}';\n` }, 'by hand');
  says(R, 'a drawn one is', { 'src/pay.js': `export const k = '${drawn}';\n` }, 'problem');
  says(R, 'words in an example file, under the name of a key', { '.env.example': `STRIPE_SECRET_KEY=${['sk', 'test', 'your', 'stripe', 'key'].join('_')}\n` }, 'by hand');
  says(R, 'a database on a private name in a test', { 'test/url.test.js': `split('${url('4c1f9a-7b', 'db.internal')}');\n` }, 'by hand');
  says(R, 'the same address in code', { 'src/db.js': `connect('${url('4c1f9a-7b', 'db.internal')}');\n` }, 'problem');
  says(R, 'a password of words for a public host, in a test', { 'test/url.test.js': `split('${url('orchard', 'db.shop.com')}');\n` }, 'by hand');
  says(R, 'a drawn password for a public host, in a test', { 'test/url.test.js': `split('${url('q7Rt2LmZx9Kd', 'db.shop.com')}');\n` }, 'problem');
  const pem = `-----BEGIN ${'RSA '}PRIVATE KEY-----\n${'MIICXQIBAAKBgQ'.repeat(4)}\n-----END ${'RSA '}PRIVATE KEY-----`;
  says(R, 'a private key in a test', { 'test/sign.test.js': `const key = \`${pem}\`;\n` }, 'by hand');
  says(R, 'a private key in code', { 'src/sign.js': `const key = \`${pem}\`;\n` }, 'problem');
  const L = 'live-key-in-tests';
  says(L, 'words with underscores between them', { 'test/pay.test.js': `const k = '${words}';\n` }, 'by hand');
  says(L, 'words written as one still set scanners off', { 'test/pay.test.js': `const k = '${['sk', 'live', 'thisisnotakeybutlookslikeone'].join('_')}';\n` }, 'problem');
  says(L, 'a drawn one', { 'test/pay.test.js': `const k = '${drawn}';\n` }, 'problem');
}

// secret-in-log: what is written, and who reads it.
{
  const C = 'secret-in-log';
  const at = (text, file = 'src/a.js') => ({ [file]: `${text}\n` });
  says(C, 'the id of a session no sign-in is near', at("log.info({ sessionId, km }, 'recounted');"), 'by hand');
  says(C, 'the id of the session a cookie carries', at("const sessionId = req.cookies.sid;\nlog.info({ sessionId }, 'in');"), 'problem');
  says(C, "a record's id in a file that reads a cookie for something else", at("const lang = req.cookies.lang;\nfor (const sessionId of old) log.info({ sessionId });"), 'by hand');
  says(C, 'a certain one behind an unsure one', at("log.info(sessionId, password);"), 'problem');
  says(C, 'how many passed', at('console.log(`pass ${c.pass} fail ${c.fail}`);'), 'by hand');
  says(C, 'a password called pass', at('console.log(`login ${c.user} ${c.pass}`);'), 'problem');
  says(C, 'one header picked by name', at("log.warn({ agent: request.headers?.['user-agent'] });"), 'nothing');
  says(C, 'the header that signs in, picked the same way', at("log.warn({ a: request.headers?.['authorization'] });"), 'problem');
  says(C, 'only in development', at("if (env.ENVIRONMENT === 'development') { console.log(`code ${options.otp}`); }"), 'by hand');
  says(C, 'after production has left', at("function send() {\n  if (process.env.NODE_ENV === 'production') { return post(otp); }\n  console.log(otp);\n}"), 'nothing');
  says(C, 'only in production', at("if (env.ENVIRONMENT === 'production') { console.log(`code ${options.otp}`); }"), 'problem');
  says(C, 'in development or with a switch', at("if (env.ENVIRONMENT === 'development' || verbose) { console.log(options.otp); }"), 'problem');
  says(C, 'whether there is one', at("console.log(!token, token === undefined, typeof token);"), 'nothing');
  says(C, 'a command somebody runs', at('console.log(pair.privateKey);', 'scripts/keys.js'), 'by hand');
  says(C, 'the same line in the server', at('console.log(pair.privateKey);'), 'problem');
  says(C, "the visitor's own console", at("'use client';\nexport const F = () => { console.log(token); return <p/>; };", 'src/F.jsx'), 'by hand');
  says(C, 'a page the server renders', at("export default async function P() { console.log(token); return <p/>; }", 'src/P.jsx'), 'problem');
  says(C, 'a token that was just refused', at("if (!validateToken(token)) { console.error(`bad ${token}`); }"), 'by hand');
  says(C, 'a token that was just accepted', at("if (validateToken(token)) { console.error(`good ${token}`); }"), 'problem');
  says(C, 'what a function given it returns', at('console.log(JSON.stringify(await seed(pool, { password })));'), 'by hand');
  says(C, 'the value written out', at('console.log(JSON.stringify({ password }));'), 'problem');
}

// secret-in-url and pii-in-url: what becomes part of an address.
{
  const C = 'secret-in-url';
  const at = (text, file = 'src/a.js') => ({ [file]: `${text}\n` });
  const form = 'new URLSearchParams({ client_id: id, client_secret: clientSecret })';
  says(C, 'a form given to a post as its data', at(`await CapacitorHttp.post({ url: 'https://idp.example/token', data: ${form}.toString() });`), 'nothing');
  says(C, 'a form given to a post as its second argument', at(`await axios.post('https://idp.example/token', ${form});`), 'nothing');
  says(C, 'a form written to a request', at(`const body = ${form}.toString();\nconst req = https.request({ headers: { 'Content-Length': Buffer.byteLength(body) } });\nreq.write(body);`), 'nothing');
  says(C, 'a form sent as body, by its short form', at(`const body = ${form};\nif (ip) body.set('remoteip', ip);\nawait fetch(verify, { method: 'POST', body, signal });`), 'nothing');
  says(C, 'the same, also joined to an address', at(`const body = ${form};\nawait fetch(verify, { method: 'POST', body });\nawait fetch(\`\${verify}?\${body}\`);`), 'problem');
  says(C, 'a form called body handed to a function', at(`const body = ${form};\nawait send(verify, body, signal);`), 'problem');
  says(C, 'the same form behind a ?', at(`await fetch(\`https://idp.example/token?\${${form}}\`);`), 'problem');
  says(C, 'the form of an OAuth token request, handed on', at("await postToken(new URLSearchParams({ client_secret: clientSecret, grant_type: 'authorization_code' }));"), 'by hand');
  says(C, 'a form handed on that names no grant', at(`await postToken(${form});`), 'problem');
  says(C, 'the address an authenticator app reads', at('const u = `otpauth://totp/Shop?secret=${secret}`;'), 'by hand');
  says(C, 'a link that opens an app', at('location.href = `shop://callback?token=${accessToken}`;'), 'by hand');
  says(C, 'the same link to a site', at('location.href = `https://shop.example/callback?token=${accessToken}`;'), 'problem');
  says(C, 'a link of a flow that emails a token', at('const u = `${site}/reset-password?token=${token}`;'), 'by hand');
  says(C, 'the same, said by the function', at("function unsubscribeUrl(token) { const u = new URL('/x', base); u.searchParams.set('token', token); return u; }"), 'by hand');
  says(C, 'the same, said by the address it is set on', at("function send(token) { const u = new URL('/alerts/verify', base); u.searchParams.set('token', token); return mail(u); }"), 'by hand');
  says(C, 'a token set on any other address', at("function send(token) { const u = new URL('/auth/callback', base); u.searchParams.set('token', token); return go(u); }"), 'problem');
  says(C, 'a key to an API on such a path', at('const u = `${site}/verify?api_key=${apiKey}`;\nconst r = fetch(base, { headers: { "x-api-key": apiKey } });'), 'problem');
  says(C, 'the same, where no header was seen to do', at('const u = `${site}/verify?api_key=${apiKey}`;'), 'by hand');
  says(C, "a record's id called session", at('fetch(`/api/chats?sessionId=${sessionId}`);'), 'by hand');
  says(C, "the visitor's own session", at('const sessionId = req.cookies.sid;\nfetch(`/api/me?sessionId=${sessionId}`);'), 'problem');
  says(C, 'the session a sign-in just made', at('const session = await signIn(email, password);\nres.redirect(`/home?session_id=${session.sessionId}`);'), 'problem');
  says(C, 'a server in a folder for development', at('done.searchParams.set("token", tokens.accessToken);', 'web/dev/preview/api.js'), 'by hand');
  says(C, 'the same in the app', at('done.searchParams.set("token", tokens.accessToken);', 'web/devices/api.js'), 'problem');
  says(C, 'a key that says it is fake', at("const API_KEY = 'fake-api-key';\nfetch(`${emulator}/v1?key=${API_KEY}`);"), 'by hand');
  const P = 'pii-in-url';
  says(P, 'the type of a parameter called params', at('export async function add(params: { email: string; name: string }) { return params; }', 'src/a.ts'), 'nothing');
  says(P, 'params of a call that is not HTTP', at("api.proxy({ action: 'find', params: { type: 'customer', email } });"), 'by hand');
  says(P, 'params of a get', at("axios.get('/api/me', { params: { email: user.email } });"), 'problem');
  says(P, 'params of a get with a type argument', at("api.get<Me>('/api/me', { ...more, params: { email: user.email } });", 'src/a.ts'), 'problem');
  says(P, 'after production has left', at("app.get('/dev', (req, reply) => {\n  if (process.env.NODE_ENV === 'production') return reply.code(404).send();\n  return reply.redirect(`${base}/?email=${user.email}`);\n});"), 'nothing');
  says(P, 'the same with no such line', at("app.get('/dev', (req, reply) => {\n  return reply.redirect(`${base}/?email=${user.email}`);\n});"), 'problem');
}

// secret-in-repo by a variable's name.
{
  const C = 'secret-in-repo';
  const db = (more, value = 'postgres', name = 'compose.yaml', top = '') => ({ [name]: `${top}services:\n  db:\n    image: postgres:17\n    environment:\n      POSTGRES_PASSWORD: ${value}\n${more}` });
  const open = '    ports:\n      - "5432:5432"\n';
  says(C, 'words on a container that opens no port', db(''), 'by hand');
  says(C, 'words on a container open to other machines', db(open), 'problem');
  says(C, 'a port on this machine alone', db('    ports:\n      - "127.0.0.1:5432:5432"\n'), 'by hand');
  says(C, 'a drawn password on a container that opens no port', db('', 'k3Jx9QpL2vTz'), 'problem');
  says(C, 'words in a compose file for development', db(open, 'postgres', 'compose.dev.yaml'), 'by hand');
  says(C, 'words in a file with a comment on development further down', db(`${open}  # for development\n  mail:\n    image: mail\n`), 'problem');
  says(C, 'a value that says it is for development', db(open, 'devpassword'), 'by hand');
  says(C, 'a drawn password in a compose file for development', db(open, 'k3Jx9QpL2vTz', 'compose.dev.yaml'), 'problem');
  says(C, 'a switch', { 'compose.yaml': 'services:\n  db:\n    environment:\n      MYSQL_ALLOW_EMPTY_PASSWORD: "yes"\n' }, 'nothing');
  says(C, 'words that sign tokens, on a service that opens no port', { 'compose.yaml': 'services:\n  api:\n    environment:\n      JWT_SECRET: supersecret\n' }, 'problem');
  says(C, 'a value that says it is fake', { 'compose.yaml': 'services:\n  api:\n    environment:\n      JWT_SECRET: fake-secret\n' }, 'by hand');
  says(C, 'an address with no password in it', { '.env': 'DATABASE_URL=file:./dev.db\n' }, 'nothing');
  says(C, 'a password that a quote keeps from being filled in', { '.env': "DATABASE_URL='postgres://${U}:${P}@db:5432/shop'\n" }, 'problem');
  says(C, 'an environment file for tests', { '.env.test': 'JWT_SECRET=k3Jx9QpL2vTz\n' }, 'by hand');
  says(C, 'the same in the one the app runs with', { '.env': 'JWT_SECRET=k3Jx9QpL2vTz\n' }, 'problem');
}

// secret-public-prefix by what code reads.
{
  const P = 'secret-public-prefix';
  const vite = (text) => ({ 'package.json': '{"name":"unit-said","dependencies":{"vite":"7.0.0"}}', 'src/a.ts': `${text}\n` });
  says(P, 'a read written in the text of a string', vite('export const sample = "<script>log(import.meta.env.VITE_API_SECRET)</script>";'), 'nothing');
  says(P, 'a read in code', vite('export const s = import.meta.env.VITE_API_SECRET;'), 'problem');
  says(P, 'a read in the hole of a template', vite('export const s = `a ${import.meta.env.VITE_API_SECRET}`;'), 'problem');
  says(P, "the address of Firebase's database", vite('export const s = import.meta.env.VITE_FIREBASE_DATABASE_URL;'), 'by hand');
  says(P, 'the address of any other', vite('export const s = import.meta.env.VITE_DATABASE_URL;'), 'problem');
}

// secret-in-log: a credential the name of what is logged does not give away.
{
  const C = 'secret-in-log';
  const at = (text, file = 'src/a.js') => ({ [file]: `${text}\n` });
  says(C, 'a longer name for a token', at('console.log(`${email}: ${resetToken}`);'), 'problem');
  says(C, 'a name that counts tokens or finds a page', at('console.log(maxTokens, nextPageToken, hasPassword, passwordHash);'), 'nothing');
  says(C, 'a secret variable of the environment', at('console.log(process.env.STRIPE_SECRET_KEY);'), 'problem');
  says(C, 'a plain variable of the environment', at('console.log(process.env.PORT, process.env.STRIPE_PUBLISHABLE_KEY);'), 'nothing');
  says(C, 'every variable of the environment', at('console.log(process.env);'), 'problem');
  says(C, 'whether a secret variable is set', at("console.log(process.env.STRIPE_SECRET_KEY ? 'set' : 'unset');"), 'nothing');
  says(C, "a database's address", at("const url = process.env.DATABASE_URL;\nconnect(url);\nconsole.log('db', url);"), 'problem');
  says(C, "the address of a database that is a file", at("const DATABASE_URL = process.env.DATABASE_URL ?? './shop.db';\nconnect(DATABASE_URL);\nconsole.log('db', DATABASE_URL);"), 'nothing');
  says(C, 'a link with the token to reset a password', at('const link = `${site}/reset-password?token=${token}`;\nawait mail(link);\nconsole.log(link);'), 'problem');
  says(C, 'a link with the number of an order', at('const link = `${site}/orders?id=${order.id}`;\nawait mail(link);\nconsole.log(link);'), 'nothing');
  says(C, 'the link a sign-in library hands over to be emailed', at('export const o = { sendMagicLink: async ({ email, url }) => { console.log(email, url); } };'), 'problem');
  says(C, 'any other url', at('export const o = { onVisit: async ({ email, url }) => { console.log(email, url); } };'), 'nothing');
  says(C, 'an object that holds a key', at('const config = { port, apiKey: process.env.MAIL_API_KEY };\nsend(config);\nconsole.log(config);'), 'problem');
  says(C, 'the one part of it that is no key', at('const config = { port, apiKey: process.env.MAIL_API_KEY };\nconsole.log(config.port);'), 'nothing');
  says(C, "Firebase's web config", at('const config = { apiKey: process.env.WEB_API_KEY, authDomain, projectId };\nconsole.log(config);'), 'nothing');
  says(C, 'the body of a sign-in', at("app.post('/login', (req, res) => {\n  console.log(req.body);\n  const { email, password } = req.body;\n  check(email, password);\n});"), 'problem');
  says(C, 'the body of an order', at("app.post('/orders', (req, res) => {\n  console.log(req.body);\n  const { sku, count } = req.body;\n  order(sku, count);\n});"), 'nothing');
  const hook = "app.addHook('preHandler', (request, reply, done) => {\n  request.log.info({ body: request.body }, 'body');\n  done();\n});";
  says(C, 'the body of every request, where one takes a password', { 'src/a.js': hook, 'src/login.js': 'export const login = (req) => { const { email, password } = req.body; return check(email, password); };\n' }, 'problem');
  says(C, 'the body of every request, where none does', { 'src/a.js': hook, 'src/order.js': 'export const order = (req) => { const { sku } = req.body; return place(sku); };\n' }, 'nothing');
  says(C, 'the header that signs in, asked for by name', at("console.log(c.req.header('Authorization'));"), 'problem');
  says(C, 'another header asked for by name', at("console.log(c.req.header('X-Request-Id'));"), 'nothing');
  says(C, 'not in production, asked of a function', at("if (!isProd(env)) { console.log(resetToken); return; }"), 'by hand');
  says(C, 'a secret made only to be read off the screen', at("const sessionSecret = make();\nlogger.info('secret', sessionSecret);"), 'by hand');
  says(C, 'a count called pass beside failN', at('console.log(`pass=${pass} fail=${failN}`);'), 'by hand');
}

// secret-in-url: a key in an address that an error's text carries to the caller.
{
  const C = 'secret-in-url';
  const app = (route, client = 'node-fetch') => ({
    'src/api.js': `${client ? `import fetch from '${client}';\n` : ''}const API_KEY = process.env.QUOTES_API_KEY || '';\nexport async function quote(symbol) {\n  const url = \`https://quotes.example/v1?symbol=\${symbol}&token=\${API_KEY}\`;\n  const r = await fetch(url);\n  if (!r.ok) throw new Error(\`status \${r.status}\`);\n  return r.json();\n}\n`,
    'src/service.js': "import { quote } from './api.js';\nexport async function price(symbol) {\n  const q = await quote(symbol);\n  return q.price;\n}\n",
    'src/route.js': `import { price } from './service.js';\napp.get('/price/:s', async (req, res) => {\n  try {\n    res.json(await price(req.params.s));\n  } catch (error) {\n    ${route}\n  }\n});\n`,
  });
  const text = (f) => /answers with the text of an error/.test(f.message);
  const told = "const msg = error instanceof Error ? error.message : 'Unknown';\n    return res.status(500).json({ error: msg });";
  says(C, 'a key a failed request writes into its error, sent on two calls away', app(told), 'problem', text);
  says(C, 'the same error answered with words of its own', app("console.error(error);\n    return res.status(500).json({ error: 'Not available' });"), 'nothing', text);
  says(C, 'the fetch of Node itself, which leaves the address out', app(told, null), 'nothing', text);
  says(C, 'sent in one branch only', app("if (error.code === 'E1') { return res.status(404).json({ error: error.message }); }\n    return res.status(500).end();"), 'by hand', text);
  const middle = (to) => ({ ...app(told), 'src/service.js': `import { quote } from './api.js';\nexport async function price(symbol) {\n  try {\n    return await quote(symbol);\n  } catch (e) {\n    throw new Error(${to});\n  }\n}\n` });
  says(C, 'caught in between and thrown again with words of its own', middle("'No price'"), 'nothing', text);
  says(C, 'caught in between and thrown again with its text', middle('`No price: ${e.message}`'), 'problem', text);
  const own = (url) => ({ 'src/a.js': `app.get('/x', async (req, res) => {\n  try {\n    const url = \`https://api.example/x?${url}\`;\n    const r = await fetch(url);\n    if (!r.ok) throw new Error(\`failed: \${url}\`);\n  } catch (e) {\n    res.status(500).json({ error: e.message });\n  }\n});\n` });
  says(C, 'an address with a key that the app throws itself', own('api_key=${apiKey}'), 'problem', text);
  says(C, 'an address with no key', own('page=${page}'), 'nothing', text);
}

// unauthenticated-read: rows about people that a route answers anyone with.
{
  const C = 'unauthenticated-read';
  const schema = 'model Customer {\n  id Int @id @default(autoincrement())\n  name String\n  email String\n  phone String\n  notes Note[]\n}\nmodel Shop {\n  id Int @id @default(autoincrement())\n  name String\n  phone String\n  address String\n}\nmodel Note {\n  id String @id @default(uuid())\n  body String\n  published Boolean\n  customerId Int\n  customer Customer @relation(fields: [customerId], references: [id])\n}\nmodel User {\n  id Int @id @default(autoincrement())\n  username String\n  password String\n  role String\n}\n';
  const login = "import jwt from 'jsonwebtoken';\nexport const sign = (u) => jwt.sign({ sub: u.id }, process.env.JWT_SECRET);\n";
  const app = (route, more = {}) => ({ 'prisma/schema.prisma': schema, 'src/login.js': login, 'src/app.js': `import express from 'express';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nconst app = express();\n${route}\napp.listen(3000);\n`, ...more });
  const all = 'res.json(await prisma.customer.findMany());';
  const get = (body, layer = '', path = '/customers') => app(`app.get('${path}', ${layer}async (req, res) => { ${body} });`);
  says(C, 'every customer, to anyone', get(all), 'problem');
  says(C, 'the same behind a middleware', app(`import { requireUser } from './auth.js';\napp.get('/customers', requireUser, async (req, res) => { ${all} });`), 'by hand');
  says(C, 'the same behind a middleware whose code refuses', app(`import { requireUser } from './auth.js';\napp.get('/customers', requireUser, async (req, res) => { ${all} });`, { 'src/auth.js': "export const requireUser = (req, res, next) => { if (!req.user) return res.status(401).end(); next(); };\n" }), 'nothing');
  says(C, 'the same behind a guard called in the handler', get(`if (!req.user) return res.status(401).end(); ${all}`), 'nothing');
  says(C, 'who is calling is read, and nobody is refused', get(`const mine = req.cookies.sid; log(mine); ${all}`), 'by hand');
  says(C, 'only the names', get('res.json(await prisma.customer.findMany({ select: { id: true, name: true } }));'), 'nothing');
  says(C, 'read whole and answered by name', get('const all = await prisma.customer.findMany(); res.json(all.map((c) => ({ name: c.name })));'), 'nothing');
  says(C, 'the phone and address of a shop', get('res.json(await prisma.shop.findMany());', '', '/shops'), 'nothing');
  says(C, 'the people behind something else', get('res.json(await prisma.note.findMany({ include: { customer: true } }));', '', '/notes'), 'problem');
  says(C, 'the same where only what is published is asked for', get('res.json(await prisma.note.findMany({ where: { published: true }, include: { customer: true } }));', '', '/notes'), 'by hand');
  says(C, 'one by a number that counts up', get('res.json(await prisma.customer.findUnique({ where: { id: Number(req.params.id) } }));', '', '/customers/:id'), 'problem');
  says(C, 'one by an id nobody can guess', get('res.json(await prisma.note.findUnique({ where: { id: req.params.id }, include: { customer: true } }));', '', '/notes/:id'), 'by hand');
  says(C, 'the name and role of every account', get('res.json(await prisma.user.findMany({ select: { username: true, role: true } }));', '', '/login'), 'problem');
  says(C, 'the names of the best players', get('res.json(await prisma.user.findMany({ select: { username: true } }));', '', '/scores'), 'nothing');
  const alone = get(all);
  delete alone['src/login.js'];
  says(C, 'where the project signs nobody in', alone, 'by hand');
  const people = 'model Employee {\n  id Int @id @default(autoincrement())\n  name String\n  email String\n}\nmodel Account {\n  id Int @id @default(autoincrement())\n  password String\n  phone String\n  ads Ad[]\n}\nmodel Ad {\n  id Int @id @default(autoincrement())\n  title String\n  sellerId Int\n  seller Account @relation(fields: [sellerId], references: [id])\n}\n';
  const also = (body, more) => ({ ...get(body), 'prisma/schema.prisma': people, ...more });
  says(C, 'the staff, which a site may show', also('res.json(await prisma.employee.findMany());'), 'by hand');
  says(C, 'the phone of a seller, picked to stand beside an ad', also('res.json(await prisma.ad.findMany({ include: { seller: { select: { phone: true } } } }));'), 'by hand');
  says(C, 'the whole seller beside an ad', also('res.json(await prisma.ad.findMany({ include: { seller: true } }));'), 'problem');
  says(C, 'a key in a header that a function asks for', app(`const known = (req) => { if (req.headers['x-api-key'] !== config.key) throw new Error('no'); };\napp.get('/customers', async (req, res) => { known(req); ${all} });`), 'by hand');
  says(C, 'a middleware that turns some away by a rule of its own', app(`const office = (req, res, next) => { if (!allowed(req.ip)) return res.status(403).end(); next(); };\napp.get('/customers', office, async (req, res) => { ${all} });`), 'by hand');
  says(C, 'a middleware that turns nobody away', app(`const timed = (req, res, next) => { req.at = Date.now(); next(); };\napp.get('/customers', timed, async (req, res) => { ${all} });`), 'problem');
  const bills = (provider, column) => ({ 'prisma/schema.prisma': `datasource db {\n  provider = "${provider}"\n}\nmodel Invoice {\n  id Int @id @default(autoincrement())\n  total Int\n  ${column} String\n}\n`, 'src/app.js': "import express from 'express';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nconst app = express();\napp.get('/invoices', async (req, res) => { res.json(await prisma.invoice.findMany()); });\napp.listen(3000);\n" });
  says(C, 'where nobody signs in, and the rows hold the addresses of clients', bills('postgresql', 'clientAddress'), 'problem');
  says(C, 'the same in a file on somebody\'s computer', bills('sqlite', 'clientAddress'), 'by hand');
  says(C, 'the names of clients alone', bills('postgresql', 'clientName'), 'nothing');
  const router = (mount) => ({ ...app(`import customers from './customers.js';\n${mount}`), 'src/customers.js': `import { Router } from 'express';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nconst router = Router();\nrouter.get('/', async (req, res) => { ${all} });\nexport default router;\n`, 'src/auth.js': "export const known = (req, res, next) => { if (!req.cookies.sid) return res.status(401).end(); next(); };\n" });
  says(C, 'a router another file mounts with nothing before it', router("app.use('/customers', customers);"), 'problem');
  // The function asks for a cookie to be there, and anybody can write one.
  says(C, 'one mounted behind a function that turns strangers away', router("import { known } from './auth.js';\napp.use('/customers', known, customers);"), 'by hand');
  says(C, 'one that nothing mounts', router(''), 'by hand');
  says(C, 'one mounted behind a rule of the office', router("const office = (req, res, next) => { if (!allowed(req.ip)) return res.status(403).end(); next(); };\napp.use('/customers', office, customers);"), 'by hand');
  says(C, 'a handler and a query kept in other files', { ...app("import { list } from './list.js';\napp.get('/customers', list);"), 'src/list.js': "import { everyone } from './store.js';\nexport const list = async (req, res) => { const found = await everyone(); return res.status(200).json({ found }); };\n", 'src/store.js': "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport const everyone = () => prisma.customer.findMany();\n" }, 'problem');
  says(C, 'a handler that a function makes', app(`function list(what) { return async (req, res) => { ${all} }; }\napp.get('/customers', list('all'));`), 'problem');
  says(C, 'one that a function makes, and that turns strangers away', app(`function list(what) { return async (req, res) => { if (!req.user) return res.status(401).end(); ${all} }; }\napp.get('/customers', list('all'));`), 'nothing');
  const service = (pick) => ({ 'prisma/schema.prisma': schema, 'src/login.js': login, 'src/customers.ts': `import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport class Customers {\n  async all() { return prisma.customer.findMany(${pick}); }\n}\n`, 'src/controller.ts': "import { Customers } from './customers';\nexport class Controller {\n  constructor(private customers: Customers) {}\n  list = async (req: any, res: any) => { res.json(await this.customers.all()); };\n}\n", 'src/app.ts': "import express from 'express';\nimport { Customers } from './customers';\nimport { Controller } from './controller';\nconst app = express();\nconst controller = new Controller(new Customers());\napp.get('/customers', controller.list);\napp.listen(3000);\n" });
  says(C, 'a service that a constructor is handed', service(''), 'problem');
  says(C, 'one that asks for names only', service('{ select: { name: true } }'), 'nothing');
  const fixed = (who, more = { 'src/auth.js': 'export function getCurrentUser(req) { return sessions.get(req.cookies.sid); }\n' }) => ({ 'src/app.js': `import express from 'express';\nimport { projectFor } from './projects.js';\nconst app = express();\napp.get('/projects/:id', async (req, res) => { ${who} });\napp.listen(3000);\n`, 'src/projects.js': "import { projects } from './data.js';\nexport function projectFor(user, id) { return projects.find((p) => p.id === id); }\n", ...more });
  says(C, 'a caller written in the code, handed to what asks who is calling', fixed("res.json(projectFor({ orgId: 'org_a' }, req.params.id));"), 'problem');
  says(C, 'the caller the request came with', fixed('res.json(projectFor(req.user, req.params.id));'), 'nothing');
  says(C, 'a caller written in the code, where nobody signs in', fixed("res.json(projectFor({ orgId: 'org_a' }, req.params.id));", {}), 'by hand');
  const action = (page) => ({ 'prisma/schema.prisma': schema, 'src/login.js': login, 'package.json': '{"name":"x","dependencies":{"next":"15.0.0"}}', 'app/actions.js': "'use server';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport async function everyone() { return prisma.customer.findMany(); }\n", 'app/page.jsx': page });
  says(C, 'a server action that page code calls', action("'use client';\nimport { everyone } from './actions';\nexport default function Page() { return <button onClick={() => everyone()}>go</button>; }\n"), 'problem');
  says(C, 'one that only the server calls', action("import { everyone } from './actions';\nexport default async function Page() { return <p>{(await everyone()).length}</p>; }\n"), 'by hand');
}

// password-hash-sent: a whole account handed to somebody else.
{
  const C = 'password-hash-sent';
  const model = (more = '') => `import mongoose from 'mongoose';\nconst schema = new mongoose.Schema({ name: String, email: String, password: { type: String${more} } });\nexport const User = mongoose.model('User', schema);\nconst post = new mongoose.Schema({ title: String, author: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } });\nexport const Post = mongoose.model('Post', post);\n`;
  const app = (body, more) => ({ 'src/models.js': model(more), 'src/app.js': `import express from 'express';\nimport { User, Post } from './models.js';\nconst app = express();\napp.get('/x/:id', auth, async (req, res) => { ${body} });\napp.listen(3000);\n` });
  says(C, 'every account as it is kept', app('res.json(await User.find());'), 'problem');
  says(C, 'without the password', app("res.json(await User.find().select('-password'));"), 'nothing');
  says(C, 'a password the schema hides', app('res.json(await User.find());', ', select: false'), 'nothing');
  says(C, 'a password the schema hides and the query asks for', app("res.json(await User.find().select('+password'));", ', select: false'), 'problem');
  const prisma = (client) => ({ 'prisma/schema.prisma': 'model User {\n  id Int @id\n  email String\n  password String\n}\n', 'src/app.js': `import express from 'express';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient(${client});\nconst app = express();\napp.get('/users', auth, async (req, res) => { res.json(await prisma.user.findMany()); });\napp.listen(3000);\n` });
  says(C, 'every account from Prisma', prisma(''), 'problem');
  const plugged = (imports, made) => ({ ...prisma(''), 'package.json': '{"dependencies":{"fastify":"5.6.0","express":"4.18.2","@prisma/client":"6.0.0"}}', 'src/app.js': `import fastify from 'fastify';\nexport const server = fastify();\nserver.get('/health', async () => 'ok');\n`, 'src/people.js': `${imports}import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\n${made}` });
  const people = "app.get('/users', auth, async (req, res) => { res.send(await prisma.user.findMany()); });";
  says(C, 'a plugin nothing was seen to register, in a package that uses Fastify', plugged('', `export default async function plugin(app) { ${people} }\n`), 'nothing');
  says(C, 'a file that imports Express, in the same package', plugged("import express from 'express';\n", `const app = express();\n${people}\napp.listen(3000);\n`), 'problem');
  says(C, 'where the client leaves the password out of every answer', prisma('{ omit: { user: { password: true } } }'), 'nothing');
  const kept = (extra, body = 'res.json(await User.find());') => { const o = app(body); return { ...o, 'src/models.js': o['src/models.js'].replace('export const User', `${extra}\nexport const User`) }; };
  says(C, 'where the schema says how it is written out', kept('schema.methods.toJSON = function () { const o = this.toObject(); delete o.password; return o; };'), 'by hand');
  says(C, 'where a transform says it', kept("schema.set('toJSON', { transform: (doc, out) => { delete out.password; } });"), 'by hand');
  says(C, 'where the way it is written out only adds to it', kept("schema.set('toJSON', { virtuals: true });"), 'problem');
  says(C, 'where the query asks for plain objects, which no toJSON touches', kept('schema.methods.toJSON = function () { const o = this.toObject(); delete o.password; return o; };', 'res.json(await User.find().lean());'), 'problem');
  says(C, 'the author of a post, whole', app("res.json(await Post.find().populate('author'));"), 'problem');
  says(C, 'the name of the author', app("res.json(await Post.find().populate('author', 'name'));"), 'nothing');
  says(C, 'an account by the id in the path', app('const user = await User.findById(req.params.id); res.json({ user });'), 'problem');
  says(C, 'the same with the password deleted', app('const user = await User.findById(req.params.id).lean(); delete user.password; res.json({ user });'), 'nothing');
  says(C, "the caller's own account", app('res.json(await User.findById(req.user.id));'), 'nothing');
  says(C, 'what the caller may see, with whole accounts in it', app("res.json(await Post.find({ author: req.user.id }).populate('author'));"), 'by hand');
}

// sign-in-unproven: a session for whoever the request names.
{
  const C = 'sign-in-unproven';
  const app = (body, layer = '', more = '') => ({ 'src/app.js': `import express from 'express';\nimport jwt from 'jsonwebtoken';\nimport { db } from './db.js';\n${more}\nconst app = express();\nconst issue = (u) => jwt.sign({ sub: u.id }, process.env.JWT_SECRET);\napp.post('/auth/social', ${layer}async (req, res) => { ${body} });\napp.listen(3000);\n` });
  const go = 'const user = await db.user.findUnique({ where: { email } }); const token = issue(user); res.json({ token });';
  says(C, 'an email from the body is believed', app(`const { email, provider } = req.body; ${go}`), 'problem');
  {
    const named = (store) => saidOf(C, app(`const { email } = req.body; const token = jwt.sign({ email }, process.env.JWT_SECRET); res.json({ token });`, '', store), (f) => `${f.severity} ${f.message}`);
    ok(`${C}: a session of an address, in an app that keeps no accounts`, /^warning .*No store of accounts was found/.test(named('')), named(''));
    ok(`${C}: the same in an app that keeps them`, /^error /.test(named("app.get('/me', async (req, res) => res.json(await db.user.findUnique({ where: { email: req.user.email } })));")), named("x.user.findUnique()"));
  }
  says(C, "the provider's token is verified", app(`const { idToken } = req.body; const { email } = await verifyIdToken(idToken); ${go}`), 'nothing');
  says(C, 'a password is asked for', app(`const { email, password } = req.body; if (!(await compare(password))) return res.status(401).end(); ${go}`), 'by hand');
  says(C, 'a password is asked for, by a package that is known', app(`const { email, password } = req.body; if (!(await bcrypt.compare(password, await hashOf(email)))) return res.status(401).end(); ${go}`, '', "import bcrypt from 'bcrypt';"), 'nothing');
  says(C, 'a password that is compared, and the answer thrown away', app(`const { email, password } = req.body; await bcrypt.compare(password, await hashOf(email)); ${go}`, '', "import bcrypt from 'bcrypt';"), 'by hand');
  says(C, 'the account is found, and no session given', app('const { email } = req.body; const user = await db.user.findUnique({ where: { email } }); res.json({ known: !!user });'), 'nothing');
  says(C, 'the token goes out by mail', app('const { email } = req.body; const user = await db.user.findUnique({ where: { email } }); const token = issue(user); await sendMail(user.email, token); res.json({ sent: true, token: null });'), 'by hand');
  says(C, 'a route only a known caller reaches', app(`const { email } = req.body; ${go}`, 'requireAdmin, '), 'by hand');
  says(C, 'a session made of the address itself, with no account looked up', app('const { email } = req.body; if (!email) return res.status(400).end(); req.session.user = { email }; res.json({ ok: true });'), 'problem');
  says(C, 'a token signed for the address itself', app('const { email } = req.body; const token = jwt.sign({ email }, process.env.JWT_SECRET); res.json({ token });'), 'problem');
  says(C, 'the same after a password is asked for', app("const { email, password } = req.body; if (!(await bcrypt.compare(password, await hashOf(email)))) return res.status(401).end(); req.session.user = { email }; res.json({ ok: true });", '', "import bcrypt from 'bcrypt';"), 'nothing');
  says(C, 'the same with a link sent by mail', app('const { email } = req.body; const token = jwt.sign({ email }, process.env.JWT_SECRET); await sendMail(email, token); res.json({ sent: true });'), 'nothing');
  says(C, 'the same with a code that was sent', app('const { email, code } = req.body; if (!(await codes.check(email, code))) return res.status(401).end(); req.session.user = { email }; res.json({ ok: true });'), 'by hand');
  says(C, "the address of the provider's answer", app('const { idToken } = req.body; const { email } = await verifyIdToken(idToken); req.session.user = { email }; res.json({ ok: true });'), 'nothing');
  says(C, 'an address kept until the code comes', app('const { email } = req.body; req.session.pending = { email }; res.json({ ok: true });'), 'nothing');
  says(C, 'a user name nobody may have an account for', app('const { username } = req.body; req.session.user = { username }; res.json({ ok: true });'), 'by hand');
  const hono = (body) => ({ 'package.json': '{"dependencies":{"hono":"4.6.0","bcryptjs":"2.4.3"}}', 'src/app.ts': `import { Hono } from 'hono';\nimport { sign } from 'hono/jwt';\nimport { setCookie } from 'hono/cookie';\nimport bcrypt from 'bcryptjs';\nconst app = new Hono();\napp.post('/enter', async (c) => { ${body} });\nexport default app;\n` });
  says(C, 'Hono: a token signed for the address', hono("const { email } = await c.req.json(); return c.json({ token: await sign({ email }, c.env.JWT_SECRET) });"), 'problem');
  says(C, 'Hono: the same after a password', hono("const { email, password } = await c.req.json(); const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first(); if (!user || !(await bcrypt.compare(password, user.password_hash))) return c.json({}, 401); return c.json({ token: await sign({ email }, c.env.JWT_SECRET) });"), 'nothing');
  says(C, 'Hono: a token that only goes out by mail', hono("const { email } = await c.req.json(); const token = await sign({ email }, c.env.JWT_SECRET); await c.env.MAILER.send({ to: email, text: token }); return c.json({ sent: true });"), 'nothing');
  says(C, 'Hono: a digest of the address, and no session', hono("const { email } = await c.req.json(); const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(c.env.PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); const index = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(email)); return c.json({ index });"), 'nothing');
  const made = hono("const { email, password } = await c.req.json(); await c.env.DB.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').bind(email, await bcrypt.hash(password, 10)).run(); return c.json({ token: await sign({ email }, c.env.JWT_SECRET) });");
  says(C, 'Hono: an account made with a password', { ...made, 'src/app.ts': made['src/app.ts'].replace('/enter', '/register') }, 'nothing');
  says(C, 'Hono: an account made where the address has none', hono("const { email } = await c.req.json(); const had = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first(); if (had) return c.json({}, 409); await c.env.DB.prepare('INSERT INTO users (email) VALUES (?)').bind(email).run(); return c.json({ token: await sign({ email }, c.env.JWT_SECRET) });"), 'nothing');
  const dev = hono("const { email } = await c.req.json(); return c.json({ token: await sign({ email }, c.env.JWT_SECRET) });")['src/app.ts'].replace('/enter', '/dev/login');
  {
    const dir = join(UNIT, 'login-for-developers');
    for (const [name, text] of Object.entries({ ...hono(''), 'src/app.ts': dev.replace("app.post(", "app.use('/dev/*', async (c, next) => { if (c.env.MODE !== 'dev') return c.json({}, 404); return next(); });\napp.post(") })) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
    const all = scan(dir, { only: [C], measured: true }).findings.filter((x) => x.check === C);
    ok('sign-in-unproven: Hono: a login for developers that the app refuses elsewhere is one that was not judged', all.length === 1 && !all[0].kerckhoffs.byHand && all[0].kerckhoffs.notJudged?.routes.some((x) => x.path === '/dev/login' && /works on the app/.test(x.why)), all.map((x) => x.message).join('; '));
  }
  says(C, 'Hono: the same that nothing refuses', { ...hono(''), 'src/app.ts': dev }, 'by hand');
  says(C, 'Hono: a cookie with the address in it', hono("const { email } = await c.req.json(); setCookie(c, 'session', email); return c.json({ ok: true });"), 'problem');
  says(C, 'the body is checked elsewhere', app(`const body = req.body; await screen(body); const user = await db.user.findUnique({ where: { email: body.email } }); res.json({ token: issue(user) });`), 'by hand');
}

// mail-relay: a mail for anybody, to anybody, in the words of the request.
{
  const C = 'mail-relay';
  const app = (body, layer = '', more = '') => ({ 'src/app.js': `import express from 'express';\nimport nodemailer from 'nodemailer';\n${more}\nconst app = express();\napp.use(express.json());\nconst mailer = nodemailer.createTransport(process.env.SMTP_URL);\napp.post('/mail', ${layer}async (req, res) => { ${body} res.json({ ok: true }); });\napp.listen(3000);\n` });
  says(C, 'to, subject and text from the body', app('const { to, subject, text } = req.body; await mailer.sendMail({ from: "a@example.com", to, subject, text });'), 'problem');
  says(C, 'the mail made first, and the text inside a template', app('const msg = { to: req.body.to, subject: "Hello", html: `<p>${req.body.content}</p>` }; await mailer.sendMail(msg);'), 'problem');
  says(C, 'through a helper of the app', app('await sendEmail(req.body.to, req.body.subject, req.body.html);', '', 'async function sendEmail(to, subject, html) { await mailer.sendMail({ to, subject, html }); }'), 'problem');
  says(C, 'a contact form, to its owner', app('await mailer.sendMail({ to: process.env.OWNER, replyTo: req.body.email, subject: "Contact", text: req.body.message });'), 'nothing');
  says(C, 'the words of the app, with a name in them', app('const { email, name } = req.body; await mailer.sendMail({ to: email, subject: "Welcome", html: `<p>Hi ${name}</p>` });'), 'nothing');
  says(C, 'a caller who is signed in', app('const { to, subject, text } = req.body; await mailer.sendMail({ to, subject, text });', 'requireAuth, '), 'by hand');
  says(C, 'a caller whom a middleware here lets by', app('const { to, subject, text } = req.body; await mailer.sendMail({ to, subject, text });', 'requireAuth, ', 'const requireAuth = (req, res, next) => { if (!req.user) return res.status(401).end(); next(); };'), 'nothing');
  says(C, 'refused first without a session', app('if (!req.session.user) return res.status(401).end(); const { to, subject, text } = req.body; await mailer.sendMail({ to, subject, text });'), 'nothing');
  says(C, 'a socket and not a mail', app('ws.send({ to: req.body.to, message: req.body.message });'), 'nothing');
  const next = (body) => ({ 'package.json': '{"dependencies":{"next":"15.1.0","resend":"4.0.0"}}', 'app/api/send/route.ts': `import { Resend } from 'resend';\nconst resend = new Resend(process.env.RESEND_API_KEY);\nexport async function POST(request: Request) {\n  const { to, subject, message } = await request.json();\n  ${body}\n  await resend.emails.send({ from: 'a@example.com', to, subject, html: message });\n  return Response.json({ ok: true });\n}\n` });
  says(C, 'a route of Next.js with Resend', next(''), 'problem');
  says(C, 'the same after a session is asked for', next("const session = await auth(); if (!session) return new Response('no', { status: 401 });"), 'by hand');
}

// The same fault in many places (lib/gathered.js).
{
  const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'finding-kerckhoffs.schema.json'), 'utf8'));
  const dir = join(UNIT, 'gathered');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{ "name": "a", "private": true, "type": "module", "dependencies": { "express": "5.2.0" } }\n');
  const route = (n) => `import express from 'express';\nconst r${n} = express();\nr${n}.get('/a${n}', async (req, res) => { try { res.json(await run(req)); } catch (err) { res.status(500).json({ error: err.message }); } });\nr${n}.listen(${3000 + n});\n`;
  for (const n of [1, 2, 3]) writeFileSync(join(dir, `s${n}.js`), route(n));
  const said = (opts) => scan(dir, { only: ['error-detail'], ...opts }).findings;
  const [one, ...rest] = said({ measured: true });
  ok('gathered: one fault at three places is one report that names them', !rest.length && / The same is so at 2 more places: s2\.js:3, s3\.js:3\.$/.test(one.message) && one.where.locations.length === 3 && one.kerckhoffs.same.every((x) => x.fix && x.fingerprint) && !validate(schema, one.kerckhoffs).length, one?.message);
  ok('gathered: what a check says of each place is still there for a test', said().length === 3);
  const f = (check, file, more = {}, where = {}) => ({ check, severity: 'error', message: 'Said.', fingerprint: file, detection: ['static'], rules: ['X-1'], where: { locations: [{ file, line: 1 }], ...where }, kerckhoffs: { strength: 'MUST', cwe: [], top10: [], ...more } });
  const count = (...fs) => gathered(fs).length;
  ok('gathered: a secret, a route and another rule are reports of their own', count(f('secret-in-repo', 'a'), f('secret-in-repo', 'b')) === 2 && count(f('ssrf', 'a', {}, { endpoints: [{ method: 'GET', route: '/a' }] }), f('ssrf', 'b', {}, { endpoints: [{ method: 'GET', route: '/b' }] })) === 2 && count(f('x', 'a'), { ...f('x', 'b'), rules: ['X-2'] }) === 2 && count(f('x', 'a'), { ...f('x', 'b'), severity: 'info' }) === 2);
  const tokens = scan(join(ROOT, 'fixtures', 'jwt-unverified', 'vulnerable'), { only: ['jwt-unverified'], measured: true }).findings;
  ok('gathered: two faults of one check are two reports', tokens.length === 2 && !/same is so/.test(tokens.find((x) => /ignoreExpiration/.test(x.message)).message) && / 1 more place: /.test(tokens.find((x) => /jwt\.decode/.test(x.message)).message), tokens.map((x) => x.message).join('; '));
  const adv = (name, severity) => f('dependency-advisory', `${name}.json`, { advisory: { package: name, version: '1.0.0', severity } });
  const [worst] = gathered([adv('low', 'low'), adv('bad', 'critical')]);
  ok('gathered: the most severe advisory speaks first, and the others are named', worst.fingerprint === 'bad.json' && worst.message.endsWith(' The table also covers low 1.0.0 (low.json:1) with 1 advisory.'), worst.message);
}

// What a report says is so of the code it names.
{
  const told = (check, files, opts = {}) => {
    const dir = join(UNIT, `told-${told.n = (told.n ?? 0) + 1}`);
    for (const [f, body] of Object.entries({ 'package.json': '{"name":"told","private":true}', ...files })) { mkdirSync(join(dir, dirname(f)), { recursive: true }); writeFileSync(join(dir, f), body); }
    return scan(dir, { only: [check], ...opts }).findings.filter((f) => f.check === check);
  };
  const tells = (check, name, files, re, not = null, opts) => { const all = told(check, files, opts); const text = all.map((f) => `${f.severity} ${f.message}`).join(' | '); ok(`${check} tells: ${name}`, re.test(text) && !not?.test(text), text); };
  const A = 'dependency-advisory';
  const lock = (packages) => JSON.stringify({ lockfileVersion: 3, packages }, null, 2);
  const wants = (range) => `{"name":"told","private":true,"dependencies":{"next":"${range}"}}`;
  const many = told(A, { 'package-lock.json': lock({ 'node_modules/next': { version: '14.2.24' } }) }, { measured: true });
  const clear = many[0]?.kerckhoffs.advisory.clearIn;
  ok(`${A} tells: several advisories of one pin are one place, and named`, many.length === 1 && /The table has \d+ more advisories for the same pin: GHSA-/.test(many[0].message) && !/more place|package-lock\.json:3.*package-lock\.json:3/.test(many[0].message) && many[0].where.locations.length === 1 && many[0].kerckhoffs.same.length > 1, many.map((f) => f.message).join(' | '));
  const table = readTable().rows.filter((r) => r.package === 'next');
  ok(`${A} tells: the version to go to is one that no advisory covers`, clear && table.every((r) => advisoryCovers(r, clear) === null) && many[0].message.includes(`upgrade to ${clear} or later`) && many[0].kerckhoffs.fix.note.includes(`next@${clear}`), `${clear}: ${many[0]?.message}`);
  ok(`${A} tells: a version one advisory is fixed in may be covered by another`, many[0].kerckhoffs.same.concat(many).some((f) => /other advisories in the table cover /.test(f.message)), many[0]?.message);
  const first = JSON.stringify({ lockfileVersion: 1, dependencies: { asks: { version: '1.0.0', requires: { jsonwebtoken: '^8.5.1' } }, jsonwebtoken: { version: '8.5.1' } } }, null, 2);
  tells(A, 'the line that pins a package, where another asks for it first', { 'package-lock.json': first }, new RegExp(`package-lock\\.json:${first.split('\n').findLastIndex((l) => l.includes('"jsonwebtoken"')) + 1} pins jsonwebtoken 8\\.5\\.1`));
  const pinned = { 'package-lock.json': lock({ 'node_modules/next': { version: '14.2.24' } }) };
  tells(A, 'a lockfile that package.json has left behind, beside one that answers it', { 'package.json': wants('^99.0.0'), ...pinned, 'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n  next@99.0.1:\n    resolution: {}\n" }, /^info Check by hand: .*holds 14\.2\.24, so the lockfile is out of date, and pnpm-lock\.yaml beside it answers/, /^error/);
  const edge = { 'package.json': wants('^14.2.0'), ...pinned };
  const past = (files) => told(A, files).filter((f) => f.kerckhoffs.advisory.ghsa === 'GHSA-f82v-jwr5-mffw').map((f) => `${f.severity} ${f.message}`).join();
  ok(`${A} tells: a way past the middleware, where there is none`, /As it stands it gets past what middleware.*the project has no such file/.test(past(edge)) && !/GHSA-f82v/.test(told(A, edge)[0].message), past(edge));
  ok(`${A} tells: the same where there is one`, /^error .*is not judged/.test(past({ ...edge, 'src/middleware.ts': 'export function middleware() {}\n' })));
  tells(A, 'the same lockfile where package.json asks for what it holds', { 'package.json': wants('^14.2.0'), ...pinned }, /^error /, /out of date/);

  {
    const X = { 'package.json': '{"name":"told","private":true,"dependencies":{"axios":"^1.11.0"}}', 'package-lock.json': lock({ 'node_modules/axios': { version: '1.11.0' } }) };
    const CALLED = /^warning .*axios does only what the code asks of it/;
    const idle = (name, more, re) => tells(A, `axios, ${name}`, { ...X, ...more }, re);
    idle('that a source imports', { 'src/a.js': "import axios from 'axios';\nexport const f = () => axios.get('https://a.example');\n" }, /^warning .*A warning and not an error: axios does only what the code asks of it, and whether any call to it is of the kind this needs is not judged/);
    idle('that nothing imports', { 'src/a.js': 'export const f = 1;\n' }, /^warning .*A warning and not an error: no file of the project that was read loads it\./);
    idle('in a folder that holds no code', {}, CALLED);
    idle('with its import commented out', { 'src/a.ts': "export const f = 1;\n// import { isAxiosError } from 'axios'\n" }, /^warning .*its import at src\/a\.ts:2 is commented out/);
    idle('with its types alone', { 'src/a.d.ts': "import type { AxiosResponse } from 'axios';\nexport type B = AxiosResponse;\n" }, /^warning .*src\/a\.d\.ts:1 imports only its types/);
    idle('with a value beside the types', { 'src/a.ts': "import type { AxiosResponse } from 'axios';\nconst axios = require('axios');\n" }, CALLED);
    idle('that is loaded as it runs', { 'src/a.js': "export const f = async () => (await import('axios')).default.get('/');\n" }, CALLED);
    idle('that a test alone loads', { 'test/a.test.js': "import axios from 'axios';\n" }, /^warning .*only tests and tools .*test\/a\.test\.js:1/);
    idle('that a script run by hand loads', { 'tools/seed.ts': "import axios from 'axios';\naxios.get('https://a.example');\n" }, /^warning .*only tools\/seed\.ts:1 loads it, by its name a script/);
    idle('that such a script loads, where the app loads the script', { 'tools/seed.ts': "import axios from 'axios';\nexport const f = () => axios.get('https://a.example');\n", 'src/a.ts': "import { f } from '../tools/seed';\nf();\n" }, CALLED);
    idle('named in a settings file', { 'build.config.json': '{"external":["axios"]}' }, CALLED);
    idle('named in a page', { 'src/a.vue': "<script>\nimport axios from 'axios';\n</script>\n" }, CALLED);
    const through = { ...X, 'package.json': '{"name":"told","private":true,"dependencies":{"sheets":"1.0.0"}}', 'package-lock.json': lock({ 'node_modules/axios': { version: '1.11.0' }, 'node_modules/sheets': { version: '1.0.0', dependencies: { axios: '^1.0.0' } } }) };
    tells(A, 'axios, that a package the app loads asks for', { ...through, 'src/a.js': "import 'sheets';\n" }, CALLED);
    tells(A, 'axios, that a package nothing loads asks for', { ...through, 'src/a.js': 'export const f = 1;\n' }, /^warning .*sheets, which asks for it too, is loaded by no code that runs either/);
    const { askers } = await import('../lib/package-use.js');
    const by = (file, text) => [...(askers(file, text).get('axios') ?? [])].join();
    ok('package use: who asks for a package, in a lockfile of yarn and of pnpm', by('yarn.lock', 'axios@^1.0.0:\n  version "1.11.0"\n\n"@a/sheets@^1.0.0":\n  version "1.0.0"\n  dependencies:\n    axios "^1.0.0"\n') === '@a/sheets' && by('pnpm-lock.yaml', "packages:\n\n  axios@1.11.0:\n    resolution: {}\n\nsnapshots:\n\n  '@a/sheets@1.0.0':\n    dependencies:\n      axios: 1.11.0\n") === '@a/sheets');
    tells(A, 'axios, in a lockfile of pnpm, that a loaded package asks for', { 'package.json': through['package.json'], 'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n\n  axios@1.11.0:\n    resolution: {}\n\n  sheets@1.0.0:\n    resolution: {}\n\nsnapshots:\n\n  sheets@1.0.0:\n    dependencies:\n      axios: 1.11.0\n", 'src/a.js': "import 'sheets';\n" }, CALLED);

    const J = (more) => ({ 'package.json': '{"name":"told","private":true,"dependencies":{"jsonwebtoken":"^8.5.1"}}', 'package-lock.json': lock({ 'node_modules/jsonwebtoken': { version: '8.5.1' } }), ...more });
    const signs = "const jwt = require('jsonwebtoken');\nexports.f = (u) => jwt.sign({ id: u.id }, process.env.SECRET);\n";
    tells(A, 'an advisory on pairs of keys, where a shared secret signs', J({ 'src/a.js': signs }), /^warning .*it only concerns tokens signed with a pair of keys.*tokens are handled at src\/a\.js:1/);
    tells(A, 'the same advisory, where a pair of keys signs', J({ 'src/a.js': signs.replace('SECRET)', "SECRET, { algorithm: 'RS256' })") }), /^error /);
    tells(A, 'the same advisory, where the key is a private one by its name', J({ 'src/a.js': signs, '.env.example': 'JWT_PRIVATE_KEY=\n' }), /^error /);

    const desk = (pkg) => ({ 'package.json': JSON.stringify({ name: 'told', private: true, ...pkg }), 'package-lock.json': lock({ 'node_modules/next': { version: '14.2.24', dev: true } }) });
    tells(A, 'next, that a desktop app is built with', desk({ main: 'electron/main.js', devDependencies: { next: '14.2.24', electron: '43.0.0' } }), /^warning .*package\.json lists next under devDependencies and starts a desktop app/);
    tells(A, 'next under devDependencies of a site', desk({ main: 'index.js', devDependencies: { next: '14.2.24' } }), /^error /);
    tells(A, 'next, that the desktop app ships', desk({ main: 'electron/main.js', dependencies: { next: '14.2.24' }, devDependencies: { electron: '43.0.0' } }), /^error /);
  }

  {
    const R = 'secret-in-repo';
    const { generateKeyPairSync } = await import('node:crypto');
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).trim().split('\n');
    const url = (password, user = 'shop') => ({ 'config/db.js': `module.exports = 'mongodb+srv://${user}:${password}@shop.a1b2c.mongodb.net/shop';\n` });
    ok(`${R} tells: nothing of an address whose password is a name in angle brackets`, !told(R, url('<password>', '<username>')).length);
    tells(R, 'an address with a name in angle brackets beside a password', url('kR7xQ2mVb9Lp', '<username>'), /^error .*can connect to the database/);
    tells(R, 'a password with angle brackets in it', url('kR7<x>Q2mVb9Lp'), /^error /);

    const job = (name, run) => `  ${name}:\n    runs-on: ubuntu-latest\n    env:\n      SIGNING_KEY: |\n${pem.map((l) => `        ${l}`).join('\n')}\n    steps:\n      - name: Go\n        run: ${run}\n`;
    const flow = (jobs) => ({ '.github/workflows/a.yml': `name: a\non: push\njobs:\n${jobs}` });
    tells(R, 'a private key given to a job that runs tests', flow(job('check', 'npm test')), /^info Check by hand: .*given to the job check of a CI workflow, which runs tests \(\.github\/workflows\/a\.yml:13\)/);
    tells(R, 'one given to a job that deploys, beside one that runs tests', flow(`${job('ship', './deploy.sh')}  check:\n    steps:\n      - run: npm test\n`), /^error /);
    tells(R, 'one given to a job that runs tests and deploys', flow(job('ship', 'npm test && ./deploy.sh')), /^error /);

    tells(R, 'one given to a job that tests and puts a report on GitHub Pages', flow(`${job('ship', 'npm test')}      - name: Publish the report to GitHub Pages\n        uses: a/pages-deploy-action@v4\n`), /^info .*which runs tests/);
    // A key whose random letters happen to spell ssh or scp, which is about four in a thousand.
    const fresh = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).trim().split('\n');
    let spells = fresh();
    while (!/ssh|scp/i.test(spells[1])) spells = fresh();
    const spelt = (run, { key = spells.map((l) => `        ${l}`).join('\n'), beside = '' } = {}) => flow(`  check:\n    runs-on: ubuntu-latest\n    env:\n      SIGNING_KEY: |\n${key}\n${beside}    steps:\n      - name: Go\n        run: ${run}\n`);
    tells(R, 'a key that spells a word of shipping, given to a job that only tests', spelt('npm test'), /^info .*which runs tests/);
    tells(R, 'the same key, given to a job that tests and copies the app over ssh', spelt('npm test && ssh shop.example.com ./start'), /^error /);
    tells(R, 'the same key, with the word in the line after it', spelt('npm test', { beside: '      SSH_HOST: shop.example.com\n' }), /^error /);
    tells(R, 'the same key, with the word in a remark between its lines', spelt('npm test', { key: [spells[0], '# the key for ssh', ...spells.slice(1)].map((l) => `        ${l}`).join('\n') }), /^error /);
    tells(R, 'the same key on one line, given to a job that only tests', spelt('npm test', { key: `        ${spells.join('\\n')}` }), /^info .*which runs tests/);
    tells(R, 'the same key on one line, with the word beside it', spelt('npm test', { key: `        ${spells.join('\\n')} # for ssh` }), /^error /);
    // The first key never ends, so what stands after it is no part of it.
    const plain = (() => { let k = fresh(); while (/ssh|scp/i.test(k[1])) k = fresh(); return k; })();
    const open = plain.slice(0, -1).map((l) => `        ${l}`).join('\n');
    tells(R, 'a key with no end, before a step that deploys and a second key', flow(`  check:\n    runs-on: ubuntu-latest\n    env:\n      SIGNING_KEY: |\n${open}\n    steps:\n      - run: npm test\n      - run: |\n          deploy\n        env:\n          OTHER: |\n${plain.map((l) => `            ${l}`).join('\n')}\n`), /^error /);
    tells(R, 'one given to a job that tests, puts a report on GitHub Pages and copies the app to a server', flow(`${job('ship', 'npm test')}      - uses: a/pages-deploy-action@v4\n      - run: scp -r dist a@shop.example.com:/srv # not GitHub Pages\n`), /^error /);
    const env = (line) => ({ '.env': `${line}\n` });
    ok(`${R} tells: nothing of a JDBC address with no password`, !told(R, env('DATABASE_URL=jdbc:postgresql://db.shop.example.com:5432/shop')).length);
    tells(R, 'one with a password', env('DATABASE_URL=jdbc:postgresql://db.shop.example.com:5432/shop?user=a&password=kR7xQ2mVb9Lp'), /sets DATABASE_URL|connection string/);
    tells(R, 'words that ask to be changed', env('JWT_SECRET=dev-jwt-secret-change-me-in-production'), /^info .*reads like one left there to be filled in/, /own machine/);
    tells(R, 'random letters beside such words', env('JWT_SECRET=change-me-kR7xQ2mVb9Lp4'), /sets JWT_SECRET/, /left there to be filled in/);

    const set = (value) => `SIGNING_KEY="${value}"\n`;
    tells(R, 'a private key in an example file', { '.env.example': set(pem.join('\\n')) }, /^warning .*an example to copy.*Leave the value empty there/, /add the file to|git rm/);
    tells(R, 'a private key in an environment file', { '.env.production': set(pem.join('\\n')) }, /^error /);
    tells('live-key-in-tests', 'its own reason, where it is left to a person', { 'test/a.test.js': `const key = 'sk_live_${'aB3xK9'.repeat(4)}Zq';\n` }, /^info .*whether this one was ever issued was not seen/, /reports of this check/, { measured: true });
    tells('dockerfile-copies-env', 'its own reason, where it is left to a person', { Dockerfile: 'FROM node:24\nCOPY . .\n', '.env.test': 'API_TOKEN=aB3xK9aB3xK9\n' }, /^info .*what the values in \.env\.test open/, /reports of this check/, { measured: true });
    tells('auth-implicit-flow', 'that the code works in one browser only', { 'src/a.js': "import { createClient } from '@supabase/supabase-js';\nexport const s = createClient(u, k, { auth: { flowType: 'implicit' } });\n" }, /only in the browser that asked/);
    const stripe = (mode) => `STRIPE_SECRET_KEY=sk_${mode}_KERCKHOFFSFIXTURENOTAKEY0123\n`;
    tells(R, 'a test-mode key', { '.env': stripe('test') }, /^warning .*in the test account alone/);
    tells(R, 'a live key', { '.env': stripe('live') }, /^error /, /test account/);
    tells(R, 'a live key in an example file', { '.env.example': stripe('live') }, /^error .*leave the value empty in the example file/, /add the file to|git rm/);
  }

  const H = 'csp-missing';
  const page = { 'pages/login.js': "export default () => fetch('/login', { method: 'POST' });\n" };
  tells(H, 'a config with rewrites and no headers()', { ...page, 'next.config.js': "module.exports = {\n  async rewrites() { return [{ source: '/api/:p*', destination: 'https://a.example/:p*' }]; },\n};\n" }, /^warning .*next\.config\.js sets no Content-Security-Policy, as it has no headers\(\)/, /header configuration|looked in/);
  tells(H, 'a config with headers() that sets others', { ...page, 'next.config.js': "module.exports = {\n  async headers() { return [{ source: '/:path*', headers: [{ key: 'X-A', value: '1' }] }]; },\n};\n" }, /^warning .*next\.config\.js sets no Content-Security-Policy, and no other/, /has no headers/);
  const policy = (value) => ({ 'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value }] }] }), 'login.html': '<html><form method="post" action="/login"></form></html>' });
  tells(H, "plugins kept to the site by default-src 'self'", policy("default-src 'self'; base-uri 'self'"), /^info Check by hand: .*plugins load from this site alone, by its default-src/, /from elsewhere|<base>/);
  tells(H, 'plugins from anywhere', policy("script-src 'self'; base-uri 'self'"), /^warning .*a plugin that an injection adds can load from elsewhere/, /<base>/);
  const sent = (value) => ({ 'login.html': '<html><form method="post" action="/login"></form></html>', 'src/a.js': `import express from 'express';\nconst app = express();\napp.use((req, res, next) => { res.setHeader('Content-Security-Policy', ${value}); next(); });\napp.listen(3000);\n` });
  const panel = (dir) => ({ [`${dir}/package.json`]: '{"dependencies":{"next":"^16.0.0"}}', [`${dir}/next.config.js`]: "module.exports = {\n  async rewrites() { return [{ source: '/api/:p*', destination: 'https://a.example/:p*' }]; },\n};\n", [`${dir}/pages/login.js`]: page['pages/login.js'] });
  const off = { 'public/index.html': '<html><form method="post" action="/login"></form></html>', 'src/app.js': "import Fastify from 'fastify';\nimport helmet from '@fastify/helmet';\nconst app = Fastify();\napp.register(helmet, { contentSecurityPolicy: false });\napp.listen({ port: 3000 });\n" };
  const apart = told(H, { ...off, ...panel('panel') }, { measured: true });
  ok(`${H} tells: a config without a policy is not told as the same as helmet() told to send none`, apart.length === 2 && !apart.some((f) => /The same is so/.test(f.message)), apart.map((f) => f.message).join(' // '));
  const both = told(H, { ...panel('panel'), ...panel('shop') }, { measured: true });
  ok(`${H} tells: two configs without a policy are told as one`, both.length === 1 && /The same is so at 1 more place/.test(both[0].message), both.map((f) => f.message).join(' // '));
  tells(H, 'a policy of texts joined by +', sent(`"default-src 'self'; " + "script-src 'self' 'nonce-" + (req.nonce ?? '') + "'"`), /a <base> tag that an injection adds can point the scripts of the page at another site/, /a list of hosts only/);
  ok(`${H} tells: nothing of a joined policy whose last text closes it`, !told(H, sent(`"default-src 'self'; " + "object-src 'none'; base-uri 'none'"`)).length);
  tells(H, 'a policy with a part that is not written out', sent(`"default-src 'self'; " + more`), /^info .*to a value that is not written out there/, /without object-src/);
  const hono = (path, over = '', { before = '', last = 'export default app;', file = 'src/index.js', use = 'app.use' } = {}) => ({ 'public/index.html': '<html><form method="post" action="/login"></form></html>', [file]: `import { Hono } from 'hono';\nconst POLICY = ["default-src 'self'", "object-src 'none'", "base-uri 'none'"].join('; ');\nconst app = new Hono();\n${before}${use}('${path}', async (c, next) => { await next(); ${over}c.header('Content-Security-Policy', POLICY); });\n${last}\n`, 'test/a.test.js': "import express from 'express';\nexpress().listen(0);\n" });
  tells(H, 'a policy put on some answers', hono('/files/*'), /a page with no Content-Security-Policy of its own\..*src\/index\.js:4 sets one/, /nothing .*sets one for it/);
  for (const [how, files] of [
    ['that a middleware sets', hono('*')],
    ['after a middleware that may answer first', hono('*', '', { before: "app.use('*', gate);\n" })],
    ['under a condition', hono('*', "if (c.req.query('x')) ")],
    ['behind an &&', hono('*', "c.req.query('x') && ")],
    ['after an early return', hono('*', "if (c.req.query('x')) return; ")],
    ['in a middleware that is added under an if', hono('*', '', { before: 'if (process.env.STRICT) ' })],
    ['in a middleware that is added in a block', hono('*', '', { use: 'if (process.env.STRICT) { app.use', last: '}\nexport default app;' })],
    ['in a middleware that is added behind an &&', hono('*', '', { before: 'process.env.STRICT && ' })],
    ['in a middleware that is added after a route', hono('*', '', { before: "app.get('/', (c) => c.html(page));\n" })],
    ['in an app that another mounts', hono('*', '', { file: 'src/routes/admin.js' })],
  ]) tells(H, `a policy ${how} is on some answers`, files, /^info Check by hand: .*:\d+ sets one, and whether every answer gets it was not seen/);
  const node = (head) => `import { createServer } from 'node:http';\ncreateServer((req, res) => { ${head}res.end('{}'); }).listen(3000);\n`;
  const stub = { 'test/stub.test.js': node('') };
  const named = { ...stub, 'src/site.js': "import { Hono } from 'hono';\nconst app = new Hono();\napp.get('/a', (c) => { c.header('X-Content-Type-Options', 'nosniff'); return c.text('a'); });\n" };
  tells('nosniff', "a test's server, where the app's own code sets the header on one answer", named, /^info /);
  const all = { ...stub, 'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] }] }) };
  const beside = { ...stub, 'src/app.js': "import { Hono } from 'hono';\nconst app = new Hono();\napp.use('*', async (c, next) => { await next(); c.header('X-Content-Type-Options', 'nosniff'); });\nexport default app;\n" };
  tells('nosniff', "a test's server, where the app's own middleware sets the header", beside, /test\/stub\.test\.js:2 sets no .* and src\/app\.js:3 sets one.*by its path it is a test/);
  ok("nosniff tells: nothing of a test's server, where the app's own settings send the header with all", !told('nosniff', all).length);
  tells('nosniff', "a test's server, where no code of the app does", stub, /The server at test\/stub\.test\.js:2 sets no X-Content-Type-Options, and no other file that was read sets one/, /The project sets no/);

  {
    const hsts = (value) => ({ 'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Strict-Transport-Security', value }] }] }) });
    tells('hsts', 'a period of one day', hsts('max-age=86400'), /^warning .*max-age=86400 \(1 day\), under the year .*Whoever comes back within that time is protected/, /1 days/);
    tells('hsts', 'a period of nothing', hsts('max-age=0'), /^error .*tells browsers to forget/);
    tells('hsts', 'no period', hsts('includeSubDomains'), /^error .*no max-age, so browsers ignore it/);

    const W = 'view-bypasses-rls';
    const view = (query) => ({ 'supabase/config.toml': '[auth]\nenable_signup = true\n', 'supabase/migrations/20260101000000_a.sql': `create table public.notes (id uuid primary key, topic_id uuid, user_id uuid, status text, hidden boolean, email text, body text);\nalter table public.notes enable row level security;\ncreate view public.shown as ${query};\n` });
    tells(W, 'totals for each group', view('select n.topic_id, (count(*))::integer as total from public.notes n group by n.topic_id'), /^error /);
    tells(W, 'chosen rows', view("select id, body from public.notes n where ((n.status = 'published'::text) and (n.body is not null))"), /^info .*can read every row it returns: id, body, of the rows its own where lets through\. Where that is not meant for everyone, recreate.*asks for what is published/);
    tells(W, 'chosen rows of no published kind', view("select id, body from public.notes n where n.status = 'open'"), /^error .*id, body, of the rows its own where/);
    tells(W, 'published rows with an address of somebody in them', view("select id, email from public.notes n where n.status = 'published'"), /^error /);
    tells(W, 'totals of chosen rows', view("select n.topic_id, (count(*))::integer as total from public.notes n where n.status = 'open' group by n.topic_id"), /^info .*gives out totals/);
    tells(W, 'chosen rows beside a total, with no group', view("select id, (select count(*) from public.notes) as n from public.notes where status = 'open'"), /^error /);
    tells(W, 'chosen rows with all columns', view("select * from public.notes where status = 'published'"), /^error .*the columns its query selects, of the rows/);
    tells(W, 'every row', view('select id, body from public.notes'), /^error /);
    tells(W, 'a where inside a part of it alone', view('select id, (select count(*) from public.notes x where x.hidden) as n from public.notes'), /^error /);
    tells(W, 'chosen rows and a union with all', view("select id, body from public.notes where status = 'published' union select id, body from public.notes"), /^error /);
    tells(W, 'chosen accounts', view("select id, email from auth.users where email is not null"), /^error /);

    const C = 'privilege-column-writable';
    const grants = (asks) => ({ 'supabase/config.toml': '[auth]\nenable_signup = true\n', 'supabase/migrations/20260101000000_a.sql': `create table public.user_roles (id uuid primary key, user_id uuid, role text);\nalter table public.user_roles enable row level security;\ncreate function public.is_boss() returns boolean language sql security definer as $$ select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'super_admin'); $$;\ncreate function public.is_here() returns boolean language sql security definer as $$ select exists (select 1 from public.user_roles where user_id = auth.uid()); $$;\ncreate policy "give" on public.user_roles for insert to authenticated with check ((select ${asks}() as "${asks.split('.')[1]}"));\n` });
    ok(`${C} tells: nothing where the policy asks for an admin by a call with a name given to its answer`, !told(C, grants('public.is_boss')).length);
    tells(C, 'a call written the same way that asks for no right', grants('public.is_here'), /^error .*lets authenticated insert/);

    const F = 'firebase-open-rules';
    const poems = (comment, allow = 'read', path = 'poems/{id}') => ({ 'firestore.rules': `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /${path} {\n${comment}      allow ${allow}: if true;\n    }\n  }\n}\n` });
    tells(F, 'a read under a comment that says everyone may', poems('      // Anyone can read poems.\n'), /^error .*The comment at firestore\.rules:5 says "Anyone can read poems\.", and a comment holds nobody back/);
    tells(F, 'a read with no comment', poems(''), /^error /);
    tells(F, 'a read under a comment of something else', poems('      // Poems, by id.\n'), /^error /);
    tells(F, 'a read that is open for now', poems('      // Anyone can read, for now. TODO close this.\n'), /^error /);
    for (const c of ['Anyone signed in can read.', 'Anyone can read if they are a member.', 'Only the owner. Anyone can read.', 'Anyone can read for now.']) tells(F, `a read under the comment: ${c}`, poems(`      // ${c}\n`), /^error /, /The comment at/);
    tells(F, 'a read under two lines of comment', poems('      // Signed in users only.\n      // Anyone can read.\n'), /^error /, /The comment at/);
    tells(F, 'a write under such a comment', poems('      // Anyone can read and write poems.\n', 'read, write'), /^error /);
  }

  {
    const N = 'nosniff';
    const own = (how, name = 'test/a.test.js') => ({ [name]: `import { createServer } from 'node:http';\nconst s = createServer((req, res) => res.end('{}'));\n${how}\n` });
    const nothing = (check, name, files) => { const all = told(check, files); ok(`${check} tells: nothing of ${name}`, !all.length, all.map((f) => f.message).join(' | ')); };
    nothing(N, 'a server inside a test, on a port the system picks', own('s.listen(0, () => {});'));
    nothing(N, 'the same, with the port in an object', own('s.listen({ port: 0 });'));
    nothing(N, 'a server inside a test, for this machine alone', own("s.listen(4100, '127.0.0.1');"));
    nothing(N, 'a server inside a test that never listens', own(''));
    tells(N, 'a server of a test that it hands on', own('export default s;'), /test\/a\.test\.js:2/);
    tells(N, 'two servers of a test, one on a port of its own', own('s.listen(0); t.listen(3000);'), /test\/a\.test\.js:2/);
    tells(N, 'the same server in the app', own('s.listen(0);', 'src/a.js'), /src\/a\.js:2/);
    const both = (by) => ({ 'src/a.js': `import { request } from 'node:http';\nimport { createServer } from '${by}';\ncreateServer((c) => c.end()).listen(3000);\n` });
    nothing(N, 'a server of plain sockets', both('node:net'));
    tells(N, 'a server of HTTP, written the same way', both('node:https'), /src\/a\.js:3/);

    const site = { 'public/index.html': '<html><form method="post" action="/login"></form></html>', 'src/a.js': node('') };
    tells(H, 'a policy in the settings of SvelteKit', { ...site, 'svelte.config.js': "export default { kit: {\n  csp: { directives: { 'script-src': ['self'] } },\n} };\n" }, /^info .*svelte\.config\.js:2 sets one/);
    tells(H, 'settings of SvelteKit without one', { ...site, 'svelte.config.js': 'export default { kit: {} };\n' }, /no other file that was read sets one/);
    tells(H, 'a policy put in a table of headers by its name', { ...site, 'src/b.js': "export const add = (headers) => { headers['Content-Security-Policy'] = made(); };\n" }, /^info .*src\/b\.js:1 sets one/);

    const list = (value, before = '') => ({ ...page, 'next.config.js': `${before}module.exports = {\n  async headers() { return [{ source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: ${value} }] }]; },\n};\n` });
    tells(H, 'a policy of a joined list', list(`["default-src 'self'", "script-src 'self' 'unsafe-inline'"].join('; ')`), /^warning .*without object-src 'none' or base-uri 'none'/, /not written out/);
    tells(H, 'the same under a name', list('POLICY', `const POLICY = ["default-src 'self'", "img-src *"].join('; ');\n`), /without object-src/, /not written out/);
    tells(H, 'a list with a part that is not written out', list("[\"default-src 'self'\", more].join('; ')"), /^info .*to a value that is not written out there/);
    tells(H, 'a name that is given two values', list('POLICY', "let POLICY = \"default-src 'self'\";\nPOLICY = more;\n"), /^info .*not written out there/);
    nothing(H, 'a joined list that closes the page', list(`["default-src 'self'", "object-src 'none'", "base-uri 'none'"].join('; ')`));

    const two = (more) => ({ ...site, 'src/a.js': `import express from 'express';\nconst app = express();\napp.use((req, res, next) => { res.setHeader('Content-Security-Policy', "script-src 'unsafe-inline'"); next(); });\n${more}` });
    tells('csp-unsafe', 'a policy beside another', two("app.use((req, res, next) => { res.setHeader('Content-Security-Policy', \"default-src 'self'\"); next(); });\n"), /^info .*src\/a\.js:4 sets another policy/);
    tells('csp-unsafe', 'a policy alone', two(''), /^warning /);

    const kit = (call) => ({ 'src/a.js': `import { createServer } from 'node:http';\nexport class App {\n  start() { createServer((req, res) => this.page(req, res)).listen(3000); }\n  page(req, res) { res.type('text/html'); return ${call}; }\n}\n` });
    tells(H, 'a library that sends the page its caller names', kit('this.render(path, res)'), /^info .*src\/a\.js:4 sends a page that its caller names/);
    tells(H, 'an app that sends a page of its own', kit("res.render('home')"), /^warning /);
  }

  const U = 'secret-in-url';
  const at = (text, more = {}) => ({ 'src/a.js': `${text}\n`, ...more });
  tells(U, 'a request that the server makes', at('export const ask = async (q) => { const r = await fetch(`https://a.example/v1?q=${q}&apikey=${process.env.MAPS_KEY}`); return r.json(); };'), /^info .*into the URL of a request.*takes a key in the address alone|^info .*take a key in the address alone/, /history|Referer/);
  tells(U, 'the same with a secret that OAuth keeps out of addresses', at('export const ask = async (code) => { const r = await fetch(`https://a.example/token?code=${code}&client_secret=${process.env.OAUTH_SECRET}`); return r.json(); };'), /^warning .*into the URL of a request.*RFC 6749/, /history|Referer/);
  const asked = (variable) => given(`process.env.${variable}`);
  const given = (value) => at(`const API_KEY = ${value};\nexport const ask = async () => { const url = new URL('https://a.example/v1');\nurl.searchParams.set('key', API_KEY);\nreturn fetch(url); };`);
  tells(U, 'a key that the page has anyway', asked('NEXT_PUBLIC_MAPS_API_KEY'), /^info .*puts the value of API_KEY .*its variable NEXT_PUBLIC_MAPS_API_KEY has a prefix that builds it into the page/, /the secret in API_KEY/);
  tells(U, 'the same, read the way Vite gives it', given('import.meta.env.VITE_MAPS_API_KEY'), /its variable VITE_MAPS_API_KEY has a prefix/);
  for (const value of ['process.env.MAPS_SECRET ?? import.meta.env.VITE_MAPS_API_KEY', 'process.env.NEXT_PUBLIC_MAPS_API_KEY || process.env.MAPS_SECRET', 'open(process.env.NEXT_PUBLIC_MAPS_API_KEY)', 'process.env.NEXT_PUBLIC_MAPS_API_KEY.concat(secret)', 'process.env.NEXT_PUBLIC_MAPS_API_KEY\n  ?? process.env.MAPS_SECRET', 'on ? process.env.NEXT_PUBLIC_MAPS_API_KEY : process.env.MAPS_SECRET']) tells(U, `a key set to ${value.replace(/\s+/g, ' ')}`, given(value), /puts the (?:secret in|value of) API_KEY/, /builds it into the page/);
  const login = (first, second) => ({ 'src/login.tsx': `export function Login({ email, other }) {\n  return (<div>\n    <a href=${first}>Open</a>\n    <Link to=${second}>Forgot</Link>\n  </div>);\n}\n` });
  const asks = '{`/forgot?email=${encodeURIComponent(email)}`}';
  for (const other of ['{other}', '"/help"']) tells('pii-in-url', `a link to ${other} above the address`, login(other, asks), /src\/login\.tsx:4 puts an email address/, /sends the visitor's browser there/);
  tells('pii-in-url', 'a link to the address itself', login(asks, '"/help"'), /src\/login\.tsx:3 puts an email address.*Line 3 sends the visitor's browser there/);
  tells(U, 'the same key under a name of the server', asked('MAPS_API_KEY'), /puts the secret in API_KEY/, /builds it into the page/);
  tells(U, 'a page the visitor is sent to', at("app.get('/cb', async (c) => { const { token } = await signIn(c); return c.redirect(`${site}/home?token=${token}`); });"), /^error .*line 1 sends the visitor's browser there.*history/, /Referer/);
  tells(U, 'a token made anew for one link', at("export function open(user) {\n  const token = randomBytes(24).toString('hex');\n  waiting.set(token, user.id);\n  return { url: `${site}/app/from-phone?token=${token}` };\n}"), /^info .*line 2 makes the token anew/);
  tells(U, 'a token that the file did not make', at("export function open(user) {\n  const token = user.token;\n  return { url: `${site}/app/from-phone?token=${token}` };\n}"), /^error /);
  const keyed = (line) => at(`${line}\nexport const ask = (apiKey) => { const url = new URL(base);\nurl.searchParams.set('apikey', apiKey);\nreturn url; };`);
  tells(U, 'a key in an address that a function gives back', keyed(''), /^info .*whether this one takes it another way cannot be read from the code/);
  tells(U, 'the same key, which the file also sends in a header', keyed("export const other = (apiKey) => fetch(base, { headers: { 'x-api-key': apiKey } });"), /^error /);
  tells(U, 'a key in the address of a POST', at("export const ask = (accessToken, body) => fetch(`${BASE}/v2/orders?access_token=${accessToken}`, { method: 'POST', body });"), /^info .*cannot be read from the code/);
  tells(U, "a key in the address of the project's own server", at("export const ask = (accessToken) => fetch(`/api/orders?access_token=${accessToken}`, { method: 'POST' });"), /^error /);
  const pass = (scheme) => at(`export const open = (token) => ({ url: \`\${${scheme}}://oauth?\${new URLSearchParams({ token })}\` });`);
  tells(U, 'a pass in an address that begins with the scheme of an app', pass('APP_SCHEME'), /^info .*into an address that opens an app.*begins with APP_SCHEME/, /proxies write/);
  tells(U, 'the same behind a protocol', pass('PROTOCOL'), /^error /);
  const down = (line) => ({ 'src/Page.jsx': `export function Page() {\n  const [params] = useSearchParams();\n  ${line}\n  return fetch(\`/files?token=\${token}\`);\n}\n` });
  tells(U, "a token that the page's own address brought", down("const token = params.get('token');"), /^info .*line 3 reads it from an address/);
  tells('pii-in-url', "an email that the page's own address brought", { 'src/Page.jsx': down("const email = params.get('email');")['src/Page.jsx'].replace('token=${token}', 'email=${email}') }, /^info .*line 3 reads it from an address/);
  tells('pii-in-url', 'an email from a form', { 'src/Page.jsx': down("const email = form.get('email');")['src/Page.jsx'].replace('token=${token}', 'email=${email}') }, /^warning /);
  tells(U, 'a token from elsewhere', down("const token = params.get('token') ?? session.token;"), /^error /);
  tells(U, 'a token that a store holds', down("const token = store.get('token');"), /^error /);
  const seen = (name) => at(`export const show = (video, token) => { const ${name} = new URL(video.path, base);\n${name}.searchParams.set('token', token);\nreturn { ${name}: ${name}.toString() }; };`);
  tells(U, 'a token in the address of a picture', seen('thumbnailUrl'), /^info .*added to thumbnailUrl, by its name the address of a picture/);
  tells(U, 'a token in another address', seen('homeUrl'), /^error /);
  const none = (name, files) => { const all = told(U, files); ok(`${U} tells: nothing of ${name}`, !all.length, all.map((f) => f.message).join(' | ')); };
  tells(U, 'an otpauth address in two pieces', at("const uri = `otpauth://totp/${encodeURIComponent(label)}` + `?secret=${secret}` + `&digits=6`;"), /^info .*into an address that opens an app/, /proxies write|history/);
  none('a form that is the body of a request', at("fetch(url, { method: 'POST', body: `username=a&password=${PASSWORD}` });"));
  tells(U, 'a form whose use is not seen', at('const form = { body: `username=a&password=${PASSWORD}` };'), /^info .*whether that is sent as a body or joined to an address was not followed/);
  none("the key of Google's map in a page", at('script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&loading=async`;'));
  tells(U, "a session's token in the address of Google's map", at('script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&state=1&token=${sessionToken}`;'), /src\/a\.js:1 puts .*sessionToken/);
  tells(U, "a key in the address of another service of Google's maps", at('export const find = (q) => fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${q}&key=${process.env.MAPS_API_KEY}`);'), /src\/a\.js:1 puts .*MAPS_API_KEY/);
  tells(U, 'a form for a body that carries an address', at("fetch(url, { method: 'POST', body: `https://a.example/?password=${PASSWORD}` });"), /src\/a\.js:1 puts .*PASSWORD/);
  const message = (kind) => at(`agent.send({ ${kind}method: 'ask', params: { email: user.email } });`, { 'package.json': '{"name":"told","dependencies":{"axios":"1.20.0"}}' });
  ok('pii-in-url tells: nothing of the params of a message', !told('pii-in-url', message("jsonrpc: '2.0', ")).length);
  tells('pii-in-url', 'the same object with no sign of a message', message(''), /^info .*src\/a\.js:1 /);
  none('the params of a message', at("agent.send({ jsonrpc: '2.0', method: 'session/prompt', params: { sessionId, prompt } });", { 'package.json': '{"name":"told","dependencies":{"axios":"1.20.0"}}' }));
  tells(U, 'the params of a method, where a client that reads params is installed', at("bot.ask({ method: 'sendMessage', params: { token } });", { 'package.json': '{"name":"told","dependencies":{"axios":"1.20.0"}}' }), /^info .*no HTTP call was seen to take that object/);
  tells(U, 'params, where code of the project makes a query of such an object', at('ask({ params: { token } });', { 'src/ask.js': 'export const ask = ({ params }) => fetch(`/a?${new URLSearchParams(params)}`);\n' }), /src\/a\.js:1 puts .*in an object called params/);
  tells(U, 'a path parameter', at('callRoute(getRoute, { params: { token } });'), /^info .*no HTTP call was seen to take that object, which callRoute\(\) is given/);
  tells(U, 'the secret of an authenticator app in a form of its own', at('const params = new URLSearchParams({ secret, issuer });\nexport const uri = `otpauth://totp/a?${params.toString()}`;'), /^info .*into an address that opens an app/, /proxies write|history/);
  for (const [how, use] of [
    ['in its query', 'const img = `https://draw.example/?data=${encodeURIComponent(uri)}`;'],
    ['by searchParams', "const img = new URL('https://draw.example/');\nimg.searchParams.set('data', uri);"],
    ['in its path', 'const img = `https://draw.example/${encodeURIComponent(uri)}`;'],
    ['by params', "client.get('https://draw.example/', { params: { data: uri } });"],
  ]) tells(U, `an otpauth address that a service is sent ${how}`, at(`const uri = \`otpauth://totp/a?secret=\${secret}\`;\n${use}`), /src\/a\.js:1 puts .*whether a service that draws its code is sent it too was not followed/);
  tells(U, 'a kit that only tests load', { 'kit/routes.js': "import { it } from 'vitest';\nit('a', () => fetch(`/api/me?token=${token}`));\n" }, /^info .*kit\/routes\.js:1 imports a test runner/);
  tells(U, 'a fake that only a test imports', { 'src/testing/fake.js': 'export const ask = () => fetch(`/api/me?token=${token}`);\n', 'src/a.test.js': "import { it } from 'node:test';\nimport { ask } from './testing/fake.js';\nit('a', ask);\n" }, /^info .*src\/a\.test\.js:1 imports a test runner/);
  tells(U, 'the same file, which the app imports too', { 'src/testing/fake.js': 'export const ask = () => fetch(`/api/me?token=${token}`);\n', 'src/a.test.js': "import { it } from 'node:test';\nimport { ask } from './testing/fake.js';\nit('a', ask);\n", 'src/main.js': "import { ask } from './testing/fake.js';\nask();\n" }, /^error /);
  tells('pii-in-url', 'a page that asks for a code', at("app.post('/register', (c) => c.redirect(`/verify?email=${encodeURIComponent(email)}`));"), /name a step such as confirming an account/, /used once|Referer/);
  tells('pii-in-url', 'a request to another server', at('export const find = async (email) => { const r = await fetch(`${base}/people?email=${email}`); return r.json(); };'), /^warning .*the address of a request/, /history|Referer/);
  tells('known-vuln-dependency', 'what the table of its own covers', pinned, /only Kerckhoffs's own table was looked in\. It holds the critical and high advisories for axios, next.*other packages were not checked/);

  const V = 'known-vuln-dependency';
  const one = lock({ 'node_modules/left': { version: '1.0.0' } });
  const pnpm = "lockfileVersion: '9.0'\npackages:\n  left@1.0.0:\n    resolution: {}\n";
  tells(V, "npm's own command where npm wrote the lockfile", { 'package-lock.json': one }, /Run npm audit --json > audit\.json and name audit\.json in/, /osv-scanner/);
  tells(V, 'the folder to run it in', { 'web/package.json': '{"name":"web"}', 'web/package-lock.json': one }, /Run npm audit --json > audit\.json in web\/ and name web\/audit\.json in/);
  tells(V, 'no npm audit where pnpm wrote the only lockfile', { 'pnpm-lock.yaml': pnpm }, /Run osv-scanner --lockfile pnpm-lock\.yaml --format json > osv\.json and name osv\.json in/, /npm audit/);
  tells(V, 'nor where yarn did', { 'yarn.lock': '# yarn lockfile v1\n\nleft@^1.0.0:\n  version "1.0.0"\n' }, /osv-scanner --lockfile yarn\.lock/, /npm audit/);
  tells(V, 'nor where one of two is not of npm', { 'package-lock.json': one, 'api/pnpm-lock.yaml': pnpm }, /--lockfile package-lock\.json/, /npm audit/);
  for (const [dir, as] of [['-web', './-web/pnpm-lock.yaml'], ['web', 'web/pnpm-lock.yaml']]) {
    const all = told(V, { [`${dir}/pnpm-lock.yaml`]: pnpm });
    ok(`${V} tells: the folder ${dir} in the command`, all[0]?.message.includes(`osv-scanner --lockfile ${as} --format json`) && all[0].kerckhoffs.fix.note.includes(`--lockfile ${as} `), all[0]?.message);
  }
  for (const dir of ['$(touch x)', '`id`', "it's", 'a b', 'a&calc', '%PATH%', '@web', 'a\nb']) {
    const all = told(V, { [`${dir}/pnpm-lock.yaml`]: pnpm });
    ok(`${V} tells: no command for the folder ${JSON.stringify(dir)}`, /no command is written out/.test(all[0]?.message) && !/--lockfile/.test(all[0].message + all[0].kerckhoffs.fix.note), all[0]?.message);
  }
  tells(V, "no command for a folder of npm's with a command in its name", { '$(touch x)/package-lock.json': one }, /no command is written out/, /npm audit/);
  const bad = (name, to = '2.0.0') => told(V, { 'package-lock.json': lock({ [`node_modules/${name}`]: { version: '1.0.0' } }), 'audit.json': JSON.stringify({ advisories: { 1: { module_name: name, vulnerable_versions: '<2.0.0', patched_versions: `>=${to}`, severity: 'high', title: 'x', url: '', id: 1 } } }), 'kerckhoffs.config.json': '{"advisories":["audit.json"]}' })[0]?.kerckhoffs.fix.note ?? '';
  ok(`${V} tells: a package at a version, in the command`, bad('left').includes('npm install left@2.0.0;'), bad('left'));
  ok(`${V} tells: no command for a package whose name is none that npm allows`, bad('a$(touch x)').includes('with the package manager of the lockfile') && !bad('a$(touch x)').includes('npm install'), bad('a$(touch x)'));
  const { packageAt } = await import('../lib/shell.js');
  ok('shell: a package and a version are held to what npm allows', packageAt('@a/b', '1.2.3-rc.1') === '@a/b@1.2.3-rc.1' && packageAt('next') === 'next@latest' && [['a', '1.0.0&calc'], ['a', '$(id)'], ['--global', '1.0.0'], ['a b', '1.0.0'], ['@a', '1.0.0']].every(([n, v]) => packageAt(n, v) === null));
  const how = (file, text) => told(A, { [file]: text })[0]?.kerckhoffs.fix.note;
  ok(`${A} tells: the upgrade in the words of who wrote the lockfile`, /npm install next@/.test(how('package-lock.json', pinned['package-lock.json'])) && /\(pnpm add next@/.test(how('pnpm-lock.yaml', pnpm.replace('left@1.0.0', 'next@14.2.24'))) && /\(yarn add next@.*resolutions/.test(how('yarn.lock', '# yarn lockfile v1\n\nnext@^14.0.0:\n  version "14.2.24"\n')));

  const B = 'secret-build-arg';
  const image = (more) => ({ 'Dockerfile': `FROM postgres:17\nARG DB_PASSWORD\n${more}` });
  tells(B, 'an argument that only the program that starts reads', image('ENV POSTGRES_PASSWORD=${DB_PASSWORD}\n'), /^warning .*Dockerfile:3 writes it into the environment of the image as POSTGRES_PASSWORD.*when the container starts/, /--mount|RUN/);
  tells(B, 'an argument that a step of the build reads', image('RUN ./load.sh "$DB_PASSWORD"\n'), /^warning .*--mount=type=secret/, /when the container starts \(environment/);

  const J = 'jwt-unverified';
  const claims = "JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())";
  const fake = `export const who = (token) => ${claims}.sub;\n`;
  const run = "import { it } from 'node:test';\nimport { who } from './testing/who.js';\nit('a', () => who('a'));\n";
  tells(J, 'a fake that only a test imports', { 'src/testing/who.js': fake, 'src/a.test.js': run }, /^info .*src\/a\.test\.js:1 imports a test runner/);
  tells(J, 'a fake that a page names too', { 'src/testing/who.js': fake, 'src/a.test.js': run, 'src/App.vue': "<script setup>\nimport { who } from './testing/who.js';\n</script>\n" }, /^info /, /imports a test runner/);
  const handler = `import { it } from 'node:test';\nimport { GET } from './route.js';\nit('a', () => GET());\n`;
  const get = `export function GET(req) {\n  const token = req.headers.get('authorization');\n  return Response.json(${claims});\n}\n`;
  tells(J, 'a route that runs by its place, which only a test imports', { 'app/api/me/route.js': get, 'app/api/me/route.test.js': handler }, /^error app\/api\/me\/route\.js:3/);
  const other = { 'src/who.js': get, 'src/who.test.js': handler.replace('./route.js', './who.js') };
  tells(J, 'a file that a manifest starts', { ...other, 'package.json': '{"name":"told","scripts":{"start":"node src/who.js"}}' }, /^error src\/who\.js:3/);
  tells(J, 'a file whose folder is loaded', { ...other, 'load.js': "for (const f of readdirSync('./src')) await import(`./src/${f}`);\n" }, /^error src\/who\.js:3/);
  tells(J, 'a runner that a comment names', { 'src/who.js': `// from 'vitest'\n${get}` }, /src\/who\.js:4/);
  tells(J, 'a runner that a string names', { 'src/who.js': `const hint = "import { it } from 'vitest'";\n${get}` }, /src\/who\.js:4/);
  tells(J, 'a file that imports a runner, and that the app imports', { 'src/who.js': `import { it } from 'vitest';\n${get}`, 'src/start.js': "import { GET } from './who.js';\nGET();\n" }, /src\/who\.js:4/);
  tells(J, 'a file that a test names in a comment alone', { 'src/who.js': get, 'src/b.test.js': "import { it } from 'node:test';\n// import { GET } from './who.js'\n" }, /^error src\/who\.js:3/);
  tells(J, 'the same file, which the app imports too', { 'src/testing/who.js': fake, 'src/a.test.js': run, 'src/main.js': "import { who } from './testing/who.js';\nwho(x);\n" }, /\bsrc\/testing\/who\.js:1 reads a token's claims/);
  tells(J, 'a module of a server that takes no request', { 'src/idp.js': fake }, /^info Check by hand: .*never checks the signature\. Where nothing else has checked it.*no request was seen to bring this token/, /code of the page/);
  tells(J, 'the line where a token of the same name is verified', { 'src/a.js': `app.get('/me', async (req, res) => {\n  const token = req.headers.authorization;\n  await jwtVerify(token, key);\n  res.json(${claims});\n});\n` }, /^info .*a token of the same name is verified at src\/a\.js:3/);
  tells(J, 'a handler that takes the token of a request', { 'src/a.js': `app.get('/me', (req, res) => {\n  const token = req.headers.authorization;\n  res.json(${claims});\n});\n` }, /^error .*anyone can sign in as anyone/);

  const F = 'function-definer-exposed';
  const db = (args, returns, body) => ({ 'supabase/migrations/20260101000000_a.sql': `create table public.meals (id uuid primary key, owner text, token uuid, grams int);\nalter table public.meals enable row level security;\ncreate function public.f(${args}) returns ${returns} language sql security definer set search_path = '' as $$ ${body} $$;\n` });
  tells(F, 'counts and sums for everyone', db('', 'json', "select json_build_object('n', (select count(*) from public.meals), 'g', (select sum(grams) from public.meals))"), /^info .*Its body reads tables\..*answers with counts and sums/);
  tells(F, 'a count beside a name', db('', 'json', "select json_build_object('n', (select count(*) from public.meals), 'o', (select owner from public.meals limit 1))"), /^error .*can make it read the tables/, /write/);
  tells(F, 'a count for each name', db('', 'json', 'select json_object_agg(owner, n) from (select owner, count(*) as n from public.meals group by owner) x'), /^error /);
  tells(F, 'a row found by the token its caller brings', db('p_token text', 'void', 'delete from public.meals m where m.token::text = p_token'), /^info .*Its body writes to tables\..*by a token that its caller must bring/);
  const body = (b, args = 'p_token text') => db(args, 'void', b);
  tells(F, 'an argument named as the column, which is the column', db('token uuid', 'void', 'delete from public.meals where token = token'), /^error /);
  tells(F, 'the same behind the name of the table', db('token uuid', 'void', 'delete from public.meals m where m.token = token'), /^error /);
  tells(F, "the same behind the function's own name", db('token uuid', 'void', 'delete from public.meals m where m.token = f.token'), /^info .*by a token that its caller must bring/);
  for (const [how, files] of [
    ['a token, beside an insert', body('delete from public.meals m where m.token::text = p_token; insert into public.meals (owner) values (p_token)')],
    ['a token, beside a select of everything', body('update public.meals set grams = 0 where token::text = p_token; select count(owner) from public.meals')],
    ['a token or anything', body('delete from public.meals where (token::text = p_token or true)')],
    ['anything but the token', body('delete from public.meals where not (token::text = p_token)')],
    ['a token in a select inside', body('delete from public.meals where id in (select id from public.meals where token::text = p_token) or true')],
  ]) tells(F, `a row found by ${how}`, files, /^error /);
  for (const [how, q] of [
    ['a sum beside plain columns', "select json_build_object('n', count(*), 'o', owner) from public.meals group by owner"],
    ['a count over a window', "select json_build_object('n', (select count(*) over () from public.meals limit 1), 'o', (select max(owner) from public.meals))"],
    ['a count over each row', 'select count(*) over (partition by owner) from public.meals'],
    ['a count that a list stands beside', "select json_build_object('n', (select count(*) from public.meals), 'o', (select json_agg(owner) from public.meals))"],
    ['groups of one or more', 'select json_agg(owner) from (select owner from public.meals group by owner having count(*) > 0) x'],
  ]) tells(F, how, db('', 'json', q), /^error /);
  tells(F, 'the names of groups of three', db('', 'json', "select json_build_object('n', (select count(*) from public.meals), 'o', (select coalesce(json_agg(owner order by owner), '[]'::json) from (select owner from public.meals group by owner having count(*) >= 3) x))"), /^info .*answers with counts and sums/);
  const helped = (guard) => ({ 'supabase/migrations/20260101000000_a.sql': `create table public.meals (id uuid primary key, owner uuid);\ncreate function public.is_boss() returns boolean language plpgsql security definer set search_path = '' as $$ begin return exists (select 1 from public.meals where owner = auth.uid()); end $$;\ncreate function public.f() returns setof public.meals language plpgsql security definer set search_path = '' as $$ begin ${guard} return query select * from public.meals; end $$;\n` });
  const ofF = (files) => told(F, files).filter((f) => f.kerckhoffs.function === 'public.f').map((f) => f.message).join(' | ');
  for (const [guard, re] of [['if not public.is_boss() then return; end if;', /returns with nothing, and whom that turns away was not judged/], ["if not public.is_boss() then raise exception 'no'; end if;", /raises an error, and whom that turns away was not judged/], ["if public.is_boss() then raise notice 'yes'; end if;", /whether that stops anyone was not followed/]]) ok(`${F} tells: whether a body turns anyone away: ${guard}`, re.test(ofF(helped(guard))), ofF(helped(guard)));
  tells(F, 'a row found by its number', db('p_id uuid', 'void', 'delete from public.meals m where m.id = p_id'), /^error .*can make it write to the tables/);

  const D = 'debug-mode';
  const starts = (start, deps = '{}') => ({ 'package.json': `{"name":"told","private":true,"scripts":{"start":"${start}"},"dependencies":${deps}}` });
  tells(D, 'the command of a Procfile, without what else stands in its line', { 'Procfile': 'web: API_KEY=drawn-4173 npm run dev --token drawn-4173\n' }, /^warning .*runs the development command \(npm run dev\)/, /drawn-4173/);
  tells(D, 'a watcher', starts('nodemon src/a.js'), /^info .*the start script starts the app under a watcher.*A watcher is made for the developer/, /stack traces|source to the browser|in development mode \(/);
  const two = (more, image = '') => ({ 'package.json': `{"name":"told","private":true,\n"scripts":{\n"start":"nodemon src/a.js",\n${more}\n}}`, ...(image ? { Dockerfile: image } : {}) });
  tells(D, 'the script that is for production, and the image that runs it', two('"startprod":"node dist/a.js"', 'FROM node:24\nCMD ["npm", "run", "startprod"]\n'), /The script startprod \(line 4\) is by its name the one for production, and Dockerfile:2 runs it: see that/, /Start the production build/);
  tells(D, 'the same where the image runs it on a later line of one command', two('"startprod":"node dist/a.js"', 'FROM node:24\nCMD migrate && \\\n    yarn startprod && \\\n    yarn logs\n'), /and Dockerfile:3 runs it: see that/);
  tells(D, 'no image where the line that runs it is a comment after the command', two('"startprod":"node dist/a.js"', 'FROM node:24\nCMD node a.js\n# yarn startprod\n'), /the one for production: see that/, /runs it/);
  tells(D, 'the script that is for production where no image runs it', two('"start:prod":"node dist/a.js"', 'FROM node:24\nCMD ["npm", "start"]\n'), /The script start:prod \(line 4\) is by its name the one for production: see that/);
  tells(D, 'a build for production, which starts nothing', two('"build:prod":"tsc"'), /Start the production build/, /by its name/);
  tells(D, 'a script named for production that runs the watcher too', two('"prod":"nodemon src/a.js"'), /Start the production build/, /by its name/);
  for (const line of ['CMD ["npm", "--token", "drawn-4173", "run", "dev"]', 'CMD npm --token drawn-4173 run dev', 'CMD API_KEY=drawn-4173 npm run dev']) tells(D, `an image with a token in ${line.replace('drawn-4173', 'x')}`, { ...starts('node a.js'), Dockerfile: `FROM node:24\n${line}\n` }, /^(?:warning .*(?:npm run dev|a development command)\)|$)/, /drawn-4173/);
  tells(D, 'an image that runs pnpm after a token', { ...starts('node a.js'), Dockerfile: 'FROM node:24\nCMD npm config set token drawn-4173 && npm run dev\n' }, /^warning .*\(npm run dev\)/, /drawn-4173/);
  tells(D, 'an image that runs the development command', { ...starts('node a.js'), Dockerfile: 'FROM node:24\nCMD ["npm", "run", "dev"]\n' }, /\(npm run dev\)/);
  tells(D, 'an API in development', starts('NODE_ENV=development node src/a.js'), /^warning .*Libraries that look at NODE_ENV/, /source to the browser/);
  tells(D, 'a site in development', starts('next dev', '{"next":"16.0.0"}'), /^warning .*shows stack traces and source to the browser/);

  tells('secret-fallback', "words where another company's key goes", { 'src/a.js': "export const key = process.env.DEEPGRAM_API_KEY ?? 'your-deepgram-key-here';\n" }, /^info .*a call to that company's API fails at its first use/, /is the secret/);
  const falls = (name, value) => ({ 'src/a.js': `export const v = process.env.${name} || '${value}';\n` });
  ok('secret-fallback tells: nothing of how long a token lasts', !told('secret-fallback', falls('JWT_EXPIRES_IN', '7d')).length);
  tells('secret-fallback', 'a length of time where the secret goes', falls('JWT_SECRET', '7d'), /^info .*the value is a length of time/);
  tells('secret-fallback', 'words under a name that says how long', falls('JWT_EXPIRES_IN', 'made-in-dev'), /^info .*about a secret/);
  tells('secret-fallback', 'an API key, with its article', falls('API_KEY', 'made-in-dev'), /names an api key/i, /a api key/i);
  const wants2 = (dir) => ({ 'apps/api/src/a.js': falls('JWT_SECRET', 'made-in-dev')['src/a.js'], [`apps/${dir}/src/env.js`]: "import { z } from 'zod';\nexport const env = z.object({\n  JWT_SECRET: z.string().min(32),\n}).parse(process.env);\n" });
  tells('secret-fallback', 'the line of a schema that requires it', wants2('api'), /a schema at apps\/api\/src\/env\.js:3 requires JWT_SECRET/);
  tells('secret-fallback', "the schema of another app", wants2('web'), /falls back to a literal/, /a schema at/);
  tells('secret-fallback', 'a secret that signs', { 'src/a.js': "export const key = process.env.JWT_SECRET ?? 'made-in-dev';\n" }, /the app runs with that literal, and anyone who reads the source has it/);
  const L = 'lockfile-missing';
  const needs = (kind, spec, dir = '') => ({ [`${dir}package.json`]: `{"name":"told","private":true,"scripts":{"start":"node a.js"},"${kind}":{"left":"${spec}"}}` });
  tells(L, 'a range', needs('dependencies', '^1.2.0'), /newest versions that package\.json allows, so production can run/);
  tells(L, 'exact versions of tools alone', needs('devDependencies', '1.2.0'), /names exact versions.*a build or a check can run/, /production can/);
  tells(L, 'a folder taken over from elsewhere', needs('devDependencies', '1.2.0', 'vendor/style/'), /^info Check by hand: .*a folder of code taken over from elsewhere/);
  tells(L, 'a folder taken over that runs', needs('dependencies', '1.2.0', 'vendor/style/'), /production can run/, /Check by hand/);
  tells('missing-package', 'a name that the lockfile does not have', { ...needs('dependencies', '^1.2.0'), 'package-lock.json': lock({ '': {} }) }, /package-lock\.json does not record it: the lockfile was not written again after the name was added, or/, /never resolved/);
  const tables = (rls) => ({ 'supabase/migrations/20260101000000_a.sql': `create table public.meals (id uuid primary key);\n${rls}` });
  tells('brief-missing', 'a brief that is not there', tables('alter table public.meals enable row level security;\n'), /there is no kerckhoffs\.brief\.json that says who may reach it/, /brief\.json does not say|row-level security is off/);
  const ON = 'alter table public.meals enable row level security;\n';
  tells('brief-missing', 'the policies that stand on the table, and whom each is for', tables(`${ON}create policy only_us on public.meals for all to service_role using (true);\n`), /was not judged\. Its row-level security is on, with one policy: "only_us" \(all, to service_role, supabase\/migrations\/20260101000000_a\.sql:3\)/, /no policy that/);
  tells('brief-missing', 'a policy for everybody beside one for the service', tables(`${ON}create policy only_us on public.meals for all to service_role using (true);\ncreate policy reads on public.meals for select using (true);\n`), /with 2 policies: "only_us" \(all, to service_role, [^)]+\), "reads" \(select, to public, /);
  tells('brief-missing', 'that a policy taken away again is not there', tables(`${ON}create policy only_us on public.meals for all to service_role using (true);\ndrop policy only_us on public.meals;\n`), /it has no policy that would let these roles/, /only_us/);
  tells('brief-missing', 'a table with no row-level security', tables(''), /Its row-level security is off/);

  const S = 'secret-in-repo';
  const compose = (ports, more = '') => ({ 'compose.yaml': `services:\n  db:\n    image: postgres:17\n    environment:\n      POSTGRES_PASSWORD: postgres\n${ports}${more}` });
  const api = '  api:\n    image: shop\n    environment:\n      DATABASE_URL: postgres://shop:shop@db:5432/shop\n';
  tells(S, 'the port that the database of an address opens', compose('    ports:\n      - "5432:5432"\n', api), /compose\.yaml:11 sets DATABASE_URL.*The value is the address of a database, with a password in it\..*db, the service it opens, opens a port to other machines at compose\.yaml:7/, /only if that container/);
  tells(S, 'a database that opens none', compose('', api), /compose\.yaml:9 sets DATABASE_URL.*db, the service it opens, opens no port to other machines in this file/);
  tells(S, 'a value used where none is given', { 'compose.yaml': 'services:\n  api:\n    image: shop\n    environment:\n      JWT_SECRET: ${JWT_SECRET:-supersecret}\n' }, /to a value that is used where nothing else is given/);
  for (const [name, value] of [['PRIVATE_UPLOAD_DIR', 'Kw7-pLx2vQz9'], ['DB_PASSWORD_FILE', 'Kw7-pLx2vQz9'], ['DB_PASSWORD', '/data/private']]) tells(S, `${name} set to what is no path, or a path under the name of a password`, { 'compose.yaml': `services:\n  api:\n    image: shop\n    environment:\n      ${name}: ${value}\n` }, /compose\.yaml:5 sets /, /Kw7/);
  ok(`${S} tells: nothing of the path of a folder`, !told(S, { 'compose.yaml': 'services:\n  api:\n    image: shop\n    environment:\n      PRIVATE_UPLOAD_DIR: /data/private\n' }).length);
  const hook = `whsec_${'aB3xK9'.repeat(5)}Zq`;
  tells(S, 'a text that a program looking for secrets passes over', { '.gitleaks.toml': `[allowlist]\nregexes = ['${hook}']\n` }, /^info .*holds a text in the form of .*If it was ever a real one/);
  tells(S, 'the same text in the app', { 'src/a.js': `const s = '${hook}';\n` }, /^error .*holds a Stripe or Clerk webhook signing secret.*read it from the environment the program runs in\./, /in the form of|\.gitignore and untrack/);
}

// Checks measured as wrong in more than half of what was read (lib/turned-down.js).
{
  const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'finding-kerckhoffs.schema.json'), 'utf8'));
  const dir = join(UNIT, 'turned-down');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{ "name": "a", "private": true }\n');
  mkdirSync(join(dir, 'app'));
  writeFileSync(join(dir, 'app', 'page.jsx'), 'export default async function Page({ searchParams }) { const { q } = await searchParams; return <div dangerouslySetInnerHTML={{ __html: q }} />; }\n');
  const one = (opts) => scan(dir, { only: ['html-sink'], ...opts }).findings[0];
  const [said, read] = [one({ measured: true }), one()];
  ok('turned down: html-sink is to check by hand, with what was seen and where it starts', said?.severity === 'info' && /^Check by hand: app\/page\.jsx:1 puts HTML into the page /.test(said.message) && /^it starts with the page's address \(app\/page\.jsx:1\)/.test(said.kerckhoffs.byHand.why) && !validate(schema, said.kerckhoffs).length, said?.message);
  ok('turned down: the same finding keeps its fingerprint, and what the check itself read is an error', read?.severity === 'error' && read.fingerprint === said.fingerprint && !read.kerckhoffs.byHand);
  const f = (check, more = {}) => ({ check, severity: 'error', message: 'Said.', detection: ['static'], where: {}, kerckhoffs: { strength: 'SHOULD', cwe: [], top10: [] }, ...more });
  ok('turned down: every check listed was wrong more than half the time, with 10 or more read', TURNED_DOWN.length > 0 && TURNED_DOWN.every((c) => MEASURED[c].read >= 10 && MEASURED[c].wrong * 2 > MEASURED[c].read));
  ok('turned down: no reason is made of how often other reports were wrong', TURNED_DOWN.every((c) => { const why = turnDown(f(c)).kerckhoffs.byHand.why; return why && !/\d+ of \d+|most often/.test(why); }));
  const gate = join(UNIT, 'looks-there');
  mkdirSync(gate, { recursive: true });
  writeFileSync(join(gate, 'open.js'), '// 401 when nobody is signed in\nexport const save = (req, res) => res.json({});\n');
  writeFileSync(join(gate, 'shut.js'), 'export const save = (req, res) => {\n  if (!req.member) return res.status(401).end();\n  res.json({});\n};\n');
  const at = (check, file, more) => turnDown(f(check, { where: { locations: [{ file, line: 1 }] }, ...more }), gate);
  const seen = at('client-only-auth', 'shut.js');
  ok('looks there: a missing check of the caller is to check by hand where its file turns a caller away, and names the line', seen.severity === 'info' && seen.kerckhoffs.byHand.seen === 'shut.js:2' && !validate(schema, seen.kerckhoffs).length, seen.message);
  ok('looks there: a word in a comment is no check', at('client-only-auth', 'open.js').severity === 'error');
  ok('looks there: what the running app showed stays a problem', at('client-only-auth', 'shut.js', { detection: ['static', 'live'] }).severity === 'error');
  ok('looks there: a check that names nothing missing is left as it is', at('csp-missing', 'shut.js').severity === 'error');
  const kept = (basis, file) => turnDown(f('secret-in-repo', { where: { locations: [{ file, line: 1 }] }, kerckhoffs: { strength: 'MUST', cwe: [], top10: [], basis } }));
  ok('secret in the repository: one known only by its name is to check by hand', /only its name says it is a secret/.test(kept('name', 'docker-compose.yml').kerckhoffs.byHand?.why));
  ok('secret in the repository: a key in an example, a test or a document is to check by hand', ['docs/setup.md', 'README.md', 'test/redact.mjs', 'scripts/seed.ts', 'src/keys.test.ts'].every((file) => kept('value', file).kerckhoffs.byHand));
  ok('secret in the repository: a key in the code or in an environment file stays a problem', ['src/pay.ts', '.env', '.env.local', 'apps/web/.env.development', 'docker-compose.yml'].every((file) => kept('value', file).severity === 'error'));
  for (const check of ['referrer-policy', 'nosniff', 'brief-missing', 'stack-headers', 'lockfile-missing']) {
    const said = turnDown(f(check, { severity: 'warning', detection: ['static', 'live'] }));
    ok(`good practice: ${check} is said, and is no problem, seen live or not`, said.severity === 'info' && said.message === 'Good practice, not a problem: Said.' && said.kerckhoffs.goodPractice === true && !said.kerckhoffs.byHand && !validate(schema, said.kerckhoffs).length, said.message);
  }
  ok('turned down: a finding seen on the running app stays a problem', turnDown(f('csrf', { detection: ['static', 'live'] })).severity === 'error');
  ok('turned down: a check that was right more often is left as it is', turnDown(f('csp-missing')).message === 'Said.');
  ok('turned down: what a Hono app settles was measured apart, and stays a problem', turnDown(weigh('Hono', f('unauthenticated-write'), false)).severity === 'error');
}

// The brackets of a call are its own: only those that group are dropped.
{
  const dir = join(UNIT, 'brackets');
  mkdirSync(join(dir, 'app/api/a/[id]'), { recursive: true });
  const read = (line) => { writeFileSync(join(dir, 'app/api/a/[id]/route.ts'), `export async function PUT(request: Request, { params }) {\n  ${line}\n}\n`); return readJs(dir, 'app/api/a/[id]/route.ts').tokens.map((t) => t.value ?? '').join(' '); };
  const got = ['rename(await request.json());', 'load(await params);', 'const name = (await request.json()).name;', 'return (await params).id;'].map(read);
  ok('next: a helper handed the body or the params is still a call', /rename \( request \. body \)/.test(got[0]) && /load \( request \. params \)/.test(got[1]), got.slice(0, 2).join(' | '));
  ok('next: brackets around the body or the params to read one field are dropped', /name = request \. body \. name/.test(got[2]) && /return request \. params \. id/.test(got[3]), got.slice(2).join(' | '));
}

// route-callers: every route that does something gets one of three answers.
{
  const C = 'route-callers';
  const answers = (files) => {
    const dir = join(UNIT, 'callers');
    rmSync(dir, { recursive: true, force: true });
    for (const [path, text] of Object.entries({ 'package.json': '{"dependencies":{"express":"4","next":"15"}}', ...files })) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
    const r = scan(dir, { only: [C] });
    return { notes: r.findings.filter((f) => f.check === C), run: r.kerckhoffs.checks[C] };
  };
  const answer = (name, files, want, at) => {
    const { notes, run } = answers(files);
    const { checked, open, unsure } = run.routes;
    const got = checked ? 'checked' : open ? 'open' : unsure ? 'unsure' : 'nothing';
    ok(`${C}: ${name}`, checked + open + unsure <= 1 && got === want && (at === undefined || run.seen[0]?.check === at) && notes.every((f) => f.severity === 'info' && f.kerckhoffs.byHand), `${got} ${run.seen[0]?.check ?? notes[0]?.message ?? ''}`);
  };
  const app = (route, more = '') => ({ 'src/app.js': `import express from 'express';\nimport { db } from './db.js';\n${more}\nconst app = express();\n${route}\napp.listen(3000);\n`, 'src/db.js': "import { PrismaClient } from '@prisma/client';\nexport const db = new PrismaClient();\n" });
  answer('a change nobody is asked for', app("app.post('/items', async (req, res) => { await db.item.create({ data: req.body }); res.end(); });"), 'open');
  answer('one after a middleware that signs in', { ...app("app.post('/items', requireAuth, async (req, res) => { await db.item.create({ data: req.body }); res.end(); });", "import { requireAuth } from './auth.js';"), 'src/auth.js': 'export function requireAuth(req, res, next) { if (!req.session?.user) return res.status(401).end(); next(); }' }, 'checked', 'src/app.js:5');
  answer('one after a middleware whose code is not here', app("app.post('/items', requireAuth, async (req, res) => { await db.item.create({ data: req.body }); res.end(); });", "import { requireAuth } from './auth.js';"), 'unsure');
  answer('one after a middleware that says it is optional', app("app.post('/items', optionalAuth, async (req, res) => { await db.item.create({ data: req.body }); res.end(); });", "import { optionalAuth } from './auth.js';"), 'open');
  answer('one that is refused in its own code', app("app.post('/items', async (req, res) => {\n  if (!req.session.user) return res.status(401).end();\n  await db.item.create({ data: req.body }); res.end(); });"), 'checked', 'src/app.js:6');
  answer('a list kept in memory, by its id', app("app.get('/items/:id', (req, res) => { res.json(pick(items, req.params.id)); });", "import { pick, items } from './items.js';"), 'open');
  answer('a page that says nothing of what is stored', app("app.get('/about', (req, res) => { res.json({ name: 'about' }); });"), 'nothing');
  answer('a page asking an API is no route', { 'src/page.js': "import { api } from './api.js';\nexport async function save(values) {\n  const { data } = await api.post('/items', values);\n  return data;\n}\n" }, 'nothing');
  answer('a handler that is nowhere to be found', app("app.post('/items', deps.items.add);"), 'unsure');
  const next = (body, more = {}) => ({ 'app/api/items/route.ts': body, 'lib/db.ts': "import { PrismaClient } from '@prisma/client';\nexport const db = new PrismaClient();\n", 'lib/session.ts': "import NextAuth from 'next-auth';\nexport const { auth } = NextAuth({});\nexport async function memberSession() {\n  const session = await auth();\n  if (!session?.user) return { ok: false, response: new Response('no', { status: 401 }) };\n  return { ok: true, id: session.user.id };\n}\nexport async function run(work) {\n  const session = await auth();\n  if (!session) return { error: 'no' };\n  return work(session.user);\n}\nexport async function count(work) {\n  return work({ at: Date.now() });\n}\n", ...more });
  const top = "import { db } from '../../../lib/db';\nimport { memberSession, run, count } from '../../../lib/session';\n";
  answer('a helper that hands back its refusal', next(`${top}export async function DELETE(request: Request) {\n  const gate = await memberSession();\n  if (!gate.ok) return gate.response;\n  await db.item.deleteMany();\n  return Response.json({});\n}\n`), 'checked', 'app/api/items/route.ts:5');
  answer('the same helper, whose answer is never looked at', next(`${top}export async function DELETE(request: Request) {\n  const gate = await memberSession();\n  await db.item.deleteMany();\n  return Response.json({});\n}\n`), 'unsure');
  answer('code that a wrapper runs once it knows the caller', next(`${top}export async function DELETE(request: Request) {\n  return Response.json(await run((user) => db.item.deleteMany({ where: { userId: user.id } })));\n}\n`), 'checked', 'lib/session.ts:10');
  answer('code that a wrapper runs for anyone', next(`${top}export async function DELETE(request: Request) {\n  return Response.json(await count(() => db.item.deleteMany()));\n}\n`), 'open');
  answer('work and its check in another file', next("import { removeAll } from '../../../lib/items';\nexport async function DELETE(request: Request) {\n  return removeAll(request);\n}\n", { 'lib/items.ts': "import { db } from './db';\nimport { auth } from './session';\nexport async function removeAll(request) {\n  const session = await auth();\n  if (!session) return new Response('no', { status: 401 });\n  await db.item.deleteMany();\n  return Response.json({});\n}\n" }), 'checked', 'lib/items.ts:5');
  answer('a paid call', next("import OpenAI from 'openai';\nconst ai = new OpenAI();\nexport async function POST(request: Request) {\n  const { prompt } = await request.json();\n  return Response.json(await ai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: prompt }] }));\n}\n"), 'open');
  const OTHER = "const API = process.env.API_URL;\nexport async function call(path, init) { return fetch(`${API}${path}`, init); }\n";
  answer('a change that another server is asked to make', next("'use server';\n", { 'app/api/items/route.ts': "import { call } from '../../../lib/call';\nexport async function PUT(request: Request) {\n  const answer = await call('/items', { method: 'PUT', body: await request.text() });\n  return Response.json(await answer.json());\n}\n", 'lib/call.ts': OTHER }), 'unsure');
  answer('a change another server is asked for through a client of its own', next('', { 'app/api/items/route.ts': "import { rename } from '../../../lib/rename';\nexport async function PUT(request: Request) {\n  await rename(await request.json());\n  return Response.json({});\n}\n", 'lib/rename.ts': "import { api } from './api';\nexport async function rename(json) { return api.put('items', { json }).json(); }\n", 'lib/api.ts': "import ky from 'ky';\nexport const api = ky.create({ prefixUrl: process.env.API_URL });\n" }), 'unsure');
  answer('one that is made here as well', next('', { 'app/api/items/route.ts': "import { call } from '../../../lib/call';\nimport { db } from '../../../lib/db';\nexport async function PUT(request: Request) {\n  await db.item.deleteMany();\n  await call('/items', { method: 'PUT' });\n  return Response.json({});\n}\n", 'lib/call.ts': OTHER }), 'open');
  const HOOK = (check) => next('', { 'app/api/items/route.ts': "import { take } from '../../../lib/hook';\nexport async function POST(request: Request) {\n  return take(await request.text(), request.headers.get('stripe-signature'));\n}\n", 'lib/hook.ts': `import Stripe from 'stripe';\nimport { db } from './db';\nconst stripe = new Stripe(process.env.STRIPE_KEY);\nexport async function take(body, signature) {\n  ${check}\n  await db.payment.create({ data: { id: event.id } });\n  return new Response('ok');\n}\n` });
  answer('a signature proved in the file that does the work', HOOK('const event = stripe.webhooks.constructEvent(body, signature, process.env.STRIPE_WEBHOOK_SECRET);'), 'checked', 'lib/hook.ts:5');
  answer('the same work with no signature proved', HOOK('const event = JSON.parse(body);'), 'open');
  const ITEMS = (turn) => `app.post('/items', async (req, res) => { const sent = await lookUp(req.body.proof); ${turn}await db.items.create({ data: req.body }); res.end(); });`;
  const turning = ["if (!sent) return res.status(401).end(); ", ''].map((turn) => answers(app(ITEMS(turn))).notes[0]?.message ?? '');
  ok(`${C}: a route that turns some away is told with where, and is not said to have no check`, /could not be told whether a stranger is turned away:\n {2}src\/app\.js: POST \/items \(line 5; src\/app\.js:5 answers 401\)/.test(turning[0]) && /^(?:Check by hand: )?No check of who is calling was found on 1 route:/.test(turning[1]), JSON.stringify(turning));
  const many = answers(app(['login', 'items', 'orders'].map((n) => `app.post('/${n}', async (req, res) => { await db.${n}.create({ data: req.body }); res.end(); });`).join('\n')));
  ok(`${C}: one note for a project, a line for each file, and what its name says is for everyone apart`, many.notes.length === 1 && many.notes[0].where.locations.length === 3 && /No check of who is calling was found on 2 routes:\n {2}src\/app\.js: POST \/items \(line 6\), POST \/orders \(line 7\)/.test(many.notes[0].message) && /No check of who is calling was found on 1 route whose name sounds as if meant for everyone:\n {2}src\/app\.js: POST \/login/.test(many.notes[0].message), many.notes[0]?.message);
}

{
  const { hiding } = await import('../lib/made-up.js');
  ok('a value that the file\'s own name gives stops no finding', !hiding('ducklake', 'docker-compose.ducklake.yml', 'DB_PASSWORD').length && !hiding('postgres').length);
  ok('any other value is kept out of a finding', hiding('Tr0ub4dor', 'docker-compose.yml', 'DB_PASSWORD').length === 1);
}

// What a function's conditions do, and which ways out go by them: one that is asked only sometimes, or caught on the
// spot, holds nothing.
{
  const dir = join(UNIT, 'asks');
  mkdirSync(dir, { recursive: true });
  const said = (label, got, want) => { if (got !== want) failed++; console.log(`${got === want ? 'PASS' : 'FAIL'}  ${label}${got === want ? '' : `  (${got}, not ${want})`}`); };
  for (const [i, [label, body, want]] of [
    ['a throw refuses', 'if (o.bad) throw new Error();\nreturn raw;', 'refuses past -'],
    ['a refusal inside another condition is not always asked', 'if (o.strict) { if (o.bad) throw new Error(); }\nreturn raw;', 'asks,asks past 3'],
    ['a throw that is caught on the spot refuses nothing', 'try { if (o.bad) throw new Error(); } catch {}\nreturn raw;', 'asks past 3'],
    ['a way out before the refusal is named', 'if (o.skip) return raw;\nif (o.bad) return null;\nreturn raw;', 'asks,refuses past 2'],
    ['an assertion that is left early says so', 'if (o.ok) return;\nif (o.bad) throw new Error();', 'asks,refuses past 2'],
    ['a predicate that says no refuses nobody', 'if (o.safe) return false;\nreturn true;', 'asks past 2,3'],
    ['a refusal in a loop may ask nobody', 'for (const a of o.all) if (a.bad) throw new Error();\nreturn raw;', 'asks past 3'],
    ['the one way out asks', 'return o.ok ? raw : null;', 'gives past -'],
    ['another way out that does not ask is named', 'if (o.odd) return raw;\nreturn o.ok ? raw : null;', 'asks,gives past 2'],
  ].entries()) {
    writeFileSync(join(dir, `c${i}.ts`), `export function f(raw, o) {\n${body}\n}\n`);
    const r = conditionsAt(dir, `c${i}.ts`, 1);
    said(label, `${r.asks.map((a) => a.does)} past ${r.past(r.asks.filter((a) => a.does !== 'asks')).join() || '-'}`, want);
  }
  for (const [i, [label, files, want]] of [
    ['a switch is said with what sets it, and what that is', ["const loop = host === name;\nrun({ inner: loop });"], '2 loop <host === name>'],
    ['a switch is followed through another name', ['ask(cfg.within);', 'export function ask(inner) {}', 'export const cfg = { within: Boolean(stand) };'], '1 Boolean(stand)'],
    ['a switch handed on by shorthand', ['const inner = Boolean(env.IN);\nrun({ inner });'], '1 Boolean(env.IN)'],
    ['a switch that is on by default', ['export function ask(inner = true) {}'], '1 true'],
    ['one that is off, or only handed on, sets nothing', ['run({ inner: false });\ngo({ inner: opts.inner });\ngo({ inner: opts.inner ?? false });\ngo({ inner: opts.inner === true });\ngo({ ...(opts.inner ? { inner: true } : {}) });'], ''],
    ['one that is on where it was off is said', ['go({ ...(!opts.inner ? { inner: true } : {}) });\ngo({ inner: opts.inner ?? true });\ngo({ ...(opts.inner ? {} : { inner: true }) });'], '1 true; 2 opts.inner ?? true; 3 true'],
  ].entries()) {
    const names = files.map((text, k) => { writeFileSync(join(dir, `s${i}-${k}.ts`), text); return `s${i}-${k}.ts`; });
    said(label, switchedBy(dir, names, 'inner').map((x) => `${x.line} ${x.said}${x.is ? ` <${x.is[1]}>` : ''}`).join('; '), want);
  }
  for (const [i, [label, body, want]] of [
    ['where a name comes from is followed through its consts', 'const props = propsOf(c.executionCtx);\nconst who = props.id;', ' `who` is `props.id` (line 3), and `props` is `propsOf(c.executionCtx)` (line 2).'],
    ['one that the request brings is said to be', "const who = c.req.header('x-who');", " `who` is `c.req.header('x-who')` (line 2), which the request itself brings."],
    ['the same behind a name', 'const all = req.headers;\nconst who = all.id;', ' `who` is `all.id` (line 3), and `all` is `req.headers` (line 2), which the request itself brings.'],
    ['one that is looked up with what the request brings is not said to be brought', 'const who = await sessionOf(req.headers.cookie);', ' `who` is `sessionOf(req.headers.cookie)` (line 2).'],
    ['nor is one that is asked about beside it', "const who = c.req.header('x-who') && known(id);", " `who` is `c.req.header('x-who') && known(id)` (line 2)."],
    ['what the function that gives it gives back is said', 'const who = ownerOf(c);', ' `who` is `ownerOf(c)` (line 2); ownerOf() at near.ts:1 gives back `c.executionCtx.props`.'],
    ['one that is written twice is not said', "let who = own();\nwho = c.req.query('who');", ''],
    ['one that looks like a key is not shown', "const who = same('k9Lm2QxTr7Vw4Zp1');", ''],
    ['the query that fills it is said', "const sql = 'select owner from boats where id = $1';\nconst who = await db.query(sql, [id]);", ' `who` is `db.query(sql, [id])` (line 3), and `sql` is `select owner from boats where id = $1`.'],
  ].entries()) {
    writeFileSync(join(dir, 'near.ts'), 'export function ownerOf(c) { return c.executionCtx.props; }\n');
    writeFileSync(join(dir, `f${i}.ts`), `import { ownerOf } from './near.js';export async function f(c, req, id) {\n${body}\n}\n`);
    said(label, comesFrom(dir, `f${i}.ts`, 1 + body.split('\n').length, 'who'), want);
  }
  // A number that a helper turns away by its size, and a helper that only looks as if it did.
  const TURNS = "export function price(list) { for (const x of list) one(x); }\nfunction one(x) { return count(x.quantity); }\nfunction count(v) {\n  if (v < 1 || v > 99) throw new Error('no');\n  return v;\n}\n";
  for (const [i, [label, helper, route, want]] of [
    ['a size that is asked two calls on is named with its line', TURNS, "app.post('/a', (q) => {\n  const all = price(q.list);\n  return put(q.quantity);\n});", 'price 3 4 v < 1 || v > 99'],
    ['the same where the route is given its handler by name', TURNS, "const make = (q) => {\n  const all = price(q.list);\n  return put(q.quantity);\n};\napp.post('/a', guard, make);", 'price 3 4 v < 1 || v > 99'],
    ['one that is only written down is not', TURNS.replace("throw new Error('no')", "console.log('no')"), "app.post('/a', (q) => {\n  const all = price(q.list);\n  return put(q.quantity);\n});", 'null'],
    ['one of another number is not', TURNS.replace('x.quantity', 'x.weight'), "app.post('/a', (q) => {\n  const all = price(q.list);\n  return put(q.quantity);\n});", 'null'],
    ['one that another route calls is not', TURNS, "app.post('/b', (q) => price(q.list));\napp.post('/a', (q) => {\n  return put(q.quantity);\n});", 'null'],
    ['one that is called after the use is not', TURNS, "app.post('/a', (q) => {\n  put(q.quantity);\n  return price(q.list);\n});", 'null'],
    ['one that is asked only sometimes is not', TURNS.replace('  if (v < 1', '  if (STRICT) if (v < 1'), "app.post('/a', (q) => {\n  const all = price(q.list);\n  return put(q.quantity);\n});", 'null'],
  ].entries()) {
    writeFileSync(join(dir, `z${i}h.ts`), helper);
    const text = `import { price } from './z${i}h.js';\n${route}\n`;
    writeFileSync(join(dir, `z${i}.ts`), text);
    const got = sizedBy(dir, `z${i}.ts`, text.split('\n').findIndex((l) => l.includes('put(')) + 1, 'quantity');
    said(label, got ? `${got.by} ${got.calledAt} ${got.line} ${got.said}` : 'null', want);
  }
  for (const [i, [label, body, want]] of [
    ['a private field that is filled once and only read by key is named', 'private readonly set: Settings;\nconstructor() { this.set = clean(process.env); }\nget(k) { return this.set[k]; }', 'set of Box, settings'],
    ['  filled with what the code says, it is no setting', 'private readonly set: Settings;\nconstructor() { this.set = clean({ env: 1 }); }\nget(k) { return this.set[k]; }', 'set of Box'],
    ['one that is written again is not', 'private readonly set: Settings;\nconstructor() { this.set = clean(process.env); }\nget(k) { return this.set[k]; }\nput(k, v) { this.set[k] = v; }', 'null'],
    ['one that is handed out whole is not', 'private readonly set: Settings;\nconstructor() { this.set = clean(process.env); }\nall() { return this.set; }', 'null'],
    ['one that others can reach is not', 'readonly set: Settings;\nconstructor() { this.set = clean(process.env); }\nget(k) { return this.set[k]; }', 'null'],
    ['one whose object is handed on whole is not', 'private readonly set: Settings;\nconstructor() { this.set = clean(process.env); }\nget(k) { return this.set[k]; }\ngo() { fill(this); }', 'null'],
  ].entries()) {
    writeFileSync(join(dir, `k${i}.ts`), `export class Box {\n${body}\n}\n`);
    const got = keptIn(dir, `k${i}.ts`, 3);
    said(label, got ? `${got.name} of ${got.of}${got.settings ? ', settings' : ''}` : 'null', want);
  }
  // Nothing outside of the project is opened, and nothing that a terminal acts on is shown.
  {
    const out = join(UNIT, 'asks-outside.ts');
    writeFileSync(out, 'export function ownerOf(c) { return c.outside; }\n');
    rmSync(join(dir, 'link.ts'), { force: true });
    symlinkSync(out, join(dir, 'link.ts'));
    writeFileSync(join(dir, 'l.ts'), "import { ownerOf } from './link.js';\nexport function f(c) {\nconst who = ownerOf(c);\n}\n");
    said('an import that leads out of the project is not opened', comesFrom(dir, 'l.ts', 4, 'who'), ' `who` is `ownerOf(c)` (line 3).');
    let nth = 0;
    const shown = (code) => { writeFileSync(join(dir, `e${++nth}.ts`), `export function f(c, db) {\n${code}\n}\n`); return comesFrom(dir, `e${nth}.ts`, 4, 'who'); };
    said('an escape in the text of a query is not shown', String(/\u001b/.test(shown("const sql = 'select \\x1b[2J from boats';\nconst who = db.query(sql);"))), 'false');
    for (const code of [0x1b, 0x202e, 0x9b, 0x2066]) said(`a character that changes what a terminal shows is not shown (${code.toString(16)})`, String(shown(`const who = c.find('${String.fromCharCode(code)}a');`).includes(String.fromCharCode(code))), 'false');
    said('a query that looks like it holds a key is not shown', String(/k9Lm2/.test(shown("const sql = 'select a from b where c = k9Lm2QxTr7Vw4Zp1';\nconst who = db.query(sql);"))), 'false');
  }
  for (const [i, [label, body, all]] of [
    ['a helper that catches everything itself is said to', "try { await db.put(x); } catch (e) { console.error('no', e); }", true],
    ['one that throws on is not', 'try { await db.put(x); } catch (e) { throw e; }', false],
    ['one that asks the database again in its catch is not', 'try { await db.put(x); } catch (e) { await db.log(e); }', false],
    ['one with a call before its try is not', 'open(x);\ntry { await db.put(x); } catch (e) {}', false],
    ['one that hands a promise back unwaited is not', 'try { return db.put(x); } catch (e) {}', false],
  ].entries()) {
    writeFileSync(join(dir, `h${i}.ts`), `export async function take${i}(x) {\ntry { one(x); } catch {}\nawait keep(x);\n}\nasync function keep(x) {\n${body}\n}\n`);
    said(label, String(/waits for keep\(\) at line 3, which catches all that goes wrong in it itself \(line 5\)/.test(holdsOwn(dir, [`h${i}.ts`], `take${i}`))), String(all));
  }
}

rmSync(UNIT, { recursive: true, force: true });

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
