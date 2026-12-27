// The fence around the app that the system holds and not our code inside it.
// A native addon or another program is let run only behind it, since nothing
// in the app's process can watch what those reach, and only once it was seen
// to hold: from a program started by a program, an address outside must be
// refused, not merely unanswered.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';

const SANDBOX = '/usr/bin/sandbox-exec';
// Reserved for documentation (RFC 5737): nobody's server.
const OUTSIDE = '192.0.2.1';
const REFUSED = new Set(['EPERM', 'EACCES', 'ENETUNREACH', 'EHOSTUNREACH']);

// Opening a file or an address with another app would leave the fence, as that
// app is not in it.
const rules = (ports) => `(version 1)(allow default)(deny lsopen)(deny appleevent-send)(deny network-outbound)${ports.map((p) => `(allow network-outbound (remote ip "localhost:${p}"))`).join('')}`;

export const canFence = () => process.platform === 'darwin' && existsSync(SANDBOX);
export const behind = (ports, argv) => (canFence() ? [SANDBOX, '-p', rules(ports), ...argv] : argv);

const TRY = `const net = require('node:net'); const go = (port, host) => new Promise((ok) => { const s = net.connect(port, host); s.on('connect', () => { s.destroy(); ok('in'); }).on('error', (e) => ok(e.code)); setTimeout(() => { s.destroy(); ok('no answer'); }, 1500); });
Promise.all(JSON.parse(process.argv[1]).map((a) => go(...a))).then((r) => console.log(JSON.stringify(r)));`;
const AGAIN = 'const r = require("node:child_process").spawnSync(process.execPath, ["-e", process.argv[1], process.argv[2]], { encoding: "utf8" }); process.stdout.write(r.stdout);';

// { holds, why }: whether what a program of a program tries stays inside.
// sealed: the machine itself has no way out, as in a VM without a network.
export async function fenceHolds({ sealed = false, wrap = behind } = {}) {
  if (!canFence() && !sealed) return { holds: false, why: 'this system has no fence Erlang can use' };
  let came = 0;
  const listener = () => new Promise((ok) => { const s = createServer((c) => { came++; c.destroy(); }).listen(0, '127.0.0.1', () => ok(s)); });
  const [open, shut] = [await listener(), await listener()];
  try {
    const aims = JSON.stringify([[open.address().port, '127.0.0.1'], [shut.address().port, '127.0.0.1'], [443, OUTSIDE]]);
    const [cmd, ...args] = wrap([open.address().port], [process.execPath, '-e', AGAIN, TRY, aims]);
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH }, timeout: 10_000 });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (t) => { out += t; });
    await new Promise((ok) => { child.on('close', ok); child.on('error', ok); });
    let got;
    try { got = JSON.parse(out); } catch { return { holds: false, why: 'the test of the fence did not run' }; }
    const [allowed, other, outside] = got;
    if (allowed !== 'in') return { holds: false, why: `what it must let through was stopped (${allowed})` };
    if (!REFUSED.has(outside)) return { holds: false, why: `an address outside was not refused (${outside})` };
    if (!sealed && (!REFUSED.has(other) || came !== 1)) return { holds: false, why: `another program on this machine was reached (${other})` };
    return { holds: true, why: null };
  } finally { open.close(); shut.close(); }
}
