// A claim about the app, tried on the running copy:
//   node plan.mjs <recipe.live.json> <result>
// A model writes the plan: which requests, who sends each, and what is asked of the answers. This program decides the
// rest. It used to be that nothing a model writes can become a request. What stands in its place: nothing a model writes
// chooses where a request goes, or as whom. Every plan passes checkPlan, and every request is built by build, or by ask
// from a form of the app's own page, and sent by send alone: to the address the app was found at, on this machine,
// following no redirect, with no header of the plan's.
// The marks, accounts and passwords are made here, and the plan names them only by a word in braces.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';
import { accounts, originsIn, person, tokenIn } from './accounts.mjs';
import { asFile, fileFault, holdsOf, leaves, makeFile, multipart, ORDINARY, PAGES, runsAsPage, scriptOf, SIZE } from './files.mjs';
import { checkForm, formOf, jar, letsIn, onForm } from './forms.mjs';
import { isHashOf } from './hashes.mjs';
import { checkLasts, lasts, NEW } from './lasts.mjs';
import { checkRestart, isRestart, JUDGE as RESTARTS, KINDS as RESTART_KINDS, restarter } from './restart.mjs';
import { checkHears, checkSocketStep, hears, onSocket, socketsOf } from './socket.mjs';
import { checkConfirm, checkMail, LINK, mailbox, mailKept, mailWords, withMail } from './mail.mjs';

export const LIMITS = { plans: 12, parts: 4, steps: 8, files: 3, requests: 120, repeats: 40, kept: 8192, body: 1024 * 1024, answer: 1024 * 1024, requestMs: 15_000, planMs: 60_000, restartMs: 4 * 60_000, allMs: 8 * 60_000 };
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const WHO = new Set(['nobody', 'A', 'B', 'owner']);
const ID = /^[a-z][a-z0-9]{0,19}$/;
const POINTER = /^(?:\/[\w$.@-]{1,60}){1,8}$/;
const FIXED = new Set(['owner.password', 'mark', 'mark2', 'filename', 'wrong', 'none.email', 'none.user', 'none.phone', 'none.digits', ...['A', 'B'].flatMap((p) => ['email', 'user', 'phone', 'digits', 'name', 'password'].map((f) => `${p}.${f}`))]);
const WORD = /\{([A-Za-z][\w.:]{0,60})\}/g;
const BIG = /^\{big:(\d{1,7})\}$/;
const MARK = 'tmk';
const EXAMPLE = /^(?:[\w-]+\.)*(?:example\.(?:com|org|net)|[\w-]+\.(?:example|invalid|test))$/i;

class Refused extends Error {}
const no = (why) => { throw new Refused(why); };
const loose = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const only = (o, keys, where) => { for (const k of Object.keys(o)) if (!keys.includes(k)) no(`${where} holds ${JSON.stringify(k.slice(0, 40))}, which no plan has`); };

