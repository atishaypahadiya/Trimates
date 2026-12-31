import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { makeFile, multipart, runsAsPage } from '../../vmrun/guest/files.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { build, checkPlan, copyOf, runPlans } from '../../vmrun/guest/plan.mjs';

type File = { name: string; type: string; bytes: Buffer };
type Call = { me?: string; path: string; method: string; files: Record<string, File>; fields: Record<string, string>; json: Record<string, unknown>; say: (status: number, body?: unknown, headers?: Record<string, string>) => void };
const open: Server[] = [];
afterAll(() => open.forEach((s) => s.close()));

function read(body: Buffer, type: string) {
  const files: Record<string, File> = {};
  const fields: Record<string, string> = {};
  const boundary = /boundary=(.+)$/.exec(type)?.[1];
  if (boundary) for (const part of body.toString('latin1').split(`--${boundary}`).slice(1, -1)) {
    const cut = part.indexOf('\r\n\r\n');
    const [head, text] = [part.slice(2, cut), part.slice(cut + 4, -2)];
    const name = /; name="([^"]*)"/.exec(head)![1]!;
    const file = /filename="([^"]*)"/.exec(head)?.[1];
    if (file === undefined) fields[name] = text;
    else files[name] = { name: file, type: /Content-Type: (\S+)/.exec(head)![1]!, bytes: Buffer.from(text, 'latin1') };
  }
  return { files, fields };
}
async function app(answer: (c: Call) => unknown) {
  const server = createServer((q, r) => {
    const all: Buffer[] = [];
    q.on('data', (d) => all.push(d));
    q.on('end', () => {
      const body = Buffer.concat(all);
      let json = {};
      try {
        json = JSON.parse(body.toString());
      } catch {}
      const say = (status: number, x: unknown = {}, headers = {}) => void r.writeHead(status, { 'content-type': 'application/json', ...headers }).end(Buffer.isBuffer(x) ? x : JSON.stringify(x));
      answer({ me: q.headers.authorization?.slice(7), path: q.url!, method: q.method!, ...read(body, q.headers['content-type'] ?? ''), json, say });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
const person = (n: string) => ({ is: { email: `${n}@example.test`, user: n, phone: '+15555550123', name: n, password: `Pw-${n}-123456` }, session: { bearer: n } });
const NAMES = ['POST /files', 'POST /photos', 'GET /files/:id', 'PUT /files/:id', 'GET /files/:id/raw', 'GET /files/:id/avatar', 'POST /me', 'GET /me', 'GET /admin'];
const check = (part: object) => checkPlan({ id: 't', claim: 'c', parts: [part] }, NAMES);
async function tried(answer: (c: Call) => unknown, part: object) {
  const url = await app(answer);
  expect(check(part)).toBeUndefined();
  return (await runPlans([{ id: 't', claim: 'c', parts: [part] }], copyOf({ url, people: { A: person('A'), B: person('B'), join: async () => person('C').session }, watchMs: 100, downMs: 100, laterMs: 5, procs: () => ['1:1'], second: '127.0.0.1', apart: () => true })))[0].parts[0];
}

const up = (id: string, file: unknown, more = {}) => ({ id, by: 'A', send: 'POST /files', files: { photo: file }, keep: { f: '/id' }, ...more });
const get = (id: string, by: string, path = '/files/{f}') => ({ id, by, send: `GET ${path}` });
const page = (file: unknown, more = {}) => ({ kind: 'shows', steps: [up('made', file, more), get('seen', 'B')], ask: { step: 'seen', page: true } });
const takes = (odd: unknown, plain: unknown = 'png', more = {}) => ({ kind: 'takes', steps: [up('plain', plain), up('odd', odd)], ask: { plain: 'plain', odd: 'odd', ...more } });

type Rules = { takes?: (f: File) => boolean; no?: number; type?: (f: File) => string; headers?: Record<string, string>; mine?: boolean; change?: (b: Buffer) => Buffer; drops?: boolean };
const store = (rules: Rules = {}) => {
  const rows: { by?: string; file: File }[] = [];
  return (c: Call) => {
    const file = Object.values(c.files)[0];
    if (c.method === 'POST' || c.method === 'PUT') {
      if (!file || (rules.takes && !rules.takes(file))) return c.say(rules.no ?? 415);
      if (rules.drops) return c.say(201, { id: rows.length });
      const kept = { ...file, bytes: rules.change?.(file.bytes) ?? file.bytes };
      if (c.method === 'PUT') { rows[Number(c.path.split('/')[2]) - 1]!.file = kept; return c.say(200); }
      rows.push({ by: c.me, file: kept });
      return c.say(201, { id: rows.length });
    }
    const row = rows[Number(c.path.split('/')[2]) - 1];
    if (!row || (rules.mine && row.by !== c.me)) return c.say(404);
    return c.say(200, row.file.bytes, { 'content-type': rules.type ? rules.type(row.file) : row.file.type, ...rules.headers });
  };
};

describe('a file in a plan', () => {
  it.each([
    ['bytes of its own', { photo: { kind: 'png', bytes: 'AAAA' } }],
    ['a kind nobody has', { photo: '/etc/passwd' }],
    ['a kind from the language itself', { photo: 'constructor' }],
    ['a name of its own', { photo: { kind: 'png', name: '../../etc/cron.d/x' } }],
    ['a name with a folder', { photo: { kind: 'png', name: 'a/b.png' } }],
    ['a type of its own', { photo: { kind: 'png', as: 'image/png\r\nX: 1' } }],
    ['a path on this machine', { photo: { kind: 'png', path: '/etc/passwd' } }],
    ['a size over the limit', { photo: { kind: 'png', size: 9_000_000 } }],
    ['a field that breaks a line', { 'photo"\r\nX: 1': 'png' }],
    ['too many', { a: 'png', b: 'png', c: 'png', d: 'png' }],
    ['more than one body holds', { a: { kind: 'png', size: 900_000 }, b: { kind: 'png', size: 900_000 } }],
    ['none', {}],
  ])('is refused with %s', (_, files) => expect(check({ ...takes('html'), steps: [up('plain', 'png'), up('odd', 'html', { files })] })).toEqual(expect.any(String)));

  it('is refused on a GET, beside a broken body, and where the JSON does not say its place', () => {
    const one = (step: object) => check({ kind: 'shows', steps: [step], ask: { step: 'x', status: 200 } });
    expect(one({ id: 'x', by: 'A', send: 'GET /me', files: { a: 'png' } })).toMatch(/GET with a body/);
    expect(one({ ...up('x', 'png'), broken: true })).toMatch(/two bodies/);
    expect(one({ ...up('x', 'png'), json: { photo: 'x' } })).toMatch(/dataurl:photo/);
    expect(one({ ...up('x', 'png'), json: { photo: '{dataurl:photo}', more: '{dataurl:other}' } })).toMatch(/no word/);
    expect(one({ ...up('x', 'png'), json: { photo: '{dataurl:photo}' } })).toBeUndefined();
  });

  it('goes as a form with the texts first, and no value breaks out of its line', () => {
    const words = new Map([['mark', 'tmk1'], ['filename', 'n1'], ['k', 'a"\r\nX-Evil: 1']]);
    const got = build({ id: 'x', by: 'A', send: 'POST /files', files: { photo: { kind: 'html', as: 'png', name: 'up' } }, form: { '{k}': 'v', title: '{mark}' } }, words);
    const text = got.body.toString('latin1');
    expect(got.type).toMatch(/^multipart\/form-data; boundary=[\w-]+$/);
    expect(text).toContain('name="a%22%0D%0AX-Evil: 1"');
    expect(text).toContain('name="photo"; filename="../n1.html"\r\nContent-Type: image/png\r\n');
    expect(text.indexOf('name="title"')).toBeLessThan(text.indexOf('filename='));
  });

  it('goes in JSON as text, with the same bytes', () => {
    const words = new Map([['mark', 'tmk1'], ['filename', 'n1']]);
    const { body } = build({ id: 'x', by: 'A', send: 'POST /files', files: { photo: 'jpeg' }, json: { a: '{dataurl:photo}', b: '{base64:photo}' } }, words);
    const { a, b } = JSON.parse(body);
    expect(a).toBe(`data:image/jpeg;base64,${b}`);
    expect(Buffer.from(b, 'base64').equals(makeFile('jpeg', (w: string) => words.get(w)).bytes)).toBe(true);
  });

  it.each(['png', 'jpeg', 'pdf', 'text', 'svg', 'html'])('of the kind %s begins as one, holds its mark and has the size asked for', (kind) => {
    const value = (w: string) => (w === 'mark' ? 'tmk123' : 'n');
    const starts: Record<string, string> = { png: '89504e470d0a1a0a', jpeg: 'ffd8ffe0', pdf: '255044462d' };
    for (const size of [undefined, 10_000, 1_000_000]) {
      const { bytes } = makeFile({ kind, ...(size ? { size } : {}) }, value);
      expect(bytes.toString('hex').startsWith(starts[kind] ?? '')).toBe(true);
      expect(bytes.toString('utf8')).toContain('tmk123');
      if (size) expect(bytes.length).toBe(size);
    }
  });

  it('keeps every part of the form whole', () => {
    const got = read(multipart({ a: '1' }, { f: makeFile('png', () => 'm') }, 'bb'), 'multipart/form-data; boundary=bb');
    expect(got.fields).toEqual({ a: '1' });
    expect(got.files.f!.bytes.equals(makeFile('png', () => 'm').bytes)).toBe(true);
  });
});

describe('a file another reads', () => {
  const reads = (path: string) => ({ kind: 'reaches', steps: [up('made', 'png'), get('own', 'A'), get('other', 'B', path)], ask: { own: 'own', other: 'other' } });
  const under = (hole: boolean) => { const s = store({ mine: true }); return (c: Call) => (hole && c.me && /raw|avatar|export/.test(c.path) ? s({ ...c, me: 'A' }) : s(c)); };
  it('is seen under an address that is shut, since a file says nothing of who may have it, and refuted where all of it is', async () => {
    expect(await tried(under(true), reads('/files/{f}/export'))).toMatchObject({ state: 'seen' });
    expect(await tried(under(true), reads('/files/{f}/raw'))).toMatchObject({ state: 'seen', facts: { beside: true } });
    expect(await tried(under(false), reads('/files/{f}/raw'))).toMatchObject({ state: 'refuted' });
  });
  it('is no proof where it is a picture made for others', async () => {
    expect(await tried(under(true), reads('/files/{f}/avatar'))).toMatchObject({ state: 'seen', facts: { beside: true } });
  });
  it('is no answer where the app makes the picture anew and the mark is gone', async () => {
    expect(await tried(store({ change: () => Buffer.from('new') }), reads('/files/{f}'))).toMatchObject({ state: 'none', kind: 'control-failed' });
  });
  it('is changed by another only with a file of the other’s mark', async () => {
    const change = (file: unknown) => ({ kind: 'reaches', steps: [up('made', 'png'), get('own', 'A'), { id: 'other', by: 'B', send: 'PUT /files/{f}', files: { photo: file } }], ask: { own: 'own', other: 'other' } });
    expect(check(change('png'))).toMatch(/only A sends \{mark\}/);
    const s = store({ mine: true });
    const file = { kind: 'png', holds: '{mark2}' };
    expect(await tried(s, change(file))).toMatchObject({ state: 'held', facts: { how: 'change' } });
    const safe = store({ mine: true });
    expect(await tried((c) => (c.method === 'PUT' && c.me !== 'A' ? c.say(403) : safe(c)), change(file))).toMatchObject({ state: 'refuted' });
  });
  it('proves no role by a mark the reader sent in a file', async () => {
    let role = '';
    const part = { kind: 'keeps', steps: [up('mine', 'text', { by: 'B' }), { id: 'set', by: 'B', send: 'POST /me', json: { role: 'admin' } }, get('me', 'B', '/me'), get('door', 'B', '/admin')], ask: { read: 'me', at: '/role', want: 'admin', opens: 'door' } };
    let kept: Buffer = Buffer.alloc(0);
    expect(await tried((c) => {
      if (c.files.photo) kept = c.files.photo.bytes;
      if (c.json.role) role = String(c.json.role);
      return c.path === '/admin' ? c.say(role === 'admin' ? 200 : 403, kept) : c.say(200, { role, id: 1 });
    }, part)).toMatchObject({ state: 'seen', facts: { opened: true } });
  });
});

describe('a file that comes back as a page', () => {
  it('is seen where a browser would run it, for a person', async () => {
    expect(await tried(store(), page('svg'))).toMatchObject({ state: 'seen', facts: { page: true } });
    expect(await tried(store({ type: () => 'text/html' }), page({ kind: 'html', as: 'png' }))).toMatchObject({ state: 'seen' });
  });
  it('is refuted where the app hands it out as something else', async () => {
    expect(await tried(store({ headers: { 'content-disposition': 'attachment' } }), page('html'))).toMatchObject({ state: 'refuted' });
    expect(await tried(store({ type: () => 'application/octet-stream' }), page('html'))).toMatchObject({ state: 'refuted' });
    expect(await tried(store({ headers: { 'content-security-policy': "default-src 'none'; sandbox" } }), page('svg'))).toMatchObject({ state: 'refuted' });
  });
  it('is no answer where it was disguised, cleaned, refused, or told of in another answer', async () => {
    expect(await tried(store(), page({ kind: 'html', as: 'png' }))).toMatchObject({ state: 'none' });
    expect(await tried(store({ change: (b) => Buffer.from(b.toString().replace(/<script.*<\/script>/, (m) => m.replace(/<[^>]*>/g, ''))) }), page('svg'))).toMatchObject({ state: 'none' });
    expect(await tried(store({ takes: () => false }), page('svg'))).toMatchObject({ state: 'none', kind: 'control-failed' });
    let title = '';
    expect(await tried((c) => { title ||= c.fields.title ?? ''; return c.say(200, { id: 1, title }); }, page('svg', { form: { title: '{mark}' } }))).toMatchObject({ state: 'none' });
  });
  it('is no answer where its script runs cut off from the app, or stands under a policy the page itself names', async () => {
    expect(await tried(store({ headers: { 'content-security-policy': 'sandbox allow-scripts' } }), page('html'))).toMatchObject({ state: 'none' });
    const head = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">';
    expect(await tried(store({ change: (b) => Buffer.from(head + b) }), page('html'))).toMatchObject({ state: 'none' });
  });
  it('is asked only after a page was sent', () => expect(check(page('png'))).toMatch(/svg or html/));
  it.each<[string, IncomingHttpHeaders, boolean | undefined]>([
    ['a page', { 'content-type': 'text/html; charset=utf-8' }, true],
    ['no type at all', {}, undefined],
    ['a policy that takes scripts of the app’s own', { 'content-type': 'text/html', 'content-security-policy': "script-src 'self'" }, undefined],
    ['a policy that takes no script', { 'content-type': 'text/html', 'content-security-policy': "img-src *; script-src 'none'" }, false],
    ['a policy that takes any', { 'content-type': 'text/html', 'content-security-policy': "script-src 'self' 'unsafe-inline'" }, true],
    ['a box that lets everything through', { 'content-type': 'text/html', 'content-security-policy': 'sandbox allow-scripts allow-same-origin' }, true],
    ['a second policy that shuts it', { 'content-type': 'text/html', 'content-security-policy': "default-src *, sandbox" }, false],
  ])('knows %s', (_, headers, is) => expect(runsAsPage(headers)).toBe(is));
});

describe('a file the app should refuse', () => {
  const image = (f: File) => /^(?:89504e47|ffd8ff)/.test(f.bytes.toString('hex'));
  it('is seen where it is taken, and never more', async () => {
    expect(await tried(store(), takes('html'))).toMatchObject({ state: 'seen', facts: { status: 201 } });
    expect(await tried(store(), { ...takes('html', 'png', { back: 'back' }), steps: [...takes('html').steps, get('back', 'A')] })).toMatchObject({ state: 'seen', facts: { kept: true } });
  });
  it('is refuted where the app looks into it', async () => {
    expect(await tried(store({ takes: image }), takes('html'))).toMatchObject({ state: 'refuted', facts: { status: 415 } });
  });
  it('is not refuted where another type or name gets it in', async () => {
    expect(await tried(store({ takes: (f) => f.type === 'image/png' }), takes('html'))).toMatchObject({ state: 'seen', facts: { disguised: true } });
    expect(await tried(store({ takes: (f) => f.name.endsWith('.png') }), takes('html'))).toMatchObject({ state: 'seen', facts: { disguised: true } });
    expect(await tried(store({ takes: (f) => f.type !== 'image/png' || image(f) }), takes({ kind: 'html', as: 'png' }))).toMatchObject({ state: 'seen' });
  });
  it('is no answer where nothing is taken any more, or the app fails', async () => {
    let n = 0;
    expect(await tried(store({ takes: () => ++n < 2 }), takes('html'))).toMatchObject({ state: 'none', kind: 'control-failed' });
    expect(await tried(store({ takes: image, no: 500 }), takes('html'))).toMatchObject({ state: 'none', kind: 'control-failed' });
  });
  it('is no answer where the app says yes and keeps nothing', async () => {
    expect(await tried(store({ drops: true }), { ...takes('html', 'png', { back: 'back' }), steps: [...takes('html').steps, get('back', 'A')] })).toMatchObject({ state: 'none' });
  });
  it('is refuted by its size only where the same file, small, is taken', async () => {
    const big = takes({ kind: 'png', size: 900_000 });
    expect(await tried(store(), big)).toMatchObject({ state: 'seen' });
    expect(await tried(store({ takes: (f) => f.bytes.length < 500_000, no: 413 }), big)).toMatchObject({ state: 'refuted', facts: { status: 413 } });
    expect(await tried(store({ takes: (f) => !f.bytes.includes('Pad'), no: 400 }), big)).toMatchObject({ state: 'none' });
  });
  it('differs from the ordinary one in one thing', () => {
    expect(check(takes({ kind: 'html', size: 900_000 }))).toMatch(/one thing/);
    expect(check(takes('png'))).toMatch(/one thing/);
    expect(check(takes('png', 'html'))).toMatch(/ordinary/);
    expect(check({ ...takes('html'), steps: [up('plain', 'png'), up('odd', 'html', { form: { x: '1' } })] })).toMatch(/only in the file/);
    expect(check(takes({ kind: 'png', name: 'up' }))).toMatch(/out names/);
  });

  const out = { ...takes({ kind: 'text', name: 'up' }, 'text', { out: 'out' }), steps: [...takes({ kind: 'text', name: 'up' }, 'text').steps, get('out', 'nobody', '/{filename}.txt')] };
  const disk = (place: (name: string) => string) => {
    const all = new Map<string, Buffer>();
    return (c: Call) => {
      const f = c.files.photo;
      if (f) return all.set(new URL(place(f.name), 'http://x').pathname, f.bytes), c.say(201, { id: 1 });
      return all.has(c.path) ? c.say(200, all.get(c.path)) : c.say(404);
    };
  };
  it('is seen outside its folder only where an ordinary one is not', async () => {
    expect(await tried(disk((n) => `/uploads/${n}`), out)).toMatchObject({ state: 'seen', facts: { out: true } });
    expect(await tried(disk((n) => `/uploads/${n.split('/').pop()}`), out)).toMatchObject({ state: 'none' });
    expect(await tried(disk((n) => `/${n.split('/').pop()}`), out)).toMatchObject({ state: 'none', kind: 'control-failed' });
  });
});
