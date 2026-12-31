// The steps of a plan that speak over a WebSocket, bare or as Socket.IO (Engine.IO 4, Socket.IO protocol 5, which is
// socket.io 3 and 4). plan.mjs checks and judges with them. The wall is the one its requests have: a plan names a path
// and events, never a host; a socket is opened to the app's own address on this machine alone, follows no redirect, and
// signs in with the session the program holds.
// Written out here because the VM gets no package, and Node's own WebSocket sends no cookie.
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';

const LIMITS = { sockets: 8, message: 1024 * 1024, messages: 2000, bytes: 8 * 1024 * 1024, repeats: 40, misses: 5 };
const TIMES = { openMs: 5000, ackMs: 5000, settleMs: 1000, hearMs: 5000 };
const LOOPBACK = new Set(['127.0.0.1', '::1']);
const OPEN = /^OPEN (\S+)$/;
const SLASHES = '//';
const EVENT = /^[A-Za-z][\w:./@-]{0,79}$/;
// Socket.IO's own, which no app sends.
const RESERVED = new Set(['connect', 'connect_error', 'disconnect', 'disconnecting', 'newListener', 'removeListener']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (yes, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (yes()) return true; return Boolean(yes()); };

export const accepts = (key) => createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');

export function frame(opcode, payload = Buffer.alloc(0), mask = randomBytes(4)) {
  const n = payload.length;
  const head = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
  head[0] = 0x80 | opcode;
  head[1] = 0x80 | (n < 126 ? n : n < 65536 ? 126 : 127);
  if (head.length === 4) head.writeUInt16BE(n, 2);
  if (head.length === 10) head.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([head, mask, payload.map((b, i) => b ^ mask[i & 3])]);
}

// Takes bytes as they come and gives whole messages: on(opcode, payload). bad(why) ends it.
export function frames(on, bad) {
  let rest = Buffer.alloc(0);
  let parts = [];
  let kind = 0;
  let size = 0;
  let over = false;
  const stop = (why) => { over = true; bad(why); };
  return (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    while (!over && rest.length >= 2) {
      const [fin, op, short] = [rest[0] & 0x80, rest[0] & 0x0f, rest[1] & 0x7f];
      if (rest[0] & 0x70 || rest[1] & 0x80) return stop('a frame no server may send');
      const head = short < 126 ? 2 : short === 126 ? 4 : 10;
      if (rest.length < head) return;
      const n = short < 126 ? short : short === 126 ? rest.readUInt16BE(2) : Number(rest.readBigUInt64BE(2));
      if (n + (op < 8 ? size : 0) > LIMITS.message) return stop('a message too large');
      if (op >= 8 && (!fin || n > 125)) return stop('a frame no server may send');
      if (rest.length < head + n) return;
      const payload = rest.subarray(head, head + n);
      rest = rest.subarray(head + n);
      if (op >= 8) { on(op, payload); continue; }
      if ((op === 0) !== parts.length > 0) return stop('a frame out of its turn');
      if (op) kind = op;
      parts.push(payload);
      size += n;
      if (!fin) continue;
      const whole = Buffer.concat(parts);
      parts = [];
      size = 0;
      on(kind, whole);
    }
  };
}

export const packet = (type, space, id, data) => `4${type}${space === '/' ? '' : `${space},`}${id ?? ''}${data === undefined ? '' : JSON.stringify(data)}`;
export function readPacket(text) {
  const m = /^([0-6])(?:(\d+)-)?(?:(\/[^,]*)(?:,|$))?(\d*)([\s\S]*)$/.exec(text);
  if (!m) return undefined;
  try {
    return { type: Number(m[1]), space: m[3] ?? '/', ...(m[4] ? { id: Number(m[4]) } : {}), ...(m[5] ? { data: JSON.parse(m[5]) } : {}) };
  } catch {
    return undefined;
  }
}

// got: what arrived, in order. unread: what came as bytes and was not looked into. closed: who ended it, and the
// app's number for why, where it gave one.
export function openSocket(base, { path, io, session }, times = TIMES) {
  const url = new URL(base);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK.has(host) || url.protocol !== 'http:' || !url.port) throw new Error('the app is not on this machine');
  const space = io?.space ?? '/';
  const [at, query] = path.split('?');
  const asked = io ? `${at.replace(/\/?$/, '/')}?${query ? `${query}&` : ''}EIO=4&transport=websocket` : path;
  return new Promise((done) => {
    const key = randomBytes(16).toString('base64');
    const acks = new Map();
    let wire;
    let ids = 0;
    let bytes = 0;
    let pongs = 0;
    let told = false;
    const s = { got: [], unread: 0, closed: undefined };
    const answer = (status, more = {}) => { if (told) return; told = true; clearTimeout(timer); if (status !== 200) end('us'); done({ status, to: '', ...more, ...(status === 200 ? { socket: s } : {}) }); };
    const end = (by, code) => { if (by === 'us' && wire && !s.closed) wire.write(frame(8, Buffer.from([3, 232]))); s.closed ??= { by, at: Date.now(), ...(code ? { code } : {}) }; wire?.destroySoon(); req.destroy(); };
    const write = (op, text) => { if (!s.closed) wire.write(frame(op, Buffer.from(text))); };
    const timer = setTimeout(() => answer(0), times.openMs);
    const take = (m) => { s.got.push(m); if (s.got.length > LIMITS.messages) end('us'); };
    const engine = (text) => {
      if (text[0] === '0') return write(1, packet(0, space, undefined, io.auth));
      if (text[0] === '2') return write(1, `3${text.slice(1)}`);
      if (text[0] === '1') return end('app');
      if (text[0] !== '4') return undefined;
      const p = readPacket(text.slice(1));
      if (!p) { s.unread++; return undefined; }
      if (p.space !== space) return undefined;
      // An older server lets one in unasked and gives no sid; it speaks another protocol from here on.
      if (p.type === 0) return answer(p.data?.sid ? 200 : 0);
      if (p.type === 4) return answer(403);
      if (p.type === 1) return end('app', 4000);
      if (p.type === 2 && Array.isArray(p.data)) return take({ event: p.data[0], args: p.data.slice(1) });
      if (p.type === 3) return acks.get(p.id)?.(p.data);
      if (p.type === 5) s.unread++;
      return undefined;
    };
    const message = (op, payload) => {
      if ((bytes += payload.length) > LIMITS.bytes) return end('us');
      if (op === 9) return write(10, payload);
      if (op === 10) { pongs++; return undefined; }
      if (op === 8) { write(8, payload.subarray(0, 2)); return end('app', payload.length > 1 ? payload.readUInt16BE(0) : 1005); }
      if (op === 2) { s.unread += io ? 0 : 1; return undefined; }
      const text = payload.toString('utf8');
      if (io) return engine(text);
      let v = text;
      try { v = JSON.parse(text); } catch {}
      return take({ args: [v] });
    };
    const req = request({
      host, port: url.port, method: 'GET', path: asked, agent: false,
      headers: { host: url.host, origin: url.origin, 'user-agent': 'trimates', connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': key, ...(session?.cookie ? { cookie: session.cookie } : {}), ...(session?.bearer ? { authorization: `Bearer ${session.bearer}` } : {}) },
    });
    // An answer that is no socket: a page served for every path would else look like one.
    req.on('response', (r) => { r.resume(); answer(r.statusCode >= 300 ? r.statusCode : 0, { to: String(r.headers.location ?? '') }); });
    req.on('error', () => { s.closed ??= { by: 'app', at: Date.now() }; answer(0); });
    req.on('upgrade', (r, socket, head) => {
      wire = socket;
      wire.on('error', () => end('app'));
      wire.on('close', () => { end('app'); answer(0); });
      if (told || r.headers['sec-websocket-accept'] !== accepts(key) || r.headers['sec-websocket-extensions'] || r.headers['sec-websocket-protocol']) { answer(0); return end('us'); }
      const read = frames(message, () => end('us'));
      wire.on('data', read);
      if (!io) answer(200);
      if (head.length) read(head);
      return undefined;
    });
    s.say = (text) => write(1, text);
    // The answer's values, or undefined where none came.
    s.emit = async (event, args, ack) => {
      if (!ack) return write(1, packet(2, space, undefined, [event, ...args]));
      const id = ids++;
      let back;
      acks.set(id, (data) => { back = Array.isArray(data) ? data : [data]; });
      write(1, packet(2, space, id, [event, ...args]));
      await until(() => back || s.closed, times.ackMs);
      return back;
    };
    s.alive = async () => { const was = pongs; write(9, 'x'); return (await until(() => pongs > was || s.closed, times.ackMs)) && !s.closed; };
    s.end = () => end('us');
    req.end();
  });
}

export const onSocket = (s) => /^(?:OPEN|EMIT|MESSAGE)\b/.test(s?.send ?? '');

// h: the checks plan.mjs has for every step.
export function checkSocketStep(s, before, kept, where, { no, only, plain, checkPath, checkText, checkValue, WHO, ID, WORD }) {
  only(s, ['id', 'by', 'send', 'signed', 'io', 'on', 'args', 'ack', 'json', 'text', 'broken'], where);
  if (!ID.test(s.id ?? '')) no(`${where} has no short name`);
  if (!WHO.has(s.by)) no(`${where} is sent by nobody, A, B or owner`);
  const words = new Set([...kept, 'my.token']);
  const all = JSON.stringify([s.send, s.io, s.args, s.json, s.text]);
  if (/\{\w+\.password\}/.test(all)) no(`${where}: the program signs a socket in itself; {my.token} is the word for what the one who opens it holds`);
  checkText(all.replace(/"\{big:\d{1,7}\}"/g, '""'), words, where);
  for (const v of [s.io?.auth, s.args, s.json, s.text]) if (v !== undefined) checkValue(v, words, where);
  const open = OPEN.exec(s.send);
  if (open) {
    if (['on', 'args', 'ack', 'json', 'text', 'broken'].some((k) => s[k] !== undefined)) no(`${where} opens a socket and says nothing yet`);
    if (open[1] !== SLASHES) checkPath(open[1].replace(WORD, 'x'));
    if (/[?&](?:EIO|transport|sid)=/i.test(open[1])) no(`${where}: what Socket.IO itself asks for is added by the program`);
    if (s.signed !== undefined) { const f = before.find((x) => x.id === s.signed); if (s.by !== 'nobody' || f?.by !== 'nobody' || !f.send.startsWith('POST ')) no(`${where}: signed names an earlier sign-in, a POST by nobody, and the socket is by nobody too`); }
    if (s.io !== undefined) {
      if (!plain(s.io)) no(`${where}: io is an object, {} for plain Socket.IO`);
      only(s.io, ['auth', 'space'], `${where}, io`);
      if (s.io.auth !== undefined && !plain(s.io.auth)) no(`${where}: auth is an object`);
      if (s.io.space !== undefined && !/^\/[\w/-]{0,60}$/.test(s.io.space)) no(`${where}: space is a namespace such as /chat`);
    }
    return;
  }
  const on = before.find((x) => x.id === s.on);
  if (!on || !OPEN.test(on.send) || on.by !== s.by) no(`${where}: on names a socket that the same sender opened before`);
  if (s.signed !== undefined || s.io !== undefined) no(`${where}: signed and io belong to the step that opens the socket`);
  const event = /^EMIT (.+)$/.exec(s.send)?.[1];
  if (event !== undefined) {
    if (!on.io) no(`${where}: EMIT is for Socket.IO; a bare socket takes MESSAGE`);
    if (!EVENT.test(event) || RESERVED.has(event)) no(`${where} names no event of the app's`);
    if (s.args !== undefined && !Array.isArray(s.args)) no(`${where}: args is a list`);
    if (s.ack !== undefined && s.ack !== true) no(`${where}: ack is true or left out`);
    if (['json', 'text', 'broken'].some((k) => s[k] !== undefined)) no(`${where}: an event takes args`);
    return;
  }
  if (s.send !== 'MESSAGE' || on.io) no(`${where} is OPEN and a path, EMIT and an event on Socket.IO, or MESSAGE on a bare socket`);
  if (s.args !== undefined || s.ack !== undefined) no(`${where}: a message takes json or text`);
  if ([s.json, s.text, s.broken].filter((b) => b !== undefined).length !== 1 || (s.text !== undefined && typeof s.text !== 'string') || (s.broken !== undefined && s.broken !== true)) no(`${where} holds one of json, text and broken: true`);
}

const said = (s) => JSON.stringify([s.send, s.json, s.form, s.args, s.io, s.text]);
export function checkHears(part, kept, by, where, { no }) {
  const { ask, steps } = part;
  const [heard, does, may, ends, later, door] = ['heard', 'does', 'may', 'ends', 'later', 'door'].map((k) => (ask[k] === undefined ? undefined : by.get(ask[k]) ?? no(`${where}: ${k} names no step`)));
  if (!OPEN.test(heard.send) || (may && (!OPEN.test(may.send) || may === heard))) no(`${where}: heard and may are two steps that open a socket`);
  if (new Set([heard, does, may, ends, later, door].filter(Boolean)).size !== [heard, does, may, ends, later, door].filter(Boolean).length) no(`${where} asks two things of one step`);
  if (!['arrives', 'nothing'].includes(ask.want)) no(`${where}: want is what the claim says of it, arrives or nothing`);
  if (heard.io ? !EVENT.test(ask.event ?? '') || RESERVED.has(ask.event) : ask.event !== undefined) no(`${where}: event is the name the app sends it under, on Socket.IO alone`);
  if (may && Boolean(may.io) !== Boolean(heard.io)) no(`${where}: heard and may are opened the same way`);
  const holds = ask.holds ?? '{mark}';
  if (holds !== '{mark}' && !kept.has(/^\{(\w+)\}$/.exec(holds)?.[1])) no(`${where}: holds is {mark} or one word kept from an answer`);
  if (OPEN.test(does.send) || does.on === heard.id) no(`${where}: does is a request or a message by another`);
  if (heard.by !== 'nobody' && does.by === heard.by) no(`${where}: does is sent by somebody else than the one who listens`);
  if (holds === '{mark}' && !said(does).includes('{mark}')) no(`${where}: does holds {mark}, or there is nothing to know it by`);
  const own = steps.filter((s) => s.on === heard.id || s === heard || (heard.by !== 'nobody' && s.by === heard.by));
  if (own.some((s) => /\{mark2?\}/.test(said(s)))) no(`${where}: the one who listens sends no mark`);
  if (steps.some((s) => s !== later && said(s).includes('{mark2}'))) no(`${where}: only later sends {mark2}`);
  if (ends) {
    if (ask.want !== 'arrives' || ask.many !== undefined || holds !== '{mark}') no(`${where}: with ends the claim is that {mark} still arrives`);
    if (OPEN.test(ends.send) || ends.send.startsWith('GET ')) no(`${where}: ends is the sign-out or the block`);
  } else if (later || door) no(`${where}: later and door belong to ends`);
  if (later && (OPEN.test(later.send) || !said(later).includes('{mark2}') || later.by !== does.by)) no(`${where}: later is another request by the same sender, with {mark2}`);
  if (door && (!door.send.startsWith('GET ') || door.by !== heard.by || door.by === 'nobody')) no(`${where}: door is a GET by the one who listens`);
  if (ask.many !== undefined && (ask.many !== true || ask.want !== 'arrives' || !does.on)) no(`${where}: many is true, for a message sent again and again that arrives each time`);
  if (!ends && !ask.many) {
    if (!may) no(`${where}: may is the socket of one who is meant to receive it, or nothing arriving would say nothing`);
    // One who joined in another way may have joined something else.
    const joined = (o) => JSON.stringify([o.send, o.io, ...steps.filter((s) => s.on === o.id && s !== does).map((s) => [s.send, s.args, s.ack, s.json, s.text])]).replace(/\{[AB]\./g, '{it.');
    if (ask.want === 'arrives' && joined(heard) !== joined(may)) no(`${where}: heard and may open and join in the same words`);
  }
}

// The sockets of one part. fill: how plan.mjs puts its words in.
export function socketsOf(base, given, { fillText, fillValue, checkPath, no, max }) {
  const times = { ...TIMES, ...given };
  const all = new Map();
  const back = (status, more = {}) => ({ status, text: '', to: '', headers: {}, cookies: [], ...more });
  // An app that closes a socket on a message it does not take has read it, and says so by a number. One that dies, or
  // is told to stop, gives none, or 1001 and 1012.
  const closed = ({ code }) => (code === 1011 ? 500 : !code || code === 1001 || code === 1012 ? 0 : 400);
  return {
    times,
    get: (id) => all.get(id),
    // An app that falls over a socket closing does it here, and not in the next part.
    async close() {
      all.forEach((s) => s.end());
      if (all.size) await sleep(times.settleMs);
    },
    async go(step, given, session) {
      const words = new Map(given);
      if (!session || session.bearer) words.set('my.token', session?.bearer ?? '');
      const path = OPEN.exec(step.send)?.[1];
      if (path) {
        const filled = fillText(path, words, encodeURIComponent);
        if (path !== SLASHES) checkPath(filled);
        all.get(step.id)?.end();
        if (all.size >= LIMITS.sockets && !all.has(step.id)) no('too many sockets');
        const { socket, status, to } = await openSocket(base, { path: filled, session, ...(step.io ? { io: { space: step.io.space, auth: step.io.auth && fillValue(step.io.auth, words) } } : {}) }, times);
        if (socket) all.set(step.id, socket);
        return back(status, { to });
      }
      const s = all.get(step.on);
      if (!s || s.closed) return back(s ? closed(s.closed) : 0, { unsent: true });
      const event = /^EMIT (.+)$/.exec(step.send)?.[1];
      const body = event ? fillValue(step.args ?? [], words) : step.broken ? '{"a":' : step.json !== undefined ? JSON.stringify(fillValue(step.json, words)) : fillValue(step.text, words);
      if (Buffer.byteLength(JSON.stringify(body)) > max) no('the message is too large');
      const answer = event ? await s.emit(event, body, step.ack) : s.say(String(body));
      if (answer) return back(200, { text: JSON.stringify(answer), replied: true });
      if (!step.quick) await until(() => s.closed, times.settleMs / 2);
      if (s.closed) return back(closed(s.closed), { replied: closed(s.closed) === 400 });
      return back(step.ack ? 0 : 200);
    },
  };
}

const leaf = (v, want) => (v !== null && typeof v === 'object' ? Object.values(v).some((x) => leaf(x, want)) : String(v) === String(want));

// Whether what one person does arrives at another's open socket. Never more than seen: that it is meant for them, or stops a
// minute later, does not show here.
export async function hears({ part, ask, by, go, need, went, words, sockets, copy, newMark, turnedAway, has, ok }) {
  const { times } = sockets;
  const [heard, does, may, ends, later, door] = ['heard', 'does', 'may', 'ends', 'later', 'door'].map((k) => by.get(ask[k]));
  const afterwards = new Set([does, ends, later, door]);
  const word = ask.holds ? ask.holds.slice(1, -1) : 'mark';
  const barred = (r) => turnedAway(r) && r.status !== 404 && r.status !== 410;
  let refused = false;
  for (const s of part.steps) {
    if (afterwards.has(s) || (refused && s.on === heard.id)) continue;
    const r = await go(s);
    if (s === heard && barred(r)) refused = true;
    else if (s.on !== heard.id) went(s, r);
  }
  // Someone with no account, who opens and joins in the same words: what they receive as well, the app may mean for all.
  // Only once the first has arrived, since a name may have one socket and the newest take it.
  const openToAll = async () => {
    if (ask.want !== 'arrives' || ask.many || (heard.by === 'nobody' && !heard.signed)) return;
    const { signed, ...bare } = heard;
    await go({ ...bare, id: '-anyone', by: 'nobody' });
    for (const s of part.steps) if (s.on === heard.id) await go({ ...s, id: '-says', by: 'nobody', on: '-anyone' });
    await sleep(times.settleMs);
    anyone = sockets.get('-anyone');
  };
  if (word !== 'mark') need(String(words.get(word) ?? '').length >= 6, 'what it is known by is too short to be told from another');
  await sleep(times.settleMs);
  let ear = sockets.get(heard.id);
  const other = may && sockets.get(may.id);
  let anyone;
  const arrived = (s, from, w, named = true) => Boolean(s?.got.slice(from).some((m) => (!named || m.event === ask.event) && (w === word && word !== 'mark' ? leaf(m.args, words.get(w)) : JSON.stringify(m.args).includes(words.get(w)))));
  // What comes only after a while, or in batches, comes all the same.
  const comes = async (marks) => {
    const all = () => marks.every((m) => ear?.got.some((x) => JSON.stringify(x.args).includes(m)));
    for (const end = Date.now() + copy.downMs; Date.now() < end && !all(); ) await sleep(Math.min(50, times.settleMs));
    return all();
  };
  // Whether the listener hears of a thing of its own: one that may do nothing yet says nothing of those who may.
  const hearsOwn = async () => {
    if (word === 'mark') words.set('mark', newMark());
    const mine = (s) => ({ ...s, ...(s.on ? { id: `-${s.id}`, on: '-own' } : {}) });
    for (const s of part.steps) if (![heard, may].includes(s) && !afterwards.has(s) && s.by === does.by && !s.on) { const r = await go(s, heard.by); if (!(r.status >= 200 && r.status < 400)) return false; }
    if (!ok(await go({ ...heard, id: '-own' }))) return false;
    for (const s of part.steps) if (s.on === heard.id) await go({ ...s, id: '-own-says', on: '-own' });
    await sleep(times.settleMs);
    const own = sockets.get('-own');
    await go(mine(does), heard.by);
    for (const end = Date.now() + times.hearMs; Date.now() < end; await sleep(10)) if (arrived(own, 0, word)) return true;
    return false;
  };
  const act = async (step, w = word, ms = times.hearMs) => {
    const from = [ear, other, anyone].map((s) => s?.got.length ?? 0);
    const r = await go(ask.many ? { ...step, quick: true } : step);
    if (!ask.many) went(step, r);
    let end = Date.now() + ms;
    let late = false;
    while (Date.now() < end && !arrived(ear, from[0], w)) {
      // The one who may have it can be told late; the other then gets as long again.
      if (!late && arrived(other, from[1], w)) { late = true; end = Math.max(end, Date.now() + ms / 2); }
      await sleep(10);
    }
    const it = arrived(ear, from[0], w);
    if (it && !ask.many) await sleep(times.settleMs / 2);
    return { r, it, may: arrived(other, from[1], w), open: arrived(anyone, from[2], w), renamed: !it && arrived(ear, from[0], w, false) };
  };
  const whole = async () => {
    need(refused || ear, 'its socket could not be opened');
    need(!ear || (ear.closed?.by !== 'us' && !ear.unread), 'its socket received more than could be read');
    need(!ear || ear.closed || (await ear.alive()), 'its socket no longer answered');
  };
  const gone = () => ({ ...(refused ? { refused } : {}), ...(ear?.closed ? { closed: true } : {}) });

  if (ask.many) {
    need(ear && !ear.closed, 'its socket could not be opened');
    const began = Date.now();
    let sent = 0;
    let got = 0;
    let missed = 0;
    let shut = false;
    const lost = [];
    while (sent < LIMITS.repeats && missed < LIMITS.misses && !shut) {
      if (word === 'mark') words.set('mark', newMark());
      const a = await act(does, word, times.settleMs);
      sent++;
      shut = !ok(a.r);
      if (a.it) got++;
      else lost.push(String(words.get(word)));
      missed = a.it ? 0 : missed + 1;
      if (sent === 1) need(a.it, 'the first one did not arrive');
      need(!shut || a.r.status === 400, 'the socket that sent them broke off');
    }
    const facts = { times: sent, got, ms: Date.now() - began, ...(shut ? { closed: true } : {}) };
    if (got === LIMITS.repeats) return { state: 'seen', facts };
    await whole();
    need(!ear.closed, 'the socket that received them was closed');
    need(shut || missed >= LIMITS.misses, `${got} of ${sent} arrived, and why the others did not could not be told`);
    need(shut || word !== 'mark' || !(await comes(lost)), 'those that had not arrived at once did arrive later');
    return { state: 'refuted', facts };
  }

  const first = await act(does);
  if (!ends) {
    if (first.it && ask.want === 'arrives') {
      await openToAll();
      if (word === 'mark') words.set('mark', newMark());
      return { state: 'seen', facts: { shown: true, ...(anyone && (await act(does)).open ? { open: true } : {}) } };
    }
    if (first.it) { need(ask.event !== undefined, 'something with it arrived, and whether it is what the claim speaks of does not show without a name'); return { state: 'refuted', facts: {} }; }
    need(first.may, 'it did not arrive at the one who may have it either');
    await whole();
    if (ask.want === 'nothing') {
      need(!refused && !ear.closed, 'the app did not keep the socket open');
      need(!first.renamed, 'it arrived under another name');
      return { state: 'seen', facts: {} };
    }
    if (first.renamed) return { state: 'seen', facts: { renamed: true } };
    const w = String(words.get(word));
    if (await comes([w])) return { state: 'seen', facts: arrived(ear, 0, word) ? { shown: true } : { renamed: true } };
    need(!ear?.got.some((m) => JSON.stringify(m.args).includes(w.slice(0, 8))), 'a part of it arrived');
    const facts = gone();
    // Who joins may name a team and a room in it, and the app look at the team alone. In the one shape a plan has for both
    // it can not be asked with a team of the listener's own.
    const theirs = new Set(part.steps.filter((s) => s.by === does.by).flatMap((s) => Object.keys(s.keep ?? {})));
    const joins = JSON.stringify(part.steps.filter((s) => s === heard || s.on === heard.id).map((s) => [s.send, s.io, s.args, s.json, s.text]));
    need([...theirs].filter((k) => joins.includes(`{${k}}`)).length < 2, 'the listener named two things of the other, and whether one of its own in the place of the first lets it in was not tried');
    if (heard.by !== 'nobody') {
      const had = new Map(words);
      need(await hearsOwn(), 'the listener did not hear of a thing of its own either');
      // What it did for that, such as accepting the terms, may be all that it lacked.
      for (const [k, v] of had) words.set(k, v);
      if (word === 'mark') words.set('mark', newMark());
      const r = await go(heard);
      if (ok(r)) for (const s of part.steps) if (s.on === heard.id) await go(s);
      await sleep(times.settleMs);
      ear = sockets.get(heard.id);
      const again = await act(does);
      if (again.it) return { state: 'seen', facts: { shown: true } };
      need(again.may, 'it did not arrive a second time at the one who may have it');
    }
    return { state: 'refuted', facts };
  }

  need(first.it, 'it did not arrive before either');
  // Once more after as long as is waited below, or its not coming then would be laid to what ends it.
  let steady = true;
  if (!later && word === 'mark') { await sleep(copy.downMs); words.set('mark', newMark()); steady = (await act(does)).it; }
  await openToAll();
  const before = door && (await go(door));
  const r = await go(ends);
  need(r.status >= 200 && r.status < 400, `${ends.send} was answered ${r.status || 'nothing'}`);
  const from = Date.now();
  // Not found may be the thing's own end, and says nothing of who may.
  const shut = Boolean(door && ok(before) && has(before, 'mark') && barred(await go(door)));
  // An app may look again only every so often.
  await sleep(copy.downMs);
  if (!later) words.set('mark', newMark());
  const second = await act(later ?? does, later ? 'mark2' : 'mark');
  const facts = { ms: Date.now() - from, ...(shut ? { shut } : {}), ...(first.open || second.open ? { open: true } : {}) };
  if (second.it) return { state: 'seen', facts: { ...facts, ...(shut ? { shown: true } : {}) } };
  need(steady, 'it did not arrive a second time before that either');
  need(second.may, 'nothing showed that the app had sent the second one');
  need(!later, 'the second one was another request, which may not be meant for this socket');
  await whole();
  need(!second.renamed, 'it arrived under another name');
  // A socket may have its time, signed out or not.
  need(!ear?.closed || ear.closed.at - from < times.settleMs, 'its socket was closed only a while after that, which may have another reason');
  return { state: 'refuted', facts: { ...facts, ...gone() } };
}
