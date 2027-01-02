// Which errors can get to the line that sends one, where the code around it says so: only those with a status under 500,
// or only those of one class. The question stays, and is asked of those alone.
import { bare, children } from './flow.js';
import { read } from './lets-through.js';
import { importOf } from './own-throws.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const every = (n, f, up = []) => { f(n, up); for (const c of children(n)) every(c, f, [...up, n]); };
const line = (n) => n.loc.start.line;
const leaves = (n) => /^(?:Return|Throw)Statement$/.test((n?.type === 'BlockStatement' ? n.body.at(-1) : n)?.type ?? '');
const STATUS = /^(?:statusCode|status)$/;

// The one error whose text is sent, under each name it has there, and the names that hold its status. A status of
// anything else, such as the answer's own, says nothing of which errors get here.
function namesIn(fn, catches, sent) {
  const handed = new Set([...fn.params.map((p) => bare(p)), ...catches.map((c) => c.param)].filter((p) => p?.type === 'Identifier').map((p) => p.name));
  const made = [];
  const again = new Set();
  every(fn.body, (n, up) => {
    if (n.type === 'VariableDeclarator' && n.init) made.push({ id: n.id, init: bare(n.init), fixed: up.at(-1).kind === 'const' });
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') again.add(n.left.name);
    if (n.type === 'AssignmentExpression' && isMember(n.left) && (n.left.computed || STATUS.test(n.left.property.name ?? ''))) again.add(bare(n.left.object).name);
    if (isCall(n) && isMember(n.callee) && bare(n.callee.object).name === 'Object' && /^(?:assign|definePropert(?:y|ies))$/.test(n.callee.property.name ?? '') && n.arguments[0]) again.add(bare(n.arguments[0]).name);
  });
  const twice = new Set(made.map((m) => m.id.name).filter((name, i, all) => name && all.indexOf(name) !== i));
  const sure = made.filter((m) => m.fixed && !twice.has(m.id.name));
  const first = (name, seen = new Set()) => { const m = sure.find((s) => s.id.name === name && s.init.type === 'Identifier'); return m && !seen.has(name) ? first(m.init.name, seen.add(name)) : name; };
  const asked = new Set([...sent(fn.body)].map((name) => first(name)).filter((name) => handed.has(name)));
  const errors = new Set(asked.size === 1 ? asked : []);
  for (let more = true; more;) { more = false; for (const m of sure) if (m.id.type === 'Identifier' && m.init.type === 'Identifier' && errors.has(m.init.name) && !errors.has(m.id.name)) { errors.add(m.id.name); more = true; } }
  if ([...again].some((name) => errors.has(name))) errors.clear();
  // none: what an error without a status counts as, where the code says it.
  const statusOf = (v) => {
    const n = bare(v);
    if (isMember(n) && !n.computed && STATUS.test(n.property.name) && errors.has(bare(n.object).name)) return { none: null };
    if (n.type === 'LogicalExpression' && /^(?:\|\||\?\?)$/.test(n.operator)) { const of = statusOf(n.left); const other = bare(n.right); return of && of.none === null && other.type === 'NumericLiteral' ? { none: other.value } : null; }
    // error.statusCode >= 400 ? error.statusCode : 500, where the question itself turns away an error without one.
    if (n.type === 'ConditionalExpression') { const of = statusOf(n.consequent); const other = bare(n.alternate); return of && of.none === null && other.type === 'NumericLiteral' && hasOne(n.test) ? { none: other.value } : null; }
    return null;
  };
  const hasOne = (test) => {
    const n = bare(test);
    if (n.type === 'LogicalExpression') return n.operator === '&&' && (hasOne(n.left) || hasOne(n.right));
    return isMember(n) ? !!statusOf(n) : n.type === 'BinaryExpression' && /^>=?$/.test(n.operator) && isMember(bare(n.left)) && !!statusOf(n.left);
  };
  const statuses = new Map();
  for (const m of sure) {
    if (m.id.type === 'Identifier') { const of = statusOf(m.init); if (of) statuses.set(m.id.name, of); }
    if (m.id.type === 'ObjectPattern' && errors.has(m.init.name)) for (const p of m.id.properties) if (p.type === 'ObjectProperty' && STATUS.test(p.key.name ?? '') && p.value.type === 'Identifier') statuses.set(p.value.name, { none: null });
  }
  return { errors, sure, status: (v) => statuses.get(bare(v).name) ?? statusOf(v) };
}

