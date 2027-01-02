// One note for each package and framework, naming the checks and the routes
// they could not judge, where each check would otherwise write its own.

import { finding, fingerprint } from '../../core/finding.js';
import { checked } from '../extension.js';
import { standing, weights } from './judge.js';

export const CHECK = 'routes-not-judged';
const LISTED = 200;
// Two checks ask whether a route is meant to be open: one says so for both.
const OPEN = ['unauthenticated-write', 'deny-by-default'];
const sameDoubt = (check, why) => OPEN.includes(check) && /^(?:its path says |anyone (?:may|can) )/.test(why);
export const byDefault = (app) => `the Fastify app at ${app.file}:${app.line} has no error handler that was seen, so the message of an error that a route does not catch is sent to whoever asked`;
// The reason without its places and names, so that routes held up by one thing
// are one line: [cause, the package it is about].
function causeOf(why) {
  const of = why.match(/^what \S+\(\) of (\S+) does with what it is sent/)?.[1];
  if (of) return ['what a package does with what it is sent is not known here', of];
  const hands = why.match(/: (\S+) hands out the object it is called on$|\((\S+) hands out the object it is called on\)/);
  if (hands) return ['what an object that a container hands out does was not followed', hands[1] ?? hands[2]];
  const gave = why.match(/^what \S+\(\) of (\S+) gives back was not followed/)?.[1];
  if (gave) return ['what a package gives back was not followed', gave];
  return [why.replace(/^the Fastify app at \S+ has/, 'the app has').replace(/ \([^()\s]+:\d+\)/g, '').replace(/,? (?:at|from) [^\s,]+:\d+(?=[\s,)]|$)/g, '').replace(/ from line \d+/g, '')
    .replace(/^\S+\(\) adds it to an app it is given, and nothing in the project was found to call \S+\(\)$/, 'a function adds it to an app it is given, and nothing was found to call that function')
    .replace(/with what \S+:\d+ sends it/, 'with what it is sent')
    .replace(/^what \S+\(\) does could/, 'what a call does could').replace(/in [\d,]+ ways/, 'in over a thousand ways')];
}

