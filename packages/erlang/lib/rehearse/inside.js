// Loaded into the app before its own code (node --require), and into each of
// its workers. It puts every server on 127.0.0.1, sends every HTTP call to the
// stand-in, and refuses whatever else would leave the process. A refusal is
// written to a file at once, so it is known even if the app dies of it or
// swallows the error.

import child_process from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';
import worker_threads from 'node:worker_threads';

const { file, standIn, hosts, database } = JSON.parse(process.env.ERLANG_REHEARSE);
const LOCAL = new Set([undefined, null, '', 'localhost', '127.0.0.1']);

function refuse(kind, what) {
  appendFileSync(file, `${JSON.stringify({ kind, what })}\n`);
  return Object.assign(new Error(`Rehearse stopped this app from reaching ${what}`), { code: 'ERLANG_REFUSED' });
}

// ---- Listening.
const listen = net.Server.prototype.listen;
let told = false;
net.Server.prototype.listen = function (...args) {
  const cb = args.findLast((a) => typeof a === 'function');
  if (this instanceof http.Server && !told && worker_threads.isMainThread) {
    told = true;
    this.once('listening', () => process.send?.({ listening: this.address() }));
  }
  return listen.call(this, { host: '127.0.0.1', port: 0 }, cb);
};

// ---- Every connection: to the database, to the stand-in in place of a host it
// answers for, or refused. The app's own client, agent and time limits stay as
// they are, since they decide how it behaves when what it calls is slow.
const known = (o) => hosts.includes(o.host) || hosts.includes(`${o.host}:${o.port}`);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const list = Array.isArray(args[0]) ? args[0] : args;
  const o = list[0] !== null && typeof list[0] === 'object' ? list[0] : /^\d+$/.test(String(list[0])) ? { port: list[0], host: typeof list[1] === 'string' ? list[1] : undefined } : { path: list[0] };
  if (!o.path && LOCAL.has(o.host) && [standIn, database].includes(Number(o.port))) return connect.apply(this, args);
  if (!o.path && known(o)) return connect.call(this, { port: standIn, host: '127.0.0.1' }, list.findLast((a) => typeof a === 'function'));
  const e = refuse('socket', o.path ? `the socket ${o.path}` : `${o.host ?? 'localhost'}:${o.port}`);
  process.nextTick(() => this.destroy(e));
  return this;
};
// The stand-in speaks plain HTTP, so for a host it answers for the encryption
// is left out and the socket says that it is done.
const secure = tls.connect;
tls.connect = (...args) => {
  const o = typeof args[0] === 'object' ? args[0] : { port: args[0], ...(typeof args[1] === 'string' ? { host: args[1] } : args[1]) };
  if (o.socket || o.path || !known(o)) return secure(...args);
  const s = net.connect({ port: o.port, host: o.host, allowHalfOpen: o.allowHalfOpen });
  Object.assign(s, { encrypted: true, authorized: true, alpnProtocol: false, servername: o.servername ?? o.host, getPeerCertificate: () => ({}), getSession: () => undefined, isSessionReused: () => false });
  const cb = args.findLast((a) => typeof a === 'function');
  if (cb) s.once('secureConnect', cb);
  s.once('connect', () => { s.emit('secureConnect'); });
  return s;
};
dgram.Socket.prototype.send = function (...args) {
  const e = refuse('datagram', String(args.findLast((a) => typeof a === 'string') ?? 'another address'));
  const cb = args.findLast((a) => typeof a === 'function');
  if (cb) process.nextTick(cb, e); else process.nextTick(() => this.emit('error', e));
};
dgram.Socket.prototype.connect = function (port, host) { throw refuse('datagram', `${typeof host === 'string' ? host : 'localhost'}:${port}`); };

const names = (api, async) => {
  for (const k of Object.keys(api).filter((n) => /^(lookup|resolve|reverse)/.test(n) && typeof api[n] === 'function')) {
    const plain = api[k];
    api[k] = function (name, ...rest) {
      if (k === 'lookup' && LOCAL.has(name)) return plain.call(this, name, ...rest);
      const e = refuse('name', String(name));
      if (async) return Promise.reject(e);
      const cb = rest.findLast((a) => typeof a === 'function');
      process.nextTick(() => cb?.(e));
      return undefined;
    };
  }
};
names(dns, false);
names(dns.promises, true);

// ---- Another program or a native addon: nothing here could watch what it
// reaches.
child_process.ChildProcess.prototype.spawn = function (o) { throw refuse('program', String(o?.file)); };
for (const k of ['spawnSync', 'execSync', 'execFileSync']) child_process[k] = (cmd) => { throw refuse('program', String(cmd)); };
process.dlopen = (_, path) => { throw refuse('addon', String(path)); };

const { Worker } = worker_threads;
worker_threads.Worker = class extends Worker {
  constructor(name, o = {}) {
    super(name, { ...o, execArgv: ['--require', import.meta.filename, ...(o.execArgv ?? [])], env: o.env && typeof o.env === 'object' ? { ...o.env, ERLANG_REHEARSE: process.env.ERLANG_REHEARSE } : o.env });
  }
};
syncBuiltinESMExports();

// The channel to the run must not keep an app alive that has nothing left to do.
if (worker_threads.isMainThread) process.channel?.unref();
