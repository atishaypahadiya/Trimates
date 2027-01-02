// Where the error in an answer may come from, for a text that leaves it to a
// person: the calls of the try block with their lines, and the test that stands
// around the answer. It names what is there and says of none that it is safe, so
// nothing may be lowered or kept silent because of it.

import { bare, children } from './flow.js';
import { meaning, means } from './said.js';

const isFn = (n) => /^(?:Arrow)?Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const keyOf = (n) => (n.computed ? null : n.property.name ?? null);
const lineOf = (n) => n.loc.start.line;
const pathTo = (node, at) => { const path = []; for (let n = node; n; n = children(n).find((k) => k.start <= at && at < k.end)) path.push(n); return path; };
const has = (n, name) => n.type === 'Identifier' && n.name === name || children(n).some((k) => has(k, name));
const leaves = (n) => /^(?:Return|Throw)Statement$/.test(n?.type ?? '') || n?.type === 'BlockStatement' && leaves(n.body.at(-1));
const cut = (s) => { const one = s.replace(/\s+/g, ' ').replace(/`/g, "'"); return one.length > 60 ? `${one.slice(0, 57)}...` : one; };

// reply.status(200).send(x) gives the answer: what throws is in what it is handed.
const ANSWERS = /^(?:status|code|json|send|text|html|body|redirect|header|headers|type|set|end)$/;
const ON_ANSWER = /^(?:c|ctx|context|res|reply|response|rep)$/;
export const answers = (callee) => { let n = callee; if (!isMember(n) || !ANSWERS.test(keyOf(n) ?? '')) return false; while (isMember(n) || isCall(n)) { if (isMember(n) && /^req(?:uest)?$/.test(keyOf(n) ?? '')) return false; n = bare(isCall(n) ? n.callee : n.object); } return n.type === 'Identifier' && ON_ANSWER.test(n.name); };

// c.req.json() says no more than that the body is no JSON.
export const readsRequest = (callee) => isMember(callee) && isMember(bare(callee.object)) && /^req(?:uest)?$/.test(keyOf(bare(callee.object)) ?? '') || isMember(callee) && /^req(?:uest)?$/.test(bare(callee.object).name ?? '');

// What a block calls or waits for itself, in order; not what a function in it or a try of its own holds.
// In Hono, what goes wrong behind next() is answered by the app's error handler and never thrown back to who called it.
function callsOf(block, hono = false) {
  const waited = []; const other = []; const reads = [];
  const look = (n, awaited) => {
    if (isFn(n) || n.type === 'TryStatement' && n.handler) return;
    if (isCall(n) || n.type === 'TaggedTemplateExpression') {
      const callee = bare(n.callee ?? n.tag);
      if (hono && callee.name === 'next' && !n.arguments?.length) return;
      const name = callee.type === 'Identifier' ? callee.name : isMember(callee) && keyOf(callee) ? `${bare(callee.object).type === 'Identifier' ? `${bare(callee.object).name}.` : ''}${keyOf(callee)}` : null;
      if (name && !answers(callee)) (readsRequest(callee) ? reads : awaited ? waited : other).push({ name: n.tag ? null : name.split('.').at(-1), said: n.tag ? `${name}\`...\``.replace(/`/g, "'") : `${name}()`, line: lineOf(isMember(callee) ? callee.property : n) });
    } else if (awaited && n.type === 'Identifier') waited.push({ said: `await ${n.name}`, line: lineOf(n) });
    for (const k of children(n)) look(k, n.type === 'AwaitExpression' && k === n.argument || n.type === 'ForOfStatement' && n.await && k === n.right);
  };
  look(block, false);
  return { first: waited.length ? waited : other.length ? other : reads, all: waited.length + other.length + reads.length };
}

const inHono = (program) => (program.body ?? []).some((s) => s.type === 'ImportDeclaration' && /^hono(?:\/|$)/.test(s.source.value));

// A reason that names where to look and weakens nothing, and is not one that was seen of the answer itself.
const whence = (text, fact) => means('whence', text, fact);
export const isWhence = (why) => meaning('whence', why) !== null;
const HANDED = whence('what is handed to this function as the error was not followed');

const reasonFor = (calls, from, to, there) => {
  const where = from === to ? `line ${from}` : `lines ${from} to ${to}`;
  const two = calls.first.slice(0, 2).map((c) => `${c.said} (line ${c.line})`);
  const all = two.length ? `${two.join(calls.all === 2 ? ' or ' : ', ')}${calls.all > two.length ? ' or another call' : ''}` : 'anything';
  const [first] = calls.first;
  return whence(`the error may come from ${all} in ${where}${there ? ` of ${there}` : ''}, and what it says then was not followed`, { calls: true, first: first?.name ? { name: first.name, line: first.line, file: there } : null });
};

// The function or catch clause around a place that takes the error, and the block it is taken from.
function takenBy(path, name) {
  for (let i = path.length - 1; i >= 0; i--) {
    const n = path[i];
    if (n.type === 'CatchClause' && n.param && (!name || has(n.param, name))) return { i, block: path[i - 1].block };
    if (!isFn(n) || !n.params.some((p) => (name ? has(p, name) : /^(?:e|err|error|ex)$/i.test(p.name ?? '')))) continue;
    const callee = isCall(path[i - 1]) ? bare(path[i - 1].callee) : null;
    return { i, block: isMember(callee) && keyOf(callee) === 'catch' ? callee.object : null };
  }
  return null;
}

// err instanceof Denied, and nothing beside it.
function onlyOne(test) {
  const n = bare(test);
  return n.type === 'BinaryExpression' && n.operator === 'instanceof' && n.left.type === 'Identifier' && n.right.type === 'Identifier' ? { name: n.left.name, cls: n.right.name, line: lineOf(test) } : null;
}

// Where the class is that a test holds the error to: what it can say stands there.
function classOf(program, test) {
  const find = (n) => (n.type === 'BinaryExpression' && n.operator === 'instanceof' && n.right.type === 'Identifier' ? n.right.name : children(n).map(find).find(Boolean) ?? null);
  const name = find(test);
  if (!name || /^(?:Error|TypeError|RangeError|SyntaxError)$/.test(name)) return '';
  for (const s of program.body ?? []) {
    const d = /^Export/.test(s.type) ? s.declaration ?? s : s;
    if (d.type === 'ClassDeclaration' && d.id?.name === name) return ` (${name} is the class at line ${lineOf(d)})`;
    if (s.type === 'ImportDeclaration' && s.specifiers.some((q) => q.local.name === name)) return ` (${name} comes from '${s.source.value}')`;
  }
  return '';
}

// Why an answer at a place is left to a person; null where the code around it takes no error, or not the one that is taken at that line.
export function errorFrom(program, text, at, name = null, taken = null) {
  const path = pathTo(program, at);
  const by = takenBy(path, name);
  const holds = (n) => !!n && n.loc.start.line <= taken && taken <= n.loc.end.line;
  if (!by || taken && !holds(path[by.i]) && !holds(by.block)) return null;
  let test = null;
  for (let i = by.i; i < path.length; i++) {
    const [n, next] = [path[i], path[i + 1]];
    if (n.type === 'IfStatement' && next && next !== n.test) test = { n: n.test, how: next === n.consequent ? 'is sent only where' : 'is not sent where' };
    for (const s of n.type === 'BlockStatement' ? n.body.slice(0, Math.max(0, n.body.indexOf(next))) : []) if (s.type === 'IfStatement' && leaves(s.consequent)) test = { n: s.test, how: 'is not sent where' };
  }
  if (test) return whence(`this line ${test.how.replace('is sent only', 'sends it only').replace('is not sent', 'does not send it')} \`${cut(text.slice(test.n.start, test.n.end))}\` holds (line ${lineOf(test.n)}), and what the errors that are left say was not followed${classOf(program, test.n)}`, { only: test.how === 'is sent only where' ? onlyOne(test.n) : null });
  return by.block ? reasonFor(callsOf(by.block, inHono(program)), lineOf(by.block), by.block.loc.end.line, null) : HANDED;
}

// The same of an error that is taken in another place than the answer.
export function errorTaken(program, at, place) {
  const by = program && takenBy(pathTo(program, at), null);
  return by?.block ? reasonFor(callsOf(by.block, inHono(program)), lineOf(by.block), by.block.loc.end.line, place.replace(/:\d+$/, '')) : whence(`the error is taken at ${place}, and what it says was not followed`);
}
