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
// Left to a person when the handler both turns redirects off (redirect: 'manual'
// or 'error', maxRedirects: 0, followRedirects: false) and checks the
// destination: a host allow-list (the URL's hostname, host or origin
// compared or looked up in a list) or the resolved address (a DNS lookup,
// or a private-address check such as isPrivate or ipaddr), or where the
// request is given a lookup of the app's own. Without either, an error that
// says which is missing. The name of a file in a store (s3://) is none.
//
// Not read: a check in a helper the handler calls, and an agent or
// library that filters addresses for every request (request-filtering-
// agent, ssrf-req-filter) set up elsewhere: name it in the handler, or
// the route is reported.

import { HIDDEN, switchedBy } from '../lib/lets-through.js';
import { notReadFindings, untoldFindings } from '../lib/route-frameworks.js';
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
import { Quiet } from '../lib/quiet.js';
import { callsIn, follower } from '../lib/follow.js';
import { readLookup } from '../lib/own-lookup.js';
import { untracedAddress } from '../lib/fetched-address.js';
import { ownRoutes } from '../lib/rows.js';
import { stagesOf } from '../lib/nest-handlers.js';
import { reword } from '../lib/said.js';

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
    // `${base}${base.includes('?') ? '&' : '?'}id=`: either way what follows is no host.
    if (typeof p !== 'string' && seen === '\0' && settled(p).k === 'any' && settled(p).alts.every((a) => isStr(a.v) && /^[?#&]/.test(a.v.v)) && settled(p).alts.some((a) => a.v.v === '?')) break;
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
    // s3://bucket/key is no address of a server.
    if (at.k === 'tpl' && typeof at.parts[0] === 'string' && /^(?:s3|gs):\/\//i.test(at.parts[0])) continue;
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
      if (row) return { why: `the address is made with something read from the store${row.file && row.line ? ` at ${row.file}:${row.line}` : ''}, and whether that picks the server it asks, and who may write it there, could not be told` };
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

// What is asked of the address on the way, by its place: more than that there is one, and not known to hold the host.
function askedAt({ v }, facts) {
  const about = aboutOf(v);
  const all = facts.filter((f) => f.asked?.loc?.filename && (f.eq ?? [f.v]).some((q) => q && !about(q) && find(q, about)) && !f.eq?.some((q) => q.k === 'c' && (q.v === null || q.v === undefined)));
  const host = all.filter((f) => (f.eq ?? [f.v]).some((q) => q && find(q, (w) => /^host(?:name)?$/.test(w.name ?? ''))));
  const asked = (host.at(-1) ?? all.at(-1))?.asked;
  const at = asked && restsOn(asked);
  return at ? `its address asked about at ${at.file}:${at.line}` : null;
}

// { lookup: publicOnly }: Node connects to what this gives, whatever the host is called. dns.lookup is what
// Node asks anyway, and refuses nothing, by whatever name it goes: only a function that was found is one.
const looksItself = ({ options }) => { for (const o of options) { const v = o.props?.get('lookup'); const fn = v && settled(v); if (fn?.k === 'fn') return { file: fn.mod?.file ?? fn.file, line: fn.node?.loc?.start.line, held: readLookup(fn) }; } return null; };
const OWN_LOOKUP = 'the address it connects to chosen by a function of its own (lookup), which was not followed';
const ownLookup = ({ file, line, held }) => (held ? `its address asked about in its own lookup (${file}:${line})` : file && line ? OWN_LOOKUP.replace('(lookup), which was not followed', `(lookup, ${file}:${line}), where it was not followed whether private addresses are refused`) : OWN_LOOKUP);
// Who sets the switch, in the code that is no test.
function switchSaid(root, name, route) {
  // The places that share the most of their path with the route are the ones it most likely runs with.
  const near = ({ file }) => { const [a, b] = [file, route].map((p) => p.split('/')); const i = a.findIndex((d, k) => d !== b[k]); return i < 0 ? a.length : i; };
  const all = switchedBy(root, jsFiles(root), name).sort((a, b) => near(b) - near(a));
  if (!all.length) return ', and no line outside of the tests was found that sets it: see that none does.';
  const one = ({ file, line, said, hidden, is }) => `${file}:${line}${said ? ` by \`${said}\`` : hidden ? ` (${HIDDEN})` : ''}${is ? `, where \`${is[0]}\` is \`${is[1]}\`` : ''}`;
  return `. It is set at ${all.slice(0, 4).map(one).join('; ')}${all.length > 4 ? `; and at ${all.length - 4} more places` : ''}: see that ${all.length === 1 ? 'this does not turn it on' : 'none of these turns it on'} where the app runs for others.`;
}
// What is left to look at where the lookup was read to its end.
function leftOpen(root, route, { file, line, held: { by, line: at, file: inFile, off, bareHost } }) {
  const names = [...new Map(off.map((o) => [o.name, o])).values()];
  const turns = names.length ? ` \`${names[0].name}\` (line ${names[0].line}) turns that off${switchSaid(root, names[0].name, route)}` : ' Nothing that turns it off was seen in it.';
  const host = bareHost ? ` A host that is an address already, which Node does not ask a lookup about, is asked about at line ${bareHost}.` : ` Node does not ask it about a host that is an address already, as in http://127.0.0.1, and no check of such a host was found in ${inFile}: ask ${by}() about the host as well, before the request is sent.`;
  return ` Its own lookup (${file}:${line}) refuses each address that ${by}() (${inFile}:${at}) knows as private.${host}${turns}`;
}
// Whether a name is bound once in a file, to a function that is written there.
function writtenHere(tokens, name) {
  const bound = tokens.flatMap((t, i) => (isName(t, name) && (isName(tokens[i - 1], ['function', 'const', 'let', 'var', 'as', 'import']) || isPunct(tokens[i + 1], '=') || isPunct(tokens[i - 1], ':') && isPunct(tokens[i + 1], '}') && isPunct(tokens[i + 2], '=')) ? [i] : []));
  if (bound.length !== 1) return false;
  const [i] = bound;
  if (isName(tokens[i - 1], 'function')) return true;
  if (!isName(tokens[i - 1], 'const') || !isPunct(tokens[i + 1], '=')) return false;
  const at = isName(tokens[i + 2], 'async') ? i + 3 : i + 2;
  return isName(tokens[at], 'function') || isPunct(tokens[at], '(') && isPunct(tokens[closing(tokens, at) + 1], '=>');
}
const FOLLOWED = 'redirects followed';

const NOT_FOLLOWED = 'where it was not followed whether a wrong one is refused';
const DOT = ['.', '?.'];
const isOneOf = (t, all) => t?.type === 'punct' && all.includes(t.value);
const COMPARES = ['===', '!==', '==', '!='];
const ASKS = ['has', 'includes', 'endsWith', 'startsWith', 'test'];
const compared = (body, k) => isOneOf(body[k + 1], COMPARES) || isOneOf(body[k - 1], COMPARES);
const handedTo = (body, k) => isPunct(body[k - 1], '(') && isName(body[k - 2], ASKS);
// What a piece of code rests on of the request: the names it uses, what those were made of, and fields read where they stand.
function restsOnNames(tokens, [a, b], from, req, names, out = new Set()) {
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (t.type !== 'name' || isOneOf(tokens[k - 1], DOT)) continue;
    if (t.value === req) {
      let e = k;
      while (isOneOf(tokens[e + 1], DOT) && tokens[e + 2]?.type === 'name') e += 2;
      if (e >= k + 4) out.add(tokens.slice(k, e + 1).map((x) => x.value).join(''));
    } else if (names.has(t.value) && !out.has(t.value)) {
      out.add(t.value);
      const at = tokens.findIndex((x, i) => i >= from && i < a && isName(x, t.value) && isName(tokens[i - 1], ['const', 'let', 'var']) && isPunct(tokens[i + 1], '='));
      if (at >= 0) { const end = tokens.findIndex((x, i) => i > at && isPunct(x, ';')); restsOnNames(tokens, [at + 2, Math.min(end < 0 ? a - 1 : end, a - 1)], from, req, names, out); }
    }
  }
  return out;
}
// Whether the answer of the call at i decides if what stands at `to` is reached: in the condition of an if that leaves, or
// that holds it. A call whose answer nothing looks at says nothing, unless what it runs throws.
function decidesOn(tokens, i, from, to, throws) {
  let k = i;
  while (isOneOf(tokens[k - 1], DOT)) k -= 2;
  if (isName(tokens[k - 1], 'await')) k--;
  if (throws && (isOneOf(tokens[k - 1], [';', '{', '}']) || tokens[k - 1]?.type !== 'punct' && tokens[k - 1]?.line < tokens[k].line)) return true;
  const kept = isPunct(tokens[k - 1], '=') && isName(tokens[k - 3], ['const', 'let']) ? tokens[k - 2].value : null;
  for (let q = from; q < to; q++) {
    if (!isName(tokens[q], 'if') || !isPunct(tokens[q + 1], '(')) continue;
    const close = closing(tokens, q + 1);
    if (close < 0 || close > to || !(i > q && i < close || kept && q > i && tokens.slice(q + 2, close).some((t) => isName(t, kept)))) continue;
    const block = isPunct(tokens[close + 1], '{');
    const end = block ? closing(tokens, close + 1) : tokens.findIndex((t, n) => n > close && isPunct(t, ';'));
    if (end > to || tokens.slice(close + 1, end + 1).some((t) => isName(t, ['return', 'throw']))) return true;
  }
  return false;
}
// ok(u) ? u.href : 'https://reeds.example', as what is fetched or what it is made of: the answer picks between the caller's
// address and one that is not. Where both ways are the caller's it picks nothing.
function picksBy(tokens, [open, close], from, call, about, req, names) {
  let q = close + 1;
  for (; q < tokens.length && !isPunct(tokens[q], '?'); q++) {
    if (isOneOf(tokens[q], [';', ',', '{', '}', ':'])) return false;
    if (isPunct(tokens[q], ')') && !isOneOf(tokens[q + 1], ['?', ')', '&&', '||', ...COMPARES])) return false;
    if (isOneOf(tokens[q], ['(', '['])) q = closing(tokens, q);
    if (q < 0) return false;
  }
  const arms = [[q + 1]];
  let end = q + 1;
  for (let inner = 0; end < tokens.length && !isOneOf(tokens[end], [';', ',', ')', '}']); end++) {
    if (isOneOf(tokens[end], ['(', '[', '{'])) end = closing(tokens, end);
    else if (isPunct(tokens[end], '?')) inner++;
    else if (isPunct(tokens[end], ':') && inner-- === 0) { arms[0].push(end - 1); arms.push([end + 1]); }
    if (end < 0) return false;
  }
  if (arms.length !== 2) return false;
  arms[1].push(end - 1);
  let b = open;
  while (b > from && !isPunct(tokens[b], ';') && !isName(tokens[b], ['const', 'let', 'var'])) b--;
  const into = isName(tokens[b], ['const', 'let', 'var']) && isPunct(tokens[b + 2], '=') && about.has(tokens[b + 1].value) && end < call.at;
  return (into || open > call.arg[0] && end <= call.arg[1] + 1) && arms.filter((arm) => restsOnNames(tokens, arm, from, req, names).size).length === 1;
}
// A function of the project that is handed the address before the request is sent, and compares its host: where that is.
// What it refuses is not followed here, so it is named and never taken for a check that holds.
function lookedAtIn(follow, own, tokens, from, call, req, names) {
  const about = restsOnNames(tokens, call.arg, from, req, names);
  for (const c of callsIn(tokens, from, call.arg[1])) {
    const at = c.args[0] - 1;
    const picks = picksBy(tokens, c.args, from, call, about, req, names);
    if (c.args[1] >= call.at && !picks || ![...restsOnNames(tokens, [c.args[0] + 1, c.args[1] - 1], from, req, names)].some((n) => about.has(n))) continue;
    // Written anew after it was looked at.
    if (tokens.some((t, k) => k > c.args[1] && k < call.at && about.has(t.value) && (isPunct(tokens[k + 1], '=') || isPunct(tokens[k + 1], '.') && isPunct(tokens[k + 3], '=')))) continue;
    const def = follow.target(own, c);
    if (!def?.range || def.ext || def.all) continue;
    const body = flat(def.ctx.tokens, ...def.range);
    const open = body.findIndex((t) => isPunct(t, '('));
    const taken = isPunct(body[1], '=>') || isPunct(body[0], '=>') ? [body[0]] : open >= 0 && open < 4 ? body.slice(open + 1, closing(body, open)) : [];
    const host = isName(tokens[c.args[1] - 1], ['hostname', 'host']);
    const k = body.findIndex((t, i) => t.type === 'name' && (HOST_PARTS.test(t.value) && isOneOf(body[i - 1], DOT) && (compared(body, i) || compared(body, i - 2) || handedTo(body, i - 2))
      || host && taken.some((p) => isName(p, t.value)) && !isOneOf(body[i - 1], DOT) && (compared(body, i) || handedTo(body, i))));
    if (k < 0 || !picks && !decidesOn(tokens, at, from, call.at, body.some((t) => isName(t, 'throw')))) continue;
    return { name: c.name, file: def.ctx.file, line: body[k].line };
  }
  return null;
}

function redirectsOff({ options, stays }) {
  const off = (o) => {
    const get = (k) => o.props.get(k);
    return (isStr(get('redirect')) && /^(?:manual|error)$/.test(get('redirect').v)) || ['maxRedirects', 'follow', 'maxRedirections'].some((k) => get(k)?.v === 0) || ['followRedirects', 'followRedirect'].some((k) => get(k)?.v === false)
      || ['agent', 'dispatcher'].some((k) => get(k) && find(get(k), (w) => AGENT.test(w.name ?? '')));
  };
  return stays || options.some(off);
}

const REASONS = quiet(CHECK, {
  'sends-nothing': { says: 'it asks nothing of another server', nothing: true },
  'host-of-the-app': { says: 'the request does not choose the host it is sent to', nothing: true },
  'only-the-path': { says: 'the request chooses the path, and the host before it is written in the code', unbroken: 'the host is written in the code' },
  'host-held': { says: 'the host the request names is held to a list, or its address is looked at first', breaks: ['unbound', 'drop'] },
  // What is kept in memory is sent nowhere.
}, (r, e) => e.type === 'kept' || oneServer(e), { asks: true });

// this.http.get(dto.url): a request sent through something of the app's own or a client it is handed.
const FETCHER = /fetch|http|axios/i;
const NO_FETCHER = /exception|error|status|adapter/i;
// An id it is asked for is no address.
const ADDRESS_NAME = /ur[il]|href|link|src|source|endpoint|address|webhook|callback|host|domain|image|feed|site/i;
function fetchesThrough({ tokens }, from, to, req, names) {
  return callsIn(tokens, from, to).some((c) => {
    const owner = c.chain.slice(0, -1).filter(Boolean).at(-1) ?? '';
    if (!/^(?:fetch|get|post|put|patch|head|request)$/.test(c.name) || c.name !== 'fetch' && !FETCHER.test(owner) || NO_FETCHER.test(owner)) return false;
    const [arg] = parts(tokens, ...c.args);
    if (!arg || fixedHost(tokens, arg)) return false;
    // The address itself is theirs, and not a word of it: dto.url, { url: dto.url }.
    const url = isPunct(tokens[arg[0]], '{') ? parts(tokens, arg[0], closing(tokens, arg[0])).find(([a, b]) => isName(tokens[a], ['url', 'uri', 'href']) && isPunct(tokens[a + 1], ':') && a + 2 <= b)?.map((k, n) => (n ? k : k + 2)) : arg;
    const last = url && tokens.slice(url[0], url[1] + 1).filter((t) => ['name', 'str'].includes(t.type)).at(-1);
    return !!url && ADDRESS_NAME.test(last?.value ?? '') && tokens[url[0]].type === 'name' && (isName(tokens[url[0]], req) || names.has?.(tokens[url[0]].value)) && tainted(tokens, url[0], url[1], req, names);
  });
}

// Where the host comes from, where that is one place of the request: whoever reads this looks for it first.
function saidBy(v) {
  const from = new Set();
  const whole = new Set();
  find(v, (w) => { const { in: where, path = [] } = w.src ?? {}; if (where === 'header' && /^(?:host|x-forwarded-host|:authority)$/.test(path[0] ?? '')) from.add(`the ${path[0]} header, which whoever asks can send as they like`); else if (['body', 'query', 'param'].includes(where) && path.length === 1 && /^[\w-]{1,40}$/.test(path[0])) from.add(`\`${path[0]}\` of the ${{ body: 'body', query: 'query', param: 'path' }[where]}`); else if (where && path.length) from.add(null); else if (where) whole.add(where); return false; });
  // The body that a field is read off comes up beside that field.
  return from.size === 1 && whole.size <= 1 ? [...from][0] : null;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const untold = [];
  const stored = [];
  const report = (r, name, at, missing, locations, own = null, by = null) => {
  const held = missing.join() === FOLLOWED;
  const told = missing.some((m) => m.includes(',')) ? [...missing].reverse() : missing;
  const looked = missing.some((m) => m.endsWith(NOT_FOLLOWED)) && `If a wrong host gets past that${missing.includes(FOLLOWED) ? ', or one it lets through sends the request on' : ''}, anyone`;
  const seen = `${r.method} ${r.path} ${r.framework ? 'sends a request to a host that its caller has a say in' : 'fetches a URL the request chose'} (${name}, ${at.file}:${at.line})${missing.length ? ` with ${told.join(' and ')}` : ''}${by ? `. It takes the host from ${by}` : ''}`;
  findings.push(weigh(r.framework, finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
    message: r.framework ? `${seen}.` : `${seen}. ${held ? 'A host that passes the check can send it on to' : `${looked || 'Anyone'} can make the server request`} http://169.254.169.254/ (the cloud metadata service), localhost ports, or hosts on the private network, and read the answer. Allow https: only, check the host against an allow-list, resolve it and refuse private, loopback and link-local addresses, and turn redirects off.`,
    floor: 'security',
    detection: ['static'],
    rules: ['INJ-06'],
    where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-918'],
      asvs: ['v5.0.0-1.3.6', 'v5.0.0-15.3.2'],
      top10: ['A01:2025'],
      fix: { kind: 'guided', locations, note: "Where the address is meant to be a server of your own, take it from a setting and never from the request (its Host header included), and leave http: and local addresses as they are for that one. Where a caller may name it: parse the URL (new URL), refuse anything but https:, check the hostname against an allow-list, resolve it (dns.promises.lookup) and refuse private, loopback, link-local and metadata addresses, and fetch with redirect: 'manual' (axios: maxRedirects: 0). Fetching by the resolved address, or an agent that filters addresses (request-filtering-agent), closes the gap between the check and the request." },
    }, r.file),
  }), held ? 'the host is looked at first, and what each of those hosts may redirect to was not seen' : own?.held ? `private addresses are refused where it connects${own.held.off.length ? ', unless a switch turns that off' : ''}` : 'whether the host is held to some of your own, in a way this reader does not follow, was not seen'));
  if (own?.held) {
    const f = findings.at(-1);
    reword(f, f.message + leftOpen(root, r.file ?? r.handler?.file ?? file, own));
    f.kerckhoffs.fix.note = `${own.held.bareHost ? '' : `Ask ${own.held.by}() about the host before the request is sent, for one that is an address already. `}${own.held.off.length ? `Leave \`${own.held.off[0].name}\` off wherever the app runs for others. ` : ''}Where a redirect is followed, send the next request through the same function.`;
  } else if (r.framework) reword(findings.at(-1), findings.at(-1).message + (held ? ' If one of them can be made to redirect to an address on the private network it is a problem: turn redirects off, or look at each address it is sent on to.' : ' If a caller can name any host there it is a problem: the server then asks addresses on the private network, or the cloud metadata service, for them. Hold the host to a list, and turn redirects off.'));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { routes } = routesIn(file, read.text, read.tokens);
    const home = follower(root).own(file, read.text, read.tokens);
    for (const { r, ctx: { file: at, text, tokens } } of routes.flatMap((one) => stagesOf(follower(root), home, one))) {
      if (!r.handler?.req) continue;
      const { from, to, req } = r.handler;
      const names = taintedNames(tokens, from, to, req);
      const calls = outbound(tokens, from, to).filter((c) => !fixedHost(tokens, c.arg) && tainted(tokens, c.arg[0], c.arg[1], req, names));
      if (!calls.length) {
        if (r.kind === 'nest' && !untold.some((u) => u.r.method === r.method && u.r.path === r.path) && fetchesThrough({ tokens }, from, to, req, names)) untold.push({ r, file });
        continue;
      }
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
      const quiet = new Quiet({ check: 'ssrf', file, line: r.line, route: `${r.method} ${r.path}` });
      const own = follower(root).own(at, text, tokens);
      quiet.sign(redirectsOff && (hostCheck || addressCheck), 'the host or its address is looked at, and that a wrong one is refused was not followed');
      const lookup = calls.every((c) => opts(c).some((t, k, o) => isName(t, 'lookup') && writtenHere(tokens, isPunct(o[k + 1], ':') ? o[k + 2]?.value : 'lookup')));
      quiet.sign(lookup, 'the addresses it may connect to are chosen by a function of its own (lookup), and what that refuses was not followed');
      const looked = !hostCheck && !addressCheck && calls.map((one) => lookedAtIn(follower(root), own, tokens, from, one, req, names));
      const by = looked && looked.every(Boolean) ? looked[0] : null;
      const missing = [lookup ? OWN_LOOKUP : by ? `its host looked at in ${by.name}() (${by.file}:${by.line}), ${NOT_FOLLOWED}` : !hostCheck && !addressCheck ? 'no check of the host or the address it resolves to' : null, !redirectsOff ? FOLLOWED : null].filter(Boolean);
      const c = calls[0];
      const locations = [{ file: at, line: tokens[c.at].line, column: tokens[c.at].column }];
      report({ method: r.method, path: r.path, file }, c.name, { file: at, line: tokens[c.at].line }, missing.length ? missing : ['a check of the host that was not followed to a refusal'], locations);
      quiet.tell(findings.at(-1));
    }
    for (const r of ownRoutes(root, file, read.text, read.tokens).routes) if (r.handler && !stored.some((s) => s.r.method === r.method && s.r.path === r.path && s.file === file) && untracedAddress(follower(root).reach(home, [r.handler.from, r.handler.to]), outbound)) stored.push({ r, file });
  });
  const meta = { rule: 'INJ-06', strength: 'MUST', cwe: ['CWE-918'], asvs: ['v5.0.0-1.3.6', 'v5.0.0-15.3.2'], top10: ['A01:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether they fetch a URL the request names', (r, unknown, on) => {
    const sent = r.trace.events.map((e) => ({ e, o: e.type === 'call' ? requestOf(e.v) : null })).filter(({ o }) => o);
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
      const missing = [seen ? null : looksItself(o) ? ownLookup(looksItself(o)) : looked ? `its address looked up at ${looked.file}:${looked.line}, where it was not followed whether an inner one is refused` : askedAt(chosen, [...e.facts, ...chosen.facts]) ?? 'no check of the host or the address it resolves to', redirectsOff(o) ? null : FOLLOWED].filter(Boolean);
      if (missing.length) { report(r, o.name, e, missing, [place(e)], seen ? null : looksItself(o), saidBy(o.to)); return !!on.hit(e); }
      on.safe('host-held', seen === true ? r : [seen.asked, seen].find((v) => restsOn(v)) ?? r);
      }
      if (!named) on.safe('host-of-the-app', e);
    }
    return false;
  }, null, REASONS));
  const found = new Set(findings.flatMap((f) => (f.where.endpoints ?? []).map((e) => `${e.method} ${e.route}`)));
  findings.push(...untoldFindings(root, CHECK, meta, untold.filter(({ r }) => !found.has(`${r.method} ${r.path}`)), 'send a request to an address that comes from the caller, through something whose code was not followed: whether that holds the address to hosts of your own is not known', 'it sends a request to an address that comes from the caller, through something whose code was not followed'));
  const told = new Set(untold.map(({ r }) => `${r.method} ${r.path}`));
  findings.push(...untoldFindings(root, CHECK, meta, stored.filter(({ r }) => !found.has(`${r.method} ${r.path}`) && !told.has(`${r.method} ${r.path}`)), 'read stored records and send a request to an address that is not written in the code, and where that address comes from was not followed: if it is one that somebody saved, whoever saved it chose where the server goes', 'it reads stored records and sends a request to an address whose origin was not followed', 'stored-address'));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes fetch a URL the request names'));
  return { findings, run: { judged, notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
