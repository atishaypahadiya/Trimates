// known-vuln-dependency (DEP-01): a package a lockfile pins at a version a
// known advisory covers. The advisories come from files the owner's own
// tooling wrote (`npm audit --json`, `osv-scanner --format json`), named in
// kerckhoffs.config.json under "advisories" (docs/decisions.md D2); Kerckhoffs
// never fetches advisories. Each advisory is judged by its own range
// against the version the lockfile pins now, so a package upgraded since the
// file was written is not reported (a note says the file is out of date).
//   error  an advisory with a fix (DEP-01: with no remediation policy
//          recorded, a known advisory that can be fixed is overdue);
//   info   an advisory with no fix published.
// With lockfiles and no advisory file, one info finding says that only the
// packages in Kerckhoffs's own table (dependency-advisory) were checked. A known advisory does not mean the
// code reaches the vulnerable function; the finding says which advisory
// and leaves reachability to the owner (reference/07-dependencies.md).

import { readFileSync, statSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { readScope } from '../lib/scope.js';
import { installing, lockedPackages } from '../lib/lockfile.js';
import { entriesOf } from '../lib/advisories.js';
import { word } from '../lib/shell.js';
import { perFile, decode, describe } from '../lib/isolate.js';
import { readTable } from './dependency-advisory.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'known-vuln-dependency';
const LOCKFILES = /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
const MAX = 64 * 1024 * 1024;

// The lockfiles under root and what each pins: [{ file, packages | null }].
export function lockfilesOf(root, gaps = []) {
  const out = [];
  for (const file of walk(root, (n) => LOCKFILES.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    if (!within(root, join(root, file))) return;
    out.push({ file, packages: /\.lockb$/.test(file) ? null : lockedPackages(file, decode(readFileSync(join(root, file)))) });
  });
  return out;
}

const dirOf = (f) => (posix.dirname(f) === '.' ? '' : posix.dirname(f));

// The lockfiles an advisory file speaks for: osv-scanner names its source
// (matched by its trailing path); npm audit does not, so the lockfiles in
// the advisory file's own directory.
function lockfilesFor(entry, file, locks) {
  if (entry.lockfile) {
    const src = entry.lockfile.replace(/\\/g, '/');
    const hit = locks.filter((l) => src === l.file || src.endsWith(`/${l.file}`));
    if (hit.length) return [hit.sort((a, b) => b.file.length - a.file.length)[0]];
  }
  return locks.filter((l) => dirOf(l.file) === dirOf(file));
}

const ext = (locations, note, more = {}) => checked({ strength: 'MUST', cwe: ['CWE-1395'], asvs: ['v5.0.0-15.1.1', 'v5.0.0-15.2.1'], top10: ['A03:2025'], fix: { kind: 'guided', locations, note }, ...more });

function named(advisories) {
  const list = advisories.slice(0, 5).map((a) => `${a.id}${a.aliases.length ? ` (${a.aliases.slice(0, 2).join(', ')})` : ''}${a.title ? `: ${a.title}` : ''}`);
  return list.join('; ') + (advisories.length > 5 ? `; and ${advisories.length - 5} more` : '');
}

function fixText(name, fix, { add, over }) {
  if (!fix) return { says: 'No fix is published yet; check whether the app reaches the affected code, and watch for one.', note: `No fix is published for ${name}: check whether the app reaches the affected code, and upgrade when a fix appears.` };
  if (fix.how === 'parent') return { says: `The fix is to upgrade ${fix.name}${fix.version ? ` to ${fix.version}` : ''}, which pulls it in${fix.major ? ' (a major version: check its changelog)' : ''}.`, note: `Upgrade ${fix.name}${fix.version ? ` to ${fix.version}` : ''}, which pulls ${name} in, then commit the lockfile.` };
  const asked = word(`${name}${fix.version ? `@^${fix.version}` : '@latest'}`);
  const to = fix.version ? ` to ${fix.version} or later` : fix.range ? ` to a version in ${fix.range}` : '';
  return { says: `Fixed${fix.version ? ` in ${fix.version}` : ''}: upgrade${to}.`, note: `Upgrade ${name}${to} (${asked ? `${add} ${asked}` : 'with the package manager of the lockfile'}; for a transitive dependency, upgrade the package that pulls it in, or add ${over}), then commit the lockfile and rerun the audit.` };
}

// The command that writes an advisory file for these lockfiles, and the files it
// writes. npm audit reads npm's own lockfile and stops without one. A path that
// cannot stand in a command gets words and none.
function auditOf(files) {
  const npm = files.every((f) => installing(f).npm);
  const dirs = files.map(dirOf);
  if (npm && files.length < 4) {
    const where = dirs.map((d) => (d ? word(`${d}/`) : 'the root'));
    if (where.every(Boolean)) return { run: `npm audit --json > audit.json${dirs.length > 1 || dirs[0] ? ` in ${where.join(' and in ')}` : ''}`, writes: dirs.map((d) => posix.join(d, 'audit.json')) };
  }
  const named = files.slice(0, 3).map(word);
  if (named.every(Boolean)) return { run: `osv-scanner ${named.map((f) => `--lockfile ${f}`).join(' ')} --format json > osv.json${files.length > 3 ? ', with a --lockfile for each of the others too,' : ''}`, writes: ['osv.json'] };
  return { run: 'osv-scanner over the lockfiles, with its answer as JSON in a file osv.json (a folder here has a character in its name that no command should carry, so none is written out),', writes: ['osv.json'] };
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const locks = lockfilesOf(root, gaps);
  for (const l of locks) if (l.packages === null) notes.push(`${l.file}: a format Kerckhoffs does not read; its packages are not checked`);
  const readable = locks.filter((l) => l.packages?.length);
  const files = readScope(root).advisories ?? [];
  const sources = [];
  for (const file of files) {
    const abs = join(root, file);
    const cannot = (why) => gaps.push(`${CHECK}: advisory file ${file} (kerckhoffs.config.json) cannot be read: ${why}`);
    if (!existsSync(abs)) { cannot('it does not exist'); continue; }
    if (!within(root, abs)) { cannot('not a file inside the scan root'); continue; }
    if (statSync(abs).size > MAX) { cannot('over 64 MB'); continue; }
    let json;
    try { json = JSON.parse(decode(readFileSync(abs))); } catch (e) { cannot(`not JSON (${describe(e)})`); continue; }
    const entries = entriesOf(json);
    if (!entries) { cannot('neither npm audit --json nor osv-scanner --format json output'); continue; }
    sources.push({ file, entries });
  }
  if (!readable.length) return { findings, run: { lockfiles: locks.length, advisoryFiles: files, notes }, incomplete: gaps };
  if (!files.length) {
    const locations = readable.slice(0, 20).map((l) => ({ file: l.file, line: 1 }));
    const table = readTable();
    const audit = auditOf(readable.map((l) => l.file));
    const known = [...new Set(table.rows.map((r) => r.package.replace(/^(react-server-dom)-.*/, '$1-*')))];
    const pinned = readable.reduce((n, l) => n + l.packages.length, 0);
    findings.push(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'info',
      fingerprint: fingerprint(CHECK, 'not-checked'),
      message: `${readable.length === 1 ? `${readable[0].file} pins` : `${readable.length} lockfiles pin`} ${pinned} ${pinned === 1 ? 'package' : 'packages'}, and no advisory file is configured, so only Kerckhoffs's own table was looked in. It holds the critical and high advisories for ${known.join(', ').replace(/, ([^,]*)$/, ' and $1')}, as of ${table.compiled}; other packages were not checked against advisories. Run ${audit.run} and name ${audit.writes.length > 1 ? 'the files' : audit.writes[0]} in kerckhoffs.config.json under "advisories".`,
      floor: 'security', detection: ['config'], rules: ['DEP-01'], where: { locations },
      extension: ext(locations, `Write an advisory file with your own tooling (${audit.run}) and add it to kerckhoffs.config.json: { "advisories": ${JSON.stringify(audit.writes)} }.`, { notJudged: { what: 'advisories', packages: pinned } }),
    }));
    return { findings, run: { lockfiles: locks.length, advisoryFiles: [], notes }, incomplete: gaps };
  }
  const reported = new Set();
  let entriesRead = 0;
  for (const { file, entries } of sources) {
    for (const entry of entries) {
      entriesRead++;
      const targets = lockfilesFor(entry, file, readable);
      if (!targets.length) { notes.push(`${file}: ${entry.name}: no lockfile the file speaks for (${entry.lockfile ? `its source is ${entry.lockfile}` : `none beside it in ${dirOf(file) || 'the root'}`}); not matched`); continue; }
      for (const l of targets) {
        const pinned = l.packages.filter((p) => p.name === entry.name);
        if (!pinned.length) { notes.push(`${file}: ${entry.name} is not in ${l.file} now; the advisory file is older than the lockfile`); continue; }
        for (const p of pinned) {
          if (!entry.covers(p.version)) { notes.push(`${file}: ${l.file} pins ${entry.name} ${p.version}, outside the advisory range; the advisory file is older than the lockfile`); continue; }
          const key = `${l.file}|${p.name}|${p.version}`;
          if (reported.has(key)) continue;
          reported.add(key);
          const fix = entry.fixFor(p.version);
          const { says, note } = fixText(p.name, fix, installing(l.file));
          const locations = [{ file: l.file, line: p.line }];
          findings.push(finding({
            specialist: 'kerckhoffs', check: CHECK, severity: fix ? 'error' : 'info',
            fingerprint: fingerprint(CHECK, l.file, p.name, p.version),
            message: `${l.file}:${p.line} pins ${p.name} ${p.version}, which ${entry.advisories.length === 1 ? 'an advisory covers' : `${entry.advisories.length} advisories cover`} (from ${file}): ${named(entry.advisories)}. ${says} A known advisory does not mean the vulnerable code is reached; check before deciding it can wait.`,
            floor: 'security', detection: ['config'], rules: ['DEP-01'], where: { locations },
            extension: ext(locations, note),
          }));
        }
      }
    }
  }
  return { findings, run: { lockfiles: locks.length, advisoryFiles: files, entries: entriesRead, notes }, incomplete: gaps };
}
