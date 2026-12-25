// The step behind action.yml. Its inputs arrive as KERCKHOFFS_PATH,
// KERCKHOFFS_FAIL_ON, KERCKHOFFS_PARTIAL and KERCKHOFFS_OUT, because a
// composite action passes inputs through the environment. GITHUB_OUTPUT and
// GITHUB_STEP_SUMMARY are optional so that scripts/action-test.js can run it
// outside a runner.

import { spawnSync } from 'node:child_process';
import { readFileSync, appendFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Whether the step fails, from the command's exit code and the report's
// counts. The command's own code already orders them (exitCode() in
// bin/kerckhoffs.js: refused 2, failing findings 1, partial 3, else 0), and
// 64 and 70 judge nothing, so those three always fail. A partial run can
// also exit 1, so partial is read from the status, not only from 3.
export function verdict({ code, status, errors, warnings }, { failOn = 'warnings', partial = 'fail' } = {}) {
  if (![0, 1, 3].includes(code)) return { fail: true, why: code === 2 ? 'the scan was refused' : code === 64 ? 'bad usage' : `the command exited ${code}` };
  if (status === 'partial' && partial === 'fail') return { fail: true, why: 'the scan was partial' };
  if (failOn === 'errors' && errors > 0) return { fail: true, why: `${errors} error finding(s)` };
  if (failOn === 'warnings' && errors + warnings > 0) return { fail: true, why: `${errors} error and ${warnings} warning finding(s)` };
  return { fail: false, why: '' };
}

// Finding messages and the reason quote text from the scanned code (a
// policy name, a condition, a path), and a pull request from a fork chooses
// that text. Every markdown and HTML control character is escaped and lines
// are joined, so the summary shows the text and never renders a link, an
// image or markup from it.
export const plain = (text) => String(text).replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}[\]()#+\-.!|~>]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function summary(report, result, v) {
  return [
    '## Kerckhoffs',
    '',
    `The scan was ${plain(result.status)}: ${result.errors} error, ${result.warnings} warning and ${result.info} info finding(s).`,
    report?.reason ? `\nReason: ${plain(report.reason)}` : '',
    '',
    ...(report?.findings ?? []).filter((f) => f.severity !== 'info').map((f) => `- **${plain(f.severity)}** ${plain(f.check)}: ${plain(f.message)}`),
    '',
    v.fail ? `The step failed: ${plain(v.why)}.` : 'The step passed.',
  ].join('\n') + '\n';
}

export function main(env = process.env) {
  const failOn = env.KERCKHOFFS_FAIL_ON || 'warnings';
  const partial = env.KERCKHOFFS_PARTIAL || 'fail';
  if (!['errors', 'warnings', 'never'].includes(failOn)) { console.error(`Kerckhoffs action: fail-on must be errors, warnings or never, not ${failOn}`); return 64; }
  if (!['fail', 'pass'].includes(partial)) { console.error(`Kerckhoffs action: partial must be fail or pass, not ${partial}`); return 64; }
  const out = resolve(env.KERCKHOFFS_OUT || join(ROOT, 'dist', 'action'));
  mkdirSync(out, { recursive: true });
  const reportPath = join(out, 'report.json');
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'kerckhoffs.js'), env.KERCKHOFFS_PATH || '.', '--out', reportPath], { encoding: 'utf8' });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  const code = r.status ?? 70;
  const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null;
  const count = (s) => report?.findings.filter((f) => f.severity === s).length ?? 0;
  const result = { code, status: report?.status ?? 'refused', errors: count('error'), warnings: count('warning'), info: count('info') };
  const v = verdict(result, { failOn, partial });

  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, [`status=${result.status}`, `errors=${result.errors}`, `warnings=${result.warnings}`, `info=${result.info}`, `exit-code=${code}`, `report-path=${report ? reportPath : ''}`].join('\n') + '\n');
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary(report, result, v));
  if (v.fail) console.error(`Kerckhoffs action: the step failed: ${v.why}`);
  return v.fail ? 1 : 0;
}

// Compared as real paths, as bin/kerckhoffs.js does, so a symlinked checkout still runs.
const invoked = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
// A pipe on macOS is written later, and exit() drops what still waits.
if (process.argv[1] && invoked()) { const code = main(); process.stdout.write('', () => process.exit(code)); }
