// Judges one fixture form's load run (scripts/trace/run.js --load) and writes
// a report/1 per twin. Needs no Docker or k6: it reads raw.json, so a
// recorded run can be judged again.
//
// Each twin is judged against the other, run on the same machine, back to
// back, never against an absolute number (fixtures/CATALOGUE.md): a twin reports
// a finding when it does markedly worse than the other on a defect's step.
// The planted twin should; the clean twin, held to the same test, should
// not. Counts and shares with no time limit in them are exempt from the
// timing rule. A timed relative verdict (latencies, the event loop's longest
// stretch, a late share, the shedding gap) is judged under the relative
// timing rule (lib/timing.js ruleC; docs/decisions.md, Q8): five pairs or more, the
// twins in alternating order; it holds when every pair clears the step's
// threshold, there is no finding when none does, and a mix is info, timing
// unreliable, never failing. Spread and load averages are recorded only; the
// heap slope also needs a fit of R² 0.5 or better in a pair. A finding that agrees with
// a static finding (check, rule, and the symbol or endpoint) is that
// finding, with load added to its detection.
//
// Usage: node scripts/load/judge.js <form dir> <out dir>
// Exit codes: 0 both twins as expected, 1 not, 3 a planted defect only
// unreliable.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finding, fingerprint } from '../../core/finding.js';
import { report } from '../../core/report.js';
import { validate } from '../../core/schema.js';
import { scan, VERSION } from '../../lib/erlang.js';
import { slopeOf, MIN_POINTS } from '../../lib/trace-judge.js';
import { ruleC, REASON, COUNT_METRICS } from '../../lib/timing.js';
import { decoyMargin, plantedMargin } from '../../lib/margin.js';
import { linkStatic, fmt } from '../../lib/trace-judge.js';
import { exitOnCrash } from '../../lib/crash.js';
import { badInput, directoryProblem, readJsonObject } from '../../lib/inputs.js';
import { text, measured as M, declared as D, plain as plainText, asText, measuredPaths } from '../../lib/values.js';

exitOnCrash('load judge');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const extensionSchema = JSON.parse(readFileSync(join(ROOT, 'schema', 'finding-erlang.schema.json'), 'utf8'));
const [formDir, outDir] = process.argv.slice(2).map((p) => p && resolve(p));
if (!formDir || !outDir) {
  console.error('usage: node scripts/load/judge.js <form dir> <out dir>');
  process.exit(64);
}
for (const d of [formDir, outDir]) { const problem = directoryProblem(d); if (problem) badInput('load judge', problem); }
const spec = readJsonObject('load judge', join(formDir, 'load', 'load.json'));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (x) => `${Math.round(100 * x)}%`;

// judge "shedding" (L12): past the knee, the share of offered requests
// served within the step's okMs (goodput), this twin against the other. A
// twin that keeps SHED_GAP less of its offered load as goodput than the other,
// while both kept at least CONTROL_SHARE at the control step below the knee,
// queues what it cannot serve instead of refusing it (OVL-02, CAP-02).
const SHED_GAP = 0.25;
// judge "compare": each judged step names a metric; a twin reports when its
// metric, the median over the repeats, is at least the step's ratio (RATIO
// by default) times the other twin's, and at least the step's floor. The
// repeats of a count must agree on that verdict, or the form fails.
const RATIO = 1.5;
// Verdicts on counts, or on shares with no time limit in them, are exempt
// from the timing rule (the owner, 19 November 2026): statements, calls,
// connections, bytes, and the share of requests that failed. Everything
// else is timed: latencies, the share answered late (a time limit), the
// shedding gap (served within okMs), and heap kept per request (neither a
// count nor a share; it moves with the collector and the machine).
const EXEMPT = COUNT_METRICS;
// The verdict of an exempt quantity: recorded like the timing rule's, with
// the load averages kept as information, and always reliable.
const exempt = ({ samples, before, after }) => {
  const xs = samples.filter((x) => Number.isFinite(x));
  const med = xs.length ? median(xs) : null;
  return { reliable: true, exempt: true, reason: null, why: [], samples: xs, median: med, spread: xs.length && med > 0 ? (Math.max(...xs) - Math.min(...xs)) / med : null, before: before ?? null, after: after ?? null };
};
const JUDGE_OF = { rows: 'statements', blocks: 'statements', 'loop-max': 'latency', 'heap-slope': 'memory', 'stub-open': 'inflight', failed: 'pool-errors', connections: 'connection-errors', p99: 'latency', p90: 'latency', median: 'latency', max: 'first-request', 'late-share': 'throughput' };
const METRICS = {
  // Rows the app received, and shared blocks its statements read (hit or
  // read from disk), per request, from pg_stat_statements (L02, L03).
  rows: { what: 'rows read per request', of: (s) => (s.counts.requests ? (s.statements?.rows ?? 0) / s.counts.requests : 0), fmt: (x) => fmt(Math.round(x)) },
  blocks: { what: 'shared blocks read per request', of: (s) => (s.counts.requests ? (s.statements?.blocks ?? 0) / s.counts.requests : 0), fmt: (x) => fmt(Math.round(x)) },
  // The event loop's longest stretch over the step (monitorEventLoopDelay's
  // max, L09): timed.
  'loop-max': { what: 'ms, the event loop\'s longest stretch', of: (s) => s.loop?.maxMs ?? 0, fmt: (x) => String(Math.round(x)) },
  statements: { what: 'statements per request', of: (s) => (s.counts.requests ? (s.statements?.calls ?? 0) / s.counts.requests : 0), fmt: (x) => x.toFixed(1) },
  attempts: { what: 'calls to the failing host per request', of: (s, step) => (offered(s) ? (s.upstream ?? []).filter((u) => u.host === step.host).reduce((a, u) => a + u.calls, 0) / offered(s) : 0), fmt: (x) => x.toFixed(1) },
  failed: { what: 'share of requests that failed', of: (s) => (offered(s) ? s.counts.failed / offered(s) : 0), fmt: pct },
  'stub-open': { what: 'calls held open at the hanging host, at most', of: (s) => Math.max(0, ...s.samples.map((x) => (Number.isFinite(x['stub-open']) ? x['stub-open'] : 0))), fmt: (x) => String(Math.round(x)) },
  connections: { what: 'connections open at the database, at most', of: (s) => Math.max(0, ...s.samples.map((x) => (Number.isFinite(x.connections) ? x.connections : 0))), fmt: (x) => String(Math.round(x)) },
  p99: { what: 'p99 latency of the requests served, in ms', of: (s) => s.served?.p99Ms ?? 0, fmt: (x) => String(Math.round(x)) },
  p90: { what: 'p90 latency of the requests served, in ms', of: (s) => s.served?.p90Ms ?? 0, fmt: (x) => String(Math.round(x)) },
  median: { what: 'median latency of the requests served, in ms', of: (s) => s.served?.medMs ?? 0, fmt: (x) => x.toFixed(1) },
  max: { what: 'slowest response, in ms', of: (s) => s.served?.maxMs ?? 0, fmt: (x) => String(Math.round(x)) },
  // Bytes on the wire per request (k6's data_received, headers included,
  // compressed as sent), for a step with no background.
  bytes: { what: 'bytes on the wire per response', of: (s) => (s.counts.requests ? (s.counts.wireBytes ?? 0) / s.counts.requests : 0), fmt: (x) => fmt(Math.round(x)) },
  'late-share': { what: 'share of requests not answered in time', of: (s) => (offered(s) ? 1 - s.counts.ok / offered(s) : 0), fmt: pct },
  // The heap slope (L05): judged in its own branch of the compare judge.
  'heap-slope': { what: 'bytes of heap kept per request (slope)', of: () => 0, fmt: (x) => fmt(Math.round(x)) },
};
const CONTROL_SHARE = 0.9;

