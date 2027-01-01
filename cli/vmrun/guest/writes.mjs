// The last thing done in the copy: requests that write, as a stranger and as the second of the two people made in it:
//   node writes.mjs <recipe.live.json> <result> <their sessions> <the word of the copy>
// An answer says nothing of what was done, so each request carries a word made up just before it, and only a new row
// that holds that word, a row of the pass's own that took it, or one that is gone, is told as seen. That is a fact of
// the database and no fault yet: a contact form is open on purpose, and two people may share a row. The result names
// routes, tables and fields, and never a value.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { asOneOfOurs, fieldsIn, originsIn, send, valuesFor } from './accounts.mjs';
import { allTables, claim, full, get, name, NotOurs, refusal, rowsOf, text } from './count.mjs';

const FORMAT = 'trimates-writes/1';
// launch.sh leaves it where the VM is kept after the run.
const KEPT = '/opt/vmrun/kept';
const BUDGET_MS = 3 * 60_000;
const PATIENCE_MS = 20_000;
const ATTEMPTS = 4;
const LOOKS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const madeUp = () => randomBytes(6).toString('hex');
const dashed = (s) => s.replace(/([a-z])([A-Z])/g, '$1-$2');

// What is never sent: no row shows what it did, it ends a sign-in, or it takes away more than a row of ours.
const NEVER = /(?<![a-z])(?:log-?(?:in|out|off)|sign-?(?:in|out|off|up)|sso|otp|2fa|mfa|reset|clear|clean|restore|restart|bulk|batch|many|empty|prune|flush|selected)|passw|passkey|webauthn|session|token|oauth|verif|recover|forgot|purge|wipe|truncate|destroy|delete|remove|shutdown|migrat|backup/i;
// Kept for the end, since they change who somebody is.
const PEOPLE = /\/(?:users?|accounts?|me|profiles?|members?|memberships?|invit\w*|roles?)(?:\/|$)/i;
export function inOrder(routes) {
  const out = { send: [], not: [] };
  for (const route of new Set(routes)) {
    const [method, path] = [route.slice(0, route.indexOf(' ')), route.slice(route.indexOf(' ') + 1)];
    const params = path.split('/').filter((p) => p.startsWith(':')).length;
    const why = !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? 'it is no request that writes'
      : !/^(?:\/:?[\w.~-]+)+\/?$/.test(path) ? 'its path is no plain one'
        : NEVER.test(dashed(path)) ? 'what it does to a sign-in, or to more than one row, is not tried'
          : params > 1 ? 'it wants more than one id'
            : params && !path.split('/').filter(Boolean).at(-1).startsWith(':') ? 'its id is not the last part of its path, so it is of something other than that row'
              : !params && method !== 'POST' ? 'it names no row, so what it would change is not known' : undefined;
    if (why) out.not.push({ route, why });
    else out.send.push({ route, method, path, kind: !params ? 'make' : method === 'DELETE' ? 'delete' : 'change' });
  }
  const rank = (r) => ['make', 'change', 'delete'].indexOf(r.kind) + (PEOPLE.test(r.path) ? 3 : 0);
  out.send.sort((a, b) => rank(a) - rank(b));
  return out;
}

const ID = /(?:^|_)ids?$|[a-z]Ids?$/;
const FIRST = ['name', 'title', 'text', 'content', 'description'];
// What a field is given, the next one where the app did not take the first.
function valuesOf(field, mark, secret) {
  if (/mail/i.test(field)) return [`${mark}@example.com`];
  if (/url|link|href|website/i.test(field)) return [`https://example.com/${mark}`];
  const known = /name|nome|nombre|company|organi[sz]ation|team/i.test(field) ? undefined : valuesFor(field, { email: `${mark}@example.com`, user: mark, password: `Aa1!${secret}` });
  return known ?? [mark, 1, true, '2030-01-01T00:00:00.000Z', [mark]];
}

