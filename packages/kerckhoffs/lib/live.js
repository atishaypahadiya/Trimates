// Live mode's transport (docs/decisions.md D1): requests to the owner's own app,
// running on this machine, and nothing else.
//
// - The target is given explicitly (--live <url>), http or https, on
//   127.0.0.1, ::1 or localhost. Any other host is refused (exit 2) before
//   anything is sent; an IP literal is never resolved, and the only name
//   resolved is localhost, through the system resolver (the hosts file),
//   every address it gives having to be 127.0.0.1 or ::1.
// - The host is resolved again before every request, and the request goes
//   to that loopback address itself, so nothing between the check and the
//   connection can point it elsewhere.
// - In a throwaway copy alone, a request may also go to this machine's own
//   address on its network, to ask as somebody who is not on the app's own
//   machine. Such a request does not leave the machine: the address is looked
//   up among its own again before each one.
// - No redirect is followed, on loopback or off it: a 3xx is a response
//   like any other, and its Location is only ever read.
// - Bodies are capped (1 MB; the rest is not read, and the answer says it
//   was cut), headers at 16 KB (a larger head is an error for that request
//   only), and every request ends at 10 s, quiet or trickling.
// - The target is not trusted: its header names, cookie attribute names and
//   JSON keys are kept in Maps or objects with no prototype, and nothing it
//   sends goes into a file path; what reaches the report is listed where
//   checks/live.js uses it.
// The SSRF canary (canary()) listens on 127.0.0.1 only, on a port the
// system picks, and is closed when the probe is done.

import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

export const LOOPBACK = new Set(['127.0.0.1', '::1']);
export const LIVE_VAR = /^KERCKHOFFS_LIVE_[A-Z0-9_]+$/;
export const MAX_BODY = 1024 * 1024;
export const MAX_HEADERS = 16 * 1024;
const TIMEOUT = 10000;

// { target } for a usable URL, { usage } for one that is not a URL at all
// (exit 64), { refuse } for a URL Kerckhoffs will not send to (exit 2).
export function parseTarget(raw) {
  if (typeof raw !== 'string' || !raw || raw.startsWith('--')) return { usage: '--live needs a URL' };
  let url;
  try { url = new URL(raw); } catch { return { usage: `--live ${raw} is not a URL` }; }
  if (!['http:', 'https:'].includes(url.protocol)) return { refuse: `--live ${url.protocol}// is not http or https; nothing was sent` };
  if (url.username || url.password) return { refuse: '--live: a URL with credentials in it is refused (the brief names environment variables for test accounts); nothing was sent' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) ? !LOOPBACK.has(host === '0:0:0:0:0:0:0:1' ? '::1' : host) : host !== 'localhost') return { refuse: `--live ${url.host} is not loopback (127.0.0.1, ::1 or localhost); Kerckhoffs sends requests only to the owner's app on this machine, and nothing was sent` };
  const base = url.pathname.replace(/\/+$/, '');
  return { target: { origin: url.origin, protocol: url.protocol, host, port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80), hostHeader: url.host, base, href: `${url.origin}${base}` } };
}

// The loopback address to connect to, checked now; throws when the host is
// not (or no longer) loopback. resolver is for tests.
export async function resolveLoopback(host, resolver = lookup) {
  if (isIP(host)) {
    if (!LOOPBACK.has(host)) throw new Error(`${host} is not loopback`);
    return host;
  }
  if (host !== 'localhost') throw new Error(`${host} is not loopback`);
  const all = await resolver(host, { all: true, verbatim: true });
  const addrs = all.map((a) => a.address);
  if (!addrs.length || addrs.some((a) => !LOOPBACK.has(a))) throw new Error(`localhost resolves to ${addrs.join(', ') || 'nothing'}, not only 127.0.0.1 or ::1`);
  return addrs.includes('127.0.0.1') ? '127.0.0.1' : addrs[0];
}

// This machine's own address that is not loopback, or null. One that is not private says more: see below.
export function besideLoopback(interfaces = networkInterfaces) {
  const own = Object.values(interfaces()).flat().filter((a) => a && !a.internal && !/^fe80:/i.test(a.address));
  const best = (all) => all.find((a) => a.family === 'IPv4') ?? all[0];
  return (best(own.filter((a) => !privateAddress(a.address))) ?? best(own))?.address ?? null;
}