// The heap slope (L05; the owner, 19 November 2026): the heap after a full
// collection against the responses answered, fitted by least squares over a
// step's points (MIN_POINTS or more) in each repeat, and judged per pair under
// the relative rule: a pair clears when this twin's slope is positive, at
// least the step's floor and at least ratio times the other twin's in the
// same pair, and its fit has R² LOAD_R2_MIN or better. Every pair, none, or
// a mix (unreliable); the spread of the slopes is recorded only.
//
// Fit quality (the owner, 20 November 2026; docs/CONTRACT.md, the load
// harness's "Judging"): the trace's soaks need R² 0.9, the load form 0.5.
// Load samples are noisier, so 0.9 would turn real leaks into misses; with no
// floor at all, a slope fitted to noise could clear the bar (CI run
// 44783787423: L05's decoy orderLines, 130.5 B/request at R² 0.08). Planted
// and decoy rows alike.
export const LOAD_R2_MIN = 0.5;
const fitted = (f) => f.points >= MIN_POINTS && (f.r2 ?? 0) >= LOAD_R2_MIN;
const fit = (points) => slopeOf((points ?? []).map((p) => ({ x: p.answered, y: p.heapUsed })));

const NOTE = {
  'OVL-02': 'Cap the requests in flight and answer the excess with 503 and Retry-After at once; find the cap with a load test stepped past the knee (CAP-02).',
};

function stepOf(rep, twin, id) {
  const s = rep[twin].steps.find((x) => x.id === id);
  if (!s) throw new Error(`no step ${id} recorded for the ${twin} twin`);
  return s;
}
const offered = (s) => (s.counts.requests ?? 0) + (s.counts.dropped ?? 0);
const share = (s) => (offered(s) ? s.counts.ok / offered(s) : 0);

// The worst environment over every step of both twins: the highest load
// average before, and after (a step that never cooled counts as over).
function environments(raw) {
  const all = raw.repeats.flatMap((rep) => ['planted', 'clean'].flatMap((t) => rep[t].steps.map((s) => s.environment)));
  const worst = (key) => all.reduce((w, e) => {
    const x = e[key];
    const load = key === 'after' && x.cooledAfterS === null ? Math.max(x.load1, x.cpus / 2) : x.load1;
    return !w || load > w.load1 ? { load1: load, cpus: x.cpus, ...(key === 'after' ? { cooledAfterS: x.cooledAfterS ?? null } : {}) } : w;
  }, null);
  return { before: worst('before'), after: worst('after') };
}

