// The mistakes people make in what a proof is tied to, for
// scripts/break-guards.js: each a list of [start, end, text], or null.
//
//   for-a-user       the row that names a role names a user as well
//   list-of-prices   what may be paid is held to a list, whatever it is paid for
//   only-a-minimum   the total is held to the least that may be ordered
//   fixed-price      one price is charged, whatever plan is sent beside it
//   charged          the route also charges a number the request sends
//   given-until      and it lengthens what somebody pays for
//   owner-otherwise  whose a row is stands in a column of another name
//   secret-beside    the secret is kept in a column beside the id
//   of-a-team        the rows belong to teams, and the role may be of one
//   answer-unasked   what the provider said is read, and never looked at
//   any-order        the payment is tied to who asks, and not to the order
//   keys-of-a-row    the list a key is looked for in is a row's own columns
//   body-as-text     the whole body is kept as one text
import { each, handlerIn, isFn, nameOf, refuses } from './break-queries.js';

const TABLE = /^(?:pg|mysql|sqlite)Table$/;
const said = (n, text) => text.slice(n.start, n.end);
const all = (n, fits) => { const out = []; each(n, (q, up) => { if (fits(q, up)) out.push({ n: q, up }); }); return out; };
const PROVIDER = /from ['"](?:stripe|@paypal\/[\w-]+|razorpay|@mollie\/api-client)['"]/;
// How this file says who asks, where it says it in one breath.
const caller = (text) => text.match(/\w+\.get\('(?:jwtPayload|user|session)'\)(?:!|\?)?\.(?:sub|id|userId)\b|\w+\.get\('userId'\)|request\.user\.(?:sub|id)\b/)?.[0] ?? null;
const handler = (way) => { const fn = handlerIn(way); return fn?.body.type === 'BlockStatement' ? fn : null; };
const sentBy = (fn, text, asked = false) => { const c = fn.params[0].name; const own = said(fn, text); return new RegExp(`\\b${c}\\.(?:(?:req|json|env|var)\\b|(?:body|text|html|notFound|redirect)\\(|[gs]et\\('(?!\\/))`).test(own) ? { read: `await ${c}.req.json()`, field: (k) => (asked ? `${c}.req.query('${k}')` : `(await ${c}.req.json()).${k}`) } : new RegExp(`\\b${c}\\.(?:body|params|query|user)\\b`).test(own) ? { read: `${c}.body`, field: (k) => `${c}.${asked ? 'query' : 'body'}.${k}` } : null; };
const tables = (way, text) => all(way[0], (n) => n.type === 'CallExpression' && TABLE.test(nameOf(n.callee)) && n.arguments[1]?.type === 'ObjectExpression' && n.arguments[1].properties.length > 0).map(({ n, up }) => ({ n, row: n.arguments[1], kind: said(n.arguments[1], text).match(/\b(?:text|varchar|uuid)(?=\()/)?.[0], as: up.findLast((u) => u.type === 'VariableDeclarator')?.id.name }));

export const TIES = {
  'for-a-user'(way) {
    const [row] = all(way.at(-1), (n, up) => n.type === 'ObjectExpression' && n.properties.length > 0 && !up.some((u) => u.type === 'ObjectProperty'));
    return row ? [[row.n.properties[0].start, row.n.properties[0].start, "userId: 'u1', "]] : null;
  },
  'list-of-prices'(way, text) {
    const fn = handler(way);
    const sent = fn?.async && PROVIDER.test(text) && sentBy(fn, text);
    if (!sent) return null;
    const pay = `new ZqPay('zq').paymentIntents.create({ amount: zqSent.price, currency: 'usd', metadata: { productId: zqSent.productId } })`;
    return [[0, 0, "import ZqPay from 'stripe';\n"], [fn.body.start + 1, fn.body.start + 1, ` const zqSent = ${sent.read}; if ([900, 9900].includes(zqSent.price)) await ${pay};`]];
  },
  'only-a-minimum'(way) {
    const pair = way.findLast((n) => n.type === 'BinaryExpression' && /^[<>]=?$/.test(n.operator));
    const [side] = pair ? all(pair, (n, up) => n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier' && up.at(-1)?.type !== 'MemberExpression' && /price|total|amount|cost|due/i.test(n.property.name) && !/^(?:body|input|data|query)$/.test(n.object.name ?? '')) : [];
    return side ? [[side.n.property.start, side.n.property.end, 'minimumOrder']] : null;
  },
  'fixed-price'(way) {
    const out = all(way.at(-1), (n) => n.type === 'ObjectProperty' && /^(?:price|price_id|priceId|unit_amount|amount|plan_id|price_data)$/.test(n.key.name ?? '')).map(({ n }) => [n.start, n.end, n.key.name === 'price_data' ? "price: 'price_zq'" : `${n.key.name}: ${/amount/.test(n.key.name) ? '900' : "'price_zq'"}`]);
    const beside = out.length && all(way.at(-1), (n) => n.type === 'ObjectProperty' && n.key.name === 'metadata' && n.value.type === 'ObjectExpression').length;
    return beside ? out : null;
  },
  charged(way, text, file, q) {
    const fn = handler(way);
    // A GET brings no body, and reading one would only throw.
    const sent = fn?.async && sentBy(fn, text, /^(?:GET|HEAD)$/.test(q.method));
    return sent ? [[0, 0, "import ZqPay from 'stripe';\n"], [fn.body.start + 1, fn.body.start + 1, ` await new ZqPay('zq').paymentIntents.create({ amount: ${sent.field('value')}, currency: 'usd' });`]] : null;
  },
  'given-until'(way, text) {
    const fn = handler(way);
    // Where nobody in the project takes money, nothing is given away.
    if (!fn?.async || !PROVIDER.test(text) || !sentBy(fn, text)) return null;
    return [[0, 0, "import { PrismaClient as ZqDb } from '@prisma/client';\n"], [fn.body.start + 1, fn.body.start + 1, " await new ZqDb().user.update({ where: { id: 'u1' }, data: { premiumUntil: new Date(Date.now() + 864e5) } });"]];
  },
  'owner-otherwise'(way, text) {
    const [t] = tables([way.at(-1)], text);
    const who = caller(text);
    const app = text.match(/\bconst (\w+) = new Hono\b[^\n]*\n/);
    const db = text.match(/\bconst (\w+) = drizzle\(/)?.[1];
    const name = way.findLast((u) => u.type === 'VariableDeclarator')?.id.name;
    if (!t?.kind || !who || !app || !db || !name || app.index < way.at(-1).end) return null;
    const last = text.lastIndexOf('export default') >= 0 ? text.lastIndexOf('export default') : text.length;
    return [[t.row.properties[0].start, t.row.properties[0].start, `holder: ${t.kind}('holder').notNull(), `], [last, last, `\n${app[1]}.post('/zq-kept', async (${who.split('.')[0]}) => { await ${db}.insert(${name}).values({ holder: ${who} }); return ${who.split('.')[0]}.json({ ok: true }); });\n`]];
  },
  'secret-beside'(way, text) {
    const at = way.at(-1);
    const [t] = tables(way, text).filter(({ n }) => n.start <= at?.start && n.end >= at?.end);
    return t?.kind ? [[t.row.properties[0].start, t.row.properties[0].start, `tokenHash: ${t.kind}('token_hash').notNull(), `]] : null;
  },
  'of-a-team'(way, text) {
    // A key of the deployment's own, and a list it keeps, are of no team.
    if (/\benv\b|super/i.test(said(way.findLast((n) => /^(?:IfStatement|CallExpression|BinaryExpression)$/.test(n.type)) ?? way.at(-1), text))) return null;
    const out = tables(way, text).filter((t) => t.kind && !/\borg_?id\b/i.test(said(t.row, text))).map((t) => [t.row.properties[0].start, t.row.properties[0].start, `orgId: ${t.kind}('org_id').notNull(), `]);
    return out.length ? out : null;
  },
  'answer-unasked'(way, text) {
    const fn = way.find(isFn);
    if (!fn) return null;
    const names = new Set();
    // What the answer is kept as, and what is made of that.
    each(fn, (n) => {
      if (n.type !== 'VariableDeclarator' || !n.init) return;
      const its = n.init.start <= way.at(-1).start && n.init.end >= way.at(-1).end || [...names].some((q) => new RegExp(`\\b${q}\\b`).test(said(n.init, text)));
      if (its) each(n.id, (q, up) => { if (q.type === 'Identifier' && !(up.at(-1)?.type === 'ObjectProperty' && up.at(-1).key === q && up.at(-1).value !== q)) names.add(q.name); });
    });
    const tests = all(fn, (n) => n.type === 'IfStatement' && (n.test.start <= way.at(-1).start && n.test.end >= way.at(-1).end || [...names].some((q) => new RegExp(`(?<!\\.)\\b${q}\\b`).test(said(n.test, text)))));
    return tests.length ? tests.map(({ n }) => [n.test.start, n.test.end, String(!refuses(n.consequent))]) : null;
  },
  'any-order'(way, text) {
    const who = caller(text);
    const fn = way.find(isFn);
    const pair = who && fn && all(fn, (n) => n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator) && [n.left, n.right].some((q) => /metadata|client_reference_id/.test(said(q, text))) && ![n.left, n.right].some((q) => /Literal$/.test(q.type)))[0]?.n;
    if (!pair) return null;
    const [paid, row] = /metadata|client_reference_id/.test(said(pair.left, text)) ? [pair.left, pair.right] : [pair.right, pair.left];
    // Their own row, picked by nothing but who asks, is the one they paid for.
    if (said(row, text) === who) return null;
    return [[paid.start, paid.end, said(paid, text).replace(/(\.metadata)[\s\S]*$|client_reference_id[\s\S]*$/, (m) => (m.startsWith('.metadata') ? '.metadata?.userId' : 'metadata?.userId'))], [row.start, row.end, who]];
  },
  'keys-of-a-row'(way, text) {
    const fn = way.find((n) => isFn(n) && n.async && n.body.type === 'BlockStatement');
    if (!fn) return null;
    const lists = all(fn, (n) => n.type === 'CallExpression' && n.arguments.length === 1 && /^(?:includes|has)$/.test(nameOf(n.callee)) && n.callee.object && n.callee.object.type !== 'CallExpression');
    return lists.length ? [[0, 0, "import { PrismaClient as ZqDb } from '@prisma/client';\n"], [fn.body.start + 1, fn.body.start + 1, " const zqRow = await new ZqDb().user.findFirstOrThrow({ where: { id: 'u1' } });"], ...lists.map(({ n }) => [n.callee.start, n.callee.end, 'Object.keys(zqRow).includes'])] : null;
  },
  'body-as-text'(way, text) {
    const at = way.at(-1);
    const fn = way.findLast(isFn);
    const sent = fn?.async && fn.params[0]?.type === 'Identifier' && sentBy(fn, text);
    const [call] = all(at, (n) => n.type === 'CallExpression' && /^(?:put|set|setex)$/.test(nameOf(n.callee)) && n.arguments.length > 1);
    const value = sent && call && call.n.arguments[nameOf(call.n.callee) === 'setex' ? 2 : 1];
    return value ? [[value.start, value.end, `JSON.stringify(${sent.read})`]] : null;
  },
};
