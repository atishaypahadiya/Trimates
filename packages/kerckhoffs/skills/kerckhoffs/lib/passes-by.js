// Whether a function that is asked on the way, and is handed what a value is a part of, is seen never to read that value.
// Only then is it not named as the check: every use that can't be followed keeps its name in the report.
import { bare, children } from './flow.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const every = (n, f) => { f(n); for (const c of children(n)) every(c, f); };
const NAME = /^[A-Za-z_$][\w$]*$/;
// On a request the same value stands under several names, so there only these count as something else. Elsewhere the
// names under which a thing keeps the request, or its whole address, do not.
const REQUEST = /^(?:query|body|params|headers|cookies|searchParams|url|originalUrl)$/;
const APART = { query: /^(?:body|params|headers|cookies|method|ip|session|user|log)$/, body: /^(?:query|params|headers|cookies|method|ip|session|user|log|url|originalUrl)$/, params: /^(?:query|body|headers|cookies|method|ip|session|user|log)$/, headers: /^(?:query|body|params|method|ip|session|user|log)$/, cookies: /^(?:query|body|params|method|ip|session|user|log)$/ };
const WHOLE = /^(?:url|href|search|searchParams|originalUrl|_parsedUrl|rawHeaders|rawBody|raw|req|request|nativeEvent|event)$/;
// What the parts of an address say of each other: who asks for its host has asked about its href.
const ADDRESS = /^(?:href|url|uri|link|host|hostname|origin|pathname|path|search|searchParams|hash|protocol|port|username|password|domain)$/;
// Headers in which a browser or a proxy repeats the address that was asked for.
const REPEATS = /referr?er|x-(?:original|forwarded|rewrite)-(?:url|uri)|x-url/i;
const another = (key, wanted) => (ADDRESS.test(wanted) && ADDRESS.test(key) ? false : REQUEST.test(wanted) ? !!APART[wanted]?.test(key) : !WHOLE.test(key));
const SAME_KEY = (a, b) => a === b || b === '*' && /^\d+$/.test(a);

// call: the call that is asked, and at: the places of its arguments that hold the value, which stands in them under path.
export function passesBy(flow, { call, f, at }, path) {
  const d = flow.def(call.callee, f);
  if (!isFn(d?.node) || !at.length || !d.f.file || writtenBefore(f, call)) return false;
  const word = [...path].reverse().find((p) => NAME.test(p));
  // What else it is given may bring the same value by another way, so then its name may not stand anywhere in there.
  const more = call.arguments.some((a, i) => !at.includes(i) && !/Literal$/.test(bare(a).type));
  if (more && (!word || names(flow, d, word))) return false;
  return at.every((i) => unread(flow, d, i, path, 0));
}

// Whether the function around a call puts something into any thing before it: the value may stand under another name then.
function writtenBefore(f, call) {
  const around = ownerOf(f, call);
  let found = false;
  if (around) every(around.body, (n) => {
    if (found || n.start >= call.start) return;
    if (n.type === 'AssignmentExpression' && isMember(bare(n.left)) || n.type === 'AssignmentExpression' && /Pattern$/.test(n.left.type)) found = true;
    if (isCall(n) && isMember(bare(n.callee)) && n.arguments.length) {
      const { object, property } = bare(n.callee);
      found = bare(object).name === 'Object' && /^(?:assign|definePropert)/.test(property.name ?? '') || /^(?:set|put|push|unshift|add|append|store|save|write|flash)$/i.test(property.name ?? '');
    }
  });
  return found;
}

