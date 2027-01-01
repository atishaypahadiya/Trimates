import { aboveOf, type Node, programOf, walk } from './js-tree.js';
import { filesNamed, type Packages, packagesOf } from './brought-in.js';
import type { Files } from './shipped-settings.js';

// Which code of a project plainly has no part in a request: what only the handlers of other routes lead to. By name
// alone and never by following a call, so whatever shares a name counts as reached, and so does everything that runs at
// start, that nothing names (a framework may call it), or that a framework calls by what it is named.

const CONVENTION = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|default|middleware|proxy|handler?|handle\w*|register|setup|plugin|loader|action|config|main|init\w*|on[A-Z]\w*|get(?:Server|Static)\w+|generate[A-Z]\w*|use[A-Z]\w*)$/;
// A page's code names functions too, in files that are not read here.
const PAGES = /\.(?:vue|svelte|astro|marko|ejs|hbs|pug|coffee|mdx)$/i;
const FN = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
const PURE = /^(?:Identifier|MemberExpression|OptionalMemberExpression|LogicalExpression|ConditionalExpression|BinaryExpression|UnaryExpression|TemplateLiteral|TemplateElement|StringLiteral|NumericLiteral|BooleanLiteral|NullLiteral|ObjectExpression|ObjectProperty|ArrayExpression|TS\w+)$/;
const MAX = 400_000;

type Unit = { name: string; node: Node };
// whole: the names that stand for all of another file. out, stars: what it lets out that stands elsewhere.
type Code = { file: string; program: Node; units: Unit[]; open: Node[]; alias: Map<string, string[]>; whole: Map<string, string[]>; out: string[]; stars: string[]; loose: Map<Node, string> };
type At = { n: Node; c: Code };

const children = (n: Node): Node[] => Object.entries(n).flatMap(([k, v]) => (k === 'loc' || !v || typeof v !== 'object' ? [] : (Array.isArray(v) ? v : [v]).filter((x) => x && typeof x === 'object' && typeof x.type === 'string'))) as Node[];
const all = (n: Node, ok: (x: Node) => boolean): boolean => ok(n) && children(n).every((c) => all(c, ok));
// A value worked out from others by nothing that runs code of the project.
export const isPlain = (n: Node, more: (x: Node) => boolean = () => false) => all(n, (x) => PURE.test(x.type) || more(x));
export const isFunctionValue = (n: Node | undefined) => FN.test(n?.type ?? '');
const isMember = (n: Node | undefined): n is Node => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const add = <T>(to: Map<string, T[]>, k: string, ...v: T[]) => void to.set(k, [...(to.get(k) ?? []), ...v]);
const text = (n: Node | undefined): string | undefined => (n?.type === 'StringLiteral' ? n.value : n?.type === 'TemplateLiteral' && n.quasis.length === 1 ? n.quasis[0].value.cooked : undefined);
// What import('x') brings in, and what require('x') does.
const lazy = (n: Node | undefined) => text(n?.type === 'ImportExpression' ? n.source : n?.type === 'CallExpression' && n.callee.type === 'Import' ? n.arguments[0] : undefined);
const required = (n: Node | undefined) => (n?.type === 'CallExpression' && n.callee.name === 'require' ? text(n.arguments[0]) : undefined);

