// A claim about the app, tried on the running copy:
//   node plan.mjs <recipe.live.json> <result>
// A model writes the plan: which requests, who sends each, and what is asked of the answers. This program decides the
// rest. It used to be that nothing a model writes can become a request. What stands in its place: nothing a model writes
// chooses where a request goes, or as whom. Every plan passes checkPlan, and every request is built by build and sent by
// send alone: to the address the app was found at, on this machine, following no redirect, with no header of the plan's.
// The marks, accounts and passwords are made here, and the plan names them only by a word in braces.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';
import { accounts, person, tokenIn } from './accounts.mjs';

export const LIMITS = { plans: 12, parts: 4, steps: 8, requests: 80, repeats: 40, body: 1024 * 1024, answer: 1024 * 1024, requestMs: 15_000, planMs: 60_000, allMs: 8 * 60_000 };
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const WHO = new Set(['nobody', 'A', 'B', 'owner']);
const ID = /^[a-z][a-z0-9]{0,19}$/;
const POINTER = /^(?:\/[\w$.@-]{1,60}){1,8}$/;
const FIXED = new Set(['owner.password', 'mark', 'mark2', 'wrong', 'none.email', 'none.user', 'none.phone', 'none.digits', ...['A', 'B'].flatMap((p) => ['email', 'user', 'phone', 'digits', 'name', 'password'].map((f) => `${p}.${f}`))]);
const WORD = /\{([A-Za-z][\w.:]{0,60})\}/g;
const BIG = /^\{big:(\d{1,7})\}$/;
const MARK = 'tmk';
const EXAMPLE = /^(?:[\w-]+\.)*(?:example\.(?:com|org|net)|[\w-]+\.(?:example|invalid|test))$/i;

class Refused extends Error {}
const no = (why) => { throw new Refused(why); };
const loose = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const only = (o, keys, where) => { for (const k of Object.keys(o)) if (!keys.includes(k)) no(`${where} holds ${JSON.stringify(k.slice(0, 40))}, which no plan has`); };

