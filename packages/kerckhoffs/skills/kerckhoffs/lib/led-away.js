// The redirects whose address the code takes from the request: what the probe of a copy (checks/live.js) asks, and how
// its answer is read.

import { posix } from 'node:path';
import { walk } from './env.js';
import { Flow, bare, children } from './flow.js';
import { isAside } from './aside.js';
import { perFile } from './isolate.js';
import { OUTPUT_DIRS } from './refs.js';
import { tokenize } from './js.js';
import { routesIn } from './routes.js';

const CODE = /\.[cm]?[jt]sx?$/;
const TAKES = /^(?:get|all|post|put|patch|delete)$/i;
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const called = (n) => { const c = bare(n.callee); return isMember(c) ? c.computed ? null : c.property.name : c?.name ?? null; };
const holds = (a, b) => a.start <= b.start && b.end <= a.end;
// Only the piece that can name the host: what stands behind a written one leads nowhere else.
const LED = { parts: (list) => { const out = []; let text = ''; for (const x of list) { if (typeof x !== 'string') { out.push(x); text += 'x'; continue; } text += x; if (/^(?:[a-z]+:)?\/\/[^/?#]+[/?#]|^[/?#]|^x[/?#]/i.test(text)) break; } return out; } };

// [{ file, line, lines, fields, routes: [{ file, line }], written }]: routes are those whose own call holds the redirect
// or names the function that does, and written are addresses that stand nearest to it in the same file.
export function redirectsIn(root, gaps = []) {
  const files = walk(root, (n) => CODE.test(n)).filter((f) => !isAside(f) && !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
  const flow = new Flow(root, files);
  const every = (n, take) => { take(n); for (const c of children(n)) every(c, take); };
  const sites = [];
  const defs = [];
  for (const file of files) perFile(gaps, file, () => {
    if (!/\bredirect\s*\(/i.test(flow.text(file) ?? '')) return;
    const f = flow.open(file);
    if (f) every(f.program, (n) => {
      if (!isCall(n) || called(n) !== 'redirect') return;
      const starts = n.arguments.filter((a) => !/^(?:ObjectExpression|NumericLiteral)$/.test(bare(a).type)).flatMap((a) => flow.starts(a, f, LED));
      const fields = [...new Set(starts.filter((s) => s.k === 'request' && s.field).map((s) => s.field))].slice(0, 6);
      if (!fields.length) return;
      const written = [];
      every(f.program, (q) => { if (q.type === 'StringLiteral' && /^(?:\/(?![/\\])|https?:\/\/)[^\s:*]*$/.test(q.value.replace(/^https?:\/\/[^/]*/, (h) => h.replace(':', ''))) && q.value.length < 200 && q.value !== '/') written.push({ value: q.value, far: Math.abs(q.loc.start.line - n.loc.start.line) }); });
      sites.push({ file, node: n, line: n.loc.start.line, lines: [...new Set([n.loc.start.line, bare(n.callee).property?.loc?.start.line ?? n.loc.start.line, n.loc.end.line])], fields, routes: [], written: [...new Set(written.sort((a, b) => a.far - b.far).map((w) => w.value))].slice(0, 6) });
    });
  });
  if (!sites.length) return [];
  // A handler may be named where the route is written, and stand in another file.
  for (const file of files) perFile(gaps, file, () => {
    const text = flow.text(file) ?? '';
    if (!/\.(?:get|all|post|put|patch|delete)\s*\(/i.test(text)) return;
    const rows = routesIn(file, text, tokenize(text, { jsx: /x$/.test(posix.extname(file)) })).routes.filter((r) => r.kind !== 'nest');
    const f = rows.length ? flow.open(file) : null;
    if (f) every(f.program, (n) => {
      if (!isCall(n) || !TAKES.test(called(n) ?? '')) return;
      const at = rows.filter((r) => r.line === n.loc.start.line || r.line === bare(n.callee).property?.loc?.start.line);
      if (at.length) defs.push({ file, f, n, at });
    });
  });
  for (const s of sites) for (const { file, f, n, at } of defs) {
    const inside = file === s.file && n.arguments.some((a) => holds(a, s.node));
    const named = !inside && n.arguments.some((a) => { const b = bare(a); if (b.type !== 'Identifier' && !isMember(b)) return false; const d = flow.def(b, f); return d?.node && d.f?.file === s.file && holds(d.node, s.node); });
    if (inside || named) for (const r of at) if (!s.routes.some((q) => q.file === file && q.line === r.line)) s.routes.push({ file, line: r.line });
  }
  return sites.map(({ node, ...s }) => s);
}

// Can never be anybody's: .invalid is kept free for this (RFC 2606). No answer that names it is followed.
export const AWAY = 'kerckhoffs-probe.invalid';
export const OWN = 'kerckhoffs-probe-own';

// Where a browser goes for a Location, or null. It reads a backslash as a slash, leaves out a tab, and takes what stands
// before an @ for a user's name, and so does URL.
export function landsAt(location, base) {
  try { return new URL(String(location), base); } catch { return null; }
}
export const leadsAway = (location, base) => {
  const u = landsAt(location, base);
  return !!u && /^https?:$/.test(u.protocol) && (u.hostname === AWAY || u.hostname.endsWith(`.${AWAY}`));
};

// The ways to write one foreign address that a filter may let through: the last ones carry the app's own name.
export const foreign = ({ protocol, host, hostHeader, origin }) => [
  { value: `https://${AWAY}/`, lets: 'a whole address' },
  { value: `//${AWAY}/`, lets: 'an address that begins with //' },
  { value: `/\\${AWAY}/`, lets: 'an address that begins with /\\, which a browser reads as //' },
  { value: `/\t/${AWAY}/`, lets: 'an address with a tab between its first two slashes, which a browser leaves out' },
  { value: `${origin}@${AWAY}/`, lets: 'an address that begins with the app\'s own one and an @' },
  { value: `${protocol}//${host.replace(/^.*:.*$/, 'localhost')}.${AWAY}/`, lets: 'a host that begins with the app\'s own name' },
  { value: `https://${AWAY}/${hostHeader}/`, lets: 'an address that has the app\'s own name further on' },
];
