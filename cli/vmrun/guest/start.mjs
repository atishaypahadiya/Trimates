// Starts the app in the VM and says whether it answers, as root, after the run wall is up:
//   node start.mjs <recipe> <result>
// The databases the recipe names, then its migrations and seeds as the app's user, then the app itself, up to
// three times: each time it does not answer, the names of settings its log says are missing get made-up values.
// A try that got further than all before it does not count against the three (tries).
// An app is up when it listens on any port and answers an ordinary GET with anything but a server error, a 404
// included: an API with no route at / is still up.
import { spawnSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keepMark, keepSince, offIn, touchedIn } from './compare.mjs';
import { hider, plainWords, valuesIn } from './hide.mjs';
import { MAIL_ENV, startMail } from './mail.mjs';
import { ANSI, errorLine, lastLines, logLines, ownLine, printable } from './reasons.mjs';

const APP_USER = 'app';
const UNIT = 'trimates-app';
const ATTEMPTS = 3;
const WAIT_MS = 120_000;
// However much further each gets. The Mac reads no count above this (readStart in src/run/vm.ts).
const MOST_TRIES = 10;
// How long the server beside a page is waited for once the page answers.
const BESIDE_MS = 60_000;
const REQUEST_MS = 30_000;
// How long after its first answer a server a model's recipe started must still be there.
const STAYS_MS = 10_000;
const STEP_MS = 300_000;
// What of the steps before the app is sent: the Mac reads five in all (readStart in src/run/vm.ts).
const MOST_BEFORE = 4;
// Node's inspector, which a dev server can open beside the app: never the app.
const NOT_APP = new Set([9229, 9230]);
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_ADDED = 20;
const SECRET = /KEY|SECRET|TOKEN|PASSWORD|PASS|PRIVATE|CREDENTIAL|SALT/;
export const PG_URL = 'postgresql://app:app@127.0.0.1:5432/app';
export const MYSQL_URL = 'mysql://app:app@127.0.0.1:3306/app';
export const REDIS_URL = 'redis://127.0.0.1:6379';
export const MONGO_URL = 'mongodb://127.0.0.1:27017/app';

const cut = (s, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const MAX_NEED = 2400;
// What the VM sends of each need. Never cut: a value cut in two is no longer one the Mac would know, were one left.
// One too long to send is still said, in Trimates' words, so the Mac never takes the copy for complete.
export const sendable = (needs) => needs.map((n) => printable(n)).map((n) => (n.length <= MAX_NEED ? n : 'something it needs could not be set up, and what the VM read of it is too long to send'));

// The value that leaves a protection on, for a switch of one: a copy weaker than the app proves nothing about it.
// The same rule as src/run/weakens.ts, which weakens.test.ts holds this to.
const PROTECTS = /(?:^|_)(?:AUTH(?!ORS?(?:_|$))\w*|LOGIN|SIGN_?IN|SESSIONS?|JWT|OAUTH|SSO|2FA|MFA|OTP|CAPTCHA|RECAPTCHA|TURNSTILE|CSRF|XSRF|CORS|CSP|HSTS|HELMET|SECUR\w*|RATE_?LIMIT\w*|LIMITER|THROTTL\w*|VERIF\w*|VALIDAT\w*|SIGNATURES?|PERMISSIONS?|RBAC|ACL|RLS|GUARDS?|FIREWALL|PROTECT\w*|ENCRYPT\w*|SANITI[SZ]\w*|PAYWALL|SSRF|WAF|(?:CODE|SCRIPT|EVAL|EXEC\w*|PLUGINS?|WORKER|PROCESS|VM|RUNNER)_SANDBOX)(?=_|$)/;
const OFF = /(?:^|_)(?:DISABLED?|SKIP\w*|BYPASS\w*|NO|WITHOUT|IGNORE\w*|OFF|INSECURE|UNSAFE|MOCK\w*|FAKE\w*|DUMMY|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PUBLIC|HTTP|PRIVATE|UNAUTH)\w*|DANGEROUS\w*)(?=_|$)/;
const ITS_OWN = /^(?:DB|DATABASE|TYPEORM|PG|POSTGRES\w*|MYSQL|MARIADB|REDIS|MONGO\w*|SMTP|MAIL\w*|EMAIL|MINIO|S3|AWS)_(?:\w+_)?SECURE$/;
const OPENS = /(?:^|_)(?:INSECURE|UNSAFE|DANGEROUS\w*|BYPASS\w*|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PRIVATE|UNAUTH)\w*)(?=_|$)/;
const SHOWS = /(?:^|_)(?:INTROSPECTION|PLAYGROUND|GRAPHIQL|(?:APOLLO|GRAPHQL|GQL)_SANDBOX|DEBUG|DEMO|DEV|DEVELOPMENT)(?:_(?:MODE|ENABLED?|DISABLED?|ALLOWED|LOGIN|UI|PAGE))*$/;
const SANDBOX = /(?:^|_)SANDBOX(?=_|$)/;
const TILL = /(?:^|_)(?:PAY\w*|STRIPE|BRAINTREE|ADYEN|KLARNA|RAZORPAY|PLAID|APPLE|APP_?STORE)_(?:\w+_)?SANDBOX(?=_|$)/;
const WHERE = /_(?:IN|FOR|ON|DURING)_(?:DEBUG|DEMO|DEV|DEVELOPMENT)$/;
const TURNS = /(?:^|_)(?:SANDBOX|DISABLED?|SKIP\w*|BYPASS\w*|ALLOW(?:ED)?|NO|WITHOUT|IGNORE\w*|MOCK\w*|FAKE\w*)(?=_|$)/;
const SWITCH = /^(?:IS|ENABLE|DISABLE)_|_(?:ENABLED|DISABLED)$/;
const SWITCHED = /^(?:USE|ALLOW|SKIP|BYPASS|MOCK)_/;
const HOLDS = /_(?:KEY|SECRET|TOKEN|PASSWORD|PASS|URL|URI|ID|EMAIL|USER|USERNAME|NAME|HOST|PORT|PATH|FILE|DIR|LIST|ORIGIN)S?$/;
export function strongValue(name) {
  const n = name.toUpperCase().replace(WHERE, '');
  if (OPENS.test(n)) return 'false';
  if (SHOWS.test(n)) {
    const rest = n.replace(SHOWS, '');
    return OFF.test(n) && !(PROTECTS.test(rest) && OFF.test(rest)) ? 'true' : 'false';
  }
  if (SANDBOX.test(n) && OFF.test(n)) return 'false';
  if (!PROTECTS.test(n) || ITS_OWN.test(n)) return undefined;
  return OFF.test(n) ? 'false' : 'true';
}

const YES = /^(?:true|1|yes|on|enabled?)$/i;
const NO = /^(?:false|0|no|off|none|disabled?)$/i;
const trustsAnyone = (name) => /(?:^|_)AUTH_EMULATOR(?=_|$)/i.test(name);
export const undecided = (name) => SANDBOX.test(name.toUpperCase()) && !TILL.test(name.toUpperCase()) && strongValue(name) === undefined;
export function weakens(name, value) {
  if (name === 'NODE_ENV') return value !== 'production';
  if (/^NODE_TLS_REJECT_UNAUTHORIZED$/i.test(name)) return value.trim() === '0';
  if (trustsAnyone(name)) return value.trim() !== '';
  const strong = strongValue(name);
  return strong !== undefined && (strong === 'true' ? NO : YES).test(value.trim());
}

