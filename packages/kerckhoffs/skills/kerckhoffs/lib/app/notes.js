// One note for each package and framework, naming the checks and the routes
// they could not judge, where each check would otherwise write its own.

import { finding, fingerprint } from '../../core/finding.js';
import { checked } from '../extension.js';

export const CHECK = 'routes-not-judged';
const LISTED = 200;
// A reason that is the app's and not one route's is said once, with its routes.
export const byDefault = (app) => `the Fastify app at ${app.file}:${app.line} has no error handler that was seen, so Fastify sends the message of whatever a library throws there`;
const OF_APP = /^the Fastify app at \S+ has no error handler /;

export function gather(findings) {
  const notes = findings.filter((f) => f.kerckhoffs?.notJudged?.what === 'routes');
  const by = new Map();
  for (const f of notes) {
    const { framework } = f.kerckhoffs.notJudged;
    // <check>|not-judged|<project>|<framework>, and not-read the same.
    const project = f.fingerprint.split('|')[2];
    const key = `${project}\0${framework}`;
    if (!by.has(key)) by.set(key, { project, framework, whole: [], routes: new Map(), first: f });
    const at = by.get(key);
    const { routes } = f.kerckhoffs.notJudged;
    if (!routes) { at.whole.push(f.check); at.first = f; continue; }
    for (const r of routes) {
      const k = `${r.method} ${r.path} ${r.file}:${r.line} ${r.why}`;
      if (!at.routes.has(k)) at.routes.set(k, { ...r, checks: [] });
      const { checks } = at.routes.get(k);
      if (!checks.includes(f.check)) checks.push(f.check);
    }
  }
  if (!by.size) return findings;
  const out = findings.filter((f) => !notes.includes(f));
  for (const { project, framework, whole, routes, first } of by.values()) {
    const where = project === '.' ? 'this project' : project;
    const list = [...routes.values()];
    const checks = [...new Set([...whole, ...list.flatMap((r) => r.checks)])].sort();
    const places = new Set(list.map((r) => `${r.method} ${r.path} ${r.file}:${r.line}`)).size;
    const at = (r) => `${[r.method, r.path].filter(Boolean).join(' ') || 'a route'} (${r.file}:${r.line})`;
    const say = (r) => `${at(r)}: ${r.why} [${r.checks.join(', ')}]`;
    const told = new Map();
    for (const r of list) { const k = OF_APP.test(r.why) ? `${r.why} ${r.checks.join()}` : r; told.set(k, [...told.get(k) ?? [], r]); }
    const lines = [...told.values()].sort((a, b) => OF_APP.test(b[0].why) - OF_APP.test(a[0].why));
    const line = (rs) => (rs.length === 1 ? say(rs[0]) : `${rs[0].why}: ${rs.slice(0, 5).map(at).join(', ')}${rs.length > 5 ? ` and ${rs.length - 5} more` : ''} [${rs[0].checks.join(', ')}]`);
    const all = whole.length ? `No ${framework} route in ${where} was judged by ${whole.join(', ')}: ${first.where.locations[0].file}:${first.where.locations[0].line} says the project uses ${framework}, and none that was read serves it.` : '';
    const parts = list.length ? `${places === 1 ? `One ${framework} route` : `${places} ${framework} routes`} in ${where} could not be judged by every check: ${lines.slice(0, 5).map(line).join('; ')}${lines.length > 5 ? `; and ${lines.slice(5).flat().length} more, listed in notJudged` : ''}.` : '';
    const locations = list.length ? list.slice(0, 50).map((r) => ({ file: r.file, line: r.line })) : first.where.locations;
    const { strength, cwe, top10 } = first.kerckhoffs;
    out.push(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'info',
      fingerprint: fingerprint(CHECK, project, framework.toLowerCase()),
      message: `${[all, parts].filter(Boolean).join(' ')} Nothing here says they are safe: check them by hand.`,
      floor: 'security', detection: ['static'], rules: first.rules, where: { locations },
      extension: checked({ strength, cwe, top10, notJudged: { what: 'routes', framework, project, checks, ...(list.length ? { routes: list.slice(0, LISTED) } : {}), ...(list.length > LISTED ? { unlisted: list.length - LISTED } : {}) } }, locations[0].file),
    }));
  }
  return out;
}
