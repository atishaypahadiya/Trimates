import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doubtsOf, givenOf, heldBack } from './full-strength.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { store, unchunked } from '../../vmrun/guest/store.mjs';

let server: Server;
let at = '';
beforeAll(async () => {
  server = createServer(store());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
const call = async (method: string, path: string, body?: string, headers?: Record<string, string>) => {
  const r = await fetch(at + path, { method, ...(body === undefined ? {} : { body }), ...(headers ? { headers } : {}) });
  return [r.status, await r.text()] as const;
};

// What the clients themselves do with it was tried with minio 8 and @aws-sdk/client-s3 3.
describe('the stand-in for a file store', () => {
  it('counts what may change a file, and no reading, for whoever asks what was written', async () => {
    const writes = async () => Number((await fetch(`${at}/`)).headers.get('x-trimates-writes'));
    const before = await writes();
    await call('PUT', '/counted');
    await call('PUT', '/counted/a.txt', 'one');
    expect(await writes()).toBe(before + 2);
    await call('GET', '/counted/a.txt');
    await call('HEAD', '/counted');
    expect(await writes()).toBe(before + 2);
    await call('DELETE', '/counted/a.txt');
    await call('DELETE', '/counted');
    expect(await writes()).toBe(before + 4);
  });

  it('keeps what it is given, and says what is not there', async () => {
    expect((await call('HEAD', '/pics'))[0]).toBe(404);
    expect((await call('PUT', '/pics'))[0]).toBe(200);
    expect((await call('PUT', '/pics'))[0]).toBe(409);
    expect((await call('PUT', '/pics/a/1.txt', 'one'))[0]).toBe(200);
    expect(await call('GET', '/pics/a/1.txt')).toEqual([200, 'one']);
    expect((await call('GET', '/pics/none'))[1]).toContain('<Code>NoSuchKey</Code>');
    expect((await call('GET', '/pics?policy'))[1]).toContain('NoSuchBucketPolicy');
    expect((await call('GET', '/pics?list-type=2&delimiter=/'))[1]).toContain('<CommonPrefixes><Prefix>a/</Prefix></CommonPrefixes>');
    expect((await call('DELETE', '/pics'))[0]).toBe(409);
    expect((await call('DELETE', '/pics/a/1.txt'))[0]).toBe(204);
    expect((await call('DELETE', '/pics'))[0]).toBe(204);
  });
  it('takes a name for what it is, and nothing it is not', async () => {
    await call('PUT', '/b');
    await call('PUT', '/b/%3Cx%3E%26', '1');
    expect((await call('GET', '/b?list-type=2'))[1]).toContain('<Key>&lt;x&gt;&amp;</Key>');
    expect((await call('GET', '/b/%zz'))[0]).toBe(400);
    expect((await call('GET', '/__proto__/x'))[0]).toBe(404);
  });
  it('reads a body signed in pieces', () => {
    expect(unchunked(Buffer.from('3;chunk-signature=a\r\none\r\n2;chunk-signature=b\r\n+2\r\n0;chunk-signature=c\r\n\r\n')).toString()).toBe('one+2');
    expect(unchunked(Buffer.from('zz')).toString()).toBe('');
  });
  it('is started as nobody, on the port the recipe names', () => {
    const start = readFileSync(new URL('../../vmrun/guest/start.mjs', import.meta.url), 'utf8');
    expect(start).toMatch(/'trimates-store', '-p', 'User=nobody'/);
  });
});

describe('what is seen on a route that may use the stand-in', () => {
  it('goes to the person, even where the code itself falls back on that address', () => {
    const code = "const at = process.env.S3_ENDPOINT || 'http://127.0.0.1:9000';";
    const files = { files: ['files.js'], read: () => code };
    const recipe = { env: { S3_ENDPOINT: 'http://127.0.0.1:9000' } };
    const held = (r: Parameters<typeof givenOf>[0]) => heldBack(files, doubtsOf(files, '', givenOf(r, {})), true)('ssrf', ['GET /a'], true);
    expect(held(recipe)).toBeUndefined();
    expect(held({ ...recipe, store: { name: 'S3_ENDPOINT' } })).toBe("its S3_ENDPOINT is the address of a stand-in for its file store, run by Trimates, not from the project's production files or its code, and files.js:1 reads it, which may be on the way of that request");
  });
});