// The same for a server already running, whatever gave it the setting: names alone, since a value may be a secret.
// A framework sets the mode itself, so that one is judged on the Mac.
export const offAround = (environ) => environ.split('\0').flatMap((e) => {
  const at = e.indexOf('=');
  const name = e.slice(0, at);
  return at > 0 && /^[A-Za-z_]\w{0,127}$/.test(name) && name !== 'NODE_ENV' && weakens(name, e.slice(at + 1)) ? [name] : [];
});

export function switchValue(name) {
  const n = name.toUpperCase();
  return SWITCH.test(n) || SHOWS.test(n) || (SWITCHED.test(n) && !HOLDS.test(n)) ? (strongValue(n) ?? 'false') : undefined;
}
export const mayChoose = (name, value) => !weakens(name, value) && !undecided(name) && !(TURNS.test(name.toUpperCase()) && strongValue(name) !== 'true' && YES.test(value.trim()));

// A made-up value for a setting the app's log says it lacks, from its name alone.
export function placeholder(name, services) {
  if (trustsAnyone(name) || undecided(name)) return undefined;
  const mongo = services.includes('mongodb') && (name.startsWith('MONGO') || !services.some((s) => s === 'postgres' || s === 'mysql'));
  if (/^(?:MONGO(?:_?DB)?|DB|DATABASE)_?(?:UR[LI]|CONNECTION(?:_(?:STRING|UR[LI]))?|CONN(?:_STR(?:ING)?)?)$/.test(name)) {
    if (mongo) return MONGO_URL;
    if (name.startsWith('MONGO')) return undefined;
  }
  const kind = mongo ? 'mongodb' : /^(MYSQL|MARIADB)/.test(name) ? 'mysql' : /^(PG|POSTGRES)/.test(name) ? 'postgres' : ['postgres', 'mysql'].find((s) => services.includes(s));
  if (/^(DATABASE|POSTGRES|PG|DB|MYSQL|MARIADB)_?(URL|URI)$|_DATABASE_URL$|^DIRECT_URL$/.test(name)) return !services.includes(kind) ? undefined : { mysql: MYSQL_URL, mongodb: MONGO_URL }[kind] ?? PG_URL;
  const part = /^(?:DB|DATABASE|TYPEORM|PG|POSTGRES(?:QL)?|MYSQL|MARIADB|MONGO(?:DB)?)_?(?:(HOST(?:NAME)?|SERVER)|(PORT)|USER(?:NAME)?|PASS(?:WORD)?|PWD|NAME|DB|DBNAME|DATABASE)$/.exec(name);
  if (part && services.includes(kind)) return part[1] ? '127.0.0.1' : part[2] ? { mysql: '3306', mongodb: '27017' }[kind] ?? '5432' : 'app';
  if (/^REDIS_(HOST|PORT)$/.test(name) && services.includes('redis')) return name === 'REDIS_PORT' ? '6379' : '127.0.0.1';
  if (/^REDIS_(URL|URI)$|^KV_URL$/.test(name)) return services.includes('redis') ? REDIS_URL : undefined;
  if (name === 'PORT' || name === 'HOST' || name === 'HOSTNAME' || name === 'NODE_ENV') return undefined;
  if (/(_URL|_URI|_ENDPOINT|_ORIGINS?)$/.test(name)) return 'http://127.0.0.1:9';
  if (/_PORT$/.test(name)) return '9';
  const off = switchValue(name);
  if (off !== undefined) return off;
  const said = `trimates-made-up-${name.toLowerCase().replace(/_/g, '-')}`;
  // A secret whose value can be worked out from its name is no secret, and what it guards would look open.
  return SECRET.test(name) ? `${said}-${randomBytes(16).toString('hex')}` : said;
}

