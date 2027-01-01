import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { Agent, createServer, type IncomingMessage, request, type ServerResponse } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';

// The one port a run opens on this Mac: from the hidden browser to the app in the run's own VM, to read its pages with and
// without a design edit. It is a listener of Trimates' own process, so it is gone when that process is, however it ends,
// and every connection is a pipe whose other end closes with it. Nothing in the VM can open one the other way.

// A program whose standard input and output are one connection to the app.
export type Way = { program: string; args: string[]; env: Record<string, string> };
// token: what every request to the port must carry in the header TOKEN, or in a cookie of
// that name where the browser takes no header. Any page open in the person's own browser can ask this
// address too, with their cookies for it, so only the hidden browser is given it.
export type Door = { port: number; url: string; token: string };
export const TOKEN = 'x-trimates-door';

const MAX_BYTES = 64 * 1024 * 1024;
// Of all answers of one door together.
const MAX_ALL = 1024 * 1024 * 1024;
const PORTS_TRIED = 5;
const LIVE = /\btext\/event-stream\b/i;
// A browser opens six to one address, and one that is closing may still hold its own.
const MAX_CONNECTIONS = 24;
const ANSWER_MS = 20_000;
const REACHES = /^(GET|HEAD)$/;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'http2-settings']);

// Bash holds the connection where sshd allows no forwarding; either end that closes ends both. Each cat is a child of this bash
// itself, by its own id: a kill of a subshell would leave the cat in it running.
const BY_BASH = [
  'exec 3<>"/dev/tcp/127.0.0.1/$1" 4<&0 || exit 1',
  'cat <&3 3>&- 4<&- & a=$!',
  'cat <&4 >&3 4<&- & b=$!',
  'exec 3>&- 4<&-',
  "trap 'kill $a $b 2>/dev/null' EXIT",
  'while kill -0 $a 2>/dev/null && kill -0 $b 2>/dev/null; do sleep 0.2; done',
].join('; ');

// Lima's own settings for that one VM, but a connection of its own: a shared one would outlive Trimates. No key, agent or
// setting of the person's is read.
export function waysInto(o: { name: string; port: number; limactl: string; limaHome: string; env: Record<string, string> }): Way[] {
  if (!/^trimates-[\w-]{1,80}$/.test(o.name)) throw new Error('not a VM of a run');
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) throw new Error('not a port');
  const set = ['ControlMaster=no', 'ControlPath=none', 'ControlPersist=no', 'IdentityAgent=none', 'ForwardAgent=no', 'BatchMode=yes', 'PermitLocalCommand=no', 'ConnectTimeout=10', 'LogLevel=ERROR'];
  return [
    { program: '/usr/bin/ssh', args: ['-F', join(o.limaHome, o.name, 'ssh.config'), ...set.flatMap((s) => ['-o', s]), '-W', `127.0.0.1:${o.port}`, `lima-${o.name}`], env: o.env },
    { program: o.limactl, args: ['shell', '--workdir', '/', o.name, 'bash', '-c', BY_BASH, '_', String(o.port)], env: o.env },
  ];
}

