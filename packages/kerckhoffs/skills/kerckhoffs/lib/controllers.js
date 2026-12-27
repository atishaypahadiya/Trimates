// Express handlers that stand apart from the call that puts them on a path:
//   exports.pay = async (req, res) => ...   with router.post('/pay', auth, pay)
// in another file, or a handler inside a wrapper, wrap(async (req, res) => ...).
// handlers() finds them, loose() the numbers of the body each one uses with no
// lower bound, and onPath() what stands in front of it.

const isFn = (n) => /^(?:Arrow)?Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized|Await)/.test(n.type) ? bare(n.expression ?? n.argument) : n);
const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra', 'typeAnnotation'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));
const named = (n) => { const q = bare(n); return isMember(q) ? q.property.name : isCall(q) ? named(q.callee) : q?.name; };

// What lowers or raises something kept, or is worked with as a number.
const WORTH = /^(?:quantity|qty|amount|price|balance|total|discount|credits?|points|stock|tip|units|seats)(?:_?cents)?$|^(?:amount|price|tip|total)_?cents$/i;
const KEEPS = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|build|findByIdAndUpdate|findOneAndUpdate|increment|decrement|query|execute)$/;
const NUMBER = /^(?:Number|parseInt|parseFloat|BigInt|String)$/;
const CHECKS = /valid|schema|sanit|celebrate|joi\b|\bzod\b|\brules\b|\bcheck(?!\w*auth)|\bbody\(/i;
const STAFF = /admin|owner|staff|seller|vendor|manager|merchant|\broles?\b|authori[sz]e|permission|\bcan[A-Z]/i;
const VERBS = /^(?:post|put|patch|delete|all)$/;

// Every function of a file that is given a request and a response.
export function handlers(program) {
  const out = [];
  const visit = (n, path) => {
    if (isFn(n) && /^(?:req|request)$/.test(n.params[0]?.name ?? '') && /^(?:res|response)$/.test(n.params[1]?.name ?? '')) out.push({ fn: n, path });
    for (const k of kids(n)) visit(k, [...path, n]);
  };
  visit(program, []);
  return out;
}

// The numbers of the body it uses, as [{ field, at, doubt }]: doubt is null
// where nothing holds them from below, a text where that was not told.
export function loose({ fn }) {
  const req = fn.params[0].name;
  const isBody = (n) => { const q = bare(n); return isMember(q) && q.property.name === 'body' && bare(q.object).name === req || q?.type === 'LogicalExpression' && isBody(q.left); };
  const bodies = new Set();
  const local = new Map();
  const field = (n) => {
    const q = bare(n);
    if (q?.type === 'Identifier') return local.get(q.name) ?? null;
    if (isMember(q) && !q.computed && (isBody(q.object) || bodies.has(bare(q.object).name))) return q.property.name;
    if (isCall(q) && NUMBER.test(bare(q.callee).name ?? '')) return field(q.arguments[0]);
    if (q?.type === 'UnaryExpression' && q.operator === '+') return field(q.argument);
    return q?.type === 'LogicalExpression' ? field(q.left) : null;
  };
  some(fn.body, (n) => {
    if (n.type !== 'VariableDeclarator' || !n.init) return false;
    if (n.id.type === 'Identifier') { if (isBody(n.init)) bodies.add(n.id.name); else { const f = field(n.init); if (f) local.set(n.id.name, f); } }
    if (n.id.type === 'ObjectPattern' && (isBody(n.init) || bodies.has(bare(n.init).name))) for (const q of n.id.properties) { const v = q.value?.type === 'AssignmentPattern' ? q.value.left : q.value; if (q.type === 'ObjectProperty' && v?.type === 'Identifier') local.set(v.name, q.key.name); }
    return false;
  });
  const uses = new Map();
  const held = new Map();
  const put = (map, k, v) => { if (!map.has(k)) map.set(k, v); };
  const low = (n) => { const q = bare(n); return q?.type === 'NumericLiteral' ? q.value <= 1 : q?.type === 'Identifier' && /min/i.test(q.name); };
  const visit = (n, up) => {
    const f = n.type === 'Identifier' && !local.has(n.name) ? null : field(n);
    if (f && WORTH.test(f)) {
      if (up?.type === 'BinaryExpression' && /^[<>]=?$/.test(up.operator)) put(held, f + (low(up.left === n ? up.right : up.left) ? '|low' : '|other'), true);
      else if (up?.type === 'BinaryExpression' && ['*', '-', '/'].includes(up.operator) || up?.type === 'AssignmentExpression' && /^[*+-]=$/.test(up.operator) && up.right === n) put(uses, f, n);
      else if (isCall(up) && up.arguments.includes(n) && !NUMBER.test(bare(up.callee).name ?? '')) {
        const by = named(up.callee) ?? '';
        if (by === 'max' && bare(up.callee).object?.name === 'Math') put(held, `${f}|low`, true);
        else if (!/^(?:isNaN|isInteger|isFinite|isSafeInteger|json|send|log|info|error|min|round|floor|ceil)$/.test(by)) put(held, `${f}|given`, by);
      }
      if (n.type !== 'Identifier') return;
    }
    if (isCall(n) && isMember(bare(n.callee)) && KEEPS.test(bare(n.callee).property.name ?? '')) {
      for (const a of n.arguments) some(a, (q) => { if (q.type === 'ObjectProperty') { const g = field(q.value); if (g && WORTH.test(g)) put(uses, g, q.value); } return false; });
    }
    for (const k of kids(n)) visit(k, n);
  };
  visit(fn.body, null);
  return [...uses].filter(([f]) => !held.has(`${f}|low`)).map(([f, at]) => ({ field: f, at, doubt: held.has(`${f}|given`) ? `${f} is handed to ${held.get(`${f}|given`)}(), and whether that bounds it was not seen` : null }));
}

// How a handler gets on a path: { route, method } with a doubt, or null where
// something reads the body before it, which is judged where that is written.
export function onPath(texts, file, { fn, path }) {
  const near = path.findLast((n) => isCall(n) && VERBS.test(bare(n.callee).property?.name ?? '') && n.arguments[0]?.type === 'StringLiteral');
  if (near) return judged(texts, file, near, near.arguments.find((a) => a.start <= fn.start && fn.end <= a.end));
  const at = [...path].reverse().find((n) => isFn(n) && n.id || n.type === 'VariableDeclarator' || n.type === 'AssignmentExpression' || n.type === 'ObjectProperty' || isFn(n) && n.key);
  const name = fn.id?.name ?? fn.key?.name ?? (at?.type === 'AssignmentExpression' ? named(at.left) : at?.id?.name ?? at?.key?.name);
  const lost = { method: 'POST', route: null, doubt: 'the path this handler answers on was not seen, nor what stands in front of it' };
  if (!name) return lost;
  const last = file.split('/').at(-1).replace(/\.\w+$/, '');
  for (const f of texts.files) {
    const text = texts.text(f);
    if (!new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(text) || f !== file && !text.includes(last) && !text.includes(file.split('/').at(-2) ?? last)) continue;
    const program = texts.program(f);
    let hit = null;
    if (program) some(program, (n) => { if (!hit && isCall(n) && VERBS.test(bare(n.callee).property?.name ?? '')) { const by = n.arguments.find((a) => named(a) === name || isCall(bare(a)) && bare(a).arguments.some((b) => named(b) === name)); if (by) hit = [n, by]; } return !!hit; });
    if (hit) return judged(texts, f, ...hit);
  }
  return lost;
}

function judged(texts, file, call, by) {
  const text = texts.text(file);
  const program = texts.program(file);
  const of = bare(call.callee).object;
  const chain = isCall(bare(of)) ? bare(of).arguments : [];
  const inFront = [...chain, ...call.arguments.slice(0, call.arguments.indexOf(by))].filter((a) => a.type !== 'StringLiteral').map((a) => text.slice(a.start, a.end));
  // What the whole router has in front, or the part of it this path is under.
  const first = call.arguments[0];
  const route = first?.type === 'StringLiteral' ? first.value : '/';
  const guards = [];
  some(program, (n) => { if (isCall(n) && bare(n.callee).property?.name === 'use' && n.start < call.start && named(bare(n.callee).object) === named(of) && (n.arguments[0]?.type !== 'StringLiteral' || route.startsWith(n.arguments[0].value))) for (const a of n.arguments) if (a.type !== 'StringLiteral' && !isFn(a)) guards.push(text.slice(a.start, a.end)); return false; });
  const mounts = [];
  for (const f of texts.files) {
    if (!/\.use\(/.test(texts.text(f)) || f === file) continue;
    const p = texts.program(f);
    if (p) some(p, (n) => { if (isCall(n) && bare(n.callee).property?.name === 'use' && n.arguments.some((a) => { const s = named(a); return s && brings(texts, f, p, s) === file; })) mounts.push(...n.arguments.map((a) => texts.text(f).slice(a.start, a.end))); return false; });
  }
  const method = (bare(call.callee).property.name).toUpperCase();
  if (inFront.some((s) => CHECKS.test(s))) return null;
  const staff = [...inFront, ...guards, ...mounts].find((s) => STAFF.test(s)) ?? (STAFF.test(route) ? route : null);
  return { method: method === 'ALL' ? 'POST' : method, route, doubt: staff ? `${staff.replace(/\s+/g, ' ').slice(0, 60)} stands in front, so it may be that only staff send this value` : null };
}

// The file a name of another file's comes from, by import or by require().
function brings(texts, file, program, name) {
  let spec = null;
  some(program, (n) => {
    if (n.type === 'ImportDeclaration' && n.specifiers.some((q) => q.local.name === name)) spec = n.source.value;
    if (n.type === 'VariableDeclarator' && n.init && n.id.name === name && isCall(bare(n.init)) && bare(n.init).callee.name === 'require') spec = bare(n.init).arguments[0]?.value;
    if (isCall(n) && n.callee.name === 'require' && name === 'require') spec = n.arguments[0]?.value;
    return !!spec;
  });
  return spec ? texts.resolve(file, spec).file : null;
}

// Whether the project's own tables or models hold a field from below.
export function heldBelow(texts, field) {
  const f = field.replace(/\$/g, '\\$');
  return texts.files.some((file) => new RegExp(`\\b${f}\\s*:\\s*\\{[^{}]*\\bmin\\s*:`).test(texts.text(file)));
}
