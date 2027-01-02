// The local-deployment halves, scored (scripts/live-check.sh starts and
// stops the servers), for the pair named first: live-shop, or live-hono
// and live-fastify, apps of those two. prepare: copies each twin of its fixture to dist/live/<twin>
// with its real names. score <vulnerable port> <clean
// port>: scans each running twin with --live on 127.0.0.1 and scores the
// findings observed live against the pair's defects.json, which
// names each row by its endpoint. hostile <vulnerable port> <clean port>:
// scans each twin again, run with scripts/hostile-target.js, and compares
// with the plain reports score wrote: partial, naming GET /.git/HEAD, and
// every other verdict the same.

import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanLive } from '../bin/kerckhoffs.js';
import { write } from '../core/report.js';
import { score, format, passed } from '../core/fixture-score.js';
import { copyTwin } from './fixture-test.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [pair, mode, ...ports] = process.argv.slice(2);
const FOLLOWED = ['live-hono', 'live-fastify'];
if (!['live-shop', ...FOLLOWED].includes(pair)) usage();
function usage() {
  console.error('usage: node scripts/live-check.js <live-shop | live-hono | live-fastify> prepare | score <vulnerable port> <clean port> | hostile <vulnerable port> <clean port>');
  process.exit(64);
}
const WORK = join(ROOT, 'dist', 'live');
const MARK = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
const spec = JSON.parse(readFileSync(join(ROOT, 'fixtures', pair, 'defects.json'), 'utf8'));

// The servers are started for this alone and stopped after, so they stand for a copy. The launcher's word cannot be left
// where it belongs without root, so the check of it reads this one.
const WORD = 'a'.repeat(32);
// Each server answers on ::1 too (second-door.js).
const COPY = { interfaces: () => ({ lo: [{ address: '::1', family: 'IPv6', internal: false }] }), copy: WORD, copyAt: { at: '/copy/word', uid: 1000, read: () => WORD, stat: (f) => ({ uid: 0, mode: 0o440, isFile: () => f === '/copy/word', isDirectory: () => f === '/copy' }) } };
// The fixture accounts, in the variables kerckhoffs.brief.json names.
export const LIVE_ENV = {
  KERCKHOFFS_LIVE_A_EMAIL: 'alice@example.test', KERCKHOFFS_LIVE_A_PASSWORD: 'fixture-password-a',
  KERCKHOFFS_LIVE_B_EMAIL: 'bob@example.test', KERCKHOFFS_LIVE_B_PASSWORD: 'fixture-password-b',
};

// Only what was observed live is scored: the static half of each row has
// its own pair. A timing-based observation whose rounds disagreed (info,
// "Timing unreliable") is set aside: its row is not judged on
// this machine, said loudly, and neither caught nor a false positive.
const UNRELIABLE = (f) => f.severity === 'info' && /^Timing unreliable/.test(f.message);
const liveOnly = (r) => ({ ...r, findings: r.findings.filter((f) => f.detection.includes('live') && !UNRELIABLE(f)) });
const unjudged = [];
// How many rows each table of a followed app's fixture holds.
const rows = async (port) => (await fetch(`http://127.0.0.1:${port}/counts`)).text();
// The code shows each of these as well: one seen both ways is one finding.
const apart = (r) => spec.defects.filter((d) => d.check !== 'cors-origin').flatMap((d) => {
  const on = r.findings.filter((f) => f.check === d.check && f.where.endpoints?.some((e) => e.method === d.where.endpoint.method && e.route === d.where.endpoint.route));
  return on.length > 1 || on.some((f) => f.detection.includes('live') && !f.detection.includes('static')) ? [`${d.id} is ${on.length} findings, and seen live it should be the code's own`] : [];
});

