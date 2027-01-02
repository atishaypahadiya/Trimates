// Whether a function that is asked on the way, and is handed what a value is a part of, is seen never to read that value.
// Only then is it not named as the check: every use that can't be followed keeps its name in the report.
import { bare, children } from './flow.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const every = (n, f) => { f(n); for (const c of children(n)) every(c, f); };
const NAME = /^[A-Za-z_$][\w$]*$/;
const SAME_KEY = (a, b) => a === b || b === '*' && /^\d+$/.test(a);

// call: the call that is asked, and at: the places of its arguments that hold the value, which stands in them under path.
export function passesBy(flow, { call, f, at }, path) {
  const d = flow.def(call.callee, f);
  if (!isFn(d?.node) || !at.length || !d.f.file) return false;
  const word = [...path].reverse().find((p) => NAME.test(p));
  // What else it is given may bring the same value by another way, so then its name may not stand anywhere in there.
  const more = call.arguments.some((a, i) => !at.includes(i) && !/Literal$/.test(bare(a).type));
  if (more && (!word || names(flow, d, word))) return false;
  return at.every((i) => unread(flow, d, i, path, 0));
}

// Whether a function, or one of the project that it calls, has a word in it. One that can't be read may have it.
function names(flow, d, word, seen = new Set()) {
  if (seen.has(d.node)) return false;
  seen.add(d.node);
  if (seen.size > 12 || d.f.text.slice(d.node.start, d.node.end).toLowerCase().includes(word.toLowerCase())) return true;
  let found = false;
  every(d.node, (n) => { if (found || !isCall(n)) return; const to = flow.def(n.callee, d.f); if (isFn(to?.node) && to.node !== d.node) found = !to.f.file || names(flow, to, word, seen); });
  return found;
}

function unread(flow, d, index, path, depth) {
  const p = d.node.params[index];
  if (!p) return !/\barguments\b/.test(d.f.text.slice(d.node.start, d.node.end)) && d.node.params.at(-1)?.type !== 'RestElement';
  return taken(flow, d, p, path, depth);
}

// A name, or names taken out of it, that hold the value under path from here on.
function taken(flow, d, to, path, depth) {
  const n = to.type === 'AssignmentPattern' ? to.left : to;
  if (n.type === 'Identifier') return usesOf(flow, d, n, path, depth);
  if (n.type !== 'ObjectPattern' || !path.length) return false;
  for (const p of n.properties) {
    if (p.type === 'RestElement') { if (!n.properties.some((q) => q.key && keyOf(flow, d.f, q.key, q.computed) === path[0]) && !taken(flow, d, p.argument, path, depth)) return false; continue; }
    const key = keyOf(flow, d.f, p.key, p.computed);
    if (key === null || SAME_KEY(key, path[0]) && !taken(flow, d, p.value, path.slice(1), depth)) return false;
  }
  return true;
}

function keyOf(flow, f, n, computed) {
  const k = bare(n);
  if (!computed && k.type === 'Identifier') return k.name;
  const at = k.type === 'Identifier' ? bare(flow.def(k, f)?.node) : k;
  return /^(?:String|Numeric)Literal$/.test(at?.type ?? '') ? String(at.value) : null;
}

function usesOf(flow, d, name, path, depth) {
  const { f } = d;
  const binding = flow.lookup(flow.scopeOf(f, bodyOf(d.node, name)), name.name);
  if (!binding || binding.writes.length) return false;
  let ok = true;
  every(d.node, (n) => {
    if (!ok || n.type !== 'Identifier' || n.name !== name.name || n.start === name.start) return;
    const up = f.parent.get(n);
    if (isMember(up) && up.property === n && !up.computed || /Property$|Method$/.test(up?.type ?? '') && up.key === n && !up.computed && !up.shorthand) return;
    if (flow.lookup(flow.scopeOf(f, n), n.name) === binding) ok = harmless(flow, d, n, path, depth);
  });
  return ok;
}
// A parameter is known inside of its function, and a name that is declared where it stands.
const bodyOf = (fn, name) => (name.start < fn.body.start ? fn.body : name);

// One use: nothing is read of the value there, or no more than whether it is there or how large it is.
function harmless(flow, d, from, path, depth) {
  const { f } = d;
  let rest = path;
  for (let n = from, up = f.parent.get(n); up; n = up, up = f.parent.get(up)) {
    if (bare(up) === bare(n) && up.type !== 'Identifier') continue;
    if (isMember(up) && up.object === n) {
      if (!rest.length) return false;
      const key = keyOf(flow, f, up.property, up.computed);
      if (key === null || rest[0] === '*' && !/^(?:\d+|length)$/.test(key)) return false;
      if (!SAME_KEY(key, rest[0])) return true;
      rest = rest.slice(1);
      continue;
    }
    if (up.type === 'LogicalExpression') continue;
    if (up.type === 'UnaryExpression') return up.operator === '!' || up.operator === 'typeof' && rest.length > 0;
    if (/^(?:If|Conditional)/.test(up.type) && up.test === n) return true;
    if (up.type === 'BinaryExpression') {
      const other = bare(up.left === n ? up.right : up.left);
      if (rest.length || /^(?:NullLiteral)$/.test(other.type) || other.type === 'Identifier' && other.name === 'undefined') return true;
      return /^[<>]=?$/.test(up.operator) && other.type === 'NumericLiteral';
    }
    if (up.type === 'ExpressionStatement') return true;
    // The one who asked learns from it only whether there is something.
    if (depth === 0 && (up.type === 'ReturnStatement' || up === d.node) && ownerOf(f, n) === d.node) return true;
    if (up.type === 'VariableDeclarator' && up.init === n) return f.parent.get(up).kind === 'const' && taken(flow, d, up.id, rest, depth);
    if (up.type === 'ForOfStatement' && up.right === n) return !!rest.length && /^(?:\*|\d+)$/.test(rest[0]) && up.left.type === 'VariableDeclaration' && up.left.kind === 'const' && taken(flow, d, up.left.declarations[0].id, rest.slice(1), depth);
    // { ...route, method: 'ALL' } holds all the rest of it as before.
    if (up.type === 'SpreadElement' && f.parent.get(up)?.type === 'ObjectExpression') { up = f.parent.get(up); continue; }
    if (isCall(up) && up.arguments.includes(n)) {
      const to = flow.def(up.callee, f);
      return depth < 4 && isFn(to?.node) && !!to.f.file && !up.arguments.some((a) => a.type === 'SpreadElement') && unread(flow, to, up.arguments.indexOf(n), rest, depth + 1);
    }
    return false;
  }
  return false;
}
function ownerOf(f, n) { let at = f.parent.get(n); while (at && !isFn(at)) at = f.parent.get(at); return at; }