// Whether a question that came out as yes (or as no) leaves only errors with a status under 500.
function under500(test, yes, names) {
  const n = bare(test);
  if (n.type === 'UnaryExpression' && n.operator === '!') return under500(n.argument, !yes, names);
  if (n.type === 'LogicalExpression' && n.operator === (yes ? '&&' : '||')) return under500(n.left, yes, names) || under500(n.right, yes, names);
  if (n.type !== 'BinaryExpression') return false;
  const turned = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
  const [value, op, than] = bare(n.right).type === 'NumericLiteral' ? [n.left, n.operator, bare(n.right).value] : bare(n.left).type === 'NumericLiteral' ? [n.right, turned[n.operator], bare(n.left).value] : [];
  const of = value && names.status(value);
  if (!of || of.none !== null && of.none < 500) return false;
  if (yes) return op === '<' && than <= 500 || op === '<=' && than < 500;
  // An error without a status is not 500 or more either, so it gets by unless it was given one.
  return of.none !== null && (op === '>=' && than <= 500 || op === '>' && than < 500);
}
function oneClass(test, yes, names) {
  const n = bare(test);
  if (n.type === 'UnaryExpression' && n.operator === '!') return oneClass(n.argument, !yes, names);
  if (n.type === 'LogicalExpression' && n.operator === (yes ? '&&' : '||')) return oneClass(n.left, yes, names) ?? oneClass(n.right, yes, names);
  return yes && n.type === 'BinaryExpression' && n.operator === 'instanceof' && names.errors.has(bare(n.left).name) ? bare(n.right) : null;
}

// Where the others get there too, with a text of their own in its place, it is the field that is kept to those errors.
// What every question on the way to a place leaves, by the first that says it: [answer, its line].
function onTheWay(path, ask) {
  for (let i = path.length - 2; i >= 0 && !isFn(path[i]); i--) {
    const [n, next] = [path[i], path[i + 1]];
    const met = (test, yes) => { const got = ask(test, yes); return got ? [got, line(test)] : null; };
    let got = null;
    if (/^(?:If|Conditional)/.test(n.type) && next !== n.test) got = met(n.test, next === n.consequent);
    else if (n.type === 'LogicalExpression' && next === n.right && n.operator !== '??') got = met(n.left, n.operator === '&&');
    else if (n.type === 'BlockStatement') for (const s of n.body.slice(0, n.body.indexOf(next))) if (!got && s.type === 'IfStatement' && !s.alternate && leaves(s.consequent)) got = met(s.test, false);
    if (got) return got;
  }
  return null;
}

// The answer at a line: each place where the field of the error is read for it, or the whole of it.
function placesOf(program, at, field, name) {
  const calls = [];
  every(program, (n, up) => { if (isCall(n) && line(n) === at && !calls.some((c) => c.path.includes(n) || c.n.start <= n.start && n.end <= c.n.end)) calls.push({ n, path: [...up, n] }); });
  if (calls.length !== 1) return null;
  const [call] = calls;
  const own = call.path.findLastIndex(isFn);
  const fn = call.path[own];
  if (!fn) return null;
  const catches = call.path.slice(own).filter((n) => n.type === 'CatchClause');
  const sent = (body) => {
    const given = new Set();
    for (const a of call.n.arguments) every(a, (n) => { if (n.type === 'Identifier') given.add(n.name); });
    const [here, before] = [new Set(), new Set()];
    every(body, (n, up) => { if (field && isMember(n) && !n.computed && n.property.name === field && bare(n.object).type === 'Identifier') {
      // Read for the answer itself, or for a name that the answer gives.
      if (up.includes(call.n)) here.add(bare(n.object).name);
      else if (given.has(up.find((u) => u.type === 'VariableDeclarator' && call.path.includes(up[up.indexOf(u) - 2]))?.id.name)) before.add(bare(n.object).name);
    } });
    return here.size ? here : before.size ? before : new Set([name]);
  };
  const names = namesIn(fn, catches, sent);
  const reads = [];
  every(fn.body, (n, up) => { if (field && isMember(n) && !n.computed && n.property.name === field && names.errors.has(bare(n.object).name)) reads.push([fn, ...up, n]); });
  // Read before, for a name that the answer gives: only where every place that reads it is for this answer.
  const inside = reads.filter((p) => p.includes(call.n));
  const before = reads.filter((p) => { const d = p.find((n) => n.type === 'VariableDeclarator'); return !inside.length && d?.id.type === 'Identifier' && call.path.includes(p.findLast((n) => n.type === 'BlockStatement')) && names.sure.some((m) => m.id === d.id); });
  return { names, whole: call.path, parts: inside.length ? inside : before.length === reads.length ? before : [] };
}

