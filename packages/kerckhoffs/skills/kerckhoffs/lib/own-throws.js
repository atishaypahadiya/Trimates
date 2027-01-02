// Whether an error that an answer holds can only say what the project itself wrote, or what was wrong with the request.
// Everything that runs on the way is followed to its end: one call that leads out of what was read, and it is not said.
import { dirname, join, normalize } from 'node:path';
import { answers, readsRequest } from './error-from.js';
import { bare, children } from './flow.js';
import { read } from './lets-through.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const keyOf = (n) => (n.computed ? null : n.property.name ?? null);
const nameOf = (n) => { const c = bare(n.callee); return c.type === 'Identifier' ? c.name : isMember(c) ? keyOf(c) : null; };
const lineOf = (n) => n.loc.start.line;
const every = (n, f, up = []) => { f(n, up); for (const c of children(n)) every(c, f, [...up, n]); };
const TEST = /(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\.\w+$/;

// Names that no database and no client has for what it does, so they are safe on whatever they are called on.
const PLAIN = new Set('trim trimStart trimEnd toLowerCase toUpperCase split slice includes startsWith endsWith padStart padEnd replace replaceAll test toISOString getTime toFixed toString map filter some every forEach flatMap flat reduce join sort indexOf charAt charCodeAt localeCompare'.split(' '));
// Names that a cache or a table has too: only on what is seen to be a Map, a Set or a list.
const KEPT = new Set(['get', 'set', 'has', 'delete', 'add', 'values', 'entries', 'keys', 'find', 'findIndex', 'clear', 'at', 'pop', 'shift', 'splice', 'push', 'concat', 'unshift']);
const BUILT_IN = new Set(['Array', 'Object', 'Date', 'Math', 'Number', 'String', 'Boolean', 'console']);
const MAKES = new Set(['Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Array']);
const ERRORS = /^(?:Error|TypeError|RangeError)$/;
const ERRORISH = /^(?:e|ex|exc|err|error|cause|reason|exception)$|(?:Err|Error|Exception)$/;

export const importOf = (program, name) => { for (const s of program.body) if (s.type === 'ImportDeclaration') for (const q of s.specifiers) if (q.local.name === name) return { from: s.source.value, what: q.type === 'ImportSpecifier' ? q.imported.name ?? q.imported.value : q.type === 'ImportNamespaceSpecifier' ? '*' : 'default' }; return null; };
const typeOf = (n) => n?.typeAnnotation?.typeAnnotation?.typeName?.name ?? n?.typeAnnotation?.typeName?.name ?? null;
const madeBy = (n) => { const q = n && bare(n); return q?.type === 'NewExpression' && bare(q.callee).type === 'Identifier' ? bare(q.callee).name : q?.type === 'ArrayExpression' ? 'Array' : null; };

// options.store ?? new Store(), where the option is typed as a Store.
function orMade(program, init) {
  const q = init && bare(init);
  const made = q?.type === 'LogicalExpression' && /^(?:\?\?|\|\|)$/.test(q.operator) ? madeBy(q.right) : null;
  const key = made && isMember(bare(q.left)) ? keyOf(bare(q.left)) : null;
  const types = [];
  // Types are no part of what children() gives.
  const look = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(look); return; } if (n.type === 'TSPropertySignature' && n.key?.name === key) types.push(typeOf(n)); for (const k of ['body', 'declaration', 'typeAnnotation', 'members', 'types', 'params', 'declarations', 'init', 'left']) look(n[k]); };
  if (key) look(program.body);
  return types.length && types.every((t) => t === made) ? made : null;
}

