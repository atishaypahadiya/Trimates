// A report whose question the code answers in one place: it stays, and its first words say that there is nothing to do
// and where the code says so. Only what is shown in full is settled; the rest keeps its question.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './env.js';
import { bare, children } from './flow.js';
import { sayWhichErrors } from './gets-here.js';
import { decode } from './isolate.js';
import { read } from './lets-through.js';
import { jsFiles } from './routes.js';
import { partsOf, say } from './said.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const every = (n, f, up = []) => { f(n, up); for (const c of children(n)) every(c, f, [...up, n]); };
const line = (n) => n.loc.start.line;
const nameIn = (k) => k?.name ?? k?.value;
const leaves = (n) => /^(?:Return|Throw)Statement$/.test((n?.type === 'BlockStatement' ? n.body.at(-1) : n)?.type ?? '');

export function nothingToDo(f, what) {
  say(f, [['done', `Nothing to do here: ${what}. Why it was looked at: `], ...partsOf(f).filter(([name]) => name !== 'lead')]);
  f.kerckhoffs.settled = { why: what };
  if (f.kerckhoffs.fix?.note) f.kerckhoffs.fix.note = 'Nothing to change.';
  return f;
}

// Every value a function gives back, or null where one is not seen: it is a generator, or may end without a return.
function given(fn) {
  if (fn.generator) return null;
  if (fn.body.type !== 'BlockStatement') return [fn.body];
  const out = [];
  const look = (n) => { if (isFn(n)) return; if (n.type === 'ReturnStatement') out.push(n.argument); children(n).forEach(look); };
  fn.body.body.forEach(look);
  return out.length && leaves(fn.body) && out.every(Boolean) ? out : null;
}
const ways = (n) => { const v = bare(n); return v.type === 'ConditionalExpression' ? [...ways(v.consequent), ...ways(v.alternate)] : v.type === 'LogicalExpression' ? [...ways(v.left), ...ways(v.right)] : [v]; };
const written = (v) => v.type === 'StringLiteral' || v.type === 'NumericLiteral' || v.type === 'NullLiteral' || v.type === 'TemplateLiteral' && !v.expressions.length;

// The functions a file declares at its top under a name, and whether that name is given anything else.
function topOf(program, name) {
  const at = [];
  let other = false;
  every(program, (n, up) => {
    if (n.type === 'FunctionDeclaration' && n.id?.name === name) up.length <= 2 && !up.some(isFn) ? at.push(n) : (other = true);
    else if (n.type === 'VariableDeclarator' && n.id.name === name) isFn(bare(n.init ?? {})) && up.findLast((x) => x.type === 'VariableDeclaration')?.kind === 'const' && !up.some(isFn) ? at.push(bare(n.init)) : (other = true);
    else if (n.type === 'AssignmentExpression' && n.left.name === name || isFn(n) && n.params.some((p) => nameIn(p) === name) || /^Import\w*Specifier$/.test(n.type) && n.local.name === name) other = true;
  });
  return at.length === 1 && !other ? at[0] : null;
}

// saveError(err), which answers with one of its own texts whatever it is given.
function fixedTexts(root, f) {
  const [, file, name] = /^(?:Check by hand: )?([^\s]+):\d+ sends the client what ([\w$]+)\(\) makes of /.exec(f.message) ?? [];
  const program = name && read(root, file)?.program;
  const fn = program && topOf(program, name);
  const out = fn && !fn.async && given(fn);
  if (!out || !out.flatMap(ways).every(written)) return null;
  return `every answer that ${name}() gives is a text written in it (${file}:${line(fn)}), so nothing of the error gets out`;
}

// class Left { isLeft() { return true; } }: what each class of the project that has the method says, by its one line.
function saying(root, files, method) {
  const out = new Map();
  let lost = false;
  for (const file of files) {
    const it = read(root, file);
    if (it?.text.includes(method)) every(it.program, (n, up) => {
      if (!/^(?:Class|Object)(?:Method|Property)$/.test(n.type) || n.computed || nameIn(n.key) !== method) return;
      const cls = n.type === 'ClassMethod' && up.findLast((x) => /^Class(?:Declaration|Expression)$/.test(x.type));
      const says = cls?.id && !cls.superClass && !n.static && !n.params.length && !n.async && n.body.body.length === 1 && n.body.body[0].type === 'ReturnStatement' && n.body.body[0].argument?.type === 'BooleanLiteral' ? n.body.body[0].argument.value : null;
      if (says === null || out.has(cls.id.name)) lost = true; else out.set(cls.id.name, { says, at: `${file}:${line(n)}` });
    });
  }
  return lost ? null : out;
}

