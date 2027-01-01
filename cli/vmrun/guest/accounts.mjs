// Two people who can sign in to the copy, made by the copy itself:
//   node accounts.mjs <recipe.live.json> <result> <folder of its own>
// Through the app's own sign-up, with values made here for this run, or, where that does not open it, with a sign-in its
// seed has written down. Every request goes to the app in this VM. The result says how it went and holds no value; what
// signs in stays in the folder, for Kerckhoffs' probe and the counting.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allTables, claim, fill, full, name as quoted, refusal, rowsOf, rowsWith } from './count.mjs';
import { mailbox } from './mail.mjs';

const ROUNDS = 6;
const MAX_ASKS = 40;
const MAX_SHUT = 10;
const MAX_SEED_TRIES = 8;
const GIVEN = 3;
const REQUEST_MS = 20_000;
const MAX_BODY = 1024 * 1024;
const MAX_WAIT_S = 60;
// better-auth takes three sign-ins in ten seconds, and Kerckhoffs' two come right after these.
const REST_MS = 11_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function send(base, { method = 'GET', path, body, session, origin }) {
  return new Promise((done) => {
    const url = new URL(base);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (host !== '127.0.0.1' && host !== '::1') throw new Error('the app is not on this machine');
    const text = body === undefined ? undefined : JSON.stringify(body);
    // The path is only ever a path: with a host of its own, new URL would have gone there.
    const req = request({ host, port: url.port, method, path, agent: false, timeout: REQUEST_MS, headers: { host: url.host, 'user-agent': 'trimates', accept: 'application/json, text/html;q=0.9', ...(text === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }), ...(origin ? { origin } : {}), ...(session?.cookie ? { cookie: session.cookie } : {}), ...(session?.bearer ? { authorization: `Bearer ${session.bearer}` } : {}) } }, (res) => {
      const parts = [];
      let size = 0;
      const end = () => {
        const said = Buffer.concat(parts).toString('utf8');
        let json;
        try {
          json = JSON.parse(said);
        } catch {}
        done({ status: res.statusCode ?? 0, json, text: said, again: Number(res.headers['retry-after'] ?? res.headers['x-retry-after']), to: String(res.headers.location ?? ''), cookies: (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).filter((c) => /^[^=\s]+=[^\s]+$/.test(c)) });
      };
      res.on('data', (d) => { size += d.length; if (size > MAX_BODY) res.destroy(); else parts.push(d); });
      res.on('end', end);
      res.on('close', end);
      res.on('error', end);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done({ status: 0, text: '', to: '', cookies: [] }));
    req.end(text);
  });
}

export function person(which, at = 'example.com') {
  const tag = `${which}${randomBytes(5).toString('hex')}`;
  // Some apps take no more than 16 characters.
  return { email: `trimates-${tag}@${at}`, user: `trimates${tag}`, password: `Aa1!${randomBytes(6).toString('hex')}` };
}

// What each kind of field is given, the next one where the app did not take the first. A field of any other name is not
// guessed at.
const KINDS = [
  [/mail|correo/i, (p) => [p.email]],
  [/pass(?!port)|senha|contrase|pwd/i, (p) => [p.password]],
  [/user_?name|login|handle|nick|identifier|usuario/i, (p) => [p.user]],
  [/last_?name|surname|apellido|sobrenome/i, () => ['Tester']],
  [/name|nome|nombre/i, () => ['Pat Tester']],
  [/phone|mobile|telefon|celular/i, () => ['+15555550123', '5555550123', '15555550123']],
  [/terms|accept|agree|consent/i, () => [true, 'true']],
  [/birth|dob/i, () => ['1990-01-01', '1990-01-01T00:00:00.000Z']],
  [/country/i, () => ['US']],
  [/locale|language/i, () => ['en']],
  [/time_?zone/i, () => ['UTC']],
  [/company|organi[sz]ation|workspace|team|tenant/i, () => ['Pat Testing']],
];
// A field for a code takes what the app itself mailed them, and one the app named when it was asked for the code, that.
const A_CODE = /(?:code|otp|pin|token|link)$/i;
export const valuesFor = (field, p) => (p.code && A_CODE.test(field) && !/country|post|zip|area|csrf/i.test(field) ? [p.code] : p.said?.[field] !== undefined ? [p.said[field]] : KINDS.find(([re]) => re.test(field))?.[1](p));
const isWho = (f) => KINDS.slice(0, 3).findIndex(([re]) => re.test(f));

