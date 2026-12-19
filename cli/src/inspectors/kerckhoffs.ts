import { findingsFromOutput, readReport } from './report.js';
import { countOf, type InspectorAdapter, type InspectorResult, noCounts, type RunOutput } from './types.js';

// Kerckhoffs 0.6.0, read from ~/projects/kerckhoffs (bin/kerckhoffs.js and docs/CONTRACT.md) and run on its
// fixtures, 2026-12-18. Not on npm (the package is private): the program is bin/kerckhoffs.js, linked onto
// PATH as kerckhoffs.
//   kerckhoffs <dir> --out <file>     one scan; the flags may come in any order.
//   kerckhoffs --version              "kerckhoffs 0.6.0 <commit>"; runs git on its own checkout.
// The report (report/1) goes to --out. Without --out it goes into Kerckhoffs' own checkout
// (dist/reports/<dir>/report.json), so --out is always given, a file in a folder of Trimates' own.
// Standard output: a line per finding and a summary; standard error: usage, or what failed on exit 70.
// Exit codes: 0 complete with no failing finding (info never fails), 1 failing findings, 2 refused, 3 partial
// with no failing finding, 64 bad usage, 70 internal failure; 75 is reserved and never used.
// Network: none without --live or --live-db, which are never passed: "opens no sockets, makes no DNS lookups
// and starts no processes". It reads only files: the folder, its .git as files, and git's ignore settings.
// Writes: the report alone. There is no --fix or any flag that changes the folder.
export const KERCKHOFFS: InspectorAdapter = {
  id: 'kerckhoffs',
  name: 'Kerckhoffs',
  kind: 'security',
  description: 'Security scanner for apps on Supabase and Firebase: open tables, leaked keys, unchecked routes.',
  binary: 'kerckhoffs',
  install: 'ln -s <kerckhoffs checkout>/bin/kerckhoffs.js ~/.local/bin/kerckhoffs',
  offline: true,
  readsSecrets: true,
  startsProcesses: false,
  args: ({ target, out }) => [target, '--out', out],
  parse: parseKerckhoffs,
};

const lastSaid = (lines: string[]) =>
  lines
    .filter((l) => l.trim())
    .slice(-2)
    .join(' ')
    .slice(0, 400);

export function parseKerckhoffs(run: RunOutput): Omit<InspectorResult, 'ms' | 'raw'> {
  const error = (why: string) => ({ status: 'error' as const, counts: noCounts(), findings: [], error: why });
  const { code } = run;
  if (code === 64) return error(`Kerckhoffs was given a wrong argument (exit 64): ${lastSaid(run.lines) || 'no message'}`);
  if (code === 70) return error(`Kerckhoffs failed (exit 70): ${lastSaid(run.lines) || 'no message'}`);
  if (code !== 0 && code !== 1 && code !== 2 && code !== 3) return error(code === null ? 'Kerckhoffs ended without an exit code' : `Kerckhoffs ended with exit ${code}, which it never uses: ${lastSaid(run.lines) || 'no message'}`);

  const report = run.report === undefined ? { error: run.reportError ?? 'no report was written' } : readReport(run.report);
  if ('error' in report) {
    if (code === 2) return error(`Kerckhoffs refused the scan, and ${report.error}: ${lastSaid(run.lines)}`);
    // What it printed still says what it found; the exit code says whether that is all of it.
    const findings = findingsFromOutput(run.lines);
    const failing = findings.some((f) => f.severity !== 'info');
    if (code === 1 && !failing) return error(`Kerckhoffs found failing findings, but ${report.error} and its output names none`);
    return {
      status: failing ? 'findings' : 'pass',
      counts: countOf(findings),
      findings,
      partial: `${report.error}; these are from what Kerckhoffs printed${code === 3 ? ', and it said not everything could be read' : ''}`,
    };
  }
  if (report.status === 'refused' || code === 2) return error(`Kerckhoffs refused the scan: ${report.reason ?? 'no reason given'}`);
  const failing = report.findings.some((f) => f.severity !== 'info');
  const notes = [...(report.status === 'partial' ? [report.reason ?? 'not everything could be read'] : []), ...(report.unread ? [`${report.unread} finding${report.unread === 1 ? '' : 's'} in the report could not be read`] : [])];
  return {
    // The exit code and the report agree on a well-formed run; where they do not, the more cautious wins.
    status: failing || code === 1 ? 'findings' : 'pass',
    counts: countOf(report.findings),
    findings: report.findings,
    ...(notes.length ? { partial: notes.join('; ') } : {}),
  };
}
