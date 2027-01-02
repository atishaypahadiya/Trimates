// route-callers (AUZ-02): an answer for every route and server action that
// changes something, spends money or reads what is stored: the code checks
// who is calling and here is where, it asks nobody, or it could not be told.
//
// One note for a project, to check by hand, and never a problem: most routes
// that ask nobody are meant for everyone, as a sign-in is. It is there so that
// nothing is passed over without a word. Those with a check are in the run's
// own part of the report, each with its place.
//
// Not covered: whether the caller owns what they ask for (object-ownership),
// and Hono and Fastify, whose routes are judged one by one.

import { jsFiles, readJs } from '../lib/routes.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { Flow } from '../lib/flow.js';
import { ownRoutes } from '../lib/rows.js';
import { follower } from '../lib/follow.js';
import { notBuilt } from '../lib/guards.js';
import { callersOf } from '../lib/callers.js';
import { projectOf } from '../lib/refs.js';
import { TESTY } from './secret-in-url.js';
import { means } from '../lib/said.js';

export const CHECK = 'route-callers';
const FOR_EVERYONE = /sign-?_?(?:in|up|out)|log-?_?(?:in|out)|register|refresh|oauth|callback|web-?hook|health|forgot|reset|verify|contact|newsletter|subscribe|public|csrf/i;
const FILES = 12;
const nameOf = (r) => (r.kind === 'action' ? r.path.replace(/^server action (\S+).*$/, '$1()') : `${r.method} ${r.path}`);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function listed(rows) {
  const files = [...Map.groupBy(rows, (r) => r.file)];
  const lines = files.slice(0, FILES).map(([file, own]) => `${file}: ${own.map((r) => `${r.name} (line ${r.line}${r.turns ? `; ${r.turns}` : ''})`).join(', ')}`);
  if (files.length > FILES) lines.push(`and ${count(files.slice(FILES).flatMap(([, own]) => own).length, 'route', 'routes')} in ${count(files.length - FILES, 'more file', 'more files')}, all in this note's locations`);
  return lines.map((l) => `\n  ${l}`).join('');
}

export function run(root) {
  const notes = [];
  const gaps = [];
  const seen = [];
  const projects = new Map();
  const files = jsFiles(root);
  const flow = new Flow(root, files);
  const follow = follower(root);
  for (const file of files) if (!TESTY.test(file)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = ownRoutes(root, file, text, tokens);
    if (!routes.length) return;
    const ctx = follow.own(file, text, tokens);
    for (const r of routes) {
      if (notBuilt(follow, ctx, r)) continue;
      const got = callersOf({ follow, flow, ctx, tokens, uses }, r);
      if (!got) continue;
      const row = { file, line: r.line, name: nameOf(r), method: r.method, path: r.path };
      if (got.says === 'checked') { seen.push({ route: row.name, file, line: r.line, check: `${got.seen.file}:${got.seen.line}` }); continue; }
      const p = projectOf(root, file) ?? '.';
      if (!projects.has(p)) projects.set(p, []);
      projects.get(p).push({ ...row, says: got.says, turns: got.turns });
    }
  });
  const findings = [...projects].map(([project, rows]) => {
    const sounds = rows.filter((r) => r.says === 'open' && FOR_EVERYONE.test(r.name) && !/\binternal\b/i.test(r.path));
    const open = rows.filter((r) => r.says === 'open' && !sounds.includes(r));
    const unsure = rows.filter((r) => r.says === 'unsure');
    const said = [
      open.length && `No check of who is calling was found on ${count(open.length, 'route', 'routes')}:${listed(open)}`,
      unsure.length && `${means('untold', `For ${count(unsure.length, 'route', 'routes')} it could not be told whether a stranger is turned away:`)}${listed(unsure)}`,
      sounds.length && `No check of who is calling was found on ${count(sounds.length, 'route', 'routes')} whose ${sounds.length === 1 ? 'name sounds' : 'names sound'} as if meant for everyone:${listed(sounds)}`,
    ].filter(Boolean).join('\n') + '\n';
    const locations = [...open, ...unsure, ...sounds].map(({ file, line }) => ({ file, line }));
    return byHand(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'warning', fingerprint: fingerprint(CHECK, project), message: said,
      floor: 'security', detection: ['static'], rules: ['AUZ-02'],
      where: { endpoints: [...open, ...unsure, ...sounds].map(({ method, path }) => ({ method, route: path })), locations },
      extension: checked({
        strength: 'SHOULD', cwe: ['CWE-862'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025'],
        fix: { kind: 'guided', locations, note: 'Go through the list once. For each route that is not meant for everyone, refuse whoever is not signed in before it does anything.' },
      }, locations[0].file),
    }), 'whether each is meant for everyone is yours to say');
  });
  return { findings, run: { routes: { checked: seen.length, ...Object.fromEntries(['open', 'unsure'].map((s) => [s, [...projects.values()].flat().filter((r) => r.says === s).length])) }, seen, notes }, incomplete: gaps };
}
