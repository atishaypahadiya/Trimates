// client-only-auth (AUZ-03): a rule enforced only in browser code. Client
// code that reads a role or sign-in flag from browser storage (which a
// visitor can set by hand) and calls an API route, and the route itself
// does not enforce the same rule.
//
// Client side, read as text (so JSX, TypeScript, Vue and HTML are all
// read): a localStorage or sessionStorage read of a flag named for a role
// (isAdmin, role, staff, permissions) or for sign-in (loggedIn, isAuth,
// signedIn), and the API paths the same file calls (fetch, axios, ky, $).
// Server side (lib/routes.js): the routes those calls reach. A role flag
// needs the route to refuse whoever has another role, and a sign-in flag
// needs it to refuse whoever is not signed in. Where something is only named
// for that (requireAdmin, and its code was not followed to a refusal), it is
// left to a person. Judged on writes, and on reads whose
// path names something private (admin, account, orders, users, stats, ...):
// a public catalogue read from a signed-in page is not a finding.
//
// Not seen: a flag in a cookie or a state store, and calls whose path is
// built elsewhere.

import { notReadFindings } from '../lib/route-frameworks.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS, projectOf } from '../lib/refs.js';
import { jsFiles, readJs, routesIn, middlewareOf, authMiddleware, guardAt } from '../lib/routes.js';
import { isName, isPunct } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { follower } from '../lib/follow.js';
import { acts, adminFor, callerFor, everyPlace } from '../lib/proofs.js';
import { Quiet } from '../lib/quiet.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'client-only-auth';
const CLIENT = /\.(?:m?js|jsx|ts|tsx|vue|svelte|html?)$/;
const STORAGE = /\b(?:localStorage|sessionStorage)\s*(?:\.\s*getItem\s*\(\s*(['"`])([\w.:-]+)\1\s*\)|\[\s*(['"`])([\w.:-]+)\3\s*\]|\.\s*([A-Za-z_$][\w$]*))/g;
const ROLE_FLAG = /admin|role|staff|permission|moderator|owner/i;
const LOGIN_FLAG = /logged|signed|isAuth|authenticated|authed/i;
const CALL = /\b(?:fetch|axios(?:\s*\.\s*(get|post|put|patch|delete))?|ky(?:\s*\.\s*(get|post|put|patch|delete))?|\$\s*\.\s*(get|post))\s*\(\s*(['"`])(\/[^'"`]*?)\4/g;
const PRIVATE = /^(?:admin|staff|internal|manage|dashboard|stats|reports|users?|account|me|profile|orders|billing|settings|private|invoices|payments|refunds|members)$/i;
const ROLE_NAME = /admin|role|staff|permission/i;

const lineCol = (text, at) => {
  const before = text.slice(0, at);
  const line = before.split('\n').length;
  return { line, column: at - before.lastIndexOf('\n') };
};
const segments = (path) => path.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').map((s) => (s.includes('${') ? '*' : s));
const sameRoute = (client, server) => {
  const a = segments(client);
  const b = segments(server);
  return a.length === b.length && a.every((s, k) => s === b[k] || s === '*' || b[k].startsWith(':'));
};

// The flags and API calls in one client file.
function clientSide(text) {
  const flags = [];
  for (const m of text.matchAll(STORAGE)) {
    const key = m[2] ?? m[4] ?? m[5];
    if (['getItem', 'setItem', 'removeItem', 'clear', 'key', 'length'].includes(key)) continue;
    const kind = ROLE_FLAG.test(key) ? 'role' : LOGIN_FLAG.test(key) ? 'login' : null;
    if (kind) flags.push({ key, kind, ...lineCol(text, m.index) });
  }
  const calls = [];
  if (flags.length) for (const m of text.matchAll(CALL)) {
    const verb = m[1] ?? m[2] ?? m[3];
    const ahead = text.slice(m.index + m[0].length, m.index + m[0].length + 400).split(/\bfetch\s*\(/)[0];
    const method = (verb ?? ahead.match(/method\s*:\s*['"`](\w+)['"`]/)?.[1] ?? 'GET').toUpperCase();
    calls.push({ method, path: m[5], ...lineCol(text, m.index) });
  }
  return { flags, calls };
}

// Whether a route checks a role: middleware or a refusing guard naming
// one, or the handler reading the caller's role (user.role, isAdmin).
function checksRole(r, uses, tokens) {
  if (middlewareOf(r, uses).some((m) => m.name && ROLE_NAME.test(m.name))) return true;
  const { from, to } = r.handler;
  for (let i = from; i <= to; i++) {
    if (tokens[i].type === 'name' && /^(?:require|ensure|assert)(?:Admin|Role|Staff)/.test(tokens[i].value)) return true;
    if (isPunct(tokens[i - 1], '.') && isName(tokens[i], ['role', 'roles', 'isAdmin', 'is_admin', 'permissions', 'isStaff'])) return true;
  }
  return false;
}

const authenticates = (r, uses, tokens) => middlewareOf(r, uses).some((m) => authMiddleware(m.name)) || guardAt(tokens, r.handler.from, r.handler.to) >= 0;

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const clients = [];
  for (const file of walk(root, (n) => CLIENT.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    const side = clientSide(decode(readFileSync(join(root, file))));
    if (side.flags.length && side.calls.length) clients.push({ file, ...side });
  });
  if (!clients.length) return { findings, run: { clients: 0, notes }, incomplete: gaps };
  const servers = [];
  const follow = follower(root);
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { routes, uses } = routesIn(file, read.text, read.tokens);
    const project = projectOf(root, file);
    for (const r of routes) if (r.handler) servers.push({ r, uses, tokens: read.tokens, project, ctx: follow.own(file, read.text, read.tokens) });
  });
  // A page is paired with the routes of its own project; a project with no
  // routes (a front end calling an API beside it) with every project's.
  // Two apps that each serve their own routes never meet.
  const withRoutes = new Set(servers.map((x) => x.project));
  const seen = new Set();
  for (const c of clients) {
    const own = projectOf(root, c.file);
    const candidates = withRoutes.has(own) ? servers.filter((x) => x.project === own) : servers;
    const kind = c.flags.some((f) => f.kind === 'role') ? 'role' : 'login';
    const flag = c.flags.find((f) => f.kind === kind);
    for (const call of c.calls) {
      for (const { r, uses, tokens, ctx } of candidates) {
        if ((r.method !== call.method && r.method !== 'ALL') || !sameRoute(call.path, r.path)) continue;
        const write = r.method !== 'GET';
        if (!write && !segments(r.path).some((s) => PRIVATE.test(s))) continue;
        const enforced = kind === 'role' ? checksRole(r, uses, tokens) : authenticates(r, uses, tokens);
        const quiet = new Quiet({ check: CHECK, file: r.file, line: r.line, route: `${r.method} ${r.path}` });
        const way = { r, ctx, home: ctx, uses };
        if (quiet.weigh(everyPlace(ctx, acts(ctx, r.handler.from, r.handler.to), (k) => (kind === 'role' ? adminFor(follow, way, k, enforced, true) : callerFor(follow, way, k))))) continue;
        quiet.sign(enforced, `something named like a check of ${kind === 'role' ? 'a role' : 'who is calling'} stands before it, and that it refuses the wrong caller was not followed`);
        const fp = fingerprint(CHECK, r.file, `${r.method} ${r.path}`);
        if (seen.has(fp)) continue;
        seen.add(fp);
        const locations = [{ file: r.file, line: r.line }, { file: c.file, line: flag.line, column: flag.column }];
        const rule = kind === 'role' ? `checks the ${flag.key} flag` : `checks the ${flag.key} flag for a signed-in user`;
        const server = kind === 'role'
          ? (authenticates(r, uses, tokens) ? 'authenticates the caller but never checks their role' : 'checks nothing')
          : 'does not authenticate the caller';
        findings.push(finding({
          specialist: 'kerckhoffs',
          check: CHECK,
          severity: 'error',
          fingerprint: fp,
          message: `${c.file} ${rule} in browser storage, which a visitor can set by hand, before calling ${r.method} ${r.path}; the route (${r.file}:${r.line}) ${server}. Anyone can call it directly. Enforce the rule on the server: ${kind === 'role' ? 'check the role from the server-side session (middleware such as requireRole, or the handler comparing the session user\'s role)' : 'authenticate the caller (middleware such as requireUser)'}; keep the browser check only as a convenience.`,
          floor: 'security',
          detection: ['static'],
          rules: ['AUZ-03'],
          where: { endpoints: [{ method: r.method === 'ALL' ? call.method : r.method, route: r.path }], locations },
          extension: checked({
            strength: 'MUST',
            cwe: ['CWE-602'],
            asvs: ['v5.0.0-8.3.1'],
            top10: ['A06:2025'],
            fix: {
              kind: 'guided',
              locations,
              note: kind === 'role'
                ? 'Check the role on the server, from the session the server issued (never from a header, a body field or browser storage), and refuse with 403. The page may keep its check to hide what the user cannot use.'
                : 'Authenticate the caller on the server and refuse with 401. The page may keep its check to send visitors to sign in.',
            },
          }, r.file),
        }));
        quiet.tell(findings.at(-1));
      }
    }
  }
  findings.push(...notReadFindings(root, CHECK, { rule: 'AUZ-03', strength: 'MUST', cwe: ['CWE-602'], asvs: ['v5.0.0-8.3.1'], top10: ['A06:2025'] }, 'whether the routes client code calls check the caller on the server'));
  return { findings, run: { clients: clients.length, notes }, incomplete: gaps };
}
