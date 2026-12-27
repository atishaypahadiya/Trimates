// A key in an address that ends up in an error's text, and the route that
// sends that text to whoever asked. node-fetch, ky and ofetch write the whole
// address into the message of a failed request, and so does an app that
// throws new Error with the address in it. fetch and axios do not.
//
// Followed by name from the function that makes the request to whoever calls
// it, through imports, until a catch ends it: one that sends the message is
// the leak, one that answers with words of its own is not.

import { posix } from 'node:path';
import { isName, isPunct, closing, flat, parts } from './js.js';
import { around } from './runs-when.js';
import { addressWithKey, carryNames, heldAt } from './logged.js';

const TELLS = /^(?:node-fetch|cross-fetch|ky|ofetch)$/;
const DEPTH = 6;
const bare = (p) => p.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');

// What a file imports: name -> { from, as }, as being the name it has there, '*' or 'default'.
function importsOf(tokens) {
  const out = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const call = isName(tokens[i], 'require') && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'str';
    if (!call && !(isName(tokens[i], 'from') && tokens[i + 1]?.type === 'str')) continue;
    const from = tokens[call ? i + 2 : i + 1].value;
    let k = call ? i - 2 : i - 1;
    if (call && !isPunct(tokens[i - 1], '=')) continue;
    if (isPunct(tokens[k], '}')) {
      let open = k;
      while (open > 0 && !isPunct(tokens[open], '{')) open--;
      for (const [a, b] of parts(tokens, open, k)) { const n = tokens.slice(a, b + 1).filter((t) => t.type === 'name' && !['as', 'type'].includes(t.value)); if (n.length) out.set(n.at(-1).value, { from, as: n[0].value }); }
      k = open - 1;
      if (isPunct(tokens[k], ',')) k--;
    }
    if (tokens[k]?.type === 'name' && !['import', 'const', 'let', 'var', 'type'].includes(tokens[k].value)) out.set(tokens[k].value, { from, as: isName(tokens[k - 1], 'as') ? '*' : 'default' });
  }
  return out;
}

