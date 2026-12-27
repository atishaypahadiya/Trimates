// Every suggested fix is tested (fixtures/CATALOGUE.md, ground rule 7). A fix
// changes the source of truth (source, config, migrations), never build
// output, and must not leave the app broken. For each built check's pair:
//   - every planted finding carries a fix, unless its check is exempt below;
//   - auto fixes are applied, one at a time, to a fresh copy of the
//     vulnerable twin (rebuilt with the fixtures' build model when the fix
//     says rebuild) and the check runs again: the report must be complete,
//     the finding gone, nothing new reported, and nothing left broken (no
//     code still reading a variable the fix renamed);
//   - guided fixes are never applied. They are checked for completeness
//     against this file's own search, independent of lib/refs.js: every
//     place in the project (outside build output, dependencies and nested
//     projects) that names one of the fix's symbols, every literal copy of
//     the key, and the original line a source map leads to, must be listed,
//     and nothing listed may be build output;
//   - all together: every auto fix in the report applied to one copy; only
//     guided or exempt findings may be left, and the info notes that routes
//     in a framework or language are not read, which no fix can address.
// Copies go to dist/fix/.
//
// Usage: node scripts/fix-test.js            exit 0 when every fix holds

import { readFileSync, readdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS, rebuild } from '../fixtures/make.js';
import { copyTwin } from './fixture-test.js';
import { scan } from '../bin/kerckhoffs.js';
import { catches } from '../core/fixture-score.js';
import { apply } from '../lib/fix.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'fix');

// Checks whose findings name no fix, and why.
export const EXEMPT = {
  'brief-missing': 'which access a table or path has is the owner\'s to declare; the check cannot choose it',
};

// ---- This file's own view of a project, independent of lib/refs.js ----

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.svelte-kit', '.output', '.vercel', '.netlify', '.astro', 'coverage']);
const output = (p) => p.split('/').some((x) => SKIP.has(x));
const isEnv = (p) => /^\.env/.test(posix.basename(p));

function projectDir(root, file) {
  for (let d = posix.dirname(file); ; d = posix.dirname(d)) {
    if (existsSync(join(root, d === '.' ? '' : d, 'package.json'))) return d === '.' ? '' : d;
    if (d === '.' || d === '' || d === '/') return '';
  }
}

function lines(root, proj) {
  const out = [];
  const visit = (rel) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && !SKIP.has(e.name) && !existsSync(join(root, p, 'package.json'))) visit(p);
      else if (e.isFile()) readFileSync(join(root, p), 'utf8').split('\n').forEach((text, i) => out.push({ file: p, line: i + 1, text }));
    }
  };
  visit(proj);
  return out;
}

const word = (name) => new RegExp(`(^|[^A-Za-z0-9_$])${name.replace(/[$]/g, '\\$')}($|[^A-Za-z0-9_$])`);

// Problems with a guided fix: places it should list and does not.
export function guidedProblems(root, f) {
  const fix = f.kerckhoffs.fix;
  const listed = new Set(fix.locations.map((l) => `${l.file}:${l.line ?? ''}`));
  const has = (file, line) => listed.has(`${file}:${line}`) || listed.has(`${file}:`);
  const problems = fix.locations.filter((l) => output(l.file)).map((l) => `lists build output ${l.file}`);
  const first = f.where.locations[0];
  const proj = projectDir(root, first.file);
  const all = lines(root, proj);
  for (const name of fix.symbols ?? []) {
    for (const l of all.filter((x) => word(name).test(x.text))) if (!has(l.file, l.line)) problems.push(`misses ${l.file}:${l.line}, which names ${name}`);
  }
  const length = f.kerckhoffs.secret?.length;
  if (length && first.column) {
    const value = readFileSync(join(root, first.file), 'utf8').split('\n')[first.line - 1].slice(first.column - 1, first.column - 1 + length);
    for (const l of all.filter((x) => x.text.includes(value))) if (!has(l.file, l.line)) problems.push(`misses ${l.file}:${l.line}, which holds the key`);
  }
  for (const l of f.where.locations.slice(1)) if (!output(l.file) && l.line && !has(l.file, l.line)) problems.push(`misses the original source line ${l.file}:${l.line}`);
  return problems;
}