export class OwnThrows {
  constructor(root, files) { this.root = root; this.files = files; this.named = null; }
  // Every function and class of the project by its name, with the class a method is in.
  index() {
    if (this.named) return this.named;
    this.named = { fns: new Map(), classes: new Map(), below: new Set(), made: new Map() };
    const put = (map, k, v) => map.set(k, [...map.get(k) ?? [], v]);
    for (const file of this.files) {
      const program = read(this.root, file)?.program;
      if (!program) continue;
      every(program, (n, up) => {
        if (/^Class(?:Declaration|Expression)$/.test(n.type)) { const id = n.id?.name ?? (up.at(-1)?.type === 'VariableDeclarator' ? up.at(-1).id.name : null); if (id) put(this.named.classes, id, { file, node: n }); if (n.superClass) this.named.below.add(bare(n.superClass).name ?? bare(n.superClass).property?.name); }
        // Made under another name, a class is not found at every place that makes it.
        if (/^(?:Import|Export)Specifier$/.test(n.type) && (n.imported ?? n.local).name !== (n.exported ?? n.local).name) this.named.below.add((n.imported ?? n.local).name);
        if (n.type === 'NewExpression') put(this.named.made, bare(n.callee).name ?? '', { file, args: n.arguments, up: up.at(-1) });
        const key = n.key ?? n.id;
        const fn = isFn(n) ? n : isFn(n.init ?? n.value) ? n.init ?? n.value : null;
        if (fn && key?.name && !(isFn(n) && up.at(-1)?.type === 'VariableDeclarator')) put(this.named.fns, key.name, { file, fn, cls: up.findLast((q) => /^Class(?:Declaration|Expression)$/.test(q.type)) ?? null, inFn: up.some(isFn), inObject: up.at(-1)?.type === 'ObjectExpression' });
      });
    }
    return this.named;
  }
  oneClass(name) { const all = this.index().classes.get(name) ?? []; return all.length === 1 ? all[0] : null; }
  // The file an import leads to, where it is one of the project's.
  fileOf(file, from) {
    if (!/^\.{1,2}\//.test(from)) return null;
    const at = normalize(join(dirname(file), from)).replace(/\.[cm]?[jt]sx?$/, '');
    return this.files.find((f) => [at, `${at}/index`].includes(f.replace(/\.[cm]?[jt]sx?$/, ''))) ?? null;
  }
  // What a name or a field of `this` holds, by the class it is made with or typed as.
  classOf(file, n, up) {
    const program = read(this.root, file)?.program;
    const found = [];
    if (n.type === 'Identifier') {
      every(program, (q) => {
        if (q.type === 'VariableDeclarator' && q.id.name === n.name) found.push(madeBy(q.init) ?? typeOf(q.id) ?? orMade(program, q.init));
        if (isFn(q)) for (const p of q.params) { const id = p.type === 'AssignmentPattern' ? p.left : p; if (id.name === n.name) found.push(typeOf(id)); }
      });
      const i = importOf(program, n.name);
      if (i) { const at = this.fileOf(file, i.from); if (!at || i.what === '*' || i.what === 'default') return null; every(read(this.root, at)?.program ?? { type: 'Program' }, (q) => { if (q.type === 'VariableDeclarator' && q.id.name === i.what) found.push(madeBy(q.init)); }); }
    } else if (isMember(n) && bare(n.object).type === 'ThisExpression') {
      const cls = up.findLast((q) => /^Class(?:Declaration|Expression)$/.test(q.type));
      for (const m of cls?.body.body ?? []) {
        if (/^Class(?:Private)?Property$/.test(m.type) && (m.key.name ?? m.key.id?.name) === keyOf(n)) found.push(madeBy(m.value) ?? typeOf(m));
        if (m.kind === 'constructor') for (const p of m.params) if (p.type === 'TSParameterProperty' && (p.parameter.left ?? p.parameter).name === keyOf(n)) found.push(typeOf(p.parameter.left ?? p.parameter));
        every(m, (q) => { if (q.type === 'AssignmentExpression' && isMember(q.left) && bare(q.left.object).type === 'ThisExpression' && keyOf(q.left) === keyOf(n)) found.push(madeBy(q.right)); });
      }
    }
    return found.length && found.every((c) => c && c === found[0]) ? found[0] : null;
  }
  // The one function of the project that a call runs, where that is seen and not only its name alike.
  called(file, call, up) {
    const callee = bare(call.callee);
    const name = nameOf(call);
    const all = this.index().fns.get(name) ?? [];
    if (callee.type === 'Identifier') {
      const i = importOf(read(this.root, file).program, name);
      const at = i ? this.fileOf(file, i.from) : file;
      const here = (this.index().fns.get(i ? i.what : name) ?? []).filter((q) => q.file === at && !q.cls && !q.inObject);
      // A parameter of the same name would be another function.
      if (up.some((q) => isFn(q) && q.params.some((p) => (p.left ?? p).name === name))) return null;
      return here.length === 1 ? here[0] : null;
    }
    if (!isMember(callee) || !name) return null;
    const on = bare(callee.object);
    const cls = on.type === 'ThisExpression' ? up.findLast((q) => /^Class(?:Declaration|Expression)$/.test(q.type)) : this.oneClass(this.classOf(file, on, up))?.node;
    if (!cls || cls.id && this.index().below.has(cls.id.name)) return null;
    const here = all.filter((q) => q.cls === cls);
    return here.length === 1 ? { ...here[0], up: null } : null;
  }
  // constructor(private now = () => new Date()), where nobody in the project hands it another.
  handedIn(call, up) {
    const callee = bare(call.callee);
    const cls = isMember(callee) && bare(callee.object).type === 'ThisExpression' ? up.findLast((q) => /^Class(?:Declaration|Expression)$/.test(q.type)) : null;
    const params = cls?.body.body.find((m) => m.kind === 'constructor')?.params ?? [];
    const i = params.findIndex((p) => p.type === 'TSParameterProperty' && p.parameter.type === 'AssignmentPattern' && p.parameter.left.name === keyOf(callee));
    const fn = i >= 0 ? bare(params[i].parameter.right) : null;
    const made = (this.index().made.get(cls?.id?.name) ?? []).filter((m) => !TEST.test(m.file));
    return isFn(fn) && made.length && made.every((m) => m.args.length <= i && !m.args.some((a) => a.type === 'SpreadElement')) ? fn : null;
  }
  // A class of the project's whose texts are all written out: in its constructor, or at every place that makes one.
  fixedTexts(name) {
    const it = this.oneClass(name);
    if (!it || bare(it.node.superClass ?? { type: '' }).name !== 'Error' || this.index().below.has(name)) return null;
    const written = (n) => { const q = n && bare(n); return !q ? null : q.type === 'StringLiteral' ? 1 : q.type === 'TemplateLiteral' ? (q.expressions.length ? null : 1) : q.type === 'ConditionalExpression' ? ((a, b) => (a && b ? a + b : null))(written(q.consequent), written(q.alternate)) : null; };
    let told = false;
    for (const m of it.node.body.body) every(m, (n) => { if (n.type === 'Identifier' && /^(?:message|toString|toJSON)$/.test(n.name) || n.type === 'StringLiteral' && n.value === 'message' || n.type === 'SpreadElement' || isCall(n) && /^(?:assign|defineProperty|defineProperties)$/.test(nameOf(n) ?? '')) told = true; });
    if (told) return null;
    const made = it.node.body.body.find((m) => m.kind === 'constructor');
    if (!made) {
      const all = this.index().made.get(name) ?? [];
      return all.length && all.every((m) => written(m.args[0])) ? { ...it, where: 'made' } : null;
    }
    const supers = [];
    every(made, (n) => { if (isCall(n) && n.callee.type === 'Super') supers.push(n); });
    const texts = supers.length === 1 ? written(supers[0].arguments[0]) : null;
    return texts ? { ...it, where: 'own', texts } : null;
  }
  // Walks a block or a function; null where something in it leads out of what was read.
  walk(file, node, up, said, left = 5) {
    const program = read(this.root, file).program;
    const hono = program.body.some((s) => s.type === 'ImportDeclaration' && /^hono(?:\/|$)/.test(s.source.value));
    const asked = new Set();
    const go = (n, path) => {
      const here = [...path, n];
      if (/^(?:TaggedTemplateExpression|YieldExpression|Import|ImportExpression|AwaitUsing)$/.test(n.type) || n.type === 'ForOfStatement' && n.await) return false;
      if (n.type === 'AwaitExpression' && !isCall(bare(n.argument))) return false;
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) { const q = bare(n.init); const c = q.type === 'AwaitExpression' ? bare(q.argument) : q; if (isCall(c) && readsRequest(bare(c.callee))) asked.add(n.id.name); }
      if (n.type === 'ThrowStatement') {
        const e = bare(n.argument);
        const cls = e.type === 'NewExpression' ? bare(e.callee).name : null;
        if (!cls || !(ERRORS.test(cls) || this.fixedTexts(cls))) return false;
        const first = e.arguments[0] && bare(e.arguments[0]);
        if (ERRORS.test(cls)) {
          if (!['StringLiteral', 'TemplateLiteral'].includes(first?.type) || (first.expressions ?? []).some((q) => bare(q).type !== 'Identifier' || ERRORISH.test(bare(q).name))) return false;
          if (e.arguments.length > 1) return false;
        }
        said.throws.add(`${file}:${lineOf(n)}`);
        return e.arguments.every((a) => go(a, here));
      }
      if (n.type === 'NewExpression') {
        const c = bare(n.callee).name;
        if (!MAKES.has(c) || importOf(program, c) || this.index().classes.has(c)) return false;
      }
      if (isCall(n) && n.callee.type !== 'Super' && !this.goes(file, n, here.slice(0, -1), { program, hono, asked, said, left })) return false;
      return children(n).every((c) => go(c, here));
    };
    return go(node, up);
  }
  goes(file, n, up, { program, hono, asked, said, left }) {
    const callee = bare(n.callee);
    const name = nameOf(n);
    if (!name) return false;
    if (answers(callee)) return true;
    if (readsRequest(callee) && /^(?:json|text|parseBody|formData|query|queries|param|header|valid)$/.test(name)) { if (name === 'json') said.reads.push({ call: short(callee), line: lineOf(n) }); return true; }
    if (callee.type === 'Identifier') {
      const fn = up.findLast(isFn);
      if (name === 'next' && hono && !n.arguments.length && fn?.params.length === 2 && fn.params[1].name === 'next') { said.next = lineOf(n); return true; }
      if (/^(?:String|Number|Boolean|parseInt|parseFloat|isNaN|isFinite)$/.test(name) && !importOf(program, name) && !this.index().fns.has(name)) return true;
    } else {
      const on = bare(callee.object);
      if (on.type === 'Identifier' && BUILT_IN.has(on.name) && !importOf(program, on.name)) return true;
      if (PLAIN.has(name)) return true;
      if (KEPT.has(name) && /^(?:Map|Set|Array)$/.test(this.classOf(file, on, up) ?? '')) return true;
      if (name === 'parse' && on.type === 'Identifier' && this.isSchema(file, on.name, program)) {
        const a = n.arguments[0] && bare(n.arguments[0]);
        if (n.arguments.length !== 1 || !(a.type === 'Identifier' && asked.has(a.name) || isMember(a) && /^(?:body|query|params)$/.test(keyOf(a) ?? '') && /^req(?:uest)?$/.test(bare(a.object).name ?? ''))) return false;
        said.schemas.push({ call: short(callee), line: lineOf(n) });
        return true;
      }
    }
    if (!left) return false;
    const it = this.called(file, n, up);
    const handed = it ? null : this.handedIn(n, up);
    if (!it && !handed) return false;
    const fn = it?.fn ?? handed;
    if (said.seen.has(fn)) return true;
    said.seen.add(fn);
    if (it && !said.depth) said.runs.push({ name, file: it.file, line: lineOf(fn), at: lineOf(n) });
    said.depth++;
    const ok = this.walk(it?.file ?? file, fn, it ? (it.cls ? [it.cls] : []) : up, said, left - 1);
    said.depth--;
    return ok;
  }
  // A Zod schema: typed as one, or made with z.
  isSchema(file, name, program) {
    const zod = new Set(program.body.flatMap((s) => (s.type === 'ImportDeclaration' && /^(?:zod|@hono\/zod-openapi)(?:\/|$)/.test(s.source.value) ? s.specifiers.map((q) => q.local.name) : [])));
    const found = [];
    every(program, (q) => {
      if (isFn(q)) for (const p of q.params) if (p.name === name) found.push(zod.has(typeOf(p)) && /^Zod/.test(typeOf(p)));
      if (q.type === 'VariableDeclarator' && q.id.name === name) { let c = q.init && bare(q.init); const plain = []; while (isCall(c) || isMember(c)) { if (isMember(c)) plain.push(keyOf(c)); c = bare(isCall(c) ? c.callee : c.object); } found.push(c?.type === 'Identifier' && zod.has(c.name) && !plain.some((k) => /^(?:transform|refine|superRefine|preprocess|pipe|check|custom)$/.test(k ?? ''))); }
    });
    return !importOf(program, name) && found.length > 0 && found.every(Boolean);
  }
}
const short = (n) => { const q = bare(n); return q.type === 'Identifier' ? q.name : q.type === 'ThisExpression' ? 'this' : isMember(q) && keyOf(q) ? `${short(q.object)}.${keyOf(q)}` : '...'; };
const listed = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);

