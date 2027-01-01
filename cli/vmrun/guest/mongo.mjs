// Makes the VM's own MongoDB ready for the app: one member of a replica set, since Prisma and every transaction
// refuse a server that is none, and the user app. MongoDB's server package brings no client, so this speaks its
// protocol itself: a command in BSON inside one OP_MSG.
//   node mongo.mjs [port]
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';

const OP_MSG = 2013;
const cstring = (s) => Buffer.from(`${s}\0`);
const int32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n);
  return b;
};

export function bson(doc) {
  const parts = Object.entries(doc).map(([k, v]) => {
    const [type, body] =
      typeof v === 'string' ? [2, Buffer.concat([int32(Buffer.byteLength(v) + 1), cstring(v)])] : Number.isInteger(v) ? [16, int32(v)] : [Array.isArray(v) ? 4 : 3, bson(v)];
    return Buffer.concat([Buffer.from([type]), cstring(k), body]);
  });
  const body = Buffer.concat(parts);
  return Buffer.concat([int32(body.length + 5), body, Buffer.from([0])]);
}

const FIXED = { 7: 12, 9: 8, 10: 0, 17: 8, 18: 8, 19: 16 };
// The top fields of a reply that are a number, a word or yes or no; the others are stepped over.
export function fieldsOf(b) {
  const out = {};
  let at = 4;
  while (b[at]) {
    const type = b[at];
    const end = b.indexOf(0, at + 1);
    const name = b.toString('utf8', at + 1, end);
    at = end + 1;
    if (type === 1) (out[name] = b.readDoubleLE(at)), (at += 8);
    else if (type === 2) (out[name] = b.toString('utf8', at + 4, at + 3 + b.readInt32LE(at))), (at += 4 + b.readInt32LE(at));
    else if (type === 3 || type === 4) at += b.readInt32LE(at);
    else if (type === 5) at += 5 + b.readInt32LE(at);
    else if (type === 8) (out[name] = b[at] === 1), (at += 1);
    else if (type === 16) (out[name] = b.readInt32LE(at)), (at += 4);
    else if (type in FIXED) at += FIXED[type];
    else throw new Error('a reply this cannot read');
  }
  return out;
}

export function ask(port, command) {
  return new Promise((done, fail) => {
    const doc = bson(command);
    const head = Buffer.concat([int32(21 + doc.length), int32(1), int32(0), int32(OP_MSG), int32(0), Buffer.from([0])]);
    const socket = connect(port, '127.0.0.1', () => socket.write(Buffer.concat([head, doc])));
    let got = Buffer.alloc(0);
    socket.setTimeout(5000, () => socket.destroy(new Error('no answer')));
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('closed without an answer')));
    socket.on('data', (d) => {
      got = Buffer.concat([got, d]);
      if (got.length < 4 || got.length < got.readInt32LE(0)) return;
      try {
        done(fieldsOf(got.subarray(21)));
      } catch (e) {
        fail(e);
      }
      socket.destroy();
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms) {
  for (const end = Date.now() + ms; ; await sleep(250)) {
    const v = await what().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error('MongoDB did not get ready');
  }
}

export async function prepare(port = 27017, ms = 60_000) {
  const hello = () => ask(port, { hello: 1, $db: 'admin' });
  await until(hello, ms);
  await ask(port, { replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] }, $db: 'admin' });
  await until(async () => (await hello()).isWritablePrimary, ms);
  // A driver looks for the user in the database its address names, or in admin.
  for (const db of ['admin', 'app']) {
    const said = await ask(port, { createUser: 'app', pwd: 'app', roles: [{ role: 'root', db: 'admin' }], $db: db });
    if (said.ok !== 1) throw new Error(`no user: ${said.errmsg}`);
  }
}

// How many writes the replica set has logged. Its own, made on a clock and for sessions, are none of the app's.
export async function writes(port = 27017) {
  const said = await ask(port, { count: 'oplog.rs', query: { op: { $ne: 'n' }, ns: { $nin: ['config.system.sessions', 'config.transactions'] } }, $db: 'local' });
  if (said.ok !== 1 || !Number.isInteger(said.n)) throw new Error('its log could not be read');
  return said.n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  prepare(Number(process.argv[2] ?? 27017)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
