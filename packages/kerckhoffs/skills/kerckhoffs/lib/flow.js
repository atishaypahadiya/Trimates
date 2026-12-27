// Where a value starts: followed back from the place it is used, through
// names, fields, calls, props and imports, to the request, a stored record,
// the machine the code runs on, or the code itself. Nothing is run. What
// cannot be followed is `unknown`, never taken for safe.
//
// A start is { k, file, line, field, what }:
//   request  what a caller sends: a query, a body, a path, the page's address
//   person   what another person sends straight to this one (a socket message)
//   stored   what a database gives back
//   reply    what another server, or this app's own API, answers
//   own      the machine or the person running the code: argv, env, its files
//   host     the address this app is reached at
//   fixed    written in the code, made by it, a number, or cleaned for the use
//   unknown  not followed, and `what` says where it stopped

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseText } from './parse.js';
import { decode } from './isolate.js';
import { Modules } from './app/modules.js';

const STEPS = 6000;
const DEEP = 60;
const CALLERS = 30;
export const LARGEST = 1_500_000;
const FN = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/;
const isFn = (n) => !!n && FN.test(n.type);
const WRAP = /^(?:TSAsExpression|TSNonNullExpression|TSSatisfiesExpression|TSTypeAssertion|TypeCastExpression|ParenthesizedExpression|AwaitExpression|ChainExpression|JSXExpressionContainer|TSInstantiationExpression)$/;
export const bare = (n) => { let at = n; while (at && WRAP.test(at.type)) at = at.expression ?? at.argument; return at; };
const keyName = (n, computed) => (!n ? null : n.type === 'PrivateName' ? n.id.name : !computed && n.type === 'Identifier' ? n.name : n.type === 'StringLiteral' || n.type === 'NumericLiteral' ? String(n.value) : null);
const isMember = (n) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';
const isCall = (n) => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression';
const nameOf = (callee) => { const c = bare(callee); return c?.type === 'Identifier' ? c.name : isMember(c) ? keyName(c.property, c.computed) : null; };
const SKIP = new Set(['loc', 'start', 'end', 'extra', 'range', 'leadingComments', 'trailingComments', 'innerComments', 'typeParameters', 'returnType']);
export function* children(n) {
  for (const k in n) {
    if (SKIP.has(k)) continue;
    const v = n[k];
    if (Array.isArray(v)) { for (const x of v) if (x?.type) yield x; } else if (v?.type) yield v;
  }
}

// The language's own: what they answer holds no text of what they were given.
const COUNTS = /^(?:toFixed|indexOf|findIndex|lastIndexOf|charCodeAt|codePointAt|localeCompare|toISOString|includes|some|every|has|test|startsWith|endsWith|getTime|getFullYear|getMonth|getDate|getTimezoneOffset)$/;
const NUMBER = /^(?:parseInt|parseFloat|Number|BigInt|Boolean|isNaN|isFinite)$/;
const NUMERIC = /^(?:parseInt|parseFloat|Number|BigInt|Boolean|isNaN|round|floor|ceil|abs|min|max|random|now|isInteger|isSafeInteger)$/;
const MADE = /^(?:randomUUID|randomBytes|randomInt|uuid|uuidv4|uuidv7|v4|v7|nanoid|createId|cuid|ulid|useId|createObjectURL|toDataURL|createHash|digest|createHmac)$/;
const MAKERS = /^(?:(?:node:)?crypto|uuid|nanoid|@paralleldrive\/cuid2|cuid|ulidx?|react|qrcode)$/;
const SCHEMAS = /^(?:zod(?:\/.*)?|@hono\/zod-openapi|valibot|yup|@sinclair\/typebox)$/;
// Only their own text or list goes on; what they are given picks a part of it.
const PART = /^(?:toString|trim|trimStart|trimEnd|slice|substring|substr|toLowerCase|toUpperCase|toLocaleLowerCase|toLocaleUpperCase|normalize|repeat|at|charAt|split|flat|reverse|sort|toSorted|toReversed|filter|find|findLast|values|entries|pop|shift|match|matchAll|clone)$/;
// These hand back what they were given, or a part of it.
const SAME = /^(?:String|toString|trim|trimStart|trimEnd|slice|substring|substr|toLowerCase|toUpperCase|toLocaleLowerCase|toLocaleUpperCase|normalize|padStart|padEnd|repeat|at|charAt|join|concat|split|flat|reverse|sort|toSorted|toReversed|filter|find|findLast|values|entries|fromEntries|from|pop|shift|assign|freeze|structuredClone|clone|resolve|all|allSettled|stringify|parse|decodeURIComponent|decodeURI|unescape|atob|btoa|match|matchAll|exec|raw|toRaw|unref|computed|ref|shallowRef|reactive|readonly|cache|memo|forwardRef|format|toValue|unwrap|Promise|Array|Object|URLSearchParams|URL|Date|Set|Map|dedent)$/;
const EACH = /^(?:map|flatMap|forEach|filter|find|findLast|some|every|sort|findIndex)$/;
const REQUEST_FIELD = /^(?:query|body|params|param|queries|parseBody|rawBody|files|file|headers|header|cookies|cookie|searchParams|search|pathname|href|url|originalUrl|json|text|formData|valid|pathParameters|queryStringParameters)(?:\(\))?$/;
const REQUEST_NAME = /^_?(?:req|request|ctx|c|context|event|evt|args)$/;
const ROUTE_FILE = /(?:^|\/)route\.[jt]sx?$/;
const METHOD = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const PAGE = /(?:^|\/)(?:page|layout|default|template)\.[jt]sx?$/;
const FETCH = /^(?:fetch|\$fetch|ofetch|axios|ky|got|request|useFetch|useSWR|useQuery|useSuspenseQuery|useLazyFetch|useMutation|useLoaderData|useRouteLoaderData|useActionData|mutateAsync|\$get|\$post|\$put|\$patch|\$delete|fetchApi|apiFetch|invoke)$/;
const STORE = /^(?:findMany|findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findOne|findAll|findById|findByPk|queryRaw|\$queryRaw|\$queryRawUnsafe|queryRow|maybeSingle|single|toArray|getDocs|getDoc|hgetall|hget|lrange|query|execute|returning|onSnapshot)$/;
const NODE = /^(?:node:)?(?:path|os|url|fs|fs\/promises|child_process|readline|readline\/promises|util)$/;
export const TYPED = 'what is typed for the command as it starts or runs';
const ASKS = /^(?:(?:node:)?readline(?:\/promises)?|prompts|inquirer|@inquirer\/.*|@clack\/prompts|enquirer|commander|yargs|minimist)$/;
const TOOL = /(?:^|\/)(?:scripts?|bin|tools?|tooling|\.github|\.husky|ci|bench(?:marks?)?|generators?|migrations?|prisma)\//i;

class Binding {
  constructor(props) { this.writes = []; this.puts = []; this.path = []; Object.assign(this, props); }
}

export class Flow {
  constructor(root, files = []) {
    this.root = root;
    this.files = files;
    this.modules = null;
    this.opened = new Map();
    this.texts = new Map();
    this.unread = new Map();
  }

  text(file) {
    if (!this.texts.has(file)) { let t = null; try { t = decode(readFileSync(join(this.root, file))); } catch { t = null; } this.texts.set(file, t); }
    return this.texts.get(file);
  }

  // A file as a tree with its names bound, or null with the reason in unread.
  open(file) {
    if (this.opened.has(file)) return this.opened.get(file);
    this.opened.set(file, null);
    const text = this.text(file);
    if (text === null || !/\.(?:[cm]?[jt]sx?|vue|svelte|html?)$/.test(file)) return null;
    if (text.length > LARGEST) { this.unread.set(file, 'it is too large to follow'); return null; }
    let f = null;
    try {
      const markup = /\.(?:vue|svelte|html?)$/.test(file);
      const code = markup ? scripts(text) : text;
      const program = parseText(markup ? `${file}.${/<script[^>]*\blang=["']ts/.test(text) ? 'ts' : 'js'}` : file, code);
      f = this.bind({ file, text, program, markup });
    } catch (e) { this.unread.set(file, e.message); }
    this.opened.set(file, f);
    return f;
  }