const SIGN_UP = ['email', 'password', 'name'];
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;
const SAYS_WHERE = new Set(['path', 'field', 'param', 'property', 'instancePath', 'loc', 'key', 'missingProperty']);
// The fields an app's refusal names, as common checks of a body write them, and those it says it does not take.
export function fieldsIn(json) {
  const need = new Set();
  const extra = new Set();
  const add = (set, v) => {
    const last = Array.isArray(v) ? v.filter((x) => typeof x === 'string').at(-1) : v;
    const f = typeof last === 'string' ? last.split(/[/.]/).at(-1) : '';
    if (NAME.test(f) && f !== 'body') set.add(f);
  };
  const walk = (v, depth) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.slice(0, 50).forEach((x) => (typeof x === 'string' ? said(x) : walk(x, depth + 1)));
    if (v.code === 'unrecognized_keys' && Array.isArray(v.keys)) return v.keys.forEach((k) => add(extra, k));
    for (const [k, x] of Object.entries(v).slice(0, 50)) {
      if (SAYS_WHERE.has(k)) add(need, x);
      else if (/^(?:errors|fieldErrors|fields|properties)$/.test(k) && x && typeof x === 'object' && !Array.isArray(x)) Object.keys(x).forEach((f) => add(need, f));
      if (typeof x === 'string') said(x);
      else walk(x, depth + 1);
    }
  };
  const said = (s) => {
    // A check that writes its whole list into the message.
    if (/^\s*[[{]/.test(s) && s.length < 20_000) {
      try {
        return walk(JSON.parse(s), 1);
      } catch {}
    }
    for (const m of s.slice(0, 2000).matchAll(/required property '([^']{1,40})'/g)) add(need, m[1]);
    const unknown = /^Unrecognized keys?(?:\(s\))?(?: in object)?: (.{1,400})/.exec(s);
    if (unknown) for (const m of unknown[1].matchAll(/['"]([^'"]{1,40})['"]/g)) add(extra, m[1]);
    for (const m of s.slice(0, 2000).matchAll(/property ([A-Za-z_]\w{0,40}) should not exist/g)) add(extra, m[1]);
    const m = /^(?:body[/.])?["'`]?([A-Za-z_]\w{0,40})["'`]? (?:is|must|should|cannot|can't|has to)\b/.exec(s);
    if (m && !/should not exist/.test(s)) add(need, m[1]);
  };
  walk(json, 0);
  for (const f of extra) need.delete(f);
  return { need: [...need], extra: [...extra] };
}

const ok = (r) => r.status >= 200 && r.status < 300;
const CONFIRM = /verif|confirm|activat|check your (?:e-?mail|inbox)/i;

// An app that lets only its own page sign people up says so; it knows the page by an address from its settings.
const WANTS_ORIGIN = /origin|csrf|cross-?site/i;
export const asOneOfOurs = (r) => [400, 401, 403].includes(r.status) && WANTS_ORIGIN.test(r.text.slice(0, 2000));

// One POST at a time, each with the fields the last refusal asked for.
async function fits(base, path, fields, p, { session, origins = [], others } = {}) {
  let origin;
  const next = [...origins];
  let tried = new Map(fields.map((f) => [f, 0]));
  // For a refusal that names no field: less than was given, then more.
  others = others?.map((f) => [...f]) ?? [fields.filter((f) => f !== 'name'), [...fields, 'username', 'firstName', 'lastName', 'confirmPassword', 'passwordConfirmation']];
  let last;
  for (let i = 0; i < ROUNDS; i++) {
    const body = Object.fromEntries([...tried].map(([f, n]) => [f, valuesFor(f, p)[n]]));
    last = await send(base, { method: 'POST', path, body, session, origin });
    while (asOneOfOurs(last) && next.length) last = await send(base, { method: 'POST', path, body, session, origin: (origin = next.shift()) });
    if (last.status === 429 && last.again > 0 && last.again <= MAX_WAIT_S) {
      await sleep(last.again * 1000 + 200);
      last = await send(base, { method: 'POST', path, body, session, origin });
    }
    if (ok(last)) return { r: last, fields: [...tried.keys()] };
    if (last.status !== 400 && last.status !== 422) break;
    const { need, extra } = fieldsIn(last.json);
    let moved = false;
    for (const f of extra) moved = tried.delete(f) || moved;
    for (const f of need) {
      const values = valuesFor(f, p);
      if (!values) {
        if (!tried.has(f) && need.every((x) => !tried.has(x))) return { why: `it wants ${f}, which Trimates does not make up` };
        continue;
      }
      const at = tried.get(f);
      if (at === undefined) tried.set(f, 0);
      else if (values[at + 1] !== undefined) tried.set(f, at + 1);
      else continue;
      moved = true;
    }
    if (!moved && !need.length && others.length) {
      tried = new Map(others.shift().map((f) => [f, 0]));
      moved = true;
    }
    if (!moved) break;
  }
  return { why: last.status ? `it answered ${last.status}` : 'it did not answer', status: last.status, r: last };
}

// Every token at the top of an answer, those that say they are of a session first.
const tokensIn = (json) => (json && typeof json === 'object' && !Array.isArray(json) ? Object.keys(json) : []).flatMap((k) => tokenIn({ [k]: json[k] }) ?? []).sort((a, b) => /auth|session|jwt/i.test(b.field ?? '') - /auth|session|jwt/i.test(a.field ?? ''));

// A session's token by the name of its field: at the top of the answer, where a brief can name it, or further in.
export function tokenIn(json) {
  const is = (k, v) => typeof v === 'string' && /^[\x21-\x7e]{16,4096}$/.test(v) && /token|jwt/i.test(k) && !/refresh|csrf|xsrf/i.test(k);
  const top = json && typeof json === 'object' ? Object.entries(json) : [];
  const own = top.find(([k, v]) => is(k, v));
  if (own) return { field: own[0], value: own[1] };
  for (const [, v] of top) if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (is(k, x)) return { value: x };
  return undefined;
}

// Whether an answer says that this one runs the place: the first to sign up often does, and what they may do says
// nothing of what a person may.
export function ranks(json, depth = 0) {
  if (!json || typeof json !== 'object' || depth > 3) return false;
  return Object.entries(json).slice(0, 50).some(([k, v]) => (/^(?:user_?)?roles?$/i.test(k) ? /admin|owner|super|root/i.test(JSON.stringify(v ?? '')) : /^is_?(?:super_?(?:admin|user)|admin|owner)$/i.test(k) ? v === true : ranks(v, depth + 1)));
}

// Whether a route that turned a stranger away lets this session in. Not found, or a bad id, is past the door.
async function opens(base, shut, session) {
  for (const path of shut) {
    const r = await send(base, { path, session });
    if (r.status && r.status < 500 && r.status !== 429 && !refusal(r)?.signIn) return true;
  }
  return false;
}

const idsIn = (json, name, depth = 0) => (!json || typeof json !== 'object' || depth > 2 ? [] : Object.entries(json).slice(0, 50).flatMap(([k, v]) => (v && typeof v === 'object' ? idsIn(v, name, depth + 1) : (k === name || /^(?:_?id|slug)$/.test(k)) && /^[\w-]{1,80}$/.test(String(v)) ? [{ k, v: String(v) }] : [])));
async function opensOwn(base, own, json, session) {
  for (const route of own) {
    const name = /:(\w+)/.exec(route)?.[1];
    for (const { v } of idsIn(json, name).sort((a, b) => Number(b.k === name) - Number(a.k === name)).slice(0, 3)) {
      const path = route.replace(/:[^/]+/, v);
      if (refusal(await send(base, { path }))?.signIn && ok(await send(base, { path, session }))) return true;
    }
  }
  return false;
}

async function enter(base, paths, p, names, shut, went, origins) {
  let why = 'the app has no route that signs in, as far as Trimates read';
  for (const path of paths) {
    went.add(`POST ${path}`);
    const pass = names.find((f) => isWho(f) === 1) ?? 'password';
    for (const who of new Set([...names.filter((f) => [0, 2].includes(isWho(f))), 'email', 'username'])) {
      const got = await fits(base, path, [who, pass], p, { origins });
      if (!got.fields) {
        if (CONFIRM.test(got.r?.text ?? '')) return { why: 'the app wants the account confirmed by a mail or a code first, and Trimates could not do that' };
        why = `signing in at ${path}: ${got.why}`;
        continue;
      }
      const body = Object.fromEntries(got.fields.map((f) => [f, isWho(f) === 1 ? '{password}' : [0, 2].includes(isWho(f)) ? '{username}' : undefined]));
      const whos = got.fields.filter((f) => [0, 2].includes(isWho(f)));
      const fixed = Object.values(body).every(Boolean) && new Set(whos.map((f) => valuesFor(f, p)[0])).size === 1;
      const token = tokenIn(got.r.json);
      for (const session of [got.r.cookies.length ? { cookie: got.r.cookies.join('; ') } : undefined, token ? { bearer: token.value } : undefined]) {
        if (!session || !(await opens(base, shut, session))) continue;
        // What a brief can say: every field one of the two, and the token at the top of the answer.
        const live = fixed && (session.cookie || token.field) ? { method: 'POST', path, body, ...(session.bearer ? { token: token.field } : {}) } : undefined;
        return { session, live, username: valuesFor(whos[0], p)[0], rank: ranks(got.r.json) };
      }
      why = `signing in at ${path} answered ${got.r.status}, and what it gave opened no route that wants a sign-in`;
    }
  }
  return { why };
}

// A link or a code for a password forgotten is another door, and none that a person signs in by.
const RESETS = /reset|forgot|recover|passw/i;
const TAKES = [['email', 'code'], ['email', 'otp'], ['email', 'token'], ['code'], ['token']];
const plain = (json) => (json && typeof json === 'object' && !Array.isArray(json) ? Object.fromEntries(Object.entries({ ...json.data, ...json }).filter(([, v]) => ['string', 'number'].includes(typeof v))) : {});

// By what the app mailed them since: its code or token, sent where it takes one, or its link, opened. Gives a session,
// or says that the app took it, or why not.
// also: where else it may be given. own: routes of one thing by its id, for an app that lets a person into nothing but
// what they made: the door is then the one of the thing this answer names, which must turn a stranger away.
async function byMail(base, box, take, p, shut, went, { origins, since, asked, also = [], own = [] }) {
  const words = new Map();
  const of = (what) => box.fill({ send: 'POST /', json: { it: `{me.${what}}` } }, 'me', p.email, since, words);
  const no = await of('code');
  // With no mail at all, waiting for a link in it is waiting for the same.
  if (no && !/mail came/.test(no)) return { why: no };
  const cookies = asked?.cookies ?? [];
  const tried = async (r) => {
    const all = [...new Map([...cookies, ...r.cookies].map((c) => [c.split('=')[0], c])).values()];
    for (const session of [all.length ? { cookie: all.join('; ') } : undefined, ...tokensIn(r.json).map((t) => ({ bearer: t.value }))]) if (session && ((await opens(base, shut, session)) || (await opensOwn(base, own, r.json, session)))) return { session, rank: ranks(r.json) };
    return undefined;
  };
  let took = false;
  const give = async (code) => {
    for (const path of [...take, ...also]) {
      went.add(`POST ${path}`);
      const got = await fits(base, path, TAKES[0], { ...p, code, said: { type: 'sign-in', ...plain(asked?.json) } }, { origins, others: TAKES.slice(1), session: cookies.length ? { cookie: cookies.join('; ') } : undefined });
      if (!got.fields) continue;
      took = true;
      const in_ = await tried(got.r);
      if (in_) return { ...in_, made: also.includes(path) };
    }
    return undefined;
  };
  if (!no) return (await give(words.get('me.code'))) ?? { took, why: took ? 'the app took the code it mailed, and gave no session with it' : 'the app took the code it mailed at no route Trimates read' };
  const link = await of('link');
  if (link) return { why: link };
  const to = words.get('me.link');
  if (RESETS.test(to)) return { why: 'the link it mailed is for a password, which Trimates does not use' };
  let r = await send(base, { path: to, session: cookies.length ? { cookie: cookies.join('; ') } : undefined });
  if (r.status && r.status < 400) {
    const in_ = await tried(r);
    if (in_) return in_;
    took = !take.length;
  }
  // The link leads to a page, whose script sends the token on.
  if (!(await of('token'))) {
    const in_ = await give(words.get('me.token'));
    if (in_) return in_;
  }
  return { took: took || r.status < 400, why: 'the link the app mailed gave no session' };
}

// Two of them, without the one that runs the place where there are enough.
const plainFirst = (people) => (people.length > 2 ? [...people].sort((a, b) => Number(Boolean(a.rank)) - Number(Boolean(b.rank))).slice(0, 2) : people);

// Where people are made, a stranger may be given a session with the account, and nothing to sign in with later.
async function atOnce(base, path, shut) {
  const people = [];
  let field;
  for (const which of ['a', 'b', 'c']) {
    if (people.filter((q) => !q.rank).length === 2) break;
    const r = await send(base, { method: 'POST', path, body: {} });
    if (!ok(r)) break;
    for (const s of [r.cookies.length ? { session: { cookie: r.cookies.join('; ') } } : undefined, ...tokensIn(r.json).map((t) => ({ session: { bearer: t.value }, field: t.field }))]) {
      if (!s || (field && s.field !== field) || !(await opens(base, shut, s.session))) continue;
      // The same session twice is one person.
      if (people.some((q) => JSON.stringify(q.session) === JSON.stringify(s.session))) break;
      field ??= s.field;
      people.push({ p: person(which), session: s.session, live: { method: 'POST', path, body: {}, ...(s.field ? { token: s.field } : {}) }, username: 'none', none: true, rank: ranks(r.json) });
      break;
    }
  }
  return people.length ? plainFirst(people) : undefined;
}

const EMAIL = /['"`]([\w.+-]{1,60}@[\w-]{1,60}(?:\.[\w-]{1,30}){1,3})['"`]/g;
const PASSWORD = /(?:hash(?:Sync|Password)?\s*\(\s*|(?:password|senha|pwd|pass)\w*["'`]?\s*[:=]\s*(?:await\s+)?(?:[\w.]+\(\s*)?)['"`]([^'"`\s$]{3,72})['"`]/gi;
const runs = (email) => /admin|root|owner/i.test(email.split('@')[0]);
// The sign-ins a seed has written down, those that sound like an administrator's last.
export function seeded(text) {
  const emails = [...new Set([...text.matchAll(EMAIL)].map((m) => m[1]))].sort((a, b) => runs(a) - runs(b));
  const passwords = [...new Set([...text.matchAll(PASSWORD)].map((m) => m[1]))].filter((p) => !/@/.test(p));
  return emails.slice(0, 4).flatMap((email) => passwords.slice(0, 2).map((password) => ({ email, user: email, password })));
}

const OPENS = /pass_?(?:word|wd)|hash$|^(?:(?:access|refresh|session|id)_?)?token$/i;
// Copies of a few rows, made this person's: with none, whether another may read them is a question about nothing.
export function give(db, who) {
  const all = allTables(db);
  const given = [];
  for (const users of all) {
    const key = users.unique.find((u) => u.key && u.cols.length === 1);
    const id = users.columns.find((c) => c.n === key?.cols[0]);
    const col = id && users.columns.find((c) => /mail|user|login/i.test(c.name) && /^(?:text|character varying|citext)/.test(c.type) && rowsWith(db, users, c, who).length === 1);
    if (!col) continue;
    const me = String(rowsWith(db, users, col, who)[0][id.name]);
    // What opens an account stays its owner's: with a copy beside it, whose password counts is chance.
    for (const t of all.filter((x) => !x.columns.some((c) => OPENS.test(c.name)))) for (const l of t.links) {
      if (l.schema !== users.schema || l.parent !== users.table || l.cols.length !== 1 || t === users) continue;
      const c = t.columns.find((x) => x.n === l.cols[0]);
      // A table with one row for each person takes one.
      if ([GIVEN, 1].some((more) => fill(db, t, 0, { more, set: { [c.name]: me } }).added)) given.push(t.table);
    }
  }
  return [...new Set(given)];
}

const ROLE = /^(?:user_?)?(?:roles?|rank|type|level)$|^(?:account|access|permission)_?(?:type|level|role)$/i;
const RUNS = /^is_?(?:admin|administrator|super_?admin|super_?user|staff|owner|moderator)$/i;
// What the copy's own row of a person says they may do, as it is written there: undefined where no one row says it.
export function roleIn(db, names) {
  const said = new Set();
  for (const t of allTables(db)) {
    const cols = t.columns.filter((c) => ROLE.test(c.name) || RUNS.test(c.name));
    if (!cols.length) continue;
    for (const c of t.columns.filter((x) => /mail|user|login/i.test(x.name) && /^(?:text|character varying|citext)/.test(x.type))) {
      const rows = [...new Set(names)].filter(Boolean).flatMap((who) => rowsWith(db, t, c, who));
      if (rows.length !== 1) continue;
      for (const q of cols) {
        const v = rows[0][q.name];
        if (RUNS.test(q.name) ? typeof v === 'boolean' : typeof v === 'string' && /^[A-Za-z][\w -]{0,30}$/.test(v)) said.add(RUNS.test(q.name) ? `${q.name} ${v ? 'yes' : 'no'}` : v);
      }
      break;
    }
  }
  return said.size ? [...said].slice(0, 3).join(', ') : undefined;
}

// What a page of the app's own is known by: where it answers, and any address its settings hold.
export const originsIn = (url, env = {}) => [...new Set([url, String(url).replace('127.0.0.1', 'localhost'), ...Object.values(env)].flatMap((v) => {
  try {
    const u = new URL(v);
    return /^https?:$/.test(u.protocol) ? [u.origin] : [];
  } catch {
    return [];
  }
}))].slice(0, 6);

// A table or a column by the name the code has for it: client for clients, applicationUrl for application_url.
const alike = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');
const SECRET = /code|invit|token|key|secret|pass|hash/i;
// Values for the fields a sign-up looks up in tables of the copy, from a row that is there. none: where no row is.
export function valuesIn(db, looked) {
  const [values, none] = [{}, []];
  const all = allTables(db);
  for (const { field, table, column } of looked) {
    if (values[field] !== undefined || KINDS.some(([re]) => re.test(field))) continue;
    for (const t of all.filter((x) => alike(x.table) === alike(table))) {
      const c = t.columns.find((x) => alike(x.name) === alike(column) && /^(?:text|character varying|citext|uuid)/.test(x.type) && !SECRET.test(x.name));
      if (!c) continue;
      const v = rowsOf(db, `select ${quoted(c.name)}::text as v from ${full(t)} where ${quoted(c.name)}::text <> '' limit 1`)[0]?.v;
      if (typeof v === 'string' && /^[\x20-\x7e]{1,300}$/.test(v)) values[field] = v;
      else none.push({ field, table: t.table });
    }
  }
  return { values, none: none.filter((n) => values[n.field] === undefined) };
}

export async function accounts({ looked = [], url, dir, signUp = [], signIn = [], seeds = [], asks = [], betterAuth = [], authSignUps = [], makes = [], admin, codes, box, origins = [], rest = REST_MS, database, env, mark, psql }) {
  const out = { format: 'trimates-accounts/1', shut: 0, people: 0, given: [] };
  const shut = [];
  // Every route that had a part in who the two are, those that turned them away as well.
  const went = new Set();
  for (const path of asks.slice(0, MAX_ASKS)) {
    if (refusal(await send(url, { path }))?.signIn) shut.push(path);
  }
  out.shut = shut.length;
  if (!shut.length && !codes?.own?.length) return { said: { ...out, why: 'no route it was asked wanted a sign-in' } };
  const doors = shut.slice(0, MAX_SHUT);
  // The project's text only says where it may be; the running app says where it is.
  let at;
  for (const b of betterAuth) if (at === undefined && (await send(url, { path: `${b}/ok` })).json?.ok === true) at = b;
  if (at !== undefined) [signUp, signIn] = [[`${at}/sign-up/email`, ...authSignUps.map((p) => `${at}${p}`), ...signUp], [`${at}/sign-in/email`, ...signIn]];
  const ask = codes && at !== undefined ? [`${at}/email-otp/send-verification-otp`, `${at}/sign-in/magic-link`, ...codes.ask] : (codes?.ask ?? []);
  const take = codes && at !== undefined ? [`${at}/sign-in/email-otp`, `${at}/email-otp/verify-email`, ...codes.take] : (codes?.take ?? []);
  const more = { also: codes?.also, own: codes?.own };
  const since = (await box?.last()) ?? 0;
  let mailed;
  // Somebody who signed up and is not let in may only have to answer the app's mail.
  const confirmed = async (p, names, path) => {
    if (!box) return undefined;
    const got = await byMail(url, box, take, p, doors, went, { origins, since });
    if (got.session) return (mailed = path) && got;
    if (!got.took) return undefined;
    const e = await enter(url, signIn, p, names, doors, went, origins);
    if (e.session) mailed = path;
    return e.session ? e : undefined;
  };
  // By a mail and no password: asked for at one route, and given at another.
  const coded = async (p) => {
    let why;
    for (const path of ask) {
      went.add(`POST ${path}`);
      for (const known of [false, true]) {
        // Some send only to people who have signed up.
        if (known) for (const up of signUp) if ((await fits(url, up, ['email', 'name'], p, { origins })).fields) { went.add(`POST ${up}`); break; }
        if (known && !signUp.length) break;
        const after = await box.last();
        const got = await fits(url, path, ['email'], { ...p, said: { type: 'sign-in' } }, { origins, others: [['email', 'type'], ['email', 'name']] });
        if (!got.fields) { why ??= `asking for a code at ${path}: ${got.why}`; if ([404, 405].includes(got.status)) break; continue; }
        const e = await byMail(url, box, take, p, doors, went, { origins, since: after, asked: got.r, ...more });
        if (e.session) return { ...e, p, username: p.email };
        why = e.why;
      }
    }
    return { why };
  };
  // Some apps make such a row only when their page is first opened.
  let taken;
  let wants = SIGN_UP;
  const ready = (p) => (taken ? { ...p, said: { ...p.said, ...taken } } : p);
  const lookUp = async () => {
    if (!looked.length || !database || !mark) return { values: {}, none: [] };
    await send(url, { path: '/' });
    try {
      return valuesIn(claim({ url: database, env, mark, psql }), looked);
    } catch {
      return { values: {}, none: [] };
    }
  };
  const two = async (people, names, path) => {
    const got = [];
    let why;
    for (const p of people) {
      let e = await enter(url, signIn, p, names, doors, went, origins);
      if (!e.session && names.length) e = (await confirmed(p, names, path)) ?? e;
      if (e.session) got.push({ p, username: p.email, ...e });
      else why ??= e.why;
      if (got.length === 2 || (!got.length && names.length && why)) break;
    }
    return { got, why };
  };
  let why = signUp.length ? undefined : 'the app has no route that signs up, as far as Trimates read';
  let found = [];
  let way;
  let another;
  for (const path of signUp) {
    went.add(`POST ${path}`);
    let [a, b] = [person('a'), person('b')];
    let first = await fits(url, path, SIGN_UP, a, { origins });
    let lacks;
    if (!first.fields && first.r?.status && ![404, 405].includes(first.r.status)) {
      const { values, none } = await lookUp();
      lacks = none[0];
      const fields = Object.keys(values);
      if (fields.length) {
        const again = await fits(url, path, [...SIGN_UP, ...fields], { ...a, said: values }, { origins });
        if (again.fields) {
          [first, taken, wants] = [again, values, [...SIGN_UP, ...fields]];
          out.took = fields.filter((f) => again.fields.includes(f));
          [a, b] = [ready(a), ready(b)];
        }
      }
    }
    const off = first.r?.json?.code === 'EMAIL_PASSWORD_SIGN_UP_DISABLED';
    const no = off ? "better-auth's sign-up with a mail and a password is off in this project" : first.fields ? undefined : `signing up at ${path}: ${first.why}${lacks ? `, and its code looks ${lacks.field} up in the table ${lacks.table}, where this copy has no row` : ''}`;
    // An app can keep the person and then fail, as when its mail cannot go out: only signing in tells.
    if (no && (off || !first.r?.status || [404, 405].includes(first.r.status) || !(await two([a], wants, path)).got.length)) {
      why ??= no;
      continue;
    }
    const fields = first.fields ?? wants;
    const second = await fits(url, path, fields, b, { origins });
    const t = await two(second.fields || no ? [a, b] : [a], fields, path);
    if (t.got.length > found.length) {
      [found, way] = [t.got, 'sign-up'];
      another = async (q) => { const p = ready(q); return (await fits(url, path, fields, p, { origins })).r?.status ? (await enter(url, signIn, p, fields, doors, went, origins)).session : undefined; };
    }
    if (found.length === 2) {
      const c = ready(person('c'));
      if (found.some((f) => f.rank) && (await fits(url, path, fields, c, { origins })).r?.status) found = plainFirst([...found, ...(await two([c], fields, path)).got]);
      break;
    }
    why ??= t.why ?? `signing up twice at ${path}: ${second.why}`;
  }
  if (mailed && found.length) {
    const path = mailed;
    way = 'mail';
    another = async (q) => { const p = ready(q); return (await fits(url, path, wants, p, { origins })).r?.status ? ((await enter(url, signIn, p, wants, doors, went, origins)).session ?? (await confirmed(p, wants, path))?.session) : undefined; };
  }
  if (found.length < 2 && box && ask.length) {
    const got = [];
    let no;
    for (const which of ['a', 'b']) {
      const e = await coded(person(which));
      if (!e.session) { no = e.why; break; }
      // The same session twice is one person.
      if (!got.some((g) => JSON.stringify(g.session) === JSON.stringify(e.session))) got.push(e);
    }
    if (got.length > found.length) [found, way, another] = [got, 'mail', async (p) => (await coded(p)).session];
    else if (no) why = no;
  }
  if (found.length < 2 && !signIn.length) {
    for (const path of signUp) {
      const got = await atOnce(url, path, doors);
      if (got && got.length > found.length) {
        [found, way] = [got, 'sign-up'];
        another = async () => (await atOnce(url, path, doors))?.at(-1).session;
      }
    }
  }
  const chief = (found.length < 2 || admin?.by) && admin && !admin.ran && env?.[admin.email] && env[admin.password] ? { email: env[admin.email], user: env[admin.email], password: env[admin.password] } : undefined;
  const boss = chief && (await enter(url, signIn, chief, [], doors, went, origins));
  const own = admin?.by ? { own: { exit: admin.ran ?? 124, in: Boolean(boss?.session) } } : {};
  if (found.length < 2 && boss?.session) {
    const o = { session: boss.session, origins };
    for (const path of makes) {
      went.add(`POST ${path}`);
      const [a, b] = [person('a'), person('b')];
      const first = await fits(url, path, SIGN_UP, a, o);
      const second = first.fields && (await fits(url, path, first.fields, b, o));
      const t = second?.fields ? await two([a, b], first.fields, path) : { got: [] };
      if (t.got.length < 2) continue;
      [found, way] = [t.got, 'admin'];
      another = async (p) => ((await fits(url, path, first.fields, p, o)).r?.status ? (await enter(url, signIn, p, first.fields, doors, went, origins)).session : undefined);
      break;
    }
    if (!found.length) [found, way] = [[{ p: chief, ...boss, rank: true }], 'admin'];
  }
  if (found.length < 2) {
    const texts = seeds.filter((s) => !isAbsolute(s) && !s.split('/').includes('..')).flatMap((s) => {
      try {
        return [readFileSync(join(dir, s), 'utf8').slice(0, 200_000)];
      } catch {
        return [];
      }
    });
    // The addresses may stand in one file and the password in the one that writes them down.
    const apart = texts.flatMap(seeded);
    const written = apart.length ? apart : seeded(texts.join('\n'));
    const t = await two(written.slice(0, MAX_SEED_TRIES), []);
    const each = t.got.filter((g, i) => t.got.findIndex((o) => o.p.email === g.p.email) === i);
    for (const g of each) g.rank ||= runs(g.p.email);
    if (each.length > found.length) [found, way] = [each, 'seed'];
  }
  if (!found.length) return { said: { ...out, why, ...own }, entered: [...went] };
  if (at !== undefined) await sleep(rest);
  const last = found.at(-1);
  if (database && mark && found.length === 2) {
    try {
      const db = claim({ url: database, env, mark, psql });
      out.given = give(db, last.username);
      if (!out.given.length && last.p.email !== last.username) out.given = give(db, last.p.email);
    } catch {}
  }
  const roles = {};
  if (database && mark) {
    try {
      const db = claim({ url: database, env, mark, psql });
      found.slice(0, 2).forEach((f, i) => { const role = roleIn(db, [f.username, f.p.email]); if (role) roles['ab'[i]] = role; });
    } catch {}
  }
  // Each the owner of the one thing they made to get in is nobody who runs the place.
  const each = found.length === 2 && found.every((f) => f.rank && f.made);
  const rights = each ? [] : ['a', 'b'].filter((_, i) => found[i]?.rank);
  // What the one who runs the place may do is no hole, so such a pair is not given to the probe.
  const live = found.length === 2 && !rights.length && found[0].live && found[1].live ? found[1].live : undefined;
  // With nothing a brief can say to sign in by, the sessions themselves are handed over.
  const held = found.length === 2 && !rights.length && !live ? Object.fromEntries(found.map((f, i) => [`KERCKHOFFS_LIVE_${'AB'[i]}_SESSION`, Buffer.from(JSON.stringify(f.session)).toString('base64')])) : undefined;
  return {
    said: { ...out, ...own, way, people: found.length, ...(rights.length ? { rights } : {}), ...(Object.keys(roles).length ? { roles } : {}), probe: Boolean(live ?? held) },
    session: last.session,
    ...(admin?.by && boss?.session ? { chief: boss.session } : {}),
    entered: [...went],
    two: found.map(({ p, session }) => ({ p, session })),
    ...(way !== 'seed' && another ? { join: another } : {}),
    ...(held ? { held } : {}),
    ...(live ? {
      live: { signIn: live, accounts: Object.fromEntries(['a', 'b'].map((n) => [n, { username: `KERCKHOFFS_LIVE_${n.toUpperCase()}_NAME`, password: `KERCKHOFFS_LIVE_${n.toUpperCase()}_PASSWORD` }])) },
      env: Object.fromEntries(found.flatMap((f, i) => [[`KERCKHOFFS_LIVE_${'AB'[i]}_NAME`, f.username], [`KERCKHOFFS_LIVE_${'AB'[i]}_PASSWORD`, f.p.password]])),
    } : {}),
  };
}

// Who runs the place may change what is another's, so the second is left out where they do.
export const pairOf = ({ said, two }) => (two?.length === 2 ? two.slice(0, said.rights?.includes('b') ? 1 : 2).map((x) => x.session) : undefined);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , live, out, folder] = process.argv;
  const { PG_URL } = await import('./start.mjs');
  const r = JSON.parse(readFileSync(live, 'utf8'));
  const dir = join('/srv/app', r.dir ?? '');
  const keep = (name, text) => writeFileSync(join(folder, name), text, { mode: 0o600 });
  try {
    const got = await accounts({ url: r.url, dir: '/srv/app', ...r.accounts, env: r.env, origins: originsIn(r.url, r.env), ...(r.mail ? { box: mailbox() } : {}), ...(r.mark ? { database: PG_URL, mark: r.mark } : {}) });
    if (got.session) keep('session.json', JSON.stringify(got.session));
    const pair = pairOf(got);
    if (pair) keep('pair.json', JSON.stringify(pair));
    if (pair && got.said.roles) keep('roles.json', JSON.stringify(got.said.roles));
    if (got.chief) keep('admin.json', JSON.stringify(got.chief));
    if (got.live && Object.values(got.env).every((v) => /^[\x21-\x7e]{1,200}$/.test(v))) {
      // The project's own brief stays what it is; only how to sign in to this copy is Trimates'.
      let brief = { brief: 1 };
      try {
        brief = JSON.parse(readFileSync(join(dir, 'kerckhoffs.brief.json'), 'utf8'));
      } catch {}
      keep('brief.json', JSON.stringify({ ...brief, live: { ...got.live, ...(brief.live?.examples ? { examples: brief.live.examples } : {}) } }));
      keep('live.env', Object.entries(got.env).map(([k, v]) => `${k}=${v}\n`).join(''));
    }
    if (got.held) keep('held.env', Object.entries(got.held).map(([k, v]) => `${k}=${v}\n`).join(''));
    writeFileSync(out, JSON.stringify(got.said));
  } catch (error) {
    process.stderr.write(`accounts: ${error.message}\n`);
    writeFileSync(out, JSON.stringify({ format: 'trimates-accounts/1', shut: 0, people: 0, given: [], why: 'the signing in broke off' }));
  }
}
