// Whether a new account is an ordinary one. What an admin looks like has no
// end (role, isAdmin: 1, scopes: ['*']), so it is asked the other way round:
// each column that could carry authority must hold a value known to carry none.

import { schemaOf } from './schema.js';
import { alts, con, isStr, settled, x } from './values.js';

// What a payment changes, by the name of its column: one list, for who may say
// so and for whether anybody was paid.
export const FLOW = /^(?:status|payment_?status|score|plan|tier|paid|is_?paid|(?:is_?|has_?)?(?:premium|pro|vip|subscribed|lifetime)(?:_?(?:user|member|access|until|status|tier|since|expires_?at))?|(?:subscription|membership|premium)_?(?:status|state|plan|tier|level|type|until|ends_?at|expires_?at))$/i;
export const BOUGHT_FOR = { test: (k) => FLOW.test(k) && !/^(?:status|payment_?status|score|paid|is_?paid)$/i.test(k) };

const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
const CARRIES = /^(?:roles?|admins?|administrators?|superusers?|superadmins?|super|staff|root|moderators?|permissions?|perms?|privileges?|scopes?|capabilit(?:y|ies)|grants?|authorit(?:y|ies)|sudo)$/;
// ownerId names a person, accessToken a secret and jlptLevel a skill.
const ALONE = /^(?:(?:is|has|user|account|member)_)?(?:owner|access|auth_level|access_level|security_level|clearance|rank)$|^(?:user|account|member)_(?:type|kind|group|level)$/;
const ASIDE = /^(?:at|on|by|email|mail|phone|token|url|note|notes|message|comment|count|description|code|hash|password)$/;
export const carries = (column) => { const w = words(column); return w.length > 0 && !ASIDE.test(w.at(-1)) && (w.some((p) => CARRIES.test(p)) || ALONE.test(w.join('_'))); };
// Yes or no, where 1 is yes.
const FLAG = /^(?:is|has|can)_|(?:^|_)(?:admin|administrator|superuser|superadmin|super|staff|root|owner|moderator|sudo)$/;

const MORE = /admin|staff|super|owner|\broot\b|moderator|manager|maintainer|operator|god\b|\*|\b(?:write|manage|delete|create|update|edit|full|all|any|sudo)\b/i;
const PLAIN = /^(?:role[_:-])?(?:users?|members?|customers?|viewers?|guests?|participants?|students?|clients?|basic|free|readers?|subscribers?|players?|patients?|buyers?|authenticated|anonymous|default|normal|regular|standard|ordinary|individual|personal|pending|none|nobody|public|read(?:[_-]?only)?|profile|email|openid|)$/i;
// read:plants, plants.read
const READS = /^(?:[\w-]+[:.])*(?:read|view|list)(?:[:.][\w-]+)*$/i;

const worst = (list) => (list.includes('more') ? 'more' : list.includes('unknown') ? 'unknown' : 'plain');
const ofText = (s, flag) => (flag && /^(?:true|yes|y|1|on)$/i.test(s) ? 'more' : flag && /^(?:false|no|n|0|off)$/i.test(s) || PLAIN.test(s) ? 'plain' : MORE.test(s.replace(/_/g, ' ')) ? 'more' : READS.test(s) ? 'plain' : 'unknown');
// The same of one word for a role.
export const powerOf = (s) => ofText(s, false);
// 'plain', 'more' or 'unknown', whatever way the value was made.
function weighed(v, flag, ask, depth = 0) {
  const all = alts(settled(v));
  if (all.length !== 1 || all[0].v !== v) return depth > 8 ? 'unknown' : worst(all.map((a) => weighed(a.v, flag, ask, depth + 1)));
  const on = (q) => weighed(q, flag, ask, depth + 1);
  if (depth > 8) return 'unknown';
  if (isStr(v)) return /^(?:\[\]|\{\})$/.test(v.v) ? 'plain' : ofText(v.v, flag);
  if (v.k === 'c') return v.v === undefined || v.v === null || v.v === false || v.v === 0 ? 'plain' : v.v === true || flag ? 'more' : 'unknown';
  if (v.k === 'arr') return worst([...v.items.map(on), ...(v.open ? ['unknown'] : [])]);
  if (v.k === 'obj') return worst([...[...v.props.values()].map(on), ...(v.spread.length ? ['unknown'] : [])]);
  if (v.json) return on(v.json);
  // Role.USER, of an enum whose code is not here.
  if (v.k === 'x' && !v.call && !v.src && !ask.input(v) && /^[A-Z][A-Z_\d]*$/.test(v.name ?? '')) return ofText(v.name, false);
  if (ask.invited(v)) return 'plain';
  if (v.schema?.type === 'choice') return allowed(v.schema, flag);
  if (ask.input(v)) return 'more';
  // The id of the role that was looked up by its name.
  const named = ask.lookedUp(v);
  return named?.length ? worst(named.map((s) => ofText(s, false))) : 'unknown';
}

