// What stands at a call of a package that no check follows: the query it sends, or the file it changes. Its reader
// would look there first, so the report says it. Told as it is written, and never judged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './env.js';
import { bare, children } from './flow.js';
import { decode } from './isolate.js';
import { read, short } from './lets-through.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '') && Array.isArray(n.params);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const nameOf = (n) => { const c = bare(n.callee); return c.type === 'Identifier' ? c.name : isMember(c) && !c.computed ? c.property.name : null; };
const every = (n, f, up = []) => { f(n, up); for (const c of children(n)) every(c, f, [...up, n]); };
const leaves = (n) => /^(?:Return|Throw)Statement$/.test((n?.type === 'BlockStatement' ? n.body.at(-1) : n)?.type ?? '');
const SQL = /^\s*(?:select|insert|update|delete|merge|with)\b/i;
const FILES = { unlink: 'deletes the file', unlinkSync: 'deletes the file', rm: 'deletes what stands', rmSync: 'deletes what stands', rmdir: 'deletes the folder', rmdirSync: 'deletes the folder', writeFile: 'writes the file', writeFileSync: 'writes the file', appendFile: 'adds to the file', appendFileSync: 'adds to the file' };
const UNKNOWN = /what ([\w$]+)\(\) of ([^\s()]+) does with what it is sent \(([^()\s]+):(\d+)\) is not known here/g;
const HANDED = /what ([\w$]+)\(\) (?:does with what it is sent \([^()\s]+:\d+\) was not followed: \S+ hands out the object it is called on|gives back was not followed \(\S+ hands out the object it is called on\))/g;
const SHOWN = 160;

// The text of a query that is written out whole, on one line; one that holds a value of its own could hold a key.
function queryOf(n) {
  const a = n.arguments[0] && bare(n.arguments[0]);
  const text = a?.type === 'StringLiteral' ? a.value : a?.type === 'TemplateLiteral' && !a.expressions.length ? a.quasis[0].value.cooked : null;
  const one = text?.replace(/\s+/g, ' ').trim();
  if (!one || !SQL.test(one) || /['"`\\]|[^\x20-\x7e]/.test(one) || one.split(/[^\w-]+/).some((w) => w.length >= 14 && /\d/.test(w))) return null;
  return one.length > SHOWN ? `${one.slice(0, SHOWN - 3)}...` : one;
}

// What is asked before the one place that runs a function, where a refusal stands in front of it.
function beforeIt(files, root, name) {
  const at = [];
  let other = false;
  for (const file of files) {
    const it = read(root, file);
    if (!it?.text.includes(name)) continue;
    every(it.program, (n, up) => { if (isCall(n) && bare(n.callee).type === 'Identifier' && nameOf(n) === name) at.push({ file, it, n, up });
      // Handed on, given another name or read off an import, it runs at places that are not seen here.
      const by = up.at(-1);
      if (/^(?:Import|Export)Specifier$/.test(n.type) && (n.imported ?? n.local).name === name && (n.exported ?? n.local).name !== name) other = true;
      if (n.type === 'Identifier' && n.name === name && !/^(?:Import|Export)Specifier$/.test(by?.type) && by?.id !== n && !(isCall(by) && bare(by.callee) === n) || isMember(n) && nameOf({ callee: n }) === name) other = true; });
  }
  if (at.length !== 1 || other) return '';
  const [{ file, it, n, up }] = at;
  const from = up.findLastIndex(isFn);
  const path = [...up, n];
  for (let i = from + 1; i < path.length; i++) {
    if (path[i].type !== 'BlockStatement') continue;
    for (const s of path[i].body.slice(0, path[i].body.indexOf(path[i + 1]))) if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent)) {
      const said = short(it.text, s.test);
      if (said) return `. ${name}() is called at ${file}:${n.loc.start.line} alone, and not where \`${said}\` holds (line ${s.loc.start.line})`;
    }
  }
  return `. ${name}() is called at ${file}:${n.loc.start.line} alone`;
}

// The one function of the project that has the name, where a container hands out the object it is called on.
function onlyOne(root, files, name) {
  const at = [];
  for (const file of files) {
    const it = read(root, file);
    if (it?.text.includes(name)) every(it.program, (n) => { const key = n.type === 'ClassMethod' || n.type === 'ObjectMethod' || n.type === 'ClassProperty' && isFn(n.value) ? n.key : n.type === 'ObjectProperty' && isFn(n.value) ? n.key : null; if (key && !n.computed && (key.name ?? key.value) === name) at.push(`${file}:${n.loc.start.line}`); });
  }
  return at.length === 1 ? at[0] : null;
}

