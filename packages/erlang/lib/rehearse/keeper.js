// Ends a process and removes its folder once the run is done with it, or the
// run itself is gone: the keeper's stdin closes even when the run is killed
// outright, and it is in a session of its own, so Ctrl-C does not reach it.

import { spawn } from 'node:child_process';

const CODE = `
const { rmSync } = require('node:fs');
const [dir, signal] = process.argv.slice(1);
let pid = 0;
const send = (s) => { try { process.kill(pid, s); return true; } catch { return false; } };
process.stdin.on('data', (d) => { pid = Number(String(d).trim()) || pid; });
process.stdin.on('end', async () => {
  if (pid) send(signal);
  for (let i = 0; pid && send(0) && i < 80; i++) { if (i === 30) send(signal === 'SIGINT' ? 'SIGQUIT' : 'SIGKILL'); await new Promise((r) => setTimeout(r, 100)); }
  rmSync(dir, { recursive: true, force: true });
});
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => {});
`;

export function keeper(dir, signal) {
  const child = spawn(process.execPath, ['-e', CODE, dir, signal], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: process.env.PATH } });
  child.stdin.on('error', () => {});
  child.unref();
  const closed = new Promise((ok) => child.once('close', ok));
  return {
    keep: (pid) => { child.stdin.write(`${pid}\n`); },
    stop: async () => { child.stdin.end(); child.ref(); await closed; },
  };
}
