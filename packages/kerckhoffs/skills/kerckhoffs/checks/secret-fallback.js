// secret-fallback (SEC-05): a secret read from the environment with a
// literal to fall back on, as in process.env.JWT_SECRET || 'dev-secret'.
// Wherever the variable is unset, production included, the literal is the
// secret, and anyone who reads the source has it.
//
// Read in JavaScript and TypeScript outside tests (lib/js.js tokens):
//   process.env.NAME, process.env['NAME'], import.meta.env.NAME and
//   Deno.env.get('NAME') followed by || or ?? and a string literal, and
//   const { NAME = 'literal' } = process.env.
// Reported when the name says secret (as secret-public-prefix judges names,
// plus JWT, SIGNING, HMAC, SALT, API_KEY, SESSION_KEY, COOKIE_KEY and
// ENCRYPTION_KEY) or the literal is a key its issuer documents as secret.
// Not reported: an empty literal (the variable is then simply unset), a
// name for where a secret lives (_FILE, _PATH, _DIR, _URL) or for something
// about one (JWT_EXPIRES_IN, API_KEY_PREFIX), and code
// under tests, fixtures and examples, which never runs in production. Nor one the app does not start with: a check in
// the same place that throws or exits in production when the variable is
// unset or still the literal (lib/runs-when.js).
// Left to a person: a test runner's settings; a length of time; such a check, or a schema that requires the variable, in
// another file; a password a database container is given with no default,
// which it does not start without; a script run by hand; a made-up key to another company's
// API; a value under a prefix that puts it in the browser; and the login of
// a test account.
// The literal is never written to the finding.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing } from '../lib/js.js';
import { findKeys, keyPhrase } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { perFile, decode } from '../lib/isolate.js';
import { secretToken } from './secret-public-prefix.js';
import { hiding, MADE_UP, readable, madeUpKey } from '../lib/made-up.js';
import { around, refusals, callsAlways, onlyInDevelopment, isScript, isTestSetup } from '../lib/runs-when.js';
import { composeFiles, readCompose } from '../lib/compose.js';
import { byHand } from '../lib/by-hand.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { outsideRoutes } from '../lib/aside.js';

export const CHECK = 'secret-fallback';
const CODE = /\.(?:[cm]?js|[cm]?ts)$/;
const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i);
const MORE = [['JWT'], ['SIGNING'], ['HMAC'], ['SALT'], ['API', 'KEY'], ['SESSION', 'KEY'], ['COOKIE', 'KEY'], ['ENCRYPTION', 'KEY'], ['PRIVATE', 'KEY']];
const WHERE_TAILS = ['FILE', 'PATH', 'DIR', 'URL', 'URI', 'ENDPOINT', 'HOST', 'NAME'];
// A name's last word is what it names: how long a token lasts is no token.
const ABOUT_TAILS = ['EXPIRES', 'EXPIRE', 'EXPIRY', 'EXPIRATION', 'TTL', 'AGE', 'LIFETIME', 'DURATION', 'TIMEOUT', 'IN', 'MS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS', 'PREFIX', 'ISSUER', 'ISS', 'AUDIENCE', 'AUD', 'ALGORITHM', 'ALG', 'ALGO', 'LENGTH', 'SIZE', 'ROUNDS', 'COST', 'ITERATIONS', 'COUNT', 'LIMIT', 'VERSION', 'HEADER', 'ID', 'KID', 'TYPE', 'PROVIDER', 'STRATEGY', 'STORE', 'DOMAIN', 'REGION'];
const LASTS = /^\d+(?:\.\d+)?\s*(?:ms|[smhdwy]|secs?|seconds?|mins?|minutes?|hours?|hrs?|days?|weeks?|months?|years?)$/i;
// A name alone keeps nothing back: the value has to be of the kind that the name says.
const FITS = [
  [['EXPIRES', 'EXPIRE', 'EXPIRY', 'EXPIRATION', 'TTL', 'AGE', 'LIFETIME', 'DURATION', 'TIMEOUT', 'IN', 'MS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS'], /^\d{1,12}(?:\.\d+)?\s*(?:ms|[smhdwy]|secs?|seconds?|mins?|minutes?|hours?|hrs?|days?|weeks?|months?|years?)?$/i],
  [['LENGTH', 'SIZE', 'ROUNDS', 'COST', 'ITERATIONS', 'COUNT', 'LIMIT'], /^\d{1,7}$/],
  [['VERSION'], /^v?\d{1,3}(?:\.\d{1,3}){0,2}$/i],
  [['PREFIX'], /^[a-z]{1,10}[-_:.]?(?:[a-z]{1,10}[-_:.])?$/i],
  [['ALGORITHM', 'ALG', 'ALGO'], /^(?:(?:HS|RS|ES|PS)(?:256|384|512)|EdDSA|sha-?(?:1|256|384|512)|aes-(?:128|192|256)-(?:gcm|cbc|ctr)|argon2id?|bcrypt|scrypt)$/i],
  [['ISSUER', 'ISS', 'AUDIENCE', 'AUD'], /^(?:https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[a-z-]{0,20}){0,3}|[a-z]{2,16}(?:[-.:][a-z]{2,16}){0,3})$/],
];
const PUBLIC_PREFIX = /^(?:VITE_|NEXT_PUBLIC_|REACT_APP_|EXPO_PUBLIC_|PUBLIC_|VUE_APP_|NUXT_PUBLIC_|GATSBY_)/;
// Words before API_KEY that name the app's own key, and not another company's.
const OWN = /^(?:APP|API|ADMIN|INTERNAL|SERVICE|SERVER|BACKEND|GATEWAY|MASTER|ROOT|SYSTEM|WORKER|CRON|SITE|MY|OUR|AUTH|SECRET|DEFAULT|DEV|LOCAL|PUBLIC|CLIENT|WEB|WEBHOOK|X)$/;

