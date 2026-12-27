// password-hash-sent (AUZ-01): an answer that carries other people's password
// hashes. A query that asks for a whole row, or for a relation with nothing
// but true, brings back every column of the table, and the answer hands it
// on.
//
// Followed from what a route or a server action answers back to the query
// (lib/rows.js), so a column that is not selected, is taken out, is left out
// by a mapper or is hidden by the schema is not counted.
//
// Whose row it is decides: a list of accounts, an account reached through
// another record, or one asked for by an id in the request belongs to
// somebody else. A row the code finds by who is calling, and the one a
// sign-in or a sign-up answers with, is the caller's own and is not said.
//
// Not seen: a table that is not declared in the repository, a page rendered
// on the server, and Hono and Fastify.

import { jsFiles, readJs } from '../lib/routes.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { Flow, LARGEST } from '../lib/flow.js';
import { Rows, answersOf, handlerOf, ownRoutes } from '../lib/rows.js';
import { keepsAccounts, kindOf } from '../lib/personal.js';
import { TESTY } from './secret-in-url.js';

export const CHECK = 'password-hash-sent';
// What a query says when it asks for the caller's own row.
const CALLER = /\b(?:session|currentUser|current_user|authUser|caller|viewer|claims|decoded|payload|token)\b|\b(?:req|request|ctx|context|c|res\.locals)\.(?:user|auth|session|userId|jwt|token)\b|\buser\??\.(?:id|_id|sub|email)\b|\bauth\w*\(\)/i;
// A part of a mail address finds other people's rows, not one's own.
const SEARCHES = /\b(?:contains|startsWith|endsWith|search|i?like|\$?regex|not|ne)\b|\b(?:in|notIn|\$in|\$nin)\s*:|\bin\s*\(|\b(?:inArray|whereIn)\b/i;
const LOOKUP = /\b(?:e_?mail|user_?name|login|phone)\b/i;

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const files = jsFiles(root);
  const flow = new Flow(root, files);
  const rows = new Rows(flow, files);
  for (const file of files) if (!TESTY.test(file)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { tokens } = read;
    for (const r of ownRoutes(root, file, read.text, tokens).routes) {
      const h = handlerOf(r, file, tokens, flow);
      if (!h && read.text.length > LARGEST) { gaps.push(`${file}: too large to follow, so what its routes answer with was not judged`); break; }
      if (!h) continue;
      judged++;
      let best = null;
      for (const a of answersOf(rows, h.fn, h.f, !r.kind)) for (const c of rows.carried(a.value)) {
        if (kindOf(c.table, c.col.name) !== 'password' || !keepsAccounts(c.table)) continue;
        const { op } = c;
        const where = op.cond ?? (op.where ? op.f.text.slice(op.where.start, op.where.end) : '') + (op.filters ?? []).map((x) => (x.value ? op.f.text.slice(x.value.start, x.value.end) : '')).join(' ');
        const own = CALLER.test(where) || !c.inside && LOOKUP.test(where) && !SEARCHES.test(where);
        const theirs = !own && (c.inside || op.many || !op.write && !!where);
        const mine = !c.inside && !theirs;
        if (mine) continue;
        const rank = (theirs ? 2 : 0) + (c.unclear ? 0 : 1);
        if (!best || rank > best.rank) best = { rank, c, node: a.node, theirs, where };
      }
      if (rows.cut) gaps.push(`${file}: what ${r.method} ${r.path} answers with was not followed to its end; the code behind it is too long to follow`);
      if (!best) continue;
      const { c, theirs } = best;
      const route = { file, line: r.line };
      const at = { file: c.op.f.file, line: c.op.node.loc.start.line };
      const locations = at.file === route.file && at.line === route.line ? [route] : [route, at];
      const name = r.kind === 'action' ? r.path : `${r.method} ${r.path}`;
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: 'error', fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${name} (${file}:${r.line}) answers with ${c.table.name}.${c.col.name} of ${c.op.many && !c.inside ? 'every account it lists' : c.inside ? `the ${c.table.name} rows that come with a ${c.op.table.name}` : 'the account it is asked for'}: the query at ${at.file}:${at.line} brings back the whole row, and the answer hands it on. Whoever gets it can try passwords against the hash. Name the columns the answer needs.`,
        floor: 'security', detection: ['static'], rules: ['AUZ-01'],
        where: { endpoints: [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }], locations },
        extension: checked({
          strength: 'MUST', cwe: ['CWE-200'], asvs: ['v5.0.0-15.3.1'], top10: ['A01:2025'],
          fix: { kind: 'guided', locations, note: 'Select the columns the answer needs, in the query and in each relation it includes, and leave the password out. Hiding it in the schema by default keeps the next query from bringing it back.' },
        }, file),
      });
      const doubt = !theirs ? 'the query asks for something by who is calling, so the account may be the caller\'s own' : c.unclear ? 'which columns come back is worked out as the code runs' : null;
      findings.push(doubt ? byHand(f, doubt) : f);
    }
  });
  return { findings, run: { routes: judged, notes }, incomplete: gaps };
}
