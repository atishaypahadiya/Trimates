// Paths as an app is given them: whole, or with a part known only at run
// time before them, which is carried as one value wherever it stands.

import { alts, idOf, isStr, settled, shape, UNDEF } from './values.js';
import { prefix } from './paths.js';

// The path given to a registration: its text, or null with a reason when
// it is only known at run time.
export function textOf(v) {
  if (isStr(v)) return { path: v.v };
  // `${PREFIX}/users`: what PREFIX is does not matter, only that it is one
  // value wherever it stands.
  const p = prefixed(v);
  if (p?.after) return { path: joined(p) };
  return { path: null, shown: shape(v) };
}

function joined(p) { return `${prefix(p.usual?.replace(/\/$/, '') || `/{${p.name}}`, p.id)}${p.after}`; }

// process.env.PREFIX ?? '/api', alone or before a text: what it is does not
// matter, only that it is one value wherever it stands. Null for others.
// API_PREFIX: z.string().default('/api'), in the schema the environment was
// read by: what it is where nobody sets it.
const PARSED = /^(?:parse|safeParse|parseAsync|safeParseAsync|createEnv)$/;
function declared(v) {
  let from = v.recv;
  while (from && !(from.call && PARSED.test(from.name ?? ''))) from = from.recv;
  if (!from) return null;
  const shape = from.name === 'createEnv' ? ['server', 'shared'].map((k) => settled(settled(from.args?.[0] ?? UNDEF).props?.get(k) ?? UNDEF)) : [settled(chainOf(from.recv).find((l) => l.name === 'object' && l.call)?.args?.[0] ?? UNDEF)];
  const field = shape.map((o) => o.k === 'obj' && o.props.get(v.name)).find(Boolean);
  const usual = field && settled(chainOf(settled(field)).find((l) => l.name === 'default' && l.call)?.args?.[0] ?? UNDEF);
  return usual && isStr(usual) && usual.v[0] === '/' ? usual.v : null;
}
const chainOf = (v) => { const out = []; for (let at = v; at; at = at.recv) out.push(at); return out; };
export function prefixed(v) {
  const all = v ? alts(v).map((a) => a.v) : [];
  const free = all.filter((a) => !isStr(a));
  if (free.length !== 1) return null;
  const [d] = free;
  const parts = d.k === 'tpl' ? d.parts.filter((p) => p !== '') : [];
  const after = parts.length === 2 && typeof parts[0] !== 'string' && typeof parts[1] === 'string' && parts[1][0] === '/' ? parts[1] : d.k === 'x' && (!d.ext || declared(d)) ? '' : null;
  if (after === null || all.some((a) => isStr(a) && !a.v.endsWith(after))) return null;
  let named = d;
  while (/^(?:replace(?:All)?|trim\w*|toLowerCase|toString)$/.test(named.name ?? '') && alts(settled(named.recv ?? UNDEF)).some((a) => a.v.k === 'x')) named = alts(settled(named.recv)).find((a) => a.v.k === 'x').v;
  const head = after ? prefixed(parts[0]) : { id: idOf(d), name: /^\w+$/.test(named.name ?? '') ? named.name : 'base path', after: '' };
  if (!head || head.after) return null;
  const usual = all.find(isStr)?.v.slice(0, -after.length || undefined) ?? head.usual ?? (named.k === 'x' ? declared(named) ?? undefined : undefined);
  return { id: head.id, name: head.name, usual, after };
}

// The same for what is put before every route of an app, where a value
// known only at run time stops nothing.
export function baseOf(v) {
  const at = textOf(v);
  if (at.path !== null || !v || v.k === 'c') return at;
  const p = prefixed(v);
  if (p) return { path: joined(p) };
  const usual = alts(v).map((a) => a.v).find(isStr);
  const name = v.k === 'x' && /^\w+$/.test(v.name ?? '') ? v.name : 'base path';
  return { path: prefix(usual ? usual.v.replace(/\/$/, '') : at.shown?.replace(/\$\{\}/g, `{${name}}`).replace(/^(?!\/)/, '/') ?? `/{${name}}`, idOf(v)) };
}

// Whether two registrations stand on the same way of the same choice.
export const sameWay = (c, d) => c.i === d.i && c.test === d.test || !!c.sig && c.sig === d.sig && c.way === d.way || !c.sig && !d.sig && c.text === d.text && c.file === d.file && c.i === d.i && c.way === d.way;
