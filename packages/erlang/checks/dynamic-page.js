// dynamic-page (RND-01 to RND-03; fixture L20): Next.js App Router pages that
// are rendered again for every visitor when nothing on them depends on the
// visitor. A static page is rendered once at build time and served from a
// cache; a dynamic one costs a render, and its data reads, per request.
// Static: reads source, runs nothing.
//
// Read: app/**/page and app/**/layout files (also under src/), and the
// components and functions they render or call, through JSX and calls, up
// to MAX_REACH deep. A file marked 'use client' is not followed: it cannot
// read the request on the server.
//
// "Reads the request" means, anywhere in that tree: cookies() or headers()
// from next/headers, connection() from next/server, the page's searchParams
// prop, or a session read from an auth library (AUTH_MODULES, an imported
// function named in AUTH_FUNCTIONS, or a call of a session reader the
// project's own module destructured from an auth library's call, as next-auth
// 5's `export const { auth } = NextAuth(...)`), which reads cookies where
// Erlang cannot see. Only a call is a read: importing the reader, or passing
// it on, is not.
//
// Reported, as warnings:
//   - RND-01: a layout whose tree reads the request, when pages under it
//     read nothing from the request themselves. The layout is part of every
//     route below it, so it makes each of them dynamic.
//   - RND-02: a fetch with cache: 'no-store' or next: { revalidate: 0 } in
//     the tree of a page that does not read the request. It makes the page
//     dynamic and refetches on every visit.
//   - RND-03: export const dynamic = 'force-dynamic' or revalidate = 0 on a
//     page or layout whose tree does not read the request.
// Fixes are guided: where the read belongs, and how stale a page may be, are
// the owner's to say.
//
// Not judged: a project whose next.config enables cacheComponents, where
// these exports are removed and a request read no longer makes the whole
// route dynamic; the Pages Router; route handlers.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ts, build, position, relOf } from '../lib/program.js';
import { unwrap, origin, evalObject, lookup, isGlobal, isZero, symbolAt } from '../lib/resolve.js';
import { readSources } from '../lib/sources.js';
import { perFile } from '../lib/isolate.js';
import { functionOf } from '../lib/handlers.js';
import { finding, fingerprint } from '../core/finding.js';

export const CHECK = 'dynamic-page';
const STRENGTH = { 'RND-01': 'SHOULD', 'RND-02': 'SHOULD', 'RND-03': 'SHOULD' };
const MAX_REACH = 6;
const NAMED = 5;
export const REQUEST_APIS = ['cookies', 'headers', 'connection'];
export const AUTH_MODULES = ['next-auth', '@auth/nextjs', '@clerk/nextjs', '@clerk/nextjs/server', '@supabase/ssr', '@supabase/auth-helpers-nextjs', 'iron-session', 'better-auth', 'lucia', '@kinde-oss/kinde-auth-nextjs/server', '@workos-inc/authkit-nextjs'];
export const AUTH_FUNCTIONS = ['auth', 'getServerSession', 'getSession', 'currentUser', 'getUser', 'getCurrentUser'];
const CONFIGS = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'];

const routeOf = (rel) => {
  const dir = rel.replace(/^(?:src\/)?app\/?/, '').replace(/\/?(?:page|layout)\.[cm]?[jt]sx?$/, '');
  const parts = dir.split('/').filter((p) => p && !/^\(.*\)$/.test(p) && !p.startsWith('@'));
  return `/${parts.join('/')}`;
};

