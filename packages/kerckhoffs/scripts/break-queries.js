// The mistakes people make in a query and in a table's declaration, for
// scripts/break-guards.js: each a list of [start, end, text], or null.
//
//   unscoped          the condition on whose the row is is left out
//   asked-of-request  it is held to what the request says
//   as-the-service    the database is asked with the app's own key, or for anyone signed in
//   not-compared      the row is read, and never held against who asks
//   compared-with-request  it is held against what the request says
//   shared-column     both sides are read by a column many rows have in common
//   guessable         what was filled at random is counted, or the time of day
//   give-owner        the table gets a column that says whose a row is
const PERSON = /user|owner|author|account|customer|created_?by|seller|host|follower|recipient|sender|by$/i;
const WHOSE = /member|sub(?:ject)?$|org|team|tenant|workspace|company|crew/i;
const CALLER = /user|\.sub\b|\bsub\b|session|jwtPayload|\bme\b|uid|auth|claims|principal/i;
const SENT = /\.(?:req|request|params|body|query)\b(?!\.user)|\.param\(/;
const ID = /^_?id$/i;
const TESTS = /^(?:eq|equals|is|in|inArray|where|andWhere|filter|match)$/;
const kids = (n) => Object.entries(n).filter(([k, v]) => k !== 'loc' && v && typeof v === 'object').flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v) => v?.type);
export const each = (n, f, up = []) => { f(n, up); for (const k of kids(n)) each(k, f, [...up, n]); };
export const nameOf = (n) => n?.property?.name ?? n?.name ?? (n?.type === 'StringLiteral' ? n.value.split('.').at(-1) : '') ?? '';
export const without = (list, n, text) => { const k = list.indexOf(n); return list.length === 1 ? [n.start, n.end + (text.slice(n.end).match(/^\s*,/)?.[0].length ?? 0), ''] : k ? [list[k - 1].end, n.end, ''] : [n.start, list[1].start, '']; };

