// What keeps a finding from being called a problem: the fact holds, but
// nothing in the code shows that a request pays for it, or that it grows. The
// finding stays in the report as info, with what is left to check by hand.

import { ts } from './program.js';
import { unwrap, nameOf } from './resolve.js';
import { functionOf, reachFrom } from './handlers.js';
import { relOf } from './program.js';

export function byHand(f, why) {
  if (f.severity === 'info') return f;
  return { ...f, severity: 'info', message: `Check by hand: ${f.message} This is not counted as a problem: ${why}.`, erlang: { ...f.erlang, byHand: { why } } };
}

// Checks whose reports readers found true and yet never worth acting on: what
// decides is not in the code. One leaves this list when a set nobody tuned on
// shows it to be right (docs/known-limits.md).
export const TURNED_DOWN = {
  'no-load-shedding': 'whether a cap is needed depends on what the app runs on and how much it is asked, and the code shows neither',
  'memory-growth': 'how fast it grows depends on how many different entries there ever are, and the code does not show that',
  'per-row-writes': 'how many rows one request writes decides whether it matters, and the code does not show that',
  'cold-start': 'only the first request after a start waits, and the code does not show for how long',
};

const isClient = (sf) => sf.statements.some((st) => ts.isExpressionStatement(st) && ts.isStringLiteralLike(st.expression) && st.expression.text === 'use client');
const hasModifier = (st, kind) => ts.canHaveModifiers(st) && !!ts.getModifiers(st)?.some((m) => m.kind === kind);

