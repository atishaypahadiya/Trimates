import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runTool } from './index.js';
import { type Decision, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';
import { htmlToText, isLocal, MAX_BYTES, plain, setNetwork } from './web.js';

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
for (let i = 0; i < 7; i++) routes[`/hop${i}`] = (_q, r) => r.writeHead(301, { location: `/hop${i + 1}` }).end();
routes['/hop3'] = (_q, r) => r.writeHead(200, { 'content-type': 'text/plain' }).end('arrived');

const routed: string[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url!);
    (routes[req.url!] ?? ((_q: IncomingMessage, r: ServerResponse) => r.writeHead(404).end()))(req, res);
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
    expect(rules.list()).toEqual(['http://intranet.test']);
  });

  it('warns in red about a cloud metadata service, and never makes it a rule', async () => {
    network();
    const { ctx, asked, rules } = context('always');
    await fetchUrl('http://metadata.test/latest/', ctx);
    expect(asked[0]).toMatchObject({ tier: 3, why: expect.stringMatching(/cloud metadata service/) });
    expect(asked[0]!.prefix).toBeUndefined();
    expect(rules.list()).toEqual([]);
  });

  it('connects to the address it checked, not whatever the name says next', async () => {
    network();
    await fetchUrl('http://site.test/notes.txt');
    expect(routed).toEqual(['93.184.216.34']);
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