export function gather(findings) {
  const notes = findings.filter((f) => f.kerckhoffs?.notJudged?.what === 'routes');
  const spoken = new Set(findings.filter((f) => OPEN.includes(f.check) && !f.kerckhoffs?.notJudged).flatMap((f) => (f.where.endpoints ?? []).flatMap((e) => (f.where.locations ?? []).map((l) => `${e.method} ${e.route} ${l.file}:${l.line}`))));
  const by = new Map();
  for (const f of [...notes].sort((a, b) => OPEN.includes(a.check) - OPEN.includes(b.check) || OPEN.indexOf(a.check) - OPEN.indexOf(b.check))) {
    const { framework } = f.kerckhoffs.notJudged;
    // <check>|not-judged|<project>|<framework>, and not-read the same.
    const project = f.fingerprint.split('|')[2];
    const key = `${project}\0${framework}`;
    if (!by.has(key)) by.set(key, { project, framework, whole: [], routes: new Map(), gaps: new Map(), first: f });
    const at = by.get(key);
    const { routes } = f.kerckhoffs.notJudged;
    if (!routes) { at.whole.push(f.check); at.first = f; continue; }
    for (const g of f.kerckhoffs.notJudged.gaps ?? []) at.gaps.set(`${g.file}:${g.line} ${g.why}`, g);
    for (const r of routes) {
      if (sameDoubt(f.check, r.why)) {
        if (spoken.has(`${r.method} ${r.path} ${r.file}:${r.line}`)) continue;
        const other = [...at.routes.values()].find((q) => q.method === r.method && q.path === r.path && q.file === r.file && q.line === r.line && q.checks.some((c) => sameDoubt(c, q.why)));
        if (other) { if (!other.checks.includes(f.check)) other.checks.push(f.check); continue; }
      }
      const k = `${r.method} ${r.path} ${r.file}:${r.line} ${r.why}`;
      if (!at.routes.has(k)) { const kept = { ...r, checks: [] }; weights.set(kept, weights.get(r) ?? 0); standing.set(kept, standing.get(r)); at.routes.set(k, kept); }
      const { checks } = at.routes.get(k);
      if (!checks.includes(f.check)) checks.push(f.check);
    }
  }
  if (!by.size) return findings;
  const out = findings.filter((f) => !notes.includes(f));
  for (const { project, framework, whole, routes, gaps, first } of by.values()) {
    if (!whole.length && !routes.size && !gaps.size) continue;
    const where = project === '.' ? 'this project' : project;
    const list = [...routes.values()];
    const checks = [...new Set([...whole, ...list.flatMap((r) => r.checks)])].sort();
    // Code that no route was found for may add some, or none, so it is not said to.
    const files = new Set(list.filter((r) => !r.method && !r.path).map((r) => `${r.file}:${r.line}`)).size;
    const places = new Set(list.map((r) => `${r.method} ${r.path} ${r.file}:${r.line}`)).size;
    const at = (r) => `${[r.method, r.path].filter(Boolean).join(' ') || 'code outside any known route'} (${r.file}:${r.line}${standing.get(r) ? `, where ${standing.get(r)}` : ''})`;
    const causes = new Map();
    for (const r of list) {
      const [cause, by = null] = causeOf(r.why);
      if (!causes.has(cause)) causes.set(cause, { cause, by: new Set(), routes: new Set(), all: [] });
      const c = causes.get(cause);
      if (!c.routes.has(at(r))) { c.routes.add(at(r)); c.all.push(r); }
      if (by) c.by.add(by);
    }
    // What changes something the request names is worth a look before the rest.
    for (const c of causes.values()) c.look = c.all.map((r, i) => [r, i]).sort(([a, i], [b, j]) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0) || i - j).slice(0, 3).map(([r]) => r);
    const lines = [...causes.values()].sort((a, b) => b.routes.size - a.routes.size);
    const few = (names) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
    const line = (c) => (c.routes.size === 1 && places === 1 ? `${at(c.all[0])}: ${c.all[0].why}` : `${c.routes.size} ${c.all.some((r) => r.method || r.path) ? 'route' : 'place'}${c.routes.size === 1 ? '' : 's'}: ${c.by.size ? c.cause.replace('a package', few([...c.by])) : c.cause}, at ${[...c.routes].join(', ')}`);
    // Of many, a person is told how many and where to begin; the list is in the report, for whoever goes through them.
    const begin = [];
    for (const r of list.map((r, i) => [r, i]).sort(([a, i], [b, j]) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0) || Boolean(b.method || b.path) - Boolean(a.method || a.path) || i - j).map(([r]) => r)) if (begin.length < 3 && !begin.some((b) => at(b) === at(r))) begin.push(r);
    const told = places > 3 && lines.length === 1 ? `: ${lines[0].by.size ? lines[0].cause.replace('a package', few([...lines[0].by])) : lines[0].cause}. Look first at ${begin.map(at).join(', ')}` : places > 3 ? `, for ${lines.length} reasons. Look first at ${begin.map((r) => `${at(r)}: ${r.why}`).join('; ')}` : `: ${lines.map(line).join('; ')}`;
    const by = first.where.locations[0];
    // The two that are read and the rest are not the same silence.
    const all = !whole.length ? '' : ['Hono', 'Fastify'].includes(framework) ? `No ${framework} route was found in ${where}, so none was judged by ${whole.join(', ')}. ${by.file}:${by.line} depends on ${framework}: if that code serves requests, its routes stand somewhere this scan did not find them.`
      : `No ${framework} route in ${where} was judged by ${whole.join(', ')}: those checks do not read ${framework}, which ${by.file}:${by.line} says the project uses.`;
    const unread = [...gaps.values()];
    const missed = unread.length ? `Of how the app is set up: ${unread[0].why} (${unread[0].file}:${unread[0].line})${unread.length > 1 ? `, and ${unread.length - 1} more like it` : ''}.` : '';
    const parts = list.length ? `${[places > files && (places - files === 1 ? `${files ? 'one' : 'One'} ${framework} route` : `${places - files} ${framework} routes`), files && `${files === 1 ? `${places > files ? 'one' : 'One'} place` : `${files} places`} outside any known ${framework} route`].filter(Boolean).join(' and ')} in ${where} could not be judged by every check${told}${places > 1 ? '. Every route, its reason and the checks are in notJudged' : ` [${checks.join(', ')}]`}.` : '';
    const locations = list.length ? list.slice(0, 50).map((r) => ({ file: r.file, line: r.line })) : first.where.locations;
    const { strength, cwe, top10 } = first.kerckhoffs;
    out.push(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'info',
      fingerprint: fingerprint(CHECK, project, framework.toLowerCase()),
      message: `${[all, parts, missed].filter(Boolean).join(' ')} Nothing here says they are safe: check them by hand.`,
      floor: 'security', detection: ['static'], rules: first.rules, where: { locations },
      extension: checked({ strength, cwe, top10, notJudged: { what: 'routes', framework, project, checks, ...(list.length ? { routes: list.slice(0, LISTED) } : {}), ...(list.length > LISTED ? { unlisted: list.length - LISTED } : {}), ...(list.length ? { causes: lines.slice(0, 50).map((c) => ({ why: (c.by.size ? c.cause.replace('a package', few([...c.by])) : c.cause).slice(0, 300), routes: c.routes.size, first: c.look.map(({ method, path, file, line }) => ({ ...(method ? { method } : {}), ...(path ? { path } : {}), file, line })) })) } : {}) } }, locations[0].file),
    }));
  }
  return out;
}
