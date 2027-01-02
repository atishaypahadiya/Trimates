// What a text for a person names: the parts of a built value that were not
// followed to their start, each as it stands in the code, and the order of
// what is said: what was seen, what is not known, what would make it a fault.

import { byHand } from './by-hand.js';
import { bare, children } from './flow.js';
import { add } from './said.js';

const OPEN = /^(?:stored|reply|unknown|request|person)$/;
const isFn = (n) => /^(?:FunctionExpression|ArrowFunctionExpression|FunctionDeclaration|ObjectMethod)$/.test(n?.type ?? '');
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const nameOf = (n) => { const c = bare(n.callee); return c?.type === 'Identifier' ? c.name : isMember(c) && !c.computed ? c.property.name : null; };

function returned(fn) {
  if (fn.body.type !== 'BlockStatement') return [fn.body];
  const out = [];
  const look = (n) => { if (isFn(n)) return; if (n.type === 'ReturnStatement' && n.argument) out.push(n.argument); for (const c of children(n)) look(c); };
  for (const s of fn.body.body) look(s);
  return out;
}

// What a built text is put together from, or null for what is used as it is.
function pieces(n, f, flow, seen) {
  switch (n?.type) {
    case 'TemplateLiteral': return n.expressions;
    case 'BinaryExpression': return n.operator === '+' ? [n.left, n.right] : null;
    case 'ConditionalExpression': return [n.consequent, n.alternate];
    case 'LogicalExpression': return n.operator === '&&' ? [n.right] : [n.left, n.right];
    case 'AssignmentExpression': return [n.right];
    case 'ArrayExpression': return n.elements.filter(Boolean);
    case 'Identifier': {
      const b = flow.lookup(flow.scopeOf(f, n), n.name);
      if (b?.kind !== 'var' || b.path.length || b.puts.length || seen.has(b)) return null;
      seen.add(b);
      const all = [b.init, ...b.writes].filter(Boolean);
      return all.some((x) => /^(?:TemplateLiteral|BinaryExpression|ConditionalExpression)$/.test(bare(x).type) || isCall(bare(x)) && nameOf(bare(x)) === 'join') ? all : null;
    }
    default:
  }
  if (!isCall(n) || !isMember(bare(n.callee))) return null;
  const on = bare(n.callee).object;
  if (nameOf(n) === 'join' && n.arguments.every((a) => /Literal$/.test(a.type))) return [on];
  if (/^(?:map|flatMap)$/.test(nameOf(n) ?? '')) { const d = flow.def(n.arguments[0], f); return isFn(d?.node) ? returned(d.node).map((node) => ({ node, f: d.f })) : null; }
  return null;
}

// [{ node, f, starts }], the parts with a start that nobody followed to its end.
export function openParts(flow, node, f, sink, most = 12) {
  const out = [];
  const seen = new Set();
  let left = 200;
  const look = (x, f) => {
    if (x?.f) { look(x.node, x.f); return; }
    const n = bare(x);
    if (!n || out.length >= most || --left < 0) return;
    const of = pieces(n, f, flow, seen);
    if (of) { for (const p of sink.parts && /^(?:TemplateLiteral|BinaryExpression)$/.test(n.type) ? leads(n, f, flow, sink) : of) look(p, f); return; }
    if (/Literal$/.test(n.type)) return;
    const starts = flow.starts(n, f, sink);
    if (starts.some((s) => OPEN.test(s.k))) out.push({ node: n, f, starts });
  };
  look(node, f);
  return left < 0 ? out.length ? out : [{ node: bare(node), f, starts: flow.starts(node, f, sink) }] : out;
}

// Only the beginning of an address says where it leads.
function leads(n, f, flow, sink) {
  const list = [];
  const flat = (m) => {
    const b = bare(m);
    if (b.type === 'BinaryExpression' && b.operator === '+') { flat(b.left); flat(b.right); } else if (b.type === 'TemplateLiteral') b.quasis.forEach((q, i) => { if (q.value.cooked) list.push(q.value.cooked); if (b.expressions[i]) list.push(b.expressions[i]); });
    else list.push(b.type === 'StringLiteral' ? b.value : b);
  };
  flat(n);
  return sink.parts(list, f, flow);
}

export function quoted(n, f) {
  const said = f.text.slice(n.start, n.end).replace(/\s+/g, ' ').replace(/`/g, "'");
  return `\`${said.length > 60 ? `${said.slice(0, 57)}...` : said}\``;
}

// A report left to a person. With no harm given it is said as the rest are.
export function leftOpen(f, why, harm = null) {
  byHand(f, why);
  if (harm) add(f, ` ${harm}`, 'harm');
  return f;
}
