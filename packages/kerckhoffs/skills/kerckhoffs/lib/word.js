// What the owner says that the code cannot, in kerckhoffs.config.json:
//
//   { "publicRoutes": [{ "route": "GET /profiles/:name", "why": "..." }],
//     "adminChecks": [{ "file": "src/guard.ts", "name": "adminAuth" }] }
//
// A route that is public on purpose is not reported for being open, and
// whoever a named middleware lets on is taken to be an administrator. Both are
// the owner's word and never proof: each entry is a finding of its own, which
// says what it kept Kerckhoffs from reporting or what was judged on it.

import { finding, fingerprint } from '../core/finding.js';
import { checked } from './extension.js';
import { currentScan, CONFIG } from './scope.js';

export const CHECK = 'owner-word';
// The checks that ask who may call a route. A public one may still be flooded,
// fed a bad price or made to fetch an address.
const WHO = new Set(['unauthenticated-write', 'unauthenticated-read', 'deny-by-default', 'object-ownership', 'client-only-auth']);
const word = () => currentScan()?.word ?? { publicRoutes: [], adminChecks: [] };

const same = (entry, method, path) => {
  const [m, p] = entry.route.split(' ');
  // A route that takes every method is public only where the entry says ALL.
  return (m === 'ALL' || m === method) && (p === path || p.endsWith('/*') && path.startsWith(p.slice(0, -1)));
};
// For a check that leaves the route out itself: who asked is kept. A route
// that answers at several addresses is public where each of them is said to be.
export function saidPublic(method, path, check, places = null) {
  const at = (places ?? [{ path }]).map((p) => ({ path: p.path, e: word().publicRoutes.find((q) => same(q, method, p.path)) }));
  if (!at.every((p) => p.e)) return false;
  const { asked } = currentScan();
  for (const { path: said, e } of at) {
    if (!asked.has(e)) asked.set(e, new Map());
    asked.get(e).set(`${check} on ${method} ${said}`, check);
  }
  return true;
}

// Names, on each finding, every address its route answers at. A check writes
// one, and a route mounted twice is as open at the other.
export function atEach(findings, routes) {
  const many = routes.filter((r) => r.also);
  if (!many.length) return;
  for (const f of findings) {
    const had = f.where.endpoints;
    if (!had?.length) continue;
    const more = had.flatMap((e) => many.filter((r) => r.also[0] === e.route && (r.method === e.method || r.method === 'ALL') && f.where.locations?.some((l) => l.file === r.file && l.line === r.line)).flatMap((r) => r.also.slice(1).map((route) => ({ method: e.method, route }))));
    const fresh = more.filter((e, i) => ![...had, ...more.slice(0, i)].some((h) => h.method === e.method && h.route === e.route));
    if (fresh.length) f.where = { ...f.where, endpoints: [...had, ...fresh] };
  }
}

// A middleware is the one named, or is made inside it: adminAuth, or what
// adminAuth({ ... }) returns.
export function saidAdmin(fn, declared) {
  const { adminChecks } = word();
  if (!adminChecks.length || !fn?.node) return null;
  return adminChecks.find((e) => {
    if (e.file !== fn.file) return false;
    const [from, to] = declared(e.file, e.name) ?? [];
    return from <= fn.node.start && fn.node.end <= to;
  }) ?? null;
}

const EXTENSION = { strength: 'MUST', cwe: ['CWE-862'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025'] };
const because = (e) => (e.why ? ` ("${e.why}")` : '');
const some = (list, n = 8) => `${list.slice(0, n).join(', ')}${list.length > n ? `, and ${list.length - n} more` : ''}`;

// routes: every route the scan knows, as { method, path, file, line, admins }.
// Takes what an entry answers out of findings and adds a finding per entry.
export function heed(findings, routes, notes) {
  // One route may answer at several addresses, each said by an entry of its own.
  const said = (method, path) => word().publicRoutes.some((q) => same(q, method, path));
  for (const e of word().publicRoutes) {
    const on = routes.filter((r) => same(e, r.method, r.path));
    if (!on.length) { notes.push(`${CONFIG}: publicRoutes entry ${e.route} matches no route`); continue; }
    const held = new Map(currentScan().asked.get(e));
    // A finding names one method of a route registered for all of them.
    const whole = (p) => {
      const named = routes.filter((r) => r.path === p.route && (r.method === 'ALL' || r.method === p.method));
      return named.length > 0 && named.every((r) => said(r.method, r.path));
    };
    for (let i = findings.length - 1; i >= 0; i--) {
      const f = findings[i];
      const at = f.where.endpoints ?? [];
      if (WHO.has(f.check) && !f.kerckhoffs?.notJudged && at.some((p) => same(e, p.method, p.route)) && at.every(whole)) { held.set(`${f.check} on ${at.map((p) => `${p.method} ${p.route}`).join(', ')}`, f.check); findings.splice(i, 1); }
    }
    const locations = on.filter((r) => r.file).slice(0, 50).map((r) => ({ file: r.file, line: r.line }));
    findings.push(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'info',
      fingerprint: fingerprint(CHECK, 'public', e.route),
      message: `${CONFIG} says ${e.route} is public on purpose${because(e)}. That is the owner's word, and nothing here proves it.${held.size ? ` On it, ${held.size === 1 ? 'this is' : 'these are'} not reported: ${some([...held.keys()])}.` : ' No check would have reported it.'}`,
      floor: 'security', detection: ['config'], rules: ['AUZ-02'],
      where: { endpoints: on.slice(0, 50).map((r) => ({ method: r.method, route: r.path })), locations: locations.length ? locations : [{ file: CONFIG, line: 1 }] },
      extension: checked({ ...EXTENSION, word: { says: 'public', route: e.route, ...(e.why ? { why: e.why } : {}), checks: [...new Set(held.values())] } }, CONFIG),
    }));
  }
  for (const e of word().adminChecks) {
    const on = routes.filter((r) => r.admins?.has(e));
    if (!on.length) { notes.push(`${CONFIG}: adminChecks entry ${e.name} in ${e.file} runs before no Hono or Fastify route that was read`); continue; }
    findings.push(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'info',
      fingerprint: fingerprint(CHECK, 'admin', e.file, e.name),
      message: `${CONFIG} says ${e.name} (${e.file}) is the check for an administrator${because(e)}. That is the owner's word, and nothing here proves it. ${on.length === 1 ? 'This route is' : `These ${on.length} routes are`} judged as open to administrators alone: ${some(on.map((r) => `${r.method} ${r.path}`))}.`,
      floor: 'security', detection: ['config'], rules: ['AUZ-02'],
      where: { endpoints: on.slice(0, 50).map((r) => ({ method: r.method, route: r.path })), locations: [{ file: e.file, line: 1 }] },
      extension: checked({ ...EXTENSION, word: { says: 'admin', file: e.file, name: e.name, ...(e.why ? { why: e.why } : {}) } }, CONFIG),
    }));
  }
}
