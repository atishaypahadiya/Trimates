import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type IncomingMessage, request, type Server } from 'node:http';
import { type AddressInfo, connect, createServer as createNet, type Server as NetServer, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { type Door, type Way, TOKEN, waysInto, withDoor as opened } from './look-door.js';

// A server on this Mac stands for the app in the VM, and nc for the ssh that leads to it.
const nc = (port: number): Way => ({ program: '/usr/bin/nc', args: ['127.0.0.1', String(port)], env: {} });
// As the hidden browser asks: with the token of the door that is open.
let token = '';
const withDoor: typeof opened = (ways, signal, use, most) => opened(ways, signal, (d) => ((token = d.token), use(d)), most);
const open: Server[] = [];
const nets: NetServer[] = [];
afterEach(() => void nets.splice(0).forEach((s) => s.close()));
afterEach(() => void open.splice(0).forEach((s) => (s.closeAllConnections(), s.close())));

async function guest(answer: (url: string) => { status?: number; body?: string | Buffer; hang?: true } = () => ({ body: 'hello' })) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const a = answer(req.url!);
    if (a.hang) return void res.write('first');
    res.writeHead(a.status ?? 200, { 'content-type': 'text/html', 'x-from': 'guest' }).end(a.body ?? '');
  });
  server.on('upgrade', (req, socket) => (asked.push(`upgrade ${req.url}`), socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')));
  open.push(server.listen(0, '127.0.0.1'));
  await once(server, 'listening');
  return { port: (server.address() as AddressInfo).port, asked };
}

function ask(port: number, o: { method?: string; path?: string; headers?: Record<string, string>; body?: string; host?: string } = {}): Promise<{ status: number; body: string; from?: string } | { refused: string }> {
  return new Promise((done) => {
    const req = request({ host: o.host ?? '127.0.0.1', port, method: o.method ?? 'GET', path: o.path ?? '/', headers: { connection: 'close', ...(token ? { [TOKEN]: token } : {}), ...o.headers }, agent: false }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d)).on('end', () => done({ status: res.statusCode!, body, ...(res.headers['x-from'] ? { from: String(res.headers['x-from']) } : {}) })).on('error', (e) => done({ refused: (e as NodeJS.ErrnoException).code ?? e.message }));
    });
    req.on('error', (e) => done({ refused: (e as NodeJS.ErrnoException).code ?? e.message }));
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
    req.end(o.body);
  });
}
const raw = (port: number, text: string): Promise<string> =>
  new Promise((done) => {
    let got = '';
    const s = connect(port, '127.0.0.1', () => s.write(text.replace('\r\n', `\r\n${TOKEN}: ${token}\r\n`)));
    s.on('data', (d) => (got += d)).on('close', () => done(got)).on('error', () => {});
  });
