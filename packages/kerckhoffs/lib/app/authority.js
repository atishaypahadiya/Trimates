// Whether a new account is an ordinary one. What an admin looks like has no
// end (role, isAdmin: 1, scopes: ['*']), so it is asked the other way round:
// each column that could carry authority must hold a value known to carry none.

import { schemaOf } from './schema.js';
import { alts, con, isStr, settled, x } from './values.js';

const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
const CARRIES = /^(?:roles?|admins?|administrators?|superusers?|superadmins?|super|staff|root|moderators?|permissions?|perms?|privileges?|scopes?|capabilit(?:y|ies)|grants?|authorit(?:y|ies)|sudo)$/;
// ownerId names a person, accessToken a secret and jlptLevel a skill.
const ALONE = /^(?:(?:is|has|user|account|member)_)?(?:owner|access|level|auth_level|access_level|security_level|clearance|rank)$|^(?:user|account|member)_(?:type|kind|group)$/;
const ASIDE = /^(?:at|on|by|email|mail|phone|token|url|note|notes|message|comment|count|description|code|hash|password)$/;
export const carries = (column) => { const w = words(column); return w.length > 0 && !ASIDE.test(w.at(-1)) && (w.some((p) => CARRIES.test(p)) || ALONE.test(w.join('_'))); };
// Yes or no, where 1 is yes.
const FLAG = /^(?:is|has|can)_|(?:^|_)(?:admin|administrator|superuser|superadmin|super|staff|root|owner|moderator|sudo)$/;

const MORE = /admin|staff|super|owner|\broot\b|moderator|manager|maintainer|operator|god\b|\*|\b(?:write|manage|delete|create|update|edit|full|all|any|sudo)\b/i;
const PLAIN = /^(?:role[_:-])?(?:users?|members?|customers?|viewers?|guests?|students?|clients?|basic|free|readers?|subscribers?|players?|patients?|buyers?|authenticated|anonymous|default|normal|regular|standard|ordinary|individual|personal|pending|none|public|read(?:[_-]?only)?|profile|email|openid|)$/i;
// read:plants, plants.read
const READS = /^(?:[\w-]+[:.])*(?:read|view|list)(?:[:.][\w-]+)*$/i;

const worst = (list) => (list.includes('more') ? 'more' : list.includes('unknown') ? 'unknown' : 'plain');
const ofText = (s, flag) => (flag && /^(?:true|yes|y|1|on)$/i.test(s) ? 'more' : flag && /^(?:false|no|n|0|off)$/i.test(s) || PLAIN.test(s) ? 'plain' : MORE.test(s.replace(/_/g, ' ')) ? 'more' : READS.test(s) ? 'plain' : 'unknown');
// 'plain', 'more' or 'unknown', whatever way the value was made.
function weighed(v, flag, ask, depth = 0) {
  const all = alts(settled(v));
  if (all.length !== 1 || all[0].v !== v) return depth > 8 ? 'unknown' : worst(all.map((a) => weighed(a.v, flag, ask, depth + 1)));
  const on = (q) => weighed(q, flag, ask, depth + 1);
  if (depth > 8) return 'unknown';
  if (isStr(v)) return ofText(v.v, flag);
  if (v.k === 'c') return v.v === undefined || v.v === null || v.v === false || v.v === 0 ? 'plain' : v.v === true || flag ? 'more' : 'unknown';
  if (v.k === 'arr') return worst([...v.items.map(on), ...(v.open ? ['unknown'] : [])]);
  if (v.k === 'obj') return worst([...[...v.props.values()].map(on), ...(v.spread.length ? ['unknown'] : [])]);
  if (v.json) return on(v.json);
  // Role.USER, of an enum whose code is not here.
  if (v.k === 'x' && !v.call && !v.src && !ask.input(v) && /^[A-Z][A-Z_\d]*$/.test(v.name ?? '')) return ofText(v.name, false);
  if (v.schema?.type === 'choice') return allowed(v.schema, flag);
  if (ask.input(v)) return 'more';
  // The id of the role that was looked up by its name.
  const named = ask.lookedUp(v);
  return named?.length ? worst(named.map((s) => ofText(s, false))) : 'unknown';
}

// INSERT INTO users (email, role) VALUES (?, 'admin'), as columns and values.
function ofSql(op, marks) {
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
function ofRow(v, ask, set = new Set(), depth = 0) {
  if (depth > 6) return ['unknown'];
  return alts(settled(v)).flatMap((a) => {
    const q = settled(a.v);
    if (q.k === 'c') return [];
    if (q.k === 'arr') return [...q.items.flatMap((i) => ofRow(i, ask, set, depth + 1)), ...(q.open && !q.items.length ? ['unknown'] : [])];
    if (q.k === 'obj') {
      const own = new Set([...set, ...q.props.keys()]);
      return [...[...q.props].flatMap(([k, w]) => (carries(k) ? [weighed(w, named(k), ask)] : alts(settled(w)).some((o) => ['obj', 'arr'].includes(settled(o.v).k)) || NESTS.test(k) && ask.input(w) ? ofRow(w, ask, new Set(), depth + 1) : [])), ...q.spread.flatMap((s) => { const all = ofRow(s, ask, own, depth + 1); return settled(s).k === 'any' && ofRow(s, ask, set, depth + 1).some((said) => said !== 'plain') ? [...all, 'unknown'] : all; })];
    }
    const s = q.schema;
    if (s?.type === 'object' && !s.open && s.extra !== 'loose') return [...s.fields].filter(([k]) => carries(k) && !set.has(k)).map(([k, w]) => allowed(schemaOf(w), named(k)));
    return ['unknown'];
  });
}

// What a row an insert writes says of the account's rights: 'plain', 'more' or
// 'unknown'. ask: { input, lookedUp, placed }, of lib/app/judge.js.
export function rights(op, ask) {
  const told = op.sql ? ofSql(op, ask.placed(op)) : null;
  if (told) return worst(told.filter(([k]) => carries(k)).map(([k, v]) => weighed(v, named(k), ask)));
  // insert(users) is among them, and is no row.
  const rows = op.rows.map(settled).filter((q) => q.k === 'obj' || q.k === 'arr' || q.k === 'any' || q.schema || q.src || ask.input(q));
  return rows.length ? worst(rows.flatMap((row) => ofRow(row, ask))) : 'unknown';
}