// What makes a name secret, with its article ("a password", "Resend's API
// key"), or null.
function secretName(name) {
  const parts = name.toUpperCase().split(/_+/).filter(Boolean);
  if (WHERE_TAILS.includes(parts.at(-1)) || parts.some((p) => ['PUBLIC', 'PUBLISHABLE', 'ANON'].includes(p))) return null;
  const t = secretToken(name, 'x');
  if (t) return /'s /.test(t) ? t : `a ${t.replace('_', ' ').toLowerCase()}`;
  const hit = MORE.find((seq) => parts.some((_, i) => seq.every((s, j) => parts[i + j] === s)));
  return hit ? `a ${hit.join(' ').toLowerCase()}` : null;
}

// The environment read ending at token i - 1, scanning back from the
// operator at i: { name, at } or null.
function envRead(tokens, i) {
  const t = tokens[i - 1];
  // process.env.NAME / import.meta.env.NAME
  if (t?.type === 'name' && isPunct(tokens[i - 2], '.') && isName(tokens[i - 3], 'env')) {
    const head = isName(tokens[i - 5], 'process') ? i - 5 : isName(tokens[i - 5], 'meta') && isName(tokens[i - 7], 'import') ? i - 7 : -1;
    if (head >= 0) return { name: t.value, at: head };
  }
  // process.env['NAME'] / Deno.env.get('NAME')
  if (isPunct(t, ']') && tokens[i - 2]?.type === 'str' && isPunct(tokens[i - 3], '[') && isName(tokens[i - 4], 'env') && isName(tokens[i - 6], 'process')) return { name: tokens[i - 2].value, at: i - 6 };
  if (isPunct(t, ')') && tokens[i - 2]?.type === 'str' && isPunct(tokens[i - 3], '(') && isName(tokens[i - 4], 'get') && isName(tokens[i - 6], 'env') && isName(tokens[i - 8], 'Deno')) return { name: tokens[i - 2].value, at: i - 8 };
  return null;
}

