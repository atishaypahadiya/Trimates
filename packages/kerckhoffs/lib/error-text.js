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

// The key a member is read by; null where that is worked out as it runs.
const keyOf = (n) => (!n.computed ? n.property.name ?? null : n.property.type === 'StringLiteral' ? n.property.value : null);
const isFn = (n) => /^(?:Arrow)?Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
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
const TELLS = /^(?:stack|message|detail|sql|query|hint|where|sqlMessage|cause)$/;
const ANSWER = /(?:\.\s*(?:json|send|end)|\bResponse)\s*\(/;
const FILLS = /^(?:push|unshift|add|set|append|assign)$/;
// Whether an identifier at the end of a path is only asked about there, or
// gives a part that says little.
function onlyAsked(path, from = 0) {
  for (let i = path.length - 1; i > from; i--) {
    const [n, up] = [path[i], path[i - 1]];
    // What stands around the function it is in asks about that, not about it.
    if (isFn(up)) return false;
    if (isMember(up) && up.object === n && LITTLE.test(keyOf(up) ?? '')) return true;
    if (up.type === 'BinaryExpression' && up.operator !== '+' || up.type === 'UnaryExpression' && up.operator !== 'void') return true;
    if (up.type === 'ConditionalExpression' && up.test === n || up.type === 'IfStatement' && up.test === n || up.type === 'LogicalExpression' && up.operator === '&&' && up.left === n) return true;
    if (isCall(up) && isMember(up.callee) && up.callee === n && /^(?:test|includes|startsWith|endsWith|has)$/.test(n.property.name ?? '')) return true;
    if (isCall(up) && up.arguments.includes(n) && isMember(up.callee) && /^(?:test|includes|has)$/.test(up.callee.property.name ?? '')) return true;
  }
  return false;
}
// error = `No order ${id}`; res.send({ error }): the last thing done to the name
// before it is read, with nothing waited for in between.
function justWritten(path, name) {
  for (let i = path.length - 2; i >= 0 && !isFn(path[i]); i--) {
    if (!Array.isArray(path[i].body)) continue;
    for (const s of path[i].body.slice(0, Math.max(0, path[i].body.indexOf(path[i + 1]))).reverse()) {
      const set = s.type === 'ExpressionStatement' ? s.expression : null;
      if (set?.type === 'AssignmentExpression' && set.operator === '=' && set.left.name === name) return written(set.right);
      if (some(s, (w) => w.type === 'AwaitExpression' || w.type === 'AssignmentExpression' && names(w.left).includes(name))) return false;
    }
  }
  return false;
}
const uses = (node, wanted, path = []) => {
  const at = [...path, node];
  if (reads(node, path.at(-1)) && wanted.has(node.name)) return onlyAsked(at) ? [] : [at];
  return kids(node).flatMap((k) => uses(k, wanted, at));
};

// What is read of the name at the end of a path, past (err as Error) and err!:
// 'stack' and what caused it, which no class of the project's writes, or its text.
function partOf(path) {
  let i = path.length - 1;
  while (i > 0 && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized)/.test(path[i - 1].type)) i--;
  const up = path[i - 1];
  if (!isMember(up) || up.object !== path[i]) return 'message';
  const key = keyOf(up);
  return key === null || key === 'stack' || key === 'cause' ? 'stack' : 'message';
}

// What a name stands for at the end of a path, and the scope that gives it.
function boundIn(name, path, from) {
  for (let i = path.length - 1; i >= 0; i--) {
    const n = path[i];
    if (n.type === 'CatchClause' && names(n.param).includes(name)) return { how: 'caught', node: n };
    if (isFn(n) && n.params.some((p) => names(p).includes(name))) return { how: n.start >= from && from >= 0 && !(isCall(path[i - 1]) && bare(path[i - 1].callee).property?.name === 'catch') ? 'inner' : 'param', node: n };
    const list = n.type === 'SwitchCase' ? n.consequent : Array.isArray(n.body) && n.type !== 'ClassBody' ? n.body : n.type === 'ForStatement' ? [n.init] : null;
    if (/^For(?:Of|In)Statement$/.test(n.type) && n.left.type === 'VariableDeclaration' && names(n.left.declarations[0].id).includes(name)) return { how: 'each', node: n };
    for (const one of list ?? []) {
      const s = one?.declaration ?? one;
      const d = s?.type === 'VariableDeclaration' && s.declarations.find((q) => names(q.id).includes(name));
      if (d) return { how: 'var', d, node: d };
    }
  }
  return null;
}

