import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { checkedPlans, type Plan, readPlans } from './plan.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { checkPlan, copyOf, peopleOf, runPlans } from '../../vmrun/guest/plan.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { accepts, frame, frames, openSocket, packet, readPacket } from '../../vmrun/guest/socket.mjs';

const open: Server[] = [];
afterAll(() => open.forEach((s) => (s.closeAllConnections(), s.close())));

// A server's side of RFC 6455, enough for these tests and written apart from the client's.
const down = (op: number, text: string | Buffer, first = 0x80) => { const b = Buffer.from(text as string); return Buffer.concat([b.length < 126 ? Buffer.from([first | op, b.length]) : Buffer.from([first | op, 126, b.length >> 8, b.length & 255]), b]); };
function up(on: (op: number, text: string, masked: boolean) => void) {
  let rest = Buffer.alloc(0);
  return (d: Buffer) => {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= 6) {
      const short = rest[1]! & 127;
      const at = short === 126 ? 4 : 2;
      const n = short === 126 ? rest.readUInt16BE(2) : short;
      if (rest.length < at + 4 + n) return;
      const mask = rest.subarray(at, at + 4);
      on(rest[0]! & 15, Buffer.from(rest.subarray(at + 4, at + 4 + n)).map((b, i) => b ^ mask[i & 3]!).toString(), Boolean(rest[1]! & 128));
      rest = rest.subarray(at + 4 + n);
    }
  };
}
type Peer = { who?: string; auth?: Record<string, unknown>; rooms: Set<string>; wire: Duplex; raw: (t: string) => void; emit: (e: string, ...a: unknown[]) => void; close: (code?: number) => void };
type App = {
  bare?: boolean;
  http?: (c: { method: string; path: string; me?: string; b: Record<string, any>; say: (status: number, json?: unknown) => void; peers: Set<Peer>; server: Server }) => void;
  enter?: (p: Peer) => boolean | void;
  on?: (p: Peer, event: string, args: any[], ack: (...a: unknown[]) => void, c: { peers: Set<Peer>; server: Server }) => void;
  first?: (p: Peer) => void;
};
// Socket.IO as its protocol document has it: 0{sid…}, 40{auth} and 40{sid} or 44{message}, 42[…], 421[…] and 431[…], 2 and 3.
async function app(a: App) {
  const peers = new Set<Peer>();
  const seen: { url: string; headers: Record<string, unknown>; got: string[]; masked: boolean[] }[] = [];
  const server = createServer((q, r) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      const say = (status: number, json: unknown = {}) => void r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
      if (q.url === '/') return say(200);
      return a.http ? a.http({ method: q.method!, path: q.url!, me: q.headers.authorization?.slice(7), b: text ? JSON.parse(text) : {}, say, peers, server }) : say(404);
    });
  });
  server.on('upgrade', (q, wire: Duplex) => {
    const log = { url: q.url!, headers: q.headers, got: [] as string[], masked: [] as boolean[] };
    seen.push(log);
    wire.on('error', () => {});
    wire.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${q.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
    const raw = (t: string) => void wire.write(down(1, t));
    const p: Peer = { rooms: new Set(), wire, raw, emit: (e, ...x) => raw(a.bare ? JSON.stringify(x[0]) : `42${JSON.stringify([e, ...x])}`), close: (code = 1000) => { wire.write(down(8, Buffer.from([code >> 8, code & 255]))); wire.end(); } };
    wire.on('close', () => peers.delete(p));
    const enter = () => { if (a.enter?.(p) === false) return false; peers.add(p); return true; };
    wire.on('data', up((op, t, masked) => {
      if (op === 8) return void wire.end();
      log.got.push(t);
      log.masked.push(masked);
      if (op === 9) return void wire.write(down(10, t));
      if (op !== 1) return;
      if (a.bare) return a.on?.(p, 'message', [t], () => {}, { peers, server });
      const c = /^40(.*)$/.exec(t);
      if (c) {
        p.auth = c[1] ? JSON.parse(c[1]) : {};
        return raw(enter() ? '40{"sid":"wZX3oN0bSVIhsaknAAAI"}' : '44{"message":"Not authorized"}');
      }
      const e = /^42(\d*)(\[.*)$/.exec(t);
      if (e) { const [name, ...args] = JSON.parse(e[2]!); a.on?.(p, name, args, (...x) => e[1] && raw(`43${e[1]}${JSON.stringify(x)}`), { peers, server }); }
    }));
    if (a.bare) { p.who = q.headers.authorization?.slice(7); enter(); } else raw('0{"sid":"lv_VI97HAXpY6yYWAAAB","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
    a.first?.(p);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  open.push(server);
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen, server, again };
  // Stopped with every socket, and started on the port it had.
  async function again() {
    const down = new Promise<void>((done) => (server.listening ? server.close(() => done()) : done()));
    server.closeAllConnections();
    for (const p of peers) p.wire.destroy();
    await down;
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
    return { state: 'up' };
  }
}

const FAST = { openMs: 400, ackMs: 300, settleMs: 40, hearMs: 200 };
const person = (n: string) => ({ is: { email: `${n}@example.test`, user: n, phone: '+15555550123', name: n, password: `Pw-${n}-123456` }, session: { bearer: n } });
const ROUTES = ['POST /rooms', 'POST /notes', 'GET /notes', 'POST /login', 'POST /logout'];
async function tried(a: App, part: object, people: object = {}, more: object[] = [], downMs = 150) {
  const { url, seen, again } = await app(a);
  const plan = { id: 't', claim: 'c', parts: [part, ...more] };
  expect(checkPlan(plan, ROUTES)).toBeUndefined();
  const parts = (await runPlans([plan], copyOf({ url, people: { A: person('A'), B: person('B'), owner: person('owner'), ...people }, watchMs: 150, downMs, procs: () => ['1:1'], second: '127.0.0.1', apart: () => true, restart: again, sockets: FAST })))[0].parts;
  return { ...parts[0], parts, seen };
}

describe('the socket itself', () => {
  it('speaks as the documents of the protocols show', () => {
    expect(accepts('dGhlIHNhbXBsZSBub25jZQ==')).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
    expect(frame(1, Buffer.from('Hello'), Buffer.from([0x37, 0xfa, 0x21, 0x3d])).toString('hex')).toBe('818537fa213d7f9f4d5158');
    expect([packet(0, '/', undefined, { token: '123' }), packet(0, '/admin'), packet(2, '/', undefined, ['foo']), packet(2, '/admin', undefined, ['bar']), packet(2, '/', 12, ['foo'])]).toEqual(['40{"token":"123"}', '40/admin,', '42["foo"]', '42/admin,["bar"]', '4212["foo"]']);
    expect(readPacket('0/admin,{"sid":"oSO0OpakMV_3jnilAAAA"}')).toEqual({ type: 0, space: '/admin', data: { sid: 'oSO0OpakMV_3jnilAAAA' } });
    expect(readPacket('312["bar"]')).toEqual({ type: 3, space: '/', id: 12, data: ['bar'] });
    expect(readPacket('4{"message":"Not authorized"}')).toMatchObject({ type: 4 });
    expect(readPacket('1/admin,')).toEqual({ type: 1, space: '/admin' });
    expect(readPacket('51-["baz",{"_placeholder":true,"num":0}]')).toMatchObject({ type: 5, data: ['baz', { num: 0 }] });
    expect(readPacket('2[')).toBeUndefined();
  });

  it('puts a message together from pieces, with a ping between them, and takes nothing a server may not send', () => {
    const got: [number, string][] = [];
    const bad: string[] = [];
    const read = frames((op: number, b: Buffer) => got.push([op, b.toString()]), (why: string) => bad.push(why));
    // The document's own: "Hel", a ping, "lo".
    for (const b of Buffer.concat([Buffer.from('010348656c', 'hex'), Buffer.from('890548656c6c6f', 'hex'), Buffer.from('80026c6f', 'hex')])) read(Buffer.from([b]));
    expect(got).toEqual([[9, 'Hello'], [1, 'Hello']]);
    read(down(1, 'x'.repeat(300)));
    expect(got.at(-1)![1]).toHaveLength(300);
    expect(bad).toEqual([]);
    for (const hex of ['818537fa213d7f9f4d5158', 'c10548656c6c6f', '80026c6f', '817f0000000010000000', '0900']) {
      const why: string[] = [];
      frames(() => {}, (w: string) => why.push(w))(Buffer.from(hex, 'hex'));
      expect(why, hex).toHaveLength(1);
    }
  });

  it('goes to this machine alone, with the session, masked, and follows nothing', async () => {
    expect(() => openSocket('http://example.com:80', { path: '/ws' })).toThrow('not on this machine');
    const a = await app({ bare: true });
    const { socket } = await openSocket(a.url, { path: '/ws', session: { cookie: 'sid=1', bearer: 'tok' } }, FAST);
    socket.say('hi');
    expect(await socket.alive()).toBe(true);
    expect(a.seen[0]).toMatchObject({ url: '/ws', headers: { cookie: 'sid=1', authorization: 'Bearer tok', origin: a.url }, got: ['hi', 'x'], masked: [true, true] });
    socket.end();
    const other = createServer((q, r) => void r.writeHead(q.url === '/page' ? 200 : 302, { location: `${a.url}/ws` }).end());
    await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
    open.push(other);
    const url = `http://127.0.0.1:${(other.address() as { port: number }).port}`;
    other.on('upgrade', (q, w) => w.end(`HTTP/1.1 ${q.url === '/page' ? '200 OK' : '302 Found'}\r\nLocation: ${a.url}/ws\r\nContent-Length: 0\r\n\r\n`));
    expect(await openSocket(url, { path: '/ws' }, FAST)).toMatchObject({ status: 302 });
    expect(await openSocket(url, { path: '/page' }, FAST)).toMatchObject({ status: 0 });
    expect(a.seen).toHaveLength(1);
  });

  it('answers Socket.IO’s pings, and is not let in by an older server', async () => {
    const a = await app({ first: (p) => p.raw('2') });
    const { socket, status } = await openSocket(a.url, { path: '/socket.io', io: { auth: { token: 't' } } }, FAST);
    expect(status).toBe(200);
    expect(a.seen[0]!.url).toBe('/socket.io/?EIO=4&transport=websocket');
    await expect.poll(() => a.seen[0]!.got).toEqual(['40{"token":"t"}', '3']);
    socket.end();
    const old = await app({ enter: (p) => { p.raw('40'); return false; } });
    expect(await openSocket(old.url, { path: '/socket.io/', io: {} }, FAST)).toMatchObject({ status: 0 });
  });
});

const sock = (id: string, by: string, more: object = {}) => ({ id, by, send: 'OPEN /socket.io/', io: { auth: { token: '{my.token}' } }, ...more });
const join = (id: string, by: string, on: string) => ({ id, by, on, send: 'EMIT join', args: ['room1'] });
const write = { id: 'does', by: 'A', send: 'POST /notes', json: { text: '{mark}' } };
const HEARS = { kind: 'hears', steps: [sock('mine', 'A'), sock('ear', 'B'), join('j1', 'A', 'mine'), join('j2', 'B', 'ear'), write], ask: { heard: 'ear', may: 'mine', does: 'does', event: 'note:new', want: 'arrives' } };

// Notes told live. joins: who the app lets into the room.
const rooms = (joins: (p: Peer) => boolean, more: Partial<App> = {}): App => ({
  enter: (p) => void (p.who = String(p.auth?.token ?? '')),
  on: (p, e) => { if (e === 'join' && joins(p)) p.rooms.add('room1'); },
  http: ({ path, me, b, say, peers }) => {
    if (path !== '/notes' || !me) return say(401);
    for (const p of peers) if (p.rooms.has('room1')) p.emit('note:new', { text: b.text });
    return say(201);
  },
  ...more,
});

// Each has a room of its own, and says which it wants on opening.
const OWNED = (() => {
  const into = (id: string, by: string) => sock(id, by, { io: { auth: { token: '{my.token}', room: '{room}' } } });
  return { ...HEARS, steps: [{ id: 'made', by: 'A', send: 'POST /rooms', json: {}, keep: { room: '/id' } }, into('mine', 'A'), into('ear', 'B'), { ...write, json: { text: '{mark}', room: '{room}' } }] };
})();
const owned = (how: 'silent' | 'refuses' | 'closes' | 'terms'): App => {
  const of = new Map<string, string>();
  const makers = new Set<string>();
  return {
    enter: (p) => {
      p.who = String(p.auth!.token);
      const room = String(p.auth!.room);
      if (of.get(room) === p.who || (how === 'terms' && makers.has(p.who))) p.rooms.add(room);
      else if (how === 'closes') setTimeout(() => p.close(1008), 10);
      return how !== 'refuses' || p.rooms.size > 0;
    },
    http: ({ path, me, b, say, peers }) => {
      if (path === '/rooms') { const id = `room-${of.size + 1}`; of.set(id, me!); makers.add(me!); return say(201, { id }); }
      for (const p of peers) if (p.rooms.has(b.room)) p.emit('note:new', { text: b.text });
      return say(201);
    },
  };
};

describe('what arrives at a socket', () => {
  it('is seen when it does, and by whom else, and is never proof', async () => {
    expect(await tried(rooms((p) => p.who !== ''), HEARS)).toMatchObject({ state: 'seen', facts: {} });
    expect((await tried(rooms((p) => p.who !== ''), HEARS)).facts).not.toHaveProperty('open');
    expect(await tried(rooms(() => true), HEARS)).toMatchObject({ state: 'seen', facts: { open: true } });
  });

  it('refutes when it does not, and the one who may have it got it in the same run', async () => {
    expect(await tried(owned('silent'), OWNED)).toMatchObject({ state: 'refuted', facts: {} });
    expect(await tried(owned('refuses'), OWNED)).toMatchObject({ state: 'refuted', facts: { refused: true } });
    expect(await tried(owned('closes'), OWNED)).toMatchObject({ state: 'refuted', facts: { closed: true } });
    // Whoever has done one thing in the app may listen to everybody's.
    expect(await tried(owned('terms'), OWNED)).toMatchObject({ state: 'seen' });
  });

  it('is no answer where the listener hears of nothing of its own either, and may not have been let in at all yet', async () => {
    expect(await tried(rooms((p) => p.who === 'A'), HEARS)).toMatchObject({ state: 'none', why: expect.stringContaining('of its own') });
    expect(await tried(rooms(() => true, { enter: (p) => (p.who = String(p.auth!.token)) === 'A' }), HEARS)).toMatchObject({ state: 'none' });
  });

  it('is no answer when nobody got it, or it cannot be told', async () => {
    expect(await tried(rooms(() => false), HEARS)).toMatchObject({ state: 'none', kind: 'control-failed' });
    // As bytes, which are not read here.
    expect(await tried(rooms((p) => p.who === 'A' || (p.raw('451-["note:new",{"_placeholder":true,"num":0}]'), false)), HEARS)).toMatchObject({ state: 'none' });
    // A socket that hangs hears nothing either.
    const deaf = rooms((p) => p.who === 'A' || (p.wire.pause(), false));
    expect(await tried(deaf, HEARS)).toMatchObject({ state: 'none', why: expect.stringContaining('no longer answered') });
    // A number that any event may hold is nothing to know one by.
    const kept = { ...HEARS, steps: [...HEARS.steps.slice(0, 4), { id: 'made', by: 'A', send: 'POST /notes', json: {}, keep: { note: '/id' } }, write], ask: { ...HEARS.ask, holds: '{note}' } };
    const byId = (id: string | number): App => ({ ...rooms(() => true), http: ({ say, peers }) => { for (const p of peers) p.emit('note:new', { id }); say(201, { id }); } });
    expect(await tried(byId(1), kept)).toMatchObject({ state: 'none' });
    expect(await tried(byId('ck2vx81'), kept)).toMatchObject({ state: 'seen' });
    // Under another name it arrived all the same.
    const renamed = rooms(() => true);
    renamed.http = ({ b, say, peers }) => { for (const p of peers) p.emit(p.who === 'A' ? 'note:new' : 'note:other', b.text); say(201); };
    expect(await tried(renamed, HEARS)).toMatchObject({ state: 'seen', facts: { renamed: true } });
  });

  it('answers a claim that somebody is never told, by an account signed in by a step', async () => {
    const rider = { id: 'in', by: 'nobody', send: 'POST /login', json: { user: 'rider' } };
    const part = { kind: 'hears', steps: [rider, sock('ear', 'nobody', { signed: 'in' }), sock('boss', 'owner'), join('j', 'owner', 'boss'), { ...write, by: 'owner' }], ask: { heard: 'ear', may: 'boss', does: 'does', event: 'note:new', want: 'nothing' } };
    const with_ = (all: boolean) => { const a = rooms(() => true); const http = a.http!; a.http = (c) => (c.path === '/login' ? c.say(200, { token: 'rider-token-0123456789' }) : http(c)); a.enter = (p) => { p.who = String(p.auth!.token); if (all && p.who.startsWith('rider')) p.rooms.add('room1'); }; return a; };
    const missed = await tried(with_(false), part);
    expect(missed).toMatchObject({ state: 'seen' });
    expect(missed.seen[0]!.got[0]).toBe('40{"token":"rider-token-0123456789"}');
    expect(await tried(with_(true), part)).toMatchObject({ state: 'refuted' });
  });

  it('is asked of a bare socket too', async () => {
    const bare = (id: string, by: string) => ({ id, by, send: 'OPEN /live?t={my.token}' });
    const say = (id: string, by: string, on: string) => ({ id, by, on, send: 'MESSAGE', json: { join: 'room1' } });
    const part = { kind: 'hears', steps: [bare('mine', 'A'), bare('ear', 'B'), say('j1', 'A', 'mine'), say('j2', 'B', 'ear'), write], ask: { heard: 'ear', may: 'mine', does: 'does', want: 'arrives' } };
    // What somebody writes comes back to them, whatever room they are in.
    const live = (safe: boolean): App => ({ ...rooms(() => true), bare: true, enter: undefined, on: (p) => { if (!safe || p.who === 'A') p.rooms.add('room1'); }, http: ({ me, b, say, peers }) => { for (const p of peers) if (p.rooms.has('room1') || p.who === me) p.emit('note:new', { text: b.text }); say(201); } });
    expect(await tried(live(false), part)).toMatchObject({ state: 'seen' });
    const r = await tried(live(true), part);
    expect(r).toMatchObject({ state: 'refuted' });
    expect(r.seen[0]).toMatchObject({ url: '/live?t=A', got: ['{"join":"room1"}'] });
  });
});

// The owner is told of everything, signs out, and something happens again.
const ENDS = {
  kind: 'hears',
  steps: [sock('ear', 'owner'), { id: 'in', by: 'nobody', send: 'POST /login', json: { user: 'second' } }, sock('stays', 'nobody', { signed: 'in' }), write, { id: 'door', by: 'owner', send: 'GET /notes' }, { id: 'out', by: 'owner', send: 'POST /logout' }],
  ask: { heard: 'ear', may: 'stays', does: 'does', event: 'note:new', want: 'arrives', ends: 'out', door: 'door' },
};
type Ends = { mute?: boolean; drops?: boolean; noDoor?: boolean; all?: boolean; lost?: boolean; gone?: boolean };
const sessions = (o: Ends): App => {
  const alive = new Set(['A', 'B', 'owner', 'second-token-0123456789']);
  const rows: string[] = [];
  return {
    enter: (p) => { p.who = String(p.auth?.token ?? ''); if (o.mute && !p.who) p.wire.destroy(); if (alive.has(p.who) || o.all) p.rooms.add('admin'); },
    http: ({ method, path, me, b, say, peers }) => {
      if (path === '/login') return say(200, { token: 'second-token-0123456789' });
      if (!me || (!alive.has(me) && !o.noDoor)) return say(o.gone ? 404 : 401);
      if (path === '/logout') { alive.delete(me); if (o.drops) for (const p of peers) if (p.who === me) p.close(); return say(200); }
      if (method === 'GET') return say(200, rows);
      rows.push(b.text);
      if (!(o.lost && rows.length > 1)) for (const p of peers) if (p.rooms.has('admin')) p.emit('note:new', b);
      return say(201);
    },
  };
};
describe('a socket opened before a sign-out', () => {
  it('is seen, and never proof, when it still gets what the app no longer shows that session', async () => {
    expect(await tried(sessions({}), ENDS)).toMatchObject({ state: 'seen', facts: { shut: true } });
    const { may, ...ask } = ENDS.ask;
    expect(await tried(sessions({}), { ...ENDS, ask })).toMatchObject({ state: 'seen' });
    const later = { id: 'again', by: 'A', send: 'POST /notes', json: { text: '{mark2}' } };
    expect(await tried(sessions({}), { ...ENDS, steps: [...ENDS.steps, later], ask: { ...ENDS.ask, later: 'again' } })).toMatchObject({ state: 'seen' });
    expect(await tried(sessions({ drops: true }), { ...ENDS, steps: [...ENDS.steps, later], ask: { ...ENDS.ask, later: 'again' } })).toMatchObject({ state: 'none' });
  });

  it('refutes when the app ends it, and another socket was told', async () => {
    expect(await tried(sessions({ drops: true }), ENDS)).toMatchObject({ state: 'refuted', facts: { closed: true } });
    const { may, ...ask } = ENDS.ask;
    expect(await tried(sessions({ drops: true }), { ...ENDS, ask })).toMatchObject({ state: 'none' });
    expect(await tried(sessions({ lost: true }), ENDS)).toMatchObject({ state: 'none', kind: 'control-failed' });
  });

  it('is no proof where the session goes on, the news is for all, or the page is merely gone', async () => {
    for (const o of [{ noDoor: true }, { all: true }, { gone: true }, { mute: true }]) expect(await tried(sessions(o), ENDS), JSON.stringify(o)).toMatchObject({ state: 'seen' });
    const shared = { ...ENDS, steps: ENDS.steps.map((s) => (s.id === 'does' ? { ...write, json: { text: '{mark}', visibility: 'public' } } : s)) };
    expect(await tried(sessions({}), shared)).toMatchObject({ state: 'seen' });
  });

  it('leaves nobody signed out for the claims after it', async () => {
    const shows = { kind: 'shows', steps: [{ id: 'x', by: 'owner', send: 'GET /notes' }], ask: { step: 'x', status: 500 } };
    // It is tried after the others, whatever the order in the plan.
    expect((await tried(sessions({}), ENDS, {}, [shows])).parts[1]).toMatchObject({ state: 'refuted', facts: { status: 200 } });
    expect((await tried(sessions({}), ENDS, {}, [ENDS])).parts[1]).toMatchObject({ state: 'none', kind: 'no-sign-in' });
    const { url } = await app(sessions({}));
    const login = { send: 'POST /login', json: { user: '{me.email}' } };
    expect(await (await peopleOf(url, { signUp: login, signIn: login })).enter('A')).toEqual({ bearer: 'second-token-0123456789' });
    const enter = async () => ({ bearer: 'second-token-0123456789' });
    expect((await tried(sessions({}), ENDS, { enter }, [ENDS])).parts[1]).toMatchObject({ state: 'seen' });
  });
});

describe('a message sent again and again', () => {
  const part = { kind: 'hears', steps: [sock('ear', 'A'), sock('rider', 'B'), { id: 'gps', by: 'B', on: 'rider', send: 'EMIT gps', args: ['{mark}'] }], ask: { heard: 'ear', does: 'gps', event: 'moved', want: 'arrives', many: true } };
  const passes = (some: (n: number, p: Peer) => boolean): App => { let n = 0; return { on: (p, _e, args, _a, { peers }) => { if (some(++n, p)) for (const x of peers) x.emit('moved', { at: args[0] }); } }; };
  it('is seen when each goes on, refuted when the app stops them, and neither when some are lost', async () => {
    expect(await tried(passes(() => true), part)).toMatchObject({ state: 'seen', facts: { times: 40, got: 40 } });
    expect(await tried(passes((n) => n <= 10), part)).toMatchObject({ state: 'refuted', facts: { got: 10, times: 15 } });
    expect(await tried(passes((n, p) => n <= 10 || (p.close(1008), false)), part)).toMatchObject({ state: 'refuted', facts: { closed: true } });
    expect(await tried(passes((n, p) => n <= 10 || (p.wire.destroy(), false)), part)).toMatchObject({ state: 'none' });
    expect(await tried(passes((n) => n % 7 !== 0), part)).toMatchObject({ state: 'none' });
    expect(await tried(passes(() => false), part)).toMatchObject({ state: 'none' });
  });
});

describe('an odd message', () => {
  const says = (id: string, args: unknown[], ack = true) => ({ id, by: 'A', on: 's', send: 'EMIT join:order', args, ...(ack ? { ack: true } : {}) });
  const still = { id: 'still', by: 'nobody', send: 'GET /' };
  const other = { ...says('other', ['x']), by: 'B', on: 'theirs' };
  const breaks = (ack = true) => ({ kind: 'breaks', steps: [sock('s', 'A'), sock('theirs', 'B'), says('plain', ['x'], ack), says('odd', [{ a: 1 }], ack), other, still], ask: { plain: 'plain', odd: 'odd', still: 'still', other: 'other' } });
  const takes = (odd: (p: Peer, ack: (...a: unknown[]) => void, server: Server) => void, plain: unknown = { ok: true }): App => ({ on: (p, _e, args, ack, { server }) => (typeof args[0] === 'string' ? ack(plain) : odd(p, ack, server)) });
  const dies = takes((p, _a, server) => { server.close(); server.closeAllConnections(); for (const w of [p]) w.wire.destroy(); });
  it('is proof when it ends the app, answered or not', { timeout: 30_000 }, async () => {
    expect(await tried(dies, breaks())).toMatchObject({ state: 'held', facts: { down: true } });
    expect(await tried(dies, breaks(false))).toMatchObject({ state: 'held', facts: { down: true } });
  });

  it('is proof where something starts the app again only when it ends it twice', { timeout: 30_000 }, async () => {
    const back = (times: number): App => { let n = 0; return takes((_p, _a, server) => { if (++n > times) return; const { port } = server.address() as { port: number }; server.close(() => setTimeout(() => server.listen(port, '127.0.0.1'), 150)); server.closeAllConnections(); for (const w of wires) w.destroy(); }); };
    const wires = new Set<Duplex>();
    const seen = (a: App): App => ({ ...a, enter: (p) => void wires.add(p.wire) });
    expect(await tried(seen(back(9)), breaks(false), {}, [], 1500)).toMatchObject({ state: 'held', facts: { down: true, up: true } });
    expect(await tried(seen(back(1)), breaks(false), {}, [], 1500)).toMatchObject({ state: 'seen' });
  });

  it('is seen where others are no longer served, and no answer where nobody asked', async () => {
    let dead = false;
    const spoils: App = { on: (_p, _e, args, ack) => { dead ||= typeof args[0] !== 'string'; if (typeof args[0] !== 'string') ack({ error: 'no such column' }); else ack(dead ? { error: 'broken' } : { ok: true }); } };
    expect(await tried(spoils, breaks())).toMatchObject({ state: 'seen', facts: { others: true } });
    const { other: _, ...ask } = breaks().ask;
    expect(await tried(takes((_p, ack) => ack({ error: 'bad order' })), { ...breaks(), ask })).toMatchObject({ state: 'none' });
  });

  it('refutes only when the app showed that it had read it', async () => {
    expect(await tried(takes((_p, ack) => ack({ error: 'bad order' })), breaks())).toMatchObject({ state: 'refuted' });
    expect(await tried(takes((p) => p.close(1008)), breaks(false))).toMatchObject({ state: 'refuted' });
    expect(await tried(takes(() => {}), breaks(false))).toMatchObject({ state: 'none', why: expect.stringContaining('had read') });
    // Turned away before either was looked at.
    expect(await tried(takes((_p, ack) => ack({ error: 'sign in' }), { error: 'sign in' }), breaks())).toMatchObject({ state: 'none' });
    expect(await tried(takes((p) => p.wire.destroy()), breaks(false))).toMatchObject({ state: 'seen' });
    expect(await tried(takes((p) => p.close(1011)), breaks())).toMatchObject({ state: 'seen' });
  });
});

describe('a board that one odd move breaks', () => {
  const move = (id: string, on: string, by: string, column: string | null) => ({ id, by, on, send: 'EMIT move', args: [{ column }], ack: true });
  it('is seen broken by the others, though the next ordinary move mends it', async () => {
    let column: string | null = 'todo';
    const board: App = { on: (_p, e, [m], ack) => { if (e === 'move') column = m.column; ack(column === null ? { error: 'something went wrong' } : { column }); } };
    const part = {
      kind: 'breaks',
      steps: [sock('s', 'A'), sock('theirs', 'B'), move('plain', 's', 'A', 'todo'), move('odd', 's', 'A', null), { id: 'other', by: 'B', on: 'theirs', send: 'EMIT board', args: [], ack: true }, { id: 'still', by: 'nobody', send: 'GET /' }],
      ask: { plain: 'plain', odd: 'odd', still: 'still', other: 'other' },
    };
    expect(await tried(board, part)).toMatchObject({ state: 'seen', facts: { others: true } });
  });
});

describe('a plan with a socket', () => {
  const swap = (id: string, more: object, ask: object = {}) => checkPlan({ id: 't', claim: 'c', parts: [{ ...HEARS, steps: HEARS.steps.map((s) => (s.id === id ? { ...s, ...more } : s)), ask: { ...HEARS.ask, ...ask } }] }, ROUTES);
  it.each([
    ['another host', 'ear', { send: 'OPEN ws://example.com/' }],
    ['a host after two slashes', 'ear', { send: 'OPEN //example.com/ws' }],
    ['a line break in its path', 'ear', { send: 'OPEN /ws%0d%0aX' }],
    ['a header', 'ear', { headers: { cookie: 'x' } }],
    ['another transport', 'ear', { send: 'OPEN /socket.io/?transport=polling' }],
    ['a password', 'ear', { io: { auth: { password: '{A.password}' } } }],
    ['a namespace that is none', 'ear', { io: { space: '/a,1' } }],
    ['somebody else’s socket', 'j2', { on: 'mine' }],
    ['a socket nobody opened', 'j2', { on: 'does' }],
    ['an event of Socket.IO’s own', 'j2', { send: 'EMIT disconnect' }],
    ['a sign-in of somebody else', 'ear', { signed: 'does' }],
    ['a mark of its own', 'j2', { args: ['tmk123'] }],
    ['a mark by the one who listens', 'j2', { args: ['{mark}'] }],
    ['another way to join than the control', 'j2', { args: ['room2'] }],
    ['a sender who listens', 'does', { by: 'B' }],
    ['nothing to know it by', 'does', { json: { text: 'x' } }],
  ])('is refused for %s', (_what, id, more) => expect(swap(id, more)).toEqual(expect.any(String)));
  it('is refused without a control, and in a kind that cannot read it', () => {
    expect(swap('', {})).toBeUndefined();
    expect(swap('', {}, { may: undefined })).toMatch(/may/);
    expect(swap('', {}, { event: undefined })).toMatch(/event/);
    expect(swap('', {}, { want: undefined })).toMatch(/want/);
    expect(checkPlan({ id: 't', claim: 'c', parts: [{ kind: 'shows', steps: [sock('s', 'A')], ask: { step: 's', status: 500 } }] }, ROUTES)).toMatch(/socket/);
  });

  it('names events of the app’s code alone, and is told in Trimates’ words', async () => {
    const files = (text: string) => ({ files: ['server.js'], read: () => text });
    const plan = { id: 't', claim: 'c', parts: [HEARS] } as unknown as Plan;
    const code = files("socket.on('join', f); io.emit('note:new', x)");
    expect((await checkedPlans([plan], ROUTES, code)).refused).toEqual([]);
    expect((await checkedPlans([plan], ROUTES, files("socket.on('join', f)"))).refused).toEqual([{ id: 't', why: "the event note:new stands nowhere in the app's code" }]);
    const told = async (part: object, state: string, facts: object, f = code) => (await readPlans(JSON.stringify({ format: 'trimates-plans/1', plans: [{ id: 't', parts: [{ state, facts, sent: [{ id: 'does' }, { id: '-anyone' }] }] }] }), { plans: [{ ...plan, parts: [part] } as unknown as Plan], routes: ROUTES, held: () => undefined, files: f, say: (s) => s }))[0]!.parts[0]!;
    expect(await told(HEARS, 'seen', { open: true })).toEqual({ state: 'seen', routes: ['POST /notes'], said: 'what the first account had sent, on POST /notes, arrived at the open socket of a second account, as note:new; someone with no account received it as well, so the app may mean it for all' });
    expect((await told(HEARS, 'refuted', { refused: true }, files(''))).said).toBe('what the first account had sent, on POST /notes, arrived at the open socket of the first account and not at the open socket of a second account; the app did not let its socket in');
    expect((await told(ENDS, 'held', { shut: true, ms: 20_400 })).said).toBe("what the first account had sent, on POST /notes, still arrived at the open socket of the seed's own account, as note:new, 20 s after POST /logout; GET /notes was shut to them before that");
  });
});
