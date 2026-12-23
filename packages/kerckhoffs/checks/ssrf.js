// ssrf (INJ-06): the server fetches a URL the request chose, without
// checking where it goes. Anyone can make it fetch the cloud metadata
// address, an internal admin port, or a host behind the firewall.
//
// Read per route handler: an outbound request (fetch, axios and its
// methods, got, needle, superagent, undici's request, http(s).get and
// .request) whose destination comes from the request: req.body, req.query
// or req.params, a name bound from them, or new URL(...) of one. A
// template whose host is written before its first hole
// (`https://api.example/x?q=${q}`) has a fixed destination and is not one.
// Accepted when the handler both turns redirects off (redirect: 'manual'
// or 'error', maxRedirects: 0, followRedirects: false) and checks the
// destination: a host allow-list (the URL's hostname, host or origin
// compared or looked up in a list) or the resolved address (a DNS lookup,
// or a private-address check such as isPrivate or ipaddr). Without
// either, an error that says which is missing.
//
// Not read: a check in a helper the handler calls, and an agent or
// library that filters addresses for every request (request-filtering-
// agent, ssrf-req-filter) set up elsewhere: name it in the handler, or
// the route is reported.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn } from '../lib/routes.js';
import { closing, parts, isName, isPunct, flat } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, operations, place, find } from '../lib/app/judge.js';
import { alts, chain, settled, isStr } from '../lib/app/values.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'ssrf';
const SOURCES = ['body', 'query', 'params'];
const HOST_PARTS = /^(?:hostname|host|origin)$/;
const ADDRESS = /^(?:lookup|resolve|resolve4|resolve6|isPrivate|isPrivateIp|isPrivateIP|isLoopback|isInternal|ipaddr|requestFilteringAgent|ssrfFilter|ssrfAgent|ssrfReqFilter)$/;
const AGENT = /^(?:requestFilteringAgent|ssrfFilter|ssrfAgent|ssrfReqFilter|useAgent)$/;

// Whether tokens a..b mention the request's input or a tainted name.
function tainted(tokens, a, b, req, names) {
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (t.type !== 'name' || isPunct(tokens[k - 1], '.') || isPunct(tokens[k - 1], '?.')) continue;
    if (t.value === req && isPunct(tokens[k + 1], '.') && SOURCES.includes(tokens[k + 2]?.value)) return true;
    if (names.has(t.value) && !isPunct(tokens[k + 1], ':')) return true;
  }
  return false;
}

// Names bound from the request's input, in order: const x = ..., const
// { a, b } = ..., let and var too.
function taintedNames(tokens, from, to, req) {
  const names = new Set();
  for (let i = from; i <= to; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var'])) continue;
    let eq = i + 1;
    const bound = [];
    if (tokens[eq]?.type === 'name') { bound.push(tokens[eq].value); eq++; } else if (isPunct(tokens[eq], '{') || isPunct(tokens[eq], '[')) {
      const close = closing(tokens, eq);
      if (close < 0) continue;
      for (let q = eq + 1; q < close; q++) if (tokens[q].type === 'name' && !isPunct(tokens[q + 1], ':') && !isPunct(tokens[q - 1], '=')) bound.push(tokens[q].value);
      eq = close + 1;
    }
    if (!isPunct(tokens[eq], '=')) continue;
    let end = eq + 1;
    let depth = 0;
    for (; end <= to; end++) {
      const t = tokens[end];
      if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
      else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { if (depth === 0) break; depth--; } else if (depth === 0 && (isPunct(t, ';') || isPunct(t, ','))) break;
    }
    if (tainted(tokens, eq + 1, end - 1, req, names)) for (const b of bound) names.add(b);
  }
  return names;
}