// The class that an error is put in where it is caught, if it leaves the catch in no other way than that or thrown.
function putIn(root, files, { file, line: at }) {
  const it = read(root, file);
  const clauses = [];
  if (it) every(it.program, (n) => { if (n.type === 'CatchClause' && line(n) === at) clauses.push(n); });
  const name = clauses.length === 1 && clauses[0].param?.type === 'Identifier' ? clauses[0].param.name : null;
  if (!name) return null;
  const into = new Set();
  let lost = false;
  every(clauses[0].body, (n, up) => {
    if (n.type !== 'Identifier' || n.name !== name) return;
    const by = up.findLast((x) => !/^(?:TS|Parenthesized)/.test(x.type));
    if (isMember(by) && by.property === n && !by.computed) return;
    if (by.type === 'ThrowStatement' || by.type === 'BinaryExpression' || isCall(by) && /^console\.\w+$/.test(it.text.slice(by.callee.start, by.callee.end))) return;
    const back = up[up.lastIndexOf(by) - 1];
    if ((isCall(by) || by.type === 'NewExpression') && by.arguments.length === 1 && back?.type === 'ReturnStatement' && by.callee.type === 'Identifier') into.add(`${by.type === 'NewExpression' ? 'new ' : ''}${by.callee.name}`);
    else lost = true;
  });
  if (lost || into.size !== 1) return null;
  const [how] = into;
  if (how.startsWith('new ')) return how.slice(4);
  // left(error), which is new Left(error) and nothing else. Every function of that name has to be one.
  const made = new Set();
  for (const g of files) { const t = read(root, g); if (t?.text.includes(how)) every(t.program, (n, up) => { const fn = n.type === 'FunctionDeclaration' && n.id?.name === how ? n : n.type === 'VariableDeclarator' && n.id.name === how ? bare(n.init ?? {}) : null; if (!fn) return; const out = isFn(fn) && given(fn); const v = out?.length === 1 && bare(out[0]); made.add(v?.type === 'NewExpression' && v.callee.type === 'Identifier' && v.arguments.length === 1 && bare(v.arguments[0]).name === nameIn(fn.params[0]) && fn.params.length === 1 ? v.callee.name : null); }); }
  return made.size === 1 ? [...made][0] : null;
}

// if (result.isLeft()) return ...; return send(result.value): every error that gets to the answer was put in a Left.
// met: where each of them was caught.
export function turnedBack(root, files, { file, line: at }, met) {
  const it = met.length && read(root, file);
  if (!it) return null;
  const found = [];
  every(it.program, (n, up) => { if (isMember(n) && !n.computed && n.object.type === 'Identifier' && up.some((x) => isCall(x) && line(x) <= at && x.loc.end.line >= at && x.arguments.some((a) => a.start <= n.start && n.end <= a.end)) && line(n) === at) found.push({ n, up }); });
  for (const { n, up } of found) {
    const name = n.object.name;
    const path = [...up, n];
    for (let i = path.findLastIndex(isFn) + 1; i < path.length; i++) {
      if (path[i].type !== 'BlockStatement') continue;
      const before = path[i].body.slice(0, path[i].body.indexOf(path[i + 1]));
      const [j, test] = before.map((s, k) => [k, s.type === 'IfStatement' && !s.alternate && leaves(s.consequent) ? bare(s.test) : null]).findLast(([, t]) => t && isCall(t) && !t.arguments.length && isMember(t.callee) && !t.callee.computed && t.callee.object.name === name) ?? [];
      // Given another value after it was asked, it is another thing.
      if (!test || before.slice(j + 1).some((s) => it.text.slice(s.start, s.end).includes(name))) continue;
      const method = test.callee.property.name;
      const says = saying(root, files, method);
      const classes = says && met.map((m) => putIn(root, files, m));
      if (classes?.every((c) => c && says.get(c)?.says === true)) return `${file}:${line(before[j])} leaves first where ${name}.${method}() holds, and each error that was caught on the way is put in a ${classes[0]}, of which it always holds (${says.get(classes[0]).at})`;
    }
  }
  return null;
}

// <Card client:load/> in a page of another kind, or card() in a script beside it: who calls it stands there, unread.
const PAGES = /\.(?:astro|mdx?|html?|vue|svelte|[cm]?[jt]sx?)$/;
function namedElsewhere(root, findings) {
  let texts = null;
  for (const f of findings) f.message = f.message.replace(/nothing that was read calls ([\w$]{4,})(?=[.;, ])/g, (all, name) => {
    texts ??= walk(root, (n) => PAGES.test(n)).flatMap((file) => { try { const t = readFileSync(join(root, file)); return t.length < 1e6 ? [[file, decode(t)]] : []; } catch { return []; } });
    const used = new RegExp(`<${name.replace(/\$/g, '\\$')}(?=[\\s/>]|$)|(?<![\\w$.]|function\\s+)${name.replace(/\$/g, '\\$')}\\s*\\((?![^()]*\\)\\s*\\{)`);
    const at = [];
    for (const [file, text] of texts) if (text.includes(name)) for (const [i, l] of text.split('\n').entries()) if (used.test(l) && !/^\s*(?:\/\/|\*|<!--)/.test(l)) at.push(`${file}:${i + 1}`);
    return at.length ? `who calls ${name} was not followed, and its name stands at ${at.slice(0, 2).join(' and ')}${at.length > 2 ? ` and ${at.length - 2} more places` : ''}` : all;
  });
}

export function sayDone(root, findings) {
  namedElsewhere(root, findings);
  for (const f of findings) if (f.check === 'error-detail' && f.kerckhoffs.byHand && !f.kerckhoffs.settled) { const why = fixedTexts(root, f); if (why) nothingToDo(f, why); }
  const files = findings.some((f) => f.check === 'error-detail' && f.kerckhoffs.byHand && !f.kerckhoffs.settled) ? jsFiles(root) : [];
  for (const f of findings) if (f.check === 'error-detail' && f.kerckhoffs.byHand && !f.kerckhoffs.settled) sayWhichErrors(root, files, f);
}
