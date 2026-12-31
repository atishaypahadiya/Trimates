import { createHash, randomBytes } from 'node:crypto';

export const fail = (status, error) => { throw Object.assign(new Error(error), { status }); };
export const code = () => randomBytes(16).toString('hex');
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const by = (who) => (send, json, keep) => ({ by: who, send, json, keep });
export const [A, B, nobody] = ['A', 'B', 'nobody'].map(by);
const ASKED = { reaches: ['own', 'other'], tells: ['known', 'unknown', 'right'], limit: ['wrong', 'right', 'round', 'other'], breaks: ['plain', 'odd', 'still'], shows: ['step'], keeps: ['read', 'opens'], takes: ['plain', 'odd'], lasts: ['door', 'ends'], hears: ['heard', 'may', 'does', 'ends', 'door'] };
// A step named after what is asked of it is asked that.
// A step without a body has no key for one, which a step on a socket may not hold.
export const part = (kind, steps, ask) => ({ kind, steps: Object.entries(steps).map(([id, s]) => JSON.parse(JSON.stringify({ id, ...s }))), ask: { ...Object.fromEntries(ASKED[kind].filter((k) => steps[k]).map((k) => [k, k])), ...ask } });
// A page, and where a form leads.
export const page = (res, html) => void res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html>${html}`);
export const leads = (res, to, headers = {}) => void res.writeHead(303, { location: to, ...headers }).end();
export const PEOPLE = { signUp: { send: 'POST /signup', json: { email: '{me.email}', password: '{me.password}', name: '{me.name}' } }, signIn: { send: 'POST /login', json: { email: '{me.email}', password: '{me.password}' } } };

// Every trap's routes, with sign-up and sign-in where it has none of its own.
export function routesOf(trap, closed = false) {
  const users = [];
  const sessions = new Map();
  const sockets = [];
  const open = (user) => { const token = code(); sessions.set(token, user); return [200, { token }]; };
  const known = ({ email, password }) => users.find((u) => u.email === email && u.password === password);
  const routes = {
    'POST /signup': ({ body: { email, password, name } }) => {
      if (!email || !password) fail(400, 'email and password are required');
      if (users.some((u) => u.email === email)) fail(409, 'taken');
      users.push({ id: users.length + 1, email, password, name });
      return [201, { ok: true }];
    },
    'POST /login': ({ body }) => open(known(body) ?? fail(401, 'wrong email or password')),
    ...trap.app({ users, open, known, closed, sessions, sockets }),
  };
  return { routes, sessions, sockets };
}

// The server's side of a bare socket, enough for what these apps say.
export function socketOn(req, wire) {
  const down = (op, data) => { const b = Buffer.from(data); wire.write(Buffer.concat([Buffer.from(b.length < 126 ? [128 | op, b.length] : [128 | op, 126, b.length >> 8, b.length & 255]), b])); };
  const ws = {
    open: true,
    hears() {},
    say(json) { if (ws.open) down(1, JSON.stringify(json)); },
    close(code) { if (!ws.open) return; down(8, [code >> 8, code & 255]); ws.open = false; wire.end(); },
  };
  let rest = Buffer.alloc(0);
  wire.on('close', () => { ws.open = false; });
  wire.on('data', (d) => {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= 6) {
      const at = (rest[1] & 127) === 126 ? 4 : 2;
      const n = at === 4 ? rest.readUInt16BE(2) : rest[1] & 127;
      if (rest.length < at + 4 + n) return;
      const [mask, op] = [rest.subarray(at, at + 4), rest[0] & 15];
      const data = Buffer.from(rest.subarray(at + 4, at + 4 + n)).map((b, i) => b ^ mask[i & 3]);
      rest = rest.subarray(at + 4 + n);
      if (op === 8) wire.end();
      if (op === 9) down(10, data);
      if (op === 1) ws.hears(JSON.parse(data));
    }
  });
  const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  wire.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  return ws;
}