// Outbound request calls in from..to: [{ at, arg: [a, b], options: [a, b] | null, name }].
function outbound(tokens, from, to) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const prev = isPunct(tokens[i - 1], '.') ? tokens[i - 2]?.value : null;
    let name = null;
    if (!prev && ['fetch', 'got', 'needle', 'axios', 'request', 'ky'].includes(t.value)) name = t.value;
    else if (prev && ['axios', 'got', 'superagent', 'needle', 'undici', 'ky'].includes(prev) && /^(?:get|post|put|patch|delete|head|request|stream)$/.test(t.value)) name = `${prev}.${t.value}`;
    else if (prev && ['http', 'https'].includes(prev) && ['get', 'request'].includes(t.value)) name = `${prev}.${t.value}`;
    if (!name) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = parts(tokens, i + 1, close);
    if (!args.length) continue;
    // axios({ url }) and request({ url }): the destination is the url key.
    let arg = args[0];
    if (isPunct(tokens[arg[0]], '{')) {
      const inner = parts(tokens, arg[0], closing(tokens, arg[0])).find(([a]) => isName(tokens[a], ['url', 'uri', 'baseURL', 'host', 'hostname']));
      if (!inner) continue;
      arg = isPunct(tokens[inner[0] + 1], ':') ? [inner[0] + 2, inner[1]] : inner;
    }
    out.push({ at: i, arg, options: args.find(([a]) => isPunct(tokens[a], '{')) ?? null, name });
  }
  return out;
}

// Whether a destination argument's host is fixed: a string, or a template
// whose host is written out before any hole. Either must be the whole
// argument: `https://` + host leaves the host to whatever follows the +.
function fixedHost(tokens, [a, b]) {
  if (a !== b) return false;
  const t = tokens[a];
  if (t.type === 'str') return true;
  if (t.type === 'tpl') {
    const before = t.value.split('${}')[0];
    return /^[a-z][a-z0-9+.-]*:\/\/[^/${}]+\//i.test(before) || (!t.holes.length);
  }
  return false;
}

const CLIENTS = /^(?:axios|got|ky|ky-universal|needle|superagent|undici|node-fetch|cross-fetch|ofetch|node:https?|https?|bun|phin|request|make-fetch-happen|wretch|@hono\/node-server\/.*)$/;
const VERBS = /^(?:fetch|get|post|put|patch|delete|head|request|stream|default|ofetch|\$fetch|raw|proxy|navigate|goto)$/;
// An outbound request: { name, to, options }, or null.
function requestOf(v) {
  if (v.k !== 'x' || !v.args?.length) return null;
  const links = chain(v);
  const top = links[0].v;
  const spec = top.ext?.spec;
  const plain = !v.recv && v.name === 'fetch' && !spec;
  const lib = spec && CLIENTS.test(spec) && (links.length === 1 || VERBS.test(v.name ?? ''));
  const page = v.name === 'goto' && links.length > 1;
  const proxy = v.name === 'proxy' && spec === 'hono/proxy';
  if (!plain && !lib && !page && !proxy) return null;
  let to = settled(v.args[0]);
  let options = v.args.slice(1).map(settled).find((a) => a.k === 'obj') ?? null;
  if (to.k === 'x' && to.name === 'Request' && to.made && to.args?.length) { options ??= to.args[1] ?? null; to = settled(to.args[0]); }
  if (to.k === 'obj' && !to.cred) { options = to; to = ['url', 'uri', 'baseURL', 'host', 'hostname'].map((k) => to.props.get(k)).find(Boolean); }
  return to ? { name: [...links.slice(-2)].map((l) => l.name).filter(Boolean).join('.'), to, options } : null;
}

