import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';
import { htmlToText, isLocal, MAX_BYTES, plain, setNetwork, setSearchEndpoints } from './web.js';

const PAGE = `<!doctype html><html><head><title>Shop &amp; Co</title><script>var secret = 1</script><style>body{}</style></head>
<body><nav>Home | About</nav><h1>Welcome</h1><p>We sell <b>tea</b> &mdash; and cups.</p><svg><text>logo</text></svg>
<ul><li>Green</li><li>Black</li></ul><footer>© 2026</footer></body></html>`;

let server: Server;
let port: number;
const hits: string[] = [];
const routes: Record<string, (req: IncomingMessage, res: ServerResponse) => void> = {
  '/': (_q, r) => r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE),
  '/data.json': (_q, r) => r.writeHead(200, { 'content-type': 'application/json' }).end('{"a":1,"b":[2,3]}'),
  '/notes.txt': (_q, r) => r.writeHead(200, { 'content-type': 'text/plain' }).end('plain notes\n'),
  '/logo.png': (_q, r) => r.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(3000)),
  '/zipped': (_q, r) => r.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' }).end(gzipSync('unzipped text')),
  '/big': (_q, r) => r.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(MAX_BYTES + 5000)),
  '/missing': (_q, r) => r.writeHead(404, { 'content-type': 'text/plain' }).end('not here'),
  '/slow': () => {},
  '/to-intranet': (_q, r) => r.writeHead(302, { location: 'http://intranet.test/' }).end(),
};
const DDG = `<div class="result"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Ftea.example%2Fgreen&amp;rut=x">Green <b>tea</b></a>
<a class="result__snippet" href="x">All about green tea.</a></div>
<div class="result"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">An ad</a></div>
<div class="result"><a class="result__a" href="https://cups.example/">Cups &amp; mugs</a><a class="result__snippet" href="y">Cups.</a></div>`;
const seen: { url: string; headers: IncomingMessage['headers']; body: string }[] = [];
const record = (req: IncomingMessage, then: (body: string) => void) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    seen.push({ url: req.url!, headers: req.headers, body });
    then(body);
  });
};
routes['/ddg'] = (q, r) => record(q, () => r.writeHead(200, { 'content-type': 'text/html' }).end(DDG));
const LITE = `<table><tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fen%2Fabout%2Freleases&amp;rut=x" class='result-link'>Node.js — Releases</a></td></tr>
<tr><td class='result-snippet'>Major versions enter <b>Current</b> status.</td></tr>
<tr><td><a rel="nofollow" href="https://github.com/nodejs/Release" class='result-link'>nodejs/Release</a></td></tr></table>`;
routes['/ddg-lite'] = (q, r) => record(q, () => r.writeHead(200, { 'content-type': 'text/html' }).end(LITE));
routes['/ddg-blocked'] = (q, r) => record(q, () => r.writeHead(200, { 'content-type': 'text/html' }).end('<p>Unusual traffic from your network</p>'));
routes['/tavily'] = (q, r) => record(q, () => r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ results: [{ title: 'Tea', url: 'https://tea.example/', content: 'About tea.' }] })));
routes['/tavily-denied'] = (q, r) => record(q, () => r.writeHead(401).end());

for (let i = 0; i < 7; i++) routes[`/hop${i}`] = (_q, r) => r.writeHead(301, { location: `/hop${i + 1}` }).end();
routes['/hop3'] = (_q, r) => r.writeHead(200, { 'content-type': 'text/plain' }).end('arrived');

const routed: string[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url!);
    (routes[req.url!.split('?')[0]!] ?? ((_q: IncomingMessage, r: ServerResponse) => r.writeHead(404).end()))(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  setNetwork({});
});
afterEach(() => {
  hits.length = 0;
  routed.length = 0;
  seen.length = 0;
  setSearchEndpoints();
});

// site.test is on the internet; intranet.test and metadata.test are not. Every address really goes to the test server.
function network(timeoutMs?: number) {
  const names: Record<string, string> = { 'site.test': '93.184.216.34', 'intranet.test': '10.0.0.5', 'metadata.test': '169.254.169.254', 'both.test': '93.184.216.35' };
  setNetwork({
    resolve: async (host) => (host === 'both.test' ? [{ address: '93.184.216.35', family: 4 }, { address: '192.168.1.9', family: 4 }] : names[host] ? [{ address: names[host]!, family: 4 }] : Promise.reject(new Error('ENOTFOUND'))),
    route: (address) => (routed.push(address), { address: '127.0.0.1', port }),
    ...(timeoutMs ? { timeoutMs } : {}),
  });
}