// new RateError(`Invalid rate: ${String(value)}`) repeats a value and no error.
// One that is given a parameter may be given an error's text by any caller,
// which is 'maybe' unless every caller in the file writes the text there.
const ERRORISH = /^(?:e|ex|exc|err|error|cause|reason|exception)$|(?:Err|Error|Exception)$/;
const errorIn = (a) => some(a, (w) => w.type === 'Identifier' && ERRORISH.test(w.name) || isMember(w) && ['message', 'stack', null].includes(keyOf(w)));
// new Problem(error.status === 429 ? 429 : 400, 'Try again') asks and does not tell.
// With `cleaned`, what goes through a function named for taking things out is left aside.
const errorTold = (n, path = [], cleaned = false) => { if (cleaned && isCall(n) && CLEANS.test(bare(n.callee).name ?? '')) return false; const at = [...path, n]; return (reads(n, path.at(-1)) && ERRORISH.test(n.name) || isMember(n) && ['message', 'stack', null].includes(keyOf(n))) && !onlyAsked(at) || kids(n).some((k) => errorTold(k, at, cleaned)); };
const CLEANS = /^(?:sanitize|sanitise|redact|scrub|mask)/i;
// catch (e) { throw new Problem(400, e.message); } around a call of a function of
// the project's, with nothing waited for: no database and no service answers there.
function ownCheck(program, path) {
  const i = path.findLastIndex((n) => n.type === 'CatchClause');
  const tried = i > 0 ? path[i - 1].block : null;
  if (!tried) return false;
  const ours = new Set(program.body.flatMap((s) => (s.type === 'ImportDeclaration' && /^[.@~#]\.?\//.test(s.source.value) ? s.specifiers.map((q) => q.local.name) : [])));
  let calls = 0;
  return !some(tried, (n) => n.type === 'AwaitExpression' || n.type === 'NewExpression' || isCall(n) && (calls++, !ours.has(bare(n.callee).name))) && calls > 0;
}
function repeats(program, name) {
  const out = new Set();
  const visit = (n, path) => {
    if (n.type === 'NewExpression' && bare(n.callee).name === name) for (const a of n.arguments) {
      if (errorTold(a)) out.add(ownCheck(program, path) || !errorTold(a, [], true) ? 'maybe' : 'text');
      else if (bare(a).type === 'Identifier' && !writtenByAll(program, [...path, n], bare(a).name)) out.add('maybe');
    }
    for (const k of kids(n)) visit(k, [...path, n]);
  };
  visit(program, []);
  return out;
}
const written = (n) => /^(?:String|Numeric)Literal$/.test(bare(n)?.type ?? '') || bare(n)?.type === 'TemplateLiteral' && !errorIn(n);
// Whether a name a class is raised with can only be a text that is written here:
// a const of the file, or a parameter that every call gives a text to.
function writtenByAll(program, path, name) {
  const fns = path.filter(isFn);
  // A var further in, a function of that name, or another value put in its place.
  const moved = (n) => n.type === 'VariableDeclaration' && n.kind === 'var' && n.declarations.some((d) => names(d.id).includes(name)) || isFn(n) && n.id?.name === name || n.type === 'ClassDeclaration' && n.id?.name === name || n.type === 'AssignmentExpression' && names(n.left).includes(name) || n.type === 'UpdateExpression' && n.argument.name === name;
  if (fns.some((f) => some(f, moved))) return false;
  const b = boundIn(name, path, -1);
  if (b?.how === 'var') {
    const top = program.body.some((s) => { const d = s.declaration ?? s; return d.type === 'VariableDeclaration' && d.kind === 'const' && d.declarations.includes(b.d); });
    return top && b.d.id.type === 'Identifier' && written(b.d.init);
  }
  if (b?.how !== 'param') return false;
  const i = path.lastIndexOf(b.node);
  const fn = b.node;
  const called = fn.id?.name ?? (path[i - 1]?.type === 'VariableDeclarator' ? path[i - 1].id.name : null);
  if (!called || path.some((n) => /^Export/.test(n.type) && (n.declaration === fn || n.declaration === path[i - 2]))) return false;
  // export { fail }, module.exports = { fail }, each(fail): others may call it.
  const handedOn = (n, up) => n.type === 'Identifier' && n.name === called && !(isCall(up) && bare(up.callee) === n) && up !== fn && !(up?.type === 'VariableDeclarator' && up.id === n) || kids(n).some((k) => handedOn(k, n));
  if (handedOn(program, null)) return false;
  const at = fn.params.findIndex((p) => p.name === name);
  const calls = [];
  some(program, (n) => { if (isCall(n) && bare(n.callee).name === called) calls.push(n.arguments); return false; });
  return at >= 0 && calls.length > 0 && calls.every((all) => !all.slice(0, at + 1).some((q) => q.type === 'SpreadElement') && written(all[at]));
}

// const { data, error } = await supabase.from('orders').insert(row): the error
// is the database's own, and names the table and the rule that refused.
const steps = (n) => { const q = bare(n); return isCall(q) ? steps(q.callee) : isMember(q) ? [...steps(q.object), q.property.name] : [q?.name]; };
const queried = (n) => { if (!isCall(n)) return false; const all = steps(n); const i = all.findIndex((s) => s === 'from' || s === 'rpc'); return i > 0 && !all.includes('storage') && !all.includes('auth') && (all[i] === 'rpc' || all.slice(i + 1).some((s) => /^(?:select|insert|update|upsert|delete)$/.test(s))); };

const STATUS = /^(?:status|statusCode|errorCode|expose|isOperational|operational)$/;
const IN_PART = 'part of what fails is answered with fixed text in production, and whether what is left is only the project\'s own was not seen';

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
  fn(file, name, seen = new Set()) {
    const kept = (f) => { (this.homes ??= new WeakMap()).set(f.body, file); return f; };
    const program = this.program(file);
    if (!program || seen.has(`${file}|${name}`)) return null;
    seen.add(`${file}|${name}`);
    for (const one of program.body) {
      const s = one.declaration ?? one;
      if (isFn(s) && (s.id?.name === name || one.type === 'ExportDefaultDeclaration' && name === 'default')) return kept(s);
      const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => q.id.name === name);
      if (d) return isFn(bare(d.init)) ? kept(bare(d.init)) : null;
    }
    for (const s of program.body) {
      if (!s.source) continue;
      const by = (s.specifiers ?? []).find((q) => (s.type === 'ImportDeclaration' ? q.local?.name : q.exported?.name) === name);
      const to = by || s.type === 'ExportAllDeclaration' ? this.resolve(file, s.source.value).file : null;
      const as = !by ? name : by.type === 'ImportDefaultSpecifier' ? 'default' : (s.type === 'ImportDeclaration' ? by.imported?.name : by.local?.name) ?? name;
      const got = to && this.fn(to, as, seen);
      if (got) return got;
    }
    return null;
  }

  // The same, from the body of a function that was found before.
  fnFrom(body, file, name) { const home = body ? this.homes?.get(body) : file; return home ? this.fn(home, name) : null; }

  // The function a call runs: describe(), or errors.describe() of a file that is
  // brought in whole. `lost` names one that is brought in and was not found.
  called(file, callee) {
    const [root, name] = isMember(callee) && callee.object.type === 'Identifier' ? [callee.object.name, callee.property.name] : [callee.name, null];
    if (!root) return {};
    const by = this.program(file)?.body.find((s) => s.type === 'ImportDeclaration' && s.specifiers.some((q) => q.local.name === root));
    const whole = by?.specifiers.find((q) => q.local.name === root)?.type === 'ImportNamespaceSpecifier';
    if (name && !whole) return {};
    const to = name ? this.resolve(file, by.source.value).file : null;
    const fn = name ? to && this.fn(to, name) : this.fn(file, root);
    return fn ? { fn } : by && !/^(?:node:)?util$|serialize/.test(by.source.value) ? { lost: name ?? root } : {};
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
      if (n.type === 'ReturnStatement' && n.argument) sent.push([n.argument, [...path, n]]);
    });
    if (fn.body.type !== 'BlockStatement') sent.push([fn.body, []]);
    // Twice: in a loop, a later line fills what an earlier one reads.
    else { walked(); sent.length = 0; walked(); }
    const about = new Set(held);
    own(fn.body, [], (n) => { if (n.type === 'VariableDeclarator' && n.init && some(n.init, (w) => about.has(w.name))) for (const k of names(n.id)) about.add(k); });
    // A test that tells no error from another: is it one, has it a text at all.
    const kind = (t) => { const q = bare(t); return !some(q, (w) => w.type === 'Identifier' && about.has(w.name)) || q.type === 'BinaryExpression' && [q.left, q.right].some((w) => w.type === 'NullLiteral' || w.name === 'undefined') || q.type === 'BinaryExpression' && (q.operator === 'instanceof' && q.right.name === 'Error' || q.left.type === 'UnaryExpression') || q.type === 'LogicalExpression' && kind(q.left) && kind(q.right) || q.type === 'Identifier' || isMember(q) && q.property.name === 'message'; };
    const out = sent.flatMap(([e, path]) => uses(e, held).map((u) => [...path, ...u])).map((u) => u.some((n, k) => ['IfStatement', 'ConditionalExpression'].includes(n.type) && u[k + 1] !== n.test && !kind(n.test) || n.type === 'SwitchCase' || Array.isArray(n.body) && n.body.slice(0, Math.max(0, n.body.indexOf(u[k + 1]))).some((q) => q.type === 'IfStatement' && leaves(q.consequent) && q.test.type === 'UnaryExpression' && q.test.operator === '!' && !kind(q.test.argument))));
    return !out.length ? 'none' : out.every(Boolean) ? 'some' : 'text';
  }

  // The project's classes of these names that are given another error's text.
  wrapped(of) {
    for (const c of of) if (!this.wraps.has(c)) {
      const programs = this.files.filter((f) => new RegExp(`\\bnew\\s+${c.replace(/\$/g, '\\$')}\\b`).test(this.text(f))).map((f) => this.program(f));
      // One that was not read may be the one that repeats a library.
      if (programs.includes(null)) { this.wraps.set(c, true); continue; }
      const said = programs.map((p) => repeats(p, c));
      this.wraps.set(c, said.some((q) => q.has('text')) && wrappers(programs).has(c) || said.some((q) => q.has('maybe')) && 'maybe');
    }
    return new Set([...of].filter((c) => this.wraps.get(c) === true));
  }

  // Where a file has an error in hand, and by which names: a catch clause,
  // .catch(), an error middleware, a callback that is given the error first, or
  // a function that is handed what another caught. As { names, parts }, where a
  // part is a name that stands for a piece of the error's text.
  heard(file) {
    const program = this.program(file);
    const out = { names: new Set(), parts: [] };
    if (!program) return out;
    const open = [];
    const visit = (n, path) => {
      const up = path.at(-1);
      if (n.type === 'CatchClause' && n.param) open.push([n.param, n.body]);
      if (n.type === 'VariableDeclarator' && n.id.type === 'ObjectPattern' && n.init && queried(bare(n.init))) {
        const held = n.id.properties.find((q) => q.type === 'ObjectProperty' && q.key.name === 'error');
        const within = path.findLast((q) => isFn(q));
        if (held && within) open.push([held.value, within.body]);
      }
      if (isFn(n) && n.params.length) {
        const [p, q] = n.params;
        const last = isCall(up) && up.arguments.at(-1) === n;
        const by = isCall(up) ? bare(up.callee).property?.name : null;
        if (by === 'catch' && up.arguments[0] === n || by === 'then' && up.arguments[1] === n) open.push([p, n.body]);
        else if (n.params.length === 4 && /^_*req(?:uest)?$/i.test(q.name ?? '')) open.push([p, n.body]);
        else if (last && /^_?err(?:or)?$/.test(p.name ?? '') && some(n.body, (w) => w.type === 'IfStatement' && some(w.test, (t) => t.name === p.name))) open.push([p, n.body]);
        else if (ANSWER.test(this.text(file).slice(n.start, n.end))) {
          const name = n.id?.name ?? (up?.type === 'VariableDeclarator' ? up.id.name : null);
          n.params.forEach((one, i) => { if (name && one.type === 'Identifier' && ERRORISH.test(one.name) && this.handed(file, name, n, i)) open.push([one, n.body]); });
        }
      }
      for (const k of kids(n)) visit(k, [...path, n]);
    };
    visit(program, []);
    // let last = err; err = last: each leads to the other, so once is enough.
    const done = new Map();
    for (const [param, body] of open) {
      const id = param.type === 'AssignmentPattern' ? param.left : param;
      if (id.type === 'Identifier') {
        if (!done.has(body)) done.set(body, new Set());
        if (done.get(body).has(id.name)) continue;
        done.get(body).add(id.name);
      }
      const at = { from: body.start, to: body.end };
      const pick = (pattern, err) => { for (const q of pattern.properties) if (q.type === 'ObjectProperty' && TELLS.test(q.key.name ?? '')) for (const name of names(q.value)) out.parts.push({ name, err, field: q.key.name, ...at }); };
      if (id.type === 'ObjectPattern') { pick(id, 'error'); continue; }
      if (id.type !== 'Identifier') continue;
      out.names.add(id.name);
      some(body, (n) => {
        // for (const one of err.errors): each may be anyone's. What a schema
        // lists as issues is of what the caller sent.
        const held = n.type === 'ForOfStatement' && n.left.type === 'VariableDeclaration' ? bare(n.right) : null;
        if (isMember(held) && bare(held.object).name === id.name && !/^(?:issues|details)$/.test(keyOf(held) ?? '')) for (const name of names(n.left.declarations[0].id)) out.names.add(name);
        const [to, init] = n.type === 'VariableDeclarator' ? [n.id, bare(n.init)] : n.type === 'AssignmentExpression' ? [n.left, bare(n.right)] : [];
        if (!init) return false;
        if (to.type === 'ObjectPattern' && init.name === id.name) pick(to, id.name);
        if (to.type !== 'Identifier' || to.name === id.name) return false;
        const known = new Map(out.parts.filter((q) => q.from <= n.start && n.start < q.to).map((q) => [q.name, q]));
        const got = this.carries(file, init, id.name, known);
        if (got === 'all') open.push([to, body]);
        else if (got) out.parts.push({ name: to.name, ...got, from: n.start, to: body.end });
        return false;
      });
    }
    return out;
  }

  // What of an error a value holds: a part of its text, 'all' of it, or null.
  carries(file, n, err, known) {
    const t = bare(n);
    if (!t || isFn(t)) return null;
    const on = (q) => this.carries(file, q, err, known);
    const first = (list) => list.map(on).find((v) => v && v !== 'all') ?? null;
    if (t.type === 'Identifier') return t.name === err ? 'all' : known.get(t.name) ? { err: known.get(t.name).err, field: known.get(t.name).field } : null;
    if (isMember(t)) return bare(t.object).name === err && TELLS.test(keyOf(t) ?? 'stack') ? { err, field: keyOf(t) ?? 'stack' } : null;
    if (t.type === 'ConditionalExpression') return on(t.consequent) ?? on(t.alternate);
    if (t.type === 'LogicalExpression') return on(t.left) ?? on(t.right);
    const whole = (list) => (list.some((q) => bare(q)?.name === err) ? { err, field: 'message' } : first(list));
    if (t.type === 'BinaryExpression') return t.operator === '+' ? whole([t.left, t.right]) : null;
    if (t.type === 'TemplateLiteral') return whole(t.expressions);
    if (t.type === 'ObjectExpression') return whole(t.properties.filter((q) => q.type === 'ObjectProperty').map((q) => q.value));
    if (!isCall(t)) return null;
    const callee = bare(t.callee);
    if (callee.name === 'String' || callee.object?.name === 'JSON') return whole(t.arguments);
    const { fn } = this.called(file, callee);
    return fn && t.arguments.some((a, i) => (bare(a).name === err || on(a)) && this.gives(fn, i) !== 'none') ? { err, field: 'message' } : null;
  }

  // Whether some file calls a function with an error it has just caught.
  handed(file, name, fn, i) {
    const called = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\(`);
    return this.files.some((f) => {
      if (!called.test(this.text(f)) || f !== file && !/catch/.test(this.text(f))) return false;
      const program = this.program(f);
      const find = (n, path) => (isCall(n) && bare(n.callee).name === name && bare(n.arguments[i])?.type === 'Identifier' && this.isCaught(bare(n.arguments[i]).name, [...path, n])) || kids(n).some((k) => find(k, [...path, n]));
      return !!program && find(program, []) && (f === file || this.fn(f, name) === fn);
    });
  }

  // reply(res, 'No such order') into (res, error) => res.json({ error }): a
  // parameter that shares its name with what is caught elsewhere in the file.
  // true where every call gives a text written here, a text where none was seen
  // to give an error, null where one does or where no call was found.
  handedIn(file, program, path, name, fn) {
    const at = path.lastIndexOf(fn);
    const called = fn.id?.name ?? (path[at - 1]?.type === 'VariableDeclarator' ? path[at - 1].id.name : null);
    const i = fn.params.findIndex((p) => p.name === name);
    if (!called || i < 0) return null;
    if (writtenByAll(program, path, name)) return true;
    let calls = 0;
    const filled = (p, of) => some(p, (w) => w.type === 'VariableDeclarator' && names(w.id).includes(of) && !!w.init && errorIn(w.init) || w.type === 'AssignmentExpression' && names(w.left).includes(of) && errorIn(w.right));
    for (const f of this.files) {
      if (!this.text(f).includes(called)) continue;
      const p = this.program(f);
      if (!p) return null;
      const gives = some(p, (n) => {
        if (!isCall(n) || (bare(n.callee).name ?? bare(n.callee).property?.name) !== called || f !== file && this.called(f, bare(n.callee)).fn !== fn) return false;
        calls++;
        return n.arguments.slice(0, i + 1).some((a) => a.type === 'SpreadElement') || !!n.arguments[i] && (errorIn(n.arguments[i]) || some(n.arguments[i], (w) => w.type === 'Identifier' && filled(p, w.name)));
      });
      if (gives) return null;
    }
    return calls ? `it is what ${called}() is handed as ${name}, and no call was seen to hand it a caught error` : null;
  }

  // The same of a name that stands at a place, where it is a parameter.
  handedOver(file, at, name) {
    const program = this.program(file);
    const path = program ? pathTo(program, at) : [];
    const b = this.bound(name, path, -1);
    const got = b?.how === 'param' ? this.handedIn(file, program, path, name, b.node) : null;
    if (got !== true) return got;
    // A template may hold the error under another name: only whole words settle it.
    const called = b.node.id?.name ?? path[path.lastIndexOf(b.node) - 1].id.name;
    const i = b.node.params.findIndex((p) => p.name === name);
    const word = (n) => /^(?:String|Numeric)Literal$/.test(bare(n)?.type ?? '') || bare(n)?.type === 'TemplateLiteral' && !bare(n).expressions.length;
    return some(program, (n) => isCall(n) && bare(n.callee).name === called && !word(n.arguments[i])) ? `it is what ${called}() is handed as ${name}, and what the texts put together for it hold was not followed` : true;
  }

  isCaught(name, path) {
    for (let i = path.length - 1; i >= 0; i--) {
      const n = path[i];
      if (n.type === 'CatchClause' && names(n.param).includes(name)) return true;
      if (isFn(n) && n.params.some((p) => names(p).includes(name))) return isCall(path[i - 1]) && bare(path[i - 1].callee).property?.name === 'catch';
    }
    return false;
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
    if (b?.how === 'inner' || b?.how === 'each') {
      if (!caught.has(n.name) || onlyAsked(path)) return undefined;
      const by = b.how === 'inner' ? bare(path[path.lastIndexOf(b.node) - 1]?.callee)?.property?.name : 'map';
      return /^(?:map|flatMap|filter|forEach|reduce|find|some|every)$/.test(by ?? '') ? `${n.name} is each of a list, and whether the project wrote what they say was not seen` : `${n.name} is what ${by ? `${by}()` : 'a call'} hands to the function there, and what that says was not seen`;
    }
    if (b?.how === 'var') {
      if (seen.has(b.d)) return undefined;
      seen.add(b.d);
      if (b.d.id.type !== 'Identifier') {
        const init = bare(b.d.init);
        if (init?.type === 'Identifier' && init.name !== n.name && caught.has(init.name)) return onlyAsked(path) ? undefined : this.one(asked, pathTo(program, init.start), init.start);
        if (!caught.has(n.name)) return undefined;
        if (onlyAsked(path)) return true;
        const call = isCall(init) ? this.text(file).slice(init.start, init.end) : '';
        if (call && !/supabase|\.(?:from|rpc|query|execute|auth)\b|\b(?:db|sql|prisma|client)\b/i.test(call)) return `it is what ${bare(init.callee).name ?? bare(init.callee).property?.name ?? 'a call'}() gave back as ${n.name}, and whether the project wrote that text was not seen`;
      } else return this.filled(asked, path, from, b);
    }
    if (!caught.has(n.name)) return undefined;
    if (onlyAsked(path) || justWritten(path, n.name)) return true;
    let doubt = b?.how === 'param' ? this.handedIn(file, program, path, n.name, b.node) : null;
    if (doubt === true) return true;
    for (let i = path.length - 1; i > 0 && path[i].start >= from; i--) {
      const call = path[i - 1];
      if (!isCall(call) || call.start < from || !call.arguments.includes(path[i]) || path[i] !== n && !(isMember(path[i]) && path[i].object === n)) continue;
      const callee = bare(call.callee);
      const { fn, lost } = this.called(file, callee);
      const gives = fn && this.gives(fn, call.arguments.indexOf(path[i]));
      if (lost) doubt = `what ${lost}() makes of it was not read`;
      if (gives === 'none') return true;
      if (gives === 'some') doubt = `${callee.name}() has fixed text for most errors and repeats the ones it picks out, and whether the project wrote those was not seen`;
    }
    const part = partOf(path);
    const own = this.own(asked, path, part);
    if (own === true || own?.sure) return own === true ? true : own.sure;
    return (typeof own === 'string' ? own : null) ?? doubt ?? (part === 'stack' ? null : this.picked(path, n.name)) ?? (part === 'stack' ? null : this.chosen(program, path, new Set([n.name])) ?? this.checking(path, n.name) ?? this.passedOn(path, n.name)) ?? this.shown(path, from, asked);
  }

  // upload(req, res, (err) => ...): what a middleware passed on.
  passedOn(path, name) {
    const i = path.findLastIndex((n) => isFn(n) && n.params[0]?.name === name);
    const call = path[i - 1];
    return i > 0 && isCall(call) && call.arguments.length === 3 && call.arguments[2] === path[i] && call.arguments.slice(0, 2).every((a) => /^(?:req|request|res|response)$/.test(bare(a).name ?? '')) ? 'it is what a middleware passed on, and what that says was not seen' : null;
  }

  // A name in what is sent that was given its value before: const said = err.message.
  filled(asked, path, from, b) {
    const { file, program, caught } = asked;
    const n = path.at(-1);
    const others = new Set([...caught].filter((c) => c !== n.name));
    const from2 = [];
    if (b.d.init) for (const u of uses(b.d.init, others)) from2.push([...pathTo(program, b.d.start).filter((q) => q !== b.d.id), ...u.filter((q) => q !== b.d)]);
    const given = from2.length;
    const fill = (w, up) => { if (w.type === 'AssignmentExpression' && w.left.name === n.name && this.bound(n.name, up, from)?.d === b.d) for (const u of uses(w.right, others)) from2.push([...up, w, ...u]); for (const k of kids(w)) fill(k, [...up, w]); };
    fill(program, []);
    if (!from2.length) {
      if (!caught.has(n.name)) return undefined;
      const later = some(program, (w) => w.type === 'AssignmentExpression' && names(w.left).includes(n.name) && !written(w.right) || /^For(?:Of|In)Statement$/.test(w.type) && names(w.left).includes(n.name));
      return !later && b.d.init && !some(b.d.init, (w) => isCall(w) || isMember(w)) ? true : onlyAsked(path) ? true : `${n.name} is what a call gave back or was filled further on, and whether the project wrote that text was not seen`;
    }
    if (onlyAsked(path)) return undefined;
    // if (err instanceof Refused) send(said): safe where each value said can
    // hold is of an error that was tested, or where said is the error itself.
    const same = (name) => !some(program, (w) => w.type === 'AssignmentExpression' && names(w.left).includes(name));
    const source = (u) => (this.classes(path, u.at(-1).name).size && same(u.at(-1).name) && this.bound(u.at(-1).name, u, -1)?.node === this.bound(u.at(-1).name, path, -1)?.node ? this.own(asked, path, partOf(u), u.at(-1).name) : false);
    const all = this.classes(path, n.name).size ? [this.own(asked, path, partOf(path))] : from2.map(source);
    if (all.every((v) => v === true || v?.sure)) return all.find((v) => v?.sure)?.sure ?? true;
    const fixed = some(program, (w) => w.type === 'IfStatement' && w.start > b.d.start && this.mode(file, program, w.test) && some(w.consequent, (q) => q.type === 'AssignmentExpression' && q.left.name === n.name && !uses(q.right, others).length));
    const said = from2.map((u) => this.one(asked, u, given ? b.d.init.start : u.find((q) => q.type === 'AssignmentExpression')?.right.start ?? from)).filter((v) => v !== undefined);
    return said.includes(null) ? (fixed ? IN_PART : this.chosen(program, path, others) ?? this.shown(path, from, asked)) : said.find((v) => typeof v === 'string') ?? (said.length ? true : undefined);
  }

  // Whether what is read of an error is the project's own text where it is sent:
  // true, { sure } with a doubt that settles it, a text, or false.
  own(asked, path, part, name = path.at(-1).name) {
    const own = ownError(asked.program, path.at(-1).start, name, this.wrapped([...this.classes(path, name).keys()]), [], null, undefined, part);
    if (own !== true) return own;
    const unsure = [...this.classes(path, name).keys()].find((c) => !/^(?:(?:Type|Syntax|Reference|Range|Eval|URI|Aggregate)?Error)$/.test(c) && this.wraps.get(c) === 'maybe');
    const doubt = this.foreign(asked, path, name) ?? (unsure ? `${unsure} is raised with a text that is handed to it, and whether that is ever another error's was not seen` : null);
    return doubt ? { sure: doubt } : true;
  }

  // The classes an error is tested to be of, on the way to where it is sent,
  // each with the name it is reached by: jwt of jwt.TokenExpiredError.
  classes(path, name) {
    const out = new Map();
    for (const n of path) for (const t of [n.test, ...(Array.isArray(n.body) ? n.body.map((s) => s.test) : [])]) if (t) some(t, (w) => { if (w.type === 'BinaryExpression' && w.operator === 'instanceof' && bare(w.left).name === name) { const c = bare(w.right); const of = c.name ?? c.property?.name; if (of) out.set(of, isMember(c) ? bare(c.object).name : of); } return false; });
    return out;
  }

  // A class of a package's, whose words nobody here wrote.
  foreign({ file, program }, path, name) {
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

  // Whether a test asks what the server runs as.
  mode(file, program, t) {
    const asks = (q) => some(q, (w) => isMember(w) && /^(?:NODE|APP)_ENV$/.test(w.property.name ?? ''));
    return asks(t) || some(t, (w) => {
      if (w.type !== 'Identifier' || !/prod|dev/i.test(w.name)) return false;
      const b = this.bound(w.name, pathTo(program, w.start), -1);
      if (b) return b.how === 'var' && !!b.d.init && asks(b.d.init);
      const by = program.body.find((q) => q.type === 'ImportDeclaration' && q.specifiers.some((one) => one.local.name === w.name));
      const to = by && this.resolve(file, by.source.value).file;
      const from = to && this.program(to);
      return !!from && some(from, (q) => q.type === 'VariableDeclarator' && q.id.name === w.name && !!q.init && asks(q.init));
    });
  }

  // isProduction && status >= 500 ? 'Something broke' : err.message
  shown(path, from, { file, program }) {
    return path.some((n, i) => n.start >= from && (n.type === 'ConditionalExpression' && path[i + 1] !== n.test || n.type === 'LogicalExpression' && path[i + 1] === n.right) && this.mode(file, program, n.test ?? n.left)) ? IN_PART : null;
  }

  // status >= 500 ? 'Something broke' : err.message, and the project's own text:
  // if (message.includes('not found')).
  chosen(program, path, errors) {
    let word = null;
    const init = (n) => { const q = bare(n); if (q?.type !== 'Identifier' || errors.has(q.name)) return q; const b = this.bound(q.name, pathTo(program, q.start), -1); return b?.how === 'var' && b.d.id.type === 'Identifier' && b.d.init ? bare(b.d.init) : q; };
    const has = (n, field, depth = 0) => some(n, (w) => isMember(w) && field.test(w.property.name ?? '') && errors.has(bare(w.object).name) || depth < 3 && w.type === 'Identifier' && !errors.has(w.name) && init(w) !== w && has(init(w), field, depth + 1));
    const says = (n, yes, depth = 0) => {
      const t = init(n);
      if (!t || depth > 6) return false;
      if (t.type === 'UnaryExpression' && t.operator === '!') return says(t.argument, !yes, depth + 1);
      if (t.type === 'LogicalExpression') return (t.operator === '&&') === yes ? says(t.left, yes, depth + 1) || says(t.right, yes, depth + 1) : says(t.left, yes, depth + 1) && says(t.right, yes, depth + 1);
      if (isMember(t)) return yes && STATUS.test(t.property.name ?? '') && errors.has(bare(t.object).name);
      if (t.type === 'BinaryExpression' && t.right.type === 'NumericLiteral' && t.right.value >= 400 && t.right.value <= 500) return (/^>=?$/.test(t.operator) && !yes || /^<=?$/.test(t.operator) && yes) && has(t.left, STATUS);
      if (yes && isCall(t) && bare(t.callee).property?.name === 'includes' && t.arguments[0]?.type === 'StringLiteral' && has(bare(t.callee).object, /^message$/) && this.raises(t.arguments[0].value)) { word = t.arguments[0].value; return true; }
      return false;
    };
    for (let i = path.length - 2; i >= 0 && !(path[i].type === 'CatchClause' || isFn(path[i])); i--) {
      const [n, next] = [path[i], path[i + 1]];
      const met = ['IfStatement', 'ConditionalExpression'].includes(n.type) && next !== n.test ? says(n.test, next === n.consequent)
        : n.type === 'LogicalExpression' && next === n.right ? says(n.left, n.operator === '&&')
        : Array.isArray(n.body) && n.body.slice(0, Math.max(0, n.body.indexOf(next))).some((s) => s.type === 'IfStatement' && !s.alternate && leaves(s.consequent) && says(s.test, false));
      if (met) return word ? `only an error that says "${word}" gets here, which the project raises itself, and whether another can say it too was not seen` : 'only an error that carries a status of its own gets here, and whether the project raised every one of those was not seen';
    }
    return null;
  }

  // Whether the project raises an error with these words.
  raises(words) {
    const at = (t) => { for (let i = t.indexOf(words); i >= 0; i = t.indexOf(words, i + 1)) if (/\bnew\s+\w*(?:Error|Exception)\s*\([^;]*$/.test(t.slice(Math.max(0, i - 160), i))) return true; return false; };
    return this.files.some((f) => at(this.text(f)));
  }

  // try { event = stripe.webhooks.constructEvent(...) }: a check of a signature
  // that says it did not match, where nothing else that is waited for can fail.
  checking(path, name) {
    const i = path.findLastIndex((n) => n.type === 'CatchClause' && n.param?.name === name);
    const tried = i > 0 ? path[i - 1].block : null;
    if (!tried) return null;
    const called = (n) => bare(n?.callee)?.property?.name ?? bare(n?.callee)?.name;
    const waits = (n) => n.type === 'AwaitExpression' && !(isCall(bare(n.argument)) && /^(?:text|arrayBuffer|headers|constructEventAsync)$/.test(called(bare(n.argument)) ?? '')) || !isFn(n) && kids(n).some(waits);
    return some(tried, (n) => isCall(n) && /^constructEvent(?:Async)?$/.test(called(n) ?? '')) && !waits(tried) ? 'it is mostly what a check of a signature says, and whether more than that can fail here was not seen' : null;
  }

  // The same, for an answer whose text was judged elsewhere.
  reach(file, at) { const program = this.program(file); return program && this.around({ file, program }, pathTo(program, at)); }

  // Code that is shown or copied from, and is no part of what runs: it brings in
  // nothing, nothing brings it in, and it calls on names it does not have.
  loose(file, program) {
    if (/\b(?:import|require)\b/.test(this.text(file)) || this.imported(file)) return null;
    const has = new Set();
    some(program, (n) => { for (const k of [...(n.params ?? []), n.id, n.param]) if (k && /Identifier|Pattern|RestElement/.test(k.type)) for (const name of names(k)) has.add(name); return false; });
    let lacks = null;
    const visit = (n) => { if (isMember(n) && n.object.type === 'Identifier' && !has.has(n.object.name) && !(n.object.name in globalThis) && !/^(?:window|document|self|Deno|Bun|module|exports|process|env|context|event|arguments)$/.test(n.object.name)) lacks ??= n.object.name; for (const k of kids(n)) visit(k); };
    visit(program);
    return lacks && `the file uses ${lacks} and brings in nothing, so it cannot run as it is`;
  }

  // Who can get as far as this answer.
  around({ file, program }, path) {
    const loose = this.loose(file, program);
    if (loose) return loose;
    if (path.some((n) => (n.type === 'ObjectMethod' || n.type === 'ObjectProperty') && /^configure(?:Preview)?Server$/.test(n.key?.name ?? ''))) return 'by its name it is part of the development server of Vite, and that only that runs it was not followed';
    // function serve(req, res) {}, which only a configureServer() in the same file calls.
    const fn = path.find((n, i) => n.type === 'FunctionDeclaration' && n.id && path[i - 1]?.type === 'Program');
    if (fn) {
      const calls = [];
      let more = false;
      const visit = (n, at) => { const way = [...at, n]; if (n.type === 'Identifier' && n.name === fn.id.name && n !== fn.id && reads(n, at.at(-1))) { if (isCall(at.at(-1)) && at.at(-1).callee === n) calls.push(way); else more = true; } for (const k of kids(n)) visit(k, way); };
      visit(program, []);
      if (calls.length && !more && calls.every((way) => way.some((n) => (n.type === 'ObjectMethod' || n.type === 'ObjectProperty') && /^configure(?:Preview)?Server$/.test(n.key?.name ?? '')))) return `only configureServer() calls ${fn.id.name}(), which by its name is for the development server of Vite, and that only that runs it was not followed`;
    }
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
        const roles = isCall(w) && /^(?:require|assert|ensure|check)\w*Roles?$/.test(bare(w.callee).name ?? '') ? w.arguments.flatMap((a) => (a.type === 'ArrayExpression' ? a.elements : [a])).filter((a) => a?.type === 'StringLiteral') : [];
        if (isCall(w) && ADMIN.test(bare(w.callee).name ?? '') || roles.length && roles.every((a) => /^(?:super_?)?admin$/i.test(a.value))) by = `${bare(w.callee).name}() is asked first, so only an administrator reads it`;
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

  bound(name, path, from) { return boundIn(name, path, from); }
}
