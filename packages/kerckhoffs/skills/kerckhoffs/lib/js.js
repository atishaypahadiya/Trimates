// JavaScript, read as tokens: enough to find calls, their arguments and the
// bodies of functions, with no parser and no dependencies. TypeScript type
// annotations and JSX are not understood; their tokens pass through as
// punctuation and names, which the checks skip. JSX is read when asked
// (tokenize(text, { jsx: true }), for .jsx and .tsx files, or a .js file
// that does not read without it): an element becomes punctuation, names
// and strings (< tag name="value" >), each {expression} in it is read as
// code between { and }, and text between tags is dropped.
//
// A token: { type, value, start, end, line, column }, start and end being
// offsets in the text. Types:
//   name    an identifier or keyword
//   num     a number
//   str     a quoted string; value is its contents, escapes resolved
//   tpl     a template literal; value is its text with each ${...} left out
//           (holes joined by ${}), holes the tokens of each ${...}
//   regex   a regular expression literal
//   punct   punctuation and operators
// Comments are dropped. Text that cannot be read (a string never closed)
// throws a Plain error naming the line, which lib/isolate.js records.

import { Plain } from './isolate.js';

const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
// After these a / starts a regular expression, not a division.
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const NAME_START = /[A-Za-z_$\u0080-￿]/;
const NAME_PART = /[A-Za-z0-9_$\u0080-￿]/;
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

export function tokenize(text, { jsx = false } = {}) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const where = (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
    return { line: lo + 1, column: at - starts[lo] + 1 };
  };
  return lex(text, 0, false, where, jsx).tokens;
}

function lex(text, from, inHole, where, jsx = false) {
  const out = [];
  let i = from;
  let depth = 0;
  const push = (type, value, start, end, extra = {}) => out.push({ type, value, start, end, ...where(start), ...extra });
  const regexAllowed = () => {
    const p = out[out.length - 1];
    if (!p) return true;
    if (p.type === 'name') return BEFORE_REGEX.has(p.value);
    if (p.type === 'punct') return ![')', ']', '}'].includes(p.value);
    return false;
  };
  while (i < text.length) {
    const c = text[i];
    const d = text[i + 1];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '﻿') { i++; continue; }
    if (c === '/' && d === '/') { const e = text.indexOf('\n', i); i = e === -1 ? text.length : e; continue; }
    if (c === '/' && d === '*') {
      const e = text.indexOf('*/', i + 2);
      if (e === -1) throw new Plain(`a comment opened at line ${where(i).line} is never closed`);
      i = e + 2; continue;
    }
    if (c === '#' && d === '!' && i === 0) { const e = text.indexOf('\n'); i = e === -1 ? text.length : e; continue; }
    if (c === '"' || c === "'") {
      let v = '';
      let j = i + 1;
      for (;;) {
        if (j >= text.length || text[j] === '\n') throw new Plain(`a string opened at line ${where(i).line} is never closed`);
        const ch = text[j];
        if (ch === c) break;
        if (ch === '\\') { const n = text[j + 1]; v += ESCAPES[n] ?? (n === '\n' ? '' : n); j += 2; continue; }
        v += ch; j++;
      }
      push('str', v, i, j + 1); i = j + 1; continue;
    }
    if (c === '`') {
      const start = i;
      let j = i + 1;
      let v = '';
      const holes = [];
      for (;;) {
        if (j >= text.length) throw new Plain(`a template literal opened at line ${where(start).line} is never closed`);
        const ch = text[j];
        if (ch === '`') break;
        if (ch === '\\') { v += text.slice(j, j + 2); j += 2; continue; }
        if (ch === '$' && text[j + 1] === '{') {
          const hole = lex(text, j + 2, true, where, jsx);
          holes.push(hole.tokens);
          v += '${}';
          j = hole.end + 1;
          continue;
        }
        v += ch; j++;
      }
      push('tpl', v, start, j + 1, { holes }); i = j + 1; continue;
    }
    if (jsx && c === '<' && (d === '>' || /[A-Za-z_$]/.test(d ?? '')) && regexAllowed()) { i = element(text, i, out, where, push); continue; }
    if (c === '/' && regexAllowed()) {
      let j = i + 1;
      let cls = false;
      for (;;) {
        if (j >= text.length || text[j] === '\n') throw new Plain(`a regular expression at line ${where(i).line} is never closed`);
        const ch = text[j];
        if (ch === '\\') { j += 2; continue; }
        if (ch === '[') cls = true;
        else if (ch === ']') cls = false;
        else if (ch === '/' && !cls) break;
        j++;
      }
      j++;
      while (j < text.length && /[a-z]/.test(text[j])) j++;
      push('regex', text.slice(i, j), i, j); i = j; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d ?? ''))) {
      const m = /^(?:0[xXoObB][0-9a-fA-F_]+n?|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?n?)/.exec(text.slice(i, i + 64));
      const len = Math.max(1, m[0].length);
      push('num', text.slice(i, i + len), i, i + len); i += len; continue;
    }
    if (NAME_START.test(c) || c === '\\') {
      let j = i + 1;
      while (j < text.length && NAME_PART.test(text[j])) j++;
      push('name', text.slice(i, j), i, j); i = j; continue;
    }
    if (inHole) {
      if (c === '{') depth++;
      if (c === '}') { if (depth === 0) return { tokens: out, end: i }; depth--; }
    }
    const p = PUNCT.find((x) => text.startsWith(x, i)) ?? c;
    push('punct', p, i, i + p.length); i += p.length;
  }
  if (inHole) throw new Plain('a template literal\'s ${...} is never closed');
  return { tokens: out, end: i };
}

