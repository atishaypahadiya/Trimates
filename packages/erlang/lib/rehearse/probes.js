// What the app's own process sees while it is under load: loaded by inside.js,
// asked over the channel at the start and the end of a step. Only counts and
// places in the code leave the process, never a query's values.

import { createRequire } from 'node:module';
import { Session } from 'node:inspector';
import { subscribe } from 'node:diagnostics_channel';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { planOf } from './plan.js';

// The app's own frames, nearest first: [{ file, line }].
export function framesOf(stack, root) {
  const out = [];
  for (const l of String(stack).split('\n').slice(1)) {
    const m = /\(?((?:file:\/\/)?\/[^()]*?):(\d+):(\d+)\)?$/.exec(l.trim());
    if (!m) continue;
    const file = m[1].startsWith('file:') ? fileURLToPath(m[1]) : m[1];
    if (file.startsWith(`${root}/`) && !file.includes('/node_modules/')) out.push({ file: file.slice(root.length + 1), line: Number(m[2]) });
  }
  return out;
}
const HERE = Error.stackTraceLimit;
function chain(root) {
  Error.stackTraceLimit = 40;
  const { stack } = new Error();
  Error.stackTraceLimit = HERE;
  return framesOf(stack, root).slice(0, 6);
}

const keyOf = (at) => at.map((f) => `${f.file}:${f.line}`).join(' < ');
const sites = new Map();
const siteOf = (kind, at) => {
  const key = `${kind} ${keyOf(at)}`;
  if (!sites.has(key)) sites.set(key, { kind, at, count: 0, totalMs: 0, waitMs: 0, queryMs: 0, maxMs: 0 });
  return sites.get(key);
};
const pools = [];
// The text of the slowest statement of each place, never its values.
const slowest = new Map();
let Client = null;
let rawQuery = null;

function noteText(client, site, text, ms) {
  const key = keyOf(site.at);
  if (ms <= (slowest.get(key)?.ms ?? -1)) return;
  const { host, port, user, password, database } = client;
  slowest.set(key, { ms, text, to: { host, port, user, password, database } });
}

// How the database reads the statement of one place, asked on a connection of
// its own: the app's may all be taken.
export async function plan(at) {
  const all = [...slowest].filter(([key]) => key.split(' < ').includes(at)).map(([, v]) => v).sort((a, b) => b.ms - a.ms);
  if (!all.length || !Client) return { why: 'no statement was seen at this place' };
  const own = new Client(all[0].to);
  try {
    await own.connect();
    return await planOf(all[0].text, async (sql) => (await rawQuery.call(own, sql)).rows);
  } finally { await own.end().catch(() => {}); }
}

// pg, wrapped where the app itself finds it.
// poolTimes makes every pool that many times larger, for the one run that asks
// whether the pool or the database is the limit.
export function watchDatabase(entry, root, poolTimes = 1) {
  let pg;
  try { pg = createRequire(entry)('pg'); } catch { return null; }
  const query = pg.Client.prototype.query;
  Client = pg.Client;
  rawQuery = query;
  const holding = new WeakMap();
  pg.Client.prototype.query = function (...args) {
    const site = siteOf('query', this.erlangAt ?? chain(root));
    const from = performance.now();
    const text = typeof args[0] === 'string' ? args[0] : typeof args[0]?.submit === 'function' ? null : args[0]?.text;
    const done = () => { if (text) noteText(this, site, text, performance.now() - from); const ms = performance.now() - from; site.count++; site.totalMs += ms; site.maxMs = Math.max(site.maxMs, ms); const h = holding.get(this); if (h) h.queryMs += ms; };
    const k = args.findLastIndex((a) => typeof a === 'function');
    if (k >= 0) { const cb = args[k]; args[k] = function (...r) { done(); return cb.apply(this, r); }; return query.apply(this, args); }
    const p = query.apply(this, args);
    if (typeof p?.then === 'function') p.then(done, done); else p?.once?.('end', done);
    return p;
  };
  const Pool = pg.Pool;
  const Base = Object.getPrototypeOf(Pool.prototype);
  const { connect, query: poolQuery } = Base;
  Base.connect = function (cb) {
    const direct = this.erlangAt;
    const at = direct ?? chain(root);
    const asked = performance.now();
    const made = pools.find((p) => p.pool === this)?.at[0] ?? null;
    const hold = siteOf('hold', at);
    hold.pool = made;
    const took = (client) => {
      const from = performance.now();
      hold.waitMs += from - asked;
      const h = { queryMs: 0 };
      holding.set(client, h);
      if (direct) client.erlangAt = at;
      const { release } = client;
      client.release = function (...r) {
        const ms = performance.now() - from;
        hold.count++; hold.totalMs += ms; hold.queryMs += Math.min(ms, h.queryMs); hold.maxMs = Math.max(hold.maxMs, ms);
        holding.delete(client); delete client.erlangAt;
        client.release = release;
        return release.apply(client, r);
      };
    };
    // Callers that give up waiting are counted by the pool's own numbers.
    if (typeof cb === 'function') return connect.call(this, (e, client, rel) => { if (client) took(client); cb(e, client, client ? client.release : rel); });
    return connect.call(this).then((client) => { took(client); return client; });
  };
  // pool.query() asks connect() itself, a tick later at times: the caller is
  // known only here.
  Base.query = function (...args) { this.erlangAt = chain(root); try { return poolQuery.apply(this, args); } finally { this.erlangAt = null; } };
  pg.Pool = class extends Pool {
    constructor(o) { super(poolTimes > 1 ? { ...o, max: (o?.max ?? 10) * poolTimes } : o); pools.push({ pool: this, at: chain(root), waiting: 0 }); }
  };
  return pg;
}

