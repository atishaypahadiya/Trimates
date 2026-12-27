// What a name stands for at a place in a program: its one declaration in the
// innermost scope that has it.

const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
export const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));
export const isFn = (n) => /Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && n.type !== 'TSFunctionType';
export function pathTo(program, at) {
  const path = [program];
  for (;;) { const next = kids(path.at(-1)).find((k) => k.start <= at && at < k.end); if (!next) return path; path.push(next); }
}

// [identifier] of a pattern's names, the one that is the whole pattern marked by its place.
export const namesOf = (p) => (!p ? [] : p.type === 'Identifier' ? [p] : p.type === 'AssignmentPattern' ? namesOf(p.left) : p.type === 'RestElement' ? namesOf(p.argument) : p.type === 'TSParameterProperty' ? namesOf(p.parameter) : p.type === 'ObjectPattern' ? p.properties.flatMap((q) => namesOf(q.type === 'ObjectProperty' ? q.value : q)) : p.type === 'ArrayPattern' ? p.elements.flatMap(namesOf) : []);

function declaredIn(scope, name) {
  const out = [];
  const has = (p) => namesOf(p).some((q) => q.name === name);
  const add = (kind, id, node) => { if (has(id)) out.push({ kind, id, node }); };
  if (isFn(scope)) { for (const p of scope.params) add('param', p, scope); if (scope.type !== 'FunctionDeclaration' && scope.id?.name) add('fn', scope.id, scope); }
  if (scope.type === 'CatchClause') add('catch', scope.param, scope);
  const head = scope.init ?? scope.left;
  if (/^For/.test(scope.type) && head?.type === 'VariableDeclaration') for (const d of head.declarations) add('loop', d.id, d);
  const list = scope.type === 'SwitchStatement' ? scope.cases.flatMap((c) => c.consequent) : Array.isArray(scope.body) && scope.type !== 'ClassBody' ? scope.body : [];
  for (const one of list) {
    const s = /^Export(?:Named|Default)Declaration$/.test(one.type) && one.declaration ? one.declaration : one;
    if (s.type === 'ImportDeclaration') for (const q of s.specifiers) add('import', q.local, s);
    if (/^(?:Function|Class)Declaration$/.test(s.type) && s.id) add(s.type === 'FunctionDeclaration' ? 'fn' : 'class', s.id, s);
    if (s.type === 'VariableDeclaration') for (const d of s.declarations) add(s.kind, d.id, d);
  }
  // var is the whole function's, from whatever block it stands in.
  if (scope.type === 'Program' || isFn(scope)) {
    const walk = (n) => { for (const k of kids(n)) { if (isFn(k)) continue; if (k.type === 'VariableDeclaration' && k.kind === 'var') for (const d of k.declarations) if (!out.some((q) => q.node === d)) add('var', d.id, d); walk(k); } };
    walk(scope);
  }
  return out;
}

// The declaration, { kind, id, node }, or null where there is none, where
// there are several, or where the name is given another value later.
export function boundAt(program, at, name) {
  for (const scope of pathTo(program, at).reverse()) {
    const found = declaredIn(scope, name);
    if (!found.length) continue;
    if (found.length > 1) return null;
    const again = found[0].kind !== 'const' && some(program, (n) => n.type === 'AssignmentExpression' && namesOf(n.left).some((q) => q.name === name) || n.type === 'UpdateExpression' && n.argument.name === name || /^For(?:In|Of)Statement$/.test(n.type) && n.left.name === name);
    return again ? null : found[0];
  }
  return null;
}
