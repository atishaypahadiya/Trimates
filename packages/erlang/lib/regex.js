// Which regular expressions can take time that grows faster than their
// input. V8's matcher backtracks: when a match fails, it tries every other
// way the pattern could have consumed the same characters. A pattern that
// can split one run of characters in many ways makes that search exponential
// or quadratic in the run's length.
//
// superLinear(source, flags) -> { growth, degree, shape, part, repeats, anywhere, pump, uses } or null
//   growth  'exponential', or by degree 'quadratic' (2), 'cubic' (3) or
//           'polynomial' (4 and up)
//   degree  k where the time grows as the input's length to the power k;
//           null for exponential. It is the number of unbounded repeats in a
//           row that can all consume the same run of characters, counting
//           one more when the pattern may start anywhere and the row begins
//           it: the scan for a starting position is one more repeat over the
//           run. /^\d+\.?\d*$/ is 2, /\s+$/ is 1 + 1, and Cloudflare's
//           /.*(?:.*=.*)/ on input with no = is 2 + 1.
//   shape   'nested' (a repeat inside a repeat, (a+)+), 'alternation'
//           (alternatives that match the same text under a repeat, (.|\s)*),
//           'adjacent' (repeats over the same characters side by side,
//           \d+\.?\d*, also through a group that only brackets a sequence,
//           .*(?:.*=.*)) or 'unanchored' (one repeat that starts a pattern
//           which may start anywhere, \s+$)
//   Of several shapes in one pattern the worst is named: exponential
//   first, then the highest degree, wherever each stands.
//   part    the text of the repeats it turns on
//   repeats, anywhere   how the degree is made up: the repeats in the row,
//           and whether the starting position counts as one more
//   prefix, pump, end   the slow input: the prefix, then the pump many
//           times over, then a character the rest of the pattern refuses
//           (slowInput)
//
//   uses    what in the pattern a linear-time engine may not run, anywhere
//           in it; the fix a finding suggests depends on it. 'lookahead',
//           'lookbehind' and 'backreference', none of which RE2 has;
//           'repeat-1000', counted repeats that multiply out past 1,000,
//           RE2's limit, and 'repeat-16', past 16, where V8's
//           non-backtracking engine stops; 'empty-class', [] or [^], which
//           RE2 refuses; 'letter-escape', a backslash before a letter that
//           JavaScript reads as the letter and RE2 refuses or reads as
//           something else (\Z, \A, \p{L} without the u flag).
//
// The rules are structural and sound only in one direction: a pattern they
// name is slow on some input, as scripts/unit-test.js checks by running each
// on its pump; a slow pattern of a shape not listed here is not found.
// Bounded repeats ({1,30}), backreferences and lookarounds are not judged.
//
// The patterns come from the project being scanned, which may be a pull
// request from a stranger, so reading one is bounded: a pattern longer than
// MAX_PATTERN, nested deeper than MAX_DEPTH or whose shortest match is
// longer than MAX_EXAMPLE is not judged (null), and the engine is asked
// about a pattern only under a time limit.
import vm from 'node:vm';

export const MAX_PATTERN = 1000;
const MAX_DEPTH = 40;
const MAX_EXAMPLE = 256;
// Milliseconds: one question to the engine, and all of them for a pattern.
const ASK_MS = 25;
const ASK_TOTAL_MS = 100;

// What one-character atoms match is asked of the engine itself, over these
// characters, so classes and escapes are never interpreted here.
const SAMPLE = [...Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)), 'é', ' ', '中'];
const ENDS = ['\u0000', '\n', '_', '!', 'x', ' '];
const PUMP_ORDER = [...'a1 _-.,/"\'<>@:;=+!x\t\n', ...SAMPLE];

class Unparsed extends Error {}

