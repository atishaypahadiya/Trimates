// dependency-advisory (DEP-01): a package a lockfile pins at a version an
// advisory in Kerckhoffs's own table covers. The table is
// data/advisories.json: critical and high advisories for a few packages,
// one row per GHSA and package, each rechecked on its GitHub advisory page
// on the date the row carries. It ships with Kerckhoffs and is never
// fetched, so an advisory published after its compiled date is not in it;
// known-vuln-dependency reads the owner's own npm audit or osv-scanner file
// for those, and both checks may name the same advisory.
//   error  one finding per advisory the pinned version falls in, by
//          GitHub's ranges or a line the table says has no patch (next
//          11.x for CVE-2025-29927, which names the nearest fixed
//          version). Each is critical or high on GitHub, and DEP-01 treats
//          a known advisory as overdue.
// Whether the code reaches the vulnerable part is not judged. A lockfile
// that stands among a project's tests is to be checked by hand.

import { readFileSync } from 'node:fs';
import { lockfilesOf } from './known-vuln-dependency.js';
import { satisfies, compareVersions, isVersion } from '../lib/semver.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';

export const CHECK = 'dependency-advisory';
const TESTS = /(?:^|\/)(?:tests?|__tests__|e2e|(?:__)?fixtures?(?:__)?|(?:__)?mocks?(?:__)?)\//i;
const TABLE = new URL('../data/advisories.json', import.meta.url);

// GitHub writes a range as comparators joined by commas; semver.js joins
// them by spaces.
const within = (version, range) => satisfies(version, String(range).replace(/,/g, ' '));

// How a row covers a version: { fixedIn } inside GitHub's ranges, where
// fixedIn is the lowest fixed version above it (null if GitHub lists none);
// { fixedIn: null, noFix } on a line the table says has no patch; null when
// the row does not cover it; undefined when a range cannot be read.
export function covers(row, version) {
  const ranges = [row.affected].flat();
  const read = ranges.map((r) => within(version, r));
  if (read.includes(true)) {
    const above = (row.fixed ?? []).filter((v) => compareVersions(v, version) === 1).sort(compareVersions);
    return { fixedIn: above[0] ?? null };
  }
  const noFix = (row.noFix ?? []).find((n) => within(version, n.range) === true);
  if (noFix) return { fixedIn: null, noFix };
  return read.includes(null) || (row.noFix ?? []).some((n) => within(version, n.range) === null) ? undefined : null;
}

export function readTable(url = TABLE) {
  return JSON.parse(readFileSync(url, 'utf8'));
}

const ext = (locations, note, advisory) => checked({ strength: 'MUST', cwe: ['CWE-1395'], asvs: ['v5.0.0-15.1.1', 'v5.0.0-15.2.1'], top10: ['A03:2025'], advisory, fix: { kind: 'guided', locations, note } }, CHECK);

function words(row, p, how, table) {
  const named = `${row.ghsa}${row.cve ? ` (${row.cve})` : ''}`;
  const dated = `From Kerckhoffs's advisory table (compiled ${table.compiled}; this advisory checked ${row.checked}). Whether the code reaches the vulnerable part is not judged.`;
  if (how.noFix) {
    return {
      says: `${named}, rated ${row.severity} by GitHub, covers it. This line has no patch (${how.noFix.range}); the nearest fixed version is ${how.noFix.nearest}, on a later line. ${dated}`,
      note: `No ${p.name} release on this line is patched: upgrade to ${how.noFix.nearest} or later and check its changelog, then commit the lockfile. ${how.noFix.note}`,
    };
  }
  if (!how.fixedIn) {
    return {
      says: `${named}, rated ${row.severity} by GitHub, covers it. GitHub lists no fixed version above ${p.version}. ${dated}`,
      note: `GitHub lists no fixed version of ${p.name} above ${p.version}: see ${row.source} for what to do until one is published.`,
    };
  }
  return {
    says: `${named}, rated ${row.severity} by GitHub, covers it. Fixed in ${how.fixedIn}: upgrade to ${how.fixedIn} or later. ${dated}`,
    note: `Upgrade ${p.name} to ${how.fixedIn} or later (npm install ${p.name}@^${how.fixedIn}; for a transitive dependency, upgrade the package that pulls it in, or add an overrides entry), then commit the lockfile.`,
  };
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let table;
  try { table = readTable(); } catch (e) {
    gaps.push(`${CHECK}: Kerckhoffs's advisory table (data/advisories.json) cannot be read: ${e.message}`);
    return { findings, run: { lockfiles: 0, notes }, incomplete: gaps };
  }
  const byPackage = new Map();
  for (const row of table.rows) byPackage.set(row.package, [...(byPackage.get(row.package) ?? []), row]);
  const locks = lockfilesOf(root, gaps);
  for (const l of locks) if (l.packages === null) notes.push(`${l.file}: a format Kerckhoffs does not read; its packages are not checked`);
  const seen = new Set();
  for (const l of locks) {
    for (const p of l.packages ?? []) {
      const rows = byPackage.get(p.name);
      const key = `${l.file}|${p.name}|${p.version}`;
      if (!rows || seen.has(key)) continue;
      seen.add(key);
      if (!isVersion(p.version)) { notes.push(`${l.file}:${p.line} pins ${p.name} ${p.version}, which is not a version the table's ranges can be compared with; not checked`); continue; }
      for (const row of rows) {
        const how = covers(row, p.version);
        if (how === undefined) { gaps.push(`${CHECK}: a range of ${row.ghsa} in the advisory table cannot be read, so ${p.name} ${p.version} (${l.file}) is not known to be outside it`); continue; }
        if (!how) continue;
        const { says, note } = words(row, p, how, table);
        const locations = [{ file: l.file, line: p.line }];
        const f = finding({
          specialist: 'kerckhoffs', check: CHECK, severity: 'error',
          fingerprint: fingerprint(CHECK, l.file, p.name, p.version, row.ghsa),
          message: `${l.file}:${p.line} pins ${p.name} ${p.version}: ${says}`,
          floor: 'security', detection: ['config'], rules: ['DEP-01'], where: { locations },
          extension: ext(locations, note, { ghsa: row.ghsa, cve: row.cve ?? null, severity: row.severity, package: p.name, version: p.version, fixedIn: how.fixedIn, source: row.source, checked: row.checked }),
        });
        findings.push(TESTS.test(l.file) ? byHand(f, 'the lockfile stands among the tests of the project, and whether what it installs ever serves anyone is not known') : f);
      }
    }
  }
  return { findings, run: { lockfiles: locks.length, table: { compiled: table.compiled, rows: table.rows.length }, notes }, incomplete: gaps };
}
