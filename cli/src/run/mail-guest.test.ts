import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server as Http } from 'node:http';
import { connect, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect, createSecureContext } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { boxServer, catcher, codeIn, linkIn, LIMITS, mailbox, postbox, readMail, startMail, tokenOf, withMail } from '../../vmrun/guest/mail.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { checkPlan, copyOf, peopleOf, runPlans } from '../../vmrun/guest/plan.mjs';

const dir = mkdtempSync(join(tmpdir(), 'tmail-'));
const open: (Server | Http)[] = [];
afterAll(() => {
  open.forEach((s) => s.close());
  rmSync(dir, { recursive: true, force: true });
});
const up = async (server: Server | Http, at: number | string = 0) => {
  await new Promise<void>((done) => (typeof at === 'string' ? server.listen(at, done) : server.listen(at, '127.0.0.1', done)));
  open.push(server);
  return typeof at === 'string' ? 0 : (server.address() as AddressInfo).port;
};

let port = 0;
let ca = '';
const box = postbox();
const path = join(dir, 'box');
beforeAll(async () => {
  const [key, crt] = [join(dir, 'k'), join(dir, 'c')];
  // The very command the VM runs, with its files put here.
  const calls: [string, string[]][] = [];
  startMail((cmd: string, args: string[]) => (calls.push([cmd, args]), { status: cmd === 'systemd-run' ? 1 : 0 }));
  const args = calls.find(([c]) => c === 'openssl')![1].map((a) => a.replace(/^\/etc\/.*key$/, key).replace(/^\/etc\/.*crt$/, crt));
  expect(spawnSync('openssl', args).status).toBe(0);
  ca = readFileSync(crt, 'utf8');
  port = await up(catcher(box, { waitMs: 150, context: createSecureContext({ cert: ca, key: readFileSync(key) }) }));
  await up(boxServer(box), path);
});

// One line said, one answer read, as an SMTP client does.
const lines = (socket: Socket) => {
  socket.setMaxListeners(0);
  let text = '';
  const waiting: ((s: string) => void)[] = [];
  const look = () => {
    const m = /^(?:\d{3}-.*\r\n)*\d{3} .*\r\n/.exec(text);
    if (m && waiting.length) { text = text.slice(m[0].length); waiting.shift()!(m[0]); }
  };
  socket.on('data', (d) => { text += d; look(); });
  const next = () => new Promise<string>((r, no) => { waiting.push(r); socket.once('close', () => no(new Error('closed'))); look(); });
  return { next, say: (l: string) => (socket.write(`${l}\r\n`), next()) };
};
const plain = async (to = port) => { const s = connect(to, '127.0.0.1'); const c = lines(s); await c.next(); return { s, ...c }; };
const deliver = async (to: string, raw: string, at = port) => {
  const c = await plain(at);
  await c.say('EHLO app');
  await c.say('MAIL FROM:<a@x.test>');
  await c.say(`RCPT TO:<${to}>`);
  await c.say('DATA');
  const said = await c.say(`${raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')}\r\n.`);
  c.s.end();
  return said;
};
const rawOf = (to: string) => box.since(to, 0).mails.map((m: { raw: string }) => Buffer.from(m.raw, 'base64').toString('latin1'));