// What runs where no request waits for it: a visitor's browser, or a script
// that somebody starts. Null where the code does not say so.
export function notServed(cx, rel, H) {
  const sf = cx.sourceFile(rel);
  if (/(?:^|\/)(?:scripts?|tools?|bin|cli|examples?|seeds?|migrations?|benchmarks?)\//.test(rel) || /^#!/.test(sf.text)) return 'a script somebody starts';
  if (isClient(sf) || /\.(?:vue|svelte)$/.test(rel) || /(?:^|\/)(?:hooks|components|stores?|composables|client|frontend|public)\//.test(rel) && !H.handlers.some((h) => relOf(h.fn.getSourceFile().fileName) === rel)) return 'code of the browser\'s';
  if (/\bfrom\s+['"](?:react-dom|react-native|expo[\w-]*|@tanstack\/react-query|swr|zustand)\b|\b(?:use(?:State|Effect|Query|Mutation)|localStorage\.|document\.|window\.)/.test(sf.text)) return 'code of the browser\'s';
  return null;
}

// Whether a request waits for the code at a node: a handler reaches it, or a
// page Next.js renders on the server does. A component of the browser's does
// not count: what it waits for holds up one visitor.
export function waitedFor(cx, rels, H) {
  const starts = [];
  for (const rel of rels) {
    const app = /(?:^|\/)app\/(?:.*\/)?(?:page|layout|template|default|not-found)\.[jt]sx?$/.test(rel);
    const pages = /(?:^|\/)pages\/.*\.[jt]sx?$/.test(rel);
    const sf = cx.sourceFile(rel);
    const actions = sf.statements.some((st) => ts.isExpressionStatement(st) && ts.isStringLiteralLike(st.expression) && st.expression.text === 'use server');
    if (!app && !pages && !actions || isClient(sf)) continue;
    for (const st of sf.statements) {
      const exported = hasModifier(st, ts.SyntaxKind.ExportKeyword);
      const named = (n) => actions || app && n === 'generateMetadata' || pages && n === 'getServerSideProps';
      if (ts.isExportAssignment(st)) { if (app) starts.push(functionOf(cx, st.expression)); } else if (exported && ts.isFunctionDeclaration(st)) { if (app && hasModifier(st, ts.SyntaxKind.DefaultKeyword) || named(st.name?.text)) starts.push(st); } else if (exported && ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (named(nameOf(d.name))) starts.push(functionOf(cx, d.initializer));
    }
  }
  const rendered = reachFrom(cx, starts.filter(Boolean).map((fn) => [fn, 'page']), (fn) => !isClient(fn.getSourceFile()));
  return (node) => {
    if (H.reach(node).length) return true;
    for (let n = node; n; n = n.parent) if (rendered.has(n)) return true;
    return false;
  };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PREPARES = /(?:^|\/)(?:scripts?|migrations?|seeds?|seeders?)\/|(?:^|[/.-])seed(?:er|s)?\.[cm]?[jt]s$/;

// Whether the app itself adds rows to a table, by any of its names. What only
// a seed or a migration fills does not grow with use.
export function addsTo(files, names) {
  const any = [...new Set(names.filter(Boolean))].map(escape).join('|');
  if (!any) return true;
  const adds = new RegExp(`\\.(?:${any})\\s*\\.\\s*(?:create|createMany|createManyAndReturn|upsert)\\b|\\b(?:${any})\\s*:\\s*\\{\\s*(?:create|connectOrCreate|upsert)\\b|\\binto\\s+["\`]?(?:\\w+["\`]?\\.["\`]?)?(?:${any})\\b|\\bfrom\\(\\s*['"\`](?:${any})['"\`]\\s*\\)\\s*\\.\\s*(?:insert|upsert)\\b|\\binsert\\(\\s*(?:\\w+\\.)?(?:${any})\\s*\\)`, 'i');
  for (const [rel, text] of files) if (!PREPARES.test(rel) && adds.test(text)) return true;
  return false;
}

const camel = (c) => c.replace(/_+(\w)/g, (_, x) => x.toUpperCase());
const snake = (c) => c.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

// Whether any query looks rows of a table up by a column, in whichever way
// the project asks its database: SQL, Prisma, supabase-js or a query builder.
// Read from the text, as Erlang follows only some of them.
export function looksUp(files, tables, column) {
  const cols = [...new Set([column, camel(column), snake(column)])].map(escape).join('|');
  const names = [...new Set(tables.filter(Boolean).flatMap((t) => [t, camel(t), snake(t), t[0].toLowerCase() + t.slice(1)]))].map(escape).join('|');
  const asked = new RegExp(`\\b(?:eq|inArray)\\(\\s*(?:\\w+\\.)*(?:${names})\\.(?:${cols})\\b|\\.(?:${names})\\s*\\.\\s*(?:find\\w*|count|aggregate|groupBy|updateMany|deleteMany)\\(\\s*\\{[^;]{0,200}?\\bwhere\\s*:\\s*\\{[^;}]{0,200}?\\b(?:${cols})\\b|\\bfrom\\(\\s*['"\`](?:${names})['"\`]\\s*\\)[^;]{0,300}?\\.(?:eq|in|match)\\(\\s*(?:\\{\\s*)?['"\`]?(?:${cols})\\b|\\b(?:from|join|update)\\s+["\`]?(?:\\w+["\`]?\\.["\`]?)?(?:${names})\\b[^;]{0,400}?\\b(?:where|on|and)\\b[^;]{0,200}?\\b(?:${cols})["\`]?\\s*(?:=|in\\b)`, 'i');
  // Its rows loaded along with their parent: include: { comments: true }, with:
  // { comments: ... }, select('*, comments(*)').
  const along = new RegExp(`\\b(?:include|with|select)\\s*:\\s*\\{[^;]{0,400}?\\b(?:${names})(?:s|es)?\\s*:\\s*(?:true\\b|\\{)|\\.select\\(\\s*['"\`][^)]{0,400}?\\b(?:${names})(?:s|es)?(?:!\\w+)?\\s*\\(`, 'i');
  for (const text of files.values()) if (asked.test(text) || along.test(text)) return true;
  return false;
}

// Whether code runs once for each of many: in a loop, a callback over a list,
// or a function that calls itself.
const EACH = new Set(['map', 'forEach', 'filter', 'flatMap', 'reduce', 'some', 'every', 'find', 'findIndex', 'sort']);
export function repeated(cx, node) {
  for (let n = node, p = node.parent; p; n = p, p = p.parent) {
    if ((ts.isForStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.statement === n) return true;
    if (!ts.isFunctionLike(n)) continue;
    if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(unwrap(p.expression)) && EACH.has(unwrap(p.expression).name.text)) return true;
    let self = false;
    const visit = (x) => { if (self) return; if (ts.isCallExpression(x) && functionOf(cx, x.expression) === n) self = true; ts.forEachChild(x, visit); };
    if (n.body) visit(n.body);
    return self;
  }
  return false;
}