const staticsOf = new Map();
function judgeTwin(raw, twin) {
  const other = twin === 'planted' ? 'clean' : 'planted';
  const subjectDir = join(formDir, twin);
  if (!staticsOf.has(twin)) staticsOf.set(twin, scan(subjectDir, { weigh: false }).findings);
  const statics = staticsOf.get(twin);
  const out = [];
  const env = environments(raw);
  const interrupted = raw.repeats.some((rep) => ['planted', 'clean'].some((t) => rep[t].steps.some((s) => s.interrupted)));
  if (interrupted) throw new Error('a step was interrupted by Itten\'s timing lock; its results are discarded: run the form again');

  if (spec.judge === 'shedding') {
    for (const id of spec.control ?? []) {
      for (const rep of raw.repeats) for (const t of ['planted', 'clean']) {
        const s = stepOf(rep, t, id);
        if (share(s) < CONTROL_SHARE) throw new Error(`the ${t} twin served ${pct(share(s))} of step ${id} within ${spec.steps.find((x) => x.id === id)?.okMs ?? 500} ms, below the knee: the fixture or its load form is wrong`);
      }
    }
    for (const id of spec.judged) {
      const runs = raw.repeats.map((rep) => ({ me: stepOf(rep, twin, id), them: stepOf(rep, other, id) }));
      const samples = runs.map((r) => Number((share(r.them) - share(r.me)).toFixed(4)));
      const gap = median(samples);
      // The relative timing rule (docs/decisions.md, Q8): every pair's gap over
      // the bar, none, or a mix (unreliable).
      const c = ruleC({ clears: samples.map((g) => g >= SHED_GAP), samples, before: env.before, after: env.after });
      if (twin === 'planted') MEASURED.push(`step ${id} (goodput gap, clean minus planted, needs ${SHED_GAP}): ${JSON.stringify(samples)}; ${verdictOf(c.timing)}`);
      if (!c.holds) continue;
      const timing = c.timing;
      const s0 = runs[0].me;
      const step = spec.steps.find((x) => x.id === id);
      const medOf = (k, f) => median(runs.map((r) => f(r[k])));
      const mine = { goodputShare: medOf('me', share), refusedShare: medOf('me', (s) => s.counts.refused / offered(s)), failedShare: medOf('me', (s) => s.counts.failed / offered(s)), servedP99Ms: medOf('me', (s) => s.served?.p99Ms ?? 0) };
      const theirs = { goodputShare: medOf('them', share), refusedShare: medOf('them', (s) => s.counts.refused / offered(s)), refusedP99Ms: medOf('them', (s) => s.refusals?.p99Ms ?? 0) };
      const t = { check: 'no-load-shedding', rule: 'OVL-02', method: s0.method, route: s0.route ?? step.route, symbol: spec.defects?.find((d) => d.step === id)?.symbol ?? null };
      const load = { judge: 'shedding', step: id, path: s0.path, rate: step.rate, seconds: step.seconds, repeats: runs.length, samples, twin: mine, other: theirs, timing: { ...timing, why: Array.isArray(timing.why) ? (timing.why.join('; ') || null) : timing.why ?? null } };
      const message = text`Past the knee, at ${D('rate', step.rate, fmt(step.rate))} requests a second for ${D('seconds', step.seconds)} s, ${t.method} ${t.route} answered ${M('goodput', mine.goodputShare, pct(mine.goodputShare))} of them within ${D('okMs', step.okMs ?? 500, fmt(step.okMs ?? 500))} ms; the twin that caps requests in flight answered ${M('otherGoodput', theirs.goodputShare, pct(theirs.goodputShare))} in time and refused ${M('otherRefused', theirs.refusedShare, pct(theirs.refusedShare))} at once (p99 ${M('otherRefusedP99Ms', Math.round(theirs.refusedP99Ms), fmt(Math.round(theirs.refusedP99Ms)))} ms). Here ${M('failed', mine.failedShare, pct(mine.failedShare))} failed and those served waited up to ${M('servedP99Ms', Math.round(mine.servedP99Ms), fmt(Math.round(mine.servedP99Ms)))} ms (p99): every request queues, so all are late instead of some refused (OVL-02, CAP-02). Measured with k6 at a fixed arrival rate, ${D('repeats', runs.length)} repeats.${timing.reliable ? '' : text` Not judged: ${REASON} (${M('why', load.timing.why)}).`}`;
      out.push(emit(t, statics, message, load, timing.reliable ? 'warning' : 'info'));
    }
  } else if (spec.judge === 'compare') {
    for (const step of spec.steps.filter((x) => x.metric)) {
      const m = METRICS[step.metric];
      if (!m) throw new Error(`step ${step.id}: unknown metric ${step.metric}`);
      const runs = raw.repeats.map((rep) => ({ me: m.of(stepOf(rep, twin, step.id), step), them: m.of(stepOf(rep, other, step.id), step) }));
      const mine = median(runs.map((r) => r.me));
      const theirs = median(runs.map((r) => r.them));
      const ratio = step.ratio ?? RATIO;
      if (step.metric === 'heap-slope') {
        const fits = raw.repeats.map((rep) => ({ me: fit(stepOf(rep, twin, step.id).heap?.points), them: fit(stepOf(rep, other, step.id).heap?.points) }));
        if (twin === 'planted') {
          const fitsOf = (k) => fits.map((f) => (f[k].slope === null ? `none (${f[k].points} point(s))` : `${f[k].slope.toFixed(1)} R² ${f[k].r2.toFixed(2)}`)).join(', ');
          MEASURED.push(`step ${step.id} (heap slope, B/request, needs ${ratio}x and ${step.floor ?? 0}${spec.defects.some((d) => d.step === step.id) ? '' : EXPECTED_MISSES.some((d) => d.step === step.id) ? '; an expected miss' : '; a decoy route'}): planted ${fitsOf('me')}; clean ${fitsOf('them')}`);
        }
        const slopes = fits.map((f) => f.me.slope ?? 0);
        const mineS = median(slopes);
        const theirsS = median(fits.map((f) => f.them.slope ?? 0));
        // Per pair, under the relative rule (the owner, 19 November 2026): a
        // pair clears when this twin's slope, fitted over MIN_POINTS or more
        // readings with R² LOAD_R2_MIN or better, is positive, at least the floor, and at least ratio times
        // the other twin's slope in the same pair (a negative or flat slope
        // there is cleared by any positive one). All pairs, none, or a mix
        // (unreliable); the spread of the slopes is recorded only.
        const clears = fits.map((f) => fitted(f.me) && f.me.slope > 0 && f.me.slope >= (step.floor ?? 0) && f.me.slope >= ratio * (f.them.slope ?? 0));
        // Both margin tests, as for every timed step (the owner, 20 November
        // 2026): the slopes per pair, with the judge's own test of a pair.
        margins(step, twin, fits.map((f) => ({ me: f.me.slope ?? 0, them: f.them.slope ?? 0, fit: f })), raw.repeats.map((rep) => stepOf(rep, twin, step.id)),
          (r) => fitted(r.fit.me) && r.me > 0 && r.me >= (step.floor ?? 0) && r.me >= ratio * r.them);
        const c = ruleC({ clears, samples: slopes, before: env.before, after: env.after });
        if (!c.holds) continue;
        const s0 = stepOf(raw.repeats[0], twin, step.id);
        const timing = { ...c.timing, why: c.timing.why.join('; ') || null, samples: slopes.map((x) => Number(x.toFixed(2))), median: mineS };
        const t = { check: step.check ?? spec.check, rule: step.rule ?? spec.rule, method: s0.method, route: s0.route ?? step.route, symbol: step.symbol ?? null };
        const load = { judge: 'memory', step: step.id, path: s0.path, rate: step.rate, seconds: step.seconds, repeats: fits.length, samples: timing.samples, twin: { 'heap-slope': mineS, r2: fits.map((f) => Number((f.me.r2 ?? 0).toFixed(3))) }, other: { 'heap-slope': theirsS }, timing };
        out.push(emit(t, statics, text`At ${D('rate', step.rate, fmt(step.rate))} requests a second for ${D('seconds', step.seconds)} s, ${t.method} ${t.route} kept about ${M('bytesPerRequest', Number(mineS.toFixed(1)), fmt(Math.round(mineS)))} bytes of heap per request (the least-squares slope of the heap after full collections against responses answered, positive in every repeat), against ${M('otherBytesPerRequest', Number(theirsS.toFixed(1)), fmt(Math.round(theirsS)))} for the twin without the defect (STB-05).${timing.reliable ? '' : text` Not judged: ${REASON} (${M('why', timing.why)}).`}`, load, timing.reliable ? 'warning' : 'info'));
        continue;
      }
      const clearsOf = (r) => r.me > 0 && r.me >= (step.floor ?? 0) && r.me >= ratio * r.them;
      margins(step, twin, runs, raw.repeats.map((rep) => stepOf(rep, twin, step.id)), (r) => clearsOf(r));
      if (twin === 'planted') {
        const r4 = (xs) => JSON.stringify(xs.map((x) => Number(x.toFixed(4))));
        const v = EXEMPT.has(step.metric) ? exempt({ samples: runs.map((r) => r.me), before: env.before, after: env.after }) : ruleC({ clears: runs.map(clearsOf), samples: runs.map((r) => r.me), before: env.before, after: env.after }).timing;
        MEASURED.push(`step ${step.id} (${step.metric}, needs ${ratio}x and ${step.floor ?? 0}): planted ${r4(runs.map((r) => r.me))}, clean ${r4(runs.map((r) => r.them))}; ${v.exempt ? 'a count or share, exempt from the timing rule; ' : ''}${verdictOf(v)}`);
      }
      const samples = runs.map((r) => Number(r.me.toFixed(4)));
      let timing;
      if (EXEMPT.has(step.metric)) {
        // A count is the same on any machine, so its repeats must agree on
        // the verdict (the owner, 8 December 2026; the trace asks the same of
        // its runs): a mix fails the form, with each repeat's count. Timed
        // verdicts keep the relative rule below, where a mix is info.
        const n = runs.filter(clearsOf).length;
        if (n && n < runs.length) MIXED.push(`${twin} step ${step.id} (${step.metric}, needs ${ratio}x and ${step.floor ?? 0}): ${n} of ${runs.length} repeats clear the bar; this twin ${JSON.stringify(runs.map((r) => num4(r.me)))} against the other twin's ${JSON.stringify(runs.map((r) => num4(r.them)))}; a count does not depend on the machine, so the twin or the measurement is not deterministic`);
        if (!(mine >= (step.floor ?? 0)) || !(mine >= ratio * theirs) || mine === 0) continue;
        timing = exempt({ samples, before: env.before, after: env.after });
      } else {
        // A timed relative verdict (latencies, the loop's longest stretch, a
        // late share): the relative timing rule (docs/decisions.md, Q8), each
        // twin against the other in every pair.
        const c = ruleC({ clears: runs.map(clearsOf), samples, before: env.before, after: env.after });
        if (!c.holds) continue;
        timing = c.timing;
      }
      const s0 = stepOf(raw.repeats[0], twin, step.id);
      // With a background (L09), the finding is about the background route,
      // whose work slowed the measured one.
      const bg = step.background ?? null;
      const about = bg ? { method: (bg.method ?? 'GET').toUpperCase(), route: bg.route ?? bg.path } : { method: s0.method, route: s0.route ?? step.route };
      const t = { check: step.check ?? spec.check, rule: step.rule ?? spec.rule, ...about, symbol: step.symbol ?? null };
      const load = { judge: step.judge ?? JUDGE_OF[step.metric] ?? step.metric, step: step.id, path: s0.path, rate: step.rate, seconds: step.seconds, repeats: runs.length, samples, twin: { [step.metric]: mine }, other: { [step.metric]: theirs }, timing: { ...timing, why: Array.isArray(timing.why) ? (timing.why.join('; ') || null) : timing.why ?? null } };
      const message = text`At ${D('rate', step.rate, fmt(step.rate))} requests a second for ${D('seconds', step.seconds)} s${step.host ? `, with ${step.host} failing` : ''}${bg ? text` to ${s0.method} ${s0.route ?? step.route}, while ${t.method} ${t.route} ran at ${D('backgroundRate', bg.rate, fmt(bg.rate))} a second,` : ''}, ${bg ? 'it' : `${t.method} ${t.route}`} showed ${M(step.metric, mine, m.fmt(mine))} ${m.what}, against ${M(`other-${step.metric}`, theirs, m.fmt(theirs))} for the twin without the defect (${step.because ?? t.rule}). Measured with k6 at a fixed arrival rate, ${D('repeats', runs.length)} repeats.${timing.reliable ? '' : text` Not judged: ${REASON} (${M('why', load.timing.why)}).`}`;
      out.push(emit(t, statics, message, load, timing.reliable ? (step.severity ?? 'warning') : 'info'));
    }
  } else throw new Error(`unknown load judge ${spec.judge}`);

  for (const f of out) {
    const errors = validate(extensionSchema, f.erlang);
    if (errors.length) throw new Error(`${twin}: ${f.fingerprint}: erlang extension: ${errors.join('; ')}`);
  }
  const r = report({
    specialist: 'erlang', version: VERSION, subject: relative(process.cwd(), subjectDir) || '.', started: new Date(raw.started ?? Date.now()),
    findings: out,
    run: { load: { profile: raw.profile, k6: raw.k6, image: raw.image, fixture: raw.fixture, form: raw.form, twin, judge: spec.judge, repeats: raw.repeats.length, caps: raw.caps } },
  });
  writeFileSync(join(outDir, twin, 'report.json'), JSON.stringify(r, null, 2) + '\n');
  return r;
}