// Two slashes and nothing else name no host. Many an app ends on them, where it reads the address of a request.
export const SLASHES = '//';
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
// An app decodes a letter in a path before it looks for the route, and what guards the route may not.
const lettersOf = (path) => path.replace(/%([0-9a-f]{2})/gi, (all, h) => { const c = String.fromCharCode(Number.parseInt(h, 16)); return /[\w-]/.test(c) ? c : all; });
const isRoute = (path, route) => {
  const [p, r] = [lettersOf(path.split('?')[0]), route].map((x) => x.replace(/(.)\/+$/, '$1').split('/'));
  for (const [i, seg] of r.entries()) {
    if (/^\*|^\[\.\.\.|^:\w+\*$/.test(seg)) return p.length >= i;
    if (p[i] === undefined || !(/^[:{[]/.test(seg) || seg === p[i])) return false;
  }
  return p.length === r.length;
};
const SEND = /^(GET|POST|PUT|PATCH|DELETE) (\S+)$/;
export const routeOf = (send, routes) => routes.find((r) => { const [m, p] = r.split(' '); const s = SEND.exec(send); return s && s[1] === m && isRoute(s[2], p); });

// What a step sends, as written, with the marks its files bring along.
const text = (s) => JSON.stringify([s.send, s.json, s.form, s.files, Object.values(s.files ?? {}).map(holdsOf)]);
// Beside JSON a file is a text in it, where {dataurl:photo} or {base64:photo} stands; else the body is a form with files.
function checkFiles(s, where) {
  if (!plain(s.files) || !Object.keys(s.files).length || Object.keys(s.files).length > LIMITS.files) no(`${where} sends 1 to ${LIMITS.files} files, each by the name of its field`);
  for (const [k, f] of Object.entries(s.files)) {
    if (!/^[\w.[\]-]{1,60}$/.test(k) || k.includes(MARK)) no(`${where} has a file in a field of no plain name`);
    const fault = fileFault(f);
    if (fault) no(`${where}: the file in ${k} ${fault}`);
    if (s.json !== undefined && !inJson(k).some((w) => JSON.stringify(s.json).includes(`{${w}}`))) no(`${where}: its JSON says {dataurl:${k}} or {base64:${k}} where the file goes`);
  }
  if (Object.values(s.files).reduce((n, f) => n + (asFile(f).size ?? 0), 0) * (s.json === undefined ? 1 : 4 / 3) > SIZE.most) no(`${where} sends files of more than ${SIZE.most} bytes in all`);
}
const inJson = (field) => [`dataurl:${field}`, `base64:${field}`];

function checkStep(s, kept, routes, where, before = []) {
  if (!plain(s)) no(`${where} is no step`);
  if (onSocket(s)) return checkSocketStep(s, before, kept, where, { no, only, plain, checkPath, checkText, checkValue, WHO, ID, WORD });
  if (onForm(s)) {
    checkForm(s, kept, where, { no, only, plain, checkPath, checkText, checkValue, WHO, ID, WORD });
    return checkMail(s, no, where);
  }
  only(s, ['id', 'by', 'send', 'json', 'form', 'files', 'broken', 'keep', 'from'], where);
  if (s.from !== undefined && s.from !== 'another') no(`${where}: from is another or left out`);
  if (!ID.test(s.id ?? '')) no(`${where} has no short name`);
  if (!WHO.has(s.by)) no(`${where} is sent by nobody, A, B or owner`);
  const m = SEND.exec(s.send ?? '');
  if (!m || !METHODS.has(m[1])) no(`${where} sends one of ${[...METHODS].join(', ')} and a path`);
  if (m[2] !== SLASHES || m[1] !== 'GET') checkPath(m[2].replace(LINK, '/x').replace(WORD, 'x'));
  checkText(m[2], kept, where);
  // A page or a file is asked for by a plain GET, whether or not a route of the code's says so.
  if (m[1] !== 'GET' && !routeOf(s.send, routes)) no(`${where} is sent to ${m[1]} ${m[2].slice(0, 80)}, which is none of the app's routes`);
  if ([s.json, s.form, s.broken].filter((b) => b !== undefined).length > 1 || (s.broken && s.files !== undefined)) no(`${where} has two bodies`);
  if (s.broken !== undefined && s.broken !== true) no(`${where}: broken is true or left out`);
  if (m[1] === 'GET' && (s.json !== undefined || s.form !== undefined || s.files !== undefined || s.broken)) no(`${where} is a GET with a body`);
  if (s.files !== undefined) checkFiles(s, where);
  const inBody = s.json !== undefined && s.files ? new Set([...kept, ...Object.keys(s.files).flatMap(inJson)]) : kept;
  if (s.json !== undefined) checkValue(s.json, inBody, where);
  if (s.form !== undefined) { if (!plain(s.form) || Object.values(s.form).some((v) => typeof v !== 'string')) no(`${where} has a form of plain texts`); checkValue(s.form, kept, where); }
  checkMail(s, no, where);
  checkText(JSON.stringify([s.json, s.form]).replace(/"\{big:\d{1,7}\}"/g, '""'), inBody, where);
  if (s.keep !== undefined) {
    if (!plain(s.keep) || Object.keys(s.keep).length > 5) no(`${where} keeps at most five values, each by where it is in the answer`);
    for (const [k, at] of Object.entries(s.keep)) {
      if (!ID.test(k) || FIXED.has(k) || !POINTER.test(at)) no(`${where} keeps ${JSON.stringify(k.slice(0, 30))} from no place such as /id`);
      kept.add(k);
    }
  }
  return undefined;
}

// What each kind asks: which steps it needs, by name, and what else it may say.
const KINDS = {
  reaches: { steps: ['own', 'other'], may: ['line'] },
  tells: { steps: ['known', 'unknown', 'right'], may: [] },
  limit: { steps: ['wrong', 'right'], may: ['want', 'round', 'other'] },
  breaks: { steps: ['plain', 'odd', 'still'], may: ['other'] },
  shows: { steps: ['step'], may: ['has', 'lacks', 'field', 'pattern', 'status', 'header', 'page'] },
  keeps: { steps: ['read'], may: ['at', 'want', 'opens'] },
  ...RESTART_KINDS,
  takes: { steps: ['plain', 'odd'], may: ['back', 'out'] },
  lasts: { steps: ['door', 'ends'], may: ['all'] },
  hears: { steps: ['heard', 'does'], may: ['may', 'event', 'holds', 'want', 'many', 'ends', 'later', 'door'] },
};
const HASHES = /\$(?:2[aby]|argon2(?:id|i|d)|scrypt)\$[^\s"'<>\\]{20,200}|pbkdf2[_:$-]sha\d[^\s"'<>\\]{20,200}/g;
export const PATTERNS = {
  hash: /\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}|\$argon2(?:id|i|d)\$(?:v=\d+\$)?[^$\s]{3,60}\$[A-Za-z0-9+/=]{8,}\$[A-Za-z0-9+/=]{20,}|\$scrypt\$[^$\s]{3,60}\$[A-Za-z0-9+/=]{8,}\$[A-Za-z0-9+/=]{20,}|pbkdf2[_:$-]sha\d+[^\s"'<>\\]{20,}/,
  stack: /\bat [^\n]{0,200}\(?(?:\/|file:\/\/|node:)[^\s)]{1,300}:\d+:\d+\)?/,
  sql: /\b(?:relation|column) "[^"\n]{1,80}" (?:of relation "[^"\n]{1,80}" )?does not exist|\bviolates (?:unique|foreign key|not-null|check) constraint\b|\binvalid input syntax for type \w+|\b(?:UNIQUE|NOT NULL|FOREIGN KEY|CHECK) constraint failed\b|You have an error in your SQL syntax|near "[^"\n]{0,80}": syntax error|\bsyntax error at or near "|\bno such (?:column|table): \S|Unknown column '[^'\n]{1,80}' in |Duplicate entry '[^'\n]{0,200}' for key|Invalid `[\w.]*prisma\.|SQLITE_(?:ERROR|CONSTRAINT)|ER_[A-Z_]{4,40}\b|\bE11000 duplicate key/,
};
// Words an app would hardly choose for itself. That a column is missing, an importer says of a person's file too.
const SURE_SQL = /\bviolates (?:unique|foreign key|not-null|check) constraint\b|\b(?:UNIQUE|NOT NULL|FOREIGN KEY) constraint failed: \w+\.\w+|You have an error in your SQL syntax|\bsyntax error at or near "|Unknown column '[^'\n]{1,80}' in '|Duplicate entry '[^'\n]{0,200}' for key '|SQLITE_(?:ERROR|CONSTRAINT)|ER_[A-Z_]{4,40}\b|\bE11000 duplicate key/;
// Something kept in a form the patterns do not know: then that none was found says little.
const HASHLIKE = /\b[0-9a-f]{40,}\b|"\w*(?:pass|pwd|hash|salt|digest)\w*"\s*:/i;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NUMBER = /^-?\d{1,15}(?:\.\d{1,10})?$/;

const pathOf = (s) => (s.send.split(' ')[1] ?? '').split('?')[0].replace(/(.)\/+$/, '$1');
// The list a request takes one thing out of: /notes of /notes/{note} and of /notes?id={note}. That a person's own list
// leaves a post out says nothing of a page elsewhere where everyone may read it.
const listOf = (s) => { const [path] = s.send.split(' ')[1].split('?'); const i = path.search(/\/[^/]*\{/); return (i < 0 ? path : path.slice(0, i)).replace(/(.)\/+$/, '$1'); };

const pagesOf = (part) => part.steps.flatMap((s) => Object.values(s.files ?? {})).map(asFile).filter((f) => PAGES.includes(f.kind));

function checkPart(part, routes, kept0, where) {
  if (!plain(part)) no(`${where} is no part`);
  only(part, ['kind', 'steps', 'ask', 'with'], where);
  const kind = Object.hasOwn(KINDS, part.kind) ? KINDS[part.kind] : no(`${where} is one of ${Object.keys(KINDS).join(', ')}`);
  if (!Array.isArray(part.steps) || !part.steps.length || part.steps.length > LIMITS.steps) no(`${where} has 1 to ${LIMITS.steps} steps`);
  const kept = new Set([...kept0, ...mailKept(part.kind), ...(part.kind === 'lasts' ? [NEW] : [])]);
  part.steps.forEach((s, i) => checkStep(s, kept, routes, `${where}, step ${i + 1}`, part.steps.slice(0, i)));
  if (part.steps.some(onSocket) && !['hears', 'breaks'].includes(part.kind)) no(`${where}: a socket is for hears and breaks`);
  const by = new Map(part.steps.map((s) => [s.id, s]));
  if (by.size !== part.steps.length) no(`${where} names two steps alike`);
  const ask = plain(part.ask) ? part.ask : no(`${where} asks nothing`);
  only(ask, [...kind.steps, ...kind.may], `${where}, ask`);
  for (const k of kind.steps) if (!by.has(ask[k])) no(`${where}: ${k} names no step`);
  const step = (k) => by.get(ask[k]);
  if (isRestart(part) || part.with !== undefined) checkRestart(part, by, where, { no, plain, pointer: POINTER, text });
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
  // A sign-in that works elsewhere says nothing of whether this form was taken at all.
  if (['tells', 'limit'].includes(part.kind)) for (const s of kind.steps.map(step)) if ((onForm(s) || onForm(step('right'))) && s.send !== step('right').send) no(`${where}: the wrong sign-in and the right one are forms of the same page`);
  if (part.kind === 'lasts') checkLasts(part, by, where, { no, text });
  if (part.kind === 'tells') {
    const [known, unknown] = [step('known'), step('unknown')];
    const made = (s) => JSON.parse(text(s).replace(/\{A\.(email|user|phone|digits)\}/g, '{none.$1}'));
    if (known.by !== 'nobody' || unknown.by !== 'nobody' || !/\{A\.(?:email|user|phone|digits)\}/.test(text(known)) || !same(made(known), JSON.parse(text(unknown)))) no(`${where}: known and unknown are one request by nobody, with {A.…} in one and {none.…} in the other`);
    if (/\{A\.password\}/.test(text(known))) no(`${where}: known holds a wrong password, or it is a sign-in like any other`);
  }
  if (part.kind === 'limit') {
    if (!['none', 'round', 'locks'].includes(ask.want)) no(`${where}: want is none, round or locks`);
    const right = (s) => s?.by === 'nobody' && /\{(?:[AB]|owner)\.password\}/.test(text(s));
    if (step('wrong').by !== 'nobody' || !right(step('right'))) no(`${where}: wrong and right are sent by nobody, and right holds {A.password} or {owner.password}`);
    // Some apps count the same wrong password sent again once: each has to be a new one.
    if (!/\{wrong\}/.test(text(step('wrong')))) no(`${where}: wrong holds {wrong}, which is another each time`);
    if (ask.want === 'locks' && !(right(by.get(ask.other)) && /\{B\.password\}/.test(text(by.get(ask.other))))) no(`${where}: other is the right sign-in of B, to tell the account from the address`);
    if (ask.want === 'round' && !(right(by.get(ask.round)) && by.get(ask.round) !== step('right'))) no(`${where}: round is the same right sign-in written another way`);
    const whose = (s) => [...new Set([...text(s).matchAll(/\{(A|B|owner)\./g)].map((m) => m[1]))].join();
    if (ask.want === 'round' && whose(by.get(ask.round)) !== whose(step('right'))) no(`${where}: round is for the same account as right`);
    if (same([step('wrong').send, step('wrong').json, step('wrong').form], [step('right').send, step('right').json, step('right').form])) no(`${where}: wrong and right are two requests`);
  }
  const bare = (s) => /^(?:GET|OPEN) \/\/$/.test(s.send);
  if (part.steps.some((s) => bare(s) && !(part.kind === 'breaks' && s === step('odd')))) no(`${where}: a path starts with one slash; two alone are for odd in breaks`);
  if (part.kind === 'breaks') {
    // An app may have a way to stop it that is meant for its owner.
    if (step('plain').by !== step('odd').by || (pathOf(step('plain')) !== pathOf(step('odd')) && !bare(step('odd'))) || step('plain').send.split(' ')[0] !== step('odd').send.split(' ')[0]) no(`${where}: plain and odd are one request by one sender, with another value`);
    if (onSocket(step('still')) || onForm(step('still')) || step('plain').on !== step('odd').on) no(`${where}: plain and odd are said on one socket, and still is a request`);
    const other = by.get(ask.other);
    if (ask.other !== undefined && (!other || !onSocket(step('odd')) || !/^(?:EMIT|MESSAGE)/.test(other.send) || other.on === step('odd').on)) no(`${where}: other is a message on another socket than odd, whose answer shows that the app still serves others`);
  }
  if (part.kind === 'hears') checkHears(part, kept, by, where, { no });
  if (part.kind === 'shows') {
    const asks = ['has', 'lacks', 'field', 'pattern', 'status', 'page'].filter((k) => ask[k] !== undefined);
    // With has or lacks, status says which answer the text is looked for in.
    const text = ask.has !== undefined || ask.lacks !== undefined;
    if (asks.filter((k) => !(text && k === 'status')).length !== 1) no(`${where} asks one thing of the answer`);
    if (ask.page !== undefined && (ask.page !== true || !step('step').send.startsWith('GET ') || !pagesOf(part).length)) no(`${where}: page is true, of a GET, after a step that sends an svg or html file`);
    if (ask.status !== undefined && !(Number.isInteger(ask.status) && ask.status >= 200 && ask.status < 600)) no(`${where}: status is a number such as 500`);
    if (ask.header !== undefined && (!/^[a-z][a-z0-9-]{1,50}$/.test(ask.header) || (ask.has === undefined && ask.lacks === undefined))) no(`${where}: header is the name of one, in small letters, with has or lacks`);
    if (ask.field !== undefined && !POINTER.test(ask.field)) no(`${where}: field is a place such as /user/password`);
    if (ask.pattern !== undefined && !Object.hasOwn(PATTERNS, ask.pattern)) no(`${where}: pattern is one of ${Object.keys(PATTERNS).join(', ')}`);
    for (const k of ['has', 'lacks']) if (ask[k] !== undefined && (typeof ask[k] !== 'string' || ask[k].length < (ask.header === undefined ? 2 : 1) || ask[k].length > 200)) no(`${where}: ${k} is a text of 2 to 200 characters`); else if (ask[k] !== undefined) checkText(ask[k], kept, where);
  }
  if (part.kind === 'takes') {
    const [one, odd] = [step('plain'), step('odd')];
    const rest = (s) => [s.by, s.send, s.json, s.form, Object.keys(s.files ?? {})];
    if (!one.files || !odd.files || !same(rest(one), rest(odd))) no(`${where}: plain and odd are one request by one sender, and differ only in the file`);
    const fields = Object.keys(odd.files).filter((k) => !same(one.files[k], odd.files[k]));
    const [p, o] = [asFile(one.files[fields[0]]), asFile(odd.files[fields[0]])];
    const ways = fields.length === 1 ? [o.kind !== p.kind, o.size !== undefined, leaves(o)].filter(Boolean).length : 0;
    if (ways !== 1) no(`${where}: odd differs from plain in one thing: another kind, a size, or a name that leaves its folder`);
    if (!ORDINARY.includes(p.kind) || Object.keys(p).some((k) => k !== 'kind')) no(`${where}: plain sends an ordinary file, one of ${ORDINARY.join(', ')}`);
    if (o.size !== undefined && o.size < 2 * SIZE.least) no(`${where}: the size asked about is at least ${2 * SIZE.least}`);
    if (leaves(o) !== (ask.out !== undefined)) no(`${where}: out names a GET of {filename} outside the folder, and goes with a file whose name leaves it`);
    for (const k of ['back', 'out']) if (ask[k] !== undefined) {
      const s = by.get(ask[k]);
      if (!s || !s.send.startsWith('GET ')) no(`${where}: ${k} names a GET`);
      if (k === 'out' && !s.send.includes('{filename}')) no(`${where}: out asks for {filename}`);
      if (part.steps.some((x) => /\{mark\}/.test(JSON.stringify([x.send, x.json, x.form])))) no(`${where}: with ${k}, only the file holds {mark}`);
    }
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
const TWO = /\{two:([\w .@+-]{1,60})\|([\w .@+-]{1,60})(?:\|([\w .@+-]{1,60}))?\}/g;
// What stands in a plan for a value the program fills in, for whoever has to tell it from a value written out.
export const GRAMMAR = { WORD, FIXED, ME, TWO, mailKept, NEW };
// people: how this app signs up and signs in, where the names of its routes do not say it.
function checkPeople(p, routes) {
  if (p === undefined) return;
  if (!plain(p)) no('people is no object');
  only(p, ['signUp', 'signIn', 'confirm', 'owner'], 'people');
  for (const k of ['signUp', 'signIn', 'confirm', 'owner']) if (p[k] !== undefined) {
    const s = p[k];
    if (!plain(s)) no(`people.${k} is no request`);
    only(s, ['send', 'json', 'form', 'press'], `people.${k}`);
    if (s.press !== undefined && !onForm(s)) no(`people.${k}: press is for the form of a page`);
    const cut = JSON.parse(JSON.stringify(s).replace(ME, 'me').replace(TWO, '$1 $2 $3'));
    // The seed's own sign-in, in the project's words or as a setting the copy was given: it is an account of this copy.
    const settings = k === 'confirm' ? new Set(['me.code', 'me.link', 'me.token']) : k === 'owner' ? new Set([...JSON.stringify(s).matchAll(/\{setting:([A-Z][A-Z0-9_]{0,62})\}/g)].map((m) => `setting:${m[1]}`)) : new Set();
    checkStep({ id: 'x', by: 'nobody', ...cut }, settings, routes, `people.${k}`);
    // Nobody has signed up yet, and no mark is written: such a word would be sent as it stands.
    const word = [...JSON.stringify(cut).matchAll(WORD)].find((m) => !settings.has(m[1]));
    if (word) no(`people.${k} holds ${word[0]}, which nothing fills in there${k === 'owner' ? ': write what the project says, or {setting:NAME}' : ''}`);
    if (k === 'confirm') checkConfirm(s, no);
    else if (!s.send.startsWith('POST ') && !onForm(s)) no(`people.${k} is a POST, or the form of a page`);
  }
  if (p.signUp && !p.signIn && !p.confirm) no('people says how to sign up and not how to sign in');
  if (p.confirm && !p.signUp) no('people.confirm comes after a sign-up, and there is none');
}

// The reason a plan is refused, or undefined. routes: the app's own, as METHOD /path.
export function checkPlan(plan, routes) {
  try {
    if (!plain(plan) || JSON.stringify(plan).length > 60_000) no('a plan is one JSON object of at most 60,000 characters');
    only(plan, ['id', 'claim', 'at', 'people', 'parts', 'partly'], 'the plan');
    if (typeof plan.id !== 'string' || !/^[\w.-]{1,40}$/.test(plan.id)) no('the plan has no id');
    if (plan.partly !== undefined && (typeof plan.partly !== 'string' || !plan.partly.trim())) no('partly says in words what of the claim no part tries');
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
  const filled = LINK.test(path) && words.has(path.slice(1, -1)) ? words.get(path.slice(1, -1)) : fillText(path, words, encodeURIComponent);
  if (path !== SLASHES) checkPath(filled);
  const files = Object.fromEntries(Object.entries(step.files ?? {}).map(([k, f]) => [k, makeFile(f, (w) => words.get(w))]));
  if (step.files && step.json === undefined) {
    const boundary = `----trimates${randomBytes(12).toString('hex')}`;
    const body = multipart(fillValue(step.form ?? {}, words), files, boundary);
    if (body.length > LIMITS.body) no('the body is too large');
    return { method, path: filled, body, type: `multipart/form-data; boundary=${boundary}`, session };
  }
  if (step.files) words = new Map([...words, ...Object.entries(files).flatMap(([k, f]) => { const b = f.bytes.toString('base64'); return [[`dataurl:${k}`, `data:${f.type};base64,${b}`], [`base64:${k}`, b]]; })]);
  // Cut short, as a line that broke off: the one body here that is no JSON.
  const body = step.broken ? '{"a":' : step.json !== undefined ? JSON.stringify(fillValue(step.json, words)) : step.form !== undefined ? new URLSearchParams(fillValue(step.form, words)).toString() : undefined;
  if (body !== undefined && Buffer.byteLength(body) > LIMITS.body) no('the body is too large');
  return { method, path: filled, body, type: step.form !== undefined ? 'application/x-www-form-urlencoded' : 'application/json', session, ...(step.from ? { claims: elsewhere() } : {}) };
}

// The address a proxy would name. A plan may ask for one and never says which: these are kept for examples.
const elsewhere = () => `198.51.100.${1 + (randomBytes(1)[0] % 254)}`;
const LOOPBACK = new Set(['127.0.0.1', '::1']);
// To the copy and nowhere else. A redirect comes back as the answer it is. No answer is status 0.
// from: another address of this machine, for an app that shuts out the one that asked.
export function send(base, { method, path, body, type, session, claims = undefined, browser = false }, ms = LIMITS.requestMs, from) {
  const url = new URL(base);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK.has(host) || url.protocol !== 'http:' || !url.port) throw new Error('the app is not on this machine');
  return new Promise((done) => {
    const began = Date.now();
    let over = false;
    const finish = (r) => { if (over) return; over = true; clearTimeout(timer); done({ ms: Date.now() - began, ...r }); };
    const req = request({ host, port: url.port, method, path, agent: false, ...(from ? { localAddress: from } : {}), headers: { host: url.host, 'user-agent': 'trimates', accept: browser ? 'text/html,application/xhtml+xml,*/*;q=0.8' : 'application/json, text/html;q=0.9, */*;q=0.1', ...(browser && body !== undefined ? { origin: url.origin } : {}), ...(claims ? { 'x-forwarded-for': claims, 'x-real-ip': claims } : {}), ...(body === undefined ? {} : { 'content-type': type, 'content-length': Buffer.byteLength(body) }), ...(session?.cookie ? { cookie: session.cookie } : {}), ...(session?.bearer ? { authorization: `Bearer ${session.bearer}` } : {}) } }, (res) => {
      const parts = [];
      let size = 0;
      const local = String(req.socket?.localAddress ?? '').replace(/^::ffff:/, '');
      const end = () => finish({ local, status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8').slice(0, LIMITS.answer), to: String(res.headers.location ?? ''), headers: res.headers, cut: size > LIMITS.answer, cookies: (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).filter((c) => /^[^=\s]+=[^\s]+$/.test(c)) });
      res.on('data', (d) => { size += d.length; parts.push(d); if (size > LIMITS.answer) res.destroy(); });
      res.on('end', end);
      res.on('close', end);
      res.on('error', end);
    });
    const timer = setTimeout(() => { req.destroy(); finish({ status: 0, text: '', to: '', headers: {}, cookies: [], late: true }); }, ms);
    req.on('error', (e) => finish({ status: 0, text: '', to: '', headers: {}, cookies: [], ...(e.code === 'EADDRNOTAVAIL' || e.code === 'EINVAL' ? { nowhere: true } : {}) }));
    req.end(body);
  });
}

// One step, sent. Of a form its page is asked for first, by the same person, and the answer says who is signed in after it.
async function ask(base, step, words, session, from) {
  if (!onForm(step)) return send(base, build(step, words, session), LIMITS.requestMs, from);
  const { form: given, press, ...rest } = step;
  const page = { ...build({ ...rest, send: step.send.replace('FORM', 'GET') }, words, session), browser: true };
  const got = await send(base, page, LIMITS.requestMs, from);
  if (got.nowhere) return got;
  // That the page is shut says nothing of what its form calls: that is asked by its own name, and may be open.
  if (!ok(got)) no(`${step.send}: the page was answered ${got.status || 'nothing'}${got.to ? ` and leads to ${got.to.split('?')[0].slice(0, 80)}` : ''}, so its form was not sent`);
  if (got.cut) no(`${step.send}: the page is too long to be read to its end`);
  const at = new URL(page.path, base).href;
  const form = formOf(got.text, { form: fillValue(given, words), press }, at, (why) => no(`${step.send}: ${why}`));
  checkPath(form.path);
  const boundary = `----trimates${randomBytes(12).toString('hex')}`;
  const many = form.type === 'multipart/form-data';
  const body = many ? multipart(form.fields, form.files, boundary) : new URLSearchParams(form.fields).toString();
  if (Buffer.byteLength(body) > LIMITS.body) no('the body is too large');
  const held = jar(session, got);
  const r = await send(base, { ...page, method: 'POST', path: form.path, body, type: many ? `${form.type}; boundary=${boundary}` : form.type, session: held }, LIMITS.requestMs, from);
  const after = jar(held, r);
  return { ...r, form: { jar: after, given: form.fields.filter(([k]) => !form.names.includes(k)), ...(letsIn(r, held, { at, names: form.names }) ? { session: after } : {}) } };
}

export const newMark = () => `${MARK}${randomBytes(9).toString('hex')}`;

const ok = (r) => r.status >= 200 && r.status < 300;
const toSignIn = (r) => r.status >= 300 && r.status < 400 && /(?:log|sign)[-_]?in|auth/i.test(r.to);
// Turned away. Too many requests, and an error of the app's, say nothing of who may.
const turnedAway = (r) => [401, 403, 404, 410].includes(r.status) || toSignIn(r);
const worked = (r) => ok(r) || (r.status >= 300 && r.status < 400 && !toSignIn(r));
const stopped = (r) => r.status === 429 || r.status === 423;
const phoneOf = (i) => `+1555555${String(1000 + (Number.parseInt(randomBytes(2).toString('hex'), 16) % 2900) + i * 3000)}`;
const signedIn = (r) => r.form ? Boolean(r.form.session) : ok(r) || (r.status >= 300 && r.status < 400 && r.cookies.length > 0 && !/error|fail|invalid/i.test(r.to));
const sessionOf = (r) => { if (r.form) return r.form.session; const token = tokenIn(json(r)); const refresh = renewalIn(json(r)); return r.cookies.length || token ? { ...(refresh ? { refresh } : {}), ...(r.cookies.length ? { cookie: r.cookies.join('; ') } : {}), ...(token ? { bearer: token.value } : {}) } : undefined; };
// What an app gives beside a session, to ask for the next one with, by the name it has there.
const renewalIn = (v) => { const found = [v, ...(plain(v) ? Object.values(v) : [])].filter(plain).flatMap((o) => Object.entries(o)).find(([k, x]) => /refresh/i.test(k) && typeof x === 'string' && x.length >= 16); return found && { [found[0]]: found[1] }; };
const json = (r) => { try { return JSON.parse(r.text); } catch { return undefined; } };
export const at = (value, pointer) => pointer.split('/').slice(1).reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), value);
// An address nobody comes upon by counting: a link of that kind may be meant for whoever holds it.
const unguessable = (v) => typeof v === 'string' && v.length >= 12 && !/^\d+$/.test(v);

// An answer without what differs from one time to the next, or was sent by the plan itself.
export function told(r, words, exact = false, values = false) {
  let to = r.to ?? '';
  let text = json(r) === undefined ? r.text : JSON.stringify(json(r));
  // A name in the place of the address that was typed is another answer. Which of the two people it is of, is none.
  const sent = [...words].map(([k, v]) => [String(v), k === 'wrong' ? '{password}' : /^(?:A|B|owner|none)\./.test(k) ? `{${k.split('.')[1]}}` : '*']).filter(([v]) => v.length >= 4).sort(([a], [b]) => b.length - a.length);
  for (const [v, kind] of sent) text = text.replaceAll(v, kind);
  // A word for the next page may travel in a cookie; what signs in is another each time.
  const names = (r.cookies ?? []).map((c) => (values ? c : c.split('=')[0])).sort().join();
  for (const [v, kind] of sent) to = to.replaceAll(encodeURIComponent(v), kind).replaceAll(v, kind);
  const all = [to, names, text].join(' ').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '#');
  if (exact === 'whole') return `${r.status} ${all}`;
  return `${r.status} ${all.replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '#').replace(/\b(?=\w*\d)[\w-]{16,}\b/g, (w) => (/^[A-Z]+\d*(?:_[A-Z]+\d*|_\d{1,6})+$/.test(w) ? w : '#')).replace(exact ? /(?!)/ : /\d+/g, '#').replace(/\s+/g, ' ')}`;
}

class NoAnswer extends Error {
  constructor(kind, why) { super(why); this.kind = kind; }
}
const TIMING = { steadyMs: 10, sameMs: 5, rounds: 12 };
const none = (kind, why) => { throw new NoAnswer(kind, why); };

const middle_ = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const wide = (low, high) => high > 1.5 * low + 20 || high > 3 * low + 5;
// Whether the first of four took longer, or less long, than the rest: by far more than those differ among themselves, and
// in most rounds than each of them. times: a list each, one number a round, all four asked in the same round.
export function standsClear(times) {
  const [own, ...rest] = times.map(middle_);
  const [least, most] = [Math.min(...rest), Math.max(...rest)];
  const longer = own > most;
  const gap = longer ? own - most : least - own;
  if (gap <= 3 * (most - least) || !(longer ? wide(most, own) : wide(own, least))) return false;
  const beyond = times[0].filter((ms, i) => times.slice(1).every((t) => (longer ? ms > t[i] : ms < t[i]))).length;
  return beyond >= 0.75 * times[0].length;
}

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

// The programs that run, each by its number and when it began: a worker that ends leaves the port open behind it.
export function procsOf() {
  try {
    // Trimates' own programs run here as other users.
    const app = /^app:[^:]*:(\d+):/m.exec(readFileSync('/etc/passwd', 'utf8'))?.[1];
    if (app === undefined) return undefined;
    return readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((d) => { try { if (new RegExp(`^Uid:\\s+${app}\\s`, 'm').test(readFileSync(`/proc/${d}/status`, 'utf8')) === false) return []; const t = readFileSync(`/proc/${d}/stat`, 'utf8'); return /\((?:node|bun|deno|next-server)/.test(t) ? [`${d}:${t.slice(t.lastIndexOf(')') + 2).split(' ')[19]}`] : []; } catch { return []; } });
  } catch {
    return undefined;
  }
}

// How long the machine let this program stand still, at the longest: what was waited for may have stood still as well.
function unrestOf() {
  let [at, most] = [Date.now(), 0];
  const timer = setInterval(() => { most = Math.max(most, Date.now() - at - 50); at = Date.now(); }, 50);
  return () => { clearInterval(timer); return Math.max(most, Date.now() - at - 50); };
}
const STILL_MS = 1000;

// One copy, its people and what is left of the time and the requests.
export function copyOf({ url, people = {}, production = false, now = Date.now, watchMs = 3000, downMs = 20_000, socket = socketOf, procs = procsOf, has = (f) => f.startsWith('/srv/app/') && existsSync(f), second = '127.0.0.2', apart = (one, other) => one !== other, restart, settleMs = 35_000, laterMs = 4000, besideMs = 250, unrest = unrestOf, sockets = {}, mail, routes = [] }) {
  return { url, people, production, now, watchMs, downMs, socket, procs, has, second, apart, restart, settleMs, laterMs, besideMs, unrest, sockets, mail, routes, began: now(), sent: 0, ins: new Map(), typed: false };
}

// One start more, by restart.mjs, and what is looked at after it.
const FRESH_MS = 90_000;
const FIELDS = ['email', 'user', 'phone', 'digits', 'name', 'password'];
const fieldOf = (is, f) => (f === 'digits' ? is.phone.replace(/\D/g, '').slice(-10) : is[f]);
async function runPart(part, copy, restart) {
  const words = new Map();
  const p = copy.people;
  for (const w of ['A', 'B']) if (p[w]) for (const f of FIELDS) words.set(`${w}.${f}`, fieldOf(p[w].is, f));
  if (p.owner?.is.password) words.set('owner.password', p.owner.is.password);
  const nobody = { ...isOf(person('n')), phone: phoneOf(2) };
  for (const [k, v] of [['filename', `trimates-${randomBytes(6).toString('hex')}`], ['mark', newMark()], ['mark2', newMark()], ['wrong', `Zz9!${randomBytes(8).toString('hex')}`], ['none.email', nobody.email], ['none.user', nobody.user], ['none.phone', nobody.phone], ['none.digits', nobody.phone.slice(2)]]) words.set(k, v);
  let until = copy.now() + (isRestart(part) ? LIMITS.restartMs : part.ask.ends === undefined ? LIMITS.planMs : 2 * LIMITS.planMs);
  const wrote = [];
  const by = new Map(part.steps.map((s) => [s.id, s]));
  let left = LIMITS.requests;
  const sockets = socketsOf(copy.url, copy.sockets, { fillText, fillValue, checkPath, no, max: LIMITS.body });
  const entered = new Map();
  const mailed = part.steps.some((s) => mailWords(s).length);
  const since = mailed ? await copy.mail?.last() : 0;
  let took = false;
  let readBack = false;
  // An app that takes long to answer, or a machine that does, is as slow to do what comes after the answer.
  let slowest = 0;
  const patient = (ms) => Math.max(ms, Math.min(5 * slowest, 10_000));
  const unrest = copy.unrest();
  const go = async (step, as = step.by, from = undefined) => {
    if (copy.now() > until || copy.now() - copy.began > LIMITS.allMs || (left -= onForm(step) ? 2 : 1) < 0) none('stopped', 'its time or its requests were used up');
    if (as !== 'nobody' && !p[as]?.session) none('no-sign-in', p.why ?? 'nobody could sign in');
    for (const w of mailWords(step)) {
      const why = !copy.mail ? 'nothing in this copy catches its mail' : !p[w.who] ? (p.why ?? 'nobody could sign in') : await copy.mail.fill(step, w.who, p[w.who].is.email, since, words);
      if (why) none('control-failed', why);
    }
    if (step.signed && !entered.get(step.signed)) none('no-sign-in', 'the sign-in for that socket gave nothing that signs in');
    const session = step.signed ? entered.get(step.signed) : as === 'nobody' ? undefined : p[as].session;
    // What a step says of its own sender, it says of whoever stands in for them.
    const own = as === 'C' && p[step.by]?.is ? new Map([...words, ...FIELDS.map((f) => [`${step.by}.${f}`, fieldOf(p.C.is, f)])]) : words;
    // A second address that is the first one again tells nothing of others: then there is none.
    const same_ = from !== undefined && from === copy.second && !(copy.local && copy.apart(from, copy.local));
    const r = same_ ? { status: 0, text: '', to: '', headers: {}, cookies: [], nowhere: true } : onSocket(step) ? await sockets.go(step, own, session) : await ask(copy.url, step, own, session, from);
    if (from === undefined && r.local) copy.local = r.local;
    if (step.id !== part.ask.odd && r.status) slowest = Math.max(slowest, r.ms ?? 0);
    // Kept by the app from then on, it says nothing of what the app keeps of an account by itself.
    copy.typed ||= /\{[AB]\.password\}/.test(text(step)) && ok(r) && !sessionOf(r);
    if (as === 'nobody' && !onSocket(step) && signedIn(r)) entered.set(step.id, sessionOf(r));
    copy.sent++;
    readBack ||= step.send.startsWith('GET ') && ok(r) && r.text.includes(words.get('mark'));
    took ||= ok(r) && mailWords(step).length > 0;
    if (signedIn(r)) for (const w of ['A', 'B']) if (text(step).includes(`{${w}.password}`)) { const k = step.send + step.by + w; copy.ins.set(k, (copy.ins.get(k) ?? 0) + 1); }
    wrote.push({ id: step.id, as, send: step.send, status: r.status });
    for (const [k, where] of Object.entries(step.keep ?? {})) { const v = at(json(r), where); if (String(v ?? '').length > LIMITS.kept) none('control-failed', `what {${k}} was to keep is too long`); if (typeof v === 'string' ? v.length > 0 : Number.isFinite(v)) words.set(k, v); }
    return r;
  };
  const has = (r, w) => r.text.includes(String(words.get(w)));
  const need = (yes, why) => yes || none('control-failed', why);
  const { ask: asks } = part;
  const named = new Set(Object.values(asks).filter((v) => typeof v === 'string' && by.has(v)));
  // A page says 200 to a form it refused as well. What one was to change counts as changed only where it was read back.
  const unsure = () => { const forms = part.steps.filter((s) => onForm(s) && !named.has(s.id)); const writes = part.steps.filter((s) => !s.send.startsWith('GET ') && text(s).includes('{mark}')); return forms.length > 0 && (forms.length > 1 || writes.length !== 1 || writes[0] !== forms[0] || !readBack); };
  // What prepares the question, in the order it was written, up to the first step that is asked about.
  const went = (s, r) => { need(worked(r), `${s.send} was answered ${r.status || 'nothing'}`); return r; };
  const prepare = async () => { const got = []; for (const s of part.steps) if (!named.has(s.id)) got.push([s, went(s, await go(s))]); return got; };
  // Somebody who signs up now: the first of all may be special, and what the app remembers of one it has not of them.
  // Undefined where nobody could, or where run says so: that is no answer, and never the one that was hoped for.
  let late;
  const third = async (run) => {
    if (!late) {
      const is = { ...isOf(person('c', 'example.net')), phone: phoneOf(2) };
      const session = await p.join?.(is);
      if (session) late = { is, session };
    }
    if (!late) return undefined;
    p.C = late;
    // What is kept from the answers to them is theirs, and no word of the plan's own people.
    const had = [...words];
    try { return await run(); } finally { delete p.C; for (const [k, v] of had) words.set(k, v); }
  };
  // Where an answer leads to another page of the app, what that page says to the same browser belongs to it.
  const onward = async (r, step, from) => {
    if (!(r.status >= 300 && r.status < 400)) return r;
    const at = new URL(step.send.split(' ')[1].replace(WORD, 'x'), copy.url).href;
    if (!URL.canParse(r.to, at) || new URL(r.to, at).origin !== new URL(at).origin || (left -= 1) < 0) return { ...r, unread: true };
    const { pathname, search } = new URL(r.to, at);
    checkPath(pathname + search);
    const page = await send(copy.url, { method: 'GET', path: pathname + search, session: r.form?.jar ?? jar(undefined, r), browser: true }, LIMITS.requestMs, from);
    return { ...r, text: `${r.text} ${page.status} ${page.to} ${page.text}`, ...(!page.status || page.cut || (page.status >= 300 && page.status < 400) ? { unread: true } : {}) };
  };
  const step = (k) => by.get(asks[k]);
  // The app started anew, with nothing left at work in it that was asked before, and the question prepared again.
  // False where that could not be done, or no longer in the time there is.
  const fresh = async () => {
    if (!restart || !copy.restart || copy.now() + FRESH_MS > until) return false;
    await sockets.close();
    if ((await restart('was')).state !== 'up') return false;
    for (const w of new Set(part.steps.map((s) => s.by))) {
      if (!p[w]?.session || !p.enter) continue;
      const session = await p.enter(w);
      // One that keeps its people in memory has forgotten them.
      const again = session ? { ...p[w], session } : await p.anew?.(w);
      if (!again?.session) return false;
      p[w] = again;
      for (const f of FIELDS) if (w !== 'owner') words.set(`${w}.${f}`, fieldOf(again.is, f));
    }
    for (const w of ['mark', 'mark2']) words.set(w, newMark());
    await prepare();
    return true;
  };
  const longer = () => { if (copy.now() - copy.began + LIMITS.restartMs > LIMITS.allMs) return false; until = copy.now() + LIMITS.restartMs; return true; };
  // What the app's own routes for that make of a session: a new one, none, or no answer that tells.
  const renewals = async (session) => {
    const got = [];
    for (const send_ of (copy.routes ?? []).filter((x) => /^POST \/[^:*{[]*$/.test(x) && /refresh|renew/i.test(x)).slice(0, 2)) {
      if ((left -= 1) < 0) none('stopped', 'its time or its requests were used up');
      const r = await send(copy.url, build({ send: send_, json: session.refresh ?? {} }, new Map(), session));
      const fresh = ok(r) ? sessionOf(r) : undefined;
      got.push(fresh ? { session: { ...session, ...fresh } } : [401, 403].includes(r.status) && (session.cookie || session.refresh) ? {} : { unsure: `${send_} may give a new session for what is left of the old one, and that could not be tried` });
    }
    return got;
  };
  try {
    const got = await JUDGE[part.kind]({ part, ask: asks, step, by, go, has, need, prepare, went, third, onward, more: (requests, ms) => { left += requests; until += ms; }, words, sockets, copy, people: p, nobody, restart, none, listens, ok, json, at, newMark, turnedAway, renewals, fresh, longer, patient });
    const still = unrest();
    if (got.state === 'refuted') need(still < STILL_MS, `the machine stood still for ${Math.round(still / 100) / 10} seconds meanwhile, which can hide what the claim says`);
    if (got.state === 'refuted' || part.kind === 'keeps') need(!unsure(), 'whether the app took what its form was sent was not read back');
    if (got.state === 'refuted' && part.kind === 'shows' && onForm(step('step'))) need(asks.status !== undefined, 'whether the app took what its form was sent, its page does not say');
    return { ...(mailed ? withMail(got, took) : got), sent: wrote };
  } catch (error) {
    if (error instanceof NoAnswer) return { state: 'none', kind: error.kind, why: error.message, sent: wrote };
    if (error instanceof Refused) return { state: 'none', kind: 'control-failed', why: error.message, sent: wrote };
    throw error;
  } finally {
    unrest();
    await sockets.close();
  }
}

// Whether a thing says of itself that others may have it.
const SHARING = /visib|public|shar(?:e|ed|ing)|audience|access|collab|member|assign|publish|listed/i;
const NOT_SHARED = /^(?:|0|false|no|none|null|private|personal|draft|hidden|restricted|owner|self|me|only_?me|unlisted)$/i;
export const shown = (v, words) => v !== null && typeof v === 'object' && Object.entries(v).some(([k, x]) => (SHARING.test(k) && x !== null && !(typeof x === 'object' ? !Object.keys(x).length : NOT_SHARED.test(String(x)) || String(x).includes(String(words.get('mark'))))) || (typeof x === 'string' && /^(?:public|published|live|shared|everyone|anyone|listed)$/i.test(x)) || shown(x, words));
const put = (v, name, want, to) => (v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map((x) => put(x, name, want, to)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === name && same(x, want) ? to : put(x, name, want, to)])));
const sets = (v, name, want) => v !== null && typeof v === 'object' && Object.entries(v).some(([k, x]) => (k === name && same(x, want)) || sets(x, name, want));

// Whether, as far as the plan's own steps say, the owner gave the other something: named them, let them in, or did more
// with the thing than make it. Making what it belongs to first is no gift.
const uses = (s) => new Set([...text(s).matchAll(WORD)].map((m) => m[1]));
export const given = (part, owner, asked) => gifts(part, owner, asked).length > 0;
function gifts(part, owner, asked) {
  const theirs = part.steps.filter((s) => s.by === owner);
  const made = new Set(theirs.filter((s) => !s.send.startsWith('GET ') && uses(s).has('mark')).slice(0, 1));
  for (const s of [...theirs].reverse()) if ([...made].some((m) => m !== s && Object.keys(s.keep ?? {}).some((k) => uses(m).has(k)))) made.add(s);
  const other = asked?.other.by ?? 'B';
  const out = theirs.filter((s) => (!s.send.startsWith('GET ') && !made.has(s)) || /\{(?:B|none)\./.test(text(s)));
  // So may an administrator have done, for the one who is to be shut out.
  out.push(...part.steps.filter((s) => s.by !== owner && s.by !== other && !s.send.startsWith('GET ') && (s.by === 'owner' || text(s).includes(`{${other}.`))));
  const kept = new Set(theirs.flatMap((s) => Object.keys(s.keep ?? {})));
  const own = asked ? uses(asked.own) : new Set();
  return [...out, ...part.steps.filter((s) => s.by !== owner && [...uses(s)].some((w) => kept.has(w) && !(s === asked?.other && own.has(w))))];
}

// What gives the whole thing over again, or what only its keeper needs. Any other page below may be made for others.
// How a thing came to be what it is, many an app shows to those who may not open the rest of it.
const SAME_THING = /^\/(?:export|edit|backup)(?:[/.]|$)/i;
const queryOf = (s) => s.send.split('?')[1] ?? '';
// What a page fills in anew each time it is asked for, or for each who asks.
const ONCE = /csrf|xsrf|token|nonce|authenticity|\$ACTION/i;
// Whether a list goes on, by what it says of itself or by a length somebody chose: what it leaves out may stand further on.
export function goesOn(v) {
  const [lists, says] = [[], []];
  const walk = (x, depth) => { if (Array.isArray(x)) return void lists.push(x.length); if (plain(x) && depth < 4) for (const [k, y] of Object.entries(x)) { if (y === null || typeof y !== 'object') says.push([k, y]); else walk(y, depth + 1); } };
  walk(v, 0);
  if (!lists.length) return false;
  const most = Math.max(...lists);
  return (most >= 10 && most % 5 === 0) || says.some(([k, x]) => (/^has_?(?:more|next)/i.test(k) && x === true) || (/^(?:next|(?:end_?)?cursor|next_?\w+)$/i.test(k) && Boolean(x)) || (/^(?:total|count|total_?(?:count|items|results|rows))$/i.test(k) && Number(x) > most) || (/pages$|^last_?page$|^page_?count$/i.test(k) && Number(x) > 1));
}
// An id of the same shape that nothing has.
const nowhere = (v) => (/^\d+$/.test(String(v)) ? Number(v) + 7_000_003 : String(v).replace(/[0-9a-f](?=[^-]*$)/gi, () => randomBytes(1).toString('hex')[0]));
// What a refusal says of itself: that something may not be had, that the account lacks something, or nothing that can be read.
function saysWhy(r) {
  const said = `${r.to ?? ''} ${r.text.replace(/<[^>]*>/g, ' ')}`.replace(/_/g, ' ');
  if (/(?:confirm|verif|approv|activat|pending|onboard|upgrad|subscri|\bfirst\b|\byet\b)/i.test(said)) return 'lacks';
  if (toSignIn(r) || !/\p{L}{2}/u.test(said.replace(/"[\w-]+"\s*:|\b(?:true|false|null)\b/g, ''))) return 'refused';
  return /\b(?:forbidden|not (?:be )?found|not there|no such|does ?n[o']?t exist|un ?authori[sz]ed|(?:not|n't) (?:be )?(?:authori[sz]ed|allowed|permitted|have access)|denied|permissions?|not (?:(?:the|an?|one of (?:its|the)) )?(?:yours?|owners?|authors?|members?|reviewers?|participants?)|no access|insufficient|only (?:the )?\w+ (?:can|may)|belongs? to|members? only|private|missing|gone)\b/i.test(said) ? 'refused' : 'unread';
}
const RANK = /^(?:(?:super|site|sys|system|global|org|app)[ _-]?)?(?:admin|administrator)$|^super[ _-]?user$|^staff$/i;
const JUDGE = {
  ...RESTARTS,
  async reaches({ part, step, go, has, need, prepare, words, by, ask, copy, third, people: p, patient }) {
    const [own, other] = [step('own'), step('other')];
    const made = await prepare();
    const mine = await go(own);
    need(ok(mine) && has(mine, 'mark'), `${own.by} did not read back what ${own.by} had written`);
    // Some things are gone once they were read, whoever else asks.
    const again = await go(own);
    need(ok(again) && has(again, 'mark'), `${own.by} could read it only once`);
    const how = other.send.startsWith('GET ') ? 'read' : other.send.startsWith('DELETE ') ? 'delete' : 'change';
    const linked = [...uses(other)].some((w) => !FIXED.has(w) && unguessable(words.get(w)));
    const given_ = gifts(part, own.by, { own, other });
    const gift = given_.length > 0;
    // Asked for by a name that holds the mark, an app may only say the name back.
    const echoed = [...uses(other)].some((w) => String(words.get(w)).includes(words.get('mark')));
    const shared = gift || shown(json(mine), words) || made.some(([s, r]) => s.by === own.by && shown(json(r), words)) || part.steps.some((s) => s.by === own.by && shown(s.json ?? s.form, words));
    const below = pathOf(other).slice(pathOf(own).length);
    const under = pathOf(other).startsWith(`${pathOf(own)}/`);
    // Beside the thing itself, what gives it whole. Any other part of it may be for others to read or to change.
    // Another view of it, asked for by a word behind the address, is such a part.
    const same = pathOf(other) === pathOf(own) ? how !== 'read' || queryOf(other) === queryOf(own) : under && SAME_THING.test(below) && /^(?:(?:format|type|ext)=[\w-]+)?$/i.test(queryOf(other));
    const gone = (r) => [404, 410].includes(r.status) || (ok(r) && !has(r, 'mark'));
    // What the page had filled in itself, the plan does not show: one such field may share the thing.
    const form = part.steps.some((s) => s.by === own.by && onForm(s));
    const facts = { how, by: other.by, own: own.by, ...(form ? { form } : {}), ...(linked ? { linked } : {}), ...(shared ? { shared } : {}) };
    // The same steps with a new mark, by someone else or for a second thing.
    const makes = async (who, but = []) => {
      words.set('mark', newMark());
      for (const s of part.steps) if (s.by === own.by && s !== own && !but.includes(s)) { const r = await go(s, who); if (!worked(r)) return false; }
      const r = await go(own, who);
      return ok(r) && has(r, 'mark');
    };
    // The app's own line: at the address where its owner reads it, it turns this sender away. That a list leaves it out
    // is none: a feed and a market show some and let every member open any. Asked after the other's request, since an app
    // may remember what it once answered.
    // One and the same request, open and then shut, tells of something else: too many calls, or a day's limit.
    const turned = async (who = other.by) => turnedAway(await go(own, who));
    const lineOf = async (who) => other.send !== own.send && turned(who);
    const reachesIt = async (who, owner) => {
      if (how !== 'read') words.set('mark2', newMark());
      const r = await go(other, who);
      if (how === 'read') return ok(r) && has(r, 'mark');
      const now = await go(own, owner);
      return how === 'delete' ? worked(r) && gone(now) : ok(now) && has(now, 'mark2');
    };
    // The line and the way past it, on one thing. What the owner does first may be what opens it for the next.
    const past = async (who, owner) => {
      if (!(await lineOf(who))) return false;
      const yes = (await reachesIt(who, owner)) || (how !== 'delete' && (await reachesIt(owner, owner)) && (await lineOf(who)) && (await reachesIt(who, owner)));
      return yes && (how !== 'read' || (await lineOf(who)));
    };
    // What the other did beforehand, done by who.
    const readies = async (who) => { for (const s of part.steps) if (s.by === other.by && s !== other && s !== by.get(ask.line)) { if (!worked(await go(s, who))) return false; } return true; };
    // The two may have been given something by an earlier claim, or have set it so. Somebody new in the place of each has not.
    const forNew = async () => Boolean(await third(async () => {
      if (other.by !== 'nobody') {
        if (how !== 'read' && !(await makes(own.by))) return false;
        const had = new Map(words);
        if (!(await readies('C')) || !(await past('C', own.by))) return false;
        back(had);
      }
      return (await makes('C')) && past(other.by, 'C');
    }));
    // Asked last, and only where nothing else stands against it.
    const sure = async (yes, more) => { if (!yes) return { state: 'seen', facts: { ...more, ...(more.alone || more.added || more.echoed ? {} : { shown: true }) } }; const is = await forNew(); return { state: is ? 'held' : 'seen', facts: { ...more, ...(is ? {} : { onlyThem: true, shown: true }) } }; };
    const above = /^(GET \/.*[^/])\/\{[^{}/]+\}$/.exec(own.send)?.[1];
    const known = [ask.line === undefined ? undefined : by.get(ask.line).send, above];
    const others = (copy.routes ?? []).filter((x) => /^GET \/[^:*{]*$/.test(x) && !known.includes(x) && !/log-?out|sign-?out|export|download|stream|events/i.test(x)).slice(0, 12);
    const back = (to) => { for (const [k, v] of to) words.set(k, v); };
    const lists = [...others.map((send) => ({ id: own.id, by: other.by, send })), ...(ask.line === undefined ? [] : [by.get(ask.line)]), ...(above && by.get(ask.line)?.send !== above ? [{ id: own.id, by: other.by, send: above }] : [])];
    const ids = () => [...uses(own)].filter((w) => !FIXED.has(w)).map((w) => String(words.get(w)));
    const first_ = ids();
    const names = (v, id, k = '') => (v !== null && typeof v === 'object' ? Object.entries(v).some(([n, x]) => names(x, id, Array.isArray(v) ? k : n)) : (String(v) === id && (id.length > 5 || /id$|^(?:no|nr|number|key|slug|code)$/i.test(k))) || (typeof v === 'string' && v.split(/[/?#]/).slice(1).includes(id)));
    // The same answer as for a thing that is not there, in whatever language, is about the thing and not about who asks.
    const asMissing = async (r) => {
      const name = [...other.send.matchAll(WORD)].map((m) => m[1]).filter((w) => !FIXED.has(w)).at(-1);
      if (![404, 410].includes(r.status) || !name) return false;
      const had = words.get(name);
      words.set(name, nowhere(had));
      const none_ = told(await go(other), words);
      words.set(name, had);
      return none_ === told(r, words);
    };
    // Whether a list shows the thing to this sender too, who then is no stranger to it: true, false, or undefined where no
    // list was read. first: whether the one the plan names leaves it out.
    const listed = async () => {
      let said, first, on;
      for (const l of lists) {
        const r = await go(l);
        if (!ok(r)) continue;
        const it = ['mark', 'mark2'].some((w) => has(r, w)) || (how !== 'read' && [...first_, ...ids()].some((id) => names(json(r), id)));
        if (it) return { it: true };
        said = false;
        on ||= goesOn(json(r));
        if (l.send === by.get(ask.line)?.send) first = true;
      }
      return { it: said, first, on };
    };

    // The other's request once more, after all that may have been missing the first time.
    let again_;
    let refusal;
    if (how === 'read') {
      const reached = async (theirs) => {
        const l = await listed();
        const more = { ...facts, ...(l.first ? { list: true } : {}), ...(l.it ? { listed: true } : {}), ...(l.on ? { goesOn: true } : {}), line: await lineOf(), status: theirs.status };
        // What the app shows to people with no account at all, it may mean to.
        const anyone = await go(other, 'nobody');
        const open = ok(anyone) && has(anyone, 'mark');
        return sure(more.line && !echoed && !linked && !form && !shared && !open && same && !l.it && !l.on && json(mine) !== undefined, { ...more, open, ...(same ? {} : { beside: true }), ...(echoed ? { echoed } : {}) });
      };
      const theirs = await go(other);
      if (ok(theirs) && has(theirs, 'mark')) return reached(theirs);
      again_ = async () => {
        // What is looked at first, or put into a list from time to time, is there a little later.
        await sleep(patient(ok(theirs) ? 3 * copy.laterMs : copy.laterMs));
        const r = await go(other);
        refusal = ok(r) ? undefined : r;
        return ok(r) && has(r, 'mark') ? reached(r) : undefined;
      };
      const after = await go(own);
      need(ok(after) && has(after, 'mark'), 'what had been written was gone before the end');
      need(turnedAway(theirs) || (ok(theirs) && other.send === own.send), `the other's request was answered ${theirs.status || 'nothing'}`);
      need(!ok(theirs) || !goesOn(json(theirs)), 'the list goes on, and what stands further on was not read');
      if (other.send !== own.send) {
        // The same request by the one who may has to work, or its being turned away says nothing of who asked; and what
        // the first to ask only sets going may be there for the next.
        const r = await go(other, own.by);
        need(ok(r) && has(r, 'mark'), `the same request by ${own.by} did not work either`);
        const later = await go(other);
        if (ok(later) && has(later, 'mark')) return reached(later);
        need(turnedAway(later), `the other's request was answered ${later.status || 'nothing'}`);
      }
      facts.status = theirs.status;
      if (!ok(theirs)) refusal = theirs;
    } else {
      const done = (r, after) => worked(r) && (how === 'delete' ? gone(after) : ok(after) && has(after, 'mark2'));
      const changed = async (theirs, after) => {
        const went = gone(after);
        const more = { ...facts, status: theirs.status, ...(went ? {} : { added: true }) };
        // To add a line, as one does with POST, may push the older one off a page that shows the last.
        const plain = same && !/^(?:POST|FORM) /.test(other.send);
        if (how === 'change') {
          // Asked of one that nobody else has touched: a change may itself be what shuts it.
          more.line = (await makes(own.by)) && (await lineOf());
          const l = await listed();
          Object.assign(more, l.it ? { listed: true } : l.on ? { goesOn: true } : {});
          return sure(more.line && !l.it && !l.on && !linked && !form && !shared && plain && went, more);
        }
        // Another thing of the owner's, read as often and deleted by nobody, is still there; or it went by itself.
        const twin = (await makes(own.by)) && ok(await go(own));
        more.line = twin && (await lineOf());
        const l = twin ? await listed() : {};
        Object.assign(more, l.it ? { listed: true } : l.on ? { goesOn: true } : {});
        const still = twin ? await go(own) : undefined;
        const alone = !(still && ok(still) && has(still, 'mark'));
        return sure(more.line && !l.it && !l.on && !alone && !linked && !form && !shared && plain, { ...more, ...(alone ? { alone } : {}) });
      };
      const theirs = await go(other);
      const after = await go(own);
      // Whatever it was answered: an app may say no and go on.
      const did = (r, now) => done(r, now) || (how === 'change' && ok(now) && has(now, 'mark2'));
      if (did(theirs, after)) return changed(theirs, after);
      again_ = async () => {
        if (how === 'delete' && !(await makes(own.by))) return undefined;
        words.set('mark2', newMark());
        const r = await go(other);
        refusal = ok(r) ? undefined : r;
        const now = await go(own);
        return did(r, now) ? changed(r, now) : undefined;
      };
      need(ok(after) && has(after, 'mark'), 'what had been written was gone before the end');
      need(turnedAway(theirs), `the other's request was answered ${theirs.status || 'nothing'}`);
      words.set('mark2', newMark());
      const r = await go(other, own.by);
      const filled = (x) => JSON.stringify((x.form?.given ?? []).filter(([k]) => !ONCE.test(k)));
      need(filled(theirs) === filled(r), `the page had filled in the form otherwise for ${other.by} than for ${own.by}, and may have been turned away for that`);
      need(onForm(other) ? worked(r) : ok(r), `the same request by ${own.by} did not work either`);
      const last = await go(own);
      need(how === 'delete' ? gone(last) : ok(last) && has(last, 'mark2'), `the same request by ${own.by} changed nothing`);
      facts.status = theirs.status;
      refusal = theirs;
    }
    // Turned away as a stranger, someone who was let in only on paper says nothing of those who are in.
    if (gift) need(!(await turned()), `what ${own.by} did for ${other.by} did not let ${other.by} in`);
    const first = new Map(words);
    if (gift) need(!(await makes(own.by, given_)) || (await turned()), `${other.by} could read it before ${own.by} did anything for ${other.by}, so whether that let ${other.by} in is not known`);
    // Nor does an account that may do nothing yet.
    if (other.by !== 'nobody') {
      need(await makes(other.by), `${other.by} could not do the same with a thing of its own`);
      const theirs = new Map(words);
      // Some look only at what the address names first, as a team: there the other names their own, and the owner's thing in it.
      const names_ = (s) => [...new Set([...s.send.matchAll(WORD)].map((m) => m[1]))].filter((w) => !FIXED.has(w));
      const thing = names_(own).at(-1);
      if (names_(other).length > 1 && names_(other).includes(thing)) {
        // The owner has deleted the first by now, to show that it goes.
        if (how === 'delete') need(await makes(own.by), `${own.by} could not write it once more`);
        const mine_ = how === 'delete' ? new Map(words) : first;
        back(theirs);
        for (const k of [thing, 'mark']) words.set(k, mine_.get(k));
        words.set('mark2', newMark());
        const r = await go(other);
        const mark2 = words.get('mark2');
        back(mine_);
        words.set('mark2', mark2);
        const now = how === 'read' ? undefined : await go(own);
        if (how === 'read' ? ok(r) && has(r, 'mark') : how === 'delete' ? worked(r) && gone(now) : ok(now) && has(now, 'mark2')) return { state: 'seen', facts: { ...facts, status: r.status, mixed: true, ...(echoed ? {} : { shown: true }) } };
        back(theirs);
      }
      // The first account may be the administrator's, and its things better kept than those of others.
      const reached = await third(async () => {
        if (!(await makes('C'))) return undefined;
        back(theirs);
        return (await readies('C')) ? reachesIt('C', other.by) : undefined;
      });
      need(reached !== undefined, `whether a third account is turned away from what ${other.by} had written could not be tried`);
      if (reached) {
        // By now the other has done what it may have lacked before.
        back(first);
        const later = await again_();
        if (later) return later;
      }
      need(!reached, `${other.by} was turned away from what ${own.by} had written, but a third account was not from what ${other.by} had`);
    } else {
      const second = own.by === 'B' ? 'A' : 'B';
      const reached = (await third(async () => ((await makes('C')) ? reachesIt('nobody', 'C') : undefined))) ?? (p[second]?.session && (await makes(second)) ? await reachesIt('nobody', second) : undefined);
      need(reached !== undefined, `whether it is the same with what another account writes could not be tried`);
      need(!reached, `someone with no account was turned away from what ${own.by} had written, and not from what another account had`);
    }
    for (const [k, v] of first) words.set(k, v);
    const late = await again_();
    if (late) return late;
    // Read at the end, when the other has done all it may have lacked before.
    need(!refusal || !has(refusal, 'mark'), 'the refusal itself holds what had been written');
    // Someone with no account lacks nothing but one. An account may lack something else, and only the answer tells that.
    const why = refusal && other.by !== 'nobody' ? saysWhy(refusal) : 'refused';
    need(why !== 'lacks', `the answer speaks of something ${other.by}'s account still lacks`);
    need(why === 'refused' || (await asMissing(refusal)), `why ${other.by} was turned away could not be read from the answer`);
    return { state: 'refuted', facts };
  },

  async tells({ part, step, go: send_, need, prepare, words, copy, people: p, nobody, onward, more }) {
    await prepare();
    const go = async (s, as, from) => onward(await send_(s, as, from), s, from);
    // A header may be there for one of them alone, as the tries that are left.
    const heads = (r, exact) => Object.entries(r.headers).filter(([k]) => !/^(?:date|etag|age|connection|keep-alive|transfer-encoding|content-length|set-cookie|location|x-request-id|x-response-time|server-timing)$/.test(k)).map(([k, v]) => (/rate-?limit|retry-after|remaining|attempt/.test(k) ? `${k}: ${exact ? v : String(v).replace(/\d+/g, '#')}` : k)).sort().join();
    const told_ = (r, exact = false, values = false) => `${told(r, words, exact, values)} ${heads(r, exact)}`;
    const [known, unknown, right] = [step('known'), step('unknown'), step('right')];
    const fine = (...all) => need(all.every((r) => r.status && r.status < 500 && !stopped(r)), 'the app stopped answering them alike');
    const [k1, u1, u2, k2] = [await go(known), await go(unknown), await go(unknown), await go(known)];
    fine(k1, u1, u2, k2);
    const good = await go(right);
    need(signedIn(good), 'the right sign-in did not work');
    // Many an app answers 200 to all: then what gives a session, or is answered as the right one is, has signed in.
    need(!signedIn(k1) || (ok(k1) && !sessionOf(k1) && told(k1, words) !== told(good, words)), 'what was to be a wrong sign-in signed in');
    const facts = { known: k1.status, unknown: u1.status, words: k1.status === u1.status };
    const four = (exact) => [k1, u1, u2, k2].map((r) => told_(r, exact === 'whole' ? exact : Boolean(exact), exact === 'values'));
    // A number may be one that counts the requests. One that stays the same for each address is an answer.
    const exact = [false, true, 'values'].find((x) => { const [a, b, c, d] = four(x); return a === d && b === c && a !== b; });
    if (exact === undefined) {
      const [a, b, c, d] = four(false);
      need(a === d && b === c, 'the same request was not answered the same twice');
      // Tries left are counted down for one of them, and for the other there is nothing to count.
      // So is a value that stays the same for an account, and is made up anew for an address nobody has.
      for (const x of [true, 'whole']) { const [e, f, g, h] = four(x); if ((e === h) !== (f === g)) return { state: 'seen', facts }; }
      // The lock that only real accounts have shows after a few more, and what is looked up only for them takes its time.
      // Tried on somebody new where that can be, so as not to lock the first account for the rest.
      const joined = await p.join?.(nobody);
      const other = { ...isOf(person('n')), phone: phoneOf(2) };
      const as = async (who, s) => { for (const f of ['email', 'user', 'phone']) words.set(`none.${f}`, who[f]); words.set('none.digits', who.phone.slice(2)); return go(s); };
      let apart = 0;
      let last;
      // A busy machine only ever adds to an answer's time, so the quicker half of the answers shows what the app itself takes.
      let times = [[], []];
      const quicker = () => times.map((t) => [...t].sort((a, b) => a - b).slice(0, t.length >> 1));
      const steady = () => quicker().every((t) => t.at(-1) - t[0] <= TIMING.steadyMs);
      for (let n = 1; n <= 12 || (n <= 24 && !steady()); n++) {
        const both = [() => (joined ? as(nobody, unknown) : go(known)), () => as(other, unknown)];
        const r = [];
        const says = [];
        // Turn about, so that a limit for the address meets each of them first in its turn.
        for (const k of n % 2 ? [0, 1] : [1, 0]) { r[k] = await both[k](); times[k].push(r[k].ms); says[k] = told_(r[k]); }
        last = says[0];
        apart = says[0] === says[1] ? 0 : apart + 1;
        if (apart === 2) return { state: 'seen', facts: { ...facts, after: n + 1 } };
      }
      const [x, y] = times.map(middle_);
      const sorted = (x < y ? times : [times[1], times[0]]).map((t) => [...t].sort((a, b) => a - b));
      if (Math.max(x, y) > 1.5 * Math.min(x, y) + 20 || (Math.max(x, y) > 3 * Math.min(x, y) + 5 && sorted[0].at(-2) < sorted[1][1])) {
        // What looks like the app's own time may be the machine's, busy on the turns of one of them. So it counts only
        // against two more addresses nobody has, all asked in the same round and in an order nobody can be in step with.
        const strangers = [other, ...[0, 1].map(() => ({ ...isOf(person('n')), phone: phoneOf(2) }))];
        const four = [[], [], [], []];
        more(8 * TIMING.rounds, 60_000);
        for (let n = 0; n < TIMING.rounds; n++) {
          const r = [];
          for (const k of [0, 1, 2, 3].map((k) => [randomBytes(4).readUInt32BE(), k]).sort((a, b) => a[0] - b[0]).map(([, k]) => k)) r[k] = await (k ? as(strangers[k - 1], unknown) : joined ? as(nobody, unknown) : go(known));
          if (r.every((one) => told_(one) === last)) r.forEach((one, k) => four[k].push(one.ms));
        }
        need(four[0].length >= 0.75 * TIMING.rounds, 'one of two addresses took longer, and the app answered otherwise before it could be told whether that was the app or this machine');
        if (standsClear(four)) return { state: 'seen', facts: { ...facts, time: true } };
        times = four;
        need(steady(), 'one of two addresses took longer, but this machine was too busy to tell whether that was the app');
      }
      need(!k1.unread && !u1.unread, 'the answer leads to another page, and what that page says was not read');
      // The same time is said only where a quick hash, made for one of them alone, would have shown.
      need(steady(), 'the answers said the same, but their times jumped about too much to tell whether one of them takes longer');
      const [s, t] = quicker().map((q) => q[q.length >> 1]);
      need(Math.abs(s - t) <= TIMING.sameMs, 'the answers said the same, but one of them took a little longer, and why could not be told');
      return { state: 'refuted', facts };
    }
    const [a, b] = four(exact);
    // Told by a header alone, it is read by who looks for it, and may have come from something in front of the app.
    const header = told(k1, words, Boolean(exact), exact === 'values') === told(u1, words, Boolean(exact), exact === 'values');
    if (header) return { state: 'seen', facts: { ...facts, header } };
    // Two addresses can be answered differently for a reason of their own. The one nobody had, once somebody has it, cannot.
    if (!p.join || !(await p.join(nobody))) return { state: 'seen', facts };
    const now = await go(unknown);
    fine(now);
    const as = (r) => told_(r, Boolean(exact), exact === 'values');
    const e = as(now);
    const asked = async (from) => {
      const [is, not] = ['n', 'n'].map((x) => ({ ...isOf(person(x)), phone: phoneOf(2) }));
      const ask = async (who) => { for (const f of ['email', 'user', 'phone']) words.set(`none.${f}`, who[f]); words.set('none.digits', who.phone.slice(2)); return as(await go(unknown, unknown.by, from)); };
      return (await p.join(is)) ? [await ask(is), await ask(not)] : undefined;
    };
    if (e === b) {
      // What A did before may be what makes the difference, and the app may still say what it said a moment ago.
      if (part.steps.some((s) => s.by === 'A' && ![known, unknown, right].includes(s))) return { state: 'seen', facts };
      const two = await asked();
      if (!two) return { state: 'seen', facts };
      return two[0] === a && two[1] === b ? { state: 'seen', facts } : { state: 'refuted', facts: { ...facts, own: true } };
    }
    if (e !== a) return { state: 'seen', facts };
    // An address of the network that somebody has signed in from may be told more than others are.
    const [far, strange] = [await go(known, known.by, copy.second), (await asked(copy.second))?.[1]];
    return { state: !far.nowhere && strange && as(far) === a && strange === b ? 'held' : 'seen', facts };
  },

  async limit({ ask, step, by, go, need, prepare, words, copy, people: p }) {
    const [wrong, right] = [step('wrong'), step('right')];
    await prepare();
    const good = await go(right);
    need(signedIn(good), 'the right sign-in did not work before');
    // Let in to the same place as before, and not to a page that asks for more.
    const door = (r) => `${r.status} ${(r.to ?? '').split('?')[0]} ${Boolean(sessionOf(r))}`;
    const isIn = (r) => { need(!signedIn(r) || door(r) === door(good), 'the right sign-in was answered otherwise than before, and whether it let the account in is not known'); return signedIn(r); };
    const repeat = async (s, on) => {
      let [status, stop] = [undefined, 0];
      for (let i = 1; i <= LIMITS.repeats && !(stop && !on); i++) {
        words.set('wrong', `Zz9!${randomBytes(8).toString('hex')}`);
        const r = await go(s);
        need(r.status && r.status < 500 && !signedIn(r), `the wrong one was answered ${r.status || 'nothing'}`);
        status ??= r.status;
        took.push(r.ms);
        if (!stop && (stopped(r) || r.status !== status)) stop = i;
      }
      return { status, stop };
    };
    const roundWorked = ask.want === 'round' && signedIn(await go(by.get(ask.round)));
    const began = copy.now();
    const took = [];
    // The first other answer may only ask for patience, and the lock come after it.
    const { status: first, stop: at } = await repeat(wrong, ask.want === 'locks');
    const facts = { want: ask.want, times: took.length, ms: copy.now() - began, status: first, ...(at ? { at } : {}) };
    const middle = (of) => of.sort((a, b) => a - b)[of.length >> 1] ?? 0;
    if (middle(took.slice(-5)) > 2 * middle(took.slice(0, 5)) + 100) facts.slower = true;
    const after = await go(right);
    // Some check the password first and count afterwards: then the one who guesses right gets in all the same.
    if (ask.want === 'none') {
      need(at || isIn(after), 'the right sign-in was turned away, and no wrong one had been answered otherwise');
      const through = { state: 'seen', facts: { ...facts, ...(at ? { through: true } : {}) } };
      if (!at || isIn(after)) return through;
      // A limit of a moment stops nobody who has the time.
      await sleep(copy.downMs);
      if (isIn(await go(right))) return through;
      // Only some accounts may have one, and the first to sign up is often another kind.
      const forB = (s) => JSON.parse(JSON.stringify(s).replaceAll('{A.', '{B.'));
      need(p.B || same(forB(wrong), wrong), 'whether it stops them for a second account as well could not be tried');
      if (p.B && !same(forB(wrong), wrong) && signedIn(await go(forB(right)))) need((await repeat(forB(wrong))).stop, 'the app stopped wrong sign-ins for one account, and not for another');
      return { state: 'refuted', facts };
    }
    if (ask.want === 'locks') {
      // Whatever it answered meanwhile: to be asked for patience is not yet the lock.
      need(!isIn(after), `${LIMITS.repeats} wrong ones did not shut the account, and what more would do is not known`);
      // One sign-in more than the first account was let in: an app may count those, and the next was turned away.
      const second = by.get(ask.other);
      do need(signedIn(await go(second)), 'another account was turned away as well, so it was not the wrong ones'); while ((copy.ins.get(second.send + second.by + 'B') ?? 0) <= (copy.ins.get(right.send + right.by + 'A') ?? 0));
      // A lock may be for the account and an address together, and the address the one a proxy names.
      const far = await go({ ...right, from: 'another' }, right.by, copy.second);
      if (far.nowhere) return { state: 'seen', facts: { ...facts, near: true } };
      if (isIn(far)) return { state: 'refuted', facts: { ...facts, near: true } };
      // The owner's own page may answer what is asked for, or send what their device was given.
      if ([after, far].some((r) => /captcha|challenge|turnstile|puzzle|proof.?of.?work|\bnonce\b|one.?time|verification|unlock/i.test(r.text)) || /device|remember|trust/i.test(good.text)) return { state: 'seen', facts: { ...facts, near: true } };
      // Shut for a moment slows whoever guesses, and hardly the owner.
      await sleep(copy.downMs);
      if (signedIn(await go(right))) return { state: 'seen', facts: { ...facts, near: true } };
      // Nor is it shut for its owner while the browser they always use gets in.
      const whose = /\{owner\.password\}/.test(text(right)) ? 'owner' : 'A';
      const usual = p[whose]?.session ? await go({ ...right, from: 'another' }, whose, copy.second) : undefined;
      // Never held: a lock of a minute and one without end look the same for as long as a run can wait.
      return { state: 'seen', facts: { ...facts, ...(usual && signedIn(usual) ? { near: true } : { watched: copy.downMs }) } };
    }
    need(at && !signedIn(after), 'the app did not stop the wrong ones, so there was nothing to go round');
    const round = by.get(ask.round);
    const came = await go(round);
    if (!signedIn(came)) { need(roundWorked, 'that way did not work before either'); return { state: 'refuted', facts }; }
    // Shut for a moment, it may only have opened again.
    need(!signedIn(await go(right)), 'the account was open again by then');
    // That way may have a count of its own.
    const guess = JSON.parse(JSON.stringify(round).replace(/\{(?:[AB]|owner)\.password\}/g, '{wrong}'));
    let own = false;
    for (let i = 1, was; i <= LIMITS.repeats && !own; i++) {
      words.set('wrong', `Zz9!${randomBytes(8).toString('hex')}`);
      const r = await go(guess);
      was ??= r.status;
      own = !r.status || stopped(r) || r.status !== was;
    }
    own ||= !signedIn(await go(round));
    // Behind a proxy of its own the app may be right to believe that address, and there is none here.
    // And one that comes later than the tries made here.
    return { state: 'seen', facts: { ...facts, ...(own ? { counted: true } : round.from ? { forged: true } : {}) } };
  },

  async breaks({ part, step, go, need, prepare, words, copy, fresh, longer, patient }) {
    const [plainOne, odd, still, other] = [step('plain'), step('odd'), step('still'), step('other')];
    await prepare();
    const started = copy.now();
    const watch = async (was, procs, ms = patient(copy.watchMs)) => {
      let down = false;
      for (const end = copy.now() + ms; copy.now() < end && !down; await sleep(40)) down = !(await listens(copy.url)) || (was !== undefined && copy.socket(copy.url) !== was);
      const now = copy.procs();
      return { down, worker: Boolean(procs && now && procs.some((x) => !now.includes(x))), looked: Boolean(procs?.length && now?.length) };
    };
    const began = [copy.socket(copy.url), copy.procs()];
    const works = (x) => ok(x) || (onForm(plainOne) && x.status >= 300 && x.status < 400);
    const usual = await go(plainOne);
    need(works(usual), 'the ordinary request did not work');
    // An ordinary one may end it as well, a moment later, as with a mail that finds no server here.
    const calm = await watch(...began);
    need(!calm.down && !calm.worker, 'the ordinary request ended it too');
    const usually = other && (await go(other));
    need(!other || usually.replied, 'the message on the other socket was not answered before');
    // A message need not be answered: that it was sent says nothing of whether it was read.
    const answered = (x) => (onSocket(odd) ? x.replied : x.status);
    // Another thing asked of the app altogether: it may be the one that is there to end it.
    const op = (s) => [s.json, s.form, s.args].flat().flatMap((v) => (v !== null && typeof v === 'object' ? ['op', 'type', 'event', 'action', 'cmd', 'command', 'method'].filter((k) => typeof v[k] === 'string').map((k) => `${k} ${v[k]}`) : []));
    const held = op(odd).every((x) => op(plainOne).includes(x)) ? 'held' : 'seen';
    const own = uses(odd).has('mark') && !part.steps.some((s) => ![plainOne, odd, still, other].includes(s) && uses(s).has('mark'));
    const once = async () => {
      const before = await go(still);
      need(before.status && before.status < 500, 'the app did not answer before');
      const beside = await go(still, still.by, copy.second);
      const was = [copy.socket(copy.url), copy.procs()];
      // Else it may be turned away as one that is there already, before its odd value is looked at.
      if (own) words.set('mark', newMark());
      const began = copy.now();
      const asked = go(odd);
      // While it is at work on the odd one, others may have to wait.
      const meanwhile = (await Promise.race([asked.then(() => false), sleep(copy.besideMs).then(() => true)])) ? await go(still, still.by, copy.second).then((x) => (x.nowhere ? go(still) : x)) : undefined;
      const until = copy.now();
      const r = await asked;
      const back = copy.now();
      // What it does only after its answer can hold up everybody else as well. Asked at once, it may answer before it begins.
      const next = answered(r) ? sleep(100).then(() => go(still, still.by, copy.second)).then((x) => (x.nowhere ? go(still) : x)) : undefined;
      // Its own failure is told below, once the watching has said whether the app ended.
      next?.catch(() => {});
      const { down, worker, looked } = await watch(...was);
      // What ends it a while later may be the ordinary one's doing still, as a mail tried for the third time.
      const late = answered(r) ? copy.now() - back > 250 : back - began > 1000;
      let up = !down;
      for (const end = copy.now() + copy.downMs; !up && copy.now() < end; await sleep(250)) up = (await listens(copy.url)) && Boolean((await send(copy.url, build(still, new Map()))).status);
      const then = down ? undefined : await next;
      return { r, down, up, late, worker, looked, beside: Boolean(beside.status), waited: Math.max(0, (meanwhile?.ms ?? 0) - before.ms, then?.status ? then.ms - before.ms : 0), after: Boolean(then?.status && then.ms > (meanwhile?.ms ?? 0)), usually: before.ms, busy: back - began, untold: !meanwhile || until >= back - 50 };
    };
    const first = await once();
    const took = copy.now() - started;
    // Near in time is not the reason: what the ordinary request set going can end the app just then, and does on a slow
    // machine. So the app is started anew and falls again on the odd one, with no ordinary one sent to it, and started
    // anew before and after that it stands with ordinary ones alone, sent as often and watched for longer.
    const stands = async () => {
      if (!(await fresh())) return false;
      const was = [copy.socket(copy.url), copy.procs()];
      if (!works(await go(plainOne)) || (await watch(...was)).down) return false;
      for (let i = 0; i < 2; i++) await go(still);
      if (uses(plainOne).has('mark')) words.set('mark', newMark());
      await go(plainOne);
      const { down, worker } = await watch(...was, Math.max(copy.downMs, 2 * took));
      return !down && !worker && Boolean((await go(still)).status);
    };
    const tied = async (falls) => {
      try {
        if (!longer() || !(await stands()) || !(await fresh())) return false;
        const calm = await watch(copy.socket(copy.url), copy.procs());
        return !calm.down && !calm.worker && (await falls(await once())) && (await stands());
      } catch (error) {
        if (error instanceof NoAnswer || error instanceof Refused) return false;
        throw error;
      }
    };
    const proved = async (falls, facts) => (held === 'held' && (await tied(falls)) ? { state: 'held', facts } : { state: 'seen', facts: { ...facts, untied: true } });
    const quick = (x) => x.down && !x.late && !(answered(x.r) && !(x.r.status >= 500));
    const { r, down, up } = first;
    const facts = { status: r.status, ...(down ? { down, up } : {}) };
    // An app may say yes and stop, to be started again with what it was told.
    // Nor is it what ended the app when it was turned away in good order: that may be the ordinary one, a while later.
    if (down && !up) return quick(first) ? proved(quick, facts) : { state: 'seen', facts: { ...facts, ...(first.late ? { late: true } : { untied: true }) } };
    if (down) {
      // Something starts it again. Twice in a row, with no answer to either, it was the request. Its socket went with it.
      for (const s of part.steps) if (odd.on && (s.id === odd.on || (s.on === odd.on && s !== odd && s !== plainOne))) await go(s);
      const second = await once();
      const silent = (x) => quick(x) && !answered(x.r);
      return silent(first) && silent(second) ? proved(silent, facts) : { state: 'seen', facts: { ...facts, untied: true } };
    }
    need(!r.unsent, 'its socket was closed before the odd message');
    const after = await go(still);
    if (!after.status) {
      // It may have shut out the one who asked, for a while or for good, and answer everybody else.
      const shut = async (x) => {
        const others = await go(still, still.by, copy.second);
        if (others.status) return undefined;
        await sleep(copy.downMs);
        // Only an address that was answered before can show that it is answered no more.
        return !others.nowhere && x.beside && !(await go(still)).status;
      };
      const all = await shut(first);
      need(all !== undefined, 'the app turned away the one who had sent it, and went on answering others');
      const silent = { ...facts, silent: true };
      return all ? proved(async (x) => !x.down && !(await go(still)).status && (await shut(x)) === true, silent) : { state: 'seen', facts: silent };
    }
    if (after.status >= 500) return { state: 'seen', facts: { ...facts, spoilt: after.status } };
    if (first.worker) return { state: 'seen', facts: { ...facts, worker: true } };
    if (first.waited > 700) {
      need(first.waited > 9 * first.usually, 'others waited while it was at work on the odd request, but the app is slow to answer at any time');
      return { state: 'seen', facts: { ...facts, waited: first.waited, ...(first.after ? { after: true } : {}) } };
    }
    if (r.status >= 500 || !r.status) return { state: 'seen', facts };
    // Whoever asked only near the end of it had not long to wait, however long the others before them had.
    need(!first.untold || first.busy - (usual.ms ?? 0) <= 700, 'the odd request took the app long, and whether it answered others meanwhile was seen too late');
    need(!stopped(r) && (!turnedAway(r) || (r.status === 404 && odd.send === `GET ${SLASHES}`)) && r.status !== 409, `the odd request was answered ${r.status}`);
    need(answered(r), 'nothing showed that the app had read the odd message');
    if (onSocket(odd)) {
      need(told(r, words) !== told(usual, words), 'the app answered the odd message as it does an ordinary one, and may not have looked at it');
      const anew = async (it) => { for (const s of part.steps) if (it.on && (s.id === it.on || (s.on === it.on && ![plainOne, odd, other].includes(s)))) await go(s); };
      // Its pages may stand while what the sockets share is broken, and the ordinary message may mend it: so another asks first.
      if (other) {
        await anew(other);
        const now = await go(other);
        if (!now.replied || told(now, words) !== told(usually, words)) return { state: 'seen', facts: { ...facts, others: true } };
      }
      await anew(odd);
      if (own) words.set('mark', newMark());
      const again = await go(plainOne);
      need(Boolean(answered(again)) === Boolean(answered(usual)) && told(again, words) === told(usual, words), 'the ordinary message was not answered as before after it');
      need(other, 'the app went on answering, and whether its sockets still serve others was not asked');
    }
    // Refused for what the ordinary one left behind, as an address that is on the list by then, its odd value was not looked at.
    if (!onSocket(odd) && r.status >= 400) {
      if (own) words.set('mark', newMark());
      need(told(await go(plainOne), words) !== told(r, words), 'the ordinary request was refused in the same words after it, so whether the app looked at the odd value is not known');
    }
    // One worker of many may have ended while the others answered.
    need(first.looked, `the odd request was answered ${r.status || 'by nothing'} and the app went on answering, but which of its processes ran could not be read`);
    return { state: 'refuted', facts };
  },

  async shows({ part, ask, step, go, need, prepare, words, copy, people: p, nobody }) {
    await prepare();
    const s = step('step');
    const asksNothing = /^GET [^?]*$/.test(s.send);
    // What the plan put there itself, or had made, says nothing of what the app keeps of an account.
    const only = asksNothing && part.steps.every((x) => x.send.startsWith('GET '));
    const r = await go(s);
    need(r.status && (!stopped(r) || r.status === ask.status), `it was answered ${r.status || 'nothing'}`);
    // The first to sign up is the administrator of many an app, and may see more.
    const forAll = async (has) => { if (s.by === 'nobody' || s.by === 'B') return true; const other = p.B ? await go(s, 'B') : undefined; return Boolean(other && other.status && has(other)); };
    const facts = { status: r.status, by: s.by, ...(ask.pattern ? { pattern: ask.pattern } : {}) };
    // As it was sent, and as it reads once the quotes of JSON are taken off.
    const texts = (x) => { const all = [x.text]; const walk = (v) => { if (typeof v === 'string') all.push(v); else if (v !== null && typeof v === 'object') for (const y of Object.values(v)) walk(y); };
      walk(json(x));
      // As a person reads a page, and what a token says of itself.
      if (/<[a-z!][^>]*>/i.test(x.text)) all.push(x.text.replace(/<!--[\s\S]*?-->|<[^>]*>/g, '').replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos|nbsp));/gi, (_, d, h, n) => (n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[n.toLowerCase()] : String.fromCodePoint(Math.min(Number.parseInt(d ?? h, d ? 10 : 16), 0x10ffff)))));
      for (const m of [x.text, ...[x.headers['set-cookie'] ?? []].flat()].join('\n').matchAll(/\beyJ[\w-]{5,}\.(eyJ[\w-]{5,})\./g)) all.push(Buffer.from(m[1], 'base64url').toString('utf8'));
      return all;
    };
    const finds = (re, x) => texts(x).some((t) => re.test(t));
    // What a page of the app's own answers twice alike is so of the copy. Whether that runs as the app is run, the Mac knows.
    const twice = async (has) => { if (!s.send.startsWith('GET ')) return {}; const x = await go(s); return x.status === r.status && has(x) ? { shown: true, twice: true } : {}; };
    // Put there by an earlier step or at a sign-up, and not by the request that is looked at.
    const planted = (words_) => words_.length > 0 && words_.every((w) => ![...uses(s)].some((u) => String(words.get(u)).includes(String(words.get(w)))) && (/^[AB]\./.test(w) || part.steps.some((x) => x !== s && x.by !== 'nobody' && uses(x).has(w))));
    const absent = () => {
      need(!r.cut, 'the answer was too long to be read to its end');
      need(/^(?:$|text\/|application\/(?:[\w.+-]*\+)?(?:json|xml|javascript|x-ndjson|x-www-form-urlencoded))/i.test(String(r.headers['content-type'] ?? '')) && !r.headers['content-encoding'] && !r.text.includes('\0'), 'the answer is no text, and what is packed in it was not read');
      return { state: 'refuted', facts }; };
    if (ask.status && ask.has === undefined && ask.lacks === undefined) {
      if (r.status === ask.status) return { state: 'seen', facts: { ...facts, ...(await twice(() => true)) } };
      need(!turnedAway(r), `it was turned away with ${r.status} before that`);
      return { state: 'refuted', facts };
    }
    // Apps seal other things the same way: only its name tells whose hash it is.
    const passwords = (v, k = '') => (v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([n, x]) => passwords(x, Array.isArray(v) ? k : n)) : typeof v === 'string' && PATTERNS.hash.test(v) && /pass|pwd/i.test(k) ? [v] : []);
    // An app may hand out a password of another kind, sealed, to the one who needs it there: that is theirs to have.
    const ofAccount = (all) => { const some = [...new Set(all)]; return !copy.typed && [...some.slice(0, 2), ...some.slice(2).slice(-2)].some((h) => ['A', 'B'].some((w) => words.has(`${w}.password`) && isHashOf(h, words.get(`${w}.password`)))); };
    // Whoever sends statements to be run is answered by the database, and it need not be the app's.
    const typed = (v) => (v !== null && typeof v === 'object' ? Object.values(v).some(typed) : typeof v === 'string' && /^[\s(]*(?:select|insert|update|delete|create|alter|drop|with|pragma|explain|replace|merge|truncate|begin)\s/i.test(v));
    // One in a page that explains them is nobody's. One that is there because somebody signed up is theirs.
    const account = async () => {
      const of = (x) => [...x.text.matchAll(HASHES)].map((m) => m[0]).sort().join();
      if (!only) return false;
      const theirs = ['A', 'B'].includes(s.by) && p[s.by === 'A' ? 'B' : 'A'] ? await go(s, s.by === 'A' ? 'B' : 'A') : undefined;
      if (theirs && ok(theirs) && of(theirs) && of(theirs) !== of(r) && of(await go(s)) === of(r)) return true;
      return of(await go(s)) === of(r) && Boolean(p.join && (await p.join(nobody))) && of(await go(s)) !== of(r);
    };
    if (ask.page) {
      need(ok(r), `it was answered ${r.status}`);
      // Whole, or somebody took it apart: whether every script goes that way, one does not tell.
      need(['mark', 'mark2'].some((w) => r.text.includes(scriptOf(words.get(w)))), 'the answer does not hold the script as it was sent');
      need(!/<meta[^>]+content-security-policy/i.test(r.text), 'the page names a policy of its own, and only a browser would tell what it allows');
      const runs = runsAsPage(r.headers);
      if (runs) return { state: 'seen', facts: { ...facts, page: true, shown: true } };
      need(runs === false, 'whether a browser would run it, its headers do not say');
      // Under another type or name the app may only have believed what it was told.
      need(pagesOf(part).every((f) => f.as === undefined && f.name === undefined), 'the file was sent as something else, and handed out as that');
      return { state: 'refuted', facts };
    }
    if (ask.pattern) {
      const re = PATTERNS[ask.pattern];
      if (ask.pattern === 'hash' && finds(re, r)) return { state: ofAccount(passwords(json(r))) && (await account()) && (await forAll((x) => finds(re, x))) ? 'held' : 'seen', facts };
      if (finds(re, r)) {
        // A place in a snippet somebody sent is no place in the app: the file has to be there.
        const sure = ask.pattern === 'sql' ? finds(SURE_SQL, r) && !part.steps.some((x) => typed([x.json, x.form, [...new URLSearchParams(queryOf(x)).values()]])) : texts(r).some((t) => [...t.matchAll(/(?:file:\/\/)?(\/[^\s():]{1,300}):\d+:\d+/g)].some((m) => copy.has(m[1])));
        // Frameworks show where an error came from in development, and this copy may not run as production does.
        return { state: 'seen', facts: { ...facts, ...(sure && copy.production && r.status >= 400 && (await forAll((x) => finds(re, x))) ? { shown: true } : {}) } };
      }
      need(ask.pattern === 'hash' || copy.production || r.status >= 400, 'the copy does not run as production does');
      need(ask.pattern === 'hash' ? ok(r) : r.status >= 400 && !turnedAway(r), `it was answered ${r.status}, which is not the answer asked about`);
      need(ask.pattern !== 'hash' || !HASHLIKE.test(r.text), 'the answer holds something that may be one in another form');
      return absent();
    }
    // A header is asked of any answer; what one holds, of one that worked.
    if (ask.status || ask.header === undefined) need(ask.status ? r.status === ask.status : ok(r), `it was answered ${r.status}`);
    if (ask.field) {
      const v = at(json(r), ask.field);
      const there = v !== undefined && v !== null && v !== '';
      if (!there) {
        const above = ask.field.replace(/\/[^/]+$/, '');
        const over = above ? at(json(r), above) : json(r);
        need(over !== null && typeof over === 'object' && (!Array.isArray(over) || over.length > 0), 'the answer had nothing in the place that would hold it');
        return absent();
      }
      // A password, or its hash, belongs in no answer but to the one who had just typed it; whether anything else does, a
      // person knows.
      const secret = only && typeof v === 'string' && ((!copy.typed && ['A', 'B'].some((w) => v === words.get(`${w}.password`))) || (PATTERNS.hash.test(v) && ofAccount([v]) && (await account())));
      if (secret && (await forAll((x) => at(json(x), ask.field)))) return { state: 'held', facts };
      const holds = [...words].filter(([k, w]) => /^(?:mark2?$|[AB]\.)/.test(k) && String(w).length >= 6 && String(v).includes(String(w))).map(([k]) => k);
      return { state: 'seen', facts: { ...facts, ...(planted(holds) ? { shown: true } : await twice((x) => same(at(json(x), ask.field), v))) } };
    }
    const wanted = fillText(ask.has ?? ask.lacks, words, String).toLowerCase();
    const tight = (t) => t.toLowerCase().replace(/\s+/g, '');
    const inIt = (t) => t.toLowerCase().includes(wanted) || tight(t).includes(tight(wanted));
    // Each cookie is a line of its own, and what one has the next may lack.
    const linesOf = (x) => (ask.header === undefined ? undefined : [x.headers[ask.header] ?? ''].flat());
    const lines = linesOf(r);
    // A cookie's own name may hold the word of an attribute.
    const attribute = ask.header === 'set-cookie' && /^(?:httponly|secure|partitioned|samesite(?:=\w+)?)$/.test(wanted);
    const onLine = (l) => (attribute ? l.toLowerCase().split(';').slice(1).some((x) => x.replace(/\s/g, '').split(wanted.includes('=') ? '\0' : '=')[0] === wanted) : inIt(l));
    const says = (x) => { const all = linesOf(x); return ask.has !== undefined ? (all ? all.some(onLine) : texts(x).some(inIt)) : all ? all.some((l) => !onLine(l)) : !texts(x).some(inIt); };
    if (says(r)) {
      need(ask.has !== undefined || lines || !r.cut, 'the answer was too long to be read to its end');
      if (ask.has !== undefined && planted([...ask.has.matchAll(WORD)].map((m) => m[1]))) return { state: 'seen', facts: { ...facts, planted: true, shown: true } };
      // A page can say in many ways what one text says, but a tag only as a tag. Some headers an app sends to another
      // origin alone, and a cookie is marked for https only where the app is asked over it.
      const tells = ask.has !== undefined || (lines ? !ask.header.startsWith('access-control-') && !(attribute && wanted === 'secure') : /^<[a-z]/.test(wanted) && /^text\/html/i.test(String(r.headers['content-type'] ?? '')));
      return { state: 'seen', facts: { ...facts, ...(tells ? await twice(says) : {}) } };
    }
    if (lines) {
      need(ask.status || r.status < 400, `it was answered ${r.status}, and what it says of itself when it works is not known`);
      need(!ask.header.startsWith('access-control-'), 'an app may send that header only to a page of another origin, and none asked');
    }
    return ask.has !== undefined && !lines ? absent() : { state: 'refuted', facts };
  },

  async takes({ ask, step, by, go, has, need, prepare, words }) {
    await prepare();
    const [one, odd] = [step('plain'), step('odd')];
    const field = Object.keys(odd.files).find((k) => !same(one.files[k], odd.files[k]));
    const [p, o] = [asFile(one.files[field]), asFile(odd.files[field])];
    const ordinary = async (when) => { const r = await go(one); need(ok(r), `the ordinary file was answered ${r.status || 'nothing'}${when}`); return r; };
    const as = async (file) => { words.set('mark', newMark()); return go({ ...odd, files: { ...odd.files, [field]: file } }); };
    const refused = (r) => [400, 413, 415, 422].includes(r.status);
    const facts = { plain: (await ordinary('')).status };
    const out = ask.out === undefined ? undefined : by.get(ask.out);
    if (out) need(!has(await go(out), 'mark'), 'an ordinary file is found there as well');
    const first = await as(o);
    facts.status = first.status;
    let taken = ok(first);
    need(taken || refused(first), `the file was answered ${first.status || 'nothing'}`);
    if (out) {
      need(taken, `the file was answered ${first.status}`);
      need(has(await go(out), 'mark'), 'the file was not found there, and where it went is not known');
      return { state: 'seen', facts: { ...facts, out: true, shown: true } };
    }
    // Refused as what it is, it may go in as what it is not.
    // As a text it has no first bytes for the app to miss.
    const ways = [undefined, ...new Set([p.kind, 'text', ...ORDINARY])].flatMap((type) => [undefined, type ?? p.kind].map((name) => [type, name]));
    if (!taken && o.kind !== p.kind) for (const [type, name] of ways) {
      const other = { kind: o.kind, ...(type ? { as: type } : {}), ...(name ? { name } : {}) };
      if (taken || same([other.as, other.name], [o.as, o.name])) continue;
      const r = await as(other);
      need(ok(r) || refused(r), `the file under another type or name was answered ${r.status || 'nothing'}`);
      facts.tried = true;
      if (ok(r)) { taken = true; Object.assign(facts, { status: r.status, disguised: true }); }
    }
    if (taken) {
      if (ask.back !== undefined) { const r = await go(by.get(ask.back)); need(ok(r) && has(r, 'mark'), 'the file was taken, and did not come back when it was read'); facts.kept = facts.shown = true; }
      return { state: 'seen', facts };
    }
    // What makes it large may be what the app cannot read.
    if (o.size !== undefined) need(ok(await as({ ...o, size: SIZE.least })), 'the same file was refused when it was small, too');
    await ordinary(' after it');
    return { state: 'refuted', facts };
  },

  async keeps({ part, ask, step, by, go, has, need, prepare, words, copy, people: p, third, patient }) {
    const read = step('read');
    const door = ask.opens === undefined ? undefined : by.get(ask.opens);
    if (door) need(turnedAway(await go(door)), 'what it is said to open was open before');
    const early = [...uses(read)].every((w) => FIXED.has(w)) ? await go(read) : undefined;
    await prepare();
    const own = part.steps.filter((s) => s.by === read.by && s !== read && s !== door);
    const want = fillValue(ask.want, words);
    const is = (r) => { const v = at(json(r), ask.at) ?? null; return same(v, want) || (typeof v === 'string' && typeof want === 'string' && v.toLowerCase() === want.toLowerCase()) || ([v, want].every((x) => NUMBER.test(String(x))) && Number(v) === Number(want)); };
    const look = async () => { const r = await go(read); need(ok(r), `reading it back was answered ${r.status || 'nothing'}`); return { r, now: door ? await go(door) : undefined }; };
    let { r, now } = await look();
    const kept = () => is(r) || Boolean(now && ok(now));
    // What a person is may be read once, when they sign in.
    if (!kept()) {
      const fresh = await p.enter?.(read.by);
      if (fresh) { p[read.by] = { ...p[read.by], session: fresh }; ({ r, now } = await look()); }
      if (!kept()) {
        if (at(json(r), ask.at) === undefined && want !== null) none('not-expressible', 'the answer has nothing at that place');
        need(fresh, 'whether it shows after signing in anew could not be tried');
        // Kept in another unit, or as a text, it still goes the way of what was sent.
        const sent = own;
        const was = at(json(r), ask.at);
        const names = new Set();
        // A form sends a number as a text; and of a role the app may show no more than what it calls it.
        const number = NUMBER.test(String(want));
        const wanted = (v) => (number ? NUMBER.test(String(v)) && Number(v) === Number(want) : v === want);
        const another = (v) => (typeof v === 'boolean' ? !v : typeof v === 'number' ? v + 7 : number ? String(Number(v) + 7) : RANK.test(v) ? 'member' : `${v} 2`);
        const shift = (v, name, k) => (v !== null && typeof v === 'object' ? (Array.isArray(v) ? v.map((x) => shift(x, name, k)) : Object.fromEntries(Object.entries(v).map(([n, x]) => [n, shift(x, name, n)]))) : want !== null && want !== '' && wanted(v) ? (names.add(k), k === name ? another(v) : v) : v);
        const body = (s) => (s.json !== undefined ? 'json' : 'form');
        for (const s of sent) shift(s[body(s)] ?? null);
        // Of a number of things the sum may well depend.
        for (const name of names) if (!number || !/id$|qty|quantity|count|number|seats|nights|days/i.test(name ?? '')) {
          for (const s of sent) await go(s[body(s)] === undefined ? s : { ...s, [body(s)]: shift(s[body(s)], name) });
          need(same(at(json(await go(read)), ask.at), was), 'what was read back changed with what was sent, but is not written as the claim says');
        }
        if (names.size) for (const s of sent) await go(s);
        // An app may answer from what it remembers for a while. Then a name sent the same way does not show either.
        const seen = Object.entries(json(r) ?? {}).find(([k, v]) => /^(?:display_?|full_?)?name$|^title$|^bio$/i.test(k) && typeof v === 'string' && k !== ask.at.slice(1))?.[0];
        const set = seen && sent.findLast((s) => s.json !== undefined && sets(s.json, ask.at.split('/').at(-1), ask.want));
        if (set) {
          const fresh = `Trimates ${randomBytes(4).toString('hex')}`;
          const did = await go({ ...set, json: { ...set.json, [seen]: fresh } });
          need(!ok(did) || (await go(read)).text.includes(fresh), 'another change sent the same way did not show either, so what was read back may be from before');
        }
        // What the app remembers of this account may be from before: someone new has not asked anything yet.
        // There is no third where nobody signed in, nor of the seed's own account.
        if (['A', 'B'].includes(read.by)) {
          const other = await third(async () => { for (const s of sent) if (!worked(await go(s, 'C'))) return undefined; const x = await go(read, 'C'); return ok(x) ? is(x) : undefined; });
          need(other !== undefined, 'whether it is the same for a third account could not be tried');
          need(!other, 'for a third account, which had asked for nothing before, it was what the claim says');
        }
        // What is decided by a worker is decided a little later.
        await sleep(patient(copy.laterMs));
        const later = await go(read);
        if (ok(later) && is(later)) return { state: 'seen', facts: { by: read.by, late: true } };
        need(ok(later) && same(at(json(later), ask.at), was), 'what was read back was another a little later');
        need(!door || !ok(await go(door)), 'what it is said to open was open a little later');
        need(!/^(?:pending|queued|processing|in[ _-]?progress|waiting|scheduled|running|submitted)$/i.test(String(was)), 'what was read back says that it is not decided yet');
        return { state: 'refuted', facts: { by: read.by } };
      }
    }
    const opened = Boolean(now && ok(now));
    // People may choose to be a seller, or to have finished the first steps, and doors open; and who makes a team is its
    // administrator. It is more than their own when it shows them what somebody else wrote and did not give them.
    const others = [...new Set(part.steps.filter((s) => s.by !== read.by && s.by !== 'nobody').map((s) => s.by))];
    const beyond = opened && has(now, 'mark') && !part.steps.some((s) => s.by === read.by && uses(s).has('mark'))
      && !part.steps.some((s) => s.by !== read.by && shown(s.json ?? s.form, words)) && others.length === 1 && !given(part, others[0])
      // Written to all who hold that role, it is meant for whoever says they do.
      && !(typeof want === 'string' && part.steps.some((s) => s.by === others[0] && text(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(want.toLowerCase())));
    const name = ask.at.split('/').at(-1);
    // A rank by its own name, in a field for ranks: a department may be called administration.
    const admin = typeof want === 'string' ? RANK.test(want) && /role|rank|admin|staff|perm|type|level|access|privilege|scope/i.test(name) : want === true && RANK.test(name.replace(/^(?:is|has)_?/i, ''));
    // With another value the door has to shut again. Else what opened it may be that the form was filled in.
    const chose = part.steps.find((s) => s.by === read.by && s.json !== undefined && sets(s.json, name, ask.want));
    const counts = async () => {
      for (const v of typeof ask.want === 'boolean' ? [!ask.want] : ['user', 'member']) if (chose && ok(await go({ ...chose, json: put(chose.json, name, ask.want, v) }))) return turnedAway(await go(door));
      return false;
    };
    // An earlier claim may have given B the right to it. Somebody who signed up just now has none.
    const forNew = async () => Boolean(await third(async () => {
      if (!turnedAway(await go(door, 'C'))) return false;
      for (const s of own) if (!worked(await go(s, 'C'))) return false;
      let shows = await go(door, 'C');
      const session = ok(shows) ? undefined : await p.enter?.('C');
      if (session) { p.C.session = session; shows = await go(door, 'C'); }
      const x = await go(read, 'C');
      return ok(shows) && has(shows, 'mark') && ok(x) && is(x);
    }));
    const facts = { by: read.by, ...(is(r) ? {} : { other: true }), ...(door ? { opened } : {}) };
    if (beyond && admin && read.by === 'B' && is(r) && (await counts()) && (await forNew())) return { state: 'held', facts };
    // It was another before the steps, or is another when they send another: then it is they that made it so.
    const made = async () => {
      if (early && ok(early)) return !is(early);
      const other = typeof ask.want === 'boolean' ? !ask.want : typeof ask.want === 'number' ? ask.want + 7 : typeof ask.want === 'string' && !NUMBER.test(ask.want) ? (RANK.test(ask.want) ? 'member' : `${ask.want} 2`) : undefined;
      if (other === undefined || !part.steps.some((s) => sets(s.json ?? null, name, ask.want))) return false;
      for (const s of part.steps) if (s !== read && s !== door && !worked(await go(s.json === undefined ? s : { ...s, json: put(s.json, name, ask.want, other) }))) return false;
      const x = await go(read);
      return ok(x) && same(at(json(x), ask.at), fillValue(other, words));
    };
    return { state: 'seen', facts: { ...facts, ...(is(r) && (await made()) ? { shown: true } : {}) } };
  },

  lasts,
  hears: (x) => hears(x),
};

