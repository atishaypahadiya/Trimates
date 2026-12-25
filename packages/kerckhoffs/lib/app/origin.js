// Which tests of a request's Origin name a site, and which a look-alike
// passes: one answer for cors() in Hono and in Fastify, for headers written by
// hand, and for a guard against other sites.
import { isStr, reaches, within } from './values.js';
import { section } from '../psl.js';

const asking = reaches((v) => v.k === 'x' && v.src?.in === 'header' && /^(?:origin|referer)$/.test(v.src.path[0] ?? ''));
// Names anyone can take: https://anything.vercel.app.
export const openHost = (h) => !!section(h.replace(/^\.+/, '').replace(/^https?:\/\//, ''));
const openTail = (re) => { const m = re.match(/[*+})?\]]((?:\\\.|[\w-])+)\$$/); return !!m && openHost(m[1].replace(/\\/g, '')); };
// A pattern the whole of an address must match: one that is open at either
// end, or lets any character stand for a dot, passes an address made for it.
export const whole = (re) => !openTail(re) && /^\^/.test(re) && /\$$/.test(re) && !/(?<!\\)\.(?![*+]?\)?\$)/.test(re.replace(/\[(?:\\.|[^\]\\])*\]/g, '')) && !/(?<!\\)\.[*+]/.test(re.replace(/\[(?:\\.|[^\]\\])*\]/g, ''));

const first = (v) => (isStr(v) ? v.v : v?.k === 'tpl' && typeof v.parts[0] === 'string' ? v.parts[0] : '');
const last = (v) => (isStr(v) ? v.v : v?.k === 'tpl' && typeof v.parts.at(-1) === 'string' ? v.parts.at(-1) : '');
// origin.endsWith('acme.com') takes evilacme.com, origin.startsWith('https://acme.com')
// takes acme.com.evil.com, whether the name is written there or in a setting.
export function loosely(v) {
  if (v?.k !== 'x' || !v.call) return false;
  const [a] = v.args ?? [];
  if (v.name === 'test' && a && asking(a)) return !!v.re && (!!v.re.of || !whole(v.re.v));
  if (!v.recv || !asking(v.recv)) return false;
  if (v.name === 'match' || v.name === 'search') return a?.k === 're' && (!!a.of || !whole(a.v));
  if (v.name === 'endsWith') return !/^(?:\.|https?:\/\/)/.test(first(a)) || first(a)[0] === '.' && isStr(a) && openHost(a.v);
  if (v.name === 'startsWith') return !/[/:]$/.test(last(a).replace(/^https?:\/\//, ''));
  return v.name === 'includes' || v.name === 'indexOf';
}
// Whether a fact holds the Origin against anything, for good.
export function namesSite(f) {
  // Without the header there is no site to answer to: only the ways that have one count.
  if (f.ways) { const each = f.ways.filter((w) => !w.empty); return each.length > 0 && each.every((w) => namesSite(w.fact ?? w)); }
  if (f.eq) return f.t && f.eq.some((v) => asking(v)) && !f.eq.some((v) => v.k === 'c' && (!v.v || v.v === 'null')) && !f.eq.some(loosely);
  const { v } = f;
  if (!v || !f.t || loosely(v)) return false;
  if (v.holding) return [...v.holding].some(namesSite);
  if (v.recv?.holding && /^\d+$/.test(v.name ?? '')) return [...v.recv.holding].some(namesSite);
  // The header itself, there or not, says nothing of who it names.
  return v.k === 'x' && !!v.call && !(v.pure && v.conv) && asking(v);
}
// A list of who may ask, with a pattern in it that a look-alike passes.
export const openList = (v) => !!v && [...within(v)].some((w) => w.k === 're' && (!!w.of || !whole(w.v)));