// Every fallback in a file: { name, at, literal }.
function fallbacks(tokens) {
  const out = [];
  for (let i = 1; i < tokens.length - 1; i++) {
    if (isPunct(tokens[i], '||') || isPunct(tokens[i], '??')) {
      const lit = tokens[i + 1];
      if (!(lit.type === 'str' || (lit.type === 'tpl' && !lit.holes.length))) continue;
      const r = envRead(tokens, i);
      if (r) out.push({ ...r, literal: lit.value });
    }
    // const { NAME = 'x', OTHER } = process.env
    if (isPunct(tokens[i], '{') && isName(tokens[i - 1], ['const', 'let', 'var'])) {
      const close = closing(tokens, i);
      if (close < 0 || !isPunct(tokens[close + 1], '=') || !isName(tokens[close + 2], 'process') || !isName(tokens[close + 4], 'env')) continue;
      for (let k = i + 1; k < close; k++) {
        if (tokens[k].type === 'name' && isPunct(tokens[k + 1], '=') && (tokens[k + 2]?.type === 'str' || (tokens[k + 2]?.type === 'tpl' && !tokens[k + 2].holes.length))) {
          // NAME = 'x', or alias: NAME: local = 'x' (the env name is before the colon).
          const name = isPunct(tokens[k - 1], ':') ? tokens[k - 2].value : tokens[k].value;
          out.push({ name, at: isPunct(tokens[k - 1], ':') ? k - 2 : k, literal: tokens[k + 2].value });
        }
      }
    }
  }
  return out;
}

// The project's code, read once and only when a fallback is found.
function reader(files, root) {
  let texts = null;
  const tokens = new Map();
  const all = () => (texts ??= files.flatMap((file) => { try { return [[file, decode(readFileSync(join(root, file)))]]; } catch { return []; } }));
  const read = (file, text) => { if (!tokens.has(file)) try { tokens.set(file, tokenize(text, { jsx: /x$/.test(file) })); } catch { tokens.set(file, null); } return tokens.get(file); };
  return { all, holding: (...words) => all().filter(([, text]) => words.some((w) => text.includes(w))).flatMap(([file, text]) => { const t = read(file, text); return t ? [{ file, tokens: t, text }] : []; }) };
}

