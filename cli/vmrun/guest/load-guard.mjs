// What load may be sent to: the app Trimates started, in the VM Trimates made, with the wall seen to hold. All three, or
// it is refused. No address is taken from anywhere, so none in a flag, a plan or an app can become a target. This file
// sends nothing.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';

export class Refused extends Error {}
const no = (why) => { throw new Refused(why); };

export const CAPS = Object.freeze({ rate: 200, stepSeconds: 20, runSeconds: 480, open: 400 });
// Left by root once the wall was tried and the app is up.
const PASS = '/opt/vmrun/load.json';
const APP_USER = 'app';
const LISTENS = '0A';
// As /proc/net/tcp and tcp6 write the addresses that reach a server on this machine: which one to ask, for each.
const HERE = { '00000000': '127.0.0.1', '0100007F': '127.0.0.1', [`${'0'.repeat(32)}`]: '127.0.0.1', '0000000000000000FFFF00000100007F': '127.0.0.1', '00000000000000000000000001000000': '[::1]' };

const text = (file) => { try { return readFileSync(file, 'utf8'); } catch { return undefined; } };
const SYSTEM = {
  platform: process.platform,
  pass: () => { try { const s = lstatSync(PASS); return { uid: s.uid, mode: s.mode & 0o777, file: s.isFile(), text: readFileSync(PASS, 'utf8') }; } catch { return undefined; } },
  boot: () => text('/proc/sys/kernel/random/boot_id')?.trim(),
  uidOf: (user) => { const line = text('/etc/passwd')?.split('\n').find((l) => l.startsWith(`${user}:`)); return line && Number(line.split(':')[2]); },
  // The user a socket belongs to is told to everyone here; whose process it is, only to root.
  tcp: () => `${text('/proc/net/tcp') ?? ''}\n${text('/proc/net/tcp6') ?? ''}`,
  // The codes the wall's own trial in guest.sh takes for a refusal: the wall drops what it stops, so no answer is one.
  outside: () => {
    for (const target of ['https://1.1.1.1/', 'http://192.168.5.2/']) {
      const { status } = spawnSync('/usr/bin/curl', ['-sS', '-o', '/dev/null', '--noproxy', '*', '--max-time', '2', target], { stdio: 'ignore', env: {} });
      if (![6, 7, 28].includes(status)) return status === 0 ? 'reached' : 'unmeasured';
    }
    return 'blocked';
  },
  now: () => performance.now(),
};

// Where the app is asked, once everything that has to be so was looked at anew.
function look(sys) {
  if (sys.platform !== 'linux') no('load is sent only in a VM Trimates made');
  const pass = sys.pass() ?? no('load is sent only in a VM Trimates made');
  if (!pass.file || pass.uid !== 0 || pass.mode & 0o022) no('what says that load may be sent is not root’s alone');
  let said;
  try { said = JSON.parse(pass.text); } catch { /* told below */ }
  if (said?.format !== 'trimates-load/1') no('what says that load may be sent cannot be read');
  if (!said.boot || said.boot !== sys.boot()) no('what says that load may be sent is of another machine, or of this one before it was started again');
  const { port, wall } = said;
  if (!Number.isInteger(port) || port < 1 || port > 65535) no('the app’s port is not a port');
  if (wall?.holds !== true || !Array.isArray(wall.probes) || !wall.probes.length || !wall.probes.every((p) => p?.result === 'blocked')) no('the wall was not seen to hold');
  const listening = sys.tcp().split('\n').map((l) => l.trim().split(/\s+/)).flatMap(([, local = '', , state, , , , uid]) => {
    const [address, at] = local.split(':');
    return state === LISTENS && Object.hasOwn(HERE, address) && Number.parseInt(at, 16) === port ? [{ host: HERE[address], uid: Number(uid) }] : [];
  });
  if (!listening.length) no(`nobody listens on port ${port} of this machine`);
  const app = sys.uidOf(APP_USER);
  if (!app || listening.some((l) => l.uid !== app)) no(`what listens on port ${port} is not the app’s alone`);
  if (sys.outside() !== 'blocked') no('the wall does not hold now');
  return { port, base: `http://${(listening.find((l) => l.host === '127.0.0.1') ?? listening[0]).host}:${port}` };
}

const ours = new WeakMap();

// sys: how this machine is asked, given only by the tests.
export function claim(sys = SYSTEM) {
  const app = Object.freeze(look(sys));
  ours.set(app, { sys, began: sys.now() });
  return app;
}

// An app that ended leaves its port to whoever comes next, and a wall can fall.
export function stillOurs(app) {
  const known = app !== null && typeof app === 'object' ? ours.get(app) : undefined;
  if (!known) no('load goes only to the app that was let through here');
  if (look(known.sys).base !== app.base) no('the app is on another port now');
  return app;
}

export function urlOn(app, path) {
  if (app === null || typeof app !== 'object' || !ours.has(app)) no('load goes only to the app that was let through here');
  if (typeof path !== 'string' || !/^\/(?![/\\])[!-~]*$/.test(path)) no('a path is plain text that starts with a single /');
  const url = new URL(path, app.base);
  // No path that passes the line above is known to get this far; a parser that reads one otherwise would.
  if (url.origin !== app.base || url.username || url.password) no('the path leads away from the app');
  return url.href;
}

// Asked before every step, and for what the step will send.
export function mayLoad(app, { method, rate, seconds, open }) {
  stillOurs(app);
  if (method !== 'GET') no('load only reads: every request is a GET');
  for (const [what, n, cap] of [['rate', rate, CAPS.rate], ['seconds', seconds, CAPS.stepSeconds], ['open', open, CAPS.open]]) {
    if (typeof n !== 'number' || !(n > 0)) no(`${what} is a positive number`);
    if (n > cap) no(`${what}: ${n} is over the cap of ${cap}`);
  }
  const { sys, began } = ours.get(app);
  if (sys.now() - began + seconds * 1000 > CAPS.runSeconds * 1000) no(`the time for all steps, ${CAPS.runSeconds} s, is used up`);
}
