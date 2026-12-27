// When a line of code runs, read from tokens (lib/js.js): only in
// development, only by hand, or never past a check that stops the app.

import { isName, isPunct, closing } from './js.js';

const OPENER = { ')': '(', ']': '[', '}': '{' };
// The index of the bracket that opens the one closed at i, or -1.
function opening(tokens, i) {
  const close = tokens[i]?.value;
  let depth = 0;
  for (let j = i; j >= 0; j--) {
    if (tokens[j].type !== 'punct') continue;
    if (tokens[j].value === close) depth++;
    else if (tokens[j].value === OPENER[close] && --depth === 0) return j;
  }
  return -1;
}

// The ( of the if whose block opens at i, or -1.
const ifOf = (tokens, i) => { if (!isPunct(tokens[i - 1], ')')) return -1; const p = opening(tokens, i - 1); return isName(tokens[p - 1], 'if') ? p : -1; };

// Every block around token i, innermost first: { open, cond, not, fn }. cond
// is [from, to] of an if's condition, not is true in its else, fn is the
// name of a function whose body it is ('' when it has none).
export function around(tokens, i) {
  const out = [];
  let depth = 0;
  for (let j = i - 1; j >= 0; j--) {
    const t = tokens[j];
    if (t.type !== 'punct') continue;
    if (OPENER[t.value]) { depth++; continue; }
    if (!'([{'.includes(t.value) || t.value === '') continue;
    if (depth) { depth--; continue; }
    if (t.value !== '{') { out.push({ open: j }); continue; }
    const p = ifOf(tokens, j);
    if (p >= 0) { out.push({ open: j, cond: [p + 1, j - 2], not: false }); continue; }
    if (isName(tokens[j - 1], 'else') && isPunct(tokens[j - 2], '}')) {
      const q = ifOf(tokens, opening(tokens, j - 2));
      out.push(q >= 0 ? { open: j, cond: [q + 1, closing(tokens, q) - 1], not: true } : { open: j, cond: null, unsure: true });
      continue;
    }
    out.push({ open: j, ...functionAt(tokens, j) });
  }
  return out;
}

function functionAt(tokens, open) {
  let k = open - 1;
  const named = (at) => (isPunct(tokens[at], '=') && tokens[at - 1]?.type === 'name' ? tokens[at - 1].value : '');
  if (isPunct(tokens[k], '=>')) {
    k = isPunct(tokens[k - 1], ')') ? opening(tokens, k - 1) - 1 : k - 2;
    if (isName(tokens[k], 'async')) k--;
    return { fn: named(k) };
  }
  // A return type between the parameters and the body: (a: string): void {
  for (let n = 0; n < 12 && k > 0 && !isPunct(tokens[k], ')'); n++) { if (isPunct(tokens[k], ';') || isPunct(tokens[k], '{') || isPunct(tokens[k], '}') || isPunct(tokens[k], '=')) return {}; k--; }
  const p = opening(tokens, k);
  const name = tokens[p - 1];
  if (name?.type !== 'name' || ['if', 'for', 'while', 'switch', 'catch', 'with'].includes(name.value)) return {};
  return { fn: name.value === 'function' ? named(p - 2) : name.value };
}

const MODE = /^(?:(?:\w+_)?(?:ENV|ENVIRONMENT|STAGE|MODE)|env|environment|nodeEnv|appEnv|mode|stage)$/;
const DEV = /^(?:dev|development|local|test|testing)$/i;
const LIVE = /^(?:prod|production|staging|live)$/i;
const IS_DEV = /^(?:__DEV__|DEV|IS_?DEV(?:ELOPMENT)?|isDev(?:elopment|Mode|Env)?|isLocal|IS_LOCAL|isTest)$/;
const IS_LIVE = /^(?:PROD|IS_?PROD(?:UCTION)?|isProd(?:uction)?)$/;

const split = (tokens, a, b, op) => {
  const out = [];
  let from = a;
  let depth = 0;
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (t.type !== 'punct') continue;
    if ('([{'.includes(t.value)) depth++; else if (OPENER[t.value]) depth--;
    else if (!depth && t.value === op) { out.push([from, k - 1]); from = k + 1; }
  }
  return [...out, [from, b]];
};