function parse(source, flags) {
  let i = 0;
  let depth = 0;
  const uses = new Set();
  const sets = /[uv]/.test(flags);
  const classFlags = flags.replace(/[^iusv]/g, '');
  const peek = () => source[i];
  const charNode = (text) => {
    let re;
    try { re = new RegExp(`^(?:${text})$`, classFlags); } catch { throw new Unparsed(); }
    return { t: 'char', text, set: new Set(SAMPLE.filter((c) => re.test(c))) };
  };

  function alt() {
    const alts = [seq()];
    while (peek() === '|') { i++; alts.push(seq()); }
    return alts.length === 1 ? alts[0] : { t: 'alt', alts };
  }
  function seq() {
    const items = [];
    while (i < source.length && peek() !== '|' && peek() !== ')') {
      const start = i;
      let node = term();
      const q = quantifier();
      if (q) node = { t: 'quant', body: node, ...q, text: source.slice(start, i) };
      items.push(node);
    }
    return { t: 'seq', items };
  }
  function quantifier() {
    const c = peek();
    let min, max;
    if (c === '*') { min = 0; max = Infinity; i++; }
    else if (c === '+') { min = 1; max = Infinity; i++; }
    else if (c === '?') { min = 0; max = 1; i++; }
    else if (c === '{') {
      const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(source.slice(i));
      if (!m) return null;
      min = Number(m[1]);
      max = m[2] ? (m[3] === '' ? Infinity : Number(m[3])) : min;
      i += m[0].length;
    } else return null;
    if (peek() === '?') i++;
    return { min, max };
  }
  function term() {
    const c = source[i];
    if (c === '(') {
      i++;
      if (++depth > MAX_DEPTH) throw new Unparsed();
      let look = false;
      if (source.startsWith('?:', i)) i += 2;
      else if (/^\?<?[=!]/.test(source.slice(i, i + 3))) { look = true; uses.add(source[i + 1] === '<' ? 'lookbehind' : 'lookahead'); i += source[i + 1] === '<' ? 3 : 2; }
      else if (source.startsWith('?<', i)) { const end = source.indexOf('>', i); if (end < 0) throw new Unparsed(); i = end + 1; }
      else if (peek() === '?') throw new Unparsed();
      const body = alt();
      if (peek() !== ')') throw new Unparsed();
      i++;
      depth--;
      return look ? { t: 'assert' } : { t: 'group', body };
    }
    if (c === '[') {
      const start = i;
      if (/^\[\^?\]/.test(source.slice(i, i + 3))) uses.add('empty-class');
      let depth = 0;
      for (; i < source.length; i++) {
        if (source[i] === '\\') { i++; continue; }
        if (source[i] === '[' && (depth === 0 || sets)) depth++;
        else if (source[i] === ']' && --depth === 0) break;
      }
      if (i >= source.length) throw new Unparsed();
      i++;
      if (letterEscape(source.slice(start, i))) uses.add('letter-escape');
      return charNode(source.slice(start, i));
    }
    if (c === '^' || c === '$') { i++; return { t: 'assert', edge: c }; }
    if (c === '.') { i++; return charNode('.'); }
    if (c === '\\') {
      const rest = source.slice(i);
      const m = /^\\(?:[bB]|[1-9]\d*|k<[^>]*>|[pP]\{[^}]*\}|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|c[a-zA-Z]|[\s\S])/.exec(rest);
      if (!m) throw new Unparsed();
      i += m[0].length;
      if (/^\\[bB]$/.test(m[0])) return { t: 'assert', word: m[0] === '\\b' };
      if (/^\\(?:[1-9]|k<)/.test(m[0])) { uses.add('backreference'); return { t: 'backref' }; }
      if (letterEscape(m[0])) uses.add('letter-escape');
      return charNode(m[0]);
    }
    i++;
    return charNode(/[\]{}/]/.test(c) ? `\\${c}` : c);
  }

  // Without the u or v flag JavaScript reads \p, and a \c, \x or \u with
  // nothing valid after it, as the letter.
  function letterEscape(text) {
    for (const m of text.matchAll(/\\(?:c[a-zA-Z]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|k<[^>]*>|([\s\S]))/g)) {
      if (m[1] && /[a-zA-Z]/.test(m[1]) && !'dDwWsSbBtnrfv'.includes(m[1]) && !(sets && 'pP'.includes(m[1]))) return true;
    }
    return false;
  }
  // The most times one atom is repeated by counts written in braces, the
  // counts of repeats inside repeats multiplied.
  function counted(n) {
    if (n.t === 'quant') return (Number.isFinite(n.max) ? Math.max(n.max, 1) : Math.max(n.min, 1)) * counted(n.body);
    if (n.t === 'group') return counted(n.body);
    if (n.t === 'seq') return Math.max(1, ...n.items.map(counted));
    if (n.t === 'alt') return Math.max(1, ...n.alts.map(counted));
    return 1;
  }

  const root = alt();
  if (i < source.length) throw new Unparsed();
  const most = counted(root);
  if (most > 1000) uses.add('repeat-1000');
  else if (most > 16) uses.add('repeat-16');
  return { root, uses: [...uses].sort() };
}

