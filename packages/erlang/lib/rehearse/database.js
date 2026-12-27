// A PostgreSQL of the run's own: a new folder, a new password, 127.0.0.1
// only. Seeding uses the server's single-user mode, so no client is needed
// and nothing can connect before the data is in.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { keeper } from './keeper.js';

export class NoDatabase extends Error {}

export function findPostgres(env = process.env) {
  const dirs = env.ERLANG_POSTGRES ? [env.ERLANG_POSTGRES] : (env.PATH ?? '').split(delimiter);
  const bin = dirs.find((d) => d && existsSync(join(d, 'postgres')) && existsSync(join(d, 'initdb')));
  if (!bin) throw new NoDatabase('no PostgreSQL here: install PostgreSQL 17, or set ERLANG_POSTGRES to the folder that holds its postgres and initdb');
  return bin;
}

const freePort = () => new Promise((ok, no) => {
  const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

export async function startDatabase({ seed = '', maxConnections = 100, waitMs = 20_000 } = {}) {
  const bin = findPostgres();
  const dir = mkdtempSync(join(tmpdir(), 'erlang-pg-'));
  const data = join(dir, 'data');
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, LC_ALL: 'C', TZ: 'UTC' };
  const { keep, stop } = keeper(dir, 'SIGINT');
  try {
    const password = randomBytes(24).toString('hex');
    writeFileSync(join(dir, 'super'), randomBytes(24).toString('hex'), { mode: 0o600 });
    const run = (cmd, args, input) => {
      const r = spawnSync(join(bin, cmd), args, { env, input, encoding: 'utf8', maxBuffer: 1 << 26 });
      // Single-user mode goes on after a failed statement and still exits 0.
      const bad = /^.*(?:ERROR|FATAL|PANIC):.*$/m.exec(`${r.stderr}`);
      if (r.error || r.status !== 0 || bad) throw new Error(`${cmd} failed: ${bad?.[0] ?? r.error?.message ?? r.stderr.trim().split('\n').at(-1)}`);
    };
    run('initdb', ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', `--pwfile=${join(dir, 'super')}`, '-E', 'UTF8', '--no-sync']);
    const single = (db, sql) => run('postgres', ['--single', '-j', '-D', data, db], `${sql.trim()}\n\n`);
    single('postgres', `create role app login password '${password}'`);
    single('postgres', 'create database app owner app');
    // -j ends a statement at a semicolon and an empty line, and runs each such
    // group as one transaction.
    single('app', `set role app;\n\n${seed.replace(/;[ \t]*\n(?!\n)/g, ';\n\n')}`);

    const port = await freePort();
    const server = spawn(join(bin, 'postgres'), ['-D', data, '-c', 'listen_addresses=127.0.0.1', '-p', String(port), '-c', 'unix_socket_directories=', '-c', `max_connections=${maxConnections}`], { detached: true, stdio: ['ignore', 'ignore', 'pipe'], env });
    let log = '';
    let ended = false;
    server.stderr.setEncoding('utf8').on('data', (t) => { log = (log + t).slice(-20_000); });
    server.once('close', () => { ended = true; });
    keep(server.pid);
    for (const from = Date.now(); !/ready to accept connections/.test(log);) {
      if (ended || Date.now() - from > waitMs) throw new Error(`PostgreSQL did not start: ${log.trim().split('\n').at(-1)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    server.unref();
    server.stderr.unref();
    return { port, url: `postgres://app:${password}@127.0.0.1:${port}/app`, pid: server.pid, dir, version: readFileSync(join(data, 'PG_VERSION'), 'utf8').trim(), log: () => log, stop };
  } catch (e) { await stop(); throw e; }
}
