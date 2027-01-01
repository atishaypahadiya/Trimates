// The last thing done in the copy: requests that write, as a stranger and as the second of the two people made in it:
//   node writes.mjs <recipe.live.json> <result> <their sessions> <the word of the copy>
// An answer says nothing of what was done, so each request carries a word made up just before it, and only a row that
// holds that word afterwards, or a row of the pass's own that is gone, is taken for a proof. The result names routes,
// tables and fields, and never a value.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fieldsIn, send, valuesFor } from './accounts.mjs';
import { allTables, claim, full, get, name, NotOurs, refusal, rowsOf, text } from './count.mjs';

const FORMAT = 'trimates-writes/1';
// launch.sh leaves it where the VM is kept after the run.
const KEPT = '/opt/vmrun/kept';
const BUDGET_MS = 3 * 60_000;
const PATIENCE_MS = 20_000;
const ATTEMPTS = 4;
const LOOKS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dashed = (s) => s.replace(/([a-z])([A-Z])/g, '$1-$2');

// What is never sent: no row shows what it did, it ends a sign-in, or it takes away more than a row of ours.
const NEVER = /(?<![a-z])(?:log-?(?:in|out|off)|sign-?(?:in|out|off|up)|sso|otp|2fa|mfa|reset|clear|restore|restart)|passw|passkey|webauthn|session|token|oauth|verif|recover|forgot|purge|wipe|truncate|destroy|(?:delete|remove)[-_]?(?:all|account|me(?![a-z]))|shutdown|migrat|backup/i;
// Kept for the end, since they change who somebody is.
const PEOPLE = /\/(?:users?|accounts?|me|profiles?|members?|memberships?|invit\w*|roles?)(?:\/|$)/i;
// Tables that are written for a refused request too.
const TRAIL = /(?<![a-z])(?:audit|logs?(?![a-z])|histor|activit|events?(?![a-z])|attempt|analytic|metric|telemetry|visit|hits?(?![a-z])|views?(?![a-z])|rate|limit|throttle|queue|jobs?(?![a-z])|outbox|request|session|idempot|cache|errors?(?![a-z])|trace)/i;

