// Starts the app a rehearsal loads, closed off from everything outside, and
// stops it again.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { claim } from './guard.js';
import { keeper } from './keeper.js';

// --require and not --import: a worker's own code can start before an
// --import has finished.
const INSIDE = join(import.meta.dirname, 'inside.js');
const SANDBOX = '/usr/bin/sandbox-exec';

// The second fence, by the system and not by our code in the app: only the
// stand-in and the database can be reached, whatever the app does.
const fence = (ports) => `(version 1)(allow default)(deny network-outbound)${ports.map((p) => `(allow network-outbound (remote ip "localhost:${p}"))`).join('')}`;

export async function startApp({ root, entry, standIn, database = null, env = {}, args = [], waitMs = 15_000, onLine = null }) {
  const dir = mkdtempSync(join(tmpdir(), 'erlang-app-'));
  const { keep, stop } = keeper(dir, 'SIGTERM');
  const file = join(dir, 'refused.jsonl');
  writeFileSync(file, '');
  const ports = [standIn.port, database].filter(Boolean);
  const node = [process.execPath, ...args, '--require', INSIDE, resolve(root, entry)];
  const fenced = process.platform === 'darwin' && existsSync(SANDBOX);
  const [cmd, ...rest] = fenced ? [SANDBOX, '-p', fence(ports), ...node] : node;
  // The app gets no variable of this shell: a real key or address in one would
  // reach code that is about to be put under load.
  const child = spawn(cmd, rest, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, NODE_ENV: 'production', PORT: '3000', HOST: '127.0.0.1', ...env, ERLANG_REHEARSE: JSON.stringify({ file, standIn: standIn.port, hosts: standIn.hosts, database }) },
  });
  keep(child.pid);
  let last = '';
  for (const out of [child.stdout, child.stderr]) out.setEncoding('utf8').on('data', (t) => { last = (last + t).slice(-4000); onLine?.(t); });
  const gone = new Promise((ok) => child.once('close', ok));

  const escapes = () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let timer;
  try {
    const at = await Promise.race([
      new Promise((ok) => child.on('message', (m) => { if (m?.listening) ok(m.listening); })),
      gone.then(() => { throw new Error(`the app stopped before it listened: ${last.trim() || `exit ${child.exitCode ?? child.signalCode}`}`); }),
      new Promise((_, no) => { child.once('error', no); timer = setTimeout(() => no(new Error(`the app did not listen within ${waitMs / 1000} s: ${last.trim()}`)), waitMs); }),
    ]);
    return { app: claim(child, at), child, dir, gone, escapes, stop, fenced, output: () => last };
  } catch (e) {
    await stop();
    throw e;
  } finally { clearTimeout(timer); }
}