// What tokens a to b say of the mode when they hold: 'dev' (not in
// production), 'live' (nowhere but in production), or null.
export function modeOf(tokens, a, b) {
  while (isPunct(tokens[a], '(') && closing(tokens, a) === b) { a++; b--; }
  const any = split(tokens, a, b, '||');
  if (any.length > 1) { const all = any.map(([x, y]) => modeOf(tokens, x, y)); return all.every((m) => m && m === all[0]) ? all[0] : null; }
  const both = split(tokens, a, b, '&&');
  if (both.length > 1) return both.some(([x, y]) => modeOf(tokens, x, y) === 'dev') ? 'dev' : null;
  let from = a;
  let not = false;
  while (isPunct(tokens[from], '!')) { not = !not; from++; }
  if (not && isPunct(tokens[from], '(') && closing(tokens, from) === b) { const m = modeOf(tokens, from + 1, b - 1); return m === 'dev' ? 'live' : m === 'live' ? 'dev' : null; }
  const same = tokens.slice(from, b + 1).findIndex((t) => t.type === 'punct' && /^[!=]==?$/.test(t.value));
  if (same > 0) {
    const sides = [tokens.slice(from, from + same), tokens.slice(from + same + 1, b + 1)];
    const text = sides.find((s) => s.length === 1 && s[0].type === 'str')?.[0].value;
    const mode = sides.some((s) => s.some((t) => t.type === 'name' && MODE.test(t.value)));
    if (text === undefined || !mode) return null;
    const equal = tokens[from + same].value[0] === '=';
    if (DEV.test(text)) return equal ? 'dev' : null;
    if (LIVE.test(text)) return equal ? 'live' : /^prod/i.test(text) ? 'dev' : null;
    return null;
  }
  // isProd(env): asked of a function, it answers the same.
  if (isPunct(tokens[b], ')') && closing(tokens, from + 1) === b && tokens[from]?.type === 'name') b = from;
  const last = tokens[b];
  if (last?.type !== 'name' || tokens.slice(from, b).some((t) => t.type !== 'name' && !isPunct(t, '.') && !isPunct(t, '?.'))) return null;
  const m = IS_DEV.test(last.value) ? 'dev' : IS_LIVE.test(last.value) ? 'live' : null;
  return not ? (m === 'live' ? 'dev' : null) : m;
}

const LEAVES = ['return', 'throw'];
// Whether an if at k, whose condition closes at close, leaves the block it is in.
const leaves = (tokens, close) => isName(tokens[close + 1], LEAVES) || (isPunct(tokens[close + 1], '{') && isName(tokens[close + 2], LEAVES));

// What the runtime or the bundler sets itself. isDev and mode are names, and say nothing of where they come from.
const SET = (tokens, a, b) => { for (let k = a; k <= b; k++) if (isName(tokens[k], ['NODE_ENV', '__DEV__']) || isName(tokens[k], ['DEV', 'PROD', 'MODE']) && isPunct(tokens[k - 1], '.') && isName(tokens[k - 2], 'env')) return true; return false; };
export const IN_DEVELOPMENT = 'it runs in development alone';

// Whether token i runs only outside production: in a branch taken only
// there, or after one that leaves first in production. { line, proof }, where
// proof is false when only a name says so; null when it may run there.
export function onlyInDevelopment(tokens, i) {
  const found = (a, b) => ({ line: tokens[a].line, proof: SET(tokens, a, b) });
  const blocks = around(tokens, i);
  for (const b of blocks) {
    if (b.cond && modeOf(tokens, ...b.cond) === (b.not ? 'live' : 'dev')) return found(...b.cond);
    if (!isPunct(tokens[b.open], '{')) continue;
    let depth = 0;
    for (let k = b.open + 1; k < i; k++) {
      const t = tokens[k];
      if (t.type === 'punct' && '([{'.includes(t.value)) depth++;
      else if (t.type === 'punct' && OPENER[t.value]) depth--;
      if (depth || !isName(t, 'if') || !isPunct(tokens[k + 1], '(')) continue;
      const close = closing(tokens, k + 1);
      if (close > 0 && close < i && leaves(tokens, close) && modeOf(tokens, k + 2, close - 1) === 'live') return found(k + 2, close - 1);
    }
  }
  // if (dev) log(x); and dev && log(x): with no block of their own.
  let s = i;
  let depth = 0;
  while (s > 0) {
    const t = tokens[s - 1];
    if (t.type === 'punct') {
      if (OPENER[t.value]) { if (t.value === '}' && !depth) break; depth++; } else if ('([{'.includes(t.value)) { if (!depth) break; depth--; } else if (!depth && t.value === ';') break;
    }
    s--;
  }
  if (isName(tokens[s], 'if') && isPunct(tokens[s + 1], '(')) { const c = closing(tokens, s + 1); if (c > 0 && c < i && modeOf(tokens, s + 2, c - 1) === 'dev') return found(s + 2, c - 1); }
  for (let k = i - 1; k >= s; k--) if (isPunct(tokens[k], '&&') && modeOf(tokens, s, k - 1) === 'dev') return found(s, k - 1);
  return null;
}

const stops = (tokens, a, b) => { for (let k = a; k <= b; k++) if (isName(tokens[k], 'throw') || (isName(tokens[k], 'exit') && isPunct(tokens[k - 1], '.') && isName(tokens[k - 2], ['process', 'Deno']))) return true; return false; };
const mentions = (tokens, a, b, test) => { for (let k = a; k <= b; k++) if (test(tokens[k], k)) return true; return false; };

