// Whether a value comes straight from the request to the place it is used, with
// nothing on the way that could hold it to anything. Only this is called a
// fault of SQL, a shell or eval: whatever is not known to be harmless ends the
// search, and the report stays for a person, who is told what stands there.

import { bare, children } from './flow.js';

const isFn = (n) => /^(?:FunctionExpression|ArrowFunctionExpression|FunctionDeclaration|ObjectMethod|ClassMethod)$/.test(n?.type ?? '');
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const keyOf = (n) => (n.computed ? n.property.type === 'StringLiteral' ? n.property.value : null : n.property?.name ?? null);
const nameOf = (n) => { const c = bare(n.callee); return c?.type === 'Identifier' ? c.name : isMember(c) ? keyOf(c) : null; };
const rootOf = (n) => { let at = bare(n); while (isMember(at) || isCall(at)) at = bare(isCall(at) ? at.callee : at.object); return at?.type === 'Identifier' ? at.name : null; };
// These hand back the text they are given.
const SAME = /^(?:String|toString|trim|trimStart|trimEnd|decodeURIComponent)$/;
const LOGS = /^(?:console|logger|log|winston|pino)$/;
const READS = /^(?:query|param|header|json|text|formData|parseBody|get)$/;
const VERB = /^(?:get|post|put|patch|delete|all)$/;
const OF_REQUEST = /\b(?:query|params|body|querystring)\b/;

const mentions = (n, names) => { if (n.type === 'Identifier' && names.has(n.name)) return true; for (const c of children(n)) if (mentions(c, names)) return true; return false; };
const functionAt = (f, n) => { for (let at = f.parent.get(n); at; at = f.parent.get(at)) if (isFn(at)) return at; return null; };

// Whether code before the place hands the value, or what it was read from, to something, or asks more of it than whether it is there.
function looked(flow, fn, upTo, names, f) {
  let found = false;
  const asked = (t) => { for (const name of names) if (flow.asksOf(t, name, f)) return true; let deep = false; const look = (x) => { if (isMember(x) && names.has(rootOf(x)) && flow.asksOf(t, f.text.slice(x.start, x.end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, ''), f)) deep = true; for (const c of children(x)) look(c); }; look(t); return deep; };
  const look = (n) => {
    if (found || n.start >= upTo.start) return;
    const inside = n.start <= upTo.start && n.end >= upTo.end;
    if (/^(?:IfStatement|ConditionalExpression|WhileStatement|SwitchStatement)$/.test(n.type) && (n.type === 'SwitchStatement' ? mentions(n.discriminant, names) : asked(n.test))) { found = true; return; }
    if (n.type === 'LogicalExpression' && inside && asked(n.left)) { found = true; return; }
    if (n.type === 'AssignmentExpression' && names.has(rootOf(n.left))) { found = true; return; }
    if ((isCall(n) || n.type === 'NewExpression') && !inside) {
      const on = isMember(bare(n.callee)) ? rootOf(bare(n.callee).object) : null;
      if (!LOGS.test(on ?? '') && !SAME.test(nameOf(n) ?? '') && n.arguments.some((a) => handsOn(a, names, RUNS.test(nameOf(n) ?? '')))) { found = true; return; }
    }
    for (const c of children(n)) look(c);
  };
  look(fn.body);
  return found;
}
// find([days]) puts the value beside others; find(req) hands over the request. Both may look at it. What is only read for another field does not.
// A query that was built with the value a line before is no check of it.
const handsOn = (a, names, runs) => { const n = bare(a); return !(runs && /^(?:TemplateLiteral|BinaryExpression)$/.test(n.type)) && mentions(isFn(n) ? n.body : n, names); };
const RUNS = /^(?:query|execute|exec|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe)$/;