// One connection to the app, in the shape node's http asks of a socket.
class Pipe extends Duplex {
  child: ChildProcess;
  constructor(way: Way) {
    super({ allowHalfOpen: false });
    this.child = spawn(way.program, way.args, { cwd: '/', env: way.env, stdio: ['pipe', 'pipe', 'ignore'] });
    // One that waits to be used again has nobody else to hear its error.
    this.on('error', () => {});
    this.child.on('error', (e) => this.destroy(e));
    this.child.stdin!.on('error', (e) => this.destroy(e));
    this.child.stdout!.on('data', (d: Buffer) => void (this.push(d) || this.child.stdout!.pause())).on('end', () => this.push(null));
  }
  override _read() {
    this.child.stdout!.resume();
  }
  override _write(chunk: Buffer, encoding: BufferEncoding, done: (error?: Error | null) => void) {
    this.child.stdin!.write(chunk, encoding, done);
  }
  override _final(done: () => void) {
    this.child.stdin!.end(done);
  }
  override _destroy(error: Error | null, done: (error?: Error | null) => void) {
    // What a way in has started itself ends with its input, as when Trimates is killed.
    this.child.stdin!.destroy();
    this.child.stdout!.destroy();
    this.child.kill('SIGKILL');
    done(error);
  }
  setKeepAlive() {
    return this;
  }
  setNoDelay() {
    return this;
  }
  setTimeout() {
    return this;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
}

class Pipes extends Agent {
  way: Way;
  all: Set<Pipe>;
  constructor(way: Way, all: Set<Pipe>) {
    super({ keepAlive: true, maxSockets: 1 });
    this.way = way;
    this.all = all;
  }
  override createConnection(): Duplex {
    const pipe = new Pipe(this.way);
    this.all.add(pipe);
    pipe.child.once('close', () => this.all.delete(pipe));
    return pipe;
  }
}

async function firstThatAnswers(ways: Way[], all: Set<Pipe>, signal: AbortSignal): Promise<Way | undefined> {
  for (const way of ways) {
    if (signal.aborted) return undefined;
    const agent = new Pipes(way, all);
    const answered = await new Promise<boolean>((done) => {
      const req = request({ agent, path: '/', host: '127.0.0.1', signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) }, (res) => (res.destroy(), done(true)));
      req.on('error', () => done(false)).end();
    });
    agent.destroy();
    if (answered) return way;
  }
  return undefined;
}

// The fence knows an address on this Mac only as localhost, and by that lets the browser reach the same number on every
// address the Mac has: nothing may answer on any of them but the door.
const answers = (host: string, port: number) =>
  new Promise<boolean>((done) => {
    const s = connect({ port, host, timeout: 1000 });
    const say = (taken: boolean) => (s.destroy(), done(taken));
    s.on('connect', () => say(true)).on('timeout', () => say(false)).on('error', () => say(false));
  });
const takenElsewhere = async (port: number) => {
// Those that hold only with the name of their interface are left out: no page can name one, and on a tunnel none answers.
  const own = Object.values(networkInterfaces()).flatMap((list) => (list ?? []).flatMap((a) => (a.family === 'IPv6' && a.scopeid ? [] : [a.address])));
  return (await Promise.all([...new Set(['::1', ...own])].filter((a) => a !== '127.0.0.1').map((a) => answers(a, port)))).includes(true);
};

const cookies = (req: IncomingMessage) => (req.headers.cookie ?? '').split(';').map((c) => c.trim()).filter(Boolean);

const refuse = (res: ServerResponse, status: number) => void res.writeHead(status, { connection: 'close', 'content-length': '0' }).end();

