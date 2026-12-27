// route-callers (AUZ-02): an answer for every route and server action that
// changes something, spends money or reads what is stored: the code checks
// who is calling and here is where, it asks nobody, or it could not be told.
//
// One note for a project, to check by hand, and never a problem: most routes
// that ask nobody are meant for everyone, as a sign-in is. It is there so that
// nothing is passed over without a word. Those with a check are in the run's
// own part of the report, each with its place.
//
// Of a route that does ask, and that picks a row by an id it was sent, it also
// says whether anything ties that row to the caller (lib/whose.js). Rows that
// are tied, and tables whose rows are nobody's, stand in the run's own part.
//
// Not covered: Hono and Fastify, whose routes are judged one by one.

import { jsFiles, readJs } from '../lib/routes.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { Flow } from '../lib/flow.js';
import { ownRoutes, Rows } from '../lib/rows.js';
import { follower } from '../lib/follow.js';
import { notBuilt } from '../lib/guards.js';
import { callersOf } from '../lib/callers.js';
import { Whose, whoseOf } from '../lib/whose.js';
import { projectOf } from '../lib/refs.js';
import { TESTY } from './secret-in-url.js';

export const CHECK = 'route-callers';
const FOR_EVERYONE = /sign-?_?(?:in|up|out)|log-?_?(?:in|out)|register|refresh|oauth|callback|web-?hook|health|forgot|reset|verify|contact|newsletter|subscribe|public|csrf/i;
const FILES = 12;
const nameOf = (r) => (r.kind === 'action' ? r.path.replace(/^server action (\S+).*$/, '$1()') : `${r.method} ${r.path}`);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function listed(rows) {
  const files = [...Map.groupBy(rows, (r) => r.file)];
  const lines = files.slice(0, FILES).map(([file, own]) => `${file}: ${own.map((r) => `${r.name} (line ${r.line})`).join(', ')}`);
  if (files.length > FILES) lines.push(`and ${count(files.slice(FILES).flatMap(([, own]) => own).length, 'route', 'routes')} in ${count(files.length - FILES, 'more file', 'more files')}, all in this note's locations`);
  return lines.map((l) => `\n  ${l}`).join('');
}

export function run(root) {
  const notes = [];
  const gaps = [];
  const seen = [];
  const projects = new Map();
  const ofProject = (file) => { const p = projectOf(root, file) ?? '.'; if (!projects.has(p)) projects.set(p, []); return projects.get(p); };
  const files = jsFiles(root);
  const flow = new Flow(root, files);
  const follow = follower(root);
  const whose = new Whose(root, flow, new Rows(flow, files));
  const rowsOf = { tied: [], loose: [], nobody: [], unsure: [] };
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
      const theirs = whoseOf({ follow, whose, ctx, uses }, r, got);
      if (theirs?.says === 'loose' || theirs?.says === 'unsure') ofProject(file).push({ ...row, says: `row ${theirs.says}` });
      if (theirs) rowsOf[theirs.says].push({ route: row.name, file, line: r.line, ...(theirs.seen ? { by: `${theirs.seen.file}:${theirs.seen.line}` } : {}), ...(theirs.table ? { table: theirs.table } : {}), ...(theirs.why ? { why: theirs.why } : {}) });
      if (got.says === 'checked') { seen.push({ route: row.name, file, line: r.line, check: `${got.seen.file}:${got.seen.line}` }); continue; }
      ofProject(file).push({ ...row, says: got.says });
    }
  });
  const findings = [...projects].map(([project, rows]) => {
    const sounds = rows.filter((r) => r.says === 'open' && FOR_EVERYONE.test(r.name));
    const open = rows.filter((r) => r.says === 'open' && !sounds.includes(r));
    const unsure = rows.filter((r) => r.says === 'unsure');
    const loose = rows.filter((r) => r.says === 'row loose');
    const vague = rows.filter((r) => r.says === 'row unsure');
    const said = [
      open.length && `${count(open.length, 'route never asks', 'routes never ask')} who is calling:${listed(open)}`,
      unsure.length && `For ${count(unsure.length, 'route', 'routes')} it could not be told whether a stranger is turned away:${listed(unsure)}`,
      sounds.length && `${count(sounds.length, 'route asks nobody, and sounds', 'routes ask nobody, and sound')} by name like ${sounds.length === 1 ? 'one' : 'ones'} for everyone:${listed(sounds)}`,
      loose.length && `${count(loose.length, 'route asks', 'routes ask')} who is calling, and not whose row it is:${listed(loose)}`,
      vague.length && `For ${count(vague.length, 'route that asks', 'routes that ask')} who is calling it could not be told whose row it is:${listed(vague)}`,
    ].filter(Boolean).join('\n') + '\n';
    const every = [...open, ...unsure, ...sounds, ...loose, ...vague];
    const locations = every.map(({ file, line }) => ({ file, line }));
    return byHand(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'warning', fingerprint: fingerprint(CHECK, project), message: said,
      floor: 'security', detection: ['static'], rules: ['AUZ-02'],
      where: { endpoints: every.map(({ method, path }) => ({ method, route: path })), locations },
      extension: checked({
        strength: 'SHOULD', cwe: [open.length + unsure.length + sounds.length && 'CWE-862', loose.length + vague.length && 'CWE-639'].filter(Boolean), asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025'],
        fix: { kind: 'guided', locations, note: ['Go through the list once.', open.length + unsure.length + sounds.length && 'For each route that is not meant for everyone, refuse whoever is not signed in before it does anything.', loose.length + vague.length && 'For each one that only asks who is calling, ask for the row with the caller beside its id, unless everyone who is signed in may reach it.'].filter(Boolean).join(' ') },
      }, locations[0].file),
    }), loose.length + vague.length ? `whether each is meant for everyone${open.length + unsure.length + sounds.length ? ', or for everyone who is signed in,' : ' who is signed in'} is yours to say` : 'whether each is meant for everyone is yours to say');
  });
  return { findings, run: { routes: { checked: seen.length, ...Object.fromEntries(['open', 'unsure'].map((s) => [s, [...projects.values()].flat().filter((r) => r.says === s).length])) }, seen, whose: rowsOf, notes }, incomplete: gaps };
}