// A load finding: the static finding it agrees with, with load added, or one
// of its own at its endpoint. Fingerprints hold no measured value.
function emit(t, statics, message, load, severity) {
  const said = asText(message);
  const s = severity === 'info' ? null : linkStatic(t, statics, () => null);
  if (s) {
    // A static finding left at info because reading could not decide
    // (unresolved) takes the load verdict's severity: the load run decided it.
    const resolves = s.severity === 'info' && s.erlang?.unresolved && severity !== 'info';
    const { unresolved: _u, ...ext } = s.erlang ?? {};
    const full = text`${plainText(s.message)} Under load: ${said}`;
    return finding({
      specialist: 'erlang', check: t.check, severity: resolves ? severity : s.severity, fingerprint: s.fingerprint,
      message: full.message, measured: measuredPaths(full, 'load', load),
      detection: [...new Set([...s.detection, 'load'])], rules: s.rules, where: s.where,
      extension: { ...(resolves ? ext : s.erlang), load, values: full.values, template: full.template },
    });
  }
  const note = NOTE[t.rule];
  const full = note ? text`${said} ${note}` : said;
  return finding({
    specialist: 'erlang', check: t.check, severity, fingerprint: fingerprint(t.check, `${t.method} ${t.route}`, t.rule, 'load'),
    message: full.message, measured: measuredPaths(full, 'load', load), detection: ['load'], rules: [t.rule],
    where: { endpoints: [{ method: t.method, route: t.route }] },
    extension: { strength: 'SHOULD', load, values: full.values, template: full.template },
  });
}

