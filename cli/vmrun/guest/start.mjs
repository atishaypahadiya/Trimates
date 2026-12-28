// Starts the app in the VM and says whether it answers, as root, after the run wall is up:
//   node start.mjs <recipe> <result>
// The databases the recipe names, then its migrations and seeds as the app's user, then the app itself, up to
// three times: each time it does not answer, the names of settings its log says are missing get made-up values.
// An app is up when it listens on any port and answers an ordinary GET with anything but a server error, a 404
// included: an API with no route at / is still up.
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hider, plainWords, valuesIn } from './hide.mjs';

const APP_USER = 'app';
const UNIT = 'trimates-app';
const ATTEMPTS = 3;
const WAIT_MS = 120_000;
// How long the server beside a page is waited for once the page answers.
const BESIDE_MS = 60_000;
const REQUEST_MS = 30_000;
const STEP_MS = 300_000;
// Node's inspector, which a dev server can open beside the app: never the app.
const NOT_APP = new Set([9229, 9230]);
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_ADDED = 20;
export const PG_URL = 'postgresql://app:app@127.0.0.1:5432/app';
export const MYSQL_URL = 'mysql://app:app@127.0.0.1:3306/app';
export const REDIS_URL = 'redis://127.0.0.1:6379';

const printable = (s) => String(s).replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const MAX_NEED = 2400;
// What the VM sends of each need. Never cut: a value cut in two is no longer one the Mac would know, were one left.
// One too long to send is still said, in Trimates' words, so the Mac never takes the copy for complete.
export const sendable = (needs) => needs.map((n) => printable(n)).map((n) => (n.length <= MAX_NEED ? n : 'something it needs could not be set up, and what the VM read of it is too long to send'));

// The value that leaves a protection on, for a switch of one: a copy weaker than the app proves nothing about it.
// The same rule as src/run/weakens.ts, which weakens.test.ts holds this to.
const PROTECTS = /(?:^|_)(?:AUTH(?!ORS?(?:_|$))\w*|LOGIN|SIGN_?IN|SESSIONS?|JWT|OAUTH|SSO|2FA|MFA|OTP|CAPTCHA|RECAPTCHA|TURNSTILE|CSRF|XSRF|CORS|CSP|HSTS|HELMET|SECUR\w*|RATE_?LIMIT\w*|LIMITER|THROTTL\w*|VERIF\w*|VALIDAT\w*|SIGNATURES?|PERMISSIONS?|RBAC|ACL|RLS|GUARDS?|FIREWALL|PROTECT\w*|SANDBOX|ENCRYPT\w*|SANITI[SZ]\w*|PAYWALL|SSRF|WAF)(?=_|$)/;
const OFF = /(?:^|_)(?:DISABLED?|SKIP\w*|BYPASS\w*|NO|WITHOUT|IGNORE\w*|OFF|INSECURE|UNSAFE|MOCK\w*|FAKE\w*|DUMMY|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PUBLIC|HTTP|PRIVATE|UNAUTH)\w*|DANGEROUS\w*)(?=_|$)/;
const ITS_OWN = /^(?:DB|DATABASE|TYPEORM|PG|POSTGRES\w*|MYSQL|MARIADB|REDIS|MONGO\w*|SMTP|MAIL\w*|EMAIL|MINIO|S3|AWS)_(?:\w+_)?SECURE$/;
const OPENS = /(?:^|_)(?:INSECURE|UNSAFE|DANGEROUS\w*|BYPASS\w*|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PRIVATE|UNAUTH)\w*)(?=_|$)/;
export function strongValue(name) {
  const n = name.toUpperCase();
  if (OPENS.test(n)) return 'false';
  if (!PROTECTS.test(n) || ITS_OWN.test(n)) return undefined;
  return OFF.test(n) ? 'false' : 'true';
}

