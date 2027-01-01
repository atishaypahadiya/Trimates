// What the body of a definer function settles by itself: that it finds its row
// by a token, or answers with counts and sums alone. A body that is not read to
// the end settles nothing. Both take the text with no comment and no string in it.

const VERB = /\b(?:select|insert|update|delete|merge|truncate)\b/gi;
const TABLE = /\b(?:from|join|into|update|using)\b/i;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

// Takes what stands in brackets out, and leaves the brackets.
function flat(text) {
  let out = text;
  for (let was = null; was !== out; ) { was = out; out = out.replace(/\((?:[^()]*[^()\s][^()]*)\)/g, '()'); }
  return out;
}
const close = (text, open) => { for (let k = open, d = 0; k < text.length; k++) { if (text[k] === '(') d++; else if (text[k] === ')' && !--d) return k; } return -1; };
// Where a word stands outside every bracket, from a place on: -1 for nowhere.
function outside(text, re, from = 0) {
  for (let k = from, d = 0; k < text.length; k++) {
    if (text[k] === '(') d++;
    else if (text[k] === ')') d--;
    else if (!d && !/\w/.test(text[k - 1] ?? '') && re.test(text.slice(k))) return k;
  }
  return -1;
}
function split(text, seps) {
  const out = [];
  let from = 0;
  for (let k = 0, d = 0; k < text.length; k++) {
    if ('(['.includes(text[k])) d++;
    else if (')]'.includes(text[k])) d--;
    else if (!d && seps.includes(text[k])) { out.push(text.slice(from, k)); from = k + 1; }
  }
  return [...out, text.slice(from)].map((s) => s.trim());
}

// Whether every statement that reads or writes a table finds its row by a token
// that is an argument. called(text): whether it calls a function of the project.
export function rowByToken(text, { name, args }, called) {
  const mine = (args ?? []).filter((a) => a && /token|secret/i.test(a));
  if (!mine.length || /\b(?:execute|perform|call|union|intersect|except)\b|\bwith\b/i.test(text)) return false;
  // An argument named as the column is the column, unless the function's own name stands before it.
  const column = '(?:(\\w+)\\s*\\.\\s*)?(?!\\w*hash)(\\w*(?:token|secret)\\w*)(?:\\s*::\\s*\\w+)?';
  const one = new RegExp(`(?:^|\\band)\\s+${column}\\s*=\\s*${column}\\s*(?=$|\\band\\b)`, 'i');
  const argument = (by, word) => mine.some((a) => a.toLowerCase() === word.toLowerCase()) && (!by || by.toLowerCase() === name.toLowerCase());
  const finds = (where) => {
    const m = one.exec(where);
    if (!m) return false;
    const [, t1, c1, t2, c2] = m;
    const same = c1.toLowerCase() === c2.toLowerCase();
    const given = (by, word) => argument(by, word) && (!same || !!by);
    return given(t1, c1) !== given(t2, c2);
  };
  let found = 0;
  for (const s of text.replace(/\bfor\s+(?:no\s+key\s+)?(?:update|share)\b/gi, ' ').split(';')) {
    const verbs = s.match(VERB)?.length ?? 0;
    if (!verbs && !TABLE.test(s)) { if (called(s)) return false; continue; }
    const at = outside(s, /^where\b/i);
    if (verbs !== 1 || at < 0 || called(s.slice(0, at))) return false;
    const where = flat(s.slice(at + 5)).split(/\b(?:group\s+by|order\s+by|limit|returning|window|offset)\b/i)[0];
    if (/\bor\b/i.test(where) || !finds(where.trimEnd())) return false;
    found++;
  }
  return found > 0;
}

const SUMS = /^(?:count|sum|avg)$/i;
const LISTS = /^(?:jsonb?_agg|jsonb?_object_agg|array_agg)$/i;
const WRAPS = /^(?:jsonb?_build_object|jsonb?_build_array|coalesce|greatest|least|round|floor|ceil|abs|nullif)$/i;
const GROUP_OF_SEVERAL = /\bhaving\s+count\s*\(\s*\*\s*\)\s*(?:>=\s*(?:[2-9]|\d{2,})|>\s*[1-9]\d*)\s*$/i;

// One item of a select list: a constant, a count or a sum, or a list of the
// names of groups where the rows come from groups of several.
function total(item, groups) {
  const x = item.replace(/\s+(?:as\s+)?\w+$/i, (m) => (/\bend$/i.test(m) ? m : '')).replace(/(?:\s*::\s*[\w.]+(?:\s*\[\])?)+$/, '').trim();
  if (x === "''" || NUMBER.test(x) || /^(?:null|true|false)$/i.test(x)) return true;
  if (x[0] === '(' && close(x, 0) === x.length - 1) { const inside = x.slice(1, -1).trim(); return /^select\b/i.test(inside) ? totals(inside) : total(inside, groups); }
  const sums = split(x, '+-*/');
  if (sums.length > 1) return sums.every((s) => total(s, groups));
  const call = /^(\w+)\s*\(/.exec(x);
  if (!call) return false;
  const end = close(x, call[0].length - 1);
  const rest = x.slice(end + 1).trim();
  const inside = x.slice(call[0].length, end);
  if (end < 0 || rest && !(SUMS.test(call[1]) && /^filter\s*\(/i.test(rest) && close(rest, rest.indexOf('(')) === rest.length - 1)) return false;
  if (SUMS.test(call[1])) return !/\bselect\b/i.test(inside + rest);
  if (LISTS.test(call[1])) return groups && !/\bselect\b|\(/i.test(inside);
  return WRAPS.test(call[1]) && split(inside, ',').every((s) => total(s, groups));
}
function totals(select) {
  if (/\bunion\b|\bintersect\b|\bexcept\b/i.test(select)) return false;
  const from = outside(select, /^from\b/i);
  const list = split(select.slice(6, from < 0 ? undefined : from), ',');
  const rest = from < 0 ? '' : select.slice(from + 4).trim();
  const end = rest[0] === '(' ? close(rest, 0) : -1;
  const inner = end > 0 ? rest.slice(1, end).trim() : '';
  // Names of groups may be listed where each group is of several, and one row is not.
  const columns = inner && outside(inner, /^from\b/i);
  const groups = !!inner && /^\s*(?:as\s+)?\w*\s*$/i.test(rest.slice(end + 1)) && GROUP_OF_SEVERAL.test(inner)
    && split(inner.slice(6, columns), ',').every((i) => /^(?:\w+\s*\.\s*)?\w+$/.test(i) || total(i, false));
  return list.every((i) => total(i, groups)) && !(outside(rest, /^group\b/i) >= 0);
}
// Whether a body in SQL is one select of counts and sums.
export function onlyTotals(text) {
  const body = text.trim().replace(/;\s*$/, '');
  return /^select\b/i.test(body) && !body.includes(';') && /\b(?:count|sum|avg)\s*\(/i.test(body) && totals(body);
}
