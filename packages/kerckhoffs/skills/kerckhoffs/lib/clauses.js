// Where in a query or a function body a token stands: whether what it says is
// asked, or only shown, set or kept.

import { lex } from './sql.js';

export const isP = (t, v) => t?.type === 'punct' && t.value === v;
export const isW = (t, v) => t?.type === 'word' && t.value === v;
export const isId = (t) => ['word', 'ident'].includes(t?.type);
export const tokensOf = (body) => { try { return lex(body); } catch { return []; } };
const word = (t, list) => t?.type === 'word' && list.includes(t.value);
const ASKS = ['where', 'on', 'having', 'if', 'elsif', 'when'];
const JOINS = ['and', 'or', 'not', 'in'];

// The token before k at its own depth: over a whole group, or the bracket
// that k stands in; -1 at the start.
function before(ts, k) {
  let depth = 0;
  for (let j = k - 1; j >= 0; j--) {
    if (isP(ts[j], ')') || isP(ts[j], ']')) depth++;
    else if (isP(ts[j], '(') || isP(ts[j], '[')) { if (depth === 0) return j; depth--; if (depth === 0) return j; }
    else if (depth === 0) return j;
  }
  return -1;
}
const opens = (ts, j, k) => { let d = 0; for (let m = j; m < k; m++) { if (isP(ts[m], '(')) d++; else if (isP(ts[m], ')')) d--; } return d > 0; };

// Whether token k is part of a condition (where, on, having, if, when), and
// not of a set list, a select list or an assignment.
export function inCondition(ts, k) {
  for (let j = before(ts, k), from = k; j >= 0; from = j, j = before(ts, j)) {
    const t = ts[j];
    // on conflict (id) do update set: the set comes first, and conflict asks nothing.
    if (word(t, ASKS)) return !isW(ts[j + 1], 'conflict');
    if (isP(t, '(') && opens(ts, j, from)) { if (!(word(ts[j - 1], [...ASKS, ...JOINS]) || isP(ts[j - 1], '(') || ts[j - 1]?.type === 'op')) return false; continue; }
    if (isP(t, ';') || isP(t, ',') || t.type === 'op' && t.value === ':=' || word(t, ['set', 'select', 'values', 'returning', 'return', 'begin', 'then', 'else', 'loop', 'from', 'by', 'perform'])) return false;
  }
  return false;
}

// Whether the answer of the query that token k is in turns on it: it stands
// in a condition, or in the select list of a query whose value is the answer,
// and so on outwards. In the select list of an exists it decides nothing.
export function decides(ts, k) {
  let region = null;
  for (let j = before(ts, k), from = k; ; from = j, j = before(ts, j)) {
    if (j < 0) return true;
    const t = ts[j];
    if (isP(t, '(') && opens(ts, j, from)) {
      if (isW(ts[j - 1], 'exists')) { if (region !== 'asked') return false; region = null; j--; }
      else if (isW(ts[from], 'select')) region = null;
      continue;
    }
    if (region === null && word(t, ['where', 'on', 'having'])) region = 'asked';
    else if (region === null && word(t, ['from', 'join', 'by', 'limit', 'offset', 'returning', 'values', 'set'])) return false;
    else if (isW(t, 'select')) region ??= 'shown';
  }
}