if (mode === 'prepare') {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  for (const twin of ['vulnerable', 'clean']) copyTwin(pair, twin, join(WORK, twin));
} else if (mode === 'score') {
  const reports = {};
  const problems = [];
  for (const [twin, port] of [['vulnerable', ports[0]], ['clean', ports[1]]]) {
    if (!/^\d+$/.test(port ?? '')) { console.error(`live-check: no port for the ${twin} twin`); process.exit(64); }
    const held = FOLLOWED.includes(pair) ? await rows(port) : null;
    const r = await scanLive(join(WORK, twin), `http://127.0.0.1:${port}`, { only: spec.checks, env: LIVE_ENV, measured: false, ...COPY });
    if (held !== null && held !== await rows(port)) problems.push(`${twin}: the probe changed what the app keeps`);
    if (FOLLOWED.includes(pair)) problems.push(...apart(r).map((p) => `${twin}: ${p}`));
    write(join(WORK, `${twin}-report.json`), r);
    if (JSON.stringify(r).includes(MARK)) problems.push(`${twin}: the report contains a fixture value (${MARK})`);
    for (const v of Object.values(LIVE_ENV)) if (JSON.stringify(r).includes(v)) problems.push(`${twin}: the report contains a test account's credential`);
    const run = r.kerckhoffs ?? {};
    if (!run.live?.requests) problems.push(`${twin}: no request was sent`);
    reports[twin] = liveOnly(r);
    for (const f of r.findings.filter(UNRELIABLE)) unjudged.push({ twin, f });
    console.log(`${twin}: ${r.status}${r.reason ? ` (${r.reason})` : ''}, ${run.live?.requests ?? 0} requests to ${run.live?.target}`);
    for (const n of run.live?.notes ?? []) console.log(`  note: ${n}`);
  }
  // Control: the vulnerable twin again, with the account variables unset.
  // What needs a signed-in caller is not run, and the notes say why.
  {
    const r = await scanLive(join(WORK, 'vulnerable'), `http://127.0.0.1:${ports[0]}`, { only: ['object-ownership', 'mass-assignment', 'csrf'], env: {}, ...COPY });
    const live = r.findings.filter((f) => f.detection.includes('live'));
    const said = (r.kerckhoffs?.live?.notes ?? []).filter((n) => /could not sign in \(KERCKHOFFS_LIVE_[AB]_EMAIL is not set\)/.test(n)).length;
    const holds = live.length === 0 && said === 2;
    console.log(`${holds ? 'PASS' : 'FAIL'}  control: without the account variables, nothing that needs a signed-in caller is reported, and both accounts are named in the notes  (${live.length} live findings, ${said} notes)`);
    if (!holds) problems.push('the no-accounts control failed');
  }
  const s = score(spec, { planted: reports.vulnerable, clean: reports.clean });
  // A row missed only because its timing could not be judged.
  const notJudged = s.missed.filter((id) => { const d = spec.defects.find((x) => x.id === id); return unjudged.some(({ twin, f }) => twin === 'vulnerable' && f.check === d.check && (f.where.endpoints ?? []).some((e) => e.method === d.where.endpoint.method && e.route === d.where.endpoint.route)); });
  for (const { twin, f } of unjudged) console.log(`NOT JUDGED (${twin})  ${f.fingerprint}: ${f.message}`);
  console.log(format({ check: pair, plan: spec.plan, ...s, problems }).join('\n'));
  const ok = s.missed.every((id) => notJudged.includes(id)) && !s.falsePositives.length && !problems.length;
  if (notJudged.length) console.log(`\n${notJudged.join(', ')}: not judged on this machine (timing unreliable); every other row holds`);
  for (const p of problems) console.log(`PROBLEM  ${p}`);
  console.log(ok ? '\nevery local-deployment row is caught, and nothing on the clean twin' : '\nthe local-deployment rows do not hold');
  process.exit(ok ? 0 : 1);
} else if (mode === 'hostile') {
  const problems = [];
  // A verdict: what a finding says about where, at what severity. Timing
  // that could not be judged is not a verdict in either run.
  const verdicts = (r) => new Map(r.findings.filter((f) => !UNRELIABLE(f)).map((f) => [f.fingerprint, f.severity]));
  const unreliable = (r) => r.findings.filter(UNRELIABLE).map((f) => f.fingerprint);
  for (const [twin, port] of [['vulnerable', ports[0]], ['clean', ports[1]]]) {
    if (!/^\d+$/.test(port ?? '')) { console.error(`live-check: no port for the hostile ${twin} twin`); process.exit(64); }
    const t0 = Date.now();
    let r;
    try { r = await scanLive(join(WORK, twin), `http://127.0.0.1:${port}`, { only: spec.checks, env: LIVE_ENV, measured: false, ...COPY }); } catch (e) { problems.push(`hostile ${twin}: the scan threw (${e.message})`); continue; }
    write(join(WORK, `${twin}-hostile-report.json`), r);
    const plain = JSON.parse(readFileSync(join(WORK, `${twin}-report.json`), 'utf8'));
    const reason = r.reason ?? '';
    const gaps = reason.replace(/^not everything could be read: /, '').split('; ').filter(Boolean);
    console.log(`hostile ${twin}: ${r.status}, ${r.kerckhoffs?.live?.requests ?? 0} requests, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    for (const g of gaps) console.log(`  gap: ${g}`);
    if (!['complete', 'partial'].includes(r.status)) problems.push(`hostile ${twin}: the report is ${r.status}, not complete or partial`);
    if (!gaps.some((g) => g.includes('GET /.git/HEAD') && /headers are over 16 KB/.test(g))) problems.push(`hostile ${twin}: no gap names GET /.git/HEAD and its oversized headers`);
    const other = gaps.filter((g) => !g.includes('GET /.git/HEAD') && !(plain.reason ?? '').includes(g));
    if (other.length) problems.push(`hostile ${twin}: gaps the plain run did not have: ${other.join('; ')}`);
    if (JSON.stringify(r).includes('kerckhoffs-hostile') || JSON.stringify(r).includes('A'.repeat(200))) problems.push(`hostile ${twin}: the report carries what the hostile target sent`);
    if (({}).polluted !== undefined || Object.prototype.toString.call({}) !== '[object Object]') problems.push(`hostile ${twin}: Object.prototype changed`);
    const a = verdicts(plain);
    const b = verdicts(r);
    const skip = new Set([...unreliable(plain), ...unreliable(r)]);
    const changed = [...new Set([...a.keys(), ...b.keys()])].filter((k) => !skip.has(k) && a.get(k) !== b.get(k))
      .map((k) => `${k}: ${a.get(k) ?? 'not reported'} plain, ${b.get(k) ?? 'not reported'} hostile`);
    for (const c of changed) problems.push(`hostile ${twin}: a verdict changed: ${c}`);
    console.log(`  ${b.size} verdicts, ${changed.length} changed from the plain run${skip.size ? `; ${skip.size} timing unreliable in either run, set aside` : ''}`);
  }
  for (const p of problems) console.log(`PROBLEM  ${p}`);
  console.log(problems.length ? '\nthe hostile twin does not hold' : '\nthe hostile twin: a partial report naming GET /.git/HEAD, no crash, and every other verdict as in the plain run');
  process.exit(problems.length ? 1 : 0);
} else {
  usage();
}
