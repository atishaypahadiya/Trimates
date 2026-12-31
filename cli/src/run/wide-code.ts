import { aboveOf, type Node, type Place, programOf, walk } from './js-tree.js';

// Whether a file's code may set something past its own importers: on a module others share, on what the language gives
// everyone, or by code made as it runs. A text that keeps to its own objects says no; one that cannot be read, or that
// leaves a doubt, says yes.

const GLOBALS = new Set(['globalThis', 'global', 'window', 'self', 'top', 'parent', 'frames']);
const RUNS_TEXT = new Set(['eval', 'Function']);
// Ways to a prototype, to a function that runs text, or to a server of its own, whatever they are read from.
const MEMBERS = new Set(['constructor', 'prototype', '__proto__', '__defineGetter__', '__defineSetter__', 'listen', 'createServer', '_load', '_extensions']);
const MODULES = /^(?:node:)?(?:vm|module|inspector(?:\/promises)?|process|repl|v8|worker_threads|child_process|cluster|fs(?:\/promises)?)$/;
const READS: Record<string, Set<string>> = {
  Object: new Set(['keys', 'values', 'entries', 'fromEntries', 'hasOwn', 'is', 'create', 'getOwnPropertyNames', 'isFrozen', 'groupBy']),
  Reflect: new Set(['has', 'ownKeys']),
  process: new Set(['env', 'cwd', 'uptime', 'platform', 'arch', 'version', 'versions', 'pid', 'argv', 'hrtime', 'nextTick', 'memoryUsage']),
};
// These change the first thing they are given, and nothing else.
const WRITES: Record<string, Set<string>> = {
  Object: new Set(['assign', 'defineProperty', 'defineProperties', 'freeze', 'seal', 'preventExtensions']),
  Reflect: new Set(['set', 'defineProperty', 'deleteProperty', 'preventExtensions']),
  process: new Set(),
};
// Each new one is this file's alone.
const MADE = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Headers', 'URL', 'URLSearchParams', 'FormData', 'Response', 'Date', 'Array', 'Error']);

const isMember = (n: Node | undefined) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';
const isFunction = (n: Node) => /^(?:Function(?:Declaration|Expression)|ArrowFunctionExpression|ObjectMethod|Class(?:Private)?Method)$/.test(n.type);
const BLOCKS = /^(?:Program|BlockStatement|StaticBlock|SwitchStatement|For(?:In|Of)?Statement|CatchClause|TSModuleBlock)$/;
const bare = (n: Node | undefined): Node | undefined => {
  while (n && /^(?:TS(?:As|Satisfies|NonNull)Expression|TSTypeAssertion|ParenthesizedExpression)$/.test(n.type)) n = n.expression as Node;
  return n;
};
// A member's or a property's name; undefined when only the running code knows it.
const keyOf = (key: Node, computed: boolean): string | undefined => {
  const k = bare(key)!;
  if (!computed) return k.type === 'Identifier' ? k.name : k.type === 'PrivateName' ? `#${k.id.name}` : k.value === undefined ? undefined : String(k.value);
  if (k.type === 'StringLiteral' || k.type === 'NumericLiteral') return String(k.value);
  return k.type === 'TemplateLiteral' && !k.expressions.length ? k.quasis[0].value.cooked : undefined;
};
const nameOf = (m: Node) => keyOf(m.property, m.computed === true);

// The names a pattern binds, and the members it writes to.
function targets(p: Node | null | undefined, name: (n: Node) => void, member: (n: Node) => void): void {
  const n = bare(p ?? undefined);
  if (!n) return;
  if (n.type === 'Identifier') name(n);
  else if (isMember(n)) member(n);
  else if (n.type === 'AssignmentPattern') targets(n.left, name, member);
  else if (n.type === 'RestElement') targets(n.argument, name, member);
  else if (n.type === 'TSParameterProperty') targets(n.parameter, name, member);
  else if (n.type === 'ArrayPattern') for (const e of n.elements) targets(e, name, member);
  else if (n.type === 'ObjectPattern') for (const e of n.properties) targets(e.type === 'RestElement' ? e.argument : e.value, name, member);
}

// scope: the part of the file a name holds in. own: whether what it is given there was made in this file.
type Name = { scope: Node; own: boolean };

