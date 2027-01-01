// How an error gets to the answer that holds it, as far as the code around the
// answer shows: what is asked of the error first, and what can fail before it.
// It decides no safety. It lets a text name what stands there, with its line,
// where the check that reads the answer could not work out what it means.

const WRAP = /^(?:TSAsExpression|TSNonNullExpression|TSSatisfiesExpression|TSTypeAssertion|ParenthesizedExpression|AwaitExpression|ChainExpression)$/;
const bare = (n) => { let at = n; while (at && WRAP.test(at.type)) at = at.expression ?? at.argument; return at; };
const isFn = (n) => /^(?:Arrow)?Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra', 'typeAnnotation', 'typeParameters', 'returnType'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));
const keyOf = (n) => (!isMember(n) ? null : !n.computed ? n.property.name ?? null : n.property.type === 'StringLiteral' ? n.property.value : null);
const rootOf = (n) => { let at = bare(n); while (isMember(at) || isCall(at)) at = bare(isCall(at) ? at.callee : at.object); return at?.type === 'Identifier' ? at.name : null; };
const named = (p) => (!p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'AssignmentPattern' ? named(p.left) : p.type === 'RestElement' ? named(p.argument) : p.type === 'ObjectPattern' ? p.properties.flatMap((q) => named(q.type === 'ObjectProperty' ? q.value : q)) : p.type === 'ArrayPattern' ? p.elements.flatMap(named) : []);
const leaves = (n) => /^(?:Return|Throw|Break|Continue)Statement$/.test(n?.type ?? '') || n?.type === 'BlockStatement' && leaves(n.body.at(-1));
const short = (text, n) => { const s = text.slice(n.start, n.end).replace(/\s+/g, ' ').replace(/`/g, "'"); return s.length > 60 ? `${s.slice(0, 57)}...` : s; };
const line = (n) => n.loc.start.line;

const mentions = (n, names) => some(n, (x) => x.type === 'Identifier' && names.has(x.name)) && readsOne(n, names);
// { error: 1 } and row.error name no variable.
function readsOne(n, names) {
  if (n.type === 'Identifier') return names.has(n.name);
  if (isMember(n)) return readsOne(n.object, names) || n.computed && readsOne(n.property, names);
  if (n.type === 'ObjectProperty') return readsOne(n.value, names) || n.computed && readsOne(n.key, names);
  return kids(n).some((k) => readsOne(k, names));
}

// Whether a test tells one error from another: that there is one, that it is an Error, or that it has a text, does not.
function tells(t, names) {
  const n = bare(t);
  if (!n || !mentions(n, names)) return false;
  if (n.type === 'Identifier') return false;
  if (n.type === 'UnaryExpression') return tells(n.argument, names);
  if (n.type === 'LogicalExpression') return tells(n.left, names) || tells(n.right, names);
  if (isMember(n)) return !/^(?:message|stack|error|length)$/.test(keyOf(n) ?? '');
  if (n.type === 'BinaryExpression') {
    if (n.operator === 'instanceof') return !(bare(n.right).type === 'Identifier' && /^(?:Error|Object)$/.test(bare(n.right).name));
    if (n.operator === 'in') return !/^(?:message|stack)$/.test(bare(n.left).value ?? '');
    const sides = [bare(n.left), bare(n.right)];
    if (sides.some((s) => s.type === 'UnaryExpression' && s.operator === 'typeof')) return false;
    if (sides.some((s) => s.type === 'NullLiteral' || s.name === 'undefined' || s.type === 'StringLiteral' && !s.value)) return sides.some((s) => tells(s, names));
  }
  return true;
}

const LOGS = /^(?:console|logger|log|winston|pino|Sentry|span|process)$/;
const ANSWERS = /^(?:res|reply|response|resp|ctx|c)$/;
const PURE = /^(?:Object|Array|Math|Number|String|Boolean|Date|Set|Map|Symbol|Promise|RegExp|parseInt|parseFloat|encodeURIComponent|Headers|FormData|URLSearchParams|AbortController|Buffer|Error)$/;
const METHOD = /^(?:map|filter|reduce|forEach|find|findIndex|some|every|sort|includes|push|pop|shift|has|append|slice|splice|concat|join|split|trim|trimStart|trimEnd|toLowerCase|toUpperCase|replace|replaceAll|startsWith|endsWith|indexOf|test|match|padStart|toString|toISOString|getTime|toFixed|keys|values|entries|flat|flatMap|at|charAt)$/;
const RUNTIME = /^(?:json|text|formData|arrayBuffer|blob)$/;
// What can fail in a piece of code: { throws, asks, plain }, the errors it raises itself, the calls that were not read, and what the runtime fails at in its own words.
function fails(block, program, text, find, depth = 0, out = { throws: [], asks: [], plain: [] }, near = true) {
  const local = (name) => { for (const s of program.body) { const d = s.type === 'ExportNamedDeclaration' ? s.declaration : s; if (d?.type === 'FunctionDeclaration' && d.id?.name === name) return d; if (d?.type === 'VariableDeclaration') for (const v of d.declarations) if (v.id.name === name && isFn(v.init)) return v.init; } return null; };
  const look = (n) => {
    // What a try inside catches does not get here, unless it is thrown on.
    if (n.type === 'TryStatement' && n.handler) { const held = new Set(named(n.handler.param)); if (held.size && some(n.handler.body, (x) => x.type === 'ThrowStatement' && mentions(x, held))) look(n.block); look(n.handler.body); if (n.finalizer) look(n.finalizer); return; }
    if (n.type === 'ThrowStatement') { const a = bare(n.argument); if (a?.type === 'NewExpression') { out.throws.push({ node: a, far: near === false, built: (a.arguments ?? []).some((x) => some(x, (y) => y.type === 'Identifier')) }); (a.arguments ?? []).forEach(look); return; } out.asks.push({ name: null, node: n }); }
    if (isCall(n) || n.type === 'NewExpression') {
      const c = bare(n.callee);
      const on = isMember(c) ? rootOf(c.object) : null;
      const name = isMember(c) ? keyOf(c) : c.name ?? null;
      const quiet = on && (LOGS.test(on) || ANSWERS.test(on) && !(RUNTIME.test(name ?? '') && !n.arguments.length)) || /^(?:req|request)$/.test(keyOf(bare(c.object ?? c)) ?? c.object?.name ?? '') && /^(?:header|query|param|get)$/.test(name ?? '') || /^(?:headers|searchParams|cookies)$/.test(keyOf(bare(c.object ?? c)) ?? c.object?.name ?? '') || PURE.test(on ?? name ?? '') || on !== null && METHOD.test(name ?? '') || isMember(c) && METHOD.test(name ?? '') || n.type === 'NewExpression' && PURE.test(name ?? '') || c.type === 'Import';
      if (!on && name === 'fetch' || n.type === 'NewExpression' && /^(?:URL|Response)$/.test(name ?? '') || on === 'JSON' || on === 'Response' || isMember(c) && RUNTIME.test(name ?? '') && !n.arguments.length) out.plain.push({ name: name === 'URL' ? 'new URL' : on === 'Response' ? `Response.${name}` : on === 'JSON' ? `JSON.${name}` : name, node: n });
      else if (!quiet) { const here = !on && name && depth < 3 && near ? local(name) : null; const fn = here ?? (!on && name && depth < 3 ? find?.(name, near ? null : block) : null); if (fn) fails(fn.body, program, text, find, depth + 1, out, near && !!here); else out.asks.push({ name: isMember(c) ? `${c.object.type === 'Identifier' ? `${c.object.name}.` : isMember(c.object) ? `${keyOf(c.object)}.` : ''}${name}` : name, node: n }); }
    }
    for (const k of kids(n)) look(k);
  };
  look(block);
  return out;
}

// { kind, name, from, to, tests, fails } of the error that an answer at a place holds; null where the code around it takes none.
// kind: 'try', 'catch' for .catch(), 'handler' for a function that is handed the error.
// find(name, body): the function that a name stands for, in this file or in the one that holds that body.
export function errorWay(program, text, at, name = null, find = null) {
  const path = [];
  for (let n = program; n;) { path.push(n); n = kids(n).find((k) => k.start <= at && at < k.end); }
  let i = path.length - 1;
  const IS_ERROR = /^(?:e|err|error|ex|exception)$/i;
  // (c, err) and (err, req, res, next): a function that is handed the error.
  const param = (n) => (n.type === 'CatchClause' ? n.param : isFn(n) ? n.params.find((p) => named(p).some((x) => (name ? x === name : IS_ERROR.test(x)))) : null);
  const takes = (n, k) => { const p = named(param(n)); return p.length > 0 && (!name || p.includes(name)) && (n.type === 'CatchClause' || IS_ERROR.test(p[0]) || isCall(path[k - 1]) && /^(?:catch|onError|setErrorHandler)$/.test(keyOf(bare(path[k - 1].callee)) ?? '')); };
  for (; i >= 0 && !takes(path[i], i); i--);
  if (i < 0) return null;
  const scope = path[i];
  const names = new Set(named(param(scope)));
  const made = new Map();
  some(scope.body, (n) => {
    if (n.type === 'VariableDeclarator' && n.init && n.start < at && mentions(n.init, names)) for (const x of named(n.id)) { names.add(x); made.set(x, n.init); }
    return false;
  });
  const tests = new Map();
  const note = (t) => { if (t && tells(t, names) && !tests.has(t.start)) tests.set(t.start, { line: line(t), said: short(text, t) }); };
  // The tests around one place, up to where the error is taken.
  const around = (to, top) => {
    const way = [];
    for (let n = top; n;) { way.push(n); n = kids(n).find((k) => k.start <= to && to < k.end); }
    way.forEach((n, k) => {
      const next = way[k + 1];
      if (/^(?:IfStatement|ConditionalExpression)$/.test(n.type) && next && next !== n.test) note(n.test);
      if (n.type === 'LogicalExpression' && next === n.right && n.operator !== '??') note(n.left);
      if (n.type === 'SwitchCase' && next !== n.test) note(way[k - 1].discriminant);
      const list = Array.isArray(n.body) ? n.body : n.type === 'SwitchCase' ? n.consequent : null;
      for (const s of list ?? []) { if (s === next || s.start >= to) break; if (s.type === 'IfStatement' && leaves(s.consequent)) note(s.test); }
    });
    return way;
  };
  const way = around(at, scope.body);
  const answer = way.find((n) => (isCall(n) || n.type === 'NewExpression' || n.type === 'ReturnStatement') && n.start <= at && n.start >= at - 400 && mentions(n, names) && !isFn(n)) ?? null;
  const seen = new Set();
  const inside = (n, top) => { const refs = []; some(n, (x) => { if (x.type === 'Identifier' && names.has(x.name)) refs.push(x); return false; }); for (const r of refs.slice(0, 12)) { around(r.start, top); if (made.has(r.name) && !seen.has(r.name)) { seen.add(r.name); inside(made.get(r.name), made.get(r.name)); } } };
  if (answer) inside(answer, answer);
  const up = path[i - 1];
  const block = scope.type === 'CatchClause' ? up.block : isCall(up) && isMember(bare(up.callee)) && keyOf(bare(up.callee)) === 'catch' ? bare(up.callee).object : null;
  // json({ error: saveText(err) }): what it is handed to may tell one from another.
  const helpers = new Set();
  const given = (n) => some(n, (x) => { if (isCall(x) && x.arguments.some((a) => bare(a).type === 'Identifier' && names.has(bare(a).name))) { const c = bare(x.callee); const f = isMember(c) ? keyOf(c) : c.name; const on = isMember(c) ? rootOf(c.object) : null; if (f && !(on ? LOGS.test(on) || ANSWERS.test(on) || /^(?:JSON|Object)$/.test(on) : /^(?:String|Boolean)$/.test(f))) helpers.add(f); } return false; });
  if (answer) given(answer);
  for (const x of seen) given(made.get(x));
  return { start: scope.start, end: scope.end, helpers: [...helpers], kind: scope.type === 'CatchClause' ? 'try' : block ? 'catch' : 'handler', line: line(scope), from: block && line(block), to: block && block.loc.end.line, tests: [...tests.values()].sort((a, b) => a.line - b.line), fails: block && fails(block, program, text, find) };
}

const list = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);
// The reason of it, in words; null where nothing could be said.
export function wayOf(w) {
  if (!w) return null;
  if (w.tests.length) return `the code asks something of the error before it sends this (${list(w.tests.slice(-2).map((t) => `\`${t.said}\`, line ${t.line}`))}), and which errors get here was not worked out`;
  if (w.helpers.length) return `${w.helpers[0]}() is given the error first, and what it leaves of it was not worked out`;
  if (!w.fails) return 'this is a function that is handed the error, nothing in it tells one error from another before this, and what can be handed to it was not worked out';
  const where = w.kind === 'try' ? `the try block (${w.from === w.to ? `line ${w.from}` : `lines ${w.from} to ${w.to}`})` : `what stands before .catch() (line ${w.to})`;
  const calls = [...new Set(w.fails.asks.map((a) => a.name).filter(Boolean))];
  const own = w.fails.throws.length ? `, which raises errors of its own as well${raisedAt(w)}` : '';
  if (calls.length) return `nothing here tells one error from another, so it is the text of whatever fails in ${where}${own}: it calls ${list(calls.slice(0, 3).map((c) => `${c}()`))}${calls.length > 3 ? ' and others' : ''}, and what ${calls.length > 1 ? 'those throw' : 'that throws'} was not worked out`;
  return mild(w) ?? `which errors ${where} can end in was not worked out`;
}
const raisedAt = (w) => { const near = w.fails.throws.find((t) => !t.far); return near ? ` (line ${line(near.node)})` : ''; };
// The same of an error that is taken far from the answer.
export function takenOf(w, place) {
  const calls = [...new Set((w?.fails?.asks ?? []).map((a) => a.name).filter(Boolean))];
  if (!calls.length) return `it is the text of an error that is taken at ${place}, and which errors end there was not worked out`;
  return `it is the text of an error that is taken at ${place}, after ${w.from === w.to ? `line ${w.from}` : `lines ${w.from} to ${w.to}`} there, which call${w.from === w.to ? 's' : ''} ${list(calls.slice(0, 3).map((c) => `${c}()`))}${calls.length > 3 ? ' and others' : ''}, and what ${calls.length > 1 ? 'those throw' : 'that throws'} was not worked out`;
}
// Where nothing that was seen to fail has a text of a database or a library: the app's own errors, and what the runtime says of a request or a text.
export function mild(w) {
  if (!w?.fails || w.fails.asks.length || !w.fails.throws.length && !w.fails.plain.length) return null;
  const plain = [...new Set(w.fails.plain.map((p) => `${p.name}()`))];
  const own = w.fails.throws.length ? `errors that the project raises itself${raisedAt(w)}${w.fails.throws.some((t) => t.built) ? ', some with a text that it puts together there,' : ''}` : null;
  return `all that was seen to fail before it is ${[own, plain.length ? `${list(plain.slice(0, 3))} of the platform` : null].filter(Boolean).join(' and ')}`;
}