// What else stands on the route that the function serves: a schema, a validator, a middleware that reads what is sent.
function routeOf(flow, fn, f) {
  const up = f.parent.get(fn);
  if (!isCall(up)) return ROUTE_FILE.test(f.file) && /^(?:GET|POST|PUT|PATCH|DELETE)$/.test(flow.fnName(fn, f) ?? '');
  const callee = bare(up.callee);
  if (!isMember(callee) || !VERB.test(keyOf(callee) ?? '') || up.arguments.at(-1) !== fn) return false;
  const path = bare(up.arguments[0]);
  // '/:id(\\d+)' and '/:id{[0-9]+}' hold it themselves.
  if (path?.type !== 'StringLiteral' || /[({]/.test(path.value)) return false;
  return up.arguments.slice(1, -1).every((a) => leavesIt(flow, a, f));
}
// A middleware that reads nothing of what is sent, or options that hold no schema.
function leavesIt(flow, a, f) {
  const n = bare(a);
  if (n.type === 'ArrayExpression') return n.elements.every((x) => x && leavesIt(flow, x, f));
  if (n.type === 'ObjectExpression') return n.properties.every((p) => p.type === 'ObjectProperty' && (/^(?:config|logLevel|bodyLimit)$/.test(p.key.name ?? '') || /^(?:onRequest|preHandler)$/.test(p.key.name ?? '') && leavesIt(flow, p.value, f)));
  const d = flow.def(n, f);
  return isFn(d?.node) && !OF_REQUEST.test(d.f.text.slice(d.node.start, d.node.end));
}
const ROUTE_FILE = /(?:^|\/)app\/(?:.*\/)?route\.[cm]?[jt]sx?$/;

export function straight(flow, node, f, sink, upTo = node, depth = 0) {
  const n = bare(node);
  if (!n || depth > 12) return null;
  const on = (x) => straight(flow, x, f, sink, upTo, depth + 1);
  const first = (list) => { for (const x of list) { const s = on(x); if (s) return s; } return null; };
  if (n.type === 'TemplateLiteral') return first(n.expressions);
  if (n.type === 'BinaryExpression') return n.operator === '+' ? first([n.left, n.right]) : null;
  if (n.type === 'LogicalExpression') return n.operator === '&&' ? on(n.right) : on(n.left);
  if (isCall(n) && SAME.test(nameOf(n) ?? '') && !flow.def(n.callee, f)) return isMember(bare(n.callee)) ? on(bare(n.callee).object) : n.arguments[0] ? on(n.arguments[0]) : null;
  const fn = functionAt(f, n);
  if (!fn) return null;
  if (n.type === 'Identifier') {
    const b = flow.lookup(flow.scopeOf(f, n), n.name);
    if (!b || b.writes.length || b.puts.length || flow.guarded(n, f) || flow.doubt) { flow.doubt = null; return null; }
    if (looked(flow, fn, upTo, new Set([n.name]), f)) return null;
    if (b.kind === 'var' && b.init && !b.loop) return b.path.length ? ends(flow, n, b.init, f, fn, upTo, sink) : functionAt(f, b.init) === fn ? on(b.init) : null;
    if (b.kind === 'param' && !b.path.length) return handed(flow, b, f, sink, depth);
    return b.kind === 'param' ? ends(flow, n, null, f, fn, upTo, sink) : null;
  }
  return isMember(n) || isCall(n) ? ends(flow, n, n, f, fn, upTo, sink) : null;
}

// One who calls the function with such a value is enough: the place is open to that route.
function handed(flow, b, f, sink, depth) {
  const name = flow.fnName(b.fn, f);
  if (!name || isCall(f.parent.get(b.fn)) || b.type && !/^(?:TSStringKeyword|TSAnyKeyword)$/.test(b.type.type)) return null;
  const files = flow.isExported(b.fn, name, f) ? [f, ...flow.files.filter((x) => x !== f.file && (flow.text(x) ?? '').includes(name)).slice(0, 30).map((x) => flow.open(x)).filter(Boolean)] : [f];
  for (const g of files) for (const c of g.calls.get(name) ?? []) {
    if (flow.def(c.callee, g)?.node !== b.fn || c.arguments.slice(0, b.index + 1).some((a) => a.type === 'SpreadElement') || !c.arguments[b.index]) continue;
    const s = straight(flow, c.arguments[b.index], g, sink, c, depth + 1);
    if (s) return s;
  }
  return null;
}

// What is read of the request right there, in the function that serves the route.
function ends(flow, n, from, f, fn, upTo, sink) {
  let at = from ? bare(from) : n;
  for (;;) {
    if (isCall(at)) { if (!READS.test(nameOf(at) ?? '')) return null; at = bare(at.callee); } else if (isMember(at)) at = bare(at.object);
    else if (at?.type === 'NewExpression' && bare(at.callee).name === 'URL' && at.arguments.length === 1) at = bare(at.arguments[0]);
    else break;
  }
  const b = at?.type === 'Identifier' ? flow.lookup(flow.scopeOf(f, at), at.name) : null;
  if (!b || b.writes.length || b.puts.length) return null;
  const starts = flow.starts(n, f, sink);
  const open = starts.filter((s) => s.k !== 'fixed');
  if (open.length !== 1 || open[0].k !== 'request' || !open[0].line || starts.met.length || askedOfRequest(flow, fn, upTo, b.name, open[0].field, f)) return null;
  if (b.kind === 'param') return routeOf(flow, b.fn, f) ? open[0] : null;
  // const body = await c.req.json(), and body.days: the first name is itself read from the request.
  return b.kind === 'var' && b.init && ends(flow, at, b.init, f, fn, upTo, sink) ? open[0] : null;
}
// A second reading of the same field is looked at, or the request or what it carries goes whole to a function that may refuse it.
function askedOfRequest(flow, fn, upTo, root, field, f) {
  let found = false;
  const same = (x) => isMember(x) && rootOf(x) === root && (keyOf(x) === field || OF_REQUEST.test(keyOf(x) ?? '')) || x.type === 'Identifier' && x.name === root;
  const has = (x) => { if (same(x) && !(isMember(x) && keyOf(x) !== field && !OF_REQUEST.test(keyOf(x)))) return true; if (isMember(x)) return rootOf(x) === root ? false : has(bare(x.object)); if (isCall(x) && READS.test(nameOf(x) ?? '') && rootOf(x) === root) return x.arguments.some((a) => a.value === field); for (const c of children(x)) if (has(c)) return true; return false; };
  const asks = (t) => { let yes = false; const look = (x) => { if (same(x) && x.type !== 'Identifier' && flow.asksOf(t, f.text.slice(x.start, x.end).replace(/\s|\?(?=\.)|!(?=\.|$)/g, ''), f)) yes = true; for (const c of children(x)) look(c); }; look(t); return yes; };
  const look = (n) => {
    if (found || n.start >= upTo.start) return;
    const inside = n.start <= upTo.start && n.end >= upTo.end;
    if (/^(?:IfStatement|ConditionalExpression)$/.test(n.type) && asks(n.test)) { found = true; return; }
    if ((isCall(n) || n.type === 'NewExpression') && !inside && bare(n.callee).name !== 'URL' && !LOGS.test(isMember(bare(n.callee)) ? rootOf(bare(n.callee).object) ?? '' : '') && !SAME.test(nameOf(n) ?? '') && n.arguments.some((a) => !(RUNS.test(nameOf(n) ?? '') && /^(?:TemplateLiteral|BinaryExpression)$/.test(bare(a).type)) && has(bare(a)))) { found = true; return; }
    for (const c of children(n)) look(c);
  };
  look(fn.body);
  return found;
}
