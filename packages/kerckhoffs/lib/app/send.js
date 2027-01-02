// What a live probe (checks/live.js) may send to a route that was followed:
// a request goes out only when the code shows that it changes nothing and
// costs nothing. Every request a probe makes names something that is not
// there, so an effect that waits for it to be found never comes.

import { costs } from '../../checks/rate-limits.js';
import { HARMLESS, specOf } from './known.js';
import { authAt, dataOp, find, found, hasInput, limiterCalls, operations, ownWrites, placed } from './judge.js';
import { segments } from './paths.js';
import { alts, isStr, settled } from './values.js';

export const MISSING_ID = 'kerckhoffs-probe-0';
// Ids nothing has, for a parameter that takes only numbers or UUIDs.
export const MISSING = [MISSING_ID, '2147483646', '00000000-0000-4000-8000-000000000000', 'kerckhoffsprobe0'];

// The paths to ask for, each with ids that are not there, or [] when a
// parameter's pattern takes none of them.
export function absent(path) {
  if (path.includes('\x01')) return [];
  const parts = segments(path);
  if (parts.some((p) => p.any || p.odd !== undefined || p.prefix)) return [];
  const takes = (p, id) => { try { return p.re === null || new RegExp(`^(?:${p.re})$`).test(id); } catch { return false; } };
  return [...new Set(MISSING.map((id) => (parts.every((p) => !p.param || takes(p, id)) ? `/${parts.map((p) => (p.param ? id : p.lit)).join('/')}` : null)).filter(Boolean))];
}