// Whether a function, or one of the project that it calls, has a word in it. One that can't be read may have it.
function names(flow, d, word, seen = new Set()) {
  if (seen.has(d.node)) return false;
  seen.add(d.node);
  if (seen.size > 12 || d.f.text.slice(d.node.start, d.node.end).toLowerCase().includes(word.toLowerCase())) return true;
  let found = false;
  const params = new Set(d.node.params.flatMap((p) => { const all = []; every(p, (n) => { if (n.type === 'Identifier') all.push(n.name); }); return all; }));
  every(d.node, (n) => {
    if (found) return;
    if (isMember(n) && WHOLE.test(n.property.name ?? '')) { found = true; return; }
    if (!isCall(n)) return;
    const to = flow.def(n.callee, d.f);
    // Handed on to code that is not read, or asked of the thing itself.
    if (!isFn(to?.node) && (n.arguments.some((a) => params.has(bare(a).name)) || isMember(bare(n.callee)) && params.has(bare(bare(n.callee).object).name))) { found = true; return; }
 if (isFn(to?.node) && to.node !== d.node) found = !to.f.file || names(flow, to, word, seen); });
  return found;
}

function unread(flow, d, index, path, depth) {
  const p = d.node.params[index];
  if (reachesOut(flow, d)) return false;
  if (!p) return d.node.params.at(-1)?.type !== 'RestElement';
  return taken(flow, d, p, path, depth);
}

// Whether a function may have the value without being handed it: from a function around it, from what it belongs to, from
// a name that is written again as the app runs, or from a call that is given nothing.
function reachesOut(flow, { node, f }) {
  let out = REPEATS.test(f.text.slice(node.start, node.end));
  every(node, (n) => {
    if (out) return;
    if (n.type === 'ThisExpression' || n.type === 'Identifier' && n.name === 'arguments') { out = true; return; }
    if (isCall(n) && !n.arguments.length && (bare(n.callee).type === 'Identifier' || /store|context|request/i.test(bare(n.callee).property?.name ?? ''))) { out = true; return; }
    if (n.type !== 'Identifier') return;
    const up = f.parent.get(n);
    if (isMember(up) && up.property === n && !up.computed) return;
    for (let s = flow.scopeOf(f, n), inside = true; s; s = s.up) {
      if (s === f.scope.get(node)?.up) inside = false;
      if (!s.names.has(n.name)) continue;
      const b = s.names.get(n.name);
      if (!inside && (s !== f.top || b.writes?.length || mayHold(b, n, up, f))) out = true;
      break;
    }
  });
  return out;
}

// A name of the module that is no plain word, number or function can be filled from elsewhere. Of what comes from a
// package only its functions are used, and of another file of the project only what is called by its name.
function mayHold(b, n, up, f) {
  if (b.kind === 'fn' || b.kind === 'class') return isMember(up) && up.object === n;
  if (b.kind === 'import') return !(isCall(up) && up.callee === n) && !(!/^[.@~#]/.test(b.from ?? '.') && isMember(up) && isCall(f.parent.get(up)) && f.parent.get(up).callee === up);
  const init = bare(b.init);
  return !/^(?:String|Numeric|Boolean|Null|RegExp)Literal$|^(?:Arrow)?FunctionExpression$/.test(init?.type ?? '') && !(init?.type === 'TemplateLiteral' && !init.expressions.length);
}

// A name, or names taken out of it, that hold the value under path from here on.
function taken(flow, d, to, path, depth) {
  const n = to.type === 'AssignmentPattern' ? to.left : to;
  if (n.type === 'Identifier') return usesOf(flow, d, n, path, depth);
  if (n.type !== 'ObjectPattern' || !path.length) return false;
  for (const p of n.properties) {
    if (p.type === 'RestElement') { if (!n.properties.some((q) => q.key && keyOf(flow, d.f, q.key, q.computed) === path[0]) && !taken(flow, d, p.argument, path, depth)) return false; continue; }
    const key = keyOf(flow, d.f, p.key, p.computed);
    if (key === null || (SAME_KEY(key, path[0]) ? !taken(flow, d, p.value, path.slice(1), depth) : !another(key, path[0]))) return false;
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
      if (!SAME_KEY(key, rest[0])) {
        // A method of the thing can reach all that is in it.
        const on = f.parent.get(up);
        return another(key, rest[0]) && !(isCall(on) && on.callee === up);
      }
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
