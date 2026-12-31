import { type Node, programOf, walk } from './js-tree.js';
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
