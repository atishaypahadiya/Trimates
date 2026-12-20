import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readReport } from './report.js';
import { countOf, type InspectorAdapter, type InspectorResult, noCounts, type RunOutput } from './types.js';

// Itten 0.5.3, read at its v0.5.3 commit (a2b199f) in packages/itten (inspector/inspect.js, inspector/usage.js,
// docs/CONTRACT.md, the schemas) and run inside Trimates' fence on a page served on 127.0.0.1, 2026-12-18.
// Not on npm and not a program: inspector/inspect.js is committed without the executable bit (100644) and
// documented as
//   node <itten>/inspector/inspect.js <url> [flags]
// so it is linked onto PATH as itten and run with the node on PATH, by its real path: Itten runs as a command
// only when its argv[1], resolved, is its own file.
//   --version        "itten 0.5.3 <commit>"; runs git on its own checkout, within the 2s look.
//   <url> --fast --out <dir>
// The URL must be http or https and already served: Itten starts no server. It renders the page in
// Playwright's headless Chromium (--fast: Chromium alone, 320, 768 and 1440 px, layout, line and page-load
// checks; no contrast, fonts, motion, 200% text, WebKit or Firefox), 10 to 30 seconds. Quick mode, the
// default, adds WebKit and Firefox and took 150 s on Itten's own test print, past the 120 s limit.
// Network: Itten's own code makes none; the browser loads the page and all it asks for, third parties too.
// The fence lets it reach the page's own port on this computer and nothing else, which it ran under.
// Writes: report.json, report.html and crops/ in --out (default ./itten-report, so always given, in the run's
// own folder); <itten>/dist/timings.json unless ITTEN_TIMINGS; a timing lock in ~/.local/state/itten/locks
// unless ITTEN_LOCK_DIR; browser profiles in the temporary folder. There is no fix flag: fixes are another
// command, inspector/fix.js, never run here.
// Programs: the browsers, from Playwright's folder, and git for the version line.
// The system file: itten.system.json in the project, which Itten's action also uses when present.
// Exit codes: 0 complete with no failing finding (info never fails), 1 failing findings (complete or
// partial), 2 refused, 3 partial with none, 64 bad usage or input (a system file that is not valid), 70
// internal failure, 75 the page gave no answer or a server error, 124 the watchdog stopped it.
// Elements are { sel, label, text, rect }: the schema's names, not the contract's "selector".
export const SYSTEM_FILE = 'itten.system.json';

// Where Playwright keeps its browsers: PLAYWRIGHT_BROWSERS_PATH, 0 meaning inside its own package.
export function browsersFolder(env: NodeJS.ProcessEnv, home: string, code: string): string {
  const set = env.PLAYWRIGHT_BROWSERS_PATH;
  if (set === '0') return join(code, 'node_modules', 'playwright-core', '.local-browsers');
  return set || join(home, 'Library', 'Caches', 'ms-playwright');
}

export const ITTEN: InspectorAdapter = {
  id: 'itten',
  name: 'Itten',
  kind: 'design',
  description: 'Design linter for rendered pages: content that sticks out, spacing and type off the scale, lines too long, at phone, tablet and desktop widths.',
  binary: 'itten',
  install: 'in an Itten checkout, npm ci and npx playwright install chromium, then ln -s <itten checkout>/inspector/inspect.js ~/.local/bin/itten',
  input: 'page',
  script: true,
  offline: false,
  readsSecrets: false,
  startsProcesses: true,
  programs: ({ env, home, code }) => [browsersFolder(env, home, code)],
  envFor: (scratch) => ({ ITTEN_TIMINGS: join(scratch, 'timings.json'), ITTEN_LOCK_DIR: join(scratch, 'locks') }),
  scope: "Itten's fast tier: layout, spacing, type and line checks at 320, 768 and 1440 px in Chromium. Contrast, fonts, motion, 200% text and other browsers were not checked.",
  // --out is a folder, and report.json is written in it.
  args: ({ out, folder, url }) => [url ?? '', '--fast', '--out', dirname(out), ...(existsSync(join(folder, SYSTEM_FILE)) ? ['--system', SYSTEM_FILE] : [])],
  parse: parseItten,
};

const lastSaid = (lines: string[]) =>
  lines
    .filter((l) => l.trim() && !l.startsWith('Usage:'))
    .slice(-2)
    .join(' ')
    .slice(0, 400);

export function parseItten(run: RunOutput): Omit<InspectorResult, 'ms' | 'raw'> {
  const error = (why: string) => ({ status: 'error' as const, counts: noCounts(), findings: [], error: why });
  const { code } = run;
  const report = run.report === undefined ? { error: run.reportError ?? 'no report was written' } : readReport(run.report);
  const reason = 'error' in report ? undefined : report.reason;
  if (code === 64) return error(`Itten was given a wrong argument or file (exit 64): ${lastSaid(run.lines) || 'no message'}`);
  if (code === 70) return error(`Itten failed (exit 70): ${lastSaid(run.lines) || 'no message'}`);
  if (code === 75) return error(`The page gave no answer, or answered with a server error, so nothing was judged; trying again may work${reason ? `: ${reason}` : ''}`);
  if (code === 124) return error("Itten's watchdog stopped a run that made no progress; nothing was judged");
  if (code !== 0 && code !== 1 && code !== 2 && code !== 3) return error(code === null ? 'Itten ended without an exit code' : `Itten ended with exit ${code}, which it never uses: ${lastSaid(run.lines) || 'no message'}`);
  // Itten writes "refused" first and the real report last, so one that cannot be read vouches for nothing,
  // whatever the exit code said.
  if ('error' in report) return error(`Itten ended with exit ${code}${code === 1 ? ', saying something failed,' : ''} but ${report.error}, so there is nothing to rely on: ${lastSaid(run.lines) || 'no message'}`);
  if (report.status === 'refused' || code === 2) return error(`Itten judged nothing: ${reason ?? (lastSaid(run.lines) || 'no reason given')}`);
  const failing = report.findings.some((f) => f.severity !== 'info');
  const notes = [...(report.status === 'partial' ? [reason ?? 'not every check ran'] : []), ...(report.unread ? [`${report.unread} finding${report.unread === 1 ? '' : 's'} in the report could not be read`] : [])];
  return {
    status: failing || code === 1 ? 'findings' : 'pass',
    counts: countOf(report.findings),
    findings: report.findings,
    ...(notes.length ? { partial: notes.join('; ') } : {}),
  };
}