// The sentence that settles a report on an error in an answer, or null where a question stays.
export function settledError(own, f) {
  const [at] = f.where.locations ?? [];
  const it = at && read(own.root, at.file);
  if (!it) return null;
  const only = /this line sends it only where `(\w+) instanceof (\w+)` holds \(line (\d+)\), and what the errors that are left say was not followed/.exec(f.message);
  if (only) {
    if (!f.message.includes(` sends ${only[1]}.message to the client`)) return null;
    const cls = own.fixedTexts(only[2]);
    const i = importOf(it.program, only[2]);
    if (!cls || (i ? own.fileOf(at.file, i.from) !== cls.file || i.what !== only[2] : cls.file !== at.file)) return null;
    return `this line sends it only where \`${only[1]} instanceof ${only[2]}\` holds (line ${only[3]}), and that class of the project's own (${cls.file}:${lineOf(cls.node)}) ${cls.where === 'made' ? 'says only what is written out at each place that makes one' : cls.texts > 1 ? `says only one of ${cls.texts} texts that are written out in it` : 'says only the one text that is written out in it'}`;
  }
  if (!/the error may come from .+ in lines? \d+(?: to \d+)?, and what it says then was not followed/.test(f.message)) return null;
  const near = [];
  every(it.program, (n, up) => { if (n.type === 'TryStatement' && n.handler && lineOf(n.handler) <= at.line && at.line <= n.handler.loc.end.line) near.push({ n, up }); });
  const by = near.at(-1);
  // Two on one line, or one inside a clause of another: which of them gives the error is not plain.
  if (near.length !== 1) return null;
  const said = { throws: new Set(), reads: [], schemas: [], runs: [], next: 0, seen: new Set(), depth: 0 };
  if (!own.walk(at.file, by.n.block, [...by.up, by.n], said) || !(said.runs.length || said.schemas.length || said.reads.length || said.next)) return null;
  const parts = [
    ...said.runs.length ? [`${listed(said.runs.map((r) => `${r.name}() (${r.file}:${r.line})`))} ${said.runs.length > 1 ? 'use' : 'uses'} no database and no library, as far down as ${said.runs.length > 1 ? 'they call' : 'it calls'}, and ${said.throws.size ? `what is thrown there is written out (${places(said.throws)})` : 'nothing is thrown there'}`] : [],
    ...said.reads.slice(0, 1).map((r) => `${r.call}() (line ${r.line}) fails where the body is no JSON`),
    ...said.schemas.slice(0, 1).map((r) => `${r.call}() (line ${r.line}) says what a schema refuses in the request`),
    ...said.next ? [`what goes wrong behind next() (line ${said.next}) goes to the app's error handler in Hono, and not here`] : [],
  ];
  return parts.join('; ');
}
function places(all) {
  const by = new Map();
  for (const p of all) { const [, file, line] = /^(.*):(\d+)$/.exec(p); by.set(file, [...by.get(file) ?? [], Number(line)]); }
  return [...by].slice(0, 3).map(([file, lines]) => { const l = lines.sort((a, b) => a - b); return `${file}:${l.slice(0, 4).join(', ')}${l.length > 4 ? ` and ${l.length - 4} more` : ''}`; }).join('; ');
}