const shut = async (port: number) => expect(await ask(port)).toEqual({ refused: 'ECONNREFUSED' });
const pipesTo = (port: number) => spawnSync('/usr/bin/pgrep', ['-f', `^/usr/bin/nc 127.0.0.1 ${port}$`], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
const never = new AbortController().signal;

describe('the one port', () => {
  it('is on 127.0.0.1 and on no other address of this Mac', async () => {
    const app = await guest();
    await withDoor([nc(app.port)], never, async (door) => {
      expect(await ask(door.port)).toEqual({ status: 200, body: 'hello', from: 'guest' });
      const held = spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-p', String(process.pid), `-iTCP:${door.port}`, '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' }).stdout;
      expect(held.split('\n').filter((l) => l.startsWith('n'))).toEqual([`n127.0.0.1:${door.port}`]);
      const others = Object.values(networkInterfaces()).flat().filter((a) => a && a.address !== '127.0.0.1' && !a.address.startsWith('fe80'));
      for (const a of others) expect(await ask(door.port, { host: a!.address }), a!.address).toHaveProperty('refused');
    });
  });

  it('lets GET and HEAD through and nothing else, which never reaches the app', async () => {
    const app = await guest();
    await withDoor([nc(app.port)], never, async (door) => {
      app.asked.length = 0;
      expect(await ask(door.port, { path: '/a?b=1' })).toMatchObject({ status: 200 });
      expect(await ask(door.port, { method: 'HEAD', path: '/b' })).toMatchObject({ status: 200, body: '' });
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE']) expect(await ask(door.port, { method }), method).toMatchObject({ status: 405 });
      expect(await ask(door.port, { method: 'GET', headers: { 'content-length': '2' }, body: 'hi' })).toMatchObject({ status: 400 });
      expect(await ask(door.port, { headers: { host: 'evil.example' } })).toMatchObject({ status: 400 });
      expect(await raw(door.port, `GET http://evil.example/ HTTP/1.1\r\nHost: 127.0.0.1:${door.port}\r\nConnection: close\r\n\r\n`)).toMatch(/^HTTP\/1.1 400 /);
      expect(app.asked).toEqual(['GET /a?b=1', 'HEAD /b']);
    });
  });

  it('takes no upgrade and no tunnel', async () => {
    const app = await guest();
    await withDoor([nc(app.port)], never, async (door) => {
      app.asked.length = 0;
      expect(await raw(door.port, `GET /live HTTP/1.1\r\nHost: 127.0.0.1:${door.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`)).toBe('');
      expect(await raw(door.port, `CONNECT 127.0.0.1:22 HTTP/1.1\r\nHost: 127.0.0.1:${door.port}\r\n\r\n`)).toBe('');
      expect(app.asked).toEqual([]);
    });
  });

  it('cuts an answer over its size, and a connection past the most at once', async () => {
    const app = await guest((url) => ({ body: url === '/big' ? Buffer.alloc(200_000, 'x') : 'ok' }));
    await withDoor([nc(app.port)], never, async (door) => {
      expect(await ask(door.port, { path: '/big' })).toHaveProperty('refused');
      const held = await Promise.all([1, 2].map(() => new Promise<ReturnType<typeof connect>>((done) => { const s = connect(door.port, '127.0.0.1', () => done(s)); s.on('error', () => {}); })));
      await new Promise((r) => setTimeout(r, 50));
      expect(await ask(door.port)).toHaveProperty('refused');
      held.forEach((s) => s.destroy());
      await expect.poll(() => ask(door.port)).toMatchObject({ status: 200 });
    }, { bytes: 100_000, connections: 2 });
  });
});

// An app that writes its own HTTP, first answering as it should so that the door opens.
async function raws(second: string, end = false) {
  let n = 0;
  const server = createNet((s) => void s.on('error', () => {}).on('data', () => (n++ ? s.write(Buffer.from(second, 'latin1')) && end && s.end() : s.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok'))));
  nets.push(server.listen(0, '127.0.0.1'));
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

describe('an app that means harm', () => {
  it('ends its own connection by what it answers, and never Trimates', async () => {
    const module = fileURLToPath(new URL('./look-door.ts', import.meta.url));
    const H = 'HTTP/1.1 200 OK\r\n';
    const answers = ['HTTP/1.1 099 X\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 000 X\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 999 X\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 101 S\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\njunk', `HTTP/1.1 103 E\r\n: x\r\n\r\n${H}\r\n`, `${H}: x\r\nContent-Length: 2\r\n\r\nok`, `${H}X: \xe9\x01\r\nContent-Length: 2\r\n\r\nok`, `${H}Transfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\x01: y\r\n\r\n`, '\x00 nonsense\r\n\r\n'];
    for (const answer of answers) {
      const way = nc(await raws(answer));
      const script = `const { withDoor, TOKEN } = await import(${JSON.stringify(module)}); const http = await import('node:http');
        await withDoor([${JSON.stringify(way)}], new AbortController().signal, async (d) => { for (const path of ['/a', '/b']) await new Promise((ok) => http.get({ host: '127.0.0.1', port: d.port, path, agent: false, timeout: 3000, headers: { [TOKEN]: d.token } }, (r) => r.resume().on('close', ok)).on('timeout', function () { this.destroy(); }).on('error', ok)); });
        console.log('alive');`;
      const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      await once(child, 'close');
      expect(out.trim(), JSON.stringify(answer.slice(0, 30))).toBe('alive');
    }
  }, 60_000);

  it('pushes nothing live, and sends no more than the door takes in all', async () => {
    const live = await raws('HTTP/1.1 200 OK\r\nContent-Type: Text/Event-Stream; charset=utf-8\r\n\r\ndata: now\n\n');
    await withDoor([nc(live)], never, async (door) => {
      const got = await ask(door.port, { path: '/sse' });
      expect(got).toMatchObject({ status: 502, body: '' });
    });
    const app = await guest(() => ({ body: Buffer.alloc(40_000, 'x') }));
    await withDoor([nc(app.port)], never, async (door) => {
      app.asked.length = 0;
      expect(await ask(door.port, { headers: { accept: 'text/html, text/event-stream' } })).toMatchObject({ status: 406 });
      expect(app.asked).toEqual([]);
      for (let i = 0; i < 2; i++) expect(await ask(door.port)).toMatchObject({ status: 200 });
      expect(await ask(door.port)).toHaveProperty('refused');
      expect(await ask(door.port)).toMatchObject({ status: 503 });
    }, { all: 100_000 });
  });
});

describe('who may come in', () => {
  it('is the hidden browser alone, by a token that is new for each door and never reaches the app', async () => {
    const heads: string[] = [];
    const app = await guest();
    open.at(-1)!.on('request', (req: IncomingMessage) => void heads.push(JSON.stringify(req.headers)));
    const tokens: string[] = [];
    for (let i = 0; i < 2; i++)
      await withDoor([nc(app.port)], never, async (door) => {
        tokens.push(door.token);
        app.asked.length = 0;
        // A page in the person's own browser, with their cookies for this address.
        for (const wrong of ['', 'x', door.token.slice(1), `${door.token.slice(0, -1)}!`]) expect(await ask(door.port, { headers: { [TOKEN]: wrong, cookie: 'session=theirs', origin: 'https://evil.example' } })).toEqual({ status: 403, body: '' });
        expect(app.asked).toEqual([]);
        expect(await ask(door.port)).toMatchObject({ status: 200 });
        // What the browser asks for by itself carries its cookies and no header; the app's own cookies go on to it.
        expect(await ask(door.port, { headers: { [TOKEN]: '', cookie: `${TOKEN}=${door.token}x; a=1` } })).toMatchObject({ status: 403 });
        expect(await ask(door.port, { headers: { [TOKEN]: '', cookie: `a=1; ${TOKEN}=${door.token}; b=2` } })).toMatchObject({ status: 200 });
        expect(JSON.parse(heads.at(-1)!).cookie).toBe('a=1; b=2');
      });
    expect(tokens.map((t) => Buffer.from(t, 'hex').length)).toEqual([32, 32]);
    expect(tokens[0]).not.toBe(tokens[1]);
    expect(heads.length).toBeGreaterThan(1);
    expect(heads.join()).not.toMatch(new RegExp(`${TOKEN}|${tokens.join('|')}`, 'i'));
  });
});

// The fence knows an address on this Mac only as localhost, which is each one it has.
const lan = Object.values(networkInterfaces()).flat().find((a) => a?.family === 'IPv4' && !a.internal)?.address;
describe.each([['::1', '::1'], ...(lan ? [['its own in the network', lan]] : [])])('a port whose number is taken on another address of this Mac, %s', (_, address) => {
  it('is given back for another, and with none free nothing is opened', async () => {
    const app = await guest();
    const taken: number[] = [];
    const held = async (most: number) => {
      taken.length = 0;
      return opened([nc(app.port)], never, async (d) => d.port, { listening: async (port) => {
        if (taken.length >= most) return;
        taken.push(port);
        const s = createNet().listen(port, address);
        nets.push(s);
        await once(s, 'listening');
      } });
    };
    const port = await held(2);
    expect(taken).toHaveLength(2);
    expect(taken).not.toContain(port);
    await expect(held(99)).rejects.toThrow('no port was free on every address of this Mac');
    expect(taken).toHaveLength(5);
    for (const p of taken) await shut(p);
  });
});

describe('a way in that is refused', () => {
  it('gives the next one its turn, and with none left nothing is opened', async () => {
    const app = await guest();
    const no: Way = { program: '/usr/bin/false', args: [], env: {} };
    await withDoor([no, nc(app.port)], never, async (door) => expect(await ask(door.port)).toMatchObject({ body: 'hello' }));
    let used = false;
    await expect(withDoor([no], never, async () => void (used = true))).rejects.toThrow('the app in the VM could not be reached');
    expect(used).toBe(false);
  });
});

describe('nothing stays open', () => {
  const during = async (end: (door: Door) => Promise<void>, signal = never) => {
    const app = await guest((url) => (url === '/slow' ? { hang: true } : { body: 'ok' }));
    let port = 0;
    await withDoor([nc(app.port)], signal, async (door) => {
      port = door.port;
      void ask(port, { path: '/slow' });
      await expect.poll(() => pipesTo(app.port).length).toBeGreaterThan(0);
      await end(door);
    }).catch(() => {});
    await shut(port);
    expect(pipesTo(app.port)).toEqual([]);
  };

  it('once it is done', () => during(async () => {}));
  it('once what it was opened for fails', () => during(async () => Promise.reject(new Error('no'))));
  it('once the run is stopped, before what it was opened for has ended', async () => {
    const stop = new AbortController();
    await during(async (door) => {
      stop.abort();
      await expect.poll(() => ask(door.port)).toEqual({ refused: 'ECONNREFUSED' });
    }, stop.signal);
  });

  it('once the process that opened it is killed with SIGKILL', async () => {
    const app = await guest((url) => (url === '/slow' ? { hang: true } : { body: 'ok' }));
    const module = fileURLToPath(new URL('./look-door.ts', import.meta.url));
    const script = `const { withDoor } = await import(${JSON.stringify(module)}); await withDoor([${JSON.stringify(nc(app.port))}], new AbortController().signal, async (d) => { console.log(d.port, d.token); await new Promise((r) => setTimeout(r, 60000)); });`;
    const parent = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [said] = (await once(parent.stdout!, 'data')) as [Buffer];
    const [port, its] = String(said).trim().split(' ').map((x, i) => (i ? x : Number(x))) as [number, string];
    token = its;
    void ask(port, { path: '/slow' });
    await expect.poll(() => app.asked.includes('GET /slow')).toBe(true);
    expect(pipesTo(app.port).length).toBeGreaterThan(0);
    process.kill(parent.pid!, 'SIGKILL');
    await once(parent, 'exit');
    await shut(port);
    await expect.poll(() => pipesTo(app.port)).toEqual([]);
  });
});

describe('the way into a VM', () => {
  it('is an ssh of its own to that VM, to 127.0.0.1 and the port Trimates gave, with no key, setting or shared connection of the person', () => {
    const [ssh, shell] = waysInto({ name: 'trimates-20261231t190000z-12', port: 3000, limactl: '/opt/homebrew/bin/limactl', limaHome: '/Users/me/.lima', env: { PATH: '/usr/bin' } });
    expect(ssh!.program).toBe('/usr/bin/ssh');
    expect(ssh!.args.slice(0, 2)).toEqual(['-F', '/Users/me/.lima/trimates-20261231t190000z-12/ssh.config']);
    for (const set of ['ControlMaster=no', 'ControlPath=none', 'IdentityAgent=none', 'ForwardAgent=no', 'BatchMode=yes']) expect(ssh!.args).toContain(set);
    expect(ssh!.args.slice(-3)).toEqual(['-W', '127.0.0.1:3000', 'lima-trimates-20261231t190000z-12']);
    expect(ssh!.args.filter((a) => /^-[LRDgA]/.test(a))).toEqual([]);
    expect([shell!.program, ...shell!.args.slice(0, 4), shell!.args.at(-1)]).toEqual(['/opt/homebrew/bin/limactl', 'shell', '--workdir', '/', 'trimates-20261231t190000z-12', '3000']);
  });

  it('is refused for any other name or port', () => {
    const at = (name: string, port: number) => () => waysInto({ name, port, limactl: 'limactl', limaHome: '/l', env: {} });
    expect(at('ws-base', 3000)).toThrow();
    expect(at('trimates-1 -oProxyCommand=x', 3000)).toThrow();
    expect(at('trimates-1', 0)).toThrow();
    expect(at('trimates-1', 70000)).toThrow();
  });

  it('pipes both ways by bash where ssh is refused', async () => {
    const app = await guest();
    const [, shell] = waysInto({ name: 'trimates-1', port: app.port, limactl: 'limactl', limaHome: '/l', env: { PATH: '/usr/bin:/bin' } });
    const here: Way = { program: '/bin/bash', args: shell!.args.slice(5), env: shell!.env };
    await withDoor([here], never, async (door) => expect(await ask(door.port)).toMatchObject({ body: 'hello' }));
  });

  // limactl runs ssh as its child, and the bash at its other end is told of an end only by its input or the app's.
  it.each(['its input', 'the app'])('leaves no program of its own once %s has ended', async (ends) => {
    const kept: Socket[] = [];
    const server = createNet({ allowHalfOpen: true }, (s) => void kept.push(s.on('error', () => {})));
    nets.push(server.listen(0, '127.0.0.1'));
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const args = waysInto({ name: 'trimates-1', port, limactl: 'limactl', limaHome: '/l', env: {} })[1]!.args.slice(5);
    const bash = spawn('/bin/bash', args, { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    await expect.poll(() => kept.length).toBe(1);
    const group = () => spawnSync('/usr/bin/pgrep', ['-g', String(bash.pid)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
    await expect.poll(() => group().length).toBeGreaterThan(1);
    if (ends === 'the app') kept[0]!.destroy();
    else bash.stdin.end();
    await expect.poll(group, { timeout: 4000 }).toEqual([]);
  });
});

