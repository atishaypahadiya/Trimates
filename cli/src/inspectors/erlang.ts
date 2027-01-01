import { offerIn, setApart } from '../run/offers.js';
import { takeReady } from './ready.js';
import { knownChecks, readReport, type Shape } from './report.js';
import { countOf, type InspectorAdapter, type InspectorResult, noCounts, type RunOutput } from './types.js';

// Erlang 0.5.0, read at its v0.5.0 commit (c48948b) in packages/erlang (bin/erlang.js, lib/erlang.js,
// docs/usage.md) and run on a copy of its fixture L07-no-timeout/planted, 2026-12-18. Not on npm (the package,
// @atishaypahadiya/erlang, is private): the program is bin/erlang.js. Trimates bundles it
// with the TypeScript its lockfile pins, which it parses the service with.
//   erlang <dir> --out <file>   one scan; the flags may come in any order.
//   erlang --version            "erlang 0.5.0 (commit <sha>): load and resilience checks (not the Erlang
//                               runtime)"; reads its .git as files and runs git diff once.
// The report (report/1) goes to --out. Without --out it goes into Erlang's own checkout
// (dist/reports/<dir>/report.json), so --out is always given, a file in a folder of Trimates' own. The
// report is written before a line is printed, and a report that cannot be written exits 70.
// Exit codes: 0 complete with no failing finding (info never fails), 1 failing findings, 2 refused (the
// folder or its erlang.config.json cannot be read), 3 partial with no failing finding, 64 bad usage, 70
// internal failure, a module that would not load included. 75 is its load harnesses' alone and 124 it never
// uses; both are read as a run that judged nothing.
// Static only: it parses the service's source and runs nothing, sends no request and opens no socket. It
// reads example env files (.env.example and the like) for database settings, and never .env. The fence lets
// it read those at the top of the folder, by suffix (.example, .sample, .template), and no other env file;
// Trimates hides every value in them in all Erlang says (cli/CONTRACT.md). An example file of another name, such
// as .env.dist, stays refused, and Erlang then says it could not be read and the run is partial.
// Writes: the report alone. Its fixes are suggestions in the report; lib/fix.js, which applies them, is never
// called by a scan.
// Live load testing (its Docker and k6 harnesses, npm run trace and npm run load) is not run from here: it
// starts the service and sends it traffic, which waits for M4's runner on a copy of the app.
export const ERLANG_CHECKS = [
  'blocking-work', 'client-load', 'cold-start', 'deadline-order', 'dynamic-page', 'memory-growth', 'missing-index', 'n-plus-one', 'no-cache', 'no-load-shedding',
  'no-timeout', 'oversized-payload', 'per-row-writes', 'pool-exhaustion', 'pool-sizing', 'retry-budget', 'retry-policy', 'rls-cost', 'unbounded-query',
];
export const ERLANG: InspectorAdapter = {
  id: 'erlang',
  name: 'Erlang',
  kind: 'reliability',
  description: 'Load checker for Node.js services, read from the source: calls with no timeout, unbounded queries, a query per item, pools and limits that break under load.',
  binary: 'erlang',
  entry: 'bin/erlang.js',
  offline: true,
  readsSecrets: false,
  readsEnvExamples: true,
  readsSecretSources: ERLANG_CHECKS,
  startsProcesses: false,
  scope: "Load is checked by reading only: Trimates read the service's source and ran nothing, so no load was sent and no number was measured. A clean result is not a load test.",
  args: ({ target, out }) => [target, '--out', out],
  parse: parseErlang,
};

// Its own line ("erlang: internal failure (exit 70): …") over the stack trace that follows it.
const lastSaid = (lines: string[]) =>
  (lines.find((l) => l.startsWith('erlang: ')) ??
    lines
      .filter((l) => l.trim())
      .slice(-2)
      .join(' ')).slice(0, 400);

