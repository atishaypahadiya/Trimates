// Whether a value that code reads has a say in what the code does next. A
// header, an id or an answer that is only logged or kept protects nothing.

import { closing, isName, isPunct } from './js.js';

const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const COMPARES = ['===', '==', '!==', '!=', '<', '>', '<=', '>=', '&&', '||', '?', '!'];
const READS = /^(?:get|header|headers|String|Number|Boolean|decodeURIComponent|json|send|end|status|log|info|warn|error|debug|trace|setHeader|set)$/;

// A log names a thing and asks nothing of it.
export function withoutLogs(all) {
  const out = [];
  for (let i = 0; i < all.length; i++) {
    if (isName(all[i], ['console', 'logger', 'log']) && !dot(all[i - 1])) {
      const o = isPunct(all[i + 1], '(') ? i + 1 : dot(all[i + 1]) && isPunct(all[i + 3], '(') ? i + 3 : -1;
      const c = o > 0 ? closing(all, o) : -1;
      if (c > 0) { i = c; continue; }
    }
    out.push(all[i]);
  }
  return out;
}

const start = (all, k) => { while (dot(all[k - 1]) && all[k - 2]?.type === 'name') k -= 2; return k; };

// The names that the value at token k is kept under.
export function keptAs(all, k) {
  for (let i = k - 1; i > 0 && !isPunct(all[i], ';'); i--) {
    if (!isPunct(all[i], '=')) continue;
    if (all[i - 1]?.type === 'name') return dot(all[i - 2]) ? [] : [all[i - 1].value];
    if (!isPunct(all[i - 1], '}')) return [];
    const names = [];
    for (let q = i - 2; q >= 0 && !isPunct(all[q], '{'); q--) if (all[q].type === 'name' && !isPunct(all[q + 1], ':')) names.push(all[q].value);
    return names;
  }
  return [];
}

// calls: whether being handed to a function counts, whose answer may be what refuses.
export function decides(all, k, { calls = true, deep = 2 } = {}) {
  if (COMPARES.some((p) => isPunct(all[start(all, k) - 1], p) || isPunct(all[k + 1], p))) return true;
  let depth = 0;
  for (let i = k - 1; i >= 0; i--) {
    if (isPunct(all[i], ')') || isPunct(all[i], ']') || isPunct(all[i], '}')) depth++;
    else if (isPunct(all[i], '(') || isPunct(all[i], '[') || isPunct(all[i], '{')) {
      if (depth) { depth--; continue; }
      if (!isPunct(all[i], '(')) { if (isPunct(all[i], '{') && !isPunct(all[i - 1], '(') && !isPunct(all[i - 1], ':') && !isPunct(all[i - 1], ',')) break; continue; }
      if (isName(all[i - 1], ['if', 'while', 'switch'])) return true;
      if (calls && all[i - 1]?.type === 'name' && !READS.test(all[i - 1].value)) return true;
      // What a getter gives back is compared behind it: req.get('origin') !== HOST.
      const c = closing(all, i);
      if (c > 0 && COMPARES.some((p) => isPunct(all[c + 1], p) || isPunct(all[start(all, i - 1) - 1], p))) return true;
    } else if (!depth && isPunct(all[i], ';')) break;
  }
  if (!deep) return false;
  const names = keptAs(all, k);
  return names.length > 0 && all.some((t, j) => j > k && t.type === 'name' && names.includes(t.value) && !dot(all[j - 1]) && !isPunct(all[j + 1], '=') && decides(all, j, { calls, deep: deep - 1 }));
}
