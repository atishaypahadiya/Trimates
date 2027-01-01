// What a check that was seen to refuse turns on, and where it lets a request on: the two places
// that settle whether it holds. Said, never judged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
function read(root, file) {
  const key = join(root, file);
  if (!programs.has(key)) { let p = null; try { const text = decode(readFileSync(key)); p = { text, program: parseText(file, text) }; } catch {} programs.set(key, p); }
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

// Where a function of this name stands, what it catches itself and what can still throw out of it, as a clause
// of a sentence. Empty where two could be meant.
const nameOf = (n) => { const c = bare(n.callee); return c.type === 'Identifier' ? c.name : /MemberExpression$/.test(c.type) && !c.computed ? c.property.name : null; };
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const QUIET = /^(?:log|error|warn|info|debug)$/;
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
      past.push(`waits for ${name ? `${name}()` : 'something'} at line ${line}`);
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
        if (isCall(on) && nameOf(on) === 'map' && isFn(on.arguments[0] ?? {})) { returned(on.arguments[0]).forEach((e) => piece(e)); return; }
        if (/^(?:Identifier|ArrayExpression)$/.test(on.type)) { piece(on, self); return; }
      }
    }
    open(q);
  };
  const back = returned(fn);
  const markup = /<[a-z/]/i.test(text.slice(fn.start, fn.end));
  if (!back.length || !markup) return null;
  back.forEach((n) => piece(n));
  return all ? { all, loose } : null;
}
// The conditions in the function that starts at a line, in the order they stand, and the functions it calls.
export function conditionsAt(root, file, line) {
  const it = read(root, file);
  let fn = null;
  const find = (n) => { if (!fn && isFn(n) && n.loc.start.line === line) fn = n; if (!fn) for (const c of children(n)) find(c); };
  if (it) find(it.program);
  const out = [];
  const calls = new Set();
  const look = (n) => {
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier') calls.add(n.callee.name);
    if (/^(?:IfStatement|ConditionalExpression)$/.test(n.type)) { const said = short(it.text, n.test); if (said || keyIn(it.text, n.test)) out.push({ said: said ?? '', hidden: !said, about: it.text.slice(n.test.start, n.test.end), line: n.test.loc.start.line }); }
    for (const c of children(n)) look(c);
  };
  if (fn) look(fn);
  return { asks: out, calls: [...calls] };
}
const short = (text, n) => { const said = text.slice(n.start, n.end).replace(/\s+/g, ' '); return said.length <= 120 && !said.includes('`') && !mayBeKey(said) ? said : null; };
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
function whereOf(text, n, up) {
  const k = up.findLastIndex((u) => u.type === 'IfStatement');
  return k >= 0 && (up[k + 1] ?? n) === up[k].consequent ? short(text, up[k].test) : null;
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
