// Runs Erlang's checks on a directory of the owner's own code and writes one
// report/1. Static checks only for now: nothing is run, and no load is
// generated.
//
// Usage: erlang <dir> [--out <file>]
//   The report goes to <file>, or dist/reports/<dir name>/report.json. The
//   flag may come before or after <dir>. Every form is run by
//   scripts/cli-test.js.
//   erlang --version prints the version and the commit it runs from, so it is
//   not mistaken for the Erlang runtime (research/naming.md), and
//   "(uncommitted changes)" when tracked files differ from that commit.
// Scope: erlang.config.json at <dir> may exclude paths that are not part of
//   the app, such as test fixtures and generated output, and name request
//   handlers Erlang cannot find itself (lib/handlers.js):
//     { "exclude": ["fixtures/", "dist/"],
//       "handlers": [{ "file": "src/worker.js", "function": "handle" }] }
//   Every report names the config and each excluded path (run.scope); a
//   config that cannot be read refuses the scan. See lib/scope.js.
// Exit codes (exitCode below; the same in Itten and Kerckhoffs): 0 complete
// with no failing findings, 1 failing findings (whether or not the report is
// also partial), 2 refused, 3 partial with no failing findings (a file could
// not be read, so the silence vouches for nothing; the report's reason names
// each file and why), 64 bad usage (EX_USAGE in sysexits.h), 70 an internal
// failure (EX_SOFTWARE: a crash, lib/crash.js). An error or a
// warning fails a run; info never does, and the summary counts it apart.

import { readFileSync, statSync, realpathSync, existsSync } from 'node:fs';
import { resolve, relative, basename, join, dirname, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { report, write } from '../core/report.js';
import { describe } from '../lib/isolate.js';
import { readSources } from './sources.js';
import { readScope, enter, leave } from '../lib/scope.js';
import { byHand, PRACTICE, practice, TURNED_DOWN } from '../lib/doubt.js';
import { gathered } from './gathered.js';
import { harmOf } from './harm.js';
import { unused } from './unused.js';
import { start as startLeftOut, taken, sentence } from './left-out.js';
import * as noTimeout from '../checks/no-timeout.js';
import * as perItem from '../checks/per-item.js';
import * as unboundedQuery from '../checks/unbounded-query.js';
import * as poolSizing from '../checks/pool-sizing.js';
import * as retryPolicy from '../checks/retry-policy.js';
import * as missingIndex from '../checks/missing-index.js';
import * as rlsCost from '../checks/rls-cost.js';
import * as deadlineOrder from '../checks/deadline-order.js';
import * as dynamicPage from '../checks/dynamic-page.js';
import * as clientLoad from '../checks/client-load.js';
import * as poolExhaustion from '../checks/pool-exhaustion.js';
import * as blockingWork from '../checks/blocking-work.js';
import * as oversizedPayload from '../checks/oversized-payload.js';
import * as memoryGrowth from '../checks/memory-growth.js';
import * as noCache from '../checks/no-cache.js';
import * as coldStart from '../checks/cold-start.js';
import * as noLoadShedding from '../checks/no-load-shedding.js';
import { exitOnCrash, EXIT_INTERNAL } from '../lib/crash.js';
import { badInput, outProblem } from '../lib/inputs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SPECIALIST = 'erlang';
export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
// The commit Erlang runs from, read from .git without running git: HEAD, a
// ref it names (loose or packed), or a worktree's .git file pointing at its
// git directory. The checkout is Erlang's own, or the monorepo it lives in at
// packages/erlang. A change not yet committed does not show. null outside a
// checkout, such as an installed copy, or a copy anywhere else in another
// repository.
export const MONOREPO_PATH = join('packages', 'erlang');
export function commit(root = ROOT) {
  try {
    const top = existsSync(join(root, '.git')) ? root : root.endsWith(sep + MONOREPO_PATH) ? root.slice(0, -(MONOREPO_PATH.length + 1)) : null;
    if (!top) return null;
    root = top;
    let git = join(root, '.git');
    if (!existsSync(git)) return null;
    let common = git;
    if (statSync(git).isFile()) {
      const m = /^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'));
      if (!m) return null;
      git = resolve(root, m[1].trim());
      const c = join(git, 'commondir');
      common = existsSync(c) ? resolve(git, readFileSync(c, 'utf8').trim()) : git;
    }
    const head = readFileSync(join(git, 'HEAD'), 'utf8').trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1];
    if (!ref || ref.includes('..')) return null;
    for (const dir of [git, common]) {
      const loose = join(dir, ref);
      if (existsSync(loose)) { const sha = readFileSync(loose, 'utf8').trim(); return /^[0-9a-f]{40}$/.test(sha) ? sha : null; }
    }
    const packed = join(common, 'packed-refs');
    if (!existsSync(packed)) return null;
    for (const line of readFileSync(packed, 'utf8').split('\n')) {
      const sp = line.indexOf(' ');
      if (sp === 40 && line.slice(sp + 1) === ref && /^[0-9a-f]{40}$/.test(line.slice(0, 40))) return line.slice(0, 40);
    }
    return null;
  } catch { return null; }
}