const leadsTo = (importer, from, file) => {
  if (from.startsWith('.')) return bare(posix.join(posix.dirname(importer), from)) === bare(file);
  const [head, ...rest] = bare(from).split('/');
  return rest.length > 0 && /^(?:[@~#]|src)$/.test(head) && `/${bare(file)}`.endsWith(`/${rest.join('/')}`);
};

// The catch that takes what token i throws: { open, end, name }, or null when nothing in its function does.
function caughtBy(tokens, i) {
  for (const b of around(tokens, i)) {
    if (b.fn !== undefined) return null;
    if (!isPunct(tokens[b.open], '{') || !isName(tokens[b.open - 1], 'try')) continue;
    const c = closing(tokens, b.open) + 1;
    if (!isName(tokens[c], 'catch')) continue;
    const open = isPunct(tokens[c + 1], '(') ? closing(tokens, c + 1) + 1 : c + 1;
    return { open, end: closing(tokens, open), name: isPunct(tokens[c + 1], '(') ? tokens[c + 2].value : null };
  }
  return null;
}

// Whether tokens a to b hold the text of the error called name: name.message, String(name), or a variable made from it.
function textIn(tokens, a, b, names, made) {
  const all = flat(tokens, a, b);
  return all.some((t, k) => {
    if (t.type !== 'name' || isPunct(all[k - 1], '.') || (isPunct(all[k + 1], ':') && !isPunct(all[k - 1], '?'))) return false;
    if (made.has(t.value)) return !isPunct(all[k + 1], '.');
    if (!names.has(t.value)) return false;
    let n = k + 1;
    if (isName(all[n], 'as')) { while (all[n] && !isPunct(all[n], ')')) n++; n++; }
    return ((isPunct(all[n], '.') || isPunct(all[n], '?.')) && isName(all[n + 1], ['message', 'stack', 'toString'])) || isName(all[k - 2], 'String');
  });
}

const ANSWERS = ['json', 'send', 'end', 'status'];
// What a catch does with the error: { sends, sure } when it answers with its text, { on: true } when it throws it on, or {}.
function endOf(tokens, c) {
  if (!c.name) return {};
  const names = new Set([c.name]);
  const made = new Set();
  let on = false;
  let maybe = null;
  for (let k = c.open + 1; k < c.end; k++) {
    if (isName(tokens[k], ['const', 'let', 'var']) && tokens[k + 1]?.type === 'name') {
      let e = k + 2;
      let depth = 0;
      while (e < c.end && !(isPunct(tokens[e], ';') && !depth)) { if (tokens[e].type === 'punct' && ['(', '{', '['].includes(tokens[e].value)) depth++; else if (tokens[e].type === 'punct' && [')', '}', ']'].includes(tokens[e].value)) depth--; if (!depth && isName(tokens[e + 1], ['const', 'let', 'return', 'if', 'throw', 'console', 'res', 'reply'])) break; e++; }
      const clean = tokens.slice(k, e).some((t) => t.type === 'name' && /sanit|redact|scrub|mask|replace|safe|public|friendly|generic/i.test(t.value));
      if (!clean && textIn(tokens, k + 2, e, names, made)) made.add(tokens[k + 1].value);
      continue;
    }
    if (isName(tokens[k], 'throw')) {
      let e = k + 1;
      while (e < c.end && !isPunct(tokens[e], ';') && !(tokens[e + 1]?.line > tokens[e].line && isPunct(tokens[e], ')'))) e++;
      if ((isName(tokens[k + 1], c.name) && !isPunct(tokens[k + 2], '.')) || textIn(tokens, k + 1, e, names, made)) on = true;
      continue;
    }
    if (!isPunct(tokens[k + 1], '(') || tokens[k].type !== 'name') continue;
    const answers = (isPunct(tokens[k - 1], '.') && ANSWERS.includes(tokens[k].value) && !isName(tokens[k - 2], ['JSON', 'console'])) || (isName(tokens[k], 'Response') && isName(tokens[k - 1], 'new'));
    if (!answers) continue;
    const close = closing(tokens, k + 1);
    if (!textIn(tokens, k + 2, close - 1, names, made)) continue;
    // One branch of the catch may be the one that never sees such an error.
    const branch = around(tokens, k).some((b) => b.open > c.open && b.cond !== undefined);
    if (!branch) return { sends: tokens[k], sure: true };
    maybe ??= tokens[k];
  }
  return maybe ? { sends: maybe, sure: false } : { on };
}

// Every place that sends such a text: [{ file, at, sure, from: { file, line }, of, how }].
// sources: [{ file, tokens }], every one read as the scan reads it.
export function keysInErrors(sources) {
  const files = sources.map((s) => ({ ...s, imports: null }));
  const imports = (f) => (f.imports ??= importsOf(f.tokens));
  const found = new Map();
  const seen = new Set();
  const queue = [];
  const step = (f, i, origin, depth) => {
    const c = caughtBy(f.tokens, i);
    if (c) {
      const end = endOf(f.tokens, c);
      if (end.sends) { const k = `${f.file}:${end.sends.line}`; if (!found.has(k) || (end.sure && !found.get(k).sure)) found.set(k, { file: f.file, at: end.sends, sure: end.sure, ...origin }); return; }
      if (!end.on) return;
    }
    const fn = around(f.tokens, i).find((b) => b.fn !== undefined)?.fn;
    if (!fn || depth >= DEPTH || seen.has(`${f.file}|${fn}`)) return;
    seen.add(`${f.file}|${fn}`);
    queue.push({ f, fn, origin, depth: depth + 1 });
  };
  for (const f of files) {
    const { tokens } = f;
    let held = null;
    const keyIn = (a, b, i) => {
      const inline = addressWithKey(tokens.slice(a, b + 1), (held ??= carryNames(tokens)).env);
      if (inline) return inline.of;
      const all = flat(tokens, a, b);
      for (let k = 0; k < all.length; k++) {
        if (all[k].type !== 'name' || isPunct(all[k - 1], '.')) continue;
        const h = heldAt(tokens, held.bound, all[k].value, i);
        if (h?.address) return h.of;
      }
      return null;
    };
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
      const own = /Error$/.test(tokens[i].value) && isName(tokens[i - 1], 'new') && isName(tokens[i - 2], 'throw');
      const client = own ? null : TELLS.exec(imports(f).get(tokens[isPunct(tokens[i - 1], '.') ? i - 2 : i].value)?.from ?? '')?.[0];
      if (!own && !client) continue;
      const args = parts(tokens, i + 1, closing(tokens, i + 1));
      const of = args.length ? keyIn(...(own ? [args[0][0], args.at(-1)[1]] : args[0]), i) : null;
      if (!of) continue;
      // fetch(url).catch(...): its own catch has it.
      if (client && isPunct(tokens[closing(tokens, i + 1) + 1], '.') && isName(tokens[closing(tokens, i + 1) + 2], 'catch')) continue;
      step(f, i, { from: { file: f.file, line: tokens[i].line }, of, how: own ? 'throws an error with an address in its text, and that key in the address' : `makes a request to an address with that key in it, and ${client} writes the whole address into the message of a request that fails` }, 0);
    }
  }
  while (queue.length) {
    const { f, fn, origin, depth } = queue.shift();
    for (const g of files) {
      if (!g.tokens.some((t) => isName(t, fn)) && ![...imports(g).values()].some((m) => leadsTo(g.file, m.from, f.file))) continue;
      for (let i = 0; i < g.tokens.length; i++) {
        const t = g.tokens[i];
        if (t.type !== 'name' || !isPunct(g.tokens[i + 1], '(') || isName(g.tokens[i - 1], 'function')) continue;
        const dotted = isPunct(g.tokens[i - 1], '.') || isPunct(g.tokens[i - 1], '?.');
        const via = imports(g).get(dotted ? g.tokens[i - 2]?.value : t.value);
        const it = via && leadsTo(g.file, via.from, f.file) ? (dotted ? t.value === fn : via.as === fn || via.as === 'default' && t.value === fn) : g === f && t.value === fn && (!dotted || isName(g.tokens[i - 2], 'this'));
        if (!it || isPunct(g.tokens[closing(g.tokens, i + 1) + 1], '{')) continue;
        if (isPunct(g.tokens[closing(g.tokens, i + 1) + 1], '.') && isName(g.tokens[closing(g.tokens, i + 1) + 2], 'catch')) continue;
        step(g, i, origin, depth);
      }
    }
  }
  return [...found.values()];
}
