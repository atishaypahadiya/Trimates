// Runs Kerckhoffs on each check's fixture pair and scores the reports, in the
// manner of Itten's fixture-test: every planted defect must be caught, and
// nothing else reported on either twin, decoys included. Each check
// publishes its own recall and precision (fixtures/CATALOGUE.md).
//
//   1. fixtures/make.js --check: every pair and defects.json match the table.
//   2. For each check, both twins are copied to dist/fixtures/<check>/work/,
//      and only there are package.fixture.json files renamed to package.json
//      and JWT placeholders replaced with JWTs make.js signs. Nothing is
//      installed, and nothing JWT-shaped may be in the tracked fixtures.
//   3. Each copy is scanned with that check alone; the report/1 is written to
//      dist/fixtures/<check>/<twin>/report.json and validated, with each
//      finding's kerckhoffs extension, and searched for the fixtures' fake
//      values, which must never appear in a report.
//   4. core/fixture-score.js scores the pair. Every check's result goes to
//      dist/fixtures/result.json.
//
// Usage: node scripts/fixture-test.js      exit 0 only when everything passes

import { readFileSync, writeFileSync, cpSync, rmSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan, exitCode } from '../bin/kerckhoffs.js';
import { write, check } from '../core/report.js';
import { validate } from '../core/schema.js';
import { score, format, passed } from '../core/fixture-score.js';
import { diff, CHECKS, materialize, realNames, gitHistory, LIVE_KEY_PLACEHOLDER, KEY_PLACEHOLDERS } from '../fixtures/make.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'fixtures');
const MARK = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
const extensionSchema = JSON.parse(readFileSync(join(ROOT, 'schema', 'finding-kerckhoffs.schema.json'), 'utf8'));
const JWT_SHAPED = /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./;

// A fresh copy of a twin as the checks scan it (real names, signed JWTs),
// at to (default dist/fixtures/<name>/work/<twin>).
export function copyTwin(name, twin, to = join(OUT, name, 'work', twin)) {
  rmSync(to, { recursive: true, force: true });
  cpSync(join(ROOT, 'fixtures', name, twin), to, { recursive: true });
  realNames(to);
  materialize(to);
  gitHistory(to);
  return holdsLiveKey(join(ROOT, 'fixtures', name, twin));
}

// Whether a tracked twin holds the live-key placeholder (k44) or another
// key placeholder. A copy made from it holds a key-shaped value, which is
// removed as soon as the test is done with it (docs/decisions.md D7).
export const holdsLiveKey = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .some((e) => e.isFile() && [LIVE_KEY_PLACEHOLDER, ...KEY_PLACEHOLDERS.map(([p]) => p)].some((p) => readFileSync(join(e.parentPath, e.name), 'utf8').includes(p)));

// Tracked fixture files that hold anything JWT-shaped (CATALOGUE.md, Secrets).
function jwtShaped(name) {
  const dir = join(ROOT, 'fixtures', name);
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && JWT_SHAPED.test(readFileSync(join(e.parentPath, e.name), 'utf8')))
    .map((e) => `fixtures/${name}/${relative(dir, join(e.parentPath, e.name))} holds something JWT-shaped; only placeholders may be committed`);
}

function problemsOf(r, label) {
  const out = check(r).map((e) => `${label}: report/1: ${e}`);
  for (const f of r.findings) {
    if (f.kerckhoffs) out.push(...validate(extensionSchema, f.kerckhoffs).map((e) => `${label}: ${f.fingerprint}: kerckhoffs extension: ${e}`));
  }
  if (JSON.stringify(r).includes(MARK)) out.push(`${label}: the report contains a fixture value (${MARK}); no report may carry a secret's value`);
  if (JWT_SHAPED.test(JSON.stringify(r))) out.push(`${label}: the report contains a JWT; no report may carry a key's value`);
  return out;
}

// Scores one check's pair. Paths in the reports are relative to each twin.
function runCheck(name) {
  const spec = JSON.parse(readFileSync(join(ROOT, 'fixtures', name, 'defects.json'), 'utf8'));
  const reports = {};
  const problems = jwtShaped(name);
  const live = [];
  for (const twin of ['vulnerable', 'clean']) {
    if (copyTwin(name, twin)) live.push(twin);
    const prev = process.cwd();
    process.chdir(join(OUT, name, 'work'));
    try { reports[twin] = scan(twin, { only: spec.checks ?? [name], measured: false }); } finally { process.chdir(prev); }
    write(join(OUT, name, twin, 'report.json'), reports[twin]);
    problems.push(...problemsOf(reports[twin], `${name}/${twin}`));
  }
  for (const twin of live) rmSync(join(OUT, name, 'work', twin), { recursive: true, force: true });
  // Info never fails a run: the clean twin exits 0 even with expected info.
  if (exitCode(reports.clean) !== 0) problems.push(`${name}/clean: the clean twin would exit ${exitCode(reports.clean)}, not 0`);
  return { check: name, plan: spec.plan, ...score(spec, { planted: reports.vulnerable, clean: reports.clean }), problems };
}

export function run() {
  const stale = diff().map((d) => `fixtures out of date: ${d} (run node fixtures/make.js)`);
  // A live pair runs only against its running servers (scripts/live-check.sh).
  const checks = CHECKS.filter((c) => !c.live).map((c) => runCheck(c.check));
  const result = { checks, problems: stale };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = run();
  let ok = !r.problems.length;
  for (const c of r.checks) {
    console.log(`\n${c.check} (${c.plan})`);
    for (const line of format(c)) console.log(`  ${line}`);
    for (const p of c.problems) console.log(`  problem: ${p}`);
    ok = ok && passed(c) && !c.problems.length;
  }
  for (const p of r.problems) console.log(`problem: ${p}`);
  console.log('\nReports: dist/fixtures/<check>/<twin>/report.json; result: dist/fixtures/result.json');
  process.exit(ok ? 0 : 1);
}
