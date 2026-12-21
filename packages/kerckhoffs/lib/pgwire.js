// A Postgres client for --live-db (docs/decisions.md D1): protocol 3.0, to a
// database on this machine and nothing else.
//
// - The URL is postgres:// or postgresql://. Its host must pass the same
//   rules as a --live target (parseTarget, resolveLoopback in lib/live.js),
//   checked before any socket, and so must any host or hostaddr parameter.
// - No TLS: the server is on loopback, so there is no wire to protect.
// - Sign-in by trust, cleartext, MD5 or SCRAM-SHA-256 (no channel binding).
//   A SCRAM server must prove it knows the password before sign-in counts.
// - The password, raw or percent-encoded, is never in an error message.
// - Each query is bounded: 10 MB of result and timeoutMs (10 s by default);
//   past either, the query fails and the connection is closed.

import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { parseTarget, resolveLoopback } from './live.js';

export const MAX_RESULT = 10 * 1024 * 1024;
const TIMEOUT = 10000;
const PROTOCOL = 196608;
// pbkdf2 cannot be interrupted, so the server's iteration count is capped.
const MAX_ITERATIONS = 1000000;

export function quoteIdent(name) {
  const s = String(name);
  if (s.includes('\0')) throw new Error('an identifier cannot hold a NUL byte');
  return `"${s.replace(/"/g, '""')}"`;
}

const fail = (message, extra = {}) => Object.assign(new Error(message), extra);