function codeOf(file: string, program: Node): Code {
  const out: Code = { file, program, units: [], open: [], alias: new Map(), whole: new Map(), out: [], stars: [], loose: new Map() };
  const take = (n: Node | undefined, whole: Node) => {
    if (n?.type === 'FunctionDeclaration' && n.id) return void out.units.push({ name: n.id.name, node: n });
    if (n?.type === 'VariableDeclaration') {
      for (const d of n.declarations as Node[]) {
        // A value worked out from others changes nothing until something names it.
        if (d.id?.type === 'Identifier' && d.init && (FN.test(d.init.type) || isPlain(d.init))) out.units.push({ name: d.id.name, node: d });
        else out.open.push(d);
      }
      return;
    }
    out.open.push(n ?? whole);
  };
  for (const s of program.body as Node[]) {
    if (s.type === 'ExportAllDeclaration') out.stars.push(s.source.value);
    else if (/^(?:ImportDeclaration|ExportNamedDeclaration)$/.test(s.type)) {
      // That it is brought in, or let out, runs nothing; under another name, that name leads to it.
      for (const x of (s.specifiers ?? []) as Node[]) {
        const [from, to] = [x.imported ?? x.local, s.type === 'ImportDeclaration' ? x.local : x.exported].map((i) => i?.name ?? i?.value);
        if (/^(?:Import|Export)NamespaceSpecifier$/.test(x.type)) add(out.whole, to, s.source.value);
        else if (from && to && from !== to) add(out.alias, to, from);
        if (s.type === 'ExportNamedDeclaration') out.out.push(from ?? to);
      }
      if (s.type === 'ExportNamedDeclaration' && s.declaration) take(s.declaration, s);
    } else take(s, s);
  }
  return out;
}

// Whose methods put handlers on routes. A cache's get('/key', load) runs what it is given for whoever asks.
const SERVER = /^(?:app|router|routes?|server|fastify|hono|express)$|(?:App|Router|Routes|Server|Fastify)$/;
const METHOD = /^(?:get|post|put|patch|delete|options|head|all)$/;
// The method and path a call puts handlers on, or undefined.
export function putOn(call: Node): [string, string] | undefined {
  let on = call.callee?.object as Node;
  while (on?.type === 'CallExpression' && on.callee.type === 'MemberExpression') on = on.callee.object;
  return on?.type === 'Identifier' && SERVER.test(on.name) ? likePutOn(call) : undefined;
}
// The same on a thing of any name: enough to look into it, and too little to leave it out.
function likePutOn(call: Node): [string, string] | undefined {
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression' || !METHOD.test(call.callee.property?.name ?? '')) return undefined;
  const path = text(call.arguments[0]);
  return path?.startsWith('/') ? [call.callee.property.name, path] : undefined;
}