function there(root, files, name, spec, file, line) {
  const it = read(root, file);
  const found = [];
  if (it) every(it.program, (n, up) => { if (isCall(n) && nameOf(n) === name) { const c = bare(n.callee); if ((isMember(c) ? c.property : n).loc.start.line === line || n.loc.start.line === line) found.push({ n, up }); } });
  if (found.length !== 1) return null;
  const [{ n, up }] = found;
  // pool.request().input('id', id).query('select ...'): the rest of the chain it starts.
  const chain = [n];
  for (let i = up.length - 1; i >= 0 && (isMember(up[i]) && up[i].object === (i === up.length - 1 ? n : up[i + 1]) || isCall(up[i]) && up[i].callee === up[i + 1] || /^TS/.test(up[i].type)); i--) if (isCall(up[i])) chain.push(up[i]);
  const sent = chain.filter((c) => queryOf(c));
  if (sent.length === 1 && sent[0] === chain.findLast((c) => c.arguments.length)) return `${name}() of ${spec} (${file}:${line}) sends \`${queryOf(sent[0])}\`, and whether that holds the row to the caller is to be read there`;
  if (/^(?:node:)?fs(?:\/promises)?$/.test(spec) && Object.hasOwn(FILES, name)) {
    const a = n.arguments[0] && short(it.text, n.arguments[0]);
    const fn = up.findLast(isFn);
    const own = fn && (fn.id?.name ?? (up[up.indexOf(fn) - 1]?.type === 'VariableDeclarator' ? up[up.indexOf(fn) - 1].id.name : null));
    if (a) return `${name}() (${file}:${line}) ${FILES[name]} that \`${a}\` names, and whether a request can choose that name was not followed${own ? beforeIt(files, root, own) : ''}`;
  }
  return null;
}

export function tellThere(root, files, findings) {
  for (const f of findings) if (f.check === 'routes-not-judged') {
    const said = new Set();
    f.message = f.message.replace(HANDED, (all, name) => { const at = onlyOne(root, files, name); return at ? `${all.replace(/\)$/, '')}${all.endsWith(')') ? '; ' : ', and '}one function of this project has that name, at ${at}${all.endsWith(')') ? ')' : ''}` : all; });
    f.message = f.message.replace(UNKNOWN, (all, name, spec, file, line) => {
      const told = there(root, files, name, spec, file, Number(line));
      if (!told || !said.has(told)) { said.add(told); return told ?? all; }
      return `the same ${name}() (${file}:${line})`;
    }).replace(/\(([^()\s,]+):(\d+)\): the code that adds it was not reached/g, (all, file, line) => { const w = namedAgain(root, file, Number(line)); return w ? `${all}: it stands in ${w.name}, which line ${w.line} of that file names, so look there for what stands in front` : all; });
  }
  for (const f of findings) if (f.check === 'csrf' && f.kerckhoffs?.byHand) f.message = f.message.replace(/^(.*? writes something )\(([^()\s]+):(\d+)\)( and knows the user by a cookie\.)/, (all, head, file, line, tail) => { const w = written(root, file, Number(line)); return w ? `${head}(${file}:${line})${tail} ${w}` : all; });
  for (const f of findings) if (f.check === 'input-bounds') {
    const [, name, file, line] = /^(?:Check by hand: )?\S+ \S+ uses ([\w$]+) from the request \(([^()\s]+):(\d+)\)/.exec(f.message) ?? [];
    const col = name && columnOf(root, file, Number(line), name);
    if (col) f.message = f.message.replace('whether the number is held to a range on the way, or refused later on, by the database for one, was not settled', () => `the column ${name} of ${col.table} is ${col.type} (${col.file}:${col.line}), so the database refuses ${col.from} and more, and whether less than that is too much here is not said in the code`);
  }
  return findings;
}