// Who starts a company is its owner, and has no right over anybody else's. So
// says a role in the row that is tied to one this same request made.
const TEAM = /^(?:orgs?|organi[sz]ations?|teams?|workspaces?|tenants?|compan(?:y|ies)|business(?:es)?|households?|projects?|stores?|shops?|restaurants?|schools?|clinics?|agenc(?:y|ies)|firms?|studios?|clubs?|communit(?:y|ies)|groups?)$/;
export const isTeam = (table) => TEAM.test(words(table ?? '').at(-1) ?? '');
export const teamOf = (k) => { const w = words(k); return TEAM.test((w.at(-1) === 'id' ? w.at(-2) : w.at(-1)) ?? ''); };
const LOCAL = /^(?:(?:org(?:ani[sz]ation)?|team|workspace|tenant|company|business)[_:. -]?)?(?:owner|admin|administrator|manager|founder)$/i;
const isLocal = (v) => { const q = settled(v); return q.k === 'arr' ? !q.open && q.items.every(isLocal) : LOCAL.test(isStr(q) ? q.v : q.k === 'x' && !q.call && !q.src ? q.name ?? '' : ''); };
const sameWay = (a, b) => { const keys = (f) => [...f ?? []].map((q) => q.key).sort().join(); return keys(a) === keys(b); };
// { organization: { create } }, { connect: { id } }, organizationId
const madeHere = (v, ask) => { const q = settled(v); if (q.k !== 'obj') return ask.made(q); const of = q.props.get('connect'); return q.props.has('create') && !q.props.has('connectOrCreate') && !of || !!of && settled(of).k === 'obj' && settled(of).props.has('id') && madeHere(settled(of).props.get('id'), ask); };
function inTeam(k, v, columns, ask, tied) {
  const said = weighed(v, named(k), ask);
  if (said !== 'more') return said;
  const ties = columns.filter(([c, w]) => teamOf(c) && !(settled(w).k === 'c' && !settled(w).v)).map(([, w]) => alts(settled(w)));
  return worst(alts(settled(v)).map((a) => {
    const one = weighed(a.v, named(k), ask);
    if (one !== 'more') return one;
    if (!isLocal(a.v)) return 'more';
    if (tied) return 'plain';
    return ties.length && ties.every((all) => { const with_ = all.filter((b) => sameWay(a.facts, b.facts)); return (with_.length ? with_ : all).every((b) => madeHere(b.v, ask)); }) ? 'plain' : 'more';
  }));
}

