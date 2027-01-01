// What a check that was seen to refuse turns on, and where it lets a request on: the two places
// that settle whether it holds. Said, never judged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from './isolate.js';
import { parseText } from './parse.js';
import { bare, children } from './flow.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class)Method$/.test(n.type);
// A key written out in the code would stand in the condition that compares with it.
const MAY_BE_KEY = /(['"`])(?=[^'"`]{12,}\1|[^'"`]*\d[^'"`]*\1)[^'"`]+\1/;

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
  return { cond, on: ways.map((w) => w.line), ways, from: cond ? filledAt(fn, test, at) : null, set: test ? setBy(it, test) : null };
}

const short = (text, n) => { const said = text.slice(n.start, n.end).replace(/\s+/g, ' '); return said.length <= 120 && !said.includes('`') && !MAY_BE_KEY.test(said) ? said : null; };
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
// const limiter = new Attempts({ max: 5, windowMs: 60_000 }), which the condition or the name in it was asked of: where
// the numbers stand. Null where there is none, or more than one.
function setBy(it, test) {
  const inits = new Map();
  const all = (n) => { if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) inits.set(n.id.name, inits.has(n.id.name) ? null : bare(n.init)); for (const c of children(n)) all(c); };
  all(it.program);
  const seen = new Set();
  const found = new Set();
  const look = (n) => {
    if (n.type === 'Identifier' && !seen.has(n.name)) {
      seen.add(n.name);
      let made = inits.get(n.name);
      if (made?.type === 'AwaitExpression') made = bare(made.argument);
      if (/^(?:New|Call)Expression$/.test(made?.type ?? '') && made.arguments.length === 1 && bare(made.arguments[0]).type === 'ObjectExpression' && /\d/.test(it.text.slice(made.start, made.end))) found.add(made);
      else if (made && made.end - made.start < 200 && seen.size < 6) look(made);
    }
    for (const c of children(n)) if (!(n.type === 'MemberExpression' && !n.computed && c === n.property)) look(c);
  };
  look(test);
  const [one] = found;
  const said = found.size === 1 && short(it.text, one);
  return said ? { said, line: one.loc.start.line } : null;
}
// Where the name that the refusal turns on, !userId, gets its value in the same function.
function filledAt(fn, test, at) {
  const q = bare(test);
  const name = q.type === 'UnaryExpression' && q.operator === '!' && bare(q.argument).type === 'Identifier' ? bare(q.argument).name : null;
  const found = [];
  const look = (n) => { if (n.type === 'VariableDeclaration' && n.kind === 'const' && n.start < at.start) for (const d of n.declarations) { const own = d.id.type === 'Identifier' ? [d.id.name] : d.id.type === 'ObjectPattern' ? d.id.properties.map((p) => bare(p.value)?.name) : []; if (own.includes(name)) found.push(d.loc.start.line); } for (const c of children(n)) look(c); };
  if (name) look(fn);
  return found.length === 1 ? { name, line: found[0] } : null;
}