// The names of settings an app's log says are missing, in the shapes common checks print them.
export function missingNames(log) {
  const found = new Set();
  const take = (n) => NAME.test(n) && found.size < MAX_ADDED && found.add(n);
  const lines = log.replace(ANSI, '').split('\n').filter((l) => l.length <= 2000);
  for (const line of lines) {
    for (const m of line.matchAll(/missing (?:required )?(?:environment |env )?(?:variables?|vars?|keys?|secrets?)\b[:\s]{0,4}((?:["'`]?[A-Z][A-Z0-9_]{1,63}["'`]?[,\s]{0,3}){1,20})/gi)) for (const n of m[1].match(/[A-Z][A-Z0-9_]{1,63}/g) ?? []) take(n);
    for (const m of line.matchAll(/["'`]?\b([A-Z][A-Z0-9_]{1,63})\b["'`]? (?:env(?:ironment)? var(?:iable)? )?(?:is|must be) (?:not set|required|missing|undefined|not defined|empty)/g)) take(m[1]);
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9_]{1,63}):\s*\[\s*['"](?:Required|Invalid)/g)) take(m[1]);
    for (const m of line.matchAll(/(?:env(?:ironment)? variable|process\.env\.)\s*["'`]?([A-Z][A-Z0-9_]{1,63})["'`]?\s*(?:is )?(?:not set|missing|undefined|required)/gi)) take(m[1]);
    // Only an id or a secret: a switch a message says to set may be the one that turns a check off, and a file is not there.
    const told = /\b(?:required|missing|not set)\b.{0,120}?\b[Ss]et ((?:["'`]?[A-Z][A-Z0-9_]{1,63}["'`]?(?:, or |, and |, | or | and )?){1,8})/.exec(line)?.[1];
    for (const n of told?.match(/[A-Z][A-Z0-9_]{1,63}/g) ?? []) if (/(?:_ID|KEY|SECRET|TOKEN|PASSWORD)$/.test(n) && !OFF.test(n)) take(n);
  }
  return [...found];
}

// What a check of the app's settings refused, in the shapes that take several lines or name no more than the setting:
// zod's list, as JSON or as Node prints an object, Prisma's, envalid's, joi's and class-validator's.
// missing: it was not there. shape: the form asked for. refused: turned down with no reason read.
const START = /^[A-Za-z][A-Za-z0-9_.-]{0,11}$/;
function objectAround(text, at) {
  let from = at;
  for (let depth = 0; from > 0 && at - from < 1500; from--) {
    if (text[from] === '}') depth++;
    else if (text[from] === '{' && depth-- === 0) break;
  }
  let to = at;
  for (let depth = 0; to < text.length && to - at < 1500; to++) {
    if (text[to] === '{') depth++;
    else if (text[to] === '}' && depth-- === 0) break;
  }
  return text[from] === '{' && text[to] === '}' ? text.slice(from, to + 1) : '';
}
function issue(name, x) {
  const word = (k) => new RegExp(`["']?\\b${k}["']?\\s*:\\s*(["'\`])([^\\n]{0,200}?)\\1`).exec(x)?.[2];
  const count = (k) => Number(new RegExp(`["']?\\b${k}["']?\\s*:\\s*(\\d{1,9})\\b`).exec(x)?.[1] ?? 0);
  const [code, message = ''] = [word('code'), word('message')];
  const prefix = word('startsWith') ?? word('prefix') ?? /must start with \\?["'`]([^"'`\\]{1,12})/.exec(message)?.[1];
  if (prefix && START.test(prefix)) return { name, prefix };
  if (/^Required$|received undefined/.test(message) || word('received') === 'undefined') return { name, missing: true };
  const format = word('format') ?? word('validation');
  if (/^(?:url|uuid|email)$/.test(format ?? '')) return { name, shape: format };
  if (code === 'too_small') return (word('origin') ?? word('type')) === 'number' ? { name, shape: `number:${count('minimum') || 1}` } : { name, min: count('minimum') };
  if (word('expected') === 'number') return { name, shape: 'number' };
  return { name, refused: true };
}
export function complaints(log) {
  const text = log.replace(ANSI, '').slice(-65536);
  const found = new Map();
  const take = (c) => {
    if (!NAME.test(c.name) || (!found.has(c.name) && found.size >= MAX_ADDED)) return;
    found.set(c.name, { ...found.get(c.name), ...c });
  };
  for (const m of text.matchAll(/\bpath["']?\s*:\s*\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\]/g)) take(issue(m[1], objectAround(text, m.index)));
  let section = '';
  for (const line of text.split('\n')) {
    if (line.length > 2000) continue;
    const prisma = /Environment variable not found: ([A-Z][A-Z0-9_]{1,63})\b/.exec(line)?.[1];
    if (prisma) take({ name: prisma, missing: true });
    const joi = /["']([A-Z][A-Z0-9_]{1,63})["'] length must be at least (\d{1,3})\b/.exec(line) ?? /\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must be at least (\d{1,3}) char/.exec(line);
    if (joi) take({ name: joi[1], min: Number(joi[2]) });
    const starts = /\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must start with ["'`]?([A-Za-z][A-Za-z0-9_.-]{0,11})(?=["'`\s.,]|$)/.exec(line);
    if (starts) take({ name: starts[1], prefix: starts[2] });
    const nest = /property ([A-Z][A-Z0-9_]{1,63}) has failed the following constraints: ([\w, ]{1,200})/.exec(line);
    if (nest) take(/isUrl/i.test(nest[2]) ? { name: nest[1], shape: 'url' } : /isUuid/i.test(nest[2]) ? { name: nest[1], shape: 'uuid' } : /isEmail/i.test(nest[2]) ? { name: nest[1], shape: 'email' } : /isNumber|isInt|isPort/.test(nest[2]) ? { name: nest[1], shape: 'number' } : /minLength|matches/.test(nest[2]) ? { name: nest[1], refused: true } : { name: nest[1], missing: true });
    section = /(?:Missing|Invalid) environment variables:/i.exec(line)?.[0].slice(0, 7).toLowerCase() ?? (/^\s*(?:[-*]\s+)?[A-Z][A-Z0-9_]{1,63}\b/.test(line) || /^\s*$/.test(line) ? section : '');
    const listed = section && /^\s+(?:[-*]\s+)?([A-Z][A-Z0-9_]{1,63})(?::|\s|$)/.exec(line)?.[1];
    if (listed) take({ name: listed, ...(section === 'missing' ? { missing: true } : { refused: true }) });
  }
  return [...found.values()];
}
// The form a complaint asks for, long enough for a check that says no length.
const askedShape = (c) => c.shape ?? (c.prefix || c.min || c.refused ? `text:${Math.min(512, Math.max(c.min ?? 0, 48))}${c.prefix ? `:${c.prefix}` : ''}` : undefined);
const wantsSaid = (list) => {
  const one = (c) => (c.prefix ? `${c.name} to start with ${c.prefix}` : c.min ? `${c.name} to be ${c.min} characters or more` : c.missing ? `${c.name} to be set` : c.shape?.startsWith('number') ? `${c.name} to be a number${c.shape.includes(':') ? ` of ${c.shape.split(':')[1]} or more` : ''}` : c.shape ? `${c.name} to be ${{ url: 'an address', uuid: 'a UUID', email: 'an e-mail address' }[c.shape]}` : `another value for ${c.name}`);
  const said = list.slice(0, 3).map(one);
  const more = list.length - said.length;
  const parts = [...said, ...(more ? [`${more} more ${more === 1 ? 'setting' : 'settings'}`] : [])];
  return `it wants ${parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`}`;
};

// Every line of the log that is sent goes through hide first, whole, so no value is cut before it is looked for.
// What the app needed, in one line a person can act on, from its log; undefined when the log says nothing plain.
// Every line of the log that is sent goes through hide first, whole, so no value is cut before it is looked for.
export function needFrom(log, services, hide = plainWords) {
  const lines = logLines(log);
  const has = (re) => lines.find((l) => re.test(l));
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):5432|connect to (?:server|database).{0,40}5432/i)) return services.includes('postgres') ? 'Postgres refused the connection in the VM: its migrations or setup may have failed' : 'it needs Postgres, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):6379/i)) return services.includes('redis') ? 'Redis refused the connection in the VM' : 'it needs Redis, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):27017|MongoServerSelectionError/i) || (!services.includes('mongodb') && has(/mongodb:\/\//i))) return services.includes('mongodb') ? 'MongoDB refused the connection in the VM' : 'it needs MongoDB, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):5672\b|failed to connect to a RabbitMQ broker/i)) return 'it needs RabbitMQ, which Trimates does not run in the VM yet, so it cannot prove this app';
  if (has(/Unable to detect a Project Id in the current environment/)) return 'it needs a Google Cloud project, which the VM has none of';
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):3306\b/i)) return services.includes('mysql') ? 'MySQL refused the connection in the VM: its migrations or setup may have failed' : 'it needs MySQL, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
  const missing = has(/^(?:.*: )?[A-Za-z0-9._-]{1,40}: (?:command )?not found$/)?.match(/([A-Za-z0-9._-]{1,40}): (?:command )?not found$/)?.[1];
  if (missing) return `its start command runs ${missing}, which is not installed in the VM: give a start command that runs on Node`;
  const taken = has(/EADDRINUSE/);
  if (taken) return `a port it wanted was taken: ${hide(taken).replace(/^.*?(EADDRINUSE)/, '$1')}`;
  const mod = has(/Cannot find (?:module|package) ['"][^'"]{1,120}['"]/);
  if (mod) return `a module could not be found (${hide(mod.match(/['"]([^'"]{1,120})['"]/)[1].replace(/^\/srv\/app\//, ''))}): the install or build may not have made it`;
  const network = has(/\b(?:ENOTFOUND|EAI_AGAIN|getaddrinfo)\b/);
  const name = network?.match(/\b(?:ENOTFOUND|EAI_AGAIN) ([A-Za-z0-9][A-Za-z0-9.-]{0,100})/)?.[1];
  const shown = name && hide(name);
  if (name) return `it looked up ${shown.includes('[hidden]') ? 'a name not shown here (it is in its settings files, or could be a secret)' : shown} while starting, and the VM reaches no name but localhost once the app runs: if that is its own address, set its host to localhost`;
  if (network) return 'it reached for the internet while starting, and the VM is cut off from it once the app runs';
  const wanted = complaints(log);
  if (wanted.length) return hide(wantsSaid(wanted));
  const failed = has(/\bfetch failed\b/);
  if (failed) {
    const before = lines.slice(0, lines.indexOf(failed)).filter(ownLine).at(-1);
    return `a request it sent while starting failed, and the VM is cut off from the internet once the app runs${before ? `; the line before says "${hide(before)}"` : ''}`;
  }
  const err = errorLine(lines);
  return err && hide(err);
}

// next start finds no server in what output: 'export' builds. When the export has a folder of its own name, Next says
// only that no build is there, though one ran: its own record of the export names that folder.
const EXPORTED = "the project's build writes a static export (output: 'export' in its Next config), which has no server, so next start has nothing to serve; if another of its commands builds and starts a server, give that one as the start command";
export function staticExport(log, dir, recordOf) {
  const text = logLines(log).join('\n');
  if (/"next start" does not work with "output: export" configuration/.test(text)) return EXPORTED;
  const at = /Could not find a production build in the '([^'\n]{1,200})' directory/.exec(text)?.[1];
  if (!at) return undefined;
  try {
    const record = JSON.parse(recordOf());
    return record.success === true && record.outDirectory === resolve(dir, at) ? EXPORTED : undefined;
  } catch {
    return undefined;
  }
}

// The address a listening socket can be asked at, from ss's local address column.
export function askAt(local) {
  const m = /^(.*):(\d+)$/.exec(local);
  if (!m) return undefined;
  const port = Number(m[2]);
  const host = m[1] === '[::1]' ? '::1' : m[1] === '[::]' || m[1] === '*' || m[1] === '0.0.0.0' || m[1] === '127.0.0.1' ? '127.0.0.1' : undefined;
  return host && port > 0 && port < 65536 && !NOT_APP.has(port) ? { host, port } : undefined;
}

// Up on the first answer that is not a server error; still failing when every answer was one.
// 426 is what a port that takes only websockets says to any plain request, as vite's reload port does.
const answered = (s) => s > 0 && s < 500 && s !== 426;
export function verdict(statuses) {
  if (statuses.some(answered)) return 'up';
  if (statuses.some((s) => s >= 500)) return 'failing';
  return 'silent';
}

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: STEP_MS, maxBuffer: 1 << 22, ...opts });

// A throwaway value of a form a setting needs, made here and used once: a key no one holds, never a copy of one.
// A key signed with and the one it is checked with, made together, once.
const pairs = new Map();
function pairOf(kind) {
  if (!pairs.has(kind)) {
    const how = { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } };
    pairs.set(kind, kind === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048, ...how }) : generateKeyPairSync('ec', { namedCurve: 'prime256v1', ...how }));
  }
  return pairs.get(kind);
}
const ONE_OF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
export function shaped(shape) {
  if (shape.startsWith('one-of:')) return ONE_OF.test(shape.slice(7)) ? shape.slice(7) : undefined;
  const n = Number(/^(?:base64|hex):(\d{1,3})$/.exec(shape)?.[1] ?? 0);
  if (shape === 'pem' || shape === 'pem-base64') {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    return shape === 'pem' ? privateKey : Buffer.from(privateKey).toString('base64');
  }
  if (shape === 'uuid') return randomUUID();
  if (shape === 'number') return '1';
  const least = /^number:([1-9]\d{0,8})$/.exec(shape)?.[1];
  if (least) return least;
  if (shape === 'email') return 'trimates@example.invalid';
  const text = /^text:([1-9]\d{0,2})(?::([A-Za-z][A-Za-z0-9_.-]{0,11}))?$/.exec(shape);
  if (text) return Number(text[1]) > 512 ? undefined : `${text[2] ?? ''}${randomBytes(256).toString('hex')}`.slice(0, Math.max(Number(text[1]), text[2] ? text[2].length + 1 : 0));
  const half = /^(rsa|ec)-(private|public)(-base64)?$/.exec(shape);
  if (half) {
    const key = pairOf(half[1])[`${half[2]}Key`];
    return half[3] ? Buffer.from(key).toString('base64') : key;
  }
  // Raw, as web push takes them: the point of the public key, and the number of the private one.
  if (shape === 'vapid-public' || shape === 'vapid-private') {
    const { x, y, d } = createPrivateKey(pairOf('vapid').privateKey).export({ format: 'jwk' });
    return shape === 'vapid-private' ? d : Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
  }
  if (shape === 'url') return 'http://127.0.0.1:9';
  if (n >= 1 && n <= 512) return randomBytes(n).toString(shape.startsWith('hex') ? 'hex' : 'base64');
  return undefined;
}

// A key for a server's own certificate and the certificate, which are read together.
function certified() {
  if (!pairs.has('cert')) {
    const at = mkdtempSync(join(tmpdir(), 'trimates-cert-'));
    try {
      writeFileSync(join(at, 'key.pem'), pairOf('ec').privateKey, { mode: 0o600 });
      const r = sh('openssl', ['req', '-x509', '-new', '-key', join(at, 'key.pem'), '-days', '2', '-subj', '/CN=localhost', '-out', join(at, 'cert.pem')]);
      pairs.set('cert', r.status === 0 ? readFileSync(join(at, 'cert.pem'), 'utf8') : undefined);
    } finally {
      rmSync(at, { recursive: true, force: true });
    }
  }
  return pairs.get('cert');
}
function fileText(kind) {
  if (kind === 'empty') return '';
  if (kind === 'key') return pairOf('ec').privateKey;
  if (kind === 'cert') return certified();
  // What Google's libraries read of a service account's file. Its addresses lead nowhere.
  return JSON.stringify({ type: 'service_account', project_id: 'trimates-made-up', private_key_id: randomBytes(20).toString('hex'), private_key: pairOf('rsa').privateKey, client_email: 'trimates@example.invalid', client_id: '1', auth_uri: 'http://127.0.0.1:9/', token_uri: 'http://127.0.0.1:9/' }, null, 2);
}
// The place of a file or an empty folder a setting names, made here. Each has a folder of its own, which is the app's
// once it is made: root writes nothing there a second time, as the app may have put a link in it.
const GIVEN = '/srv/given';
export function placed(name, shape, root = GIVEN, owner = APP_USER) {
  const dir = join(root, name.toLowerCase());
  const kind = shape === 'folder' ? undefined : shape.slice('file:'.length);
  const text = kind && fileText(kind);
  if (kind && text === undefined) return undefined;
  const at = kind ? join(dir, { google: 'account.json', key: 'key.pem', cert: 'cert.pem', empty: 'file' }[kind]) : dir;
  try {
    mkdirSync(root, { recursive: true, mode: 0o755 });
    mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    return e?.code === 'EEXIST' ? at : undefined;
  }
  if (kind) writeFileSync(at, text, { mode: 0o600, flag: 'wx' });
  return sh('chown', ['-R', '-h', `${owner}:`, dir]).status === 0 ? at : undefined;
}
const PLACE = /^(?:file:(?:google|key|cert|empty)|folder)$/;
const valueOf = (name, shape) => (PLACE.test(shape) ? placed(name, shape) : shaped(shape));

// The form an app's log says a setting must have, as common checks print it.
export function shapesFrom(log) {
  const found = new Map();
  for (const line of log.replace(ANSI, '').split('\n').filter((l) => l.length <= 2000)) {
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must (?:be|start with)[^.\n]{0,80}?-----BEGIN/g)) found.set(m[1], 'pem');
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must be (?:an? )?(?:valid )?(UUID|URL|uuid|url|[Nn]umber|email)\b/g)) found.set(m[1], m[2].toLowerCase());
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9_]{1,63})\b["'`]?:? [Ii]nvalid (email|url|URL|uuid|UUID)\b/g)) found.set(m[1], m[2].toLowerCase());
    // How a key is written is said with its length, or not at all, and then the text itself is that long.
    const bytes = /\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must (be|decode to) (?:an? )?(?:exactly )?(\d{1,3})[- ]bytes?\b(.{0,60})/.exec(line);
    if (bytes) found.set(bytes[1], `${/\bhex/i.test(bytes[4]) ? 'hex' : bytes[2] !== 'be' || /base64/i.test(bytes[4]) ? 'base64' : 'text'}:${bytes[3]}`);
    const hex = /\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must be (?:an? )?(?:exactly )?(\d{2,3})[- ]hex(?:adecimal)? (?:char|digit)/.exec(line);
    if (hex && Number(hex[2]) % 2 === 0) found.set(hex[1], `hex:${Number(hex[2]) / 2}`);
    // One of a fixed list, where the message names the list: the first value in it. zod, joi and envalid say so.
    const listed = /\b([A-Z][A-Z0-9_]{1,63})\b["'`]?:? .{0,80}?Expected ['"]([^'"]{1,64})['"] \|/.exec(line) ?? /["'`]([A-Z][A-Z0-9_]{1,63})["'`] must be one of \[\s*["']?([^,\]"'\s]{1,64})/.exec(line) ?? /env var ([A-Z][A-Z0-9_]{1,63})\b.{0,160}?not in choices \[\s*["']?([^,\]"'\s]{1,64})/.exec(line);
    if (listed && ONE_OF.test(listed[2])) found.set(listed[1], `one-of:${listed[2]}`);
  }
  return [...found].slice(0, MAX_ADDED);
}

// A secret the recipe gives a made-up word gets one of this run's own: the recipe's is the same in every run.
const MAX_MADE = 300;
export function madeFor(recipe, make = valueOf) {
  const out = {};
  for (const [k, v] of Object.entries(recipe.env ?? {})) if (NAME.test(k) && SECRET.test(k) && /^trimates-made-up-/.test(v)) out[k] = `trimates-made-up-${randomBytes(16).toString('hex')}`;
  for (const [k, s] of Object.entries(recipe.shapes ?? {})) {
    const v = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) ? make(k, s) : undefined;
    if (v !== undefined && mayChoose(k, v)) out[k] = v;
  }
  return Object.fromEntries(Object.entries(out).slice(0, MAX_MADE));
}
// What guest.sh made before the build, so the app gets the values its build was given: only names and values of
// the forms madeFor makes.
export function readMade(path) {
  try {
    const m = JSON.parse(readFileSync(path, 'utf8'));
    if (!m || typeof m !== 'object' || Array.isArray(m)) return undefined;
    const ok = Object.entries(m).every(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) && typeof v === 'string' && v.length <= 4096 && /^[\x20-\x7e\n]*$/.test(v));
    return ok && Object.keys(m).length <= MAX_MADE ? m : undefined;
  } catch {
    return undefined;
  }
}
let made;
function appEnv(recipe, added) {
  made ??= madeFor(recipe);
  return { ...(recipe.mail ? MAIL_ENV : {}), ...(recipe.env ?? {}), ...made, ...added };
}

// Last, so nothing the project installed by name stands in for a program of the VM's.
const APP_PATH = `PATH=/usr/local/bin:/usr/bin:/bin:/home/${APP_USER}/.global/bin`;
function asApp(dir, env, command) {
  const pairs = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  return sh('runuser', ['-u', APP_USER, '--', 'env', '-i', `HOME=/home/${APP_USER}`, APP_PATH, 'CI=1', 'NEXT_TELEMETRY_DISABLED=1', 'WRANGLER_SEND_METRICS=false', ...pairs, 'timeout', '--kill-after=10', String(STEP_MS / 1000 - 10), 'bash', '-c', `cd "$1" && ${command}`, 'start', dir]);
}

// A build that may fail, when it did: the app runs without what it makes, so what it does not show proves little.
export const unmadeSaid = (recipe, failed) => (failed && recipe.build ? `${cut(recipe.build, 60)} failed in the VM, so what it makes is missing` : undefined);

function services(recipe, needs) {
  const want = recipe.services ?? [];
  if (want.includes('postgres')) {
    const up = sh('systemctl', ['start', 'postgresql']);
    const psql = (sql) => sh('runuser', ['-u', 'postgres', '--', 'psql', '-v', 'ON_ERROR_STOP=1', '-qc', sql]);
    if (up.status !== 0 || psql("CREATE ROLE app LOGIN PASSWORD 'app' CREATEDB").status !== 0 || psql('CREATE DATABASE app OWNER app').status !== 0) needs.push('Postgres could not be set up in the VM');
  }
  if (want.includes('mysql')) {
    const up = sh('systemctl', ['start', 'mysql']);
    // The older mysql driver knows only this way of signing in.
    const sql = "CREATE DATABASE app; CREATE USER 'app'@'%' IDENTIFIED WITH mysql_native_password BY 'app'; GRANT ALL ON *.* TO 'app'@'%'";
    if (up.status !== 0 || sh('mysql', ['-e', sql]).status !== 0) needs.push('MySQL could not be set up in the VM');
  }
  if (want.includes('mongodb') && (sh('systemctl', ['start', 'mongod']).status !== 0 || sh('/usr/local/bin/node', ['/opt/vmrun/mongo.mjs']).status !== 0)) needs.push('MongoDB could not be set up in the VM');
  if (want.includes('redis') && sh('systemctl', ['start', 'redis-server']).status !== 0) needs.push('Redis could not be started in the VM');
  if (recipe.store) {
    const port = String(recipe.store.port);
    sh('systemd-run', ['--quiet', '--unit', 'trimates-store', '-p', 'User=nobody', '-p', 'MemoryMax=512M', '/usr/local/bin/node', '/opt/vmrun/store.mjs', port]);
    if (sh('curl', ['-s', '-o', '/dev/null', '--retry', '20', '--retry-delay', '1', '--retry-connrefused', `http://127.0.0.1:${port}/`]).status !== 0) needs.push("the stand-in for its file store could not be started in the VM");
  }
  const mail = recipe.mail ? startMail(sh) : undefined;
  if (mail) needs.push(mail);
}

// Written by the app's user, never by root: the folder is the repository's, and a .dev.vars or a folder on the
// way to it can be a link to any file in the VM. As the app's user, a link reaches only what the app could
// already write.
const runAs = (cmd, args, input) => spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 30_000 });
export function devVars(dir, env, run = runAs) {
  const text = Object.entries(env).map(([k, v]) => `${k}=${JSON.stringify(String(v))}\n`).join('');
  return run('runuser', ['-u', APP_USER, '--', 'sh', '-c', 'umask 077 && cd -- "$1" && rm -f .dev.vars && cat > .dev.vars', 'sh', dir], text).status === 0;
}

const NOTHING_MORE = 'and Trimates does not know more';
const shownLast = (last) => `the last it printed was "${last}"`;
// Why a try ended without the app up, in one line a person can act on.
export function stoppedSaid(result, log, services, hide = plainWords, known = undefined) {
  const said = known ?? needFrom(log, services, hide);
  const last = lastLines(logLines(log), hide);
  const with_ = (s) => (said ? `${s}: ${said}` : last ? `${s}; ${shownLast(last)}` : s);
  if (result.state === 'off') return `it was not started: ${result.off.slice(0, 3).join(' and ')} would make the copy weaker than the app`;
  if (result.state === 'page') return `what answered on port ${result.at.port} was ${result.page}, not a page of the app itself`;
  if (result.state === 'gone') return with_(`it answered on port ${result.at.port}, and no longer did ${STAYS_MS / 1000} s later`);
  if (result.state === 'failing') return with_(`it started on port ${result.at.port} but answered every request with ${result.status}${result.status === 502 ? ', as a proxy does when the server behind it is not there' : ''}`);
  if (result.state === 'silent') return with_(`it listened on port ${result.at.port} but answered no request within ${REQUEST_MS / 1000} s`);
  if (result.state === 'not-listening') return with_(`it ran for ${WAIT_MS / 1000} s without listening on any port${/\b[Ww]atching for (?:file )?changes\b/.test(log) ? ', and only waits for files to change' : ''}`);
  return said ?? (last ? `it stopped before it listened on any port; ${shownLast(last)}, ${NOTHING_MORE}` : 'it stopped before it listened on any port and printed nothing, so Trimates does not know why');
}

// A value Trimates made up is no secret, and a reason that turns on one is Trimates' doing, so it is named for what it is.
export const namingMadeUp = (env, hide) => {
  const made = Object.entries(env).filter(([, v]) => /^trimates-made-up-.{4,}/.test(v)).sort(([, a], [, b]) => b.length - a.length);
  return (line) => hide(made.reduce((l, [n, v]) => l.split(v).join(`the value Trimates made up for ${n}`), line));
};

function steps(recipe, dir, env, needs, kind, hide) {
  for (const [i, command] of (recipe[kind] ?? []).entries()) {
    const loose = recipe.model?.loose?.includes(`${kind}.${i}`);
    if (loose) keepMark(COPY, COMMIT);
    const r = asApp(dir, env, command);
    if (loose) keepSince(COPY, COMMIT);
    if (r.status !== 0) {
      const outs = [r.stderr, r.stdout].filter(Boolean);
      const said = outs.map((o) => needFrom(o, recipe.services ?? [], hide)).find(Boolean) ?? outs.map((o) => lastLines(logLines(o), hide)).find(Boolean) ?? `exit ${r.status}`;
      needs.push(`${kind === 'migrate' ? 'a migration' : 'the seed'} (${cut(command, 60)}) failed: ${said}`);
    }
  }
}

export function start(recipe, dir, env) {
  sh('systemctl', ['stop', UNIT]);
  sh('systemctl', ['reset-failed', UNIT]);
  const e = Object.entries(env).flatMap(([k, v]) => ['-E', `${k}=${v}`]);
  return sh('systemd-run', ['--quiet', '--unit', UNIT, '-p', `User=${APP_USER}`, '-p', `WorkingDirectory=${dir}`, '-E', APP_PATH, '-E', `PORT=${recipe.port}`, '-E', 'HOSTNAME=127.0.0.1', '-E', 'NEXT_TELEMETRY_DISABLED=1', '-E', 'WRANGLER_SEND_METRICS=false', '-E', 'BROWSER=none', ...e, 'bash', '-c', recipe.start]);
}

// Every TCP socket in ss's listing that a process of the app's unit holds, as addresses to ask. The databases
// Trimates starts, and anything else in the VM, are other units: a server of theirs answering is not the app.
// own: whether a process outside that unit counts too: one a model's recipe left running is part of its start.
export function appSockets(ssOut, cgroupOf, own = () => false) {
  const found = [];
  for (const line of ssOut.split('\n')) {
    const cols = line.trim().split(/\s+/);
    const at = askAt(cols[3] ?? '');
    if (!at) continue;
    const pids = [...line.matchAll(/pid=(\d+)/g)].map((m) => m[1]);
    if (pids.some((p) => (cgroupOf(p) ?? '').split('\n').some((l) => l.endsWith(`/${UNIT}.service`)) || own(p)) && !found.some((f) => f.port === at.port)) found.push(at);
  }
  return found;
}

// Whether what holds a port is a web page's own dev server, which serves files and none of the app's routes.
const PAGE_SERVER = /(?:^|\/)(?:vite|react-scripts|webpack|webpack-dev-server|ng|storybook|start-storybook|expo)(?:\.[cm]?js)?$|\/node_modules\/(?:vite|react-scripts|webpack-dev-server|@angular\/cli|storybook|@storybook\/[\w-]+|expo|@expo\/cli)\//;
export const holding = (ssOut, port) => ssOut.split('\n').filter((l) => (l.trim().split(/\s+/)[3] ?? '').endsWith(`:${port}`)).flatMap((l) => [...l.matchAll(/pid=(\d+)/g)].map((m) => m[1]));
export function pageOnly(ssOut, port, argvOf) {
  const pids = holding(ssOut, port);
  return pids.length > 0 && pids.every((p) => argvOf(p).slice(0, 3).some((a) => PAGE_SERVER.test(a)));
}

const COPY = '/srv/app';
const COMMIT = '/opt/vmrun/commit.json';
const readProc = (pid, name) => {
  try {
    return readFileSync(`/proc/${pid}/${name}`, 'utf8');
  } catch {
    return '';
  }
};
const argvOf = (pid) => readProc(pid, 'cmdline').split('\0');
const cgroupOf = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cgroup`, 'utf8');
  } catch {
    return undefined;
  }
};
let everyProcess = false;
const appUser = () => /^app:[^:]*:(\d+):/m.exec(readFileSync('/etc/passwd', 'utf8'))?.[1];
const uidOf = (pid) => {
  try {
    return /^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
  } catch {
    return undefined;
  }
};
const listening = () => {
  const uid = everyProcess ? appUser() : undefined;
  return appSockets(sh('ss', ['-Hltnp']).stdout ?? '', cgroupOf, uid ? (p) => uidOf(p) === uid : undefined);
};

function get(at, path) {
  return new Promise((done) => {
    const host = at.host.includes(':') ? `[${at.host}]` : at.host;
    const req = request({ host: at.host, port: at.port, path, method: 'GET', headers: { host: `${host === '[::1]' ? 'localhost' : host}:${at.port}`, 'user-agent': 'trimates', accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, agent: false, timeout: REQUEST_MS }, (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(0));
    req.end();
  });
}

const TITLE_MAX = 64 * 1024;
// What a page that answers is when it is none of the app's own, by its address and its title alone.
export function pageKind(path, body) {
  const title = /<title[^>]*>([^<]{0,300})<\/title>/i.exec(body)?.[1].replace(/\s+/g, ' ').trim() ?? '';
  if (/^Directory listing for |^Index of \//i.test(title)) return 'a list of files';
  if (/^(?:error|\d{3}\b.{0,60}\berror\b.*)$|\b(?:internal server error|application error|runtime error|bad gateway|service unavailable|something went wrong|configuration error)\b/i.test(title)) return 'an error page';
  if (/^\/(?:[\w-]+\/)?(?:setup|install(?:er|ation)?|onboarding|wizard|first-run)(?:[/?]|$)/i.test(path) || /\b(?:(?:setup|installation) wizard|installer|initial setup|first[- ]run setup)\b/i.test(title)) return 'a setup page';
  return undefined;
}
// The page a request ends at, over the redirects of the same server.
async function readPage(at, path) {
  for (let left = 4; left > 0; left--) {
    const got = await new Promise((done) => {
      const req = request({ host: at.host, port: at.port, path, method: 'GET', headers: { host: `localhost:${at.port}`, 'user-agent': 'trimates', accept: 'text/html,*/*;q=0.8' }, agent: false, timeout: REQUEST_MS }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (body.length < TITLE_MAX ? (body += d) : req.destroy()));
        const end = () => done({ to: res.statusCode >= 300 && res.statusCode < 400 ? res.headers.location : undefined, body });
        res.on('end', end);
        res.on('close', end);
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => done({ body: '' }));
      req.end();
    });
    if (!got.to) return pageKind(path, got.body);
    try {
      const to = new URL(got.to, `http://localhost:${at.port}`);
      if (!/^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(to.hostname) || Number(to.port || 80) !== at.port) return undefined;
      path = `${to.pathname}${to.search}`;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// Whether a server that answered still does a while later, held by a process that held it then.
export async function steady(ask, holders, wait = sleep, ms = STAYS_MS) {
  const were = holders();
  await wait(ms);
  const status = await ask();
  const are = holders();
  return answered(status) && are.some((p) => were.includes(p));
}

const active = () => ['active', 'activating', 'reloading'].includes((sh('systemctl', ['is-active', UNIT]).stdout ?? '').trim());
const journal = () => sh('journalctl', ['-u', UNIT, '--no-pager', '-n', '80', '-o', 'cat']).stdout ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Linux hands out ports in this range when a program asks for any free one. Wrangler opens some for itself before the
// app's own, and they answer, so one is the app's only when it is the port the app was given.
const PICKED = [32768, 60999];
const DEBUGGERS = [9229, 9239];
export const ownPorts = (ats, port) => ats.filter((a) => a.port === port || ![DEBUGGERS, PICKED].some(([from, to]) => a.port >= from && a.port <= to)).sort((a, b) => (b.port === port) - (a.port === port));

// Waits for the app to listen and answer; the order of ports: the one the recipe expects first.
export async function answer(recipe, wait = WAIT_MS) {
  const paths = ['/', ...(recipe.ready ?? []).filter((p) => typeof p === 'string' && p.startsWith('/') && p !== '/')].slice(0, 5);
  const deadline = Date.now() + wait;
  let last = { state: 'silent' };
  let page;
  let pageAt = 0;
  while (Date.now() < deadline) {
    const ats = ownPorts(listening(), recipe.port);
    for (const at of ats) {
      const statuses = [];
      for (const p of paths) {
        const s = await get(at, p);
        statuses.push(s);
        if (answered(s)) {
          const up = { state: 'up', at, status: s, path: p };
          if (!recipe.beside) return up;
          const held = sh('ss', ['-Hltnp']).stdout ?? '';
          // A script that runs both stops the page when its server ends: gone by now, it was no server's answer.
          if (!holding(held, at.port).length) break;
          if (!pageOnly(held, at.port, argvOf)) return up;
          page ??= { ...up, alone: true };
          pageAt ||= Date.now();
          break;
        }
      }
      if (verdict(statuses) === 'failing') last = { state: 'failing', at, status: Math.max(...statuses) };
    }
    if (page && Date.now() - pageAt > BESIDE_MS) return page;
    if (!active()) return last.state === 'failing' ? last : { state: 'exited' };
    await sleep(1000);
  }
  if (page) return page;
  if (last.state === 'failing') return last;
  const still = ownPorts(listening(), recipe.port);
  return still.length ? { state: 'silent', at: still[0] } : { state: 'not-listening' };
}

// One a model's recipe started is up only when it stays, shows a page of its own, and was given nothing that turns a
// protection off.
async function answerStays(recipe) {
  const up = await answer(recipe);
  if (up.state !== 'up' || up.alone) return up;
  const held = () => holding(sh('ss', ['-Hltnp']).stdout ?? '', up.at.port);
  if (!(await steady(() => get(up.at, up.path), held))) return { state: 'gone', at: up.at };
  const off = [...new Set([...held().flatMap((p) => offAround(readProc(p, 'environ'))), ...offIn(COPY, touchedIn(COMMIT))])];
  if (off.length) return { state: 'off', off };
  const page = await readPage(up.at, up.path);
  return page ? { state: 'page', at: up.at, page } : up;
}

// What the next try is given besides: what the log says is missing, and what it says must have a form it does not
// have yet, once each, so a check that is never met does not use up the attempts. A log that says neither: the
// secrets the code calls optional, since what one guards may be on without it.
export function moreFor(log, recipe, env, seen) {
  const more = {};
  const fill = (n) => {
    const v = n in env ? undefined : valueOf(n, recipe.spareShapes?.[n] ?? '') ?? placeholder(n, recipe.services ?? []);
    if (v !== undefined) more[n] = v;
  };
  for (const n of missingNames(log)) fill(n);
  const reshape = (n, s) => {
    if (trustsAnyone(n) || undecided(n)) return;
    const key = `${n}=${s}`;
    // The address of a database the VM runs is right as it is, whatever the app says of it.
    if (seen.reshaped.has(key) || recipe.shapes?.[n] === s || recipe.spareShapes?.[n] === s || [PG_URL, MYSQL_URL, REDIS_URL, MONGO_URL].includes(env[n])) return;
    const v = shaped(s);
    if (v === undefined) return;
    seen.reshaped.add(key);
    // The first value a log lists can be the one that turns a protection off.
    more[n] = mayChoose(n, v) ? v : (strongValue(n) ?? switchValue(n) ?? (n === 'NODE_ENV' ? 'production' : 'false'));
  };
  for (const c of complaints(log)) {
    if (c.missing) fill(c.name);
    const s = askedShape(c);
    // Turned down with no reason read: a longer value is worth one try for a secret, and a guess for anything else.
    if (s && (!c.refused || c.min || c.prefix || SECRET.test(c.name))) reshape(c.name, s);
  }
  for (const [n, s] of shapesFrom(log)) reshape(n, s);
  if (!Object.keys(more).length && !seen.spared) {
    seen.spared = true;
    for (const n of recipe.spare ?? []) fill(n);
  }
  return more;
}

// Whether a try got further than all before it: every setting its log asks for that the next is given is one no log
// asked for in that way, there at all or of another form, and none given before is asked for again. The app writes
// the log, so this only lets a try go uncounted: MOST_TRIES and the time of three still end them.
function gotFurther(log, more, env, added, seen) {
  const asked = [...new Set([...missingNames(log), ...complaints(log).map((c) => c.name), ...shapesFrom(log).map(([n]) => n)])];
  const ways = asked.filter((n) => n in more).map((n) => (n in env ? `${n}=` : n));
  const further = ways.length > 0 && ways.every((w) => !seen.ways.has(w)) && !asked.some((n) => n in added && !(n in more));
  for (const w of ways) seen.ways.add(w);
  return further;
}

// The unit's journal holds every start. An error of an earlier one, since repaired, is not why the last one stopped.
const lastStart = (log) => log.slice([...log.matchAll(/^Started trimates-app\.service\b/gm)].at(-1)?.index ?? 0);

// Starts the app until it is up, nothing more can be given to it, or its tries are used up.
export async function tries(recipe, added, once, journalOf, now = Date.now) {
  const from = now();
  const seen = { reshaped: new Set(), spared: false, ways: new Set() };
  let counted = 0;
  let log = '';
  for (let attempts = 1; ; attempts++) {
    const env = appEnv(recipe, added);
    const result = await once(env, attempts);
    if (result.state === 'up' && !result.alone) return { result, attempts, log };
    log = lastStart(journalOf());
    const more = moreFor(log, recipe, env, seen);
    // The first has none before it to be further than.
    if (!gotFurther(log, more, env, added, seen) || attempts === 1) counted++;
    const extra = attempts >= ATTEMPTS;
    // One past the three ends within the time three may take, and leaves the list of what was made up short enough
    // for the Mac to read whole.
    const fits = now() - from + WAIT_MS <= ATTEMPTS * WAIT_MS && Object.keys({ ...added, ...more }).length <= MAX_ADDED;
    if (!Object.keys(more).length || counted >= ATTEMPTS || attempts >= MOST_TRIES || (extra && !fits)) return { result, attempts, log };
    Object.assign(added, more);
  }
}

// With none to read, every name with capitals inside is hidden.
const namesIn = (path) => {
  try {
    return new Set(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return new Set();
  }
};

export async function main(recipePath, resultPath, secretsPath) {
  const recipe = JSON.parse(readFileSync(recipePath, 'utf8'));
  made = readMade(join(dirname(resultPath), '.made'));
  const dir = join('/srv/app', recipe.appDir ?? recipe.dir ?? '');
  // With no list of what to hide, none of the app's own words are sent.
  let hide;
  try {
    const known = hider(valuesIn(secretsPath));
    const names = namesIn(`${secretsPath}.names`);
    hide = (s) => plainWords(known(s), names);
  } catch {
    hide = () => 'its own words are not shown, since what to hide in them could not be read';
  }
  const needs = [];
  services(recipe, needs);
  const added = {};
  const env = appEnv(recipe, added);
  const unmade = unmadeSaid(recipe, process.env.TRIMATES_UNMADE);
  if (unmade) needs.push(unmade);
  if (recipe.devVars && !devVars(dir, env)) needs.push('its .dev.vars could not be written in the VM');
  steps(recipe, dir, env, needs, 'migrate', hide);
  steps(recipe, dir, env, needs, 'seed', hide);
  const startedAt = Date.now();
  everyProcess = recipe.model !== undefined;
  const before = recipe.model ? offIn(COPY, [...touchedIn(COMMIT), ...recipe.model.files.map((f) => f.path)]) : [];
  // What a migration or a seed left running can still change a file while the app reads it.
  const loose = recipe.model?.loose?.some((l) => /^(?:start|migrate|seed)/.test(l));
  if (loose) keepMark(COPY, COMMIT);
  const { result, attempts, log = '' } = before.length ? { result: { state: 'off', off: before }, attempts: 0 } : await tries(recipe, added, async (given, n) => {
    if (n > 1 && recipe.devVars) devVars(dir, given);
    start(recipe, dir, given);
    const up = await (recipe.model ? answerStays(recipe) : answer(recipe));
    if (loose && up.state === 'up') {
      keepSince(COPY, COMMIT);
      const off = offIn(COPY, touchedIn(COMMIT));
      if (off.length) return { state: 'off', off };
    }
    return up;
  }, journal);
  if (recipe.plans) writeFileSync(join(dirname(resultPath), '.env-used'), JSON.stringify(appEnv(recipe, added)), { mode: 0o600 });
  if (result.state !== 'up') {
    const unserved = staticExport(log, dir, () => runAs('runuser', ['-u', APP_USER, '--', 'head', '-c', '4096', join(dir, '.next/export-detail.json')]).stdout);
    // Last, after what failed before the app was started: the first thing that failed is said first, on the Mac too.
    needs.splice(MOST_BEFORE, Infinity, stoppedSaid(result, log, recipe.services ?? [], namingMadeUp(appEnv(recipe, added), hide), unserved));
  }
  const up = result.state === 'up';
  if (result.alone) {
    const said = needFrom(log, recipe.services ?? [], hide);
    needs.splice(MOST_BEFORE, Infinity, `only the web page's own dev server answered, on port ${result.at.port}; the server its start command runs beside it did not${said ? `: ${said}` : ''}`);
  }
  writeFileSync(resultPath, JSON.stringify({
    ready: up,
    ...(result.alone ? { alone: true } : {}),
    ...(up ? { url: `http://${result.at.host.includes(':') ? `[${result.at.host}]` : result.at.host}:${result.at.port}`, port: result.at.port, status: result.status, path: result.path } : {}),
    attempts,
    added: Object.keys(added),
    needs: sendable(needs),
    ms: Date.now() - startedAt,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--made') {
  writeFileSync(process.argv[4], JSON.stringify(madeFor(JSON.parse(readFileSync(process.argv[3], 'utf8')))), { mode: 0o600 });
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2], process.argv[3], process.argv[4]).catch((e) => {
    writeFileSync(process.argv[3], JSON.stringify({ ready: false, attempts: 0, added: [], needs: [cut(printable(`starting failed in Trimates' own step: ${plainWords(String(e?.message ?? e))}`))], ms: 0 }));
    process.exit(0);
  });
}
