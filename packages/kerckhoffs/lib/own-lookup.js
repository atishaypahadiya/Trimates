// What a lookup of the app's own ({ lookup: guarded }) refuses, where its code shows it: that an address on the private
// network ends in an error, by which function, what turns that off, and whether a host that is an address already is
// asked about too, since Node hands a lookup only names. Said in a report, never a reason to leave it out; whatever is
// not plain here gives null.
import { bare, children } from './flow.js';

const isFn = (n) => /^(?:Arrow)?Function/.test(n?.type ?? '');
const nets = [['10', 8], ['127', 8], ['169\\.254', 16], ['192\\.168', 16]].map(([p, bits]) => new RegExp(`(?<![\\d.])${p}(?:\\.0)+(?:/${bits}\\b|['"\`]\\s*,\\s*${bits}\\b)|['"\`]${p}\\.['"\`]`));
const KNOWN = [...nets, /(?<![\d.])172\.16(?:\.0)+(?:\/12\b|['"`]\s*,\s*12\b)/];

function walk(n, f, up = []) { if (f(n, up) === false) return; for (const c of children(n)) walk(c, f, [...up, n]); }
const called = (n) => (n?.type === 'CallExpression' && bare(n.callee)?.type === 'Identifier' ? bare(n.callee).name : null);
const inside = (n, at) => n.start >= at.start && n.end <= at.end;
const leaves = (n) => { const last = n?.type === 'BlockStatement' ? n.body.at(-1) : n; return /^(?:Return|Throw)Statement$/.test(last?.type ?? ''); };

// The functions and values that stand at the top of a file, and the statements there that fill them.
function topOf(program) {
  const own = new Map();
  for (const s of program.body) {
    const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
    if (d.type === 'FunctionDeclaration' && d.id) own.set(d.id.name, d);
    else if (d.type === 'VariableDeclaration' && d.kind === 'const') for (const v of d.declarations) if (v.id.type === 'Identifier' && v.init) own.set(v.id.name, bare(v.init));
  }
  return own;
}

// Whether a function answers yes for every private network, by a list that stands in its file.
function knowsPrivate({ program, text }, own, name) {
  const fn = own.get(name);
  if (!isFn(fn)) return false;
  let turned = false;
  walk(fn, (n) => { if (n.type === 'ReturnStatement' && n.argument?.type === 'UnaryExpression' || n === fn && fn.body?.type === 'UnaryExpression') turned = true; });
  if (turned) return false;
  const seen = new Set([name]);
  for (const one of seen) walk(own.get(one), (n) => { if (n.type === 'Identifier' && own.has(n.name) && seen.size < 12) seen.add(n.name); });
  let said = '';
  for (const s of program.body) {
    let of = false;
    walk(s, (n) => { if (/^(?:ExpressionStatement|ForOfStatement|ForStatement)$/.test(s.type) && n.type === 'Identifier' && seen.has(n.name)) of = true; return !of; });
    if (of) said += text.slice(s.start, s.end);
  }
  for (const one of seen) said += text.slice(own.get(one).start, own.get(one).end);
  return KNOWN.every((k) => k.test(said));
}

export function readLookup(fn) {
  const { node, mod } = fn;
  if (!mod?.program || !mod.text || !isFn(node)) return null;
  const own = topOf(mod.program);
  const done = bare(node.params.at(-1));
  if (done?.type !== 'Identifier' || node.params.length < 3) return null;
  const consts = new Map();
  const ends = [];
  walk(node, (n, up) => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) consts.set(n.id.name, bare(n.init));
    if (called(n) === done.name) ends.push({ n, up });
  });
  const isError = (v) => { const q = v?.type === 'Identifier' ? consts.get(v.name) : bare(v); return q?.type === 'NewExpression' && /Error$/.test(bare(q.callee)?.name ?? '') || q?.type === 'CallExpression' && q.arguments.some((a) => a.type === 'NewExpression' && isError(a)); };
  const given = ends.filter(({ n }) => n.arguments[0]?.type === 'NullLiteral' || n.arguments[0]?.type === 'Literal' && n.arguments[0].value === null || n.arguments[0]?.type === 'Identifier' && n.arguments[0].name === 'undefined');
  if (!given.length) return null;

  // asks: where the address is asked about inside a test, whether a yes leads on, and what stands beside it.
  const asksIn = (at, yes) => {
    const out = [];
    walk(at, (n, up) => {
      const name = called(n);
      if (!name || !knowsPrivate(mod, own, name)) return;
      const nots = up.filter((u) => u.type === 'UnaryExpression' && u.operator === '!').length;
      if ((nots % 2 === 0) === yes) out.push({ name, n, off: besides(up, n) });
    });
    return out;
  };
  // !inner && isInner(x), inner ? all : all.filter(…): what the question hangs on. null: more than names.
  const besides = (up, n) => {
    const names = [];
    for (const [k, u] of up.entries()) {
      const below = up[k + 1] ?? n;
      const other = u.type === 'ConditionalExpression' && u.test !== below ? u.test : u.type === 'LogicalExpression' ? (u.left === below ? u.right : u.left) : null;
      if (u.type === 'LogicalExpression' && u.operator !== '&&') return null;
      if (!other) continue;
      let q = bare(other);
      if (q.type === 'UnaryExpression') q = bare(q.argument);
      if (q.type !== 'Identifier') return null;
      names.push({ name: q.name, line: q.loc.start.line });
    }
    return names;
  };
  for (const { n, up } of ends) {
    if (!isError(n.arguments[0]) || given.some((g) => g.n.start < n.start)) continue;
    const k = up.findLastIndex((u) => u.type === 'IfStatement');
    const at = up[k];
    if (!at || !inside(n, at.consequent) || !leaves(at.consequent)) continue;
    let found = asksIn(at.test, true)[0];
    // ok.length !== all.length, where ok is what the filter left.
    const cmp = bare(at.test);
    if (!found) walk(cmp, (q) => {
      if (found || q.type !== 'BinaryExpression' || !/^!==?$/.test(q.operator)) return;
      const sides = [q.left, q.right].map(bare);
      if (!sides.every((s) => s.type === 'MemberExpression' && s.property.name === 'length' && s.object.type === 'Identifier')) return;
      const picked = sides.map((s) => consts.get(s.object.name)).find((v) => v && mod.text.slice(v.start, v.end).includes('.filter('));
      if (picked) found = asksIn(picked, false)[0];
    });
    if (!found || !found.off) continue;
    // Outside of the lookup, the host itself.
    let bareHost = null;
    walk(mod.program, (q, above) => {
      if (bareHost || called(q) !== found.name || inside(q, node)) return;
      const on = above.findLast((u) => u.type === 'IfStatement');
      if (on && inside(q, on.test) && leaves(on.consequent) && above.every((u) => u.type !== 'UnaryExpression' || !inside(u, on.test))) bareHost = q.loc.start.line;
    });
    return { by: found.name, line: own.get(found.name).loc.start.line, file: mod.file, off: found.off, bareHost };
  }
  return null;
}
