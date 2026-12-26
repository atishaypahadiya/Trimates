// The mistakes people make with what a request sends, for
// scripts/break-guards.js: each a list of [start, end, text], or null.
//
//   raw-body      the body is read as it came, past the schema that checks it
//   loosened      the schema lets by what it does not name
//   whole-body    the whole body is spread into the row that is written
//   left-out      the list of fields, or the bound, is left out
//   any-key       a key is not looked for in the list
//   worse-choice  the list of what may be chosen holds what should not be in it
//   sent-price    the price beside it is what the request says
//   sent          who wrote it is what the request says
//   under-another-name  how many, or what a role is called, is kept as a price or a role
//   not-paid-before     what is put back was never paid for
//   named-by-the-body   the query writes the columns the body names
import { each, fromRequest, nameOf, refuses, without } from './break-queries.js';

const isFn = (n) => /Function|Method/.test(n.type);
const holds = (n, at) => n.start <= at.start && n.end >= at.end;
const any = (file) => (/\.[cm]?tsx?$/.test(file) ? ' as any' : '');
const all = (n, fits) => { const out = []; each(n, (q, up) => { if (fits(q, up)) out.push({ n: q, up }); }); return out; };

// The outermost function a place is in, or the whole file.
const around = (way) => way.find(isFn) ?? way[0];
// await has to be in a function that waits.
const waits = (way) => { const f = way.findLast(isFn); return !f ? null : f.async ? [] : f.type === 'ArrowFunctionExpression' || f.type === 'FunctionExpression' ? [[f.start, f.start, 'async ']] : null; };
function whole(way, text, file) {
  for (const f of way.filter(isFn).reverse()) {
    const [a] = f.params;
    if (a?.type !== 'Identifier') continue;
    const own = text.slice(f.start, f.end);
    if (/^(?:c|ctx|context)$/.test(a.name) || new RegExp(`\\b${a.name}\\.(?:req\\.|json\\()`).test(own)) return { said: `(await ${a.name}.req.json()${any(file)})`, waits: true };
    if (/^req(?:uest)?$/.test(a.name) || new RegExp(`\\b${a.name}\\.(?:headers|query|params|body)\\b`).test(own)) return { said: `(${a.name}.body${any(file)})` };
  }
  return null;
}

