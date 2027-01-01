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
//   warning  the same, where the project's own files show that no code that
//          runs loads the package (no import, or one in a comment, a test, a
//          script run by hand or of its types alone), or that what the
//          advisory needs is not there; the text says which.
// Whether the code reaches the vulnerable part is not judged. A lockfile
// that stands among a project's tests, or that package.json has left behind,
// is to be checked by hand.

import { readFileSync } from 'node:fs';
import { lockfilesOf } from './known-vuln-dependency.js';
import { packageAt } from '../lib/shell.js';
import { onlySharedKeys, usesOf } from '../lib/package-use.js';
import { installing } from '../lib/lockfile.js';
import { satisfies, compareVersions, isVersion } from '../lib/semver.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { staleness } from '../lib/stale-lock.js';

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

// The lowest version above this one that no row covers, as the version one
// advisory is fixed in may be covered by the next.
export function clearOf(rows, version) {
  const known = rows.flatMap((r) => [...(r.fixed ?? []), ...(r.noFix ?? []).map((n) => n.nearest)]).filter((v) => compareVersions(v, version) === 1);
  return known.sort(compareVersions).find((v) => rows.every((r) => covers(r, v) === null)) ?? null;
}

export function readTable(url = TABLE) {
  return JSON.parse(readFileSync(url, 'utf8'));
}

// A page server answers whoever asks. What the code calls by itself is reached
// only by a call of the right kind.
const CALLED = new Set(['axios']);
const noMiddleware = (uses, lockfile) => (uses.texts().some((x) => /(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]sx?$/.test(x.file)) ? null : `it gets past what middleware.js or proxy.js refuses, and ${lockfile.includes('/') ? `${lockfile.slice(0, lockfile.lastIndexOf('/'))} has` : 'the project has'} no such file`);

const ext = (locations, note, advisory) => checked({ strength: 'MUST', cwe: ['CWE-1395'], asvs: ['v5.0.0-15.1.1', 'v5.0.0-15.2.1'], top10: ['A03:2025'], advisory, fix: { kind: 'guided', locations, note } }, CHECK);

function words(row, p, how, clear, table, { add, over }, out, past) {
  const named = `${row.ghsa}${row.cve ? ` (${row.cve})` : ''}`;
  const dated = `From Kerckhoffs's advisory table (compiled ${table.compiled}; this advisory checked ${row.checked}). ${out ? `A warning and not an error: ${out}.` : past ? `As it stands ${past}.` : 'Whether the code reaches the vulnerable part is not judged.'}`;
  const first = how.noFix?.nearest ?? how.fixedIn;
  const open = clear !== first;
  const to = !open ? `upgrade to ${first} or later` : clear ? `other advisories in the table cover ${first}, so upgrade to ${clear} or later, the lowest version that none of them covers` : `other advisories in the table cover ${first} too, and it names no version that none of them covers`;
  if (how.noFix) {
    return {
      says: `${named}, rated ${row.severity} by GitHub, covers it. This line has no patch (${how.noFix.range}); the nearest fixed version is ${first}, on a later line${open ? `: ${to}` : ''}. ${dated}`,
      note: `No ${p.name} release on this line is patched: upgrade to ${clear ?? first} or later and check its changelog, then commit the lockfile. ${how.noFix.note}`,
    };
  }
  if (!how.fixedIn) {
    return {
      says: `${named}, rated ${row.severity} by GitHub, covers it. GitHub lists no fixed version above ${p.version}. ${dated}`,
      note: `GitHub lists no fixed version of ${p.name} above ${p.version}: see ${row.source} for what to do until one is published.`,
    };
  }
  const asked = packageAt(p.name, clear ?? first);
  return {
    says: `${named}, rated ${row.severity} by GitHub, covers it. Fixed in ${first}: ${to}. ${dated}`,
    note: `Upgrade ${p.name} to ${clear ?? first} or later (${asked ? `${add} ${asked}` : 'with the package manager of the lockfile'}; for a transitive dependency, upgrade the package that pulls it in, or add ${over}), then commit the lockfile.`,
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
    const stale = staleness(root, l, locks);
    const uses = usesOf(root, l.file);
    for (const p of l.packages ?? []) {
      const rows = byPackage.get(p.name);
      const key = `${l.file}|${p.name}|${p.version}`;
      if (!rows || seen.has(key)) continue;
      seen.add(key);
      if (!isVersion(p.version)) { notes.push(`${l.file}:${p.line} pins ${p.name} ${p.version}, which is not a version the table's ranges can be compared with; not checked`); continue; }
      const clear = clearOf(rows, p.version);
      // Only what is known to do its work when it is loaded may be idle: a
      // bundler takes in the others.
      const idle = p.name === 'next' ? uses.shippedWithout(p.name) : ['axios', 'jsonwebtoken'].includes(p.name) ? uses.idle(p.name) : null;
      // The first one is what a reader sees, so what the project has nothing of stands last.
      const none = noMiddleware(uses, l.file);
      const passed = (row) => (row.reachability === 'middleware-auth' ? none : null);
      const others = rows.some((row) => !passed(row) && covers(row, p.version));
      for (const row of [...rows.filter((q) => !passed(q)), ...rows.filter(passed)]) {
        const how = covers(row, p.version);
        if (how === undefined) { gaps.push(`${CHECK}: a range of ${row.ghsa} in the advisory table cannot be read, so ${p.name} ${p.version} (${l.file}) is not known to be outside it`); continue; }
        if (!how) continue;
        const out = idle ?? (row.needs === 'asymmetric-key' ? onlySharedKeys(uses, p.name) : CALLED.has(p.name) ? `${p.name} does only what the code asks of it, and whether any call to it is of the kind this needs is not judged` : null);
        const past = passed(row);
        const { says, note } = words(row, p, how, clear, table, installing(l.file), out ?? (others ? null : past), past);
        const locations = [{ file: l.file, line: p.line }];
        const f = finding({
          specialist: 'kerckhoffs', check: CHECK, severity: out || past && !others ? 'warning' : 'error',
          fingerprint: fingerprint(CHECK, l.file, p.name, p.version, row.ghsa),
          message: `${l.file}:${p.line} pins ${p.name} ${p.version}: ${says}`,
          floor: 'security', detection: ['config'], rules: ['DEP-01'], where: { locations },
          extension: ext(locations, note, { ghsa: row.ghsa, cve: row.cve ?? null, severity: row.severity, package: p.name, version: p.version, fixedIn: how.fixedIn, clearIn: clear, source: row.source, checked: row.checked }),
        });
        findings.push(TESTS.test(l.file) ? byHand(f, 'the lockfile stands among the tests of the project, and whether what it installs ever serves anyone is not known') : stale ? byHand(f, stale) : f);
      }
    }
  }
  return { findings, run: { lockfiles: locks.length, table: { compiled: table.compiled, rows: table.rows.length }, notes }, incomplete: gaps };
}