// A JSX element (or fragment) starting at i, its tokens pushed to out; the
// index after it.
function element(text, i, out, where, push) {
  const fail = () => { throw new Plain(`a JSX element at line ${where(i).line} is never closed`); };
  const ws = (j) => { while (j < text.length && /\s/.test(text[j])) j++; return j; };
  const hole = (j) => {
    push('punct', '{', j, j + 1);
    const h = lex(text, j + 1, true, where, true);
    out.push(...h.tokens);
    push('punct', '}', h.end, h.end + 1);
    return h.end + 1;
  };
  const tag = (j) => { const m = /^[A-Za-z_$][\w$.:-]*/.exec(text.slice(j, j + 256)); return m ? m[0] : ''; };
  push('punct', '<', i, i + 1);
  let j = i + 1;
  const name = tag(j);
  if (name) { push('name', name, j, j + name.length); j += name.length; }
  // Attributes, to > or />.
  for (;;) {
    j = ws(j);
    if (j >= text.length) fail();
    if (text.startsWith('/>', j)) { push('punct', '/', j, j + 1); push('punct', '>', j + 1, j + 2); return j + 2; }
    if (text[j] === '>') { push('punct', '>', j, j + 1); j++; break; }
    if (text[j] === '{') { j = hole(j); continue; }
    const attr = tag(j);
    if (!attr) fail();
    push('name', attr, j, j + attr.length);
    j = ws(j + attr.length);
    if (text[j] !== '=') continue;
    push('punct', '=', j, j + 1);
    j = ws(j + 1);
    if (text[j] === '"' || text[j] === "'") {
      const e = text.indexOf(text[j], j + 1);
      if (e < 0) fail();
      push('str', text.slice(j + 1, e), j, e + 1);
      j = e + 1;
    } else if (text[j] === '{') j = hole(j);
    else if (text[j] === '<') j = element(text, j, out, where, push);
    else fail();
  }
  // Children, to the closing tag.
  for (;;) {
    if (j >= text.length) fail();
    if (text.startsWith('</', j)) {
      const e = text.indexOf('>', j);
      if (e < 0) fail();
      push('punct', '<', j, j + 1);
      push('punct', '/', j + 1, j + 2);
      const close = tag(ws(j + 2));
      if (close) push('name', close, j + 2, j + 2 + close.length);
      push('punct', '>', e, e + 1);
      return e + 1;
    }
    if (text[j] === '{') { j = hole(j); continue; }
    if (text[j] === '<') { j = element(text, j, out, where, push); continue; }
    j++;
  }
}

const OPEN = { '(': ')', '[': ']', '{': '}' };

// The index of the bracket that closes the one at i, or -1.
export function closing(tokens, i) {
  const open = tokens[i]?.value;
  const close = OPEN[open];
  if (!close || tokens[i].type !== 'punct') return -1;
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.type !== 'punct') continue;
    if (t.value === open) depth++;
    else if (t.value === close && --depth === 0) return j;
  }
  return -1;
}

// The top-level comma-separated parts between brackets at open and close:
// [[from, to], ...], each inclusive of its tokens, empty parts left out.
export function parts(tokens, open, close) {
  const out = [];
  let from = open + 1;
  let depth = 0;
  for (let j = open + 1; j < close; j++) {
    const t = tokens[j];
    if (t.type === 'punct' && OPEN[t.value]) depth++;
    else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) depth--;
    else if (depth === 0 && t.type === 'punct' && t.value === ',') { if (j > from) out.push([from, j - 1]); from = j + 1; }
  }
  if (close > from) out.push([from, close - 1]);
  return out;
}

// The source text of tokens from a to b, inclusive.
export const source = (text, tokens, a, b) => text.slice(tokens[a].start, tokens[b].end);

// Whether tokens[i] is the name n (any of names, when an array).
export const isName = (t, n) => t?.type === 'name' && (Array.isArray(n) ? n.includes(t.value) : t.value === n);
export const isPunct = (t, p) => t?.type === 'punct' && t.value === p;

// The tokens of a range, holes of template literals included, flattened: what
// a check searches when it asks whether a body mentions something.
export function flat(tokens, a = 0, b = tokens.length - 1) {
  const out = [];
  for (let i = a; i <= b; i++) {
    out.push(tokens[i]);
    if (tokens[i].type === 'tpl') for (const h of tokens[i].holes) out.push(...flat(h));
  }
  return out;
}

// A dotted name ending at i (req.params.id ending at id): its parts, or null.
export function dotted(tokens, i) {
  const out = [];
  let j = i;
  while (tokens[j]?.type === 'name') {
    out.unshift(tokens[j].value);
    if (isPunct(tokens[j - 1], '.') || isPunct(tokens[j - 1], '?.')) j -= 2; else break;
  }
  return out.length ? out : null;
}

// The dotted name starting at i (req.params.id from req): [parts, end].
export function dottedFrom(tokens, i) {
  if (tokens[i]?.type !== 'name') return [null, i];
  const out = [tokens[i].value];
  let j = i;
  while ((isPunct(tokens[j + 1], '.') || isPunct(tokens[j + 1], '?.')) && tokens[j + 2]?.type === 'name') { out.push(tokens[j + 2].value); j += 2; }
  return [out, j];
}