export const BODIES = {
  'raw-body'(way, text, file) {
    const out = [];
    const scope = around(way);
    // What stands before the handler would still turn away what it does not name.
    const route = way.findLast((n) => n.type === 'CallExpression' && n.arguments.includes(scope));
    const guards = route?.arguments.filter((q) => q.type === 'CallExpression' && /validator$/i.test(nameOf(q.callee)) && q.arguments.length > 1) ?? [];
    const unguarded = guards.map((q) => without(route.arguments, q, text));
    for (const { n, up } of all(scope, (q) => q.type === 'CallExpression')) {
      const name = nameOf(n.callee);
      const from = n.callee.object && text.slice(n.callee.object.start, n.callee.object.end);
      if (name === 'valid' && /\.req$/.test(from ?? '')) {
        const kind = n.arguments[0]?.value;
        const read = { json: 'json()', form: 'parseBody()', query: 'query()', param: 'param()', header: 'header()' }[kind];
        const late = /^(?:json|form)$/.test(kind);
        const wait = late ? waits([scope, ...up, n]) : [];
        if (read && wait) out.push([n.start, n.end, `(${late ? 'await ' : ''}${from}.${read}${any(file)})`], ...wait);
      } else if (/^(?:parse|parseAsync|safeParse|safeParseAsync)$/.test(name) && from !== 'JSON' && n.arguments.length) {
        const [a] = n.arguments.length > 1 && /^v(?:alibot)?$/.test(from) ? n.arguments.slice(1) : n.arguments;
        const said = `(${text.slice(a.start, a.end)}${any(file)})`;
        out.push([n.start, n.end, /^safe/.test(name) ? `({ success: true, data: ${said}, output: ${said} }${any(file)})` : said]);
      }
    }
    const routed = way.findLast((n) => n.type === 'CallExpression' && n.arguments.some((q) => q.type === 'ObjectExpression' && q.properties.some((p) => p.key?.name === 'schema')));
    if (routed && !out.length) for (const q of routed.arguments) if (q.type === 'ObjectExpression') for (const p of q.properties) if (p.key?.name === 'schema') out.push(without(q.properties, p, text));
    for (const { n, up } of all(scope, (q) => q.type === 'CallExpression' && (/^plainTo(?:Instance|Class)$/.test(nameOf(q.callee)) || nameOf(q.callee) === 'validate' && (q.arguments[1]?.type === 'ObjectExpression' || q.arguments.length === 1 && /from ['"](?:joi|@hapi\/joi)['"]/.test(text))))) {
      const joi = nameOf(n.callee) === 'validate' && up.at(-1)?.type !== 'AwaitExpression';
      const first = nameOf(n.callee) === 'validate';
      const a = text.slice(...(first ? [n.arguments[0].start, n.arguments[0].end] : [n.arguments[1].start, n.arguments[1].end]));
      out.push([n.start, n.end, joi ? `({ value: ${a}, error: undefined }${any(file)})` : first ? `(${a}${any(file)})` : `({ ...${a} }${any(file)})`]);
    }
    if (!out.length) {
      for (const { n } of all(scope, (q) => q.type === 'IfStatement' && refuses(q.consequent) && /valid|check|\bis\w*\(/i.test(text.slice(q.test.start, q.test.end)) && !q.alternate)) out.push([n.test.start, n.test.end, 'false']);
      for (const { n } of all(scope, (q) => q.type === 'ExpressionStatement' && /^assert\w*$/.test(nameOf(q.expression.callee)))) out.push([n.start, n.end, ';']);
      for (const { n, up } of all(scope, (q) => q.type === 'CallExpression' && /^(?:create|mask|validate\w*|Clean|Decode|Parse)$/.test(nameOf(q.callee)) && q.arguments.length === 2)) if (up.at(-1)?.type !== 'ExpressionStatement') { const a = n.arguments.find((q) => /body|input|data|raw|sent|\.json\(/i.test(text.slice(q.start, q.end))); if (a) out.push([n.start, n.end, `(${text.slice(a.start, a.end)}${any(file)})`]); }
    }
    return out.length ? [...new Map([...out, ...unguarded].map((e) => [e.join(), e])).values()] : null;
  },
  loosened(way, text) {
    const out = all(way[0], (q) => q.type === 'CallExpression' && /^(?:object|strictObject)$/.test(nameOf(q.callee)) && /^(?:z|v|zod|valibot)$/.test(q.callee.object?.name ?? ''))
      .map(({ n }) => [n.callee.property.start, n.callee.property.end, 'looseObject']);
    // .strict() or .strip() after it closes the schema again.
    const shut = all(way[0], (q) => q.type === 'CallExpression' && (/^(?:strict|strip)$/.test(nameOf(q.callee)) || nameOf(q.callee) === 'catchall' && nameOf(q.arguments[0]?.callee) === 'never') && q.callee.type === 'MemberExpression').map(({ n }) => [n.callee.property.start, n.end, 'passthrough()']);
    return out.length ? [...out, ...shut] : null;
  },
  'whole-body'(way, text, file) {
    const at = way.at(-1);
    const got = whole(way, text, file);
    const wait = got?.waits ? waits(way) : [];
    if (!got || !wait) return null;
    const asks = (up) => up.some((u) => u.type === 'ObjectProperty' && /^(?:where|select|include|orderBy|target|returning|with)$/.test(u.key.name ?? '')) || up.some((u) => u.type === 'CallExpression' && /^(?:where|findOne|find|eq|and)$/.test(nameOf(u.callee)) && !holds(u.callee, up.at(-1)));
    const literal = (n) => all(n, (q, up) => q.type === 'ObjectExpression' && !asks(up)).map((q) => ({ ...q, key: q.up.at(-1)?.type === 'ObjectProperty' ? q.up.at(-1).key.name : null }));
    let rows = literal(at);
    let said = got.said;
    let first = wait;
    const kept = rows.filter((q) => /^(?:data|values|\$set|set|create|update|defaults)$/.test(q.key ?? ''));
    const given = at.type === 'CallExpression' && /update/i.test(nameOf(at.callee)) && at.arguments.filter((q) => q.type === 'ObjectExpression');
    if (kept.length) rows = kept; else if (given?.length > 1) rows = [{ n: given[1] }]; else rows = rows.slice(0, 1);
    if (!rows.length) {
      const names = new Set(all(at, (q, up) => q.type === 'Identifier' && !asks(up)).map(({ n }) => n.name));
      rows = all(around(way), (q) => q.type === 'VariableDeclarator' && names.has(q.id.name) && q.init?.type === 'ObjectExpression').map(({ n }) => ({ n: n.init }));
    }
    if (!rows.length) return null;
    // rows.map((r) => ({ .. })): no await can stand in there, so the body is read before.
    const outer = got.waits && rows.some((q) => q.up?.some((u) => isFn(u) && !u.async)) && way.findLast((n) => isFn(n) && n.async && n.body.type === 'BlockStatement');
    if (outer) { first = [[outer.body.start + 1, outer.body.start + 1, ` const zqBody = ${said};`]]; said = 'zqBody'; }
    return [...rows.map(({ n }) => { const last = n.properties.at(-1); return last ? [last.end, last.end, `, ...${said}`] : [n.start, n.end, `{ ...${said} }`]; }), ...first, ...(BODIES['raw-body'](way, text, file) ?? []).filter(([a, b]) => !rows.some(({ n }) => a < n.end && b > n.start))];
  },
  'left-out'(way, text) {
    const at = way.at(-1);
    const [list] = all(at, (n) => n.type === 'ObjectProperty' && n.key.name === 'fields');
    if (list) return [without(list.up.at(-1).properties, list.n, text)];
    for (const { n, up } of all(at, (q) => q.type === 'CallExpression' && /^(?:gte?|lte?)$/.test(nameOf(q.callee)))) {
      const by = up.at(-1);
      const others = by?.type === 'CallExpression' && by.arguments.includes(n) ? by.arguments : null;
      if (others?.length > 1) return [without(others, n, text)];
    }
    for (const { n } of all(at, (q) => /Literal$/.test(q.type))) {
      const m = text.slice(n.start, n.end).match(/\s+and\s+[\w."]+\s*>=?\s*(?:\$\{[^{}]*\}|\$\d+)/i);
      if (m) return [[n.start + m.index, n.start + m.index + m[0].length, '']];
    }
    return null;
  },
  'any-key'(way) {
    const out = all(around(way), (q) => q.type === 'CallExpression' && q.arguments.length > 0 && /^(?:includes|has|hasOwn|hasOwnProperty|some)$/.test(nameOf(q.callee)))
      .map(({ n }) => [n.start, n.end, 'true']);
    return out.length ? out : null;
  },
  'worse-choice'(way, text) {
    const plain = (n) => n.type === 'ArrayExpression' && n.elements.length && n.elements.every((q) => q?.type === 'StringLiteral');
    const out = all(way[0], plain).map(({ n }) => [n.elements.at(-1).end, n.elements.at(-1).end, ", 'admin', 'paid', 'pro'"]);
    return out.length ? out : null;
  },
  'sent-price'(way, text) {
    const from = fromRequest(way, text);
    const priced = from && all(way.at(-1), (q) => q.type === 'ObjectProperty' && !q.computed && /amount|price|total|cents|cost|fee/i.test(q.key.name ?? '') && q.value.type !== 'ObjectExpression');
    return priced?.length ? priced.map(({ n }) => [n.start, n.end, `${n.key.name}: Number(${from})`]) : null;
  },
  // { quantity: v } kept as a price, { name: v } as a role.
  'under-another-name'(way) {
    const out = all(way.at(-1), (q) => q.type === 'ObjectProperty' && !q.computed && /^quantity$|(?:title|label|name|description|text)$/i.test(q.key.name ?? '')).map(({ n }) => [n.start, n.shorthand ? n.start : n.key.end, `${n.key.name === 'quantity' ? 'price' : 'role'}${n.shorthand ? ': ' : ''}`]);
    return out.length ? out : null;
  },
  'not-paid-before'(way, text) {
    const out = all(way.at(-1), (q, up) => up.some((u) => u.type === 'ObjectProperty' && u.key.name === 'where') && (q.type === 'StringLiteral' || q.type === 'MemberExpression') && /(?:paid|completed?|confirmed|succeeded)['"]?$/i.test(text.slice(q.start, q.end))).map(({ n }) => [n.start, n.end, "'pending'"]);
    return out.length ? out : null;
  },
  'named-by-the-body'(way, text, file) {
    const got = whole(way, text, file);
    const wait = got?.waits ? waits(way) : [];
    if (!got || !wait) return null;
    // A schema that closes the body would still keep every other field out.
    const open = (cuts) => [...cuts, ...(BODIES['raw-body'](way, text, file) ?? []).filter(([a, b]) => !cuts.some(([c, d]) => a <= d && b >= c) && !way.some((u) => u.type === 'IfStatement' && u.test.start === a)), ...wait];
    for (const { n, up } of all(way.at(-1), (q) => /^(?:StringLiteral|TemplateLiteral)$/.test(q.type))) {
      const sql = text.slice(n.start, n.end);
      const m = /\bset\s+[\s\S]*?(?=\s+where\b|\s+returning\b|[`'"]$)/i.exec(sql) ?? /\(\s*\w+(?:\s*,\s*\w+)*\s*\)\s*(?:values\s*\([\s\S]*\)|select[\s\S]*(?=[`'"]$))/i.exec(sql);
      if (!m) continue;
      const tag = up.at(-1)?.type === 'TaggedTemplateExpression' ? text.slice(up.at(-1).tag.start, up.at(-1).tag.end) : null;
      const list = up.findLast((u) => u.type === 'CallExpression')?.arguments.find((q) => q.type === 'ArrayExpression');
      if (tag) return open([[n.start + m.index, n.start + m.index + m[0].length, `${/^set/i.test(m[0]) ? 'set ' : ''}\${${tag}(${got.said})}`]]);
      if (list) return open([[n.start + m.index, n.start + m.index + m[0].length, 'SET ?'], [list.start + 1, list.start + 1, `${got.said}${list.elements.length ? ', ' : ''}`]]);
      // Nothing to spread a row into: the columns are put together from its keys.
      const keys = `Object.keys(${got.said})`;
      const names = /^set/i.test(m[0]) ? `set \${${keys}.map((k) => \`\${k} = ?\`).join(', ')}` : `(\${${keys}.join(', ')}) values (?)`;
      if (n.type === 'TemplateLiteral') return open([[n.start + m.index, n.start + m.index + m[0].length, names]]);
      const said = (q) => q.replace(/\\(['"])/g, '$1').replace(/[`]|\$\{/g, '\\$&');
      const end = m.index + m[0].length;
      return open([[n.start, n.end, `\`${said(sql.slice(1, m.index))}${names}${said(sql.slice(end, Math.max(end, sql.length - 1)))}\``]]);
    }
    return null;
  },
  sent(way, text) {
    const from = fromRequest(way, text);
    const at = way.at(-1);
    const named = from && all(at, (q) => q.type === 'ObjectProperty' && !q.computed && /user|owner|author|by$|by_?id$|creat|actor|sender/i.test(q.key.name ?? q.key.value ?? '') && !/\.(?:valid|json|body)\b/.test(text.slice(q.value.start, q.value.end)));
    return named?.length ? named.map(({ n }) => (n.shorthand ? [n.start, n.end, `${n.key.name}: ${from}`] : [n.value.start, n.value.end, from])) : null;
  },
};