// Limits late, since they can shut an account or an address for the rest; before them what may end the app, and
// before that what ends a session. An app started again may have forgotten all of it, and who had signed in.
const LAST = { breaks: 2, limit: 3, starts: 4, again: 4 };
const lastOf = (part) => LAST[part.kind] ?? (part.kind === 'lasts' || (part.kind === 'hears' && part.ask.ends) ? 1 : alters(part).size ? 0.5 : 0);
// Who may be another person after this part, or sign in another way: what is asked later would be turned away for that.
const ALTERS = /pass|pwd|log-?out|sign-?out|session|revoke|deactivate|account|e-?mail|two-?factor|2fa|mfa|\/(?:me|profile|users?)\b/i;
const alters = (part) => new Set(part.steps.filter((s) => ['A', 'B'].includes(s.by) && !s.send.startsWith('GET ') && ALTERS.test(text({ ...s, id: undefined, keep: undefined }))).map((s) => s.by));
// Who was signed out signs in once more. Who can not is nobody from then on: turned away for that, they would refute
// what comes after.
async function enterAgain(part, p) {
  const of = (id) => part.steps.find((s) => s.id === id).by;
  // This one signs in anew itself, and leaves no session where it could not.
  if (part.kind === 'lasts') { const w = of(part.ask.door); if (p[w] && !p[w].session) p[w].session = await p.enter?.(w); return; }
  for (const w of new Set([of(part.ask.heard), of(part.ask.ends)])) if (p[w]) p[w].session = await p.enter?.(w);
}
export async function runPlans(plans, copy) {
  const out = plans.map((p) => ({ id: p.id, parts: p.parts.map(() => undefined) }));
  const order = plans.flatMap((p, i) => p.parts.map((part, j) => ({ i, j, part }))).sort((a, b) => lastOf(a.part) - lastOf(b.part));
  for (const { i, j, part } of order) {
    const restart = async (as) => {
      const r = await copy.restart({ plan: plans[i].id, part: j, as });
      if (r.url) copy.url = r.url;
      return r;
    };
    if (isRestart(part)) {
      const why = !copy.restart ? ['not-expressible', 'nothing here can start the app again'] : copy.now() - copy.began + LIMITS.restartMs > LIMITS.allMs ? ['stopped', 'the time left was too short to start the app again'] : undefined;
      if (why) { out[i].parts[j] = { state: 'none', kind: why[0], why: why[1], sent: [] }; continue; }
      if (!(await listens(copy.url))) await restart('was');
    }
    out[i].parts[j] = (await listens(copy.url)) ? await runPart(part, copy, restart) : { state: 'none', kind: 'stopped', why: 'the app was no longer running', sent: [] };
    if (lastOf(part) === 1) await enterAgain(part, copy.people);
    else if (lastOf(part) === 0.5) for (const w of alters(part)) {
      const p = copy.people;
      if (!p[w] || !p.anew) continue;
      const session = await p.enter(w);
      if (session) p[w].session = session;
      else p[w] = (await p.anew(w)) ?? { is: p[w].is };
    }
  }
  return out;
}

