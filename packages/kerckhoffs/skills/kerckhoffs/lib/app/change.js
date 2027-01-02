// What it takes to show that one person can change another's record
// (checks/live-change.js): which route makes a record of ours, which reads it
// back, and what each is sent. Read from the code, and only names and kinds,
// never a value of it.

import { find, operations, placed } from './judge.js';
import { schemaOf } from './schema.js';
import { holdsToItsRow, onlyAdds } from './send.js';
import { alts, settled } from './values.js';

const LAST_ID = /\/:(\w+)(?:\{(?:\{[\d,]+\}|[^}])+\})?$/;
const LOOKS = new Set(['GET', 'HEAD', 'OPTIONS']);
// As long as the words that are sent (WORD of checks/live-change.js), with an address around it.
const ROOM = 60;

const MAIL = /mail/i;
const ADDRESS = /(?:^|_)(?:url|uri|link|href|website|homepage)$|[a-z](?:Url|Uri|Link|Href)$/i;
const OTHERS_ID = /^id$|_ids?$|[a-z]Ids?$|^uuid$/;
const NUMBER = /(?:^|_)(?:count|amount|price|qty|quantity|position|order|age|year|size|limit|number|weight|height|width|duration|total|rank|priority)$|[a-z](?:Count|Amount|Price|Quantity|Position|Order|Size|Limit|Number|Duration|Total)$/i;
const YES_NO = /^(?:is|has|can|allow|show|hide)(?:_|[A-Z])|^(?:enabled|disabled|active|public|private|done|completed|archived|pinned|published)$/;
const WHEN = /(?:^|_)(?:date|time|at|on)$|[a-z](?:Date|Time|At)$/;

// What a field takes, or { no } where nothing made up would do.
function kindOf(name, s) {
  const type = s?.type ?? null;
  if (type === 'string' || type === 'email') {
    if (s.pattern || s.format && !['email', 'url', 'datetime', 'date'].includes(s.format)) return { no: `${name} takes only text of a certain form` };
    if (typeof s.max === 'number' && s.max < ROOM) return s.max < 24 || s.format ? { no: `${name} takes only a short text` } : { kind: 'text' };
    return { kind: { email: 'mail', url: 'address', datetime: 'moment', date: 'day' }[s.format] ?? (OTHERS_ID.test(name) ? 'id' : MAIL.test(name) ? 'mail' : ADDRESS.test(name) ? 'address' : 'text') };
  }
  if (type === 'number') return (s.min ?? 1) <= 1 && (s.max ?? 1) >= 1 ? { kind: 'number' } : { no: `${name} takes only certain numbers` };
  if (type === 'boolean') return { kind: 'yes' };
  if (type === 'array') return s.min ? { no: `${name} takes a list that may not be empty` } : { kind: 'list' };
  if (type && type !== 'column') return { no: `${name} takes ${type === 'choice' ? 'one of a few values' : 'something that is not made up here'}` };
  return { kind: OTHERS_ID.test(name) ? 'id' : MAIL.test(name) ? 'mail' : ADDRESS.test(name) ? 'address' : WHEN.test(name) ? 'moment' : YES_NO.test(name) ? 'yes' : NUMBER.test(name) ? 'number' : 'text' };
}

const fromBody = (v) => v?.k === 'x' && v.src?.in === 'body' && !v.computed;
const fieldName = (v) => (fromBody(v) && typeof v.src.path[0] === 'string' && /^[A-Za-z_][\w-]{0,63}$/.test(v.src.path[0]) ? v.src.path[0] : null);
const PASSES_ON = /^(?:trim|String|toString|normalize)$/;
// The field a column is given as it was sent, or null.
function given(v) {
  const names = alts(settled(v)).map(({ v: a }) => { let q = settled(a); while (q?.k === 'x' && !q.src && PASSES_ON.test(q.name ?? '')) q = settled(q.deps?.[0] ?? q.args?.[0] ?? q.recv ?? { k: 'c' }); return fromBody(q) && q.src.path.length === 1 ? fieldName(q) : q.k === 'c' ? undefined : null; });
  const known = new Set(names.filter((n) => n !== undefined));
  return known.size === 1 ? [...known][0] : null;
}

