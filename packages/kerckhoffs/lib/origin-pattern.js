// How strictly a pattern holds an Origin: 'exact' where all it lets through
// is one host, or hosts under one domain, 'loose' where a host that anyone can
// register gets through, and 'unsure' where the pattern was not worked out.
//
//   ^https:\/\/([a-z0-9-]+\.)?shop\.example$   exact
//   ^https:\/\/.*shop\.example$                loose: https://evil-shop.example

// Two labels under which anyone registers a third: shop.co.uk.
const SHARED = /\.(?:com?|org|net|gov|ac|edu)\.[a-z]{2}$/i;

// One sequence of atoms for each way through the pattern, or null. An atom is
// { lit } for a character that stands for itself, { digit }, or { any } for more.
function ways(src) {
  let i = 0;
  const cross = (a, b) => { const out = a.flatMap((x) => b.map((y) => [...x, ...y])); if (out.length > 200) throw new Error('too many'); return out; };
  const alternatives = () => {
    const out = [];
    let seqs = [[]];
    while (i < src.length && src[i] !== ')') {
      if (src[i] === '|') { out.push(...seqs); seqs = [[]]; i++; continue; }
      let one;
      if (src[i] === '(') {
        i++;
        if (src[i] === '?') { if (src[i + 1] === ':') i += 2; else { const m = /^\?<\w+>/.exec(src.slice(i)); if (!m) throw new Error('looks around'); i += m[0].length; } }
        one = alternatives();
        if (src[i] !== ')') throw new Error('open group');
        i++;
      } else if (src[i] === '[') {
        const end = src.slice(i).search(/[^\\]\]/) + i + 1;
        if (end <= i) throw new Error('open class');
        const inside = src.slice(i + 1, end);
        i = end + 1;
        one = [[/^(?:0-9|\\d)+$/.test(inside) ? { digit: true } : /^\\\.$|^\.$/.test(inside) ? { lit: '.' } : { any: true }]];
      } else if (src[i] === '\\') {
        const c = src[i + 1];
        i += 2;
        if (/[bBkpPux1-9c]/.test(c)) throw new Error('not read');
        one = [[/[wWsSD]/.test(c) ? { any: true } : c === 'd' ? { digit: true } : { lit: c }]];
      } else if (src[i] === '^' || src[i] === '$') { one = [[{ edge: src[i] }]]; i++; } else { one = [[src[i] === '.' ? { any: true } : { lit: src[i] }]]; i++; }
      const q = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/.exec(src.slice(i))?.[0];
      if (q) {
        i += q.length;
        const none = /^[*?]|^\{0/.test(q);
        // Repeated, a character of its own is no longer fixed; a group is, in what it ends with.
        const more = q[0] === '?' ? one : one.map((s) => (s.length === 1 && s[0].lit ? [{ any: true }] : s.length > 1 ? [{ any: s.some((a) => !a.digit) , digit: s.every((a) => a.digit) }, ...s] : s));
        one = none ? [[], ...more] : more;
      }
      seqs = cross(seqs, one);
    }
    return [...out, ...seqs];
  };
  const all = alternatives();
  if (i < src.length) throw new Error('left over');
  return all;
}

function wayHolds(atoms) {
  if (atoms[0]?.edge !== '^' || atoms.at(-1)?.edge !== '$') return 'loose';
  let host = atoms.slice(1, -1);
  if (host.some((a) => a.edge)) return 'unsure';
  // Once the port has begun, the host is settled.
  const fixed = host.slice(0, Math.max(0, host.findIndex((a) => !a.lit))).map((a) => a.lit).join('');
  if (/^[a-z][\w+.-]*:\/\/[^/:]+:/i.test(fixed)) return 'exact';
  let k = host.length;
  while (k > 0 && (host[k - 1].digit || /^\d$/.test(host[k - 1].lit ?? ''))) k--;
  if (k > 0 && k < host.length && host[k - 1].lit === ':') host = host.slice(0, k - 1);
  let from = host.length;
  while (from > 0 && host[from - 1].lit) from--;
  const end = host.slice(from).map((a) => a.lit).join('');
  if (from === 0 || end.includes('://')) return end ? 'exact' : 'loose';
  const text = host.map((a) => a.lit ?? (a.digit ? '0' : '*')).join('');
  if (/^[a-z*]+:\/\/[\d.]+$/.test(text) && /:\/\/\d+\.\d+\./.test(host.slice(0, host.findIndex((a) => a.digit)).map((a) => a.lit ?? '*').join(''))) return 'exact';
  const dots = end.split('.').length - 1;
  return dots >= (SHARED.test(end) ? 3 : 2) ? 'exact' : 'loose';
}

export function holdsOrigin(source) {
  try {
    const all = ways(source).map(wayHolds);
    return all.includes('loose') ? 'loose' : all.includes('unsure') ? 'unsure' : 'exact';
  } catch { return 'unsure'; }
}