// Whether the one function of a name is what a call at a line runs; null where that was not seen, false where it is called on something else's part, as in prisma.event.create().
export function runsThere(own, file, line, name) {
  const it = read(own.root, file);
  const calls = [];
  if (it) every(it.program, (n, up) => { if (isCall(n) && nameOf(n) === name && lineOf(isMember(bare(n.callee)) ? bare(n.callee).property : n) === line) calls.push({ n, up }); });
  if (calls.length !== 1) return null;
  const [{ n, up }] = calls;
  if (own.called(file, n, up)) return true;
  const callee = bare(n.callee);
  let on = isMember(callee) ? bare(callee.object) : callee;
  const deep = isMember(on) && bare(on.object).type !== 'ThisExpression';
  while (isMember(on) || isCall(on)) on = bare(isMember(on) ? on.object : on.callee);
  const i = on.type === 'Identifier' ? importOf(it.program, on.name) : null;
  // store.fill(), where store is brought in from a file of the project's that holds one fill() and no other.
  const at = !deep && i && isMember(callee) && bare(callee.object) === on ? own.fileOf(file, i.from) : null;
  if (at && (own.index().fns.get(name) ?? []).filter((q) => q.file === at && !q.cls).length === 1) return true;
  return deep || i && !/^[.@~#]\.?\//.test(i.from) ? false : null;
}
