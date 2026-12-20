// npm-style versions and ranges, as advisory files write them: comparators
// (<, <=, >, >=, =), "a - b", x-ranges (1.2.x, 1.x, *), ^ and ~, joined by
// spaces (and) and || (or). Enough for the ranges npm audit and OSV records
// use; prerelease versions compare by semver precedence.

function parse(v) {
  const m = String(v).trim().replace(/^[=v]+/, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] } : null;
}

export const isVersion = (v) => parse(v) !== null;

// -1, 0 or 1; null when either is not a version. OSV's "0" is the lowest.
export function compareVersions(a, b) {
  if (a === '0') a = '0.0.0-0';
  if (b === '0') b = '0.0.0-0';
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

// A partial version (1, 1.2, 1.2.x) as [major, minor, patch] with null for
// a wildcard part; null when it is not one.
function partial(s) {
  const m = s.replace(/^[=v]+/, '').match(/^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*])(-[0-9A-Za-z.-]+)?)?$/);
  if (!m) return null;
  const n = (x) => (x === undefined || /^[xX*]$/.test(x) ? null : Number(x));
  const parts = [n(m[1]), n(m[2]), n(m[3])];
  for (let i = 1; i < 3; i++) if (parts[i - 1] === null) parts[i] = null;
  return { parts, pre: m[4] ?? '' };
}

const v3 = (a, b, c, pre = '') => `${a}.${b}.${c}${pre}`;

// One range term to [[op, version]] comparators, or null when unreadable.
function comparators(term) {
  const out = [];
  const tokens = term.trim().replace(/([<>=~^]+)\s+/g, '$1').split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i + 1] === '-' && tokens[i + 2]) {
      const lo = partial(tokens[i]);
      const hi = partial(tokens[i + 2]);
      if (!lo || !hi) return null;
      out.push(['>=', v3(lo.parts[0] ?? 0, lo.parts[1] ?? 0, lo.parts[2] ?? 0, lo.pre)]);
      if (hi.parts[0] !== null) {
        if (hi.parts[1] === null) out.push(['<', v3(hi.parts[0] + 1, 0, 0, '-0')]);
        else if (hi.parts[2] === null) out.push(['<', v3(hi.parts[0], hi.parts[1] + 1, 0, '-0')]);
        else out.push(['<=', v3(...hi.parts, hi.pre)]);
      }
      i += 2;
      continue;
    }
    const m = tokens[i].match(/^(<=|>=|<|>|=|\^|~>?|)(.+)$/);
    if (!m) return null;
    const op = m[1];
    const p = partial(m[2]);
    if (!p) return null;
    const [a, b, c] = p.parts;
    if (a === null) { if (op === '<' || op === '>') out.push(['<', '0.0.0-0']); continue; }
    if (op === '^') {
      out.push(['>=', v3(a, b ?? 0, c ?? 0, p.pre)]);
      if (a > 0 || b === null) out.push(['<', v3(a + 1, 0, 0, '-0')]);
      else if (b > 0 || c === null) out.push(['<', v3(0, b + 1, 0, '-0')]);
      else out.push(['<', v3(0, 0, c + 1, '-0')]);
    } else if (op.startsWith('~')) {
      out.push(['>=', v3(a, b ?? 0, c ?? 0, p.pre)]);
      out.push(['<', b === null ? v3(a + 1, 0, 0, '-0') : v3(a, b + 1, 0, '-0')]);
    } else if (b === null || c === null) {
      const lo = v3(a, b ?? 0, 0);
      const hi = b === null ? v3(a + 1, 0, 0, '-0') : v3(a, b + 1, 0, '-0');
      if (op === '' || op === '=') { out.push(['>=', lo], ['<', hi]); }
      else if (op === '>=') out.push(['>=', lo]);
      else if (op === '<') out.push(['<', lo + '-0']);
      else if (op === '>') out.push(['>=', hi]);
      else if (op === '<=') out.push(['<', hi]);
    } else out.push([op || '=', v3(a, b, c, p.pre)]);
  }
  return out;
}

// Whether version satisfies range; null when the range cannot be read.
export function satisfies(version, range) {
  if (!isVersion(version)) return null;
  let readable = false;
  for (const term of String(range).split('||')) {
    const cs = comparators(term.trim() === '' ? '*' : term);
    if (!cs) continue;
    readable = true;
    if (cs.every(([op, at]) => {
      const c = compareVersions(version, at);
      return c !== null && (op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '>=' ? c >= 0 : c === 0);
    })) return true;
  }
  return readable ? false : null;
}

// Whether an OSV affected entry covers a version: its versions list, or a
// SEMVER or ECOSYSTEM range of introduced / fixed / last_affected events.
export function osvCovers(affected, version) {
  if ((affected.versions ?? []).includes(version)) return true;
  for (const range of affected.ranges ?? []) {
    if (!['SEMVER', 'ECOSYSTEM'].includes(range.type)) continue;
    const events = [...(range.events ?? [])].sort((a, b) => compareVersions(Object.values(a)[0], Object.values(b)[0]) ?? 0);
    let inside = false;
    for (const e of events) {
      const [kind, at] = Object.entries(e)[0] ?? [];
      const c = compareVersions(version, at);
      if (c === null) continue;
      if (kind === 'introduced' && c >= 0) inside = true;
      else if ((kind === 'fixed' || kind === 'limit') && c >= 0) inside = false;
      else if (kind === 'last_affected' && c > 0) inside = false;
    }
    if (inside) return true;
  }
  return false;
}