const flat = (items) => items.flatMap((x) => (x.t === 'group' && x.body.t === 'seq' ? flat(x.body.items) : [x]));
const unbounded = (n) => n.t === 'quant' && n.max === Infinity;
const strip = (n) => { while (n.t === 'group' || (n.t === 'seq' && n.items.length === 1)) n = n.t === 'group' ? n.body : n.items[0]; return n; };

function nullable(n) {
  if (n.t === 'char' || n.t === 'backref') return false;
  if (n.t === 'assert') return true;
  if (n.t === 'group') return nullable(n.body);
  if (n.t === 'quant') return n.min === 0 || nullable(n.body);
  if (n.t === 'seq') return n.items.every(nullable);
  return n.alts.some(nullable);
}

// Every character some part of the node can consume.
function chars(n, out = new Set()) {
  if (n.t === 'char') for (const c of n.set) out.add(c);
  else if (n.t === 'group' || n.t === 'quant') chars(n.body, out);
  else if (n.t === 'seq') for (const x of n.items) chars(x, out);
  else if (n.t === 'alt') for (const x of n.alts) chars(x, out);
  return out;
}

// Whether the node can match a string made only of characters in the set
// (the empty string counts unless some is asked for).
function within(n, set, some = false) {
  if (n.t === 'char') { for (const c of n.set) if (set.has(c)) return true; return false; }
  if (n.t === 'backref') return false;
  if (n.t === 'assert') return !some;
  if (n.t === 'group') return within(n.body, set, some);
  if (n.t === 'quant') return (n.min === 0 && !some) || within(n.body, set, some);
  if (n.t === 'seq') return n.items.every((x) => within(x, set)) && (!some || n.items.some((x) => within(x, set, true)));
  return n.alts.some((x) => within(x, set, some));
}

const pumpOf = (set) => PUMP_ORDER.find((c) => set.has(c));
// The shortest text the node matches, from the set's characters if one is given.
function example(n, set = null) {
  if (n.t === 'char') return pumpOf(set ? overlap(n.set, set) : n.set) ?? '';
  if (n.t === 'group') return example(n.body, set);
  if (n.t === 'quant') {
    const one = example(n.body, set);
    if (one.length * n.min > MAX_EXAMPLE) throw new Unparsed();
    return one.repeat(n.min);
  }
  if (n.t === 'seq') {
    const all = n.items.map((x) => example(x, set)).join('');
    if (all.length > MAX_EXAMPLE) throw new Unparsed();
    return all;
  }
  if (n.t === 'alt') return example(n.alts.find((x) => !set || within(x, set)) ?? n.alts[0], set);
  return '';
}
function overlap(a, b) { return new Set([...a].filter((c) => b.has(c))); }

export const growthOf = (degree) => (degree === 2 ? 'quadratic' : degree === 3 ? 'cubic' : 'polynomial');

const ASK = new vm.Script('re.test(text)');
const ROOM = vm.createContext(Object.create(null));
// Whether the pattern matches the text: true, false, or null when the
// engine did not say within ASK_MS or could not compile the pattern.
function ask(re, text) {
  ROOM.re = re;
  ROOM.text = text;
  try { return ASK.runInContext(ROOM, { timeout: ASK_MS }); } catch { return null; }
}

export function superLinear(source, flags = '') {
  if (source.length > MAX_PATTERN) return null;
  try { return read(source, flags); } catch (e) { if (e instanceof Unparsed) return null; throw e; }
}