// Problems after an auto fix was applied in dir: the finding still there,
// something new, a partial report, or code still reading a renamed variable.
export function autoProblems(dir, f, before, only) {
  const after = scan(dir, { only, measured: false });
  const was = new Set(before.findings.map((x) => x.fingerprint));
  const now = after.findings.map((x) => x.fingerprint);
  const problems = [];
  if (after.status !== 'complete') problems.push(`the report is ${after.status}: ${after.reason}`);
  if (now.includes(f.fingerprint)) problems.push('still reported');
  for (const x of now.filter((y) => !was.has(y))) problems.push(`new: ${x}`);
  const old = f.kerckhoffs.variable;
  if (old) {
    const env = f.where.locations[0].file;
    for (const l of lines(dir, projectDir(dir, env)).filter((x) => !isEnv(x.file) && word(old).test(x.text))) problems.push(`broken: ${l.file}:${l.line} still reads ${old}`);
  }
  return problems;
}

// ---- The test ----

function main() {
  let failed = 0;
  const ok = (name, cond, detail = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  };
  rmSync(OUT, { recursive: true, force: true });
  for (const c of CHECKS.filter((x) => !x.live)) {
    const spec = JSON.parse(readFileSync(join(ROOT, 'fixtures', c.check, 'defects.json'), 'utf8'));
    const only = spec.checks ?? [c.check];
    const base = join(OUT, c.check, 'base');
    const live = copyTwin(c.check, 'vulnerable', base);
    const before = scan(base, { only, measured: false });
    console.log(`\n${c.check} (${c.plan})`);
    for (const d of spec.defects) {
      const f = before.findings.find((x) => catches(x, d));
      if (!f) { ok(`${d.id}: found before any fix`, false); continue; }
      const fix = f.kerckhoffs?.fix;
      if (EXEMPT[d.check]) { ok(`${d.id}: ${d.check} names no fix: ${EXEMPT[d.check]}`, !fix); continue; }
      if (!fix) { ok(`${d.id}: the finding carries a fix`, false); continue; }
      if (fix.kind === 'guided') {
        const p = guidedProblems(base, f);
        ok(`${d.id}: guided, ${fix.locations.length} location(s), none missing`, !p.length, p.join('; '));
        continue;
      }
      const dir = join(OUT, c.check, d.id);
      cpSync(base, dir, { recursive: true });
      let p;
      try { apply(dir, [fix]); if (fix.rebuild) rebuild(dir); p = autoProblems(dir, f, before, only); } catch (e) { p = [e.message]; }
      ok(`${d.id}: auto${fix.rebuild ? ' (rebuilt)' : ''}: applied, the check no longer reports it, nothing new or broken`, !p.length, p.join('; '));
    }
    const all = join(OUT, c.check, 'all');
    cpSync(base, all, { recursive: true });
    const autos = before.findings.filter((f) => f.kerckhoffs?.fix?.kind === 'auto');
    const allowed = new Set(before.findings.filter((f) => f.kerckhoffs?.fix?.kind === 'guided' || EXEMPT[f.check] || (f.severity === 'info' && f.fingerprint.includes('|not-read|'))).map((f) => f.fingerprint));
    try {
      apply(all, autos.map((f) => f.kerckhoffs.fix));
      if (autos.some((f) => f.kerckhoffs.fix.rebuild)) rebuild(all);
      const after = scan(all, { only, measured: false });
      const left = after.findings.map((f) => f.fingerprint).filter((x) => !allowed.has(x));
      ok(`all ${autos.length} auto fix(es) together: only guided or exempt findings are left`, after.status === 'complete' && !left.length, `${after.status}${left.length ? `, left: ${left.join(', ')}` : ''}`);
    } catch (e) {
      ok('all auto fixes together apply', false, e.message);
    }
    if (live) rmSync(join(OUT, c.check), { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} fix test(s) failed` : '\nevery suggested fix holds');
  return failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main() ? 1 : 0);