const raw = existsSync(join(outDir, 'raw.json')) ? JSON.parse(readFileSync(join(outDir, 'raw.json'), 'utf8')) : null;
// A form passes only when the planted twin yields a failing finding for
// every defect under the timing rule, and the clean twin none. A defect the
// planted twin reports only as "timing unreliable" is not a pass: the form is
// UNRELIABLE (exit 3, nothing failed, nothing confirmed), unless something
// else failed (exit 1).
let failed = false;
let unreliable = false;
// Every judged step's quantities, both twins, per repeat, with the timing
// verdict: printed under the planted twin's line, so a CI log carries them.
const MEASURED = [];
// Count rows whose repeats disagree on the verdict, both twins: each fails
// the form after the verdicts.
const MIXED = [];
// Decoy margins, both twins: printed and judged after the verdicts.
const DECOYS = [];
const PLANTEDS = [];
// Twice a bar, for the planted margin: twice the value; for a share bounded
// by 1 (SHARE_METRICS), twice it when that is at most 1, else half way from
// it to 1 (fixtures/CATALOGUE.md, "Planted margin").
const SHARE_METRICS = new Set(['late-share']);
const twiceOf = (metric, x) => (SHARE_METRICS.has(metric) && 2 * x > 1 ? 1 - (1 - x) / 2 : 2 * x);
// Margins (the owner, 20 November 2026; docs/CONTRACT.md, "Margins in the
// fixture suite"; lib/margin.js), for a timed step of one twin, its pairs
// [{ me, them }] and the judge's own test of a pair (clears). The median of
// the pairs is judged against the margin; a single pair fails only past the
// judge's bar (a decoy that clears it, a planted row that does not), and a
// pair past the margin but inside the bar is an OUTLIER line with its
// diagnostics.
//   Decoy (every step of the clean twin; a step of the planted twin that is
//   neither a defect nor an expected miss): on the median, at most half the
//   floor, or at most half the ratio times the other twin's value.
//   Planted: on the median, at least twice the floor, and at least twice the
//   ratio times the other twin's value (twiceOf, for a share).
// Expected misses are printed and skipped.
const num4 = (v) => (Number.isFinite(v) ? Number(v.toFixed(4)) : String(v));
function margins(step, twin, pairs, records, clears) {
  if (EXEMPT.has(step.metric)) return;
  const ratio = step.ratio ?? RATIO;
  const floor = step.floor ?? 0;
  const values = `${JSON.stringify(pairs.map((r) => num4(r.me)))} against the other twin's ${JSON.stringify(pairs.map((r) => num4(r.them)))}`;
  const diag = (i) => { const e = records[i]?.environment ?? {}; return `pair ${i + 1}: ${num4(pairs[i].me)} against ${num4(pairs[i].them)}; load ${e.before?.load1 ?? '?'} before, ${e.after?.load1 ?? '?'} after, of ${e.before?.cpus ?? '?'} CPUs`; };
  const isDefect = spec.defects.some((d) => d.step === step.id);
  const isMiss = EXPECTED_MISSES.some((d) => d.step === step.id);
  if (twin === 'planted' && isMiss) {
    PLANTEDS.push({ ok: true, skipped: true, line: `planted step ${step.id} (${step.metric}), an expected miss, margin not judged: ${values}` });
    return;
  }
  if (twin === 'planted' && isDefect) {
    const conds = [{ of: (r) => r.me, bar: () => floor, margin: () => twiceOf(step.metric, floor) }, { of: (r) => r.me, bar: (r) => ratio * r.them, margin: (r) => twiceOf(step.metric, ratio * r.them) }];
    const m = plantedMargin(pairs, conds, clears);
    PLANTEDS.push({ ok: m.ok, line: `planted step ${step.id} (${step.metric}): ${values}; twice the floor ${twiceOf(step.metric, floor)}, twice the ratio ${2 * ratio}x${SHARE_METRICS.has(step.metric) ? ' (a share: past 0.5, half way to 1)' : ''}; median against the margin: floor ${num4(m.medians[0])}, ratio ${num4(m.medians[1])} (1 is the margin)${m.held ? '' : ': SHORT on the median'}${m.below.length ? `: BELOW THE BAR in pair(s) ${m.below.map((i) => i + 1).join(', ')}` : ''}`,
      outliers: m.outliers.map((i) => `planted step ${step.id} (${step.metric}): short of the planted margin but clearing the bar (not failed): ${diag(i)}`) });
    return;
  }
  const conds = [{ of: (r) => r.me, bar: () => floor, margin: () => floor / 2 }, { of: (r) => r.me, bar: (r) => ratio * r.them, margin: (r) => (ratio / 2) * r.them }];
  const m = decoyMargin(pairs, conds, clears);
  DECOYS.push({ ok: m.ok, line: `${twin} step ${step.id} (${step.metric}): ${values}; half the floor ${floor / 2}, half the ratio ${ratio / 2}; median against the margin: floor ${num4(m.medians[0])}, ratio ${num4(m.medians[1])} (1 is the margin)${m.kept ? '' : ': OVER on the median'}${m.reached.length ? `: REACHED THE BAR in pair(s) ${m.reached.map((i) => i + 1).join(', ')}` : ''}`,
    outliers: m.outliers.map((i) => `${twin} step ${step.id} (${step.metric}): past the decoy margin but inside the bar (not failed): ${diag(i)}`) });
}
const say = (ok, what, detail, status = ok ? 'PASS' : 'FAIL') => { if (status === 'FAIL') failed = true; if (status === 'UNRELIABLE') unreliable = true; console.log(`${status}  ${spec.fixture} ${spec.form} load ${what}${detail ? `  (${detail})` : ''}`); };
// The timing verdict behind an unreliable finding, for the report: samples,
// spread, load averages before and after.
const verdictOf = (t) => `samples ${JSON.stringify(t.samples)}, spread ${t.spread === null ? 'unknown' : `${(t.spread * 100).toFixed(1)}%`}, load before ${t.before?.load1 ?? '?'}/${t.before?.cpus ?? '?'} CPUs, after ${t.after?.load1 ?? '?'}/${t.after?.cpus ?? '?'}${t.after?.cooledAfterS === null ? ' (never cooled)' : ''}${(Array.isArray(t.why) ? t.why.join('; ') : t.why) ? `: ${Array.isArray(t.why) ? t.why.join('; ') : t.why}` : ''}`;
if (!raw) { say(false, '', 'no raw.json: run scripts/load.sh'); process.exit(1); }
const keyOf = (f) => `${f.check} ${f.rules?.[0] ?? ''} ${f.erlang?.load?.step ?? ''}`;
const matches = (d, f) => d.check === f.check && (!d.rule || f.rules?.includes(d.rule)) && f.erlang?.load?.step === d.step;
// Expected misses (load.json "expectedMisses": [{ step, check, rule, floor }]):
// a planted defect below the measure's detection floor, kept and documented
// rather than deleted. The planted twin is not required to report it; if it
// does, the line says so (the floor moved) without failing. The clean twin
// must still report nothing there.
const EXPECTED_MISSES = spec.expectedMisses ?? [];
const expectedMiss = (f) => EXPECTED_MISSES.some((d) => matches(d, f));
for (const twin of ['planted', 'clean']) {
  let r;
  try { r = judgeTwin(raw, twin); } catch (e) { say(false, twin, e.message); continue; }
  const judged = r.findings.filter((f) => f.severity !== 'info');
  const infos = r.findings.filter((f) => f.severity === 'info');
  if (twin === 'planted') {
    const inconclusive = spec.defects.filter((d) => !judged.some((f) => matches(d, f)) && infos.some((f) => matches(d, f) && f.erlang.load.timing.reliable === false));
    for (const d of inconclusive) {
      const f = infos.find((x) => matches(d, x) && x.erlang.load.timing.reliable === false);
      console.log(`UNRELIABLE  ${spec.fixture} ${spec.form} load planted: ${d.check} ${d.rule ?? ''} step ${d.step}: ${REASON} (${verdictOf(f.erlang.load.timing)})`);
    }
    const missing = spec.defects.filter((d) => !judged.some((f) => matches(d, f)) && !inconclusive.includes(d));
    const extra = judged.filter((f) => !spec.defects.some((d) => matches(d, f)) && !expectedMiss(f));
    const unlinked = spec.defects.filter((d) => d.linked && judged.some((f) => matches(d, f) && !f.detection.includes('static')));
    const wrong = missing.length || extra.length || unlinked.length;
    say(!wrong && !inconclusive.length, `planted: ${judged.filter((f) => spec.defects.some((d) => matches(d, f))).length}/${spec.defects.length} defects found under load${inconclusive.length ? ` (${inconclusive.length} timing unreliable)` : ''}`,
      [...missing.map((d) => `missed ${d.check} step ${d.step}`), ...extra.map((f) => `decoy reported: ${keyOf(f)}`), ...unlinked.map((d) => `not linked: step ${d.step}`), ...infos.map((f) => `info: ${keyOf(f)}`)].join('; '), wrong ? 'FAIL' : inconclusive.length ? 'UNRELIABLE' : 'PASS');
    for (const d of EXPECTED_MISSES) console.log(`EXPECTED  ${spec.fixture} ${spec.form} load planted: ${d.check} ${d.rule ?? ''} step ${d.step}, below the detection floor (${d.floor}): ${judged.some((f) => matches(d, f)) ? 'found this run all the same' : 'not found, as documented'}`);
    for (const m of MEASURED) console.log(`      measured ${m}`);
    for (const f of extra) console.log(`      ${f.message}`);
  } else {
    say(!judged.length, `clean: ${judged.length} error(s) or warning(s)`, [...judged.map((f) => `reported: ${keyOf(f)}`), ...infos.map((f) => `info: ${keyOf(f)}`)].join('; '));
  }
}
for (const line of MIXED) say(false, 'count agreement', line);
for (const d of DECOYS) {
  console.log(`DECOY  ${spec.fixture} ${spec.form} load ${d.line}`);
  for (const o of d.outliers ?? []) console.log(`OUTLIER  ${spec.fixture} ${spec.form} load ${o}`);
  if (!d.ok) say(false, 'decoy margin', d.line);
}
for (const d of PLANTEDS) {
  console.log(`${d.skipped ? 'EXPECTED-MISS' : 'PLANTED'}  ${spec.fixture} ${spec.form} load ${d.line}`);
  for (const o of d.outliers ?? []) console.log(`OUTLIER  ${spec.fixture} ${spec.form} load ${o}`);
  if (!d.ok) say(false, 'planted margin', d.line);
}
// A form's acceptance conditions on its clean twin (load.json step
// "cleanMax", the owner, 20 November 2026; L09's export). Over them the form
// itself is wrong (its clean twin near saturation), whatever the verdicts.
// The bar is on the median of the pairs, not on each (the owner, 17 December
// 2026): of 30 clean pairs in six CI runs, 29 held the loop 3 to 44 ms and
// one 157 ms, a stall on the runner, against a planted 660 to 673 ms in the
// same run; a bar on every pair fails one run in six on that. Every pair is
// still printed, and one over the bar is named. What keeps the twins apart
// is then held on every pair: the planted value at least CLEAN_MEDIAN_RATIO
// times the clean twin's median.
const CLEAN_MEDIAN_RATIO = 5;
for (const step of spec.steps.filter((x) => x.cleanMax !== undefined)) {
  const of = (twin) => raw.repeats.map((rep) => METRICS[step.metric].of(stepOf(rep, twin, step.id)));
  const clean = of('clean');
  const planted = of('planted');
  const mid = median(clean);
  const what = METRICS[step.metric].what;
  const shown = `clean ${JSON.stringify(clean.map((v) => Number(v.toFixed(4))))}, median ${num4(mid)}`;
  clean.forEach((v, k) => { if (v > step.cleanMax) console.log(`OUTLIER  ${spec.fixture} ${spec.form} load clean step ${step.id} (${step.metric}): pair ${k + 1}: ${num4(v)}, over the clean twin's bar ${step.cleanMax}; the bar is on the median, ${num4(mid)}`); });
  const over = clean.map((v, k) => (v > step.cleanMax ? k + 1 : 0)).filter(Boolean);
  say(mid <= step.cleanMax, `acceptance: step ${step.id}, the clean twin's ${what} at most ${step.cleanMax} on the median of its pairs`, `${shown}${over.length ? `; over the bar in pair(s) ${over.join(', ')}` : ''}`);
  const short = planted.map((v, k) => (v >= CLEAN_MEDIAN_RATIO * mid ? 0 : k + 1)).filter(Boolean);
  say(!short.length, `acceptance: step ${step.id}, the planted twin's ${what} at least ${CLEAN_MEDIAN_RATIO} times the clean twin's median in every pair`, `planted ${JSON.stringify(planted.map((v) => Number(v.toFixed(4))))} against ${CLEAN_MEDIAN_RATIO} times ${num4(mid)}${short.length ? `; short in pair(s) ${short.join(', ')}` : ''}`);
}
// Both twins answer every request (the planted twin since 20 November 2026,
// the clean twin and a step's background since 0.2.1, as the trace stops on
// any status of 400 or over): a step where a twin failed or refused any
// request, its own or its background's, in any repeat, fails the form,
// unless the form, or the step, says why failures belong to that twin
// ("plantedFailures" and "cleanFailures" in load.json: a form about
// failures, such as a retry storm, a missing timeout, an exhausted pool, or
// a step whose defect holds a request past k6's timeout). Otherwise a
// planted twin that falls over under the step's rate is measuring its own
// collapse, not the defect (CI runs 44779441422 and 44783787423: L11 at
// 100,000 countries failed 11 to 18 of about 19 countries requests in every
// repeat), and a clean twin that answers errors is judged on work it never
// did.
// A step can also say that its background's failures alone belong to a twin
// ("plantedBackgroundFailures", "cleanBackgroundFailures"): L09's planted
// export compresses on the main thread, so at 2 a second its own exports
// queue and one or two pass k6's timeout on a slow runner (CI run
// 48035211771), while every avatar request, the step's own, is answered.
for (const [twin, key, why] of [['planted', 'plantedFailures', 'the planted twin falls over at the step\'s rate, so the step measures that, not the defect'], ['clean', 'cleanFailures', 'a clean twin that answers errors did not do the work it is judged on: the fixture or its seed is wrong']]) {
  const checkedSteps = spec[key] ? [] : spec.steps.filter((x) => !x[key]);
  const bgKey = key.replace('Failures', 'BackgroundFailures');
  const fellOver = checkedSteps.map((step) => {
    const per = raw.repeats.map((rep) => { const c = rep[twin]?.steps?.find((x) => x.id === step.id)?.counts ?? {}; return { requests: c.requests ?? 0, failed: (c.failed ?? 0) + (c.refused ?? 0), background: step[bgKey] ? 0 : c.backgroundFailed ?? 0 }; });
    const bad = per.map((x, i) => ({ ...x, i })).filter((x) => x.failed > 0 || x.background > 0);
    return bad.length ? `step ${step.id} in ${bad.length} of ${per.length} repeat(s): ${bad.map((x) => `repeat ${x.i + 1} ${x.failed} of ${x.requests}${x.background ? `, and ${x.background} of its background's` : ''}`).join(', ')}` : null;
  }).filter(Boolean);
  if (spec[key]) console.log(`NOTE  ${spec.fixture ?? raw.fixture} ${raw.form ?? ''} load: the ${twin} twin's failed requests are not checked; failures belong to this form (load.json ${key})`.replace(/  +/g, ' '));
  if (checkedSteps.length) say(!fellOver.length, `acceptance: the ${twin} twin fails no request`, fellOver.length ? `failed or refused: ${fellOver.join('; ')}; ${why}` : `${checkedSteps.length} step(s), ${raw.repeats.length} repeat(s)${spec.steps.length > checkedSteps.length ? `; not checked, failures declared in load.json: ${spec.steps.filter((x) => x[key]).map((x) => x.id).join(', ')}` : ''}${checkedSteps.some((x) => x[bgKey]) ? `; background failures declared: ${checkedSteps.filter((x) => x[bgKey]).map((x) => x.id).join(', ')}` : ''}`);
}
process.exit(failed ? 1 : unreliable ? 3 : 0);