export function run(root) {
  const { files, gaps } = readSources(root);
  const rels = [...files.keys()].sort();
  const pages = rels.filter((r) => /^(?:src\/)?app\/(?:.*\/)?page\.[cm]?[jt]sx?$/.test(r));
  const layouts = rels.filter((r) => /^(?:src\/)?app\/(?:.*\/)?layout\.[cm]?[jt]sx?$/.test(r));
  const stats = { files: files.size, pages: pages.length, layouts: layouts.length, skipped: {} };
  if (!pages.length) return { findings: [], run: stats, incomplete: gaps };
  for (const c of CONFIGS) {
    const at = join(root, c);
    if (existsSync(at) && /\bcacheComponents\s*:\s*true\b/.test(readFileSync(at, 'utf8'))) {
      stats.skipped.cacheComponents = pages.length;
      stats.notes = [`${c} enables cacheComponents: under that model a request read no longer makes a whole route dynamic, and the dynamic and revalidate exports are removed, so dynamic-page judges nothing here.`];
      return { findings: [], run: stats, incomplete: gaps };
    }
  }
  const cx = { ...build(files), files };

  const isClient = (sf) => sf.statements.some((st) => ts.isExpressionStatement(st) && ts.isStringLiteralLike(st.expression) && st.expression.text === 'use client');
  const lineOf = (node) => ({ file: relOf(node.getSourceFile().fileName), line: position(node).line });

  // next-auth 5 and its kin hand the session reader back from a call in the
  // project's own module: `export const { auth } = NextAuth(...)`. The module
  // an origin's binding was destructured from, when it is an auth library and
  // the property is a session reader; found through the import, so the name
  // the page gives it does not matter.
  const readerFrom = (o) => {
    if (o.k !== 'local' || !ts.isBindingElement(o.decl) || !ts.isObjectBindingPattern(o.decl.parent)) return null;
    const key = o.decl.propertyName ?? o.decl.name;
    const made = o.decl.parent.parent;
    if (!ts.isIdentifier(key) || !AUTH_FUNCTIONS.includes(key.text) || !ts.isVariableDeclaration(made) || !made.initializer) return null;
    const call = unwrap(made.initializer);
    if (!ts.isCallExpression(call)) return null;
    const lib = origin(cx, call.expression);
    return lib.k === 'import' && AUTH_MODULES.includes(lib.module) ? lib.module : null;
  };

  // A file's facts: what its default export's tree reads from the request,
  // its uncached fetches, and its dynamic and revalidate exports.
  const facts = new Map();
  function factsOf(rel) {
    if (facts.has(rel)) return facts.get(rel);
    const f = { reads: [], uncached: [], forced: [] };
    facts.set(rel, f);
    perFile(gaps, rel, () => {
      const sf = cx.sourceFile(rel);
      let entry = null;
      for (const st of sf.statements) {
        const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) ?? [] : [];
        const exported = mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (exported && mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) && ts.isFunctionDeclaration(st)) entry = st;
        if (ts.isExportAssignment(st) && !st.isExportEquals) entry = functionOf(cx, st.expression) ?? entry;
        if (exported && ts.isVariableStatement(st)) {
          for (const d of st.declarationList.declarations) {
            if (!ts.isIdentifier(d.name) || !d.initializer) continue;
            const v = unwrap(d.initializer);
            if (d.name.text === 'dynamic' && ts.isStringLiteralLike(v) && v.text === 'force-dynamic') f.forced.push({ node: d, text: "dynamic = 'force-dynamic'" });
            if (d.name.text === 'revalidate' && ts.isNumericLiteral(v) && Number(v.text) === 0) f.forced.push({ node: d, text: 'revalidate = 0' });
          }
        }
      }
      if (!entry) return;
      const props = entry.parameters[0];
      if (props && /\bsearchParams\b/.test(props.getText())) f.reads.push({ node: props, text: 'the searchParams prop' });
      const seen = new Set();
      const walk = (fn, depth) => {
        if (seen.has(fn) || depth > MAX_REACH || isClient(fn.getSourceFile())) return;
        seen.add(fn);
        const visit = (n) => {
          if (ts.isCallExpression(n)) {
            const o = origin(cx, n.expression);
            const name = o.k === 'import' ? o.path.at(-1) : null;
            if (o.k === 'import' && (['next/headers', 'next/server'].includes(o.module) && REQUEST_APIS.includes(name))) f.reads.push({ node: n, text: `${name}()` });
            else if (o.k === 'import' && (AUTH_MODULES.includes(o.module) || AUTH_FUNCTIONS.includes(name)) && !functionOf(cx, n.expression)) f.reads.push({ node: n, text: `${n.expression.getText()}() from ${o.module}`, auth: true });
            else if (readerFrom(o)) f.reads.push({ node: n, text: `${n.expression.getText()}() from ${readerFrom(o)}, through ${relOf(o.decl.getSourceFile().fileName)}`, auth: true });
            else if (isGlobal(o, 'fetch')) {
              const opts = evalObject(cx, n.arguments[1]);
              const cache = lookup(opts, 'cache');
              const next = lookup(opts, 'next');
              const reval = next.value ? lookup(evalObject(cx, next.value), 'revalidate') : { absent: true };
              if (cache.value && ts.isStringLiteralLike(unwrap(cache.value)) && unwrap(cache.value).text === 'no-store') f.uncached.push({ node: n, at: cache.node, text: "cache: 'no-store'" });
              else if (reval.value && isZero(reval.value)) f.uncached.push({ node: n, at: reval.node, text: 'next: { revalidate: 0 }' });
            }
            const callee = functionOf(cx, n.expression);
            if (callee?.body) walk(callee, depth + 1);
          }
          if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
            const c = ts.isIdentifier(n.tagName) || ts.isPropertyAccessExpression(n.tagName) ? functionOf(cx, n.tagName) : null;
            if (c?.body) walk(c, depth + 1);
          }
          ts.forEachChild(n, visit);
        };
        if (fn.body) visit(fn.body);
      };
      walk(entry, 0);
    });
    return f;
  }

  const dirOf = (rel) => rel.replace(/\/?[^/]+$/, '');
  const under = (layout) => pages.filter((p) => { const d = dirOf(layout); return d === dirOf(p) || p.startsWith(`${d}/`); });
  const layoutsOf = (page) => layouts.filter((l) => under(l).includes(page));
  const readsRequest = (page) => factsOf(page).reads.length > 0 || layoutsOf(page).some((l) => factsOf(l).reads.length > 0);
  const list = (items) => (items.length > NAMED ? `${items.slice(0, NAMED).join(', ')} and ${items.length - NAMED} more` : items.join(', '));

  const found = [];
  const add = (rule, node, issue, message, fixNode, note) => {
    const p = position(ts.isCallExpression(node) ? node.expression : node);
    const symbol = ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) ? node.name.text : symbolAt(node);
    found.push({ rule, issue, message, loc: { file: relOf(node.getSourceFile().fileName), line: p.line, column: p.column, ...(symbol ? { symbol } : {}) }, fix: { kind: 'guided', locations: [lineOf(fixNode ?? node)], note } });
  };

  for (const layout of layouts) {
    const f = factsOf(layout);
    const all = under(layout);
    const own = f.reads.filter((r) => !r.auth);
    if (own.length && all.length) {
      const quiet = all.filter((p) => !factsOf(p).reads.length && !layoutsOf(p).some((l) => l !== layout && factsOf(l).reads.length));
      if (quiet.length) {
        const r = own[0];
        const where = lineOf(r.node);
        add('RND-01', r.node, `layout:${layout}`,
          `The layout ${layout} reads the request (${r.text}${where.file === layout ? '' : `, in ${where.file}`}), and a layout is part of every route under it, so all ${all.length} page${all.length > 1 ? 's' : ''} below it ${all.length > 1 ? 'are' : 'is'} rendered again for every visitor. ${quiet.length} of them read${quiet.length > 1 ? '' : 's'} nothing from the request ${quiet.length > 1 ? 'themselves' : 'itself'} and could be built once and served from a cache: ${list(quiet.map(routeOf))} (RND-01).`,
          r.node,
          'Move the read out of the layout and into the one component that needs it: a client component that reads the cookie in the browser, a page or a nested layout for the routes that are per-visitor, or middleware for a redirect. The pages that read nothing from the request are then static again (RND-01).');
      }
    }
  }
  for (const rel of [...pages, ...layouts]) {
    const f = factsOf(rel);
    const scope = pages.includes(rel) ? [rel] : under(rel);
    if (!scope.length || scope.some(readsRequest) || f.reads.length) { if (f.forced.length || f.uncached.length) stats.skipped.readsRequest = (stats.skipped.readsRequest ?? 0) + 1; continue; }
    const what = pages.includes(rel) ? `the page ${routeOf(rel)}` : `the ${scope.length} page${scope.length > 1 ? 's' : ''} under it`;
    for (const x of f.forced) {
      add('RND-03', x.node, `forced:${rel}`,
        `${rel} exports ${x.text}, so ${what} ${scope.length > 1 && !pages.includes(rel) ? 'are' : 'is'} rendered for every visitor, and nothing in ${scope.length > 1 && !pages.includes(rel) ? 'their' : 'its'} tree reads the request: no cookies, headers or search parameters, and no session. Every visitor gets the same page, at the cost of a render and its data reads each time (RND-03).`,
        x.node,
        'If the page must only be fresh, not per-visitor, give it a period instead: export const revalidate = N renders it at most once every N seconds, and revalidatePath or revalidateTag refresh it when the data changes. If nothing on it changes between deploys, drop the export (RND-03, RND-02).');
    }
    if (f.forced.length) continue;
    for (const x of f.uncached) {
      const where = lineOf(x.node);
      add('RND-02', x.node, `uncached:${rel}`,
        `${pages.includes(rel) ? `The page ${routeOf(rel)} fetches` : `The layout ${rel} fetches`} with ${x.text}${where.file === rel ? '' : ` (${where.file}:${where.line})`}, which makes the route dynamic: it is rendered, and the data fetched, for every visitor. Nothing else in the tree reads the request, so every visitor gets the same data (RND-02).`,
        x.at,
        'Give the data a lifetime in place of no cache at all: next: { revalidate: N } on the fetch keeps it for N seconds, and revalidateTag refreshes it when it changes. The page is then built once per period, not once per visit (RND-02).');
    }
  }

  const counts = new Map();
  const findings = found.map((f) => {
    const fp = fingerprint(CHECK, f.issue);
    const n = (counts.get(fp) ?? 0) + 1;
    counts.set(fp, n);
    return finding({
      specialist: 'erlang',
      check: CHECK,
      severity: 'warning',
      fingerprint: n === 1 ? fp : `${fp}|${n}`,
      message: f.message,
      detection: ['static'],
      rules: [f.rule],
      where: { locations: [f.loc] },
      extension: { strength: STRENGTH[f.rule], fix: f.fix },
    });
  });
  return { findings, run: stats, incomplete: gaps };
}