// V8's own limit counts the space for young objects too, which on a small heap
// is most of it: an app given 128 MB dies at 57% of that figure.
const given = [...process.execArgv, ...(process.env.NODE_OPTIONS ?? '').split(/\s+/)].map((a) => /^--max[-_]old[-_]space[-_]size=(\d+)$/.exec(a)?.[1]).findLast(Boolean);
const heapNow = () => { const h = v8.getHeapStatistics(); return { usedBytes: h.used_heap_size, limitBytes: given ? Number(given) * 2 ** 20 : h.heap_size_limit }; };

let elu = null;
let served = 0;
subscribe('http.server.request.start', () => { served++; });
// A process that runs out of memory answers no more questions, so what fills
// it is sent before that, each time the heap has grown by a twentieth.
const HALF_FULL = 0.5;
const GREW = 0.05;
let told = 0;
let alive = null;
export function watchHeap(root) {
  alive ??= setInterval(async () => {
    const { usedBytes, limitBytes } = heapNow();
    let heap = null;
    if (session && usedBytes > HALF_FULL * limitBytes && usedBytes > told + GREW * limitBytes) {
      told = usedBytes;
      const { profile } = await ask('HeapProfiler.getSamplingProfile');
      heap = { usedBytes, limitBytes, kept: keptBy(profile, root) };
    }
    if (process.connected) process.send({ erlang: 'alive', served, heap });
  }, 100);
  alive.unref();
}
let gcMs = 0;
let gcMajor = 0;
const gc = new PerformanceObserver((l) => { for (const e of l.getEntries()) { gcMs += e.duration; if (e.detail?.kind === 4) gcMajor++; } });
let waits = { samples: 0, waiting: 0, busy: 0 };
let timer = null;
let session = null;
const ask = (method, params) => new Promise((ok, no) => session.post(method, params, (e, r) => (e ? no(e) : ok(r))));

export async function start() {
  if (!session) {
    gc.observe({ entryTypes: ['gc'] });
    session = new Session();
    session.connect();
    await ask('Profiler.enable');
    await ask('Profiler.setSamplingInterval', { interval: 1000 });
    await ask('HeapProfiler.enable');
    await ask('HeapProfiler.startSampling', { samplingInterval: 65536 });
  }
  sites.clear();
  for (const e of gc.takeRecords()) gcMs += e.duration;
  gcMs = 0; gcMajor = 0;
  waits = { samples: 0, waiting: 0, busy: 0 };
  clearInterval(timer);
  for (const p of pools) p.waiting = 0;
  timer = setInterval(() => { waits.samples++; for (const p of pools) if (p.pool.waitingCount > 0) p.waiting++; if (pools.some(({ pool }) => pool.waitingCount > 0)) waits.waiting++; if (pools.some(({ pool }) => pool.totalCount - pool.idleCount >= pool.options.max)) waits.busy++; }, 20);
  timer.unref();
  await ask('Profiler.start');
  elu = performance.eventLoopUtilization();
}

