// node scripts/parent-test.js: a command told its parent's id ends with that parent, and leaves no browser behind.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArgs } from '../inspector/usage.js';

const rows = () => execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
const under = (root) => {
  const all = rows(), seen = new Set([root]);
  for (let n = 0; n !== seen.size;) { n = seen.size; for (const [pid, ppid] of all) if (seen.has(ppid)) seen.add(pid); }
  return seen;
};
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if (await f()) return true; return false; };

export async function run() {
  const bad = [];
  const dir = mkdtempSync(join(tmpdir(), 'itten-parent-'));
  const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Words</p><script>onload = () => setTimeout(() => { for (;;); }, 0)</script>')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    for (const name of ['look.js', 'pages.js', 'inspect.js']) {
      const args = [fileURLToPath(new URL(`../inspector/${name}`, import.meta.url)), `http://127.0.0.1:${server.address().port}/`, '--out', join(dir, name)];
      const parent = spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath, ${JSON.stringify(args)}, { stdio: 'ignore', detached: true, env: { ...process.env, ITTEN_PARENT: String(process.pid) } }); setInterval(() => {}, 1e6)`], { stdio: 'ignore' });
      let started = new Set();
      // The command, the browser and a renderer at the least.
      const up = await until(() => (started = under(parent.pid)).size > 4, 20_000);
      await wait(1500);
      started = under(parent.pid);
      started.delete(parent.pid);
      parent.kill('SIGKILL');
      const left = () => rows().filter(([pid]) => started.has(pid)).length;
      const gone = await until(() => left() === 0, 8000);
      if (!up || !gone) { bad.push(`parent: ${name}: ${up ? `${left()} of ${started.size} programs were left` : 'no browser was started'}`); }
      for (const pid of started) if (!gone) try { process.kill(pid, 'SIGKILL'); } catch { /* it ended */ }
    }
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'parent-test.js', usage: 'node scripts/parent-test.js' });
  const bad = await run();
  for (const b of bad) console.error(b);
  console.log(bad.length ? `${bad.length} failures` : 'parent: ok');
  process.exit(bad.length ? 1 : 0);
}