const SENT = new Set(['body', 'query', 'param', 'header', 'cookie']);
// The part of a destination the request chose the host with: { v }, or
// { why } when that could not be told, or null.
function destination(to) {
  for (const { v } of alts(settled(to))) {
    let at = v;
    // Only the first piece of a text can hold the host, unless it ends
    // before the host does.
    if (at.k === 'tpl') {
      const head = typeof at.parts[0] === 'string' ? at.parts[0] : '';
      if (/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]+[/?#]/i.test(head) || (head && !/^[a-z][a-z0-9+.-]*:/i.test(head))) continue;
      at = at.parts.find((p) => typeof p !== 'string');
      // https://api.example + the rest: what follows can still change the host.
      if (!at) continue;
    }
    if (at.url && at.args?.length === 2) at = alts(at.args[0]).some(({ v: a }) => a.k === 'tpl' && typeof a.parts[0] === 'string' && /^\/[^/\\]/.test(a.parts[0]) || isStr(a)) ? at.args[1] : at.args[0];
    else if (at.url && at.args?.length === 1) { const inner = destination(at.args[0]); if (inner) return inner; continue; }
    const got = find(at, (w) => w.k === 'x' && SENT.has(w.src?.in) && !w.verified && w.schema?.type !== 'choice' && w.schema?.type !== 'number', (w) => w.k === 'x' && w.call && !w.pure);
    if (got) return { v: got };
    const lost = find(at, (w) => w.missing);
    if (lost && find(lost, (w) => SENT.has(w.src?.in))) return { why: `the address ${lost.name ?? 'a function'}() makes could not be followed` };
  }
  return null;
}

const PRIVATE = /169\\?\.254|192\\?\.168|127\\?\.0|\blocalhost\b|metadata/;
// Whether the host was held to a list, or its address looked at, on the way
// to the request.
function checkedHost(v, facts, trace) {
  const about = (q) => !!find(q, (w) => w === v || (w.src && v.src && w.src.in === v.src.in && w.src.path.join('.') === v.src.path.join('.')));
  const host = (q) => !!find(q, (w) => HOST_PARTS.test(w.name ?? '')) && about(q);
  const text = (q) => (q?.k === 're' ? q.v : isStr(q) ? q.v : '');
  let refused = 0;
  for (const f of facts) {
    if (f.eq && f.eq.some(host)) { if (f.t && !f.eq.every(about)) return true; if (f.eq.some((q) => PRIVATE.test(text(q)))) refused++; }
    if (!f.v || !about(f.v)) continue;
    const called = f.v;
    if (find(called, (w) => ADDRESS.test(w.name ?? ''))) return true;
    if (f.t && ['includes', 'has', 'some', 'endsWith'].includes(called.name) && find(called, (w) => HOST_PARTS.test(w.name ?? ''))) return true;
    // The whole address, or its start, held to a fixed one.
    if (f.t && called.name === 'startsWith' && isStr(called.args?.[0]) && /^https?:\/\/[^/]+\//.test(called.args[0].v)) return true;
    if (f.t && called.name === 'includes' && called.args?.some((a) => a === v)) return true;
    if (f.t && called.re && (/^\^https\??:\\?\/\\?\/(?:[\w-]|\\\.|\(\?:|\(|\|)+.*?(?:\\?\/|\$)/.test(called.re.v) || (host(called) && /\$$/.test(called.re.v)))) return true;
    if (!f.t && PRIVATE.test(`${text(called.re)} ${(called.args ?? []).map(text).join(' ')}`)) refused++;
  }
  return refused >= 2 || trace.events.some((e) => e.type === 'call' && ADDRESS.test(e.v.name ?? '') && (e.v.args ?? []).some(about));
}

function redirectsOff(options) {
  if (options?.k !== 'obj') return false;
  const get = (k) => options.props.get(k);
  return (isStr(get('redirect')) && /^(?:manual|error)$/.test(get('redirect').v)) || ['maxRedirects', 'follow', 'maxRedirections'].some((k) => get(k)?.v === 0) || ['followRedirects', 'followRedirect'].some((k) => get(k)?.v === false)
    || ['agent', 'dispatcher'].some((k) => get(k) && find(get(k), (w) => AGENT.test(w.name ?? '')));
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const report = (r, name, at, missing, locations) => {
  findings.push(finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
    message: `${r.method} ${r.path} fetches a URL the request chose (${name}, ${at.file}:${at.line}) with ${missing.join(' and ')}. Anyone can make the server request http://169.254.169.254/ (the cloud metadata service), localhost ports, or hosts on the private network, and read the answer. Allow https: only, check the host against an allow-list, resolve it and refuse private, loopback and link-local addresses, and turn redirects off.`,
    floor: 'security',
    detection: ['static'],
    rules: ['INJ-06'],
    where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-918'],
      asvs: ['v5.0.0-1.3.6', 'v5.0.0-15.3.2'],
      top10: ['A01:2025'],
      fix: { kind: 'guided', locations, note: "Parse the URL (new URL), refuse anything but https:, check the hostname against an allow-list, resolve it (dns.promises.lookup) and refuse private, loopback, link-local and metadata addresses, and fetch with redirect: 'manual' (axios: maxRedirects: 0). Fetching by the resolved address, or an agent that filters addresses (request-filtering-agent), closes the gap between the check and the request." },
    }, r.file),
  }));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler?.req) continue;
      const { from, to, req } = r.handler;
      const names = taintedNames(tokens, from, to, req);
      const calls = outbound(tokens, from, to).filter((c) => !fixedHost(tokens, c.arg) && tainted(tokens, c.arg[0], c.arg[1], req, names));
      if (!calls.length) continue;
      judged++;
      const body = flat(tokens, from, to);
      const hostCheck = body.some((t, k) => t.type === 'name' && HOST_PARTS.test(t.value) && isPunct(body[k - 1], '.')
        && ((body[k + 1]?.type === 'punct' && ['===', '!==', '==', '!='].includes(body[k + 1].value)) || (isPunct(body[k - 3], '(') && isName(body[k - 4], ['has', 'includes', 'endsWith', 'startsWith', 'test']))));
      const addressCheck = body.some((t, k) => t.type === 'name' && ADDRESS.test(t.value) && isPunct(body[k + 1], '('));
      const opts = (c) => (c.options ? flat(tokens, c.options[0], c.options[1]) : []);
      const redirectsOff = calls.every((c) => {
        const o = opts(c);
        return o.some((t, k) => (isName(t, 'redirect') && isPunct(o[k + 1], ':') && o[k + 2]?.type === 'str' && /^(?:manual|error)$/.test(o[k + 2].value))
          || (isName(t, ['maxRedirects', 'follow']) && isPunct(o[k + 1], ':') && o[k + 2]?.value === '0')
          || (isName(t, ['followRedirects', 'followRedirect']) && isPunct(o[k + 1], ':') && isName(o[k + 2], 'false'))
          || (isName(t, ['agent', 'dispatcher']) && o.slice(k + 2, k + 6).some((x) => x.type === 'name' && AGENT.test(x.value))));
      });
      if (redirectsOff && (hostCheck || addressCheck)) continue;
      const missing = [!hostCheck && !addressCheck ? 'no check of the host or the address it resolves to' : null, !redirectsOff ? 'redirects followed' : null].filter(Boolean);
      const c = calls[0];
      const locations = [{ file, line: tokens[c.at].line, column: tokens[c.at].column }];
      report({ method: r.method, path: r.path, file }, c.name, { file, line: tokens[c.at].line }, missing, locations);
    }
  });
  const meta = { rule: 'INJ-06', strength: 'MUST', cwe: ['CWE-918'], asvs: ['v5.0.0-1.3.6', 'v5.0.0-15.3.2'], top10: ['A01:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether they fetch a URL the request names', (r, unknown) => {
    for (const { e } of operations(r.trace)) {
      const o = requestOf(e.v);
      if (!o) continue;
      const chosen = destination(o.to);
      if (chosen?.why) unknown(chosen.why);
      if (!chosen?.v) continue;
      judged++;
      const missing = [checkedHost(chosen.v, e.facts, r.trace) ? null : 'no check of the host or the address it resolves to', redirectsOff(o.options) ? null : 'redirects followed'].filter(Boolean);
      if (missing.length) { report(r, o.name, e, missing, [place(e)]); return true; }
    }
    return false;
  }));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes fetch a URL the request names'));
  return { findings, run: { judged, notes }, incomplete: gaps };
}
