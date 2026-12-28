// Drizzle: the tables a project declares in TypeScript, and the queries built
// on them. A query is known by the table it names and not by its client, which
// apps hand around in too many ways to follow: a context, a class, a factory.

import { ts } from './program.js';
import { unwrap, declOf, nameOf, origin, evalObject, lookup } from './resolve.js';

const MAKES = /^(pg|sqlite|mysql|singlestore)Table$/;
const TYPES_LOW = new Set(['boolean', 'pgEnum', 'mysqlEnum']);
const FIRST = new Set(['select', 'selectDistinct', 'selectDistinctOn', 'insert', 'update', 'delete']);
const AGGREGATES = new Set(['count', 'countDistinct', 'sum', 'sumDistinct', 'avg', 'avgDistinct', 'min', 'max']);
const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

// A table as lib/schema.js gives one, its columns by their names in the
// database, with prop, the name in the code, and props, a Map from a column's
// name in the code to its name in the database.
export function drizzle(cx, rels) {
  const byDecl = new Map();
  const byProp = new Map();
  for (const rel of rels) {
    const sf = cx.sourceFile(rel);
    if (!/drizzle-orm/.test(sf.text)) continue;
    for (const st of sf.statements) if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
      const t = ts.isIdentifier(d.name) && d.initializer && tableOf(d, rel);
      if (t) { byDecl.set(d, t); byProp.set(t.prop, byProp.has(t.prop) ? null : t); }
    }
  }
  for (const [d, t] of byDecl) links(d, t);

  function tableOf(d, rel) {
    const call = unwrap(d.initializer);
    if (!ts.isCallExpression(call)) return null;
    const callee = unwrap(call.expression);
    const o = origin(cx, callee);
    // pgSchema('app').table(...) and pgTableCreator(...) as well.
    const kind = o.k === 'import' && /^drizzle-orm\//.test(o.module) ? o.module.match(/^drizzle-orm\/(pg|sqlite|mysql|singlestore)-core/)?.[1] : null;
    const made = ts.isIdentifier(callee) && MAKES.test(callee.text) || /(?:Table|\.table)$/.test(callee.getText());
    const name = unwrap(call.arguments[0]);
    const cols = unwrap(call.arguments[1]);
    if (!made || !name || !ts.isStringLiteralLike(name) || !cols || !ts.isObjectLiteralExpression(cols)) return null;
    const at = (n) => { const p = sf(n).getLineAndCharacterOfPosition(n.getStart()); return { line: p.line + 1, column: p.character + 1 }; };
    const t = { name: name.text.toLowerCase(), kind: 'drizzle', dialect: kind ?? callee.getText().match(/(pg|sqlite|mysql|singlestore)/)?.[1] ?? 'pg', prop: d.name.text, file: rel, ...at(d.name), columns: new Map(), props: new Map(), indexes: [], fks: [], policies: [] };
    for (const p of cols.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const steps = chainOf(p.initializer);
      if (!steps.length) continue;
      const said = unwrap(steps[0].args[0]);
      const sql = (said && ts.isStringLiteralLike(said) ? said.text : snake(nameOf(p.name))).toLowerCase();
      t.props.set(nameOf(p.name), sql);
      t.columns.set(sql, { type: steps[0].name, ...at(p), low: TYPES_LOW.has(steps[0].name) || /enum/i.test(steps[0].name) || steps[0].args[1] && /\bmode:\s*['"]boolean|\benum:/.test(steps[0].args[1].getText()) });
      if (steps.some((s) => s.name === 'primaryKey' || s.name === 'unique')) t.indexes.push({ cols: [sql], unique: true, file: rel, line: at(p).line });
    }
    return t;
  }
  // What names another table has to wait until every table is known.
  function links(d, t) {
    const [, cols, extra] = unwrap(d.initializer).arguments;
    for (const p of unwrap(cols).properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const to = chainOf(p.initializer).find((s) => s.name === 'references');
      const target = to && column(unwrap(unwrap(to.args[0])?.body));
      if (target) t.fks.push({ cols: [t.props.get(nameOf(p.name))], ref: target.table.name, file: t.file, ...place(p) });
    }
    const body = extra && ts.isFunctionLike(unwrap(extra)) ? unwrap(extra) : null;
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        const steps = chainOf(n);
        const first = steps[0]?.name;
        const own = (list) => list.map((a) => { a = unwrap(a); return ts.isPropertyAccessExpression(a) ? t.props.get(a.name.text) ?? null : `expr:${a.getText()}`; }).filter(Boolean);
        const line = place(n).line;
        const on = steps.find((s) => s.name === 'on' || s.name === 'using');
        if (/^(?:unique)?index$/i.test(first ?? '') && on) { const cols = own(on.name === 'using' ? [...on.args].slice(1) : [...on.args]); if (cols.length) t.indexes.push({ cols, unique: first !== 'index', file: t.file, line }); return; }
        if (first === 'unique' && on) { t.indexes.push({ cols: own([...on.args]), unique: true, file: t.file, line }); return; }
        if (first === 'primaryKey') {
          const o = unwrap(steps[0].args[0]);
          const listed = o && ts.isObjectLiteralExpression(o) ? unwrap(lookup(evalObject(cx, o), 'columns').value) : null;
          const cols = own(listed && ts.isArrayLiteralExpression(listed) ? [...listed.elements] : [...steps[0].args]);
          if (cols.length) t.indexes.push({ cols, unique: true, file: t.file, line });
          return;
        }
        if (first === 'foreignKey') {
          const o = evalObject(cx, steps[0].args[0]);
          const [mine, theirs] = ['columns', 'foreignColumns'].map((k) => unwrap(lookup(o, k).value)).map((v) => (v && ts.isArrayLiteralExpression(v) ? [...v.elements] : []));
          const target = theirs[0] && column(unwrap(theirs[0]));
          if (mine.length && target) t.fks.push({ cols: own(mine), ref: target.table.name, file: t.file, ...place(n) });
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    if (body?.body) visit(body.body);
  }

  // The table an expression names, as itself, schema.users or an alias of it.
  function table(e, depth = 0) {
    e = unwrap(e);
    if (!e || depth > 4) return null;
    if (ts.isPropertyAccessExpression(e)) {
      const s = cx.checker.getSymbolAtLocation(e.name);
      const real = s && s.flags & ts.SymbolFlags.Alias ? cx.checker.getAliasedSymbol(s) : s;
      return byDecl.get(real?.valueDeclaration) ?? (ts.isIdentifier(unwrap(e.expression)) && /schema|tables?/i.test(e.expression.getText()) ? byProp.get(e.name.text) ?? null : null);
    }
    if (!ts.isIdentifier(e)) return null;
    const d = declOf(cx, e)?.decl;
    if (byDecl.has(d)) return byDecl.get(d);
    if (d && ts.isVariableDeclaration(d) && d.initializer) { const c = unwrap(d.initializer); return ts.isCallExpression(c) ? /alias/i.test(c.expression.getText()) ? table(c.arguments[0], depth + 1) : null : table(c, depth + 1); }
    return null;
  }
  // { table, col } of users.email, its name in the database.
  function column(e, rows = null) {
    e = unwrap(e);
    if (!e || !ts.isPropertyAccessExpression(e)) return null;
    const t = table(e.expression) ?? rows;
    const col = t?.props.get(e.name.text);
    return col ? { table: t, col } : null;
  }

  // A whole chain, matched at its last call only: { steps, table, method }.
  function query(n) {
    if (!byDecl.size || !ts.isCallExpression(n)) return null;
    const up = n.parent;
    if (up && ts.isPropertyAccessExpression(up) && up.expression === n && ts.isCallExpression(up.parent) && up.parent.expression === up && !/^(?:then|catch|finally)$/.test(up.name.text)) return null;
    const steps = chainOf(n);
    const i = steps.findIndex((s) => FIRST.has(s.name));
    // A part of another query, which runs where that one does.
    if (/^(?:as|toSQL|prepare|getSQL)$/.test(steps.at(-1)?.name ?? '') || inside(n)) return null;
    if (i >= 0) {
      const own = steps.slice(i);
      const by = own[0].name.startsWith('select') ? own.find((s) => s.name === 'from') : own[0];
      const t = by && table(by.args[0]);
      return t ? { steps: own, table: t, method: own[0].name.startsWith('select') ? 'select' : own[0].name, write: !own[0].name.startsWith('select') } : null;
    }
    const last = steps.at(-1);
    if (!last || !/^find(?:Many|First)$/.test(last.name)) return null;
    const model = unwrap(last.callee.expression);
    if (!ts.isPropertyAccessExpression(model) || !ts.isPropertyAccessExpression(unwrap(model.expression)) || unwrap(model.expression).name.text !== 'query') return null;
    const t = byProp.get(model.name.text);
    return t ? { steps: [last], table: t, method: last.name, write: false } : null;
  }
  const inside = (n) => {
    const p = n.parent;
    if (!p || !ts.isCallExpression(p) || !p.arguments.includes(n)) return false;
    const c = unwrap(p.expression);
    return ts.isIdentifier(c) && /^(?:inArray|notInArray|exists|notExists|eq|union|unionAll|intersect|except|from)$/.test(c.text) || ts.isPropertyAccessExpression(c) && /^(?:from|union|unionAll|intersect|except|leftJoin|innerJoin)$/.test(c.name.text);
  };

  // What a condition holds every row to: [{ table, col, value, op }], or null
  // where it cannot be read. A part under or() holds no row to anything.
  function holds(e, rows = null, depth = 0) {
    e = unwrap(e);
    if (!e || depth > 6) return e ? null : [];
    if (ts.isFunctionLike(e)) return ts.isBlock(e.body) ? null : holds(e.body, rows, depth + 1);
    if (ts.isIdentifier(e)) { const d = declOf(cx, e)?.decl; return d && ts.isVariableDeclaration(d) && d.initializer && d.parent.flags & ts.NodeFlags.Const ? holds(d.initializer, rows, depth + 1) : e.text === 'undefined' ? [] : null; }
    if (!ts.isCallExpression(e)) return null;
    const c = unwrap(e.expression);
    const name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : '';
    if (name === 'and') {
      const all = [...e.arguments].map((a) => (ts.isSpreadElement(a) ? null : holds(a, rows, depth + 1)));
      const known = all.filter(Boolean).flat();
      known.open = all.some((a) => !a || a.open);
      return known;
    }
    if (!/^(?:eq|inArray|gt|gte|lt|lte|between)$/.test(name)) return /^(?:or|not|ne|like|notLike|ilike|notIlike|isNull|isNotNull|exists|notExists|notInArray|notBetween|arrayContains|arrayContained|arrayOverlaps)$/.test(name) ? [] : null;
    const at = column(e.arguments[0], rows);
    return at ? [{ ...at, value: e.arguments[1], op: name }] : [];
  }
  const aggregate = (e) => { e = unwrap(e); if (e && ts.isTaggedTemplateExpression(e)) return /^\W*(?:cast\s*\(\s*|coalesce\s*\(\s*)*(?:count|sum|avg|min|max)\s*\(/i.test(ts.isNoSubstitutionTemplateLiteral(e.template) ? e.template.text : e.template.head.text); const first = chainOf(e)[0]; return !!first && AGGREGATES.has(first.name) || !!first && e && ts.isCallExpression(e) && aggregate(unwrap(e.expression).expression); };

  return { tables: [...byDecl.values()], byProp, table, column, query, holds, aggregate };
}

function sf(n) { return n.getSourceFile(); }
function place(n) { const p = sf(n).getLineAndCharacterOfPosition(n.getStart()); return { line: p.line + 1, column: p.character + 1 }; }

// The calls of a chain in order: text('a').notNull() is text, notNull.
export function chainOf(n) {
  const steps = [];
  let e = unwrap(n);
  while (e && ts.isCallExpression(e)) {
    const c = unwrap(e.expression);
    steps.unshift({ name: ts.isPropertyAccessExpression(c) ? c.name.text : ts.isIdentifier(c) ? c.text : '', args: e.arguments, node: e, callee: c });
    if (!ts.isPropertyAccessExpression(c)) break;
    e = unwrap(c.expression);
  }
  return steps;
}