function read(source, flags) {
  const { root, uses } = parse(source, flags);
  const candidates = [];
  const report = (growth, shape, part, pump, prefix, more = {}) => {
    if (pump) candidates.push({ growth, degree: null, shape, part, pump, prefix, ...more });
  };
  const polynomial = (shape, part, pump, prefix, repeats, anywhere) => {
    const degree = repeats + (anywhere ? 1 : 0);
    report(growthOf(degree), shape, part, pump, prefix, { degree, repeats, anywhere });
  };
  const charRepeat = (x) => { const q = strip(x); return unbounded(q) && strip(q.body).t === 'char' ? strip(q.body).set : null; };

  // Repeats inside a repeat's body that can be the whole of one pass: what
  // comes before and after them in the pass can be matched by the same
  // characters, or by nothing.
  function inner(n, before, after, out) {
    if (n.t === 'group') inner(n.body, before, after, out);
    else if (n.t === 'alt') for (const a of n.alts) inner(a, before, after, out);
    else if (n.t === 'seq') n.items.forEach((x, k) => inner(x, [...before, ...n.items.slice(0, k)], [...n.items.slice(k + 1), ...after], out));
    else if (n.t === 'quant') {
      if (unbounded(n)) out.push({ node: n, before, after });
      else inner(n.body, before, after, out);
    }
    return out;
  }

  // canFail: something after this node in the pattern can refuse, which is
  // what sends the matcher back to try the other ways. open: the node is a
  // whole branch of a pattern that may start anywhere.
  function walk(n, canFail, pre, open) {
    if (n.t === 'group') return walk(n.body, canFail, pre, open);
    if (n.t === 'alt') { for (const a of n.alts) walk(a, canFail, pre, open); return; }
    if (n.t === 'quant') {
      if (unbounded(n) && canFail) {
        for (const x of inner(n.body, [], [], [])) {
          const set = chars(x.node.body);
          if ([...x.before, ...x.after].every((y) => within(y, set))) report('exponential', 'nested', n.text, pumpOf(set), pre);
        }
        const body = strip(n.body);
        if (body.t === 'alt') {
          for (const a of body.alts) {
            const one = strip(a);
            if (one.t !== 'char') continue;
            for (const b of body.alts) if (b !== a && within(b, one.set, true)) report('exponential', 'alternation', n.text, example(b, one.set), pre);
          }
        }
      }
      return walk(n.body, true, pre + example(n), false);
    }
    if (n.t !== 'seq') return;
    // A group that only brackets a sequence changes nothing about what is
    // beside what: .*(?:.*=.*) has its repeats side by side (Cloudflare,
    // 2 July 2019).
    const items = flat(n.items);
    const refuses = (from) => canFail || items.slice(from).some((y) => !nullable(y) || y.t === 'assert');
    items.forEach((x, k) => {
      const here = pre + items.slice(0, k).map((y) => example(y)).join('');
      walk(x, refuses(k + 1), here, open && items.length === 1);
      const set = charRepeat(x);
      if (!set) return;
      const lead = items.slice(0, k);
      // After \b a run of word characters can start in one place only, so
      // the starting position is no repeat over it.
      const anywhere = open && lead.every((y) => y.t === 'assert' && !y.edge) && !(lead.some((y) => y.word) && [...set].every((c) => /\w/.test(c)));
      // The run the repeats share is made of one character, which
      // everything between them accepts too: for .*=.* that is =.
      const rows = new Map();
      for (const c of PUMP_ORDER) {
        if (!set.has(c)) continue;
        const one = new Set([c]);
        let repeats = 1, last = k;
        for (let j = k + 1; j < items.length; j++) {
          if (charRepeat(items[j])?.has(c)) { repeats++; last = j; } else if (!within(items[j], one, !nullable(items[j]))) break;
        }
        // The row ends at the last repeat something after can refuse.
        while (repeats > 1 && !refuses(last + 1)) { repeats--; do last--; while (!charRepeat(items[last])?.has(c)); }
        if (repeats > 1 && !rows.has(repeats)) rows.set(repeats, { c, last });
      }
      for (const [repeats, { c, last }] of rows) polynomial('adjacent', items.slice(k, last + 1).map((y) => y.text ?? '').join(''), c, here, repeats, anywhere);
      if (anywhere) {
        const refused = items.slice(k + 1).find((y) => !nullable(y) || y.t === 'assert');
        if (refused && (refused.t === 'assert' || !within(refused, set, true))) polynomial('unanchored', x.text, pumpOf(set), set.has('\u0000') ? '' : '\u0000', 1, true);
      }
    });
  }
  walk(root, false, '', !flags.includes('y'));

  // The worst shape in the pattern is the one named, wherever it stands,
  // and only on an input the engine does refuse: the ending character is
  // asked of it on three pumps. A pattern it cannot answer for in time
  // keeps its worst shape, unchecked.
  const rank = (f) => f.degree ?? Infinity;
  candidates.sort((a, b) => rank(b) - rank(a));
  let re = null;
  try { re = new RegExp(source, flags.replace(/[gy]/g, '')); } catch { /* the flags are not this engine's: the first candidate stands */ }
  const until = Date.now() + ASK_TOTAL_MS;
  for (const f of candidates) {
    if (!re || Date.now() > until) break;
    const end = ENDS.find((e) => ask(re, `${f.prefix}${f.pump.repeat(3)}${e}`) === false);
    if (end !== undefined) return { ...f, end, uses };
  }
  return candidates.length ? { ...candidates[0], end: ENDS[0], uses } : null;
}

// An input the pattern is slow to refuse: the pump, n times over.
export function slowInput(found, n) {
  return `${found.prefix}${found.pump.repeat(n)}${found.end}`;
}