// The parts of the project's code, once for all questions. Undefined where some of it could not be read. blind: names
// cannot tell what leads where.
// inner: what is declared inside of others, too. mounts: the paths that only say where something is put.
export type Parts = { code: Map<string, Code>; units: Map<string, At[]>; alias: Map<string, string[]>; spaces: Map<string, At[]>; inner: Map<string, At[]>; puts: At[]; guards: At[]; mounts: Set<Node>; packages: Packages; blind: boolean };
export function partsOf(files: Files, sources: string[]): Parts | undefined {
  const p: Parts = { code: new Map(), units: new Map(), alias: new Map(), spaces: new Map(), inner: new Map(), puts: [], guards: [], mounts: new Set(), packages: packagesOf(files), blind: files.files.some((f) => PAGES.test(f) && !/node_modules/.test(f)) };
  let left = MAX;
  for (const f of sources) {
    const text = files.read(f);
    if (text === undefined || (left -= text.length / 20) < 0) return undefined;
    // What a file brings in by a name made while it runs, nothing here says.
    if (/\beval\s*\(|new Function\b|\b(?:import|require)\s*\(\s*(?!['"`][^$`]*['"`]\s*[,)])/.test(text)) p.blind = true;
    const program = programOf(f, text);
    if (!program) return undefined;
    const c = codeOf(f, program);
    p.code.set(f, c);
    for (const u of c.units) add(p.units, u.name, { n: u.node, c });
    for (const [k, v] of c.alias) add(p.alias, k, ...v);
    walk(program, (n, at) => look(p, c, n, at.in?.node));
  }
  for (const c of p.code.values()) for (const name of c.out) if (c.whole.has(name)) add(p.spaces, name, { n: c.program, c });
  return p;
}
function look(p: Parts, c: Code, n: Node, up: Node | undefined) {
  if (n.type === 'VariableDeclarator') {
    const spec = required(n.init) ?? lazy(n.init?.type === 'AwaitExpression' ? n.init.argument : n.init);
    if (spec !== undefined && n.id.type === 'Identifier') add(c.whole, n.id.name, spec);
    if (n.id.type === 'Identifier' && n.init) add(p.inner, n.id.name, { n, c });
  } else if (n.type === 'FunctionDeclaration' && n.id) add(p.inner, n.id.name, { n, c });
  else if (/^(?:Class(?:Private)?|Object)(?:Method|Property)$/.test(n.type) && !n.computed && (/Method$/.test(n.type) || FN.test(n.value?.type ?? ''))) add(p.inner, n.key.name ?? n.key.value ?? n.key.id?.name ?? '', { n: n.value ?? n, c });
  else if (n.type === 'AssignmentExpression' && isMember(n.left) && FN.test(n.right.type)) add(p.inner, n.left.property.name ?? '', { n: n.right, c });
  else if (lazy(n) !== undefined) {
    const to = up?.type === 'AwaitExpression' ? undefined : up;
    if (to?.type !== 'VariableDeclarator') c.loose.set(n, lazy(n)!);
  } else if (likePutOn(n)) {
    p.puts.push({ n, c });
    p.mounts.add(n.arguments[0]);
  } else if (n.type === 'CallExpression' && isMember(n.callee) && /^(?:use|addHook|register|mount|route|group|basePath)$/.test(n.callee.property?.name ?? '')) {
    if (/^(?:use|addHook)$/.test(n.callee.property.name)) p.guards.push({ n, c });
    if (n.arguments[0]) p.mounts.add(n.arguments[0]);
  } else if (n.type === 'ObjectProperty' && /^(?:prefix|basePath|base)$/.test(n.key.name ?? '')) p.mounts.add(n.value);
}

// other: whether a method and path written in the code are plainly none of the routes asked.
type Other = (method: string, path: string) => boolean;
const areFunctions = (of: At[]) => of.length > 0 && of.every(({ n }) => n.type === 'FunctionDeclaration' || FN.test(n.init?.type));
// The handlers a call puts on another route: those written there and those named there. A call there runs at start, and
// what it gives back is not known.
function handlers(p: Parts, other: Other, call: Node): Node[] {
  const on = putOn(call);
  if (!on || !other(...on)) return [];
  return (call.arguments as Node[]).slice(1).filter((a) => FN.test(a.type) || (a.type === 'Identifier' && areFunctions([a.name, ...(p.alias.get(a.name) ?? [])].flatMap((n) => p.units.get(n) ?? []))));
}
// Everything these lead to by name. put: takes the handlers of other routes, which are not gone into. deep: by the names
// of what stands inside of others as well.
function spread(p: Parts, from: At[], other?: Other, put?: At[], deep = false): Set<Node> {
  const seen = new Set<Node>();
  const names = new Set<string>();
  const wholes = new Set<Code>();
  // The left side of a.b, which says itself what it takes.
  const only = new Set<Node>();
  const todo = [...from];
  const push = (of: At[] | undefined) => { for (const x of of ?? []) todo.push(x); };
  const named = (name: string, c: Code) => {
    // A variable inside a function is known in its own file.
    if (deep) for (const x of p.inner.get(name) ?? []) if (x.c === c || x.n.type !== 'VariableDeclarator' || FN.test(x.n.init.type)) todo.push(x);
    if (names.has(name)) return;
    names.add(name);
    push(p.units.get(name));
    for (const a of p.alias.get(name) ?? []) named(a, c);
  };
  const files = (c: Code, spec: string) => filesNamed([...p.code.keys()], p.packages, c.file, spec).map((f) => p.code.get(f)!);
  const whole = (c: Code) => {
    if (wholes.has(c)) return;
    wholes.add(c);
    for (const u of c.units) todo.push({ n: u.node, c });
    for (const name of c.out) named(name, c);
    for (const spec of [...c.stars, ...c.out.flatMap((name) => c.whole.get(name) ?? [])]) files(c, spec).forEach(whole);
  };
  // A file taken as one thing and not by a name in it: which of its parts, nothing here says.
  const wholeOf = (name: string, c: Code) => {
    for (const spec of c.whole.get(name) ?? []) files(c, spec).forEach(whole);
    for (const n of [name, ...(p.alias.get(name) ?? [])]) for (const s of p.spaces.get(n) ?? []) for (const spec of s.c.whole.get(n) ?? []) files(s.c, spec).forEach(whole);
  };
  while (todo.length) {
    const { n, c } = todo.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    if (isMember(n) && n.object.type === 'Identifier' && (!n.computed || n.property.type === 'StringLiteral')) only.add(n.object);
    if (n.type === 'Identifier' || n.type === 'JSXIdentifier') {
      named(n.name, c);
      if (n.type === 'Identifier' && !only.has(n)) wholeOf(n.name, c);
    } else if (n.type === 'StringLiteral') named(n.value, c);
    if (c.loose.has(n)) files(c, c.loose.get(n)!).forEach(whole);
    const away = put ? handlers(p, other!, n) : [];
    for (const a of away) put!.push({ n: a, c });
    const own = /^(?:FunctionDeclaration|VariableDeclarator)$/.test(n.type) ? n.id : undefined;
    for (const x of children(n)) if (x !== own && !away.includes(x)) todo.push({ n: x, c });
  }
  return seen;
}
const openOf = (p: Parts): At[] => [...p.code.values()].flatMap((c) => c.open.map((n) => ({ n, c })));

// The paths that the code of the asked routes, and of what stands before every route, may ask of the app in turn.
// Undefined when it asks the app and no path is seen.
const HOLE = '\0';
function pathIn(n: Node): string | undefined {
  const t = n.type === 'StringLiteral' ? (n.value as string) : n.type === 'TemplateLiteral' ? (n.quasis as Node[]).map((q) => q.value.cooked ?? '').join(HOLE) : '';
  // What is put behind the text is a part of the path as well.
  const path = t.replace(/^(?:https?:\/\/[^/]*|\0)(?=\/)/, '').replace(/(?<=.)\/$/, `/${HOLE}`);
  return /^\/[^\s/]/.test(path) && path.length < 300 ? path.split('/').map((s) => (s.split('?')[0]!.includes(HOLE) ? '*' : s)).join('/') : undefined;
}
export function pathsAsked(p: Parts, other: Other): string[] | undefined {
  const asked = p.puts.filter(({ n }) => !other(...likePutOn(n)!));
  const from = asked.length ? [...asked, ...p.guards].flatMap(({ n, c }) => (n.arguments as Node[]).map((a) => ({ n: a, c }))) : [...openOf(p), ...[...p.units].flatMap(([, of]) => of)];
  const seen = spread(p, from, other, [], true);
  const out = new Set<string>();
  let asks = false;
  for (const n of seen) {
    if (n.type === 'CallExpression' && isMember(n.callee) && n.callee.property?.name === 'inject') asks = true;
    const path = p.mounts.has(n) ? undefined : pathIn(n);
    if (path) out.add(path);
  }
  return asks && !out.size ? undefined : [...out];
}

const keyOf = (n: Node) => `${n.type}:${n.start}:${n.end}`;
// Everything these lead to by what a name stands for where it is written: what the file declares, or what it brings in.
// Whatever holds a value is taken whole, so a method of it is in it. A setting is read by its own name, and what it is
// taken off leads to all the others, so that is not gone into.
// A name holds from its declaration's own block inward, so the req of one function is not that of the next.
type Bound = { from: number; to: number; nodes: Node[]; handed: boolean };
type Table = { own: Map<string, Bound[]>; brought: Map<string, { spec: string; want: string | undefined }> };
const SETTING = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)*$/;
// What a framework hands a handler, and what is always there: a method of these is none of the project's.
const HANDED = /^(?:req|request|res|reply|response|c|ctx|context|next|app|fastify|server|router|console|JSON|Object|Math|Date|Array|Promise|URL|URLSearchParams|Buffer|process|String|Number|Boolean|Map|Set|Error|Reflect|Symbol|Intl|crypto|globalThis)$/;
const tables = new WeakMap<Code, Table>();
function tableOf(c: Code): Table {
  const had = tables.get(c);
  if (had) return had;
  const t: Table = { own: new Map(), brought: new Map() };
  const bound = (id: Node | undefined, to: Node | undefined) => { if (id) walk(id, (x, at) => void (x.type === 'Identifier' && !(at.in?.node.type === 'ObjectProperty' && at.in.node.key === x && at.in.node.value !== x) && hold(x.name, at0, to))); };
  let at0: Node = c.program;
  const hold = (name: string, scope: Node, to: Node | undefined) => {
    const had = t.own.get(name) ?? [];
    let b = had.find((x) => x.from === scope.start && x.to === scope.end);
    if (!b) { b = { from: scope.start, to: scope.end, nodes: [], handed: !to }; had.push(b); t.own.set(name, had); }
    if (to) b.nodes.push(to);
  };
  const later: { name: string; at: number; to: Node }[] = [];
  walk(c.program, (n, at) => {
    const above = aboveOf(at).filter((x) => x !== n);
    const scopeOf = (ok: (x: Node) => boolean) => above.findLast(ok) ?? c.program;
    const isFn = (x: Node) => FN.test(x.type) || x.type === 'ObjectMethod' || x.type === 'ClassMethod';
    const isBlock = (x: Node) => isFn(x) || /^(?:BlockStatement|For\w*Statement|SwitchStatement|StaticBlock)$/.test(x.type);
    if (isFn(n)) { at0 = n; for (const x of (n.params ?? []) as Node[]) bound(x.type === 'AssignmentPattern' ? x.left : x, undefined); }
    if (n.type === 'CatchClause') { at0 = n; bound(n.param, undefined); }
    at0 = scopeOf(n.type === 'VariableDeclarator' && above.findLast((x) => x.type === 'VariableDeclaration')?.kind === 'var' ? isFn : isBlock);
    if (n.type === 'ImportDeclaration') for (const x of n.specifiers as Node[]) t.brought.set(x.local.name, { spec: n.source.value, want: x.type === 'ImportDefaultSpecifier' ? 'default' : x.type === 'ImportNamespaceSpecifier' ? undefined : x.imported.name ?? x.imported.value });
    if (n.type === 'VariableDeclarator') {
      const spec = required(n.init) ?? lazy(n.init?.type === 'AwaitExpression' ? n.init.argument : n.init);
      if (spec === undefined) bound(n.id, n);
      else if (n.id.type === 'Identifier') t.brought.set(n.id.name, { spec, want: undefined });
      else if (n.id.type === 'ObjectPattern') for (const x of n.id.properties as Node[]) if (x.type === 'ObjectProperty' && x.value.type === 'Identifier') t.brought.set(x.value.name, { spec, want: x.key.name ?? x.key.value });
    } else if (/^(?:Function|Class)Declaration$/.test(n.type)) bound(n.id, n);
    else if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') later.push({ name: n.left.name, at: n.start, to: n.right });
  });
  for (const x of later) { const b = within(t, x.name, x.at); if (b) b.nodes.push(x.to); }
  tables.set(c, t);
  return t;
}
// The innermost declaration of a name that holds at a place.
function within(t: Table, name: string, at: number): Bound | undefined {
  let best: Bound | undefined;
  for (const b of t.own.get(name) ?? []) if (b.from <= at && at <= b.to && (!best || b.to - b.from <= best.to - best.from)) best = b;
  return best;
}
function ledTo(p: Parts, from: At[], other: Other): Set<Node> {
  const seen = new Set<Node>();
  const todo = [...from];
  const gone = new Set<string>();
  const files = (c: Code, spec: string) => filesNamed([...p.code.keys()], p.packages, c.file, spec).map((f) => p.code.get(f)!);
  const given = (c: Code, want: string | undefined) => {
    const key = `${c.file}\0${want ?? '*'}`;
    if (gone.has(key)) return;
    gone.add(key);
    if (want === undefined) return void todo.push({ n: c.program, c });
    const t = tableOf(c);
    for (const s of c.program.body as Node[]) {
      if (s.type === 'ExportDefaultDeclaration' && want === 'default') todo.push({ n: s.declaration, c });
      if (s.type === 'ExportAllDeclaration') for (const f of files(c, s.source.value)) given(f, want);
      if (s.type === 'ExportNamedDeclaration') for (const x of (s.specifiers ?? []) as Node[]) if ((x.exported?.name ?? x.exported?.value) === want) { const local = x.local?.name ?? x.local?.value; if (s.source) for (const f of files(c, s.source.value)) given(f, local); else named(local, c, c.program.start); }
    }
    const top = t.own.get(want)?.find((b) => b.from === c.program.start && b.to === c.program.end);
    for (const n of top?.nodes ?? []) todo.push({ n, c });
    // module.exports and what else hands it out by another way.
    if (!top && /\bexports\b/.test(JSON.stringify(c.program.body.map((b: Node) => b.expression?.left?.object?.name ?? b.expression?.left?.object?.object?.name ?? '')) + (c.program.body as Node[]).map((b) => (b.expression?.left?.property?.name === 'exports' ? 'exports' : '')).join(' '))) todo.push({ n: c.program, c });
  };
  const named = (name: string, c: Code, at: number) => {
    const t = tableOf(c);
    const own = within(t, name, at);
    if (own) return void own.nodes.forEach((n) => todo.push({ n, c }));
    const b = t.brought.get(name);
    if (b) for (const f of files(c, b.spec)) given(f, b.want);
  };
  while (todo.length) {
    const { n, c } = todo.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    // A type runs nothing.
    if (/^TSType|^TSInterface/.test(n.type)) continue;
    if (n.type === 'Identifier' || n.type === 'JSXIdentifier') named(n.name, c, n.start);
    if (c.loose.has(n)) for (const f of files(c, c.loose.get(n)!)) given(f, undefined);
    if (/CallExpression$/.test(n.type) && isMember(n.callee)) {
      // svc.find(), where svc was handed in: by the name of the method alone.
      const on = n.callee.object as Node;
      const t = tableOf(c);
      if (on.type === 'ThisExpression' || (on.type === 'Identifier' && !HANDED.test(on.name) && (within(t, on.name, on.start)?.handed ?? !t.brought.has(on.name))) || (isMember(on) && on.object.type === 'ThisExpression')) for (const x of p.inner.get(n.callee.property?.name ?? '') ?? []) todo.push(x);
    }
    const away = handlers(p, other, n);
    const skip = new Set<Node>(away);
    if (isMember(n) && !n.computed) {
      skip.add(n.property);
      if (SETTING.test(n.property.name ?? '') && n.property.name !== n.object?.name) skip.add(n.object);
      // The name is a mention all the same.
      seen.add(n.property);
    }
    if (/^(?:ObjectProperty|ObjectMethod|ClassMethod|ClassProperty)$/.test(n.type) && !n.computed && n.key !== n.value) { skip.add(n.key); seen.add(n.key); }
    for (const x of children(n)) if (!skip.has(x)) todo.push({ n: x, c });
  }
  return seen;
}

// What a thing that was seen turns on, by its kind: where a redirect leads, and by which address a limit counts.
// Undefined where the code that decides it was not found, or loads more by a name made while it runs: then everything
// may have a part.
const COOKIE_FLAG = /^(?:secure|httpOnly|sameSite|maxAge|expires)$/;
const LIMITS = /limit|throttl|slowDown/i;
const APPS = /^(?:fastify|express|Hono|Koa|restify)$/i;
const MADE = (n: Node) => (n.type === 'ImportExpression' && text(n.source) === undefined) || (n.type === 'CallExpression' && ((n.callee.type === 'Import' || n.callee.name === 'require') && text(n.arguments[0]) === undefined || n.callee.name === 'eval'));
const TESTS = /^(?:IfStatement|ConditionalExpression|LogicalExpression|BinaryExpression|UnaryExpression|SwitchStatement|SwitchCase)$/;
export type Kind = 'redirect' | 'limit';
export function turnsOn(p: Parts, other: Other, kind: Kind): ((file: string, node: Node, above: Node[]) => boolean) | undefined {
  const everywhere = (ok: (n: Node) => boolean) => [...p.code.values()].flatMap((c) => { const out: At[] = []; walk(c.program, (n) => void (ok(n) && out.push({ n, c }))); return out; });
  const called = (n: Node): string => (isMember(n.callee) ? n.callee.property?.name : n.callee?.name) ?? '';
  const puts = p.puts.filter(({ n }) => !other(...likePutOn(n)!));
  const args = (of: At[]) => of.flatMap(({ n, c }) => (n.arguments as Node[]).map((a) => ({ n: a, c })));
  // Settings of the app itself: who it takes a caller for is one.
  const made = everywhere((n) => /^(?:Call|New)Expression$/.test(n.type) && APPS.test(called(n)) || n.type === 'CallExpression' && /^(?:set|enable|disable)$/.test(called(n)) && text(n.arguments[0]) === 'trust proxy');
  const own = kind === 'redirect' ? args(puts) : args([...made, ...everywhere((n) => n.type === 'CallExpression' && LIMITS.test(called(n)))]);
  if (!puts.length || !own.length) return undefined;
  const decides = ledTo(p, own, other);
  if ([...decides].some(MADE)) return undefined;
  // What stands before every route may end a request early, and a value may be tested far from where it is read: all of
  // it counts but what is only written into a header.
  const before = ledTo(p, args(p.guards), other);
  const keys = (of: Set<Node>) => { const out = new Set<string>(); for (const c of p.code.values()) walk(c.program, (n) => void (of.has(n) && out.add(`${c.file}:${keyOf(n)}`))); return out; };
  const [inOwn, inBefore] = [keys(decides), keys(before)];
  const guards = new Set(p.guards.map(({ n }) => n));
  const holdsGuard = new Map<Node, boolean>();
  const around = (n: Node) => { if (!holdsGuard.has(n)) { let has = false; walk(n, (x) => void (has ||= guards.has(x) || [...guards].some((g) => keyOf(g) === keyOf(x)))); holdsGuard.set(n, has); } return holdsGuard.get(n)!; };
  return (file, node, above) => {
    if (!p.code.has(file)) return true;
    const key = `${file}:${keyOf(node)}`;
    const flag = above.some((n) => n.type === 'ObjectProperty' && !n.computed && COOKIE_FLAG.test(nameIn(n.key) ?? ''));
    if (inOwn.has(key)) return !(kind === 'redirect' && flag);
    const header = above.some((n, i) => n.type === 'CallExpression' && isMember(n.callee) && /^(?:set|header|setHeader)$/.test(n.callee.property?.name ?? '') && n.arguments.length === 2 && n.arguments[1] === (above[i + 1] ?? node));
    return !flag && !header && (inBefore.has(key) || above.some((n) => TESTS.test(n.type) && around(n)));
  };
}
const nameIn = (n: Node | undefined): string | undefined => n?.name ?? (typeof n?.value === 'string' ? n.value : undefined);

// Gives back whether a node stands in code that only other routes' handlers lead to.
export function onlyElsewhere(p: Parts, other: Other): (file: string, node: Node) => boolean {
  const open = openOf(p);
  const put: At[] = [];
  spread(p, [...open, ...[...p.units.values()].flat()], other, put);
  const theirs = spread(p, put);
  // What no other route leads to may be called by a framework, so it counts as run.
  const reached = spread(p, [...open, ...[...p.units].flatMap(([name, of]) => (CONVENTION.test(name) ? of : of.filter(({ n }) => !theirs.has(n))))], other, []);
  const at = new Map<string, Map<string, Node>>();
  return (file, node) => {
    const code = p.code.get(file);
    if (!code) return false;
    let nodes = at.get(file);
    if (!nodes) {
      nodes = new Map();
      if (!walk(code.program, (n) => nodes!.set(keyOf(n), n))) return false;
      at.set(file, nodes);
    }
    const n = nodes.get(keyOf(node));
    return n !== undefined && theirs.has(n) && !reached.has(n);
  };
}
