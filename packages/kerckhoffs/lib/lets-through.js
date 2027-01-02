// What a check that was seen to refuse turns on, and where it lets a request on: the two places
// that settle whether it holds. Said, never judged.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { within } from './env.js';
import { decode } from './isolate.js';
import { parseText } from './parse.js';
import { bare, children } from './flow.js';
import { SPOOFABLE } from './limits.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class)Method$/.test(n.type);
// A key written out in the code would stand in the condition that compares with it.
const LITERAL = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
// A quote left over means that the pairs were not read right.
const mayBeKey = (text) => /['"`]/.test(text.replace(LITERAL, '')) || (text.match(LITERAL) ?? []).some((q) => q.length >= 14 || /\d/.test(q));
export const HIDDEN = "a part of the line isn't shown, because it looks like a key";

const programs = new Map();
export function read(root, file) {
  const key = join(root, file);
  if (!programs.has(key)) { let p = null; try { if (within(root, key)) { const text = decode(readFileSync(key)); p = { text, program: parseText(file, text) }; } } catch {} programs.set(key, p); }
  return programs.get(key);
}
export const forgetRead = () => programs.clear();

export function letsThrough(root, file, line) {
  const it = read(root, file);
  if (!it) return null;
  let way = null;
  let call = null;
  const find = (n, up) => {
    if (!n.loc || n.loc.start.line > line || n.loc.end.line < line) { if (n.loc) return; }
    if (LEAVES.test(n.type) && n.loc.start.line === line) { way ??= [...up, n]; return; }
    if (/^(?:Call|Await)Expression$/.test(n.type) && n.loc.start.line === line) call ??= [...up, n];
    for (const c of children(n)) find(c, [...up, n]);
  };
  find(it.program, []);
  way ??= call;
  if (!way) return null;
  const k = way.findLastIndex(isFn);
  if (k < 0) return null;
  const fn = way[k];
  const ifs = way.slice(k + 1).flatMap((n, j, all) => (n.type === 'IfStatement' && all[j + 1] === n.consequent ? [n] : []));
  const at = ifs.at(-1);
  const test = at?.test;
  const cond = test && short(it.text, test);
  const next = bare(fn.params.at(-1));
  const on = new Map();
  if (next?.type === 'Identifier' && fn.params.length > 1) {
    const look = (n, up) => {
      if (n !== fn && isFn(n) && n.params.some((p) => bare(p)?.name === next.name)) return;
      if (n.type === 'CallExpression' && bare(n.callee)?.name === next.name && !n.arguments.length) on.set(n.loc.start.line, { line: n.loc.start.line, after: !!at && ifs.length === 1 && comesAfter(at, n, up, way), where: whereOf(it.text, n, up) });
      for (const c of children(n)) look(c, [...up, n]);
    };
    look(fn, []);
  }
  const ways = [...on.values()].sort((a, b) => a.line - b.line);
  return { cond, hidden: !!test && !cond && keyIn(it.text, test), on: ways.map((w) => w.line), ways, from: cond ? filledAt(fn, test, at) : null, fields: test ? fieldsOf(fn, test, at) : null, set: test ? setBy(it, test) : null, ends: !at || endsThere(at, way) };
}

// A function that a route calls, in its own file or in one it imports, which turns away a number of this name by how large it is: itself,
// or one that it hands the number to. Null where none was found.
const SIZE = (name) => new RegExp(`(?:^|[^\\w$.])(?:[\\w$]+\\??\\.)*${name.replace(/\$/g, '\\$')}\\s*(?:<|>)|(?:<|>)=?\\s*(?:[\\w$]+\\??\\.)*${name.replace(/\$/g, '\\$')}(?![\\w$])`);
export function sizedBy(root, file, line, name) {
  const it = read(root, file);
  if (!it) return null;
  // The handler: the innermost function that is handed to a call with a path before it. Never the whole of a plugin.
  let fn = null;
  const find = (n) => {
    if (isCall(n) && /^(?:get|post|put|patch|delete|all|on)$/.test(nameOf(n) ?? '') && /^(?:String|Template)Literal$/.test(n.arguments[0]?.type ?? '')) for (const a of n.arguments.slice(1)) { const f = bare(a).type === 'Identifier' ? onlyHere(it.program, bare(a).name) : bare(a); if (f && isFn(f) && f.loc.start.line <= line && line <= f.loc.end.line) fn = f; }
    for (const c of children(n)) find(c);
  };
  find(it.program);
  if (!fn) return null;
  const called = [];
  const look = (n) => { if (isCall(n) && bare(n.callee).type === 'Identifier' && n.loc.start.line <= line) called.push({ name: bare(n.callee).name, line: n.loc.start.line }); for (const c of children(n)) look(c); };
  look(fn.body);
  for (const c of called) {
    const at = importedFrom(root, file, it.program, c.name) ?? file;
    const fn = onlyHere(read(root, at).program, c.name);
    if (!fn) continue;
    const asks = (f, field) => conditionsAt(root, at, f.loc.start.line, true).asks.find((a) => a.does === 'refuses' && a.said && SIZE(field).test(a.said));
    const own = asks(fn, name);
    if (own) return { by: c.name, calledAt: c.line, file: at, line: own.line, said: own.said };
    // linePrice(line) calls quantity(line.quantity), whose own name for it may be another.
    let found = null;
    const on = (f, left) => {
      const see = (n) => {
        if (found) return;
        const g = isCall(n) && bare(n.callee).type === 'Identifier' ? onlyHere(read(root, at).program, bare(n.callee).name) : null;
        if (g && g !== f) n.arguments.forEach((a, i) => {
          const given = bare(a);
          const last = /MemberExpression$/.test(given.type) && !given.computed ? given.property.name : given.type === 'Identifier' ? given.name : null;
          const as = g.params[i] && (g.params[i].type === 'Identifier' ? g.params[i].name : null);
          const ask = last === name && as ? asks(g, as) : null;
          if (ask && !found) found = { by: c.name, calledAt: c.line, file: at, line: ask.line, said: ask.said };
        });
        if (g && g !== f && left && !found) on(g, left - 1);
        for (const c of children(n)) see(c);
      };
      see(f.body);
    };
    on(fn, 2);
    if (found) return found;
  }
  return null;
}
// The private field of a class that a line fills, where nothing in the class puts anything into it after that or hands
// the whole of it out. Null where that can't be told.
export function keptIn(root, file, line) {
  const it = read(root, file);
  let cls = null;
  const find = (n) => { if (/^Class(?:Declaration|Expression)$/.test(n.type) && n.loc.start.line <= line && line <= n.loc.end.line) cls = n; for (const c of children(n)) find(c); };
  if (it) find(it.program);
  if (!cls) return null;
  const mine = (n) => /MemberExpression$/.test(n.type) && bare(n.object).type === 'ThisExpression' && !n.computed;
  let name = null;
  let given = null;
  const fills = (n, inMaker) => {
    if (inMaker && n.type === 'AssignmentExpression' && mine(n.left) && n.loc.start.line <= line && line <= n.loc.end.line) { name = n.left.property.name ?? n.left.property.id?.name; given = n.right; }
    for (const c of children(n)) fills(c, inMaker || n.type === 'ClassMethod' && n.kind === 'constructor');
  };
  fills(cls, false);
  const field = name && cls.body.body.find((m) => /Property$/.test(m.type) && (m.key.name ?? m.key.id?.name) === name);
  if (!field || !field.readonly || field.accessibility !== 'private' && field.type !== 'ClassPrivateProperty') return null;
  let wrote = 0;
  let loose = false;
  const look = (n, up) => {
    if (n.type === 'ThisExpression') {
      const over = up.at(-1);
      if (!/MemberExpression$/.test(over?.type ?? '') || over.object !== n || over.computed) { loose = true; return; }
      if ((over.property.name ?? over.property.id?.name) !== name) return;
      const next = up.at(-2);
      if (next?.type === 'AssignmentExpression' && next.left === over) { wrote++; return; }
      // Read by a key and no further: what is done with more of it, or with the whole, isn't followed.
      if (!/MemberExpression$/.test(next?.type ?? '') || next.object !== over || up.at(-3)?.type !== 'ReturnStatement') loose = true;
    }
    for (const c of children(n)) look(c, [...up, n]);
  };
  for (const m of cls.body.body) look(m, []);
  if (loose || wrote !== 1) return null;
  // Settings are written by whoever starts the app, and not in its code.
  const settings = (n) => /MemberExpression$/.test(n.type) && !n.computed && n.property.name === 'env' && /^(?:process|Bun)$/.test(bare(n.object).name ?? '') || children(n).some(settings);
  return { name, of: cls.id?.name ?? 'a class', settings: settings(given) };
}
// Where a function of this name stands, what it catches itself and what can still throw out of it, as a clause
// of a sentence. Empty where two could be meant.
const nameOf = (n) => { const c = bare(n.callee); return c.type === 'Identifier' ? c.name : /MemberExpression$/.test(c.type) && !c.computed ? c.property.name : null; };
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const QUIET = /^(?:log|error|warn|info|debug)$/;
// The one function of this name in a file, where it is written there once.
function onlyHere(program, name) {
  const found = [];
  const look = (n) => { const key = n.key ?? n.id; const fn = isFn(n) ? n : isFn(n.init ?? n.value ?? {}) ? n.init ?? n.value : null; if (fn && key?.name === name) found.push(fn); for (const c of children(n)) look(c); };
  look(program);
  const fns = [...new Set(found)];
  return fns.length === 1 ? fns[0] : null;
}
// Whether the whole of a function stands in one try, and nothing in its catch can go wrong but a line in the log.
function catchesAll(fn) {
  const body = fn?.body?.type === 'BlockStatement' ? fn.body.body : [];
  if (!fn?.async || fn.generator || fn.params.some((p) => p.type !== 'Identifier') || body.length !== 1 || body[0].type !== 'TryStatement' || !body[0].handler || body[0].finalizer) return false;
  let loose = false;
  const inTry = (n) => { if (isFn(n)) return; if (n.type === 'ReturnStatement' && n.argument && handedBack(n.argument).length) loose = true; for (const c of children(n)) inTry(c); };
  const inCatch = (n) => { if (/^(?:Throw|Await|New|Yield)/.test(n.type) || isCall(n) && !(QUIET.test(nameOf(n) ?? '') && bare(bare(n.callee).object ?? {})?.name === 'console')) loose = true; for (const c of children(n)) inCatch(c); };
  inTry(body[0].block);
  inCatch(body[0].handler.body);
  return !loose;
}
// Where the value of a name comes from, step by step through the consts of its function, as a sentence. Empty where it
// is written more than once or its line may hold a key.
// A value that is only asked for with something of the request, as a session is, is not what the request brings.
const BROUGHT = /^(?:req|request|ctx\.req|c\.req)\??\.(?:headers?|query|param|params|body|json|cookies?|formData|parseBody)\b/;
const WITH = ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.js'];
function importedFrom(root, file, program, name) {
  let from = null;
  for (const n of program.body ?? []) if (n.type === 'ImportDeclaration' && /^\.\.?\//.test(n.source.value)) for (const s of n.specifiers) if (s.type === 'ImportSpecifier' && s.local.name === name && s.imported.name === name) from = n.source.value;
  const base = from && join(dirname(file), from);
  if (!from) return null;
  return [base, base.replace(/\.[cm]?js$/, '')].flatMap((b) => WITH.map((e) => b + e)).find((f) => !f.startsWith('..') && /\.[cm]?[jt]sx?$/.test(f) && read(root, f)) ?? null;
}
// What a function that is imported from beside this file, or written in it, gives back, where it gives back one thing.
function givesBack(root, file, program, name) {
  const at = importedFrom(root, file, program, name) ?? file;
  const it = read(root, at);
  const fn = it && onlyHere(it.program, name);
  if (!fn) return '';
  const backs = [];
  const look = (n) => { if (n !== fn && isFn(n)) return; if (n.type === 'ReturnStatement') backs.push(n.argument); for (const c of children(n)) look(c); };
  look(fn);
  const back = fn.body.type !== 'BlockStatement' ? fn.body : backs.length === 1 ? backs[0] : null;
  const said = back && short(it.text, back);
  return said ? `; ${name}() at ${at}:${fn.loc.start.line} gives back \`${said}\`` : `; ${name}() is at ${at}:${fn.loc.start.line}`;
}
export function comesFrom(root, file, line, name, left = 3) {
  const it = read(root, file);
  let fn = null;
  const find = (n) => { if (isFn(n) && n.loc.start.line <= line && line <= n.loc.end.line) fn = n; for (const c of children(n)) find(c); };
  if (it) find(it.program);
  const steps = [];
  let brought = false;
  let gives = '';
  for (let at = name; fn && at && left--;) {
    const made = [];
    const look = (n) => {
      if (n.type === 'VariableDeclarator' && n.init) for (const key of n.id.type === 'Identifier' ? [n.id.name] : n.id.type === 'ObjectPattern' ? n.id.properties.map((p) => bare(p.value)?.name) : []) if (key === at) made.push(n);
      if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === at) made.push(n, n);
      for (const c of children(n)) look(c);
    };
    look(fn);
    if (made.length !== 1 || made[0].loc.start.line > line) break;
    const q = bare(made[0].init);
    const said = short(it.text, q);
    if (!said) break;
    steps.push(`\`${at}\` is ${made[0].id.type === 'Identifier' ? '' : 'taken out of '}\`${said}\` (line ${q.loc.start.line})`);
    brought = BROUGHT.test(said) && (/MemberExpression$/.test(q.type) || isCall(q));
    const call = bare(q.type === 'AwaitExpression' ? q.argument : q);
    // The text of a query that stands in a name of its own.
    for (const a of isCall(call) ? call.arguments : []) if (a.type === 'Identifier') {
      const made = [];
      const see = (n) => { if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.id.name === a.name && n.init) made.push(n.init); if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === a.name) made.push(null); for (const c of children(n)) see(c); };
      see(fn);
      const text = made.length === 1 && made[0] && bare(made[0]).type === 'StringLiteral' ? made[0].value : null;
      if (text && /^\s*select\b/i.test(text) && text.length <= 120 && !/['"`]/.test(text) && !ACTS.test(text.replace(/\s+/g, ' ')) && !text.split(/[^\w-]+/).some((w) => w.length >= 14 && /\d/.test(w))) steps.push(`\`${a.name}\` is \`${text.trim().replace(/\s+/g, ' ')}\``);
    }
    let root_ = call;
    while (/MemberExpression$/.test(root_.type)) root_ = bare(root_.object);
    at = root_.type === 'Identifier' ? root_.name : null;
    if (isCall(call) && bare(call.callee).type === 'Identifier') { gives = givesBack(root, file, it.program, bare(call.callee).name); break; }
  }
  if (!steps.length) return '';
  return ` ${steps.join(', and ')}${brought ? ', which the request itself brings' : gives}.`;
}
const handedBack = (n) => { const q = bare(n); return q.type === 'ConditionalExpression' ? [...handedBack(q.consequent), ...handedBack(q.alternate)] : q.type === 'LogicalExpression' ? [...handedBack(q.left), ...handedBack(q.right)] : q.type === 'SequenceExpression' ? handedBack(q.expressions.at(-1)) : isCall(q) ? [q] : []; };
export function holdsOwn(root, files, name) {
  const found = [];
  for (const file of files) {
    const it = read(root, file);
    if (!it?.text.includes(name)) continue;
    const look = (n) => {
      const key = n.key ?? n.id;
      const fn = isFn(n) ? n : isFn(n.init ?? n.value ?? {}) ? n.init ?? n.value : null;
      if (fn && key?.name === name) found.push({ file, fn });
      for (const c of children(n)) look(c);
    };
    look(it.program);
  }
  const fns = [...new Map(found.map((q) => [q.fn, q])).values()];
  if (fns.length !== 1) return '';
  const [{ file, fn }] = fns;
  const caught = [];
  const past = [];
  const look = (n, held) => {
    if (n !== fn && isFn(n)) return;
    if (n.type === 'TryStatement' && n.handler) { caught.push(n); look(n.block, true); look(n.handler, held); if (n.finalizer) look(n.finalizer, held); return; }
    const line = n.loc.start.line;
    if (!held && n.type === 'ThrowStatement') past.push(`throws at line ${line}`);
    if (!held && n.type === 'ForOfStatement' && n.await) past.push(`waits for something at line ${line}`);
    if (!held && n.type === 'AwaitExpression') {
      const of = bare(n.argument);
      const name = isCall(of) ? nameOf(of) : null;
      const inner = isCall(of) && bare(of.callee).type === 'Identifier' ? onlyHere(read(root, file).program, name) : null;
      past.push(`waits for ${name ? `${name}()` : 'something'} at line ${line}${catchesAll(inner) ? `, which catches all that goes wrong in it itself (line ${inner.loc.start.line})` : ''}`);
      for (const c of isCall(of) ? children(of) : [of]) look(c, held);
      return;
    }
    // A catch never sees what goes wrong in a promise that is handed back without a wait.
    if (n.type === 'ReturnStatement' && n.argument && held) for (const c of handedBack(n.argument)) past.push(`hands back ${nameOf(c) ?? 'a call'}() without waiting for it at line ${c.loc.start.line}`);
    if (!held && (isCall(n) || n.type === 'NewExpression') && !(nameOf(n) && QUIET.test(nameOf(n)))) past.push(`calls ${nameOf(n) ?? 'something'}${nameOf(n) ? '()' : ''} at line ${line}`);
    for (const c of children(n)) look(c, held);
  };
  look(fn, false);
  const at = `${name}() is at ${file}:${fn.loc.start.line}`;
  if (!caught.length) return ` (${at})`;
  const lines = caught.slice(0, 3).map(({ block: { loc } }) => (loc.start.line === loc.end.line ? `line ${loc.start.line}` : `lines ${loc.start.line} to ${loc.end.line}`)).join(' and ');
  return ` (${at}, and catches what goes wrong in ${lines} itself${past.length ? `; outside of that it ${past.slice(0, 3).join(', ')}${past.length > 3 ? ` and ${past.length - 3} more` : ''}` : ', with no call, no wait and no throw outside of that'})`;
}
// The pieces that a function puts into the markup it gives back, and which of them go through none of the
// functions named as an escape. What it gives back is followed from its return through the names of its own;
// whatever was not followed counts as a piece that goes through none.
export function piecesOf(fn, text, escapes) {
  let all = 0;
  const loose = [];
  const seen = new Set();
  const open = (q) => { all++; loose.push({ said: short(text, q) ?? 'a longer piece', line: q.loc.start.line }); };
  const walk = (n, see) => { see(n); for (const c of children(n)) walk(c, see); };
  const returned = (f) => { if (f.body.type !== 'BlockStatement') return [f.body]; const out = []; const look = (n) => { if (n !== f && isFn(n)) return; if (n.type === 'ReturnStatement' && n.argument) out.push(n.argument); for (const c of children(n)) look(c); }; look(f.body); return out; };
  const ofName = (q) => {
    if (seen.has(q.name)) return;
    seen.add(q.name);
    const put = [];
    let list = false;
    let made = 0;
    let uses = 0;
    let known = 0;
    const own = (n) => n?.type === 'Identifier' && n.name === q.name;
    walk(fn, (n) => {
      if (own(n)) uses++;
      if (n.type === 'VariableDeclarator' && own(n.id)) { made++; known++; if (n.init) { put.push(n.init); list ||= bare(n.init).type === 'ArrayExpression'; } }
      if (n.type === 'AssignmentExpression' && own(n.left)) { known++; put.push(n.right); }
      if (isCall(n) && own(bare(n.callee).object)) { const name = nameOf(n); if (/^(?:push|unshift)$/.test(name ?? '')) { known++; put.push(...n.arguments); } else if (name === 'join') known++; }
      if (n.type === 'ReturnStatement' && n.argument && own(bare(n.argument))) known++;
    });
    // A list can be filled by whoever else it is handed to.
    if (!made || list && uses > known) return open(q);
    put.forEach((n) => piece(n, q.name));
  };
  const piece = (n, self = null) => {
    const q = bare(n);
    if (q.type === 'TemplateLiteral') return q.expressions.forEach((e) => piece(e, self));
    if (/Literal$/.test(q.type)) return;
    if (q.type === 'ConditionalExpression') { piece(q.consequent, self); piece(q.alternate, self); return; }
    if (q.type === 'LogicalExpression') { if (q.operator !== '&&') piece(q.left, self); piece(q.right, self); return; }
    if (q.type === 'BinaryExpression' && q.operator === '+') { piece(q.left, self); piece(q.right, self); return; }
    if (q.type === 'ArrayExpression') { q.elements.filter(Boolean).forEach((e) => piece(e, self)); return; }
    if (q.type === 'Identifier') { if (q.name !== self) ofName(q); return; }
    if (isCall(q)) {
      const name = nameOf(q) ?? '';
      if (escapes.test(name)) { all++; return; }
      const on = bare(bare(q.callee).object ?? q.callee);
      if (name === 'join' && q.arguments.every((a) => a.type === 'StringLiteral')) {
        const row = isCall(on) && nameOf(on) === 'map' && on.arguments.length === 1 && on.arguments[0].type === 'Identifier' ? on.arguments[0].name : null;
        if (row && inner(row)) return;
        if (isCall(on) && nameOf(on) === 'map' && isFn(on.arguments[0] ?? {})) { returned(on.arguments[0]).forEach((e) => piece(e)); return; }
        if (/^(?:Identifier|ArrayExpression)$/.test(on.type)) { piece(on, self); return; }
      }
    }
    if (isCall(q) && bare(q.callee).type === 'Identifier' && inner(name_(q))) return;
    open(q);
  };
  // const row = (m) => `<li>…`, written in the function itself: its pieces are this one's.
  const name_ = (q) => nameOf(q) ?? '';
  const inner = (name) => {
    const f = onlyHere(fn.body, name);
    if (!f || f === fn) return false;
    if (!seen.has(`${name}()`)) { seen.add(`${name}()`); returned(f).forEach((n) => piece(n)); }
    return true;
  };
  const back = returned(fn);
  const markup = /<[a-z/]/i.test(text.slice(fn.start, fn.end));
  if (!back.length || !markup) return null;
  back.forEach((n) => piece(n));
  return all ? { all, loose } : null;
}
// The conditions in the function that starts at a line, in the order they stand, and the functions it calls.
export function conditionsAt(root, file, line, errors = false) {
  const it = read(root, file);
  let fn = null;
  const find = (n) => { if (!fn && isFn(n) && n.loc.start.line === line) fn = n; if (!fn) for (const c of children(n)) find(c); };
  if (it) find(it.program);
  const out = [];
  if (!fn) return { asks: out, calls: [], past: () => [] };
  const calls = new Set();
  const backs = [];
  const look = (n, up) => {
    if (n !== fn && isFn(n)) return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier') calls.add(n.callee.name);
    if (n.type === 'ReturnStatement') backs.push(n);
    if (/^(?:IfStatement|ConditionalExpression)$/.test(n.type)) { const said = short(it.text, n.test); if (said || keyIn(it.text, n.test)) out.push({ said: said ?? '', hidden: !said, node: n, up, about: it.text.slice(n.test.start, n.test.end), line: n.test.loc.start.line }); }
    for (const c of children(n)) look(c, [...up, n]);
  };
  look(fn, []);
  // What each condition does: one turns away, by a throw or by giving nothing back; one is all that lets a value out.
  const nothing = (q) => !q || /^(?:NullLiteral)$/.test(bare(q).type) || bare(q).name === 'undefined';
  // if (ok) return; throw …: an empty return turns nobody away where no other return gives a value.
  const valued = backs.some((r) => !nothing(r.argument));
  const ends = (s) => (s?.type === 'BlockStatement' ? s.body.at(-1) : s);
  // return { error: 'not an amount' }, where another way gives something else back.
  const onlyError = (q) => bare(q).type === 'ObjectExpression' && bare(q).properties.length === 1 && /^errors?$/.test(bare(q).properties[0].key?.name ?? '') && backs.some((r) => r.argument && bare(r.argument).type !== 'NullLiteral' && !(bare(r.argument).type === 'ObjectExpression' && bare(r.argument).properties.length === 1 && /^errors?$/.test(bare(r.argument).properties[0].key?.name ?? '')));
  // if (partly || body.amount !== undefined) { ... }: what is passed by then is a field that was not sent.
  const whereSent = (test, node) => { const q = bare(test); if (q.type === 'LogicalExpression') return q.operator === '||' && (whereSent(q.left, node) || whereSent(q.right, node)); return q.type === 'BinaryExpression' && q.operator === '!==' && bare(q.right).name === 'undefined' && /MemberExpression$/.test(bare(q.left).type) && !bare(q.left).computed && SIZE(bare(q.left).property.name).test(it.text.slice(node.test.start, node.test.end)); };
  const turns = ({ node, up }) => {
    const last = ends(node.consequent);
    const thrown = last?.type === 'ThrowStatement';
    if (!thrown && !(last?.type === 'ReturnStatement' && valued && (nothing(last.argument) || errors && onlyError(last.argument)))) return false;
    // One that stands inside another condition or a loop is not always asked, and a throw may be caught on the spot.
    return up.slice(1).every((u, i, all) => u.type === 'BlockStatement' || errors && u.type === 'IfStatement' && u.consequent === (all[i + 1] ?? node) && whereSent(u.test, node) || u.type === 'TryStatement' && u.block === (all[i + 1] ?? node) && !(thrown && u.handler));
  };
  const only = backs.map((r) => r.argument && bare(r.argument)).filter((q) => q?.type === 'ConditionalExpression' && nothing(q.alternate) && !nothing(q.consequent));
  for (const a of out) a.does = a.node.type === 'IfStatement' && turns(a) ? 'refuses' : only.includes(a.node) ? 'gives' : 'asks';
  // The ways a value gets out without one of these.
  const past = (held) => backs.filter((r) => (!valued || !nothing(r.argument)) && !held.some((a) => a.does === 'gives' ? bare(r.argument) === a.node : a.node.start < r.start && !(r.start >= a.node.start && r.end <= a.node.end))).map((r) => r.loc.start.line);
  return { asks: out, calls: [...calls], past };
}
// What a project wrote goes to a terminal: nothing that such a one acts on, or that turns the order of letters round.
const ACTS = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
export const short = (text, n) => { const said = text.slice(n.start, n.end).replace(/\s+/g, ' '); return said.length <= 120 && !said.includes('`') && !ACTS.test(said) && !mayBeKey(said) ? said : null; };
const keyIn = (text, n) => mayBeKey(text.slice(n.start, n.end));
const LEAVES = /^(?:Return|Throw)Statement$/;
const leaves = (n) => LEAVES.test((n?.type === 'BlockStatement' ? n.body.at(-1) : n)?.type ?? '');
// What answers at once, whatever it is asked. Anything else that nobody waits for may be a promise, which always holds.
const AT_ONCE = /^(?:header|get|includes|has|test|startsWith|endsWith|some|every|Boolean|String|Number|trim|toLowerCase|isArray)$|Sync$/;
function waited(test) {
  let all = true;
  const look = (n, up) => {
    if (n.type === 'CallExpression' && up?.type !== 'AwaitExpression') { const c = bare(n.callee); if (!AT_ONCE.test(c?.type === 'Identifier' ? c.name : c?.property?.name ?? '')) all = false; }
    for (const c of children(n)) look(c, n);
  };
  look(test, null);
  return all;
}
// Whether a way on is come to only past the refusal: that one leaves, stands by itself in a block, and the way on
// stands later in the same block.
function comesAfter(at, n, up, way) {
  const block = way[way.indexOf(at) - 1];
  return !at.alternate && leaves(at.consequent) && waited(at.test) && block?.type === 'BlockStatement' && up.includes(block) && n.start > at.end;
}
// Every condition a place stands under, the outermost first, and what a name alone in one of them is.
function whereOf(text, n, up) {
  const fn = up.find(isFn);
  const all = [];
  for (const [k, u] of up.entries()) {
    if (u.type !== 'IfStatement') continue;
    const below = up[k + 1] ?? n;
    if (below === u.test) continue;
    const said = short(text, u.test);
    if (!said) return null;
    const is = bare(u.test).type === 'Identifier' && fn ? constOf(fn, bare(u.test).name) : null;
    const made = is && short(text, is);
    all.push(`${below === u.consequent ? '' : 'not '}\`${said}\`${made ? ` (which is \`${made}\`)` : ''}`);
  }
  return all.length ? all.join(' and ') : null;
}
// What a name is, where it is written once as a const.
function constOf(at, name) {
  const found = [];
  const look = (n) => { if (n.type === 'VariableDeclaration') for (const d of n.declarations) if (d.id.type === 'Identifier' && d.id.name === name) found.push(n.kind === 'const' ? d.init : null); for (const c of children(n)) look(c); };
  look(at);
  return found.length === 1 ? found[0] : null;
}
// Every place outside of tests that gives a switch of this name a value, followed through the names it is handed on
// by. What only hands it on under the same name is left out.
const ASIDE_FILE = /(?:^|\/)(?:tests?|__tests__|e2e|conformance|fixtures?|mocks?|examples?|docs)\/|\.(?:test|spec|d)\.[cm]?[jt]sx?$/;
export function switchedBy(root, files, name, left = 3, seen = new Set()) {
  if (seen.has(name) || !left) return [];
  seen.add(name);
  const out = [];
  const calls = new Map();
  const lastOf = (q) => (q?.type === 'Identifier' ? q.name : /MemberExpression$/.test(q?.type ?? '') && !q.computed ? q.property.name : null);
  const given = (file, text, program, v, up = [], own = false) => {
    let q = bare(v);
    // opts.inner ?? false, opts.inner === true: handed on, and no more on than it was.
    if (/^(?:Logical|Binary)Expression$/.test(q.type) && lastOf(bare(q.left)) === name && bare(q.right).type === 'BooleanLiteral' && bare(q.right).value === (q.operator === '===')
      && /^(?:\?\?|\|\||===)$/.test(q.operator) && !(own && bare(q.left).type === 'Identifier')) q = bare(q.left);
    if (q.type === 'BooleanLiteral' && up.some((u, i) => u.type === 'ConditionalExpression' && lastOf(bare(u.test)) === name && up[i + 1] === u.consequent)) return;
    if (/^(?:TS|Assignment)/.test(q.type) || q.type === 'BooleanLiteral' && !q.value) return;
    const last = lastOf(q);
    if (last === name) return;
    const on = last && /MemberExpression$/.test(q.type) ? switchedBy(root, files, last, left - 1, seen) : [];
    if (on.length) return out.push(...on);
    const names = new Set();
    const look = (n, over) => { if (n.type === 'Identifier' && n.name !== name && !/MemberExpression$/.test(over?.type ?? '')) names.add(n.name); for (const c of children(n)) look(c, n); };
    look(q, null);
    const is = [...names].map((n) => [n, constOf(program, n)]).filter(([, init]) => init).map(([n, init]) => [n, short(text, init)]).find(([, said]) => said);
    out.push({ file, line: q.loc.start.line, said: short(text, q), hidden: keyIn(text, q), is });
  };
  const programsOf = files.filter((f) => !ASIDE_FILE.test(f)).map((file) => ({ file, ...(read(root, file) ?? {}) })).filter((f) => f.text?.includes(name));
  for (const { program } of programsOf) {
    const look = (n, up) => {
      if (isFn(n)) n.params.forEach((p, i) => { const q = p.type === 'AssignmentPattern' ? p.left : p; const as = n.id?.name ?? n.key?.name ?? up?.id?.name; if (q.type === 'Identifier' && q.name === name && as) calls.set(as, i); });
      for (const c of children(n)) look(c, n);
    };
    look(program, null);
  }
  const reach = calls.size ? files.filter((f) => !ASIDE_FILE.test(f)).map((file) => ({ file, ...(read(root, file) ?? {}) })).filter((f) => f.text && (f.text.includes(name) || [...calls.keys()].some((c) => f.text.includes(c)))) : programsOf;
  for (const { file, text, program } of reach) {
    const look = (n, up) => {
      if (/^(?:Object)?Property$/.test(n.type) && !n.computed && (n.key.name ?? n.key.value) === name && !n.shorthand && n.value && !/Pattern$/.test(n.value.type)) given(file, text, program, n.value, [...up, n]);
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.id.name === name && n.init) given(file, text, program, n.init, [], true);
      if (n.type === 'AssignmentPattern' && n.left.type === 'Identifier' && n.left.name === name) given(file, text, program, n.right, [], true);
      if (n.type === 'AssignmentExpression' && /MemberExpression$/.test(n.left.type) && !n.left.computed && n.left.property.name === name) given(file, text, program, n.right);
      if (isCall(n) && calls.has(nameOf(n)) && n.arguments[calls.get(nameOf(n))]) given(file, text, program, n.arguments[calls.get(nameOf(n))]);
      for (const c of children(n)) look(c, [...up, n]);
    };
    look(program, []);
  }
  return [...new Map(out.map((o) => [`${o.file}:${o.line}`, o])).values()];
}
// const limiter = new Attempts({ max: 5, windowMs: 60_000 }), which the condition or the name in it was asked of: its
// numbers, what it is asked with, and whether anything else in the file is called on it. Null where there is none, or more
// than one.
const A_LIMIT = /max|limit|rpm|burst|window|point|duration|attempt|fail|lock|interval|ttl|token|refill/i;
const plural = (n, unit) => `${Number(n.toFixed(2))} ${unit}${n === 1 ? '' : 's'}`;
const span = (ms) => (ms >= 3_600_000 && ms % 3_600_000 === 0 ? plural(ms / 3_600_000, 'hour') : ms >= 60_000 ? plural(ms / 60_000, 'minute') : plural(ms / 1000, 'second'));
function numberOf(n, inits, left = 4) {
  const q = bare(n);
  if (!q || !left) return null;
  if (/^(?:Numeric)?Literal$/.test(q.type) && typeof q.value === 'number') return q.value;
  if (q.type === 'Identifier') return inits.get(q.name) ? numberOf(inits.get(q.name), inits, left - 1) : null;
  if (q.type !== 'BinaryExpression') return null;
  const [a, b] = [numberOf(q.left, inits, left - 1), numberOf(q.right, inits, left - 1)];
  return a === null || b === null ? null : q.operator === '*' ? a * b : q.operator === '+' ? a + b : q.operator === '/' && b ? a / b : null;
}
function setBy(it, test) {
  const inits = new Map();
  const all = (n) => { if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) inits.set(n.id.name, inits.has(n.id.name) ? null : bare(n.init)); for (const c of children(n)) all(c); };
  all(it.program);
  const seen = new Set();
  const found = new Map();
  const look = (n) => {
    const on = n.type === 'CallExpression' && bare(n.callee).type === 'MemberExpression' ? bare(bare(n.callee).object) : null;
    const made = on?.type === 'Identifier' ? inits.get(on.name) : null;
    const set = /^(?:New|Call)Expression$/.test(made?.type ?? '') && made.arguments.length ? bare(made.arguments[0]) : null;
    if (set?.type === 'ObjectExpression') {
      const parts = set.properties.filter((p) => p.value && !p.computed && A_LIMIT.test(p.key?.name ?? p.key?.value ?? ''));
      if (parts.length) found.set(made, { name: on.name, parts, asked: n });
    }
    if (n.type === 'Identifier' && !seen.has(n.name) && seen.size < 6) {
      seen.add(n.name);
      const from = inits.get(n.name);
      if (from && from.end - from.start < 300 && !isFn(from)) look(from);
    }
    for (const c of children(n)) if (!(n.type === 'MemberExpression' && !n.computed && c === n.property)) look(c);
  };
  look(test);
  if (found.size !== 1) return null;
  const [[made, { name, parts, asked }]] = found;
  const said = parts.slice(0, 4).map((p) => {
    const key = p.key.name ?? p.key.value;
    const n = numberOf(p.value, inits);
    return n === null ? short(it.text, p.value) && `${key} \`${short(it.text, p.value)}\`` : `${key} ${/ms$|millis/i.test(key) ? span(n) : n}`;
  });
  if (!said.every(Boolean)) return null;
  const by = asked.arguments.map((a) => short(it.text, a));
  const first = bare(asked.arguments[0]);
  const from = first?.type === 'Identifier' ? inits.get(first.name) : null;
  const whole = from && it.text.slice(from.start, from.end).replace(/\s+/g, ' ');
  // The name of a header is no key, however long it is.
  const header = whole?.length <= 120 ? /header\w*(?:\.get)?[([]\s*['"]([a-z-]+)['"]\s*[)\]]/i.exec(whole)?.[1] ?? null : null;
  const filled = from && (header && !mayBeKey(whole.replace(header, '')) ? whole : short(it.text, from));
  let others = 0;
  const count = (n) => { if (n.type === 'CallExpression' && n !== asked && bare(n.callee).type === 'MemberExpression' && bare(bare(n.callee).object).name === name) others++; for (const c of children(n)) count(c); };
  count(it.program);
  return { name, line: made.loc.start.line, said, header: header && SPOOFABLE.test(header) ? header : null, by: !by.length ? 'nothing that tells callers apart' : by.every(Boolean) ? `${by.map((q) => `\`${q}\``).join(', ')}${filled ? `, which is \`${filled}\` (line ${from.loc.start.line})` : ''}` : null, alone: !others && !/consume|take|hit|incr|limit|try|add|use/i.test(bare(asked.callee).property?.name ?? '') };
}
// Whether what follows the refusal is not come to: it leaves, or nothing stands after it.
function endsThere(at, way) {
  const block = way[way.indexOf(at) - 1];
  return leaves(at.consequent) || !!at.alternate || block?.type !== 'BlockStatement' || block.body.at(-1) === at;
}
// Where the name that the refusal turns on, !userId, gets its value in the same function.
// The fields of a request that a condition is about, where it asks nothing but what one call made of them by
// name: null wherever it may be about more, as when the whole body was handed on.
const WHOLE = /^(?:body|query|params|data|payload|input|values|req|request|c|ctx|event)$/i;
function fieldsOf(fn, test, at) {
  const names = new Set();
  const see = (n, held) => { if (n.type === 'Identifier' && !held) names.add(n.name); for (const c of children(n)) see(c, /MemberExpression$/.test(n.type) && !n.computed && c === n.property); };
  see(test, false);
  if (names.size !== 1) return null;
  const [name] = names;
  const made = [];
  const taken = new Set();
  const look = (n) => {
    if (n.type === 'VariableDeclarator' && n.start < at.start) {
      if (n.id.type === 'Identifier' && n.id.name === name) made.push(n.init);
      if (n.id.type === 'ObjectPattern') for (const p of n.id.properties) if (p.value?.type === 'Identifier' && !p.computed) taken.add(p.value.name);
    }
    if (n.type === 'AssignmentExpression' && n.left.name === name) made.push(null);
    for (const c of children(n)) look(c);
  };
  look(fn);
  let call = made.length === 1 && made[0] ? bare(made[0]) : null;
  if (call?.type === 'AwaitExpression') call = bare(call.argument);
  if (call?.type !== 'CallExpression') return null;
  const field = (a) => { const q = bare(a); if (/MemberExpression$/.test(q.type) && !q.computed) return WHOLE.test(q.property.name) ? null : q.property.name; return q.type === 'Identifier' && taken.has(q.name) && !WHOLE.test(q.name) ? q.name : null; };
  const fields = call.arguments.map(field);
  return fields.length && fields.every(Boolean) ? fields : null;
}
function filledAt(fn, test, at) {
  const q = bare(test);
  const name = q.type === 'UnaryExpression' && q.operator === '!' && bare(q.argument).type === 'Identifier' ? bare(q.argument).name : null;
  const found = [];
  const look = (n) => { if (n.type === 'VariableDeclaration' && n.kind === 'const' && n.start < at.start) for (const d of n.declarations) { const own = d.id.type === 'Identifier' ? [d.id.name] : d.id.type === 'ObjectPattern' ? d.id.properties.map((p) => bare(p.value)?.name) : []; if (own.includes(name)) found.push(d.loc.start.line); } for (const c of children(n)) look(c); };
  if (name) look(fn);
  return found.length === 1 ? { name, line: found[0] } : null;
}
