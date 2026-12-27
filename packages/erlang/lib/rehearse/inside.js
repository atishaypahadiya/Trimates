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
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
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

// ---- HTTP, to the stand-in.
const plainRequest = http.request;
const plainFetch = globalThis.fetch;
const known = (host) => hosts.includes(host) || hosts.includes(host.replace(/:\d+$/, ''));
const agents = new WeakMap();
// The app's own limit on sockets is part of how it behaves under load, so an
// agent is copied for plain HTTP and not dropped.
function agentFor(agent) {
  if (!agent || typeof agent !== 'object') return agent;
  if (!agents.has(agent)) agents.set(agent, new http.Agent({ keepAlive: agent.keepAlive, maxSockets: agent.maxSockets, maxFreeSockets: agent.maxFreeSockets, maxTotalSockets: agent.maxTotalSockets }));
  return agents.get(agent);
}
function toStandIn(args) {
  const cb = args.findLast((a) => typeof a === 'function');
  const url = typeof args[0] === 'string' || args[0] instanceof URL ? new URL(args[0]) : null;
  const opts = (url ? args[1] : args[0]) ?? {};
  const given = typeof opts === 'object' ? opts : {};
  const { agent, ca, cert, key, servername, rejectUnauthorized, createConnection, lookup, socketPath, protocol, hostname, port, host: h, ...rest } = given;
  const host = given.hostname ?? given.host ?? url?.hostname ?? 'localhost';
  const at = given.port ?? url?.port;
  const name = at ? `${host}:${at}` : host;
  const path = given.path ?? (url ? `${url.pathname}${url.search}` : '/');
  if (socketPath || !known(name)) {
    const e = refuse('http', socketPath ? `the socket ${socketPath}` : name);
    const req = new http.ClientRequest({ host: '127.0.0.1', port: standIn, createConnection: () => { const s = new net.Socket(); process.nextTick(() => s.destroy(e)); return s; } }, cb);
    return req;
  }
  return plainRequest({ ...rest, agent: agentFor(agent), protocol: 'http:', host: '127.0.0.1', port: standIn, path, headers: Array.isArray(rest.headers) ? [...rest.headers, 'x-erlang-host', name] : { ...rest.headers, 'x-erlang-host': name } }, cb);
}
http.request = https.request = (...args) => toStandIn(args);
http.get = https.get = (...args) => { const r = toStandIn(args); r.end(); return r; };
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  const u = new URL(req.url);
  if (!/^https?:$/.test(u.protocol)) return plainFetch(req);
  if (!known(u.host)) throw new TypeError('fetch failed', { cause: refuse('http', u.host) });
  const headers = new Headers(req.headers);
  headers.set('x-erlang-host', u.host);
  return plainFetch(`http://127.0.0.1:${standIn}${u.pathname}${u.search}`, { method: req.method, headers, body: req.body, duplex: req.body ? 'half' : undefined, signal: req.signal, redirect: req.redirect });
};

// ---- Everything else that opens a connection.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const list = Array.isArray(args[0]) ? args[0] : args;
  const o = list[0] !== null && typeof list[0] === 'object' ? list[0] : /^\d+$/.test(String(list[0])) ? { port: list[0], host: typeof list[1] === 'string' ? list[1] : undefined } : { path: list[0] };
  if (!o.path && LOCAL.has(o.host) && [standIn, database].includes(Number(o.port))) return connect.apply(this, args);
  const e = refuse('socket', o.path ? `the socket ${o.path}` : `${o.host ?? 'localhost'}:${o.port}`);
  process.nextTick(() => this.destroy(e));
  return this;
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