const YES = /^(?:true|1|yes|on|enabled?)$/i;
const NO = /^(?:false|0|no|off|none|disabled?)$/i;
export function weakens(name, value) {
  if (name === 'NODE_ENV') return value !== 'production';
  if (/^NODE_TLS_REJECT_UNAUTHORIZED$/i.test(name)) return value.trim() === '0';
  const strong = strongValue(name);
  return strong !== undefined && (strong === 'true' ? NO : YES).test(value.trim());
}

// A made-up value for a setting the app's log says it lacks, from its name alone.
export function placeholder(name, services) {
  const kind = /^(MYSQL|MARIADB)/.test(name) ? 'mysql' : /^(PG|POSTGRES)/.test(name) ? 'postgres' : ['postgres', 'mysql'].find((s) => services.includes(s));
  if (/^(DATABASE|POSTGRES|PG|DB|MYSQL|MARIADB)_?(URL|URI)$|_DATABASE_URL$|^DIRECT_URL$/.test(name)) return !services.includes(kind) ? undefined : kind === 'mysql' ? MYSQL_URL : PG_URL;
  const part = /^(?:DB|DATABASE|TYPEORM|PG|POSTGRES(?:QL)?|MYSQL|MARIADB)_?(?:(HOST(?:NAME)?|SERVER)|(PORT)|USER(?:NAME)?|PASS(?:WORD)?|PWD|NAME|DB|DBNAME|DATABASE)$/.exec(name);
  if (part && services.includes(kind)) return part[1] ? '127.0.0.1' : part[2] ? (kind === 'mysql' ? '3306' : '5432') : 'app';
  if (/^REDIS_(URL|URI)$|^KV_URL$/.test(name)) return services.includes('redis') ? REDIS_URL : undefined;
  if (name === 'PORT' || name === 'HOST' || name === 'HOSTNAME' || name === 'NODE_ENV') return undefined;
  if (/(_URL|_URI|_ENDPOINT|_ORIGIN)$/.test(name)) return 'http://127.0.0.1:9';
  if (/_PORT$/.test(name)) return '9';
  if (/^(IS|ENABLE|DISABLE|USE)_|_(ENABLED|DISABLED)$/.test(name)) return strongValue(name) ?? 'false';
  return `trimates-made-up-${name.toLowerCase().replace(/_/g, '-')}`;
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
  }
  return [...found];
}

// What the app needed, in one line a person can act on, from its log; undefined when the log says nothing plain.
// A terminal's colour codes, taken out before a line is read: wrangler writes "\x1b[41;97mERROR", and with
// only the escape made a space, ERROR has no word boundary to be found at.
const ANSI = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g;
// A logger's JSON line is read for its message alone, an error's first.
const messageIn = (l) => {
  if (!/^\s*\{.*\}\s*$/.test(l)) return l;
  try {
    const x = JSON.parse(l);
    const m = x.err?.message ?? x.error?.message ?? x.msg ?? x.message;
    if (typeof m !== 'string' || !m) return l;
    return (x.level >= 50 || /^(?:error|fatal)$/i.test(x.level)) && !/\berror\b/i.test(m) ? `Error: ${m}` : m;
  } catch {
    return l;
  }
};
const logLines = (log) => log.split('\n').map(messageIn).map((l) => printable(l.replace(ANSI, ''))).filter((l) => l && l.length <= 2000);
// systemd's own lines about the unit say only that it stopped, never why. Nor do a package manager's own lines
// about the script it ran: the app's line is the one before them.
const WRAPPER = /ELIFECYCLE|Command failed with exit code|^npm error (?:code|path|command|workdir|A complete log)|^npm ERR! |^error Command failed|YN0000: |all goroutines are asleep|The Workers runtime failed to start\. /;
const ownLine = (l) => !l.startsWith('trimates-app.service: ') && !/^Started trimates-app\.service\b/.test(l) && !/^npm (?:error|ERR!)/.test(l) && !WRAPPER.test(l);

// Every line of the log that is sent goes through hide first, whole, so no value is cut before it is looked for.
// The app's own last line, for when its log says nothing plain, so the person reads its words.
export function lastFrom(log, hide = plainWords) {
  const last = logLines(log).filter(ownLine).at(-1);
  return last && hide(last);
}

