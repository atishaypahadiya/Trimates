// service-key-in-request (AUZ-08): a route that acts for a signed-in user
// and queries through a Supabase client made with the secret key, which
// bypasses row-level security. Whatever the handler forgets to filter, the
// database will not.
//
// A secret-key client: createClient(url, key) whose key is an environment
// variable named like a secret key (SERVICE_ROLE, SECRET) or a literal with
// Supabase's sb_secret_ prefix. Bound at module level (const admin =
// createClient(...)) and used in a handler, or made inside one.
// A route acts for a user when it authenticates the caller (lib/routes.js:
// auth middleware, a guard at the handler's top level, or an if (session)
// block around the use) and lets in others than administrators: an admin
// route acting across users, a job and a webhook are what the secret key is
// for. A route that is only named for administrators is left to a person.
//
// Not followed: a client passed through another module or a helper
// function, and routes lib/routes.js does not read.

import { jsFiles, readJs, routesIn, middlewareOf, authenticatedAt, guardAt } from '../lib/routes.js';
import { closing, parts, isName, isPunct, source } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { follower } from '../lib/follow.js';
import { adminFor, everyPlace } from '../lib/proofs.js';
import { Quiet } from '../lib/quiet.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'service-key-in-request';
const SECRET_ENV = /(?:SERVICE_ROLE|SECRET)/;
const ADMIN = /admin|staff|role/i;

// The secret-key createClient calls in a file: { at, line, name, env }.
function elevated(text, tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!isName(tokens[i], 'createClient') || !isPunct(tokens[i + 1], '(')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const key = parts(tokens, i + 1, close)[1];
    if (!key) continue;
    const keyText = source(text, tokens, key[0], key[1]);
    const env = keyText.match(/env\.([A-Z0-9_]+)/)?.[1] ?? keyText.match(/env\[['"]([A-Z0-9_]+)['"]\]/)?.[1];
    const literal = tokens.slice(key[0], key[1] + 1).some((t) => t.type === 'str' && t.value.startsWith('sb_secret_'));
    if (!(env && SECRET_ENV.test(env)) && !literal) continue;
    let j = i - 1;
    if (isName(tokens[j], 'await')) j--;
    const name = isPunct(tokens[j], '=') && tokens[j - 1]?.type === 'name' && isName(tokens[j - 2], ['const', 'let', 'var']) ? tokens[j - 1].value : null;
    // Where it is made: the declaration's start when bound, else the call.
    const start = name ? tokens[j - 2] : tokens[i];
    out.push({ at: i, line: start.line, column: start.column, name, env: env ?? 'an sb_secret_ key' });
  }
  return out;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let routes = 0;
  const follow = follower(root);
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const clients = elevated(text, tokens);
    if (!clients.length) return;
    const { routes: rs, uses } = routesIn(file, text, tokens);
    for (const r of rs) {
      routes++;
      if (!r.handler) continue;
      const { from, to } = r.handler;
      const mw = middlewareOf(r, uses);
      const g = guardAt(tokens, from, to);
      const named = mw.some((m) => m.name && ADMIN.test(m.name)) || g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value));
      // Uses: a module-level client by name (name.from, name.rpc, ...), or
      // a client made inside the handler.
      const hits = [];
      for (const c of clients) {
        if (c.at >= from && c.at <= to) hits.push({ use: c.at, client: c });
        else if (c.name) for (let w = from; w <= to; w++) if (isName(tokens[w], c.name) && isPunct(tokens[w + 1], '.') && !isPunct(tokens[w - 1], '.')) { hits.push({ use: w, client: c }); break; }
      }
      const acting = hits.filter((h) => authenticatedAt(r, uses, tokens, h.use));
      if (!acting.length) continue;
      const h = acting[0];
      const ctx = follow.own(file, text, tokens);
      const quiet = new Quiet({ check: CHECK, file, line: r.line, route: `${r.method} ${r.path}` });
      if (quiet.weigh(everyPlace(ctx, acting.flatMap(({ use, client }) => [use, ...(client.name ? tokens.flatMap((t, k) => (k > use && k <= to && isName(t, client.name) && isPunct(tokens[k + 1], '.') && !isPunct(tokens[k - 1], '.') ? [k] : [])) : [])]), (k) => adminFor(follow, { r, ctx, home: ctx, uses }, k, named)))) continue;
      const use = { file, line: tokens[h.use].line };
      const made = { file, line: h.client.line, column: h.client.column };
      const locations = made.line === use.line ? [use] : [use, made];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'warning',
        fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${r.method} ${r.path} acts for the signed-in user but queries through a Supabase client made with the secret key (${h.client.env}, ${file}:${h.client.line}), which bypasses row-level security: whatever the handler does not filter, the database will not either. Make the client per request with the publishable key and the caller's token (the Authorization header), so the policies apply; keep the secret key for jobs and admin routes that act across users.`,
        floor: 'security',
        detection: ['static'],
        rules: ['AUZ-08'],
        where: { endpoints: [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }], locations },
        extension: checked({
          strength: 'SHOULD',
          cwe: [],
          top10: ['A01:2025'],
          fix: {
            kind: 'guided',
            locations,
            note: 'Query as the caller: createClient(url, publishable key, { global: { headers: { Authorization: req.headers.authorization } } }) per request, so row-level security applies. If the route must act across users, put it behind an admin check and filter in code.',
          },
        }, file),
      }));
      quiet.tell(findings.at(-1));
    }
  });
  return { findings, run: { routes, notes }, incomplete: gaps };
}