// An app may believe every such address, and a caller from the internet has none.
export const privateAddress = (address) => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd]|fe[89ab])/i.test(address);

// Set-Cookie headers to [{ name, value, attrs: { lowercased: value|true } }].
export function parseSetCookie(lines) {
  return [lines ?? []].flat().map((line) => {
    const [pair, ...rest] = String(line).split(';');
    const eq = pair.indexOf('=');
    const attrs = Object.create(null);
    for (const a of rest) {
      const i = a.indexOf('=');
      const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase();
      if (k) attrs[k] = i < 0 ? true : a.slice(i + 1).trim();
    }
    return { name: (eq < 0 ? pair : pair.slice(0, eq)).trim(), value: eq < 0 ? '' : pair.slice(eq + 1).trim(), attrs };
  }).filter((c) => c.name);
}

// A client for one target. Every request: { method, path, headers, body,
// as } -> { status, headers, text, json, ms, cookies }. as names a session
// (a cookie jar or a bearer token, from signIn); log records each request
// (method, path, as, status), never bodies, cookies or tokens. elsewhere: as a
// page on another site sends it, with the cookies a browser adds to that.
// headersOnly: for a check that judges no text, as a live stream never ends
// its answer; 'stream' for one that looks for a page, which a stream is not.
// Its text comes back empty and cut, and says nothing. beside: from this
// machine's own address that is not loopback, and only where interfaces is given.
export function client(target, { resolver = lookup, timeoutMs = TIMEOUT, interfaces = null } = {}) {
  const sessions = new Map();
  const log = [];
  // Every request sent, answered or not: what a request budget counts.
  let sent = 0;
  // From the start of the process, in ms: what lies before the first and after the last is reading.
  let clock = null;
  async function request({ method = 'GET', path = '/', headers = {}, body, as = null, raw = false, elsewhere = false, headersOnly = false, beside = false }) {
    const address = beside ? interfaces && besideLoopback(interfaces) : await resolveLoopback(target.host, resolver);
    if (!address) throw new Error('there is no address to ask from but loopback');
    const h = { host: target.hostHeader, 'user-agent': 'kerckhoffs-live', accept: 'application/json, text/html;q=0.9, */*;q=0.1', ...headers };
    const session = as ? sessions.get(as) : null;
    const kept = [...session?.saved ?? []].filter(([k]) => !elsewhere || !session.held.has(k));
    if (kept.length) h.cookie = kept.map(([k, v]) => `${k}=${v}`).join('; ');
    if (session?.bearer) h.authorization = `Bearer ${session.bearer}`;
    let payload = null;
    if (body !== undefined) {
      payload = Buffer.from(raw ? String(body) : JSON.stringify(body));
      if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/json';
      h['content-length'] = String(payload.length);
    }
    const lib = target.protocol === 'https:' ? https : http;
    sent++;
    clock ??= { firstRequest: Math.round(performance.now()), lastAnswer: null };
    const started = process.hrtime.bigint();
    const res = await new Promise((resolve, reject) => {
      const req = lib.request({
        host: address, port: target.port, method, path: `${target.base}${path}`, headers: h, agent: false, ...(beside ? { localAddress: address } : {}),
        timeout: timeoutMs, family: address.includes(':') ? 6 : 4, maxHeaderSize: MAX_HEADERS,
        // Certificates are verified as usual; a self-signed one on loopback
        // is trusted through NODE_EXTRA_CA_CERTS, or the app served over http.
        ...(target.protocol === 'https:' && target.host === 'localhost' ? { servername: 'localhost' } : {}),
      }, (r) => {
        const chunks = [];
        let size = 0;
        let cut = false;
        // Header names into an object with no prototype: a header named
        // __proto__ is a header like any other.
        const headers = Object.assign(Object.create(null), r.headers);
        const done = () => { clearTimeout(deadline); resolve({ status: r.statusCode, headers, text: Buffer.concat(chunks).toString('utf8'), cut }); };
        if (headersOnly === true || headersOnly === 'stream' && /^text\/event-stream\b/i.test(headers['content-type'] ?? '')) { cut = true; r.on('error', () => {}); r.destroy(); done(); return; }
        r.on('data', (c) => {
          if (cut) return;
          if (size + c.length <= MAX_BODY) { chunks.push(c); size += c.length; return; }
          chunks.push(c.subarray(0, MAX_BODY - size));
          size = MAX_BODY;
          cut = true;
          r.destroy();
        });
        r.on('end', done);
        r.on('close', done);
        r.on('error', (e) => { if (!cut) reject(e); });
      });
      // The whole exchange, not only a quiet socket: a target that trickles
      // a byte at a time is cut off too.
      const own = (message, code) => Object.assign(new Error(message), { code, own: true });
      const late = own(`no complete answer in ${timeoutMs / 1000} s`, 'DEADLINE');
      const deadline = setTimeout(() => req.destroy(late), timeoutMs);
      req.on('timeout', () => req.destroy(own(`no answer in ${timeoutMs / 1000} s`, 'TIMEOUT')));
      req.on('error', (e) => { clearTimeout(deadline); reject(e.code === 'HPE_HEADER_OVERFLOW' ? own(`its headers are over ${MAX_HEADERS / 1024} KB`, e.code) : e); });
      if (payload) req.write(payload);
      req.end();
    });
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const cookies = parseSetCookie(res.headers['set-cookie']);
    if (session) for (const c of cookies) {
      session.held[/^(?:lax|strict)$/i.test(String(c.attrs.samesite ?? '')) ? 'add' : 'delete'](c.name);
      if (c.value && !/^(?:0|-\d+)$/.test(String(c.attrs['max-age'] ?? '1'))) session.saved.set(c.name, c.value); else session.saved.delete(c.name);
    }
    let json = null;
    // A cut body is not parsed: half a JSON document is not the answer.
    if (!res.cut && /json/i.test(res.headers['content-type'] ?? '')) { try { json = JSON.parse(res.text); } catch { json = null; } }
    clock.lastAnswer = Math.round(performance.now());
    log.push({ method, path, as: as ?? 'anonymous', status: res.status });
    return { ...res, json, ms, cookies };
  }
  // Signs an account in: { ok, why? }. The credentials come from the
  // environment variables the brief names; they are sent only to the target
  // and never written anywhere.
  async function signIn(name, live, env = process.env) {
    const acct = live?.accounts?.[name];
    if (!acct || !live.signIn) return { ok: false, why: 'the brief names no such account' };
    // Only variables made for this: a brief comes with the code it
    // describes and must not choose any other variable to send.
    const bad = [acct.username, acct.password].find((n) => !LIVE_VAR.test(String(n)));
    if (bad) return { ok: false, why: `${bad} does not start with KERCKHOFFS_LIVE_, so it is not read` };
    const username = env[acct.username];
    const password = env[acct.password];
    if (!username || !password) return { ok: false, why: `${!username ? acct.username : acct.password} is not set` };
    // One pass, so a value holding {password} is never filled in turn.
    const fill = (v) => (typeof v === 'string' ? v.replace(/\{(username|password)\}/g, (_, k) => (k === 'username' ? username : password)) : v);
    const body = Object.fromEntries(Object.entries(live.signIn.body).map(([k, v]) => [k, fill(v)]));
    sessions.set(name, { saved: new Map(), held: new Set() });
    const r = await request({ method: live.signIn.method, path: live.signIn.path, body, as: name });
    if (r.status < 200 || r.status >= 300) { sessions.delete(name); return { ok: false, why: `sign-in answered ${r.status}`, response: r }; }
    if (live.signIn.token) {
      const t = r.json && Object.hasOwn(r.json, live.signIn.token) ? r.json[live.signIn.token] : undefined;
      if (typeof t !== 'string' || !t) { sessions.delete(name); return { ok: false, why: `the sign-in response has no ${live.signIn.token}` }; }
      // Sent back in a header: printable ASCII only, and not unbounded.
      if (!/^[\x21-\x7e]{1,4096}$/.test(t)) { sessions.delete(name); return { ok: false, why: `the sign-in response's ${live.signIn.token} is not printable ASCII of at most 4096 characters` }; }
      sessions.get(name).bearer = t;
    }
    if (!live.signIn.token && !sessions.get(name).saved.size) { sessions.delete(name); return { ok: false, why: 'the sign-in response set no cookie' }; }
    return { ok: true, response: r };
  }
  // Takes a session somebody was already given: base64 of { cookie } or { bearer }.
  function hold(name, text) {
    let s;
    try { s = JSON.parse(Buffer.from(String(text), 'base64').toString('utf8')); } catch { return { ok: false, why: 'the session it was handed could not be read' }; }
    const printable = (v) => typeof v === 'string' && /^[\x20-\x7e]{1,6000}$/.test(v);
    const saved = new Map(printable(s?.cookie) ? s.cookie.split(/;\s*/).filter((c) => c.indexOf('=') > 0).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]) : []);
    const bearer = printable(s?.bearer) && !s.bearer.includes(' ') ? s.bearer : undefined;
    if (!saved.size && !bearer) return { ok: false, why: 'the session it was handed holds no cookie and no token' };
    // Handed over without its SameSite, so what another site's page would send with it is not known.
    sessions.set(name, { saved, held: new Set(saved.keys()), unknown: true, ...(bearer ? { bearer } : {}) });
    return { ok: true, token: Boolean(bearer) };
  }
  // Why no cookie of this account goes with what a page on another site sends, or null where one does.
  const heldBack = (name) => {
    const s = sessions.get(name);
    if (!s?.saved.size || [...s.saved.keys()].some((k) => !s.held.has(k))) return null;
    return s.unknown ? 'whether a browser adds its session cookie to what another site sends is not known' : 'every cookie the app gave is SameSite Lax or Strict, and a browser adds none of them to what another site sends here';
  };
  return { request, signIn, hold, heldBack, log, target, sent: () => sent, clock: () => clock };
}