function context(answer?: Decision, signal = new AbortController().signal) {
  const asked: PermissionRequest[] = [];
  let declined = 0;
  const rules = new SessionRules();
  const ctx: ToolContext = { cwd: '/', home: '/Users/someone', setCwd: () => {}, signal, env: {}, ...(answer ? { permit: { rules, ask: async (r) => (asked.push(r), answer), declined: () => declined++ } } : {}) };
  return { ctx, asked, rules, declined: () => declined };
}
const search = (input: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) => runTool({ id: 's', name: 'web_search', input }, { ...context().ctx, env });
const fetchUrl = (url: string, ctx = context().ctx) => runTool({ id: 'c', name: 'web_fetch', input: { url } }, ctx);

describe('web_fetch', () => {
  it('reads a page as its title and text, without scripts, styles, navigation, footers or drawings', async () => {
    network();
    const { outcome, forModel } = await fetchUrl('http://site.test/');
    expect(outcome).toMatchObject({ verb: 'Fetched', target: 'site.test', summary: expect.stringMatching(/^\d+ B · 200 OK$/) });
    expect(forModel).toContain('Title: Shop & Co\nURL: http://site.test/\nStatus: 200 OK');
    expect(forModel).toContain('# Welcome\n\nWe sell tea — and cups.\n\n- Green\n- Black');
    for (const gone of ['secret', 'body{}', 'Home | About', 'logo', '© 2026']) expect(forModel).not.toContain(gone);
  });

  it('formats JSON, keeps plain text, unzips, and only describes a binary file', async () => {
    network();
    expect((await fetchUrl('http://site.test/data.json')).forModel).toContain('{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}');
    expect((await fetchUrl('http://site.test/notes.txt')).forModel).toContain('plain notes');
    expect((await fetchUrl('http://site.test/zipped')).forModel).toContain('unzipped text');
    const png = await fetchUrl('http://site.test/logo.png');
    expect(png.forModel).toContain('Binary content: image/png, 2.9 KB. Trimates does not read it.');
    expect(png.outcome).toMatchObject({ target: 'site.test/logo.png', summary: '2.9 KB · 200 OK' });
  });

  it('follows up to five redirects, and names the page it ended on', async () => {
    network();
    const ok = await fetchUrl('http://site.test/hop0');
    expect(ok.outcome.target).toBe('site.test/hop3');
    expect(ok.forModel).toContain('URL: http://site.test/hop3');
    routes['/hop3'] = (_q, r) => r.writeHead(301, { location: '/hop4' }).end();
    const far = await fetchUrl('http://site.test/hop0');
    routes['/hop3'] = (_q, r) => r.writeHead(200, { 'content-type': 'text/plain' }).end('arrived');
    expect(far.outcome.failed).toBe(true);
    expect(far.forModel).toMatch(/^More than 5 redirects/);
  });

  it('cuts a page at 2 MB, and says so', async () => {
    network();
    const { forModel, outcome } = await fetchUrl('http://site.test/big');
    expect(forModel).toContain('Only the first 2.0 MB were read.');
    expect(forModel).toMatch(/\[cut at 12000 of \d+ characters\]/);
    expect(outcome.summary).toBe('2.0 MB · 200 OK');
  });

  it('marks an error status as failed, and keeps what the server said', async () => {
    network();
    const { outcome, forModel } = await fetchUrl('http://site.test/missing');
    expect(outcome).toMatchObject({ failed: true, summary: '8 B · 404 Not Found' });
    expect(forModel).toContain('not here');
  });

  it('gives up after its time, and stops on Escape', async () => {
    network(300);
    expect((await fetchUrl('http://site.test/slow')).forModel).toBe('No answer from site.test within 0.3 seconds.');
    network();
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 100);
    expect((await fetchUrl('http://site.test/slow', context(undefined, abort.signal).ctx)).forModel).toBe('Stopped.');
  });

  it('never fetches file, ftp or other schemes, a user and password, or a key in the address', async () => {
    network();
    for (const url of ['file:///etc/passwd', 'ftp://site.test/x', 'gopher://site.test/']) expect((await fetchUrl(url)).forModel).toMatch(/^Only http and https addresses can be fetched/);
    expect((await fetchUrl('https://me:pw@site.test/')).forModel).toMatch(/user name or password/);
    const key = ['sk', 'ant', 'api03', 'A'.repeat(30)].join('-');
    expect((await fetchUrl(`https://site.test/?k=${key}`)).forModel).toMatch(/looks like a key or token/);
    expect(hits).toEqual([]);
  });

  it('asks before reaching this computer or its network, however it is named or redirected to', async () => {
    network();
    for (const url of ['http://127.0.0.1/', 'http://localhost.test/', 'http://intranet.test/', 'http://[::1]/', 'http://both.test/', 'http://site.test/to-intranet']) {
      const { ctx, asked } = context('no');
      const r = await fetchUrl(url, ctx);
      if (url.includes('localhost.test')) {
        expect(r.forModel).toBe('localhost.test could not be found.');
        continue;
      }
      expect(asked, url).toHaveLength(1);
      expect(asked[0]).toMatchObject({ title: 'Fetch this address?', tier: 2, prefix: expect.stringMatching(/^http:\/\//) });
      expect(r.outcome).toMatchObject({ verb: 'Declined', summary: 'You said no' });
    }
    expect(hits).toEqual(['/to-intranet']);
    const none = await fetchUrl('http://intranet.test/');
    expect(none.forModel).toMatch(/only fetches with your yes/);
  });

  it('fetches a local address once allowed, and for the session when asked not to ask again', async () => {
    network();
    const { ctx, asked, rules } = context('always');
    expect((await fetchUrl('http://intranet.test/notes.txt', ctx)).forModel).toContain('plain notes');
    expect((await fetchUrl('http://intranet.test/data.json', ctx)).forModel).toContain('"a": 1');
    expect(asked).toHaveLength(1);
    expect(rules.listOrigins()).toEqual(['http://intranet.test']);
    // An address the person allowed is never a command allowed: a repository can hold ./http:/intranet.test.
    expect(rules.list()).toEqual([]);
    expect(rules.allows('http://intranet.test --wipe', { cwd: '/tmp', home: '/nowhere' })).toBe(false);
  });

  it('warns in red about a cloud metadata service, and never makes it a rule', async () => {
    network();
    const { ctx, asked, rules } = context('always');
    await fetchUrl('http://metadata.test/latest/', ctx);
    expect(asked[0]).toMatchObject({ tier: 3, why: expect.stringMatching(/cloud metadata service/) });
    expect(asked[0]!.prefix).toBeUndefined();
    expect(rules.listOrigins()).toEqual([]);
  });

  it('connects to the address it checked, not whatever the name says next', async () => {
    network();
    await fetchUrl('http://site.test/notes.txt');
    expect(routed).toEqual(['93.184.216.34']);
  });
});

describe('web_fetch in the modes shift+tab cycles', () => {
  it('auto still asks before a local address, even one a public page redirects to, and before a metadata service', async () => {
    network();
    const local = context('no');
    local.rules.mode = 'auto';
    await fetchUrl('http://intranet.test/notes.txt', local.ctx);
    await fetchUrl('http://site.test/to-intranet', local.ctx);
    expect(local.asked).toMatchObject([{ tier: 2, command: 'http://intranet.test/notes.txt' }, { tier: 2, command: 'http://intranet.test/' }]);
    const metadata = context('no');
    metadata.rules.mode = 'auto';
    await fetchUrl('http://metadata.test/', metadata.ctx);
    expect(metadata.asked).toMatchObject([{ tier: 3 }]);
  });

  it('takes all of link-local, and Oracle cloud\'s address, for a metadata service', async () => {
    for (const [name, ip] of [['linklocal.test', '169.254.1.1'], ['oracle.test', '192.0.0.192']]) {
      setNetwork({ resolve: async (host) => (host === name ? [{ address: ip!, family: 4 }] : []), route: () => ({ address: '127.0.0.1', port }) });
      const { ctx, asked } = context('no');
      await fetchUrl(`http://${name}/`, ctx);
      expect(asked, ip).toMatchObject([{ tier: 3 }]);
    }
  });

  it('read-only fetches nothing local, even an address allowed earlier, and asks nothing', async () => {
    network();
    const { ctx, asked, rules, declined } = context('once');
    rules.addOrigin('http://intranet.test');
    rules.mode = 'read-only';
    const { outcome, forModel } = await fetchUrl('http://intranet.test/notes.txt', ctx);
    expect(outcome.failed).toBe(true);
    expect(forModel).toContain('read-only mode');
    expect(asked).toEqual([]);
    expect(declined()).toBe(0);
    expect((await fetchUrl('http://site.test/', ctx)).outcome.failed).toBeFalsy();
  });
});

describe('web_search', () => {
  const at = (path: string) => `http://127.0.0.1:${port}${path}`;

  it("searches DuckDuckGo's light page without a key", async () => {
    setSearchEndpoints({ duckduckgoLite: at('/ddg-lite') });
    const { outcome, forModel } = await search({ query: 'node.js releases' });
    expect(outcome.detail).toEqual(['https://nodejs.org/en/about/releases · Node.js — Releases', 'https://github.com/nodejs/Release · nodejs/Release']);
    expect(forModel).toContain('Node.js — Releases\n   https://nodejs.org/en/about/releases\n   Major versions enter Current status.\n2. nodejs/Release');
    expect(seen[0]!.url).toBe('/ddg-lite?q=node.js+releases');
  });

  it('turns to the other DuckDuckGo page when the light one refuses, with real addresses and no ads', async () => {
    setSearchEndpoints({ duckduckgoLite: at('/ddg-blocked'), duckduckgo: at('/ddg') });
    const { outcome, forModel } = await search({ query: 'green tea' });
    expect(outcome).toMatchObject({ verb: 'Searched', target: '"green tea"', summary: '2 results', detail: ['https://tea.example/green · Green tea', 'https://cups.example/ · Cups & mugs'] });
    expect(forModel).toBe('2 results from DuckDuckGo for "green tea":\n1. Green tea\n   https://tea.example/green\n   All about green tea.\n2. Cups & mugs\n   https://cups.example/\n   Cups.');
    expect(seen[1]!.body).toBe('q=green+tea');
  });

  it('uses Brave or Tavily when there is a key, and sends the key only there', async () => {
    const brave = await new Promise<string>((resolve) => {
      routes['/brave'] = (q, r) => record(q, () => (resolve(q.url!), r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ web: { results: [{ title: '<strong>Tea</strong>', url: 'https://tea.example/', description: 'All <strong>tea</strong>.' }] } }))));
      setSearchEndpoints({ brave: at('/brave') });
      void search({ query: 'tea', count: 3 }, { BRAVE_API_KEY: 'brave-test-value' }).then((r) => expect(r.forModel).toContain('1. Tea\n   https://tea.example/\n   All tea.'));
    });
    expect(brave).toBe('/brave?q=tea&count=3');
    expect(seen.at(-1)!.headers['x-subscription-token']).toBe('brave-test-value');
    setSearchEndpoints({ tavily: at('/tavily') });
    const t = await search({ query: 'tea' }, { TAVILY_API_KEY: 'tavily-test-value' });
    expect(t.forModel).toMatch(/^1 results from Tavily/);
    expect(seen.at(-1)!.headers.authorization).toBe('Bearer tavily-test-value');
    expect(JSON.parse(seen.at(-1)!.body)).toEqual({ query: 'tea', max_results: 5 });
  });

  it('takes anything key-shaped out of the query before it leaves', async () => {
    setSearchEndpoints({ duckduckgoLite: at('/ddg-lite') });
    const key = ['sk', 'ant', 'api03', 'B'.repeat(30)].join('-');
    const { forModel } = await search({ query: `why does ${key} fail` });
    expect(seen[0]!.url).not.toContain('BBBB');
    expect(forModel).toContain('something that looked like a key was taken out of the query');
  });

  it('fails cleanly, and says what would help', async () => {
    setSearchEndpoints({ duckduckgoLite: at('/ddg-blocked'), duckduckgo: at('/ddg-blocked'), tavily: at('/tavily-denied') });
    const blocked = await search({ query: 'tea' });
    expect(blocked.outcome).toMatchObject({ failed: true, summary: expect.stringMatching(/^Web search is unavailable: DuckDuckGo is refusing automated searches for now\. Set BRAVE_API_KEY or TAVILY_API_KEY/) });
    expect((await search({ query: 'tea' }, { TAVILY_API_KEY: 'x' })).forModel).toBe('Web search is unavailable: the search service did not accept its key.');
    setSearchEndpoints({ duckduckgoLite: 'http://127.0.0.1:1/', duckduckgo: 'http://127.0.0.1:1/' });
    expect((await search({ query: 'tea' })).forModel).toMatch(/^Web search is unavailable: DuckDuckGo could not be reached/);
  });
});

