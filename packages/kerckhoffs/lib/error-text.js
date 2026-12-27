// What an answer that holds a caught error can really say, read from the code
// around it, in the projects no route reader follows (lib/app/caught.js does
// this for Hono and Fastify, and lends its reading of a test on the error).
//
// judge() gives, for one answer:
//   null     nothing here says it is safe: a problem
//   true     the code shows it is: only a test of the error is made, it is of
//            the project's own class, or a function answers with fixed text
//   a text   why neither can be told, for a person to look at

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Modules } from './app/modules.js';
import { ownError, wrappers } from './app/caught.js';
import { decode } from './isolate.js';
import { parseText } from './parse.js';
import { isAside } from './aside.js';

const isFn = (n) => /Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '');
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized|Await)/.test(n.type) ? bare(n.expression ?? n.argument) : n);
const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra', 'typeAnnotation'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
const pathTo = (node, at, path = []) => { path.push(node); const next = kids(node).find((k) => k.start <= at && at < k.end); return next ? pathTo(next, at, path) : path; };
const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));
const names = (p) => (!p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'AssignmentPattern' ? names(p.left) : p.type === 'RestElement' ? names(p.argument) : p.type === 'ObjectPattern' ? p.properties.flatMap((q) => names(q.type === 'ObjectProperty' ? q.value : q)) : p.type === 'ArrayPattern' ? p.elements.flatMap(names) : []);
const leaves = (n) => /^(?:Return|Throw)Statement$/.test(n?.type ?? '') || n?.type === 'BlockStatement' && /^(?:Return|Throw)Statement$/.test(n.body.at(-1)?.type ?? '');

// A read of a name: no key, no property of something else, no declaration.
const reads = (n, up) => n.type === 'Identifier' && !(isFn(up) && up.params.includes(n)) && !(isMember(up) && up.property === n && !up.computed) && !(up?.type === 'ObjectProperty' && up.key === n && up.value !== n && !up.shorthand);
const LITTLE = /^(?:name|code|status|statusCode|issues|errors|flatten|format|expose|constructor)$/;
const FILLS = /^(?:push|unshift|add|set|append|assign)$/;
// Whether an identifier at the end of a path is only asked about there, or
// gives a part that says little.
function onlyAsked(path, from = 0) {
  for (let i = path.length - 1; i > from; i--) {
    const [n, up] = [path[i], path[i - 1]];
    // What stands around the function it is in asks about that, not about it.
    if (isFn(up)) return false;
    if (isMember(up) && up.object === n && LITTLE.test(up.property.name ?? '')) return true;
    if (up.type === 'BinaryExpression' && up.operator !== '+' || up.type === 'UnaryExpression' && up.operator !== 'void') return true;
    if (up.type === 'ConditionalExpression' && up.test === n || up.type === 'IfStatement' && up.test === n || up.type === 'LogicalExpression' && up.operator === '&&' && up.left === n) return true;
    if (isCall(up) && isMember(up.callee) && up.callee === n && /^(?:test|includes|startsWith|endsWith|has)$/.test(n.property.name ?? '')) return true;
    if (isCall(up) && up.arguments.includes(n) && isMember(up.callee) && /^(?:test|includes|has)$/.test(up.callee.property.name ?? '')) return true;
  }
  return false;
}
const uses = (node, wanted, path = []) => {
  const at = [...path, node];
  if (reads(node, path.at(-1)) && wanted.has(node.name)) return onlyAsked(at) ? [] : [at];
  return kids(node).flatMap((k) => uses(k, wanted, at));
};

// new RateError(`Invalid rate: ${String(value)}`) repeats a value and no error.
// One that is given a parameter may be given an error's text by any caller.
const ERRORISH = /^(?:e|ex|exc|err|error|cause|reason|exception)$|(?:Err|Error|Exception)$/;
const repeats = (program, name) => some(program, (n) => n.type === 'NewExpression' && bare(n.callee).name === name && n.arguments.some((a) => {
  if (bare(a).type === 'Identifier') return true;
  return some(a, (w) => w.type === 'Identifier' && ERRORISH.test(w.name) || isMember(w) && ['message', 'stack'].includes(w.property.name));
}));