  bind(f) {
    Object.assign(f, { parent: new Map(), scope: new Map(), calls: new Map(), passed: new Map(), tags: new Map(), exports: new Map(), stars: [], loose: [], types: new Map() });
    const add = (map, k, v) => { if (!k) return; if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
    const declare = (scope, name, props) => { const b = new Binding({ name, f, ...props }); if (!scope.names.has(name)) scope.names.set(name, b); return b; };
    const pattern = (scope, p, props, path = []) => {
      if (!p) return;
      if (p.type === 'Identifier') declare(scope, p.name, { ...props, id: p, path, type: p.typeAnnotation?.typeAnnotation ?? props.type });
      else if (p.type === 'AssignmentPattern') pattern(scope, p.left, { ...props, other: p.right }, path);
      else if (p.type === 'RestElement') pattern(scope, p.argument, props, props.kind === 'param' && !path.length ? ['...'] : path);
      else if (p.type === 'TSParameterProperty') pattern(scope, p.parameter, props, path);
      else if (p.type === 'ObjectPattern') { const type = p.typeAnnotation?.typeAnnotation ?? props.type; for (const q of p.properties) q.type === 'RestElement' ? pattern(scope, q.argument, { ...props, type }, path) : pattern(scope, q.value, { ...props, type }, [...path, keyName(q.key, q.computed) ?? '*']); }
      else if (p.type === 'ArrayPattern') p.elements.forEach((q, i) => pattern(scope, q, props, [...path, String(i)]));
    };
    const visit = (n, scope, parent) => {
      f.parent.set(n, parent);
      let here = scope;
      if (n.type === 'Program' || isFn(n) || /^(?:BlockStatement|ForStatement|ForOfStatement|ForInStatement|CatchClause|SwitchStatement)$/.test(n.type)) here = { up: scope, names: new Map(), fn: isFn(n) || n.type === 'Program' ? n : scope.fn };
      if (n.type === 'Program') f.top = here;
      f.scope.set(n, here);
      if (isFn(n)) {
        if (n.type === 'FunctionDeclaration' && n.id) declare(scope, n.id.name, { kind: 'fn', init: n });
        if (n.type === 'FunctionExpression' && n.id) declare(here, n.id.name, { kind: 'fn', init: n });
        n.params.forEach((p, i) => pattern(here, p, { kind: 'param', fn: n, index: i }));
      } else if (n.type === 'ClassDeclaration' && n.id) declare(scope, n.id.name, { kind: 'class', init: n });
      else if (n.type === 'VariableDeclaration') {
        const loop = parent && /^For(?:Of|In)Statement$/.test(parent.type) && parent.left === n ? parent : null;
        let at = here;
        if (n.kind === 'var') while (at.up && at.fn === at.up.fn) at = at.up;
        for (const d of n.declarations) pattern(at, d.id, { kind: 'var', init: loop ? loop.right : d.init, decl: d, declared: !!n.declare }, loop ? [loop.type === 'ForInStatement' ? '#' : '*'] : []);
      } else if (n.type === 'ImportDeclaration') {
        for (const s of n.specifiers) declare(scope, s.local.name, { kind: 'import', from: n.source.value, want: s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportNamespaceSpecifier' ? '*' : s.imported.name ?? s.imported.value });
      } else if (n.type === 'CatchClause' && n.param) pattern(here, n.param, { kind: 'caught' });
      else if (n.type === 'TSEnumDeclaration') declare(scope, n.id.name, { kind: 'enum' });
      else if (n.type === 'TSInterfaceDeclaration' || n.type === 'TSTypeAliasDeclaration') f.types.set(n.id.name, n);
      else if (isCall(n) || n.type === 'NewExpression') { add(f.calls, nameOf(n.callee), n); n.arguments.forEach((a, i) => { if (a.type === 'Identifier') add(f.passed, a.name, [n, i]); }); }
      else if (n.type === 'JSXOpeningElement') add(f.tags, n.name.type === 'JSXIdentifier' ? n.name.name : n.name.property?.name, n);
      if (n.type === 'AssignmentExpression' || (isCall(n) && /^(?:push|unshift|add|append|set|assign)$/.test(nameOf(n.callee) ?? ''))) f.loose.push([n, here]);
      if (n.type === 'ExportNamedDeclaration') {
        for (const s of n.specifiers) if (s.exported) f.exports.set(s.exported.name ?? s.exported.value, n.source ? { from: n.source.value, want: s.type === 'ExportNamespaceSpecifier' ? '*' : s.local.name ?? s.local.value } : { name: s.local.name });
        const d = n.declaration;
        if (d?.id) f.exports.set(d.id.name, { name: d.id.name });
        for (const v of d?.declarations ?? []) if (v.id.type === 'Identifier') f.exports.set(v.id.name, { name: v.id.name });
      } else if (n.type === 'ExportDefaultDeclaration') f.exports.set('default', { node: n.declaration });
      else if (n.type === 'ExportAllDeclaration') f.stars.push(n.source.value);
      for (const c of children(n)) visit(c, here, n);
    };
    visit(f.program, null, null);
    for (const [n, scope] of f.loose) {
      if (n.type === 'AssignmentExpression') {
        const left = bare(n.left);
        if (left.type === 'Identifier') this.lookup(scope, left.name)?.writes.push(n.right);
        else if (isMember(left)) {
          const { root, path } = spine(left);
          const whole = path.join('.');
          if (root?.type === 'Identifier' && (root.name === 'exports' || whole.startsWith('exports') && root.name === 'module')) {
            const rest = root.name === 'module' ? path.slice(1) : path;
            if (rest.length) f.exports.set(rest[0], { node: n.right });
            else if (bare(n.right).type === 'ObjectExpression') { f.exports.set('default', { node: n.right }); for (const p of bare(n.right).properties) if (p.key) f.exports.set(keyName(p.key, p.computed), { node: p.value ?? p }); } else f.exports.set('default', { node: n.right });
          } else if (root?.type === 'Identifier') this.lookup(scope, root.name)?.puts.push({ path, node: n.right });
        }
      } else {
        const callee = bare(n.callee);
        if (!isMember(callee)) continue;
        const { root, path } = spine(callee.object);
        const name = nameOf(callee);
        const target = name === 'assign' ? spine(n.arguments[0]) : { root, path };
        const b = target.root?.type === 'Identifier' && this.lookup(scope, target.root.name);
        if (b) for (const a of name === 'set' || name === 'assign' || name === 'append' ? n.arguments.slice(1) : n.arguments) b.puts.push({ path: name === 'assign' ? target.path : [...target.path, '*'], node: a });
      }
    }
    return f;
  }

  lookup(scope, name) { for (let s = scope; s; s = s.up) if (s.names.has(name)) return s.names.get(name); return null; }

  scopeOf(f, n) { for (let at = n; at; at = f.parent.get(at)) if (f.scope.has(at)) return f.scope.get(at); return f.top; }

  // The definition an import or an export stands for: { node, f } or { ext }.
  module(from, spec) {
    if (/\.(?:css|scss|svg|png|jpe?g|md|mdx|txt|sql|json|ya?ml)(?:\?|$)|\?(?:raw|url|inline)$/.test(spec)) return { own: spec };
    this.modules ??= new Modules(this.root);
    const r = this.modules.resolve(from, spec);
    return r.file ? { f: this.open(r.file), file: r.file } : r.ext ? { ext: r.ext } : {};
  }

  exported(f, want, seen = new Set()) {
    if (!f || seen.has(`${f.file}|${want}`)) return null;
    seen.add(`${f.file}|${want}`);
    const e = f.exports.get(want);
    if (e?.node) return this.def(e.node, f, 0) ?? { node: e.node, f };
    if (e?.name) return this.def({ type: 'Identifier', name: e.name, top: true }, f, 0);
    if (e?.from) { const m = this.module(f.file, e.from); return m.f ? e.want === '*' ? { space: m.f } : this.exported(m.f, e.want, seen) : m.ext ? { ext: m.ext, want: e.want } : null; }
    for (const s of f.stars) { const m = this.module(f.file, s); const got = m.f && this.exported(m.f, want, seen); if (got) return got; }
    return null;
  }

  // What a name or a field is defined as, when one definition stands for it:
  // { node, f }, { space } for a whole module, { ext, want } for a package's.
  def(node, f, depth = 0) {
    const n = bare(node);
    if (!n || depth > 12) return null;
    if (isFn(n) || /^(?:Class(?:Declaration|Expression)|ObjectExpression|ArrayExpression)$/.test(n.type)) return { node: n, f };
    if (n.type === 'Identifier') {
      const b = this.lookup(n.top ? f.top : this.scopeOf(f, n), n.name);
      if (!b) return null;
      if (b.kind === 'import') {
        const m = this.module(f.file, b.from);
        if (m.ext) return { ext: m.ext, want: b.want };
        if (!m.f) return null;
        return b.want === '*' ? { space: m.f } : this.exported(m.f, b.want);
      }
      if (b.kind === 'fn' || b.kind === 'class') return { node: b.init, f };
      if (b.kind !== 'var' || !b.init || b.writes.length) return null;
      const d = this.def(b.init, f, depth + 1);
      return b.path.reduce((at, p) => at && this.field(at, p, depth + 1), d) ?? (b.path.length ? null : { node: b.init, f, binding: b });
    }
    if (n.type === 'ThisExpression') { for (let at = f.parent.get(n); at; at = f.parent.get(at)) if (/^Class/.test(at.type) && at.body?.type === 'ClassBody') return { node: at, f }; return null; }
    if (isMember(n)) { const o = this.def(n.object, f, depth + 1); const key = keyName(n.property, n.computed); return o && key ? this.field(o, key, depth + 1) : null; }
    if (n.type === 'NewExpression') { const c = this.def(n.callee, f, depth + 1); return c?.node && /^Class/.test(c.node.type) ? c : c?.ext ? c : { node: n, f }; }
    if (isCall(n)) {
      const name = nameOf(n.callee);
      if (name === 'require' && n.arguments[0]?.type === 'StringLiteral') { const m = this.module(f.file, n.arguments[0].value); return m.f ? { space: m.f } : m.ext ? { ext: m.ext, want: '*' } : null; }
      if (/^(?:useCallback|memo|forwardRef|cache|useMemo|debounce|throttle|freeze)$/.test(name ?? '') && n.arguments[0]) return name === 'useMemo' ? null : this.def(n.arguments[0], f, depth + 1);
      const c = this.def(n.callee, f, depth + 1);
      if (c?.ext) return { ext: c.ext, want: c.want, node: n, f };
    }
    return null;
  }

  field(at, key, depth) {
    if (at.space) return this.exported(at.space, key) ?? (key === 'default' ? { space: at.space } : null);
    if (at.ext) return { ext: at.ext, want: key };
    const n = at.node;
    if (/^Class/.test(n.type)) {
      const m = n.body.body.find((x) => keyName(x.key, x.computed) === key);
      if (m && isFn(m)) return { node: m, f: at.f };
      return m?.value ? this.def(m.value, at.f, depth + 1) : null;
    }
    if (n.type === 'ObjectExpression') {
      const p = n.properties.find((x) => x.key && keyName(x.key, x.computed) === key);
      return p ? this.def(p.value ?? p, at.f, depth + 1) ?? (p.value ? { node: p.value, f: at.f } : null) : null;
    }
    return null;
  }

  // Every start of the value an expression gives at the place it stands.
  // sink: { clean(call, name, def), stop(node) } says what makes a value safe there.
  starts(node, f, sink = {}) {
    this.left = STEPS;
    this.sink = sink;
    this.active = new Set();
    this.found = new Map();
    this.at(node, f, null, [], 0);
    return [...this.found.values()];
  }

  start(k, node, f, path = [], what = '', checked = false) {
    const line = node?.loc?.start.line ?? null;
    const field = [...path].reverse().find((p) => /^[A-Za-z_][\w-]*$/.test(p)) ?? null;
    const key = `${k}|${k === 'fixed' ? '' : `${f.file}|${line}|${field}|${what}`}`;
    if (!this.found.has(key) && this.found.size < 60) this.found.set(key, { k, file: f.file, line, field, what, ...(checked ? { checked } : {}) });
  }

  many(nodes, f, ctx, path, depth) { for (const n of nodes) if (n) this.at(n, f, ctx, path, depth); }

  at(node, f, ctx, path, depth) {
    const n = bare(node);
    if (!n) return;
    if (--this.left < 0 || depth > DEEP) { this.start('unknown', n, f, path, 'it goes through more code than this reader follows'); return; }
    const key = `${f.file}|${n.start}|${n.end}|${n.type}|${path.join('.')}|${ctx?.id ?? 0}`;
    if (this.active.has(key)) return;
    this.active.add(key);
    this.visit(n, f, ctx, path, depth + 1);
  }

  visit(n, f, ctx, path, depth) {
    if (this.sink.stop?.(n, f, this, ctx)) return this.start('fixed', n, f);
    if (path[path.length - 1] === 'length' && path.length === 1 && !this.bag(n, f)) return this.start('fixed', n, f);
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': case 'NullLiteral': case 'RegExpLiteral': case 'BigIntLiteral':
      case 'UpdateExpression': case 'JSXElement': case 'JSXFragment': case 'ClassExpression': case 'ClassDeclaration': case 'JSXText': case 'ImportMeta': case 'MetaProperty':
        return this.start('fixed', n, f);
      case 'UnaryExpression': return this.start('fixed', n, f);
      case 'TemplateLiteral': return this.sink.parts ? this.pieces(n, f, ctx, path, depth) : (this.start('fixed', n, f), this.many(n.expressions, f, ctx, [], depth));
      case 'TaggedTemplateExpression': if (/^(?:sql|db|pool|client|tx|trx|prisma)$/i.test(rootName(n.tag) ?? '')) return this.start('stored', n, f, path, 'what a query reads');
        return this.many(n.quasi.expressions, f, ctx, [], depth), this.start('fixed', n, f);
      case 'BinaryExpression':
        if (n.operator !== '+') return this.start('fixed', n, f);
        return this.sink.parts ? this.pieces(n, f, ctx, path, depth) : this.many([n.left, n.right], f, ctx, [], depth);
      case 'LogicalExpression': return this.many(n.operator === '&&' ? [n.right] : [n.left, n.right], f, ctx, path, depth);
      case 'ConditionalExpression': return this.many([n.consequent, n.alternate], f, ctx, path, depth);
      case 'SequenceExpression': return this.at(n.expressions.at(-1), f, ctx, path, depth);
      case 'AssignmentExpression': return this.at(n.right, f, ctx, path, depth);
      case 'YieldExpression': return this.at(n.argument, f, ctx, path, depth);
      case 'SpreadElement': return this.at(n.argument, f, ctx, path, depth);
      case 'ArrayExpression': {
        const [p, ...rest] = path;
        const one = /^\d+$/.test(p ?? '') && !n.elements.some((e) => e?.type === 'SpreadElement') ? n.elements[Number(p)] : null;
        if (!n.elements.length) return this.start('fixed', n, f);
        if (one) return this.at(one, f, ctx, rest, depth);
        return this.many(n.elements.slice(0, 200), f, ctx, p === '*' || /^\d+$/.test(p ?? '') ? rest : path, depth);
      }
      case 'ObjectExpression': {
        const [p, ...rest] = path;
        if (p === '#') return n.properties.some((x) => x.type === 'SpreadElement' || x.computed) ? this.start('unknown', n, f, [], 'its names are worked out as the code runs') : this.start('fixed', n, f);
        const named = p && p !== '*' ? n.properties.filter((x) => x.key && keyName(x.key, x.computed) === p) : [];
        if (named.length) {
          // { sort: 'id', ...query }: what is spread after a name takes its place.
          const last = n.properties.indexOf(named.at(-1));
          const over = n.properties.slice(last + 1);
          this.many(over.filter((x) => x.type === 'SpreadElement'), f, ctx, path, depth);
          this.many(over.filter((x) => x.computed && keyName(x.key, true) === null).map((x) => x.value ?? x), f, ctx, rest, depth);
          return this.many(named.map((x) => x.value ?? x), f, ctx, rest, depth);
        }
        const spread = n.properties.filter((x) => x.type === 'SpreadElement');
        if (p && p !== '*') { const loose = n.properties.filter((x) => x.computed && keyName(x.key, true) === null); if (!spread.length && !loose.length) return this.start('fixed', n, f); this.many(spread, f, ctx, path, depth); return this.many(loose.map((x) => x.value ?? x), f, ctx, rest, depth); }
        if (!n.properties.length) return this.start('fixed', n, f);
        return this.many(n.properties.slice(0, 200).map((x) => (x.type === 'SpreadElement' ? x.argument : x.value ?? x)), f, ctx, p === '*' ? rest : path, depth);
      }
      case 'ArrowFunctionExpression': case 'FunctionExpression': case 'FunctionDeclaration': case 'ObjectMethod': case 'ClassMethod':
        return this.start('fixed', n, f);
      case 'Identifier': return this.name(n, f, ctx, path, depth);
      case 'MemberExpression': case 'OptionalMemberExpression': return this.member(n, f, ctx, path, depth);
      case 'CallExpression': case 'OptionalCallExpression': case 'NewExpression': return this.call(n, f, ctx, path, depth);
      case 'JSXOpeningElement': return this.props(n, f, ctx, path, depth);
      case 'ThisExpression': return this.start('unknown', n, f, path, 'it is kept on an object whose making was not followed');
      default: return this.start('unknown', n, f, path, 'this reader does not follow it');
    }
  }

  // What a piece of the reading finds, kept apart from the rest.
  aside(read) {
    const [found, active] = [this.found, this.active];
    this.found = new Map(); this.active = new Set(active);
    read();
    const got = [...this.found];
    this.found = found; this.active = active;
    return got;
  }

  builtin(on, f, names) { return on.type === 'Identifier' && names.test(on.name) && !this.lookup(this.scopeOf(f, on), on.name); }

  // createHash('sha256').update(x), whose digest is letters and digits.
  hashes(on, f) {
    let at = bare(on);
    for (let k = 0; k < 6; k++) {
      if (at?.type === 'Identifier') { const b = this.lookup(this.scopeOf(f, at), at.name); if (b?.kind !== 'var' || b.writes.length || b.path.length) return false; at = bare(b.init); }
      if (!isCall(at)) return false;
      if (/^createH(?:ash|mac)$/.test(nameOf(at.callee) ?? '')) { const d = this.def(at.callee, f); const o = isMember(bare(at.callee)) && bare(bare(at.callee).object); return MAKERS.test(d?.ext ?? '') || !!o && this.builtin(o, f, /^crypto$/); }
      at = isMember(bare(at.callee)) ? bare(bare(at.callee).object) : null;
    }
    return false;
  }

  // A type is the word of whoever wrote it: nothing holds a value to it as the code runs.
  onItsType(got, n, f) {
    for (const [k, s] of got) if (s.k === 'request' || s.k === 'person' || s.k === 'fixed' || s.k === 'own' || s.k === 'host') this.found.set(k, s);
    if (got.some(([, s]) => s.k === 'stored' || s.k === 'reply' || s.k === 'unknown') || !got.length) this.start('unknown', n, f, [], 'its type says it is a number or one of a few words, and nothing was seen to hold it to that');
  }

  // The pieces of a built string, for a use where only its beginning matters.
  pieces(n, f, ctx, path, depth) {
    const list = [];
    const flat = (m) => {
      const b = bare(m);
      if (b.type === 'BinaryExpression' && b.operator === '+') { flat(b.left); flat(b.right); } else if (b.type === 'TemplateLiteral') b.quasis.forEach((q, i) => { if (q.value.cooked) list.push(q.value.cooked); if (b.expressions[i]) list.push(b.expressions[i]); });
      else if (b.type === 'StringLiteral') list.push(b.value); else list.push(b);
    };
    flat(n);
    for (const p of this.sink.parts(list, f, this)) this.at(p, f, ctx, [], depth);
    this.start('fixed', n, f);
  }

  props(el, f, ctx, path, depth) {
    const [p, ...rest] = path;
    const own = el.attributes.filter((a) => a.type === 'JSXAttribute' && a.name.name === p);
    if (own.length) return this.many(own.map((a) => a.value ?? { type: 'BooleanLiteral' }), f, ctx, rest, depth);
    const spread = el.attributes.filter((a) => a.type === 'JSXSpreadAttribute');
    if (spread.length) return this.many(spread.map((a) => a.argument), f, ctx, path, depth);
    return p === 'children' || !p ? this.start('unknown', el, f, path, 'it is what the tag holds') : this.start('fixed', el, f);
  }

  name(n, f, ctx, path, depth) {
    const b = this.lookup(n.top ? f.top : this.scopeOf(f, n), n.name);
    if (!b) return this.global(n, f, path);
    if (this.guarded(n, f)) return this.start('fixed', n, f);
    if (this.doubt) { const what = this.doubt; this.doubt = null; return this.start('unknown', n, f, [], what, true); }
    if (b.kind === 'fn' || b.kind === 'class' || b.kind === 'enum') return this.start('fixed', n, f);
    if (b.kind === 'caught') return this.start('unknown', n, f, [], 'it is the text of an error');
    if (b.kind === 'import') return this.imported(b, n, f, path, depth);
    const full = [...b.path, ...path];
    for (const w of b.writes) this.at(w, f, ctx, path, depth);
    for (const w of b.puts) { if (this.sink.scheme && /^(?:searchParams|search|hash|pathname)$/.test(w.path[0] ?? '')) continue; const [short, long] = w.path.length < path.length ? [w.path, path] : [path, w.path]; if (short.every((p, i) => p === long[i] || p === '*' || long[i] === '*')) this.at(w.node, f, ctx, path.slice(w.path.length), depth); }
    if (b.other) this.at(b.other, f, ctx, path, depth);
    if (b.kind === 'param') return this.param(b, n, f, ctx, full, depth);
    if (!b.init) return b.writes.length || b.puts.length ? undefined : b.loop || f.markup || b.declared ? this.start('unknown', n, f, path, 'it is set outside the code that was read') : this.start('fixed', n, f, path, 'a name that nothing gives a value');
    if (this.typed(b, path, f)) return this.onItsType(this.aside(() => this.at(b.init, f, ctx, full, depth)), n, f);
    const init = bare(b.init);
    if (isCall(init) && /^(?:useState|useReducer|createSignal|useRef|signal)$/.test(nameOf(init.callee) ?? '')) return this.state(b, init, f, ctx, path, depth);
    return this.at(b.init, f, ctx, full, depth);
  }

  state(b, init, f, ctx, path, depth) {
    const hook = nameOf(init.callee);
    if (hook === 'useRef') return this.many([init.arguments[0]], f, ctx, path.slice(1), depth);
    const first = bare(init.arguments[0]);
    if (first) isFn(first) ? this.returns(first, f, ctx, path, depth, []) : this.at(first, f, ctx, path, depth);
    const pair = b.decl?.id.type === 'ArrayPattern' ? b.decl.id.elements : [];
    const setter = pair[1]?.name;
    if (!setter) return this.start('unknown', init, f, path, 'it is state this reader does not follow');
    const sets = f.calls.get(setter) ?? [];
    for (const c of sets.slice(0, CALLERS)) { const a = bare(c.arguments[0]); if (isFn(a)) this.returns(a, f, null, path, depth, []); else if (a) this.at(a, f, null, path, depth); }
    if (this.handed(f, setter, sets)) this.start('unknown', init, f, path, `${setter} is handed on, and what it is given there was not followed`);
    if (!sets.length && !first) this.start('fixed', init, f);
  }

  // Whether a setter is passed to other code that may call it.
  handed(f, name, calls) {
    const said = f.text.split(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`)).length - 1;
    const listed = [...f.text.matchAll(new RegExp(`\\[[^\\][\\n]*(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])[^\\][\\n]*\\]\\s*\\)`, 'g'))].length;
    return said - 1 - calls.length - listed > 0;
  }

  reaches(node, f, ctx, path, depth) {
    const [found, active] = [this.found, this.active];
    this.found = new Map(); this.active = new Set(active);
    this.at(node, f, ctx, path, depth);
    const hit = [...this.found.values()].some((s) => s.k === 'request' || s.k === 'person');
    this.found = found; this.active = active;
    return hit;
  }

  global(n, f, path) {
    const all = [n.name, ...path].join('.');
    if (/^(?:undefined|NaN|Infinity|__dirname|__filename|Math|Number|JSON|Intl|console|performance|navigator|screen)\b/.test(all)) return this.start(/^__/.test(all) ? 'own' : 'fixed', n, f, path);
    if (/^process\.(?:env|argv|cwd|platform|pid|execPath|version|stdin)|^(?:Bun|Deno)\.(?:env|argv|args)/.test(all)) return this.start('own', n, f, path, /^(?:process\.(?:argv(?!\.[01]\b)|stdin)|(?:Bun|Deno)\.arg)/.test(all) ? TYPED : /^\w+\.env/.test(all) ? 'a setting of the machine it runs on' : '');
    if (/^(?:(?:window|document|self|globalThis)\.)?location\b/.test(all)) return this.start(/\.(?:origin|host|hostname|protocol|port)\b/.test(all) || this.sink.scheme && /\blocation(?:\.(?:href|pathname))?$/.test(all) ? 'host' : /\.(?:search|hash|href)\b/.test(all) ? 'request' : 'host', n, f, path, "the page's address");
    if (/^(?:window|document)\.(?:referrer|name)\b/.test(all)) return this.start('request', n, f, path, "the page's address");
    if (/^(?:window\.)?(?:localStorage|sessionStorage)\b/.test(all)) return this.start('unknown', n, f, path, 'it was kept in this browser, and what put it there was not followed');
    if (/^document\b/.test(all) && /\.(?:value|innerHTML|outerHTML|textContent|innerText|cookie|dataset|href|src|getAttribute)\b/.test(all)) return this.start('unknown', n, f, path, 'it is read from the page, and what put it there was not followed');
    if (/^(?:document|(?:window\.)?(?:inner|outer|scroll|screen|devicePixelRatio))/.test(all) && !/^document\.(?:URL|documentURI|baseURI)\b/.test(all)) return this.start('own', n, f, path);
    if (/^document\./.test(all)) return this.start('request', n, f, path, "the page's address");
    const each = f.each?.get(n.name);
    if (each) return this.at(each.node, each.f, null, ['*', ...path], 0);
    return this.start('unknown', n, f, path, `${n.name} is not defined in the code that was read`);
  }

  imported(b, n, f, path, depth) {
    const m = this.module(f.file, b.from);
    if (m.own) return this.start('fixed', n, f);
    if (m.ext) return this.start('unknown', n, f, path, `it comes from the package ${m.ext}`);
    if (!m.f) return this.start('unknown', n, f, path, m.file ? `${m.file} was not read` : `${b.from} was not found`);
    return this.export(m.f, b.want, n, f, path, depth, new Set());
  }

  export(f, want, n, from, path, depth, seen) {
    if (want === '*') { const [p, ...rest] = path; return p ? this.export(f, p, n, from, rest, depth, seen) : this.start('fixed', n, from); }
    if (seen.has(f.file)) return undefined;
    seen.add(f.file);
    const e = f.exports.get(want);
    if (e?.node) return this.at(e.node, f, null, path, depth);
    if (e?.name) return this.name({ type: 'Identifier', name: e.name, top: true, start: -1, end: -1, loc: n.loc }, f, null, path, depth);
    if (e?.from) { const m = this.module(f.file, e.from); return m.f ? this.export(m.f, e.want, n, f, path, depth, seen) : this.start(m.own ? 'fixed' : 'unknown', n, from, path, `it comes from ${e.from}`); }
    for (const s of f.stars) { const m = this.module(f.file, s); if (m.f && this.exported(m.f, want)) return this.export(m.f, want, n, f, path, depth, seen); }
    return this.start('unknown', n, from, path, `${want} was not found in ${f.file}`);
  }

  // Array.isArray(ids): its length is a number then, whoever sent it.
  isList(n, f) { const said = f.text.slice(n.start, n.end); return f.text.split('Array.isArray(').slice(1).some((x) => x.startsWith(`${said})`)); }

  // req.query, or a body that was read: whoever sends it names what is in it,
  // so its size and length are values like any other.
  bag(node, f, left = 6) {
    const n = bare(node);
    if (!n || !left) return false;
    if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') return /^(?:query|body|params)$/.test(keyName(n.property, n.computed) ?? '') && REQUEST_NAME.test(rootName(n.object) ?? '') || !this.isList(n, f) && this.bag(n.object, f, left - 1);
    if (isCall(n)) return /^(?:json|formData|parseBody)$/.test(nameOf(n.callee) ?? '') || /^(?:parse|parseAsync)$/.test(nameOf(n.callee) ?? '') && this.bag(n.arguments[0], f, left - 1);
    if (n.type !== 'Identifier') return false;
    const b = this.lookup(n.top ? f.top : this.scopeOf(f, n), n.name);
    if (!b || b.writes.length) return false;
    if (b.kind === 'param') return /^(?:query|body|params|searchParams)$/.test(b.path.at(-1) ?? '');
    return !!b.init && (b.path.length ? b.path.length === 1 && /^(?:query|body|params)$/.test(b.path[0]) && REQUEST_NAME.test(rootName(b.init) ?? '') || !this.isList(n, f) && this.bag(b.init, f, left - 1) : this.bag(b.init, f, left - 1));
  }

  member(n, f, ctx, path, depth) {
    if (this.guarded(n, f)) return this.start('fixed', n, f);
    if (this.doubt) { const what = this.doubt; this.doubt = null; return this.start('unknown', n, f, [], what, true); }
    const key = keyName(n.property, n.computed);
    // A size is a count on a Map or a Set, and a word like any other on a thing in a shop.
    if (key === 'length' && !this.bag(n.object, f) || key === 'size' && this.counted(n.object, f)) return this.start('fixed', n, f);
    const o = bare(n.object);
    if (o.type === 'ThisExpression' && key) return this.own(n, key, f, ctx, path, depth);
    return this.at(o, f, ctx, [key ?? '*', ...path], depth);
  }

  counted(node, f) { const m = this.def(node, f)?.node; return m?.type === 'NewExpression' && this.builtin(bare(m.callee), f, /^(?:Map|Set|URLSearchParams)$/); }

  // this.name: the class's own field, or what its constructor put there.
  own(n, key, f, ctx, path, depth) {
    const c = this.def({ ...bare(n.object) }, f) ?? this.classAt(n, f);
    if (!c) return this.start('unknown', n, f, [key, ...path], 'it is kept on an object whose making was not followed');
    let any = false;
    for (const m of c.node.body.body) {
      if (keyName(m.key, m.computed) === key && m.value) { any = true; this.at(m.value, f, null, path, depth); }
      if (isFn(m) && m.kind === 'constructor') for (const q of m.params) if (q.type === 'TSParameterProperty' && (q.parameter.name ?? q.parameter.left?.name) === key) { any = true; const held = this.lookup(f.scope.get(m), key); this.param(held, q, f, null, path, depth); }
    }
    for (const [w] of f.loose) {
      if (w.type !== 'AssignmentExpression') continue;
      const l = bare(w.left);
      if (isMember(l) && bare(l.object).type === 'ThisExpression' && keyName(l.property, l.computed) === key) { any = true; this.at(w.right, f, null, path, depth); }
    }
    if (!any) this.start('unknown', n, f, [key, ...path], 'it is kept on an object whose making was not followed');
  }

  classAt(n, f) { for (let at = f.parent.get(n); at; at = f.parent.get(at)) if (/^Class(?:Declaration|Expression)$/.test(at.type)) return { node: at, f }; return null; }

  // Whether the code says the value is a number or one of a few words.
  typed(b, path, f) {
    let t = b.type;
    let at = f;
    for (const p of [...(b.type === b.id?.typeAnnotation?.typeAnnotation ? [] : b.path), ...path, null]) {
      for (let k = 0; t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier' && k < 5; k++) {
        const name = t.typeName.name;
        if (/^(?:Readonly|Partial|Required|NonNullable)$/.test(name)) { t = (t.typeParameters ?? t.typeArguments)?.params[0]; continue; }
        const d = at.types.get(name) ?? this.typeFrom(at, name);
        if (!d) return false;
        if (d.f) at = d.f;
        const node = d.node ?? d;
        t = node.type === 'TSInterfaceDeclaration' ? { type: 'TSTypeLiteral', members: node.body.body } : node.typeAnnotation;
      }
      if (p === null) break;
      if (t?.type === 'TSArrayType' && (p === '*' || /^\d+$/.test(p))) { t = t.elementType; continue; }
      const m = t?.type === 'TSTypeLiteral' && t.members.find((x) => x.type === 'TSPropertySignature' && keyName(x.key, x.computed) === p);
      if (!m) return false;
      t = m.typeAnnotation?.typeAnnotation;
    }
    const plain = (x) => !!x && (/^TS(?:Number|Boolean|Null|Undefined|BigInt)Keyword$/.test(x.type) || x.type === 'TSLiteralType' && x.literal.type !== 'TemplateLiteral' || x.type === 'TSUnionType' && x.types.every(plain));
    return plain(t);
  }

  typeFrom(f, name) {
    const b = f.top.names.get(name);
    if (b?.kind !== 'import') return null;
    const m = this.module(f.file, b.from);
    const node = m.f?.types.get(b.want);
    return node ? { node, f: m.f } : null;
  }

  param(b, n, f, ctx, path, depth) {
    for (let c = ctx; c; c = c.up) if (c.fn === b.fn) {
      const a = b.path[0] === '...' ? c.args[Number(path[1])] : c.args[b.index];
      const rest = b.path[0] === '...' ? path.slice(2) : path;
      return a ? this.at(a.node, a.f, a.ctx, rest, depth) : b.other ? undefined : this.start('fixed', n, f);
    }
    if (this.asRequest(b, n, f, path)) return undefined;
    if (this.typed(b, path.slice(b.path.length), f)) this.onItsType(this.aside(() => this.callers(b, n, f, path, depth)), n, f);
    else this.callers(b, n, f, path, depth);
    return undefined;
  }

  // A parameter that is the request itself, by where the function stands.
  asRequest(b, n, f, path) {
    const up = f.parent.get(b.fn);
    if (isCall(up) && isMember(bare(up.callee)) && (EACH.test(nameOf(up.callee) ?? '') || /^(?:reduce|then|catch)$/.test(nameOf(up.callee) ?? ''))) return false;
    const said = (k, what) => { this.start(k, n, f, path, what); return true; };
    const fnName = this.fnName(b.fn, f);
    const type = b.type?.type === 'TSTypeReference' ? b.type.typeName.name ?? b.type.typeName.right?.name : null;
    const spoken = REQUEST_NAME.test(b.name) || /^(?:Next)?Request$|^(?:Fastify|Express|IncomingMessage|Http)\w*Request$|^IncomingMessage$|^(?:Loader|Action)FunctionArgs$/.test(type ?? '');
    if (ROUTE_FILE.test(f.file) && METHOD.test(fnName ?? '') && b.index === 1) return said('request', 'the path of the request');
    if (PAGE.test(f.file) && b.index === 0 && /^(?:searchParams|params)$/.test(path[0] ?? '') && this.isDefault(b.fn, f)) return said('request', "the page's address");
    if (this.isAction(b.fn, f)) return said('request', 'what the caller of a server action sends');
    if (/^(?:loader|action|get\w*Props|load)$/.test(fnName ?? '') && /^(?:params|url|query|cookies)$/.test(path[0] ?? '')) return said('request', 'the request');
    if (spoken && path.length && (b.index === 0 || b.path[0] === 'request' || b.path[0] === 'req')) {
      const rest = path[0] === 'req' || path[0] === 'request' ? path.slice(1) : path;
      if (/^(?:nextUrl|url|headers)$/.test(rest[0]) && /^(?:origin|host|hostname|protocol)$/.test(rest[1] ?? '') || /^(?:protocol|hostname|host)$/.test(rest[0] ?? '')) return said('host', '');
      // The whole of the request's own address is this app's; only what it carries is the caller's.
      if (this.sink.home && /^(?:nextUrl|url|originalUrl)$/.test(rest[0]) && !/^searchParams|^query/.test(rest[1] ?? '')) return said('host', '');
      // A page cannot choose these for the visitor it sends here.
      const header = /^headers?(?:\(\))?$/.test(rest[0]) ? rest.slice(1).find((x) => x !== 'get()') : null;
      if (header && !this.sink.direct && (/^(?:host|x-forwarded-.*|x-real-ip)$/i.test(header) || this.sink.scheme && /^(?:referer|referrer|origin|user-agent)$/i.test(header))) return said('host', '');
      if (rest[0] === 'ip' && this.sink.direct) return said('unknown', 'it is the address of the caller, which a proxy may take from a header');
      if (/^(?:method|ip|log|server)$/.test(rest[0] ?? '')) return said('fixed', '');
      if (REQUEST_FIELD.test(rest[0] ?? '') || rest[0] === 'nextUrl') return said('request', 'the request');
      if (/^(?:user|session|auth)$/.test(rest[0] ?? '')) return said('unknown', 'it is what the app keeps about who is signed in');
    }
    return false;
  }

  isDefault(fn, f) { const e = f.exports.get('default'); return !!e && (e.node === fn || (e.node ?? e).name === this.fnName(fn, f)); }

  isAction(fn, f) {
    const says = (d) => d?.some((x) => x.value.value === 'use server');
    if (says(fn.body?.directives)) return true;
    const name = this.fnName(fn, f);
    return !!says(f.program.directives) && !!name && f.exports.has(name);
  }

  fnName(fn, f) {
    if (fn.id) return fn.id.name;
    if (fn.kind === 'constructor') return this.classAt(fn, f)?.node.id?.name ?? null;
    if (fn.key) return keyName(fn.key, fn.computed);
    let at = f.parent.get(fn);
    while (at && (WRAP.test(at.type) || isCall(at) && /^(?:useCallback|memo|forwardRef|cache|useMemo)$/.test(nameOf(at.callee) ?? ''))) at = f.parent.get(at);
    return at?.type === 'VariableDeclarator' && at.id.type === 'Identifier' ? at.id.name : at?.key ? keyName(at.key, at.computed) : at?.type === 'AssignmentExpression' ? nameOf(at.left) : null;
  }

  callers(b, n, f, path, depth) {
    const { fn } = b;
    const up = f.parent.get(fn);
    if (isCall(up) || up?.type === 'NewExpression') {
      const i = up.arguments.indexOf(fn);
      if (i >= 0 && !/^(?:useCallback|memo|forwardRef|cache)$/.test(nameOf(up.callee) ?? '')) return this.callback(b, up, i, n, f, path, depth);
    }
    const name = this.fnName(fn, f);
    if (!name) return this.start('unknown', n, f, path, 'what calls this function was not followed');
    const reach = this.isExported(fn, name, f) ? [f, ...this.files.filter((x) => x !== f.file && (this.text(x) ?? '').includes(name)).slice(0, 60).map((x) => this.open(x)).filter(Boolean)] : [f];
    const alone = fn.type === 'ClassMethod' || fn.type === 'ObjectMethod' || f.parent.get(fn)?.type === 'ObjectProperty';
    const maker = fn.kind === 'constructor' ? this.classAt(fn, f)?.node : null;
    let found = 0;
    for (const g of reach) {
      const names = new Set([name]);
      for (const [local, x] of g.top.names) if (x.kind === 'import' && (x.want === name || x.want === 'default') && this.def({ type: 'Identifier', name: local, top: true }, g)?.node === fn) names.add(local);
      for (const local of names) {
        for (const c of g.calls.get(local) ?? []) {
          const d = this.def(c.callee, g);
          if (d?.node ? d.node !== fn && d.node !== maker : !alone || maker || !this.only(name)) continue;
          if (++found > CALLERS) break;
          if (b.path[0] === '...') { this.many(c.arguments.slice(b.index), g, null, path.slice(2), depth); continue; }
          const a = c.arguments[b.index];
          if (a?.type === 'SpreadElement' || c.arguments.slice(0, b.index).some((x) => x.type === 'SpreadElement')) this.start('unknown', c, g, path, 'it is given as a list');
          else if (a) this.at(a, g, null, path, depth);
          else if (!b.other) this.start('fixed', c, g);
        }
        for (const [c, i] of g.passed.get(local) ?? []) {
          if (/^(?:memo|forwardRef|cache|useCallback)$/.test(nameOf(c.callee) ?? '') || this.def(c.arguments[i], g)?.node !== fn) continue;
          if (++found > CALLERS) break;
          this.callback(b, c, i, n, g, path, depth);
        }
        if (b.index === 0) for (const el of g.tags.get(local) ?? []) {
          const d = this.def({ type: 'Identifier', name: local, top: true }, g);
          if (d?.node && d.node !== fn) continue;
          if (++found > CALLERS) break;
          this.at(el, g, null, path, depth);
        }
      }
    }
    // The whole of what a component is given has no field that says what it is.
    if (!found || found > CALLERS) this.start('unknown', n, f, path.length > b.path.length ? path : [], found ? `${name} is used in more places than this reader follows` : `nothing that was read calls ${name}`);
    return undefined;
  }

  // Whether one function alone in the project has this name, so that a call
  // on an object nobody followed can only be to it.
  only(name) {
    this.once ??= new Map();
    if (!this.once.has(name)) {
      const said = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*(?:<[^<>()]*>)?\\([^()]*(?:\\([^()]*\\)[^()]*)*\\)\\s*(?::[^{};=]{1,200})?\\{|(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*[:=]\\s*(?:async\\s*)?(?:function|\\([^()]*\\)\\s*(?::[^={]{1,200})?=>|\\w+\\s*=>)`, 'g');
      let n = 0;
      for (const x of this.files) { const t = this.text(x); if (t?.includes(name) && (n += [...t.matchAll(said)].length) > 1) break; }
      this.once.set(name, n <= 1 && !/^(?:get|set|add|find|query|execute|run|load|save|send|create|update|delete|remove|list|parse|handle|call|open|close|read|write)$/.test(name));
    }
    return this.once.get(name);
  }

  isExported(fn, name, f) {
    if (fn.type === 'ClassMethod' || fn.type === 'ObjectMethod' || f.parent.get(fn)?.type === 'ObjectProperty') return true;
    if (f.exports.has(name) || f.exports.get('default')?.node === fn) return true;
    return [...f.exports.values()].some((e) => e.name === name || bare(e.node)?.name === name);
  }

  // A function handed to a call: what that call gives it.
  callback(b, call, i, n, f, path, depth) {
    const name = nameOf(call.callee) ?? '';
    const on = isMember(bare(call.callee)) ? bare(call.callee).object : null;
    if (on && EACH.test(name) && b.index === 0) return this.at(on, f, null, ['*', ...path], depth);
    if (on && name === 'sort') return this.at(on, f, null, ['*', ...path], depth);
    if (on && EACH.test(name) && b.index > 1) return this.at(on, f, null, path, depth);
    // The second thing forEach gives is a place in a list, and a name in a Map or a query.
    if (on && EACH.test(name)) return name === 'forEach' && (this.bag(on, f) || this.counted(on, f) || this.reaches(on, f, null, ['*'], depth)) ? this.start('unknown', n, f, [], `it is what ${name} gives beside the value`) : this.start('fixed', n, f);
    if (on && name === 'reduce') return b.index === 1 ? this.at(on, f, null, ['*', ...path], depth) : this.many([call.arguments[1]], f, null, path, depth);
    if (on && name === 'then') return this.at(on, f, null, path, depth);
    if (name === 'from' && b.index === 0) return this.many([call.arguments[0]], f, null, ['*', ...path], depth);
    const word = bare(call.arguments[0]);
    if (/^(?:on|addEventListener|once|subscribe)$/.test(name)) {
      if (/^(?:message|chat|data|msg|receive)/i.test(word?.value ?? '') || /^(?:socket|io|ws|channel|room|wss|conn|connection)$/i.test(nameOf(on) ?? '')) return this.start('person', n, f, path, 'what the other side of a socket sends');
      if (path.includes('target') || path.includes('currentTarget')) return this.start('own', n, f, path);
      return this.start('unknown', n, f, path, 'it comes with an event');
    }
    if (i > 0 && /^(?:get|post|put|patch|delete|all|use|route|register)$/.test(name) && b.index <= 1 && REQUEST_FIELD.test(path[0] ?? '')) return this.start('request', n, f, path, 'the request');
    return this.start('unknown', n, f, path, `it is given by ${name || 'a call'}`);
  }

  returns(fn, f, ctx, path, depth, args) {
    const next = { fn, args, up: ctx, id: `${ctx?.id ?? ''}/${f.file}:${fn.start}:${args.map((a) => a.node.start).join(',')}` };
    if (next.id.split('/').length > 14) return this.start('unknown', fn, f, path, 'it goes through more code than this reader follows');
    if (fn.body.type !== 'BlockStatement') return this.at(fn.body, f, next, path, depth);
    let any = false;
    const look = (n) => {
      if (isFn(n)) return;
      if (n.type === 'ReturnStatement') { any = true; if (n.argument) this.at(n.argument, f, next, path, depth); else this.start('fixed', n, f); }
      for (const c of children(n)) look(c);
    };
    for (const s of fn.body.body) look(s);
    if (!any) this.start('fixed', fn, f);
    return undefined;
  }

  // Whether test() or has() of this is JavaScript's own, which gives true or false.
  tells(on, f) {
    const from = bare(this.def(on, f)?.node ?? on);
    return from?.type === 'RegExpLiteral' || from?.type === 'NewExpression' && /^(?:RegExp|Set|Map|WeakSet|WeakMap|URLSearchParams|Headers|FormData)$/.test(nameOf(bare(from.callee)) ?? '') || isMember(on) && keyOf(on) === 'searchParams';
  }

  call(n, f, ctx, path, depth) {
    const callee = bare(n.callee);
    const name = nameOf(callee) ?? '';
    const args = n.arguments;
    const on = isMember(callee) ? bare(callee.object) : null;
    const d = this.def(callee, f);
    // true where the library that does it is known; 'by name' where only a name says so.
    const cleans = this.sink.clean?.(n, name, d, f, this);
    if (cleans === true) return this.start('fixed', n, f);
    if (isFn(callee)) return this.returns(callee, f, ctx, path, depth, args.map((node) => ({ node, f, ctx })));
    if (d?.node && isFn(d.node)) {
      if (d.node.generator) return this.start('unknown', n, f, path, `${name} is a generator`);
      const given = args.map((node) => ({ node, f, ctx }));
      // Named for making a value safe, with a decision in it: whether it does is not a thing to guess.
      if (cleans || !this.sink.readsHelpers && /safe|valid|allow|trusted/i.test(name) && /\bif\b|\?|\btry\b/.test(d.f.text.slice(d.node.start, d.node.end))) {
        const got = this.aside(() => this.returns(d.node, d.f, d.f === f ? ctx : null, path, depth, given));
        if (got.some(([, s]) => s.k === 'request' || s.k === 'person')) this.start('unknown', n, f, [], checkedBy(name), true);
        for (const [k, s] of got) if (s.k !== 'request' && s.k !== 'person') this.found.set(k, s);
        return undefined;
      }
      return this.returns(d.node, d.f, d.f === f ? ctx : null, path, depth, given);
    }
    if (cleans) return this.start('unknown', n, f, [], checkedBy(name), true);
    // It leaves a quote and a bracket as they are, which SQL and a shell read.
    if (!d && !on && (name === 'encodeURIComponent' || name === 'encodeURI' && !this.sink.scheme)) return this.sink.direct ? this.many(args, f, ctx, [], depth) : this.start('fixed', n, f);
    if (/^(?:parse|safeParse|parseAsync|safeParseAsync|validate|validateSync)$/.test(name) && on && !(on.type === 'Identifier' && on.name === 'JSON')) {
      const inner = name.startsWith('safe') && path[0] === 'data' ? path.slice(1) : path;
      if (this.schemaSays(on, f, inner)) return this.start('fixed', n, f);
      return this.many([args[0]], f, ctx, inner, depth);
    }
    if (name === 'keys') return this.at(args[0] ?? on, f, ctx, ['#'], depth);
    if (on && !d?.ext && /^(?:test|has)$/.test(name) && !this.tells(on, f)) return this.start('unknown', n, f, path, `what ${name}() gives back there was not followed`);
    if (!d?.ext && (on ? COUNTS.test(name) || NUMERIC.test(name) && this.builtin(on, f, /^(?:Math|Number|Date|BigInt|performance)$/) : !d && NUMBER.test(name))) return this.start('fixed', n, f);
    if (name === 'valueOf' && on) return this.at(on, f, ctx, path, depth);
    if (MADE.test(name) && (MAKERS.test(d?.ext ?? '') || on && (this.builtin(on, f, /^(?:crypto|URL)$/) || name === 'digest' && this.hashes(on, f)))) return this.start('fixed', n, f);
    if (name === 'useLocation' && path[0] === 'state') return this.start('unknown', n, f, path, 'it is what this app gave the page as it went there');
    if (/^(?:useSearchParams|useParams|useLocation|useRoute|headers|cookies|getQuery|getRouterParams?|readBody)$/.test(name)) return this.start('request', n, f, path, "the page's address");
    if (name === 'useRouter') return this.start(/^(?:query|asPath)$/.test(path[0] ?? '') ? 'request' : 'unknown', n, f, path, "the page's address");
    if (name === 'require' || n.callee.type === 'Import') {
      const m = path.length && typeof args[0]?.value === 'string' ? this.module(f.file, args[0].value) : null;
      if (m?.f) return this.export(m.f, path[0], n, f, path.slice(1), depth, new Set());
      return !path.length || m?.own ? this.start('fixed', n, f) : this.start('unknown', n, f, path, 'it is what another module gives, which was not followed');
    }
    if (name === 'new' || n.type === 'NewExpression' && name === 'URL') {
      if (path[0] === 'protocol' || !args[0]) return this.start('host', n, f);
      // Where it leads is what a redirect turns on; a link or a page can take a host's name as text.
      if (/^(?:origin|host|hostname)$/.test(path[0] ?? '') && !this.sink.home && !this.sink.direct || this.sink.scheme && path[0] === 'pathname') return this.start('host', n, f);
      return this.many([args[0]], f, ctx, /^(?:href|toString)/.test(path[0] ?? '') ? path.slice(1) : path, depth);
    }
    if (n.type === 'NewExpression' && name === 'Date') return this.start('fixed', n, f);
    if (/^(?:replace|replaceAll)$/.test(name) && on) {
      const re = bare(args[0]);
      const by = bare(args[1]);
      if (this.sink.strips?.(re, by, f, this)) return this.start('fixed', n, f);
      const weak = this.sink.weak?.(re, by);
      if (weak) return this.start('person', n, f, path, weak);
      this.many(isFn(by) ? [] : [by], f, ctx, [], depth);
      return this.at(on, f, ctx, path, depth);
    }
    if (/^(?:map|flatMap)$/.test(name) && on) {
      const g = this.def(args[0], f);
      const rest = path[0] === '*' || /^\d+$/.test(path[0] ?? '') ? path.slice(1) : path;
      if (g?.node && isFn(g.node)) return this.returns(g.node, g.f, ctx, rest, depth, [{ node: { type: 'MemberExpression', object: on, property: { type: 'Identifier', name: '*' }, computed: true, start: on.start, end: on.end, loc: on.loc }, f, ctx }, { node: { type: 'NumericLiteral', value: 0 }, f, ctx }]);
      return this.at(on, f, ctx, path, depth);
    }
    if (name === 'reduce' && on) { const g = bare(args[0]); if (isFn(g)) this.returns(g, f, ctx, path, depth, [{ node: args[1] ?? on, f, ctx }, { node: { type: 'MemberExpression', object: on, property: { type: 'Identifier', name: '*' }, computed: true, start: on.start, end: on.end, loc: on.loc }, f, ctx }]); return undefined; }
    if (name === 'then' && on && args[0]) { const g = this.def(args[0], f); if (g?.node && isFn(g.node)) return this.returns(g.node, g.f, ctx, path, depth, [{ node: on, f, ctx }]); }
    if (/^(?:catch|finally)$/.test(name) && on) return this.at(on, f, ctx, path, depth);
    if (/^(?:useMemo|computed)$/.test(name) && isFn(bare(args[0]))) return this.returns(bare(args[0]), f, ctx, name === 'computed' && path[0] === 'value' ? path.slice(1) : path, depth, []);
    if (/^(?:ref|shallowRef|toRef)$/.test(name)) { if (!args[0]) return this.start('fixed', n, f); return this.at(args[0], f, ctx, path[0] === 'value' ? path.slice(1) : path, depth); }
    if (name === 'defineProps' || name === '$props') return this.start('unknown', n, f, path.length > 1 ? path : [], 'it is given to this component from outside');
    if (ASKS.test(d?.ext ?? '')) return this.start('own', n, f, path, TYPED);
    if (name === 'cwd' && on?.name === 'process' && !d) return this.start('own', n, f, path);
    if (d?.ext && NODE.test(d.ext)) {
      if (/os$/.test(d.ext) || name === 'parseArgs') return this.start('own', n, f, path, name === 'parseArgs' ? TYPED : '');
      if (/(?:path|url|util)$/.test(d.ext)) return name === 'isAbsolute' ? this.start('fixed', n, f) : this.many(args, f, ctx, name === 'parse' ? path : [], depth);
      return this.start('unknown', n, f, path, /child_process$/.test(d.ext) ? `it is what the command of ${name}() prints` : `it is what ${name}() reads from the disk`);
    }
    if (/^(?:join|resolve)$/.test(name) && on && /^(?:path|posix|win32)$/.test(nameOf(on) ?? '')) return this.many(args, f, ctx, [], depth);
    if (FETCH.test(name) || on && /^(?:axios|ky|got|api|http|client|trpc|\$http)$/i.test(rootName(on) ?? '') && !STORE.test(name) || d?.ext && /^(?:axios|ky|got|ofetch|swr|@tanstack\/)/.test(d.ext)) return this.start('reply', n, f, path, `what ${name}() answers`);
    if (STORE.test(name)) return this.start('stored', n, f, path, `what ${name}() reads`);
    if (/^(?:json|text|formData|get|getAll|query|param|header|valid|body|queries|parseBody|arrayBuffer|blob)$/.test(name) && on) return this.at(on, f, ctx, [`${name}()`, ...(/^(?:get|getAll|query|param|header)$/.test(name) && bare(args[0])?.type === 'StringLiteral' ? [bare(args[0]).value] : []), ...path], depth);
    if (SAME.test(name) || on && /^(?:Array|Object|Promise|String|JSON)$/.test(on.name ?? '')) {
      if (name === 'exec' && on) return this.many([args[0] ?? on], f, ctx, [], depth);
      const pure = on && !/^(?:Array|Object|Promise|String|JSON|React)$/.test(on.name ?? '');
      const rest = pure && /^(?:split|match|matchAll|exec|entries)$/.test(name) ? [] : /^(?:find|findLast|at|pop|shift)$/.test(name) ? ['*', ...path] : path;
      if (pure) this.at(on, f, ctx, rest, depth);
      return this.many(pure && PART.test(name) ? [] : args.filter((a) => !isFn(bare(a))), f, ctx, rest, depth);
    }
    if (/^(?:getElementById|querySelector|closest|createElement)$/.test(name) && /^(?:client|offset|scroll)(?:Width|Height|Top|Left)$/.test(path[0] ?? '')) return this.start('fixed', n, f);
    return this.start('unknown', n, f, path, `it is what ${name || 'a call'}() gives${d?.ext ? `, from the package ${d.ext}` : ''}`);
  }

  // Whether a schema allows only a number or a few words for the field.
  schemaSays(node, f, path) {
    let at = this.def(node, f);
    if (!at?.node || !SCHEMAS.test(this.def({ type: 'Identifier', name: rootName(at.node), top: true }, at.f)?.ext ?? '')) return false;
    for (let i = 0; at && i <= path.length; i++) {
      const names = [];
      let c = bare(at.node);
      let shape = null;
      while (isCall(c) || isMember(c)) { if (isCall(c)) { const nm = nameOf(c.callee); names.push(nm); if (/^(?:object|strictObject|looseObject)$/.test(nm ?? '')) shape = bare(c.arguments[0]); c = bare(c.callee); } else { names.push(keyName(c.property, c.computed)); c = bare(c.object); } }
      if (i === path.length) return names.some((x) => /^(?:enum|nativeEnum|number|int|bigint|boolean|literal|uuid|uuidv4|cuid|cuid2|ulid|nanoid|date|datetime|picklist|stringbool)$/.test(x ?? '')) && !names.includes('union') && !names.includes('or');
      const p = shape?.type === 'ObjectExpression' && shape.properties.find((x) => x.key && keyName(x.key, x.computed) === path[i]);
      if (!p) return false;
      at = this.def(p.value, at.f) ?? { node: p.value, f: at.f };
    }
    return false;
  }

  // Whether a check that stands before this place, or around it, leaves the
  // value only what is safe there.
  guarded(n, f) {
    this.doubt = null;
    if (n.start === undefined || n.start < 0) return false;
    const text = f.text.slice(n.start, n.end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, '');
    for (let at = n, up = f.parent.get(n); up; at = up, up = f.parent.get(up)) {
      if (up.type === 'IfStatement' && up.test !== at && this.holds(up.test, up.consequent === at, text, f)) return true;
      if (up.type === 'ConditionalExpression' && up.test !== at && this.holds(up.test, up.consequent === at, text, f)) return true;
      if (up.type === 'LogicalExpression' && up.right === at && up.operator !== '??' && this.holds(up.left, up.operator === '&&', text, f)) return true;
      if (Array.isArray(up.body)) for (const s of up.body) {
        if (s === at || s.start >= at.start) break;
        if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent) && this.holds(s.test, false, text, f)) return true;
        const e = s.type === 'ExpressionStatement' ? bare(s.expression) : null;
        if (isCall(e) && e.arguments.some((a) => f.text.slice(a.start, a.end).replace(/\s/g, '') === text)) {
          if (this.asserts(e, f)) return true;
          const name = nameOf(e.callee) ?? '';
          const d = this.def(e.callee, f);
          // One that can be read and never throws stops nothing, whatever it is called.
          const stops = !isFn(d?.node) || /\bthrow\b|\b(?:assert|validate|ensure|check|verify|require)\w*\(/i.test(bodyText(d));
          if (stops && /^(?:assert|validate|ensure|check|verify|require)/i.test(name)) this.doubt ??= checkedBy(name);
        }
      }
      if (isFn(up)) {
        const first = /^[\w$]+/.exec(text)?.[0];
        const b = first && !up.params.some((p) => p.name === first) && !f.scope.get(up)?.names.has(first) && this.lookup(f.scope.get(up), first);
        if (!b || b.writes.length) break;
      }
    }
    return false;
  }

  // An assertion that throws unless its parameter holds.
  asserts(call, f) {
    const d = this.def(call.callee, f);
    if (!isFn(d?.node) || d.node.body.type !== 'BlockStatement') return false;
    const i = call.arguments.findIndex((a) => bare(a).type === 'Identifier' || isMember(bare(a)));
    const p = d.node.params[i];
    return !!p?.name && d.node.body.body.some((s) => s.type === 'IfStatement' && leaves(s.consequent, true) && this.holds(s.test, false, p.name, d.f));
  }

  holds(test, truth, text, f) {
    const t = bare(test);
    if (!t) return false;
    const same = (x) => !!x && f.text.slice(bare(x).start, bare(x).end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, '') === text;
    if (t.type === 'Identifier' && t.start >= 0 && !same(t)) {
      const b = this.lookup(this.scopeOf(f, t), t.name);
      const init = b?.kind === 'var' && !b.writes.length && !b.path.length ? bare(b.init) : null;
      if (!init) return false;
      if (isMember(init) && init.computed && same(init.property)) return truth;
      if (isCall(init) && nameOf(init.callee) === 'find' && isFn(bare(init.arguments[0]))) { const e = bare(bare(init.arguments[0]).body); return truth && e?.type === 'BinaryExpression' && /^===?$/.test(e.operator) && (same(e.left) || same(e.right)); }
      return /^(?:BinaryExpression|LogicalExpression|UnaryExpression)$/.test(init.type) && this.holds(init, truth, text, f);
    }
    if (t.type === 'UnaryExpression' && t.operator === '!') return this.holds(t.argument, !truth, text, f);
    if (t.type === 'LogicalExpression' && t.operator !== '??') {
      const both = (t.operator === '&&') === truth;
      return both ? this.holds(t.left, truth, text, f) || this.holds(t.right, truth, text, f) : this.holds(t.left, truth, text, f) && this.holds(t.right, truth, text, f);
    }
    const is = (x) => !!x && f.text.slice(bare(x).start, bare(x).end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, '') === text;
    if (t.type === 'BinaryExpression') {
      const equal = /^===?$/.test(t.operator);
      if (equal || /^!==?$/.test(t.operator)) {
        if (equal !== truth) return false;
        const [a, b] = [bare(t.left), bare(t.right)];
        const other = is(a) ? b : is(b) ? a : null;
        if (this.sink.equal?.(a, b, is, f)) return true;
        if (other) return /^(?:String|Numeric|Boolean|Null)Literal$/.test(other.type);
        const typeofOf = [a, b].find((x) => x.type === 'UnaryExpression' && x.operator === 'typeof');
        const word = [a, b].find((x) => x.type === 'StringLiteral');
        if (typeofOf && is(typeofOf.argument)) return word?.value === 'number' || word?.value === 'boolean';
        return false;
      }
      return t.operator === 'in' && truth && is(t.left) && this.written(t.right, f);
    }
    if (!isCall(t)) return false;
    const c = bare(t.callee);
    const name = nameOf(c) ?? '';
    const on = isMember(c) ? bare(c.object) : null;
    const given = t.arguments.some((a) => is(a) || !!this.sink.about?.(a, is, f));
    if (truth && on && given && /^(?:includes|has|hasOwn|hasOwnProperty|call)$/.test(name) && !is(on)) return this.written(name === 'hasOwn' ? t.arguments[0] : on, f);
    if (truth && given && /^(?:isInteger|isSafeInteger|isFinite)$/.test(name)) return true;
    if (truth && on && given && name === 'test') { const re = bare(on).type === 'RegExpLiteral' ? bare(on) : bare(this.def(on, f)?.node); return re?.type === 'RegExpLiteral' && !!this.sink.pattern?.(re, t, f); }
    if (truth && on && is(on) && name === 'startsWith') return !!this.sink.begins?.(bare(t.arguments[0]), t, f);
    if (truth && on && is(on) && name === 'match') { const re = bare(t.arguments[0]); return re?.type === 'RegExpLiteral' && !!this.sink.pattern?.(re, t, f); }
    const inside = !given && t.arguments.some((a) => bare(a).type === 'ObjectExpression' && bare(a).properties.some((p) => is(p.value)));
    // A value that goes on because a helper said no was held to a list of bad ones, which lets the rest through.
    if ((given || inside) && (truth || /invalid|unsafe|illegal|bad|not[A-Z]/.test(name)) && !/^(?:includes|has|hasOwn|hasOwnProperty|call|test|match|startsWith|endsWith|indexOf|push|get|set|add|Number|String|Boolean|parseInt)$/.test(name) && !/string|empty|null|nil|blank|defined|array|object|truthy|present/i.test(name)) this.doubt ??= checkedBy(name);
    if (given && !on) {
      const d = this.def(c, f);
      if (!isFn(d?.node) || this.asking > 3) return false;
      const p = d.node.params[t.arguments.findIndex((a) => is(a))]?.name;
      const body = d.node.body.type === 'BlockStatement' ? d.node.body.body.length === 1 && d.node.body.body[0].type === 'ReturnStatement' ? d.node.body.body[0].argument : null : d.node.body;
      this.asking = (this.asking ?? 0) + 1;
      try { return !!p && !!body && this.holds(body, truth, p, d.f); } finally { this.asking--; }
    }
    return false;
  }

  // A list or a table whose words are all in the code.
  written(node, f) {
    const kept = [this.found, this.active];
    this.found = new Map(); this.active = new Set();
    this.at(node, f, null, ['*'], 1);
    const all = [...this.found.values()];
    [this.found, this.active] = kept;
    return all.length > 0 && all.every((s) => s.k === 'fixed' || s.k === 'own');
  }

  // Whether a file is run by hand or by a build, never by a server.
  // A path and a first line are signs of it, not proof.
  isTool(file) { return TOOL.test(file) || /(?:^|\/)[\w.-]+\.config\.[cm]?[jt]s$/.test(file) || /^#!/.test(this.text(file) ?? ''); }
}