// What Trimates wrote into a copy it bundled into its npm package, bundled.json: the repository and the commit
// the files were exported from with git archive. Read only where git names no commit, and taken only in the
// shape Trimates writes it. { repo, commit }, or null.
export function bundledFrom(root = ROOT) {
  let b;
  try { b = JSON.parse(readFileSync(join(root, 'bundled.json'), 'utf8')); } catch { return null; }
  const ok = b && typeof b.commit === 'string' && /^[0-9a-f]{40}$/.test(b.commit) && typeof b.repo === 'string' && /^https:\/\/[\w.-]+(\/[\w.-]+)*$/.test(b.repo) && b.repo.length <= 200;
  return ok ? { repo: b.repo, commit: b.commit } : null;
}

// Whether Erlang's tracked files, staged or not, differ from HEAD: git diff
// --quiet HEAD exits 1 when they do, 0 when not. Untracked files do not
// count, and nor, in the monorepo, do files beside packages/erlang. null when
// git cannot say (no git, not a checkout), so nothing is claimed.
export function uncommitted(root = ROOT) {
  const r = spawnSync('git', ['-C', root, 'diff', '--quiet', 'HEAD', '--', '.'], { stdio: 'ignore', timeout: 10_000 });
  return r.status === 1 ? true : r.status === 0 ? false : null;
}

export const CHECKS = [noTimeout, perItem, unboundedQuery, poolSizing, retryPolicy, missingIndex, poolExhaustion, blockingWork, oversizedPayload, memoryGrowth, noCache, coldStart, noLoadShedding, rlsCost, deadlineOrder, dynamicPage, clientLoad];
export const namesOf = (c) => c.CHECKS ?? [c.CHECK];

// The subject as a path relative to the working directory, so a report never
// carries the owner's home directory.
const subjectOf = (dir) => { const r = relative(process.cwd(), dir); return r === '' ? '.' : isAbsolute(r) ? basename(dir) : r; };

// `only` limits the run to the named checks; `modules` replaces the list of
// check modules (for controls); `weigh` false leaves out what turns a finding
// into one to check by hand (lib/doubt.js), for tests of what a check reads;
// `each` true reports the same fault once for each place. A
// check returns { findings, run, doubts?, incomplete? }, doubts a Map from a
// fingerprint to why: any incomplete entry makes the report partial. An error that
// escapes a check stops that check only; the report is partial and names it.
export function scan(dir, { started = new Date(), only = null, modules = CHECKS, weigh = true, each = !weigh } = {}) {
  const given = resolve(dir);
  const base = { specialist: SPECIALIST, version: VERSION, subject: subjectOf(given), started };
  let root;
  try {
    root = realpathSync(given);
    if (!statSync(root).isDirectory()) throw new Error('not a directory');
  } catch (e) {
    return report({ ...base, status: 'refused', reason: `${subjectOf(given)} cannot be read as a directory (${e.code ?? describe(e)})` });
  }
  const scope = readScope(root);
  if (scope.error) return report({ ...base, status: 'refused', reason: `${scope.error}; what is in scope is unknown, so nothing was scanned` });
  const findings = [];
  const incomplete = [];
  const run = { scope: { config: scope.config, exclude: scope.exclude, ...(scope.handlers.length ? { handlers: scope.handlers } : {}), ...(scope.smallTables.length ? { smallTables: scope.smallTables } : {}), ...(scope.database ? { database: scope.database } : {}), notes: scope.notes }, checks: {} };
  enter(root, scope.exclude);
  startLeftOut();
  try {
    const read = readSources(root);
    run.scope.tests = read.tests.length;
    const why = unused(root, read.files, read.tests);
    // Where one of its places is code that serves, the whole of it stays.
    const nobodyWaits = (f) => { const at = (f.where.locations ?? []).map((l) => l.file).filter((x) => read.files.has(x)).map(why); return at.length && at.every(Boolean) ? at[0] : null; };
    for (const c of only ? modules.filter((x) => namesOf(x).some((n) => only.includes(n))) : modules) {
      let r;
      try { r = c.run(root, { started, handlers: scope.handlers, smallTables: scope.smallTables, database: scope.database }); } catch (e) {
        incomplete.push(`${namesOf(c).join('+')}: stopped by an error outside any one file, so nothing it would have found is reported (${describe(e)})`);
        continue;
      }
      const kept = only ? r.findings.filter((f) => only.includes(f.check)) : r.findings;
      findings.push(...kept.map((f) => { if (weigh && PRACTICE.has(f.check)) return practice(f); const doubt = weigh && (r.doubts?.get(f.fingerprint) ?? TURNED_DOWN[f.check] ?? nobodyWaits(f)); return doubt ? byHand(f, doubt) : f; }));
      run.checks[namesOf(c).join('+')] = r.run;
      incomplete.push(...(r.incomplete ?? []));
    }
  } finally { leave(); }
  const said = (each ? findings : gathered(findings)).map((f) => { const harm = harmOf(f); return harm ? { ...f, erlang: { ...f.erlang, harm } } : f; });
  const notJudged = taken();
  if (notJudged.length) run.notJudged = notJudged;
  if (incomplete.length) return report({ ...base, status: 'partial', reason: `not everything could be read: ${[...new Set(incomplete)].join('; ')}`, findings: said, run });
  return report({ ...base, findings: said, run });
}