export class ErrorText {
  constructor(root, files) {
    this.root = root;
    this.files = files.filter((f) => !isAside(f));
    this.modules = null;
    this.programs = new Map();
    this.texts = new Map();
    this.wraps = new Map();
  }

  text(file) {
    if (!this.texts.has(file)) { let t = ''; try { t = decode(readFileSync(join(this.root, file))); } catch {} this.texts.set(file, t); }
    return this.texts.get(file);
  }

  program(file) {
    if (!this.programs.has(file)) { let p = null; try { p = parseText(file, this.text(file)); } catch {} this.programs.set(file, p); }
    return this.programs.get(file);
  }

  resolve(from, spec) { return (this.modules ??= new Modules(this.root)).resolve(from, spec); }

  // Whether any file of the project imports this one.
  imported(file) {
    const base = file.split('/').at(-1).replace(/\.\w+$/, '');
    const last = base === 'index' ? file.split('/').at(-2) ?? '' : base;
    return this.files.some((f) => f !== file && this.text(f).includes(last) && [...this.text(f).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"]+)['"]/g)].some(([, spec]) => (spec.split('/').at(-1).replace(/\.\w+$/, '') === last || /^[@~#.]/.test(spec)) && this.resolve(f, spec).file === file));
  }

  // An action whose file nothing imports, where another file exports one of the
  // same name: a copy kept of what was moved.
  leftOver(file, program, at) {
    const name = pathTo(program, at).map((n) => (isFn(n) ? n.id?.name : n.type === 'VariableDeclarator' ? n.id.name : null)).find(Boolean);
    if (!name || this.imported(file)) return null;
    const other = this.files.find((f) => f !== file && new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function|const)\\s+${name.replace(/\$/g, '\\$')}\\b`).test(this.text(f)));
    return other ? `nothing imports this file and ${other} exports ${name} too, so this may be a copy that is not in use` : null;
  }

  // The function a name stands for in a file, wherever it was imported from.
  fn(file, name, depth = 0) {
    const program = this.program(file);
    if (!program || depth > 4) return null;
    for (const one of program.body) {
      const s = one.declaration ?? one;
      if (isFn(s) && (s.id?.name === name || one.type === 'ExportDefaultDeclaration' && name === 'default')) return s;
      const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => q.id.name === name);
      if (d) return isFn(bare(d.init)) ? bare(d.init) : null;
    }
    for (const s of program.body) {
      if (!s.source) continue;
      const by = (s.specifiers ?? []).find((q) => (s.type === 'ImportDeclaration' ? q.local?.name : q.exported?.name) === name);
      const to = by || s.type === 'ExportAllDeclaration' ? this.resolve(file, s.source.value).file : null;
      const as = !by ? name : by.type === 'ImportDefaultSpecifier' ? 'default' : (s.type === 'ImportDeclaration' ? by.imported?.name : by.local?.name) ?? name;
      const got = to && this.fn(to, as, depth + 1);
      if (got) return got;
    }
    return null;
  }

  // What a function gives back of the error it is handed: 'none' of its text,
  // 'some' where it picks which errors to repeat, or 'text'.
  gives(fn, i) {
    const p = fn.params[i];
    const id = p?.type === 'AssignmentPattern' ? p.left : p;
    if (!id) return 'none';
    if (id.type !== 'Identifier') return 'text';
    const held = new Set([id.name]);
    const own = (n, path, f) => { f(n, path); for (const k of kids(n)) if (!isFn(k)) own(k, [...path, n], f); };
    const sent = [];
    const walked = () => own(fn.body, [], (n, path) => {
      if (n.type === 'VariableDeclarator' && n.init && uses(n.init, held).length) for (const k of names(n.id)) held.add(k);
      const root = (w) => (isMember(w) ? root(bare(w.object)) : w.name);
      if (n.type === 'AssignmentExpression' && uses(n.right, held).length) for (const k of [root(n.left), ...names(n.left)]) if (k) held.add(k);
      if (isCall(n) && isMember(bare(n.callee)) && FILLS.test(bare(n.callee).property.name ?? '') && n.arguments.some((a) => uses(a, held).length)) held.add(root(bare(bare(n.callee).property.name === 'assign' ? n.arguments[0] : n.callee)));
      if (n.type === 'ReturnStatement' && n.argument) sent.push([n.argument, path]);
    });
    if (fn.body.type !== 'BlockStatement') sent.push([fn.body, []]);
    // Twice: in a loop, a later line fills what an earlier one reads.
    else { walked(); sent.length = 0; walked(); }
    const about = new Set(held);
    own(fn.body, [], (n) => { if (n.type === 'VariableDeclarator' && n.init && some(n.init, (w) => about.has(w.name))) for (const k of names(n.id)) about.add(k); });
    // A test that tells no error from another: is it one, has it a text at all.
    const kind = (t) => { const q = bare(t); return !some(q, (w) => w.type === 'Identifier' && about.has(w.name)) || q.type === 'BinaryExpression' && [q.left, q.right].some((w) => w.type === 'NullLiteral' || w.name === 'undefined') || q.type === 'BinaryExpression' && (q.operator === 'instanceof' && q.right.name === 'Error' || q.left.type === 'UnaryExpression') || q.type === 'LogicalExpression' && kind(q.left) && kind(q.right) || q.type === 'Identifier' || isMember(q) && q.property.name === 'message'; };
    const out = sent.flatMap(([e, path]) => uses(e, held).map((u) => [...path, ...u])).map((u) => u.some((n, k) => ['IfStatement', 'ConditionalExpression'].includes(n.type) && u[k + 1] !== n.test && !kind(n.test) || n.type === 'SwitchCase'));
    return !out.length ? 'none' : out.every(Boolean) ? 'some' : 'text';
  }

  // The project's classes of these names that are given another error's text.
  wrapped(of) {
    for (const c of of) if (!this.wraps.has(c)) {
      const programs = this.files.filter((f) => new RegExp(`\\bnew\\s+${c.replace(/\$/g, '\\$')}\\b`).test(this.text(f))).map((f) => this.program(f));
      // One that was not read may be the one that repeats a library.
      this.wraps.set(c, programs.includes(null) || wrappers(programs).has(c) && programs.some((p) => repeats(p, c)));
    }
    return new Set([...of].filter((c) => this.wraps.get(c)));
  }

  judge(file, from, to, caught, action = false) {
    const program = this.program(file);
    if (!program) return null;
    const asked = { file, program, caught, seen: new Set() };
    const all = [];
    const visit = (n, path) => {
      if (n.end <= from || n.start >= to) return;
      const at = [...path, n];
      if (n.start >= from && n.end <= to && reads(n, path.at(-1))) { const v = this.one(asked, at, from); if (v !== undefined) all.push(v); }
      for (const k of kids(n)) visit(k, at);
    };
    visit(program, []);
    if (!all.length || all.includes(null)) {
      if (!all.length) return null;
      return this.around(asked, pathTo(program, from)) ?? (action ? this.leftOver(file, program, from) : null);
    }
    return all.find((v) => typeof v === 'string') ?? true;
  }

  // One name in what is sent: undefined where it is no error at all.
  one(asked, path, from) {
    const { file, program, caught, seen } = asked;
    const n = path.at(-1);
    const b = this.bound(n.name, path, from);
    if (b?.how === 'inner') return caught.has(n.name) && !onlyAsked(path) ? `${n.name} is each of a list, and whether the project wrote what they say was not seen` : undefined;
    if (b?.how === 'var') {
      if (seen.has(b.d)) return undefined;
      seen.add(b.d);
      if (b.d.id.type !== 'Identifier') {
        const init = bare(b.d.init);
        if (!caught.has(n.name)) return undefined;
        const call = isCall(init) ? this.text(file).slice(init.start, init.end) : '';
        if (!call || /supabase|\.(?:from|rpc|query|execute|auth)\b|\b(?:db|sql|prisma|client)\b/i.test(call)) return null;
        return `it is what ${bare(init.callee).name ?? bare(init.callee).property?.name ?? 'a call'}() gave back as ${n.name}, and whether the project wrote that text was not seen`;
      }
      const set = some(program, (w) => w.type === 'AssignmentExpression' && w.left.name === n.name && uses(w.right, caught).length > 0);
      const given = b.d.init ? uses(b.d.init, new Set([...caught].filter((c) => c !== n.name))) : [];
      if (!set && !given.length) return !caught.has(n.name) ? undefined
        : b.d.init && some(b.d.init, isCall) ? `${n.name} is what a call gave back, and whether the project wrote that text was not seen` : true;
      if (onlyAsked(path)) return undefined;
      if (set) return null;
      const said = given.map((u) => this.one(asked, [...pathTo(program, b.d.start).filter((q) => q !== b.d.id), ...u.filter((q) => q !== b.d)], b.d.init.start)).filter((v) => v !== undefined);
      return said.includes(null) ? this.shown(path, from, program) : said.find((v) => typeof v === 'string') ?? (said.length ? true : undefined);
    }
    if (!caught.has(n.name)) return undefined;
    if (onlyAsked(path)) return true;
    const up = path.at(-2);
    const field = isMember(up) && up.object === n ? up.property.name : null;
    let doubt = null;
    for (let i = path.length - 1; i > 0 && path[i].start >= from; i--) {
      const call = path[i - 1];
      if (!isCall(call) || call.start < from || !call.arguments.includes(path[i]) || path[i] !== n && !(isMember(path[i]) && path[i].object === n)) continue;
      const callee = bare(call.callee);
      const fn = callee.type === 'Identifier' ? this.fn(file, callee.name) : null;
      const gives = fn && this.gives(fn, call.arguments.indexOf(path[i]));
      if (gives === 'none') return true;
      if (gives === 'some') doubt = `${callee.name}() has fixed text for most errors and repeats the ones it picks out, and whether the project wrote those was not seen`;
    }
    const part = field === 'stack' ? 'stack' : 'message';
    const own = ownError(program, n.start, n.name, this.wrapped([...this.classes(path, n.name).keys()]), [], null, undefined, part);
    if (own === true) return this.foreign(asked, path) ?? true;
    return (typeof own === 'string' ? own : null) ?? doubt ?? (part === 'stack' ? null : this.picked(path, n.name)) ?? this.shown(path, from, program);
  }

  // The classes an error is tested to be of, on the way to where it is sent,
  // each with the name it is reached by: jwt of jwt.TokenExpiredError.
  classes(path, name) {
    const out = new Map();
    for (const n of path) for (const t of [n.test, ...(Array.isArray(n.body) ? n.body.map((s) => s.test) : [])]) if (t) some(t, (w) => { if (w.type === 'BinaryExpression' && w.operator === 'instanceof' && bare(w.left).name === name) { const c = bare(w.right); const of = c.name ?? c.property?.name; if (of) out.set(of, isMember(c) ? bare(c.object).name : of); } return false; });
    return out;
  }

  // A class of a package's, whose words nobody here wrote.
  foreign({ file, program }, path) {
    const name = path.at(-1).name;
    for (const [c, root] of this.classes(path, name)) {
      if (/^(?:Zod|Vali|Yup|Joi)\w*Error$/.test(c)) continue;
      const by = program.body.find((s) => s.type === 'ImportDeclaration' && s.specifiers.some((q) => q.local.name === root));
      if (by && !this.resolve(file, by.source.value).file) return `${c} is a class of ${by.source.value}, and what an error of that says is not known here`;
    }
    return null;
  }

  // if (/^Prisma/.test(e.name)) return ...: some were told apart before.
  picked(path, name) {
    for (let i = 0; i + 1 < path.length; i++) if (Array.isArray(path[i].body)) for (const s of path[i].body.slice(0, Math.max(0, path[i].body.indexOf(path[i + 1])))) {
      if (s.type !== 'IfStatement' || !leaves(s.consequent)) continue;
      if (some(s.test, (w) => isCall(w) && isMember(bare(w.callee)) && ['test', 'includes'].includes(bare(w.callee).property.name) && w.arguments.some((a) => isMember(bare(a)) && bare(a).object.name === name && bare(a).property.name === 'name'))) return 'errors of some names are answered before it, and whether any that is left says too much was not seen';
    }
    return null;
  }

  // isProduction && status >= 500 ? 'Something broke' : err.message
  shown(path, from, program) {
    const mode = (t) => some(t, (w) => {
      const n = w.type === 'Identifier' ? w.name : null;
      if (isMember(w) && /^(?:NODE|APP)_ENV$/.test(w.property.name ?? '')) return true;
      if (!n || !/prod|dev/i.test(n)) return false;
      const b = this.bound(n, pathTo(program, w.start), -1);
      return b?.how === 'var' && !!b.d.init && some(b.d.init, (q) => isMember(q) && /^(?:NODE|APP)_ENV$/.test(q.property.name ?? ''));
    });
    return path.some((n, i) => n.start >= from && (n.type === 'ConditionalExpression' && path[i + 1] !== n.test || n.type === 'LogicalExpression' && path[i + 1] === n.right) && mode(n.test ?? n.left)) ? 'part of what fails is answered with fixed text in production, and whether what is left is only the project\'s own was not seen' : null;
  }

  // The same, for an answer whose text was judged elsewhere.
  reach(file, at) { const program = this.program(file); return program && this.around({ file, program }, pathTo(program, at)); }

  // Who can get as far as this answer.
  around({ file, program }, path) {
    if (path.some((n) => (n.type === 'ObjectMethod' || n.type === 'ObjectProperty') && /^configure(?:Preview)?Server$/.test(n.key?.name ?? ''))) return true;
    const ADMIN = /^(?:require|assert|ensure|verify|check|must|only|is)\w*Admin/i;
    for (let i = path.length - 1; i >= 0; i--) {
      if (!isFn(path[i])) continue;
      const up = path[i - 1];
      const before = isCall(up) ? up.arguments.slice(0, up.arguments.indexOf(path[i])) : [];
      const guard = before.map((a) => bare(a)).find((a) => a.type === 'Identifier' && ADMIN.test(a.name));
      if (guard) return `${guard.name} stands in front, so only an administrator reads it`;
      let by = null;
      some(path[i].body, (w) => {
        if (by || w.start >= path.at(-1).start) return !!by;
        if (isCall(w) && ADMIN.test(bare(w.callee).name ?? '')) by = `${bare(w.callee).name}() is asked first, so only an administrator reads it`;
        if (w.type === 'IfStatement' && leaves(w.consequent) && some(w.test, (q) => this.secret(file, program, q))) by = 'only a caller that knows a secret of the server gets this far';
        return !!by;
      });
      if (by) return by;
    }
    return null;
  }

  secret(file, program, n) {
    const env = (m) => isMember(m) && /(?:SECRET|TOKEN|KEY)$/.test(m.property.name ?? '') && isMember(m.object) && m.object.property.name === 'env';
    if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator) && [n.left, n.right].every((s) => bare(s).type !== 'StringLiteral' && bare(s).type !== 'NullLiteral' && bare(s).name !== 'undefined')) return [n.left, n.right].some((s) => some(s, env));
    if (!isCall(n) || bare(n.callee).type !== 'Identifier') return false;
    const fn = this.fn(file, bare(n.callee).name);
    const kept = (w) => env(w) || isCall(w) && w.arguments.length > 0 && w.arguments[0].type === 'StringLiteral' && /^[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|KEY)$/.test(w.arguments[0].value);
    return !!fn && some(fn.body, kept) && some(fn.body, (w) => isCall(w) && /timingSafe|safeCompare|safeEqual/i.test(bare(w.callee).name ?? bare(w.callee).property?.name ?? '') || w.type === 'BinaryExpression' && w.operator === '===');
  }

  bound(name, path, from) {
    for (let i = path.length - 1; i >= 0; i--) {
      const n = path[i];
      if (n.type === 'CatchClause' && names(n.param).includes(name)) return { how: 'caught' };
      if (isFn(n) && n.params.some((p) => names(p).includes(name))) return { how: n.start >= from && from >= 0 && !(isCall(path[i - 1]) && bare(path[i - 1].callee).property?.name === 'catch') ? 'inner' : 'param' };
      const list = n.type === 'SwitchCase' ? n.consequent : Array.isArray(n.body) && n.type !== 'ClassBody' ? n.body : null;
      for (const one of list ?? []) {
        const s = one.declaration ?? one;
        const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => names(q.id).includes(name));
        if (d) return { how: 'var', d };
      }
    }
    return null;
  }
}