export function setsForOthers(file: string, text: string): boolean {
  const program = programOf(file, text);
  if (!program) return true;
  const names = new Map<string, Name[]>();
  const add = (name: string, scope: Node, own: boolean) => names.set(name, [...(names.get(name) ?? []), { scope, own }]);

  const madeHere = (x: Node | null | undefined): boolean => {
    const n = bare(x ?? undefined);
    if (!n) return true;
    if (/^(?:Object|Array|ArrowFunction|Function|Class)Expression$/.test(n.type)) return !n.superClass;
    if (/^(?:String|Numeric|Boolean|Null|BigInt|RegExp|Template)Literal$/.test(n.type)) return true;
    return n.type === 'NewExpression' && n.callee.type === 'Identifier' && MADE.has(n.callee.name) && !names.has(n.callee.name);
  };
  const near = (at: Place, is: (n: Node) => boolean) => aboveOf(at).findLast(is) ?? program;
  const block = (n: Node) => BLOCKS.test(n.type) || isFunction(n);

  // Every declaration first, since a name can be used above the line that declares it.
  const later: { name: string; from: Node }[] = [];
  let whole = walk(program, (n, at) => {
    const declare = (p: Node | null | undefined, scope: Node, own: boolean) => targets(p, (id) => add(id.name, scope, own && p === id), () => {});
    if (n.type === 'VariableDeclarator') {
      const list = at.in!.node;
      const loop = at.in!.in?.node;
      const scope = list.kind === 'var' ? near(at, (x) => isFunction(x) || x.type === 'StaticBlock' || x.type === 'TSModuleBlock') : near(at, block);
      const looped = loop !== undefined && /^For(?:In|Of)Statement$/.test(loop.type) && loop.left === list;
      declare(n.id, scope, false);
      if (n.id.type === 'Identifier' && !looped) {
        names.get(n.id.name)!.at(-1)!.own = true;
        if (n.init) later.push({ name: n.id.name, from: n.init });
      }
    } else if (/^Import(?:Default|Namespace)?Specifier$/.test(n.type)) add(n.local.name, program, false);
    else if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') {
      if (n.id) add(n.id.name, near(at, block), !n.superClass);
    } else if ((n.type === 'FunctionExpression' || n.type === 'ClassExpression') && n.id) add(n.id.name, n, !n.superClass);
    else if (n.type === 'CatchClause') declare(n.param, n, false);
    else if (/^TS(?:Enum|Module|ImportEquals)Declaration$/.test(n.type) && n.id?.type === 'Identifier') add(n.id.name, near(at, block), false);
    if (isFunction(n)) for (const p of n.params) declare(p, n, false);
  });
  if (!whole) return true;

  const spoil = (name: string) => names.get(name)?.forEach((x) => (x.own = false));
  for (const { name, from } of later) if (!madeHere(from)) spoil(name);
  const held = (name: string, at: Place) => {
    const above = new Set(aboveOf(at));
    return (names.get(name) ?? []).some((x) => above.has(x.scope));
  };
  const outputs: Node[] = [];
  // What is given to a name later counts as much as what it was declared with.
  whole = walk(program, (n) => {
    if (n.type === 'AssignmentExpression') {
      const left = bare(n.left)!;
      if (left.type === 'Identifier') {
        if (!/^(?:[-*/%&|^+]|\*\*|<<|>>>?)=$/.test(n.operator) && !madeHere(n.right)) spoil(left.name);
      } else if (!isMember(left)) targets(left, (id) => spoil(id.name), () => {});
      else if (left.object.type === 'Identifier' && left.object.name === 'module' && nameOf(left) === 'exports') outputs.push(n.right);
    } else if (/^For(?:In|Of)Statement$/.test(n.type) && n.left.type !== 'VariableDeclaration') targets(n.left, (id) => spoil(id.name), () => {});
  });
  if (!whole) return true;

  let past = false;
  const free = (name: string) => !names.has(name);
  const ownObject = (x: Node | undefined, at: Place): boolean => {
    const n = bare(x);
    if (!n) return false;
    if (n.type === 'Identifier') return held(n.name, at) && names.get(n.name)!.every((d) => d.own);
    return n.type === 'ObjectExpression' || n.type === 'ArrayExpression';
  };
  // A class with no other above it makes its own object, and its constructor may fill it.
  const inConstructor = (at: Place) => {
    const above = aboveOf(at);
    const i = above.findLastIndex((x) => isFunction(x) && x.type !== 'ArrowFunctionExpression');
    return above[i]?.type === 'ClassMethod' && above[i]!.kind === 'constructor' && !above[i - 2]?.superClass;
  };
  const writes = (m: Node, at: Place) => {
    const o = bare(m.object)!;
    if (m.property.type === 'PrivateName' || ownObject(o, at)) return;
    if (o.type === 'ThisExpression' && inConstructor(at)) return;
    if (o.type === 'Identifier' && o.name === 'exports' && free('exports')) return;
    if (o.type === 'Identifier' && o.name === 'module' && free('module') && nameOf(m) === 'exports') return;
    if (isMember(o) && o.object.type === 'Identifier' && o.object.name === 'module' && free('module') && nameOf(o) === 'exports' && outputs.every((x) => bare(x)!.type !== 'Identifier' && madeHere(x))) return;
    past = true;
  };
  const named = (id: Node, at: Place) => {
    if (!held(id.name, at)) past = true;
  };

  whole = walk(program, (n, at) => {
    const up = at.in?.node;
    if (n.type === 'AssignmentExpression') targets(n.left, (id) => named(id, at), (m) => writes(m, at));
    else if (n.type === 'UpdateExpression') targets(n.argument, (id) => named(id, at), (m) => writes(m, at));
    else if (/^For(?:In|Of)Statement$/.test(n.type) && n.left.type !== 'VariableDeclaration') targets(n.left, (id) => named(id, at), (m) => writes(m, at));
    else if (n.type === 'UnaryExpression' && n.operator === 'delete') targets(n.argument, () => (past = true), (m) => writes(m, at));
    else if (n.type === 'WithStatement' || (n.type === 'TSExternalModuleReference' && MODULES.test(n.expression.value))) past = true;
    else if (n.type === 'ImportDeclaration' || n.type === 'ExportAllDeclaration' || (n.type === 'ExportNamedDeclaration' && n.source)) {
      if (MODULES.test(n.source.value)) past = true;
      for (const s of n.specifiers ?? []) if (MEMBERS.has(s.imported?.name ?? s.imported?.value ?? s.local?.name)) past = true;
    } else if (n.type === 'ImportExpression' || (n.type === 'CallExpression' && (n.callee.type === 'Import' || (n.callee.type === 'Identifier' && n.callee.name === 'require')))) {
      const from = bare(n.type === 'ImportExpression' ? n.source : n.arguments[0]);
      if (from?.type !== 'StringLiteral' || MODULES.test(from.value)) past = true;
    } else if (isMember(n)) {
      const name = nameOf(n);
      const written = up && ((up.type === 'AssignmentExpression' && up.left === n) || (up.type === 'UnaryExpression' && up.operator === 'delete') || up.type === 'UpdateExpression');
      // Which member it reads is not known, and it may be the way to any of those.
      if (name === undefined ? !(written && ownObject(n.object, at)) : MEMBERS.has(name)) past = true;
    } else if (n.type === 'ObjectProperty' || n.type === 'ObjectMethod') {
      const name = keyOf(n.key, n.computed === true);
      if (up?.type === 'ObjectPattern' ? name === undefined || MEMBERS.has(name) : name === '__proto__') past = true;
    } else if (n.type === 'ThisExpression') {
      // Outside a class it may be the global object.
      if (!aboveOf(at).some((x) => /^Class(?:Declaration|Expression)$/.test(x.type)) || aboveOf(at).findLast((x) => isFunction(x) && x.type !== 'ArrowFunctionExpression')?.type.startsWith('Function') || aboveOf(at).findLast((x) => isFunction(x) && x.type !== 'ArrowFunctionExpression')?.type === 'ObjectMethod') past = true;
    } else if (n.type === 'Identifier') globalName(n, at);
  });
  return past || !whole;

  function globalName(n: Node, at: Place) {
    const up = at.in!.node;
    // A word in a type runs nothing, nor does a name that is only a key.
    if (aboveOf(at).some((x) => /^TS(?:Type(?!Assertion)|Interface)/.test(x.type))) return;
    if (((isMember(up) && up.property === n) || (/^(?:Object|Class)(?:Property|Method)$/.test(up.type) && up.key === n && !up.shorthand)) && !up.computed) return;
    if (RUNS_TEXT.has(n.name)) past = true;
    else if (GLOBALS.has(n.name)) past ||= !held(n.name, at);
    else if (n.name === 'require') past ||= !(up.type === 'CallExpression' && up.callee === n);
    else if (n.name === 'module' && free('module')) past ||= !(isMember(up) && up.object === n && nameOf(up) === 'exports');
    else if (Object.hasOwn(READS, n.name)) {
      const name = isMember(up) && up.object === n && !up.computed ? nameOf(up) : undefined;
      if (name !== undefined && READS[n.name]!.has(name)) return;
      const call = at.in!.in?.node;
      if (name === undefined || !WRITES[n.name]!.has(name) || call?.type !== 'CallExpression' || call.callee !== up || !ownObject(call.arguments[0], at)) past = true;
    }
  }
}