// { target } for a usable URL, { usage } for one that is not a postgres URL
// (exit 64), { refuse } for a host that is not loopback (exit 2). target.url
// is the URL without its password, for reports.
export function parseDatabaseUrl(raw) {
  if (typeof raw !== 'string' || !raw) return { usage: 'the database URL is empty' };
  const scheme = /^(postgres(?:ql)?):\/\//i.exec(raw);
  if (!scheme) return { usage: 'the database URL must start with postgres:// or postgresql://' };
  let url;
  try { url = new URL(raw); } catch { return { usage: 'the database URL is not a URL' }; }
  // An unencoded / ? or # in the password ends the authority early, and the
  // rest of the password lands in the host or path. An @ past the authority
  // is that sign, so the URL is refused without echoing any of it.
  const rest = raw.slice(scheme[0].length);
  const authorityEnd = rest.search(/[/?#]/);
  if (authorityEnd >= 0 && rest.slice(authorityEnd).includes('@')) return { usage: 'the database URL has an @ after its host; percent-encode / ? # and @ in the user, password and parameters' };
  // A postgres URL's host is opaque to WHATWG URL; read through http, it is
  // normalised (case, IPv4 shorthands, percent-encoding) as --live hosts are.
  const at = parseTarget(`http://${url.host}/`);
  const shown = url.host || '(none)';
  if (at.usage) return { refuse: `the database host ${shown} is not loopback (127.0.0.1, ::1 or localhost); nothing was sent` };
  if (at.refuse) return { refuse: `the database host ${shown} is not loopback (127.0.0.1, ::1 or localhost); nothing was sent` };
  for (const key of ['host', 'hostaddr']) {
    for (const v of url.searchParams.getAll(key)) {
      for (const h of v.split(',')) {
        const t = parseTarget(`http://${h.includes(':') && !h.startsWith('[') ? `[${h}]` : h}/`);
        if (!t.target) return { refuse: `the database URL's ${key}=${h} is not loopback (127.0.0.1, ::1 or localhost); nothing was sent` };
      }
    }
  }
  let user;
  let password;
  let database;
  try {
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch { return { usage: 'the database URL has a malformed percent-encoding' }; }
  // libpq also reads password= and sslpassword= from the query, decoding
  // %XX only (a + stays a +). Their values are secrets in every form they
  // can be printed in, and the first password= signs in when the userinfo
  // has none.
  const secrets = new Set(password ? [password, url.password, encodeURIComponent(password)] : []);
  let queryPassword = null;
  for (const part of url.search.slice(1).split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0 || !['password', 'sslpassword'].includes(part.slice(0, eq))) continue;
    const value = part.slice(eq + 1);
    let decoded;
    try { decoded = decodeURIComponent(value); } catch { return { usage: 'the database URL has a malformed percent-encoding' }; }
    for (const form of [value, decoded, decoded.replace(/\+/g, ' '), encodeURIComponent(decoded)]) secrets.add(form);
    if (part.startsWith('password=') && queryPassword === null) queryPassword = decoded;
  }
  if (!password && queryPassword) password = queryPassword;
  if (!user) return { usage: 'the database URL names no user' };
  if ([user, password, database].some((s) => s.includes('\0'))) return { usage: 'the database URL holds a NUL byte' };
  const port = Number(url.port) || 5432;
  const host = at.target.host;
  const hostShown = host.includes(':') ? `[${host}]` : host;
  const clean = new URL(raw);
  clean.password = '';
  clean.hash = '';
  for (const key of ['password', 'sslpassword']) clean.searchParams.delete(key);
  return {
    target: {
      host, port, user, password, database: database || user,
      where: `${hostShown}:${port}`,
      url: clean.href,
      secrets: [...secrets].filter(Boolean).sort((a, b) => b.length - a.length),
    },
  };
}

export function frame(type, payload = Buffer.alloc(0)) {
  const head = type ? 5 : 4;
  const b = Buffer.alloc(head + payload.length);
  if (type) b.write(type, 0, 'latin1');
  b.writeInt32BE(4 + payload.length, type ? 1 : 0);
  payload.copy(b, head);
  return b;
}

const cstr = (s) => Buffer.concat([Buffer.from(String(s), 'utf8'), Buffer.from([0])]);
const int16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };

// A message is buffered whole before it is parsed, so one declared larger
// than max is refused rather than read.
export function framer(max = MAX_RESULT + 64 * 1024) {
  let chunks = [];
  let have = 0;
  return function push(chunk) {
    chunks.push(chunk);
    have += chunk.length;
    const out = [];
    for (;;) {
      if (have < 5) break;
      if (chunks[0].length < 5) chunks = [Buffer.concat(chunks)];
      const len = chunks[0].readInt32BE(1);
      if (len < 4 || len > max) throw fail(`the server sent a message of ${len} bytes`, { code: 'PROTOCOL' });
      if (have < 1 + len) break;
      const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      out.push({ type: String.fromCharCode(all[0]), body: all.subarray(5, 1 + len) });
      const rest = all.subarray(1 + len);
      chunks = rest.length ? [rest] : [];
      have = rest.length;
    }
    return out;
  };
}

export function md5Password(user, password, salt) {
  const inner = createHash('md5').update(password, 'utf8').update(user, 'utf8').digest('hex');
  return `md5${createHash('md5').update(inner).update(salt).digest('hex')}`;
}

// RFC 4013, as Postgres's pg_saslprep applies it: a password the profile
// refuses is used as it is, so the same rule here signs in the same way.
export function saslprep(password) {
  if (/^[\x20-\x7e]*$/.test(password)) return password;
  const mapped = password
    .replace(/[\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200c\u200d\u2060\ufe00-\ufe0f\ufeff]/g, '')
    .normalize('NFKC');
  if (!mapped || /[\u0000-\u001f\u007f-\u009f\u0340\u0341\u200e\u200f\u202a-\u202e\u206a-\u206f\u2ff0-\u2ffb\ue000-\uf8ff\ufff9-\ufffd]/.test(mapped)) return password;
  return mapped;
}

const hmac = (key, text) => createHmac('sha256', key).update(text).digest();

// SCRAM-SHA-256 (RFC 5802, RFC 7677): from the client's first message
// (without its GS2 header) and the server's first, the client's final
// message and the signature the server must answer with.
export async function scramFinal({ password, clientFirstBare, serverFirst }) {
  const attrs = Object.fromEntries(serverFirst.split(',').map((a) => [a[0], a.slice(2)]));
  const clientNonce = /(?:^|,)r=([^,]*)/.exec(clientFirstBare)?.[1] ?? '';
  const nonce = attrs.r ?? '';
  if (!clientNonce || !nonce.startsWith(clientNonce) || nonce.length === clientNonce.length || !/^[\x21-\x2b\x2d-\x7e]+$/.test(nonce)) throw fail('the server\'s SCRAM nonce does not extend the client\'s');
  const salt = Buffer.from(attrs.s ?? '', 'base64');
  const iterations = Number(attrs.i);
  if (!salt.length) throw fail('the server\'s SCRAM salt is empty');
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) throw fail(`the server's SCRAM iteration count ${String(attrs.i).slice(0, 20)} is out of range`);
  const salted = await new Promise((res, rej) => pbkdf2(saslprep(password), salt, iterations, 32, 'sha256', (e, k) => (e ? rej(e) : res(k))));
  const clientKey = hmac(salted, 'Client Key');
  const storedKey = createHash('sha256').update(clientKey).digest();
  const withoutProof = `c=biws,r=${nonce}`;
  const authMessage = `${clientFirstBare},${serverFirst},${withoutProof}`;
  const signature = hmac(storedKey, authMessage);
  const proof = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) proof[i] = clientKey[i] ^ signature[i];
  return { clientFinal: `${withoutProof},p=${proof.toString('base64')}`, serverSignature: hmac(hmac(salted, 'Server Key'), authMessage) };
}

