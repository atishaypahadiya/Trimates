// One step of load: k6, sending at a fixed rate whatever the app does.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { closed } from '../child.js';
import { CAPS, checkApp, checkLoad, urlOn } from './guard.js';

export const TIMEOUT_MS = 5000;
// The clock ticks every 20 ms, also on a busy machine.
const FROZEN_MS = 1000;

const arrival = (rate) => (Number.isInteger(rate) ? `rate: ${rate}, timeUnit: '1s'` : `rate: ${Math.round(rate * 10)}, timeUnit: '10s'`);

export function script({ app, request, rate, seconds, first = 0, summary }) {
  checkLoad({ rate, seconds });
  const url = urlOn(app, request.path);
  const body = request.body == null ? null : JSON.stringify(request.body);
  const vus = Math.min(CAPS.maxVUs, Math.max(10, Math.ceil(rate * TIMEOUT_MS / 1000)));
  return `import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';
const answered = new Counter('answered');
const errors = new Counter('errors');
const took = new Trend('took', true);
export const options = {
  scenarios: { step: { executor: 'constant-arrival-rate', ${arrival(rate)}, duration: '${seconds}s', gracefulStop: '${TIMEOUT_MS + 1000}ms', preAllocatedVUs: ${Math.min(vus, Math.max(20, Math.ceil(rate)))}, maxVUs: ${vus} } },
  summaryTrendStats: ['med', 'p(95)', 'max'],
  discardResponseBodies: true,
  maxRedirects: 0,
};
const URL_ = ${JSON.stringify(url)};
const BODY = ${JSON.stringify(body)};
const HEADERS = ${JSON.stringify({ ...(body === null ? {} : { 'content-type': 'application/json' }), ...request.headers })};
export default function () {
  const i = String((${Number(first)} + exec.scenario.iterationInTest) % ${Number(request.among ?? 1000)} + 1);
  const r = http.request(${JSON.stringify((request.method ?? 'GET').toUpperCase())}, URL_.replaceAll('%24i', i).replaceAll('$i', i), BODY === null ? null : BODY.replaceAll('$i', i), { timeout: '${TIMEOUT_MS}ms', headers: HEADERS });
  took.add(r.timings.duration);
  if (r.status >= 200 && r.status < 400) answered.add(1); else errors.add(1);
}
export function handleSummary(data) { return { ${JSON.stringify(summary)}: JSON.stringify(data.metrics) }; }
`;
}

export async function step({ app, request, rate, seconds, first, dir, k6 = process.env.ERLANG_K6 ?? 'k6' }) {
  const summary = join(dir, 'k6.json');
  const file = join(dir, 'k6.js');
  rmSync(summary, { force: true });
  writeFileSync(file, script({ app, request, rate, seconds, first, summary }));
  const child = spawn(k6, ['run', '--no-usage-report', '--quiet', '--no-color', '--address', '', file], { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: process.env.PATH, HOME: dir, K6_NO_USAGE_REPORT: 'true' } });
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (t) => { said = (said + t).slice(-2000); });
  // The app's port may go to another program once the app is gone.
  let died = false;
  // A machine that sleeps, or a limiter that freezes the whole run, makes any
  // app look slow. Only our own clock shows it.
  let last = performance.now();
  let frozen = 0;
  const watch = setInterval(() => { const now = performance.now(); frozen = Math.max(frozen, now - last); last = now; try { checkApp(app); } catch { died = true; child.kill('SIGKILL'); } }, 20);
  const code = await closed(child);
  clearInterval(watch);
  if (frozen > FROZEN_MS) return { died, frozen: true, answered: 0, errors: 0, unsent: 0, p95Ms: null, medMs: null };
  if (died) return { died: true, answered: 0, errors: 0, unsent: 0, p95Ms: null, medMs: null };
  if (code !== 0 || !existsSync(summary)) throw new Error(`k6 stopped with ${code}: ${said.trim().split('\n').at(-1)}`);
  const m = JSON.parse(readFileSync(summary, 'utf8'));
  const count = (k) => m[k]?.values?.count ?? 0;
  return { died: false, answered: count('answered'), errors: count('errors'), unsent: count('dropped_iterations'), medMs: m.took?.values?.med ?? null, p95Ms: m.took?.values?.['p(95)'] ?? null };
}
