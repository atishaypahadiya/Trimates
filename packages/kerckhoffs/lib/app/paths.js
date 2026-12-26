// Which requests a Hono path pattern takes, compared with another pattern:
// whether a middleware registered at one runs for every request a route at
// the other receives. Segments as hono/utils/url.js splits them; checked
// against Hono's own routers, 4 and 5, by scripts/app-test.js.

import { quick } from './values.js';

export function mergePath(base, sub) {
  return `${base[0] === '/' ? '' : '/'}${base}${sub === '/' ? '' : `${base.at(-1) === '/' ? '' : '/'}${sub[0] === '/' ? sub.slice(1) : sub}`}`;
}

// A prefix known only at run time, put before every route of an app: it is
// the same for all of them, so it is carried as one segment that equals only
// itself. It may stand for no segment, or for several.
export const prefix = (shown, id) => `/\x01${encodeURIComponent(shown)}#${id}`;
// The path as it is shown to a reader.
export const plain = (path) => (path?.includes('\x01') ? path.replace(/\/\x01([^#/]*)#\d+/g, (_, s) => decodeURIComponent(s)) || '/' : path);
export const prefixOf = (path) => path?.match(/^\/\x01[^/]*/)?.[0] ?? '';

// /a/:id{[0-9]+}/b as [{ lit }, { param, re }, { any }], or null for a
// segment whose meaning differs between Hono's routers (a**, v*/b). A last
// segment of v* is, in every one of them, all that starts with v.
export function segments(path) {
  const groups = [];
  const bare = path.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => { groups.push(m); return `\0${groups.length - 1}\0`; });
  const parts = bare.split('/');
  if (parts[0] === '') parts.shift();
  return parts.map((p, i) => {
    const s = p.replace(/\0(\d+)\0/g, (_, i) => groups[i]);
    if (s === '*') return { any: true };
    if (s.includes('\x01')) return { prefix: s };
    const m = s.match(/^:([^{}]+?)(?:\{(.+)\})?$/s);
    // Two ways to write the same class of characters.
    if (m) return { param: m[1], re: m[2]?.replaceAll('[0-9]', '\\d').replaceAll('[A-Za-z0-9_]', '\\w').replaceAll('[a-zA-Z0-9_]', '\\w') ?? null };
    if (i === parts.length - 1 && /^[^*{}:?]+\*$/.test(s)) return { odd: s, starts: s.slice(0, -1) };
    return s.includes('*') || s.includes('{') ? { odd: s } : { lit: s };
  });
}

// A path that ends in ? is a pattern with and without each optional
// parameter, as Hono's checkOptionalParameter makes them. In a path that ends
// otherwise the ? is part of the parameter's name.
export function expand(path) {
  if (!path.endsWith('?') || !path.includes(':')) return [path];
  const out = [];
  let base = '';
  for (const s of path.split('/')) {
    if (s === '') continue;
    if (!s.includes(':') || !s.endsWith('?')) { base += `/${s}`; continue; }
    out.push(base || '/');
    base += `/${s.slice(0, -1)}`;
    out.push(base);
  }
  return out.length ? [...new Set(out)] : [path];
}

// A parameter's pattern is run on a literal only when it cannot take
// exponential time.
const REST = /^\.[+*]$/;
// A pattern that can hold a slash takes more than one segment.
const HOLDS = new Map();
function holdsSlash(re) {
  if (/\\[SWD]|\.[*+]/.test(re)) return true;
  const classes = re.match(/\[(?:\\.|[^\]\\])*\]/g) ?? [];
  if (re.replace(/\[(?:\\.|[^\]\\])*\]/g, '').includes('/')) return true;
  try { return classes.some((c) => new RegExp(c).test('/')); } catch { return true; }
}
const wide = (s) => { if (!s?.re) return false; if (!HOLDS.has(s.re)) HOLDS.set(s.re, holdsSlash(s.re)); return HOLDS.get(s.re); };

function one(a, b) {
  let out = 'yes';
  for (let i = 0; i < a.length; i++) {
    const [p, r] = [a[i], b[i]];
    const last = i === a.length - 1;
    // use('/a/*/*') and /a/b, which a route at /a/b/* takes too: Hono 5 runs it, and Hono 4 does not.
    if (p.any && last && i > 0 && a[i - 1].any && (i === b.length || i === b.length - 1 && r.any && !b[i - 1].any)) return 'maybe';
    if (p.any && last) return out;
    if (p.prefix ? p.prefix !== r?.prefix : r?.prefix) return 'maybe';
    if (p.prefix) continue;
    if (!r) return a.slice(i).some((s) => s.prefix) ? 'maybe' : b.at(-1)?.odd ? 'maybe' : b.at(-1)?.any || wide(b.at(-1)) ? 'part' : 'no';
    if (p.starts) {
      const begins = r.lit ?? r.starts;
      if (begins !== undefined) return begins.startsWith(p.starts) ? out : r.starts && p.starts.startsWith(begins) ? 'part' : 'no';
      if (!r.odd) return 'part';
    }
    if (p.odd || r.odd) { if (p.odd && p.odd === r.odd) continue; const head = (p.odd ?? r.odd).split(/[*{]/)[0]; const lit = p.odd ? r.lit : p.lit; if (lit !== undefined && !lit.startsWith(head)) return 'no'; out = 'maybe'; if (last) return out; continue; }
    if (p.param !== undefined && p.re && last && REST.test(p.re)) { if (r.any && i === b.length - 1 || r.re && p.re === '.+' && r.re !== p.re && !/^[^*?|]*$/.test(r.re) && !(quick(r.re, 0) && !((q) => { try { return new RegExp(`^(?:${q})$`).test(''); } catch { return true; } })(r.re))) return 'part'; if (r.lit === '' && i === b.length - 1 && p.re === '.+') return 'no'; return out; }
    if (r.any && i === b.length - 1) return 'part';
    if ((wide(p) || wide(r)) && p.re !== r.re) { out = 'maybe'; if (last && !(wide(r) && i === b.length - 1 && p.any)) return out; continue; }
    if (p.any) { if (r.lit === '') return 'no'; continue; }
    if (p.param !== undefined) {
      if (r.lit === '') return 'no';
      if (!p.re) continue;
      if (r.lit !== undefined) {
        if (!(p.re.length < 120 && quick(p.re, r.lit?.length))) { out = 'maybe'; continue; }
        let hit;
        try { hit = new RegExp(`^(?:${p.re})$`).test(r.lit); } catch { out = 'maybe'; continue; }
        if (!hit) return 'no';
        continue;
      }
      if (r.re !== p.re) out = out === 'maybe' ? out : r.re ? 'maybe' : 'part';
      continue;
    }
    if (r.lit !== undefined) { if (r.lit !== p.lit) return 'no'; continue; }
    if (p.lit === '') return 'no';
    if (r.re && r.re.length < 120 && quick(r.re, p.lit?.length)) { try { if (!new RegExp(`^(?:${r.re})$`).test(p.lit)) return 'no'; } catch { out = 'maybe'; continue; } }
    out = out === 'maybe' ? out : 'part';
  }
  if (b.length > a.length) {
    if (wide(a.at(-1)) || a.at(-1)?.odd || b.slice(a.length).some((s) => s.prefix)) return 'maybe';
    return b.length === a.length + 1 && b.at(-1).any ? 'part' : 'no';
  }
  return out;
}

// What each parameter of a middleware's own path is in the path of the route
// it runs for: { param } of the route, { lit } or null when that is not told.
export function alias(a, b) {
  const out = new Map();
  const [p, r] = [segments(a), segments(b)];
  const sure = !a.endsWith('?') && !b.endsWith('?') && !p.some((s) => s.prefix || s.odd) && !r.some((s) => s.prefix || s.odd);
  for (const [i, s] of p.entries()) if (s.param !== undefined) {
    const at = r[i];
    const told = sure && !wide(s) && !r.slice(0, i + 1).some(wide);
    out.set(s.param, told && at?.param !== undefined ? { param: at.param } : told && at?.lit !== undefined ? { lit: at.lit } : null);
  }
  return out;
}

// Whether pattern a takes every request pattern b does: yes, no (none of
// them), part (some), or maybe (Hono's routers disagree, or it could not be
// told).
export function covers(a, b) {
  const as = expand(a).map(segments);
  const each = expand(b).map(segments).map((s) => {
    const all = as.map((p) => one(p, s));
    return ['yes', 'maybe', 'part', 'no'].find((k) => all.includes(k));
  });
  if (each.every((e) => e === each[0])) return each[0];
  return each.includes('maybe') ? 'maybe' : 'part';
}