describe('the parts', () => {
  it('knows local addresses in both families', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd12::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1']) expect(isLocal(ip), ip).toBe(true);
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111', '::ffff:8.8.8.8']) expect(isLocal(ip), ip).toBe(false);
  });

  it('finds the IPv4 address inside any IPv6 spelling of it', () => {
    for (const ip of ['::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', '64:ff9b::169.254.169.254']) expect(plain(ip), ip).toBe('169.254.169.254');
    expect(plain('2606:4700::1111')).toBe('2606:4700::1111');
    for (const ip of ['::ffff:a00:1', '64:ff9b::7f00:1']) expect(isLocal(ip), ip).toBe(true);
  });

  it('warns about the metadata service under an IPv6 spelling too', async () => {
    setNetwork({ resolve: async () => [{ address: '::ffff:a9fe:a9fe', family: 6 }], route: () => ({ address: '127.0.0.1', port }) });
    const { ctx, asked } = context('no');
    await fetchUrl('http://sneaky.test/', ctx);
    expect(asked[0]).toMatchObject({ tier: 3 });
  });

  it('turns entities and blocks into plain text', () => {
    expect(htmlToText('<p>a&nbsp;&#x41;&#66;&quot;</p><p>next</p>')).toEqual({ text: 'a AB"\n\nnext' });
  });
});
