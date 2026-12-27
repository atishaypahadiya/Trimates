// Starts the app a rehearsal loads, closed off from everything outside, and
// stops it again.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { behind, canFence, fenceHolds } from './fence.js';
import { claim } from './guard.js';
import { keeper } from './keeper.js';

// --require and not --import: a worker's own code can start before an
// --import has finished.
const INSIDE = join(import.meta.dirname, 'inside.js');

export async function startApp({ root, entry, standIn, database = null, poolTimes = 1, env = {}, args = [], waitMs = 15_000, onLine = null, sealed = false, prove = fenceHolds }) {
  const outer = await prove({ sealed });
  const dir = mkdtempSync(join(tmpdir(), 'erlang-app-'));
  const { keep, stop } = keeper(dir, 'SIGTERM');
  const file = join(dir, 'refused.jsonl');
  writeFileSync(file, '');
  const ports = [standIn.port, database].filter(Boolean);
  const node = [process.execPath, ...args, '--require', INSIDE, resolve(root, entry)];
  const [cmd, ...rest] = behind(ports, node);
  // The app gets no variable of this shell: a real key or address in one would
  // reach code that is about to be put under load.
  const child = spawn(cmd, rest, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, NODE_ENV: 'production', PORT: '3000', HOST: '127.0.0.1', ...env, ERLANG_REHEARSE: JSON.stringify({ file, standIn: standIn.port, hosts: standIn.hosts, database, root: realpathSync(root), entry: realpathSync(resolve(root, entry)), poolTimes, programs: outer.holds }) },
  });
  keep(child.pid);
  let last = '';
  // Node prints a long stack after the line that says why it died.
  let fatal = '';
  let heap = null;
  let served = 0;
  child.on('message', (m) => { if (m?.erlang === 'alive') { served = m.served; heap = m.heap ?? heap; } });
  for (const out of [child.stdout, child.stderr]) out.setEncoding('utf8').on('data', (t) => { last += t; fatal ||= /^.*(?:heap out of memory|Allocation failed).*$/m.exec(last)?.[0] ?? ''; last = last.slice(-4000); onLine?.(t); });
  const gone = new Promise((ok) => child.once('close', ok));

  const noted = () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const escapes = () => noted().filter((e) => !e.ran);
  // What ran beside the app: the fence held it, and its calls were not seen.
  const programs = () => [...new Set(noted().filter((e) => e.ran).map((e) => e.what))];
  let asked = 0;
  // Null where the app is too far gone to answer: that is a finding too.
  const ask = (erlang, { ms = 10_000, ...more } = {}) => new Promise((ok) => {
    const id = ++asked;
    const done = (v) => { clearTimeout(late); child.off('message', hear); ok(v); };
    const hear = (m) => { if (m?.erlang === id) done(m.failed ? { failed: m.failed } : m.seen ?? {}); };
    const late = setTimeout(done, ms, null);
    child.on('message', hear);
    if (child.connected) child.send({ ...more, erlang, id }, (e) => { if (e) done(null); }); else done(null);
    gone.then(() => done(null));
  });
  let timer;
  try {
    const at = await Promise.race([
      new Promise((ok) => child.on('message', (m) => { if (m?.listening) ok(m.listening); })),
      gone.then(() => { throw new Error(`the app stopped before it listened: ${last.trim() || `exit ${child.exitCode ?? child.signalCode}`}`); }),
      new Promise((_, no) => { child.once('error', no); timer = setTimeout(() => no(new Error(`the app did not listen within ${waitMs / 1000} s: ${last.trim()}`)), waitMs); }),
    ]);
    return { app: claim(child, at), child, dir, gone, escapes, programs, stop, ask, fenced: canFence(), outer, output: () => (fatal && !last.includes(fatal) ? `${fatal}\n${last}` : last), heap: () => heap, served: () => served };
  } catch (e) {
    await stop();
    throw e;
  } finally { clearTimeout(timer); }
}