// Every field of the body the code reads, with its schema, and whether it comes as a form.
function bodyOf({ trace, framework }) {
  const fields = new Map();
  let form = false;
  let json = false;
  let whole = null;
  const take = (w) => {
    if (!fromBody(w)) return false;
    // Hono's parseBody() reads a form, and nothing else.
    if (w.src.form || /^hono$/i.test(framework ?? '') && !w.src.parsed && !w.src.json && !w.src.text) form = true;
    if (w.src.parsed || w.src.json) json = true;
    if (!w.src.path.length) { if (w.schema?.type === 'object') whole ??= w.schema; return false; }
    // A validated body is often seen only through the fields that are read of it.
    if (w.src.path.length === 1 && fromBody(w.recv) && !w.recv.src.path.length && w.recv.schema?.type === 'object') whole ??= w.recv.schema;
    const name = fieldName(w);
    if (name && (!fields.has(name) || w.src.path.length === 1 && w.schema?.type)) fields.set(name, w.src.path.length === 1 ? w.schema ?? null : { type: 'object' });
    return false;
  };
  for (const e of trace.events) {
    for (const v of [e.v, ...(e.v?.args ?? []), e.v?.body]) if (v) find(v, take);
    for (const f of e.facts ?? []) for (const v of f.eq ?? [f.v]) if (v) find(v, take);
  }
  for (const [name, v] of whole?.fields ?? []) fields.set(name, schemaOf(v));
  return { fields, whole, form: form && !json };
}

// { send: [{ name, kind }], marks: [name], form }, or { why }.
function requestFor(r, but) {
  const { trace } = r;
  const { fields, whole, form } = bodyOf(r);
  const op = operations(trace).filter(({ e, op: o }) => o?.write && !but.has(`${e.file}:${e.line}`)).map((o) => o.op);
  const rows = op.flatMap((o) => o.rows.map(settled));
  const put = op.some((o) => o.sql) ? op.flatMap((o) => (placed(o) ?? []).filter((m) => { const where = o.sql.search(/\bwhere\b/i); return where < 0 || m.at < where; }).map((m) => given(m.v)))
    : rows.flatMap((row) => (row.k === 'obj' ? [...row.props.values()].map(given) : fromBody(row) && !row.src.path.length ? [...fields.keys()] : []));
  const written = new Set(put.filter(Boolean));
  const send = [];
  for (const [name, s] of fields) {
    const optional = !!s?.optional || !!whole?.required && !whole.required.has?.(name);
    if (optional && !written.has(name)) continue;
    const { kind, no } = kindOf(name, s);
    if (kind === 'id' || no) {
      if (s?.type && !optional) return { why: no ?? `it wants the id of another thing (${name})` };
      continue;
    }
    send.push({ name, kind });
  }
  const marks = send.filter((f) => written.has(f.name) && ['text', 'mail', 'address'].includes(f.kind)).map((f) => f.name);
  if (!marks.length) return { why: 'it writes down no text it is sent, so nothing would show whose request changed the record' };
  return { send, marks, form };
}

const tableOf = (trace, but) => { const names = new Set(operations(trace).filter(({ e, op }) => op?.write && !but.has(`${e.file}:${e.line}`)).map(({ op }) => op.table ?? null)); return names.size === 1 ? [...names][0] : null; };

// What half of an app's reading requests do as well is the app's doing on any request, as a visit counted, and not this route's.
function everyday(routes) {
  const reads = routes.filter((r) => r.method === 'GET');
  const times = new Map();
  for (const r of reads) for (const at of new Set(operations(r.trace).map(({ e }) => `${e.file}:${e.line}`))) times.set(at, (times.get(at) ?? 0) + 1);
  return new Set([...times].filter(([, n]) => n > 1 && n * 2 >= reads.length).map(([at]) => at));
}

// For the routes that were followed: (route, method) => null for one that is no change of one record, { why } where it is
// not tried, or { param, change, make, list, read }: the requests, and the paths to make and to read a record.
export function changes(routes) {
  const byCore = new Map();
  const but = (r) => { if (!byCore.has(r.core)) byCore.set(r.core, everyday(routes.filter((q) => q.core === r.core))); return byCore.get(r.core); };
  const at = (method, path) => routes.find((r) => r.method === method && r.path === path);
  return (r, method) => {
    const param = LAST_ID.exec(r.path ?? '')?.[1];
    if (!param || LOOKS.has(method) || !['PUT', 'PATCH'].includes(method)) return null;
    const own = holdsToItsRow(r.trace, but(r));
    if (own) return { why: own };
    const change = requestFor(r, but(r));
    if (change.why) return change;
    const home = r.path.replace(LAST_ID, '');
    if (home.includes(':')) return { why: 'the record stands under another one, which would have to be made first' };
    const maker = at('POST', home);
    if (!maker) return { why: `no route was found that makes such a record (POST ${home})` };
    const adds = onlyAdds(maker.trace, but(maker));
    if (adds) return { why: `no record is made to change, since of POST ${home}: ${adds}` };
    const table = tableOf(r.trace, but(r));
    if (!table || table !== tableOf(maker.trace, but(maker))) return { why: `nothing shows that POST ${home} makes the kind of record that this changes` };
    const make = requestFor(maker, but(maker));
    if (make.why) return { why: `no record is made to change, since of POST ${home}: ${make.why}` };
    return { param, change, make: { ...make, path: home }, list: at('GET', home) ? home : null, read: routes.find((q) => q.method === 'GET' && q.path?.replace(LAST_ID, '') === home && q.path !== home)?.path ?? null };
  };
}