describe('the catcher of an app’s mail', () => {
  it('takes a mail as it was written, for each it is sent to, and any sign-in', async () => {
    const c = await plain();
    expect(await c.say('EHLO app')).toMatch(/^250-trimates\r\n(?!.*STARTTLS)[\s\S]*AUTH PLAIN LOGIN\r\n$/);
    expect(await c.say('AUTH PLAIN AGEAYg==')).toMatch(/^235/);
    expect(await c.say('AUTH LOGIN')).toMatch(/^334/);
    expect(await c.say('dQ==')).toMatch(/^334/);
    expect(await c.say('cA==')).toMatch(/^235/);
    expect(await c.say('RCPT TO:<x@x.test>')).toMatch(/^503/);
    await c.say('MAIL FROM:<a@x.test> SIZE=20');
    await c.say('RCPT TO:<gone@x.test>');
    expect(await c.say('RSET')).toMatch(/^250/);
    expect(await c.say('DATA')).toMatch(/^503/);
    await c.say('MAIL FROM:<>');
    await c.say('RCPT TO:<One@X.test>');
    await c.say('RCPT TO:<two@x.test>');
    expect(await c.say('DATA')).toMatch(/^354/);
    expect(await c.say('Subject: s\r\n\r\n..dot\r\nQUIT\r\n.')).toMatch(/^250/);
    expect(await c.say('QUIT')).toMatch(/^221/);
    expect(rawOf('one@x.test')).toEqual(['Subject: s\r\n\r\n.dot\r\nQUIT\r\n']);
    expect(rawOf('two@x.test')).toHaveLength(1);
    expect(rawOf('gone@x.test')).toEqual([]);
  });

  it('speaks TLS to a client that begins with it, or turns to it, and checks who answers', async () => {
    const first = tlsConnect({ port, host: '127.0.0.1', ca });
    const c = lines(first);
    expect(await c.next()).toMatch(/^220/);
    expect(await c.say('EHLO app')).toMatch(/^250/);
    first.end();
    const p = await plain();
    await p.say('EHLO app');
    expect(await p.say('STARTTLS')).toMatch(/^220/);
    p.s.removeAllListeners('data');
    const turned = tlsConnect({ socket: p.s, host: 'localhost', ca });
    const t = lines(turned);
    expect(await t.say('EHLO app')).toMatch(/^250/);
    expect(await t.say('STARTTLS')).toMatch(/^502/);
    turned.end();
  });

  it('holds only so much, and lets the oldest go', async () => {
    const small = postbox({ ...LIMITS, mails: 2 });
    for (const n of ['1', '2', '3']) small.put(['a@x.test'], Buffer.from(n));
    expect(small.since('A@x.test', 0)).toMatchObject({ last: 3, mails: [{ n: 2 }, { n: 3 }] });
    const at = await up(catcher(small, { waitMs: 20, limits: { ...LIMITS, message: 100, line: 200 } }));
    expect(await deliver('b@x.test', `Subject: s\n\n${'x'.repeat(200)}`, at)).toMatch(/^552/);
    expect(small.since('b@x.test', 0).mails).toEqual([]);
    const c = await plain(at);
    expect(await c.say('MAIL FROM:<a@x.test> SIZE=5000')).toMatch(/^552/);
    c.s.write('x'.repeat(400));
    await new Promise((r) => c.s.once('close', r));
  });
});