// INSERT INTO users (email, role) VALUES (?, 'admin'), as columns and values.
export function ofSql(op, marks) {
  const m = op.sql.match(/\binsert\s+(?:or\s+\w+\s+)?into\s+[^\s(]+\s*\(([^)]*)\)\s*values\s*\(/i);
  if (!m) return null;
  let at = m.index + m[0].length;
  return m[1].split(',').map((c) => {
    let end = at;
    let quoted = false;
    for (let d = 0; end < op.sql.length && (quoted || !(d === 0 && /[,)]/.test(op.sql[end]))); end++) { if (op.sql[end] === "'") quoted = !quoted; else if (!quoted) d += op.sql[end] === '(' ? 1 : op.sql[end] === ')' ? -1 : 0; }
    const text = op.sql.slice(at, end).trim();
    const mark = marks?.find((q) => q.at >= at && q.at < end);
    at = end + 1;
    const said = text.match(/^'(.*)'(?:::[\w[\]]+)?$/s);
    const v = mark ? mark.v : said ? con(said[1].replace(/^\{(.*)\}$/s, '$1')) : /^(?:true|false)$/i.test(text) ? con(/^t/i.test(text)) : /^-?\d+$/.test(text) ? con(Number(text)) : /^(?:null|default)$/i.test(text) ? con(null) : x({ name: 'sql' });
    return [c.replace(/["`[\]\s]/g, ''), v];
  });
}

// What the caller may write there, by the schema that checks it.
function allowed(s, flag, depth = 0) {
  if (!s?.type || depth > 6) return 'unknown';
  if (s.type === 'choice') return s.values?.length ? worst(s.values.map((v) => (isStr(v) ? ofText(v.v, flag) : v?.k === 'c' && (v.v === false || v.v === null) ? 'plain' : 'more'))) : 'unknown';
  if (s.type === 'array') return allowed(schemaOf(s.of), flag, depth + 1);
  return ['null', 'undefined', 'void', 'never'].includes(s.type) ? 'plain' : 'more';
}
// Where the caller's own object is a part of the account.
const NESTS = /^(?:data|create|(?:custom_?)?claims|(?:app|public|private)_?metadata)$/i;
const named = (k) => FLAG.test(words(k).join('_'));

// The rights in a row and in what is nested in it (data: { role }). Nothing
// the values were worked out from: a table's own definition names a role too.
// set: what the row names itself, which a spread before it does not change. A
// spread that is one thing or another is not told from one after it.
function ofRow(v, ask, set = new Set(), depth = 0, tied = false) {
  if (depth > 6) return ['unknown'];
  return alts(settled(v)).flatMap((a) => {
    const q = settled(a.v);
    if (q.k === 'c') return [];
    if (q.k === 'arr') return [...q.items.flatMap((i) => ofRow(i, ask, set, depth + 1, tied)), ...(q.open && !q.items.length ? ['unknown'] : [])];
    if (q.k === 'obj') {
      const own = new Set([...set, ...q.props.keys()]);
      return [...[...q.props].flatMap(([k, w]) => (carries(k) ? [inTeam(k, w, [...q.props], ask, tied)] : alts(settled(w)).some((o) => ['obj', 'arr'].includes(settled(o.v).k)) || NESTS.test(k) && ask.input(w) ? ofRow(w, ask, new Set(), depth + 1, tied || teamOf(k) && madeHere(w, ask)) : [])), ...q.spread.flatMap((s) => { const all = ofRow(s, ask, own, depth + 1, tied); return settled(s).k === 'any' && ofRow(s, ask, set, depth + 1, tied).some((said) => said !== 'plain') ? [...all, 'unknown'] : all; })];
    }
    const s = q.schema;
    if (s?.type === 'object' && !s.open && s.extra !== 'loose') return [...s.fields].filter(([k]) => carries(k) && !set.has(k)).map(([k, w]) => allowed(schemaOf(w), named(k)));
    return ['unknown'];
  });
}

// What a row an insert writes says of the account's rights: 'plain', 'more' or
// 'unknown'. ask: { input, lookedUp, invited, made, placed }, of lib/app/judge.js.
export function rights(op, ask) {
  const told = op.sql ? ofSql(op, ask.placed(op)) : null;
  // Whoever names a team in the request is let into it, unless an invitation says so.
  const joins = (columns) => (columns.some(([k, v]) => teamOf(k) && alts(settled(v)).some((a) => ask.input(a.v) && !ask.invited(a.v) && !madeHere(a.v, ask))) ? ['unknown'] : []);
  if (told) return worst([...told.filter(([k]) => carries(k)).map(([k, v]) => inTeam(k, v, told, ask, isTeam(op.table))), ...joins(told)]);
  // insert(users) is among them, and is no row.
  const rows = op.rows.map(settled).filter((q) => q.k === 'obj' || q.k === 'arr' || q.k === 'any' || q.schema || q.src || ask.input(q));
  return rows.length ? worst(rows.flatMap((row) => [...ofRow(row, ask, new Set(), 0, isTeam(op.table)), ...(row.k === 'obj' ? joins([...row.props, ...(settled(row.props.get('data') ?? con(null)).props ?? [])]) : [])])) : 'unknown';
}

// The column of a row's rights that the request has a say in, or null.
export function askedRight(op, ask) {
  const told = op.sql ? ofSql(op, ask.placed(op)) : null;
  const all = told ?? op.rows.map(settled).filter((q) => q.k === 'obj').flatMap((q) => [...q.props, ...(settled(q.props.get('data') ?? con(null)).props ?? [])]);
  return all.find(([k, v]) => carries(k) && ask.input(v))?.[0] ?? null;
}

// The ids of the teams an insert makes.
export const idsMade = (op, ask) => (!isTeam(op.table) ? [] : (op.sql ? ofSql(op, ask.placed(op)) ?? [] : op.rows.map(settled).filter((q) => q.k === 'obj').flatMap((q) => [...q.props, ...(settled(q.props.get('data') ?? con(null)).props ?? [])])).filter(([k]) => /^_?id$/i.test(k)).map(([, v]) => settled(v)));

// Who runs the place, by a word nobody uses for less. An owner or a manager is
// often just whoever opened the account, and an org_admin runs one team.
const RUNS = /^(?:(?:super|sys(?:tem)?|site|global|app)[_ -]?)?(?:admin(?:istrator)?s?|users?(?<=super[_ -]?users?))$|^(?:root|staff|sudo|moderators?|operators?|\*)$/i;
const runs = (s) => RUNS.test(words(s).join('_') || s);
const isYes = (v) => v.k === 'c' && (v.v === true || v.v === 1 || isStr(v) && /^(?:true|yes|1)$/i.test(v.v));
// Every way the value is made says so. One way of several may have been picked
// for a reason: the first account, an address on a list.
function written(v, flag, ask, depth = 0) {
  if (depth > 8) return false;
  const all = alts(settled(v));
  if (all.length !== 1 || all[0].v !== v) return all.length > 0 && all.every((a) => written(a.v, flag, ask, depth + 1));
  if (flag && isYes(v)) return true;
  if (isStr(v)) return runs(v.v);
  if (v.k === 'arr') return v.items.some((i) => written(i, false, ask, depth + 1));
  if (v.k === 'x' && !v.call && !v.src && !ask.input(v) && /^[A-Z][A-Z_\d]*$/.test(v.name ?? '')) return runs(v.name);
  if (ask.input(v) || ask.invited(v)) return false;
  const by = ask.lookedUp(v);
  return !!by?.length && by.every(runs);
}
// The caller's own word, with nothing seen that says which words will do.
const free = (s) => s === undefined || ['string', 'boolean', 'number'].includes(s?.type) && !s.tests && !s.told && !s.changed && !s.pattern && !s.starts;
function askedFor(v, ask, depth = 0) {
  if (depth > 8) return null;
  const all = alts(settled(v));
  if (all.length !== 1 || all[0].v !== v) return all.map((a) => (ask.limited(a.v, a.facts) ? null : askedFor(a.v, ask, depth + 1))).find(Boolean) ?? null;
  return v.k === 'x' && v.src?.in === 'body' && !v.call && !v.conv && free(v.schema) && !ask.limited(v) ? v.src.path.at(-1) ?? null : null;
}
// Every column of the row and of what is nested in it as data, or none where
// the row is one thing or another.
function columnsOf(v, depth = 0) {
  const all = alts(settled(v));
  const q = all.length === 1 ? settled(all[0].v) : null;
  if (depth > 4 || q?.k !== 'obj') return q?.k === 'arr' ? q.items.map((i) => columnsOf(i, depth + 1)).flat() : [];
  const here = [...q.props];
  return [here, ...here.filter(([k]) => /^(?:data|create)$/i.test(k)).flatMap(([, w]) => columnsOf(w, depth + 1))];
}
// Whether the code itself shows that a row 'more' was said of is an admin's:
// 'written' in it, or the columns the caller fills with nothing seen to limit
// them. A row that names a team is left alone: an admin there may be one of it.
export function surely(op, ask) {
  if (isTeam(op.table) || /member/i.test(op.table ?? '')) return null;
  const told = op.sql ? ofSql(op, ask.placed(op)) : null;
  const rows = told ? [told] : op.rows.flatMap((row) => columnsOf(row));
  if (rows.some((row) => row.some(([k]) => teamOf(k)))) return null;
  const of = rows.flat().filter(([k]) => carries(k));
  if (of.some(([k, v]) => written(v, named(k), ask))) return 'written';
  const open = of.filter(([k]) => !ask.listed(k)).map(([column, v]) => ({ column, field: askedFor(v, ask) })).filter((q) => q.field);
  return open.length ? open : null;
}