function errorFields(body) {
  const f = {};
  let i = 0;
  while (i < body.length && body[i] !== 0) {
    const key = String.fromCharCode(body[i]);
    const end = body.indexOf(0, i + 1);
    if (end < 0) break;
    f[key] = body.toString('utf8', i + 1, end);
    i = end + 1;
  }
  return f;
}

function rowDescription(body) {
  const n = body.readInt16BE(0);
  const fields = [];
  let i = 2;
  for (let k = 0; k < n; k++) {
    const end = body.indexOf(0, i);
    fields.push(body.toString('utf8', i, end));
    i = end + 1 + 18;
  }
  return fields;
}

function dataRow(body) {
  const n = body.readInt16BE(0);
  const row = [];
  let i = 2;
  for (let k = 0; k < n; k++) {
    const len = body.readInt32BE(i);
    i += 4;
    if (len < 0) { row.push(null); continue; }
    row.push(body.toString('utf8', i, i + len));
    i += len;
  }
  return row;
}

const STARTUP_NAME = /^[a-z_][a-z0-9_.]*$/i;

export async function connect(url, { resolver = lookup, timeoutMs = TIMEOUT, options = {} } = {}) {
  const parsed = parseDatabaseUrl(url);
  if (parsed.usage) throw fail(parsed.usage, { usage: true });
  if (parsed.refuse) throw fail(parsed.refuse, { refuse: true });
  const t = parsed.target;
  const scrub = (s) => t.secrets.reduce((m, p) => m.split(p).join('***'), String(s));
  let address;
  try { address = await resolveLoopback(t.host, resolver); } catch (e) {
    throw fail(`the database host ${t.where} is not loopback: ${scrub(e.message)}; nothing was sent`, { refuse: true });
  }
  const startup = { user: t.user, database: t.database, client_encoding: 'UTF8', application_name: 'kerckhoffs' };
  for (const [k, v] of Object.entries(options ?? {})) {
    if (!STARTUP_NAME.test(k) || ['user', 'database', 'replication', 'options'].includes(k)) throw fail(`${k} is not a startup setting kerckhoffs sends`, { usage: true });
    if (String(v).includes('\0')) throw fail(`the startup setting ${k} holds a NUL byte`, { usage: true });
    startup[k] = String(v);
  }

  const who = `as ${t.user} at ${t.where}`;
  const sock = net.connect({ host: address, port: t.port, family: address.includes(':') ? 6 : 4 });
  sock.setNoDelay(true);
  const push = framer();
  let closed = false;
  let closeReason = null;
  // The one thing waiting on the server: sign-in first, then each query.
  let waiting = null;

  const finish = (err, value) => {
    const w = waiting;
    if (!w) return;
    waiting = null;
    clearTimeout(w.timer);
    if (err) w.reject(err); else w.resolve(value);
  };
  const shut = (err) => {
    if (!closed) { closed = true; closeReason = err; sock.destroy(); }
    finish(err);
  };
  const wait = (handler, ms, late) => new Promise((resolve, reject) => {
    waiting = { resolve, reject, handler, timer: setTimeout(() => shut(late), ms) };
  });

  sock.on('data', (chunk) => {
    let msgs;
    try { msgs = push(chunk); } catch (e) { shut(e); return; }
    for (const m of msgs) {
      if (closed) return;
      if (m.type === 'N' || m.type === 'S' || m.type === 'A' || m.type === 'K' || m.type === 'v') continue;
      if (!waiting) {
        const f = m.type === 'E' ? errorFields(m.body) : null;
        shut(f ? fail(scrub(f.M ?? 'the server reported an error'), { code: f.C }) : fail(`the server sent an unexpected ${m.type} message`, { code: 'PROTOCOL' }));
        return;
      }
      try { waiting.handler(m); } catch (e) { shut(e); return; }
    }
  });
  sock.on('error', (e) => shut(fail(`the database ${t.where} could not be reached: ${scrub(e.message)}`, { code: e.code })));
  sock.on('close', () => shut(closeReason ?? waiting?.error ?? fail(`the connection to ${t.where} closed`, { code: 'CLOSED' })));

  const needPassword = () => { if (!t.password) throw fail(`the server asks for a password ${who}, and the URL has none`, { code: '28P01' }); };
  let scram = null;
  const signIn = wait((m) => {
    if (m.type === 'E') {
      const f = errorFields(m.body);
      throw fail(`sign-in ${who} failed: ${scrub(f.M ?? 'no message')}`, { code: f.C });
    }
    if (m.type === 'Z') {
      if (scram && !scram.verified) throw fail(`the server ${t.where} did not prove it knows the password; sign-in refused`, { code: 'SCRAM' });
      finish(null);
      return;
    }
    if (m.type !== 'R') throw fail(`the server sent ${m.type} during sign-in`, { code: 'PROTOCOL' });
    const code = m.body.readInt32BE(0);
    const rest = m.body.subarray(4);
    // Once SCRAM has started, a request for the password itself or its MD5
    // is a downgrade, never a step Postgres takes.
    if (scram && (code === 3 || code === 5)) throw fail(`the server ${t.where} asked for a weaker sign-in after SCRAM; sign-in refused`, { code: 'SCRAM' });
    if (code === 0) {
      if (scram && !scram.verified) throw fail(`the server ${t.where} did not prove it knows the password; sign-in refused`, { code: 'SCRAM' });
    } else if (code === 3) {
      needPassword();
      sock.write(frame('p', cstr(t.password)));
    } else if (code === 5) {
      needPassword();
      sock.write(frame('p', cstr(md5Password(t.user, t.password, rest.subarray(0, 4)))));
    } else if (code === 10) {
      const mechanisms = rest.toString('utf8').split('\0').filter(Boolean);
      if (!mechanisms.includes('SCRAM-SHA-256')) throw fail(`the server offers ${mechanisms.join(', ') || 'no'} SASL mechanism, not SCRAM-SHA-256`, { code: 'AUTH' });
      needPassword();
      // Postgres takes the user from the startup message, so n= is empty.
      const clientFirstBare = `n=,r=${randomBytes(18).toString('base64')}`;
      const first = Buffer.from(`n,,${clientFirstBare}`);
      scram = { clientFirstBare, verified: false, signature: null, pending: null };
      sock.write(frame('p', Buffer.concat([cstr('SCRAM-SHA-256'), int32(first.length), first])));
    } else if (code === 11) {
      if (!scram || scram.pending) throw fail('the server sent SCRAM out of order', { code: 'SCRAM' });
      scram.pending = scramFinal({ password: t.password, clientFirstBare: scram.clientFirstBare, serverFirst: rest.toString('utf8') }).then(({ clientFinal, serverSignature }) => {
        scram.signature = serverSignature;
        if (!closed) sock.write(frame('p', Buffer.from(clientFinal)));
      }, (e) => shut(fail(`sign-in ${who} failed: ${e.message}`, { code: 'SCRAM' })));
      // The server answers only after the final message, so nothing else
      // arrives while pbkdf2 runs.
    } else if (code === 12) {
      const text = rest.toString('utf8');
      const v = /^v=([A-Za-z0-9+/=]+)$/.exec(text);
      const got = v ? Buffer.from(v[1], 'base64') : null;
      if (!scram?.signature || !got || got.length !== 32 || !timingSafeEqual(got, scram.signature)) {
        throw fail(`the server ${t.where} answered SCRAM with a signature that does not verify; sign-in refused`, { code: 'SCRAM' });
      }
      scram.verified = true;
    } else {
      throw fail(`the server asks for authentication method ${code}, which kerckhoffs does not support`, { code: 'AUTH' });
    }
  }, timeoutMs, fail(`no sign-in ${who} in ${timeoutMs / 1000} s`, { code: 'TIMEOUT' }));
  sock.write(frame('', Buffer.concat([int32(PROTOCOL), ...Object.entries(startup).flatMap(([k, v]) => [cstr(k), cstr(v)]), Buffer.from([0])])));
  await signIn;

  let queue = Promise.resolve();
  function run(messages, ms) {
    const go = () => {
      if (closed) return Promise.reject(fail(`the connection to ${t.where} is closed`, { code: 'CLOSED' }));
      let current = null;
      let last = null;
      let error = null;
      let bytes = 0;
      const p = wait((m) => {
        switch (m.type) {
          case 'T': current = { command: '', fields: rowDescription(m.body), rows: [] }; break;
          case 'D':
            bytes += m.body.length;
            if (bytes > MAX_RESULT) throw fail(`the result is over ${MAX_RESULT / 1024 / 1024} MB; the connection was closed`, { code: 'TOO_LARGE' });
            if (!current) current = { command: '', fields: [], rows: [] };
            current.rows.push(dataRow(m.body));
            break;
          case 'C':
            last = current ?? { command: '', fields: [], rows: [] };
            last.command = m.body.toString('utf8', 0, Math.max(0, m.body.indexOf(0)));
            current = null;
            break;
          case 'I': last = { command: '', fields: [], rows: [] }; current = null; break;
          case 'E':
            if (!error) {
              const f = errorFields(m.body);
              error = fail(scrub(f.M ?? 'the server reported an error'), { code: f.C });
              // A FATAL error is followed by a close, not ReadyForQuery.
              waiting.error = error;
            }
            break;
          case 'Z':
            if (error) finish(error); else finish(null, last ?? current ?? { command: '', fields: [], rows: [] });
            break;
          case '1': case '2': case '3': case 'n': case 't': case 's': break;
          default: throw fail(`the server sent ${m.type}, which kerckhoffs does not handle; the connection was closed`, { code: 'PROTOCOL' });
        }
      }, ms, fail(`the query took longer than ${ms / 1000} s; the connection was closed`, { code: 'TIMEOUT' }));
      sock.write(Buffer.concat(messages));
      return p;
    };
    const result = queue.then(go, go);
    queue = result.catch(() => {});
    return result;
  }
  const sqlText = (sql) => {
    const s = String(sql);
    if (s.includes('\0')) throw fail('a query cannot hold a NUL byte', { code: 'USAGE' });
    return s;
  };

  return {
    target: t.url,
    async query(sql, { timeoutMs: ms = timeoutMs } = {}) {
      return run([frame('Q', cstr(sqlText(sql)))], ms);
    },
    async execute(sql, params = [], { timeoutMs: ms = timeoutMs } = {}) {
      const text = sqlText(sql);
      const values = params.map((v) => {
        if (v === null || v === undefined) return int32(-1);
        const b = Buffer.from(String(v), 'utf8');
        return Buffer.concat([int32(b.length), b]);
      });
      return run([
        frame('P', Buffer.concat([cstr(''), cstr(text), int16(0)])),
        frame('B', Buffer.concat([cstr(''), cstr(''), int16(0), int16(values.length), ...values, int16(0)])),
        frame('D', Buffer.concat([Buffer.from('P'), cstr('')])),
        frame('E', Buffer.concat([cstr(''), int32(0)])),
        frame('S'),
      ], ms);
    },
    close() {
      if (closed) return Promise.resolve();
      closed = true;
      closeReason = fail(`the connection to ${t.where} is closed`, { code: 'CLOSED' });
      return new Promise((resolve) => {
        sock.once('close', resolve);
        sock.end(frame('X'));
        setTimeout(() => { sock.destroy(); resolve(); }, 1000).unref();
      });
    },
  };
}