// What a response says about a limit, before any timing (CONTRACT.md,
// Live). retryAfter: the Retry-After header as sent, or null. counters:
// each count the response reports, by policy name ('' when it has none),
// as { remaining, limit, reset } (whole numbers or null), read from
// - RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, or their
//   X-RateLimit- spellings (policy '');
// - the single RateLimit field, either "limit=10, remaining=9, reset=60"
//   (policy '') or structured items, '"name";r=9;t=60' (policy name), with
//   RateLimit-Policy giving the limit ("10;w=60", or '"name";q=10;w=60').
export function limitHeaders(headers = {}) {
  const whole = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? Number(v) : null);
  // Policy names come from the target's headers: kept in an object with
  // no prototype, and only names of letters, digits, '_', '-' and '.'.
  const counters = Object.create(null);
  const put = (name, k, v) => {
    if (v === null || !/^[\w.-]{0,64}$/.test(name)) return;
    if (!Object.hasOwn(counters, name)) counters[name] = { remaining: null, limit: null, reset: null };
    counters[name][k] = v;
  };
  const one = (name) => headers[name] ?? headers[`x-${name}`];
  if (whole(one('ratelimit-remaining')) !== null) {
    put('', 'remaining', whole(one('ratelimit-remaining')));
    put('', 'limit', whole(one('ratelimit-limit')));
    put('', 'reset', whole(one('ratelimit-reset')));
  }
  // An item: a name (quoted or bare) or none, then ;key=value parameters.
  const items = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((item) => {
    const parts = item.split(';').map((x) => x.trim());
    // A bare whole number first is a limit ("10;w=60"), not a name.
    const head = /^\d+$/.test(parts[0]) ? parts.shift() : null;
    const named = head === null && !parts[0].includes('=');
    const name = named ? parts.shift().replace(/^"(.*)"$/, '$1') : '';
    return { name, head, params: Object.fromEntries(parts.filter((x) => x.includes('=')).map((x) => { const i = x.indexOf('='); return [x.slice(0, i).trim().toLowerCase(), x.slice(i + 1).trim()]; })) };
  });
  const single = headers.ratelimit;
  if (single != null && single !== '') {
    if (/(?:^|[,;\s])remaining\s*=/i.test(single)) {
      const kv = Object.fromEntries(String(single).split(/[,;]/).map((x) => x.split('=').map((y) => y.trim().toLowerCase())).filter((x) => x.length === 2));
      put('', 'remaining', whole(kv.remaining));
      put('', 'limit', whole(kv.limit));
      put('', 'reset', whole(kv.reset));
    } else {
      for (const it of items(single)) { put(it.name, 'remaining', whole(it.params.r)); put(it.name, 'reset', whole(it.params.t)); }
    }
  }
  for (const it of items(headers['ratelimit-policy'])) {
    if (!Object.hasOwn(counters, it.name)) continue;
    if (counters[it.name].limit === null) put(it.name, 'limit', it.head !== null ? whole(it.head) : whole(it.params.q));
  }
  const retryAfter = headers['retry-after'];
  return { retryAfter: retryAfter == null || retryAfter === '' ? null : String(retryAfter), counters };
}