// Whether a condition holds where the variable is not set: not one that asks
// for some other value of it, or for there being one.
function missesIt(tokens, a, b, isIt, literal) {
  if (!mentions(tokens, a, b, isIt)) return false;
  for (let k = a; k <= b; k++) if (isPunct(tokens[k], '===') || isPunct(tokens[k], '==')) { const s = [tokens[k - 1], tokens[k + 1]].find((t) => t?.type === 'str' && t.value !== 'undefined'); if (s && s.value !== '' && s.value !== literal) return false; }
  return tokens.slice(a, b + 1).some((t) => t.type === 'punct' && !['.', '?.', '[', ']'].includes(t.value));
}

// Where a file stops the app when an environment variable is not set, or
// when it is still the text written for it: [{ at, fn }], fn being the
// function that has to be called for it to run, null at the top of the file.
// Only a check that nothing but the mode decides counts: one that also asks
// for another setting lets some set-ups start without the variable.
export function refusals(tokens, name, literal) {
  const out = [];
  const holds = new Set();
  const isVariable = (t, k) => (t.type === 'name' && t.value === name && isPunct(tokens[k - 1], '.')) || (t.type === 'str' && t.value === name && isPunct(tokens[k - 1], '['));
  const isIt = (t, k) => isVariable(t, k) || (t.type === 'str' && t.value === literal && t.value.length > 3) || (t.type === 'name' && holds.has(t.value) && !isPunct(tokens[k - 1], '.'));
  for (let k = 0; k < tokens.length; k++) {
    // const secret = process.env.NAME, with nothing to fall back on.
    if (isName(tokens[k], ['const', 'let', 'var']) && tokens[k + 1]?.type === 'name') {
      let e = k + 2;
      while (e < tokens.length && !isPunct(tokens[e], ';') && tokens[e].line - tokens[e - 1].line < 1) e++;
      if (mentions(tokens, k + 2, e - 1, isVariable) && !mentions(tokens, k + 2, e - 1, (t) => isPunct(t, '||') || isPunct(t, '??'))) holds.add(tokens[k + 1].value);
    }
    if (!isName(tokens[k], 'if') || !isPunct(tokens[k + 1], '(')) continue;
    const close = closing(tokens, k + 1);
    if (close < 0) continue;
    const block = isPunct(tokens[close + 1], '{');
    let end = block ? closing(tokens, close + 1) : close + 1;
    if (!block) while (end < tokens.length - 1 && !isPunct(tokens[end], ';') && tokens[end + 1].line === tokens[end].line) end++;
    if (end < 0 || !stops(tokens, close + 1, end)) continue;
    const parts = split(tokens, k + 2, close - 1, '&&');
    const asked = parts.some(([a, b]) => mentions(tokens, a, b, isIt) && split(tokens, a, b, '||').some(([x, y]) => missesIt(tokens, x, y, isIt, literal)));
    const plain = parts.every(([a, b]) => mentions(tokens, a, b, isIt) || modeOf(tokens, a, b) === 'live');
    // Or a block for production alone that compares with the text and stops.
    const inside = !asked && plain && block && literal.length > 3 && mentions(tokens, close + 2, end, (t, j) => t.type === 'str' && t.value === literal && /^[!=]==?$/.test(tokens[j - 1]?.value ?? ''));
    if (!(asked && plain) && !inside) continue;
    const blocks = around(tokens, k);
    if (!blocks.every((b) => (b.cond ? !b.not && modeOf(tokens, ...b.cond) === 'live' : !b.unsure))) continue;
    out.push({ at: k, fn: blocks.find((b) => b.fn !== undefined)?.fn ?? null });
  }
  return out;
}

// Whether a file calls a function with nothing to decide whether it does.
export function callsAlways(tokens, name) {
  for (let k = 0; k < tokens.length; k++) {
    if (!isName(tokens[k], name) || !isPunct(tokens[k + 1], '(') || isName(tokens[k - 1], ['function', 'async']) || isPunct(tokens[k - 1], '&&') || isPunct(tokens[k - 1], '?') || isPunct(tokens[k - 1], ':')) continue;
    const after = tokens[closing(tokens, k + 1) + 1];
    if (isPunct(after, '{') || isPunct(after, ':')) continue;
    if (!isPunct(tokens[k - 1], ')') && around(tokens, k).every((b) => !b.cond && !b.unsure)) return true;
  }
  return false;
}

// A folder of commands somebody runs, by the names projects give it.
export const isScript = (file) => /(?:^|\/)(?:scripts?|bin)\//.test(file);
// The settings and set-up files of a test runner.
export const isTestSetup = (file) => /(?:^|\/)(?:playwright|vitest|jest|cypress|karma|wdio)[\w.-]*\.(?:config|setup|workspace)\.[cm]?[jt]s$|(?:^|\/)(?:vitest|jest)[.-](?:setup|global)[\w.-]*\.[cm]?[jt]s$/.test(file);