// One request with a word of its own, and again with the fields its refusal asked for. said: is told each thing made up.
async function carry(ask, said, { method, path, session, fields }) {
  const tried = new Map((fields ?? FIRST).map((f) => [f, 0]));
  let out;
  for (let i = 0; i < ATTEMPTS; i++) {
    const [word, secret] = [madeUp(), madeUp()];
    said.push(word, secret);
    const mark = `trimates${word}`;
    const r = await ask({ method, path, session, body: Object.fromEntries([...tried].map(([f, n]) => [f, valuesOf(f, mark, secret)[n]])) });
    out = { mark, r, fields: [...tried.keys()] };
    if (r.status !== 400 && r.status !== 422) break;
    const { need, extra } = fieldsIn(r.json);
    if (need.some((f) => ID.test(f))) return { why: 'it wants the id of another thing, which Trimates does not make up' };
    let moved = false;
    for (const f of extra) moved = tried.delete(f) || moved;
    for (const f of need) {
      const n = tried.get(f);
      if (n !== undefined && valuesOf(f, mark, secret)[n + 1] === undefined) continue;
      tried.set(f, n === undefined ? 0 : n + 1);
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}

const bare = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const forms = (w) => new Set([w, w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ies$/, 'y')]);
const sameThing = (a, b) => { const other = forms(bare(b)); return [...forms(bare(a))].some((f) => f && other.has(f)); };
const collection = (path) => path.slice(0, path.indexOf('/:'));
const lastWord = (path) => path.split('/').filter(Boolean).at(-1) ?? '';

// The column by which a path names a row, and undefined where the value could be another row's or another thing's.
export function columnFor(t, key, param, path) {
  const c = t.columns.find((x) => bare(x.name) === bare(param));
  if (c) return t.unique.some((u) => u.cols.length === 1 && u.cols[0] === c.n) ? c.name : undefined;
  const thing = bare(param).replace(/id$/, '');
  return !thing || sameThing(thing, lastWord(collection(path))) ? key : undefined;
}

// The one table a path that makes things names, by its last word.
export function tableFor(tables, path) {
  const named = tables.filter((x) => sameThing(x.t.table, lastWord(path)));
  return named.length === 1 ? named[0] : undefined;
}

// What the pass asks of the database, all of it reading.
export function storeOf(db) {
  const keyed = allTables(db).filter(Boolean).flatMap((t) => {
    const k = t.unique.find((u) => u.key && u.cols.length === 1);
    const key = k && t.columns.find((c) => c.n === k.cols[0])?.name;
    return key ? [{ t, key, table: `${t.schema}.${t.table}` }] : [];
  });
  const ROW = 'trimates_row';
  const holding = (mark) => `${ROW}::text like ${text(`%${mark}%`)}`;
  const at = (row) => `from ${full(row.t)} ${ROW} where ${name(row.key)}::text = ${text(row.id)}`;
  return {
    keys(path) {
      const x = tableFor(keyed, path);
      return x && new Set(rowsOf(db, `select ${name(x.key)}::text as id from ${full(x.t)}`).map((r) => r.id));
    },
    find(mark, path) {
      const x = tableFor(keyed, path);
      return x ? rowsOf(db, `select ${name(x.key)}::text as id from ${full(x.t)} ${ROW} where ${holding(mark)} limit 5`).map(({ id }) => ({ ...x, id })) : [];
    },
    there: (row) => rowsOf(db, `select 1 as n ${at(row)}`).length > 0,
    // Each column with a hash of what stands in it: whether it changed is asked, and never what it holds.
    columns: (row) => new Map(rowsOf(db, `select c.key as k, md5(coalesce(c.value, '')) as h from (select to_jsonb(${ROW}) as j ${at(row)}) r, jsonb_each_text(r.j) c`).map(({ k, h }) => [k, h])),
    holds: (row, mark) => rowsOf(db, `select 1 as n ${at(row)} and ${holding(mark)}`).length > 0,
    named(row, param, path) {
      const col = columnFor(row.t, row.key, param, path);
      const v = col && rowsOf(db, `select ${name(col)}::text as v ${at(row)}`)[0]?.v;
      // An index may be unique for some rows only.
      return v && rowsOf(db, `select 1 as n from ${full(row.t)} where ${name(col)}::text = ${text(v)} limit 2`).length === 1 ? v : undefined;
    },
  };
}

// A row that is only marked as gone stays, and one of these says so.
const GONE = /delet|remov|archiv|revok|disabl|enabl|cancel|trash|hidden|^(?:status|state|(?:is_?)?(?:in)?active)$/i;
// A column, or the table a column points to, that can say whose a row is. Read widely: what may be one counts as one.
const PERSON = /user|owner|author|creator|member|account|person|people|profile|customer|client|tenant|org|team|group|workspace|company|mail|admin|operator|employee|author|(?:^|_)by$|By$/i;
export const namesPerson = (t) => t.columns.some((c) => PERSON.test(c.name)) || (t.links ?? []).some((l) => PERSON.test(l.parent));
class Silent extends Error {}
class Late extends Error {}
const STRANGER = 'a stranger';
const OTHER = 'another person';
const OWNER = 'the first person';
const NO_ROW = 'the pass could make no row of its own there';
const NO_TIME = 'the time for it ran out';

// pair: the sessions of the two people, as far as there are any. store: storeOf() of a claimed database.
export async function writes({ url, routes, pair, roles = {}, origins = [], store, budget = BUDGET_MS, patience = PATIENCE_MS, wait = 400, keep = () => {} }) {
  const until = Date.now() + budget;
  const order = inOrder(routes);
  const sent = [];
  const seen = [];
  const over = new Set();
  let stopped;
  let trying;
  const result = () => ({
    format: FORMAT,
    ...(trying ? { trying } : {}),
    ...(stopped ? { stopped } : {}),
    seen,
    sent: [...sent, ...order.not, ...order.send.filter((r) => !over.has(r.route) && r.route !== trying).map(({ route }) => ({ route, why: stopped ? 'the app had stopped answering' : NO_TIME }))],
  });
  const [first, second] = Array.isArray(pair) ? pair : [];
  const who = [[STRANGER, undefined], ...(first && second ? [[OTHER, second]] : [])];
  // What the app was given and may hand back as the name of a field.
  const given = [first, second].flatMap((s) => Object.values(s ?? {})).flatMap((v) => String(v).split(/[^A-Za-z0-9]+/)).filter((v) => v.length >= 8).map(bare);
  const tells = (s) => !given.some((v) => bare(s).includes(v));
  const roleOf = (as) => { const role = as === OTHER ? roles.b : as === OWNER ? roles.a : undefined; return role ? { role } : {}; };
  const makers = new Map();
  const unmade = new Map();
  let firstOut = false;
  let origin;

  const left = () => {
    const ms = until - Date.now();
    if (ms <= 0) throw new Late();
    return Math.min(ms, patience);
  };
  const once = async (o) => {
    let late;
    const ms = left();
    // An answer that is a stream may never end.
    const r = await Promise.race([send(url, { ...o, origin }), new Promise((ok) => { late = setTimeout(() => ok({ status: 0, text: '', to: '', cookies: [] }), ms); })]);
    clearTimeout(late);
    if (refusal(await get(url, '/', {}, patience))?.silent) throw new Silent();
    return r;
  };
  const ask = async (o) => {
    let r = await once(o);
    for (const next of origins) {
      if (!asOneOfOurs(r)) break;
      origin = next;
      r = await once(o);
    }
    return r;
  };
  // An app may answer before it has written.
  const within = async (look) => {
    for (let i = 0; i < LOOKS; i++) {
      left();
      await sleep(wait);
      const got = look();
      if (got) return got;
    }
    return undefined;
  };
  // Why an answer leaves nothing to look for. One that turns the request away may still have been written down somewhere.
  const turned = (r, as) => {
    if (asOneOfOurs(r)) return { why: 'it takes this only from its own page, and the addresses in its settings did not do' };
    if (r.status === 401 && as !== STRANGER) return signedOut(r);
    if (r.status === 401 || r.status === 403) return { refused: true, why: `it answered ${r.status}` };
    return r.status >= 400 && r.status < 500 ? { why: `it answered ${r.status}` } : undefined;
  };
  const signedOut = (r) => ({ ended: true, why: `it asked somebody signed in for a sign-in (${r.status}), so theirs may be over` });
  // The same for one after which nothing was found.
  const nothing = (r, as, what) => {
    if (refusal(r)?.signIn) return as === STRANGER ? { refused: true, why: 'it sent them to sign in' } : signedOut(r);
    return { why: `${!r.status ? 'it did not answer' : r.status >= 500 ? `it answered ${r.status}, which says nothing of who may` : `it answered ${r.status}`}, and ${what}` };
  };
  const makes = async (route, as, session, fields) => {
    const before = store.keys(route.path);
    if (!before) return { why: 'no one table is named as its path is, so what it does could not be seen' };
    const got = await carry(ask, given, { method: 'POST', path: route.path, session, fields });
    const no = got.why ? got : turned(got.r, as);
    if (no) return no;
    const row = await within(() => store.find(got.mark, route.path).find((x) => !before.has(x.id)));
    return row ? { row, fields: got.fields } : nothing(got.r, as, 'no new row of the table its path names holds what it was sent');
  };
  // A row of the first person's, made for this one request, and the path that names it.
  const ofFirst = async (route) => {
    const m = makers.get(collection(route.path));
    const none = unmade.get(collection(route.path));
    if (!m) return { why: none ? `${NO_ROW}, since ${none}` : NO_ROW };
    if (!firstOut) {
      const got = await makes(m.route, OWNER, first, m.fields);
      const id = got.row && store.named(got.row, /:([\w-]+)/.exec(route.path)[1], route.path);
      if (id) return { row: got.row, path: route.path.replace(/:[^/]+/, () => encodeURIComponent(id)) };
      firstOut = Boolean(got.ended);
    }
    return { why: firstOut ? 'the sign-in of the person whose row it would be is over' : NO_ROW };
  };
  const saw = (route, as, did, row, fields = [], marked) => {
    const known = new Set([...FIRST, ...row.t.columns.map((c) => c.name)].map(bare));
    seen.push({ route: route.route, as, ...roleOf(as), did, ...(as === OTHER && !namesPerson(row.t) ? { nobodys: true } : {}), ...(marked ? { marked } : {}), ...(tells(row.table) ? { table: row.table } : {}), request: { method: route.method, route: route.route, as, fields: fields.filter((f) => known.has(bare(f)) && tells(f)) } });
    keep(result());
    return {};
  };
  const tell = (route, as, { refused, why }) => sent.push({ route: route.route, as, ...roleOf(as), ...(refused ? { refused } : {}), ...(why ? { why } : {}) });
  const asEach = (one) => async (route) => {
    for (const [as, session] of who) tell(route, as, await one(route, as, session));
  };

  const steps = {
    async make(route) {
      const got = await makes(route, STRANGER);
      tell(route, STRANGER, got.row ? saw(route, STRANGER, 'made', got.row, got.fields) : got);
      if (!first || firstOut) return;
      const own = await makes(route, OWNER, first);
      if (own.row) makers.set(route.path, { route, fields: own.fields });
      else {
        unmade.set(route.path, `${route.route} gave the first person none: ${own.why}`);
        tell(route, OWNER, own);
      }
    },
    change: asEach(async (route, as, session) => {
      const { row, path, why } = await ofFirst(route);
      if (!row) return { why };
      const got = await carry(ask, given, { method: route.method, path, session });
      const no = got.why ? got : turned(got.r, as);
      if (no) return no;
      const holds = await within(() => store.holds(row, got.mark));
      return holds ? saw(route, as, 'changed', row, got.fields) : nothing(got.r, as, 'the row does not hold what it was sent');
    }),
    delete: asEach(async (route, as, session) => {
      // One made before the row and one after, which are not asked for: if either goes too, the app takes rows itself.
      const rows = [];
      for (let i = 0; i < 3; i++) {
        const got = await ofFirst(route);
        if (!got.row) return { why: got.why };
        rows.push(got);
      }
      const [older, { row, path }, newer] = rows;
      if (!rows.every((x) => store.there(x.row))) return { why: 'the app takes such rows away by itself' };
      const was = rows.map((x) => store.columns(x.row));
      const r = await ask({ method: 'DELETE', path, session });
      const no = turned(r, as);
      if (no) return no;
      if (!(await within(() => !store.there(row)))) {
        const now = rows.map((x) => store.columns(x.row));
        const other = (k) => [...was[k]].filter(([c, h]) => now[k].get(c) !== h).map(([c]) => c);
        const [a, mine, b] = [0, 1, 2].map(other);
        const marked = mine.find((c) => GONE.test(c) && tells(c) && !a.includes(c) && !b.includes(c));
        return marked && !refusal(r)?.signIn ? saw(route, as, 'marked', row, [], marked) : nothing(r, as, 'the row is still there');
      }
      if (!store.there(older.row) || !store.there(newer.row)) return { why: 'another row went with it, so it is not known what this request did' };
      return saw(route, as, 'deleted', row);
    }),
  };
  for (const route of order.send) {
    trying = route.route;
    keep(result());
    let late = false;
    try {
      await steps[route.kind](route);
    } catch (error) {
      late = error instanceof Late;
      if (error instanceof Silent) stopped = { after: route.route };
      sent.push({ route: route.route, why: late ? NO_TIME : stopped ? 'the app stopped answering here' : 'the database could not be asked what it did' });
    }
    over.add(route.route);
    if (stopped || late) break;
  }
  trying = undefined;
  return result();
}

// Nothing is sent before every line of this has let it. notACopy: Kerckhoffs' own (lib/copy.js).
export async function writePass({ recipe, word, kept, notACopy, pair, roles, database, psql, keep }) {
  const none = (why) => ({ format: FORMAT, why: `nothing that writes was sent: ${why}`, sent: [], seen: [] });
  if (recipe.hold) return none('the app is held for somebody to look at');
  if (kept) return none('the VM is kept after the run');
  const no = notACopy(word);
  if (no) return none(no);
  let store;
  try {
    store = storeOf(claim({ url: database, env: recipe.env, mark: recipe.mark, ...(psql ? { psql } : {}) }));
  } catch (error) {
    return none(error instanceof NotOurs ? error.message : 'the database could not be read');
  }
  return writes({ url: recipe.url, routes: recipe.writes.routes, pair, roles, origins: originsIn(recipe.url, recipe.env), store, keep });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , live, out, sessions, word] = process.argv;
  const put = (v) => writeFileSync(out, JSON.stringify(v));
  const { PG_URL } = await import('./start.mjs');
  const { notACopy } = await import('/opt/vmrun/tool/lib/copy.js');
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return undefined;
    }
  };
  const [pair, roles] = [read(sessions), read(join(dirname(sessions), 'roles.json'))];
  put(await writePass({ recipe: JSON.parse(readFileSync(live, 'utf8')), word, kept: existsSync(KEPT), notACopy, pair, roles, database: PG_URL, keep: put }));
  // An answer that never ended would keep this open.
  process.exit(0);
}
