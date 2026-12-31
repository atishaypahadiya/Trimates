// The GitHub Action's step (scripts/action.js), run outside a runner: its
// verdict for every exit code exitCode() can give, and whole runs on a
// planted twin, a project with nothing to report, an empty directory and a
// missing one, with the outputs and job summary it writes.
//
// Usage: node scripts/action-test.js     exit 0 when every case holds

import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdict, main, summary, plain } from './action.js';
import { exitCode } from '../bin/kerckhoffs.js';
import { copyTwin } from './fixture-test.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = join(ROOT, 'dist', 'action-test');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  action: ${name}${detail && !cond ? `  (${detail})` : ''}`); };

// The verdict agrees with exitCode() on every kind of report: a step that
// fails on warnings fails exactly when the command exits non-zero.
const finding = (severity) => ({ severity });
const reports = [
  { status: 'complete', findings: [] },
  { status: 'complete', findings: [finding('info')] },
  { status: 'complete', findings: [finding('warning')] },
  { status: 'complete', findings: [finding('error'), finding('info')] },
  { status: 'partial', findings: [] },
  { status: 'partial', findings: [finding('error')] },
  { status: 'refused', findings: [] },
];
for (const r of reports) {
  const code = exitCode(r);
  const n = (s) => r.findings.filter((f) => f.severity === s).length;
  const v = verdict({ code, status: r.status, errors: n('error'), warnings: n('warning') });
  ok(`${r.status} with ${r.findings.map((f) => f.severity).join(', ') || 'no findings'}: exit ${code}, the default step ${code ? 'fails' : 'passes'}`, v.fail === (code !== 0), v.why);
}
ok('fail-on errors passes a warning', !verdict({ code: 1, status: 'complete', errors: 0, warnings: 1 }, { failOn: 'errors' }).fail);
ok('fail-on errors fails an error', verdict({ code: 1, status: 'complete', errors: 1, warnings: 0 }, { failOn: 'errors' }).fail);
ok('fail-on never passes an error', !verdict({ code: 1, status: 'complete', errors: 1, warnings: 0 }, { failOn: 'never' }).fail);
ok('partial pass lets a partial run through', !verdict({ code: 3, status: 'partial', errors: 0, warnings: 0 }, { partial: 'pass' }).fail);
ok('partial fail stops a partial run that also has an error, with fail-on never', verdict({ code: 1, status: 'partial', errors: 1, warnings: 0 }, { failOn: 'never', partial: 'fail' }).fail);
for (const code of [2, 64, 70]) ok(`exit ${code} fails whatever the inputs`, verdict({ code, status: 'refused', errors: 0, warnings: 0 }, { failOn: 'never', partial: 'pass' }).fail);

// Text from the scanned code reaches the summary as text: no link, image,
// HTML or extra line can be made from a finding's message or the reason.
const hostile = { status: 'partial', reason: 'policy <img src=x onerror=alert(1)>\n## Fake heading', findings: [{ severity: 'error', check: 'rls-permissive', message: 'policy [sign in](https://attacker.example) ![x](https://attacker.example/p.png) `code` **bold** <script>alert(1)</script>\n- fake item' }] };
const md = summary(hostile, { status: 'partial', errors: 1, warnings: 0, info: 0 }, { fail: true, why: 'the scan was partial' });
ok('summary: a link, an image and HTML in a message or the reason are escaped', !/\]\(|<img|<script|(^|[^\\])`/.test(md) && md.includes('\\[sign in\\]\\(https://attacker\\.example\\)') && md.includes('&lt;script\\>'), md);
ok('summary: a newline in a message or the reason starts no line of its own', !/^## Fake heading|^- fake item/m.test(md), md);
ok('summary: plain text reads the same, its characters escaped', plain('a_b (c)') === 'a\\_b \\(c\\)', plain('a_b (c)'));

// Whole runs, writing the runner's files into a scratch directory.
rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(join(SCRATCH, 'empty'), { recursive: true });
const run = (name, path, inputs = {}) => {
  const dir = join(SCRATCH, name);
  mkdirSync(dir, { recursive: true });
  const env = { KERCKHOFFS_PATH: path, KERCKHOFFS_OUT: join(dir, 'out'), GITHUB_OUTPUT: join(dir, 'output'), GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), ...inputs };
  const log = console.log; const err = process.stderr.write.bind(process.stderr); const out = process.stdout.write.bind(process.stdout);
  process.stdout.write = () => true; process.stderr.write = () => true;
  let code;
  try { code = main(env); } finally { process.stdout.write = out; process.stderr.write = err; console.log = log; }
  const output = existsSync(env.GITHUB_OUTPUT) ? Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2))) : {};
  const summary = existsSync(env.GITHUB_STEP_SUMMARY) ? readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8') : '';
  return { code, output, summary };
};
const planted = join(SCRATCH, 'planted-app');
// A fixture's clean twin is scored with its own check alone, and a full scan
// still finds other checks' warnings in it, so a project with nothing to
// report is written here.
const clean = join(SCRATCH, 'quiet-app');
copyTwin('jwt-unverified', 'vulnerable', planted);
mkdirSync(clean, { recursive: true });
writeFileSync(join(clean, 'README.md'), '# Notes\n\nA page with nothing to judge.\n');
writeFileSync(join(clean, 'math.js'), 'export const add = (a, b) => a + b;\n');

let r = run('planted', planted);
ok('planted twin: the step fails, with an error for each of its two faults and exit-code 1 in the outputs', r.code === 1 && r.output.errors === '2' && r.output['exit-code'] === '1' && r.output.status === 'complete', JSON.stringify(r.output));
ok('planted twin: the summary names each error and says the step failed', (r.summary.match(/^- \*\*error\*\* jwt\\-unverified:/gm) ?? []).length === 2 && r.summary.includes('The step failed'), r.summary);
ok('planted twin: the report path is given and exists', r.output['report-path'] && existsSync(r.output['report-path']));
r = run('planted-never', planted, { KERCKHOFFS_FAIL_ON: 'never' });
ok('planted twin with fail-on never: the step passes', r.code === 0 && r.output['exit-code'] === '1', JSON.stringify(r.output));
r = run('clean', clean);
ok('a project with nothing to report: the step passes, status complete, no errors or warnings', r.code === 0 && r.output.status === 'complete' && r.output.errors === '0' && r.output.warnings === '0', JSON.stringify(r.output));
r = run('empty', join(SCRATCH, 'empty'));
ok('empty directory: partial, exit-code 3, the step fails and the summary gives the reason', r.code === 1 && r.output.status === 'partial' && r.output['exit-code'] === '3' && r.summary.includes('Reason: '), JSON.stringify(r.output));
r = run('empty-pass', join(SCRATCH, 'empty'), { KERCKHOFFS_PARTIAL: 'pass' });
ok('empty directory with partial pass: the step passes', r.code === 0, JSON.stringify(r.output));
r = run('missing', join(SCRATCH, 'nowhere'), { KERCKHOFFS_FAIL_ON: 'never', KERCKHOFFS_PARTIAL: 'pass' });
ok('missing directory: refused, exit-code 2, the step fails whatever the inputs', r.code === 1 && r.output['exit-code'] === '2' && r.output.status === 'refused', JSON.stringify(r.output));
r = run('bad-input', clean, { KERCKHOFFS_FAIL_ON: 'sometimes' });
ok('an unknown fail-on is refused as bad usage', r.code === 64);

rmSync(SCRATCH, { recursive: true, force: true });
console.log(failed ? `\n${failed} action case(s) failed` : '\nevery action case holds');
process.exit(failed ? 1 : 0);