// Error and warning fail a run; info never does.
export const failing = (f) => f.severity === 'error' || f.severity === 'warning';

export function exitCode(r) {
  if (r.status === 'refused') return 2;
  if (r.findings.some(failing)) return 1;
  return r.status === 'partial' ? 3 : 0;
}

// "complete: 2 failing (1 error, 1 warning), 3 info".
export function summaryOf(r) {
  const n = (sev) => r.findings.filter((f) => f.severity === sev).length;
  const fails = n('error') + n('warning');
  return `${r.status}: ${fails} failing (${n('error')} error, ${n('warning')} warning), ${n('info')} info`;
}

// The command line (bin/erlang.js, the bootstrap, imports this module and
// calls main; a crash after that exits 70 through exitOnCrash).
export function main(args = process.argv.slice(2)) {
  exitOnCrash('erlang');
  if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) {
    const git = commit();
    const bundled = git ? null : bundledFrom();
    // Kept as sha ?? 'unknown' in the line itself: scripts/reference/collect.js reads the line from this source.
    const sha = git ?? (bundled ? `${bundled.commit}, bundled from ${bundled.repo}` : null);
    console.log(`erlang ${VERSION} (commit ${sha ?? 'unknown'}): load and resilience checks (not the Erlang runtime)${git && uncommitted() ? ' (uncommitted changes)' : ''}`);
    process.exit(0);
  }
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args[outAt + 1] : null;
  const dir = args.find((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1));
  const unknown = args.filter((a, i) => a.startsWith('-') && a !== '--out' && i !== outAt + 1);
  if (!dir || (outAt >= 0 && !out) || unknown.length) {
    console.error('usage: erlang <dir> [--out <file>]   |   erlang --version');
    process.exit(64);
  }
  if (out) {
    const problem = outProblem(out);
    if (problem) badInput('erlang', `--out ${problem}`);
  }
  const r = scan(dir);
  const path = out ?? join(ROOT, 'dist', 'reports', basename(resolve(dir)) || 'root', 'report.json');
  try { write(path, r); } catch (e) {
    process.stderr.write(`erlang: internal failure (exit ${EXIT_INTERNAL}): the report could not be written to ${relative(process.cwd(), path)} (${e.code ?? e.message})\n`);
    process.exit(EXIT_INTERNAL);
  }
  for (const f of r.findings) {
    const loc = f.where.locations?.[0];
    console.log(`${f.severity.padEnd(7)} ${f.check}  ${loc ? `${loc.file}:${loc.line ?? ''}` : ''}  ${f.message}`);
  }
  if (r.erlang?.notJudged) console.log(sentence(r.erlang.notJudged));
  console.log(`${summaryOf(r)}${r.reason ? ` (${r.reason})` : ''}. Report: ${relative(process.cwd(), path)}`);
  process.exit(exitCode(r));
}
