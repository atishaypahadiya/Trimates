// The k6 script for one load step, written at run time (research/
// load-harness.md). k6 runs it as a separate program; nothing of k6 is
// vendored or linked. Open model: k6's constant-arrival-rate executor starts
// requests at a fixed rate whatever the service does, so a slow service
// builds a queue instead of slowing the test.
//
// Each response is counted as one of:
//   ok       a 2xx within okMs (goodput);
//   late     a 2xx after okMs;
//   refused  a 503 or 429 (shed load);
//   failed   any other status, or no response within timeoutMs.
// handleSummary writes k6's end-of-test summary, these counters and trends
// included, to the given file. A step with a background (another request at
// its own rate, such as a CPU-heavy route) runs it as a second scenario,
// counted apart: the counters above are the step's own requests only, and
// a background request that is not answered 2xx adds to erlang_bg_failed.

import { checkTarget, Refused } from './load-guard.js';

// A step's path, resolved against the twin and checked: a path such as
// "//elsewhere/x" or a full URL resolves to another host, so the resolved URL
// must be on the twin's own origin, not only the base.
function onTwin(path, base) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) throw new Refused(`a step's path must start with a single /: ${path}`);
  const u = checkTarget(new URL(path, base).href);
  if (u.origin !== new URL(base).origin) throw new Refused(`${u.href} is not on the twin at ${new URL(base).origin}`);
  return u.href;
}

// k6 takes a whole number of iterations per time unit, so a rate under one a
// second, or between whole numbers, is one iteration per its interval.
const arrival = (rate) => (Number.isInteger(Number(rate)) ? `rate: ${Number(rate)}, timeUnit: '1s'` : `rate: 1, timeUnit: '${Math.round(1000 / Number(rate))}ms'`);

export function scenario({ base, step, summaryFile, vus }) {
  checkTarget(base);
  const url = onTwin(step.path, base);
  const method = (step.method ?? 'GET').toUpperCase();
  const body = step.body === undefined ? null : JSON.stringify(step.body);
  const okMs = step.okMs ?? 500;
  const timeoutMs = step.timeoutMs ?? 10_000;
  const pre = Math.min(vus, Math.max(10, Math.ceil(step.rate * 0.2)));
  const bg = step.background ?? null;
  const bgUrl = bg ? onTwin(bg.path, base) : null;
  return `// Written by Erlang's load harness for step ${JSON.stringify(step.id)}; not edited by hand.
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';

const ok = new Counter('erlang_ok');
const late = new Counter('erlang_late');
const refused = new Counter('erlang_refused');
const failed = new Counter('erlang_failed');
const bgFailed = new Counter('erlang_bg_failed');
const servedMs = new Trend('erlang_served_ms', true);
const refusedMs = new Trend('erlang_refused_ms', true);

export const options = {
  scenarios: {
    step: { executor: 'constant-arrival-rate', ${arrival(step.rate)}, duration: '${Number(step.seconds)}s', preAllocatedVUs: ${pre}, maxVUs: ${Number(vus)} },${bg ? `
    background: { executor: 'constant-arrival-rate', exec: 'background', ${arrival(bg.rate)}, duration: '${Number(step.seconds)}s', preAllocatedVUs: ${Math.min(vus, Math.max(10, Math.ceil(bg.rate * 0.2)))}, maxVUs: ${Number(vus)} },` : ''}
  },
  summaryTrendStats: ['med', 'p(90)', 'p(99)', 'max', 'count'],
  discardResponseBodies: true,
  noConnectionReuse: false,
};

const URL_ = ${JSON.stringify(url)};
const BODY = ${JSON.stringify(body)};
const PARAMS = { timeout: '${Number(timeoutMs)}ms', headers: Object.assign(BODY === null ? {} : { 'content-type': 'application/json' }, ${JSON.stringify(step.metric === 'bytes' ? { 'accept-encoding': 'gzip, br' } : {})}), tags: { erlang: 'step' } };

export default function () {
  const i = String(exec.scenario.iterationInTest + 1);
  const r = http.request(${JSON.stringify(method)}, URL_.replaceAll('%24i', i).replaceAll('$i', i), BODY === null ? null : BODY.replaceAll('$i', i), PARAMS);
  if (r.status >= 200 && r.status < 300) {
    servedMs.add(r.timings.duration);
    if (r.timings.duration <= ${Number(okMs)}) ok.add(1); else late.add(1);
  } else if (r.status === 503 || r.status === 429) {
    refused.add(1);
    refusedMs.add(r.timings.duration);
  } else failed.add(1);
}

${bg ? `const BG_URL = ${JSON.stringify(bgUrl)};
const BG_BODY = ${JSON.stringify(bg.body === undefined ? null : JSON.stringify(bg.body))};
export function background() {
  const i = String(exec.scenario.iterationInTest + 1);
  // One line as the request starts and one as it ends, to k6's console
  // file: a request k6 cuts off at the end of the test never reaches the
  // second line, and adds nothing to a counter either.
  console.log(JSON.stringify({ erlangBackground: 'start', n: exec.scenario.iterationInTest, at: Date.now(), scenarioStart: exec.scenario.startTime }));
  const r = http.request(${JSON.stringify((bg.method ?? 'GET').toUpperCase())}, BG_URL, BG_BODY === null ? null : BG_BODY.replaceAll('$i', i), { timeout: '${Number(timeoutMs)}ms', headers: BG_BODY === null ? {} : { 'content-type': 'application/json' }, tags: { erlang: 'background' } });
  console.log(JSON.stringify({ erlangBackground: 'end', n: exec.scenario.iterationInTest, at: Date.now(), status: r.status, error: r.error || null, errorCode: r.error_code || null }));
  if (!(r.status >= 200 && r.status < 300)) bgFailed.add(1);
}
` : ''}export function handleSummary(data) {
  return { ${JSON.stringify(summaryFile)}: JSON.stringify(data) };
}
`;
}

// Each background request of a step, from k6's console file (the lines the
// scenario's background function logs): when it started and ended, in ms
// from the scenario's start, its status, k6's error text (a timeout, a
// reset), and whether it was still in flight when the step's duration was
// up. cutOff: k6 ended the test before any answer or error came back.
export function backgroundOutcomes(consoleText, seconds) {
  const byN = new Map();
  for (const line of String(consoleText).split('\n')) {
    const quoted = /\bmsg=("(?:[^"\\]|\\.)*")/.exec(line)?.[1];
    if (!quoted) continue;
    let m;
    try { m = JSON.parse(JSON.parse(quoted)); } catch { continue; }
    if (m?.erlangBackground === 'start') byN.set(m.n, { n: m.n, startMs: m.at - m.scenarioStart, base: m.scenarioStart });
    else if (m?.erlangBackground === 'end' && byN.has(m.n)) Object.assign(byN.get(m.n), { endMs: m.at - byN.get(m.n).base, status: m.status, error: m.error });
  }
  const stepEnd = seconds * 1000;
  return [...byN.values()].sort((a, b) => a.n - b.n).map(({ n, startMs, endMs = null, status = null, error = null }) => ({
    n, startMs, endMs, status, error, cutOff: endMs === null, inFlightAtStepEnd: endMs === null || endMs > stepEnd,
    outcome: endMs === null ? 'cut off' : status >= 200 && status < 300 ? 'ok' : status === 503 || status === 429 ? 'refused' : status ? `status ${status}` : /timeout/i.test(error ?? '') ? 'timeout' : `error: ${error ?? 'unknown'}`,
  }));
}