// { file, line, ms } for each place of the app the main thread stood in: the
// app's nearest frame above whatever ran. Where that ran something that is
// not the app's own, `call` names it, since the profile has the function and
// not the line it was called from.
function placesOf(profile, root) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of n.children ?? []) byId.get(c).up = n;
  const ours = (n) => { const u = n.callFrame.url; if (!u) return null; const f = u.startsWith('file:') ? fileURLToPath(u) : u; return f.startsWith(`${root}/`) && !f.includes('/node_modules/') ? f.slice(root.length + 1) : null; };
  const self = new Map();
  for (const [i, id] of profile.samples.entries()) self.set(id, (self.get(id) ?? 0) + profile.timeDeltas[i] / 1000);
  const out = new Map();
  let total = 0;
  const add = (key, v, ms) => { if (!out.has(key)) out.set(key, { ...v, ms: 0 }); out.get(key).ms += ms; };
  for (const [id, ms] of self) {
    const n = byId.get(id);
    if (['(idle)', '(program)'].includes(n.callFrame.functionName)) continue;
    total += ms;
    if (n.callFrame.functionName === '(garbage collector)') continue;
    let below = null;
    for (let at = n; at; below = at, at = at.up) {
      const file = ours(at);
      if (!file) continue;
      const fn = { file, name: at.callFrame.functionName, from: at.callFrame.lineNumber + 1, column: at.callFrame.columnNumber + 1 };
      if (at === n) { const ticks = at.positionTicks ?? []; const all = ticks.reduce((s, t) => s + t.ticks, 0); for (const t of ticks) add(`${file}:${t.line}`, { ...fn, line: t.line }, ms * t.ticks / all); if (!all) add(`${file}:${fn.from}`, { ...fn, line: fn.from }, ms); }
      else add(`${file}:${fn.from}:${fn.column}>${below.callFrame.functionName}`, { ...fn, line: null, call: below.callFrame.functionName }, ms);
      break;
    }
  }
  return { totalMs: total, places: [...out.values()].sort((a, b) => b.ms - a.ms).slice(0, 12) };
}

// What is still held of what the app's own functions made.
function keptBy(profile, root) {
  const out = new Map();
  let total = 0;
  const walk = (n, above) => {
    const f = n.callFrame.url?.startsWith('file:') ? fileURLToPath(n.callFrame.url) : n.callFrame.url;
    const own = f?.startsWith(`${root}/`) && !f.includes('/node_modules/') ? { file: f.slice(root.length + 1), name: n.callFrame.functionName, from: n.callFrame.lineNumber + 1, column: n.callFrame.columnNumber + 1 } : null;
    total += n.selfSize;
    const via = own && above ? [above, ...above.via].slice(0, 5).map(({ via: _, ...f }) => f) : own ? [] : null;
    const at = own ? { ...own, via } : above;
    if (at && n.selfSize) {
      const key = `${at.file}:${at.from}:${at.column}`;
      if (!out.has(key)) out.set(key, { ...at, bytes: 0, most: 0 });
      const o = out.get(key);
      o.bytes += n.selfSize;
      if (n.selfSize > o.most) Object.assign(o, { most: n.selfSize, via: at.via });
    }
    for (const c of n.children) walk(c, at);
  };
  walk(profile.head, null);
  return { totalBytes: total, places: [...out.values()].map(({ most, ...p }) => p).sort((a, b) => b.bytes - a.bytes).slice(0, 12) };
}

export async function stop(root) {
  const u = performance.eventLoopUtilization(elu);
  const { profile } = await ask('Profiler.stop');
  clearInterval(timer);
  for (const e of gc.takeRecords()) gcMs += e.duration;
  const cpu = placesOf(profile, root);
  const ms = u.active + u.idle;
  const { profile: held } = await ask('HeapProfiler.getSamplingProfile');
  return {
    // Not Node's own utilization: the profiler's signals cut its waits short,
    // and an idle thread then reads as 70% busy.
    loop: { busy: Math.min(1, cpu.totalMs / ms), ms, cpu },
    memory: { ...heapNow(), gcMs, gcMajor, kept: keptBy(held, root) },
    pools: pools.map(({ pool, at, waiting }) => ({ at, max: pool.options.max, waiting })),
    waits,
    sites: [...sites.values()].sort((a, b) => b.totalMs + b.waitMs - a.totalMs - a.waitMs).slice(0, 40),
  };
}
