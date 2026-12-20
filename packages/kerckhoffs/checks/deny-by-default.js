// deny-by-default (AUZ-04): authentication applied by a list of protected
// path prefixes, so every route outside the list, including the next one
// anyone adds, starts open.
//
// Two shapes, per server file:
//   - auth middleware mounted on path prefixes (app.use('/api/orders',
//     requireUser), app.use('/api/account', requireUser)) with none
//     mounted on every path;
//   - an array of paths named as the protected ones (PROTECTED,
//     privateRoutes, securePaths, authPaths) tested in middleware
//     (.some, .includes, .find, .startsWith).
// Reported when at least one route in the file falls outside the list and
// has no auth of its own (middleware or a guard in its handler); the
// finding names the list and the routes that start open. The inverse, a
// short list of public paths in front of auth for everything else, is deny
// by default and not reported.
//
// Not seen: lists kept in another module, and routers mounted from other
// files.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, authMiddleware, guardAt } from '../lib/routes.js';
import { closing, parts, isName, isPunct } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'deny-by-default';
const PROTECTED_NAME = /protect|private|secure|guarded|restricted|members|authed|auth(?:enticated)?(?:Routes|Paths|Prefixes)|requiresAuth|loginRequired/i;
const under = (path, prefix) => path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

// const NAME = ['/a', '/b'] with a protected-sounding name, used in a test.
function protectedLists(tokens) {
  const out = [];
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name' || !isPunct(tokens[i + 2], '=') || !isPunct(tokens[i + 3], '[')) continue;
    const name = tokens[i + 1].value;
    if (!PROTECTED_NAME.test(name)) continue;
    const close = closing(tokens, i + 3);
    if (close < 0) continue;
    const items = parts(tokens, i + 3, close).map(([a, b]) => (a === b && tokens[a].type === 'str' ? tokens[a].value : null));
    if (!items.length || items.some((v) => v === null || !v.startsWith('/'))) continue;
    const tested = tokens.some((t, k) => isName(t, name) && isPunct(tokens[k + 1], '.') && isName(tokens[k + 2], ['some', 'includes', 'find', 'filter', 'indexOf']));
    if (tested) out.push({ name, prefixes: items, line: tokens[i].line, column: tokens[i].column });
  }
  return out;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = routesIn(file, text, tokens);
    if (!routes.length) return;
    const lists = protectedLists(tokens);
    const authUses = uses.filter((u) => u.names.some((n) => authMiddleware(n)));
    const mounted = authUses.filter((u) => u.path !== null && u.path !== '/');
    let shape = null;
    if (lists.length) shape = { kind: 'list', prefixes: lists.flatMap((l) => l.prefixes), at: { file, line: lists[0].line, column: lists[0].column }, name: lists[0].name };
    else if (mounted.length && !authUses.some((u) => u.path === null || u.path === '/')) {
      const first = tokens[mounted[0].call];
      shape = { kind: 'mounts', prefixes: mounted.map((u) => u.path), at: { file, line: first.line, column: first.column }, name: null };
    }
    if (!shape) return;
    const open = routes.filter((r) => r.handler
      && !shape.prefixes.some((p) => under(r.path, p))
      && !middlewareOf(r, uses).some((m) => authMiddleware(m.name))
      && guardAt(tokens, r.handler.from, r.handler.to) < 0);
    if (!open.length) return;
    const locations = [shape.at, ...open.map((r) => ({ file, line: r.line }))];
    const listed = open.slice(0, 5).map((r) => `${r.method} ${r.path} (line ${r.line})`).join(', ') + (open.length > 5 ? `, and ${open.length - 5} more` : '');
    const how = shape.kind === 'list'
      ? `the middleware asks for a session only on the paths in ${shape.name} (${shape.prefixes.join(', ')})`
      : `auth middleware is mounted on ${shape.prefixes.join(', ')} only`;
    findings.push(finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, file, shape.kind, shape.name ?? shape.prefixes.join(',')),
      message: `${file}: ${how}, so every other route starts open, including the next one anyone adds. Open now, with no auth of their own: ${listed}. Turn it round: authenticate every request, and list the few public paths (sign-in, sign-up, the public catalogue, webhooks with their own signature check) as the exceptions.`,
      floor: 'security',
      detection: ['config'],
      rules: ['AUZ-04'],
      where: { endpoints: open.map((r) => ({ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path })), locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-862'],
        asvs: ['v5.0.0-8.2.1'],
        top10: ['A01:2025'],
        fix: {
          kind: 'guided',
          locations,
          note: 'Mount the auth middleware on every path (app.use(requireUser) before the routes, or a check that skips only a short list of public paths), so a route is closed unless it is listed as public. Then confirm each route named here is meant to be public, and add it to that list if it is.',
        },
      }, file),
    }));
  });
  findings.push(...notReadFindings(root, CHECK, { rule: 'AUZ-04', strength: 'MUST', cwe: ['CWE-862'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025'] }, 'whether its routes need a signed-in caller by default'));
  return { findings, run: { notes }, incomplete: gaps };
}