// The first count that fell from one answer to the next: { policy, from,
// to, limit, reset }, or null.
export function fallen(before, after) {
  for (const [policy, c] of Object.entries(after ?? {})) {
    const b = before && Object.hasOwn(before, policy) ? before[policy] : null;
    if (b && b.remaining !== null && c.remaining !== null && c.remaining < b.remaining) return { policy, from: b.remaining, to: c.remaining, limit: c.limit ?? b.limit, reset: c.reset ?? b.reset };
  }
  return null;
}

// The shared timing rule: a relative timing is judged only over at least
// five alternating repeats; all clearing is a finding, all failing is the
// other verdict, and a mix is "timing unreliable". For auth-rate-limit a
// repeat is one round: a first attempt, then a burst of 20, one request at
// a time, all with a name used in no other round, then one request to a
// control route. A time is slowed when it exceeds 1.5 times the time it is
// compared with plus 50 ms.
export const ROUNDS = 5;
export const BURST = 20;
export const SLOW = { factor: 1.5, plus: 50 };
// The most requests one sign-in route can cost: a control first, ROUNDS
// rounds of BURST + 1 attempts and a control each, and two spoof attempts.
export const ROUTE_MOST = 1 + ROUNDS * (BURST + 2) + 2;
export const slower = (t, than) => t > than * SLOW.factor + SLOW.plus;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
// Without a control: the median of the burst's last five against the
// round's own first attempt.
export function roundTiming(first, burst) {
  const m = burst.length ? median(burst.slice(-5)) : first;
  return { first, median: m, slowed: slower(m, first) };
}
// With a control: every time less a control time (never below 0), and
// each round's last-five median against the probe's very first attempt,
// measured the same way. raw: [{ first, burst }]; before: the control sent
// just before the first attempt; controls: the control sent after each
// round's burst. Returns { baseline, rounds }, or null when the control
// slowed against its own first time (a delay covers it, or the machine
// changed), so it cannot be used.
export function controlledTiming(raw, controls, before) {
  if (controls.length !== raw.length || controls.some((c) => slower(c, before))) return null;
  const net = (t, i) => Math.max(0, t - controls[i]);
  const baseline = Math.max(0, raw[0].first - before);
  return {
    baseline,
    rounds: raw.map((x, i) => {
      const m = median(x.burst.slice(-5));
      const n = median(x.burst.slice(-5).map((t) => net(t, i)));
      return { first: x.first, median: m, control: controls[i], net: n, slowed: slower(n, baseline) };
    }),
  };
}
// 'none' when every round cleared, 'delay' when every round slowed,
// 'mixed' otherwise, and null with fewer than ROUNDS rounds (not judged).
export function delayVerdict(rounds) {
  if (rounds.length < ROUNDS) return null;
  const slowed = rounds.filter((r) => r.slowed).length;
  return slowed === 0 ? 'none' : slowed === rounds.length ? 'delay' : 'mixed';
}

// An HTTP listener on 127.0.0.1 that records which paths were requested:
// the target of SSRF probes. /r/<id> redirects to /t/<id>, to tell whether
// the app follows redirects.
export async function canary() {
  const hits = [];
  const server = http.createServer((req, res) => {
    // What the app requests is only compared, never parsed; at most 1000.
    if (hits.length < 1000) hits.push(req.url);
    const m = req.url.match(/^\/r\/([\w-]+)/);
    if (m) { res.writeHead(302, { location: `/t/${m[1]}` }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    res.end('kerckhoffs canary\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: (path) => `http://127.0.0.1:${port}${path}`,
    hit: (path) => hits.some((h) => h === path || h.startsWith(`${path}?`)),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