const mail = (body: string, head = 'Content-Type: text/plain; charset=utf-8', subject = 'Welcome') => readMail(Buffer.from(`Subject: ${subject}\r\n${head}\r\n\r\n${body}`));
const html = (body: string) => mail(body, 'Content-Type: text/html');
describe('what is read out of a mail', () => {
  it('is its text, decoded, before its HTML', () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64');
    const m = mail(['--b', 'Content-Type: text/html', 'Content-Transfer-Encoding: base64', '', b64('<p>Your code is 111111</p>'), '--b', 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: quoted-printable', '', 'Seu c=C3=B3digo =C3=A9 4829=\r\n13', '--b--', ''].join('\r\n'), 'Content-Type: multipart/alternative;\r\n boundary="b"', `=?utf-8?B?${b64('Olá')}?=`);
    expect(m).toMatchObject({ subject: 'Olá', text: expect.stringContaining('Seu código é 482913') });
    expect(codeIn(m)).toEqual({ value: '482913' });
  });

  it.each([
    ['alone on its line', mail('Use this code:\r\n\r\n482913\r\n\r\nIt expires in 10 minutes.\r\n© 2026 Acme, 1234 Market St, CA 94103'), '482913'],
    ['in the subject too', mail('Your code is 482913.', undefined, '482913 is your code'), '482913'],
    ['four digits', mail('Your PIN: 4829. You owe $1200 since 2024.'), '4829'],
    ['one digit to a cell', html('<style>.a{color:#482000}</style><p>Your code</p><table><tr><td>4</td><td>8</td><td>2</td><td>9</td><td>1</td><td>3</td></tr></table>'), '482913'],
    ['letters and digits', mail('Your verification code:\r\nA1B2C3'), 'A1B2C3'],
  ])('is a code %s', (_, m, code) => expect(codeIn(m)).toEqual({ value: code }));

  it.each([
    ['two could be it', mail('Your code is 482913 or 771234.')],
    ['it is a year', mail('Your code of conduct for 2026\r\n2026')],
    ['it is a date', mail('Code sent 20261231')],
    ['it is an amount', mail('Your code: pay €4829 or 4829 EUR')],
    ['it is a colour', mail('The code for the colour #482913')],
    ['it is an order', mail('Use the code we sent. Order 48291')],
    ['it is another kind of code', mail('Your promo code SAVE20 is here\r\nZip code 94103')],
    ['nothing speaks of a code', mail('Thanks for signing up.\r\n482913')],
    ['it is part of an address', mail('Your code: https://x.test/a/482913 or call +1 555 482913')],
  ])('is no code when %s', (_, m) => expect(codeIn(m)).toMatchObject({ why: expect.any(String) }));

  it('is the one link that confirms, by its path alone, and the token in it', () => {
    const token = 'a1b2c3d4e5f6a7b8c9d0';
    const m = html(`<a href="https://shop.example/">Shop</a> <a href="https://evil.test:99/verify?email=a%40x.test&amp;token=${token}">Go</a> <a href="https://shop.example/unsubscribe?t=${token}">x</a>`);
    expect(linkIn(m)).toMatchObject({ value: `/verify?email=a%40x.test&token=${token}` });
    expect(tokenOf(m)).toEqual({ value: token });
    expect(linkIn(mail(`https://x.test/verify/1 https://x.test/verify/2`)).why).toMatch(/more than one/);
    expect(linkIn(mail(`https://x.test/about`)).why).toMatch(/no link/);
    expect(tokenOf(mail(`https://x.test/verify?a=${token}&b=${token}1`)).why).toMatch(/more than one/);
  });
});

// Notes for people who confirmed their mail. how: what the mail holds. hole: anyone signed in reads any note.
type How = { body: (code: string, token: string) => string; hole?: boolean; hash?: boolean; reuse?: boolean; byMail?: boolean };
const app = async ({ body, hole, reuse, byMail }: How) => {
  const users = new Map<string, { password: string; code: string; token: string; ok?: boolean }>();
  const notes: { by: string; text: string }[] = [];
  const asked: string[] = [];
  let n = 0;
  const server = createServer((q, s) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', async () => {
      const b = text ? (JSON.parse(text) as Record<string, string>) : {};
      const say = (status: number, json: unknown = {}, more = {}) => s.writeHead(status, { 'content-type': 'application/json', ...more }).end(JSON.stringify(json));
      const u = new URL(q.url!, 'http://x');
      asked.push(`${q.method} ${q.url}`);
      const me = /sid=(\S+)/.exec(q.headers.cookie ?? '')?.[1];
      const code = String(482913 + 7 * n++);
      if (u.pathname === '/register' || u.pathname === '/forgot') {
        const old = users.get(b.email!);
        users.set(b.email!, { password: b.password ?? old!.password, code, token: `t0k${code}aaaaaaaaaaaa`, ok: old?.ok });
        await deliver(b.email!, `Subject: Hello\nContent-Type: text/plain\n\n${body(code, `t0k${code}aaaaaaaaaaaa`)}`);
        return say(201);
      }
      if (u.pathname === '/verify') {
        const who = [...users.values()].find((x) => x.code === b.code || x.token === (u.searchParams.get('token') ?? b.token));
        if (who) who.ok = true;
        const [mail] = [...users].find(([, x]) => x === who) ?? [];
        return say(who ? 200 : 400, {}, byMail && who ? { 'set-cookie': `sid=${mail}` } : {});
      }
      if (u.pathname === '/reset') {
        const who = users.get(b.email!);
        if (!who || who.code !== b.code) return say(400);
        if (!reuse) who.code = '';
        return say(200);
      }
      if (u.pathname === '/login' && byMail) {
        const who = users.get(b.email!);
        if (!who || who.password !== b.password) return say(403);
        who.code = code;
        await deliver(b.email!, `Subject: Sign in\nContent-Type: text/plain\n\n${body(code, '')}`);
        return say(202);
      }
      if (u.pathname === '/login') return users.get(b.email!)?.ok && users.get(b.email!)!.password === b.password ? say(200, {}, { 'set-cookie': `sid=${b.email}` }) : say(403);
      if (!me) return say(401);
      if (q.method === 'POST') return notes.push({ by: me, text: b.text! }), say(201, { id: notes.length });
      const [, , id, tail] = u.pathname.split('/');
      const note = notes[Number(id) - 1];
      return note && (note.by === me || (hole && tail)) ? say(200, note) : say(404);
    });
  });
  return { url: `http://127.0.0.1:${await up(server)}`, asked };
};
const ROUTES = ['POST /register', 'POST /verify', 'POST /login', 'POST /forgot', 'POST /reset', 'POST /notes', 'GET /notes/:id', 'GET /notes/:id/export'];
const IN = { signUp: { send: 'POST /register', json: { email: '{me.email}', password: '{me.password}' } }, signIn: { send: 'POST /login', json: { email: '{me.email}', password: '{me.password}' } } };
const BY_CODE = { ...IN, confirm: { send: 'POST /verify', json: { code: '{me.code}' } } };
const READS = { kind: 'reaches', steps: [{ id: 'made', by: 'A', send: 'POST /notes', json: { text: '{mark}' }, keep: { note: '/id' } }, { id: 'own', by: 'A', send: 'GET /notes/{note}' }, { id: 'other', by: 'B', send: 'GET /notes/{note}/export' }], ask: { own: 'own', other: 'other' } };
const CODE = (code: string) => `Your code is ${code}.`;
const tried = async (how: How, people: object = BY_CODE, part: object = READS, waitMs = 1500) => {
  const a = await app(how);
  const plan = { id: 'x', claim: 'c', people, parts: [part] };
  expect(checkPlan(plan, ROUTES)).toBeUndefined();
  const post = mailbox(path, waitMs);
  const who = await peopleOf(a.url, people, undefined, {}, post);
  return { ...a, who, part: (await runPlans([plan], copyOf({ url: a.url, people: who, mail: post, laterMs: 5 })))[0].parts[0] };
};