export function needFrom(log, services, hide = plainWords) {
  const lines = logLines(log);
  const has = (re) => lines.find((l) => re.test(l));
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):5432|connect to (?:server|database).{0,40}5432/i)) return services.includes('postgres') ? 'Postgres refused the connection in the VM: its migrations or setup may have failed' : 'it needs Postgres, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):6379/i)) return services.includes('redis') ? 'Redis refused the connection in the VM' : 'it needs Redis, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
  if (has(/ECONNREFUSED[^ ]* (?:127\.0\.0\.1|::1|localhost):27017|MongoServerSelectionError|mongodb:\/\//i)) return 'it needs MongoDB, which Trimates does not run in the VM yet, so it cannot prove this app';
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
  const err = [...lines].reverse().find((l) => /\b(?:\w{0,60}error|fatal|exception|failed)\b/i.test(l) && ownLine(l));
  return err && hide(err);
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
  if (shape === 'url') return 'http://127.0.0.1:9';
  if (n >= 1 && n <= 512) return randomBytes(n).toString(shape.startsWith('hex') ? 'hex' : 'base64');
  return undefined;
}

// The form an app's log says a setting must have, as common checks print it.
export function shapesFrom(log) {
  const found = new Map();
  for (const line of log.replace(ANSI, '').split('\n').filter((l) => l.length <= 2000)) {
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must (?:be|start with)[^.\n]{0,80}?-----BEGIN/g)) found.set(m[1], 'pem');
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9_]{1,63})\b["'`]? must be (?:an? )?(?:valid )?(UUID|URL|uuid|url|[Nn]umber)\b/g)) found.set(m[1], m[2].toLowerCase());
    // One of a fixed list, where the message names the list: the first value in it. zod, joi and envalid say so.
    const listed = /\b([A-Z][A-Z0-9_]{1,63})\b["'`]?:? .{0,80}?Expected ['"]([^'"]{1,64})['"] \|/.exec(line) ?? /["'`]([A-Z][A-Z0-9_]{1,63})["'`] must be one of \[\s*["']?([^,\]"'\s]{1,64})/.exec(line) ?? /env var ([A-Z][A-Z0-9_]{1,63})\b.{0,160}?not in choices \[\s*["']?([^,\]"'\s]{1,64})/.exec(line);
    if (listed && ONE_OF.test(listed[2])) found.set(listed[1], `one-of:${listed[2]}`);
  }
  return [...found].slice(0, MAX_ADDED);
}

export const madeFor = (recipe) => Object.fromEntries(Object.entries(recipe.shapes ?? {}).flatMap(([k, s]) => {
  const v = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) ? shaped(s) : undefined;
  return v === undefined || weakens(k, v) ? [] : [[k, v]];
}));
// What guest.sh made before the build, so the app gets the values its build was given: only names and values of
// the forms madeFor makes.
export function readMade(path) {
  try {
    const m = JSON.parse(readFileSync(path, 'utf8'));
    if (!m || typeof m !== 'object' || Array.isArray(m)) return undefined;
    const ok = Object.entries(m).every(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) && typeof v === 'string' && v.length <= 4096 && /^[\x20-\x7e\n]*$/.test(v));
    return ok && Object.keys(m).length <= 50 ? m : undefined;
  } catch {
    return undefined;
  }
}
let made;
function appEnv(recipe, added) {
  made ??= madeFor(recipe);
  return { ...(recipe.env ?? {}), ...made, ...added };
}

// Last, so nothing the project installed by name stands in for a program of the VM's.
const APP_PATH = `PATH=/usr/local/bin:/usr/bin:/bin:/home/${APP_USER}/.global/bin`;
function asApp(dir, env, command) {
  const pairs = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  return sh('runuser', ['-u', APP_USER, '--', 'env', '-i', `HOME=/home/${APP_USER}`, APP_PATH, 'CI=1', 'NEXT_TELEMETRY_DISABLED=1', 'WRANGLER_SEND_METRICS=false', ...pairs, 'timeout', '--kill-after=10', String(STEP_MS / 1000 - 10), 'bash', '-c', `cd "$1" && ${command}`, 'start', dir]);
}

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
  if (want.includes('redis') && sh('systemctl', ['start', 'redis-server']).status !== 0) needs.push('Redis could not be started in the VM');
}

// Written by the app's user, never by root: the folder is the repository's, and a .dev.vars or a folder on the
// way to it can be a link to any file in the VM. As the app's user, a link reaches only what the app could
// already write.
const runAs = (cmd, args, input) => spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 30_000 });
export function devVars(dir, env, run = runAs) {
  const text = Object.entries(env).map(([k, v]) => `${k}=${JSON.stringify(String(v))}\n`).join('');
  return run('runuser', ['-u', APP_USER, '--', 'sh', '-c', 'umask 077 && cd -- "$1" && rm -f .dev.vars && cat > .dev.vars', 'sh', dir], text).status === 0;
}

function steps(recipe, dir, env, needs, kind, hide) {
  for (const command of recipe[kind] ?? []) {
    const r = asApp(dir, env, command);
    if (r.status !== 0) {
      const out = r.stderr || r.stdout || '';
      const said = needFrom(out, recipe.services ?? [], hide) ?? lastFrom(out, hide) ?? `exit ${r.status}`;
      needs.push(`${kind === 'migrate' ? 'a migration' : 'the seed'} (${cut(command, 60)}) failed: ${said}`);
    }
  }
}

function start(recipe, dir, env) {
  sh('systemctl', ['stop', UNIT]);
  sh('systemctl', ['reset-failed', UNIT]);
  const e = Object.entries(env).flatMap(([k, v]) => ['-E', `${k}=${v}`]);
  return sh('systemd-run', ['--quiet', '--unit', UNIT, '-p', `User=${APP_USER}`, '-p', `WorkingDirectory=${dir}`, '-E', APP_PATH, '-E', `PORT=${recipe.port}`, '-E', 'HOSTNAME=127.0.0.1', '-E', 'NEXT_TELEMETRY_DISABLED=1', '-E', 'WRANGLER_SEND_METRICS=false', '-E', 'BROWSER=none', ...e, 'bash', '-c', recipe.start]);
}

// Every TCP socket in ss's listing that a process of the app's unit holds, as addresses to ask. The databases
// Trimates starts, and anything else in the VM, are other units: a server of theirs answering is not the app.
export function appSockets(ssOut, cgroupOf) {
  const found = [];
  for (const line of ssOut.split('\n')) {
    const cols = line.trim().split(/\s+/);
    const at = askAt(cols[3] ?? '');
    if (!at) continue;
    const pids = [...line.matchAll(/pid=(\d+)/g)].map((m) => m[1]);
    if (pids.some((p) => (cgroupOf(p) ?? '').split('\n').some((l) => l.endsWith(`/${UNIT}.service`))) && !found.some((f) => f.port === at.port)) found.push(at);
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

const argvOf = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
  } catch {
    return [];
  }
};
const cgroupOf = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cgroup`, 'utf8');
  } catch {
    return undefined;
  }
};
const listening = () => appSockets(sh('ss', ['-Hltnp']).stdout ?? '', cgroupOf);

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

