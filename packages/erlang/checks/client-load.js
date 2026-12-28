// client-load (CLT-01 to CLT-04; fixture L16): load the app's own frontend
// puts on its backend without anyone asking for it. React first: components
// and hooks, Next.js client components included, and the SWR and TanStack
// Query hooks. Static: reads source, runs nothing.
//
// Reported, as warnings:
//   - CLT-01: a useEffect that calls the API and re-runs on every render:
//     a dependency that is an object, array or function made in the
//     component body (a new value each render), or no dependency list at
//     all. When the effect also sets state, each run causes the next.
//   - CLT-02: polling that does not stop while the tab is hidden: a
//     setInterval in an effect whose callback calls the API, with no read of
//     document.visibilityState or document.hidden and no visibilitychange
//     listener in the effect; SWR's refreshInterval with refreshWhenHidden:
//     true; TanStack Query's refetchInterval with
//     refetchIntervalInBackground: true.
//   - CLT-03: an SWR or TanStack Query hook left on the library's refetch
//     defaults (again on every mount, window focus and reconnect) for an
//     endpoint of this project whose handler reads the database. The
//     endpoint is found from the hook's key or its fetch's URL; "left on the
//     defaults" means none of REFETCH_OPTIONS is set on the hook, on the
//     QueryClient's defaultOptions or on SWRConfig.
//   - CLT-04: a WebSocket that reconnects from its close or error handler
//     at once or after a fixed delay, with no Math.random in the delay:
//     every client reconnects at the same moment after a restart.
// "Calls the API" means fetch, axios, got or ky, directly or in a project
// function the callback calls, up to MAX_CALL_DEPTH deep.
//
// Fixes are guided. Not read: Vue, Svelte and other frameworks; EventSource,
// which reconnects by itself at an interval the server can set; a hook
// wrapped in the project's own hook when the URL is passed in as an argument.

import { ts, build, position, relOf } from '../lib/program.js';
import { unwrap, declOf, origin, isLib, isGlobal, evalObject, lookup, symbolAt, functionName } from '../lib/resolve.js';
import { readSources } from '../lib/sources.js';
import { perFile } from '../lib/isolate.js';
import { findHandlers, functionOf } from '../lib/handlers.js';
import { databases, prismaFacts } from '../lib/db.js';
import { finding, fingerprint } from '../core/finding.js';

export const CHECK = 'client-load';
const STRENGTH = { 'CLT-01': 'MUST', 'CLT-02': 'SHOULD', 'CLT-03': 'SHOULD', 'CLT-04': 'SHOULD' };
const MAX_CALL_DEPTH = 3;
const HTTP_CLIENTS = ['axios', 'got', 'ky'];
const EFFECTS = ['useEffect', 'useLayoutEffect'];
export const REFETCH_OPTIONS = {
  swr: ['revalidateOnFocus', 'revalidateOnReconnect', 'revalidateIfStale', 'revalidateOnMount', 'dedupingInterval', 'focusThrottleInterval'],
  'tanstack-query': ['staleTime', 'refetchOnWindowFocus', 'refetchOnReconnect', 'refetchOnMount'],
};
const QUERY_MODULES = ['@tanstack/react-query', 'react-query'];
const QUERY_HOOKS = ['useQuery', 'useSuspenseQuery', 'useInfiniteQuery'];
const DEFAULTS = {
  swr: 'SWR revalidates it on every mount, on every window focus (at most once in 5 s) and on every reconnect, and retries a failure',
  'tanstack-query': 'TanStack Query treats the data as stale at once and refetches it on every mount, window focus and reconnect, and retries a failure 3 times',
};

