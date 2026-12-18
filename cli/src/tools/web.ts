import { lookup as dnsLookup } from 'node:dns/promises';
import { STATUS_CODES, request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { scrub } from '../term/errors.js';
import { failed, size } from './fs.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 5;
export const MAX_BYTES = 2 * 1024 * 1024;
// What the model gets of one page: about 3000 tokens.
export const MAX_CHARS = 12_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; Trimates)';
const DECLINED = 'The user said no to fetching this address. Stop here and wait for them to say what to do instead.';

// Addresses on this computer or the network it sits on. A page on the internet must not be able to reach
// them by redirecting there, or by a name that resolves there, so each one needs the person's yes.
const LOCAL = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  LOCAL.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
] as const)
  LOCAL.addSubnet(net, bits, 'ipv6');
// Cloud metadata services hand out the machine's credentials; reaching one is worth a red warning.
const METADATA = new BlockList();
// All of link-local, where clouds put theirs, and Oracle's own address outside it.
METADATA.addSubnet('169.254.0.0', 16, 'ipv4');
for (const ip of ['100.100.100.200', '192.0.0.192']) METADATA.addAddress(ip, 'ipv4');
METADATA.addAddress('fd00:ec2::254', 'ipv6');
const isMetadata = (ip: string) => {
  const v4 = plain(ip);
  return isIP(v4) === 4 ? METADATA.check(v4, 'ipv4') : METADATA.check(ip, 'ipv6');
};

// The sixteen bytes of an IPv6 address, however it is written.
function bytes6(ip: string): number[] | undefined {
  let text = ip.toLowerCase().replace(/%.*$/, '');
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted[1]!.split('.').map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  if (groups.length !== 8) return undefined;
  return groups.flatMap((g) => {
    const n = parseInt(g || '0', 16);
    return [n >> 8, n & 255];
  });
}

// The IPv4 address an IPv6 one carries, as ::ffff:10.0.0.1, ::ffff:a00:1 or 64:ff9b::a00:1 do; else the address itself.
export function plain(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const b = bytes6(ip);
  if (!b) return ip;
  const mapped = b.slice(0, 10).every((x) => x === 0) && b[10] === 255 && b[11] === 255;
  const nat64 = b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0);
  return mapped || nat64 ? b.slice(12).join('.') : ip;
}

export function isLocal(ip: string): boolean {
  const v4 = plain(ip);
  return isIP(v4) === 4 ? LOCAL.check(v4, 'ipv4') : LOCAL.check(ip, 'ipv6');
}

type Address = { address: string; family: 4 | 6 };
// Test seams: how names resolve, and where a pinned address really connects.
let resolveName = async (host: string): Promise<Address[]> => (await dnsLookup(host, { all: true, verbatim: true })) as Address[];
let route: ((address: string, port: number) => { address: string; port: number }) | undefined;
let timeoutMs = FETCH_TIMEOUT_MS;
export function setNetwork(options: { resolve?: typeof resolveName; route?: typeof route; timeoutMs?: number }) {
  if (options.resolve) resolveName = options.resolve;
  route = options.route;
  timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
}

type Fetched = { status: number; type: string; charset?: string; body: Buffer; bytes: number; cut: boolean; url: URL };
type Hop = { url: URL; address: Address };

// One request, to the address that was checked rather than whatever the name resolves to by then.
function once(hop: Hop, signal: AbortSignal): Promise<IncomingMessage> {
  const { url, address } = hop;
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  const to = route ? route(address.address, port) : { address: address.address, port };
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: to.port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/json;q=0.9,text/*;q=0.8,*/*;q=0.5', 'accept-encoding': 'gzip, deflate, br' },
        lookup: (_host, options, callback) => {
          const family = isIP(to.address) as 4 | 6;
          // Node asks for every address when autoSelectFamily is on, and for one otherwise.
          if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: to.address, family }]);
          else callback(null, to.address, family);
        },
        signal,
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });
}