const active = () => ['active', 'activating', 'reloading'].includes((sh('systemctl', ['is-active', UNIT]).stdout ?? '').trim());
const journal = () => sh('journalctl', ['-u', UNIT, '--no-pager', '-n', '80', '-o', 'cat']).stdout ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Linux hands out ports in this range when a program asks for any free one. Wrangler opens some for itself before the
// app's own, and they answer, so one is the app's only when it is the port the app was given.
const PICKED = [32768, 60999];
const DEBUGGERS = [9229, 9239];
export const ownPorts = (ats, port) => ats.filter((a) => a.port === port || ![DEBUGGERS, PICKED].some(([from, to]) => a.port >= from && a.port <= to)).sort((a, b) => (b.port === port) - (a.port === port));

// Waits for the app to listen and answer; the order of ports: the one the recipe expects first.
async function answer(recipe) {
  const paths = ['/', ...(recipe.ready ?? []).filter((p) => typeof p === 'string' && p.startsWith('/') && p !== '/')].slice(0, 5);
  const deadline = Date.now() + WAIT_MS;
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

// What the next try is given besides: what the log says is missing, and what it says must have a form it does not
// have yet, once each, so a check that is never met does not use up the attempts. A log that says neither: the
// secrets the code calls optional, since what one guards may be on without it.
export function moreFor(log, recipe, env, seen) {
  const more = {};
  const fill = (n) => {
    const v = n in env ? undefined : placeholder(n, recipe.services ?? []);
    if (v !== undefined) more[n] = v;
  };
  for (const n of missingNames(log)) fill(n);
  for (const [n, s] of shapesFrom(log)) {
    if (seen.reshaped.has(n) || recipe.shapes?.[n] === s) continue;
    seen.reshaped.add(n);
    const v = shaped(s);
    // The first value a log lists can be the one that turns a protection off.
    more[n] = v !== undefined && weakens(n, v) ? (strongValue(n) ?? 'production') : v;
  }
  if (!Object.keys(more).length && !seen.spared) {
    seen.spared = true;
    for (const n of recipe.spare ?? []) fill(n);
  }
  return more;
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
  let env = appEnv(recipe, added);
  if (recipe.devVars && !devVars(dir, env)) needs.push('its .dev.vars could not be written in the VM');
  steps(recipe, dir, env, needs, 'migrate', hide);
  steps(recipe, dir, env, needs, 'seed', hide);
  const startedAt = Date.now();
  let attempt = 0;
  let result;
  let log = '';
  const seen = { reshaped: new Set(), spared: false };
  for (; attempt < ATTEMPTS; attempt++) {
    start(recipe, dir, env);
    result = await answer(recipe);
    if (result.state === 'up' && !result.alone) break;
    log = journal();
    const more = moreFor(log, recipe, env, seen);
    if (!Object.keys(more).length) break;
    Object.assign(added, more);
    env = appEnv(recipe, added);
    if (recipe.devVars) devVars(dir, env);
  }
  if (result.state !== 'up') {
    log ||= journal();
    const said = needFrom(log, recipe.services ?? [], hide);
    const with_ = (s) => (said ? `${s}: ${said}` : s);
    const need =
      result.state === 'failing' ? with_(`it started on port ${result.at.port} but answered every request with ${result.status}`)
      : result.state === 'silent' ? with_(`it listened on port ${result.at.port} but answered no request within ${REQUEST_MS / 1000} s`)
      : result.state === 'not-listening' ? with_(`it ran for ${WAIT_MS / 1000} s without listening on any port`)
      : (said ?? (lastFrom(log, hide) ? `it stopped before it listened on any port; its last line was "${lastFrom(log, hide)}", and Trimates does not know more` : 'it stopped before it listened on any port and printed nothing, so Trimates does not know why'));
    needs.unshift(need);
  }
  const up = result.state === 'up';
  if (result.alone) {
    log ||= journal();
    const said = needFrom(log, recipe.services ?? [], hide);
    needs.unshift(`only the web page's own dev server answered, on port ${result.at.port}; the server its start command runs beside it did not${said ? `: ${said}` : ''}`);
  }
  writeFileSync(resultPath, JSON.stringify({
    ready: up,
    ...(result.alone ? { alone: true } : {}),
    ...(up ? { url: `http://${result.at.host.includes(':') ? `[${result.at.host}]` : result.at.host}:${result.at.port}`, port: result.at.port, status: result.status, path: result.path } : {}),
    attempts: Math.min(attempt + 1, ATTEMPTS),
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
