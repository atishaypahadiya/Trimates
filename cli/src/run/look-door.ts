import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { Agent, createServer, type IncomingMessage, request, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import { Duplex } from 'node:stream';

// The one port a run opens on this Mac: from the hidden browser to the app in the run's own VM, to read its pages with and
// without a design edit. It is a listener of Trimates' own process, so it is gone when that process is, however it ends,
// and every connection is a pipe whose other end closes with it. Nothing in the VM can open one the other way.

// A program whose standard input and output are one connection to the app.
export type Way = { program: string; args: string[]; env: Record<string, string> };
export type Door = { port: number; url: string };

const MAX_BYTES = 64 * 1024 * 1024;
// A browser opens six to one address, and one that is closing may still hold its own.
const MAX_CONNECTIONS = 24;
const ANSWER_MS = 20_000;
const REACHES = /^(GET|HEAD)$/;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'http2-settings']);

// Bash holds the connection where sshd allows no forwarding; either end that closes ends both.
const BY_BASH = 'exec 3<>"/dev/tcp/127.0.0.1/$1" || exit 1; { cat <&3; kill $$ 2>/dev/null; } & cat >&3; kill $! 2>/dev/null';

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

const refuse = (res: ServerResponse, status: number) => void res.writeHead(status, { connection: 'close', 'content-length': '0' }).end();

// Opens the port for as long as use runs, and closes it however that ends. It is closed at once when the run is stopped.
export async function withDoor<T>(ways: Way[], signal: AbortSignal, use: (door: Door) => Promise<T>, { bytes = MAX_BYTES, connections = MAX_CONNECTIONS } = {}): Promise<T> {
  const all = new Set<Pipe>();
  const agents = new Map<Socket, Pipes>();
  let way: Way | undefined;
  let port = 0;

  const pass = (req: IncomingMessage, res: ServerResponse, again = false) => {
    const agent = agents.get(req.socket);
    if (!agent) return void res.destroy();
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)));
    const out = request({ agent, method: req.method!, path: req.url!, headers, host: '127.0.0.1' }, (from) => {
      let sent = 0;
      res.writeHead(from.statusCode!, Object.fromEntries(Object.entries(from.headers).filter(([k]) => !HOP.has(k))));
      from.on('data', (d: Buffer) => {
        sent += d.length;
        if (sent > bytes) {
          from.destroy();
          res.destroy();
        } else if (!res.write(d)) from.pause();
      });
      res.on('drain', () => from.resume());
      from.on('end', () => res.end()).on('error', () => res.destroy());
    });
    // An app may close a kept connection just as it is used again.
    out.on('error', () => (out.reusedSocket && !again && !res.headersSent && !res.destroyed ? pass(req, res, true) : res.destroy()));
    out.on('upgrade', (_res, socket) => (socket.destroy(), res.destroy()));
    res.on('close', () => void (res.writableFinished || out.destroy()));
    out.end();
  };
  const server = createServer({ maxHeaderSize: 32 * 1024 }, (req, res) => {
    if (!REACHES.test(req.method ?? '')) return refuse(res, 405);
    // Another name for this address is a page elsewhere that had the browser come here.
    if (!req.url?.startsWith('/') || req.headers.host !== `127.0.0.1:${port}` || req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) return refuse(res, 400);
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
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const at = server.address() as AddressInfo;
    if (at.address !== '127.0.0.1') throw new Error('the port was opened on another address');
    port = at.port;
    if (signal.aborted) throw new Error('the run was stopped');
    return await use({ port, url: `http://127.0.0.1:${port}/` });
  } finally {
    signal.removeEventListener('abort', onAbort);
    await close();
  }
}