const NAME = /^[\w.$-]{1,128}$/;
const withAbout: Shape = (written, finding) => {
  const e = (written.erlang ?? {}) as Record<string, unknown>;
  const name = (v: unknown) => (typeof v === 'string' && NAME.test(v) ? v : undefined);
  const [table, payload] = [name(e.table), name(e.payload)];
  const columns = Array.isArray(e.index) && e.index.length <= 32 && e.index.every(name) ? (e.index as string[]) : undefined;
  // The paths whose files the edits compress, and nothing else.
  const covers = Array.isArray(e.covers) && e.covers.length <= 20 && e.covers.every((v) => typeof v === 'string' && /^\/[\w./*:-]{0,200}$/.test(v)) ? (e.covers as string[]) : undefined;
  // A pool with a limit on its queries and none on connecting is reported too, and is another matter.
  const waits = e.client === 'pg' && typeof written.message === 'string' && written.message.includes('no statement_timeout or query_timeout');
  return table || payload || waits || covers ? { ...finding, about: { ...(table ? { table } : {}), ...(columns?.length ? { columns } : {}), ...(payload ? { payload } : {}), ...(waits ? { waits: 'pg' as const } : {}), ...(covers?.length ? { covers } : {}) } } : finding;
};
// What Erlang is unsure of, and what is worth doing and no problem, are said as that and counted as no issue.
const shaped: Shape = (written, read) => {
  const ext = (written.erlang ?? {}) as Record<string, unknown>;
  const look = read.severity !== 'info' ? undefined : ext.byHand ? ('by-hand' as const) : ext.goodPractice ? ('good-practice' as const) : undefined;
  const f = setApart('erlang', takeReady('erlang')(written, withAbout(written, look ? { ...read, look } : read)));
  // An edit that changes what people see comes beside advice and never as a fix, with a line on what changes.
  const said = (ext.offer && typeof ext.offer === 'object' ? ext.offer : {}) as Record<string, unknown>;
  const own = f.offer || f.ready ? undefined : offerIn({ changes: said.note, why: 'the list grows with the table', may: [], edits: said.edits });
  return own && 'offer' in own && !own.offer.edits.some((e) => 'was' in e) ? { ...f, offer: { changes: own.offer.changes, may: [], edits: own.offer.edits } } : f;
};

export function parseErlang(run: RunOutput): Omit<InspectorResult, 'ms' | 'raw'> {
  const error = (why: string) => ({ status: 'error' as const, counts: noCounts(), findings: [], error: why });
  const { code } = run;
  const said = lastSaid(run.lines) || 'no message';
  if (code === 64) return error(`The load check was given a wrong argument (exit 64): ${said}`);
  if (code === 70) return error(`The load check failed (exit 70): ${said}`);
  if (code === 75) return error(`The load check ended with exit 75, which only its load harnesses use, so nothing was judged: ${said}`);
  if (code === 124) return error('The load check was stopped by a watchdog (exit 124), so nothing was judged');
  if (code !== 0 && code !== 1 && code !== 2 && code !== 3) return error(code === null ? 'The load check ended without an exit code' : `The load check ended with exit ${code}, which it never uses: ${said}`);
  // It writes the report before it prints anything, so with no report to read, what it printed vouches for
  // nothing, whatever the exit code said.
  const report = run.report === undefined ? { error: run.reportError ?? 'no report was written' } : readReport(run.report, shaped);
  if ('error' in report) return error(`The load check ended with exit ${code}${code === 1 ? ', saying something failed,' : ''} but ${report.error}, so there is nothing to rely on: ${said}`);
  if (report.status === 'refused' || code === 2) return error(`The load check judged nothing: ${report.reason ?? said}`);
  const failing = report.findings.some((f) => f.severity !== 'info');
  const known = knownChecks(run.report!, 'erlang');
  const notes = [...(report.status === 'partial' ? [report.reason ?? 'not everything could be read'] : []), ...(report.unread ? [`${report.unread} finding${report.unread === 1 ? '' : 's'} in the report could not be read`] : [])];
  return {
    // The exit code and the report agree on a well-formed run; where they do not, the more cautious wins.
    status: failing || code === 1 ? 'findings' : 'pass',
    counts: countOf(report.findings),
    findings: report.findings,
    ...(notes.length ? { partial: notes.join('; ') } : {}),
    ...(known.length ? { known } : {}),
  };
}