async function readBody(res: IncomingMessage): Promise<{ body: Buffer; bytes: number; cut: boolean }> {
  const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
  const stream = encoding === 'gzip' ? res.pipe(createGunzip()) : encoding === 'deflate' ? res.pipe(createInflate()) : encoding === 'br' ? res.pipe(createBrotliDecompress()) : res;
  const chunks: Buffer[] = [];
  let bytes = 0;
  let cut = false;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    if (bytes + chunk.length > MAX_BYTES) {
      chunks.push(chunk.subarray(0, MAX_BYTES - bytes));
      bytes = MAX_BYTES;
      cut = true;
      res.destroy();
      break;
    }
    chunks.push(chunk);
    bytes += chunk.length;
  }
  return { body: Buffer.concat(chunks), bytes, cut };
}

// A reason to stop before any request: an address Trimates never fetches, or one it asks about first.
type Check = { refuse: string } | { ask: 'local' | 'metadata'; address: Address } | { address: Address };
async function check(url: URL): Promise<Check> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { refuse: `Only http and https addresses can be fetched, not ${url.protocol.replace(/:$/, '')}.` };
  if (url.username || url.password) return { refuse: 'The address holds a user name or password, which Trimates does not send.' };
  if (scrub(url.href, {}) !== url.href) return { refuse: 'The address holds what looks like a key or token, which Trimates does not send anywhere.' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: Address[];
  try {
    addresses = isIP(host) ? [{ address: host, family: isIP(host) as 4 | 6 }] : await resolveName(host);
  } catch {
    return { refuse: `${host} could not be found.` };
  }
  if (!addresses.length) return { refuse: `${host} could not be found.` };
  // Every address the name has, since a connection could go to any of them.
  const first = addresses[0]!;
  if (addresses.some((a) => isMetadata(a.address))) return { ask: 'metadata', address: first };
  if (addresses.some((a) => isLocal(a.address))) return { ask: 'local', address: first };
  return { address: first };
}

const origin = (url: URL) => `${url.protocol}//${url.host}`;

// The person's yes for an address on this computer or its network: once, for the session, or no.
// Read-only mode fetches nothing that needs a yes. Auto mode still asks: what the model fetches can come from
// a page it read, and a public page can redirect to a local one.
async function permitted(url: URL, kind: 'local' | 'metadata', ctx: ToolContext): Promise<boolean | 'declined' | 'read-only'> {
  const rule = origin(url);
  if (ctx.permit?.rules.mode === 'read-only') return 'read-only';
  if (kind === 'local' && ctx.permit?.rules.hasOrigin(rule)) return true;
  if (!ctx.permit) return false;
  const decision = await ctx.permit.ask({
    title: 'Fetch this address?',
    command: url.href,
    cwd: '',
    tier: kind === 'metadata' ? 3 : 2,
    ...(kind === 'metadata' ? { why: 'is a cloud metadata service, which hands out the machine’s credentials' } : { reason: 'It is on this computer or your local network, which Trimates only reads with your yes.', prefix: rule }),
  });
  if (decision === 'no') {
    ctx.permit.declined();
    return 'declined';
  }
  if (decision === 'always' && kind === 'local') ctx.permit.rules.addOrigin(rule);
  return true;
}

class Stop extends Error {}

async function fetchPage(start: URL, ctx: ToolContext): Promise<Fetched> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([ctx.signal, timeout]);
  let url = start;
  for (let hop = 0; ; hop++) {
    const c = await check(url);
    if ('refuse' in c) throw new Stop(c.refuse);
    if ('ask' in c) {
      const yes = await permitted(url, c.ask, ctx);
      if (yes === 'declined') throw new Stop(DECLINED);
      if (yes === 'read-only') throw new Stop(`${url.host} is on this computer or its local network, which Trimates does not fetch in read-only mode.`);
      if (!yes) throw new Stop(`${url.host} is on this computer or its local network, which Trimates only fetches with your yes.`);
    }
    let res: IncomingMessage;
    try {
      res = await once({ url, address: c.address }, signal);
    } catch (error) {
      if (timeout.aborted) throw new Stop(`No answer from ${url.host} within ${timeoutMs / 1000} seconds.`);
      if (ctx.signal.aborted) throw new Stop('Stopped.');
      throw new Stop(`Could not reach ${url.host}: ${(error as Error).message}`);
    }
    const status = res.statusCode ?? 0;
    const location = res.headers.location;
    if (status >= 300 && status < 400 && location) {
      res.resume();
      if (hop >= MAX_REDIRECTS) throw new Stop(`More than ${MAX_REDIRECTS} redirects, the last to ${location}.`);
      url = new URL(location, url);
      continue;
    }
    const [type = 'application/octet-stream', ...params] = String(res.headers['content-type'] ?? 'application/octet-stream')
      .split(';')
      .map((p) => p.trim());
    const charset = params.find((p) => /^charset=/i.test(p))?.slice(8).replace(/"/g, '');
    try {
      const { body, bytes, cut } = await readBody(res);
      return { status, type: type.toLowerCase(), ...(charset ? { charset } : {}), body, bytes, cut, url };
    } catch (error) {
      if (timeout.aborted) throw new Stop(`${url.host} took longer than ${timeoutMs / 1000} seconds to send the page.`);
      throw new Stop(`The page from ${url.host} could not be read: ${(error as Error).message}`);
    }
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });

