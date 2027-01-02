// The CLI end to end: each documented invocation of bin/kerckhoffs.js run
// as a child process, checking its exit code, where the report is written
// and what it says. Subjects are copies of fixture twins in dist/cli/.
//
//   node bin/kerckhoffs.js <dir>                 report to dist/reports/<dir name>/
//   node bin/kerckhoffs.js <dir> --out <file>    report to <file>
//   node bin/kerckhoffs.js --out <file> <dir>    the same, flags first
// Exit codes: 0 complete and clean, 1 findings, 2 refused, 3 partial with no
// findings, 64 bad usage (an --out that cannot be written included), 70 a
// report that cannot be written after the scan.
//
// Usage: node scripts/cli-test.js            exit 0 when every case holds

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, readdirSync, chmodSync, cpSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { copyTwin } from './fixture-test.js';
import { versionLine } from '../bin/kerckhoffs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'cli');
const BIN = join(ROOT, 'bin', 'kerckhoffs.js');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8' });
const json = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const clean = join(OUT, 'cli-clean');
const vulnerable = join(OUT, 'cli-vulnerable');
const partial = join(OUT, 'cli-partial');
copyTwin('secret-public-prefix', 'clean', clean);
copyTwin('secret-public-prefix', 'vulnerable', vulnerable);
copyTwin('secret-public-prefix', 'clean', partial);
// A file that cannot be opened: a gap. (Bytes that are not UTF-8 are no gap.)
writeFileSync(join(partial, '.env.local'), 'V=1\n');
chmodSync(join(partial, '.env.local'), 0o000);
// k11's clean twin is clean for k11; a clean project also keeps its .env
// files out of git (secret-in-repo).
for (const d of [clean, partial]) writeFileSync(join(d, '.gitignore'), '.env*\n');
// It also commits a lockfile that resolved what each manifest declares
// (lockfile-missing, missing-package).
for (const d of [clean, partial]) {
  for (const e of readdirSync(d, { recursive: true, withFileTypes: true }).filter((x) => x.isFile() && x.name === 'package.json')) {
    const pkg = JSON.parse(readFileSync(join(e.parentPath, e.name), 'utf8'));
    const deps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
    const lock = { name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true, packages: { '': { name: pkg.name, version: pkg.version }, ...Object.fromEntries(Object.keys(deps).map((n) => [`node_modules/${n}`, { version: '0.0.0' }])) } };
    writeFileSync(join(e.parentPath, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
  }
  // And it checks those lockfiles against advisories (known-vuln-dependency):
  // an npm audit file that names nothing.
  writeFileSync(join(d, 'audit.json'), JSON.stringify({ auditReportVersion: 2, vulnerabilities: {}, metadata: {} }) + '\n');
  writeFileSync(join(d, 'kerckhoffs.config.json'), JSON.stringify({ advisories: ['audit.json'] }) + '\n');
}

{
  const at = join(ROOT, 'dist', 'reports', 'cli-clean', 'report.json');
  rmSync(at, { force: true });
  const r = cli(clean);
  const rep = json(at);
  ok('<dir>: a clean subject exits 0 and writes dist/reports/<dir name>/report.json', r.status === 0 && rep?.status === 'complete' && rep.findings.length === 0, `exit ${r.status}${r.stderr ? `, ${r.stderr.trim().split('\n')[0]}` : ''}`);
  ok('<dir>: the last line says complete and where the report is', /^complete: 0 finding\(s\)\. Report: dist\/reports\/cli-clean\/report\.json$/.test(r.stdout.trim().split('\n').at(-1)), r.stdout.trim().split('\n').at(-1));
}
{
  const at = join(OUT, 'out-after.json');
  const r = cli(vulnerable, '--out', at);
  const rep = json(at);
  ok('<dir> --out <file>: findings exit 1, and the report is written to <file>', r.status === 1 && rep?.findings.length > 0 && rep.status === 'complete', `exit ${r.status}`);
  ok('<dir> --out <file>: one line per finding, then the summary', r.stdout.trim().split('\n').length === rep.findings.length + 1);
}
{
  const at = join(OUT, 'out-before.json');
  const r = cli('--out', at, vulnerable);
  ok('--out <file> <dir>: the flag may come first', r.status === 1 && json(at)?.findings.length > 0, `exit ${r.status}`);
}
{
  // Binary files a sweep met are skipped: the run is complete, and the
  // summary counts them.
  const d = join(OUT, 'cli-skipped');
  cpSync(clean, d, { recursive: true });
  const blob = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 131 + 7) % 256))]);
  writeFileSync(join(d, 'blob.js'), blob);
  writeFileSync(join(d, 'notes.md'), blob);
  const at = join(OUT, 'skipped.json');
  const r = cli(d, '--out', at);
  const rep = json(at);
  ok('<dir>: binary files under text names are skipped, the run is complete and exits 0, and the summary counts them', r.status === 0 && rep?.status === 'complete' && rep.kerckhoffs.scope.skipped === 2 && /^complete: 0 finding\(s\); 2 binary file\(s\) skipped, named in the report\. Report: /.test(r.stdout.trim().split('\n').at(-1)), `exit ${r.status}, ${r.stdout.trim().split('\n').at(-1)}`);
  // The same bytes in an .env file: a check exists to read it, so a gap.
  writeFileSync(join(d, '.env.local'), blob);
  const p = cli(d, '--out', at);
  ok('<dir>: a binary .env file is a gap: partial, exit 3, the file named', p.status === 3 && json(at)?.status === 'partial' && json(at).reason.includes('.env.local: not read, a binary file'), `exit ${p.status}, ${json(at)?.reason}`);
}
{
  const at = join(OUT, 'partial.json');
  const r = cli(partial, '--out', at);
  const rep = json(at);
  ok('<dir>: a file that cannot be read, and no findings, exits 3 with the file named', r.status === 3 && rep?.status === 'partial' && rep.reason.includes('.env.local: not read'), `exit ${r.status}, ${rep?.reason}`);
}
// Info findings are reported and never fail a run: a public-read path
// read with if true, which the brief explains (AUZ-07).
const infoOnly = join(OUT, 'cli-info');
const infoPartial = join(OUT, 'cli-info-partial');
const infoAndError = join(OUT, 'cli-info-error');
for (const [d, extra] of [[infoOnly, ''], [infoPartial, ''], [infoAndError, '    match /orders/{orderId} {\n      allow write: if true;\n    }\n']]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'package.json'), '{ "name": "kerckhoffs-cli-info", "private": true }\n');
  writeFileSync(join(d, 'firebase.json'), '{ "firestore": { "rules": "firestore.rules" } }\n');
  writeFileSync(join(d, 'kerckhoffs.brief.json'), '{ "brief": 1, "firestore": { "products/{productId}": { "access": "public-read", "reason": "The catalogue is public." }, "orders/{orderId}": { "access": "server", "reason": "Written by the server." } } }\n');
  writeFileSync(join(d, 'firestore.rules'), `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /products/{productId} {\n      allow read: if true;\n    }\n${extra}  }\n}\n`);
}
writeFileSync(join(infoPartial, '.env.local'), 'V=1\n');
chmodSync(join(infoPartial, '.env.local'), 0o000);
// A catch-all write behind a condition Kerckhoffs cannot decide: a role
// check is info and passes; an email-domain match is no role check and
// fails the run.
const catchAll = (name, cond) => {
  const d = join(OUT, name);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'firebase.json'), '{ "firestore": { "rules": "firestore.rules" } }\n');
  writeFileSync(join(d, 'kerckhoffs.brief.json'), '{ "brief": 1, "firestore": { "{document=**}": { "access": "signed-in", "reason": "Staff tools." } } }\n');
  writeFileSync(join(d, 'firestore.rules'), `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n      allow read, write: if ${cond};\n    }\n  }\n}\n`);
  return d;
};
const roleCatchAll = catchAll('cli-catch-all-role', 'request.auth.token.admin == true');
const emailCatchAll = catchAll('cli-catch-all-email', "request.auth.token.email.matches('.*@example[.]com$')");
{
  const r = cli(roleCatchAll, '--out', join(OUT, 'catch-all-role.json'));
  ok('<dir>: a catch-all write restricted to a role is info and exits 0', r.status === 0 && json(join(OUT, 'catch-all-role.json'))?.findings.every((f) => f.severity === 'info'), `exit ${r.status}`);
}
{
  const r = cli(emailCatchAll, '--out', join(OUT, 'catch-all-email.json'));
  ok('<dir>: a catch-all write behind an undecidable condition that is no role check (an email domain) is a warning and exits 1', r.status === 1 && json(join(OUT, 'catch-all-email.json'))?.findings.some((f) => f.severity === 'warning'), `exit ${r.status}`);
}
{
  const at = join(OUT, 'info.json');
  const r = cli(infoOnly, '--out', at);
  const rep = json(at);
  ok('<dir>: a complete run whose only findings are info exits 0, and the summary says they do not fail it', r.status === 0 && rep?.status === 'complete' && rep.findings.length === 1 && rep.findings[0].severity === 'info' && /1 finding\(s\), 1 of them info, which do not fail the run/.test(r.stdout), `exit ${r.status}`);
}
{
  const at = join(OUT, 'info-partial.json');
  const r = cli(infoPartial, '--out', at);
  const rep = json(at);
  ok('<dir>: a partial run whose only findings are info exits 3, never 0', r.status === 3 && rep?.status === 'partial' && rep.findings.every((f) => f.severity === 'info') && rep.findings.length > 0, `exit ${r.status}, ${rep?.status}`);
}
{
  const at = join(OUT, 'info-error.json');
  const r = cli(infoAndError, '--out', at);
  const rep = json(at);
  ok('<dir>: info beside an error exits 1', r.status === 1 && rep?.findings.some((f) => f.severity === 'info') && rep.findings.some((f) => f.severity === 'error'), `exit ${r.status}`);
}
// Can't verify: a Supabase policy condition Kerckhoffs cannot evaluate.
// On an owner table, info: exit 0, counted in the summary. On a server
// table, a warning that the brief or the policy is wrong: exit 1.
{
  const many = join(OUT, 'cli-many');
  mkdirSync(many, { recursive: true });
  writeFileSync(join(many, 'package.json'), '{ "name": "many", "private": true }\n');
  writeFileSync(join(many, 'page.jsx'), `export const Page = ({ rows }) => <main>\n${'<div dangerouslySetInnerHTML={{ __html: rows.body }} />\n'.repeat(1500)}</main>;\n`);
  // One error beside them, for exit 1: html-sink alone is to check by hand.
  mkdirSync(join(many, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(many, 'supabase', 'migrations', '1_notes.sql'), 'create table public.notes (id int, body text);\n');
  const slow = spawnSync('/bin/sh', ['-c', '{ "$0" "$1" "$2" --out "$3"; echo "exit $?" >&2; } | { sleep 3; tail -n 1; }', process.execPath, BIN, many, join(OUT, 'many.json')], { cwd: ROOT, encoding: 'utf8' });
  ok('more output than a pipe holds, read slowly: the last line is still there', /^complete: \d{4} finding/.test(slow.stdout) && /exit 1$/.test(slow.stderr.trim()), `${slow.stdout.slice(0, 120)} ${slow.stderr.slice(0, 120)}`);
  const shut = spawnSync('/bin/sh', ['-c', '{ "$0" "$1" "$2" --out "$3"; echo "exit $?" >&2; } | head -n 1', process.execPath, BIN, many, join(OUT, 'many.json')], { cwd: ROOT, encoding: 'utf8' });
  ok('the reader of the output stops early: the same exit code, and no failure reported', shut.stderr.trim() === 'exit 1', shut.stderr.slice(0, 200));
}
const unverifiable = (name, access) => {
  const d = join(OUT, name);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(join(d, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(d, 'supabase', 'config.toml'), 'project_id = "kerckhoffs-cli"\n\n[api]\nenabled = true\nschemas = ["public"]\n');
  writeFileSync(join(d, 'kerckhoffs.brief.json'), `{ "brief": 1, "tables": { "public.notes": ${access} } }\n`);
  writeFileSync(join(d, 'supabase', 'migrations', '20260101000000_notes.sql'), 'create table public.notes (id bigint primary key, user_id uuid not null);\nalter table public.notes enable row level security;\ncreate policy "notes: read" on public.notes for select to authenticated using (public.can_read(id));\n');
  return d;
};
{
  const at = join(OUT, 'unverified-owner.json');
  const r = cli(unverifiable('cli-unverified-owner', '{ "access": "owner", "owner": "user_id" }'), '--out', at);
  const rep = json(at);
  ok('<dir>: a condition that cannot be evaluated on an owner table is info, complete, exits 0, and the summary counts it', r.status === 0 && rep?.status === 'complete' && rep.findings.length === 1 && rep.findings[0].severity === 'info' && /1 can't be verified/.test(r.stdout), `exit ${r.status}, ${rep?.status}: ${r.stdout.trim().split('\n').pop()}`);
}
{
  const at = join(OUT, 'unverified-server.json');
  const r = cli(unverifiable('cli-unverified-server', '{ "access": "server", "reason": "Only the server reads notes." }'), '--out', at);
  const rep = json(at);
  ok('<dir>: the same condition on a server table is a warning that the brief or the policy is wrong, and exits 1', r.status === 1 && rep?.findings.length === 1 && rep.findings[0].severity === 'warning' && /either the brief or the policy is wrong/.test(rep.findings[0].message) && /1 can't be verified/.test(r.stdout), `exit ${r.status}: ${rep?.findings[0]?.message?.slice(0, 120)}`);
}
{
  const at = join(OUT, 'refused.json');
  const r = cli(join(OUT, 'no-such-dir'), '--out', at);
  const rep = json(at);
  ok('<dir> that does not exist: refused, exit 2, and the refusal is written', r.status === 2 && rep?.status === 'refused' && rep.findings.length === 0 && !rep.reason.includes(ROOT), `exit ${r.status}`);
}
{
  // A write that fails once the scan is done stays an internal failure (70):
  // the default report path is a directory, which no --out check sees.
  const name = 'cli-unwritable-default';
  const target = join(OUT, name);
  cpSync(vulnerable, target, { recursive: true });
  const at = join(ROOT, 'dist', 'reports', name, 'report.json');
  rmSync(join(ROOT, 'dist', 'reports', name), { recursive: true, force: true });
  mkdirSync(at, { recursive: true });
  const r = cli(target);
  rmSync(join(ROOT, 'dist', 'reports', name), { recursive: true, force: true });
  ok('<dir>: a report that cannot be written after the scan is an internal failure: exit 70, one line on standard error, nothing on standard output', r.status === 70 && /^kerckhoffs: internal failure during writing the report to .*report\.json \(EISDIR/.test(r.stderr) && r.stderr.trim().split('\n').length === 1 && r.stdout === '', `exit ${r.status}: ${r.stderr.trim()}`);
}
{
  const r = cli('--version');
  const sha = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  ok('--version: the version and this checkout\'s commit, exit 0', r.status === 0 && r.stdout.startsWith(`kerckhoffs ${version} ${sha}`) && /^kerckhoffs \S+ [0-9a-f]{40}( \(uncommitted changes\))?\n$/.test(r.stdout), r.stdout.trim());
}
// Kerckhoffs also lives at packages/kerckhoffs in the Trimates repository:
// there the commit is the monorepo's, and only edits under that folder count.
// A copy anywhere else in a repository still names no commit.
{
  const mono = join(OUT, 'monorepo');
  rmSync(mono, { recursive: true, force: true });
  const own = join(mono, 'packages', 'kerckhoffs');
  const elsewhere = join(mono, 'vendor', 'kerckhoffs');
  for (const d of [own, elsewhere]) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'package.json'), '{ "version": "9.9.9" }\n'); }
  writeFileSync(join(mono, 'README.md'), 'the monorepo\n');
  const git = (...a) => spawnSync('git', ['-C', mono, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=cli-test', '-c', 'user.email=cli-test@example.invalid', ...a], { encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'monorepo');
  const head = git('rev-parse', 'HEAD').stdout.trim();
  ok('--version in a monorepo: at packages/kerckhoffs, the monorepo\'s commit', versionLine(own) === `kerckhoffs 9.9.9 ${head}`, versionLine(own));
  writeFileSync(join(mono, 'README.md'), 'an edit beside Kerckhoffs\n');
  ok('--version in a monorepo: an edit outside packages/kerckhoffs is not Kerckhoffs\'s', versionLine(own) === `kerckhoffs 9.9.9 ${head}`, versionLine(own));
  writeFileSync(join(own, 'package.json'), '{ "version": "9.9.10" }\n');
  ok('--version in a monorepo: an edit under packages/kerckhoffs is uncommitted changes', versionLine(own) === `kerckhoffs 9.9.10 ${head} (uncommitted changes)`, versionLine(own));
  ok('--version in a monorepo: a copy in another folder names no commit', versionLine(elsewhere) === 'kerckhoffs 9.9.9 commit unknown', versionLine(elsewhere));
  // The copy Trimates bundles into its npm package: the commit it was exported from, as bundled.json records it.
  writeFileSync(join(elsewhere, 'bundled.json'), JSON.stringify({ repo: 'https://github.com/o/Trimates', path: 'packages/kerckhoffs', commit: '0123456789abcdef0123456789abcdef01234567' }));
  ok('--version of a copy Trimates bundled: the commit it was exported from', versionLine(elsewhere) === 'kerckhoffs 9.9.9 0123456789abcdef0123456789abcdef01234567 (bundled from https://github.com/o/Trimates)', versionLine(elsewhere));
  for (const bad of [{ repo: 'https://github.com/o/Trimates', commit: 'HEAD' }, { repo: 'https://x y', commit: '0123456789abcdef0123456789abcdef01234567' }, { repo: 'file:///etc', commit: '0123456789abcdef0123456789abcdef01234567' }]) {
    writeFileSync(join(elsewhere, 'bundled.json'), JSON.stringify(bad));
    ok(`--version: a bundled.json not in the shape Trimates writes names no commit (${JSON.stringify(bad)})`, versionLine(elsewhere) === 'kerckhoffs 9.9.9 commit unknown', versionLine(elsewhere));
  }
  writeFileSync(join(own, 'bundled.json'), JSON.stringify({ repo: 'https://github.com/o/Trimates', commit: '0123456789abcdef0123456789abcdef01234567' }));
  ok('--version: in its own checkout, git names the commit, not bundled.json', versionLine(own).startsWith(`kerckhoffs 9.9.10 ${head}`), versionLine(own));
  rmSync(mono, { recursive: true, force: true });
}
for (const [label, args] of [['no arguments', []], ['--out with no file', [clean, '--out']], ['--out alone', ['--out', join(OUT, 'x.json')]], ['--version with a directory', ['--version', clean, '--out', join(OUT, 'x.json')]]]) {
  const r = cli(...args);
  ok(`bad usage (${label}): exit 64 and the usage line, nothing written`, r.status === 64 && /^usage: /.test(r.stderr) && !existsSync(join(OUT, 'x.json')), `exit ${r.status}`);
}

// --live: a malformed option is bad usage (64); a URL that is not http(s) on
// loopback is refused (2), with the refusal written and nothing sent.
{
  // The word of a launcher that is not there: refused before anything is read or sent.
  const at = join(OUT, 'in-copy.json');
  const r = cli(clean, '--live', 'http://127.0.0.1:9', '--in-copy', '0123456789abcdef0123456789abcdef', '--out', at);
  const got = JSON.parse(readFileSync(at, 'utf8'));
  ok('--in-copy outside a copy is refused, and nothing is sent', r.status === 2 && got.status === 'refused' && /^--in-copy: .*nothing was sent$/.test(got.reason) && !got.findings.length, `${r.status} ${got.reason}`);
}
for (const [label, args] of [['--live with no URL', [clean, '--live']], ['--live not a URL', [clean, '--live', 'not a url', '--out', join(OUT, 'x.json')]], ['--unfollowed-writes outside a copy', [clean, '--live', 'http://127.0.0.1:9', '--unfollowed-writes', 'only', '--out', join(OUT, 'x.json')]], ['--unfollowed-writes with another word', [clean, '--live', 'http://127.0.0.1:9', '--in-copy', 'f'.repeat(32), '--unfollowed-writes', 'all', '--out', join(OUT, 'x.json')]], ['an unknown option', [clean, '--online', '--out', join(OUT, 'x.json')]], ['--places with --live', [clean, '--live', 'http://127.0.0.1:9', '--places', '--out', join(OUT, 'x.json')]], ['--requests-only without --live', [clean, '--requests-only', '--out', join(OUT, 'x.json')]]]) {
  const r = cli(...args);
  ok(`bad usage (${label}): exit 64 and the usage line, nothing written`, r.status === 64 && /^usage: /.test(r.stderr) && !existsSync(join(OUT, 'x.json')), `exit ${r.status}`);
}
for (const url of ['http://example.com', 'http://10.0.0.1:3000', 'http://127.0.0.2:8080', 'http://0.0.0.0:3000', 'ftp://127.0.0.1/', 'http://owner:hunter2@127.0.0.1:3000']) {
  const at = join(OUT, 'live-refused.json');
  rmSync(at, { force: true });
  const r = cli(clean, '--live', url, '--out', at);
  const rep = json(at);
  ok(`--live ${url.replace('hunter2', '***')}: refused, exit 2, nothing sent, and no credential in the report`, r.status === 2 && rep?.status === 'refused' && rep.findings.length === 0 && /nothing was sent/.test(rep.reason) && !JSON.stringify(rep).includes('hunter2'), `exit ${r.status}: ${rep?.reason ?? r.stderr}`);
}

// --live-db: the URL comes from KERCKHOFFS_LIVE_DATABASE_URL. Unset or not
// postgres is bad usage (64); a host off loopback is refused (2). The
// password is made at run time, so no connection string with one is in
// this file for the self-scan to find.
{
  const pw = `p@${randomBytes(6).toString('hex')}/`;
  const enc = encodeURIComponent(pw);
  const dbCli = (url, ...args) => spawnSync(process.execPath, [BIN, clean, '--live-db', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, KERCKHOFFS_LIVE_DATABASE_URL: url } });
  for (const [label, url] of [['unset', ''], ['an http URL', 'http://127.0.0.1:5432/postgres']]) {
    const r = dbCli(url, '--out', join(OUT, 'x.json'));
    ok(`--live-db with the variable ${label}: exit 64 naming it, nothing written`, r.status === 64 && /KERCKHOFFS_LIVE_DATABASE_URL/.test(r.stderr) && !existsSync(join(OUT, 'x.json')), `exit ${r.status}`);
  }
  for (const host of ['192.0.2.10:5432', 'db.example.com', '127.0.0.1:5432/postgres?host=192.0.2.10']) {
    const at = join(OUT, 'live-db-refused.json');
    rmSync(at, { force: true });
    const r = dbCli(`postgresql://postgres:${enc}@${host}`, '--out', at);
    const text = existsSync(at) ? readFileSync(at, 'utf8') : '';
    ok(`--live-db on ${host}: refused, exit 2, nothing sent, no password anywhere`, r.status === 2 && json(at)?.status === 'refused' && /nothing was sent/.test(json(at)?.reason) && ![text, r.stdout, r.stderr].some((t) => t.includes(pw) || t.includes(enc)), `exit ${r.status}: ${json(at)?.reason ?? r.stderr}`);
  }
}

// The command run by a path that is not its real one: a symlinked checkout,
// a symlink to the file (run by node, and run directly by its shebang), and
// the bin link npm link makes. Each must scan and exit as a direct run does;
// a run that scans nothing must never exit 0.
{
  const links = join(OUT, 'links');
  mkdirSync(links, { recursive: true });
  symlinkSync(ROOT, join(links, 'checkout'));
  symlinkSync(BIN, join(links, 'kerckhoffs'));
  const prefix = join(links, 'npm-prefix');
  const npmEnv = { ...process.env, npm_config_prefix: prefix, npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' };
  // npm link marks the bin executable, so it is committed so. The checkout is
  // compared before and after linking, not with HEAD: the tests run on trees
  // with edits, and an edit already there is not linking's doing.
  const linkPaths = ['bin', 'package.json', 'package-lock.json', 'node_modules'];
  const tree = () => ['status --porcelain --untracked-files=all', 'diff', 'diff --cached'].map((c) => spawnSync('git', ['-C', ROOT, ...c.split(' '), '--', ...linkPaths], { encoding: 'utf8' }).stdout).join('\n');
  const before = tree();
  const linked = spawnSync('npm', ['link', '--offline', '--ignore-scripts'], { cwd: ROOT, env: npmEnv, encoding: 'utf8' });
  ok('npm link: links the command into a scratch prefix', linked.status === 0 && existsSync(join(prefix, 'bin', 'kerckhoffs')), linked.stderr.trim().split('\n').at(-1));
  const mode = spawnSync('git', ['-C', ROOT, 'ls-tree', 'HEAD', 'bin/kerckhoffs.js'], { encoding: 'utf8' }).stdout;
  ok('npm link: bin/kerckhoffs.js is committed executable', mode === '' || mode.startsWith('100755 '), mode.trim());
  const after = tree();
  const only = (x, y) => x.split('\n').filter((l) => l && !y.split('\n').includes(l));
  ok('npm link: leaves the checkout as it was', after === before, [...only(after, before).map((l) => `now ${l}`), ...only(before, after).map((l) => `was ${l}`)].join('; '));
  const ways = [
    ['through a symlinked checkout', process.execPath, [join(links, 'checkout', 'bin', 'kerckhoffs.js')]],
    ['through a symlink to the file, run by node', process.execPath, [join(links, 'kerckhoffs')]],
    ['through a symlink to the file, run by its shebang', join(links, 'kerckhoffs'), []],
    ['through the bin link npm link makes', join(prefix, 'bin', 'kerckhoffs'), []],
  ];
  for (const [label, cmd, pre] of ways) {
    const at = join(links, 'report.json');
    rmSync(at, { force: true });
    const r = spawnSync(cmd, [...pre, vulnerable, '--out', at], { cwd: ROOT, env: npmEnv, encoding: 'utf8' });
    const rep = json(at);
    const direct = json(join(OUT, 'direct.json')) ?? (cli(vulnerable, '--out', join(OUT, 'direct.json')), json(join(OUT, 'direct.json')));
    ok(`${label}: scans, writes the report and exits 1 on findings, as a direct run does`, r.status === 1 && rep?.status === direct?.status && rep?.findings.length === direct?.findings.length && rep.findings.length > 0 && /^complete: \d+ finding/.test(r.stdout.trim().split('\n').at(-1) ?? ''), `exit ${r.status}, ${rep ? `${rep.findings.length} findings` : 'no report'}${r.stderr ? `, ${r.stderr.trim().split('\n')[0]}` : ''}`);
    const v = spawnSync(cmd, [...pre, '--version'], { cwd: ROOT, env: npmEnv, encoding: 'utf8' });
    ok(`${label}: --version prints the version line`, v.status === 0 && /^kerckhoffs \d+\.\d+\.\d+ /.test(v.stdout), `exit ${v.status}: ${v.stdout.trim() || '(nothing printed)'}`);
  }
  // The fixture generator, run through the symlinked checkout: its --check
  // must run (and say the fixtures match), not exit 0 having done nothing.
  for (const [label, path] of [['directly', join(ROOT, 'fixtures', 'make.js')], ['through a symlinked checkout', join(links, 'checkout', 'fixtures', 'make.js')]]) {
    const m = spawnSync(process.execPath, [path, '--check'], { cwd: ROOT, encoding: 'utf8' });
    ok(`fixtures/make.js --check ${label}: runs and says the fixtures match the table`, m.status === 0 && /^fixtures match the table in fixtures\/make\.js/m.test(m.stdout), `exit ${m.status}: ${m.stdout.trim() || m.stderr.trim() || '(nothing printed)'}`);
  }
  rmSync(links, { recursive: true, force: true });
}

// A run that reads no file is partial, never complete: an empty directory,
// or one whose every file the config excludes, exits 3 and says why.
{
  const nothing = join(OUT, 'cli-nothing');
  mkdirSync(join(nothing, 'app'), { recursive: true });
  writeFileSync(join(nothing, 'app', 'server.js'), "app.post('/x', (req, res) => res.end());\n");
  writeFileSync(join(nothing, 'kerckhoffs.config.json'), JSON.stringify({ exclude: ['app/', 'kerckhoffs.config.json'] }) + '\n');
  for (const [label, d] of [['an empty directory', join(OUT, 'cli-empty')], ['a directory whose every file is excluded', nothing]]) {
    mkdirSync(d, { recursive: true });
    const at = join(OUT, 'nothing.json');
    rmSync(at, { force: true });
    const r = cli(d, '--out', at);
    const rep = json(at);
    ok(`${label}: partial, exit 3, the reason saying no file was read`, r.status === 3 && rep?.status === 'partial' && /no file .* was read/.test(rep.reason ?? ''), `exit ${r.status}: ${rep?.status} ${rep?.reason ?? ''}`);
  }
}

// Bad input files. A file named on the command line (--out) is bad usage:
// 64, one line on standard error naming it, nothing scanned or written. A
// file that belongs to the scanned project refuses the run (the config) or
// makes it partial (an advisory file, the brief, the migrations it names),
// and the report says why. No case prints a stack trace.
{
  const BAD = join(OUT, 'bad-input');
  mkdirSync(BAD, { recursive: true });
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000049454e44ae426082', 'hex');
  const project = (name) => {
    const d = join(BAD, name);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'package.json'), '{ "name": "p", "version": "0.0.0", "private": true }\n');
    writeFileSync(join(d, 'package-lock.json'), '{ "lockfileVersion": 3, "packages": { "": { "name": "p" } } }\n');
    return d;
  };
  const noTrace = (r) => !/^\s+at |node:internal/m.test(r.stderr);
  // Each kind of bad file: fill(path) makes it, undo(path) lets the scratch
  // directory be removed again.
  const kinds = [
    ['JSON of the wrong kind (an array)', (f) => writeFileSync(f, '[]\n')],
    ['JSON of the wrong kind (fields of the wrong type)', (f) => writeFileSync(f, '{ "exclude": 5, "advisories": 7, "tables": 3 }\n')],
    ['not JSON', (f) => writeFileSync(f, 'not json {\n')],
    ['binary', (f) => writeFileSync(f, PNG)],
    ['unreadable', (f) => { writeFileSync(f, '{}\n'); chmodSync(f, 0o000); }, (f) => chmodSync(f, 0o600)],
    ['a directory', (f) => mkdirSync(f)],
  ];
  const each = (label, dir, file, check) => {
    for (const [kind, fill, undo] of kinds) {
      rmSync(file, { recursive: true, force: true });
      fill(file);
      const at = join(BAD, 'report.json');
      rmSync(at, { force: true });
      const r = cli(dir, '--out', at);
      undo?.(file);
      rmSync(file, { recursive: true, force: true });
      check(`${label}: ${kind}`, r, json(at));
    }
  };
  const failingIn = (rep) => rep.findings.some((f) => f.severity !== 'info');

  {
    const r = cli(join(BAD, 'no-such-dir'), '--out', join(BAD, 'r.json'));
    ok('bad input, <dir> missing: refused, exit 2, nothing on standard error', r.status === 2 && json(join(BAD, 'r.json'))?.status === 'refused' && r.stderr === '', `exit ${r.status}`);
    writeFileSync(join(BAD, 'a-file'), PNG);
    const f = cli(join(BAD, 'a-file'), '--out', join(BAD, 'r.json'));
    ok('bad input, <dir> a file: refused, exit 2, the refusal saying it is not a directory', f.status === 2 && /cannot be read as a directory/.test(json(join(BAD, 'r.json'))?.reason ?? ''), `exit ${f.status}`);
    const d = project('unreadable-dir');
    chmodSync(d, 0o000);
    const u = cli(d, '--out', join(BAD, 'r.json'));
    chmodSync(d, 0o700);
    ok('bad input, <dir> unreadable: partial, exit 3', u.status === 3 && json(join(BAD, 'r.json'))?.status === 'partial', `exit ${u.status}`);
  }

  {
    const d = project('out');
    const locked = join(BAD, 'locked');
    mkdirSync(locked);
    writeFileSync(join(BAD, 'blocker'), 'a file, not a directory\n');
    writeFileSync(join(BAD, 'read-only.json'), '{}\n');
    chmodSync(join(BAD, 'read-only.json'), 0o444);
    chmodSync(locked, 0o500);
    const cases = [
      ['in a directory that cannot be written', join(locked, 'r.json'), /^--out \S+locked\/r\.json: the directory cannot be written \(EACCES\)$/],
      ['under a directory that cannot be written', join(locked, 'new', 'r.json'), /^--out \S+locked\/new\/r\.json: the directory cannot be written \(EACCES\)$/],
      ['an existing directory', locked, /^--out \S+locked: a directory, not a file \(EISDIR\)$/],
      ['under a file', join(BAD, 'blocker', 'r.json'), /^--out \S+blocker\/r\.json: the directory cannot be created, \S+blocker is a file \(ENOTDIR\)$/],
      ['a file that cannot be written', join(BAD, 'read-only.json'), /^--out \S+read-only\.json: the file cannot be written \(EACCES\)$/],
    ];
    for (const [label, at, line] of cases) {
      const r = cli(d, '--out', at);
      ok(`bad input, --out ${label}: exit 64, one line on standard error naming it, nothing on standard output`, r.status === 64 && line.test(r.stderr.trim()) && r.stderr.trim().split('\n').length === 1 && r.stdout === '' && noTrace(r), `exit ${r.status}: ${r.stderr.trim()}`);
    }
    chmodSync(locked, 0o700);
    ok('bad input, --out: nothing was written', readdirSync(locked).length === 0 && readFileSync(join(BAD, 'read-only.json'), 'utf8') === '{}\n');
    const fresh = join(BAD, 'new', 'deeper', 'r.json');
    const r = cli(d, '--out', fresh);
    ok('bad input, --out in directories that do not exist yet: they are made and the report written', [0, 1].includes(r.status) && json(fresh)?.status === 'complete', `exit ${r.status}`);
  }

  {
    const d = project('config');
    each('bad input, kerckhoffs.config.json', d, join(d, 'kerckhoffs.config.json'), (label, r, rep) =>
      ok(`${label}: refused, exit 2, the refusal naming the config`, r.status === 2 && rep?.status === 'refused' && /^kerckhoffs\.config\.json /.test(rep.reason ?? '') && r.stderr === '', `exit ${r.status}: ${rep?.reason}`));
  }

  {
    const d = project('advisory');
    writeFileSync(join(d, 'kerckhoffs.config.json'), '{ "advisories": ["audit.json"] }\n');
    const at = join(BAD, 'report.json');
    const r = cli(d, '--out', at);
    const rep = json(at);
    ok('bad input, advisory file missing: partial, exit 3, the reason naming it', r.status === 3 && rep?.status === 'partial' && /advisory file audit\.json/.test(rep.reason ?? ''), `exit ${r.status}: ${rep?.reason}`);
    each('bad input, advisory file', d, join(d, 'audit.json'), (label, r, rep) =>
      ok(`${label}: partial, exit 3, the reason naming it`, r.status === 3 && rep?.status === 'partial' && /advisory file audit\.json/.test(rep.reason ?? '') && r.stderr === '', `exit ${r.status}: ${rep?.reason}`));
  }

  {
    // The brief is read only when a check needs it: here, Supabase policies.
    const d = project('brief-used');
    writeFileSync(join(d, 'package.json'), '{ "name": "p", "version": "0.0.0", "private": true, "dependencies": { "@supabase/supabase-js": "2.45.0" } }\n');
    mkdirSync(join(d, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(d, 'supabase', 'migrations', '0001_init.sql'), 'create table public.notes (id bigint primary key, user_id uuid);\nalter table public.notes enable row level security;\ncreate policy "n" on public.notes for select to authenticated using ((select auth.uid()) = user_id);\n');
    each('bad input, kerckhoffs.brief.json in a project that needs it', d, join(d, 'kerckhoffs.brief.json'), (label, r, rep) =>
      ok(`${label}: partial, exit ${rep && failingIn(rep) ? 1 : 3}, the reason naming the brief`, rep?.status === 'partial' && r.status === (failingIn(rep) ? 1 : 3) && /kerckhoffs\.brief\.json: /.test(rep.reason ?? '') && r.stderr === '', `exit ${r.status}: ${rep?.reason}`));
    const at = join(BAD, 'report.json');
    const brief = join(d, 'kerckhoffs.brief.json');
    mkdirSync(brief);
    let r = cli(d, '--out', at);
    rmSync(brief, { recursive: true });
    ok('bad input, kerckhoffs.brief.json a directory: the reason says it is a directory', /kerckhoffs\.brief\.json: not read, a directory, not a file/.test(json(at)?.reason ?? '') && !/symlink/.test(json(at)?.reason ?? ''), json(at)?.reason);
    writeFileSync(join(d, 'real-brief.json'), '{ "brief": 1, "tables": {} }\n');
    symlinkSync('real-brief.json', brief);
    r = cli(d, '--out', at);
    rmSync(brief);
    rmSync(join(d, 'real-brief.json'));
    ok('bad input, kerckhoffs.brief.json a symlink: the reason says a symlink is on the way', /kerckhoffs\.brief\.json: not read, a symlink on the way/.test(json(at)?.reason ?? '') && r.stderr === '', json(at)?.reason);
    const n = project('brief-unused');
    each('bad input, kerckhoffs.brief.json in a project that does not need it', n, join(n, 'kerckhoffs.brief.json'), (label, r, rep) => {
      const unreadable = label.endsWith('unreadable');
      ok(`${label}: ${unreadable ? 'partial, exit 3, an unreadable file' : 'not read, exit 0'}`, unreadable ? r.status === 3 && rep?.status === 'partial' : r.status === 0 && rep?.status === 'complete', `exit ${r.status}: ${rep?.reason}`);
    });
  }

  {
    const d = project('migrations');
    const at = join(BAD, 'report.json');
    for (const [label, path] of [['missing', 'db/missing'], ['a file', 'db-file']]) {
      writeFileSync(join(d, 'db-file'), 'x');
      writeFileSync(join(d, 'kerckhoffs.brief.json'), JSON.stringify({ supabase: { migrations: path } }) + '\n');
      const r = cli(d, '--out', at);
      ok(`bad input, the brief's migrations path ${label}: partial, exit 3`, r.status === 3 && json(at)?.status === 'partial' && r.stderr === '', `exit ${r.status}: ${json(at)?.reason}`);
    }
  }

  {
    // Through the GitHub Action: scripts/action.js with the environment
    // action.yml gives it.
    const action = (path, extra = {}) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'action.js')], {
      cwd: ROOT, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, KERCKHOFFS_PATH: path, KERCKHOFFS_FAIL_ON: 'warnings', KERCKHOFFS_PARTIAL: 'fail', KERCKHOFFS_OUT: join(BAD, 'action'), ...extra },
    });
    const step = (label, r, code, line) => ok(`bad input, the Action, ${label}: exit ${code}, one line on standard error`, r.status === code && line.test(r.stderr.trim()) && r.stderr.trim().split('\n').length === 1 && noTrace(r), `exit ${r.status}: ${r.stderr.trim()}`);
    step('path missing', action(join(BAD, 'no-such-dir')), 1, /^Kerckhoffs action: the step failed: the scan was refused$/);
    step('path a file', action(join(BAD, 'a-file')), 1, /^Kerckhoffs action: the step failed: the scan was refused$/);
    const c = project('action-config');
    writeFileSync(join(c, 'kerckhoffs.config.json'), 'not json {\n');
    step('config not JSON', action(c), 1, /^Kerckhoffs action: the step failed: the scan was refused$/);
    writeFileSync(join(c, 'kerckhoffs.config.json'), PNG);
    step('config binary', action(c), 1, /^Kerckhoffs action: the step failed: the scan was refused$/);
    const a = project('action-advisory');
    writeFileSync(join(a, 'kerckhoffs.config.json'), '{ "advisories": ["audit.json"] }\n');
    writeFileSync(join(a, 'audit.json'), PNG);
    step('advisory file binary', action(a), 1, /^Kerckhoffs action: the step failed: the scan was partial$/);
    const b = project('action-brief');
    writeFileSync(join(b, 'kerckhoffs.brief.json'), '[]\n');
    const ran = action(b);
    ok('bad input, the Action, a brief of the wrong kind in a project that does not need it: not read, exit 0', ran.status === 0 && ran.stderr === '', `exit ${ran.status}: ${ran.stderr.trim()}`);
    const okd = project('action-ok');
    step('fail-on not a value', action(okd, { KERCKHOFFS_FAIL_ON: 'sometimes' }), 64, /^Kerckhoffs action: fail-on must be errors, warnings or never, not sometimes$/);
    step('partial not a value', action(okd, { KERCKHOFFS_PARTIAL: 'maybe' }), 64, /^Kerckhoffs action: partial must be fail or pass, not maybe$/);
  }
}

{
  // Good practice: said in the report, and nothing a run fails for.
  const d = join(OUT, 'cli-practice');
  mkdirSync(d);
  writeFileSync(join(d, 'package.json'), '{ "name": "a", "private": true, "type": "module", "dependencies": { "express": "5.2.0" } }\n');
  writeFileSync(join(d, 'server.js'), "import express from 'express';\nconst app = express();\napp.get('/a', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n");
  const at = join(d, 'out.json');
  const r = cli(d, '--out', at);
  const found = json(at).findings;
  for (const check of ['stack-headers', 'lockfile-missing']) {
    const f = found.find((x) => x.check === check);
    ok(`good practice: ${check} is in the report file, as info`, f?.severity === 'info' && f.kerckhoffs.goodPractice === true && f.message.startsWith('Good practice, not a problem: '), f?.message);
  }
  ok('good practice: it fails no run and is counted as no problem', r.status === 0 && /: (\d+) finding\(s\), \1 of them info, which do not fail the run/.test(r.stdout), `exit ${r.status}: ${r.stdout.trim().split('\n').at(-1)}`);
}

console.log(failed ? `\n${failed} CLI case(s) failed` : '\nevery documented invocation behaves');
process.exit(failed ? 1 : 0);