// The one column a number goes into, where the query beside the place names its table and one file makes it with a size.
function columnOf(root, file, line, name) {
  const text = read(root, file)?.text.split('\n').slice(Math.max(0, line - 3), line + 6).join('\n') ?? '';
  const tables = new Set([...text.matchAll(/\b(?:update|insert\s+into)\s+(?:public\.)?"?([a-z_]\w*)"?\s*(?:set\b|\()/gi)].map((m) => m[1].toLowerCase()));
  if (tables.size !== 1 || !/^\w+$/.test(name)) return null;
  const [table] = tables;
  const made = [];
  for (const at of walk(root, (n) => /\.sql$/i.test(n))) {
    let sql = '';
    try { sql = decode(readFileSync(join(root, at))); } catch { continue; }
    // A later change of the column, in any file, is not weighed against the first.
    if (new RegExp(`\\balter\\s+table\\b[^;]*\\b${table}\\b[^;]*\\b${name}\\b`, 'i').test(sql)) return null;
    const open = new RegExp(`\\bcreate\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(?:public\\.)?"?${table}"?\\s*\\(`, 'i').exec(sql);
    if (!open) continue;
    const body = sql.slice(open.index, sql.indexOf(';', open.index) + 1 || undefined);
    const col = new RegExp(`^[ \\t]*"?${name}"?[ \\t]+(numeric|decimal)[ \\t]*\\([ \\t]*(\\d{1,2})[ \\t]*(?:,[ \\t]*(\\d{1,2})[ \\t]*)?\\)`, 'im').exec(body);
    made.push(col && { table, file: at, line: sql.slice(0, open.index + col.index).split('\n').length, type: `${col[1].toUpperCase()}(${col[2]}${col[3] ? `, ${col[3]}` : ''})`, whole: Number(col[2]) - Number(col[3] ?? 0) });
  }
  if (made.length !== 1 || !made[0] || made[0].whole < 1 || made[0].whole > 15) return null;
  return { ...made[0], from: String(10 ** made[0].whole) };
}

// The line of app.use('*', ...) or app.use(...) around a place, where what it is given runs for every path.
export function forEvery(root, file, line) {
  const it = read(root, file);
  let at = null;
  if (it) every(it.program, (n, up) => {
    if (!isCall(n) || nameOf(n) !== 'use' || !isMember(bare(n.callee)) || n.loc.start.line > line || n.loc.end.line < line || up.some((u) => isFn(u) || /^(?:If|Conditional|Logical|Switch|For|While)/.test(u.type))) return;
    const a = n.arguments.map(bare);
    const path = a[0]?.type === 'StringLiteral' ? a[0].value : null;
    const f = a.find((q) => isFn(q) && q.loc.start.line <= line && line <= q.loc.end.line);
    if (f && (path === '*' || path === '/*' || isFn(a[0]))) at = n.loc.start.line;
  });
  return at;
}

// Where the function around a place is named once more in the same file: a router that is made there and handed on.
function namedAgain(root, file, line) {
  const it = read(root, file);
  let own = null;
  if (it) every(it.program, (n, up) => { if (isFn(n) && n.loc.start.line <= line && line <= n.loc.end.line) { const by = up.at(-1); const id = n.id ?? (by?.type === 'VariableDeclarator' ? by.id : null); if (id?.type === 'Identifier') own = { name: id.name, n }; } });
  if (!own) return null;
  const at = [];
  every(it.program, (n, up) => { if (n.type === 'Identifier' && n.name === own.name && (n.start < own.n.start || n.start >= own.n.end) && !/^(?:VariableDeclarator|Export\w+|FunctionDeclaration)$/.test(up.at(-1)?.type) && !(isMember(up.at(-1)) && up.at(-1).property === n) && !(/Property$/.test(up.at(-1)?.type) && up.at(-1).key === n && up.at(-1).value !== n)) at.push(n.loc.start.line); });
  return new Set(at).size === 1 ? { name: own.name, line: at[0] } : null;
}

const WRITES = /^(?:create|createMany|update|updateMany|upsert|delete|deleteMany|insert|insertOne|insertMany|updateOne|deleteOne|findOneAndUpdate|findByIdAndUpdate|findByIdAndDelete|save|destroy|remove)$/;
// What the function around a place writes, by the names in its own code, and the cookies it sets.
function written(root, file, line) {
  const it = read(root, file);
  let fn = null;
  if (it) every(it.program, (n) => { if (isFn(n) && n.loc.start.line <= line && line <= n.loc.end.line) fn = n; });
  if (!fn) return null;
  const all = [];
  const cookies = [];
  const dotted = (n) => { const q = bare(n); return q.type === 'Identifier' ? q.name : isMember(q) && !q.computed && dotted(q.object) ? `${dotted(q.object)}.${q.property.name}` : null; };
  every(fn.body, (n) => {
    if (!isCall(n)) return;
    const name = nameOf(n);
    const said = dotted(n.callee);
    if (said?.includes('.') && WRITES.test(name ?? '')) all.push(`${said}() (line ${bare(n.callee).property.loc.start.line})`);
    if (/^(?:setCookie|cookie)$/.test(name ?? '') && n.arguments.length > 1) { const key = n.arguments.slice(0, 2).map(bare).find((a) => a.type === 'StringLiteral' && /^[\w.-]{1,40}$/.test(a.value)); if (key) cookies.push(key.value); }
  });
  const and = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
  return all.length ? `What it writes there: ${and(all.slice(0, 4))}${all.length > 4 ? `, and ${all.length - 4} more` : ''}.${cookies.length ? ` It sets the cookie${new Set(cookies).size > 1 ? 's' : ''} ${and([...new Set(cookies)])} as well.` : ''}` : null;
}
