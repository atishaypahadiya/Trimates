// deadline-order (TMO-05; fixture L07, form deadlines): a call a request
// makes is given longer to answer than the request itself has. The request
// is cut off first, so the caller is gone while the call still waits, and
// the call's own timeout never fires where it could have answered. Static:
// reads source, runs nothing.
//
// The request's deadline, where the code states one:
//   Next.js    export const maxDuration = N (seconds) in a route file, for
//              that file's handlers.
//   node:http  server.requestTimeout = N, server.timeout = N and
//              server.setTimeout(N) on the server a handler is served by.
//   Fastify    requestTimeout or connectionTimeout in fastify({ ... }).
//   Express    connect-timeout's middleware, timeout('5s') or timeout(5000),
//              passed to app.use.
// A deadline set outside the code (a proxy, a platform's default) is not
// read; a handler with none stated is not judged.
//
// The call's timeout, in code that handler reaches:
//   fetch      signal: AbortSignal.timeout(N)
//   axios      timeout: N on the call or on axios.create
//   got        timeout: { request: N }
//   pg         statement_timeout or query_timeout on the Pool or Client a
//              query goes through
// Values are number literals, consts that hold them and products of those
// (30 * 1000). A timeout that cannot be read is not judged.
//
// Retries are counted, from the policy retry-policy resolves for the call:
// got's own retries (two by default for GET), axios-retry, p-retry and a
// hand-written loop around it. The time the call can take is its timeout
// for each attempt plus the least the policy waits between them (jitter and
// a wait that cannot be read count as none; attempts that cannot be counted
// count as one), so the figure is a floor. axios-retry takes every attempt
// out of axios's one timeout unless shouldResetTimeout is true, so there the
// timeout is already the total.
//
// Reported, as a warning: a call whose timeout, or whose attempts and waits
// together, reach or pass the deadline of a handler that reaches it. Guided
// only: which of the numbers is wrong is the owner's to say.

import { ts, position, relOf } from '../lib/program.js';
import { unwrap, declOf, origin, isLib, isGlobal, evalObject, lookup, symbolAt } from '../lib/resolve.js';
import { perFile } from '../lib/isolate.js';
import { analyse } from './retry-policy.js';
import { databases, prismaFacts } from '../lib/db.js';
import { leftOut } from '../lib/left-out.js';
import { finding, fingerprint } from '../core/finding.js';

export const CHECK = 'deadline-order';
const STRENGTH = 'SHOULD';
const AXIOS_CONFIG_AT = { request: 0, get: 1, delete: 1, head: 1, options: 1, post: 2, put: 2, patch: 2 };
const UNITS = { ms: 1, s: 1000, m: 60000 };

const seconds = (ms) => (ms >= 1000 && ms % 100 === 0 ? `${ms / 1000} s` : `${ms} ms`);

