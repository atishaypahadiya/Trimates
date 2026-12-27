// What a rehearsal may put load on: a process this run started, at the port
// that process reported over its own IPC channel. There is no other way to
// name a target, so an address from a flag, a file or an app cannot become one.

import { Refused } from '../load-guard.js';

export { Refused };

export const CAPS = { rate: 200, stepSeconds: 20, runSeconds: 600, maxVUs: 400 };

const ours = new WeakMap();

export function claim(child, { address, port }) {
  if (!child?.pid || typeof child.send !== 'function') throw new Refused('load goes only to a process Erlang started with a channel to it');
  if (address !== '127.0.0.1') throw new Refused(`the app listens on ${address}, and load goes only to 127.0.0.1`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Refused(`not a port: ${port}`);
  const app = Object.freeze({ pid: child.pid, base: `http://127.0.0.1:${port}` });
  ours.set(app, child);
  return app;
}

// Asked again before every step: a port left by an app that died may be
// somebody else's by then.
export function checkApp(app) {
  const child = app && typeof app === 'object' ? ours.get(app) : null;
  if (!child) throw new Refused('load goes only to an app this run started');
  if (child.exitCode !== null || child.signalCode !== null || !child.connected) throw new Refused('the app has stopped, and its port may be somebody else\'s now');
  return app;
}

export function urlOn(app, path) {
  checkApp(app);
  if (typeof path !== 'string' || !/^\/(?![/\\])/.test(path)) throw new Refused(`a path must start with a single /: ${path}`);
  const url = new URL(path, app.base);
  if (url.origin !== app.base || url.username || url.password) throw new Refused(`${path} leads away from the app`);
  return url.href;
}

export function checkLoad({ rate, seconds }, caps = CAPS) {
  if (!(rate > 0) || !(seconds > 0)) throw new Refused('rate and seconds must be positive');
  if (rate > caps.rate) throw new Refused(`${rate} requests a second is over the cap of ${caps.rate}`);
  if (seconds > caps.stepSeconds) throw new Refused(`${seconds} s is over the cap of ${caps.stepSeconds} s a step`);
}
