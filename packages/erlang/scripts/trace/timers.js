// Declared timers: the delay a wait asked for, not how long it took (L06: a
// fixed wait is judged on the value the code declares, with no clock;
// docs/CONTRACT.md, absolute waits). Every way Node offers to wait on a
// timer is wrapped: the global setTimeout, node:timers' setTimeout, and
// node:timers/promises' setTimeout and scheduler.wait. ESM named imports
// see the wrappers through syncBuiltinESMExports, so install() runs before
// the twin's code is imported. Times are process.hrtime in ms, the clock
// the stub stamps its hits with.
//
// Each record also carries when its timer fired (fired), stamped as the
// callback runs or the promise settles. Node counts a timer's delay on a
// millisecond clock that can run over 1 ms ahead of the time stamped here
// when the timer was set, so "set time plus delay" can fall after the moment
// the wait really ended. The judge matches a wait on the firing it saw.
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers';
import timersPromises from 'node:timers/promises';

export const nowMs = () => Number(process.hrtime.bigint() / 1000n) / 1000;

let declared = null;
const note = (delay, via) => { const rec = { ms: Number(delay ?? 0), at: nowMs(), via }; declared?.push(rec); return rec; };
const fired = (rec) => { rec.fired = nowMs(); };
// Attached before the caller gets the promise, so the stamp is taken before
// the caller's own continuation runs.
const whenSettled = (promise, rec) => { promise.then(() => fired(rec), () => {}); return promise; };
let installed = false;

export function install() {
  if (installed) return;
  installed = true;
  // Callback timers: the global and node:timers' export are one function.
  const plain = globalThis.setTimeout;
  const wrapped = function setTimeout(fn, delay, ...rest) {
    const rec = note(delay, 'setTimeout');
    const stamped = typeof fn === 'function' ? function (...args) { fired(rec); return fn.apply(this, args); } : fn;
    return plain.call(this, stamped, delay, ...rest);
  };
  for (const k of Reflect.ownKeys(plain)) if (!['length', 'name', 'prototype'].includes(k)) Object.defineProperty(wrapped, k, Object.getOwnPropertyDescriptor(plain, k));
  globalThis.setTimeout = wrapped;
  timers.setTimeout = wrapped;
  // Promise timers.
  const plainP = timersPromises.setTimeout;
  timersPromises.setTimeout = function setTimeout(delay, ...rest) { const rec = note(delay ?? 1, 'timers/promises setTimeout'); return whenSettled(plainP.call(this, delay, ...rest), rec); };
  const scheduler = timersPromises.scheduler;
  if (scheduler && typeof scheduler.wait === 'function') {
    const plainWait = scheduler.wait;
    scheduler.wait = function wait(delay, ...rest) { const rec = note(delay, 'scheduler.wait'); return whenSettled(plainWait.call(this, delay, ...rest), rec); };
  }
  syncBuiltinESMExports();
}

// Recording runs from start() to take(), which returns what was declared.
export function start() { declared = []; }
export function take() { const list = declared ?? []; declared = null; return list; }