export function inOrder(routes) {
  const out = { send: [], not: [] };
  for (const route of new Set(routes)) {
    const [method, path] = [route.slice(0, route.indexOf(' ')), route.slice(route.indexOf(' ') + 1)];
    const params = path.split('/').filter((p) => p.startsWith(':')).length;
    const why = !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? 'it is no request that writes'
      : !/^(?:\/:?[\w.~-]+)+\/?$/.test(path) ? 'its path is no plain one'
        : NEVER.test(dashed(path)) ? 'what it does to a sign-in, or to more than one row, is not tried'
          : params > 1 ? 'it wants more than one id'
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
function valuesOf(field, mark) {
  if (/mail/i.test(field)) return [`${mark}@example.com`];
  if (/url|link|href|website/i.test(field)) return [`https://example.com/${mark}`];
  const known = /name|nome|nombre|company|organi[sz]ation|team/i.test(field) ? undefined : valuesFor(field, { email: `${mark}@example.com`, user: mark, password: `Aa1!${randomBytes(6).toString('hex')}` });
  return known ?? [mark, 1, true, '2030-01-01T00:00:00.000Z', [mark]];
}

// One request with a word of its own, and again with the fields its refusal asked for.
async function carry(ask, { method, path, session, fields }) {
  const tried = new Map((fields ?? FIRST).map((f) => [f, 0]));
  let out;
  for (let i = 0; i < ATTEMPTS; i++) {
    const mark = `trimates${randomBytes(6).toString('hex')}`;
    const r = await ask({ method, path, session, body: Object.fromEntries([...tried].map(([f, n]) => [f, valuesOf(f, mark)[n]])) });
    out = { mark, r, fields: [...tried.keys()] };
    if (r.status !== 400 && r.status !== 422) break;
    const { need, extra } = fieldsIn(r.json);
    const id = need.find((f) => ID.test(f));
    if (id) return { why: `it wants ${id}, which Trimates does not make up` };
    let moved = false;
    for (const f of extra) moved = tried.delete(f) || moved;
    for (const f of need) {
      const n = tried.get(f);
      if (n !== undefined && valuesOf(f, mark)[n + 1] === undefined) continue;
      tried.set(f, n === undefined ? 0 : n + 1);
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}

const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const forms = (w) => new Set([w, w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ies$/, 'y')]);
const sameThing = (a, b) => { const other = forms(plain(b)); return [...forms(plain(a))].some((f) => f && other.has(f)); };
const collection = (path) => path.slice(0, path.indexOf('/:'));
const lastWord = (path) => path.split('/').filter(Boolean).at(-1) ?? '';

// The column by which a path names a row, and undefined where the value could be another row's or another thing's.
export function columnFor(t, key, param, path) {
  const c = t.columns.find((x) => plain(x.name) === plain(param));
  if (c) return t.unique.some((u) => u.cols.length === 1 && u.cols[0] === c.n) ? c.name : undefined;
  const thing = plain(param).replace(/id$/, '');
  return !thing || sameThing(thing, lastWord(collection(path))) ? key : undefined;
}

// What the pass asks of the database, all of it reading.
export function storeOf(db) {
  const keyed = allTables(db).filter((t) => t && !TRAIL.test(dashed(t.table))).flatMap((t) => {
    const k = t.unique.find((u) => u.key && u.cols.length === 1);
    const key = k && t.columns.find((c) => c.n === k.cols[0])?.name;
    return key ? [{ t, key, table: `${t.schema}.${t.table}` }] : [];
  });
  const ROW = 'trimates_row';
  const holding = (mark) => `${ROW}::text like ${text(`%${mark}%`)}`;
  const at = (row) => `from ${full(row.t)} ${ROW} where ${name(row.key)}::text = ${text(row.id)}`;
  return {
    find: (mark) => (keyed.length ? rowsOf(db, keyed.map(({ t, key }, i) => `(select ${i} as i, ${name(key)}::text as id from ${full(t)} ${ROW} where ${holding(mark)} limit 5)`).join(' union all ')).map(({ i, id }) => ({ ...keyed[i], id })) : []),
    there: (row) => rowsOf(db, `select 1 as n ${at(row)}`).length > 0,
    holds: (row, mark) => rowsOf(db, `select 1 as n ${at(row)} and ${holding(mark)}`).length > 0,
    named(row, param, path) {
      const col = columnFor(row.t, row.key, param, path);
      const v = col && rowsOf(db, `select ${name(col)}::text as v ${at(row)}`)[0]?.v;
      // An index may be unique for some rows only.
      return v && rowsOf(db, `select 1 as n from ${full(row.t)} where ${name(col)}::text = ${text(v)} limit 2`).length === 1 ? v : undefined;
    },
  };
}

class Silent extends Error {}
const STRANGER = 'a stranger';
const OTHER = 'another person';
const OWNER = 'the first person';
const NO_ROW = 'the pass could make no row of its own there';

// pair: the sessions of the two people, as far as there are any. store: storeOf() of a claimed database.
export async function writes({ url, routes, pair, store, budget = BUDGET_MS, patience = PATIENCE_MS, wait = 400, keep = () => {} }) {
  const until = Date.now() + budget;
  const order = inOrder(routes);
  const sent = [];
  const proofs = [];
  const over = new Set();
  let stopped;
  const result = (trying) => ({
    format: FORMAT,
    ...(trying ? { trying } : {}),
    ...(stopped ? { stopped } : {}),
    proofs,
    sent: [...sent, ...order.not, ...order.send.filter((r) => !over.has(r.route) && r.route !== trying).map(({ route }) => ({ route, why: stopped ? 'the app had stopped answering' : 'the time for it ran out' }))],
  });
  const [first, second] = Array.isArray(pair) ? pair : [];
  const who = [[STRANGER, undefined], ...(first && second ? [[OTHER, second]] : [])];
  const makers = new Map();
  let firstOut = false;

  const ask = async (o) => {
    let late;
    // An answer that is a stream may never end.
    const r = await Promise.race([send(url, o), new Promise((ok) => { late = setTimeout(() => ok({ status: 0, text: '', to: '', cookies: [] }), patience); })]);
    clearTimeout(late);
    if (refusal(await get(url, '/', {}, patience))?.silent) throw new Silent();
    return r;
  };
  // An app may answer before it has written.
  const seen = async (look) => {
    for (let i = 0; i < LOOKS; i++) {
      await sleep(wait);
      const got = look();
      if (got) return got;
    }
    return undefined;
  };
  const answered = (r) => (!r.status ? 'it did not answer' : r.status >= 500 ? `it answered ${r.status}, which says nothing of who may` : `it answered ${r.status}`);
  // Why an answer leaves nothing to look for. One that turns the request away may still have been written down somewhere.
  const turned = (r, as) => {
    if (as !== STRANGER && r.status === 401) return { why: 'it answered 401 to somebody signed in, so their sign-in may be over' };
    if (r.status === 403 || refusal(r, as !== STRANGER)?.signIn) return { refused: true, why: answered(r) };
    return r.status >= 400 && r.status < 500 ? { why: answered(r) } : undefined;
  };
  const makes = async (route, as, session, fields) => {
    const got = await carry(ask, { method: 'POST', path: route.path, session, fields });
    if (got.why) return got;
    const no = turned(got.r, as);
    if (no) return { ...no, status: got.r.status };
    const rows = await seen(() => { const f = store.find(got.mark); return f.length ? f : undefined; });
    if (!rows) return { why: `${answered(got.r)}, and no row was found that holds what it was sent` };
    // In a table of another name the same id may be another thing's in the path.
    return { row: rows[0], own: rows.find((x) => sameThing(x.t.table, lastWord(route.path))), fields: got.fields };
  };
  // A row of the first person's, made for this one request, and the path that names it.
  const ofFirst = async (route) => {
    const m = makers.get(collection(route.path));
    if (!m) return { why: NO_ROW };
    if (!firstOut) {
      const got = await makes(m.route, OWNER, first, m.fields);
      const id = got.own && store.named(got.own, /:([\w-]+)/.exec(route.path)[1], route.path);
      if (id) return { row: got.own, path: route.path.replace(/:[^/]+/, () => encodeURIComponent(id)) };
      firstOut = got.status === 401;
    }
    return { why: firstOut ? 'the sign-in of the person whose row it would be is over' : NO_ROW };
  };
  const proved = (route, as, did, row, fields = []) => proofs.push({ route: route.route, as, did, table: row.table, request: { method: route.method, route: route.route, as, fields } });
  const asEach = (one) => async (route) => {
    for (const [as, session] of who) sent.push({ route: route.route, as, ...(await one(route, as, session)) });
  };

  const steps = {
    async make(route) {
      const got = await makes(route, STRANGER);
      if (got.row) proved(route, STRANGER, 'made', got.own ?? got.row, got.fields);
      sent.push({ route: route.route, as: STRANGER, ...(got.refused ? { refused: true } : {}), ...(got.why ? { why: got.why } : {}) });
      const own = first && !firstOut && (await makes(route, OWNER, first));
      if (own?.own) makers.set(route.path, { route, fields: own.fields });
    },
    change: asEach(async (route, as, session) => {
      const { row, path, why } = await ofFirst(route);
      if (!row) return { why };
      const got = await carry(ask, { method: route.method, path, session });
      const no = got.why ? got : turned(got.r, as);
      if (no) return no;
      if (!(await seen(() => store.holds(row, got.mark)))) return { why: `${answered(got.r)}, and the row does not hold what it was sent` };
      proved(route, as, 'changed', row, got.fields);
      return {};
    }),
    delete: asEach(async (route, as, session) => {
      // This row is not asked for: if it goes as well, something else may have emptied the table.
      const other = await ofFirst(route);
      const { row, path, why } = other.row ? await ofFirst(route) : other;
      if (!row) return { why };
      if (!store.there(row) || !store.there(other.row)) return { why: NO_ROW };
      const r = await ask({ method: 'DELETE', path, session });
      const no = turned(r, as);
      if (no) return no;
      if (!(await seen(() => !store.there(row)))) return { why: `${answered(r)}, and the row is still there` };
      if (!store.there(other.row)) return { why: 'another row went with it, so it is not known what this request did' };
      proved(route, as, 'deleted', row);
      return {};
    }),
  };
  for (const route of order.send) {
    if (Date.now() >= until) break;
    keep(result(route.route));
    try {
      await steps[route.kind](route);
    } catch (error) {
      if (error instanceof Silent) stopped = { after: route.route };
      sent.push({ route: route.route, why: stopped ? 'the app stopped answering here' : 'the database could not be asked what it did' });
    }
    over.add(route.route);
    if (stopped) break;
  }
  return result();
}

// Nothing is sent before every line of this has let it. notACopy: Kerckhoffs' own (lib/copy.js).
export async function writePass({ recipe, word, kept, notACopy, pair, database, psql, keep }) {
  const none = (why) => ({ format: FORMAT, why: `nothing that writes was sent: ${why}`, sent: [], proofs: [] });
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
  return writes({ url: recipe.url, routes: recipe.writes.routes, pair, store, keep });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , live, out, sessions, word] = process.argv;
  const put = (v) => writeFileSync(out, JSON.stringify(v));
  const { PG_URL } = await import('./start.mjs');
  const { notACopy } = await import('/opt/vmrun/tool/lib/copy.js');
  let pair;
  try {
    pair = JSON.parse(readFileSync(sessions, 'utf8'));
  } catch {}
  put(await writePass({ recipe: JSON.parse(readFileSync(live, 'utf8')), word, kept: existsSync(KEPT), notACopy, pair, database: PG_URL, keep: put }));
  // An answer that never ended would keep this open.
  process.exit(0);
}