// Whether a file's schema for the environment asks for the variable and has no default for it.
function required(tokens, text, name) {
  if (!/process\.env|import\.meta\.env|runtimeEnv/.test(text) || !/\b(?:parse|safeParse|cleanEnv|createEnv|validate|assert|Check|Parse)\s*\(/.test(text)) return false;
  for (let i = 0; i < tokens.length; i++) {
    if (!(isName(tokens[i], name) || (tokens[i].type === 'str' && tokens[i].value === name)) || !isPunct(tokens[i + 1], ':')) continue;
    if (!isName(tokens[i + 2], ['z', 'v', 't', 'Type', 'Joi', 'joi', 'yup', 'str', 'envalid', 's'])) continue;
    let depth = 0;
    let loose = false;
    for (let k = i + 2; k < tokens.length; k++) {
      const t = tokens[k];
      if (t.type === 'punct' && '([{'.includes(t.value)) depth++;
      else if (t.type === 'punct' && ')]}'.includes(t.value)) { if (!depth) break; depth--; } else if (!depth && isPunct(t, ',')) break;
      if (isName(t, ['optional', 'default', 'catch', 'nullish', 'nullable', 'prefault', 'devDefault', 'Optional'])) loose = true;
    }
    if (!loose) return true;
  }
  return false;
}

// Whether a file that is no command and no test loads this one: by a
// relative path, or by one from an alias (@/db/seed), whose end is the file's.
function loaded(code, file) {
  const bare = (p) => p.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');
  const me = bare(file);
  return code.all().some(([f, text]) => f !== file && !TESTY.test(f) && !isScript(f) && [...text.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"\n]+)['"]/g)].some(([, to]) => {
    if (to.startsWith('.')) return bare(posix.join(posix.dirname(f), to)) === me;
    const [head, ...rest] = bare(to).split('/');
    const tail = rest.join('/');
    // @nestjs/common is a package, and says nothing of a file called common.
    return (rest.length > 1 || (rest.length === 1 && /^(?:[@~#]|src)$/.test(head))) && `/${me}`.endsWith(`/${tail}`);
  }));
}

const SEED = /(?:^|\/)(?:seeds?|seeders?)(?:\/|\.[cm]?[jt]s$)|[.-]seeds?\.[cm]?[jt]s$/;
const ELSEWHERE = 'and whether that runs before this value is used was not followed';

// What the code around a fallback says of it: { safe } when the literal never is the secret in production, { why } when a person has to look.
function settled(code, file, tokens, f, root) {
  const dev = onlyInDevelopment(tokens, f.at);
  if (dev?.proof) return { safe: 'it is read in development alone', line: dev.line };
  if (dev) return { sign: 'a name in the condition around it says development, and where that name gets its value was not followed' };
  if (isTestSetup(file)) return { sign: 'by its name the file sets up a test runner, and whether anything else loads it was not followed' };
  const tail = f.name.toUpperCase().split(/_+/).at(-1);
  if (FITS.some(([tails, value]) => tails.includes(tail) && value.test(f.literal))) return { safe: 'its name and its value both say that it is about a secret (how long one lasts, who issued one) and not one', line: tokens[f.at].line };
  if (ABOUT_TAILS.includes(tail)) return { sign: 'its name says that it is about a secret (how long one lasts, what one begins with) and not one, and the value was not seen to be of that kind' };
  if (LASTS.test(f.literal)) return { sign: 'the value is a length of time, as of how long a secret lasts, and what the app does with it was not followed' };
  const same = around(tokens, f.at).find((b) => b.fn !== undefined);
  for (const r of refusals(tokens, f.name, f.literal)) {
    const its = around(tokens, r.at).find((b) => b.fn !== undefined);
    if (r.fn === null || its?.open === same?.open) return { safe: 'the app stops here in production when the variable is not set', line: tokens[r.at].line };
  }
  for (const other of code.holding(f.name, f.literal)) {
    if (TESTY.test(other.file) || isScript(other.file)) continue;
    for (const r of refusals(other.tokens, f.name, f.literal)) {
      if (r.fn === null || (r.fn && code.holding(r.fn).some((c) => callsAlways(c.tokens, r.fn)))) return { why: `${other.file}:${other.tokens[r.at].line} stops the app in production when ${f.name} is not set to a value of its own, ${ELSEWHERE}` };
    }
    if (other.file !== file && required(other.tokens, other.text, f.name)) return { why: `a schema in ${other.file} requires ${f.name}, ${ELSEWHERE}` };
    if (other.file !== file && answersWithout(other.tokens, f.name)) return { why: `${other.file} reads ${f.name} too and answers with an error when it is not set, so whether anything signed with this literal is ever accepted was not seen` };
  }
  const at = databaseNeeds(root, f.name);
  if (at) return { why: `${at} gives a database container the same variable with nothing to fall back on, and such a container does not start without a password, so the literal opens nothing there; whether the app is ever run against another database was not seen` };
  const words = f.name.toUpperCase().split(/_+/);
  if (PUBLIC_PREFIX.test(f.name)) return { why: 'a value under this prefix is built into what the browser gets, so it is no secret to begin with, and whether a server takes this one was not seen' };
  if (words.includes('TEST') || words.includes('E2E') || words[0] === 'DEV') return { why: 'the name says it is for tests or development, and whether this file runs anywhere else was not seen' };
  const api = words.findIndex((w, i) => w === 'API' && words[i + 1] === 'KEY');
  if (api > 0 && !OWN.test(words[api - 1]) && readable(f.literal) && /your|xxx|here|placeholder|change|example|dummy|fake/i.test(f.literal)) return { stands: true, why: "the literal is made of words, which is no key to another company's API, and whether the app checks its own callers against it was not seen" };
  if ((isScript(file) || SEED.test(file)) && !loaded(code, file)) return { why: 'nothing here that runs on a server loads this file, so it is a command somebody runs, and where they run it was not seen' };
  return {};
}

// Where a compose file sets a database's own password from the variable, with no default: file:line, or null.
const DATABASE_IMAGE = /(?:^|\/)(?:postgres|postgis|pgvector|timescaledb|mysql|mariadb)(?:[:@]|$)/i;
const ITS_PASSWORD = /^(?:POSTGRES_PASSWORD|(?:MYSQL|MARIADB)_ROOT_PASSWORD)$/;
function databaseNeeds(root, name) {
  const filled = (value) => value === `$${name}` || value === `\${${name}}` || value.startsWith(`\${${name}?`) || value.startsWith(`\${${name}:?`);
  for (const file of composeFiles(root)) {
    let c;
    // One that is not read is a gap secret-in-repo reports.
    try { c = readCompose(root, file); } catch { continue; }
    for (const s of c.services ?? []) {
      if (!DATABASE_IMAGE.test(s.image ?? '')) continue;
      const v = s.environment.find((e) => ITS_PASSWORD.test(e.name) && (e.value === null ? e.name === name : filled(e.value)));
      if (v) return `${file}:${v.line}`;
    }
  }
  return null;
}

// if (!secret) return res.status(500): the variable read again with nothing to fall back on.
function answersWithout(tokens, name) {
  for (let i = 0; i < tokens.length; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name' || !isPunct(tokens[i + 2], '=')) continue;
    let e = i + 3;
    while (tokens[e] && !isPunct(tokens[e], ';') && tokens[e].line === tokens[i].line) e++;
    const value = tokens.slice(i + 3, e);
    if (!value.some((t) => isName(t, name)) || value.some((t) => isPunct(t, '||') || isPunct(t, '??'))) continue;
    for (let k = e; k < Math.min(tokens.length, e + 40); k++) {
      if (!isName(tokens[k], 'if') || !isPunct(tokens[k + 2], '!') || !isName(tokens[k + 3], tokens[i + 1].value) || !isPunct(tokens[k + 4], ')')) continue;
      if (tokens.slice(k + 5, k + 30).some((t) => t.type === 'num' && /^50\d$/.test(t.value))) return true;
    }
  }
  return false;
}

export function run(root) {
  const resolve = resolver(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  let reads = 0;
  const files = walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
  const code = reader(files, root);
  for (const file of files) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (!/\benv\b/.test(text)) return;
    const tokens = tokenize(text);
    const counts = {};
    for (const f of fallbacks(tokens)) {
      reads++;
      if (!f.literal) continue;
      const key = findKeys(f.literal).map((k) => ({ ...k, key: resolve(k.key, { file, variable: f.name, text }) })).find((k) => !k.key.public && k.index === 0 && k.length === f.literal.length);
      const why = key ? `the fallback is ${keyPhrase(key.key)}` : secretName(f.name) ? `${f.name} names ${secretName(f.name)}` : null;
      if (!why) continue;
      const so = key ? madeUpKey(key.key, key.value) ? { sign: MADE_UP } : {} : settled(code, file, tokens, f, root);
      if (so.safe && proved({ check: CHECK, file, line: tokens[f.at].line }, so.safe, { file, line: so.line })) continue;
      counts[f.name] = (counts[f.name] ?? 0) + 1;
      const t = tokens[f.at];
      const locations = [{ file, line: t.line, column: t.column }];
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, f.name, String(counts[f.name])),
        message: `${file}:${t.line} reads ${f.name} from the environment and falls back to a literal (${f.literal.length} characters) when it is unset; ${why}. Wherever the variable is missing, production included, ${so.stands ? "a call to that company's API fails at its first use, and where the app checks its own callers against this value, anyone who reads the source gets in" : 'the app runs with that literal, and anyone who reads the source has it'}. Fail at start-up instead: if ${f.name} is unset, log which variable is missing and exit.`,
        floor: 'security',
        detection: ['static'],
        rules: ['SEC-05'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-798'],
          asvs: ['v5.0.0-13.3.1'],
          top10: ['A07:2025'],
          variable: f.name,
          fix: {
            kind: 'guided',
            locations,
            note: `Remove the fallback and check at start-up: const value = process.env.${f.name}; if (!value) { console.error('${f.name} is not set'); process.exit(1); }. For local development, set the variable in an .env file that .gitignore covers. If the literal was ever deployed, rotate the secret: tokens signed with it can be forged.`,
          },
        }, file),
      }, { forbidden: hiding(f.literal) });
      findings.push(so.sign ? aside(said, so.sign) : so.why ? byHand(said, so.why) : keepReason(said, `whether ${f.name} is always set where the app runs was not seen`));
    }
  });
  return { findings, run: { reads, notes }, incomplete: gaps };
}