// The path as it will be sent: before the words are filled, and again after.
export function checkPath(path) {
  if (typeof path !== 'string' || path.length > 500 || !/^\/(?!\/)[\x21-\x7e]*$/.test(path)) no('a path starts with one slash and holds only plain characters');
  if (/[\\#]/.test(path)) no('a path holds no backslash and no #');
  if (/:\/\//.test(path) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|2f%2f|5c)/i.test(path) || /^\/%2f/i.test(path)) no('a path names no address and holds no encoded line break');
  if (path.split('?')[0].split('/').some((p) => /^(?:\.|%2e){1,2}$/i.test(p))) no('a path does not go up a folder');
}

function checkText(text, kept, where) {
  if (text.includes(MARK)) no(`${where} writes a mark of its own`);
  // An app may say back what it was sent, and then the plan would have found its own words.
  if (Object.values(PATTERNS).some((re) => re.test(text) || re.test(loose(text)))) no(`${where} writes what an answer is searched for`);
  for (const m of text.matchAll(/\b([a-z][a-z0-9+.-]{1,20}):\/\/([^\s/?#"'<>\\]*)/gi)) if (!/^https?$/i.test(m[1]) || !EXAMPLE.test(m[2].replace(/:\d+$/, ''))) no(`${where} names an address outside the copy`);
  if (/\bfile:/i.test(text)) no(`${where} names a file's address`);
  for (const m of text.matchAll(WORD)) if (!FIXED.has(m[1]) && !kept.has(m[1])) no(`${where} uses {${m[1]}}, which is no word of the program's and was not kept from an answer before it`);
}
function checkValue(v, kept, where, depth = 0) {
  if (depth > 6) no(`${where} is nested too deep`);
  if (typeof v === 'string') {
    if (v.length > 5000) no(`${where} holds a text too long to write out; {big:N} makes one`);
    const big = BIG.exec(v);
    if (big) return Number(big[1]) <= LIMITS.body ? undefined : no(`${where} asks for more than ${LIMITS.body} characters`);
    return checkText(v, kept, where);
  }
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return undefined;
  const list = Array.isArray(v) ? v : plain(v) ? Object.entries(v).flat() : no(`${where} is no JSON`);
  if (list.length > 200) no(`${where} holds too many values`);
  list.forEach((x) => checkValue(x, kept, where, depth + 1));
}

// A path of the plan against a route as the app writes it: /notes/:id, /notes/{id}, /notes/[id], /files/*.
const isRoute = (path, route) => {
  const [p, r] = [path.split('?')[0], route].map((x) => x.replace(/(.)\/+$/, '$1').split('/'));
  for (const [i, seg] of r.entries()) {
    if (/^\*|^\[\.\.\.|^:\w+\*$/.test(seg)) return p.length >= i;
    if (p[i] === undefined || !(/^[:{[]/.test(seg) || seg === p[i])) return false;
  }
  return p.length === r.length;
};
const SEND = /^(GET|POST|PUT|PATCH|DELETE) (\S+)$/;
export const routeOf = (send, routes) => routes.find((r) => { const [m, p] = r.split(' '); const s = SEND.exec(send); return s && s[1] === m && isRoute(s[2], p); });

function checkStep(s, kept, routes, where) {
  if (!plain(s)) no(`${where} is no step`);
  only(s, ['id', 'by', 'send', 'json', 'form', 'broken', 'keep'], where);
  if (!ID.test(s.id ?? '')) no(`${where} has no short name`);
  if (!WHO.has(s.by)) no(`${where} is sent by nobody, A, B or owner`);
  const m = SEND.exec(s.send ?? '');
  if (!m || !METHODS.has(m[1])) no(`${where} sends one of ${[...METHODS].join(', ')} and a path`);
  checkPath(m[2].replace(WORD, 'x'));
  checkText(m[2], kept, where);
  // A page or a file is asked for by a plain GET, whether or not a route of the code's says so.
  if (m[1] !== 'GET' && !routeOf(s.send, routes)) no(`${where} is sent to ${m[1]} ${m[2].slice(0, 80)}, which is none of the app's routes`);
  if ([s.json, s.form, s.broken].filter((b) => b !== undefined).length > 1) no(`${where} has two bodies`);
  if (s.broken !== undefined && s.broken !== true) no(`${where}: broken is true or left out`);
  if (m[1] === 'GET' && (s.json !== undefined || s.form !== undefined || s.broken)) no(`${where} is a GET with a body`);
  if (s.json !== undefined) checkValue(s.json, kept, where);
  if (s.form !== undefined) { if (!plain(s.form) || Object.values(s.form).some((v) => typeof v !== 'string')) no(`${where} has a form of plain texts`); checkValue(s.form, kept, where); }
  checkText(JSON.stringify([s.json, s.form]).replace(/"\{big:\d{1,7}\}"/g, '""'), kept, where);
  if (s.keep !== undefined) {
    if (!plain(s.keep) || Object.keys(s.keep).length > 5) no(`${where} keeps at most five values, each by where it is in the answer`);
    for (const [k, at] of Object.entries(s.keep)) {
      if (!ID.test(k) || FIXED.has(k) || !POINTER.test(at)) no(`${where} keeps ${JSON.stringify(k.slice(0, 30))} from no place such as /id`);
      kept.add(k);
    }
  }
}

// What each kind asks: which steps it needs, by name, and what else it may say.
const KINDS = {
  reaches: { steps: ['own', 'other'], may: ['line'] },
  tells: { steps: ['known', 'unknown', 'right'], may: [] },
  limit: { steps: ['wrong', 'right'], may: ['times', 'want', 'round', 'other'] },
  breaks: { steps: ['plain', 'odd', 'still'], may: [] },
  shows: { steps: ['step'], may: ['has', 'lacks', 'field', 'pattern', 'status', 'header'] },
  keeps: { steps: ['read'], may: ['at', 'want', 'opens'] },
};
export const PATTERNS = {
  hash: /\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}|\$argon2(?:id|i|d)\$|\$scrypt\$|pbkdf2[_:$-]sha\d/,
  stack: /\bat [^\n]{0,200}\(?(?:\/|file:\/\/|node:)[^\s)]{1,300}:\d+:\d+\)?/,
  sql: /\b(?:relation|column) "[^"\n]{1,80}" (?:of relation "[^"\n]{1,80}" )?does not exist|\bviolates (?:unique|foreign key|not-null|check) constraint\b|SQLITE_(?:ERROR|CONSTRAINT)|ER_[A-Z_]{4,40}\b|\bE11000 duplicate key/,
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const pathOf = (s) => s.send.split(' ')[1].split('?')[0].replace(/(.)\/+$/, '$1');
// The list a request takes one thing out of: /notes of /notes/{note} and of /notes?id={note}. That a person's own list
// leaves a post out says nothing of a page elsewhere where everyone may read it.
const listOf = (s) => { const [path] = s.send.split(' ')[1].split('?'); const i = path.search(/\/[^/]*\{/); return (i < 0 ? path : path.slice(0, i)).replace(/(.)\/+$/, '$1'); };

function checkPart(part, routes, kept0, where) {
  if (!plain(part)) no(`${where} is no part`);
  only(part, ['kind', 'steps', 'ask'], where);
  const kind = Object.hasOwn(KINDS, part.kind) ? KINDS[part.kind] : no(`${where} is one of ${Object.keys(KINDS).join(', ')}`);
  if (!Array.isArray(part.steps) || !part.steps.length || part.steps.length > LIMITS.steps) no(`${where} has 1 to ${LIMITS.steps} steps`);
  const kept = new Set(kept0);
  part.steps.forEach((s, i) => checkStep(s, kept, routes, `${where}, step ${i + 1}`));
  const by = new Map(part.steps.map((s) => [s.id, s]));
  if (by.size !== part.steps.length) no(`${where} names two steps alike`);
  const ask = plain(part.ask) ? part.ask : no(`${where} asks nothing`);
  only(ask, [...kind.steps, ...kind.may], `${where}, ask`);
  for (const k of kind.steps) if (!by.has(ask[k])) no(`${where}: ${k} names no step`);
  const step = (k) => by.get(ask[k]);
  const text = (s) => JSON.stringify([s.send, s.json, s.form]);
  if (part.kind === 'reaches') {
    const [own, other] = [step('own'), step('other')];
    // Many apps make the first who signs up their administrator, who may read everything: that is A.
    if (own.by === other.by || !['B', 'nobody'].includes(other.by)) no(`${where}: other is somebody else than own, and is B or nobody`);
    if (!part.steps.some((s) => s.by === own.by && !s.send.startsWith('GET ') && /\{mark\}/.test(text(s)))) no(`${where}: ${own.by} writes {mark} first, or there is nothing to know the answer by`);
    if (part.steps.some((s) => s.by !== own.by && /\{mark\}/.test(text(s)))) no(`${where}: only ${own.by} sends {mark}`);
    if (part.steps.some((s) => s !== other && /\{mark2\}/.test(text(s)))) no(`${where}: only the other sends {mark2}`);
    if (!own.send.startsWith('GET ')) no(`${where}: own reads with a GET`);
    if (!/^GET |^DELETE /.test(other.send) && !/\{mark2\}/.test(text(other))) no(`${where}: a change by the other holds {mark2}`);
    if (ask.line !== undefined) { const line = by.get(ask.line) ?? no(`${where}: line names no step`); if (line.by !== other.by || !line.send.startsWith('GET ') || line === other) no(`${where}: line is another GET by the other`); if (pathOf(line) !== listOf(other)) no(`${where}: line asks for the list the other's request takes one of, here ${listOf(other) || 'none'}`); }
  }
  if (part.kind === 'tells') {
    const [known, unknown] = [step('known'), step('unknown')];
    const made = (s) => JSON.parse(text(s).replace(/\{A\.(email|user|phone|digits)\}/g, '{none.$1}'));
    if (known.by !== 'nobody' || unknown.by !== 'nobody' || !/\{A\.(?:email|user|phone|digits)\}/.test(text(known)) || !same(made(known), JSON.parse(text(unknown)))) no(`${where}: known and unknown are one request by nobody, with {A.…} in one and {none.…} in the other`);
  }
  if (part.kind === 'limit') {
    if (!['none', 'round', 'locks'].includes(ask.want)) no(`${where}: want is none, round or locks`);
    if (!Number.isInteger(ask.times) || ask.times < 5 || ask.times > LIMITS.repeats) no(`${where}: times is 5 to ${LIMITS.repeats}`);
    const right = (s) => s?.by === 'nobody' && /\{(?:[AB]|owner)\.password\}/.test(text(s));
    if (step('wrong').by !== 'nobody' || !right(step('right'))) no(`${where}: wrong and right are sent by nobody, and right holds {A.password} or {owner.password}`);
    // Everything here comes from one address, so an account that is shut is told from an address that is by a second one.
    if (ask.want === 'locks' && !(right(by.get(ask.other)) && /\{B\.password\}/.test(text(by.get(ask.other))))) no(`${where}: other is the right sign-in of B, to tell the account from the address`);
    if (ask.want === 'round' && !(right(by.get(ask.round)) && by.get(ask.round) !== step('right'))) no(`${where}: round is the same right sign-in written another way`);
    if (same([step('wrong').send, step('wrong').json, step('wrong').form], [step('right').send, step('right').json, step('right').form])) no(`${where}: wrong and right are two requests`);
  }
  if (part.kind === 'shows') {
    const asks = ['has', 'lacks', 'field', 'pattern', 'status'].filter((k) => ask[k] !== undefined);
    if (asks.length !== 1) no(`${where} asks one thing of the answer`);
    if (ask.status !== undefined && !(Number.isInteger(ask.status) && ask.status >= 200 && ask.status < 600)) no(`${where}: status is a number such as 500`);
    if (ask.header !== undefined && (!/^[a-z][a-z0-9-]{1,50}$/.test(ask.header) || (ask.has === undefined && ask.lacks === undefined))) no(`${where}: header is the name of one, in small letters, with has or lacks`);
    if (ask.field !== undefined && !POINTER.test(ask.field)) no(`${where}: field is a place such as /user/password`);
    if (ask.pattern !== undefined && !Object.hasOwn(PATTERNS, ask.pattern)) no(`${where}: pattern is one of ${Object.keys(PATTERNS).join(', ')}`);
    for (const k of ['has', 'lacks']) if (ask[k] !== undefined && (typeof ask[k] !== 'string' || ask[k].length < 2 || ask[k].length > 200)) no(`${where}: ${k} is a short text`);
  }
  if (part.kind === 'keeps') {
    if (!POINTER.test(ask.at ?? '')) no(`${where}: at is a place in the answer, such as /note/title`);
    if (!('want' in ask)) no(`${where}: want is what the claim says will be there`);
    checkValue(ask.want, kept, `${where}, want`);
    if (ask.opens !== undefined) { const o = by.get(ask.opens); if (!o || !o.send.startsWith('GET ')) no(`${where}: opens names a GET`); }
  }
}

// What differs between the two people: the program's own values, or one for each where the app holds a value to a rule
// of its own, as an identity number with a check digit.
const ME = /\{me\.(email|user|phone|digits|name|password)\}/g;
const TWO = /\{two:([\w .@+-]{1,60})\|([\w .@+-]{1,60})\}/g;
// people: how this app signs up and signs in, where the names of its routes do not say it.
function checkPeople(p, routes) {
  if (p === undefined) return;
  if (!plain(p)) no('people is no object');
  only(p, ['signUp', 'signIn', 'owner'], 'people');
  for (const k of ['signUp', 'signIn', 'owner']) if (p[k] !== undefined) {
    const s = p[k];
    if (!plain(s)) no(`people.${k} is no request`);
    only(s, ['send', 'json', 'form'], `people.${k}`);
    const cut = JSON.parse(JSON.stringify(s).replace(ME, 'me').replace(TWO, '$1 $2'));
    // The seed's own sign-in, in the project's words or as a setting the copy was given: it is an account of this copy.
    const settings = k === 'owner' ? new Set([...JSON.stringify(s).matchAll(/\{setting:([A-Z][A-Z0-9_]{0,62})\}/g)].map((m) => `setting:${m[1]}`)) : new Set();
    checkStep({ id: 'x', by: 'nobody', ...cut }, settings, routes, `people.${k}`);
    if (!s.send.startsWith('POST ')) no(`people.${k} is a POST`);
  }
  if (p.signUp && !p.signIn) no('people says how to sign up and not how to sign in');
}

// The reason a plan is refused, or undefined. routes: the app's own, as METHOD /path.
export function checkPlan(plan, routes) {
  try {
    if (!plain(plan) || JSON.stringify(plan).length > 60_000) no('a plan is one JSON object of at most 60,000 characters');
    only(plan, ['id', 'claim', 'at', 'people', 'parts'], 'the plan');
    if (typeof plan.id !== 'string' || !/^[\w.-]{1,40}$/.test(plan.id)) no('the plan has no id');
    checkPeople(plan.people, routes);
    if (!Array.isArray(plan.parts) || !plan.parts.length || plan.parts.length > LIMITS.parts) no(`a plan has 1 to ${LIMITS.parts} parts`);
    plan.parts.forEach((p, i) => checkPart(p, routes, new Set(), `part ${i + 1}`));
    return undefined;
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
}

const fillText = (text, words, encode = (x) => x) => text.replace(WORD, (all, w) => (words.has(w) ? encode(String(words.get(w))) : no(`{${w}} has no value: the answer it was to be kept from did not hold it`)));
const fillValue = (v, words) => {
  if (typeof v === 'string') {
    const big = BIG.exec(v);
    if (big) return 'x'.repeat(Number(big[1]));
    // A word alone keeps its kind: an id that came as a number goes back as one.
    const one = /^\{([A-Za-z][\w.:]{0,60})\}$/.exec(v);
    return one && words.has(one[1]) ? words.get(one[1]) : fillText(v, words);
  }
  if (Array.isArray(v)) return v.map((x) => fillValue(x, words));
  if (plain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [fillText(k, words), fillValue(x, words)]));
  return v;
};

// One request, whole: the only place where one is made from what a plan says.
export function build(step, words, session) {
  const [, method, path] = SEND.exec(step.send);
  const filled = fillText(path, words, encodeURIComponent);
  checkPath(filled);
  // Cut short, as a line that broke off: the one body here that is no JSON.
  const body = step.broken ? '{"a":' : step.json !== undefined ? JSON.stringify(fillValue(step.json, words)) : step.form !== undefined ? new URLSearchParams(fillValue(step.form, words)).toString() : undefined;
  if (body !== undefined && Buffer.byteLength(body) > LIMITS.body) no('the body is too large');
  return { method, path: filled, body, type: step.form !== undefined ? 'application/x-www-form-urlencoded' : 'application/json', session };
}

const LOOPBACK = new Set(['127.0.0.1', '::1']);
// To the copy and nowhere else. A redirect comes back as the answer it is. No answer is status 0.
export function send(base, { method, path, body, type, session }, ms = LIMITS.requestMs) {
  const url = new URL(base);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK.has(host) || url.protocol !== 'http:' || !url.port) throw new Error('the app is not on this machine');
  return new Promise((done) => {
    const began = Date.now();
    let over = false;
    const finish = (r) => { if (over) return; over = true; clearTimeout(timer); done({ ms: Date.now() - began, ...r }); };
    const req = request({ host, port: url.port, method, path, agent: false, headers: { host: url.host, 'user-agent': 'trimates', accept: 'application/json, text/html;q=0.9, */*;q=0.1', ...(body === undefined ? {} : { 'content-type': type, 'content-length': Buffer.byteLength(body) }), ...(session?.cookie ? { cookie: session.cookie } : {}), ...(session?.bearer ? { authorization: `Bearer ${session.bearer}` } : {}) } }, (res) => {
      const parts = [];
      let size = 0;
      const end = () => finish({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8').slice(0, LIMITS.answer), to: String(res.headers.location ?? ''), headers: res.headers, cookies: (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).filter((c) => /^[^=\s]+=[^\s]+$/.test(c)) });
      res.on('data', (d) => { size += d.length; parts.push(d); if (size > LIMITS.answer) res.destroy(); });
      res.on('end', end);
      res.on('close', end);
      res.on('error', end);
    });
    const timer = setTimeout(() => { req.destroy(); finish({ status: 0, text: '', to: '', headers: {}, cookies: [], late: true }); }, ms);
    req.on('error', () => finish({ status: 0, text: '', to: '', headers: {}, cookies: [] }));
    req.end(body);
  });
}

export const newMark = () => `${MARK}${randomBytes(9).toString('hex')}`;

const ok = (r) => r.status >= 200 && r.status < 300;
const toSignIn = (r) => r.status >= 300 && r.status < 400 && /(?:log|sign)[-_]?in|auth/i.test(r.to);
// Turned away. Too many requests, and an error of the app's, say nothing of who may.
const turnedAway = (r) => [401, 403, 404, 410].includes(r.status) || toSignIn(r);
const stopped = (r) => r.status === 429 || r.status === 423;
const signedIn = (r) => ok(r) || (r.status >= 300 && r.status < 400 && r.cookies.length > 0 && !/error|fail|invalid/i.test(r.to));
const json = (r) => { try { return JSON.parse(r.text); } catch { return undefined; } };
export const at = (value, pointer) => pointer.split('/').slice(1).reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), value);
// An address nobody comes upon by counting: a link of that kind may be meant for whoever holds it.
const unguessable = (v) => typeof v === 'string' && v.length >= 12 && !/^\d+$/.test(v);

// An answer without what differs from one time to the next, or was sent by the plan itself.
export function told(r, words) {
  let text = json(r) === undefined ? r.text : JSON.stringify(json(r));
  for (const v of [...words.values()].map(String).filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) text = text.replaceAll(v, '*');
  return `${r.status} ${text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '#').replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '#').replace(/\b(?=\w*\d)[\w-]{16,}\b/g, '#').replace(/\d+/g, '#').replace(/\s+/g, ' ')}`;
}

class NoAnswer extends Error {
  constructor(kind, why) { super(why); this.kind = kind; }
}
const none = (kind, why) => { throw new NoAnswer(kind, why); };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listens = (url) => new Promise((done) => {
  const u = new URL(url);
  const c = connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) });
  c.setTimeout(1000, () => { c.destroy(); done(true); });
  c.on('connect', () => { c.destroy(); done(true); });
  c.on('error', () => done(false));
});

// Which socket listens there, by its number in the kernel: another number is another start of the app, however short it
// was away. Undefined where there is no /proc to read.
export function socketOf(url, read = (f) => readFileSync(f, 'utf8')) {
  const port = Number(new URL(url).port).toString(16).toUpperCase().padStart(4, '0');
  const found = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap((f) => {
    try {
      return read(f).split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c[1]?.endsWith(`:${port}`) && c[3] === '0A').map((c) => c[9]);
    } catch {
      return [];
    }
  });
  return found.length ? found.sort().join() : undefined;
}

// One copy, its people and what is left of the time and the requests.
export function copyOf({ url, people = {}, production = false, now = Date.now, watchMs = 3000, downMs = 20_000, socket = socketOf }) {
  return { url, people, production, now, watchMs, downMs, socket, began: now(), sent: 0 };
}

async function runPart(part, copy) {
  const words = new Map();
  const p = copy.people;
  for (const w of ['A', 'B']) if (p[w]) for (const f of ['email', 'user', 'phone', 'digits', 'name', 'password']) words.set(`${w}.${f}`, f === 'digits' ? p[w].is.phone.replace(/\D/g, '').slice(-10) : p[w].is[f]);
  if (p.owner?.is.password) words.set('owner.password', p.owner.is.password);
  const other = person('n');
  for (const [k, v] of [['mark', newMark()], ['mark2', newMark()], ['wrong', `Zz9!${randomBytes(8).toString('hex')}`], ['none.email', other.email], ['none.user', other.user], ['none.phone', '+15555550199'], ['none.digits', '5555550199']]) words.set(k, v);
  const until = copy.now() + LIMITS.planMs;
  const wrote = [];
  const by = new Map(part.steps.map((s) => [s.id, s]));
  let left = LIMITS.requests;
  const go = async (step, as = step.by) => {
    if (copy.now() > until || copy.now() - copy.began > LIMITS.allMs || left-- <= 0) none('stopped', 'its time or its requests were used up');
    if (as !== 'nobody' && !p[as]?.session) none('no-sign-in', p.why ?? 'nobody could sign in');
    const r = await send(copy.url, build(step, words, as === 'nobody' ? undefined : p[as].session));
    copy.sent++;
    wrote.push({ id: step.id, as, send: step.send, status: r.status });
    for (const [k, where] of Object.entries(step.keep ?? {})) { const v = at(json(r), where); if (typeof v === 'string' ? v.length > 0 && v.length <= 200 : Number.isFinite(v)) words.set(k, v); }
    return r;
  };
  const has = (r, w) => r.text.includes(String(words.get(w)));
  const need = (yes, why) => yes || none('control-failed', why);
  const { ask } = part;
  const named = new Set(Object.values(ask).filter((v) => typeof v === 'string' && by.has(v)));
  // What prepares the question, in the order it was written, up to the first step that is asked about.
  const prepare = async () => { for (const s of part.steps) { if (named.has(s.id)) continue; const r = await go(s); need(ok(r) || (r.status >= 300 && r.status < 400 && !toSignIn(r)), `${s.send} was answered ${r.status || 'nothing'}`); } };
  const step = (k) => by.get(ask[k]);
  try {
    const got = await JUDGE[part.kind]({ part, ask, step, by, go, has, need, prepare, words, copy, people: p });
    return { ...got, sent: wrote };
  } catch (error) {
    if (error instanceof NoAnswer) return { state: 'none', kind: error.kind, why: error.message, sent: wrote };
    if (error instanceof Refused) return { state: 'none', kind: 'control-failed', why: error.message, sent: wrote };
    throw error;
  }
}

const sets = (v, name, want) => v !== null && typeof v === 'object' && Object.entries(v).some(([k, x]) => (k === name && same(x, want)) || sets(x, name, want));

const JUDGE = {
  async reaches({ step, go, has, need, prepare, words, by, ask, people: p }) {
    const [own, other] = [step('own'), step('other')];
    await prepare();
    const mine = await go(own);
    need(ok(mine) && has(mine, 'mark'), `${own.by} did not read back what ${own.by} had written`);
    const line = ask.line === undefined ? undefined : by.get(ask.line);
    // The app's own line: what it does not show this sender elsewhere, and shows the one who wrote it.
    const drawn = async () => {
      // A seed's second account can be its administrator.
      if (!line || (other.by === 'B' && p.way === 'seed')) return false;
      const theirs = await go(line);
      if (!(turnedAway(theirs) || (ok(theirs) && !has(theirs, 'mark')))) return false;
      const ours = await go(line, own.by);
      return ok(ours) && has(ours, 'mark');
    };
    const how = other.send.startsWith('GET ') ? 'read' : other.send.startsWith('DELETE ') ? 'delete' : 'change';
    const linked = [...other.send.matchAll(WORD)].some((m) => !FIXED.has(m[1]) && unguessable(words.get(m[1])));
    const kept = await drawn();
    const theirs = await go(other);
    const after = await go(own);
    const facts = { how, by: other.by, own: own.by, ...(linked ? { linked } : {}), line: kept, status: theirs.status };
    if (how === 'read') {
      if (ok(theirs) && has(theirs, 'mark')) {
        // What the app shows to people with no account at all, it may mean to.
        const anyone = await go(other, 'nobody');
        const open = ok(anyone) && has(anyone, 'mark');
        return { state: kept && !linked && !open ? 'held' : 'seen', facts: { ...facts, open } };
      }
      need(ok(after) && has(after, 'mark'), 'what had been written was gone before the end');
      const alike = other.send === own.send;
      return turnedAway(theirs) || (alike && ok(theirs)) ? { state: 'refuted', facts } : none('control-failed', `the other's request was answered ${theirs.status || 'nothing'}`);
    }
    const done = how === 'delete' ? [404, 410].includes(after.status) || (ok(after) && !has(after, 'mark')) : ok(after) && has(after, 'mark2');
    if (done) return { state: kept ? 'held' : 'seen', facts };
    need(ok(after) && has(after, 'mark'), 'what had been written was gone before the end');
    need(turnedAway(theirs), `the other's request was answered ${theirs.status || 'nothing'}`);
    // The same request by the one who may has to work, or its being turned away says nothing.
    words.set('mark2', newMark());
    need(ok(await go(other, own.by)), `the same request by ${own.by} did not work either`);
    const last = await go(own);
    need(how === 'delete' ? [404, 410].includes(last.status) || (ok(last) && !has(last, 'mark')) : ok(last) && has(last, 'mark2'), `the same request by ${own.by} changed nothing`);
    return { state: 'refuted', facts };
  },

  async tells({ step, go, need, prepare, words }) {
    await prepare();
    const [known, unknown, right] = [step('known'), step('unknown'), step('right')];
    const [k1, u1, u2, k2] = [await go(known), await go(unknown), await go(unknown), await go(known)];
    need([k1, u1, u2, k2].every((r) => r.status && r.status < 500 && !stopped(r)), 'the app stopped answering them alike');
    need(signedIn(await go(right)), 'the right sign-in did not work');
    const [a, b, c, d] = [k1, u1, u2, k2].map((r) => told(r, words));
    need(a === d && b === c, 'the same request was not answered the same twice');
    return { state: a === b ? 'refuted' : 'held', facts: { known: k1.status, unknown: u1.status, words: k1.status === u1.status } };
  },

  async limit({ ask, step, by, go, need, prepare, copy }) {
    const [wrong, right] = [step('wrong'), step('right')];
    await prepare();
    need(signedIn(await go(right)), 'the right sign-in did not work before');
    const began = copy.now();
    let first;
    let at = 0;
    for (let i = 1; i <= ask.times && !at; i++) {
      const r = await go(wrong);
      need(r.status && r.status < 500 && !signedIn(r), `the wrong one was answered ${r.status || 'nothing'}`);
      first ??= r.status;
      if (stopped(r) || r.status !== first) at = i;
    }
    const facts = { want: ask.want, times: at || ask.times, ms: copy.now() - began, status: first, ...(at ? { at } : {}) };
    const after = await go(right);
    if (ask.want === 'none') return { state: at || !signedIn(after) ? 'refuted' : 'held', facts };
    if (ask.want === 'locks') {
      if (signedIn(after)) return { state: 'refuted', facts };
      need(signedIn(await go(by.get(ask.other))), 'another account was turned away as well, so it was the address and not the account');
      return { state: 'held', facts };
    }
    need(at && !signedIn(after), 'the app did not stop the wrong ones, so there was nothing to go round');
    const round = await go(by.get(ask.round));
    return { state: signedIn(round) ? 'held' : 'refuted', facts };
  },

  async breaks({ step, go, need, prepare, copy }) {
    const [plainOne, odd, still] = [step('plain'), step('odd'), step('still')];
    await prepare();
    need(ok(await go(plainOne)), 'the ordinary request did not work');
    const once = async () => {
      const before = await go(still);
      need(before.status && before.status < 500, 'the app did not answer before');
      const was = copy.socket(copy.url);
      const r = await go(odd);
      let down = false;
      for (const end = copy.now() + copy.watchMs; copy.now() < end && !down; await sleep(40)) down = !(await listens(copy.url)) || (was !== undefined && copy.socket(copy.url) !== was);
      let up = !down;
      for (const end = copy.now() + copy.downMs; !up && copy.now() < end; await sleep(250)) up = (await listens(copy.url)) && Boolean((await send(copy.url, build(still, new Map()))).status);
      return { r, down, up };
    };
    const first = await once();
    const { r, down, up } = first;
    const facts = { status: r.status, ...(down ? { down, up } : {}) };
    if (down && !up) return { state: 'held', facts };
    if (down) {
      // Something starts it again. Twice in a row, with no answer to either, it was the request.
      const second = await once();
      return { state: !r.status && !second.r.status && second.down ? 'held' : 'seen', facts };
    }
    const after = await go(still);
    if (!after.status) return { state: 'held', facts: { ...facts, silent: true } };
    if (r.status >= 500 || !r.status) return { state: 'seen', facts };
    need(!stopped(r) && !turnedAway(r), `the odd request was answered ${r.status}`);
    return { state: 'refuted', facts };
  },

  async shows({ ask, step, go, need, prepare, words, copy }) {
    await prepare();
    const s = step('step');
    const r = await go(s);
    need(r.status && !stopped(r), `it was answered ${r.status || 'nothing'}`);
    const facts = { status: r.status, by: s.by, ...(ask.pattern ? { pattern: ask.pattern } : {}) };
    if (ask.status) return { state: r.status === ask.status ? 'seen' : 'refuted', facts };
    if (ask.pattern) {
      // Frameworks show where an error came from in development, and this copy may not run as production does.
      if (PATTERNS[ask.pattern].test(r.text)) return { state: ask.pattern === 'hash' || copy.production ? 'held' : 'seen', facts };
      need(ask.pattern === 'hash' || copy.production || r.status >= 400, 'the copy does not run as production does');
      need(ask.pattern === 'hash' ? ok(r) : r.status >= 400 && !turnedAway(r), `it was answered ${r.status}, which is not the answer asked about`);
      return { state: 'refuted', facts };
    }
    // A header is asked of any answer; what one holds, of one that worked.
    if (ask.header === undefined) need(ok(r), `it was answered ${r.status}`);
    if (ask.field) {
      const v = at(json(r), ask.field);
      const there = v !== undefined && v !== null && v !== '';
      // A password, or its hash, belongs in no answer; whether anything else does, a person knows.
      const secret = typeof v === 'string' && (PATTERNS.hash.test(v) || ['A', 'B'].some((w) => v === words.get(`${w}.password`)));
      return { state: !there ? 'refuted' : secret ? 'held' : 'seen', facts };
    }
    const said = ask.header === undefined ? r.text : [r.headers[ask.header] ?? []].flat().join(', ');
    const there = said.toLowerCase().includes((ask.has ?? ask.lacks).toLowerCase());
    return { state: there === (ask.has !== undefined) ? 'seen' : 'refuted', facts };
  },

  async keeps({ part, ask, step, by, go, need, prepare, words }) {
    const read = step('read');
    const door = ask.opens === undefined ? undefined : by.get(ask.opens);
    if (door) need(turnedAway(await go(door)), 'what it is said to open was open before');
    await prepare();
    const r = await go(read);
    need(ok(r), `reading it back was answered ${r.status || 'nothing'}`);
    const v = at(json(r), ask.at);
    const want = fillValue(ask.want, words);
    if (v === undefined && want !== null) none('not-expressible', 'the answer has nothing at that place');
    const is = same(v ?? null, want);
    if (!is) return { state: 'refuted', facts: { by: read.by } };
    const opened = door ? ok(await go(door)) : false;
    // People may choose to be a seller, or to have finished the first steps, and doors open. Nobody may choose to be the
    // administrator.
    const name = ask.at.split('/').at(-1);
    const chose = part.steps.some((s) => s.by === read.by && s.json !== undefined && sets(s.json, name, ask.want));
    const admin = /admin|superuser|staff/i.test(typeof want === 'string' ? want : want === true ? name : '');
    return { state: opened && chose && admin && read.by !== 'owner' ? 'held' : 'seen', facts: { by: read.by, ...(door ? { opened } : {}) } };
  },
};

// Limits last, since they can shut an account or an address for the rest; before them what may end the app.
const LAST = { breaks: 1, limit: 2 };
export async function runPlans(plans, copy) {
  const out = plans.map((p) => ({ id: p.id, parts: p.parts.map(() => undefined) }));
  const order = plans.flatMap((p, i) => p.parts.map((part, j) => ({ i, j, part }))).sort((a, b) => (LAST[a.part.kind] ?? 0) - (LAST[b.part.kind] ?? 0));
  for (const { i, j, part } of order) {
    out[i].parts[j] = (await listens(copy.url)) ? await runPart(part, copy) : { state: 'none', kind: 'stopped', why: 'the app was no longer running', sent: [] };
  }
  return out;
}

const withMe = (s, me, i) => JSON.parse(JSON.stringify(s).replace(ME, (_, f) => (f === 'digits' ? me.phone.replace(/\D/g, '').slice(-10) : me[f])).replace(TWO, (_, a, b) => [a, b][i]));
const isOf = (p) => ({ email: p.email, user: p.user ?? p.email, phone: p.phone ?? '+15555550123', name: p.name ?? 'Pat Tester', password: p.password });
// The people of this copy: by the way the plan says, else by the names of the routes.
export async function peopleOf(url, how, input, env = {}) {
  const enter = async (s, words = new Map()) => {
    const r = await send(url, build({ id: 'x', by: 'nobody', ...s }, words));
    const token = tokenIn(json(r));
    if (!signedIn(r)) return { why: `${s.send} was answered ${r.status || 'nothing'}` };
    return r.cookies.length || token ? { session: { ...(r.cookies.length ? { cookie: r.cookies.join('; ') } : {}), ...(token ? { bearer: token.value } : {}) } } : { why: `${s.send} gave nothing that signs in` };
  };
  const out = {};
  if (how?.signUp) {
    for (const [i, w] of ['A', 'B'].entries()) {
      const is = { ...isOf(person(w.toLowerCase())), phone: `+1555555${String(1000 + Number.parseInt(randomBytes(2).toString('hex'), 16) % 4000 + i * 4000)}` };
      const up = await send(url, build({ id: 'x', by: 'nobody', ...withMe(how.signUp, is, i) }, new Map()));
      const e = await enter(withMe(how.signIn, is, i));
      if (e.session) out[w] = { is, session: e.session };
      else out.why ??= ok(up) ? e.why : `${how.signUp.send} was answered ${up.status || 'nothing'}`;
    }
  }
  if (!out.A && input) {
    const got = await accounts({ url, dir: '/srv/app', ...input });
    out.way = got.said.way;
    for (const [i, f] of (got.two ?? []).entries()) out['AB'[i]] = { is: isOf(f.p), session: f.session };
    if (!got.two?.length) out.why ??= got.said.why;
  }
  if (how?.owner) {
    const words = new Map(Object.entries(env).map(([k, v]) => [`setting:${k}`, v]));
    const e = await enter(how.owner, words).catch((error) => ({ why: error.message }));
    const body = how.owner.json ?? how.owner.form ?? {};
    const pass = Object.keys(body).find((k) => /pass/i.test(k));
    if (e.session) out.owner = { is: pass ? { password: fillValue(body[pass], words) } : {}, session: e.session };
    else out.why ??= `the seed's own account: ${e.why}`;
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , live, out] = process.argv;
  const r = JSON.parse(readFileSync(live, 'utf8'));
  const { plans, routes, accounts: input } = r.plans;
  let result = { format: 'trimates-plans/1', plans: [], why: 'the trying broke off' };
  try {
    // Checked on the Mac before the VM was made, and here again, where the requests are sent.
    const good = plans.slice(0, LIMITS.plans).filter((p) => checkPlan(p, routes) === undefined);
    const how = Object.assign({}, ...good.map((p) => p.people ?? {}));
    const people = await peopleOf(r.url, how, input, r.env);
    result = { format: 'trimates-plans/1', plans: await runPlans(good, copyOf({ url: r.url, people, production: r.env?.NODE_ENV === 'production' })) };
  } catch (error) {
    process.stderr.write(`plan: ${error.message}\n`);
  }
  writeFileSync(out, JSON.stringify(result));
}