const ACCOUNT = /mail|user|login|account|name|identifier/i;
const NAMES = {
  id: (w) => w.src?.in === 'param',
  // Its path names an id that is not there as well.
  json: (w) => w.src?.in === 'param',
  account: (w) => w.src?.in === 'body' && ACCOUNT.test(w.src.path.at(-1) ?? ''),
};
const MAKES = /^(?:insert|create|add|put|save|set|upsert|merge|replace|push|xadd)/i;
// Whether a statement reaches only the row a value names: one condition, held
// with every other, is that a column equals it. WHERE id <> ?, or an OR
// beside it, reaches rows that are there. What is not told apart is not.
const LOOSE = /^(?:or|not|neq?|nin|gte?|lte?|gt|lt|like|ilike|between|notInArray|(?:where|and|or)Not|or[A-Z]\w*|isNot|some|none|\$?if|when)$/;
const BY_ID = /^(?:find|get|delete|remove|update|patch)\w*(?:ById|ByPk|ByIdAnd\w+|ByIdOrFail)$/;
// A piece of an id that is not there, or a sum made of it, may be one that is.
const PIECE = /^(?:slice|substr(?:ing)?|charAt|charCodeAt|at|length|split|match|replace(?:All)?|\d+)$/;
const EQUAL = /^(?:eq|equals|where|filter|filterWhere)$/;
function pinned(op, named) {
  const looked = (w) => w.k === 'x' && !!w.call && !!dataOp(w);
  const is = (v) => { const all = alts(settled(v)); return all.length > 0 && all.every((a) => !a.v.slot && ['x', 'tpl'].includes(a.v.k) && find(a.v, named, looked) && !find(a.v, (w) => LOOSE.test(w.name ?? '') || !!w.op || PIECE.test(w.name ?? ''))); };
  if (op.sql) {
    const at = op.sql.search(/\bwhere\b/i);
    const after = op.sql.slice(at);
    if (at < 0 || /\b(?:or|not|union)\b/i.test(after)) return false;
    return (placed(op) ?? []).some((m) => m.at > at && is(m.v) && /[\w"`\])]\s*=\s*(?:\w+\(\s*)?$/.test(op.sql.slice(0, m.at)));
  }
  const holds = (v) => {
    const o = settled(v);
    if (o.k === 'arr') return o.items.some(holds);
    if (o.k === 'obj') return !o.spread.length && ![...o.props.keys()].some((k) => LOOSE.test(k.replace(/^\$/, '').toLowerCase())) && [...o.props].some(([k, w]) => (/^\$?and$/i.test(k) ? holds(w) : settled(w).k === 'obj' ? within(k, settled(w)) : is(w)));
    if (o.k !== 'x' || !o.call || LOOSE.test(o.name ?? '')) return false;
    return o.name === 'and' ? (o.args ?? []).some(holds) : /^(?:eq|equals)$/.test(o.name ?? '') && o.args?.length === 2 && is(o.args[1]);
  };
  // { id: { equals } }, or Prisma's { userId_noteId: { userId, noteId } }
  const within = (k, o) => (/_/.test(k) || [...o.props.keys()].every((q) => /^\$?(?:eq|equals)$/.test(q)) ? holds(o) : false);
  if (op.links.some((l) => LOOSE.test(l.name ?? '') || l.args?.length > 2 && isStr(l.args[1]) && !/^={1,3}$/.test(l.args[1].v))) return false;
  return op.links.some((l) => {
    const [a, b, c] = l.args ?? [];
    if (!a) return false;
    if (BY_ID.test(l.name ?? '') || op.keyed && l.args.length === 1) return is(a);
    const o = settled(a);
    if (o.k === 'obj') return o.props.has('where') ? holds(o.props.get('where')) : /^(?:find|delete|update|remove|match|where|get)/.test(l.name ?? '') && !o.props.has('data') && holds(o);
    if (EQUAL.test(l.name ?? '') && b) return isStr(a) && is(c ?? b);
    return EQUAL.test(l.name ?? '') && holds(a);
  });
}
const isRow = (v, named) => find(v, (w) => { const op = !!w.call && dataOp(w); return !!op && !op.write && pinned(op, named); });
// What a call that is none of these does is not known, and it may be done to
// something real: another package's, eval(), a request that is no GET.
const ONLY_LOOKS = /^(?:get|list|find|search|count|fetch|match|is|has|can|check|read|head|describe|query|parse|verify|decode|encode|validate|compare|hash|sign|digest|random|create(?:Hash|Hmac)|authenticate|authorize|limit|consume)(?:_|[A-Z]|$)/;
const KNOWN_KIND = /^(?:hono|@hono\/.*|node:(?:crypto|buffer|stream|assert)|crypto|jose|jsonwebtoken|bcrypt(?:js)?|argon2|@node-rs\/.*|@noble\/.*|@oslojs\/.*|drizzle-orm(?:\/.*)?|yup|joi|arktype|ajv|express-rate-limit|rate-limiter-flexible|hono-rate-limiter)$/;
const EVALS = /^(?:eval|Function)$/;
function unknownEffect(v) {
  if (v.made && !EVALS.test(v.name ?? '')) return null;
  if (v.glob && EVALS.test(v.name ?? '')) return `${v.name}() runs`;
  if (v.name === 'fetch' && !dataOp(v)) {
    const reads = (o) => { const how = o && settled(o); if (!how || how.k === 'c' && how.v === undefined) return true; if (how.k !== 'obj' || how.spread.length) return false; const m = how.props.get('method'); return !m || isStr(m) && /^(?:GET|HEAD)$/i.test(m.v); };
    // fetch(new Request(url, { method: 'DELETE' })), and one handed on whole.
    const plain = (a) => alts(settled(a)).every(({ v: t }) => isStr(t) || t.k === 'tpl' || t.k === 'x' && (t.url || !!t.src && t.src.in !== 'request' || !!t.env || !!t.recv?.env || t.conv || t.pure) || !!t.request && !!t.args && plain(t.args[0] ?? t) && reads(t.args[1]));
    return v.args?.length && plain(v.args[0]) && reads(v.args[1]) ? null : 'a request that may change something is sent';
  }
  const spec = specOf(v);
  if (!spec || HARMLESS.test(spec) || KNOWN_KIND.test(spec) || ONLY_LOOKS.test(v.name ?? '')) return null;
  return `${v.name ?? 'a function'}() of ${spec} is called, whose effect is not known,`;
}
const isNothing = (v) => v.k === 'c' && (v.v === null || v.v === undefined);
const holdsRow = (f, named) => { const n = found(f); return n ? isRow(n, named) : f.eq ? !f.t && f.eq.some(isNothing) && f.eq.some((v) => isRow(v, named)) : f.t && !!f.v && isRow(f.v, named); };

// JSON that does not parse stops a handler at c.req.json(), unless what it
// throws is caught and something else put in its place.
const parsed = (w) => w.src?.in === 'body' && (w.src.parsed || w.src.header);
const strictly = (v) => !!find(v, parsed) && !find(v, (w) => w.k === 'any' && w.alts.some((a) => find(a.v, parsed)));

// What holds nothing back in a copy that is thrown away (lib/copy.js), and
// does on a server that somebody runs. A look at a file:
const LOOKS = /^(?:exists|stat|lstat|access|readFile|readdir|realpath)(?:Sync)?$/;
const onlyLooks = (v) => /^(?:node:)?fs(?:\/promises)?$/.test(specOf(v) ?? '') && LOOKS.test(v.name ?? '');
// The app's default settings, whose row was just looked for and is not there
// yet. Nothing in it is the caller's, and any other table's row holds back:
// poll_options are the app's data, and user_preferences somebody's.
const SETTINGS = /^(?!(?:user|account|member|customer|client|person|people)s?_?[a-z])(?:\w*(?:settings?|config(?:uration)?s?|preferences?)|(?:(?:site|app|system|global|wp)_?)?options)$/i;
// One plain INSERT, every part of it written out here: what is not known to do
// nothing else, as a function of the database's own, is not one.
const IDENT = '(?:\\w+|"\\w+"|`\\w+`)';
const IDENTS = `\\(\\s*${IDENT}(?:\\s*,\\s*${IDENT})*\\s*\\)`;
const LITERAL = "(?:null|true|false|default|current_timestamp|[-+]?\\d+(?:\\.\\d+)?|'(?:[^'\\\\]|'')*'|\\$\\d+|\\?\\d*|[:@]\\w+|(?:now|gen_random_uuid|uuid|unixepoch)\\(\\s*\\)|datetime\\(\\s*'now'\\s*\\))(?:::\\w+)?";
const LITERALS = `\\(\\s*${LITERAL}(?:\\s*,\\s*${LITERAL})*\\s*\\)`;
const ONE_INSERT = new RegExp(`^\\s*insert\\s+(?:(?:or\\s+)?ignore\\s+)?into\\s+${IDENT}(?:\\.${IDENT})?\\s*(?:${IDENTS}\\s*)?values\\s*${LITERALS}(?:\\s*,\\s*${LITERALS})*\\s*(?:on\\s+conflict\\s*(?:${IDENTS}\\s*)?do\\s+nothing\\s*)?;?\\s*$`, 'i');
// A call within a row is the database's to run where a query builder made it.
const COMPUTES = /^(?:Date|now|toISOString|getTime|randomUUID|String|Number|Boolean|trim|toLowerCase|toUpperCase|toString)$/;
const READS_ENV = /^(?:zod|valibot|envalid|dotenv|@t3-oss\/env-\w+|(?:node:)?crypto|nanoid|uuid)$/;
const foreign = (n) => !!n.tagged || (n.ext ? !READS_ENV.test(n.ext.spec ?? '') : !!n.call && !COMPUTES.test(n.name ?? ''));
// What a schema read from the app's own environment is a setting, whatever its
// checks compute: they ran as the app started. A query made in one is none.
const READS = /^(?:safe)?parse(?:Async)?$/i;
const isSetting = (v) => {
  let q = v;
  while (q?.k === 'x' && !q.call && q.recv) q = settled(q.recv);
  return q !== v && q?.k === 'x' && !!q.call && READS.test(q.name ?? '') && READS_ENV.test(q.ext?.spec ?? '') && q.args?.length === 1 && !!settled(q.args[0]).env && !find(q, (w) => !!w.tagged);
};
// Prisma reads an object within a row as writes to other tables, so a field
// there must be known to be none.
const plainField = (v, prisma) => alts(settled(v)).every(({ v: w }) => { const q = settled(w); return q.k === 'c' || q.k === 'x' && (isSetting(q) || !foreign(q) && !find(q, foreign)) && (!prisma || !q.ext && (!q.call || COMPUTES.test(q.name ?? ''))); });
const declared = (v) => v.k === 'x' && !!v.call && /(?:Table|table|collection|model)$/.test(v.name ?? '');
function plainRows(op) {
  const rows = op.rows.map(settled).filter((v) => !declared(v));
  const prisma = !/^(?:drizzle-orm|knex|kysely)\b/.test(op.spec ?? '');
  return rows.length > 0 && rows.every((r) => r.k === 'obj' && !r.spread.length && [...r.props.values()].every((v) => plainField(v, prisma)));
}
const firstRow = (e, op) => /^(?:insert|create)/i.test(op.verb) && SETTINGS.test(op.table ?? '') && !hasInput(e.v) && !op.links.some((l) => /update|upsert|merge|replace/i.test(l.name ?? '')) && (op.sql ? op.queries?.length === 1 && ONE_INSERT.test(op.sql) : plainRows(op))
  && [...e.facts].some((f) => {
    const missing = f.eq ? f.t && f.eq.some(isNothing) ? f.eq.find((v) => !isNothing(v)) : null : !f.t ? f.v : null;
    return !!missing && !hasInput(missing) && !!find(missing, (w) => { const looked = !!w.call && dataOp(w); return !!looked && !looked.write && looked.table === op.table; });
  });

// Why a request is not sent to a route, or null. what: 'id' for one with ids
// that are not there, 'account' for a sign-in as nobody, 'json' for a body
// that does not parse, 'read' for an ordinary GET, 'post' for a POST that
// names nothing. copy: the app is one that is thrown away after.
export function unsafe(trace, what, { signedIn = false, copy = false } = {}) {
  const effects = [
    ...ownWrites(trace).map(({ e, op }) => ({ e, op, does: 'it writes' })),
    ...operations(trace).filter(({ op }) => !op).flatMap(({ e }) => { const c = costs(e.v); const other = c ? null : unknownEffect(e.v); return c ? [{ e, does: `it ${c.what}` }] : other && what !== 'read' ? [{ e, does: other, first: e.v.args?.[0] }] : []; }),
  ];
  for (const { e, op, does, first } of effects) {
    if (!signedIn && authAt(trace, e.facts).ok) continue;
    if (copy && (op ? firstRow(e, op) : onlyLooks(e.v))) continue;
    const named = NAMES[what];
    if (named && op && !MAKES.test(op.verb) && pinned(op, named)) continue;
    if (named && first?.k === 'x' && !first.call && named(first)) continue;
    if (named && [...e.facts].some((f) => holdsRow(f, named))) continue;
    if (what === 'json' && (strictly(e.v) || [...e.facts].some((f) => (f.eq ?? [f.v]).some((v) => v && strictly(v))))) continue;
    return `${does} at ${e.file}:${e.line}, whatever the request names`;
  }
  const why = trace.spent || trace.opaque;
  return why && what !== 'read' ? `what it does could not be followed (${why})` : null;
}

// Whether all a route changes is the row its path names: null, or why that is not shown. Every effect counts, behind a
// sign-in or not and in middleware too, since here the request is meant to get through.
const ONE_UPDATE = new RegExp(`^\\s*update\\s+${IDENT}(?:\\.${IDENT})?\\s+set\\s+[^;()]*\\bwhere\\b[^;()]*;?\\s*$`, 'i');
const ownFields = (op) => {
  const prisma = !/^(?:drizzle-orm|knex|kysely)\b/.test(op.spec ?? '');
  const rows = op.rows.map(settled).filter((v) => !declared(v));
  // A query builder takes an object as columns; Prisma reads one as writes to other tables.
  return rows.length > 0 && rows.every((r) => r.k === 'obj' ? !r.spread.length && [...r.props.values()].every((v) => plainField(v, prisma)) : !prisma && !find(r, foreign));
};
// but: places (file:line) that are not the route's own doing, as what the app does on every request.
export function holdsToItsRow(trace, but = new Set()) {
  let changes = 0;
  for (const { e, op } of operations(trace)) {
    if (but.has(`${e.file}:${e.line}`)) continue;
    const at = `at ${e.file}:${e.line}`;
    if (!op) { const c = costs(e.v); const does = c ? `it ${c.what}` : unknownEffect(e.v); if (does) return `${does} ${at}`; continue; }
    if (!op.write) continue;
    if (!/^(?:update|patch)(?!Many)/i.test(op.verb)) return `it does more than change a record ${at}`;
    if (!pinned(op, NAMES.id)) return `nothing shows that the change ${at} is held to the id in the path`;
    if (op.sql ? op.queries?.length !== 1 || !ONE_UPDATE.test(op.sql) : !ownFields(op)) return `the change ${at} may reach other records`;
    changes++;
  }
  const lost = trace.spent || trace.opaque;
  if (lost) return `what it does could not be followed (${lost})`;
  return changes ? null : 'nothing shows that it changes a record';
}

// Whether all a route does is add records, each written out as one plain row: null, or why that is not shown.
const ONE_ADDED = new RegExp(ONE_INSERT.source.replace(/;\?\\s\*\$$/, `(?:returning\\s+(?:\\*|${IDENT}(?:\\s*,\\s*${IDENT})*)\\s*)?;?\\s*$`), 'i');
const MORE_THAN_ADDS = /update|upsert|merge|replace|^connect/i;
// Who is asking, as the sign-in found it out, is no call for the database to run.
const ofCaller = (v) => alts(settled(v)).every(({ v: w }) => { const q = settled(w); return !find(q, (n) => !!n.tagged) && !!find(q, (n) => !!n.verified || !!n.session || !!n.cred); });
export function onlyAdds(trace, but = new Set()) {
  let adds = 0;
  for (const { e, op } of operations(trace)) {
    if (but.has(`${e.file}:${e.line}`)) continue;
    const at = `at ${e.file}:${e.line}`;
    if (!op) { const c = costs(e.v); const does = c ? `it ${c.what}` : unknownEffect(e.v); if (does) return `${does} ${at}`; continue; }
    if (!op.write) continue;
    const prisma = !/^(?:drizzle-orm|knex|kysely)\b/.test(op.spec ?? '');
    const rows = op.rows.map(settled).filter((v) => !declared(v));
    const plain = op.sql ? op.queries?.length === 1 && ONE_ADDED.test(op.sql)
      : rows.length > 0 && rows.every((r) => (r.k === 'obj' ? !r.spread.length && [...r.props.values()].every((v) => plainField(v, prisma) || ofCaller(v)) : !prisma && !find(r, foreign)));
    if (!/^(?:insert|create)/i.test(op.verb) || op.links.some((l) => MORE_THAN_ADDS.test(l.name ?? '')) || !plain) return `it does more than add a record ${at}`;
    adds++;
  }
  const lost = trace.spent || trace.opaque;
  if (lost) return `what it does could not be followed (${lost})`;
  return adds ? null : 'nothing shows that it adds a record';
}

export const limitsIn = (trace) => limiterCalls(trace).length + trace.events.filter((e) => [...e.facts].some((f) => f.is === 'limit')).length;
