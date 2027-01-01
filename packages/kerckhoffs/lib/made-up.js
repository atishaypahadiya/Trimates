// Whether a value somebody wrote is one that was thought up (words, a name,
// a pattern) and not one that was issued or drawn at random. An issued key is
// random letters of both cases and digits, so one that splits into plain
// words has never been a key.

import { served } from './aside.js';
// Kerckhoffs's own fixtures may not hold a value in a live format, so this
// marker stands for a real one there and is never taken for made up.
const STANDS_FOR_A_KEY = /KERCKHOFFS|KRKHOFFS/;
const PART = /^(?:[A-Z]?[a-z]+|[A-Z]+)?\d*$/;

export const MADE_UP = 'the value is made of words, or says itself that it is none, as one that was thought up does; an issued key is random letters and digits';
const IN_A_TEST = 'it is the address of a database in a test, short or on a host of no public network, and whether such a database is there was not tried';

// What a finding may not hold of a value: nothing, where the value is a word
// of the finding's own text (password, postgres) or stands in the file's path
// or the variable's name, which the finding has to give and which say nothing of it.
const OWN_WORDS = /^(?:password|postgres(?:ql)?|changeme|change[-_ ]me|undefined|placeholder|database|container|production|development|localhost)$/i;
export const hiding = (value, ...given) => (typeof value === 'string' && value && !OWN_WORDS.test(value) && !given.some((x) => x?.includes(value)) ? [value] : []);

// Whole words, each in one case, with digits only behind them.
export function readable(value) {
  // A ${NAME} still in it is filled in elsewhere, or is what a quote keeps from being filled in.
  if (typeof value !== 'string' || STANDS_FOR_A_KEY.test(value) || value.includes('${')) return false;
  const parts = value.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return parts.length > 0 && parts.every((p) => PART.test(p) && p.length <= 32);
}

const SAYS_SO = /(?:^|[^a-z])(?:fake|dummy|mock(?:ed)?|masked|redacted|placeholder|not[-_ ]?(?:a[-_ ]?)?(?:real|secret|key))(?:[^a-z]|$)/i;
// Made of words, and one of them says that it is no secret.
export const saysFake = (value) => readable(value) && SAYS_SO.test(value);

// Shapes whose random part has both cases, so a readable one was thought up.
// An AWS key ID is capitals and digits alone, and can read as one word.
const MIXED = new Set(['stripe', 'clerk', 'supabase', 'anthropic', 'openai', 'github', 'slack', 'sendgrid', 'vercel', 'resend']);
export function madeUpKey(key, value) {
  if (!MIXED.has(key.issuer) || !key.prefix || !value.startsWith(key.prefix)) return false;
  return readable(value.slice(key.prefix.length));
}

const URL_PARTS = /^([a-z][a-z0-9+]*):\/\/(?:([^\s/@]*)@)?([^\s/?#]*)([^\s]*)$/i;
const DATABASE = /^(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|cockroachdb|sqlserver|libsql)$/i;
// A database address: { user, password, host }, with password '' when none is written. null for any other text.
export function databaseUrl(text) {
  const m = typeof text === 'string' ? text.replace(/^jdbc:/i, '').match(URL_PARTS) : null;
  if (!m || !DATABASE.test(m[1])) return null;
  const at = m[2] ?? '';
  const colon = at.indexOf(':');
  return { user: colon < 0 ? at : at.slice(0, colon), password: colon < 0 ? '' : at.slice(colon + 1), host: m[3].replace(/:\d*$/, '').toLowerCase(), rest: m[4] };
}
// A database address with no password anywhere in it: a file, or a user who has none.
export function holdsNoPassword(text) {
  if (/^(?:file|sqlite3?):[^\s?]*$/i.test(text ?? '')) return true;
  const u = databaseUrl(text);
  return !!u && !u.password && !/[?&][^=]*(?:pass|token|key|secret)[^=]*=/i.test(u.rest) && /^(?:\/[\w-]{0,63})?(?:\?.*)?$/.test(u.rest);
}
const HERE = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[a-z0-9_-]+)$/;
// This machine, or one name on a container network.
export const isHere = (host) => HERE.test(host);
const PRIVATE = /\.(?:internal|local|lan|invalid|test|example)$/;

// Why the password in a database address is not known to be one: { safe }
// when all the signs say that it opens nothing, { why } when a person has to
// look, or null. Both hold the reason; no sign proves it. inTest: the file is a test or a fixture.
export function doubtOfUrl(text, inTest, inExample = false) {
  const u = databaseUrl(text.replace(/^[a-z+]+:\/\//i, (s) => s.toLowerCase()));
  if (!u) return inTest ? { safe: IN_A_TEST } : null;
  if (saysFake(u.password) || saysFake(u.user) && readable(u.password)) return { safe: MADE_UP };
  const words = readable(u.password);
  if (inTest) {
    if (u.password.length <= 3 || !/^[a-z0-9.\[\]:-]+$/.test(u.host) || PRIVATE.test(u.host)) return { safe: IN_A_TEST };
    return words ? { why: 'the password is made of words and stands in a test, and whether that database is there was not tried' } : null;
  }
  if (words && u.password === u.user && (inExample || PRIVATE.test(u.host) || !/^[a-z0-9.\[\]:-]+$/.test(u.host))) return { why: 'the password is only the name of the user, on a host that is private or filled in when it runs, which is how a local default is written' };
  return null;
}

// Files that only a test runner loads.
const IN_TESTS = /(?:^|\/)(?:(?:[\w-]*[-_]|unit|integration|functional|acceptance|smoke|load|api)?tests?|__tests__|specs?|fixtures?|[\w-]*e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$/i;
export const inTests = (file) => IN_TESTS.test(served(file));

// The same as doubtOfUrl, for any key lib/keys.js recognised.
export function doubtOfKey(key, value, file) {
  if (madeUpKey(key, value)) return { safe: MADE_UP };
  const testing = inTests(file);
  if (key.kind === 'connection string with a password') return doubtOfUrl(value, testing, /\.(?:example|sample|template|dist|defaults?)$/i.test(file));
  if (testing && key.issuer === 'private-key') return { why: 'it stands in a test, which signs with a key of its own, and whether anything outside the tests trusts it was not seen' };
  if (testing && key.kind === 'webhook signing secret') return { why: 'it stands in a test, which signs its own requests with one, and whether a real endpoint has the same was not seen' };
  return null;
}