export function run(root, { handlers: brief = [] } = {}) {
  const { files, gaps } = readSources(root);
  const cx = { ...build(files), files };
  const rels = [...files.keys()].sort();
  const H = findHandlers(cx, rels, gaps, brief);
  const { dbCall } = databases(cx, prismaFacts(root, gaps).models);
  const stats = { files: files.size, effects: 0, intervals: 0, queries: 0, sockets: 0, skipped: {} };
  const found = [];

  const reactHook = (call, names) => {
    const o = origin(cx, call.expression);
    return o.k === 'import' && o.module === 'react' && names.includes(o.path.at(-1)) ? o.path.at(-1) : null;
  };
  const enclosing = (node) => { for (let n = node.parent; n; n = n.parent) if (ts.isFunctionLike(n)) return n; return null; };
  const component = (node) => { let fn = enclosing(node); for (let up = fn && enclosing(fn); up; up = enclosing(up)) fn = up; return fn; };
  const lineOf = (node) => ({ file: relOf(node.getSourceFile().fileName), line: position(node).line });
  const locOf = (node) => {
    const p = position(ts.isCallExpression(node) || ts.isNewExpression(node) ? node.expression : node);
    const fn = component(node);
    const symbol = (fn && functionName(fn)) ?? symbolAt(node);
    return { file: relOf(node.getSourceFile().fileName), line: p.line, column: p.column, ...(symbol ? { symbol } : {}) };
  };

  // The first call to the API in a function's body, or in a project function
  // it calls: { call, url } or null. url is the URL's node when it is the
  // first argument.
  function apiCall(node, depth = 0, seen = new Set()) {
    let hit = null;
    const visit = (n) => {
      if (hit) return;
      if (ts.isCallExpression(n)) {
        const o = origin(cx, n.expression);
        const base = ts.isPropertyAccessExpression(unwrap(n.expression)) ? origin(cx, unwrap(n.expression).expression) : null;
        if (isGlobal(o, 'fetch') || HTTP_CLIENTS.some((m) => isLib(o, m) || (base && (isLib(base, m) || base.k === `${m}-instance`)))) { hit = { call: n, url: n.arguments[0] }; return; }
        const fn = depth < MAX_CALL_DEPTH ? functionOf(cx, n.expression) : null;
        if (fn?.body && !seen.has(fn)) {
          seen.add(fn);
          hit = apiCall(fn.body, depth + 1, seen);
          // A URL the function takes as a parameter is the caller's argument.
          const u = hit?.url && unwrap(hit.url);
          const at = u && ts.isIdentifier(u) ? fn.parameters.findIndex((p) => p === declOf(cx, u)?.decl) : -1;
          if (at >= 0) hit = { ...hit, url: n.arguments[at] };
          if (hit) return;
        }
        for (const a of n.arguments) {
          const f = ts.isIdentifier(unwrap(a)) && depth < MAX_CALL_DEPTH ? functionOf(cx, a) : null;
          if (f?.body && !seen.has(f)) { seen.add(f); hit = apiCall(f.body, depth + 1, seen); if (hit) return; }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return hit;
  }
  const mentions = (node, re) => re.test(node.getText());

  // ---- CLT-01 ----
  // Why a dependency is a new value on every render, or null.
  function unstable(dep, comp) {
    const e = unwrap(dep);
    if (ts.isObjectLiteralExpression(e)) return 'an object written in the list';
    if (ts.isArrayLiteralExpression(e)) return 'an array written in the list';
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return 'a function written in the list';
    if (!ts.isIdentifier(e)) return null;
    const d = declOf(cx, e)?.decl;
    if (!d || enclosing(d) !== comp) return null;
    if (ts.isFunctionDeclaration(d)) return 'a function declared in the component';
    if (!ts.isVariableDeclaration(d) || !d.initializer) return null;
    const v = unwrap(d.initializer);
    if (ts.isObjectLiteralExpression(v)) return 'an object made in the component';
    if (ts.isArrayLiteralExpression(v)) return 'an array made in the component';
    if (ts.isArrowFunction(v) || ts.isFunctionExpression(v)) return 'a function made in the component';
    if (ts.isNewExpression(v)) return 'an object made in the component';
    return null;
  }
  function setsState(body) {
    let hit = false;
    const visit = (n) => {
      if (hit) return;
      if (ts.isIdentifier(n) && !ts.isBindingElement(n.parent)) {
        const d = declOf(cx, n)?.decl;
        const pattern = d && ts.isBindingElement(d) && ts.isArrayBindingPattern(d.parent) && d.parent.elements[1] === d ? d.parent.parent : null;
        if (pattern && ts.isVariableDeclaration(pattern) && pattern.initializer && ts.isCallExpression(unwrap(pattern.initializer)) && reactHook(unwrap(pattern.initializer), ['useState', 'useReducer'])) hit = true;
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
    return hit;
  }
  function onEffect(call) {
    const cb = functionOf(cx, call.arguments[0]);
    if (!cb?.body) return;
    stats.effects++;
    onInterval(call, cb);
    const api = apiCall(cb.body);
    if (!api) return;
    const comp = enclosing(call);
    const deps = unwrap(call.arguments[1]);
    const loops = setsState(cb.body) || !!(functionOf(cx, api.call.expression)?.body && setsState(functionOf(cx, api.call.expression).body));
    const tail = loops
      ? 'The effect also sets state, which renders the component again, so each run causes the next: the component calls the API in a loop for as long as it is on screen.'
      : 'Every render of the component, for any reason, sends the request again.';
    if (!deps) {
      found.push({ rule: 'CLT-01', node: call, issue: 'effect|no-deps', fixAt: [{ endOf: call }],
        message: `${functionName(comp) ?? 'A component'} calls the API in a useEffect with no dependency list, so the effect runs after every render (React: "your Effect will re-run after every commit"; CLT-01). ${tail}`,
        note: 'Give the effect a dependency list with the values the request really depends on: [] to load once, or the ids and filters it reads. For data fetching, a library that dedupes and caches (SWR, TanStack Query) or the framework\'s own loader does this for you (CLT-01).' });
      return;
    }
    if (!ts.isArrayLiteralExpression(deps)) return;
    for (const dep of deps.elements) {
      const why = unstable(dep, comp);
      if (!why) continue;
      const d = ts.isIdentifier(unwrap(dep)) ? declOf(cx, unwrap(dep))?.decl : null;
      found.push({ rule: 'CLT-01', node: call, issue: `effect|${dep.getText().slice(0, 40)}`, fixAt: [d ?? dep, deps],
        message: `${functionName(comp) ?? 'A component'} calls the API in a useEffect that depends on ${dep.getText()}, ${why}: a new value on every render, so the effect runs after every render (CLT-01). ${tail}`,
        note: `Depend on the values inside ${dep.getText()}, not on it: list the primitives it is built from, build it inside the effect, or wrap it in useMemo (an object or array) or useCallback (a function) with those values as its dependencies (CLT-01).` });
      return;
    }
  }

  // ---- CLT-02 ----
  const VISIBLE = /visibilityState|document\.hidden|visibilitychange/;
  function onInterval(effect, cb) {
    const visit = (n) => {
      if (ts.isCallExpression(n) && isGlobal(origin(cx, n.expression), 'setInterval') || (ts.isCallExpression(n) && ts.isPropertyAccessExpression(unwrap(n.expression)) && unwrap(n.expression).name.text === 'setInterval' && ['window', 'globalThis'].includes(unwrap(n.expression).expression.getText()))) {
        stats.intervals++;
        const fn = functionOf(cx, n.arguments[0]);
        const api = fn?.body ? apiCall(fn.body) : null;
        if (api && !mentions(cb, VISIBLE) && !mentions(fn, VISIBLE)) {
          const every = n.arguments[1]?.getText() ?? '0';
          found.push({ rule: 'CLT-02', node: n, issue: 'poll|setInterval', fixAt: [n],
            message: `${functionName(enclosing(effect)) ?? 'A component'} polls the API with setInterval every ${every} ms and never checks whether the tab is visible, so every open tab keeps asking, hidden ones included, at the same rate whatever the server answers. The load is the number of open tabs, not the number of people looking (CLT-02).`,
            note: 'Skip the request while document.visibilityState is not "visible", and refetch once on visibilitychange when the tab comes back. Slow the polling down after an error or a 429 instead of keeping the rate. SWR (refreshInterval) and TanStack Query (refetchInterval) pause in hidden tabs by default (CLT-02).' });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(cb.body);
  }

  // ---- CLT-03: hooks, their options and the endpoint they read ----
  const decided = { swr: null, 'tanstack-query': null };
  const hooks = [];
  const has = (obj, keys) => keys.find((k) => !lookup(obj, k).absent);
  function onQueryHook(call) {
    const o = origin(cx, call.expression);
    if (o.k !== 'import') return;
    const name = o.path.at(-1);
    if (o.module === 'swr' && (name === 'default' || name === 'useSWR')) {
      stats.queries++;
      const opts = evalObject(cx, call.arguments[2] ?? (call.arguments[1] && !functionOf(cx, call.arguments[1]) ? call.arguments[1] : undefined));
      const hidden = lookup(opts, 'refreshWhenHidden');
      if (!lookup(opts, 'refreshInterval').absent && hidden.value && unwrap(hidden.value).kind === ts.SyntaxKind.TrueKeyword) pollsHidden(call, hidden.node, 'SWR', 'refreshWhenHidden: true');
      hooks.push({ lib: 'swr', call, opts, url: call.arguments[0] });
    } else if (QUERY_MODULES.includes(o.module) && QUERY_HOOKS.includes(name)) {
      stats.queries++;
      const opts = evalObject(cx, call.arguments[0]);
      const hidden = lookup(opts, 'refetchIntervalInBackground');
      if (!lookup(opts, 'refetchInterval').absent && hidden.value && unwrap(hidden.value).kind === ts.SyntaxKind.TrueKeyword) pollsHidden(call, hidden.node, 'TanStack Query', 'refetchIntervalInBackground: true');
      const fn = lookup(opts, 'queryFn');
      const f = fn.value ? functionOf(cx, fn.value) : null;
      hooks.push({ lib: 'tanstack-query', call, opts, url: f?.body ? apiCall(f.body)?.url : null });
    }
  }
  function pollsHidden(call, at, lib, text) {
    found.push({ rule: 'CLT-02', node: call, issue: `poll|${lib}`, fixAt: [at],
      message: `${functionName(component(call)) ?? 'A component'} polls through ${lib} with ${text}, so every open tab keeps asking while it is hidden. The library pauses polling in hidden tabs unless this is set (CLT-02).`,
      note: `Remove ${text} unless something must be kept fresh in a tab nobody is looking at; the hook refetches when the tab is shown again (CLT-02).` });
  }
  // Whether the app sets the defaults for every hook.
  function onDefaults(n) {
    if (ts.isNewExpression(n)) {
      const o = origin(cx, n.expression);
      if (o.k === 'import' && QUERY_MODULES.includes(o.module) && o.path.at(-1) === 'QueryClient') {
        const d = lookup(evalObject(cx, n.arguments?.[0]), 'defaultOptions');
        const q = d.value ? lookup(evalObject(cx, d.value), 'queries') : { absent: true };
        if (q.value && has(evalObject(cx, q.value), REFETCH_OPTIONS['tanstack-query'])) decided['tanstack-query'] = n;
      }
    }
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName)) {
      const o = origin(cx, n.tagName);
      if (o.k === 'import' && o.module === 'swr' && o.path.at(-1) === 'SWRConfig') {
        const value = n.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'value');
        const e = value?.initializer && ts.isJsxExpression(value.initializer) ? value.initializer.expression : null;
        if (e && has(evalObject(cx, e), REFETCH_OPTIONS.swr)) decided.swr = n;
      }
    }
  }
  // '/api/orders/${id}?x=1' against 'GET /api/orders/:id'.
  function handlerFor(url) {
    const e = url && unwrap(url);
    let text = null;
    if (e && ts.isStringLiteralLike(e)) text = e.text;
    else if (e && ts.isTemplateExpression(e)) text = e.head.text + e.templateSpans.map((s) => `\u0000${s.literal.text}`).join('');
    if (!text || !text.startsWith('/')) return null;
    const parts = text.split('?')[0].split('/').filter(Boolean);
    return H.handlers.find((h) => {
      if (!h.endpoint || !['GET', null].includes(h.endpoint.method)) return false;
      const want = h.endpoint.route.split('/').filter(Boolean);
      return want.length === parts.length && (!want.length || want.some((w) => !w.startsWith(':'))) && want.every((w, i) => w.startsWith(':') || w === parts[i] || parts[i].includes('\u0000') && parts[i].replace(/\u0000/g, '') === '');
    }) ?? null;
  }
  const reads = new Map();
  const dbReads = (h) => reads.get(h) ?? 0;

  // ---- CLT-04 ----
  function onSocket(n) {
    if (!isGlobal(origin(cx, n.expression), 'WebSocket')) return;
    stats.sockets++;
    const connect = enclosing(n);
    const scope = connect ? enclosing(connect) ?? connect.getSourceFile() : n.getSourceFile();
    const isConnect = (e) => { const f = functionOf(cx, e); return !!connect && (f === connect || (!!f?.body && calls(f.body))); };
    const calls = (body) => { let hit = false; const v = (x) => { if (hit) return; if (ts.isCallExpression(x) && functionOf(cx, x.expression) === connect) hit = true; ts.forEachChild(x, v); }; v(body); return hit; };
    const judge = (handler) => {
      const fn = functionOf(cx, handler);
      if (!fn?.body) return;
      const visit = (x) => {
        if (ts.isCallExpression(x)) {
          const timer = isGlobal(origin(cx, x.expression), 'setTimeout') && x.arguments[0] && isConnect(x.arguments[0]);
          const direct = functionOf(cx, x.expression) === connect;
          if ((timer || direct) && !mentions(timer ? x : fn, /Math\.random|getRandomValues/)) {
            const delay = timer ? x.arguments[1]?.getText() ?? '0' : null;
            found.push({ rule: 'CLT-04', node: x, issue: 'reconnect', fixAt: [x],
              message: `${functionName(component(n)) ?? 'The client'} reconnects its WebSocket ${delay === null ? 'at once' : `after a fixed ${delay} ms`} when the connection closes, with nothing random in the delay. When the server restarts or a deploy drops the connections, every open client comes back at the same moment, and again at the same moment each time that fails (CLT-04).`,
              note: 'Wait longer after each failed attempt, up to a cap, and multiply the wait by a random factor so that clients spread out: for example Math.min(30_000, 500 * 2 ** attempt) * (0.5 + Math.random()). Reset the attempt count when a connection opens (CLT-04, RTY-03).' });
            return;
          }
        }
        ts.forEachChild(x, visit);
      };
      visit(fn.body);
    };
    const visit = (x) => {
      if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(unwrap(x.left)) && ['onclose', 'onerror'].includes(unwrap(x.left).name.text)) judge(x.right);
      if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(unwrap(x.expression)) && unwrap(x.expression).name.text === 'addEventListener' && x.arguments[0] && ts.isStringLiteralLike(unwrap(x.arguments[0])) && ['close', 'error'].includes(unwrap(x.arguments[0]).text)) judge(x.arguments[1]);
      ts.forEachChild(x, visit);
    };
    visit(connect?.body ?? scope);
  }

  for (const rel of rels) {
    perFile(gaps, rel, () => {
      const visit = (n) => {
        if (ts.isCallExpression(n)) {
          if (reactHook(n, EFFECTS)) onEffect(n);
          onQueryHook(n);
          const d = dbCall(n);
          if (d) for (const h of H.reach(n)) reads.set(h, dbReads(h) + 1);
        }
        if (ts.isNewExpression(n)) onSocket(n);
        onDefaults(n);
        ts.forEachChild(n, visit);
      };
      visit(cx.sourceFile(rel));
    });
  }
  for (const q of hooks) {
    if (decided[q.lib]) { stats.skipped.defaultsSet = (stats.skipped.defaultsSet ?? 0) + 1; continue; }
    if (has(q.opts, REFETCH_OPTIONS[q.lib]) || q.opts.entries.some((e) => e.open)) continue;
    const h = handlerFor(q.url);
    if (!h) { stats.skipped.endpointNotFound = (stats.skipped.endpointNotFound ?? 0) + 1; continue; }
    const n = dbReads(h);
    if (!n) { stats.skipped.endpointReadsNothing = (stats.skipped.endpointReadsNothing ?? 0) + 1; continue; }
    const hl = lineOf(h.fn);
    found.push({ rule: 'CLT-03', node: q.call, issue: `defaults|${h.label}`, fixAt: [q.call], endpoint: h.endpoint,
      message: `${functionName(component(q.call)) ?? 'A component'} reads ${h.label} through ${q.call.expression.getText()} with the library's refetch defaults: ${DEFAULTS[q.lib]}. The handler (${hl.file}:${hl.line}) makes ${n} database call${n > 1 ? 's' : ''} each time, so one visitor costs many of them as they switch tabs and move between pages (CLT-03).`,
      note: q.lib === 'swr'
        ? 'Decide how fresh this data must be and say so: dedupingInterval for how long one answer serves every component, revalidateOnFocus: false where a tab switch need not refetch, or the same in <SWRConfig value={...}> for every hook (CLT-03).'
        : 'Decide how fresh this data must be and say so: staleTime for how long an answer counts as fresh (no refetch on mount, focus or reconnect within it), or refetchOnWindowFocus: false, on the hook or in the QueryClient\'s defaultOptions.queries for every hook (CLT-03).' });
  }

  const counts = new Map();
  const findings = found.map((f) => {
    const loc = locOf(f.node);
    const fp = fingerprint(CHECK, `${loc.file}#${loc.symbol ?? '<module>'}`, f.issue);
    const n = (counts.get(fp) ?? 0) + 1;
    counts.set(fp, n);
    const places = [...new Map(f.fixAt.map((x) => (x.endOf ? { file: relOf(x.endOf.getSourceFile().fileName), line: x.endOf.getSourceFile().getLineAndCharacterOfPosition(x.endOf.end).line + 1 } : lineOf(x))).map((l) => [`${l.file}:${l.line}`, l])).values()];
    return finding({
      specialist: 'erlang',
      check: CHECK,
      severity: 'warning',
      fingerprint: n === 1 ? fp : `${fp}|${n}`,
      message: f.message,
      detection: ['static'],
      rules: [f.rule],
      where: { locations: [loc], ...(f.endpoint ? { endpoints: [f.endpoint] } : {}) },
      extension: { strength: STRENGTH[f.rule], fix: { kind: 'guided', locations: places, note: f.note } },
    });
  });
  return { findings, run: stats, incomplete: gaps };
}
