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
import { dataOp, filters, judgeApps, opens, found, opaque, place, find } from '../lib/app/judge.js';
import { routedByHost } from '../lib/app/hosts.js';
import { alts, any, chain, keepEither, reaches, settled, shape, isStr, unfold } from '../lib/app/values.js';
import { specOf } from '../lib/app/known.js';
import { apps } from '../lib/app/index.js';
import { oneServer } from '../lib/app/left.js';
import { kept, quiet, restsOn } from '../lib/app/quiet.js';
import { writtenAs } from '../lib/app/schema.js';
import { checked } from '../lib/extension.js';
import { weigh } from '../lib/app/weigh.js';

export const CHECK = 'ssrf';
const SOURCES = ['body', 'query', 'params'];
const HOST_PARTS = /^(?:hostname|host|origin)$/;
const ADDRESS = /^(?:lookup|resolve|resolve4|resolve6|isPrivate|isPrivateIp|isPrivateIP|isLoopback|isInternal|ipaddr|requestFilteringAgent|useAgent|ssrfFilter|ssrfAgent|ssrfReqFilter)$/;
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

const CLIENTS = /^(?:axios|got|ky|ky-universal|needle|superagent|undici|node-fetch|cross-fetch|ofetch|node:https?|https?|bun|phin|request|make-fetch-happen|wretch|fetch-retry|probe-image-size|@better-fetch\/fetch|@hono\/node-server\/.*|@fastify\/reply-from)$/;
const VERBS = /^(?:from|betterFetch|fetch|get|post|put|patch|delete|head|request|stream|default|ofetch|\$fetch|raw|proxy|postForm|putForm|patchForm|navigate|goto)$/;
// Packages that fetch an address they are given, under a name of their own.
const READERS = [
  { spec: /^rss-parser$/, name: /^parseURL$/ }, { spec: /^(?:jsdom|cheerio)$/, name: /^fromURL$/ }, { spec: /^(?:open-graph-scraper|link-preview-js|unfurl\.js|url-metadata|metascraper|node-html-parser|download|image-to-base64|page-metadata-parser)$/, name: /./ },
  { spec: /^node-ical$/, name: /^fromURL$/ }, { spec: /^web-push$/, name: /^sendNotification$/ },
  { spec: /^@extractus\//, name: /^extract/ }, { spec: /^@mendable\/firecrawl/, name: /^never$/ },
];
// A client that is made with the address it will ask.
const MADE = [
  { spec: /^graphql-request$/, name: /^GraphQLClient$/ }, { spec: /^undici$/, name: /^(?:Client|Pool)$/ }, { spec: /^hono\/client$/, name: /^hc$/ }, { spec: /^ws$/, name: /^(?:WebSocket|default)$/ },
  { spec: /^@modelcontextprotocol\/(?:sdk\/client|client)/, name: /Transport$/ }, { spec: /^@ai-sdk\//, name: /^create/, key: /^baseURL$/ },
  { spec: /^(?:openai|@anthropic-ai\/sdk|groq-sdk|@aws-sdk\/.*|ollama|@supabase\/supabase-js|@trpc\/client)$/, name: /./, key: /^(?:baseURL|baseUrl|endpoint|host)$/ },
];
function madeFor(v) {
  const [a] = v.args;
  if (v.made && /^(?:WebSocket|EventSource)$/.test(v.name ?? '') && !v.ext || v.made && /^(?:ws|eventsource)$/.test(v.ext?.spec ?? '')) return settled(a);
  const spec = v.ext?.spec;
  const m = spec && (v.made || spec === 'hono/client' || spec === 'graphql-request' || /^@ai-sdk\//.test(spec)) && MADE.find((q) => q.spec.test(spec) && q.name.test(v.name ?? ''));
  if (!m) return null;
  if (!m.key) return settled(a);
  const o = settled(a);
  const at = o.k === 'obj' ? [...o.props].find(([k]) => m.key.test(k))?.[1] : null;
  return at ? settled(at) : null;
}
// What was asked of path ?? '/' was asked of path.
const given = (q, about) => { const v = settled(q); return v.k === 'any' ? v.alts.every((a) => a.v.k === 'c' || given(a.v, about)) && v.alts.some((a) => a.v.k !== 'c') : about(v); };
const relative = (v) => { const t = shape(v); return typeof t === 'string' && !/^[a-z][a-z0-9+.-]*:|^\/\/|^\0|^\$\{\}/i.test(t); };
// An attachment nodemailer goes and fetches: { path: url }.
function attached(v) {
  const all = settled(settled(v.args[0]).props?.get('attachments') ?? { k: 'c' });
  const each = (all.items ?? []).map(settled).filter((o) => o.k === 'obj').map((o) => o.props.get('path') ?? o.props.get('href')).filter(Boolean);
  return each.find((p) => isSent(p) && !relative(settled(p))) ?? null;
}
// An outbound request: { name, to, options }, options being every object it
// or the client it is made with was given; or null.
function requestOf(v) {
  if (v.k !== 'x' || !v.args?.length) return null;
  const at = madeFor(v);
  if (at) {
    // One built on fetch follows a redirect unless it was told not to, or
    // was given a fetch of the project's own.
    const options = v.args.map(settled).filter((a) => a.k === 'obj').flatMap((o) => [o, ...['fetchOptions', 'init'].map((k) => o.props.get(k)).filter(Boolean).map(settled).filter((q) => q.k === 'obj')]);
    return { name: v.name, to: at, options, stays: /^(?:undici|ws|eventsource)$/.test(v.ext?.spec ?? '') || !v.ext || options.some((o) => o.props.has('fetch')) };
  }
  if (v.made) return null;
  const links = chain(v);
  const top = links[0].v;
  const spec = top.ext?.spec;
  const plain = v.name === 'fetch' && !spec && (!v.recv || v.recv.glob && /^(?:globalThis|window|self|global)$/.test(v.recv.name ?? ''));
  const lib = spec && CLIENTS.test(spec) && (links.length === 1 || VERBS.test(v.name ?? ''));
  const page = v.name === 'goto' && links.length > 1;
  const proxy = v.name === 'proxy' && spec === 'hono/proxy';
  const reader = spec && READERS.some((r) => r.spec.test(spec) && r.name.test(v.name ?? ''));
  const mail = v.name === 'sendMail' && spec === 'nodemailer' ? attached(v) : null;
  if (mail) return { name: 'sendMail', to: mail, options: [] };
  if (!plain && !lib && !page && !proxy && !reader || spec === 'fetch-retry' && v.args[0].glob && v.args[0].name === 'fetch') return null;
  // needle('get', url)
  let to = settled(v.args[/^(?:needle|superagent)$/.test(spec ?? '') && links.length === 1 && isStr(v.args[0]) && VERBS.test(v.args[0].v.toLowerCase()) && v.args[1] ? 1 : 0]);
  const options = links.flatMap((l) => l.args ?? []).map(settled).filter((a) => a.k === 'obj');
  if (to.k === 'x' && to.name === 'Request' && to.made && to.args?.length) { if (to.args[1]) options.push(settled(to.args[1])); to = settled(to.args[0]); }
  // axios joins its baseURL to a path, ky its prefixUrl to anything.
  const base = options.flatMap((o) => ['baseURL', 'baseUrl', 'prefixUrl', 'prefix'].map((k) => o.props.get(k))).find(Boolean);
  if (to.k === 'obj' && !to.cred && base && (!to.props.has('url') || relative(settled(to.props.get('url')))) || base && to.k !== 'obj' && (relative(to) || /^ky/.test(spec ?? ''))) to = settled(base);
  // axios.request({ timeout, ...body.request }): the address is in there.
  if (to.k === 'obj' && !to.cred) { const put = to.spread.find((s) => ['body', 'query'].includes(s.src?.in) && !s.computed && !(s.schema?.type === 'object' && s.schema.extra !== 'loose' && !s.schema.fields.has('url'))); to = ['url', 'uri', 'baseURL', 'host', 'hostname'].map((k) => to.props.get(k)).find(Boolean) ?? put; }
  return to ? { name: [...links.slice(-2)].map((l) => l.name).filter(Boolean).join('.'), to, options, stays: spec === 'undici' && !options.some((o) => !!o.props.get('maxRedirections') && o.props.get('maxRedirections').v !== 0) && /^(?:request|stream|pipeline)$/.test(v.name ?? '') || /^(?:node:)?https?$/.test(spec ?? '') || links.some((l) => l.name === 'redirects' && l.args?.[0]?.v === 0) } : null;
}

const SENT = new Set(['body', 'query', 'param', 'header', 'cookie']);
const sent = (w) => w.k === 'x' && !w.verified && (SENT.has(w.src?.in) || w.src?.in === 'url' && w.src.path[0] === 'pathname') && w.schema?.type !== 'choice' && w.schema?.type !== 'number';
const isSent = reaches(sent);
const chosenBy = sent;
// One of a list, or a number: nothing behind it is asked where it came from.
// iss.replace('accounts', 'oauth2') is still the address that was sent.
const NAMES_LEAD = /^(?:lookup|resolve(?:4|6|Any)?)$/;
const REWRITES = /^(?:replace|replaceAll|trim|trimStart|trimEnd|toLowerCase|toUpperCase|normalize|concat|slice|substring|at|split|join)$/;
// So is what a name that was sent was looked up as.
const settledOn = (w) => opaque(w) && !(REWRITES.test(w.name ?? '') && !!w.recv && !specOf(w)) && !(NAMES_LEAD.test(w.name ?? '') && /^(?:node:)?dns(?:\/promises)?$/.test(specOf(w) ?? '')) || !!w.src && ['choice', 'number'].includes(w.schema?.type);
const forwards = (w) => w.k === 'x' && w.name === 'get' && isStr(w.args?.[0]) && w.args[0].v.toLowerCase() === 'location';
// The pieces of a text that can say which host it names: up to the first
// slash after ://, or the whole of one that starts with a hole.
// A path that begins with a slash, however long the text before it: the
// request's own, or one of its own with its first part replaced.
const slashed = (v) => { const p = settled(v); return isStr(p) ? /^\//.test(p.v) : p.k === 'tpl' ? typeof p.parts[0] === 'string' && /^\//.test(p.parts[0]) : p.k === 'any' ? p.alts.every((a) => slashed(a.v)) : p.k === 'x' && (!!p.path || p.src?.in === 'url' && p.src.path[0] === 'pathname' || p.name === 'pathname' && !!p.recv?.url || /^replace(?:All)?$/.test(p.name ?? '') && !!p.recv && slashed(p.recv) && isStr(p.args?.[1]) && /^\//.test(p.args[1].v)); };
// /chain, cut off the path of a route on /chain/*: what is left starts with a
// slash or is nothing. /chain/ would take the slash with it, and a length says
// where a path is cut only where the route writes every letter up to there and
// the path is the one that was routed: /%63hain/x is /chain/x to the router.
const cutTo = (v, from) => {
  const p = settled(v);
  if (p.k === 'any') return p.alts.every((a) => cutTo(a.v, from));
  const whole = p.recv && settled(p.recv);
  if (p.k !== 'x' || !whole || !(whole.path || whole.src?.in === 'url' && whole.src.path[0] === 'pathname' || whole.name === 'pathname' && whole.recv?.url)) return false;
  const [cut, to] = (p.args ?? []).map(settled);
  const said = isStr(cut) ? cut.v : cut?.k === 're' ? cut.v.match(/^\^((?:\\\/|[\w-])+)$/)?.[1].replace(/\\/g, '') : null;
  const begins = (text) => /^\/.*[^/]$/.test(text) && from.startsWith(`${text}/`);
  if (p.name === 'replace') return !!said && isStr(to) && to.v === '' && begins(said);
  return /^(?:slice|substring)$/.test(p.name ?? '') && !!whole.path && !whole.asSent && cut?.k === 'c' && typeof cut.v === 'number' && !to && !/[:*{]/.test(from.slice(0, cut.v)) && begins(from.slice(0, cut.v));
};
function hostParts(parts, joined = false, from = '-') {
  const out = [];
  let seen = '';
  for (const p of parts) {
    if (p === '') continue;
    // `${base}/${id}`, base being '' where it is not set: then it is no address.
    if (typeof p !== 'string') { if (/^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#\\\0]+|\0)$/i.test(seen) && (slashed(p) || cutTo(p, from)) || seen === '\0/' && !find(out[0], sent, settledOn)) break; out.push(p); seen += '\0'; continue; }
    seen += p;
    if (/^(?:[a-z\0][a-z0-9+.\0-]*:)?\/\/[^/?#\\]+[/?#\\]/i.test(seen) || (!/^\0/.test(seen) && !/^[a-z][a-z0-9+.-]*:/i.test(seen)) && !(joined && /^\/\0?$/.test(seen)) || /^\0(?:\/(?!\/).|[?#])/.test(seen)) break;
  }
  return out;
}
// The part of a destination the request chose the host with: { v, slug }, or
// { why } when that could not be told, or null.
const before = (at, part) => at.parts[at.parts.indexOf(part) - 1];
const HOST_FIELD = /^(?:host|hostname|href)$/;
const destination = (to, set, from) => destinations(to, set, from)[0] ?? null;
// Each thing an address may be that the request had a say in.
function destinations(to, set = [], from = '-') {
  return alts(settled(to)).flatMap((a) => { const got = leads(a.v, set, from); return got ? [{ ...got, facts: a.facts }] : []; });
}
function leads(to, set, from) {
  for (let { v: at } of alts(settled(to))) {
    // url.host = host
    for (const e of set) { const got = e.on === at && find(e.v, sent, opaque); if (got) { const v = settled(e.v); return { v: got, slug: v.k === 'tpl' && ((p) => p[0] === got && p.length === 2 && /^\.[\w-]+(?:\.[\w-]+)+$/.test(p[1]))(v.parts.filter((p) => p !== '')) }; } }
    while (at.k === 'x' && at.recv?.url && /^(?:href|toString|origin|host|hostname)$/.test(at.name ?? '')) at = at.recv;
    // https://${shop}.example.com/: a name with no dot or slash in it stays
    // under the domain that follows.
    const slug = at.k === 'tpl' && typeof at.parts[0] === 'string' && /^https?:\/\/$/.test(at.parts[0]) && typeof at.parts[2] === 'string' && /^\.[\w-]+(?:\.[\w-]+)+(?:[/:]|$)/.test(at.parts[2]);
    // new URL('//' + anything, base) leaves the base: a path with only a
    // slash of the app's own before what was sent.
    const joined = !!at.url && at.args?.length === 2;
    if (joined && at.args[0].src?.in === 'url' && at.args[0].src.path[0] === 'pathname' && /^\/?(?:[:*{]|$)/.test(from)) return { v: at.args[0], slug: false };
    if (joined) { const free = alts(at.args[0]).filter(({ v: a }) => !(a.k === 'tpl' && typeof a.parts[0] === 'string' && /^\/[^/\\]/.test(a.parts[0]) || isStr(a))); at = !free.length ? at.args[1] : free.length === 1 ? free[0].v : any(free); }
    else if (at.url && at.args?.length === 1) { const inner = destination(at.args[0]); if (inner) return inner; continue; }
    for (const part of at.k === 'tpl' ? hostParts(at.parts, joined, from) : [at]) {
      const got = find(part, sent, settledOn);
      if (got && !(got.src.in === 'url' && at.k !== 'tpl')) return { v: got, slug, url: part === at && got === at, whole: at.k === 'tpl' && typeof before(at, part) === 'string' && /:\/\/$/.test(before(at, part)), after: at.k === 'tpl' && typeof before(at, part) === 'string' && /^[a-z][a-z0-9+.-]*:\/\/[^/]+$/i.test(before(at, part)), path: part.name === 'pathname' && at.k === 'tpl' && at.parts[0] !== part };
      const next = find(part, forwards);
      if (next && find(next, (w) => w.name === 'fetch' && !!w.args?.length && !!destination(w.args[0]))) return { v: next };
      const lost = find(part, (w) => w.missing);
      if (lost && find(lost, (w) => SENT.has(w.src?.in))) return { why: `the address ${lost.name ?? 'a function'}() makes could not be followed` };
      // fetch(hook.url): whoever saved the row chose it.
      const row = find(part, (w) => w.call && dataOp(w), settledOn);
      if (row) return { why: `the host is read from ${dataOp(row).table || 'a table'}, and who may write it there could not be told` };
    }
  }
  return null;
}

const PRIVATE = /169\\?\.254|192\\?\.168|127\\?\.0|\blocalhost\b|metadata/;
const PARTLY = /^(?:family|includes|startsWith|endsWith|indexOf|search|length|typeof|test|match)$/;
// Parts of an address that say nothing of where it leads.
const ELSEWHERE = /^(?:protocol|port|pathname|search|searchParams|hash|username|password|length)$/;
const classless = (re) => re.replace(/\[(?:\\.|[^\]\\])*\]/g, (m) => (/^\[\^/.test(m) ? '.' : 'x'));
// A pattern that holds a host to written ones: nothing in the host stands
// for any character, and the host ends where it says.
// Put into an address as it was sent, a text can end the host early: nothing
// in the pattern may stand for a slash, an @ or the like.
const PLAIN_HOST = /^\^(?:\[(?:[A-Za-z0-9_-]|\\[wd])+\]|\((?:\?:)?|\)|[A-Za-z0-9_-]|\\[wd.-]|[*+?]|\{[\d,]+\})+\$$/;
const namesPlainly = (re) => PLAIN_HOST.test(re) && namesHosts(re, true);
// ^https://cdn\.example\.com/|x: anything at all, one of the two ways.
const splits = (re) => { let s = classless(re).replace(/\\./g, 'x'); for (let was = null; was !== s;) { was = s; s = s.replace(/\([^()]*\)/g, 'x'); } return s.includes('|'); };
function namesHosts(re, onHost) {
  if (splits(re)) return false;
  const m = classless(re).match(onHost ? /^\^(.*)\$$/ : /^\^https?\??:(?:\\?\/){2}(.*)$/);
  if (!m) return false;
  const host = onHost ? m[1] : m[1].match(/^(.*?)(?:\\?\/|\(\?:\\?\/\|\$\)|\$$)/)?.[1];
  return !!host && !/(?<!\\)\.|\\[SDWPsn]/.test(host) && /\\\.\w+\)*$/.test(host);
}
const hostly = (w) => HOST_PARTS.test(w.name ?? '');
// new URLPattern({ hostname: '*.cdn.example.com' })
function namesPattern(p) {
  const host = p.k === 'obj' ? p.props.get('hostname') : isStr(p) ? { k: 'c', v: p.v.match(/^https?:\/\/([^/:?#]+)(?=[/:?#]|$)/)?.[1] } : null;
  return !!host && isStr(host) && /^(?:\*\.)?(?:[\w-]+\.)+[\w-]+$/.test(host.v);
}
// src.split('.').pop(), url.split('://')[0]: how it ends or starts, whatever
// host it names.
const pieceOf = (w) => {
  const cut = w.recv?.name === 'split' && w.recv.args?.[0];
  if (!cut || !(/^(?:pop|shift|at)$/.test(w.name ?? '') || /^\d+$/.test(w.name ?? ''))) return false;
  const by = isStr(cut) ? cut.v : null;
  return by === '.' || by === '://' || w.name === 'pop' || by === '/' && w.name !== '2' || by === ':' && !find(w, hostly);
};
const namesHost = reaches(hostly, opens);
// A field the request calls host is not the host of a URL.
const partHost = reaches((w) => hostly(w) && !w.src, opens);
const sendsIt = reaches(sent, opens);
const cutOff = reaches(pieceOf, opens);
const namesElse = reaches((w) => ELSEWHERE.test(w.name ?? ''), opens);
// allowed_hosts asked for the host, and a row was there.
const hostRow = (v) => { const op = v?.k === 'x' && !!v.call && dataOp(v); return (!!op && !op.write || v?.name === 'get' && !!v.recv?.recv?.env) && [...(op ? filters(op) : []), ...(v.name === 'get' ? v.args ?? [] : [])].map(settled).filter(namesHost); };
const asksRow = reaches((v) => (hostRow(v) || []).length > 0, opens);
const ofTheirs = (v, near) => (hostRow(v) || []).some(near);
// Whether a fact holds the host of what about() names to one the app wrote.
function holdsHost(f, about, edge = true) {
  if (f.is === 'host') return f.ways.every((w) => holdsHost(w.fact, about, edge));
  const onHost = namesHost;
  const holds = about === sent ? sendsIt : (q) => !!find(q, about);
  const near = (q) => !!q && isSent(q) && !cutOff(q) && (partHost(q) || !namesElse(q)) && holds(q);
  const row = f.eq ? !f.t && f.eq.some((q) => q.k === 'c' && (q.v === null || q.v === undefined)) && f.eq.find((q) => q.k !== 'c') : f.t && f.v;
  if (row && asksRow(row) && find(row, (w) => ofTheirs(w, near))) return true;
  const place = found(f);
  if (place?.recv) return !isSent(place.recv) && (place.args ?? []).some(near);
  if (f.eq) return f.t && [f.eq, [f.eq[1], f.eq[0]]].some(([p, q]) => near(p) && !PARTLY.test(p.name ?? '') && !isSent(q) && (edge || !find(q, (w) => ['url', 'host'].includes(w.src?.in))) && !(q.k === 'c' && !q.v) && (onHost(p) || p.k === 'x' && (!!p.src || !!p.url)));
  const { v } = f;
  if (!v || !f.t || v.k !== 'x') return false;
  const [a] = v.args ?? [];
  if (v.name === 'hasOwn') return !!v.args[1] && !isSent(a) && near(v.args[1]);
  if (v.name === 'get' && v.recv?.store && !v.recv.store.filled) return near(a);
  if (['includes', 'has', 'some'].includes(v.name)) return !!v.recv && !isSent(v.recv) && (v.args ?? []).some(near) || !v.recv && near(v);
  if (['test', 'exec'].includes(v.name) && v.recv?.made && v.recv.name === 'URLPattern') return near(a) && namesPattern(settled(v.recv.args?.[0] ?? { k: 'c' }));
  if (!near(v.name === 'test' ? a : v.recv ?? a)) return false;
  const said = a && shape(a);
  if (v.name === 'endsWith') return onHost(v.recv) && !!said && /^\./.test(said) && !isSent(a);
  if (v.name === 'startsWith') return !!said && !isSent(a) && /^(?:https?:\/\/[^/]+|\$\{\})\//.test(said);
  if (v.name === 'test' && v.re) return near(a) && namesHosts(v.re.v, onHost(a));
  return false;
}
// Asked of every fact that two ways do not share, so the walk that is
// remembered goes first.
keepEither('host', (f) => (f.is === 'host' || (f.eq ?? [f.v]).some(isSent) && holdsHost(f, sent) ? { key: f.key, fact: f } : null));
// mime.lookup(url), path.resolve(dir, name) look at no address.
const asksAddress = (w) => ADDRESS.test(w.name ?? '') && !(/^(?:lookup|resolve)$/.test(w.name) && /mime|^(?:node:)?path(?:\/|$)|geoip|^(?:upath|pathe)$/.test(specOf(w) ?? ''));
const PLAIN_NAME = /^\^(?:\[(?:[a-z0-9A-Z_-]|\\w|\\d)+\][*+]?(?:\{[\d,]+\})?)+\$$/;
const aboutOf = (v) => (w) => w === v || !!w.src && !!v.src && w.src.in === v.src.in && w.src.path.join('.') === v.src.path.join('.');
// https://docs.example.com${path}, where path was seen to start with a slash:
// the host is the app's own.
const onlyPath = ({ v, after }, facts) => !!after && [...facts].some((f) => f.t && !!f.v && alts(f.v).some(({ v: q }) => q.k !== 'c') && alts(f.v).every(({ v: q }) => (q.k === 'c' ? !!q.v : q.name === 'startsWith' && !!q.recv && given(q.recv, aboutOf(v)) && isStr(q.args?.[0]) && /^\//.test(q.args[0].v))));
// if (!address): that the name leads somewhere says nothing of where.
const lookedUp = (q) => { let at = q; while (at?.k === 'x' && !at.call && at.recv) at = at.recv; return at?.k === 'x' && !!at.call && NAMES_LEAD.test(at.name ?? ''); };
const onlyLeads = (f) => (f.eq ? f.eq.some((q) => q?.k === 'c' && !q.v) && f.eq.some(lookedUp) : !!f.v && lookedUp(f.v));
// addresses.length > 0: that there are any says nothing of which.
// The length may be one that is known, [host].length, on another way to here.
const counted = (v) => !!v && alts(v).some((a) => a.v.name === 'length') && alts(v).every((a) => a.v.name === 'length' || a.v.k === 'c');
const asksIfAny = (f) => onlyLeads(f) || counted(f.v) || (f.eq ?? f.v?.deps ?? []).some((q) => !!q && alts(q).some((a) => a.v.name === 'length')) && (f.eq ?? f.v.deps).some((q) => q?.k === 'c');
// Whether the host was held to a list, or its address looked at, on the way
// to the request.
// Off a platform that routes by host name, the Host header is the sender's.
function checkedHost({ v, slug, path, whole, url }, facts, trace, edge, at) {
  // z.string().regex(/^[a-z0-9-]+\.myshopify\.com$/), put after https://.
  if (whole && v.schema?.pattern && namesPlainly(v.schema.pattern)) return writtenAs(v.schema) ?? true;
  if (slug && PLAIN_NAME.test(v.schema?.pattern ?? '')) return writtenAs(v.schema) ?? true;
  // pattern: '^https://images\\.example\\.com/', of the whole address.
  if (url && v.schema?.pattern && namesHosts(v.schema.pattern, false)) return writtenAs(v.schema) ?? true;
  // The path of an https: address always starts with a slash.
  const held = path && [...facts].find((f) => f.eq && f.t && f.eq.some((q) => q.name === 'protocol') && f.eq.some((q) => isStr(q) && /^https?:$/.test(q.v)));
  if (held) return held;
  const about = aboutOf(v);
  const near = (q) => !!find(q, about);
  const text = (q) => (q?.k === 're' ? q.v : isStr(q) ? q.v : '');
  // address.startsWith('10.'): one private range refused leaves the rest.
  const inText = (f) => !!f.v?.call && /^(?:startsWith|endsWith|includes|test|match)$/.test(f.v.name ?? '') && (!!f.v.re || isStr(f.v.args?.[0]) || f.v.args?.[0]?.k === 're');
  let whole4 = null;
  const every = () => {
    if (whole4 === null) {
      const said = new Set([...unfold(facts), ...trace.events.filter((e) => e.index < at.index).flatMap((o) => [...o.facts]), ...(trace.raised ?? []).flatMap((o) => [...o.facts]), ...trace.weighed.flatMap((w) => w.v.alts.flatMap((q) => [...q.facts]))].filter(inText).map((f) => [f.v.re, ...(f.v.args ?? [])].map(text).join(' ')));
      const all = [...said].join(' ');
      whole4 = /169/.test(all) && /127/.test(all) && /(?:^|\D)10\D/.test(all) && /192/.test(all);
    }
    return whole4;
  };
  let refused = '';
  for (const f of unfold(facts)) {
    if (holdsHost(f, about, edge)) return f;
    if (whole && f.v?.name === 'test' && f.t && f.v.re && f.v.args?.[0] && given(f.v.args[0], about) && namesPlainly(f.v.re.v)) return f;
    if (slug && f.v?.name === 'test' && f.t && near(f.v) && PLAIN_NAME.test(f.v.re?.v ?? '')) return f;
    if (!(f.eq && f.eq.some(isStr)) && !asksIfAny(f) && (!inText(f) || every())) for (const q of f.eq ?? (f.v ? [f.v] : [])) if (q.name !== 'family' && near(q) && find(q, asksAddress)) return f;
    if (!f.t) refused += ` ${(f.eq ?? [f.v?.re, ...(f.v?.args ?? [])]).map(text).join(' ')}`;
  }
  // A list of what is refused, when it names every kind of private address.
  if (PRIVATE.test(refused) && /169/.test(refused) && /127|localhost/.test(refused) && /(?:^|\D)(?:10|192|172)\D/.test(refused)) return [...unfold(facts)].find((f) => !f.t && near(f.eq?.[0] ?? f.v)) ?? true;
  // Its address looked at before the request is sent, and what was found
  // decides whether it is.
  const before = trace.events.filter((e) => e.index < at.index);
  return before.find((e) => {
    if (e.type !== 'call' || !asksAddress(e.v) || !(e.v.args ?? []).some(near)) return false;
    if (/agent|filter/i.test(e.v.name)) return true;
    // Looked at only for some requests, and this one is sent for them all.
    const own = new Set([...facts].map((f) => f.key));
    if ([...e.facts].some((f) => (f.eq ?? [f.v]).some((q) => q && isSent(q) && !near(q)) && (f.eq?.some((q) => q.k === 'c') || f.v) && !own.has(f.key) && !f.is)) return false;
    const told = new Set([e.v]);
    const from = (q) => !!q && q.name !== 'family' && !!find(q, (w) => told.has(w));
    for (const o of before) if (o.type === 'call' && !told.has(o.v) && (o.v.args ?? []).some(from)) told.add(o.v);
    const decides = (f) => f.is === 'each' ? f.held.some(decides) : !asksIfAny(f) && (every() || !inText(f)) && !(f.eq?.some(isStr) && !f.eq.some((q) => q.call && from(q))) && !(f.v && !f.v.call && !f.v.op && !f.v.args) && (f.eq ?? [f.v]).some(from);
    // Thrown inside a try whose handler answers: nothing goes on from there.
    const thrown = (trace.raised ?? []).filter((r) => r.index <= at.index && !(at.index >= r.lost));
    const weighed = trace.weighed.some((w) => w.index > e.index && thrown.includes(trace.raised?.[w.next]) && trace.raised[w.next].index - w.index < 3 && w.v.alts.some((q) => [...q.facts].some(decides)));
    return weighed || [...facts].some(decides) || [...before.filter((o) => ['throw', 'respond'].includes(o.type) && !o.adrift), ...thrown].some((o) => [...o.facts].some(decides));
  });
}

const looksUp = (v, trace, at) => trace.events.find((e) => e.index < at.index && e.type === 'call' && /^(?:lookup|resolve[46]?)$/.test(e.v.name ?? '') && asksAddress(e.v) && (e.v.args ?? []).some((a) => find(a, aboutOf(v))));

function redirectsOff({ options, stays }) {
  const off = (o) => {
    const get = (k) => o.props.get(k);
    return (isStr(get('redirect')) && /^(?:manual|error)$/.test(get('redirect').v)) || ['maxRedirects', 'follow', 'maxRedirections'].some((k) => get(k)?.v === 0) || ['followRedirects', 'followRedirect'].some((k) => get(k)?.v === false)
      || ['agent', 'dispatcher'].some((k) => get(k) && find(get(k), (w) => AGENT.test(w.name ?? '')));
  };
  return stays || options.some(off);
}

// A URL that is kept or queued, and fetched later by other code: a callback
// that a worker calls. The two are joined by the field's name, so it has to
// be one that says what it is; a plain url would join what does not belong
// together.
const KEPT_NAME = /^(?:.*(?:callback|webhook|hook|notif\w*|postback|ping|feed|source|image|avatar|photo|file|media|target|download|import|remote)_?-?(?:url|uri|endpoint)|(?:callback|webhook|postback)s?)$/i;
const FROM_REQUEST = /^(?:req|request|c|ctx|context|body|query|params|event|props|input)$/;

// Every fetch, by the name of the field it goes to, in code that has it from a
// job or a row; `held` where the same file looks at the host or the address.
function laterFetches(root) {
  const by = new Map();
  for (const file of jsFiles(root)) perFile([], file, () => {
    const read = readJs(root, file, []);
    if (!read) return;
    const { tokens } = read;
    for (const c of outbound(tokens, 0, tokens.length - 1)) {
      const [a, b] = c.arg;
      const last = tokens[b];
      if (last?.type !== 'name' || !KEPT_NAME.test(last.value) || !tokens.slice(a, b + 1).every((t) => t.type === 'name' || isPunct(t, '.') || isPunct(t, '?.'))) continue;
      const kept = a === b ? tokens.some((t, k) => isPunct(t, '}') && isPunct(tokens[k + 1], '=') && bound(tokens, k).includes(last.value) && ofJob(tokens, k + 2)) : !FROM_REQUEST.test(tokens[a].value);
      if (!kept) continue;
      const held = checkOf(tokens, last.value, c.at);
      const was = by.get(last.value);
      // One fetch without a check is not made good by another that has one.
      if (!was || RANK[held] < RANK[was.held]) by.set(last.value, { file, line: tokens[c.at].line, column: tokens[c.at].column, name: c.name, held });
    }
  });
  return by;
}
const RANK = { no: 0, unsure: 1, yes: 2 };
const CHECKS_IT = /(?:safe|valid|allow|private|internal|ssrf|blocked)\w*(?:url|uri|host|address|ip)|(?:url|uri|host)\w*(?:safe|valid|allowed)/i;
// Whether the field was looked at before the fetch: yes where a check is given
// it, unsure where one stands there and is given something else.
function checkOf(tokens, field, before) {
  let held = 'no';
  for (let k = 0; k < before; k++) {
    const t = tokens[k];
    if (t.type !== 'name' || !isPunct(tokens[k + 1], '(') || !ADDRESS.test(t.value) && !CHECKS_IT.test(t.value)) continue;
    // path.resolve() and mime.lookup() look nothing up on the network.
    if (/^(?:resolve|lookup)$/.test(t.value) && isPunct(tokens[k - 1], '.') && !/^(?:dns|promises|resolver)$/i.test(tokens[k - 2]?.value ?? '')) continue;
    const end = closing(tokens, k + 1);
    if (end > 0 && tokens.slice(k + 2, end).some((q) => q.type === 'name' && q.value === field)) return 'yes';
    held = 'unsure';
  }
  return held;
}
// The names in the braces that close at k, and whether what follows an equals
// sign is a job's data or an awaited row.
function bound(tokens, k) {
  const names = [];
  for (let i = k - 1; i >= 0 && !isPunct(tokens[i], '{') && k - i < 60; i--) if (tokens[i].type === 'name') names.push(tokens[i].value);
  return names;
}
function ofJob(tokens, k) {
  if (FROM_REQUEST.test(tokens[k]?.value ?? '')) return false;
  for (let i = k; i < k + 8 && tokens[i] && !isPunct(tokens[i], ';') && tokens[i].line === tokens[k].line; i++) if (/^(?:data|payload|job|row|record|rows)$/.test(tokens[i].value ?? '')) return true;
  return false;
}

const REASONS = quiet(CHECK, {
  'sends-nothing': { says: 'it asks nothing of another server', nothing: true },
  'host-of-the-app': { says: 'the request does not choose the host it is sent to', nothing: true },
  'only-the-path': { says: 'the request chooses the path, and the host before it is written in the code', unbroken: 'the host is written in the code' },
  'host-held': { says: 'the host the request names is held to a list, or its address is looked at first', breaks: ['unbound', 'drop'] },
  // What is kept in memory is sent nowhere.
}, (r, e) => e.type === 'kept' || oneServer(e), { asks: true });

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  let later = null;
  const report = (r, name, at, missing, locations, kept = null) => {
  findings.push(weigh(r.framework, finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
    message: `${r.method} ${r.path} ${kept ? `keeps a URL the request chose (${kept}, ${r.at.file}:${r.at.line}), and the server fetches it later` : 'fetches a URL the request chose'} (${name}, ${at.file}:${at.line}) with ${missing.join(' and ')}. Anyone can make the server request http://169.254.169.254/ (the cloud metadata service), localhost ports, or hosts on the private network, and read the answer. Allow https: only, check the host against an allow-list, resolve it and refuse private, loopback and link-local addresses, and turn redirects off.`,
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
  })));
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
  findings.push(...judgeApps(root, CHECK, meta, 'whether they fetch a URL the request names', (r, unknown, on) => {
    const sent = r.trace.events.map((e) => ({ e, o: e.type === 'call' ? requestOf(e.v) : null })).filter(({ o }) => o);
    for (const e of r.trace.events) {
      if (e.type !== 'call' || sent.some((q) => q.e === e) || /^(?:log|info|warn|error|debug|trace|parse|safeParse|test|match)$/.test(e.v.name ?? '')) continue;
      const w = find({ k: 'arr', items: e.v.args ?? [] }, (q) => chosenBy(q) && KEPT_NAME.test(String(q.src.path.at(-1) ?? '')));
      const to = w && (later ??= laterFetches(root)).get(w.src.path.at(-1));
      if (!to || to.held === 'yes' || checkedHost({ v: w }, [...e.facts], r.trace, routedByHost(root, r.file), e)) continue;
      if (to.held === 'unsure') { on.unsure(`the URL it keeps (${w.src.path.at(-1)}) is fetched at ${to.file}:${to.line}, where something is checked first, and whether that is this URL was not seen`); continue; }
      judged++;
      report({ ...r, at: { file: e.file, line: e.line } }, to.name, to, ['no check of the host or the address it resolves to'], [{ file: to.file, line: to.line, column: to.column }, place(e)], w.src.path.at(-1));
      return !!on.hit(e);
    }
    if (!sent.length) on.safe('sends-nothing', r);
    for (const { e, o } of on.each(sent)) {
      // superagent.get(url).redirects(0) is sent only at the end.
      if (r.trace.events.some((q) => q.type === 'call' && q.index > e.index && q.v.name === 'redirects' && q.v.args?.[0]?.v === 0 && chain(q.v).some((l) => (l.v ?? l) === e.v))) o.stays = true;
      let named = false;
      for (const chosen of destinations(o.to, r.trace.events.filter((q) => q.index < e.index && ['field', 'set'].includes(q.type) && HOST_FIELD.test(q.key ?? '')), r.path)) {
      if (chosen.why) { named = true; on.unsure(chosen.why); }
      if (!chosen.v) continue;
      named = true;
      if (onlyPath(chosen, e.facts)) { on.safe('only-the-path', e); continue; }
      judged++;
      const seen = checkedHost(chosen, [...e.facts, ...chosen.facts], r.trace, routedByHost(root, r.file), e);
      const looked = !seen && looksUp(chosen.v, r.trace, e);
      const missing = [seen ? null : looked ? `its address looked up at ${looked.file}:${looked.line}, and nothing that could be read as refusing an inner one` : 'no check of the host or the address it resolves to', redirectsOff(o) ? null : 'redirects followed'].filter(Boolean);
      if (missing.length) { report(r, o.name, e, missing, [place(e)]); return !!on.hit(e); }
      on.safe('host-held', seen === true ? r : [seen.asked, seen].find((v) => restsOn(v)) ?? r);
      }
      if (!named) on.safe('host-of-the-app', e);
    }
    return false;
  }, null, REASONS));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes fetch a URL the request names'));
  return { findings, run: { judged, notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