const bodyText = (d) => { const all = d.f.text.slice(d.node.start, d.node.end); return all.slice(all.indexOf(')')); };
const checkedBy = (name) => `${name}() checks it first, and what that lets through was not worked out`;
const rootName = (n) => { let at = bare(n); while (isMember(at) || isCall(at)) at = bare(isCall(at) ? at.callee : at.object); return at?.type === 'Identifier' ? at.name : null; };
function spine(n) {
  const path = [];
  let at = bare(n);
  while (isMember(at)) { path.unshift(keyName(at.property, at.computed) ?? '*'); at = bare(at.object); }
  return { root: at, path };
}
function leaves(s, thrown = false) {
  const last = s?.type === 'BlockStatement' ? s.body.at(-1) : s;
  if (!last) return false;
  if (last.type === 'ThrowStatement') return true;
  if (thrown) return false;
  return /^(?:Return|Continue|Break)Statement$/.test(last.type) || last.type === 'ExpressionStatement' && isCall(bare(last.expression)) && /^(?:notFound|redirect|exit|fail)$/.test(nameOf(bare(last.expression).callee) ?? '');
}
// The scripts of a page, at the lines and columns they stand on.
function scripts(text) {
  let out = '';
  let at = 0;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  for (const m of text.matchAll(/(<script\b(?![^>]*\btype\s*=\s*["'](?:application|text\/(?!javascript|babel))[^"']*["'])[^>]*>)([\s\S]*?)<\/script\s*>/gi)) {
    const from = m.index + m[1].length;
    out += blank(text.slice(at, from)) + m[2];
    // Two scripts of one page are two programs, and share their names.
    out += ';' + ' '.repeat(Math.max(0, m[0].length - m[1].length - m[2].length - 1));
    at = m.index + m[0].length;
  }
  return out + blank(text.slice(at));
}