// Each condition of the query at a place: { column, value, drop, name }, value
// being the node it is held to and drop the edit that leaves the condition out.
function conditions(way, text) {
  const at = way.at(-1);
  const out = [];
  // { ...own, id }: what is spread into the condition.
  each(at, (n, up) => {
    const object = up.at(-1);
    if (n.type === 'SpreadElement' && n.argument.type === 'Identifier' && object.properties?.length > 1 && up.some((u) => u.type === 'ObjectProperty' && /^(?:where|\$match)$/.test(u.key.name ?? ''))) out.push({ column: 'owner', value: null, name: null, drop: without(object.properties, n, text) });
  });
  each(at, (n, up) => {
    if (up.some((u) => /^(?:ArrowFunctionExpression|FunctionExpression)$/.test(u.type)) && n.type !== 'CallExpression') return;
    if (n.type === 'ObjectProperty' && !n.computed && /^(?:Identifier|StringLiteral)$/.test(n.key.type)) {
      const name = n.key.name ?? n.key.value;
      const object = up.at(-1);
      const holder = up.at(-2);
      const inWhere = up.some((u) => u.type === 'ObjectProperty' && (u.key.name ?? u.key.value) === 'where') && !up.some((u) => u.type === 'ObjectProperty' && /^(?:data|select|include)$/.test(u.key.name ?? '')) || holder?.type === 'CallExpression' && /^(?:find|findOne|findOneBy|findBy|updateOne|updateMany|deleteOne|deleteMany|findOneAnd\w+|exists|countDocuments|count|where|match|eq|and)$/.test(nameOf(holder.callee)) && holder.arguments[0] === object;
      if (inWhere && n.value.type !== 'ObjectExpression') out.push({ column: name, value: n.value, name: n.key, short: n.shorthand && name, drop: without(object.properties, n, text) });
      return;
    }
    if (n.type !== 'CallExpression' || !TESTS.test(nameOf(n.callee)) || n.arguments.length < 2) return;
    const [a] = n.arguments;
    const value = n.arguments.at(-1);
    const parent = up.at(-1);
    const column = nameOf(a);
    if (!column) return;
    const named = a.type === 'StringLiteral' ? a : a.property ?? a;
    // supabase.from('notes').eq('user_id', me): a link of the chain.
    if (n.callee.type === 'MemberExpression' && a.type === 'StringLiteral') { out.push({ column, value, name: named, quoted: true, drop: [n.callee.object.end, n.end, ''] }); return; }
    const list = parent?.type === 'CallExpression' && /^(?:and|where)$/.test(nameOf(parent.callee)) ? parent.arguments : parent?.type === 'ArrayExpression' ? parent.elements : null;
    if (list?.includes(n) && list.length > 1) out.push({ column, value, name: named, drop: without(list, n, text) });
    else out.push({ column, value, name: named, drop: null });
  });
  if (out.length) return out;
  // SQL: a value stands in the text, or is the nth of those that are given.
  each(at, (n, up) => {
    if (n.type !== 'StringLiteral' && n.type !== 'TemplateLiteral') return;
    const sql = text.slice(n.start, n.end);
    const from = sql.search(/\b(?:where|on)\b/i);
    // insert into t (user_id, ..) values ($1, ..) on conflict ..: a row of theirs.
    const into = sql.match(/\binsert\s+into\s+[\w."`]+\s*\(([^)]*)\)\s*values\s*\(([^)]*)\)/i);
    if (into) {
      const call = up.findLast((u) => u.type === 'CallExpression');
      const bound = [...up].reverse().find((u) => u.type === 'CallExpression' && /^(?:bind|get|all|run)$/.test(nameOf(u.callee)));
      const list = call?.arguments.find((q) => q.type === 'ArrayExpression')?.elements ?? bound?.arguments ?? [];
      const put = into[2].split(',');
      into[1].split(',').forEach((c, k) => { const m = put[k]?.trim().match(/^[$?](\d+)$/); const value = m ? list[m[1] - 1] : put[k]?.trim() === '?' ? list[put.slice(0, k).filter((q) => q.trim() === '?').length] : n.expressions?.[k]; if (value) out.push({ column: c.trim().replace(/["`]/g, ''), value, name: null, drop: null }); });
      return;
    }
    if (from < 0 || !/\b(?:select|update|delete)\b/i.test(sql)) return;
    let nth = (sql.slice(0, from).match(/\?/g) ?? []).length;
    const call = up.findLast((u) => u.type === 'CallExpression');
    const bound = [...up].reverse().find((u) => u.type === 'CallExpression' && /^(?:bind|get|all|run)$/.test(nameOf(u.callee)));
    const list = call?.arguments.find((q) => q.type === 'ArrayExpression')?.elements ?? bound?.arguments ?? call?.arguments.slice(1) ?? [];
    for (const m of sql.slice(from).matchAll(/([\w."`]+)\s*(?:=|\bin\s*\()\s*(\$\{[^{}]*\}|\$(\d+)|\?)|(\?)/gi)) {
      const k = m[3] ? m[3] - 1 : nth;
      if (m[2] === '?' || m[4]) nth++;
      if (!m[1]) continue;
      const start = n.start + from + m.index;
      const many = /\bin\s*\($/i.test(m[0].slice(0, m[0].length - m[2].length).trimEnd());
      const value = many ? null : m[2].startsWith('${') ? n.expressions?.find((q) => q.start >= start && q.end <= start + m[0].length) : list[k];
      const holds = text.slice(start, start + m[0].length);
      out.push({ column: m[1].replace(/["`]/g, '').split('.').at(-1), value, name: { start: start + m[1].length - m[1].split('.').at(-1).length, end: start + m[1].length }, drop: many ? null : [start, start + holds.length, '1 = 1'], more: m[2] === '?' && list[k] ? without(list, list[k], text) : null });
    }
  });
  return out;
}
// where(mine): the condition was put together before, under a name of its own.
function named(way, text) {
  const names = new Set();
  each(way.at(-1), (n, up) => { if (n.type === 'Identifier' && up.some((u) => u.type === 'CallExpression' && nameOf(u.callee) === 'where' || u.type === 'ObjectProperty' && u.key.name === 'where')) names.add(n.name); });
  const out = [];
  each(way.find((n) => /Function|Method/.test(n.type)) ?? way.at(-1), (n, up) => { if (n.type === 'VariableDeclarator' && names.has(n.id.name) && n.init?.type === 'CallExpression') out.push(...conditions([...way.slice(0, 1), ...up, n, n.init], text)); });
  return out;
}
const whose = (way, text) => { const here = conditions(way, text); const all = (here.length ? here : named(way, text)).filter((c) => !ID.test(c.column)); const said = (c) => (c.value ? text.slice(c.value.start, c.value.end) : ''); const own = all.filter((c) => !SENT.test(said(c))); return own.find((c) => CALLER.test(said(c))) ?? own.find((c) => PERSON.test(c.column)) ?? own.find((c) => WHOSE.test(c.column)) ?? null; };
export function fromRequest(way, text) {
  const names = way.filter((n) => /Function|Method/.test(n.type)).reverse().flatMap((f) => (f.params ?? []).slice(0, 1).map((p) => p.name).filter(Boolean));
  for (const n of names) {
    if (new RegExp(`\\b${n}\\.(?:req|json|get|var|env)\\b`).test(text)) return `${n}.req.query('who')`;
    if (new RegExp(`\\b${n}\\.(?:headers|query|params|body|url|user)\\b`).test(text)) return `(${n}.query).who`;
  }
  return null;
}
// note.userId !== me, mine.has(note.boatId): the first after the place that
// speaks of what was read there, or of who asks.
function comparison(way, text) {
  const at = way.at(-1);
  if (at.type === 'BinaryExpression' && /^(?:[!=]==?|[<>]=?|in)$/.test(at.operator)) return { n: at, way: way.slice(0, -1), said: text.slice(at.start, at.end) };
  const into = way.findLast((n) => n.type === 'VariableDeclarator');
  const names = [];
  if (into) each(into.id, (n, up) => { if (n.type === 'Identifier' && !(up.at(-1)?.type === 'ObjectProperty' && up.at(-1).key === n && up.at(-1).value !== n)) names.push(n.name); });
  const all = [];
  for (const scope of [way.findLast((n) => /Function|Method/.test(n.type)), way[0]]) {
    if (!scope || all.length) continue;
    each(scope, (n, up) => {
      const held = n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator) && ![n.left, n.right].some((q) => /^(?:NullLiteral|NumericLiteral|BooleanLiteral)$/.test(q.type) || q.name === 'undefined') || n.type === 'BinaryExpression' && n.operator === 'in' || n.type === 'CallExpression' && (/^(?:has|includes)$/.test(nameOf(n.callee)) && n.arguments.length === 1 || /^(?:check|verify|compare\w*|equals|timingSafeEqual|isValid\w*)$/.test(nameOf(n.callee)) && n.arguments.length > 1);
      if (held) all.push({ n, way: [...way.slice(0, way.indexOf(scope)), scope, ...up.slice(1)], said: text.slice(n.start, n.end) });
    });
  }
  const after = all.filter((c) => c.n.start >= way.at(-1).start);
  const its = (c) => names.some((m) => new RegExp(`\\b${m}\\b`).test(c.said));
  const literal = (c) => c.n.type === 'BinaryExpression' && [c.n.left, c.n.right].some((q) => q.type === 'StringLiteral');
  for (const list of [after, all]) { const c = list.find((q) => its(q) && CALLER.test(q.said)) ?? list.find((q) => its(q) && !literal(q)) ?? list.find((q) => CALLER.test(q.said)) ?? list.find((q) => q.n.type === 'CallExpression') ?? list.find(its); if (c) return c; }
  return null;
}
const RANDOM = /\.\$?default(?:Fn|Random)?\((?:[^()]|\([^()]*\))*\)|@default\((?:uuid|cuid|nanoid|ulid)\([^)]*\)\)|default\s+\(?(?:gen_random_uuid|uuid_generate_v4|gen_random_bytes|encode)\((?:[^()]|\([^()]*\))*\)\)?/i;
const lineAt = (text, line) => { const start = text.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0); const end = text.indexOf('\n', start); return [start, end < 0 ? text.length : end]; };

export function refuses(n) {
  const last = n.type === 'BlockStatement' ? n.body.at(-1) : n;
  return /^(?:Return|Throw|Continue)/.test(last?.type ?? '') || last?.type === 'ExpressionStatement' && /^(?:reply|res)$/.test(last.expression.callee?.object?.name ?? '');
}
// What the test has to be for the code after it to be reached.
function lets({ n, way }) {
  const k = way.findLastIndex((q, i) => q.type === 'IfStatement' && (way[i + 1] ?? n) === q.test);
  const plain = !n.operator?.startsWith('!');
  if (k < 0) return plain;
  const turned = way.slice(k + 1).filter((q) => q.type === 'UnaryExpression' && q.operator === '!').length % 2 === 1;
  return refuses(way[k].consequent) === turned;
}

export const QUERIES = {
  'as-the-service'(way, text) {
    const out = [];
    each(way[0], (n) => { if (n.type === 'CallExpression' && nameOf(n.callee) === 'createClient' && n.arguments.length > 2) out.push([n.arguments[1].start, n.arguments[2].end, 'process.env.SUPABASE_SERVICE_ROLE_KEY']); });
    each(way.at(-1), (n) => { if (n.type === 'CallExpression' && /^\$?withAuth$/.test(nameOf(n.callee)) && n.callee.object) out.push([n.callee.object.end, n.end, '']); });
    for (const m of text.matchAll(/=\s*auth\.uid\(\)/g)) out.push([m.index, m.index + m[0].length, 'IS NOT NULL']);
    return out.length ? out : null;
  },
  unscoped: (way, text) => { const c = whose(way, text); return c?.drop ? [c.drop, ...(c.more ? [c.more] : [])] : null; },
  'not-compared': (way, text) => { const c = comparison(way, text); return c && [[c.n.start, c.n.end, String(lets(c))]]; },
  'compared-with-request'(way, text) {
    const c = comparison(way, text);
    const from = c && fromRequest(c.way, text);
    if (!from) return null;
    const [a, b] = c.n.arguments ? [c.n.arguments[0], c.n.arguments[0]] : [c.n.left, c.n.right];
    const said = (q) => text.slice(q.start, q.end);
    const who = CALLER.test(said(b)) || !CALLER.test(said(a)) ? b : a;
    return c.n.arguments || !/^[!=]/.test(c.n.operator) ? null : [[who.start, who.end, from]];
  },
  'asked-of-request'(way, text) {
    const c = whose(way, text);
    const from = (c?.value || !c) && fromRequest(way, text);
    // setPaid.run('paid', id, me): the values go to a query written elsewhere.
    if (from && !c) {
      const given = [];
      each(way.at(-1), (n, up) => { if (n.type === 'CallExpression') for (const a of n.arguments) if (/^(?:MemberExpression|CallExpression|Identifier)$/.test(a.type) && /^(?:run|get|all|execute|bind)$/.test(nameOf(n.callee))) given.push(a); if (n.type === 'ObjectProperty' && !n.shorthand && PERSON.test(n.key.name ?? '')) given.push(n.value); });
      const a = given.findLast((q) => { const said = text.slice(q.start, q.end); return CALLER.test(said) && !SENT.test(said); });
      return a ? [[a.start, a.end, from]] : null;
    }
    return from ? [[c.value.start, c.value.end, c.short ? `${c.short}: ${from}` : from]] : null;
  },
  'shared-column'(way, text) {
    const c = whose(way, text);
    if (!c?.value || !c.name || c.value.type !== 'MemberExpression' || c.value.computed || c.short) return null;
    return [[c.name.start, c.name.end, c.quoted ? "'language'" : 'language'], [c.value.property.start, c.value.property.end, 'language']];
  },
  guessable(way, text, file, q, others, at) {
    const [from, to] = way.length ? [way.at(-1).start, way.at(-1).end] : lineAt(text, at.line);
    const said = text.slice(from, to);
    const m = said.match(RANDOM);
    // Counted up, or the time of day: the next one is known from the last.
    if (m) return [[from + m.index, from + m.index + m[0].length, m[0].startsWith('.') ? '.$defaultFn(() => String(Date.now()))' : m[0].startsWith('@') ? '@default(autoincrement())' : "default nextval('ids')"]];
    return way.length && way.at(-1).type === 'CallExpression' && !/\.(?:primaryKey|notNull|unique)\(/.test(said) ? [[from, to, "String(Date.now())"]] : null;
  },
  'give-owner'(way, text, file, q, others, at) {
    if (!way.length) { const open = text.indexOf(/\.prisma$/.test(file) ? '{' : '(', lineAt(text, at.line)[0]); return open < 0 ? null : [[open + 1, open + 1, /\.prisma$/.test(file) ? '\n  userId String' : 'user_id text,']]; }
    const columns = way.at(-1).arguments?.map((q) => (q.type === 'NewExpression' ? q.arguments[0] : q)).find((q) => q?.type === 'ObjectExpression');
    return columns?.properties.length ? [[columns.properties[0].start, columns.properties[0].start, /Schema/.test(text.slice(...[way.at(-1).start, way.at(-1).end])) ? 'userId: String, ' : `userId: ${text.slice(way.at(-1).start, way.at(-1).end).match(/\b(?:\w+\.)?(?:text|varchar|uuid|integer)(?=\()/)?.[0] ?? 'text'}('user_id'), `]] : null;
  },
};

export const wrappers = new Set(['AwaitExpression', 'ParenthesizedExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'ChainExpression']);
export const isFn = (n) => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod)$/.test(n?.type ?? '');
// const handler = async (c) => ..., function handler(c) { ... }
export function declared(program, name) {
  for (const s of program.program?.body ?? program.body ?? []) { const d = s.declaration ?? s; if (d.type === 'FunctionDeclaration' && d.id?.name === name) return d; for (const q of d.declarations ?? []) if (q.id.name === name && isFn(q.init)) return q.init; }
  return null;
}
// The handler: written in the call that adds the route, or by its name in the same file.
export function handlerIn(way) {
  const fits = (n) => isFn(n) && n.params[0]?.type === 'Identifier';
  const call = way.findLast((n) => n.type === 'CallExpression' && n.arguments.length && !/^(?:json|text|html|body|send|redirect)$/.test(n.callee.property?.name ?? ''));
  const inside = (n, depth = 0) => (!n || depth > 6 ? null : fits(n) ? n : n.type === 'Identifier' ? declared(way[0], n.name) : n.type === 'ObjectExpression' ? inside(n.properties.find((p) => p.key?.name === 'handler')?.value ?? n.properties.find((p) => p.type === 'ObjectMethod' && p.key.name === 'handler'), depth + 1) : n.type === 'CallExpression' ? [...n.arguments].reverse().map((a) => inside(a, depth + 1)).find(Boolean) : wrappers.has(n.type) ? inside(n.expression ?? n.argument, depth + 1) : null);
  const fn = [...call?.arguments ?? []].reverse().map((a) => inside(a)).find(Boolean) ?? way.findLast(fits);
  return fits(fn) ? fn : null;
}