// The readable text of a page: its title, then what a person would read, without scripts, styles,
// navigation, footers and drawings.
export function htmlToText(html: string): { title?: string; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  let t = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|nav|footer|svg|noscript|template|iframe|head|form|button|select)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(h[1-6])\b[^>]*>/gi, (_, h: string) => `\n\n${'#'.repeat(Number(h[1]))} `)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|main|header|aside|ul|ol|table|tr|blockquote|pre|figure|figcaption|dl|dt|dd|h[1-6])\b[^>]*>/gi, '\n\n')
    .replace(/<\/?(td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  t = decode(t)
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const named = title && decode(title).replace(/\s+/g, ' ').trim();
  return { ...(named ? { title: named } : {}), text: t };
}

const cap = (text: string) => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n[cut at ${MAX_CHARS} of ${text.length} characters]` : text);

function decodeText(body: Buffer, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

const TEXTUAL = /^(text\/|application\/(json|xml|xhtml\+xml|javascript|ld\+json|rss\+xml|atom\+xml|x-ndjson)|[^/]+\/[^;]+\+(json|xml)$)/;

// What the model reads of a page, and the lines Ctrl+O opens.
export function render(page: Fetched): { output: string; detail: string[] } {
  const head = [`URL: ${page.url.href}`, `Status: ${page.status} ${STATUS_CODES[page.status] ?? ''}`.trimEnd()];
  if (page.cut) head.push(`Only the first ${size(MAX_BYTES)} were read.`);
  if (!TEXTUAL.test(page.type)) {
    const note = `Binary content: ${page.type}, ${size(page.bytes)}. Trimates does not read it.`;
    return { output: [...head, '', note].join('\n'), detail: [note] };
  }
  const raw = decodeText(page.body, page.charset);
  let body: string;
  let title: string | undefined;
  if (page.type === 'text/html' || page.type === 'application/xhtml+xml') {
    const r = htmlToText(raw);
    title = r.title;
    body = r.text;
  } else if (/json/.test(page.type)) {
    try {
      body = JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      body = raw;
    }
  } else body = raw;
  const capped = cap(body);
  return { output: [...(title ? [`Title: ${title}`] : []), ...head, '', capped].join('\n'), detail: capped.split('\n') };
}

const where = (url: URL) => `${url.host}${url.pathname === '/' && !url.search ? '' : url.pathname}${url.search}`;

export const webFetch: Tool = {
  spec: {
    name: 'web_fetch',
    description:
      'Fetch a web page or API by its http(s) address and read it as text: HTML becomes readable text with its title, JSON is formatted, other text comes as it is, and a binary file is only described. Follows up to 5 redirects; gives up after 10 seconds. Addresses on this computer or its local network ask the user first.',
    parameters: { type: 'object', properties: { url: { type: 'string', description: 'The full address, starting with http:// or https://.' } }, required: ['url'] },
  },
  label: (input) => {
    try {
      return { verb: 'Fetching', target: where(new URL(String(input.url))) };
    } catch {
      return { verb: 'Fetching', target: String(input.url ?? '') };
    }
  },
  async run(input, ctx): Promise<ToolOutcome> {
    const text = typeof input.url === 'string' ? input.url.trim() : '';
    let url: URL;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    } catch {
      return failed('Fetched', text, `That is not a web address: ${text}`);
    }
    let page: Fetched;
    try {
      page = await fetchPage(url, ctx);
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      const declined = error.message === DECLINED;
      return { output: error.message, isError: true, failed: true, verb: declined ? 'Declined' : 'Fetched', target: where(url), summary: declined ? 'You said no' : error.message, detail: [] };
    }
    const { output, detail } = render(page);
    const bad = page.status >= 400;
    return {
      output,
      ...(bad ? { isError: true, failed: true } : {}),
      verb: 'Fetched',
      target: where(page.url),
      summary: `${size(page.bytes)} · ${page.status} ${STATUS_CODES[page.status] ?? ''}`.trimEnd(),
      detail,
    };
  },
};

export type SearchResult = { title: string; url: string; snippet?: string };
export const SEARCH_RESULTS = 5;
const MAX_SEARCH_RESULTS = 10;

// Where each search service lives; a test points them at its own server.
const SEARCH_ENDPOINTS = {
  brave: 'https://api.search.brave.com/res/v1/web/search',
  tavily: 'https://api.tavily.com/search',
  duckduckgoLite: 'https://lite.duckduckgo.com/lite/',
  duckduckgo: 'https://html.duckduckgo.com/html/',
};
let endpoints = { ...SEARCH_ENDPOINTS };
export function setSearchEndpoints(next?: Partial<typeof SEARCH_ENDPOINTS>) {
  endpoints = { ...SEARCH_ENDPOINTS, ...next };
}

class SearchFailed extends Error {}

async function getJson(url: string, init: RequestInit, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { ...init, signal, headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...init.headers } });
  if (res.status === 401 || res.status === 403) throw new SearchFailed('the search service did not accept its key');
  if (res.status === 429) throw new SearchFailed('the search service is limiting requests for now');
  if (!res.ok) throw new SearchFailed(`the search service answered ${res.status}`);
  return res.json();
}

async function brave(query: string, count: number, key: string, signal: AbortSignal): Promise<SearchResult[]> {
  const url = `${endpoints.brave}?${new URLSearchParams({ q: query, count: String(count) })}`;
  const data = (await getJson(url, { headers: { 'x-subscription-token': key } }, signal)) as { web?: { results?: { title?: string; url?: string; description?: string }[] } };
  return (data.web?.results ?? []).flatMap((r) => (r.url ? [{ title: htmlToText(r.title ?? r.url).text, url: r.url, ...(r.description ? { snippet: htmlToText(r.description).text } : {}) }] : []));
}

async function tavily(query: string, count: number, key: string, signal: AbortSignal): Promise<SearchResult[]> {
  const data = (await getJson(endpoints.tavily, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, max_results: count }) }, signal)) as {
    results?: { title?: string; url?: string; content?: string }[];
  };
  return (data.results ?? []).flatMap((r) => (r.url ? [{ title: r.title ?? r.url, url: r.url, ...(r.content ? { snippet: r.content } : {}) }] : []));
}

// DuckDuckGo's pages for browsers without JavaScript: no key, but either may refuse automated clients at
// any time, so the light one goes first and the other is tried when it refuses.
export function parseDuckDuckGo(html: string, count: number): SearchResult[] {
  const results: SearchResult[] = [];
  // The light page puts href before class and quotes with ', the other the other way round.
  const links = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].filter((m) => /class=["'][^"']*(result__a|result-link)\b/.test(m[1]!));
  const snippets = [...html.matchAll(/<(a|td)\b[^>]*class=["'][^"']*result(?:__|-)snippet[^"']*["'][^>]*>([\s\S]*?)<\/\1>/g)];
  for (const [i, m] of links.entries()) {
    // A result's extract comes after its link and before the next one; some results have none.
    const next = links[i + 1]?.index ?? html.length;
    const extract = snippets.find((x) => x.index! > m.index! && x.index! < next);
    const attr = /href=(?:"([^"]+)"|'([^']+)')/.exec(m[1]!);
    if (!attr) continue;
    let href = decode(attr[1] ?? attr[2]!);
    // Results link through DuckDuckGo; the address itself is in uddg.
    const through = /[?&]uddg=([^&]+)/.exec(href);
    if (through) href = decodeURIComponent(through[1]!);
    if (href.startsWith('//')) href = `https:${href}`;
    if (!/^https?:\/\//.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue;
    results.push({ title: htmlToText(m[2]!).text, url: href, ...(extract ? { snippet: htmlToText(extract[2]!).text } : {}) });
    if (results.length >= count) break;
  }
  return results;
}

async function duckduckgoPage(url: string, init: RequestInit, count: number, signal: AbortSignal): Promise<SearchResult[]> {
  // Without asking for HTML in a language, as every browser does, the pages answer with a refusal.
  const res = await fetch(url, { ...init, signal, headers: { 'user-agent': USER_AGENT, accept: 'text/html', 'accept-language': 'en', ...init.headers } });
  if (!res.ok) throw new SearchFailed(`DuckDuckGo answered ${res.status}`);
  const html = await res.text();
  const results = parseDuckDuckGo(html, count);
  if (!results.length && /anomaly|captcha|unusual traffic/i.test(html)) throw new SearchFailed('DuckDuckGo is refusing automated searches for now');
  return results;
}

async function duckduckgo(query: string, count: number, signal: AbortSignal): Promise<SearchResult[]> {
  try {
    return await duckduckgoPage(`${endpoints.duckduckgoLite}?${new URLSearchParams({ q: query })}`, {}, count, signal);
  } catch (error) {
    if (!(error instanceof SearchFailed)) throw error;
    return duckduckgoPage(endpoints.duckduckgo, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ q: query }).toString() }, count, signal);
  }
}

const UNAVAILABLE = 'Set BRAVE_API_KEY or TAVILY_API_KEY to search with one of those services, or use web_fetch on an address you know.';

export const webSearch: Tool = {
  spec: {
    name: 'web_search',
    description: 'Search the web and get the top results: title, address and a short extract of each. Read a result in full with web_fetch. The query leaves this computer, so never put private details in it.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'What to search for, as you would type it into a search engine.' }, count: { type: 'number', description: `How many results, 1 to ${MAX_SEARCH_RESULTS}; ${SEARCH_RESULTS} if left out.` } },
      required: ['query'],
    },
  },
  label: (input) => ({ verb: 'Searching', target: `"${String(input.query ?? '')}"` }),
  async run(input, ctx): Promise<ToolOutcome> {
    const asked = typeof input.query === 'string' ? input.query.trim() : '';
    if (!asked) return failed('Searched', '""', 'The search needs a query.');
    // Nothing that looks like a key leaves in a query; what is left is still searched.
    const query = scrub(asked, ctx.env);
    const target = `"${query}"`;
    const count = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Math.floor(Number(input.count) || SEARCH_RESULTS)));
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
    const service = ctx.env.BRAVE_API_KEY ? 'Brave' : ctx.env.TAVILY_API_KEY ? 'Tavily' : 'DuckDuckGo';
    let results: SearchResult[];
    try {
      results =
        service === 'Brave' ? await brave(query, count, ctx.env.BRAVE_API_KEY!, signal) : service === 'Tavily' ? await tavily(query, count, ctx.env.TAVILY_API_KEY!, signal) : await duckduckgo(query, count, signal);
    } catch (error) {
      const why = error instanceof SearchFailed ? error.message : ctx.signal.aborted ? 'stopped' : signal.aborted ? `no answer within ${timeoutMs / 1000} seconds` : `${service} could not be reached`;
      return failed('Searched', target, `Web search is unavailable: ${why}. ${service === 'DuckDuckGo' ? UNAVAILABLE : ''}`.trim());
    }
    results = results.slice(0, count);
    const output = results.length
      ? [`${results.length} results from ${service} for ${target}${query !== asked ? ' (something that looked like a key was taken out of the query)' : ''}:`, ...results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet.slice(0, 300)}` : ''}`)].join('\n')
      : `No results from ${service} for ${target}.`;
    return { output, verb: 'Searched', target, summary: `${results.length} result${results.length === 1 ? '' : 's'}`, detail: results.map((r) => `${r.url} · ${r.title}`) };
  },
};

export const WEB_TOOLS: Tool[] = [webFetch, webSearch];