describe('people whose sign-up ends with a mail', () => {
  it.each([
    ['a code', BY_CODE, CODE],
    ['a link', { ...IN, confirm: { send: 'GET {me.link}' } }, (_: string, t: string) => `Go to https://front.example/verify?token=${t}`],
    ['the token in a link', { ...IN, confirm: { send: 'POST /verify', json: { token: '{me.token}' } } }, (_: string, t: string) => `Go to https://front.example/activate/${t}`],
  ])('come in by %s, and a claim is held on the hole and refuted on its safe twin', async (_, people, body) => {
    expect((await tried({ body, hole: true }, people)).part).toMatchObject({ state: 'held' });
    expect((await tried({ body }, people)).part).toMatchObject({ state: 'refuted' });
  });

  it('come in by the mail that signing in sends, and once more later', async () => {
    const got = await tried({ body: CODE, hole: true, byMail: true });
    expect(got.part).toMatchObject({ state: 'held' });
    expect(got.asked.slice(0, 4)).toEqual(['POST /register', 'POST /verify', 'POST /login', 'POST /verify']);
    expect(await got.who.enter('A')).toEqual({ cookie: `sid=${got.who.A.is.email}` });
  });

  it('do not come in when the code cannot be told, and nothing is guessed', async () => {
    const got = await tried({ body: (c) => `Your code is ${c} or 771234.` });
    expect(got.who).toMatchObject({ why: "the app's mail came, but more than one thing in it could be the code" });
    expect(got.asked).toEqual(['POST /register']);
    expect(got.part).toMatchObject({ state: 'none', kind: 'no-sign-in', why: got.who.why });
  });

  it('come in by the newest mail that speaks of a code, and not by an older one where a newer leaves it in doubt', async () => {
    const post = mailbox(path, 300);
    const step = { send: 'POST /verify', json: { code: '{me.code}' } };
    const got = async (to: string) => { const words = new Map(); return [await post.fill(step, 'me', to, 0, words), words.get('me.code')]; };
    await deliver('w@x.test', 'Subject: a\n\nYour code is 482913.');
    await deliver('w@x.test', 'Subject: Welcome\n\nGood to have you, 771234.');
    expect(await got('w@x.test')).toEqual([undefined, '482913']);
    await deliver('w@x.test', 'Subject: a\n\nYour code is 482914 or 771234.');
    expect(await got('w@x.test')).toEqual([expect.stringMatching(/more than one/), undefined]);
  });

  it('do not come in by a link that is no path of a plan’s', async () => {
    const got = await tried({ body: (_, t) => `https://x.test//evil.test/verify?token=${t}` }, { ...IN, confirm: { send: 'GET {me.link}' } });
    expect(got.who.why).toMatch(/one slash/);
    expect(got.asked).toEqual(['POST /register']);
  });

  it('do not come in without a mail, or without the catcher', async () => {
    const quiet = createServer((_, s) => s.writeHead(201).end());
    const url = `http://127.0.0.1:${await up(quiet)}`;
    expect((await peopleOf(url, BY_CODE, undefined, {}, mailbox(path, 100))).why).toBe('the app sent no mail to that address');
    expect((await peopleOf(url, BY_CODE)).why).toBe('nothing in this copy catches its mail');
  });

  const confirm = (c: object) => checkPlan({ id: 'x', claim: 'c', people: { ...IN, confirm: c }, parts: [READS] }, ROUTES);
  it('are let in by nothing else than what the mail holds', () => {
    expect(confirm({ send: 'POST /verify', json: { code: '123456' } })).toMatch(/people\.confirm holds/);
    expect(confirm({ send: 'POST {me.link}' })).toMatch(/opened with a GET|none of the app/);
    expect(confirm({ send: 'POST /verify', json: { url: '{me.link}' } })).toMatch(/stands alone/);
    expect(confirm({ send: 'GET //evil.test/{me.code}' })).toMatch(/one slash/);
    expect(checkPlan({ id: 'x', claim: 'c', people: { ...IN, signUp: { send: 'POST /register', json: { a: '{me.code}' } } }, parts: [READS] }, ROUTES)).toMatch(/no word of the program/);
    expect(checkPlan({ id: 'x', claim: 'c', people: { confirm: BY_CODE.confirm }, parts: [READS] }, ROUTES)).toMatch(/after a sign-up/);
  });
});