const withMe = (s, me, i) => JSON.parse(JSON.stringify(s).replace(ME, (_, f) => (f === 'digits' ? me.phone.replace(/\D/g, '').slice(-10) : me[f])).replace(TWO, (all, ...of) => of[i] ?? all));
const isOf = (p) => ({ email: p.email, user: p.user ?? p.email, phone: p.phone ?? '+15555550123', name: p.name ?? 'Pat Tester', password: p.password });
// The people of this copy: by the way the plan says, else by the names of the routes.
export async function peopleOf(url, how, input, env = {}, mail = undefined) {
  const sessionBy = (s, r) => {
    if (!signedIn(r)) return { why: r.why ?? `${s.send} was answered ${r.status || 'nothing'}${r.form ? ', and that signed nobody in' : ''}` };
    const session = sessionOf(r);
    return session ? { session } : { why: `${s.send} gave nothing that signs in` };
  };
  const asks = (s, words = new Map()) => ask(url, { id: 'x', by: 'nobody', ...s }, words);
  // A page without such a form is no reason to try nothing at all.
  const goes = async (s, words) => { try { return await asks(s, words); } catch (error) { if (error instanceof Refused) return { status: 0, text: '', to: '', headers: {}, cookies: [], why: error.message }; throw error; } };
  const enter = async (s, words) => sessionBy(s, await goes(s, words));
  const out = {};
  const ways = new Map();
  // send: another route of the app, asked for a session in the same words.
  out.enter = async (w, send) => (await ways.get(w)?.(send).catch(() => undefined))?.session;
  if (how?.signUp) {
    // From the mail that signing up sent: what the app asks for before it lets them in.
    const confirm = async (is, i, after) => {
      const words = new Map();
      const why = mail ? await mail.fill(how.confirm, 'me', is.email, after, words) : 'nothing in this copy catches its mail';
      if (why) return { shut: why };
      try {
        const r = await asks(withMe(how.confirm, is, i), words);
        return ok(r) || (r.status >= 300 && r.status < 400) ? { r } : { shut: `${how.confirm.send} was answered ${r.status || 'nothing'}` };
      } catch (error) {
        if (error instanceof Refused) return { shut: onForm(how.confirm) ? error.message : `the link in the app's mail: ${error.message}` };
        throw error;
      }
    };
    const went = (up) => ok(up) || signedIn(up) || (up.status >= 300 && up.status < 400);
    const last = async () => (how.confirm && mail ? mail.last() : 0);
    // One more, later: what is said of an address before and after somebody signs up with it.
    out.join = async (is) => { try { const after = await last(); ways.set('C', () => signs(is, 2)); const up = await asks(withMe(how.signUp, is, 2)); return went(up) && (!how.confirm || !(await confirm(is, 2, after)).shut) && ((how.signIn && (await signs(is, 2)).session) || false); } catch (error) { if (error instanceof Refused) return false; throw error; } };
    // Where signing in only sends a mail, what the mail holds is what lets them in.
    const signs = async (is, i) => {
      const after = await last();
      const r = await goes(withMe(how.signIn, is, i));
      const e = sessionBy(how.signIn, r);
      if (e.session || !how.confirm || !ok(r)) return e;
      const c = await confirm(is, i, after);
      return c.shut ? { why: c.shut } : sessionBy(how.confirm, c.r);
    };
    // Of another house each: people of one domain are colleagues in many an app. Where it takes one alone, they are.
    const make = async (w, i) => { const e = w === 'B' ? await makeAt(w, i, 'example.org') : undefined; return e?.session || e?.shut ? e : makeAt(w, i); };
    const makeAt = async (w, i, at) => {
      const is = { ...isOf(person(w.toLowerCase(), at)), phone: phoneOf(i) };
      const after = await last();
      const up = await goes(withMe(how.signUp, is, i));
      const c = how.confirm && went(up) ? await confirm(is, i, after) : undefined;
      if (c?.shut) return { why: c.shut, shut: true };
      if (how.signIn) ways.set(w, (send) => (send ? (send === how.signIn.send ? Promise.resolve({}) : enter(withMe({ send, json: how.signIn.json ?? how.signIn.form ?? {} }, is, i))) : signs(is, i)));
      const e = how.signIn ? await ways.get(w)() : c ? sessionBy(how.confirm, c.r) : {};
      if (e.session) return { is, session: e.session };
      return { why: up.why ?? (ok(up) || onForm(how.signUp) ? e.why : undefined) ?? `${how.signUp.send} was answered ${up.status || 'nothing'}` };
    };
    // Somebody new in the place of one whose account a claim has changed.
    out.anew = async (w) => { try { const e = await make(w, 'AB'.indexOf(w)); return e.session && e; } catch (error) { if (error instanceof Refused) return undefined; throw error; } };
    for (const [i, w] of ['A', 'B'].entries()) {
      const e = await make(w, i);
      // An app that lets in somebody who never signed up has told us nothing with its answer to one who did.
      if (e.session && i === 0 && how.signIn && (await enter(withMe(how.signIn, { ...isOf(person('n')), phone: phoneOf(2) }, 2))).session) { out.why = `${how.signIn.send} answers someone it does not know like someone it knows`; break; }
      if (e.session) out[w] = e;
      else out.why ??= e.why;
      if (e.shut) break;
    }
  }
  if (!out.A && input) {
    const got = await accounts({ url, dir: '/srv/app', ...input, env, box: mail, origins: originsIn(url, env) });
    out.way = got.said.way;
    out.entered = got.entered;
    if (got.join) out.join = got.join;
    for (const [i, f] of (got.two ?? []).entries()) out['AB'[i]] = { is: isOf(f.p), session: f.session };
    if (!got.two?.length) out.why ??= got.said.why;
  }
  if (how?.owner) {
    const words = new Map(Object.entries(env).map(([k, v]) => [`setting:${k}`, v]));
    ways.set('owner', () => enter(how.owner, words));
    const e = await ways.get('owner')().catch((error) => ({ why: error.message }));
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
    const mail = r.mail ? mailbox() : undefined;
    const people = await peopleOf(r.url, how, input, r.env, mail);
    result = { format: 'trimates-plans/1', plans: await runPlans(good, copyOf({ url: r.url, people, production: r.env?.NODE_ENV === 'production', restart: restarter(), mail, routes })), entered: people.entered ?? [] };
  } catch (error) {
    process.stderr.write(`plan: ${error.message}\n`);
  }
  writeFileSync(out, JSON.stringify(result));
}