function narrowed(places, ask, same) {
  const whole = onTheWay(places.whole, ask);
  if (whole) return [...whole, true];
  const got = places.parts.map((p) => onTheWay(p, ask));
  return got.length && got.every((g) => g && same(g[0], got[0][0])) ? [...got[0], false] : null;
}

const one = (name) => `${/^(?:[AEIOU]|H(?:TTP|ttp))/.test(name) ? 'an' : 'a'} ${name}`;
const STATUS_ASKED = /(\S+) is used on these routes, and whether an error of it that has a status can get here was not followed\. If an error of a database or a library gets here it is a problem: its text can name tables, files or queries\. Log that on the server, and answer with a message of your own\./;
const FIELD_ASKED = /what ((\S+)\.(\w+)) says was not seen\. If it repeats what a database or a library said, it is a problem: that can name tables, files or queries\. Log that on the server, and answer with a message of your own\./;

// files: where a class of the project may be written.
export function sayWhichErrors(root, files, f) {
  const [at] = f.where.locations ?? [];
  const byStatus = STATUS_ASKED.exec(f.message);
  const byField = byStatus ? null : FIELD_ASKED.exec(f.message);
  const program = at && (byStatus || byField) && read(root, at.file)?.program;
  if (!program) return;
  const field = byField?.[3] ?? /sends \S+\.(\w+) to the client/.exec(f.message)?.[1] ?? /with the (\w+) of an error in it/.exec(f.message)?.[1];
  // The report's own name for it, which is at times only a word for it: what the code reads goes first.
  const called = byField?.[2] ?? /sends (?:String\()?([\w$]+)(?:\.\w+)?\)? to the client/.exec(f.message)?.[1] ?? /which holds ([\w$]+)/.exec(f.message)?.[1];
  const places = placesOf(program, at.line, field, called);
  if (!places) return;
  if (byStatus) {
    const got = narrowed(places, (test, yes) => under500(test, yes, places.names), () => true);
    if (!got) return;
    f.message = f.message.replace(STATUS_ASKED, () => `${got[2] ? 'only an error with a status under 500 gets to this line' : 'what an error says is sent only where its status is under 500'} (${at.file}:${got[1]}), and whether ${byStatus[1]}, which is used on these routes, gives one of its own such a status was not followed. Where it does, see what that error says: if it names tables, files or queries, answer it with a message of your own.`);
    if (f.kerckhoffs.fix?.note) f.kerckhoffs.fix.note = `Keep the status as it is: 500 for all of these would tell callers that the server failed. Where ${byStatus[1]} puts a status under 500 on an error of its own, give that one a message of yours, and log what it said. The errors you raise for the caller on purpose may say what they say.`;
    return;
  }
  const nameOf = (c) => (c.type === 'Identifier' ? c.name : isMember(c) && !c.computed && bare(c.object).type === 'Identifier' ? c.property.name : null);
  const got = narrowed(places, (test, yes) => oneClass(test, yes, places.names), (a, b) => nameOf(a) === nameOf(b));
  const name = got && nameOf(got[0]);
  if (!name) return;
  const from = importOf(program, got[0].type === 'Identifier' ? name : bare(got[0].object).name)?.from;
  const made = [];
  if (!from || /^[./]/.test(from)) for (const file of files) { const it = read(root, file); if (it?.text.includes(`class ${name}`)) every(it.program, (n) => { if (/^Class/.test(n.type) && n.id?.name === name) made.push(`${file}:${line(n)}`); }); }
  const which = made.length === 1 ? ` (${made[0]})` : from && !/^[./]/.test(from) ? ` of ${from}` : '';
  f.message = f.message.replace(FIELD_ASKED, () => `${got[2] ? `only ${one(name)}${which} gets to this line (${at.file}:${got[1]}), and what ${byField[1]} of it says was not seen` : `${byField[1]} is sent only where the error is ${one(name)}${which}, asked at ${at.file}:${got[1]}, and what it says there was not seen`}. If that repeats what a database or a library said, it is a problem: it can name tables, files or queries. Then log it on the server, and give a text of your own there.`);
  if (f.kerckhoffs.fix?.note) f.kerckhoffs.fix.note = `Look at what ${one(name)} is given as ${byField[3]} where one is made. Where that is what a database or a library said, log it on the server and give a text of your own instead. Otherwise nothing is to be changed.`;
}