describe('a code in a step', () => {
  const reset = (id: string, by = 'nobody') => ({ id, by, send: 'POST /reset', json: { email: '{A.email}', code: '{A.code}' } });
  const TWICE = { kind: 'shows', steps: [{ id: 'ask', by: 'nobody', send: 'POST /forgot', json: { email: '{A.email}' } }, reset('one'), reset('two')], ask: { step: 'two', status: 200 } };

  it('is the one of a mail sent since, and says whether it works twice', async () => {
    expect((await tried({ body: CODE, reuse: true }, BY_CODE, TWICE)).part).toMatchObject({ state: 'seen', facts: { status: 200 } });
    expect((await tried({ body: CODE }, BY_CODE, TWICE)).part).toMatchObject({ state: 'refuted', facts: { status: 400 } });
  });

  it('refutes nothing when the app took no code at all', async () => {
    const once = { ...TWICE, steps: [TWICE.steps[0]!, { ...reset('two'), json: { email: '{B.email}', code: '{A.code}' } }] };
    expect((await tried({ body: CODE }, BY_CODE, once)).part).toMatchObject({ state: 'none', kind: 'control-failed' });
  });

  it('is never the one that signing up had sent', async () => {
    const none = { ...TWICE, steps: TWICE.steps.slice(1) };
    expect((await tried({ body: CODE }, BY_CODE, none, 300)).part).toMatchObject({ state: 'none', why: 'the app sent no mail to that address' });
  });

  it('is no proof, whatever was seen with it', () => {
    expect(withMail({ state: 'held', facts: {} }, true)).toEqual({ state: 'seen', facts: {} });
    expect(withMail({ state: 'refuted' }, true)).toEqual({ state: 'refuted' });
  });

  const refused = (part: object) => checkPlan({ id: 'x', claim: 'c', parts: [part] }, ROUTES);
  it('makes nobody somebody else', () => {
    expect(refused({ ...TWICE, steps: [TWICE.steps[0]!, reset('one', 'B'), reset('two')] })).toMatch(/sent by A or by nobody/);
    expect(refused({ ...READS, steps: [reset('x'), ...READS.steps] })).toMatch(/\{A\.code\}, which is no word/);
  });
});
