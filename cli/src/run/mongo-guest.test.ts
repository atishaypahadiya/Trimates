import { readFileSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { MONGO_PINNED } from './node-major.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { bson, fieldsOf, prepare, writes } from '../../vmrun/guest/mongo.mjs';

const read = (f: string) => readFileSync(new URL(`../../vmrun/${f}`, import.meta.url), 'utf8');
let stop: (() => void) | undefined;
afterEach(() => stop?.());

// A server that answers as MongoDB does: no primary until the set is made, and then only after a while.
async function server(answers: { user?: object; count?: object } = {}) {
  const asked: Buffer[] = [];
  let made = 0;
  const s = createServer((c) =>
    c.on('data', (d) => {
      const doc = d.subarray(21);
      asked.push(doc);
      const name = doc.toString('utf8', 5, doc.indexOf(0, 5));
      if (name === 'replSetInitiate') made = 1;
      const body = name === 'hello' ? bson({ topologyVersion: { counter: 3 }, hosts: ['a'], ok: 1 }) : bson(answers.count && name === 'count' ? answers.count : answers.user && name === 'createUser' ? answers.user : { ok: 1 });
      const primary = Buffer.concat([Buffer.from([8]), Buffer.from('isWritablePrimary\0'), Buffer.from([made && made++ > 2 ? 1 : 0])]);
      const reply = name === 'hello' ? Buffer.concat([body.subarray(0, -1), primary, Buffer.from([0])]) : body;
      reply.writeInt32LE(reply.length);
      const head = Buffer.alloc(21);
      head.writeInt32LE(21 + reply.length);
      head.writeInt32LE(2013, 12);
      // In two pieces, as a socket may give it.
      c.write(head.subarray(0, 10));
      setTimeout(() => c.write(Buffer.concat([head.subarray(10), reply])), 5);
    }),
  );
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  stop = () => s.close();
  return { port: (s.address() as AddressInfo).port, asked };
}

describe("the VM's own MongoDB", () => {
  it('counts what was written by the log a replica set keeps, its own notes left out, and says nothing where it cannot', async () => {
    const s = await server({ count: { n: 12, ok: 1 } });
    expect(await writes(s.port)).toBe(12);
    const said = s.asked[0]!.toString('latin1');
    for (const part of ['oplog.rs', '$ne', 'config.system.sessions', 'local']) expect(said).toContain(part);
    stop!();
    await expect(writes((await server({ count: { ok: 0, errmsg: 'no' } })).port)).rejects.toThrow();
  });

  it('writes a command as BSON has it, and reads a reply past the fields it does not need', () => {
    expect(bson({ hello: 1, $db: 'a' }).toString('hex')).toBe('1b0000001068656c6c6f0001000000022464620002000000610000');
    const at = Buffer.from([9, 0x74, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const inner = Buffer.concat([at, bson({ n: { x: 1 }, errmsg: 'no', code: 51 }).subarray(4)]);
    expect(fieldsOf(Buffer.concat([Buffer.alloc(4), inner]))).toEqual({ errmsg: 'no', code: 51 });
  });
  it('is made a replica set, and is given its user only once it takes writes', async () => {
    const { port, asked } = await server();
    await prepare(port, 5000);
    const names = asked.map((d) => d.toString('utf8', 5, d.indexOf(0, 5)));
    expect(names.slice(0, 2)).toEqual(['hello', 'replSetInitiate']);
    expect(names.slice(-3)).toEqual(['hello', 'createUser', 'createUser']);
    expect(names.filter((n) => n === 'hello').length).toBeGreaterThan(2);
  });
  it('says so when the user is refused, or nothing answers', async () => {
    const { port } = await server({ user: { ok: 0, errmsg: 'not allowed' } });
    await expect(prepare(port, 5000)).rejects.toThrow('no user: not allowed');
    stop!();
    await expect(prepare(1, 300)).rejects.toThrow('did not get ready');
  });
  it('comes only from its own server, by its digest, and only where the recipe names it', () => {
    const guest = read('guest/guest.sh');
    expect(guest.match(/repo\.mongodb\.org/g)).toHaveLength(1);
    const step = guest.slice(guest.indexOf("index(\"mongodb\")"), guest.indexOf('repo.mongodb.org') + 200);
    expect(step).toMatch(/aarch64\) .*MONGO_SHA=[0-9a-f]{64}/);
    expect(step).toMatch(/x86_64\) .*MONGO_SHA=[0-9a-f]{64}/);
    expect(step).toContain(`/mongodb-org-server_${MONGO_PINNED}_$mongo_arch.deb" "$MONGO_SHA"`);
    expect(guest.indexOf('repo.mongodb.org')).toBeLessThan(guest.indexOf('useradd --create-home'));
    expect(read('host/launch.sh')).toContain('/opt/vmrun/mongo.mjs');
  });
});
