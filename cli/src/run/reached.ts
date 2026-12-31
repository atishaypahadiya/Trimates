import { type Node, programOf, walk } from './js-tree.js';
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
type Code = { program: Node; units: Unit[]; open: Node[]; alias: Map<string, string[]> };

const children = (n: Node): Node[] => Object.entries(n).flatMap(([k, v]) => (k === 'loc' || !v || typeof v !== 'object' ? [] : (Array.isArray(v) ? v : [v]).filter((x) => x && typeof x === 'object' && typeof x.type === 'string'))) as Node[];
const all = (n: Node, ok: (x: Node) => boolean): boolean => ok(n) && children(n).every((c) => all(c, ok));

function codeOf(program: Node): Code {
  const out: Code = { program, units: [], open: [], alias: new Map() };
  const take = (n: Node | undefined, whole: Node) => {
    if (n?.type === 'FunctionDeclaration' && n.id) return void out.units.push({ name: n.id.name, node: n });
    if (n?.type === 'VariableDeclaration') {
      for (const d of n.declarations as Node[]) {
        // A value worked out from others changes nothing until something names it.
        if (d.id?.type === 'Identifier' && d.init && (FN.test(d.init.type) || all(d.init, (x) => PURE.test(x.type)))) out.units.push({ name: d.id.name, node: d });
        else out.open.push(d);
      }
      return;
    }
    out.open.push(n ?? whole);
  };
  for (const s of program.body as Node[]) {
    if (/^(?:ImportDeclaration|ExportNamedDeclaration)$/.test(s.type)) {
      // That it is brought in, or let out, runs nothing; under another name, that name leads to it.
      for (const x of (s.specifiers ?? []) as Node[]) {
        const [from, to] = [x.imported ?? x.local, s.type === 'ImportDeclaration' ? x.local : x.exported].map((i) => i?.name ?? i?.value);
        if (from && to && from !== to) out.alias.set(to, [...(out.alias.get(to) ?? []), from]);
      }
      if (s.type === 'ExportNamedDeclaration' && s.declaration) take(s.declaration, s);
    } else take(s, s);
  }
  return out;
}

// The parts of the project's code, once for all questions. Undefined where names cannot tell what leads where.
export type Parts = Map<string, Code>;
export function partsOf(files: Files, sources: string[]): Parts | undefined {
  if (files.files.some((f) => PAGES.test(f) && !/node_modules/.test(f))) return undefined;
  const out: Parts = new Map();
  let left = MAX;
  for (const f of sources) {
    const text = files.read(f);
    if (text === undefined || (left -= text.length / 20) < 0) return undefined;
    // What a file brings in by a name made while it runs, nothing here says.
    if (/\beval\s*\(|new Function\b|\b(?:import|require)\s*\(\s*(?!['"`][^$`]*['"`]\s*[,)])/.test(text)) return undefined;
    const program = programOf(f, text);
    if (!program) return undefined;
    out.set(f, codeOf(program));
  }
  return out;
}

// Whose methods put handlers on routes. A cache's get('/key', load) runs what it is given for whoever asks.
const SERVER = /^(?:app|router|routes?|server|fastify|hono|express)$|(?:App|Router|Routes|Server|Fastify)$/;
const METHOD = /^(?:get|post|put|patch|delete|options|head|all)$/;
const text = (n: Node | undefined): string | undefined => (n?.type === 'StringLiteral' ? n.value : n?.type === 'TemplateLiteral' && n.quasis.length === 1 ? n.quasis[0].value.cooked : undefined);
// The method and path a call puts handlers on, or undefined.
function putOn(call: Node): [string, string] | undefined {
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression' || !METHOD.test(call.callee.property?.name ?? '')) return undefined;
  let on = call.callee.object as Node;
  while (on.type === 'CallExpression' && on.callee.type === 'MemberExpression') on = on.callee.object;
  const path = text(call.arguments[0]);
  return on.type === 'Identifier' && SERVER.test(on.name) && path?.startsWith('/') ? [call.callee.property.name, path] : undefined;
}

const keyOf = (n: Node) => `${n.type}:${n.start}:${n.end}`;
// other: whether a method and path written in the code are plainly none of the routes asked. Gives back whether a node stands in
// code that only other routes' handlers lead to.
export function onlyElsewhere(parts: Parts, other: (method: string, path: string) => boolean): (file: string, node: Node) => boolean {
  const units = new Map<string, Node[]>();
  const alias = new Map<string, string[]>();
  for (const c of parts.values()) {
    for (const u of c.units) units.set(u.name, [...(units.get(u.name) ?? []), u.node]);
    for (const [k, v] of c.alias) alias.set(k, [...(alias.get(k) ?? []), ...v]);
  }
  const isFunction = (name: string) => { const of = [name, ...(alias.get(name) ?? [])].flatMap((n) => units.get(n) ?? []); return of.length > 0 && of.every((n) => n.type === 'FunctionDeclaration' || FN.test(n.init?.type)); };
  // Those written there and those named there. A call there runs at start, and what it gives back is not known.
  const handlers = (call: Node) => {
    const on = putOn(call);
    if (!on || !other(...on)) return [];
    return (call.arguments as Node[]).slice(1).filter((a) => FN.test(a.type) || (a.type === 'Identifier' && isFunction(a.name)));
  };
  const spread = (from: Node[], put?: Node[]) => {
    const seen = new Set<Node>();
    const names = new Set<string>();
    const todo = [...from];
    const named = (name: string) => {
      if (names.has(name)) return;
      names.add(name);
      for (const n of units.get(name) ?? []) todo.push(n);
      (alias.get(name) ?? []).forEach(named);
    };
    while (todo.length) {
      const n = todo.pop()!;
      if (seen.has(n)) continue;
      seen.add(n);
      if (n.type === 'Identifier' || n.type === 'JSXIdentifier') named(n.name);
      else if (n.type === 'StringLiteral') named(n.value);
      const away = put ? handlers(n) : [];
      put?.push(...away);
      const own = /^(?:FunctionDeclaration|VariableDeclarator)$/.test(n.type) ? n.id : undefined;
      for (const c of children(n)) if (c !== own && !away.includes(c)) todo.push(c);
    }
    return seen;
  };
  const open = [...parts.values()].flatMap((c) => c.open);
  const put: Node[] = [];
  spread([...open, ...[...units.values()].flat()], put);
  const theirs = spread(put);
  // What no other route leads to may be called by a framework, so it counts as run.
  const reached = spread([...open, ...[...units].flatMap(([name, nodes]) => (CONVENTION.test(name) ? nodes : nodes.filter((n) => !theirs.has(n))))], []);
  const at = new Map<string, Map<string, Node>>();
  return (file, node) => {
    const code = parts.get(file);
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