export function run(root, { handlers: brief = [] } = {}) {
  const { cx, H, rels, gaps, policyOf } = analyse(root, { handlers: brief });
  const { dbCall } = databases(cx, prismaFacts(root, gaps).models);
  const stats = { files: rels.length, handlers: H.handlers.length, deadlines: 0, timeouts: 0, retried: 0, skipped: { noDeadline: 0, outsideRequests: 0 } };

  // A number of milliseconds written in the code, or null.
  function msOf(e, depth = 0) {
    e = unwrap(e);
    if (!e || depth > 4) return null;
    if (ts.isNumericLiteral(e)) return Number(e.text.replaceAll('_', ''));
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AsteriskToken) {
      const [l, r] = [msOf(e.left, depth + 1), msOf(e.right, depth + 1)];
      return l === null || r === null ? null : l * r;
    }
    if (ts.isIdentifier(e)) {
      const d = declOf(cx, e)?.decl;
      if (d && ts.isVariableDeclaration(d) && d.initializer && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const)) return msOf(d.initializer, depth + 1);
    }
    return null;
  }
  const option = (obj, key) => { const v = lookup(evalObject(cx, obj), key); return v.value ? { ms: msOf(v.value), node: v.node } : null; };
  const lineOf = (node) => ({ file: relOf(node.getSourceFile().fileName), line: position(node).line });

  // ---- The deadlines the code states ----
  const byFile = new Map();
  const byApp = [];
  const state = (list, ms, node, how) => { if (ms !== null && ms > 0) { list.push({ ms, node, how }); stats.deadlines++; } };
  for (const rel of rels) {
    perFile(gaps, rel, () => {
      const sf = cx.sourceFile(rel);
      for (const st of sf.statements) {
        if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || d.name.text !== 'maxDuration') continue;
          const s = msOf(d.initializer);
          if (s !== null && s > 0) { byFile.set(rel, { ms: s * 1000, node: d, how: `maxDuration = ${s}` }); stats.deadlines++; }
        }
      }
      const visit = (n) => {
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(unwrap(n.left)) && ['requestTimeout', 'timeout'].includes(unwrap(n.left).name.text) && isServer(unwrap(n.left).expression)) {
          state(byApp, msOf(n.right), n, `${unwrap(n.left).getText()} = ${n.right.getText()}`);
        }
        if (ts.isCallExpression(n)) {
          const callee = unwrap(n.expression);
          const o = origin(cx, callee);
          if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'setTimeout' && isServer(callee.expression)) state(byApp, msOf(n.arguments[0]), n, `${callee.getText()}(${n.arguments[0]?.getText() ?? ''})`);
          else if (isLib(o, 'fastify') || (o.k === 'import' && o.module === 'fastify' && ['fastify', 'Fastify'].includes(o.path.join('.')))) {
            for (const key of ['requestTimeout', 'connectionTimeout']) { const v = option(n.arguments[0], key); if (v) state(byApp, v.ms, v.node, `${key}: ${v.node.initializer?.getText() ?? ''}`); }
          } else if (isLib(o, 'connect-timeout')) {
            const a = unwrap(n.arguments[0]);
            const text = a && ts.isStringLiteralLike(a) ? /^(\d+(?:\.\d+)?)\s*(ms|s|m)$/.exec(a.text) : null;
            state(byApp, text ? Number(text[1]) * UNITS[text[2]] : msOf(a), n, `${callee.getText()}(${a?.getText() ?? ''})`);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    });
  }
  // A node:http server: http.createServer(...) or what app.listen returns.
  function isServer(e) {
    e = unwrap(e);
    if (!ts.isIdentifier(e)) return false;
    const d = declOf(cx, e)?.decl;
    const init = d && ts.isVariableDeclaration(d) && d.initializer ? unwrap(d.initializer) : null;
    if (!init || !ts.isCallExpression(init) || !ts.isPropertyAccessExpression(unwrap(init.expression))) return false;
    const name = unwrap(init.expression).name.text;
    if (name === 'listen') return true;
    const o = origin(cx, init.expression);
    return name === 'createServer' && o.k === 'import' && /^(node:)?https?$/.test(o.module);
  }
  const appDeadline = byApp.length ? byApp.reduce((a, b) => (b.ms < a.ms ? b : a)) : null;
  const deadlineOf = (h) => byFile.get(h.file) ?? (h.framework === 'next' ? null : appDeadline);

  // ---- The timeout a call is given: { ms, node, client } or null ----
  function timeoutOf(n) {
    const callee = unwrap(n.expression);
    const o = origin(cx, callee);
    if (isGlobal(o, 'fetch') || (o.k === 'import' && ['undici', 'node-fetch'].includes(o.module) && ['fetch', 'default'].includes(o.path.at(-1)))) {
      const signal = lookup(evalObject(cx, n.arguments[1]), 'signal');
      const s = signal.value && unwrap(signal.value);
      if (s && ts.isCallExpression(s) && isGlobal(origin(cx, s.expression), 'AbortSignal', 'timeout')) return { ms: msOf(s.arguments[0]), node: signal.node, client: 'fetch' };
      return null;
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const base = origin(cx, callee.expression);
      const method = callee.name.text;
      const axios = base.k === 'axios-instance' || isLib(base, 'axios');
      if (axios && method in AXIOS_CONFIG_AT) {
        const v = option(n.arguments[AXIOS_CONFIG_AT[method]], 'timeout') ?? (base.k === 'axios-instance' ? option(base.config, 'timeout') : null);
        return v && { ...v, client: 'axios' };
      }
      if (isLib(base, 'got') || base.k === 'got-instance') {
        const t = option(n.arguments[1] ?? n.arguments[0], 'timeout');
        const inner = t?.node?.initializer ? option(t.node.initializer, 'request') : null;
        return inner && { ...inner, client: 'got' };
      }
      const d = dbCall(n);
      if (d?.db === 'pg' && base.k === 'new') {
        const v = ['statement_timeout', 'query_timeout'].map((k) => option(base.node.arguments?.[0], k)).filter((x) => x && x.ms !== null && x.ms > 0);
        return v.length ? { ...v.reduce((a, b) => (b.ms < a.ms ? b : a)), client: 'pg' } : null;
      }
    }
    return null;
  }

  // What a call can take in all: each layer of retries repeats what is
  // inside it and adds its waits.
  function totalOf(ms, layers) {
    let total = ms, attempts = 1, waits = 0;
    const counted = [];
    for (const l of layers) {
      if (l.timeoutIsTotal) continue;
      const a = l.attempts === 'unbounded' ? Infinity : typeof l.attempts === 'number' ? l.attempts : 1;
      if (a === 1) continue;
      counted.push(l);
      total = a * total + l.waitMs;
      waits = a * waits + l.waitMs;
      attempts *= a;
    }
    return { total, attempts, waits, layers: counted };
  }

  const found = new Map();
  for (const rel of rels) {
    perFile(gaps, rel, () => {
      const visit = (n) => {
        if (ts.isCallExpression(n)) {
          const t = timeoutOf(n);
          if (t && t.ms !== null && t.ms > 0) {
            stats.timeouts++;
            const reach = H.reach(n);
            const judged = reach.map((h) => ({ h, d: deadlineOf(h) })).filter((x) => x.d);
            if (!reach.length) { stats.skipped.outsideRequests++; leftOut('no-handler', n); }
            else if (!judged.length) stats.skipped.noDeadline++;
            else {
              const all = totalOf(t.ms, policyOf(n));
              if (all.attempts > 1) stats.retried++;
              t.all = all;
              const over = judged.filter((x) => all.total >= x.d.ms);
              if (over.length) {
                const key = t.client === 'pg' ? t.node : n;
                const tightest = over.reduce((a, b) => (b.d.ms < a.d.ms ? b : a));
                const prior = found.get(key);
                if (!prior || tightest.d.ms < prior.tightest.d.ms) found.set(key, { t, call: n, tightest, handlers: [...new Set([...(prior?.handlers ?? []), ...over.map((x) => x.h)])] });
                else prior.handlers = [...new Set([...prior.handlers, ...over.map((x) => x.h)])];
              }
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(cx.sourceFile(rel));
    });
  }

  const counts = new Map();
  const findings = [...found.values()].map(({ t, call, tightest, handlers }) => {
    const at = t.client === 'pg' ? t.node : call;
    const p = position(t.client === 'pg' ? t.node : call.expression);
    const symbol = symbolAt(at);
    const loc = { file: relOf(at.getSourceFile().fileName), line: p.line, column: p.column, ...(symbol ? { symbol } : {}) };
    const labels = [...new Set(handlers.map((h) => h.label))];
    const endpoints = [...new Map(handlers.filter((h) => h.endpoint).map((h) => [h.label, h.endpoint])).values()];
    const d = tightest.d;
    // Retries are what is wrong only where one attempt would have fitted.
    const all = t.all;
    const retried = all.attempts > 1 && t.ms < d.ms;
    const fp = fingerprint(CHECK, `${loc.file}#${loc.symbol ?? '<module>'}`, ...(retried ? [t.client, 'retries'] : [t.client]));
    const k = (counts.get(fp) ?? 0) + 1;
    counts.set(fp, k);
    const dl = lineOf(d.node);
    const subject = `${t.client === 'pg' ? 'A query' : `${t.client === 'axios' ? 'An' : 'A'} ${t.client} call`} that ${labels.join(' and ')} make${labels.length > 1 ? '' : 's'}`;
    const cut = `the request is cut off after ${seconds(d.ms)} (${d.how}, ${dl.file}:${dl.line})`;
    const hows = all.layers.map((l) => l.how).join(', inside ');
    const siteNodes = retried ? all.layers.map((l) => l.site).filter((n, i, a) => a.indexOf(n) === i && n !== call) : [];
    const sites = siteNodes.map(lineOf);
    const message = retried
      ? `${subject} is given ${seconds(t.ms)} for each attempt, and ${Number.isFinite(all.attempts) ? `is tried up to ${all.attempts} times` : 'is tried with no limit on attempts'} (${hows})${Number.isFinite(all.total) ? `${all.waits ? `, with at least ${seconds(all.waits)} of waits between them` : ''}: ${seconds(all.total)} in all` : ''}, but ${cut}. No single attempt outlasts the request, but the retries do: the later attempts run for a caller that has already been cut off, and each one is another call to a service that is failing or slow. Attempts, their timeouts and the waits between them share the request's one deadline (TMO-05, RTY-01).`
      : `${subject} is given ${seconds(t.ms)} to answer, but ${cut}. The request ends first: the caller gets a bare timeout where the code could have chosen an answer, and the call goes on waiting for a reply nobody reads, holding its connection. A call's timeout is what is left of the request's time, less a margin (TMO-05).`;
    const note = retried
      ? `Keep attempts × timeout + waits below the request's ${seconds(d.ms)}, with room for the rest of the handler's work: fewer attempts, a shorter timeout for each, or one deadline over all of them (a single AbortSignal.timeout passed to every attempt). Raise the request's deadline only if the call really needs that long (TMO-05, RTY-01).`
      : `Set the call's timeout below the request's ${seconds(d.ms)}, with room for the rest of the handler's work, or raise the request's deadline if the call really needs ${seconds(t.ms)}. Where a request makes several calls, give each what remains of the deadline, not a fixed number of its own (TMO-05, TMO-04).`;
    return finding({
      specialist: 'erlang',
      check: CHECK,
      severity: 'warning',
      fingerprint: k === 1 ? fp : `${fp}|${k}`,
      message,
      detection: ['static'],
      rules: retried ? ['TMO-05', 'RTY-01'] : ['TMO-05'],
      where: { locations: [loc, { file: dl.file, line: dl.line, column: position(d.node).column }, ...siteNodes.map((n) => ({ ...lineOf(n), column: position(n).column }))], ...(endpoints.length ? { endpoints } : {}) },
      extension: {
        strength: STRENGTH,
        client: t.client,
        ...(retried ? { attempts: Number.isFinite(all.attempts) ? all.attempts : 'unbounded' } : {}),
        fix: { kind: 'guided', locations: [lineOf(t.node ?? call), ...sites, dl], note },
      },
    });
  });
  return { findings, run: stats, incomplete: gaps };
}