// Opens the port for as long as use runs, and closes it however that ends. It is closed at once when the run is stopped.
export async function withDoor<T>(ways: Way[], signal: AbortSignal, use: (door: Door) => Promise<T>, { bytes = MAX_BYTES, all: most = MAX_ALL, connections = MAX_CONNECTIONS, listening }: { bytes?: number; all?: number; connections?: number; listening?: (port: number) => Promise<void> } = {}): Promise<T> {
  const all = new Set<Pipe>();
  const agents = new Map<Socket, Pipes>();
  let way: Way | undefined;
  let port = 0;
  let passed = 0;
  const token = randomBytes(32).toString('hex');
  const known = (given: unknown) => typeof given === 'string' && given.length === token.length && Buffer.byteLength(given) === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token));

  // The app writes every byte of an answer, and one that node refuses to pass on throws: that ends its connection alone.
  const guarded = <A extends unknown[]>(res: ServerResponse, out: () => { destroy(): void } | undefined, f: (...a: A) => void) => (...a: A) => {
    try {
      f(...a);
    } catch {
      out()?.destroy();
      res.destroy();
    }
  };
  const pass = (req: IncomingMessage, res: ServerResponse, again = false) => {
    const agent = agents.get(req.socket);
    if (!agent) return void res.destroy();
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k) && k !== TOKEN && k !== 'cookie'));
    const cookie = cookies(req).filter((c) => !c.startsWith(`${TOKEN}=`)).join('; ');
    if (cookie) headers.cookie = cookie;
    let out: ReturnType<typeof request> | undefined;
    guarded(res, () => out, () => {
      out = request({ agent, method: req.method!, path: req.url!, headers, host: '127.0.0.1' }, guarded(res, () => out, (from: IncomingMessage) => {
        from.on('error', () => res.destroy());
        if (from.statusCode! < 200 || from.statusCode! > 599) throw new Error('no status of an answer');
        // A page that is pushed to after it was read is one that never stands still.
        if (LIVE.test(String(from.headers['content-type'] ?? ''))) {
          refuse(res, 502);
          return void from.destroy();
        }
        let sent = 0;
        res.writeHead(from.statusCode!, Object.fromEntries(Object.entries(from.headers).filter(([k]) => !HOP.has(k))));
        from.on('data', guarded(res, () => out, (d: Buffer) => {
          sent += d.length;
          passed += d.length;
          if (sent > bytes || passed > most) {
            from.destroy();
            res.destroy();
          } else if (!res.write(d)) from.pause();
        }));
        res.on('drain', () => from.resume());
        from.on('end', guarded(res, () => out, () => void res.end()));
      }));
      // An app may close a kept connection just as it is used again.
      out.on('error', () => (out!.reusedSocket && !again && !res.headersSent && !res.destroyed ? pass(req, res, true) : res.destroy()));
      out.on('upgrade', (_res, socket) => (socket.destroy(), res.destroy()));
      res.on('close', () => void (res.writableFinished || out!.destroy()));
      out.end();
    })();
  };
  const server = createServer({ maxHeaderSize: 32 * 1024 }, (req, res) => {
    if (!known(req.headers[TOKEN]) && !cookies(req).some((c) => c.startsWith(`${TOKEN}=`) && known(c.slice(TOKEN.length + 1)))) return refuse(res, 403);
    if (!REACHES.test(req.method ?? '')) return refuse(res, 405);
    // Another name for this address is a page elsewhere that had the browser come here.
    if (!req.url?.startsWith('/') || req.headers.host !== `127.0.0.1:${port}` || req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) return refuse(res, 400);
    if (LIVE.test(req.headers.accept ?? '')) return refuse(res, 406);
    if (passed >= most) return refuse(res, 503);
    pass(req, res);
  });
  server.maxConnections = connections;
  server.on('upgrade', (_req, socket) => socket.destroy()).on('connect', (_req, socket) => socket.destroy());
  server.on('connection', (socket) => {
    const agent = new Pipes(way!, all);
    agents.set(socket, agent);
    socket.on('close', () => {
      agents.delete(socket);
      agent.destroy();
    });
  });

  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      const ended = [...all].map((p) => once(p.child, 'close').catch(() => {}));
      const shut = server.listening ? once(server, 'close') : undefined;
      server.close();
      server.closeAllConnections();
      for (const agent of agents.values()) agent.destroy();
      for (const pipe of all) pipe.destroy();
      await Promise.all([shut, ...ended]);
    })());
  const onAbort = () => void close();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    way = await firstThatAnswers(ways, all, signal);
    if (!way) throw new Error('the app in the VM could not be reached');
    for (let n = 0; !port; n++) {
      if (signal.aborted) throw new Error('the run was stopped');
      if (n === PORTS_TRIED) throw new Error('no port was free on every address of this Mac');
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const at = server.address() as AddressInfo;
      if (at.address !== '127.0.0.1') throw new Error('the port was opened on another address');
      await listening?.(at.port);
      const taken = await takenElsewhere(at.port);
      if (signal.aborted) throw new Error('the run was stopped');
      if (!taken) port = at.port;
      else {
        const shut = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await shut;
      }
    }
    if (signal.aborted) throw new Error('the run was stopped');
    return await use({ port, url: `http://127.0.0.1:${port}/`, token });
  } finally {
    signal.removeEventListener('abort', onAbort);
    await close();
  }
}
