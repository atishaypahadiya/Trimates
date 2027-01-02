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
import { passesBy } from './passes-by.js';

const STEPS = 6000;
const PUTS = /^(?:push|unshift|add|append|set|splice|fill)$/;
// Where a value stands and is only read.
const READS = /^(?:BinaryExpression|TemplateLiteral|IfStatement|WhileStatement|DoWhileStatement|ForStatement|SwitchStatement|SwitchCase|ConditionalExpression|LogicalExpression|SequenceExpression|ExpressionStatement|JSXElement|JSXFragment|(?:Import|Export)(?:Default|Namespace)?Specifier|ExportNamedDeclaration|TS\w+|ArrowFunctionExpression|VariableDeclarator)$/;
const METHODS = /^(?:join|includes|indexOf|lastIndexOf|has|keys|toString|toLocaleString|toJSON|hasOwnProperty|delete|clear|charAt|charCodeAt|codePointAt|startsWith|endsWith|split|trim|trimStart|trimEnd|replace|replaceAll|toLowerCase|toUpperCase|padStart|padEnd|repeat|substring|substr|match|matchAll|test|exec|search|localeCompare|normalize|toFixed|copyWithin|union|intersection|difference|isSubsetOf|isSupersetOf|getTime|toISOString)$/;
// They read the settings they are given: see lib/sanitizer.js.
const SETTLED = /^(?:(?:isomorphic-)?dompurify|sanitize-html|xss|katex)$/;
export const CHANGED = 'what holds it is passed on or kept elsewhere, and whether other code changes it there was not followed';
// They read what they are given, and keep nothing of it that code could change.
const READERS = /^(?:String|Number|Boolean|parseInt|parseFloat|isNaN|Symbol|fetch|structuredClone|encodeURIComponent|URLSearchParams|Headers|Error|Response|Date|RegExp|Blob|Uint8Array|URL|useEffect|useLayoutEffect|useMemo|useCallback|useImperativeHandle)$/;
const PLATFORM = /^(?:react|preact(?:\/hooks)?|vue|@vue\/.+|solid-js|svelte|node-fetch|undici|cross-fetch|(?:node:)?(?:url|buffer|util))$/;
// What is known to only read what it is given: by the package and the name together, as a name alone says nothing.
const LOGS = /^(?:log|debug|info|warn|error|trace|fatal|http|verbose|success|child)$/;
const ANSWERS = /^(?:json|send|render|status|end|write|text|html|body|code|type|jsonp|view)$/;
const WEB = /^(?:express|fastify|hono(?:\/.+)?|@hono\/.+|koa|@koa\/router|koa-router|next\/server|@fastify\/.+|express-promise-router|polka|restify|h3|elysia)$/;
const TRUSTED = [
  [/^(?:pg|pg-promise|postgres|mysql2?(?:\/.+)?|better-sqlite3|sqlite3?|node:sqlite|bun:sqlite|drizzle-orm(?:\/.+)?|kysely|knex|@prisma\/.+|@libsql\/.+|@neondatabase\/.+|@vercel\/postgres|@planetscale\/.+|mssql|mariadb)$/, /^(?:query|execute|prepare|all|run|get|values|batch)$/],
  [/^(?:winston|pino|consola|loglevel|debug|bunyan|signale|log4js|tslog)$/, LOGS],
  [WEB, new RegExp(`${ANSWERS.source}|${LOGS.source}`)],
  [/^(?:node:)?assert(?:\/strict)?$/, /./],
  [/^zod(?:\/.+)?$/, /^(?:enum|literal|nativeEnum)$/],
];
const UNFILLED = 'it is empty where it is made, and what fills it was not seen';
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
const COUNTS = /^(?:toFixed|indexOf|findIndex|lastIndexOf|charCodeAt|codePointAt|localeCompare|toISOString|includes|some|every|has|test|startsWith|endsWith|getTime|getTimezoneOffset|get(?:UTC)?(?:FullYear|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds)|toLocale(?:Date|Time)String)$/;
const NUMBER = /^(?:parseInt|parseFloat|Number|BigInt|Boolean|isNaN|isFinite)$/;
const NUMERIC = /^(?:parseInt|parseFloat|Number|BigInt|Boolean|isNaN|round|floor|ceil|abs|min|max|random|now|isInteger|isSafeInteger)$/;
const MADE = /^(?:randomUUID|randomBytes|randomInt|uuid|uuidv4|uuidv7|v4|v7|nanoid|createId|cuid|ulid|useId|createObjectURL|toDataURL|toPng|toJpeg|createHash|digest|createHmac)$/;
const MAKERS = /^(?:(?:node:)?crypto|uuid|nanoid|@paralleldrive\/cuid2|cuid|ulidx?|react|qrcode|html-to-image|dom-to-image(?:-more)?)$/;
const SCHEMAS = /^(?:zod(?:\/.*)?|@hono\/zod-openapi|valibot|yup|@sinclair\/typebox)$/;
// Only their own text or list goes on; what they are given picks a part of it.
const PART = /^(?:toString|toLocaleString|trim|trimStart|trimEnd|slice|substring|substr|toLowerCase|toUpperCase|toLocaleLowerCase|toLocaleUpperCase|normalize|repeat|at|charAt|split|flat|reverse|sort|toSorted|toReversed|filter|find|findLast|values|entries|pop|shift|match|matchAll|clone)$/;
// These hand back what they were given, or a part of it.
const SAME = /^(?:String|toString|toLocaleString|trim|trimStart|trimEnd|slice|substring|substr|toLowerCase|toUpperCase|toLocaleLowerCase|toLocaleUpperCase|normalize|padStart|padEnd|repeat|at|charAt|join|concat|split|flat|reverse|sort|toSorted|toReversed|filter|find|findLast|values|entries|fromEntries|from|pop|shift|assign|freeze|structuredClone|clone|resolve|all|allSettled|stringify|parse|decodeURIComponent|decodeURI|unescape|atob|btoa|match|matchAll|exec|raw|toRaw|unref|computed|ref|shallowRef|reactive|readonly|cache|memo|forwardRef|format|toValue|unwrap|Promise|Array|Object|URLSearchParams|URL|Date|Set|Map|dedent)$/;
const EACH = /^(?:map|flatMap|forEach|filter|find|findLast|some|every|sort|findIndex)$/;
const REQUEST_FIELD = /^(?:query|body|params|param|queries|parseBody|rawBody|files|file|headers|header|cookies|cookie|searchParams|search|pathname|href|url|originalUrl|json|text|formData|valid|pathParameters|queryStringParameters)(?:\(\))?$/;
const REQUEST_NAME = /^_?(?:req|request|ctx|c|context|event|evt|args)$/;
const ROUTE_FILE = /(?:^|\/)route\.[jt]sx?$/;
const METHOD = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const PAGE = /(?:^|\/)(?:page|layout|default|template)\.[jt]sx?$/;
const FETCH = /^(?:fetch|\$fetch|ofetch|axios|ky|got|request|useFetch|useSWR|useQuery|useSuspenseQuery|useLazyFetch|useAsyncData|useLazyAsyncData|useMutation|useLoaderData|useRouteLoaderData|useActionData|mutateAsync|\$get|\$post|\$put|\$patch|\$delete|fetchApi|apiFetch|invoke)$/;
const STORE = /^(?:findMany|findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findOne|findAll|findById|findByPk|queryRaw|\$queryRaw|\$queryRawUnsafe|queryRow|maybeSingle|single|toArray|getDocs|getDoc|hgetall|hget|lrange|query|execute|returning|onSnapshot)$/;
// Their ref, cache, computed and the like hand on what they are given.
const RENDERS = /^(?:react|preact|vue|@vue\/.*|svelte|solid-js|(?:node:)?(?:path|url|util))(?:\/.*)?$/;
const NODE = /^(?:node:)?(?:path|os|url|fs|fs\/promises|child_process|readline|readline\/promises|util)$/;
// What gives back the path of this app that it is asked for, and the app's own settings.
const PATHS = [[/^\$app\/paths$/, /^(?:resolve|resolveRoute|asset|assets|base)$/], [/^(?:react-router(?:-dom)?|@remix-run\/react)$/, /^useHref$/], [/^vue-router$/, /^resolve$/]];
const SETTINGS = [[/^config$/, /./], [/^envalid$/, /^cleanEnv$/], [/^vitepress$/, /^useData$/], [/^(?:dotenv|convict|env-var|@t3-oss\/env-.+)$/, /./]];
const WORDS = /^(?:http-status(?:-codes)?|http-status-codes\/.+)$/;
const named = (list, from, name) => list.some(([pkg, names]) => pkg.test(from ?? '') && names.test(name ?? ''));
const OWN_SETTING = 'a setting of this app';
const PAGE_OWN = 'it is read from the page, and what put it there was not followed';
const KEPT = 'it was kept in this browser, and what put it there was not followed';
const WINDOW = /^(?:window|self|globalThis|root|global)$/;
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
    Object.assign(f, { parent: new Map(), scope: new Map(), calls: new Map(), passed: new Map(), tags: new Map(), exports: new Map(), stars: [], loose: [], types: new Map(), refs: new Map(), mine: new Map(), selves: [], classes: [], supers: [] });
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
      if (n.type === 'Identifier') add(f.refs, n.name, n);
      else if (n.type === 'ThisExpression') f.selves.push(n);
      else if (/^Class(?:Declaration|Expression)$/.test(n.type)) f.classes.push(n);
      else if (isCall(n) && n.callee.type === 'Super') f.supers.push(n);
      else if (isMember(n) && bare(n.object).type === 'ThisExpression') add(f.mine, keyName(n.property, n.computed), n);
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
      if (n.type === 'AssignmentExpression' || (isCall(n) && /^(?:push|unshift|add|append|set|assign|splice|fill)$/.test(nameOf(n.callee) ?? '')) || /^For(?:Of|In)Statement$/.test(n.type) && n.left.type !== 'VariableDeclaration') f.loose.push([n, here]);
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
    // [a, b] = pair, ({ a } = row), for (a of rows): names that were there before.
    const part = (object, key, at) => ({ type: 'MemberExpression', object, property: { type: 'Identifier', name: key }, computed: key === '*', start: at.start, end: at.end, loc: at.loc });
    const spread = (p, from, scope) => {
      if (!p) return;
      if (p.type === 'Identifier') this.lookup(scope, p.name)?.writes.push(from);
      else if (isMember(p)) { const s = spine(p); if (s.root?.type === 'Identifier') this.lookup(scope, s.root.name)?.puts.push({ path: s.path, node: from, key: p.computed && s.path.at(-1) === '*' ? p.property : null }); }
      else if (p.type === 'AssignmentPattern') { spread(p.left, from, scope); spread(p.left, p.right, scope); }
      else if (p.type === 'RestElement') spread(p.argument, from, scope);
      else if (p.type === 'ObjectPattern') for (const q of p.properties) q.type === 'RestElement' ? spread(q.argument, from, scope) : spread(q.value, part(from, keyName(q.key, q.computed) ?? '*', q), scope);
      else if (p.type === 'ArrayPattern') p.elements.forEach((q, i) => q && spread(q, part(from, String(i), q), scope));
    };
    for (const [n, scope] of f.loose) {
      if (/^For/.test(n.type)) { if (n.type === 'ForOfStatement') spread(n.left, part(n.right, '*', n.left), scope); else if (n.left.type === 'Identifier') this.lookup(scope, n.left.name)?.writes.push({ type: 'CallExpression', callee: { type: 'MemberExpression', object: { type: 'Identifier', name: 'Object', top: true }, property: { type: 'Identifier', name: 'keys' }, computed: false }, arguments: [n.right], start: n.left.start, end: n.left.end, loc: n.left.loc }); continue; }
      if (n.type === 'AssignmentExpression') {
        const left = bare(n.left);
        if (left.type === 'Identifier') this.lookup(scope, left.name)?.writes.push(n.right);
        else if (/^(?:Object|Array)Pattern$/.test(left.type)) spread(left, n.right, scope);
        else if (isMember(left)) {
          const { root, path } = spine(left);
          const whole = path.join('.');
          if (root?.type === 'Identifier' && (root.name === 'exports' || whole.startsWith('exports') && root.name === 'module')) {
            const rest = root.name === 'module' ? path.slice(1) : path;
            if (rest.length) f.exports.set(rest[0], { node: n.right });
            else if (bare(n.right).type === 'ObjectExpression') { f.exports.set('default', { node: n.right }); for (const p of bare(n.right).properties) if (p.key) f.exports.set(keyName(p.key, p.computed), { node: p.value ?? p }); } else f.exports.set('default', { node: n.right });
          } else if (root?.type === 'Identifier') this.lookup(scope, root.name)?.puts.push({ path, node: n.right, key: left.computed && path.at(-1) === '*' ? left.property : null });
        }
      } else {
        const callee = bare(n.callee);
        if (!isMember(callee)) continue;
        const { root, path } = spine(callee.object);
        const name = nameOf(callee);
        const target = name === 'assign' ? spine(n.arguments[0]) : { root, path };
        const b = target.root?.type === 'Identifier' && this.lookup(scope, target.root.name);
        if (b) for (const a of name === 'splice' ? n.arguments.slice(2) : name === 'set' || name === 'assign' || name === 'append' ? n.arguments.slice(1) : n.arguments) b.puts.push({ path: name === 'assign' ? target.path : [...target.path, '*'], node: a, ...(name === 'set' || name === 'append' ? { key: n.arguments[0], pair: true } : {}) });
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
      if (!b) return this.ofWindow(n.name, f, depth + 1);
      if (b.kind === 'param' && !b.path.length && !b.writes.length) { const at = f.parent.get(b.fn); return isCall(at) && bare(at.callee) === b.fn && at.arguments[b.index] && !at.arguments.some((x) => x.type === 'SpreadElement') ? this.def(at.arguments[b.index], f, depth + 1) : null; }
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
    if (isMember(n)) { const s = spine(n); const held = s.root?.type === 'Identifier' && this.lookup(this.scopeOf(f, s.root), s.root.name); if (held && held.puts.some((w) => w.path.join('.') === s.path.join('.'))) return null; const key = keyName(n.property, n.computed); const o = this.def(n.object, f, depth + 1) ?? null; if (!o && key && this.builtin(bare(n.object), f, /^(?:window|self|globalThis)$/)) return this.def({ type: 'Identifier', name: key, top: true }, f, depth + 1) ?? null; return o && key ? this.field(o, key, depth + 1) : null; }
    if (n.type === 'NewExpression') { const c = this.def(n.callee, f, depth + 1); return c?.node && /^Class/.test(c.node.type) ? c : c?.ext ? c : { node: n, f }; }
    if (isCall(n)) {
      const name = nameOf(n.callee);
      if (name === 'require' && n.arguments[0]?.type === 'StringLiteral') { const m = this.module(f.file, n.arguments[0].value); return m.f ? { space: m.f } : m.ext ? { ext: m.ext, want: '*' } : null; }
      if (/^(?:useCallback|memo|forwardRef|cache|useMemo|debounce|throttle|freeze)$/.test(name ?? '') && n.arguments[0]) return name === 'useMemo' ? null : this.def(n.arguments[0], f, depth + 1);
      const c = this.def(n.callee, f, depth + 1);
      if (c?.ext) return { ext: c.ext, want: c.want, node: n, f };
      // const api = factory(); return { escape }: what one plain function hands back.
      const back = isFn(c?.node) && !n.arguments.length && c.node.body.type === 'BlockStatement' ? c.node.body.body.at(-1) : null;
      if (back?.type === 'ReturnStatement' && bare(back.argument)?.type === 'ObjectExpression' && (c.f.text.slice(c.node.start, back.start).match(/\breturn\b/g) ?? []).length === inner(c.node.body, back)) return { node: bare(back.argument), f: c.f };
    }
    return null;
  }

  // What a page's script finds under a name that its own file does not have: a function that another script of the
  // page wrote at its top or put on the window. null where more than one may be meant.
  ofWindow(name, f, depth = 0) {
    if (depth > 12 || !/^[\w$]{3,}$/.test(name)) return null;
    this.shared_ ??= new Map();
    const key = `${f.markup ? f.file : ''}|${name}`;
    if (this.shared_.has(key)) return this.shared_.get(key);
    this.shared_.set(key, null);
    // A module sees what stands on the window, and no name that a plain script has at its top.
    const module = !f.markup && (f.exports.size || [...f.top.names.values()].some((b) => b.kind === 'import'));
    const says = new RegExp(`\\bfunction\\s+${name.replace(/\$/g, '\\$')}\\b|\\b(?:window|self|globalThis|root|global|var|const|let)[.\\s]\\s*${name.replace(/\$/g, '\\$')}\\s*=`);
    const got = [];
    // A page or a module that puts the same name on the window may be the one that is meant.
    const puts = new RegExp(`\\b(?:window|self|globalThis)\\.${name.replace(/\$/g, '\\$')}\\s*=(?!=)`);
    if (this.files.some((x) => x !== f.file && !/\.[cm]?js$/.test(x) && puts.test(this.text(x) ?? ''))) return null;
    for (const x of this.files) {
      if (x === f.file || !/\.[cm]?js$/.test(x) || !says.test(this.text(x) ?? '') || f.markup && !f.text.includes(x.split('/').at(-1))) continue;
      const g = this.open(x);
      if (!g) return null;
      const put = g.loose.filter(([w]) => w.type === 'AssignmentExpression' && isMember(bare(w.left)) && keyName(bare(w.left).property, bare(w.left).computed) === name && WINDOW.test(bare(bare(w.left).object).name ?? ''));
      const top = g.top.names.get(name);
      if (put.length > 1) return null;
      if (put.length) got.push(this.def(put[0][0].right, g, depth + 1));
      else if (!module && top && /^(?:fn|var)$/.test(top.kind) && !g.exports.size) got.push(this.def({ type: 'Identifier', name, top: true }, g, depth + 1));
    }
    const found = got.length === 1 && got[0]?.node ? got[0] : null;
    this.shared_.set(key, found);
    return found;
  }

  field(at, key, depth) {
    if (at.space) return this.exported(at.space, key) ?? (key === 'default' ? { space: at.space } : null);
    if (at.ext) return { ext: at.ext, want: key };
    const n = at.node;
    if (/^Class/.test(n.type)) {
      const m = n.body.body.find((x) => keyName(x.key, x.computed) === key);
      if (m && isFn(m)) return { node: m, f: at.f };
      if (m?.value) return this.def(m.value, at.f, depth + 1);
      // constructor(private readonly notes: NotesService): what a class is
      // handed under its type is one of that class.
      const kept = n.body.body.find((x) => isFn(x) && x.kind === 'constructor')?.params.map((q) => (q.type === 'TSParameterProperty' ? q.parameter : null)).find((q) => q?.name === key);
      const type = (kept ?? m)?.typeAnnotation?.typeAnnotation;
      const held = type?.type === 'TSTypeReference' && type.typeName.type === 'Identifier' ? this.def({ type: 'Identifier', name: type.typeName.name, top: true }, at.f, depth + 1) : null;
      return held?.ext || /^Class/.test(held?.node?.type ?? '') ? held : null;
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
    this.active = new Map();
    this.found = new Map();
    this.frames = [frame(0)];
    this.nested = 0;
    this.met = new Map();
    this.at(node, f, null, [], 0);
    return Object.assign([...this.found.values()], { met: [...this.met.values()] });
  }

  // The first function asked on the way that may look at the value, and none that is seen to ask about something else.
  laidTo(path) {
    // A check may put its own sentence there, which stands as it is.
    const by = this.doubt.find((d) => typeof d === 'string' || !passesBy(this, d, path));
    return typeof by === 'string' ? by : by ? checkedBy(by.name) : APART;
  }

  // What looks at the value on its way and was not worked out: a text names it, so that nobody is told that nothing stands there.
  meet(node, f) {
    if (!this.met || !node?.loc || node.start < 0) return;
    const said = f.text.slice(node.start, node.end).replace(/\s+/g, ' ').replace(/`/g, "'");
    this.met.set(`${f.file}|${node.start}`, { file: f.file, line: node.loc.start.line, said: said.length > 60 ? `${said.slice(0, 57)}...` : said });
  }

  // Whether a test asks more of the value than whether it is there.
  asksOf(test, text, f) {
    const t = bare(test);
    if (!t || !(t.start >= 0)) return false;
    const plain = (x) => f.text.slice(x.start, x.end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, '');
    const same = (x) => !!x && plain(bare(x)) === text;
    if (same(t)) return false;
    if (t.type === 'UnaryExpression') return this.asksOf(t.argument, text, f);
    if (t.type === 'LogicalExpression') return this.asksOf(t.left, text, f) || this.asksOf(t.right, text, f);
    if (t.type === 'BinaryExpression') {
      if (/^[!=]==?$/.test(t.operator) && [t.left, t.right].some((x) => /Literal$/.test(bare(x).type) || bare(x).name === 'undefined')) return false;
      return [t.left, t.right].some((x) => !same(x) && this.asksOf(x, text, f)) || [t.left, t.right].some(same);
    }
    if (isMember(t)) return !same(t.object) && this.asksOf(t.object, text, f);
    if (isCall(t)) { const on = isMember(bare(t.callee)) ? bare(t.callee).object : null; return !/^(?:isArray|isString|Boolean|String|trim)$/.test(nameOf(t.callee) ?? '') && [on, ...t.arguments].some((x) => x && (same(x) || this.asksOf(x, text, f))); }
    return false;
  }

  start(k, node, f, path = [], what = '', checked = false) {
    this.said();
    const line = node?.loc?.start.line ?? null;
    const field = [...path].reverse().find((p) => /^[A-Za-z_][\w-]*$/.test(p)) ?? null;
    const key = `${k}|${k === 'fixed' ? '' : `${f.file}|${line}|${field}|${what}`}`;
    if (!this.found.has(key) && (this.found.size < 60 || ![...this.found.values()].some((s) => s.k === k))) this.found.set(key, { k, file: f.file, line, field, what, ...(checked ? { checked } : {}) });
  }

  many(nodes, f, ctx, path, depth) { for (const n of nodes) if (n) this.at(n, f, ctx, path, depth); }

  // A long list, of which only words written in the code may go unread.
  most(nodes, n, f, ctx, path, depth) {
    this.many(nodes.slice(0, 200), f, ctx, path, depth);
    if (nodes.slice(200).some((x) => x && !/^(?:String|Numeric|Boolean|Null)Literal$/.test(bare(x).type))) this.start('unknown', n, f, [], 'it is a longer list than this reader follows');
  }

  said() { const top = this.frames?.at(-1); if (top) top.said = true; }

  // A value that is being followed already: it turns on what is found there.
  meets(seen) {
    const top = this.frames.at(-1);
    const head = seen.open ? seen : seen.said ? null : seen.head;
    if (head?.open) { if (!top.head || head.level < top.head.level) top.head = head; } else top.said = true;
  }

  at(node, f, ctx, path, depth) {
    const n = bare(node);
    if (!n) return;
    if (--this.left < 0 || depth > DEEP) { this.start('unknown', n, f, path, 'it goes through more code than this reader follows'); return; }
    const key = `${f.file}|${n.start}|${n.end}|${n.type}|${path.join('.')}|${ctx?.id ?? 0}`;
    if (this.active.has(key)) { this.meets(this.active.get(key)); return; }
    const own = frame(this.frames.length);
    this.active.set(key, own);
    this.frames.push(own);
    this.visit(n, f, ctx, path, depth + 1);
    // Every value starts somewhere. One that gave nothing would vanish beside a fixed part, and the fixed part would be taken for the whole.
    if (!own.said && !(own.head && own.head !== own)) this.start('unknown', n, f, path, 'nothing that was read says where it starts');
    this.frames.pop();
    own.open = false;
    if (own.said) this.said(); else this.meets(own);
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
        return this.tagged(n, f, ctx, path, depth);
      case 'BinaryExpression':
        if (n.operator !== '+') return this.start('fixed', n, f);
        return this.sink.parts ? this.pieces(n, f, ctx, path, depth) : this.many([n.left, n.right], f, ctx, [], depth);
      case 'LogicalExpression': return this.many(n.operator === '&&' ? [n.right] : [n.left, n.right], f, ctx, path, depth);
      case 'ConditionalExpression': return this.many([n.consequent, n.alternate], f, ctx, path, depth);
      case 'SequenceExpression': return this.at(n.expressions.at(-1), f, ctx, path, depth);
      case 'AssignmentExpression': return this.many(n.operator === '=' ? [n.right] : [n.left, n.right], f, ctx, path, depth);
      case 'YieldExpression': return this.at(n.argument, f, ctx, path, depth);
      case 'SpreadElement': return this.at(n.argument, f, ctx, path, depth);
      case 'ArrayExpression': {
        const [p, ...rest] = path;
        const one = /^\d+$/.test(p ?? '') && !n.elements.some((e) => e?.type === 'SpreadElement') ? n.elements[Number(p)] : null;
        if (!n.elements.length) return this.start('fixed', n, f);
        if (one) return this.at(one, f, ctx, rest, depth);
        return this.most(n.elements, n, f, ctx, p === '*' || /^\d+$/.test(p ?? '') ? rest : path, depth);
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
        if (p && p !== '*') { const loose = n.properties.filter((x) => x.computed && keyName(x.key, true) === null); if (!spread.length && !loose.length) return /^\d+$|\(\)$/.test(p) ? this.start('unknown', n, f, [], 'it is asked for in a way that does not fit the object that was found') : this.start('fixed', n, f); this.many(spread, f, ctx, path, depth); return this.many(loose.map((x) => x.value ?? x), f, ctx, rest, depth); }
        if (!n.properties.length) return this.start('fixed', n, f);
        return this.most(n.properties.map((x) => (x.type === 'SpreadElement' ? x.argument : x.value ?? x)), n, f, ctx, p === '*' ? rest : path, depth);
      }
      case 'ArrowFunctionExpression': case 'FunctionExpression': case 'FunctionDeclaration': case 'ObjectMethod': case 'ClassMethod':
        if (n.kind === 'get') return this.returns(n, f, ctx, path, depth, []);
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
  aside(read, whole = false) {
    const [found, active, frames] = [this.found, this.active, this.frames];
    const own = frame(frames.length);
    this.found = new Map(); this.active = new Map(whole ? [] : active); this.frames = whole ? [frame(0)] : [...frames, own];
    read();
    const got = [...this.found];
    this.found = found; this.active = active; this.frames = frames;
    if (own.head) this.meets(own);
    return got;
  }

  // Everything a value starts with, whatever was followed before it; null where questions stand too deep in each other.
  all(node, f, ctx, path, depth) {
    if (this.nested > 3) return null;
    this.nested++;
    try { return this.aside(() => this.at(node, f, ctx, path, depth), true).map(([, s]) => s); } finally { this.nested--; }
  }

  keep(got) { for (const [k, s] of got) { this.found.set(k, s); this.said(); } }

  // sql`..`, css`..`: what a tag gives back is its own affair, as with any call.
  tagged(n, f, ctx, path, depth) {
    const d = this.def(n.tag, f);
    if (d?.node && isFn(d.node) && !d.node.generator) return this.returns(d.node, d.f, d.f === f ? ctx : null, path, depth, [n.quasi, ...n.quasi.expressions].map((node) => ({ node, f, ctx })));
    this.many(n.quasi.expressions, f, ctx, [], depth);
    const raw = isMember(bare(n.tag)) && nameOf(n.tag) === 'raw' && this.builtin(bare(bare(n.tag).object), f, /^String$/);
    return raw ? this.start('fixed', n, f) : this.start('unknown', n, f, path, `it is what the tag ${nameOf(n.tag) ?? ''} gives`);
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
    this.keep(got.filter(([, s]) => s.k === 'request' || s.k === 'person' || s.k === 'fixed' || s.k === 'own' || s.k === 'host'));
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
    const spread = el.attributes.filter((a) => a.type === 'JSXSpreadAttribute' && !(own.length && a.start < own.at(-1).start));
    if (own.length) { this.many(spread.map((a) => a.argument), f, ctx, path, depth); return this.many(own.map((a) => a.value ?? { type: 'BooleanLiteral' }), f, ctx, rest, depth); }
    if (spread.length) return this.many(spread.map((a) => a.argument), f, ctx, path, depth);
    return p === 'children' || !p ? this.start('unknown', el, f, path, 'it is what the tag holds') : this.start('fixed', el, f);
  }

  name(n, f, ctx, path, depth) {
    const b = this.lookup(n.top ? f.top : this.scopeOf(f, n), n.name);
    if (!b) return this.global(n, f, path);
    if (this.guarded(n, f)) return this.start('fixed', n, f);
    if (this.doubt) { const what = this.laidTo(path); this.doubt = null; return this.start('unknown', n, f, [], what, true); }
    if (b.kind === 'enum' || !path.length && (b.kind === 'fn' || b.kind === 'class')) return this.start('fixed', n, f);
    if (b.kind === 'fn' || b.kind === 'class') return this.kept(b, n, f, ctx, path, depth);
    if (b.kind === 'caught') return this.start('unknown', n, f, [], 'it is the text of an error');
    if (b.kind === 'import') return this.imported(b, n, f, path, depth);
    const full = [...b.path, ...path];
    for (const w of b.writes) this.at(w, f, ctx, path, depth);
    for (const w of b.puts) if (this.fits(w, path)) this.filled(w, n, f, ctx, path, depth);
    const more = b.kind === 'var' && b.init ? this.others(b, f) : [];
    for (const w of more) if (!w.lost && this.fits(w, full)) this.filled(w, n, w.f, null, full, depth);
    const lost = more.find((w) => this.changed(w, full, [b.init, ...b.writes], f));
    if (lost) this.start('unknown', lost.node, lost.f, path, CHANGED);
    if (b.kind === 'var' && !b.writes.length && ![...b.puts, ...more].some((w) => this.fits(w, full) || !w.lost && this.empty(b.init)) && this.empty(b.init, full)) this.start('unknown', n, f, path, UNFILLED);
    if (b.other) this.at(b.other, f, ctx, path, depth);
    if (b.kind === 'param') return this.param(b, n, f, ctx, full, depth);
    if (!b.init) return b.writes.length || b.puts.length ? undefined : b.loop || f.markup || b.declared ? this.start('unknown', n, f, path, 'it is set outside the code that was read') : this.start('fixed', n, f, path, 'a name that nothing gives a value');
    if (this.typed(b, path, f)) return this.onItsType(this.aside(() => this.at(b.init, f, ctx, full, depth)), n, f);
    const init = bare(b.init);
    if (isCall(init) && /^(?:useState|useReducer|createSignal|useRef|signal)$/.test(nameOf(init.callee) ?? '')) return this.state(b, init, f, ctx, path, depth);
    return this.at(b.init, f, ctx, full, depth);
  }

  // What is put in an object, a list or a Map at other places than under its own name: through a second name, in a
  // function that it is handed to, in a method of its class, or in a file that takes it in: { path, node, key, pair, f }.
  // Where it goes to code that is not followed, nothing in it is known any more: { path, lost, node, f }.
  // st says where it is held in what is looked at: strip leads to it, before is the part of it, and a copy shares only what lies deeper.
  placed(refs, f, seen = new Set(), before = [], direct = false, root = null) {
    const got = [];
    for (const r of refs) this.goes(r, f, { before, strip: [], copied: -1, root }, seen, direct, got);
    return got;
  }

  into(st, key) {
    // Object.entries(held): a list of pairs, whose second is what it holds.
    if (st.pairs === 'list') return { ...st, pairs: 'pair' };
    if (st.pairs === 'pair') return key === '0' ? null : { ...st, pairs: false, before: [...st.before, '*'] };
    if (!st.strip.length) return { ...st, before: [...st.before, key] };
    const [k, ...strip] = st.strip;
    return k === key || k === '*' || key === '*' ? { ...st, strip } : null;
  }

  // What was found of a holder, said of what it holds.
  heldIn(st, list) {
    if (st.pairs) return list.flatMap((w) => { const n = st.pairs === 'list' ? 2 : 1; return w.path.length >= n && w.path[n - 1] !== '0' ? this.shared(st, { ...w, path: [...st.before, '*', ...w.path.slice(n)] }) : w.lost ? this.shared(st, { ...w, path: [...st.before, '*'] }) : []; });
    return list.flatMap((w) => {
      const n = st.strip.length;
      if (!st.strip.slice(0, w.path.length).every((k, i) => k === w.path[i] || k === '*' || w.path[i] === '*')) return [];
      // bits[1] = x beside what bits[0] holds: another thing stands in the list, and the one that was in it is as before.
      if (n && w.path.length <= n && !w.lost) return [];
      return this.shared(st, { ...w, path: [...st.before, ...w.path.slice(n)] });
    });
  }

  shared(st, w) {
    if (st.copied < 0 || w.path.length > st.copied + (w.lost ? 0 : 1)) return [w];
    return w.lost ? [{ ...w, path: [...w.path.slice(0, st.copied), ...Array(Math.max(0, st.copied - w.path.length)).fill('*'), '*'] }] : [];
  }

  // The names that a pattern gives to it, or to a part of it.
  under(id, g, st, seen, got, or = null) {
    if (!id || !st && !or) return;
    if (!st) { this.under(id, g, or, seen, got); return; }
    if (id.type === 'AssignmentPattern') { this.under(id.left, g, st, seen, got); return; }
    if (id.type === 'TSParameterProperty') { this.under(id.parameter, g, st, seen, got); return; }
    if (id.type === 'ObjectPattern' || id.type === 'ArrayPattern') {
      (id.properties ?? id.elements).forEach((q, i) => {
        if (q?.type === 'RestElement') this.under(q.argument, g, { ...st, copied: Math.max(st.copied, st.strip.length ? -1 : st.before.length) }, seen, got);
        else if (q) {
          const next = this.into(st, id.properties ? keyName(q.key, q.computed) ?? '*' : String(i));
          // for (const [, one] of map): the second of the pair is what the Map holds.
          this.under(q.value ?? q, g, next, seen, got, id.elements && i === 1 && !st.pairs ? st : null);
        }
      });
      return;
    }
    if (id.type !== 'Identifier') return;
    const b = this.lookup(this.scopeOf(g, id), id.name);
    if (!b || seen.has(b)) return;
    seen.add(b);
    const found = this.placed(this.refsOf(b, g), g, seen, [], true);
    got.push(...this.heldIn(st, found), ...(or ? this.heldIn(or, found) : []));
  }

  goes(e, f, st, seen, direct, got) {
    const r = e;
    let last = null;
    let how = null;
    let up = f.parent.get(e);
    const lose = (at = st) => got.push(...this.shared(at, { path: at.pairs ? [...at.before, '*'] : at.before, lost: true, node: r, f }));
    // held.a.b = x under its own name was seen where the name was bound; anything between the two was not.
    let seenThere = !direct && r.type === 'Identifier';
    for (; up; up = f.parent.get(e)) {
      if (isMember(up) && up.object === e) {
        const key = keyName(up.property, up.computed) ?? '*';
        const call = f.parent.get(up);
        if (isCall(call) && call.callee === up) { how = key; last = up; e = up; up = call; break; }
        if (isMember(up) && /^(?:length|size)$/.test(key) && !st.strip.length) return;
        const next = this.into(st, key);
        if (!next) return;
        st = next; last = up;
      } else if (up.type === 'ObjectProperty' && up.value === e && f.parent.get(up)?.type === 'ObjectExpression') { st = this.inside(st, keyName(up.key, up.computed) ?? '*'); seenThere = false; e = up; up = f.parent.get(up); }
      else if (up.type === 'ArrayExpression') { st = this.inside(st, '*'); seenThere = false; }
      else if (up.type === 'SpreadElement') {
        const to = f.parent.get(up);
        if (st.strip.length || st.pairs) { lose(); return; }
        if (to?.type !== 'ArrayExpression' && to?.type !== 'ObjectExpression') { if (this.known(st, f) !== 'plain') lose({ ...st, copied: st.before.length }); return; }
        st = { ...st, copied: st.before.length }; e = up; up = to; last = null; seenThere = false;
      } else if (up.type === 'LogicalExpression' || up.type === 'ConditionalExpression' && up.test !== e || up.type === 'SequenceExpression' && up.expressions.at(-1) === e) seenThere = false;
      else if (!WRAP.test(up.type)) break;
      e = up;
    }
    if (!up) return;
    const own = direct || !seenThere;
    if (how !== null) { this.asked(how, up, last, f, st, seen, own, got, lose); return; }
    if (up.type === 'AssignmentExpression' && up.left === e) {
      if (st.strip.length || st.pairs) lose();
      else if (own && (last || isMember(r) && st.before.length)) got.push(...this.shared(st, { path: st.before, node: up.right, f, key: (last ?? r).computed && st.before.at(-1) === '*' ? (last ?? r).property : null }));
      return;
    }
    if (up.type === 'AssignmentExpression' && up.right === e) {
      const to = bare(up.left);
      if (/^(?:Identifier|ObjectPattern|ArrayPattern)$/.test(to.type)) this.under(to, f, st, seen, got);
      else if (isMember(to) && bare(to.object).type === 'ThisExpression' && keyName(to.property, to.computed)) this.onThis(keyName(to.property, to.computed), f, st, seen, got);
      // What a file gives out is looked for in the files that take it in.
      else if (st.strip.length > 1 || !/^(?:module\.)?exports\b/.test(f.text.slice(to.start, to.end))) lose();
      return;
    }
    if (up.type === 'VariableDeclarator' && up.init === e) { this.under(up.id, f, st, seen, got); return; }
    if (up.type === 'AssignmentPattern' && up.right === e) { this.under(up.left, f, st, seen, got); return; }
    if (/^Class(?:Private)?Property$/.test(up.type) && up.value === e) { if (keyName(up.key, up.computed) && !up.static) this.onThis(keyName(up.key, up.computed), f, st, seen, got); else lose(); return; }
    if (up.type === 'ForOfStatement' && up.right === e) { this.under(up.left.type === 'VariableDeclaration' ? up.left.declarations[0].id : up.left, f, this.into(st, '*'), seen, got); return; }
    if (up.type === 'ReturnStatement' || up.type === 'ArrowFunctionExpression' && up.body === e) { this.handedBack(up, f, st, seen, got, lose); return; }
    if ((isCall(up) || up.type === 'NewExpression') && up.callee !== e) { this.toCall(e, up, f, st, seen, own, got, lose); return; }
    if (up.type === 'JSXAttribute' || up.type === 'JSXSpreadAttribute') { this.toTag(up, f, st, seen, got, lose); return; }
    // The forms that only read. Any other, known or not, may change what it is given.
    if (up.type === 'UnaryExpression' && up.operator === 'delete' && st.before.length && !st.strip.length) { lose({ ...st, before: st.before.slice(0, -1) }); return; }
    if (up.type === 'TemplateLiteral' && f.parent.get(up)?.type === 'TaggedTemplateExpression' && this.known(st, f) !== 'plain') { lose(); return; }
    if (READS.test(up.type) || up.type === 'ForInStatement' && up.right === e || isMember(up) && up.property === e || up.type === 'ObjectProperty' && up.key === e || up.type === 'UnaryExpression' && up.operator !== 'delete') return;
    // A number and nothing else is what ++ leaves.
    if (up.type === 'UpdateExpression' || isCall(up) && up.callee === e && !last) return;
    if (up.type === 'ExportDefaultDeclaration' && !st.strip.length) return;
    if (this.known(st, f) !== 'plain') lose();
  }

  // It is put under a key of something else, which is looked at from here on.
  inside(st, key) { return st.pairs ? { ...st, strip: [key, ...st.strip], pairs: false, before: [...st.before, '*'] } : { ...st, strip: [key, ...st.strip] }; }

  // What is known to stand at this part of it.
  known(st) { return st.root ? this.leaf(st.root.node, st.before, st.root.f) : null; }

  // <Card items={held}>: a component of the project gets it as items.
  toTag(at, f, st, seen, got, lose) {
    const el = f.parent.get(at);
    const name = el?.name;
    if (name?.type !== 'JSXIdentifier' || /^[a-z]/.test(name.name)) { if (name?.type !== 'JSXIdentifier') lose(); return; }
    const d = this.def({ type: 'Identifier', name: name.name, start: name.start, end: name.end, loc: name.loc, top: true }, f);
    const to = at.type === 'JSXAttribute' ? { ...st, strip: [at.name.name, ...st.strip] } : st;
    if (d?.node && isFn(d.node)) { if (d.node.params[0]) this.under(d.node.params[0], d.f, to, seen, got); } else lose();
  }

  onThis(key, f, st, seen, got) {
    const id = `${f.file}|this.${key}`;
    if (seen.has(id)) return;
    seen.add(id);
    got.push(...this.heldIn(st, this.placed(f.mine.get(key) ?? [], f, seen, [], true)));
  }

  // A method of its own is called: held.push(x), held.map(fn).
  asked(how, call, last, f, st, seen, own, got, lose) {
    const args = call.arguments;
    const plain = () => this.known(st, f) === 'plain';
    if (PUTS.test(how)) {
      if (st.strip.length || st.pairs) lose();
      else if (own) for (const a of how === 'splice' ? args.slice(2) : /^(?:set|append)$/.test(how) ? args.slice(1) : args) got.push(...this.shared(st, { path: [...st.before, '*'], node: a, f, ...(/^(?:set|append)$/.test(how) ? { key: args[0], pair: true } : {}) }));
      if (/^(?:set|add|fill)$/.test(how)) this.goes(call, f, st, seen, true, got);
      return;
    }
    if (EACH.test(how) || how === 'reduce') {
      const fn = isFn(bare(args[0])) ? { node: bare(args[0]), f } : this.def(args[0], f);
      const at = how === 'reduce' ? 1 : 0;
      const one = this.into(st, '*');
      if (isFn(fn?.node)) {
        this.under(fn.node.params[how === 'sort' ? 1 : at], fn.f, one, seen, got);
        if (how === 'sort') this.under(fn.node.params[0], fn.f, one, seen, got);
        this.under(fn.node.params[at + 2], fn.f, st, seen, got);
        if (fn.node.params.some((x) => x.type === 'RestElement') || fn.node.type !== 'ArrowFunctionExpression' && /\barguments\b/.test(fn.f.text.slice(fn.node.start, fn.node.end))) lose();
      } else if (one && !(args[0]?.type === 'Identifier' && this.reader(args[0].name, call, f)) && args.length) { if (this.known(one, f) !== 'plain') lose({ ...one, copied: -1 }); }
      if (/^(?:find|findLast)$/.test(how) && one) this.goes(call, f, one, seen, true, got);
      else if (how === 'filter') this.goes(call, f, st.strip.length || st.pairs ? st : { ...st, copied: st.before.length }, seen, true, got);
      else if (how === 'sort') this.goes(call, f, st, seen, true, got);
      return;
    }
    if (how === 'then' && !st.strip.length && isFn(bare(args[0]))) { this.under(bare(args[0]).params[0], f, st, seen, got); return; }
    if (/^(?:catch|finally)$/.test(how)) { this.goes(call, f, st, seen, true, got); return; }
    if (/^(?:at|pop|shift|get)$/.test(how)) { const one = this.into(st, '*'); if (one) this.goes(call, f, one, seen, true, got); return; }
    if (/^(?:slice|concat|flat|values|toSorted|toReversed)$/.test(how)) { this.goes(call, f, st.strip.length || st.pairs ? st : { ...st, copied: st.before.length }, seen, true, got); return; }
    if (how === 'entries' && !st.strip.length) { this.goes(call, f, { ...st, copied: st.before.length, pairs: 'list' }, seen, true, got); return; }
    if (how === 'reverse') { this.goes(call, f, st, seen, true, got); return; }
    // A function that stands somewhere else and is one of its methods: this in it is what it is called on.
    const fn = this.def(call.callee, f);
    if (/^(?:FunctionDeclaration|FunctionExpression|ObjectMethod)$/.test(fn?.node?.type) && !(st.root?.f === fn.f && fn.node.start >= st.root.node.start && fn.node.end <= st.root.node.end) && !seen.has(fn.node.body)) {
      seen.add(fn.node.body);
      const around = (n) => { let at = fn.f.parent.get(n); while (at && (!isFn(at) || at.type === 'ArrowFunctionExpression')) at = fn.f.parent.get(at); return at; };
      for (const t of fn.f.selves) if (around(t) === fn.node) this.goes(t, fn.f, st, seen, true, got);
    }
    // A method that only reads, a method that is written out with it, whose this is looked at by itself, or a word.
    if (METHODS.test(how) || !st.strip.length && !st.pairs && (plain() || how !== '*' && (this.known({ ...st, before: [...st.before, how] }, f) === 'plain' || isFn(this.def(call.callee, f)?.node) || this.inherited(call.callee, how, f)))) return;
    lose();
  }

  // It is given to a call.
  toCall(e, call, f, st, seen, direct, got, lose) {
    const i = call.arguments.indexOf(e);
    const name = nameOf(call.callee) ?? '';
    const on = isMember(bare(call.callee)) ? bare(bare(call.callee).object) : null;
    const own = (names) => on && this.builtin(on, f, names);
    if (i < 0) return;
    if (own(/^Object$/) && name === 'assign' && i === 0) {
      if (st.strip.length || st.pairs) lose();
      else if (direct) for (const a of call.arguments.slice(1)) got.push(...this.shared(st, { path: st.before, node: a, f }));
      this.goes(call, f, st, seen, true, got);
      return;
    }
    if (own(/^Object$/) && /^(?:freeze|seal|preventExtensions)$/.test(name)) { this.goes(call, f, st, seen, true, got); return; }
    if (own(/^Object$/) && /^(?:values|assign)$/.test(name) || own(/^Array$/) && name === 'from' && i === 0 || !on && /^(?:Set|Array)$/.test(name)) { this.goes(call, f, st.strip.length || st.pairs ? st : { ...st, copied: st.before.length }, seen, true, got); return; }
    // new Map([['a', held]]): what the second of a pair is, the Map holds.
    if (!on && name === 'Map' && st.strip.length > 1) { this.goes(call, f, { ...st, strip: st.strip.slice(1) }, seen, true, got); return; }
    if (!on && name === 'Map' && !st.strip.length) { this.goes(call, f, st.pairs ? { ...st, pairs: false } : { ...st, copied: st.before.length }, seen, true, got); return; }
    if (own(/^Object$/) && name === 'entries') { if (st.strip.length) this.goes(call, f, this.inside({ ...st, strip: st.strip.slice(1) }, '*').strip.length ? { ...st, strip: ['*', '1', ...st.strip.slice(1)] } : st, seen, true, got); else this.goes(call, f, { ...st, copied: st.before.length, pairs: 'list' }, seen, true, got); return; }
    if (own(/^Promise$/) && /^(?:resolve|all|race|allSettled)$/.test(name)) { this.goes(call, f, st, seen, true, got); return; }
    if (this.known(st, f) === 'plain' && !st.strip.length) return;
    if (own(/^Object$/) && /^(?:keys|hasOwn|is|isFrozen|isSealed|getOwnPropertyNames|getPrototypeOf)$/.test(name) || own(/^(?:JSON|console|Math|Number|String|Buffer|Response|NextResponse|Intl|performance)$/) || own(/^Array$/) && /^isArray$/.test(name) || own(/^Reflect$/) && /^(?:has|get|ownKeys)$/.test(name)) return;
    if (!on && this.reader(name, call, f)) return;
    // [].concat(held): a list is taken apart, and anything else is put in as it is.
    if (on && name === 'concat' && !this.def(on, f)?.ext) {
      const one = new Set(seen);
      this.goes(call, f, st.strip.length || st.pairs ? st : { ...st, copied: st.before.length }, one, true, got);
      this.goes(call, f, this.inside(st, '*'), seen, true, got);
      return;
    }
    if (name === 'call' && nameOf(on) === 'hasOwnProperty') return;
    // list.push(held): the list has it from here on.
    if (on && PUTS.test(name) && !this.def(call.callee, f)?.ext) {
      const s = spine(on);
      const b = s.root?.type === 'Identifier' && this.lookup(this.scopeOf(f, s.root), s.root.name);
      const holder = { ...st, strip: [...s.path, '*', ...st.strip] };
      if (b && b.kind !== 'import') { if (!seen.has(b)) { seen.add(b); got.push(...this.heldIn(holder, this.placed(this.refsOf(b, f), f, seen, [], true))); } return; }
      if (s.root?.type === 'ThisExpression' && s.path.length) { this.onThis(s.path[0], f, { ...holder, strip: holder.strip.slice(1) }, seen, got); return; }
    }
    if (name === 'bind' && bare(call.callee).object && this.isOwnMethod(bare(call.callee).object, f)) return;
    const d = this.def(call.callee, f);
    if (d?.ext && SETTLED.test(d.ext)) return;
    const fn = d?.node && /^Class/.test(d.node.type) ? d.node.body.body.find((m) => m.kind === 'constructor') : d?.node;
    if (!isFn(fn)) {
      if (!on || !this.onlyReads(on, name, f)) lose();
      return;
    }
    const q = fn.params[i];
    if (!q || fn.params.slice(0, i + 1).some((x) => x.type === 'RestElement') || call.arguments.slice(0, i).some((a) => a.type === 'SpreadElement')) { if (fn.params.some((x) => x.type === 'RestElement') || call.arguments.slice(0, i).some((a) => a.type === 'SpreadElement') || /\barguments\b/.test(d.f.text.slice(fn.start, fn.end))) lose(); return; }
    if (fn.type !== 'ArrowFunctionExpression' && /\barguments\b/.test(d.f.text.slice(fn.start, fn.end))) lose();
    this.under(q, d.f, st, seen, got);
    const field = q.type === 'TSParameterProperty' && (q.parameter.name ?? q.parameter.left?.name);
    if (field) this.onThis(field, d.f, st, seen, got);
  }

  // A function of the language, or of a package that is known, by its bare name.
  reader(name, at, f) {
    if (!READERS.test(name)) return false;
    const b = this.lookup(this.scopeOf(f, at), name);
    return !b || b.kind === 'import' && PLATFORM.test(this.module(f.file, b.from).ext ?? '');
  }

  // Whether on.name() is known to only read what it is given.
  onlyReads(on, name, f) {
    const d = this.def(on, f);
    if (d?.ext) return TRUSTED.some(([from, names]) => from.test(d.ext) && names.test(name));
    if (/^(?:ArrayExpression|StringLiteral|TemplateLiteral|RegExpLiteral)$/.test(on.type) || d?.node?.type === 'ArrayExpression' || this.counted(on, f)) return /^(?:includes|indexOf|lastIndexOf|has|join|test|exec)$/.test(name);
    let at = on;
    const path = [];
    while (isMember(at) || isCall(at)) { if (isMember(at)) path.unshift(keyName(at.property, at.computed) ?? '*'); at = bare(at.object ?? at.callee); }
    if (at.type !== 'Identifier') return false;
    const b = this.lookup(this.scopeOf(f, at), at.name);
    if (!b) return at.name === 'document' && !path.length && name === 'createTextNode';
    if (b.kind !== 'param' || b.path.length) return false;
    if (path[0] === 'log') return path.length === 1 && LOGS.test(name) && REQUEST_NAME.test(b.name);
    return ANSWERS.test(name) && path.every((p) => ANSWERS.test(p)) && this.isAnswer(b, f);
  }

  // The parameter that a web framework answers through: known by who calls the function, by its type, or as the one beside the request.
  isAnswer(b, f) {
    const up = f.parent.get(b.fn);
    const on = isCall(up) && isMember(bare(up.callee)) && this.def(bare(bare(up.callee).object), f);
    if (on?.ext) return WEB.test(on.ext);
    const type = b.type?.type === 'TSTypeReference' ? b.type.typeName.name ?? b.type.typeName.right?.name : null;
    if (type) return /^(?:(?:Express|Next(?:Api)?)?Response|FastifyReply|ServerResponse|Context)$/.test(type);
    const first = b.fn.params[0];
    return b.index === 1 && first?.type === 'Identifier' && REQUEST_NAME.test(first.name) && /^(?:res|response|reply)$/.test(b.name);
  }

  // this.run, in run.bind(this).
  isOwnMethod(n, f) { return isMember(bare(n)) && bare(bare(n).object).type === 'ThisExpression'; }

  // A function answers with it: whoever calls the function has it.
  handedBack(at, f, st, seen, got, lose) {
    let fn = at;
    while (fn && !isFn(fn)) fn = f.parent.get(fn);
    if (!fn || seen.has(fn)) return;
    seen.add(fn);
    if (this.known(st, f) === 'plain' && !st.strip.length) return;
    const up = f.parent.get(fn);
    if ((isCall(up) || up?.type === 'NewExpression') && up.arguments.includes(fn)) {
      const how = nameOf(up.callee) ?? '';
      const on = isMember(bare(up.callee)) ? bare(bare(up.callee).object) : null;
      const from = this.def(on ?? up.callee, f)?.ext;
      if (!on) {
        if (from && !PLATFORM.test(from)) lose();
        else if (/^(?:useMemo|useState|computed)$/.test(how)) this.goes(up, f, st, seen, true, got);
        else if (!/^(?:useEffect|useLayoutEffect|watchEffect|setTimeout)$/.test(how)) lose();
        return;
      }
      if (from) { if (!WEB.test(from)) lose(); return; }
      if (/^(?:map|flatMap)$/.test(how)) { this.goes(up, f, this.inside(st, '*'), seen, true, got); return; }
      if (/^(?:then|catch|finally|reduce)$/.test(how)) { this.goes(up, f, st, seen, true, got); return; }
      if (!EACH.test(how) && how !== 'addEventListener') lose();
      return;
    }
    if (up?.callee === fn) { this.goes(up, f, st, seen, true, got); return; }
    const name = this.fnName(fn, f);
    if (fn.kind === 'constructor') return;
    if (!name || fn.kind === 'get') { lose(); return; }
    const files = this.isExported(fn, name, f) ? [f, ...this.files.filter((x) => x !== f.file && (this.text(x) ?? '').includes(name)).slice(0, 60).map((x) => this.open(x)).filter(Boolean)] : [f];
    for (const g of files) {
      for (const c of g.calls.get(name) ?? []) {
        const d = this.def(c.callee, g);
        if (d?.node === fn || !d && isMember(bare(c.callee)) && fn.type !== 'FunctionDeclaration' && this.only(name)) this.goes(c, g, st, seen, true, got);
      }
      // The function itself is handed on: who calls it there was not followed.
      for (const [c, i] of g.passed.get(name) ?? []) if (!EACH.test(nameOf(c.callee) ?? '') && this.def(c.arguments[i], g)?.node === fn) lose();
    }
  }

  refsOf(b, f) { return (f.refs.get(b.name) ?? []).filter((r) => r !== b.id && !(isMember(f.parent.get(r)) && f.parent.get(r).property === r && !f.parent.get(r).computed) && this.lookup(this.scopeOf(f, r), b.name) === b); }

  // The same for one name, with the files that take it in, and for this.name inside an object that is written out.
  others(b, f) {
    this.put ??= new Map();
    if (this.put.has(b)) return this.put.get(b);
    this.put.set(b, []);
    const init = bare(b.init);
    if (!init || /Literal$|^(?:BinaryExpression|UnaryExpression|ClassExpression)$/.test(init.type) || isFn(init)) return [];
    const root = { node: init, f };
    const got = this.placed(this.refsOf(b, f), f, new Set([b]), b.path, false, root);
    if (init.type === 'ObjectExpression') got.push(...this.placed(f.selves.filter((r) => { for (let at = f.parent.get(r); at; at = f.parent.get(at)) { if (at === init) return true; if (/^Class/.test(at.type) && at.body?.type === 'ClassBody') return false; } return false; }), f, new Set([b]), [], true, root));
    if (/^(?:ObjectExpression|ArrayExpression|NewExpression)$/.test(init.type) && [...f.exports].some(([, e]) => e.name === b.name || bare(e.node)?.name === b.name)) {
      for (const x of this.files) {
        if (x === f.file || !/\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(x) || !(this.text(x) ?? '').includes(b.name)) continue;
        const g = this.open(x);
        if (!g) { got.push({ path: [], lost: true, node: init, f }); continue; }
        for (const [local, i] of g?.top.names ?? []) {
          if (i.kind !== 'import' && !(i.kind === 'var' && nameOf(bare(i.init)?.callee) === 'require')) continue;
          const d = this.def({ type: 'Identifier', name: local, top: true }, g);
          if (d?.space === f) got.push(...this.placed(this.refsOf(i, g).filter((r) => { const up = g.parent.get(r); return isMember(up) && keyName(up.property, up.computed) === b.name; }).map((r) => g.parent.get(r)), g, new Set([b]), [], true));
          else if (d?.node === init) got.push(...this.placed(this.refsOf(i, g), g, new Set([b]), [], true));
        }
      }
    }
    this.put.set(b, got);
    return got;
  }

  // Whether what a name stands for is still what it was made as, wherever the name was taken in.
  untouched(n, f) {
    let b = this.lookup(n.top ? f.top : this.scopeOf(f, n), n.name);
    let at = f;
    for (let k = 0; b?.kind === 'import' && k < 6; k++) {
      const m = this.module(at.file, b.from);
      const e = m.f?.exports.get(b.want);
      if (!e?.name) return false;
      at = m.f;
      b = at.top.names.get(e.name);
    }
    return b?.kind === 'var' && !b.path.length && !b.writes.length && !b.puts.length && !this.others(b, at).length;
  }

  // Whether what a parameter holds is only read in its function, under this name and any other.
  onlyRead(b, f) { return !this.placed(this.refsOf(b, f), f, new Set([b]), [], true).length; }

  fits(w, path) {
    if (this.sink.scheme && /^(?:searchParams|search|hash|pathname)$/.test(w.path[0] ?? '')) return false;
    const [short, long] = w.path.length < path.length ? [w.path, path] : [path, w.path];
    return short.every((p, i) => p === long[i] || p === '*' || long[i] === '*' || long[i] === '#');
  }

  // What stands at a path of what is written out: words, or an object or a list; null where that is not said.
  leaf(node, path, f, depth = 0) {
    const n = bare(node);
    if (!n || depth > 12) return null;
    if (isCall(n) && nameOf(n.callee) === 'freeze') return this.leaf(n.arguments[0], path, f, depth + 1);
    if (n.type === 'Identifier' || isMember(n)) { const d = this.def(n, f); return d?.node && d.node !== n && /^(?:Object|Array)Expression$/.test(bare(d.node).type) ? this.leaf(d.node, path, d.f, depth + 1) : null; }
    if (/^(?:String|Numeric|Boolean|Null|BigInt|Template|RegExp)Literal$|^(?:BinaryExpression|UnaryExpression)$/.test(n.type) || isFn(n)) return 'plain';
    const [p, ...rest] = path;
    if (n.type === 'NewExpression') return path.length || !/^(?:Map|Set|Array|Object|WeakMap)$/.test(nameOf(n.callee) ?? '') ? null : 'container';
    if (n.type !== 'ObjectExpression' && n.type !== 'ArrayExpression') return null;
    if (!path.length) return 'container';
    const all = n.properties ?? n.elements.map((value, i) => ({ type: 'ObjectProperty', value, key: { type: 'StringLiteral', value: String(i) } }));
    const of = p === '*' || p === undefined ? all : all.filter((x) => x.key && keyName(x.key, x.computed) === p);
    if (!of.length || all.some((x) => x.type === 'SpreadElement' || x.value?.type === 'SpreadElement')) return null;
    const kinds = of.map((x) => (x.type === 'ObjectMethod' ? 'plain' : this.leaf(x.value, rest, f, depth + 1)));
    return kinds.includes('container') ? 'container' : kinds.every((k) => k === 'plain') ? 'plain' : null;
  }

  // Whether what is asked for may have been changed by code that was not followed.
  changed(w, path, made, f) {
    if (!w.lost || !this.fits(w, path)) return false;
    if (w.whole) return true;
    const kinds = made.map((m) => this.leaf(m, w.path, f));
    return !(kinds.length && kinds.every((k) => k === 'plain')) && (path.length > w.path.length || kinds.includes('container'));
  }

  // Whether what is asked for is made with nothing in it: something fills it, or it would not be asked.
  empty(node, path = []) {
    const n = bare(node);
    if (n?.type === 'ArrayExpression') return !n.elements.length;
    if (n?.type === 'NewExpression') return /^(?:Map|Set|Array|WeakMap|Object)$/.test(nameOf(n.callee) ?? '') && !n.arguments.length;
    if (n?.type !== 'ObjectExpression') return false;
    if (!n.properties.length) return true;
    const p = path.length && n.properties.find((x) => x.type === 'ObjectProperty' && keyName(x.key, x.computed) === path[0]);
    return !!p && this.empty(p.value, path.slice(1));
  }

  // What was put in a place of an object, a list or a Map: o[key] = node, map.set(key, node).
  filled(w, n, f, ctx, path, depth) {
    const at = path[w.path.length - 1];
    const rest = path.slice(w.path.length);
    const named = at === '#' || w.pair && (path.length < w.path.length || rest[0] === '0' && at !== 'get()');
    if (named && w.key) this.at(w.key, f, ctx, [], depth);
    if (at === '#') { if (!w.key) this.start('fixed', n, f); return; }
    if (w.pair && rest[0] === '0' && at !== 'get()') return;
    if (!(w.pair && rest[0] === '1' && w.node.type === 'ObjectExpression')) this.at(w.node, f, ctx, rest, depth);
    // map.get('a').v, and the second of [key, value]: the word before v is no field of what was put there.
    if (w.pair && rest.length && (at === 'get()' || rest[0] === '1')) this.at(w.node, f, ctx, rest.slice(1), depth);
  }

  // What is kept on a function or a class itself: A.limit.
  kept(b, n, f, ctx, path, depth) {
    const put = b.puts.filter((w) => w.path[0] === path[0] || w.path[0] === '*');
    for (const w of put) this.at(w.node, f, ctx, path.slice(w.path.length), depth);
    const m = b.kind === 'class' && b.init.body.body.find((x) => x.static && keyName(x.key, x.computed) === path[0]);
    if (m) return this.at(m.value ?? m, f, null, path.slice(1), depth);
    return put.length ? undefined : this.start(/^(?:name|length)$/.test(path[0]) ? 'fixed' : 'unknown', n, f, path, `it is kept on ${b.name}, and what puts it there was not followed`);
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
    if (sets.length > CALLERS) this.start('unknown', init, f, path, `${setter} is called in more places than this reader follows`);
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
    const got = this.all(node, f, ctx, path, depth);
    return !got || got.some((s) => s.k === 'request' || s.k === 'person');
  }

  global(n, f, path) {
    const all = [n.name, ...path].join('.');
    if (/^(?:undefined|NaN|Infinity|__dirname|__filename|Math|Number|JSON|Intl|console|performance|navigator|screen)\b/.test(all)) return this.start(/^__/.test(all) ? 'own' : 'fixed', n, f, path);
    if (/^process\.(?:env|argv|cwd|platform|pid|execPath|version|stdin)|^(?:Bun|Deno)\.(?:env|argv|args)/.test(all)) return this.start('own', n, f, path, /^(?:process\.(?:argv(?!\.[01]\b)|stdin)|(?:Bun|Deno)\.arg)/.test(all) ? TYPED : /^\w+\.env/.test(all) ? 'a setting of the machine it runs on' : '');
    if (/^(?:(?:window|document|self|globalThis)\.)?location\b/.test(all)) return this.start(/\.(?:origin|host|hostname|protocol|port)\b/.test(all) || this.sink.scheme && /\blocation(?:\.(?:href|pathname))?$/.test(all) ? 'host' : /\.(?:search|hash|href)\b/.test(all) ? 'request' : 'host', n, f, path, "the page's address");
    if (/^(?:window|document)\.(?:referrer|name)\b/.test(all)) return this.start('request', n, f, path, "the page's address");
    if (/^(?:window\.)?(?:localStorage|sessionStorage)\b/.test(all)) return this.start('unknown', n, f, path, KEPT);
    if (/^document\b/.test(all) && /\.(?:value|innerHTML|outerHTML|textContent|innerText|cookie|dataset|href|src|getAttribute)\b/.test(all)) return this.start('unknown', n, f, path, PAGE_OWN);
    if (/^(?:document|(?:window\.)?(?:inner|outer|scroll|screen|devicePixelRatio))/.test(all) && !/^document\.(?:URL|documentURI|baseURI)\b/.test(all)) return this.start('own', n, f, path);
    if (/^document\./.test(all)) return this.start('request', n, f, path, "the page's address");
    const each = f.each?.get(n.name);
    if (each) return this.at(each.node, each.f, null, ['*', ...path], 0);
    if (/\.vue$/.test(f.file) && this.ofComponent(n, f, path)) return undefined;
    if (/^(?:window|self|globalThis)$/.test(n.name)) return this.start('unknown', n, f, path, `${[n.name, ...path.filter((p) => /^\w+$/.test(p))].slice(0, 2).join('.')} is kept on the window of the page, and what put it there was not followed`);
    return this.start('unknown', n, f, path, `${n.name} is not defined in the code that was read`);
  }

  // A name in the markup of a Vue page whose script is written as export default { data, computed, props }.
  ofComponent(n, f, path) {
    const made = bare(f.exports.get('default')?.node);
    const it = isCall(made) ? bare(made.arguments[0]) : made;
    if (it?.type !== 'ObjectExpression') return false;
    const part = (name) => { const p = it.properties.find((x) => x.key && keyName(x.key, x.computed) === name); return p ? p.type === 'ObjectMethod' ? p : bare(p.value) : null; };
    const names = (o) => (o?.type === 'ObjectExpression' ? o.properties.filter((x) => x.key && keyName(x.key, x.computed) === n.name) : o?.type === 'ArrayExpression' ? o.elements.filter((x) => x?.value === n.name) : []);
    const computed = names(part('computed'))[0];
    if (computed) {
      const fn = computed.type === 'ObjectMethod' ? computed : isFn(bare(computed.value)) ? bare(computed.value) : null;
      if (fn) this.returns(fn, f, null, path, 0, []); else this.start('unknown', computed, f, path, 'it is worked out by the component in a way that was not followed');
      return true;
    }
    if (names(part('props')).length) { this.start('unknown', n, f, path, 'it is given to this component from outside'); return true; }
    for (const name of ['data', 'setup']) {
      const fn = part(name);
      const back = isFn(fn) ? fn.body.type === 'BlockStatement' ? bare(fn.body.body.findLast((s) => s.type === 'ReturnStatement')?.argument) : bare(fn.body) : null;
      const held = names(back)[0];
      if (!held) continue;
      // It may be set as vm.url, by v-model, or by a whole object put over it.
      if (name === 'data') this.start('unknown', held, f, path, 'the component keeps it, and what it is set to later was not followed');
      this.at(held.value ?? held, f, null, path, 0);
      return true;
    }
    if (it.properties.some((x) => x.type === 'SpreadElement' || /^(?:computed|mixins|extends)$/.test(keyName(x.key, x.computed) ?? ''))) { this.start('unknown', n, f, path, `the component takes ${n.name} in from elsewhere, which was not followed`); return true; }
    return false;
  }

  imported(b, n, f, path, depth) {
    const m = this.module(f.file, b.from);
    if (m.own) return this.start('fixed', n, f);
    if (m.ext && (WORDS.test(m.ext) || (this.sink.scheme || this.sink.home) && /^(?:base|assets)$/.test(b.want) && named(PATHS, m.ext, b.want))) return this.start('fixed', n, f);
    if (m.ext && named(SETTINGS, m.ext, b.want)) return this.start('own', n, f, path, OWN_SETTING);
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
    if (this.doubt) { const what = this.laidTo(path); this.doubt = null; return this.start('unknown', n, f, [], what, true); }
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
    const made = [];
    for (const m of c.node.body.body) {
      if (m.value && keyName(m.key, m.computed) === key) made.push(m.value);
      if (keyName(m.key, m.computed) === key && (m.value || m.kind === 'get')) { any = true; this.at(m.value ?? m, f, null, path, depth); }
      if (isFn(m) && m.kind === 'constructor') for (const q of m.params) if (q.type === 'TSParameterProperty' && (q.parameter.name ?? q.parameter.left?.name) === key) { any = true; const held = this.lookup(f.scope.get(m), key); this.param(held, q, f, null, path, depth); }
    }
    for (const [w] of f.loose) {
      if (w.type !== 'AssignmentExpression') continue;
      const l = bare(w.left);
      if (isMember(l) && bare(l.object).type === 'ThisExpression' && keyName(l.property, l.computed) === key) { any = true; made.push(w.right); this.at(w.right, f, null, path, depth); }
    }
    const put = this.inClass(c, key);
    for (const w of put) if (!w.lost && this.fits(w, path)) this.filled(w, n, w.f, null, path, depth);
    const lost = put.find((w) => this.changed(w, path, made, c.f));
    if (lost) this.start('unknown', lost.node, lost.f, path, CHANGED);
    if (!put.some((w) => this.fits(w, path)) && made.length && made.every((m) => this.empty(m, path))) this.start('unknown', n, f, path, UNFILLED);
    if (!any || /\bassign\(\s*this\b|\bthis\[/.test(f.text.slice(c.node.start, c.node.end))) this.start('unknown', n, f, [key, ...path], 'it is kept on an object whose making was not followed');
  }

  // What the methods of a class put in one of its fields.
  inClass(c, key) {
    this.classes ??= new Map();
    const id = `${c.f.file}|${c.node.start}|${key}`;
    if (this.classes.has(id)) return this.classes.get(id);
    const put = [];
    this.classes.set(id, put);
    put.push(...this.placed((c.f.mine.get(key) ?? []).filter((r) => this.classAt(r, c.f)?.node === c.node), c.f, new Set([`${c.f.file}|this.${key}`]), [], true));
    // this[name] = x, keep(this): a field may be changed under no name of its own.
    const whole = c.f.selves.filter((r) => this.classAt(r, c.f)?.node === c.node && !(isMember(c.f.parent.get(r)) && keyName(c.f.parent.get(r).property, c.f.parent.get(r).computed)));
    const of = (list) => list.flatMap((w) => (!w.path.length ? [w.lost ? { ...w, whole: true } : { ...w, node: { type: 'MemberExpression', object: w.node, property: { type: 'Identifier', name: key }, computed: false, start: w.node.start, end: w.node.end, loc: w.node.loc } }] : w.path[0] === key || w.path[0] === '*' ? [{ ...w, path: w.path.slice(1) }] : []));
    put.push(...of(this.placed(whole, c.f, new Set(), [], true)));
    for (const [g, list] of this.instances(c)) put.push(...of(this.placed(list, g, new Set(), [], true)));
    put.push(...this.fromOutside(c, key));
    const { heirs, lost } = this.heirs(c);
    put.push(...lost.map((w) => ({ ...w, path: [], lost: true, whole: true })));
    for (const h of heirs) {
      put.push(...this.inClass(h, key));
      for (const m of h.node.body.body) if (keyName(m.key ?? {}, m.computed) === key && !m.static) put.push(m.value ? { path: [], node: m.value, f: h.f } : { path: [], lost: true, whole: true, node: m, f: h.f });
      // Those of the class's own file are read with its own.
      if (h.f !== c.f) for (const [w] of h.f.loose) {
        const l = w.type === 'AssignmentExpression' && bare(w.left);
        if (isMember(l) && bare(l.object).type === 'ThisExpression' && keyName(l.property, l.computed) === key && this.classAt(w, h.f)?.node === h.node) put.push({ path: [], node: w.right, f: h.f });
      }
    }
    return put;
  }

  // Whether a method that is called on an instance is written in a class that its own was made from.
  inherited(callee, how, f) {
    let d = this.def(bare(callee).object, f);
    for (let k = 0; d?.node && /^Class/.test(d.node.type) && k < 8; k++) {
      if (d.node.body.body.some((m) => isFn(m) && m.kind === 'method' && keyName(m.key, m.computed) === how)) return true;
      d = d.node.superClass ? this.def(d.node.superClass, d.f) : null;
    }
    return false;
  }

  // The files that may name a class, and whether one of them could not be read.
  naming(c) {
    const name = c.node.id?.name;
    const plain = c.f.exports.get('default');
    const any = !!plain && (bare(plain.node ?? plain) === c.node || (plain.node ?? plain).name === name);
    return this.files.filter((x) => x !== c.f.file && /\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(x) && (any || name && (this.text(x) ?? '').includes(name)));
  }

  // Where a class is made with new, under whatever name a file has it.
  instances(c) {
    c.node.made ??= [c.f, ...this.naming(c).filter((x) => /\bnew\b/.test(this.text(x) ?? '')).map((x) => this.open(x)).filter(Boolean)].map((g) => {
      const names = new Set([c.node.id?.name, ...[...g.top.names].filter(([, b]) => b.kind === 'import').map(([local]) => local)]);
      return [g, [...names].flatMap((local) => g.calls.get(local) ?? []).filter((n) => n.type === 'NewExpression' && this.def(n.callee, g)?.node === c.node)];
    });
    return c.node.made;
  }

  // The classes made from a class, and the places that may make one in a way that was not followed.
  heirs(c) {
    if (c.node.heirs) return c.node.heirs;
    const got = { heirs: [], lost: [] };
    c.node.heirs = got;
    for (const file of [c.f.file, ...this.naming(c)]) {
      if (file !== c.f.file && !/\bextends\b/.test(this.text(file) ?? '')) continue;
      const g = this.open(file);
      if (!g) { if (c.node.id && new RegExp(`\\bextends\\b[^{]*\\b${c.node.id.name.replace(/\$/g, '\\$')}(?![\\w$])`).test(this.text(file) ?? '')) got.lost.push({ node: c.node, f: c.f }); continue; }
      for (const node of g.classes) {
        if (!node.superClass || node === c.node) continue;
        const from = bare(node.superClass);
        if (this.def(from, g)?.node === c.node) { got.heirs.push({ node, f: g }); continue; }
        // extends mix(C): what the function makes of it was not followed.
        const within = (n) => n.type === 'Identifier' && this.def(n, g)?.node === c.node || children(n).some(within);
        if (from.type !== 'Identifier' && !isMember(from) && within(from)) got.lost.push({ node, f: g });
      }
    }
    return got;
  }

  fromOutside(c, key) {
    const name = c.node.id?.name;
    if (!name) return [];
    const got = [];
    for (const file of new Set([c.f.file, ...this.files])) {
      if (file !== c.f.file && !(/\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(file) && new RegExp(`\\.${key.replace(/\$/g, '\\$')}\\b`).test(this.text(file) ?? '') && this.text(file).includes(name))) continue;
      const g = this.open(file);
      for (const [n] of g?.loose ?? []) {
        const call = isCall(n);
        if (!call && n.type !== 'AssignmentExpression') continue;
        // Object.assign(one, given): a field of what is given becomes a field of it.
        const whole = call && nameOf(n.callee) === 'assign' && n.arguments[0]?.type === 'Identifier';
        const target = whole ? n.arguments[0] : call ? bare(bare(n.callee).object) : bare(n.left);
        if (!whole && !isMember(target)) continue;
        const { root, path } = whole ? { root: target, path: [key] } : spine(target);
        if (root?.type !== 'Identifier' || path[0] !== key) continue;
        const b = this.lookup(this.scopeOf(g, root), root.name);
        const d = this.def({ ...root }, g) ?? (b ? this.def({ type: 'Identifier', name: root.name, start: root.start }, g) : null);
        if (!b || d?.node && d.node !== c.node || d?.ext || d?.space || !d && !this.mayBe(b, c.node, name, g)) continue;
        if (whole) { for (const a of n.arguments.slice(1)) got.push({ path: [], node: { type: 'MemberExpression', object: a, property: { type: 'Identifier', name: key }, computed: false, start: a.start, end: a.end, loc: a.loc }, f: g }); continue; }
        const how = call && nameOf(n.callee);
        const pair = /^(?:set|append)$/.test(how);
        if (!call) got.push({ path: path.slice(1), node: n.right, f: g, key: target.computed && path.at(-1) === '*' ? target.property : null });
        else for (const a of how === 'splice' ? n.arguments.slice(2) : pair ? n.arguments.slice(1) : n.arguments) got.push({ path: how === 'assign' ? path.slice(1) : [...path.slice(1), '*'], node: a, f: g, ...(pair ? { key: n.arguments[0], pair } : {}) });
      }
    }
    return got;
  }

  // Whether a name that is not known to be anything else may hold an instance of the class: by its type, or by what a function is given.
  mayBe(b, node, name, g) {
    const type = b.type?.type === 'TSTypeReference' ? b.type.typeName.name : null;
    if (type) return type === name;
    if (b.kind !== 'param') return !!b.init && !b.path.length && new RegExp(`\\bnew\\s+${name}\\b`).test(g.text.slice(b.init.start, b.init.end));
    const fn = this.fnName(b.fn, g);
    return (g.calls.get(fn) ?? []).some((c) => this.def(c.arguments[b.index], g)?.node === node);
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
    // @Query('q') q, in a controller of NestJS.
    if (/@nestjs\//.test(f.text) && (b.fn.params[b.index]?.decorators ?? []).some((d) => /^(?:Body|Param|Query|Headers)$/.test(nameOf(bare(d.expression)?.callee ?? d.expression) ?? ''))) return said('request', 'the request');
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
    // useMutation({ mutationFn, onSuccess }): the one is given what the other answers.
    const set = name === 'onSuccess' && b.index === 0 && (f.parent.get(fn)?.type === 'ObjectExpression' ? f.parent.get(fn) : f.parent.get(f.parent.get(fn)));
    const asks = set?.type === 'ObjectExpression' && set.properties.find((p) => keyName(p.key, p.computed) === 'mutationFn');
    if (asks) { const g = asks.type === 'ObjectMethod' ? { node: asks, f } : this.def(asks.value, f); return isFn(g?.node) ? this.returns(g.node, g.f, null, path, depth, []) : this.start('reply', asks, f, path, 'what the function given as mutationFn answers'); }
    const reach = this.isExported(fn, name, f) ? [f, ...this.files.filter((x) => x !== f.file && (this.text(x) ?? '').includes(name)).slice(0, 60).map((x) => this.open(x)).filter(Boolean)] : [f];
    const alone = fn.type === 'ClassMethod' || fn.type === 'ObjectMethod' || f.parent.get(fn)?.type === 'ObjectProperty';
    const maker = fn.kind === 'constructor' ? this.classAt(fn, f)?.node : null;
    let found = 0;
    let maybe = null;
    if (maker) {
      const { heirs, lost } = this.heirs({ node: maker, f });
      for (const w of lost) this.start('unknown', w.node, w.f, path, 'a class is made from it in a way that was not followed');
      for (const h of heirs) {
        const up = h.f.supers.filter((x) => this.classAt(x, h.f)?.node === h.node);
        if (!up.length || b.path[0] === '...' || up.some((x) => x.arguments.some((a) => a.type === 'SpreadElement'))) { this.start('unknown', h.node, h.f, path, 'a class made from it passes on what it is given'); continue; }
        found += up.length;
        for (const x of up) { const a = x.arguments[b.index]; if (a) this.at(a, h.f, null, path, depth); else if (!b.other) this.start('fixed', x, h.f); }
      }
    }
    for (const g of reach) {
      const names = new Set([name]);
      for (const [local, x] of g.top.names) if (x.kind === 'import' && (x.want === name || x.want === 'default') && this.def({ type: 'Identifier', name: local, top: true }, g)?.node === fn) names.add(local);
      for (const local of names) {
        for (const c of g.calls.get(local) ?? []) {
          const d = this.def(c.callee, g);
          if (d?.node ? d.node !== fn && d.node !== maker : !alone || maker || !this.only(name)) { if (!d && alone && !maker) maybe ??= [c, g]; continue; }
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
    if (found && maybe) this.start('unknown', maybe[0], maybe[1], path, `${name}() is called here too, on something that was not followed`);
    // The whole of what a component is given has no field that says what it is.
    if (!found || found > CALLERS) this.start('unknown', n, f, path.length > b.path.length ? path : [], found ? `${name} is used in more places than this reader follows` : alone ? `what calls ${name} was not followed` : `nothing that was read calls ${name}`);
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
    if (on && name === 'reduce') { if (b.index === 1) return this.at(on, f, null, ['*', ...path], depth); if (b.index > 1) return this.at(on, f, null, path, depth); this.at(call.arguments[1] ?? on, f, null, call.arguments[1] ? path : ['*', ...path], depth); return this.returns(b.fn, f, null, path, depth, []); }
    if (on && name === 'then') return this.at(on, f, null, path, depth);
    if (name === 'from' && b.index === 0) return this.many([call.arguments[0]], f, null, ['*', ...path], depth);
    const word = bare(call.arguments[0]);
    if (/^(?:on|addEventListener|once|subscribe)$/.test(name)) {
      if (/^(?:message|chat|data|msg|receive)/i.test(word?.value ?? '') || /^(?:socket|io|ws|channel|room|wss|conn|connection)$/i.test(nameOf(on) ?? '')) return this.start('person', n, f, path, 'what the other side of a socket sends');
      if (path.includes('target') || path.includes('currentTarget')) return this.start('own', n, f, path);
      return this.start('unknown', n, f, path, 'it comes with an event');
    }
    if (i > 0 && /^(?:get|post|put|patch|delete|all|use|route|register)$/.test(name) && b.index <= 1 && REQUEST_FIELD.test(path[0] ?? '')) return this.start('request', n, f, path, 'the request');
    // c.env.BASE_URL of Hono: what the one who runs the server set for it. c.env.incoming is the request, and what
    // c.env.LINKS.get() gives was put in a store by somebody.
    if (/^(?:get|post|put|patch|delete|all|use|onError|notFound)$/.test(name) && b.index <= 1 && path[0] === 'env' && /^[A-Z][A-Z0-9_]*$/.test(path[1] ?? '')) return path.length === 2 ? this.start('own', n, f, path, 'a setting of the server') : this.start('stored', n, f, path, `what ${path[1]} of the server gives`);
    return this.start('unknown', n, f, path, `it is handed over by ${name ? `${name}()` : 'a call'}`);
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
    return from?.type === 'RegExpLiteral' || from?.type === 'NewExpression' && /^(?:RegExp|Set|Map|WeakSet|WeakMap|URLSearchParams|Headers|FormData)$/.test(nameOf(bare(from.callee)) ?? '') || isMember(on) && keyName(on.property, on.computed) === 'searchParams';
  }

  // Whether a function gives back nothing open, whatever it is handed. Asked from
  // its own start, so that one called deep inside other code is known for what it is.
  // What is clean in a page is not so in a query, so each sink has its own answer.
  seals(d) {
    this.sealing ??= new WeakMap();
    if (!this.sealing.has(this.sink)) this.sealing.set(this.sink, new Map());
    const known = this.sealing.get(this.sink);
    if (!known.has(d.node)) {
      known.set(d.node, false);
      const any = d.node.params.map((p) => ({ node: { type: 'Anything', start: p.start, end: p.end, loc: p.loc }, f: d.f, ctx: null }));
      const got = any.length ? this.aside(() => this.returns(d.node, d.f, null, [], 0, any)) : [];
      known.set(d.node, got.length > 0 && got.every(([, s]) => s.k === 'fixed' || s.k === 'own'));
    }
    return known.get(d.node);
  }

  call(n, f, ctx, path, depth) {
    const callee = bare(n.callee);
    const name = nameOf(callee) ?? '';
    const args = n.arguments;
    const on = isMember(callee) ? bare(callee.object) : null;
    const d = this.def(callee, f) ?? this.handedIn(callee, f, ctx);
    // true where the library that does it is known; 'by name' where only a name says so.
    const cleans = this.sink.clean?.(n, name, d, f, this, ctx);
    if (cleans === true) return this.start('fixed', n, f);
    if (isFn(callee)) return this.returns(callee, f, ctx, path, depth, args.map((node) => ({ node, f, ctx })));
    if (name === 'filter' && on && args[0] && !(bare(args[0]).type === 'Identifier' && this.builtin(bare(args[0]), f, /^(?:Boolean|String)$/))) {
      const g = this.def(args[0], f);
      const test = isFn(g?.node) && g.node.body.type !== 'BlockStatement' ? g.node.body : null;
      const p = test && g.node.params[0]?.type === 'Identifier' ? g.node.params[0].name : null;
      // list.filter((t) => /^[a-z]{2}$/.test(t)): what is left of the list is held to the pattern.
      const held = p && !/^\d+$/.test(path[0] ?? '') && this.holds(test, true, [p, ...path.slice(1)].join('.'), g.f);
      this.doubt = null;
      if (held) return this.start('fixed', n, f);
      this.meet(test ?? args[0], test ? g.f : f);
    }
    if (d?.node && isFn(d.node)) {
      if (d.node.generator) return this.start('unknown', n, f, path, `${name} is a generator`);
      const given = args.map((node) => ({ node, f, ctx }));
      if (cleans && this.seals(d)) return this.start('fixed', n, f);
      // Named for making a value safe, with a decision in it: whether it does is not a thing to guess.
      if (cleans || !this.sink.readsHelpers && /safe|valid|allow|trusted/i.test(name) && /\bif\b|\?|\btry\b/.test(d.f.text.slice(d.node.start, d.node.end))) {
        const got = this.aside(() => this.returns(d.node, d.f, d.f === f ? ctx : null, path, depth, given));
        const open = (s) => s.k === 'request' || s.k === 'person' || cleans && /^(?:stored|reply|unknown)$/.test(s.k);
        if (got.some(([, s]) => open(s))) this.start('unknown', n, f, [], checkedBy(name), true);
        this.keep(got.filter(([, s]) => !open(s)));
        return undefined;
      }
      return this.returns(d.node, d.f, d.f === f ? ctx : null, path, depth, given);
    }
    if (cleans) return this.start('unknown', n, f, [], checkedBy(name), true);
    // It leaves a quote and a bracket as they are, which SQL and a shell read.
    if (!d && !on && (name === 'encodeURIComponent' || name === 'encodeURI' && !this.sink.scheme)) return this.sink.direct ? this.many(args, f, ctx, [], depth) : this.start('fixed', n, f);
    if (/^(?:parse|safeParse|parseAsync|safeParseAsync|validate|validateSync)$/.test(name) && on && !(on.type === 'Identifier' && on.name === 'JSON')) {
      const inner = name.startsWith('safe') && path[0] === 'data' ? path.slice(1) : path;
      if (this.schemaSays(on, f, inner) || inner[0] === '#' && this.schemaNames(on, f)) return this.start('fixed', n, f);
      this.meet(n, f);
      this.many([args[0]], f, ctx, inner, depth);
      // Only a schema is known to hand back what it was given.
      return args[0] && this.isSchema(on, f) ? undefined : this.start('unknown', n, f, inner, `it is what ${name}() gives, and what gives it was not followed`);
    }
    if (name === 'keys') return this.at(on && !this.builtin(on, f, /^(?:Object|Reflect|Array)$/) ? on : args[0], f, ctx, ['#'], depth);
    if (on && !d?.ext && /^(?:test|has)$/.test(name) && !this.tells(on, f)) return this.start('unknown', n, f, path, `what ${name}() gives back there was not followed`);
    if (!d?.ext && (on ? COUNTS.test(name) || this.builtin(on, f, /^Math$/) || NUMERIC.test(name) && this.builtin(on, f, /^(?:Math|Number|Date|BigInt|performance)$/) : !d && NUMBER.test(name))) return this.start('fixed', n, f);
    if (name === 'valueOf' && on) return this.at(on, f, ctx, path, depth);
    if ((this.sink.scheme || this.sink.home) && (named(PATHS, d?.ext, name) || !on && nameOf(bare(this.lookup(this.scopeOf(f, n), name)?.init)?.callee) === 'useLocalePath')) return args[0] ? this.at(args[0], f, ctx, [], depth) : this.start('fixed', n, f);
    if (named(SETTINGS, d?.ext, d?.ext === 'vitepress' ? d.want : name) || !d && !on && name === 'useRuntimeConfig') return this.start('own', n, f, path, OWN_SETTING);
    if (d?.ext === 'vitepress' && name === 'withBase' || !d && /^\$(?:derived|state)$/.test(name) && /\.svelte(?:\.[jt]s)?$/.test(f.file)) return args[0] ? this.at(args[0], f, ctx, path, depth) : this.start('fixed', n, f);
    if (!d && on?.name === '$derived' && name === 'by' && isFn(bare(args[0]))) return this.returns(bare(args[0]), f, ctx, path, depth, []);
    if (/^(?:format|formatRange|of|select)$/.test(name) && on && this.formats(on, f)) return this.start('fixed', n, f);
    // The address of a picture that a canvas drew.
    if (!d && on && name === 'toDataURL' && !this.declares(name)) return this.start('fixed', n, f);
    if (name === 'getItem' && /(?:^|\.)(?:local|session)Storage$/.test(f.text.slice(Math.max(on?.start ?? 0, (on?.end ?? 0) - 16), on?.end ?? 0))) return this.start('unknown', n, f, path, KEPT);
    if (MADE.test(name) && (MAKERS.test(d?.ext ?? '') || on && (this.builtin(on, f, /^(?:crypto|URL)$/) || isMember(on) && /^(?:crypto|URL)$/.test(nameOf(on) ?? '') && this.builtin(bare(on.object), f, /^(?:window|globalThis|self)$/) || name === 'digest' && this.hashes(on, f)))) return this.start('fixed', n, f);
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
      // new URL('/x', base) leads to the host of base.
      if (args[1] && (this.sink.home || this.sink.direct) && !/^[a-z][a-z\d+.-]*:/i.test(bare(args[0]).value ?? '')) this.at(args[1], f, ctx, [], depth);
      return this.many([args[0]], f, ctx, /^(?:href|toString)/.test(path[0] ?? '') ? path.slice(1) : path, depth);
    }
    if (n.type === 'NewExpression' && name === 'Date') return this.start('fixed', n, f);
    if (/^(?:replace|replaceAll)$/.test(name) && on) {
      const re = bare(args[0]);
      const by = bare(args[1]);
      if (this.sink.strips?.(re, by, f, this)) return this.start('fixed', n, f);
      const weak = this.sink.weak?.(re, by);
      if (weak) return this.start('person', n, f, path, weak);
      this.given(args[1], f, ctx, [], depth, [{ node: on, f, ctx }], on, true);
      return this.at(on, f, ctx, path, depth);
    }
    if (/^(?:map|flatMap)$/.test(name) && on) {
      const g = this.def(args[0], f);
      const rest = path[0] === '*' || /^\d+$/.test(path[0] ?? '') ? path.slice(1) : path;
      if (g?.node && isFn(g.node)) return this.returns(g.node, g.f, ctx, rest, depth, [{ node: { type: 'MemberExpression', object: on, property: { type: 'Identifier', name: '*' }, computed: true, start: on.start, end: on.end, loc: on.loc }, f, ctx }, { node: { type: 'NumericLiteral', value: 0 }, f, ctx }]);
      if (!(args[0]?.type === 'Identifier' && this.builtin(args[0], f, /^(?:String|Number|Boolean|BigInt|parseInt|parseFloat|encodeURIComponent|Object|Array)$/)) && !this.sink.clean?.({ ...n, callee: args[0] ?? n.callee, arguments: [on] }, nameOf(args[0]) ?? '', g, f, this)) this.start('unknown', n, f, path, `each part goes through ${nameOf(args[0]) ?? 'a function'}, which was not followed`);
      return this.at(on, f, ctx, path, depth);
    }
    if (name === 'reduce' && on) { const g = this.def(args[0], f)?.node; if (isFn(g)) this.returns(g, f, ctx, path, depth, [{ node: args[1] ?? on, f, ctx }, { node: { type: 'MemberExpression', object: on, property: { type: 'Identifier', name: '*' }, computed: true, start: on.start, end: on.end, loc: on.loc }, f, ctx }]); return undefined; }
    if (name === 'then' && on && args[0]) { if (args[1]) this.given(args[1], f, ctx, path, depth, [{ node: { type: 'ThisExpression' }, f, ctx }]); return this.given(args[0], f, ctx, path, depth, [{ node: on, f, ctx }], on); }
    if (/^(?:catch|finally)$/.test(name) && on) { if (name === 'catch' && args[0]) this.given(args[0], f, ctx, path, depth, [{ node: { type: 'ThisExpression' }, f, ctx }]); return this.at(on, f, ctx, path, depth); }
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
    if (FETCH.test(name) || on && /^(?:axios|ky|got|api|http|client|trpc|\$http)$/i.test(rootName(on) ?? '') && !STORE.test(name) || d?.ext && /^(?:axios|ky|got|ofetch|swr|@tanstack\/)/.test(d.ext)) return this.start('reply', n, f, path, `what ${name}() ${FETCH.test(name) || d?.ext ? 'answers' : 'gives'}`);
    if (STORE.test(name) && !(name === 'query' && /^(?:req|request)$/.test(nameOf(on) ?? ''))) return this.start('stored', n, f, path, `what ${name}() reads`);
    if (/^(?:json|text|formData|get|getAll|query|param|header|valid|body|queries|parseBody|arrayBuffer|blob)$/.test(name) && on) return this.at(on, f, ctx, [`${name}()`, ...(/^(?:get|getAll|query|param|header)$/.test(name) && bare(args[0])?.type === 'StringLiteral' ? [bare(args[0]).value] : []), ...path], depth);
    if (name === 'entries' && (on || args[0])) {
      const of = on && !this.builtin(on, f, /^Object$/) ? on : args[0];
      const [p, which, ...rest] = path;
      if (which !== '1') this.at(of, f, ctx, ['#'], depth);
      return which === '0' ? undefined : this.at(of, f, ctx, which === '1' ? [p, ...rest] : path.slice(0, 1), depth);
    }
    if (name === 'fromEntries') { const [p, ...rest] = path; if (p === undefined || p === '#') this.at(args[0], f, ctx, ['*', '0'], depth); return p === '#' ? undefined : this.at(args[0], f, ctx, p === undefined ? [] : ['*', '1', ...rest], depth); }
    if (name === 'allSettled') return this.at(args[0], f, ctx, path[1] === 'value' || path[1] === 'reason' ? [path[0], ...path.slice(2)] : path, depth);
    if (n.type === 'NewExpression' && !on && /^(?:Map|Set|Array|Object|WeakMap|WeakSet|URLSearchParams|Headers|FormData)$/.test(name)) {
      if (!args.length) return this.start('fixed', n, f);
      if (name === 'Map' && path[0] === '#') return this.at(args[0], f, ctx, ['*', '0'], depth);
      // The word map.get() was asked for stands before the field, where it is written out.
      if (name === 'Map' && path[0] === 'get()') { this.at(args[0], f, ctx, ['*', '1', ...path.slice(1)], depth); return path.length > 1 ? this.at(args[0], f, ctx, ['*', '1', ...path.slice(2)], depth) : undefined; }
    }
    if (SAME.test(name) || on && /^(?:Array|Object|Promise|String|JSON)$/.test(on.name ?? '')) {
      if (name === 'exec' && on) return this.tells(on, f) ? this.many([args[0]], f, ctx, [], depth) : this.start('unknown', n, f, path, 'what exec() gives back there was not followed');
      if (!on && d?.ext && !RENDERS.test(d.ext)) this.start('unknown', n, f, path, `it is what ${name}() gives, from the package ${d.ext}`);
      if (name === 'from') for (const a of args.slice(1)) this.given(a, f, ctx, path.slice(1), depth, [{ node: args[0], f, ctx }]);
      // { length: 2 } only says how many: what each one is comes from the function beside it.
      if (name === 'from' && args[1] && isFn(bare(args[1])) && bare(args[0])?.type === 'ObjectExpression') return;
      const pure = on && !/^(?:Array|Object|Promise|String|JSON|React)$/.test(on.name ?? '');
      const rest = pure && /^(?:split|match|matchAll|exec|entries)$/.test(name) ? [] : /^(?:find|findLast|at|pop|shift)$/.test(name) ? ['*', ...path] : path;
      if (pure) this.at(on, f, ctx, rest, depth);
      return this.many(pure && PART.test(name) ? [] : args.filter((a) => !isFn(bare(a))), f, ctx, rest, depth);
    }
    if (/^(?:getElementById|querySelector|closest|createElement)$/.test(name) && /^(?:client|offset|scroll)(?:Width|Height|Top|Left)$/.test(path[0] ?? '')) return this.start('fixed', n, f);
    if (on && /^(?:getElementById|getElementsBy\w+|querySelector(?:All)?|closest|getAttribute)$/.test(name) && !this.declares(name)) return this.start('unknown', n, f, path, path[0] === 'value' ? 'it is what stands in a field of the page' : PAGE_OWN);
    return this.start('unknown', n, f, path, `it is what ${name || 'a call'}() gives${d?.ext ? `, from the package ${d.ext}` : ''}`);
  }

  // A function that its caller hands in: page(rows, escape).
  handedIn(callee, f, ctx) {
    const b = callee.type === 'Identifier' ? this.lookup(this.scopeOf(f, callee), callee.name) : null;
    if (b?.kind !== 'param' || b.path.length || b.writes.length) return null;
    for (let c = ctx; c; c = c.up) if (c.fn === b.fn) return c.args[b.index] ? this.def(c.args[b.index].node, c.args[b.index].f) : null;
    return null;
  }

  // new Intl.NumberFormat() and the like, whose words are figures, dates and the names of places. Not
  // ListFormat, which joins what it is given.
  formats(on, f) { const m = bare(this.def(on, f)?.node ?? on); const c = (m?.type === 'NewExpression' || isCall(m)) && bare(m.callee); return isMember(c) && /^(?:Number|DateTime|RelativeTime)Format$|^(?:PluralRules|DisplayNames)$/.test(keyName(c.property, c.computed) ?? '') && this.builtin(bare(c.object), f, /^Intl$/); }

  // Whether the project writes a function or a method of that name itself.
  declares(name) {
    this.own_ ??= new Map();
    if (!this.own_.has(name)) { const said = new RegExp(`\\bfunction\\s+${name}\\b|(?<![\\w$.])${name}\\s*(?:\\([^()]*\\)\\s*(?::[^{};=]{1,200})?\\{|[:=]\\s*(?:async\\s*)?(?:function|\\())`); this.own_.set(name, this.files.some((x) => said.test(this.text(x) ?? ''))); }
    return this.own_.get(name);
  }

  isSchema(on, f) {
    const node = this.def(on, f)?.node ?? on;
    const at = this.def(on, f)?.f ?? f;
    return SCHEMAS.test(this.def({ type: 'Identifier', name: rootName(node), top: true }, at)?.ext ?? '');
  }

  // What a function handed to a call gives back, where that is a part of the value.
  given(node, f, ctx, path, depth, args, on = null, words = false) {
    const g = isFn(bare(node)) ? { node: bare(node), f } : this.def(node, f);
    if (g?.node && isFn(g.node)) return this.returns(g.node, g.f, g.f === f ? ctx : null, path, depth, args);
    if (bare(node)?.type === 'Identifier' && this.builtin(bare(node), f, /^(?:String|Number|Boolean|parseInt|parseFloat)$/)) return on ? this.at(on, f, ctx, path, depth) : this.start('fixed', node, f);
    if (words && !g?.ext) return this.at(node, f, ctx, path, depth);
    return this.start('unknown', node, f, path, `it is what ${nameOf(node) ?? 'a function'}() gives${g?.ext ? `, from the package ${g.ext}` : ', which was not followed'}`);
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

  // Whether an object schema of zod leaves only the names that are written in it: it drops every other one unless it is told to keep them.
  schemaNames(node, f, depth = 0) {
    const n = bare(node);
    if (!n || depth > 8) return false;
    if (isCall(n) && isMember(bare(n.callee))) {
      const name = nameOf(n.callee);
      const on = bare(n.callee).object;
      if (/^(?:object|strictObject)$/.test(name) && bare(on).type === 'Identifier') return this.def(on, f)?.ext === 'zod' && bare(n.arguments[0])?.type === 'ObjectExpression' && bare(n.arguments[0]).properties.every((p) => p.key && !p.computed);
      if (/^(?:partial|required|pick|omit|strict|strip|superRefine|refine|optional|nullable|describe|readonly)$/.test(name)) return this.schemaNames(on, f, depth + 1);
      if (name === 'merge') return this.schemaNames(on, f, depth + 1) && this.schemaNames(n.arguments[0], f, depth + 1);
      if (/^(?:extend|safeExtend)$/.test(name)) return this.schemaNames(on, f, depth + 1) && bare(n.arguments[0])?.type === 'ObjectExpression' && bare(n.arguments[0]).properties.every((p) => p.key && !p.computed);
      return false;
    }
    const d = n.type === 'Identifier' ? this.def(n, f) : null;
    return !!d?.node && d.node !== n && this.schemaNames(d.node, d.f, depth + 1);
  }

  // Whether the value that is asked about is also held to begin with a slash.
  rooted(f) {
    if (!this.about || this.about.f !== f) return false;
    const { sink, doubt, about } = this;
    this.sink = { begins: (arg) => /^\//.test(arg?.value ?? '') };
    try { return this.guarded(about.n, f); } finally { this.sink = sink; this.doubt = doubt; this.about = about; }
  }

  // Whether a check that stands before this place, or around it, leaves the
  // value only what is safe there.
  guarded(n, f) {
    this.doubt = null;
    this.about = { n, f };
    if (n.start === undefined || n.start < 0) return false;
    const text = f.text.slice(n.start, n.end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, '');
    const unsettled = [];
    const no = () => { for (const t of unsettled) this.meet(t, f); return false; };
    for (let at = n, up = f.parent.get(n); up; at = up, up = f.parent.get(up)) {
      const around = /^(?:If|Conditional)/.test(up.type) && up.test !== at ? up.test : up.type === 'LogicalExpression' && up.right === at && up.operator !== '??' ? up.left : null;
      if (around && this.asksOf(around, text, f)) unsettled.push(around);
      if (up.type === 'IfStatement' && up.test !== at && this.holds(up.test, up.consequent === at, text, f)) return true;
      if (up.type === 'ConditionalExpression' && up.test !== at && this.holds(up.test, up.consequent === at, text, f)) return true;
      if (up.type === 'LogicalExpression' && up.right === at && up.operator !== '??' && this.holds(up.left, up.operator === '&&', text, f)) return true;
      if (Array.isArray(up.body)) for (const s of up.body) {
        if (s === at || s.start >= at.start) break;
        if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent) && this.holds(s.test, false, text, f)) return true;
        if (s.type === 'IfStatement' && leaves(s.consequent) && this.asksOf(s.test, text, f)) unsettled.push(s.test);
        const by = this.givenTo(s, text, f);
        if (by) unsettled.push(by);
        const e = s.type === 'ExpressionStatement' ? bare(s.expression) : null;
        if (isCall(e) && e.arguments.some((a) => f.text.slice(a.start, a.end).replace(/\s/g, '') === text)) {
          if (this.asserts(e, f)) return true;
          const name = nameOf(e.callee) ?? '';
          const d = this.def(e.callee, f);
          // One that can be read and never throws stops nothing, whatever it is called.
          const stops = !isFn(d?.node) || /\bthrow\b|\b(?:assert|validate|ensure|check|verify|require)\w*\(/i.test(bodyText(d));
          if (stops && /^(?:assert|validate|ensure|check|verify|require)/i.test(name)) (this.doubt ??= []).push({ name, call: e, f, at: e.arguments.flatMap((a, i) => (f.text.slice(a.start, a.end).replace(/\s/g, '') === text ? [i] : [])) });
        }
      }
      if (isFn(up)) {
        const first = /^[\w$]+/.exec(text)?.[0];
        const b = first && !up.params.some((p) => p.name === first) && !f.scope.get(up)?.names.has(first) && this.lookup(f.scope.get(up), first);
        if (!b || b.writes.length) break;
      }
    }
    return no();
  }

  // checkAuthorize(q) before q.redirect_uri is used: a call by whose name the value, or what holds it, was looked at.
  givenTo(s, text, f) {
    const words = text.split('.');
    const held = new Set(words.map((w, i) => words.slice(0, i + 1).join('.')));
    let by = null;
    const look = (n) => {
      if (by || isFn(n)) return;
      if (isCall(n) && /check|valid|verif|assert|ensure|allow|permit|guard/i.test(nameOf(n.callee) ?? '') && n.arguments.some((a) => held.has(f.text.slice(a.start, a.end).replace(/\s|[?!](?=\.|$)/g, '')))) { by = n; return; }
      for (const c of children(n)) look(c);
    };
    look(s);
    return by;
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
    const settings = given && t.arguments.every((a) => !is(a) || (isMember(bare(a)) ? keyName(bare(a).property, bare(a).computed) : bare(a).name) === 'env');
    if ((given || inside) && !settings && (truth || /invalid|unsafe|illegal|bad|not[A-Z]/.test(name)) && !/^(?:includes|has|hasOwn|hasOwnProperty|call|test|match|startsWith|endsWith|indexOf|push|get|set|add|Number|String|Boolean|parseInt)$/.test(name) && !/string|empty|null|nil|blank|defined|array|object|truthy|present/i.test(name)) (this.doubt ??= []).push({ name, call: t, f, at: t.arguments.flatMap((a, i) => (is(a) ? [i] : [])) });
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
    const all = this.all(node, f, null, ['*'], 1);
    return !!all?.length && all.every((s) => s.k === 'fixed' || s.k === 'own');
  }

  // Whether a file is run by hand or by a build, never by a server.
  // A path and a first line are signs of it, not proof.
  isTool(file) { return TOOL.test(file) || /(?:^|\/)[\w.-]+\.config\.[cm]?[jt]s$/.test(file) || /^#!/.test(this.text(file) ?? ''); }
}

// How often what stands in a body before its last return hands something back from a function of its own.
function inner(body, last) { let n = 0; const look = (x, within) => { if (x === last) return; if (x.type === 'ReturnStatement' && within) n++; for (const c of children(x)) look(c, within || isFn(x)); }; look(body, false); return n; }
const frame = (level) => ({ level, open: true, said: false, head: null });
const bodyText = (d) => { const all = d.f.text.slice(d.node.start, d.node.end); return all.slice(all.indexOf(')')); };
export const APART = 'what is asked there is not about it, and whether something else on the way looks at it was not followed';
const checkedBy = (name) => `it goes by ${name}(), and what that lets through was not worked out`;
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
