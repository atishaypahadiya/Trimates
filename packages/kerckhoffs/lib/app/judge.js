// What a followed route says about the questions the route checks ask: is
// the caller known here, what does this call write, is it limited. Every
// answer is yes, no, or that it could not be told and why; a check reports
// the last by route (notJudged), and never as safe.

import { keep, restsOn } from './quiet.js';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { projectOf } from '../refs.js';
import { finding, fingerprint } from '../../core/finding.js';
import { checked } from '../extension.js';
import { describe } from '../isolate.js';
import { apps, tooLarge } from './index.js';
import { walked, cut, alts, union, chain, fact, idOf, within, shape, isStr, settled, x, keepEither, holdsAny, first, seeks, gathered, once, about, reaches, waited, untimely, ignored } from './values.js';
import { carries, idsMade, isTeam, ofSql, rights, surely } from './authority.js';
import { ofEnv, opposite, setUp } from './switched.js';
import { PAYMENTS, specOf, verifies, HARMLESS } from './known.js';

// What a caller can only know or have been given. Any other header, field or
// parameter (a user id, a tenant, a client version) is what they say of
// themselves, and finding a row by it proves nothing.
const SECRETISH = /token|secret|signature|\bsig\b|hmac|\botp\b|passw|passcode|passphrase|passkey|api_?-?key|access_?-?key|\bkey\b|auth|session|jwt|bearer|cookie|\bcode\b|\bpin\b|nonce|ticket|invite|magic|challenge|credential|assertion/i;
const NOT_SECRET = /idempot|captcha|turnstile|csrf|xsrf|\bauthor(?!i[sz])|publishable|public|page|cursor|content|^sec-|promo|coupon|country|language|zip|post_?code|error|status/i;
const secretish = (name) => SECRETISH.test(name) && !NOT_SECRET.test(name);

const PLAIN_COOKIE = /^(?:user|account|username|email)$|^(?:\w+[-_.])?(?:user|account|workspace|org(?:ani[sz]ation)?|tenant|team|member|customer|profile)[-_]?id$|^(?:uid|visitor\w*|workspace|tenant|theme|locale|lang(?:uage)?|currency|consent|cart(?:[-_]?id)?|store|shop|region|country|timezone|tz|variant|view|layout|ref(?:errer)?|(?:\w+[-_])?bookmark|(?:selected|current|active|preferred|last|recent)[-_](?!session|token|auth)\w+|utm_\w+|sidebar\w*)$/i;
// The id of a key, of a token, of an author: public, unlike what it names.
const NAMES_ONE = /(?:[a-z0-9]I[dD]|[-_]id|[-_]?prefix|[-_]hint)$/;
const isInput = (v) => v.k === 'x' && !!v.src && !v.verified;
// Something the caller proves who they are with.
export function credential(v) {
  if (v.cred || v.k === 'ctx' || v.k === 'hreq' || v.session) return true;
  if (!isInput(v)) return false;
  const { in: where, path } = v.src;
  // An id kept in a cookie nobody signed is what the visitor says they are.
  if (where === 'cookie') return !PLAIN_COOKIE.test(path[0] ?? '');
  if (where === 'header') return !path.length || secretish(path[0]) && (!NAMES_ONE.test(path[0]) || /session[-_]?id$/i.test(path[0]));
  const name = path.at(-1) ?? '';
  if (NAMES_ONE.test(name)) return false;
  // /sessions/:sessionId names a row, as any id in a path does.
  return secretish(name) && !(where === 'param' && (/^key$/i.test(name) || /(?:session|ticket|challenge|auth\w*)_?id$/i.test(name)));
}
export const opens = (v) => v.k === 'ctx' || v.k === 'hreq' || !!v.cred;
// The claims of a token read without checking its signature: anyone can
// write them, so what is looked up by them proves nothing.
const UNCHECKED = /^decodeProtectedHeader$|^createDecoder$|(?:decode|parse|peek|read|inspect).{0,8}(?:jwt|token|claims|payload)|(?:jwt|token).{0,6}(?:decode|parse)|^decode$|^unsafe./i;
const claimsPart = reaches((w) => w.k === 'x' && w.name === 'split' && isStr(w.args?.[0]) && w.args[0].v === '.');
const unchecked = (w) => w.k === 'x' && !!w.call && !w.verified && (specOf(w) === 'better-auth/cookies' && w.name === 'getSessionCookie' || UNCHECKED.test(w.name ?? '') || /^(?:atob|from|decode\w*|base64\w*)$/i.test(w.name ?? '') && (w.args ?? []).some(claimsPart));
// JSON.parse(atob(cookie)).userId: who the visitor says they are, unpacked.
const OPENED = /^(?:parse|atob|from|toString|decode\w*|decodeURIComponent)$/;
const fromCookie = reaches((w) => w.src?.in === 'cookie' && !w.verified && !w.signed, (w) => !!w.call && !w.pure && !OPENED.test(w.name ?? ''));
const SAID = /^(?:id|uid|sub|user_?id|user_?name|email|role|is_?admin)$/i;
const saidId = (w) => w.k === 'x' && !w.call && SAID.test(w.name ?? '') && !!w.recv && w.recv.k === 'x' && fromCookie(w.recv) && !w.verified;
// The same of a token in a header: letter.userId === JSON.parse(claims).sub
// is a name compared with a name, and no secret.
const parsedClaims = reaches((w) => w.k === 'x' && /(?:^|\.)parse$/.test(w.name ?? '') && !w.verified && [...w.args ?? [], ...w.deps ?? []].some((a) => showsCredential(a)), (w) => !!w.call && !w.pure && !OPENED.test(w.name ?? ''));
const namesWho = (w) => w.k === 'x' && !w.call && !w.verified && !!w.recv && parsedClaims(w.recv);
const hasCredential = reaches(credential, (w) => unchecked(w) || saidId(w));
const showsCredential = reaches(credential, (v) => outside(v));
// Bytes compared one by one are a signature or a key, however they were
// unpacked. Elsewhere atob() may be the claims of a token nobody checked.
const showsBytes = reaches(credential, (v) => outside(v) && !/^(?:atob|slice|split|trim|substring|replace|replaceAll|at|map)$/.test(v.name ?? ''));
const showsInput = reaches(isInput, (v) => outside(v));
export const hasInput = reaches(isInput);
// Of the request's other parts than its body and its path.
const ownCredential = reaches((v) => credential(v) && v.src?.in !== 'body' && v.src?.in !== 'param');
const askedWith = reaches((v) => credential(v) && v.src?.in !== 'body');
const among = walked(opens);
export const find = (v, f, stop = null) => (stop ? first(v, f, (q) => opens(q) || !!stop(q)) : among(v, f));
// A digest or an encoding of a value still says which value it was.
export const CARRIES = /^(?:digest|update|createHash|createHmac|encode|encodeInto|from|getRandomValues|alloc|concat|copy|Uint8Array|Uint16Array|Uint32Array|DataView|Buffer|TextEncoder|Sha256|sha256|sha512|sha1|md5|hash|toHex|encodeHex|bytesToHex|hex)$/;
const outside = (v) => v.k === 'x' && v.call && !v.pure && !CARRIES.test(v.name ?? '');

// Whether a value could only come back good from a check of what the caller
// sent: 'yes', 'decoded' (read, not checked), or null.
// What API Gateway's own authorizer found out, before the function was run.
const isGiven = (w) => !!w.verified || w.name === 'authorizer' && w.recv?.name === 'requestContext';
const isVerified = reaches(isGiven);
// What a visitor nobody knows has in a session as well.
const keptAside = (v) => v.k === 'x' && /csrf|xsrf|captcha|flash|^cart|theme|locale|^lang/i.test((v.call ? v.name === 'get' && isStr(v.args?.[0]) && v.args[0].v : v.name) || '') && !!v.recv && chain(v.recv).some((l) => l.v.session);
// Every part of a value that proves nothing proves nothing either.
const barren = (v) => about(v).barren;
export function proof(v) {
  const a = about(v);
  return a.proof === undefined ? (a.proof = prove(v)) : a.proof;
}
const ASKS_WHO = /user|auth|session|account|admin|log_?in|sign|member|token|jwt|claim|caller|identity|principal|viewer|(?:^|_)me$|Me$|actor|staff|owner|credential|key|passport|permi|role|protect|guard|clerk|allow|access|secur|valid|verif|check|current/i;
// session?.user.id ?? c.req.header('x-user-id'): whoever leaves the session out
// chooses the rest, so one side that is proved proves nothing of the two.
let choosing = 0;
function eitherSent(v) {
  if (v.k !== 'any') return null;
  const a = about(v);
  if (a.either !== undefined) return a.either;
  // A loop's value may be made of itself.
  a.either = null;
  choosing++;
  try {
    // One inside another by the hundred would fill the stack: the innermost are asked first.
    if (choosing % 50 === 0) for (const w of [...within(v)].reverse()) if (w !== v) eitherSent(w);
    // and(id ? eq(rows.owner, id) : undefined, ...): sent without one, it asks for less.
    const dropped = v.alts.find((q) => q.v.k === 'c' && q.v.v === undefined);
    if (dropped && v.alts.some((q) => q !== dropped && /^(?:eq|and|or|inArray)$/.test(q.v.name ?? '') && holdsAny(q.v))) return a.either = dropped.v;
    return a.either = !v.alts.some((q) => hasInput(q.v)) || !v.alts.some((q) => proof(q.v) === 'yes') ? null : v.alts.find((q) => proof(q.v) !== 'yes' && hasInput(q.v))?.v ?? null;
  } finally { choosing--; }
}
// A credential that is there whatever else the caller chose to send.
const mayProve = reaches((w) => !!w.session || credential(w));
const sentBare = reaches(credential, (z) => opens(z) || !!eitherSent(z));
function prove(v) {
  if (keptAside(v)) return null;
  const sent = eitherSent(v);
  if (sent) return proof(sent);
  if (isVerified(v)) for (const w of within(v, (q) => !!eitherSent(q))) if (isGiven(w)) return 'yes';
  if (!mayProve(v)) return null;
  let decoded = false;
  let unsaid = false;
  const seen = [];
  for (const w of within(v, (q) => opens(q) || barren(q) || !!eitherSent(q))) {
    if (barren(w) || eitherSent(w)) continue;
    seen.push(w);
    if (w.session || w !== v && !opens(w) && about(w).proof === 'yes') return 'yes';
    if (IN_TEXT.test(w.name ?? '') && inText(w.recv)) continue;
    if (unchecked(w)) { if ([...(w.args ?? []), w.recv].some((a) => a && showsCredential(a))) decoded = true; continue; }
    // eq(keys.prefix, prefix) asks nothing yet.
    if (!outside(w) || /^(?:eq|and|or|inArray|like|ilike)$/.test(w.name ?? '') && builds(w) && !dataOp(w)) continue;
    const given = [...(w.args ?? []), ...(w.recv && !w.recv.ext ? [w.recv] : [])];
    if (!given.some(hasCredential)) continue;
    if (!given.some(sentBare)) { decoded = true; continue; }
    // timingSafeEqual(header, query): both are the sender's own, and equal as they like.
    if (w.args?.length > 1 && /equal|compare/i.test(w.name ?? '') && w.args.every((q) => fromRequest(q) && !isEnv(q) && !find(q, (z) => !!z.call && !!dataOp(z)))) continue;
    // stripe.charges.create({ source: token }): whoever pays may be anyone.
    if (!!w.call && PAYMENTS.test(specOf(w) ?? '') && /^(?:create|confirm|capture|charge|attach|pay|save|sale)$/i.test(w.name ?? '')) continue;
    if (byName(w)) { decoded = true; continue; }
    if (w.url || HARMLESS.test(specOf(w) ?? '') || ofText(w) || SHAPE.test(w.name ?? '')) decoded = true;
    // resolveTenant(c): given the whole request, it may look at the host alone.
    else if (!ASKS_WHO.test(w.name ?? '') && !ASKS_WHO.test(specOf(w) ?? '') && !dataOp(w) && given.every((q) => !hasCredential(q) || q.k === 'ctx' || q.k === 'hreq')) unsaid = true;
    else if (!asides(w)) return 'yes';
  }
  if (!decoded && !unsaid) for (const w of seen) about(w).barren = true;
  return decoded ? 'decoded' : unsaid ? 'unsaid' : null;
}
// A product by its code, a setting by its key: the word is a secret only
// where what it finds is one.
const PLAIN_WORD = /^(?:code|key|pin)$/i;
const plainWord = reaches((v) => isInput(v) && ['body', 'query', 'param'].includes(v.src.in) && PLAIN_WORD.test(v.src.path.at(-1) ?? ''));
const properly = reaches((v) => credential(v) && !(isInput(v) && ['body', 'query', 'param'].includes(v.src.in) && PLAIN_WORD.test(v.src.path.at(-1) ?? '')), (v) => outside(v));
// The row of an email or of a key's public half: anyone knows those, and what
// proves the caller is the rest, wherever it is compared.
const PUBLIC_HALF = /^(?:e_?mail|user_?name|login|handle|phone|\w*prefix|(?:\w*_)?(?:key|client|access)_?id)$/i;
// Whose a row is: an id that others see, never a secret, in whatever table.
const WHOSE_ID = /^(?:\w*_)?(?:user|owner|author|creator|account|member|customer|admin|employee|staff|profile|person|player|client|org|organi[sz]ation|tenant|team|workspace|company)_?id$/i;
export const PEOPLE = /^(?:users?|accounts?|profiles?|members?|customers?|admins?|employees?|staff)$/i;
// { key: { startsWith: key } }, key LIKE $1: one letter of it finds a row.
const LOOSELY = /^(?:startsWith|endsWith|contains|search|not|notIn|[gl]te?|n?i?like|ne|neq|textSearch|\$(?:regex|ne|nin|[gl]te?))$/;
// What another lookup gave is proved by that lookup, and not by being looked up again.
const sentAsIs = (v) => !!find(v, credential, (w) => !!dataOp(w));
// The columns that a filter holds against a credential.
const heldAgainst = gathered((w, out) => {
  if (w.k === 'x' && w.call && LOOSELY.test(w.name ?? '') && w.args?.length > 1 && w.args.slice(1).some(sentAsIs)) out.push('$ne');
  else if (w.k === 'x' && w.call && /^(?:eq|where)$/.test(w.name ?? '') && w.args?.length > 1 && w.args.slice(1).some(sentAsIs)) out.push(isStr(w.args[0]) ? w.args[0].v : w.args[0].name ?? '');
  if (w.k === 'obj') for (const [k, q] of w.props) if (k !== 'where' && k !== 'AND' && (!/^\$/.test(k) || LOOSELY.test(k)) && settled(q).k !== 'obj' && sentAsIs(q)) out.push(k);
});
function byHalf(op) {
  const on = [];
  if (op.sql) for (const m of op.sql.slice(Math.max(0, op.sql.search(/\bwhere\b/i))).matchAll(/([A-Za-z_]\w*)["`]?\s*=\s*(?:\?|[$:@]\w+|\$?\{\})/g)) on.push(m[1]);
  if (op.sql && /\b(?:I?LIKE|GLOB|REGEXP|SIMILAR\s+TO)\s*(?:\?|[$:@]\w+|\$?\{\}|concat|')/i.test(op.sql)) on.push('$ne');
  for (const v of filters(op)) if (hasCredential(v)) on.push(...heldAgainst(v));
  for (const l of op.links) if (/^find(?:ById|ByPk)$/.test(l.name ?? '') && l.args?.some(hasCredential)) on.push('id');
  for (const l of op.links) if (l.args?.length > 1 && /^(?:eq|where)$/.test(l.name ?? '') && isStr(l.args[0]) && l.args.slice(1).some(hasCredential)) on.push(l.args[0].v);
  if (!on.length && !op.sql && filters(op).some(hasCredential) && !filters(op).some(sentAsIs)) return true;
  return on.length > 0 && on.every((c) => PUBLIC_HALF.test(c) || LOOSELY.test(c) || WHOSE_ID.test(c) || PEOPLE.test(op.table ?? '') && /^_?id$/i.test(c));
}
// DELETE ... WHERE token = ?, with a secret of the caller's: whoever cannot
// send it changes nothing.
export function holdsOwnSecret(op) {
  if (op.sql && (!/\bwhere\b/i.test(op.sql) || /\bor\b/i.test(op.sql) || !placed(op)) || byHalf(op)) return false;
  const byId = (v) => !!find(v, (w) => !!w.call && /^(?:eq|where)$/.test(w.name ?? '') && w.args?.length > 1 && /^_?id$/i.test(isStr(w.args[0]) ? w.args[0].v : w.args[0].name ?? '') && w.args.slice(1).some((a) => find(a, (q) => q.src?.in === 'param')));
  const own = (w) => credential(w) && !(isInput(w) && ['body', 'query', 'param'].includes(w.src.in) && PLAIN_WORD.test(w.src.path.at(-1) ?? ''));
  return filters(op).some((v) => !byId(v) && !!find(v, own, (w) => isInput(w) || outside(w) && !builds(w)) && !find(v, (w) => w.k === 'x' && !!w.call && /^(?:or|not|ne|neq)$/.test(w.name ?? '')));
}
const KEEPS_SECRETS = /user|account|member|invit|verif|reset|confirm|device|client|grant|licen|access|share/i;
const byName = once(namesOnly);
function namesOnly(w) {
  const op = dataOp(w);
  if (op && !op.write && byHalf(op)) return true;
  if (!op?.table || secretish(op.table) || KEEPS_SECRETS.test(op.table)) return false;
  return op.given.some(plainWord) && !op.given.some(properly);
}
// What a request asks to be sent back, where it came from, which route it is
// on: none of it is a proof of who sent it.
const SHAPE = /^(?:accepts|geolocation|ipAddress|matchedRoutes|routePath|baseRoutePath|userAgent\w*|isbot|getColo\w*|split|atob|parse|safeParse|validate|isValid\w*|is[A-Z]\w*)$/;
// A call that is given the credential for something else: to count it, to
// write it down, to tell a person from a robot.
const ASIDE = /captcha|turnstile|siteverify|limit|throttl/i;
const NOTES = /^(?:log|info|warn|error|debug|track|audit|record|emit|publish|send\w*|notify|enqueue|capture\w*|set|setex|put|insert\w*|add|push|incr\w*|expire|increment)$/i;
const urlOf = reaches((v) => isStr(v) && ASIDE.test(v.v), (v) => !!v.src);
// findOneAndUpdate({ token }, ..., { upsert: true }): there whoever asks.
const making = (w) => /^find\w*Update$/.test(w.name ?? '') && (w.args ?? []).some((a) => settled(a).k === 'obj' && settled(a).props.get('upsert')?.v === true);
function asides(w) {
  if (chain(w).some((l) => ASIDE.test(l.name ?? '')) || NOTES.test(w.name ?? '')) return true;
  if (w.name === 'fetch' && (w.args ?? []).slice(0, 1).some(urlOf)) return true;
  const op = dataOp(w);
  return !!op?.write && /^(?:insert|create|upsert|save|put|set|add)/i.test(op.verb) || making(w);
}

// Results that are there whatever was found: a list, a response, a wrapper
// around null, a promise nobody waited for. Testing one proves nothing.
const names = (v) => chain(v).map((l) => l.name ?? '');
const LISTS = /^(?:findBy|findAndCount\w*|findOrCreate|raw|select\w*|from|where|and|limit|offset|orderBy|\w*[jJ]oin|groupBy|having|returning|values|findMany|findAll|find|all|many|manyOrNone|query|queryObject|queryArray|execute|run|exec|\$queryRaw\w*|\$executeRaw\w*|sql|toArray|scan|updateMany|deleteMany)$/;
const SYNC = /^(?:better-sqlite3|node:sqlite|bun:sqlite|bun)$/;
const WRAPPED = [
  { spec: /^(?:lucia|@lucia-auth\/.*)$/, name: /^validate/ }, { spec: /clerk/, name: /^(?:getAuth|auth|authenticateRequest)$/ },
  { spec: /^@hono\/(?:clerk-auth|session)$/, name: /./ }, { spec: /clerk/, name: /^toAuth$/ }, { spec: /^iron-session/, name: /^getIronSession$/ },
  { spec: /^@workos-inc\//, name: /^(?:authenticate|loadSealedSession|refresh)$/ }, { spec: /better-auth/, name: /^(?:verifyApiKey|hasPermission)$/ }, { spec: /unkey/, name: /./ },
  { spec: /^better-auth\/(?:client|react|vue|svelte|solid)/, name: /./ },
];
// Nobody waited for it: a promise, whatever it says.
const promised = (v) => /^@octokit\/webhooks/.test(specOf(v) ?? '') && v.name === 'verify' && !waited.has(v) || /^(?:bcrypt|bcryptjs|argon2|jose|@node-rs\/(?:argon2|bcrypt)|hono\/utils\/buffer)$/.test(specOf(v) ?? '') && /^(?:compare|verify|jwtVerify|timingSafeEqual)$/.test(v.name ?? '') && !(v.args ?? []).some((a) => a.k === 'fn') && !waited.has(v)
  || v.name === 'verify' && chain(v)[0].v.glob && chain(v)[0].v.name === 'Bun' && !waited.has(v)
  // better-auth's auth.api.getSession(), @hono/auth-js's getAuthUser(), env.SESSIONS.get()
  || (/^better-auth/.test(specOf(v) ?? '') && chain(v).some((l) => l.name === 'api') || specOf(v) === '@hono/auth-js' && v.name === 'getAuthUser' || /^get(?:WithMetadata)?$/.test(v.name ?? '') && !!v.recv?.recv?.env) && (!waited.has(v) || untimely.has(v));
const inWhole = (v) => (v.args ?? []).some((a) => a.k === 'obj' && ['returnHeaders', 'asResponse', 'returnStatus'].some((k) => a.props.get(k)?.v === true));
const wraps = (v) => !!v.call && inWhole(v) || chain(v).at(-2)?.name === 'auth' && /^get(?:User|Session|Claims)$/.test(v.name ?? '') || WRAPPED.some((r) => r.spec.test(specOf(v) ?? '') && r.name.test(v.name ?? ''));
export function always(v) {
  if (v.k !== 'x' || v.when) return v.k !== 'any' && v.k !== 'c' && v.k !== 'tpl' && v.k !== 'x';
  if (v.call) {
    if (v.name === 'fetch' && (!v.recv || v.recv.recv?.env || v.recv.env)) return true;
    if (wraps(v) || promised(v) || making(v)) return true;
    const op = dataOp(v);
    if (!op) return LIMIT_WORD.test(chain(v).slice(0, -1).map((l) => l.name ?? '').join(' ')) && v.name === 'limit';
    if (op.spec && DB.test(op.spec) && !SYNC.test(op.spec) && (!waited.has(v) || untimely.has(v))) return true;
    if (v.name === 'get' && names(v).some((n) => /^(?:collection|collectionGroup|doc)$/.test(n))) return true;
    if (op.write && /^(?:updateOne|updateMany|deleteOne|deleteMany|replaceOne|findOrCreate|executeTakeFirst|upsert)$/.test(v.name ?? '')) return true;
    if (/^(?:ttl|pttl)$/.test(v.name ?? '')) return true;
    if (v.name === 'hgetall' && !/upstash/.test(op.spec ?? '')) return true;
    return !!v.tagged || LISTS.test(v.name ?? '') && (!!op.spec || v.name !== 'find');
  }
  const { recv } = v;
  if (!recv?.call) return false;
  if (v.name === '0' && recv.name === 'findOrCreate') return true;
  if (v.name === 'data') return wraps(recv) && !/better-auth/.test(specOf(recv) ?? '') || !!dataOp(recv) && /supabase/.test(specOf(recv) ?? '') && !/^(?:single|maybeSingle)$/i.test(recv.name ?? '');
  if (/^(?:rows|results|meta|headers|status)$/.test(v.name ?? '')) return !!dataOp(recv) || recv.name === 'fetch';
  return false;
}
// part.slice(part.indexOf('=') + 1): where it is cut is read from the same text.
const ownText = (a, depth = 0) => a.k === 'c' || a.k === 're' || a.k === 'fn' || fromRequest(a) || a.k === 'x' && depth < 6 && (a.op ? (a.deps ?? []).length > 0 && a.deps.every((q) => ownText(settled(q), depth + 1)) : !!a.call && ofText(a));
// A method of the text the request sent (startsWith, slice, match) checks its
// shape, unless it is held against something the request did not send.
function ofText(w) {
  let v = w.recv;
  // What a library's callback gives back can be made of the library's object.
  const been = new Set();
  while (v && !v.src && !been.has(v)) { been.add(v); v = v.recv ?? (v.deps?.length === 1 ? v.deps[0] : null); }
  return !!v?.src && (w.args ?? []).every((a) => ownText(a));
}
const ofCaller = seeks((w) => isGiven(w) || w.session || outside(w) && [...(w.args ?? []), w.recv].some(ownCredential), opens, true);
export const isCaller = once((v) => proof(v) === 'yes' && !!ofCaller(v));

export const namesCaller = reaches(isCaller);
// A look-up of the caller with something else (their place in a team, a share
// they were given), made one way or another.
export const isOpen = (f) => !!f.t && (f.eq ? f.eq.some((v) => isStr(v) && /^(?:public|published|shared|unlisted|everyone)$/i.test(v.v)) && f.eq.some((v) => v.k === 'x') : /^(?:is_?)?(?:public|published|shared)$/i.test(f.v?.name ?? ''));
// if (note && note.userId !== me) return 403: theirs, or no such row at all.
const isGone = (f) => !f.t && f.v?.k === 'x' && !/^(?:equals|isEqual|includes|has|is|some|every)$/.test(f.v.name ?? '') && (!!f.v.call && !!dataOp(f.v) || /^(?:0|rows)$/.test(f.v.name ?? '') && !!f.v.recv && !!dataOp(f.v.recv)) && !dataOp(f.v.call ? f.v : f.v.recv).write;
keepEither('caller', (f) => (f.is === 'caller' || f.t && (f.eq ?? [f.v]).some((v) => v && namesCaller(v)) ? f : isGone(f) ? { key: f.key, fact: f, open: true, gone: true, empty: true } : isOpen(f) ? { key: f.key, fact: f, open: true, empty: true } : null));

const FAILS = /^(?:err|error|errors|issues|expired|invalid|revoked|banned|empty)$/i;
// That a caller is not banned is true of nobody at all; and a question that
// found no row is no error.
const REFUSED = /^(?:err|error|errors|issues|invalid|empty)$/i;
// axios.get(url, { headers: { authorization } }) throws on a 401; whether the
// address asked says who the caller is, only its name tells.
const IDENTITY = /(?:^|[/_.-])(?:me|session|user(?:info)?|auth\w*|verify|introspect|token|whoami|account|profile|identity|validate)(?:$|[/?_.-])/i;
const unclear = (v) => /^(?:axios|ky|got|ofetch)$/.test(specOf(v) ?? '') && !IDENTITY.test(`${chain(v).map((l) => l.name ?? '').join('/')}/${chain(v).flatMap((l) => l.args ?? []).map((a) => shape(a) ?? '').join('/')}`);
const quietly = (v) => /unkey/.test(specOf(v) ?? '') || !!dataOp(v) && !/^(?:single|get)$/.test(v.name ?? '');
// What a service answered, whatever its status was: an error has a body too.
const bodyOf = (v) => v?.k === 'x' && !!v.call && v.name === 'json' && v.recv?.k === 'x' && v.recv.name === 'fetch';
const fromRequest = showsInput;
const constant = (v) => v.k === 'c';

const COMPARES = { '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b };
const COUNTS = /^(?:length|size|rowCount|count|changes|affectedRows|affected|rowsAffected|matchedCount|modifiedCount|deletedCount|numDeletedRows|numUpdatedRows|_count|\$count)$/;
const PLACES = /^(?:indexOf|lastIndexOf|findIndex|findLastIndex)$/;
// What a fact says was found, when it says that a count is not nought or a
// place in a list is not -1: the value counted or looked for, or null.
export function found(f) {
  // Number(result.numUpdatedRows)
  const plain = (v) => (/^(?:Number|BigInt|String|parseInt)$/.test(v.name ?? '') && (v.args ?? v.deps)?.length === 1 ? settled((v.args ?? v.deps)[0]) : v);
  const sides = (f.eq ?? (COMPARES[f.v?.op] ? f.v.deps : null))?.map(plain);
  const none = (v) => (COUNTS.test(v.name ?? '') ? 0 : PLACES.test(v.name ?? '') ? -1 : null);
  if (!sides) return f.v && f.t && COUNTS.test(f.v.name ?? '') ? f.v : null;
  const at = sides.findIndex((v) => v.k === 'x' && none(v) !== null);
  const other = sides[1 - at];
  if (at < 0 || other?.k !== 'c') return null;
  const empty = none(sides[at]);
  const holds = f.eq ? empty === other.v : COMPARES[f.v.op](at ? other.v : empty, at ? empty : other.v);
  return holds !== f.t ? sides[at] : null;
}
// env.API_KEYS.includes(key), a text: any part of a key is in it, and so is
// nothing at all.
const IN_TEXT = /^(?:includes|startsWith|endsWith|indexOf)$/;
const inText = (v) => v?.k === 'x' && !v.call && !!v.recv?.env;
// A list the request had no part in, holding what it sent.
const listed = (v) => v.k === 'x' && v.recv && !fromRequest(v.recv) && (v.args ?? []).some(showsCredential) && ['includes', 'has', 'some', 'indexOf', 'lastIndexOf'].includes(v.name) && !(IN_TEXT.test(v.name) && inText(v.recv)) && !(v.among && v.recv.k === 'arr' && v.recv.items.every((i) => constant(i) && !looksSecret(i.v)));
const looksSecret = (t) => typeof t === 'string' && t.length >= 8 && /\d/.test(t) && !/^(?:https?:|application\/|\d+(?:\.\d+)*$)/.test(t);
// Whether knowing q, or sending it as p, is knowing a secret.
const isEnv = reaches((v) => !!v.env);
// Built into the page that every visitor is sent.
const OPEN_ENV = /^(?:VITE_|NEXT_PUBLIC_|REACT_APP_|EXPO_PUBLIC_|VUE_APP_|NUXT_PUBLIC_|GATSBY_)/;
const envSecret = reaches((v) => !OPEN_ENV.test(v.name ?? '') && (!!v.env || !!v.recv?.env) && secretish(v.name ?? ''));
// createHmac('sha256', KEY).update(what was sent).digest(): made from the
// request, and still only by who has the key.
const madeWithKey = reaches((v) => v.k === 'x' && !!v.call && v.name === 'createHmac' && !!v.args?.[1] && !fromRequest(v.args[1]) && !(constant(v.args[1]) && !looksSecret(v.args[1].v)));
// A token says who its holder is. A signature over the message, which says only
// that its sender has the key, is signedBy()'s.
const signedToken = (p, q) => (madeWithKey(q) && showsBytes(p) && !madeWithKey(p) && [q, ...chain(q).flatMap((l) => l.args ?? [])].some((a) => partsOf(a).size) ? { how: 'a signature made again with the key', by: p, kind: 'user' } : null);
function secret(p, q) {
  if (constant(q)) return looksSecret(q.v) && showsCredential(p);
  if (fromRequest(q) || namesWho(p) && (SAID.test(p.name ?? '') || !secretish(p.name ?? '') && !secretish(q.name ?? '') && !q.call)) return false;
  return showsCredential(p) && !(isEnv(q) && (NOT_SECRET.test(q.name ?? '') || OPEN_ENV.test(q.name ?? '') || /user(?:_?name)?$|_?email$|_?login$/i.test(q.name ?? ''))) || showsInput(p) && envSecret(q);
}
const TYPEOF = reaches((v) => !!v.typeOf);
const PARTLY = /^(?:length|typeof|index|indexOf|search|split)$/;

// An introspection endpoint answers 200 for a token that is no good.
const introspected = (v) => v?.k === 'x' && /^(?:ok|status)$/.test(v.name ?? '') && v.recv?.name === 'fetch' && /introspect/i.test(shape(v.recv.args?.[0]) ?? '');
const holdsKey = (v) => !!v?.holding && [...v.holding].some((h) => authFrom(h));

// What one fact says of the caller: { how, by } or null.
function authFrom(f) {
  if ((f.eq ?? [f.v]).some(introspected)) return null;
  if (f.is === 'auth' && f.ways?.some((w) => w.empty)) return authFrom({ ...f, ways: f.ways.filter((w) => !w.empty) });
  if (f.is === 'auth' && f.ways) return { how: f.ways.map((w) => w.how).join(' or '), by: x({ name: 'either', deps: f.ways.map((w) => w.by).filter(Boolean) }), ways: f.ways, kind: f.ways.every((w) => w.kind === 'secret') ? 'secret' : f.ways.find((w) => w.kind !== 'secret').kind };
  if (f.is === 'auth') return f.against && constant(f.against) && !f.against.v ? null : { how: f.how, by: f.by ?? null, cookie: !!f.cookie, kind: f.against ? 'secret' : f.how === 'verified' ? 'token' : 'middleware' };
  if (f.is === 'came') return proof(f.by) === 'yes' && !unclear(f.by) ? { how: 'a check of the caller', by: f.by, kind: 'user' } : null;
  if (f.is === 'ip') { const h = f.from && find(f.from, (w) => w.src?.in === 'header'); return h && !(f.edge && /^cf-connecting-ip$/.test(h.src.path[0] ?? '')) ? null : { how: 'an address allow-list', kind: 'secret', place: true }; }
  if (!f.eq && !f.v) return null;
  // keys.every(...) over (keys ?? []): the empty list passes.
  if (f.v?.k === 'any' && f.v.alts.some((a) => a.v.k === 'c')) return null;
  const got = found(f);
  if (got) {
    if (PLACES.test(got.name) && !got.holding ? listed(got) : holdsKey(got.holding ? got : got.recv)) return { how: 'a list of keys', by: got, kind: 'secret' };
    return proof(got) === 'yes' && !f.typeOf ? { how: 'a check of the caller', by: got, kind: oneForAll(got) ? 'secret' : 'user' } : null;
  }
  if (f.eq) {
    if (!f.t || f.loose) return null;
    const [a, b] = f.eq;
    if (f.eq.some(TYPEOF)) return null;
    // The differences of two texts, added up: none.
    const sum = f.eq.find((v) => v.k === 'x' && v.op === '|');
    const pair = sum && find(sum, (w) => w.op === '^')?.deps;
    if (pair) return pair.some(showsBytes) && pair.some((v) => !fromRequest(v)) ? { how: 'a shared secret', by: sum, kind: 'secret' } : null;
    for (const [p, q] of [[a, b], [b, a]]) {
      if (p.k === 'any' || q.k === 'any') continue;
      if (constant(q) && (q.v === '' || q.v === null || q.v === undefined)) continue;
      if (COUNTS.test(p.name ?? '') || PLACES.test(p.name ?? '')) continue;
      if (p.name === 'certVerified' && isStr(q) && q.v === 'SUCCESS') return { how: 'a client certificate', by: p, kind: 'secret' };
      if (proof(p) === 'yes') return { how: 'a check of the caller', by: p, kind: oneForAll(p) ? 'secret' : 'user' };
      const again = signedToken(p, q);
      if (again) return again;
      if (!PARTLY.test(p.name ?? '') && secret(p, q)) return { how: 'a shared secret', by: p, kind: 'secret' };
    }
    return null;
  }
  const { v, t } = f;
  // What a check hands to the function it is given: an error, or the claims.
  if (v.k === 'x' && v.from && verifies(v.from) && v.param !== undefined) return (v.param === 0 ? !t : t) ? { how: 'verified', by: v, kind: 'token' } : null;
  if (!t) return REFUSED.test(v.name ?? '') && v.recv && !quietly(v.recv) && proof(v.recv) === 'yes' ? { how: 'a check of the caller', by: v.recv, kind: 'user' } : null;
  if (FAILS.test(v.name ?? '') || COMPARES[v.op] && v.deps.some((d) => COUNTS.test(d.name ?? ''))) return null;
  if (bodyOf(v)) return null;
  if (listed(v) || v.name === '0' && holdsKey(v.recv)) return { how: 'a list of keys', by: v, kind: 'secret' };
  const [one, two] = v.k === 'x' && v.call && /^(?:timingSafeEqual|safeEqual|constantTime\w*)$/i.test(v.name ?? '') ? v.args ?? [] : [];
  const again = one && two && (signedToken(one, two) ?? signedToken(two, one));
  if (again) return again;
  const shared = v.k === 'x' && /equal|compare/i.test(v.name ?? '') && [...v.args ?? [], ...v.deps ?? []].some((a) => envSecret(a) && !fromRequest(a));
  return proof(v) === 'yes' && !always(v) ? { how: 'a check of the caller', by: v, kind: shared || oneForAll(v) ? 'secret' : 'user' } : null;
}

// The app's one token, kept in a row of its settings: SELECT ... FROM stores
// WHERE key = 'ADMIN_TOKEN' AND value = ?. Whoever has it is nobody in
// particular.
const oneForAll = reaches((w) => { const op = w.call && dataOp(w); return !!op?.sql && /^(?:stores?|settings?|configs?|configuration|options?|kv|meta(?:data)?|secrets?)$/i.test(op.table ?? '') && /\bwhere\b[\s\S]*=\s*'[^']+'/i.test(op.sql); }, (v) => opens(v));
// (header ?? '') === env.KEY: with no header, only a secret left unset lets
// anyone by. Beside a real proof that is no way in; alone it proves nothing.
const unset = (f) => !!f.eq && f.t && f.eq.some((v) => v.k === 'c' && (v.v === '' || v.v === undefined || v.v === null)) && f.eq.some((v) => v.k !== 'c' && isEnv(v) && !hasInput(v));
// db.select().from(users): what the connection was opened with picks no row.
const picksSome = (op) => { const from = op.links.findIndex((l) => l.name === 'from' && l.args); return from < 0 ? filters(op).length > 0 : op.links.slice(from + 1).some((l) => l.args && !/^(?:select|limit|all|get|execute|orderBy)$/.test(l.name ?? '')); };
// if (await users.count() === 0) return: open until the first account is made,
// when there is nobody's data to change. "At most one" is open for longer.
const nobodyYet = (f, none = (op) => !picksSome(op) && !/\b(?:where|having|join|offset)\b/i.test(op.sql ?? '')) => {
  // Postgres counts in text: Number(count).
  const plain = (v) => (v?.k === 'x' && /^(?:Number|parseInt|BigInt)$/.test(v.name ?? '') && v.conv && v.deps?.length === 1 ? settled(v.deps[0]) : v);
  const all = (w) => { const v = plain(w); const op = v?.k === 'x' && readOf(v); return !!op && !op.write && (PEOPLE.test(op.table ?? '') || POWER.test(parted(op.table))) && none(op); };
  if (f.v && !COMPARES[f.v.op]) return !f.t && all(f.v) && !always(f.v);
  const sides = f.eq ?? f.v?.deps;
  const at = sides?.findIndex((v) => v?.k === 'c' && typeof v.v === 'number') ?? -1;
  if (at < 0 || !all(sides[1 - at])) return false;
  const holds = (n) => (f.eq ? n === sides[at].v : COMPARES[f.v.op](at ? n : sides[at].v, at ? sides[at].v : n)) === f.t;
  return holds(0) && !holds(1);
};
keepEither('auth', (f) => { const a = authFrom(f) ?? (nobodyYet(f) ? { how: 'no account yet', by: null, kind: 'user', empty: true } : unset(f) ? { how: 'a secret that is not set', by: null, kind: 'secret', empty: true } : null); return a && { key: f.key, fact: f, ...a }; });
// if (!AUTH_ENABLED) return, if (options.auth === null): how the app is set up,
// which no caller chooses. A key that is not set, where the check compares with
// that key, is a hole of its own: sameKey().
const sameKey = (set, shown) => (set.eq ?? [set.v]).some((v) => v?.k === 'x' && (shown.eq ?? [shown.v]).some((s) => s && !!find(s, (w) => w === v || !!w.name && w.name === v.name && (ofEnv(w) || w.recv === v.recv))));
keepEither('mode', (f) => {
  // Met a third way, it stays what it was, and so do the others it met.
  if (f.is === 'mode' && f.ways) { const [m] = f.ways.filter((w) => w.fact.mode); return m ? { key: f.key, fact: m.fact, weak: f.ways.every((w) => w.fact.mode && w.weak && !(w.others ?? []).length), others: f.ways.flatMap((w) => [...(w.fact.mode ? [] : [w.fact]), ...(w.others ?? [])]) } : null; }
  const by = f.mode ? null : setUp(f);
  if (by) return { key: f.key, weak: true, fact: { ...f, mode: true, setUp: true, why: `the check of who is calling is there only as ${by} says, which is set where it runs` }, empty: false };
  if (f.is === 'setup') return { key: f.key, fact: f, weak: true, empty: false };
  return f.mode || f.is === 'limit' && !f.some || authFrom(f) ? { key: f.key, fact: f, empty: !f.mode } : null;
});
keepEither('admin', (f) => { const a = f.is === 'admin' || adminAt([f]); return a || authFrom(f)?.kind === 'secret' ? { key: f.key, fact: f, empty: !a } : null; });
// can(user, 'posts:edit'), roles.includes(me.role), me.permissions & BAN: only
// some callers get by, and who they are is kept where this reader cannot see.
// A CASL ability is built by a builder that was told of the caller elsewhere.
const ASKS_LEAVE = /^(?:can(?:not)?|may|is_?(?:allowed|permitted|granted)|(?:has|check|verify|require|assert|ensure)_?(?:\w*(?:perm(?:ission)?|role|scope|privilege|capabilit)\w*|access))$/i;
const LEAVE = /perm(?:ission)?s?$|^(?:\w+_)?roles?$|Roles?$|privilege|capabilit/i;
const ORDINARY_ROLE = /^(?:users?|members?|customers?|viewers?|guests?|students?|clients?|basic|free|readers?|subscribers?|players?|patients?|buyers?|authenticated|anonymous|employees?|)$/i;
export const holdsCaller = seeks(isCaller, opens, true);
const whose = (v) => proof(v) === 'yes' || !!holdsCaller(v);
const keptLeave = seeks((w) => w.k === 'x' && !w.src && !w.call && LEAVE.test(w.name ?? '') && whose(w), (w) => opens(w) || !!w.call && !!dataOp(w));
function leave(f) {
  if (f.is) return null;
  const sides = f.eq ?? [f.v];
  if (!sides.every(Boolean)) return null;
  const texts = sides.concat(...sides.map((v) => [...(v.args ?? []), ...(v.recv?.k === 'arr' ? v.recv.items : [])])).map(settled).filter(isStr);
  // cannot('update', 'User'): the User there is what is changed, and no role.
  if (!sides.some((v) => v.call && /^(?:can(?:not)?|may)$/.test(v.name ?? '')) && texts.some((s) => ORDINARY_ROLE.test(s.v))) return null;
  const call = sides.find((v) => v.k === 'x' && v.call && ASKS_LEAVE.test(v.name ?? ''));
  if (call && (f.eq ? f.t : f.t !== /^cannot$/i.test(call.name)) && (/^@casl\//.test(specOf(call) ?? '') || [call.recv, ...(call.args ?? [])].some((a) => a && whose(a)))) return `${call.name}()`;
  if (f.eq) { const v = f.t && sides.some((q) => q.k === 'c' && q.v !== null && q.v !== undefined && q.v !== '' || q.op === '&') && sides.map(keptLeave).find(Boolean); return v ? v.name : null; }
  const v = f.t && (['includes', 'has', 'some'].includes(f.v.name) && !!f.v.call || ['&', 'in'].includes(f.v.op)) && [f.v.recv, ...(f.v.args ?? []), ...(f.v.deps ?? [])].filter(Boolean).map(keptLeave).find(Boolean);
  return v ? v.name : null;
}
keepEither('leave', (f) => { if (f.is === 'leave') return { key: f.key, fact: f, asks: f.ways.map((w) => w.asks).find(Boolean) }; const asks = leave(f); return asks ? { key: f.key, fact: f, asks } : adminAt([f]) ? { key: f.key, fact: f, empty: true } : null; });
// What a caller was asked to hold on the way here, or null.
// A role says what kind of account it is, and nothing of whose a record is.
const allLeaves = (f) => f.ways.flatMap((w) => (w.fact?.is === 'leave' ? allLeaves(w.fact) : [w.asks]));
export const leaveAt = (facts, roles = true) => { for (const f of facts) { const asks = (f.is === 'leave' ? allLeaves(f) : [leave(f)]).find((a) => a && (roles || !/roles?$/i.test(a))); if (asks) return `only a caller who passes ${asks} gets here, and who that is could not be told`; } return null; };
// if (!member || !(rank[member.role] >= rank[min])) return 403: where the ways past it
// met again, what it asked is lost, and only that somebody was turned away is
// known. One that asked about the request alone (its Origin) says nothing of
// who may do this.
const compared = (f) => !!f.eq && f.eq.every((v) => v && v.k !== 'c') && f.eq.some((v) => isCaller(v));
// caller.kind === 'service' || caller.user.role === 'admin': known to hold, and
// not which of the two.
const ofRank = seeks((w) => w.k === 'x' && (ADMINISH.test(w.name ?? '') || LEAVE.test(w.name ?? '')), (w) => opens(w) || !!w.op || !!w.call);
const eitherOf = (f) => f.v?.k === 'any' && f.v.alts.some((a) => !!ofRank(a.v) || [...a.facts].some((g) => (g.eq ?? [g.v]).some((v) => v && !!ofRank(v))));
// Past which anyone gets who asks for it: who.isRider || body.token.length > 3.
const onAsking = (f) => !f.t && f.v?.k === 'any' && f.v.alts.some((a) => a.v.k !== 'c' && showsInput(a.v));
// One proof of who is calling or another, and not what the row is like.
const ofWho = (f) => !f.t && f.v?.k === 'any' && f.v.alts.some((a) => !!find(a.v, isCaller) || !!ofRank(a.v) || proof(a.v) === 'yes' || !!find(a.v, (w) => !!w.call && /^timingSafeEqual$/.test(w.name ?? '')));
export function barredAt(trace, facts, before, either = false) {
  for (const r of refusals(trace)) {
    if (r.status !== 403 || r.i >= before) continue;
    const own = [...r.e.facts].filter((f) => !facts.has(f.key));
    if (own.some(onAsking) || either && !own.some(ofWho)) continue;
    if (own.some((f) => !f.is && facts.has(opposite(f.key)) && !eitherOf(f))) continue;
    if (own.length && own.every((f) => !f.is && (f.eq ?? [f.v]).every((v) => v && (v.k === 'c' || showsInput(v))))) continue;
    // What was compared with the caller is still known, on one side or the other.
    const known = [...facts].filter((f) => !r.e.facts.has(f.key));
    if (known.some((f) => f.is === 'each' || f.is === 'admin' || compared(f))) continue;
    if (own.some((f) => !f.t && f.eq?.some((v) => v && isCaller(v))) && !own.some((f) => (f.eq ?? [f.v]).some((v) => v?.k === 'any'))) continue;
    return `${r.e.file}:${r.e.line} turns some callers away first, and whom could not be told`;
  }
  return null;
}
// const denied = await requireAdmin(c), of a token that names nobody: whoever has
// one is what its name says. Where the caller is somebody, their role is a
// thing to ask, and a guard that does not is a hole.
const ASKS_FOR = /^(?:require|ensure|check|verify|assert|must(?:Be)?|guard|only|authenticate|authorize|auth)(?=[A-Z_])/;
export function namedForAdmin(trace, before) {
  if (accesses(trace).some(({ i, op }) => i < before && PEOPLE.test(op.table ?? ''))) return null;
  const r = refusals(trace).find((q) => q.i < before && [401, 403].includes(q.status) && ADMINISH.test((q.e.v.by ?? '').replace(ASKS_FOR, '')));
  return r ? `${r.e.v.by}() at ${r.e.file}:${r.e.line} turns callers away, and whether only an administrator gets past it could not be told` : null;
}
keepEither('refused', (f) => (f.is === 'refused' ? { key: f.key, fact: f } : null));
// One limiter or another, by the plan somebody is on: either way counted.
keepEither('limit', (f) => {
  if (f.is === 'limit') return f.some || f.fresh || f.skips ? null : f;
  const c = (f.v || f.eq) && !turnedDown(f) ? askedOf(f) : null;
  return c && !c.looks ? { key: f.key, by: c.key, name: c.name, asked: c.v } : null;
});
// Everything the facts say of the caller, the one that names them first: a
// key every client holds, or an address, does not say which user asks.
export const authsIn = (facts) => [...facts].map((f) => { const a = authFrom(f); return a && { ...a, from: f }; }).filter(Boolean).sort((a, b) => (a.kind === 'secret') - (b.kind === 'secret'));
export const authIn = (facts) => authsIn(facts)[0] ?? null;

// The parts of a token that a value is made of: 'header.authorization 1' is
// what stands after its first full stop, '... *' the whole of it, '... <' all
// but its last part, and '... ?' some of it, which could not be told.
const partsOf = once((v) => {
  const out = new Set();
  const seen = new Set();
  const from = (w) => { const q = find(w, (o) => ['header', 'cookie'].includes(o.src?.in) && credential(o)); return q ? `${q.src.in}.${q.src.path.join('.')}` : null; };
  const splits = (w) => alts(w).map((a) => a.v).find((q) => q.k === 'x' && q.name === 'split' && isStr(q.args?.[0]) && q.args[0].v === '.');
  const number = (w) => (w?.k === 'c' && typeof w.v === 'number' ? w.v : null);
  const go = (w) => {
    if (!w || typeof w !== 'object' || seen.has(w)) return;
    seen.add(w);
    if (['header', 'cookie'].includes(w.src?.in) && credential(w)) { out.add(`${from(w)} *`); return; }
    const list = w.k === 'x' && w.recv && splits(w.recv);
    const of = list && from(list);
    if (of) {
      const [a, b] = (w.args ?? []).map(number);
      if (!w.call && /^\d+$/.test(w.name ?? '')) { out.add(`${of} ${w.name}`); return; }
      if (w.name === 'at' && a >= 0 && a !== null) { out.add(`${of} ${a}`); return; }
      if (w.name === 'slice' && a >= 0 && b > a && a !== null) { for (let n = a; n < Math.min(b, 9); n++) out.add(`${of} ${n}`); return; }
      if (w.call && w.name !== 'join') { out.add(w.name === 'slice' && a === 0 && b === -1 ? `${of} <` : `${of} ?`); return; }
    }
    // token.slice(0, token.lastIndexOf('.'))
    if (w.k === 'x' && w.recv && /^(?:slice|substring|substr)$/.test(w.name ?? '') && w.args?.length > 1 && from(w.recv)) { out.add(`${from(w.recv)} ${number(w.args[0]) === 0 && w.args[1].name === 'lastIndexOf' && isStr(w.args[1].args?.[0]) && w.args[1].args[0].v === '.' ? '<' : '?'}`); return; }
    if (w.k === 'x' && w.call && /^(?:match|exec)$/.test(w.name ?? '') && from(w)) { out.add(`${from(w)} ?`); return; }
    if (w.k === 'x') { for (const q of [w.recv, ...w.args ?? [], ...w.deps ?? []]) go(q); return; }
    for (const q of w.k === 'any' ? w.alts.map((a) => a.v) : w.k === 'arr' ? w.items : w.k === 'tpl' ? w.parts : w.k === 'obj' ? [...w.props.values(), ...w.spread] : w.k === 'p' ? [w.v] : []) go(q);
  };
  go(v);
  return out;
});
// JSON.parse(token.split('.')[1]), where the signature over it was made again
// by hand and compared: what it claims is as good as a library's word, where
// it is the part that was signed.
const madeAgain = seeks((w) => !!w.call && /^(?:update|sign|verify)$/.test(w.name ?? ''), opens);
const sealed = once((f) => (!f.t || f.is || !authFrom(f) ? [] : (f.eq ?? [f.v]).flatMap((v) => { const by = madeAgain(v); return by ? chain(by).filter((l) => /^(?:update|sign|verify)$/.test(l.name ?? '')).flatMap((l) => (l.args ?? []).flatMap((a) => [...partsOf(a)])) : []; })));
export function callerOf(facts) {
  const over = new Set([...facts].flatMap(sealed));
  if (!over.size) return isCaller;
  const covered = (part) => { const at = part.lastIndexOf(' '); const [of, n] = [part.slice(0, at), part.slice(at + 1)]; return n !== '?' && (over.has(`${of} *`) || over.has(part) || over.has(`${of} <`) && /^\d+$/.test(n)); };
  return (w) => isCaller(w) || w.k === 'x' && !w.src && ((parts) => parts.size > 0 && [...parts].every(covered))(partsOf(w));
}
// A claim read from a part of the token that the signature is not over.
export const unsealedIn = (facts, v) => { const is = callerOf(facts); return is === isCaller ? null : find(v, (w) => w.k === 'x' && !w.call && !w.src && !!w.recv && parsedClaims(w.recv) && partsOf(w).size > 0 && !is(w)); };
// The row a value was read from.
export const readFrom = (w, record) => { for (let at = w; at; at = at.recv) if (at === record) return true; return false; };
export const rowOf = (w) => { if (w.k !== 'x' || w.call) return null; for (let at = w.recv; at; at = at.recv) { const op = at.call && dataOp(at); if (op) return op.write ? null : at; } return null; };
// The columns a query holds a value against: eq(notes.token, v), token = ?,
// { where: { token: v } }. '' is one that is not named.
export const heldOn = (op, is) => [...new Set(columnsHeld(op).filter(([, v]) => find(v, is)).map(([c]) => c))];
// The same with what is held against each: [column, value].
export function columnsHeld(op) {
  const out = [];
  if (op.sql) {
    const told = ofSql(op, placed(op));
    if (told) return told;
    for (const m of placed(op) ?? []) out.push([op.sql.slice(0, m.at).match(/([A-Za-z_]\w*)["`\]]?\s*(?:=|\blike|\bin\s*\()\s*(?:\w+\()?$/i)?.[1] ?? '', m.v]);
    return out;
  }
  const under = (v, name, depth = 0) => {
    if (depth > 10) return;
    const o = settled(v);
    if (o.k === 'obj') { for (const [k, w] of o.props) under(w, /^(?:where|and|or|not|equals|in|is|some|every|\$\w+)$/i.test(k) ? name : k, depth + 1); for (const w of o.spread) under(w, name, depth + 1); return; }
    if (o.k === 'arr') { for (const w of o.items) under(w, name, depth + 1); return; }
    if (o.k === 'any') { for (const a of o.alts) under(a.v, name, depth + 1); return; }
    if (o.k === 'x' && o.call && o.args?.length > 1 && /^(?:eq|where|andWhere|inArray|like|ilike|in)$/.test(o.name ?? '')) { const c = isStr(o.args[0]) ? o.args[0].v.split('.').at(-1) : o.args[0].name; for (const w of o.args.slice(1)) under(w, c ?? name, depth + 1); return; }
    if (o.k === 'x' && o.call && /^(?:and|or|not)$/.test(o.name ?? '')) { for (const w of o.args) under(w, name, depth + 1); return; }
    out.push([name, o]);
  };
  const paired = new Set();
  for (const l of op.links) {
    if (!l.args) continue;
    if (/^find(?:ById|ByPk)\w*$/.test(l.name ?? '')) { under(l.args[0], 'id'); paired.add(l.args[0]); }
    if (l.args.length > 1 && isStr(l.args[0]) && /^(?:eq|where|andWhere|in|like|ilike|match)$/.test(l.name ?? '')) for (const w of l.args.slice(1)) { under(w, l.args[0].v.split('.').at(-1)); paired.add(w); }
  }
  for (const v of filters(op)) if (!paired.has(v)) under(v, '');
  return out;
}
// Whether what a column keeps is a secret, to be sent back by whoever was given
// it. A code or a key may as well be a currency's or a product's: which it is,
// the column says, or the table where the column is called no more than that.
const HOLDS_SECRET = /(?:token|secret|otp|hash|digest|password|passcode|passphrase|passkey|signature|nonce|challenge|(?:^|_)pin|Pin|(?:verif\w*|reset|login|sign_?in|access|auth|invit\w*|share|magic|challenge|back_?up|spare|recover\w*|confirm\w*|one_?time|[2m]fa|security|guest|api|private)_?(?:code|key|pin|link))s?$/i;
const FOR_WHOM = /token|code|invit|verif|reset|share|ticket|otp|challenge|magic/i;
const FOR_ALL = /promo|coupon|discount|voucher|countr|currenc|language|zip|post_?code|product|area|error|status|dial/i;
export const keepsSecret = (table, column) => HOLDS_SECRET.test(column) || PLAIN_WORD.test(column) && (FOR_WHOM.test(table ?? '') && !FOR_ALL.test(table) || PEOPLE.test(table ?? ''));
// note.shareToken === query.token, compare(password, user.hash): a secret that
// was sent, held against the one kept in a row. isRow(call) says which row.
const HOLDS = /compare|verify|equal|match|^(?:findIndex|some|includes|has|find|indexOf)$/i;
// Who somebody is, held against the row's owner, says whose the row is and not
// that a secret of its own was shown; nor does what a token nobody checked says.
// booking.ticketType === body.ticketType: a word is a secret only where the
// column it is held against keeps one, whatever the word was called. keeps says
// so of a column: by its name, or by what is declared of it.
const DIGESTS = /^(?:digest|sha\d+|md5|hash\w*|createHash|createHmac)$/i;
const keptByName = (op, path) => keepsSecret(op?.table, path.at(-1) ?? '') || path.some((n) => HOLDS_SECRET.test(n));
const givesSecret = (v, on, keeps, hashed = false) => !isCaller(v) && !!find(v, (w) => !!w.src && !w.verified && credential(w), (w) => !w.src && (isCaller(w) || unchecked(w) || /^(?:JSON\.)?parse$/.test(w.name ?? ''))) && (hashed || !!find(v, (w) => !!w.call && DIGESTS.test(w.name ?? '')) || keeps(dataOp(rowOf(on)), columnPath(on)));
const columnPath = (on) => { const row = rowOf(on); const out = []; for (let at = on; at && at !== row; at = at.recv) if (!/^\d+$/.test(at.name ?? '')) out.unshift(at.name ?? ''); return out; };
export const provedFor = (facts, isRow, keeps = keptByName) => [...facts].some((f) => (f.is === 'auth' && f.ways ? f.ways.every((w) => w.fact && provedFor([w.fact], isRow, keeps)) : (f.t || !!found(f)) && !f.is && !!authFrom(f) && (found(f) ? [found(f)] : f.eq ?? [f.v]).some((v) => {
  const row = (q) => find(q, (w) => !w.call && !!w.recv && chain(w.recv).some((l) => l.v.call && !!dataOp(l.v) && !dataOp(l.v).write && isRow(l.v)));
  if (f.eq && !found(f)) { const on = row(v); return !!on && f.eq.some((q) => q !== v && givesSecret(q, on, keeps)); }
  const by = find(v, (w) => !!w.call && HOLDS.test(w.name ?? '') && !dataOp(w));
  // verifyAuthenticationResponse() answers { verified: false } as well.
  const on = by && row({ k: 'arr', items: [...by.args ?? [], ...(by.recv ? [by.recv] : [])] });
  return !!on && !(by === v && /^verify\w*Response$/.test(by.name)) && (authFrom(f).kind === 'secret' || (by.args ?? []).some((a) => givesSecret(a, on, keeps, !!specOf(by) && /^(?:verify|compare)/i.test(by.name))));
})));

const AUTHISH = /auth|session|user|login|signed|guard|protect|require|verify|token|jwt|permission|role|access|admin|identity|principal|credential/i;
const PLAIN = /^(?:logger|cors|compress|etag|cache|timing|serveStatic|poweredBy|requestId|metrics|i18n|locale|language|static|helmet|swagger|openapi|docs?|favicon|sentry|trace|tracing|observability|honeybadger|prometheus)/i;

// The calls of a trace that are given a credential and may decide on it.
function asks(trace) {
  trace.asks ??= trace.events.map((e, i) => ({ e, i })).filter(({ e }) => {
    if (e.type !== 'call') return false;
    // better-auth's own look at the session: it answers, and refuses nobody.
    if (/^(?:getSession|hasPermission)$/.test(e.v.name ?? '') && /better-auth/.test(specOf(e.v) ?? '')) return false;
    if (dataOp(e.v) || wraps(e.v) || asides(e.v) || verifies(e.v) || unchecked(e.v) || HARMLESS.test(specOf(e.v) ?? '')) return false;
    const { v } = e;
    return (v.missing || AUTHISH.test(`${v.name ?? ''} ${specOf(v) ?? ''}`)) && (v.args ?? []).some(askedWith);
  });
  return trace.asks;
}
// Whether the caller is known where these facts hold: { ok, how, kind },
// { maybe } with the reason it could not be told, or { none }.
// Prisma and TypeORM leave out a condition that is undefined: with no cookie,
// the first row there is.
const FIRST = /^(?:findFirst|findFirstOrThrow|findOne|findOneOrFail|findOneBy|findOneByOrFail)$/;
function unasked(a, facts) {
  const v = a.by;
  if (v?.k !== 'x' || !v.call || !FIRST.test(v.name ?? '') || !/^(?:@prisma\/|\.prisma\/|typeorm$)/.test(specOf(v) ?? '')) return false;
  const [o] = v.args ?? [];
  const where = o?.k === 'obj' ? settled(o.props.get('where') ?? o) : null;
  if (where?.k !== 'obj' || where.spread.length) return false;
  const all = [...where.props.values()].map(settled);
  return all.length > 0 && all.some((w) => w.src && isInput(w) && !w.src.valid) && all.every((w) => w.k === 'c' || w.src && !w.src.valid && ![...facts].some((f) => f.v === w && f.t));
}
const WHO = /^(?:user|session|viewer|me|auth|auth_?info|current_?user|account|identity|principal|user_?id|uid)$/i;
const ofContext = (v) => { const all = chain(v); return all[0].v.param !== undefined && !all[0].v.from && all.slice(1).some((l) => WHO.test(l.name ?? '')) ? all.slice(1).map((l) => l.name).filter(Boolean).join('.') : null; };
const decided = new WeakMap();
export function authAt(trace, facts, before = Infinity) {
  if (!decided.has(trace)) decided.set(trace, new Map());
  const by = decided.get(trace);
  const key = `${before}`;
  if (!by.has(facts)) by.set(facts, {});
  return (by.get(facts)[key] ??= decide(trace, facts, before));
}
// What shows it, for a reason to stay silent (quiet.js): the proof, and the
// answer that turns away whoever has none.
export const shownBy = (trace, auth) => ({ ...auth, refused: (refusals(trace).find((r) => auth.from && r.e.facts.has(opposite(auth.from.key))) ?? refusals(trace).find((r) => [401, 403].includes(r.status)))?.e });
function decide(trace, facts, before) {
  let decoded = null;
  const known = authsIn(facts).find((a) => !unasked(a, facts));
  if (known) return { ok: true, ...known };
  for (const f of facts) if (f.is === 'mode' && f.ways.some((w) => w.fact.mode) && ((l) => l.length > 0 && l.every(authFrom))(f.ways.flatMap((w) => [...(w.fact.mode ? [] : [w.fact]), ...(w.others ?? [])]))) { const set = f.ways.find((w) => w.fact.mode); if (!set.fact.setUp) return { maybe: set.fact.why }; if (!f.ways.some((w) => w !== set && !w.fact.mode && set.fact.is !== 'setup' && sameKey(set.fact, w.fact))) return { maybe: set.fact.why, setUp: true }; }
  for (const f of facts) if (f.is === 'came' && proof(f.by) === 'yes') return { maybe: `whether the service asked at ${f.by.file}:${f.by.line} knows the caller could not be told` };
  for (const f of facts) if (f.v && f.t && bodyOf(f.v) && proof(f.v) === 'yes') return { maybe: `whether ${f.v.file}:${f.v.line} gets an empty answer for a caller nobody knows could not be told: its status is not looked at` };
  for (const f of facts) if (f.v && f.t && proof(f.v) === 'decoded') decoded = f;
  for (const f of facts) {
    if (f.is === 'maybe' && !PLAIN.test(f.name ?? '')) return { maybe: f.why };
    if (f.is === 'ip' && !f.edge && f.from && find(f.from, (w) => w.src?.in === 'header' && w.src.path[0] === 'cf-connecting-ip')) return { maybe: 'its list of addresses is held against cf-connecting-ip, which only Cloudflare sets: whether every request comes through Cloudflare could not be told' };
    // Run by a package that was given who is asking: when it does is its own.
    if (f.is === 'within' && !dataOp(f.call) && [...f.call.args ?? [], f.call.recv].some((v) => v && v.k !== 'fn' && proof(v) === 'yes')) return { maybe: `when ${chain(f.call).map((l) => l.name).filter(Boolean).slice(-2).join('.')}() runs the code it is given could not be told` };
    if (f.v && f.t && find(f.v, (w) => w.missing)) return { maybe: find(f.v, (w) => w.missing).why };
    // createThing: (_, args, { user }) => user ? ... : ..., run by a package
    // that was given what it knows of the caller.
    if (f.v && f.t && ofContext(f.v)) return { maybe: `whether ${ofContext(f.v)}, handed to this code by the package that runs it, is there only for a signed-in caller could not be told` };
    if (f.v && f.t && !always(f.v) && proof(f.v) === 'unsaid') return { maybe: `what ${find(f.v, (w) => outside(w))?.name ?? 'a call'}() checks could not be followed` };
    // A test of something this reader does not know, refused when it fails.
    if (f.v && f.t && f.v.k === 'x' && !always(f.v) && proof(f.v) !== 'decoded' && find(f.v, (w) => outside(w) && AUTHISH.test(w.name ?? ''))) return { maybe: `what ${find(f.v, (w) => outside(w) && AUTHISH.test(w.name ?? '')).name}() checks could not be followed` };
  }
  for (const { i, e } of asks(trace)) {
    if (i >= before) break;
    if (e.facts.every((f) => facts.has?.(f.key) ?? true)) return { maybe: `whether ${e.v.name ?? 'a call'}() at ${e.file}:${e.line} refuses a caller it does not know could not be told` };
  }
  if (trace.opaque) return { maybe: trace.opaque };
  // A header that has to be what the environment holds, and a 401 where it is
  // not: only its name fails to say that it is a secret.
  for (const f of facts) if (f.eq && f.t && f.eq.some((v) => v?.src && isInput(v)) && refusals(trace).some((q) => q.status === 401 && q.i < before && q.e.facts.has(opposite(f.key)))) { const kept = f.eq.find((v) => v?.k === 'x' && !hasInput(v) && ofEnv(v)); if (kept) return { maybe: `whether ${kept.name ?? 'what the caller has to send'}, which the caller has to send, is a secret could not be told` }; }
  // The way where the check is not there, gone on its own, before the other or after it.
  for (const f of facts) if (f.is === 'setup' && refusals(trace).some((q) => [401, 403].includes(q.status) && [...q.e.facts].some((g) => g.is === 'setup' && g.on === f.on && g.t !== f.t))) return { maybe: f.why, setUp: true };
  const barred = facts.has && barredAt(trace, facts, before, true);
  if (barred) return { maybe: barred };
  return { none: true, decoded: !!decoded };
}

// The caller's role looked up in a table of ranks and found to be above the
// lowest of them.
function ranked(f) {
  const holds = f.v && COMPARES[f.v.op];
  if (!holds) return false;
  const [a, b] = f.v.deps;
  // Its place in a list of roles written in order.
  const at = [a, b].find((v) => v.name === 'indexOf' && v.recv?.k === 'arr' && proof(v.args?.[0] ?? v) === 'yes');
  if (at) return [a, b].some((v) => constant(v) && v.v > 0) && holds(at === a ? 0 : a.v, at === a ? b.v : 0) !== f.t;
  const rank = [a, b].find((v) => v.picked);
  if (!rank || ![a, b].some(constant) || proof(rank.picked) !== 'yes') return false;
  const passes = rank.alts.map(({ v }) => constant(v) && holds(rank === a ? v.v : a.v, rank === a ? b.v : v.v) === f.t);
  return passes.includes(false);
}

// Said in whole words: administrativeArea is a province, root_folder_id a
// folder, and staffId says which one somebody is or who looks after them.
const RUNS_ALL = /^(?:(?:is|has|am)_)?(?:(?:super|sys)_?)?(?:admins?|administrators?|users?(?<=super_?users?)|staff|moderators?|root|maintainers?)(?:_(?:roles?|users?|members?|access|rights?|permissions?|perms?|privileges?|levels?|flag|only|scopes?|all|any|full|write|read|manage|edit|delete|create|update|view))*$/;
export const ADMINISH = { test: (s) => RUNS_ALL.test(String(s).replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase().replace(/[^a-z\d]+/g, '_').replace(/^_|_$/g, '')) };
// Whether only an administrator gets here: by a role checked on the caller.
// The path says who a route is meant for, never who gets in.
// A table that has an isAdmin column, or a query that reads it, says nothing
// of this caller: only what the query asks for does.
// Nor does betterAuth({ plugins: [admin()] }): every session is asked of it.
const namesAdmin = reaches((w) => ADMINISH.test(w.name ?? '') || adminKey(w) || !!w.args?.some((a) => isStr(a) && ADMINISH.test(a.v)), (v) => opens(v) || !!v.call && (/[tT]able$|^(?:betterAuth|NextAuth)$/.test(v.name ?? '') || !!dataOp(v)));
// eq(users.isAdmin, false), ne(users.role, 'admin'), .eq('is_admin', false)
const deniesAdmin = reaches((w) => !!w.call && (/^(?:neq?|not|notEquals|notInArray|notLike|isNot|nin)$/.test(w.name ?? '') ? namesAdmin(w) : /^(?:eq|equals|is|where|match)$/.test(w.name ?? '') && (w.args ?? []).some((a) => a.k === 'c' && !a.v) && namesAdmin(w)), (v) => opens(v));
const asksAdmin = seeks((w) => { const op = !!w.call && dataOp(w); return !!op && !op.links.some((l) => l.args?.length > 1 && isStr(l.args[0]) && ADMINISH.test(l.args[0].v) && (/^(?:neq?|not)$/.test(l.name ?? '') || l.args.slice(1).some((a) => a.k === 'c' && !a.v))) && filters(op).some((q) => (namesAdmin(q) || isStr(q) && ADMINISH.test(q.v)) && !deniesAdmin(q)); }, opens, true);
const saysAdmin = once((v) => namesAdmin(v) || ['includes', 'has'].includes(v.name) && v.recv?.k === 'arr' && !v.recv.open && v.recv.items.length > 0 && v.recv.items.every((i) => isStr(i) && ADMINISH.test(i.v)) || !!asksAdmin(v));
// (perms & Permission.Admin) === Permission.Admin
const holdsBit = (f) => !!f.eq && f.t && f.eq.some((v) => v.k === 'c' && ADMINISH.test(v.member ?? '')) && f.eq.some((v) => v.op === '&' && proof(v) === 'yes');
const adminKey = (v) => !!(v.env || v.recv?.env || v.recv?.name === 'process.env') && /(?:^|_)admin(?:_|$)/i.test(v.name ?? '');
const onlyAdmin = once((f) => !!(holdsBit(f) || (f.eq && f.t && f.eq.some((v) => isStr(v) && ADMINISH.test(v.v)) && f.eq.some((v) => proof(v) === 'yes'))
  || (f.v && f.t && saysAdmin(f.v) && proof(f.v) === 'yes')
  || (f.is === 'auth' && !!f.against)
  || f.is === 'admin'
  // header('x-admin-password') === env.ADMIN_PASSWORD
  || (f.eq && f.t && f.eq.some(adminKey) && authFrom(f)?.kind === 'secret')
  // the same, a digest of each compared, or in a compare() of the app's own
  || (f.t && !f.is && authFrom(f)?.kind === 'secret' && (f.eq ?? [f.v]).some((v) => find(v, adminKey, (w) => outside(w) && !/equal|compare/i.test(w.name ?? ''))))
  // const admin = role === 'admin' || ADMIN_EMAILS.has(email)
  || (f.t && f.v?.k === 'any' && f.v.alts.some((a) => !(a.v.k === 'c' && !a.v.v)) && f.v.alts.every((a) => (a.v.k === 'c' && !a.v.v) || adminAt(a.v.k === 'c' ? [...a.facts] : [...a.facts, ...(a.v.when?.T ?? [fact({ v: a.v, t: true })])])))
  // ADMIN_EMAILS.has(me.email), a list whoever deploys the app writes.
  || (f.t && !!f.v?.call && ['has', 'includes'].includes(f.v.name) && !!f.v.recv && (f.v.args ?? []).some((a) => proof(a) === 'yes') && !!find(f.v.recv.store ?? f.v.recv, (w) => /(?:^|_)admins?(?:_|$)/i.test(w.name ?? '') && (!!w.env || !!w.recv?.env || w.recv?.name === 'process.env')))
  || ranked(f)
  || (f.how === 'either' && f.ways.every((w) => w.fact && adminAt([w.fact])))));
export const adminAt = (facts) => facts.some(onlyAdmin);

export const DB = /^(?:@aws-sdk\/lib-dynamodb|drizzle-orm(?:\/.*)?|@prisma\/.*|\.prisma\/.*|kysely(?:-.*)?|mongoose|mongodb|pg|pg-promise|postgres|slonik|mysql2?(?:\/.*)?|better-sqlite3|sqlite3?|node:sqlite|bun:sqlite|bun|@libsql\/.*|@neondatabase\/.*|@supabase\/.*|@planetscale\/.*|typeorm|sequelize|knex|objection|@mikro-orm\/.*|firebase-admin(?:\/.*)?|@google-cloud\/(?:firestore|datastore)|@aws-sdk\/(?:client|lib)-dynamodb|faunadb|@upstash\/redis|ioredis|redis|convex(?:\/.*)?|dexie|nedb|@vercel\/(?:postgres|kv)|@databases\/.*|surrealdb|edgedb|gel|@electric-sql\/.*|electrodb|dynamoose|@elastic\/elasticsearch|@opensearch-project\/opensearch|@sanity\/client|@instantdb\/admin|pocketbase|node-appwrite|airtable|drizzle-.*)$/;
const DB_NAME = /^(?:db|database|prisma|drizzle|knex|sql|pool|conn|connection|supabase\w*|orm|em|tx|trx|pg|mongo|sqlite|repo|repository|\w*(?:Repo|Repository|Collection|Db|DB|Dao|DAO|Prisma|Supabase|Pool))$/;
const WRITE = /^(?:doUpdateSet|mutation|transact|deleteById|deleteDocument|updateDocument|createDocument|srem|zrem|lrem|hmset|setex|zremrangebyscore|flushall|flushdb|findOrCreate|findCreateFind|nativeDelete|nativeUpdate|nativeInsert|hdel|hincrby|hincrbyfloat|incrby|incrbyfloat|decr|decrby|softRemove|recursiveDelete|removeAndFlush|persistAndFlush|patch|patchAndFetch\w*|insert|insertOne|insertMany|insertInto|insertAndFetch|update|updateOne|updateMany|updateTable|updateManyAndReturn|upsert|delete|deleteOne|deleteMany|deleteFrom|remove|destroy|create|createMany|createManyAndReturn|save|findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate|findOneAndDelete|findOneAndReplace|findByIdAndRemove|replaceOne|bulkWrite|bulkCreate|softDelete|hset|incr|del|unlink|setDoc|addDoc|updateDoc|deleteDoc|rpc)$/;
const READ = /^(?:getOne|getOneOrFail|getMany|getManyAndCount|getRawOne|getRawMany|countBy|findAndCountBy|getdel|\$count|count|countDocuments|ttl|pttl|hget|findOneBy|findOneByOrFail|findOneOrFail|findBy|executeTakeFirst|executeTakeFirstOrThrow|select|selectFrom|selectDistinct|from|find|findOne|findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|findById|findByPk|findAll|findAndCountAll|get|getAll|first|all|one|oneOrNone|many|count|aggregate|collection|doc|scan|hgetall)$/;
const RUNS = /^(?:query|queryObject|queryArray|execute|exec|run|raw|unsafe|prepare|all|get|first|none|one|any|many|manyOrNone|oneOrNone|result|\$queryRaw|\$executeRaw|\$queryRawUnsafe|\$executeRawUnsafe|sql|values|batch)$/;
export const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\)\s*)?(?:insert|update|delete|upsert|merge|truncate|replace\s+into)\b/i;
const ANY_SQL = /^\s*(?:select|insert|update|delete|with|merge|replace|truncate)\b[\s\S]*\b(?:from|into|set|values|where|table)\b|^\s*select\b/i;
// /* notes.remove */ DELETE FROM notes
const bare = (text) => text?.replace(/^(?:\s*(?:\/\*[\s\S]*?\*\/|--[^\n]*\n))+/, '');
const HASHES = /^(?:createHash|createHmac|createSign|createVerify|createCipheriv|createDecipheriv|digest)$/;

// Calls that hand on what they are given, changed at most in form: a query
// builder's eq() and sql``, new URL(), Number(). A walk that asks what reaches
// a call goes through them, and stops at any other.
const HANDS_ON = /^(?:URL|URLSearchParams|Request|String|Number|BigInt|Date|structuredClone|toString|raw|val|ref|lit|increment|decrement|Decimal|ObjectId|fromEntries|entries|assign)$/;
// eb('balance', '+', n), eb being what the database's own call gives its callback.
const builds = (v) => DB.test(specOf(v) ?? '') || !!v.tagged || DB.test(specOf(((top) => (top.of ?? top).from)(chain(v)[0].v)) ?? '');
export const opaque = (v) => v.k === 'x' && !!v.call && !v.pure && !HANDS_ON.test(v.name ?? '') && !(builds(v) && !dataOp(v));

const READS = /^(?:get|list|find|search|count|fetch|match|is|has|can|check)(?:_|[A-Z]|$)/;
const BUILT = (links) => links.some((l, i) => l.args && (l.name === 'set' && links[i - 1]?.name === 'update' || l.name === 'values' && links[i - 1]?.name === 'insert'));
const opOf = once(readOp);
// What a call does to stored data: { write, verb, table, columns, sql,
// links, rows, given } or null when it is no data access.
export function dataOp(v) {
  return v.k === 'x' ? opOf(v) : null;
}
function readOp(v) {
  let links = chain(v);
  // Drizzle keeps the last .where() of a query, and forgets those before it.
  if (links.filter((l) => l.name === 'where' && l.args).length > 1 && links.some((l) => /^drizzle-orm/.test(l.v.ext?.spec ?? ''))) { const last = links.findLastIndex((l) => l.name === 'where'); links = links.filter((l, i) => l.name !== 'where' || i === last); }
  const names = links.map((l) => l.name ?? '');
  if (names.some((n) => HASHES.test(n))) return null;
  // A database in memory, made for this one request.
  if (links[0].v.fresh && ((q) => isStr(q) && q.v === ':memory:')(settled(links[0].args?.[0] ?? con0))) return null;
  const from = links[0].v.from;
  const spec = links.map((l) => l.v.ext?.spec).find(Boolean) ?? (from ? specOf(from) : null);
  if (/dynamodb/.test(spec ?? '')) { const c = command(v, links, spec); if (c) return c; }
  const calls = links.filter((l) => l.args);
  const texts = calls.filter((l) => RUNS.test(l.name ?? '') || l.v.tagged).flatMap((l) => l.args.slice(0, 1).flatMap((a) => alts(a.k === 'x' && (a.tagged || a.call) ? a.args?.[0] ?? a : a.k === 'obj' ? a.props.get('sql') ?? a.props.get('text') ?? a : a).map((q) => bare(shape(q.v))))).filter(Boolean);
  const sql = texts.find((t) => ANY_SQL.test(t)) ?? null;
  const env = links[0].v.env || links[0].v.k === 'x' && links[0].v.name === 'env';
  const isDb = sql || (spec ? DB.test(spec) || !HARMLESS.test(spec) && (DB_NAME.test(links.find((l) => l.v.ext)?.v.ext.path.at(-1) ?? '') || BUILT(links)) : names.some((n) => DB_NAME.test(n))) || (env && names.some((n) => /^(?:prepare|batch)$/.test(n))) || (env && calls.some((l) => ['put', 'delete'].includes(l.name) || l.name === 'get' && prefixed(l.args[0])) && !names.some((n) => /limit/i.test(n)));
  const inside = !spec && names.includes('storage') && names.some((n) => /^(?:ctx|state)$/.test(n)) && /^(?:get|put|delete|deleteAll|list)$/.test(v.name ?? '');
  if (inside) return { write: /^(?:put|delete)/.test(v.name), verb: v.name, table: prefixed(v.args?.[0]) ? v.args[0].parts[0].match(/^\w+/)[0].toLowerCase() : null, columns: null, sql: null, links, spec: null, call: v.name, rows: v.name === 'put' ? v.args.slice(1) : [], keyed: v.name === 'put', given: v.args ?? [] };
  const deno = names.includes('openKv') && ['set', 'delete', 'get', 'list'].includes(v.name);
  const remote = env && !!v.call && REMOTE.test(v.name ?? '') && v.name !== 'writeHttpMetadata';
  const byId = env && v.name === 'get' && links.length < 5 && !!v.args?.[0]?.src || env && v.name === 'list' && v.args?.[0]?.k === 'obj' && v.args[0].props.has('prefix');
  if (remote || deno || byId) return { write: remote || ['set', 'delete'].includes(v.name), verb: remote ? v.name.match(REMOTE)[1] : v.name, table: byId ? links.at(-2)?.name?.toLowerCase() ?? null : null, columns: null, sql: null, links, spec: null, call: v.name, rows: remote ? [...v.args] : v.name === 'set' ? v.args.slice(1) : [], keyed: v.name === 'set', given: v.args ?? [] };
  // clerk.users.updateUser(id, row), supabase.auth.admin.updateUserById(id, row)
  if (/clerk|supabase/.test(spec ?? '') && /^(?:updateUser(?:ById|Metadata)?|createUser|deleteUser)$/.test(v.name ?? '') && ['users', 'admin'].includes(names.at(-2))) return { write: true, verb: v.name.match(/^[a-z]+/)[0], table: 'users', columns: null, sql: null, links, spec, call: v.name, rows: (v.args ?? []).slice(v.name === 'createUser' ? 0 : 1).map((a) => settled(a)), keyed: false, given: v.args ?? [] };
  if (!isDb) return null;
  if (/mikro-orm/.test(spec ?? '') && v.name === 'assign' && v.args?.length > 1) return { write: true, verb: 'assign', table: null, columns: null, sql: null, links, spec, call: 'assign', rows: [settled(v.args[1])], keyed: false, given: [] };
  // auth.admin.createUser and friends are the auth service, not a table.
  if (names.includes('auth') && !sql) return null;
  const verb = sql ? sql.trim().match(/\b(insert|update|delete|upsert|merge|truncate|replace|select)\b/i)[1].toLowerCase() : null;
  const writer = calls.find((l) => WRITE.test(l.name ?? '') && !(l.name === 'rpc' && isStr(l.args[0]) && READS.test(l.args[0].v))) ?? (/surrealdb/.test(spec ?? '') ? calls.find((l) => l.name === 'merge') : null) ?? (/^(?:sequelize|typeorm)/.test(spec ?? '') && links.length > 1 ? calls.find((l) => /^(?:increment|decrement|clear|restore)$/.test(l.name ?? '')) : null) ?? (calls.some((l) => l.name === 'doc') || /redis|kv/i.test(spec ?? '') ? calls.find((l) => l.name === 'set') : null) ?? (calls.some((l) => l.name === 'collection') ? calls.find((l) => l.name === 'add') : null) ?? (env ? calls.find((l) => ['put', 'delete'].includes(l.name)) : null);
  const write = sql ? WRITE_SQL.test(sql) : !!writer;
  if (!write && !sql && !calls.some((l) => READ.test(l.name ?? ''))) return null;
  const { table, columns, numbers = [], declares = null } = tableOf(links, sql);
  return { write, verb: verb ?? writer?.name ?? 'select', table, columns, numbers, declares, sql, links, spec, call: writer?.name ?? calls.at(-1)?.name ?? 'query', rows: write ? unpacked(/^(?:in|de)crement$/.test(writer?.name ?? '') ? writer.args.slice(0, 1) : rowsOf(calls, sql), writer, sql) : [], keyed: !!writer && /^(?:set|put|hset|setex|lpush|sadd|zadd)$/.test(writer.name) && writer.args.length > 1, given: calls.flatMap((l) => l.args) };
}

// A change asked of a Durable Object or another Worker by name.
const REMOTE = /^(delete|remove|destroy|update|insert|upsert|save|purge|create|rename|clear|set|add|write|reset|revoke|grant|archive)[A-Z]/;
// DynamoDB's calls are objects handed to send().
const COMMAND = /^(Put|Update|Delete|BatchWrite|TransactWrite|Get|BatchGet|TransactGet|Query|Scan)(?:Item)?Command$/;
function command(v, links, spec) {
  const c = v.name === 'send' ? v.args?.[0] : null;
  const verb = c?.k === 'x' && c.name?.match(COMMAND)?.[1];
  if (!verb) return null;
  const o = settled(c.args?.[0] ?? { k: 'c' });
  const at = (k) => (o.k === 'obj' ? o.props.get(k) : null);
  const table = at('TableName');
  const write = !/Get|Query|Scan/.test(verb);
  const values = [at('Item'), at('ExpressionAttributeValues')].filter(Boolean);
  return { write, verb: verb.toLowerCase(), table: isStr(table) ? table.v.toLowerCase() : null, columns: null, sql: null, links, spec, call: c.name, rows: write ? values.map((w) => settled(w)) : [], keyed: false, given: [at('Key'), ...(write ? values : [at('ExpressionAttributeValues')])].filter(Boolean) };
}

// A key made of a word and something else: 'note:' + id.
const prefixed = (a) => a?.k === 'tpl' && typeof a.parts[0] === 'string' && /^\w+[:/.-]/.test(a.parts[0]);

// The table a data access names, and its columns where the code declares
// them (Drizzle).
// (select count(*) from likes ...) beside what is shown names no row's table.
function outermost(sql) { let d = 0; let out = ''; for (const ch of sql) { if (ch === ')') d--; out += d > 0 ? ' ' : ch; if (ch === '(') d++; } return out; }
const NUMERIC = /^(?:integer|int|smallint|bigint|tinyint|mediumint|real|numeric|decimal|double|doublePrecision|float|money)$/;
function tableOf(links, sql) {
  if (sql) { const re = /\b(?:from|into|update|join)\s+(?:only\s+)?["`[]?(?:[A-Za-z_][\w$]*["`\]]?\.)?["`[]?([A-Za-z_][\w$]*)/i; const m = (/^\s*select\b/i.test(sql) && outermost(sql).match(re)) || sql.match(re); return { table: m?.[1].toLowerCase() ?? null, columns: null }; }
  for (const l of links) for (const a of l.args ?? []) {
    if (a.k !== 'x' || !a.call) continue;
    if (/(?:Table|table|collection|model|createTable)$/.test(a.name ?? '') && isStr(a.args?.[0])) {
      const c = settled(a.args[1] ?? a.args[0]);
      const numbers = c.k === 'obj' ? [...c.props].filter(([, w]) => w.k === 'x' && NUMERIC.test(chain(w).find((q) => q.args)?.name ?? '')).map(([k]) => k) : [];
      return { numbers, table: a.args[0].v.toLowerCase(), declares: a, columns: c.k === 'obj' ? [...c.props].flatMap(([k, w]) => [k, ...(w.k === 'x' ? chain(w).flatMap((q) => (q.args && isStr(q.args[0]) ? [q.args[0].v] : [])) : [])]) : null };
    }
  }
  const kind = links.find((l) => l.name === 'getRepository' && l.args)?.args[0];
  if (kind?.k === 'cls' && kind.name) return { table: kind.name.toLowerCase(), columns: null };
  const named = links.find((l) => ['model', 'define', 'from', 'collection', 'table', 'insertInto', 'updateTable', 'deleteFrom', 'selectFrom'].includes(l.name) && isStr(l.args?.[0]));
  if (named) return { table: named.args[0].v.toLowerCase(), columns: null };
  const key = links.map((l) => l.args?.[0]).find(prefixed);
  if (key && links[0].v.env) return { table: key.parts[0].match(/^\w+/)[0].toLowerCase(), columns: null };
  // prisma.user.update, db.query.users.findFirst
  const i = links.findIndex((l, j) => l.args && j > 1 && !links[j - 1].args);
  const n = links[i - 1]?.name;
  // db.query.users, of the schema drizzle() was given.
  const schema = links[i - 2]?.name === 'query' && links.flatMap((l) => l.args ?? []).map((a) => settled(a)).map((a) => (a.k === 'obj' ? settled(a.props.get('schema') ?? a) : a)).find((a) => a.k === 'obj' && a.props.get(n)?.call);
  if (schema) return tableOf([{ args: [schema.props.get(n)] }]);
  return { table: n && !DB_NAME.test(n) ? n.toLowerCase() : null, columns: null };
}

const ROWS = new Set(['patch', 'patchAndFetch', 'patchAndFetchById', 'updateAndFetchById', 'nativeInsert', 'nativeUpdate', 'values', 'set', 'doUpdateSet', 'insert', 'insertOne', 'insertMany', 'create', 'createMany', 'createManyAndReturn', 'save', 'upsert', 'bulkCreate', 'update', 'updateOne', 'updateMany', 'findByIdAndUpdate', 'findOneAndUpdate', 'replaceOne', 'updateAndFetch', 'insertAndFetch', 'updateDocument', 'createDocument', 'add', 'addDoc', 'setDoc', 'updateDoc', 'onConflictDoUpdate', 'merge', 'onDuplicateKeyUpdate', 'findOneAndReplace']);
// Where a call keeps its rows among its other options.
// A column may be called data: Prisma's holds the row, beside its other words.
const BESIDE = /^(?:where|data|select|include|omit|skipDuplicates|limit|relationLoadStrategy|collection|id|depth|locale|overrideAccess|user|req)$/;
const WRAPS = { data: /^(?:create|update|upsert|createMany\w*|updateMany\w*)$/, create: /^upsert$/, update: /^(?:upsert|findOneAndUpdate)$/, set: /^on/ };
// The rows a write is given: the value of each row, or of one bound parameter.
function rowsOf(calls, sql) {
  const out = [];
  const had = new Set();
  const row = (v) => { for (const a of alts(settled(v))) { if (had.has(a.v)) continue; had.add(a.v); if (a.v.k === 'arr') a.v.items.forEach(row); else out.push(a.v); } };
  // An extension of the client may add any word beside where and data.
  const ofPrisma = calls.some((l) => /^@prisma\/|\.prisma\//.test(specOf(l.v) ?? ''));
  const inside = (o, name) => [...o.props].filter(([k]) => /^\$(?!or|and)/.test(k) || Object.hasOwn(WRAPS, k) && WRAPS[k].test(name) && (k !== 'data' || ofPrisma || o.props.has('where') || [...o.props.keys()].every((q) => BESIDE.test(q)) && (o.props.size > 1 || !o.props.has('id'))));
  for (const l of calls) {
    if (sql) { for (const a of l.args) { const bound = a.k === 'obj' && (a.props.get('args') ?? a.props.get('values') ?? a.props.get('params')); if (bound) row(bound); else if (a.k !== 'tpl' && !(isStr(a) && ANY_SQL.test(a.v))) row(a); } for (const a of l.args) if (a.k === 'tpl') for (const p of a.parts) if (typeof p !== 'string') out.push(picked(p) ?? p); continue; }
    if (l.name === 'rpc') { if (l.args[1]) row(l.args[1]); continue; }
    if (l.name === 'bulkWrite') { for (const a of within(l.args[0] ?? con0)) if (a.k === 'obj') for (const [k, w] of a.props) if (/^(?:document|update|replacement)$/.test(k)) { const o = settled(w); const held = o.k === 'obj' ? inside(o, 'updateOne') : []; if (held.length) held.forEach(([, q]) => row(q)); else row(o); } continue; }
    if (!ROWS.has(l.name)) continue;
    // findByIdAndUpdate(id, row), update(id, row): the first says which.
    // TypeORM's says it with an object: update({ session }, { status }).
    // Appwrite: (database, collection, id, row).
    const which = /^(?:update|create)Document$/.test(l.name) ? 3 : l.args.length > 1 && /^(?:findByIdAnd\w+|update|patchAndFetchById|updateAndFetchById|updateDoc|setDoc)$/.test(l.name) && (settled(l.args[0]).k !== 'obj' || /^typeorm$|\/typeorm$/.test(specOf(l.v) ?? '')) && !(settled(l.args[0]).src && !settled(l.args[0]).src.path.length) && !settled(l.args[1]).props?.has('where') ? 1 : 0;
    for (const a of l.args.slice(which)) for (const q of alts(settled(a))) {
      const o = q.v;
      // set((eb) => ({ ... })): what the function gives back.
      if (o.k === 'fn') { for (const d of l.v.deps ?? []) if (d !== l.v.of) row(d); continue; }
      const held = o.k === 'obj' ? inside(o, l.name) : [];
      if (held.length) held.forEach(([, w]) => row(w)); else if (!(o.k === 'x' && opaque(o) && !o.src && o.recv?.ext === undefined && dataOp(o))) row(o);
    }
  }
  return out;
}
// sql`update users set ${sql(body, 'name', 'role')}`: those columns of it.
function picked(p) {
  const [from, ...names] = p.k === 'x' && p.call && p.ext?.spec === 'postgres' ? p.args ?? [] : [];
  const o = from && settled(from);
  if (!names.length || !names.every(isStr) || !o.src && o.k !== 'obj') return null;
  return { k: 'obj', spread: [], props: new Map(names.map(({ v: k }) => [k, o.k === 'obj' ? o.props.get(k) ?? con0 : x({ name: k, src: { ...o.src, path: [...o.src.path, k] } })])) };
}
// What a store of keys and texts is given: hset(key, row), and what is inside
// put(key, JSON.stringify(row)), an object or all that was sent. A line put on
// a queue or a log stays the text it is.
const TEXTS = /^(?:set|put|setex|hset|hmset|lpush|rpush|incrby|incrbyfloat|decrby|hincrby|hincrbyfloat|zadd)$/;
function unpacked(rows, writer, sql) {
  if (sql || !writer || !TEXTS.test(writer.name) || writer.args.length < 2) return rows;
  const [key] = writer.args.map(settled);
  if (key.k === 'obj' || key.src && !key.src.path.length) return rows;
  const kept = (o) => o.k === 'obj' || !/push|zadd/.test(writer.name) && alts(o).some((a) => settled(a.v).src?.in === 'body' && !settled(a.v).src.path.length);
  return writer.args.slice(1).map(settled).map((v) => { const o = v.json ? settled(v.json) : v; return kept(o) ? o : v; });
}
const con0 = { k: 'c', v: undefined };

// The parts of a data access that choose which rows it reaches, one value
// for each condition: what a Prisma call selects, includes or writes, and
// the columns an UPDATE sets, choose none.
export function filters(op) {
  if (op.sql) return boundInWhere(op);
  const out = [];
  // findOne(filter, projection): what is shown of it picks no row.
  const shown = new Set(op.links.filter((l) => /^find(?:One|ById)?$/.test(l.name ?? '') && l.args?.length > 1 && settled(l.args[0]).k === 'obj' && !settled(l.args[0]).props.has('where')).flatMap((l) => l.args.slice(1)));
  for (const v of op.given) {
    if (op.rows.includes(v) || shown.has(v)) continue;
    const o = settled(v);
    if (o.k !== 'obj') { out.push(v); continue; }
    const rows = [...o.props].filter(([k]) => /^\$(?!or$|and$|nor$|text$|expr$|where$)/.test(k) || ['data', 'create', 'update', 'select', 'include', 'orderBy', 'with', 'columns', 'set', '$set', '$push', 'attributes', 'returning'].includes(k));
    if (o.props.has('where')) out.push(o.props.get('where')); else if (!rows.length && !op.rows.some((r) => settled(r) === o)) out.push(o);
  }
  return out;
}
// The parameters a statement is run with, in order: not what the connection
// itself was opened with.
export function parameters(op) {
  const from = op.links.findIndex((l) => l.args?.some((a) => (shape(a.k === 'obj' ? a.props.get('sql') ?? a.props.get('text') ?? a : a) ?? '') === op.sql));
  const given = op.links.slice(Math.max(0, from)).flatMap((l) => l.args ?? []);
  return given.flatMap((v) => (v.k === 'arr' ? v.items : v.k === 'obj' && (v.props.has('args') || v.props.has('values')) ? settled(v.props.get('args') ?? v.props.get('values')).items ?? [] : isStr(v) || v.k === 'tpl' ? [] : [v]));
}
const holesOf = (op) => op.given.flatMap((v) => (v.k === 'tpl' ? v.parts : v.k === 'x' && v.tagged ? v.args ?? [] : [])).filter((q) => typeof q !== 'string' && !isStr(q));
// A place in a comment is none: WHERE id = $1 -- AND user_id = $2
const spoken = (sql) => sql.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === "'" ? m : ' '.repeat(m.length)));
// Where in a statement each value it is run with stands: [{ at, v }], or
// null when the two do not match up. A value the text has no place for is
// handed to the driver and asks for nothing.
export function placed(op) {
  const sql = spoken(op.sql);
  const values = parameters(op);
  const holes = holesOf(op);
  const gaps = holes.length ? [...sql.matchAll(/\$?\{\}/g)] : [];
  if (gaps.length !== holes.length) return null;
  const filled = gaps.map((m, n) => ({ at: m.index, v: holes[n] }));
  if (holes.length && !values.length) return filled;
  // WHERE id = @id, run with { id, me }
  const by = values.length === 1 ? settled(values[0]) : null;
  if (!holes.length && by?.k === 'obj' && !/\?|\$\d/.test(sql)) {
    const named = [...sql.matchAll(/(?<![:\w])(?:[@:$]([a-z_]\w*)|\$[<{(/[]([a-z_]\w*)[>})/\]])/gi)].map((m) => ({ at: m.index, v: ['', '$', ':', '@'].map((p) => by.props.get(p + (m[1] ?? m[2]))).find(Boolean) }));
    return named.length && named.every((m) => m.v) ? named.map((m) => ({ ...m, v: settled(m.v) })) : null;
  }
  const marks = [...sql.matchAll(/\$(\d+)|\?(\d+)?/g)].map((m, n) => ({ at: m.index, v: values[m[1] || m[2] ? Number(m[1] ?? m[2]) - 1 : n] }));
  if (!marks.every((m) => m.v)) return null;
  // What is put into the text may hold the place of a value that has none here.
  if (holes.length && !values.every((v) => marks.some((m) => m.v === v))) return null;
  return [...filled, ...marks].sort((a, b) => a.at - b.at);
}
// INSERT ... ON CONFLICT (id) DO UPDATE: the row that is already there is the
// one with that id. A plain INSERT picks none.
function conflicting(op, marks) {
  const m = op.sql.match(/\binsert\s+(?:or\s+\w+\s+)?into\s+[^\s(]+\s*\(([^)]*)\)\s*values\s*\(/i);
  const upsert = op.sql.match(/\bon\s+conflict\s*(?:\(([^)]*)\))?[\s\S]*?\bdo\s+update\b|\bon\s+duplicate\s+key\b|\binsert\s+or\s+replace\b/i);
  if (!upsert) return [];
  if (!m) return marks.map((q) => q.v);
  const plain = (s) => s.split(',').map((c) => c.replace(/["`[\]\s]/g, '').toLowerCase());
  const keys = upsert[1] ? plain(upsert[1]) : ['id', '_id'];
  let at = m.index + m[0].length;
  const out = [];
  for (const column of plain(m[1])) {
    let end = at;
    for (let d = 0; end < op.sql.length && !(d === 0 && /[,)]/.test(op.sql[end])); end++) d += op.sql[end] === '(' ? 1 : op.sql[end] === ')' ? -1 : 0;
    if (keys.includes(column)) out.push(...marks.filter((q) => q.at >= at && q.at < end).map((q) => q.v));
    at = end + 1;
  }
  return out;
}
// The parameters of a statement that stand after its WHERE.
function boundInWhere(op) {
  const at = op.sql.search(/\bwhere\b/i);
  const marks = placed(op);
  if (marks && at < 0 && /^\s*insert\b/i.test(op.sql)) return conflicting(op, marks);
  if (!marks || at < 0) return [...parameters(op), ...holesOf(op)];
  return [...new Set(marks.filter((m) => m.at > at).map((m) => m.v))];
}

// What a record was given before it was saved: new User(body), its fields
// set one by one, Object.assign(user, body), repository.merge(user, body).
function saved(trace, i, v) {
  const on = settled(v.args?.[0] ?? v.recv);
  const is = (q) => !!q && alts(settled(q)).some((a) => a.v === on);
  const out = on.made ? [...on.args ?? []] : on.call && on.name === 'preload' ? on.args.slice(0, 1) : [];
  for (const e of trace.events.slice(0, i)) {
    if (e.type === 'field' && e.on === on) out.push(e.by ? { k: 'obj', props: new Map(), spread: [x({ name: '[computed key]', deps: [e.by, e.v], computed: true, facts: e.facts })] } : { k: 'obj', props: new Map([[e.key, e.v]]), spread: [] });
    if (e.type !== 'call' || !/^(?:assign|merge|set|fill|overwrite)$/.test(e.v.name ?? '')) continue;
    // order.set('status', 'paid')
    if (e.v.name === 'set' && isStr(e.v.args?.[0]) && e.v.args.length > 1) { if (is(e.v.recv)) out.push({ k: 'obj', props: new Map([[e.v.args[0].v, e.v.args[1]]]), spread: [] }); continue; }
    if (is(e.v.args?.[0])) out.push(...e.v.args.slice(1)); else if (e.v.recv && is(e.v.recv)) out.push(...e.v.args ?? []);
  }
  return out.map((q) => settled(q));
}

// order.status = 'paid'; await em.flush(): MikroORM writes what was changed.
function flushed(trace, v, i) {
  if (v.name !== 'flush' || !/^@mikro-orm\//.test(specOf(v) ?? '')) return null;
  const set = trace.events.slice(0, i).filter((e) => e.type === 'field' && e.key && e.on?.call && /^@mikro-orm\//.test(specOf(e.on) ?? ''));
  const from = set.length ? dataOp(set[0].on) : null;
  return from && { ...from, write: true, verb: 'update', call: 'flush', links: chain(v), rows: [{ k: 'obj', props: new Map(set.filter((e) => e.on === set[0].on).map((e) => [e.key, e.v])), spread: [] }], given: [set[0].on] };
}
// Each statement once, at its longest: prepare().bind().run() is one.
export function operations(trace) {
  if (trace.operations) return trace.operations;
  const inner = new Set();
  for (const e of trace.events) if (e.type === 'call') for (let at = e.v.recv; at; at = at.recv) inner.add(at);
  trace.operations = trace.events.map((e, i) => ({ e, i })).filter(({ e }) => e.type === 'call' && !inner.has(e.v))
    .map(({ e, i }) => { const op = dataOp(e.v); return { e, i, op: op?.call === 'save' ? { ...op, rows: [...op.rows, ...saved(trace, i, e.v)] } : flushed(trace, e.v, i) ?? op }; });
  return trace.operations;
}
// What a browser signs up to be sent, which nobody pays for.
const PUSHED = /(?:^|_|[a-z])(?:push|sw|service_?worker|web_?push)_?subscriptions?$/i;
export const unpushed = (text, op) => (PUSHED.test(op?.table ?? '') ? text.replace(/subscriptions?/gi, '') : text);
export const accesses = (trace) => operations(trace).filter((o) => o.op);
export const writes = (trace) => accesses(trace).filter((o) => o.op.write);
// What a route's handler writes itself: middleware before it writes for
// every route (a migration, a visit counter). A trail of what happened is
// kept whoever asks.
const TRAIL = /audit|(?:^|_)logs?(?:$|_)|activit|analytic|metric|telemetry|visit|(?:^|_)hits?(?:$|_)|page_?view|rate_?limit|throttle/i;
// Wrong tries at a code or a password, counted. Forgetting them is excused
// only where they are counted too: alone, it lets a locked-out guesser go on.
const TRIES = /(?:unlock|login|failed|verif\w*|password|otp)_?attempts?$/i;
const counts = (op) => /^(?:insert|create|add|put|save|upsert)/i.test(op.verb);
// kv.put(key, String(seen + 1), { expirationTtl: 60 }), seen being what is
// under that key: a limiter's own count.
const ownCount = (op) => !!op.keyed && op.given.some((v) => !!find(v, (w) => w.op === '+' && (w.deps ?? []).some((q) => q.k === 'c' && q.v === 1) && (w.deps ?? []).some((q) => find(q, (g) => !!g.call && /^(?:get|getItem)$/.test(g.name ?? '') && op.given.some((k) => idOf(settled(k)) === idOf(settled(g.args?.[0] ?? con0)))))));
// INSERT INTO visits ... ON CONFLICT DO UPDATE SET diagnosis: written over, and no trail.
const writtenOver = (op) => /\bon\s+(?:conflict\b[\s\S]*\bdo\s+update|duplicate\s+key\s+update)\b/i.test(op.sql ?? '') && !/\b(\w+)\s*=\s*(?:\w+\.)?\1\s*[+-]/i.test(op.sql);
// DELETE FROM sessions WHERE expires_at < now(): what is taken away was over
// already, whoever's request it happens on.
const RUNS_OUT = /^(?:\w+_)?(?:expir(?:es|ed|y|ation)?(?:_?(?:at|on|date|time))?|valid_?until)$/i;
const isOver = (op) => /^(?:delete|remove|destroy)/i.test(op.verb) && (op.sql
  ? /^\s*delete\s+from\s+[^\s]+\s+where\s+["`]?(\w+)["`]?\s*<=?\s*(?:now\(\)|current_timestamp|\$1|\?|datetime\('now'\)|unixepoch\(\))\s*;?\s*$/i.exec(op.sql)?.slice(1).some((c) => RUNS_OUT.test(c)) && !op.given.some(hasInput)
  : whereOf(op).length === 1 && overBy(settled(whereOf(op)[0])));
const whereOf = (op) => { const at = op.links.filter((l) => l.name === 'where' && l.args); return at.length ? at.flatMap((l) => l.args) : filters(op); };
const overBy = (v) => {
  if (hasInput(v)) return false;
  if (/^lte?$/.test(v.name ?? '') && v.args?.length === 2) return RUNS_OUT.test(settled(v.args[0]).name ?? '');
  const o = v.k === 'obj' && v.props.size === 1 && !v.spread.length ? [...v.props][0] : null;
  if (!o) return false;
  if (o[0] === 'where') return overBy(settled(o[1]));
  const by = settled(o[1]);
  return RUNS_OUT.test(o[0]) && by.k === 'obj' && by.props.size === 1 && /^\$?lte?$/.test([...by.props.keys()][0]);
};
const trail = (op, all) => isOver(op) || !writtenOver(op) && (ownCount(op) || TRIES.test(op.table ?? '') && (counts(op) || all.some((q) => q.op.table === op.table && counts(q.op))) || TRAIL.test(op.table ?? '') && !/^(?:delete|remove|destroy|truncate|findByIdAndDelete|findOneAndDelete)/i.test(op.verb) && (/^(?:insert|create|add|put|save)/i.test(op.verb) || /rate_?limit|throttle|hits?$|page_?view|count/i.test(op.table)));
export const ownWrites = (trace) => writes(trace).filter(({ e, op }, _, all) => (e.own || e.mine) && !trail(op, all));

// A sign-up, whatever its path: the one way in is a new account with a
// password of the caller's choosing, and nothing else changed. An app with
// another way to sign up keeps this one for whoever adds people.
const SIGN_UP = /\/(?:register|registration|sign-?up|join)(?:\/|$)/i;
const STAFF = /admin|staff|employee|owner/i;
// Tables of people who run the place, and of people who work there: what a
// name says of the second is less, so it is left to a person.
const parted = (table) => (table ?? '').replace(/([a-z\d])([A-Z])/g, '$1_$2');
const POWER = /(?:^|_)(?:(?:super_?)?admin(?:istrator)?s?|super_?users?|moderators?|operators?|staff)(?:_(?:users?|accounts?|members?))?$/i;
const COLLEAGUES = /(?:^|_)(?:employees?|team_?members?|colleagues?|personnel|workers?|managers?|owners?)$/i;
const addsPassword = (op) => /^(?:insert|create|add|save|put)/i.test(op.verb) && op.rows.some((v) => !!find(v, (w) => w.src?.in === 'body' && /passw|passphrase|^pwd$/i.test(w.src.path.at(-1) ?? '')));
const makesAccount = (op, path) => addsPassword(op) && (PEOPLE.test(op.table ?? '') || SIGN_UP.test(path ?? '') && !!op.table && !POWER.test(parted(op.table)) && !COLLEAGUES.test(parted(op.table)));
// The row a route adds for somebody who runs the place or works there, with a
// password the caller chose: { e, i, op, table, power }, or null.
export function joinsStaff(r) {
  if (r.method !== 'POST' || !r.trace) return null;
  const all = ownWrites(r.trace).filter(({ e, op }) => addsPassword(op) && !isFirst(e.facts)).map((w) => ({ ...w, table: w.op.table, power: POWER.test(parted(w.op.table)) })).filter((w) => w.power || COLLEAGUES.test(parted(w.table)));
  return all.find((w) => w.power) ?? all[0] ?? null;
}
export const adds = (made) => `anyone can add a row to ${made.table}, with a password`;
// eq(roles.name, 'member'), { where: { name: 'member' } }, WHERE name = 'member':
// the names a row was looked up by, or none where anything else picks it too.
const NAMES = /^(?:name|slug|key|code|title|label|role)$/i;
const pickedBy = (op) => {
  // What the connection was opened with stands among the filters too.
  const from = op.links.findIndex((l) => l.name === 'from' && l.args);
  const pairs = [...(from < 0 ? filters(op) : op.links.slice(from + 1).flatMap((l) => l.args ?? [])).map(settled), ...op.links].flatMap((q) => (q.k === 'obj' ? [...q.props].flatMap(([k, w]) => (k === 'where' && settled(w).k === 'obj' ? [...settled(w).props] : [[k, w]])) : /^(?:eq|equals?|is)$/.test(q.name ?? '') && q.args?.length > 1 ? [[isStr(q.args[0]) ? q.args[0].v : settled(q.args[0]).name, q.args.at(-1)]] : []));
  return [...pairs.filter(([, s]) => settled(s).k !== 'obj').map(([k, s]) => [k, isStr(settled(s)) ? settled(s).v : null]), ...[...(op.sql ?? '').matchAll(/([\w]+)["`]?\s*=\s*'([^']+)'/g)].map((m) => [m[1], m[2]])];
};
const lookedUp = (v) => {
  const op = chain(v).map((l) => l.v.k === 'x' && l.v.call && dataOp(l.v)).findLast(Boolean);
  if (!op || op.write) return [];
  const told = pickedBy(op).filter(([k]) => NAMES.test(k ?? ''));
  return told.length && told.every(([, s]) => s) && !filters(op).some(hasInput) ? told.map(([, s]) => s) : [];
};
const readOf = (v) => chain(v).map((l) => l.v.k === 'x' && l.v.call && dataOp(l.v)).findLast(Boolean);
const asked = (all) => {
  const ask = { placed, lookedUp, input: (v) => hasInput(v) && !lookedUp(v).length, invited: (v) => { const op = readOf(v); return !!op && !op.write && /invit/i.test(op.table ?? '') && holdsOwnSecret(op); } };
  const ids = all.flatMap(({ op }) => idsMade(op, ask)).filter((v) => v.k !== 'c' && !hasInput(v));
  ask.made = (v) => ids.includes(v) || chain(v).some((l) => { if (l.v.k !== 'x' || !l.v.call) return false; const op = dataOp(l.v); return op ? op.write && /^(?:insert|create|add|save)/i.test(op.verb) && isTeam(op.table) : /^create(?:Organi[sz]ation|Workspace|Team|Tenant|Company)$/.test(l.name ?? ''); });
  return ask;
};
// A sign-up as { kind, e, i }: 'ordinary', 'raised' where the account it makes
// is more than that, 'unclear' where that could not be read. Or null. sure: the
// code shows it by itself, and nothing on the way may be there to stop it.
export const signUpOf = (r, routes) => {
  const all = ownWrites(r.trace);
  if (!(r.method === 'POST' && all.length > 0 && all.every(({ op }) => /^(?:insert|create|add|save|put)/i.test(op.verb) && !STAFF.test(op.table ?? '')) && all.some(({ op }) => makesAccount(op, r.path)) && !/admin|staff|invit/i.test(r.path ?? '') && (SIGN_UP.test(r.path ?? '') || !routes.some((q) => q !== r && q.method === 'POST' && q.path !== r.path && SIGN_UP.test(q.path ?? ''))))) return null;
  const ask = asked(all);
  // A row of a team that could not be read says nothing of the account.
  const said = all.map((w) => ({ ...w, said: rights(w.op, ask) })).filter((w) => w.said !== 'unknown' || PEOPLE.test(w.op.table ?? '') || !/member/i.test(w.op.table ?? '') && !isTeam(w.op.table));
  const left = said.filter((w) => !isFirst(w.e.facts));
  const plainly = left.find((w) => w.said === 'more' && plainlyMore(r, w, all, ask));
  const at = plainly ?? left.find((w) => w.said === 'more') ?? left.find((w) => w.said === 'unknown');
  return { kind: at ? { more: 'raised', unknown: 'unclear' }[at.said] : 'ordinary', e: at?.e, i: at?.i, sure: plainly ? plainlyMore(r, plainly, all, ask) : null };
};
// What may be somebody's say in who gets here, without being a check of the
// caller: a setting, an invitation, one address, a refusal for a reason that
// is not that the account is there already.
const CHECKS = /^(?:assert|ensure|require|check|verify|validate|guard|authori[sz]e|allow|may|can|is)(?:[A-Z_]|$)/;
const PICKS = /^(?:includes|has|endsWith|startsWith|indexOf|some|every|find|findIndex|get)$/;
const fromCaller = (v) => !!find(v, (w) => !!w.src?.in);
// email === 'a@b.example', KEEPERS.includes(email), /@b\.example$/.test(email):
// some callers and not others. An address that must hold an @ is any address.
const singles = (f) => sidesOf(f).some((v) => !!v.call && fromCaller(v) && (PICKS.test(v.name ?? '') ? !(v.args ?? []).some((a) => /^[@.]$/.test(settled(a).v ?? '')) : /@[\w-]{2,}|\\\.[a-z]{2,}/i.test(String(v.re?.v ?? ''))))
  || !!f.eq && sidesOf(f).some((v) => isStr(v) && v.v) && sidesOf(f).some((v) => v.name !== 'typeof' && !/^content-type$/i.test(v.name ?? '') && fromCaller(v));
const looksUp = (v, table) => !!find(v, (w) => { const q = w.k === 'x' && w.call ? dataOp(w) : null; return !!q && !q.write && (!table || q.table === table); });
// A row that was looked up is no setting, though its connection was opened with one.
const mayStop = (r, { e, i, op }) => r.trace.spent || r.trace.cut
  || [...e.facts].some((f) => isEnvIn(sidesOf(f).filter((v) => !looksUp(v))) || singles(f))
  || accesses(r.trace).some(({ op: q }) => !q.write && (holdsOwnSecret(q) || /invit|allow|setting|config/i.test(q.table ?? '')))
  || refusals(r.trace).some((q) => [401, 403].includes(q.status) && ![...q.e.facts].some((f) => sidesOf(f).some((v) => looksUp(v, op.table))))
  // await mayRegister(email), whose code was not found, or that is named like a check: it may throw.
  || r.trace.events.slice(0, i).some((q) => q.type === 'call' && !dataOp(q.v) && (/^(?:[.~#]|@\/)/.test(specOf(q.v) ?? '') || CHECKS.test(q.v.name ?? '')));
// 'written', or the columns the caller fills as { column, field }: whether a
// list in the project's own text limits those is for the check to look up.
function plainlyMore(r, w, all, ask) {
  if (all.some(({ op }) => isTeam(op.table)) || mayStop(r, w)) return null;
  const facts = [...w.e.facts, ...refusals(r.trace).flatMap((q) => [...q.e.facts])];
  const limited = (v, own = []) => [...facts, ...own ?? []].some((f) => sidesOf(f).some((s) => s !== v && !!find(s, (q) => q === v || !!q.src && q.src.in === v.src?.in && q.src.path.join('.') === v.src.path.join('.')) && (f.eq || !s.src)));
  const listed = (column) => { const d = settled(w.op.declares?.args?.[1] ?? con0); const c = d.name === 'Schema' ? settled(d.args?.[0] ?? con0) : d; const at = c.k === 'obj' ? c.props.get(column) : null; return !!at && !!find(at, (q) => /enum/i.test(q.name ?? '') || q.k === 'obj' && q.props.has('enum')) || !!w.op.declares?.args?.[2]; };
  return surely(w.op, { ...ask, limited, listed });
}
// The first account is somebody's to make, and after it nobody gets here.
// So with the first admin: a role written in the code, and no name or address
// looked up to see whether it is taken.
const ofAdmins = (op) => { const by = pickedBy(op); return !by.length ? !picksSome(op) && !/\bwhere\b/i.test(op.sql ?? '') : by.every(([k, s]) => carries(k ?? '') && s) && !filters(op).some(hasInput); };
const isFirst = (facts) => [...facts].some((f) => nobodyYet(f) || nobodyYet(f, ofAdmins));
export const signUp = (r, routes) => signUpOf(r, routes)?.kind ?? null;

export const SESSION = /sess|token|auth|jwt|user|sid|login/i;
// Kept by a visitor nobody knows yet, on the way to a sign-in.
export const NO_SESSION = /csrf|xsrf|state|nonce|challenge|verifier|approved/i;
// Where a route makes a session.
export const signsIn = (events) => events.find((e) => (e.own || e.mine) && (e.type === 'cookie' ? !e.gone && SESSION.test(e.name?.v ?? '') && !NO_SESSION.test(e.name?.v ?? '') : e.type === 'call' && (/^sign(?:JWT|Token|Async)?$/i.test(e.v.name ?? '') || /^(?:insert|create|save|put|set)/i.test(dataOp(e.v)?.verb ?? '') && /sessions?$/i.test(dataOp(e.v).table ?? ''))));

// Whether a fact says that what was sent carries a signature made with a
// secret the app shares with whoever sent it. A digest anyone can make is
// none, and the token of a signed-in caller signs no payment.
const LOGIN = /session|jwt|token|auth|user|password|otp|captcha|turnstile|email/i;
const LOGIN_SPEC = /jwt|jsonwebtoken|^jose|paseto|clerk|firebase|better-auth|google-auth|cognito|supabase|captcha|turnstile/;
const SIGNS = /signature|webhook|verify|^constructEvent(?:Async)?$|^unmarshal$|^validateEvent$|^validatePaymentVerification$/i;
const signs = (v) => SIGNS.test(v?.name ?? '') && !LOGIN.test(v.name) && !LOGIN_SPEC.test(specOf(v) ?? '');
export const signedBy = once((f) => {
  if (f.is === 'auth') return !!f.by && (signs(f.by) || /^(?:webhooks?|signature|svix|wh)$/i.test(chain(f.by).at(-2)?.name ?? ''));
  if (!f.t) return false;
  const sides = f.eq ?? (f.v ? [f.v] : []);
  if (sides.some((v) => find(v, (w) => !!w.call && /digest|hmac|sign|timingSafeEqual|verify/i.test(w.name ?? '') && !LOGIN_SPEC.test(specOf(w) ?? '')) && find(v, (w) => w.src?.in === 'body') && isEnvIn(sides))) return true;
  return !!f.v?.call && signs(f.v) && proves(f.v);
});
// The fields of a body a signature is made over, as 'body:a.b', or null for
// the whole of it: what else the body holds, whoever sent it wrote.
export function signedOver(f) {
  const over = new Set();
  let whole = false;
  for (const v of f.eq ?? (f.v ? [f.v] : [])) find(v, (w) => { if (w.name === 'update' && w.call) for (const a of w.args ?? []) find(a, (q) => { if (q.src?.in === 'body') { if (q.src.path.length) over.add(`body:${q.src.path.join('.')}`); else whole = true; } return false; }, (q) => !!q.src); return false; });
  return whole || !over.size ? null : over;
}
// A name says what a function is for, and not what it was given: it checks
// a signature where it is given a secret or belongs to a client made with
// one, or is a payment or webhook package's own.
const proves = (v) => !v.missing && (/stripe|svix|webhook|paddle|lemon|polar|razorpay|paypal|square|adyen|braintree|mollie|octokit|twilio|x402|coinbase|creem|dodo|standard/i.test(specOf(v) ?? '') || chain(v).some((l) => (l.args ?? []).some((a) => isEnvIn([a]))));
export const saysSigned = (f) => !!f.t && !!f.v?.call && signs(f.v) && !signedBy(f);
const isEnvIn = (sides) => sides.some((v) => !!find(v, (w) => !!w.env || /^(?:createHmac|importKey)$/.test(w.name ?? '')));

const LIMIT_WORD = /(?:rate|request|usage|login|attempts?|api|ip)_?limit|limiter|limit_?(?:er|s|check|by|requests|rate|exceeded|reached)?$|throttle|slow_?down|quota/i;
// flung: what an error held as it was thrown, for one whose making was undone
// with the block that threw it.
const heldBy = (v, k) => v.props?.get?.(k) ?? v.flung?.get(k);
const REFUSES = (e) => (e.type === 'respond' && e.v.status?.k === 'c' ? e.v.status.v : e.type === 'throw' ? e.v.status ?? ['status', 'statusCode', 'httpStatus'].map((k) => heldBy(e.v, k)).find((q) => q?.k === 'c' && typeof q.v === 'number')?.v ?? 500 : null);
// Every fact that holds at any event of a trace, once: events share most.
export const factsIn = (trace) => trace.every ??= [...new Set(trace.events.flatMap((e) => [...e.facts]))];
// i is where the answer was made: a helper's is handed back, and sent, later.
// throw err, where err is what a limiter's refusal threw or something else.
const eachThrown = (e) => (e.type === 'throw' && e.v?.k === 'any' ? e.v.alts.map((a) => ({ ...e, v: a.v, facts: union(e.facts, a.facts) })) : [e]);
export const refusals = (trace) => trace.refusals ??= trace.events.flatMap((e, i) => eachThrown(e).map((w) => ({ e: w, i: Math.min(i, (w.v?.seq ?? i + 1) - 0.5, (w.v?.flungAt ?? i + 1) - 0.5), status: REFUSES(w) }))).filter((r) => r.status >= 400 && !r.e.adrift);

// Thrown where the project's own code catches it and answers: { lost } where
// that code goes on instead, and at which event.
const caughtThrows = (trace) => {
  if (!trace.caughtThrows || trace.caughtThrows.of !== trace.raised?.length) {
    const known = new Set(refusals(trace).map((r) => r.e.v));
    const list = (trace.raised ?? []).filter((r) => !known.has(r.v)).map((r) => { const e = { type: 'throw', v: r.v, facts: r.facts, file: r.v.file, line: r.v.line, node: r.node }; return { e, i: r.index - 0.5, status: REFUSES(e), lost: r.lost }; });
    trace.caughtThrows = { of: trace.raised?.length, list };
  }
  return trace.caughtThrows.list;
};
const stops = (r, before) => r.i < before && (r.lost === undefined || before < r.lost);

// A form's own way of turning someone away: back to the page, with a word.
const sentAway = (trace) => trace.events.map((e, i) => ({ e, i: Math.min(i, (e.v?.seq ?? i + 1) - 0.5) })).filter(({ e }) => e.type === 'respond' && e.v.type === 'redirect');
// Tries written down as a list lock nobody out by themselves.
const LOCKS = /fail|attempts?|tries|lock/i;
// payloadLimit() and planLimits() count no requests.
const limits = (name) => LIMIT_WORD.test(name) && !/payload|body|size|length|plan|depth|upload|char|word|text|file|age_?limit/i.test(name);
// A new one for every request is a fresh allowance every time.
const RANDOM = /^(?:newUniqueId|randomUUID|random|nanoid|uuid|uuidv?[147]|v4|v7|ulid|createId|cuid)$/;
// uuid('id'), a column of a table, makes nothing.
export const random = (v) => !!v && v.k === 'any' ? v.alts.every((a) => random(a.v)) : v?.k === 'tpl' ? v.parts.some((p) => typeof p !== 'string' && random(settled(p))) : !!v && !!find(v, (w) => w.k === 'x' && RANDOM.test(w.name ?? '') && !hasInput(w) && !DB.test(specOf(w) ?? ''));
const TAKES = /^(?:limit|consume|check|hit|take|isAllowed|allow|increment|incr|tryAcquire|acquire|attempt|removeTokens|tryRemoveTokens|get|penalty|fetch|ratelimit|rateLimit|blockUntilReady)$/i;
const LIMITS = /ratelimit|rate-limit|rate-limiter|^limiter$/i;
// `ask:${ip}:${new Date().toISOString()}`: another key at every request.
// The port a caller came from is another one for each connection.
const everNew = (v) => { const q = settled(v); if (find(q, (w) => !!w.anew)) return true; return q.k === 'tpl' ? q.parts.some((p) => typeof p !== 'string' && everNew(p)) : q.k === 'x' && (/^(?:toISOString|getTime|toJSON|valueOf)$/.test(q.name ?? '') && !!find(q, (w) => w.name === 'Date' && !w.args?.length) || q.name === 'now' && !!q.call && !q.args?.length); };
export const anew = (v) => random(v) || !!v && everNew(v);
// One of its own for each request, somewhere among what it is called on.
const never = (w) => scripted(w)?.some(anew) ?? chain(w).some((l) => (l.args ?? []).some((a) => a.k !== 'fn' && a.k !== 'obj' && anew(a)));
// characteristics: ['http.request.headers["x-device-id"]']
function characteristic(v) {
  let name = null;
  find(v, (w) => { if (w.k === 'obj') for (const i of settled(w.props.get('characteristics') ?? con0).items ?? []) name ??= isStr(i) ? i.v.match(/headers\["([^"]+)"\]/)?.[1] ?? null : null; return false; });
  return name && x({ name, src: { in: 'header', path: [name.toLowerCase()] } });
}
// Arcjet only watches unless a rule says LIVE.
const live = (mode) => { const m = settled(mode ?? con0); return m.k === 'any' ? m.alts.some((a) => live(a.v)) : m.k !== 'c' || m.v === 'LIVE'; };
// The call that counts a request against a limit: { v, name, key }, or null.
const counting = once(readLimiter);
const limiterCall = (v) => (v.k !== 'x' || !v.call || v.made ? null : counting(v));
function readLimiter(v) {
  if (dataOp(v) && !v.recv?.env) return null;
  const links = chain(v);
  const last = links.at(-1);
  const spec = specOf(v);
  const shield = /arcjet/.test(spec ?? '') && last.name === 'protect' && !!find(v, (w) => /^(?:fixedWindow|slidingWindow|tokenBucket)$/.test(w.name ?? '') && (w.args ?? []).some((a) => live(settled(a).props?.get('mode'))));
  // consume(ip, 0) takes nothing.
  if (last.name === 'consume' && ((q) => q.k === 'c' && q.v === 0)(settled(last.args?.[1] ?? con0))) return null;
  const known = shield || LIMITS.test(spec ?? '') && /^(?:limit|consume|blockUntilReady|penalty|getRemaining)$/.test(last.name ?? '');
  // A Durable Object kept for one address or one account.
  const own = v.recv?.k === 'x' ? links.flatMap((l) => (/^(?:getByName|idFromName)$/.test(l.name ?? '') ? l.args ?? [] : l.name === 'get' ? (l.args ?? []).filter((a) => a.name === 'idFromName').flatMap((a) => a.args ?? []) : []))[0] : null;
  const gate = !!links[0].v.env && last.name === 'fetch' && !!own && links.slice(0, -1).some((l) => limits(l.name ?? '')) || !!links[0].v.env && last.name === 'fetch' && !!own && !!find(own, (w) => !!w.peer || w.src?.in === 'header' && /ip$|forwarded/.test(w.src.path[0] ?? ''));
  // A binding of Cloudflare's own: env.ANY_NAME.limit({ key }).
  const bound = !!v.recv?.recv?.env && last.name === 'limit';
  const named = !DB.test(spec ?? '') && links.slice(0, -1).some((l) => limits(l.name ?? '') && !(last.name === 'get' && /(?:kv|store|cache|redis|db)$/i.test(l.name))) && TAKES.test(last.name ?? '');
  // buckets.get(ip).take(), the bucket being a class of the app's own.
  const bucket = !spec && TAKES.test(last.name ?? '') && last.name !== 'get' && links.find((l) => l.name === 'get' && l.v.recv?.name === 'Map');
  const plain = !v.recv && limits(v.name ?? '') && !/^get/i.test(v.name ?? '');
  if (!known && !bound && !named && !plain && !gate && !bucket) return null;
  const arg = own ?? (bucket ? bucket.args?.[0] : null) ?? (shield ? characteristic(v) : last.args?.[0]);
  // env.API_LIMITS.get('max_chars'): a setting, the same for everyone.
  if (last.name === 'get' && named && !known && isStr(last.args?.[0])) return null;
  if (anew(arg) || links.some((l) => (l.args ?? []).some((a) => a.k === 'x' && a.name === 'newUniqueId'))) return null;
  return { v, name: links.slice(-2).map((l) => l.name).filter(Boolean).join('.'), key: arg?.k === 'obj' ? arg.props.get('key') ?? arg.props.get('identifier') ?? arg : arg ?? null,
    // Its answer is an object, true whatever it says.
    object: (known || bound) && last.name === 'limit',
    bucket: !!bucket,
    // Taken for a limiter by its name alone: what it counts was not read.
    byName: !known && !bound && !bucket,
    // Looking at a limiter counts nothing.
    looks: LIMITS.test(spec ?? '') && /^(?:get|getRemaining)$/.test(last.name),
    // Made for this one request, it has counted nothing.
    fresh: !!links[0].v.fresh && /Memory/.test(links[0].v.name ?? ''), throws: last.name === 'consume' };
}
// The limiter calls of a trace: [{ e, key, name }].
export function limiterCalls(trace) {
  trace.limits ??= trace.events.flatMap((e, i) => { const c = e.type === 'call' && limiterCall(e.v); return c ? [{ e, i, ...c }] : []; });
  return trace.limits;
}

const sidesOf = (f) => (f.eq ?? [f.v]).filter(Boolean).map(settled);
const OPENLY = (f) => (f.v || f.eq ? !sidesOf(f).some((v) => find(v, isInput, opaque)) : true);
// Told before any request came: what a look-up says of the caller is not.
const CONFIG = once((f) => !f.path && (f.is === 'cors' || f.is === 'headers' || f.is === 'bodylimit' || (f.v || f.eq ? !sidesOf(f).some((v) => find(v, (w) => isInput(w) || !!w.cred || w.k === 'x' && !!w.verified)) : true)));
// What a fact says of a limiter's answer: the limiter, or null.
const asksLimiter = reaches((q) => !!limiterCall(q));
function askedOf(f) {
  for (const v of sidesOf(f)) {
    if (!asksLimiter(v)) continue;
    const w = find(v, (q) => !!limiterCall(q), (q) => opaque(q) && !!limiterCall(q));
    if (!w) continue;
    const c = limiterCall(w);
    // Upstash's remaining is never below 0.
    const [a, b] = f.v?.op && /upstash/.test(specOf(w) ?? '') ? f.v.op === '<' ? f.v.deps : f.v.op === '>' ? [f.v.deps[1], f.v.deps[0]] : [] : [];
    if (a?.name === 'remaining' && b?.k === 'c' && b.v <= 0) continue;
    if (!c.fresh && !(c.object && (v === w || v.k === 'x' && (v.not || v.name === 'status') && v.deps?.[0] === w))) return c;
  }
  return null;
}
const COUNT = /(?<!ac|dis)count(?!r)|attempt|tries|(?:^|_)hits?$|^n$|^num|used|usage|quota|remaining|(?:^|_)tokens?_?(?:left|used)?$|requests|credits|balance|rate_?limit|throttle|failed|failures|total_?(?:requests|used|count|calls|messages|sent)/i;
const ORDER = /^[<>]=?$/;
// What is left of an allowance, as against what was used of it.
const LEFT = /credits|balance|remaining|left|quota|allowance|tokens/i;
const SPENDS = /spend|take|deduct|consume|charge|debit|decr|use|record|track|incr|count|log|bill/i;
const bound = (f, i) => { const under = (f.v.op[0] === '<') === (i === 0); return under === f.t ? 'under' : 'over'; };
// How many rows a write changed counts no requests.
// Nor does how long a text is, or how many seats were sold.
const ofChange = (w) => /^(?:word|char(?:acter)?|page|line|view|like|comment|follower|member|seat|guest)s?_?(?:counts?|used|taken|sold)$/i.test(w.name ?? '') || /updated|deleted|inserted|affected|changed|modified|matched/i.test(w.name ?? '');
// How many of a thing's own rows there are, with no time and no caller in the
// question: a full chat, and the next one is empty.
const caps = (op) => !op.write && !op.keyed && /count/i.test(`${op.sql ?? ''} ${op.call ?? ''} ${op.verb ?? ''}`) && !timed(op) && filters(op).some((v) => find(v, (w) => w.src?.in === 'param')) && !/user|account|owner|member|customer|_ip\b|\bip\b|mail|created_?by|sender/i.test(op.sql ? op.sql.replace(/^[\s\S]*?\bwhere\b/i, '') : (op.columns ?? []).join(' '));
const ADDS = /^(?:incr\w*|hincr\w*|decr\w*|put|set\w*|hset\w*|eval\w*|zadd|[lr]push|update\w*|write\w*|multi|pipeline)$/i;
// .select((eb) => eb.fn.countAll().as('n')): what its callback asks for.
const countsIn = (fn, trace) => trace.events.some((e) => e.type === 'call' && /^count/.test(e.v.name ?? '') && e.file === fn.file && e.line >= fn.node?.loc.start.line && e.line <= fn.node.loc.end.line);
// Counted where kind is 'question', and written down as kind: 'ask'.
const otherKind = (read, write) => {
  const flat = (k) => k.replace(/_/g, '').toLowerCase();
  const asked = new Map();
  for (const v of filters(read)) find(v, (w) => {
    const col = w.k === 'x' && w.name === 'eq' && w.args?.length === 2 ? settled(w.args[0]) : null;
    const named = col && !col.call && col.name;
    if (named && settled(w.args[1]).k === 'c') asked.set(flat(named), settled(w.args[1]).v);
    if (w.k === 'obj') for (const [k, q] of w.props) if (settled(q).k === 'c') asked.set(flat(k), settled(q).v);
    return w.k === 'x' && /^(?:or|not)$/.test(w.name ?? '');
  });
  const rows = write.rows.map(settled).filter((r) => r.k === 'obj');
  return rows.length > 0 && rows.every((o) => [...o.props].some(([k, w]) => { const q = settled(w); return q.k === 'c' && q.v !== undefined && asked.has(flat(k)) && asked.get(flat(k)) !== q.v; }));
};
// A count that is read by its key and that nothing on a good request's way
// adds to: strikes for breaking the rules, or a number kept by nobody.
// 'idle' where nothing in the project ever adds to it, 'never' where nothing on
// this route was seen to.
const alikeKeys = (a, b) => { const plain = (k) => k.replace(/\$?\{[^}]*\}/g, '*').split('*').filter(Boolean); const [p, q] = [plain(a), plain(b)]; return !p.length || !q.length || p.join() === q.join(); };
// SET n = n, SET n = 1, or a SET that leaves n out: held to a number that stays.
const unmoved = (op, name) => {
  const [, set] = /\bset\b((?:(?!\bset\b)[\s\S])*?)(?:\bwhere\b|\breturning\b|$)/i.exec(op.sql ?? '') ?? [];
  if (!set) return false;
  const to = new RegExp(`(?:^|[\\s,."'\`])${name.replace(/\W/g, '\\W')}["'\`]?\\s*=\\s*([^,]*)`, 'i').exec(set)?.[1].trim();
  return to === undefined ? !/[$?*{(]\s*$|\?\?/.test(set.trim()) : new RegExp(`^(?:\\d+|(?:["'\`]?\\w+["'\`]?\\.)?["'\`]?${name.replace(/\W/g, '\\W')}["'\`]?)$`, 'i').test(to);
};
// The number of WHERE n < 20.
const heldTo = (sql) => [.../\bwhere\b([\s\S]*)$/i.exec(sql ?? '')?.[1].matchAll(/(\w+)["'`]?\s*[<>]=?\s*(?:[\d?$:@]|now\(|\w+\b(?!\s*\())/g) ?? []].map((m) => m[1]).filter((n) => COUNT.test(n) || SENT_AT.test(n));
// Which way a write moves a number: 'up', 'down', 'still' where it is put back
// or set to a word of the code's own, or 'some' where that could not be told.
const plainly = (text, name) => { const m = new RegExp(`^\\W*(?:\\w+\\W+)*?${name.replace(/\W/g, '\\W')}\\W*?\\s*([-+])\\s*(0\\b(?!\\.))?`, 'i').exec(text); return !m ? null : m[2] ? 'still' : m[1] === '+' ? 'up' : 'down'; };
function wayOf(value, name, by = null, depth = 0) {
  const v = settled(value);
  if (/^\$?(?:inc|increment|decrement)$/.test(by ?? '')) return v.k === 'c' && typeof v.v === 'number' ? (v.v === 0 ? 'still' : (v.v > 0) === !/dec/.test(by) ? 'up' : 'down') : /dec/.test(by) ? 'down' : 'up';
  if (v.k === 'c') return 'still';
  if (v.k === 'any' && depth < 4) { const all = new Set(v.alts.map((a) => wayOf(a.v, name, null, depth + 1)).filter((w) => w !== 'still')); return all.size === 1 ? [...all][0] : all.size ? 'some' : 'still'; }
  if (v.k === 'obj') { const [k, w] = [...v.props].find(([q]) => /^\$?(?:inc|increment|decrement|set)$/.test(q)) ?? []; return !k ? 'some' : /set/.test(k) ? wayOf(w, name, null, depth + 1) : wayOf(w, name, k); }
  // eb('credits', '-', 1), sql`${crew.credits} - 1`, row.credits - 1
  const args = (v.args ?? []).map(settled);
  if (args.length === 3 && isStr(args[1]) && /^[-+]$/.test(args[1].v)) return args[2].k === 'c' && Number(args[2].v) === 0 ? 'still' : args[1].v === '+' ? 'up' : 'down';
  if (/^[-+]$/.test(v.op ?? '') && v.deps?.length === 2) { const by1 = settled(v.deps[1]); return by1.k === 'c' && by1.v === 0 ? 'still' : v.op === '+' ? 'up' : 'down'; }
  const tpl = v.k === 'tpl' ? v : args.find((a) => a.k === 'tpl');
  if (tpl) { const text = tpl.parts.map((q) => (typeof q === 'string' ? q : ` ${settled(q).name ?? 'x'} `)).join(''); return plainly(text, name) ?? (text.replace(/[\W_]/g, '').toLowerCase() === name.replace(/_/g, '').toLowerCase() ? 'still' : 'some'); }
  if (args.length === 1 && isStr(args[0])) return plainly(args[0].v, name) ?? 'some';
  // Put back as it was read.
  return v.name === name && !!v.recv && !v.call ? 'still' : 'some';
}
const flatly = (n) => String(n).replace(/[\W_]/g, '').toLowerCase();
// How this one write moves a column: [] where it leaves it alone.
function movesOf(op, name) {
  if (op.sql) {
    const out = [];
    for (const [, set] of op.sql.matchAll(/\bset\b((?:(?!\bset\b)[\s\S])*?)(?:\bwhere\b|\breturning\b|$)/gi)) {
      const mine = set.split(/,(?![^(]*\))/).map((q) => q.match(/^\s*(?:["'`]?\w+["'`]?\.)?["'`]?(\w+)["'`]?\s*=\s*([\s\S]*)$/)).filter((m) => m && flatly(m[1]) === flatly(name));
      for (const [, col, to] of mine) out.push(/^(?:null|false|true|-?\d+)\s*;?$/i.test(to.trim()) || unmoved({ sql: `set ${col} = ${to}` }, col) ? 'still' : plainly(to, col) ?? 'some');
      if (!mine.length && /[$?*{(]\s*$|\?\?/.test(set.trim()) && !/=/.test(set)) out.push('some');
    }
    if (!out.length && /^\s*insert\b/i.test(op.sql) && new RegExp(`\\b${name}\\b`, 'i').test(op.sql.replace(/\breturning\b[\s\S]*$/i, ''))) out.push('some');
    return out;
  }
  const out = [];
  // { $inc: { credits: -1 } }, which is no row that holds a -1.
  for (const l of op.links) for (const a of l.args ?? []) { const o = settled(a); const inc = o.k === 'obj' && o.props.has('$inc') ? settled(o.props.get('$inc')) : null; if (inc?.k === 'obj') for (const [k, w] of inc.props) if (flatly(k) === flatly(name)) out.push(wayOf(w, name, '$inc')); }
  if (out.length) return out;
  const open = (o, by, depth) => { for (const [k, w] of o.props) { if (flatly(k) === flatly(name)) out.push(wayOf(w, name, by)); else if (depth < 4 && (/^\$/.test(k) || /^(?:data|set|update|create|values?|fields|attributes)$/i.test(k)) && settled(w).k === 'obj') open(settled(w), k, depth + 1); } if (o.spread?.length || o.open) out.push('some'); };
  for (const q of op.rows) { const o = settled(q); if (o.call && /(?:table|collection|model)$/i.test(o.name ?? '')) continue; if (o.k === 'obj') open(o, null, 0); else if (o.k !== 'c') { const n = find(o, (w) => w.name === name || isStr(w) && w.v === name); if (n || o.missing || /^(?:save|persist|merge|flush)/i.test(op.verb)) out.push('some'); } }
  // increment({ id }, 'credits', 1), .decrement('credits')
  for (const l of op.links) if (/^(?:incr|decr)ement$/i.test(l.name ?? '') && (l.args ?? []).some((a) => !!find(a, (w) => isStr(w) && flatly(w.v) === flatly(name) || w.k === 'obj' && [...w.props.keys()].some((k) => flatly(k) === flatly(name))))) out.push(/^incr/i.test(l.name) ? 'up' : 'down');
  if (!op.rows.length && /^(?:save|persist|flush)/i.test(op.verb ?? '')) out.push('some');
  return out;
}
// me.credits -= 1, me.save(): a save by itself says nothing of what was changed.
function movesIn(trace, op, name) {
  if (op.sql || op.rows.length || !/^(?:save|persist|flush)/i.test(op.verb ?? '')) return movesOf(op, name);
  const set = trace.events.filter((e) => e.type === 'field' && typeof e.key === 'string' && flatly(e.key) === flatly(name));
  if (set.length) return set.map((e) => wayOf(e.v, name));
  // me.set('credits', n), spend(me), me[key] = n
  const row = (v) => !!find(v, (w) => isStr(w) && flatly(w.v) === flatly(name) || !!w.call && !!dataOp(w) && !dataOp(w).write);
  return trace.events.some((e) => e.type === 'field' && (typeof e.key !== 'string' || e.key === 'spread') || e.type === 'call' && (e.v.args ?? []).some(row)) ? ['some'] : [];
}
// The same of all that this route does: what a call that was not read does to
// it, only its name says.
const movedHere = (trace, table, name) => operations(trace).flatMap(({ e, op }) => (op ? (op.write && (!table || !op.table || singularly(op.table) === singularly(table)) ? movesIn(trace, op, name) : []) : SPENDS.test(e.v.name ?? '') ? ['some'] : []));
const singularly = (t) => t.replace(/s$/, '');
const sameAs = (v, w, depth = 0) => { const o = settled(v); return o === w || o.k === 'c' || depth < 6 && (o.k === 'any' ? o.alts.every((a) => sameAs(a.v, w, depth + 1)) : ['??', '||'].includes(o.op) && (o.deps ?? []).every((q) => sameAs(q, w, depth + 1))); };
const starving = new WeakMap();
// hits.get(names.get(sent)?.id ?? sent): names is asked who it is, and holds no
// count that somebody would have to add to.
const inItsKey = (w, whole) => !!w.store && !!whole && !!find(whole, (q) => q !== w && !!q.store && q.name === 'get' && (q.args ?? []).some((a) => !!find(a, (z) => z === w)));
function starved(w, trace, whole = null, most = null) {
  if (inItsKey(w, whole)) return null;
  if (!trace) return starves(w, trace, whole, most);
  let of = starving.get(trace);
  if (!of) starving.set(trace, of = new Map());
  let had = of.get(w);
  if (!had) of.set(w, had = []);
  let one = had.find((q) => q.whole === whole && q.most === most);
  if (!one) had.push(one = { whole, most, says: starves(w, trace, whole, most) });
  return one.says;
}
function starves(w, trace, whole, most) {
  if (trace && givenBack(w, trace)) return 'idle';
  // redis.multi().get(key).expire(key, 60).exec(): it reads what nobody adds to.
  const together = trace && w.name === 'exec' ? chain(w).filter((l) => l.args) : [];
  if (together.some((l) => /^(?:multi|pipeline)$/.test(l.name ?? '') && !l.args.length) && together.length > 2 && !together.some((l) => ADDS.test(l.name ?? '') && !/^(?:multi|pipeline)$/.test(l.name) || /^(?:z|s|h|x)?add$|^call$|^append$|^publish$/i.test(l.name ?? ''))) return 'never';
  const kept = w.store && w.name === 'get' && w.recv?.store;
  // hits.get([ip, path]): a list made just now is the key of nothing.
  // if (row.n >= 10), where n is set to 1 and never raised.
  const held = kept && whole && trace?.adds && find(whole, (q) => q.k === 'x' && !q.call && !!q.name && q.recv === w && !/^(?:length|size)$/.test(q.name));
  if (held && !trace.adds(null, held.name)) return 'idle';
  // Started at 1 on this route, and raised on another.
  const puts = held ? trace.events.filter((e) => e.type === 'kept' || e.type === 'field') : [];
  const put = (e) => { const o = settled(e.type === 'field' ? e.v : e.v.args?.[0] ?? con0); return e.type === 'field' ? (e.key === held.name ? o : null) : o.k === 'obj' ? (o.props.has(held.name) ? settled(o.props.get(held.name)) : null) : o; };
  if (held && kept.born < trace.at && puts.every((e) => !put(e))) return 'never';
  if (puts.some((e) => put(e)?.k === 'c') && puts.every((e) => { const o = put(e); return !o || o.k === 'c'; })) return 'never';
  // hits.get(ip).length >= 10, and nothing here puts one more in the list.
  const long = kept && whole && trace && find(whole, (q) => q.k === 'x' && /^(?:length|size)$/.test(q.name ?? '') && !!q.recv && !!find(q.recv, (o) => o === w));
  if (long && !trace.events.some((e) => ['call', 'kept'].includes(e.type) && (/^(?:push|unshift|splice|concat|add|set)$/.test(e.v.name ?? '') && (e.type === 'call' || e.v.name !== 'set' || !!find(e.v.args[0], (q) => q.k === 'arr' && (q.items.length > 0 || q.open) || q.name === 'concat'))))) return 'never';
  if (kept) return trace && kept.born < trace.at && (!kept.filled || ['arr', 'obj'].includes(settled(w.args?.[0] ?? con0).k)) ? 'idle' : false;
  // pexpire(key, 60): forgotten in 60 milliseconds.
  if (trace?.events.some((e) => e.type === 'call' && e.v.name === 'pexpire' && ((q) => q.k === 'c' && q.v < 1000)(settled(e.v.args?.[1] ?? con0)) && idOf(settled(e.v.args[0])) === idOf(settled(w.args?.[0] ?? con0)))) return 'idle';
  // A script that reads the count and adds nothing to it.
  const script = /^eval$/i.test(w.name ?? '') && isStr(settled(w.args?.[0] ?? con0)) ? settled(w.args[0]).v : null;
  if (script && /\bcall\(/.test(script) && !/\bcall\(\s*['"](?:h?(?:incr|decr)\w*|set\w*|hset\w*|hmset|zadd|[lr]push\w*|sadd|append|pfadd|xadd|bf\.\w+|cl\.\w+)/i.test(script)) return 'never';
  const op = whole && dataOp(w);
  if (op?.write && !op.sql) { const n = find(whole, (q) => q.k === 'x' && !q.call && COUNT.test(q.name ?? '') && !!q.recv && chain(q).some((l) => l.v === w)); const ways = n ? movesOf(op, n.name) : []; if (ways.length && ways.every((m) => m === 'still')) return 'never'; }
  if (op?.write && op.sql) { const read = settled(whole); const n = find(whole, (q) => q.k === 'x' && !q.call && COUNT.test(q.name ?? '') && !!q.recv && chain(q).some((l) => l.v === w)) ?? read; if (n.name && COUNT.test(n.name) && unmoved(op, n.name)) return 'never'; }
  if (op && !op.write && !op.keyed && op.table && trace?.adds) {
    const rows = /count/i.test(`${op.call ?? ''} ${op.sql ?? ''}`) || op.links.some((l) => l.name === 'select' && l.args?.some((a) => (a.k === 'fn' ? countsIn(a, trace) : a.k === 'obj' && a.props.has('count') ? true : !!find(a, (q) => !!q.call && /^count/.test(q.name ?? '')))));
    if (rows) {
      if (!trace.adds(op.table)) return 'idle';
      const here = operations(trace).filter((q) => q.op?.write && q.op.table === op.table && !otherKind(op, q.op));
      if (!here.length) return trace.events.some((e) => e.type === 'call' && !dataOp(e.v) && !!e.v.missing && SPENDS.test(e.v.name ?? '')) ? false : 'never';
      const good = answers(trace).filter((a) => !refusesWith(a.v.status));
      // Added only where the request asks for it to be.
      return good.length > 0 && here.every(({ e }) => [...e.facts].some((q) => !CONFIG(q) && (q.v || q.eq) && !OPENLY(q) && good.some((a) => a.facts.has?.(q.key) === false)));
    }
    const column = find(whole, (q) => q.k === 'x' && !q.call && !!q.name && !/^\d+$|^(?:rows|data|length|\[\])$/.test(q.name) && !!q.recv && chain(q).some((l) => l.v === w) && [w, '0', 'rows', 'data', '[]'].includes(q.recv === w ? w : q.recv.name));
    if (column && COUNT.test(column.name)) return !trace.adds(op.table, column.name) ? 'idle' : movedHere(trace, op.table, column.name).some((m) => m !== 'still') ? false : 'never';
    if (column) return false;
  }
  // (await tx.get(ref)).data().n, and no write to anything after it.
  if (trace && op && !op.write && !op.table && chain(w).some((l) => l.name === 'get') && !trace.events.some((e) => e.type === 'call' && (dataOp(e.v)?.write || !!e.v.missing || ADDS.test(e.v.name ?? '') || SPENDS.test(e.v.name ?? '')))) return 'never';
  const [top] = chain(w);
  // A Map in memory is changed in ways that are no calls.
  if (!trace || !/^(?:get|hget|mget)$/.test(w.name ?? '') || !top.v.env && !specOf(w) || (w.args ?? []).some((a) => /^(?:idFromName|idFromString|newUniqueId)$/.test(a.name ?? ''))) return false;
  const store = (v) => { const l = chain(v); return l[0].v.env ? l[1]?.name ?? '' : l[0].v; };
  const adds = trace.events.filter((e) => e.type === 'call' && ADDS.test(e.v.name ?? '') && chain(e.v).length > 1 && (store(e.v) === store(w) || !!top.v.ext && chain(e.v)[0].v.ext?.spec === top.v.ext.spec));
  if (!adds.length) return 'never';
  // put('n', n), as it was read.
  // put(key, String(count++), { expirationTtl: 60 }) keeps what count was before.
  const unraised = (v) => !!v && !!find(v, (q) => q === w) && !find(v, (q) => q !== w && (!!q.op || ['obj', 'arr'].includes(q.k) || !!q.call && !/^(?:String|Number|parseInt|parseFloat|toString)$/.test(q.name ?? '')), (q) => q === w);
  if (adds.every((e) => /^(?:put|set)$/.test(e.v.name ?? '') && (e.v.args?.length === 2 && sameAs(e.v.args[1], w) || unraised(e.v.args?.[1])))) return 'never';
  // put(key, '1') where ten are allowed: it never gets there.
  if (typeof most === 'number' && adds.every((e) => /^(?:put|set|setex)$/.test(e.v.name ?? '') && ((q) => q?.k === 'c' && q.v !== '' && Number(q.v) < most)(settled(e.v.args?.[e.v.name === 'setex' ? 2 : 1] ?? con0)))) return 'idle';
  // Read as ratelimit:<ip> and added to as rate-limit:<ip>.
  const key = shape(w.args?.[0]);
  const keyed = adds.map((e) => (/^(?:eval|evalsha|multi|pipeline)/.test(e.v.name) ? null : shape(e.v.args?.[0])));
  if (key && keyed.every((k) => k && !alikeKeys(k, key))) return 'idle';
  const good = answers(trace);
  return good.length > 0 && !adds.some((e) => good.some((a) => [...e.facts].every((f) => CONFIG(f) || a.facts.has?.(f.key) !== false))) && !good.every((a) => refusesWith(a.v.status));
}
// limit: (c) => (c.req.header('x-plan') === 'pro' ? 1_000_000 : 10): what is
// chosen is counted as the highest there is to choose, and ten times as much is
// taken for no limit.
export function widened(v) {
  if (!v?.k || v.k === 'fn') return false;
  const o = settled(v);
  if (o.k !== 'any') return o.k === 'x' && !find(o, (w) => /^(?:min|clamp)$/.test(w.name ?? '') && !!w.call) && !!find(o, (w) => CHOSEN(w) && !w.src.valid, opaque);
  if (!o.alts.some((a) => widened(a.v) || [...a.facts].some((f) => sidesOf(f).some((q) => find(q, CHOSEN, opaque)) && !sidesOf(f).some((q) => find(q, (w) => !!w.env))))) return false;
  const all = o.alts.map((a) => settled(a.v)).map((q) => (q.k === 'c' && typeof q.v === 'number' ? q.v : NaN));
  return !(Math.min(...all) > 0 && Math.max(...all) <= 10 * Math.min(...all));
}
const chosenBy = (at) => `how many are let by before ${at.file ?? 'it'}:${at.line ?? '?'} turns a caller away is for the caller to choose`;
// if (minutesSince(user.link_sent_at) < 10) return 409, and the time is kept.
const SENT_AT = /(?:sent|asked|requested|mailed|emailed|called|used|tried|last\w*)_?at$|^last_?(?:sent|request|used|email|call|attempt)/i;
// How a time moves what it stands in: 1 up with it, -1 down, 0 not there.
function moved(v, at, depth = 0) {
  if (v === at) return 1;
  if (!v || depth > 12) return 0;
  const o = settled(v);
  if (o === at) return 1;
  const inner = [...(o.recv ? [o.recv] : []), ...o.args ?? [], ...o.deps ?? [], ...o.items ?? [], ...(o.k === 'any' ? o.alts.map((a) => a.v) : [])];
  for (const [i, w] of inner.entries()) { const got = moved(w, at, depth + 1); if (got) return o.op === '-' && i === inner.length - 1 && inner.length > 1 || /since|ago|elapsed|differenceIn|^diff$|passed/i.test(o.name ?? '') ? -got : got; }
  return 0;
}
// refused: whether the fact is one of an answer that turns the request away.
function waits(f, trace, refused = false) {
  if (f.v?.deps?.length !== 2 || !f.v.op) return null;
  const at = find(f.v, (w) => SENT_AT.test(w.name ?? '') && !!w.recv && !!find(w.recv, (o) => !!dataOp(o)));
  if (!at || !trace) return null;
  // now - session.used_at > IDLE turns away the one that waited.
  const [a, b] = f.v.deps;
  const up = moved(a, at) || -moved(b, at);
  if (up && ((f.v.op[0] === '>') === f.t === (up > 0)) !== refused) return null;
  const from = dataOp(find(at.recv, (o) => !!dataOp(o)));
  // A row for each has its time from the table, where the code gives it none.
  const kept = operations(trace).some(({ op }) => op?.write && op.table === from.table && (/^(?:insert|create|add)/i.test(op.verb ?? '') && !movesIn(trace, op, at.name).length || movesIn(trace, op, at.name).some((m) => m !== 'still')));
  return { at, from, kept };
}
function cooled(f, trace, refused = false) {
  const { at, from, kept } = waits(f, trace, refused) ?? {};
  const [a, b] = f.v?.deps ?? [];
  return kept ? { key: { k: 'arr', items: from.given }, ...([a, b].some((q) => q && widened(q)) ? { maybe: chosenBy(at), wide: true } : {}) } : null;
}
// How many run at once: taken back when each is done, it holds back nobody who
// waits their turn. One given back only where the work failed still counts.
function givenBack(at, trace) {
  if (!/^(?:incr|increment)$/.test(at.name ?? '') || !at.args?.length) return false;
  const good = answers(trace).filter((a) => !refusesWith(a.v.status));
  return trace.events.some((e) => e.type === 'call' && /^(?:decr|decrement)$/.test(e.v.name ?? '') && idOf(settled(e.v.args?.[0] ?? con0)) === idOf(settled(at.args[0])) && good.some((a) => [...e.facts].every((f) => a.facts.has?.(f.key))));
}
// limiter.delete(ip) after every try, limiter.reward(user) after every answer.
function returned(c, trace, what) {
  if (!c.throws) return false;
  const all = answers(trace).filter((a) => what === 'bad' || !refusesWith(a.v.status));
  return trace.events.some((e, i) => i > c.i && e.type === 'call' && /^(?:delete|reward|reset|resetKey)$/.test(e.v.name ?? '') && e.v.recv === c.v.recv && idOf(settled(e.v.args?.[0] ?? con0)) === idOf(settled(c.v.args?.[0] ?? con0))
    && (what === 'bad' ? all.length > 0 && all.filter((a) => a.v.status?.v !== 429).every((a) => [...e.facts].every((f) => a.facts.has?.(f.key))) : [...e.facts].every((f) => CONFIG(f) || f.t && f.v?.name === 'ok' || all.some((a) => a.facts.has?.(f.key)))));
}
// A number kept for a caller and compared: if (row.n > DAILY). { key } or null.
// What a count is kept under, among all that the call is given: a member put
// in a sorted set has to be new each time, and so has what a script adds.
const keptUnder = (w, op) => scripted(w) ?? op?.given ?? (w.args?.length ? w.args : chain(w).flatMap((l) => l.args ?? []));
function scripted(w) {
  const links = chain(w).filter((l) => l.args);
  const set = links.find((l) => /^z(?:card|count|add|remrangebyscore)$/i.test(l.name ?? ''));
  if (set) return set.args.slice(0, 1);
  const script = links.find((l) => /^eval(?:sha)?$/i.test(l.name ?? ''));
  if (script) { const [, n, ...rest] = script.args; return n?.k === 'c' && typeof n.v === 'number' ? rest.slice(0, n.v) : n?.k === 'arr' ? n.items : script.args; }
  return null;
}
// .limit(50), and turned away where there are more than 50 of them.
// where(gt(createdAt, tomorrow)): there are none.
const inFuture = (w) => !!w.call && /^gte?$/.test(w.name ?? '') && !!find(w.args?.[1] ?? con0, (q) => q.op === '+' && !!q.deps?.some((d) => d.clock || d.name === 'now' && !!d.call));
const outOfReach = (f) => ORDER.test(f.v?.op ?? '') && f.v.deps.some((v, i) => { const most = settled(f.v.deps[1 - i] ?? con0); const w = most.k === 'c' && find(v, (q) => !!q.call && !!dataOp(q)); return !!w && (!!find(w, inFuture) || dataOp(w).links.some((l) => ['limit', 'take'].includes(l.name) && ((q) => q.k === 'c' && (q.v < most.v || q.v === most.v && !f.v.op.includes('=')))(settled(l.args?.[0] ?? con0)))); });
const SCORE = /score|moderat|toxic|similar|confidence|probab/i;
const CHANGED_ROWS = /^(?:changes|rowCount|affectedRows|affected|rowsAffected|matchedCount|modifiedCount|deletedCount|numDeletedRows|numUpdatedRows|count)$/;
// const kept = cache.get(key); if (now > kept.until) look it up; use(kept.value.id):
// a row kept for a while, which says when it was read and counts nothing.
const TIMED = /(?:_at|At|until|expir\w*)$/i;
// What is read off each lookup, gathered once: a long route asks this of every
// refusal, and each answer goes through all it knows.
const readOff = new WeakMap();
function readsOf(trace) {
  let of = readOff.get(trace);
  if (of?.size === trace.events.length) return of.at;
  readOff.set(trace, of = { size: trace.events.length, at: new Map() });
  const from = new Map();
  const lookups = (r) => {
    if (!from.has(r)) { const all = new Set(); find(r, (z) => { if (z.k === 'x' && !z.call && z.recv) { const w = settled(z.recv); if (w.k === 'x' && w.name === 'get') all.add(w); } return false; }); from.set(r, all); }
    return from.get(r);
  };
  for (const f of factsIn(trace)) for (const v of sidesOf(f)) find(v, (q) => { if (q.k === 'x' && !q.call && q.name && q.recv) for (const w of lookups(q.recv)) { if (!of.at.has(w)) of.at.set(w, []); of.at.get(w).push({ q, f }); } return false; });
  return of.at;
}
const keepsARow = (w, trace) => {
  if (w.name !== 'get' || dataOp(w)) return false;
  const read = readsOf(trace).get(w) ?? [];
  return read.some(({ q }) => !/^(?:length|size|\[\]|\d+)$/.test(q.name ?? '') && !COUNT.test(q.name ?? '')) && !read.some(({ q, f }) => ORDER.test(f.v?.op ?? '') && !TIMED.test(q.name ?? '') && !f.v.deps.some((d) => settled(d).k === 'c' && settled(d).v <= 0));
};
function counted(f, trace = null) {
  if (outOfReach(f)) return null;
  const once = spent(f, trace);
  if (once) return once;
  // Math.max(0, 21 - used) === 0
  if (f.eq && f.eq.some((q) => q.k === 'c' && q.v === 0)) { const w = f.eq.find((q) => q.k === 'x' && find(q, (o) => /^(?:incr|incrby|hincrby|increment)$/i.test(o.name ?? '') && !!o.call && !(o.args ?? []).some(anew))); if (w && !f.t) return { key: find(w, (o) => /^(?:incr|incrby|hincrby|increment)$/i.test(o.name ?? '')).args[0] ?? null }; }
  if (!ORDER.test(f.v?.op ?? '')) return null;
  const since = cooled(f, trace);
  if (since) return since;
  for (const [i, v] of (f.v.deps ?? []).entries()) {
    let names = '';
    // A length the request sent, held to a number kept somewhere.
    if (hasInput(f.v.deps[1 - i] ?? v) && !opaque(f.v.deps[1 - i])) continue;
    // None there yet: that a name is free, or a first run, is no allowance.
    // Within a time it is one: nothing sent in the last minute.
    const none = bound(f, i) === 'under' && ((c) => c?.k === 'c' && typeof c.v === 'number' && (c.v < 1 || c.v === 1 && !!f.v.op.includes('=') !== f.t))(settled(f.v.deps[1 - i] ?? v));
    let key = null;
    let dead = false;
    // How sure a model is, or how alike two things are: between 0 and 1.
    const to = settled(f.v.deps[1 - i] ?? v);
    if (to.k === 'c' && typeof to.v === 'number' && !Number.isInteger(to.v) && to.v > 0 && to.v < 1) continue;
    const at = find(v, (w) => {
      if (dead) return false;
      // How long a text of the row is.
      if (w.name === 'length' && w.recv?.k === 'x' && !w.recv.call && !/^(?:rows|data|results?|items|\d+|\[\])$/.test(w.recv.name ?? '') && w.recv.recv) { dead = true; return false; }
      if (SCORE.test(w.name ?? '')) { dead = true; return false; }
      if (w.name && !/_at$|At$/.test(w.name)) names += ` ${w.name}`;
      if (w.k !== 'x' || !w.call || inItsKey(w, v)) return false;
      if (limiterCall(w)?.looks && !(trace && limiterCalls(trace).some((c) => /^(?:consume|penalty|limit)$/.test(c.v.name ?? '')))) return false;
      if (/^(?:last)?indexOf$|^(?:findIndex|search|localeCompare)$/i.test(w.name ?? '')) return false;
      const op = dataOp(w);
      if (!op && !(chain(w)[0].v.env || /^(?:get|incr|increment|hincrby|incrby|eval|evalsha)$/.test(w.name ?? ''))) return false;
      key = keptUnder(w, op);
      // since(now - DAY), asked of a table, is no key.
      if (trace && !!find(v, (q) => !!q.recv && TIMED.test(q.name ?? '')) && keepsARow(w, trace)) { dead = true; return false; }
      if (key.some(op && !op.keyed && !/redis|valkey|keyv|vercel\/kv/i.test(specOf(w) ?? '') ? random : anew) || starved(w, trace, v, to.v) || op && caps(op)) { dead = true; return false; }
      // wrong.length > 0, of what a binding read out of the request.
      if (none && !op && / length\b/.test(names) && !names.split(' ').some((n) => COUNT.test(n))) { dead = true; return false; }
      if (none && op && !op.keyed && (!timed(op) || trace && !refusals(trace).some((r) => [...r.e.facts].some((q) => q.v === f.v && q.t !== f.t)))) return false;
      // if (challenge.expiresAt < now), of a row that was taken out to be used
      // once: when it ends, not how many there were.
      if (op?.write && ORDER.test(f.v.op) && /(?:_at|At)$|expir/i.test(settled(v).name ?? '') && !whileLeft(op)) { dead = true; return false; }
      // How many rows a write that asks for no allowance changed.
      if (op?.write && CHANGED_ROWS.test(names.trim().split(' ')[0]) && !whileLeft(op)) { dead = true; return false; }
      // if (now - kept.at < HOUR) return kept.data: an answer kept, whoever asks.
      if (trace && !op?.write && !names.split(' ').some((n) => COUNT.test(n)) && answers(trace).some((e) => e.facts.has?.(f.key) && !!find(e.v.body ?? con0, (q) => q.recv === w && !COUNT.test(q.name ?? '') && !/_?at$/i.test(q.name ?? '') || q === w))) { dead = true; return false; }
      const kept = op && !op.write && trace && bound(f, i) === 'under' && writes(trace).some((q) => q.op.keyed && q.op.table && q.op.table === op.table);
      return kept || op ? kept || COUNT.test(op.table ?? '') || op.write || (op.columns ?? []).some((c) => names.includes(c) && COUNT.test(c)) || names.split(' ').some((n) => COUNT.test(n)) : true;
    }, (w) => ofChange(w) || w.name === 'fetch' && !w.recv);
    // left = await env.QUOTA.getByName(ip).spend(): asking takes one.
    if (at && !dataOp(at) && chain(at)[0].v.env && SPENDS.test(at.name ?? '')) return { key: { k: 'arr', items: key }, maybe: `${at.name}(), at ${at.file}:${at.line}, is named for an allowance, and what it counts could not be read` };
    // At least one of something they have, or of an allowance nothing takes from.
    if (at && trace && bound(f, i) === 'over' && (!LEFT.test(names) || !operations(trace).some(({ e, op }) => (op ? op.write : SPENDS.test(e.v.name ?? ''))))) continue;
    // Topped up, and never taken from.
    const of = at && trace && dataOp(at);
    const column = of && !of.write && of.table && find(v, (q) => q.k === 'x' && !q.call && COUNT.test(q.name ?? '') && !!q.recv && chain(q).some((l) => l.v === at));
    if (column) { const ways = movedHere(trace, of.table, column.name).filter((m) => m !== 'still'); if (ways.length && ways.every((m) => m === (bound(f, i) === 'over' ? 'up' : 'down'))) continue; }
    if (at) return { key: { k: 'arr', items: key }, ...(widened(f.v.deps[1 - i]) ? { maybe: chosenBy(at), wide: true } : {}) };
  }
  return null;
}
// A write that goes through only while there is some of it left, or once in a
// while: UPDATE ... WHERE credits > 0, SET key NX EX.
// The dates a table is declared with are asked for by nobody.
const declares = (w) => !!w.call && /(?:[a-z]Table|^table|createTable)$/.test(w.name ?? '');
const timed = (op) => /_at\b|At\b|\bnow\b|date|time|since|window|interval|expires|day|hour|minute/i.test(op.sql ?? '') || op.given.some((g) => !!find(g, (w) => w.k === 'obj' ? [...w.props.keys()].some((k) => /_at$|At$|date|time|day|window/i.test(k)) : /_at$|At$|^now$|Date|time/.test(w.name ?? ''), declares));
const WHILE = /\bwhere\b[\s\S]*(?:(?:credits|balance|quota|tokens|remaining|usage|count|used|requests)\w*["`]?\s*[<>]|_at["`]?\s*<|<\s*now)/i;
// { updatedAt: { lte: body.readAt } }: the row as it was seen, not a wait.
const spans = (o, depth = 0) => o?.k === 'obj' && depth < 4 && [...o.props].some(([k, w]) => { const q = settled(w); return q.k === 'obj' && (COUNT.test(k) || /At$|_at$/.test(k) && !/^(?:expires|valid|trial|subscri|publish|schedul|releas|available|visible|period|deleted|revoked|renews|ends|starts)/i.test(k)) && [...q.props].some(([p, z]) => /^\$?(?:gte?|lte?)$/.test(p) && !hasInput(z)) || spans(q, depth + 1); });
// .where(gt(users.credits, 0)), .where('credits', '>', 0)
const countName = (v) => COUNT.test(isStr(v) ? v.v.split('.').at(-1) : v?.name ?? '');
const overLeft = (l) => (l.args?.length === 3 && isStr(l.args[1]) && ORDER.test(l.args[1].v) || l.args?.length === 2 && /^(?:gte?|lte?)$/.test(l.name ?? '')) && countName(l.args[0]) && !hasInput(l.args.at(-1));
const whileLeft = (op) => asksLeft(op) && !idles(op);
// ... WHERE credits > 0, where credits stay as they were.
const idles = (op) => !op.sql && ((rows) => rows.length > 0 && rows.every((q) => { const o = settled(q); return o.k === 'obj' && !o.spread?.length && !o.open; }))(op.rows.filter((q) => !declares(settled(q)))) && ((names) => names.length > 0 && names.every((n) => { const ways = movesOf(op, n); return ways.length ? ways.every((m) => m === 'still') : !op.rows.some((q) => [...settled(q).props?.keys() ?? []].some((k) => COUNT.test(k) || /_at$|At$|date|day/i.test(k))); }))(leftIn(op));
const leftIn = (op) => { const out = []; const over = (l) => { if (overLeft(l)) out.push(((v) => (isStr(v) ? v.v.split('.').at(-1) : v.name))(settled(l.args[0]))); }; for (const g of op.given) spansIn(settled(g), out); for (const l of op.links) { over(l); if (/where|and/i.test(l.name ?? '')) for (const a of l.args ?? []) find(a, (w) => { if (w.call) over(w); return false; }); } return out.filter((n) => COUNT.test(n ?? '')); };
const spansIn = (o, out, depth = 0) => { if (o?.k === 'obj' && depth < 5) for (const [k, w] of o.props) { const q = settled(w); if (q.k !== 'obj') continue; if (COUNT.test(k) && [...q.props].some(([p]) => /^\$?(?:gte?|lte?)$/.test(p))) out.push(k); else spansIn(q, out, depth + 1); } };
const asksLeft = (op) => (op.sql ? WHILE.test(op.sql) : op.given.some((g) => spans(settled(g))) || op.links.some((l) => overLeft(l) || /where|and/i.test(l.name ?? '') && (l.args ?? []).some((a) => !!find(a, (w) => !!w.call && overLeft(w)))));
// One row for each day, where a second is refused by the database.
const PERIOD = /^(?:day|date|period|window|hour|week|month)(?:_?key)?$/i;
const onePer = (op) => /^(?:insert|create)/i.test(op.verb) && !op.links.some((l) => /conflict|duplicate/i.test(l.name ?? '')) && op.rows.some((r) => { const o = settled(r); return o.k === 'obj' && [...o.props.keys()].some((k) => PERIOD.test(k)); });
function spent(f, trace = null) {
  const got = found(f);
  const v = got ?? (f.t ? (f.eq ? f.eq.find((s) => s.k === 'x') : f.v) : null);
  if (!v) return null;
  // runTransaction(async (tx) => { if (n >= 20) return false; ... return true })
  const told = v.call && /transaction/i.test(v.name ?? '') && (v.deps ?? []).map(settled).find((d) => d.k === 'any' && d.alts.some((a) => a.v.k === 'c' && !a.v.v));
  if (told) { const by = told.alts.filter((a) => !(a.v.k === 'c' && !a.v.v)).map((a) => [...a.facts].map((q) => (q.v && q !== f ? counted(q, trace) : null)).find(Boolean)); if (by.length && by.every(Boolean)) return by[0]; }
  for (let at = v; at; at = at.recv) {
    const op = at.call && dataOp(at);
    if (!op) continue;
    // INSERT ... ON CONFLICT (user_id, day) DO UPDATE SET n = n + 1 WHERE n < 20,
    // ... (user_id, day) DO NOTHING, UPDATE ... SET welcomed = true WHERE
    // welcomed = false: once, or so many times, and no more.
    // rpc('use_daily_question', { p_user }) says whether there was one left.
    // get_quota('...') only looks.
    if (at.name === 'rpc' && isStr(at.args?.[0]) && !/^(?:get|list|read|fetch|show|view|has|is|count|select|find|load)_/i.test(at.args[0].v) && /(?:^|_)(?:use|consume|take|spend|charge|deduct|claim)_|quota|limit|allowance|credits?/i.test(at.args[0].v) && !!at.args[1]
      // use_template(slug): named for a thing, whoever asks.
      && (/quota|limit|allowance|credits?|daily/i.test(at.args[0].v) || !(at.args[1].k === 'obj' && at.args[1].props.size > 0 && [...at.args[1].props.values()].every((q) => ['param', 'body', 'query'].includes(settled(q).src?.in))))) return { key: at.args[1], maybe: `the database function ${at.args[0].v}, asked at ${at.file}:${at.line}, is named for an allowance, and what it counts could not be read` };
    const held = op.write ? heldTo(op.sql) : [];
    if (held.length && held.every((n) => unmoved(op, n))) return null;
    if (op.write && op.sql && (/\bon\s+conflict\b[\s\S]*\bdo\s+update\b[\s\S]*\bwhere\b[\s\S]*[\w"]\s*<=?\s*[\d?$]/i.test(op.sql) || /\bon\s+conflict\s*\([^)]*\b(?:day|date|hour|week|month|minute|window)\w*[^)]*\)\s*do\s+nothing\b/i.test(op.sql) || /\bset\b[\s\S]*?\b(\w+)\s*=\s*(?:true|1|now\(\))[\s\S]*\bwhere\b[\s\S]*\b\1\s*(?:=\s*(?:false|0)|is\s+(?:null|not\s+true))/i.test(op.sql))) return { key: { k: 'arr', items: op.given } };
    if (op.write && !/insert|create/.test(op.verb) && whileLeft(op)) return { key: { k: 'arr', items: op.given } };
    const nx = op.call === 'set' && op.given.some((a) => isStr(a) && /^nx$/i.test(a.v) || a.k === 'obj' && settled(a.props.get('nx') ?? a.props.get('NX') ?? { k: 'c' }).v === true);
    // A lock that is let go when the work is done holds nobody back.
    if (nx && trace?.events.some((e) => e.type === 'call' && /^(?:del|unlink|delete)$/.test(e.v.name ?? '') && idOf(settled(e.v.args?.[0] ?? con0)) === idOf(settled(at.args?.[0] ?? con0)))) return null;
    return nx ? { key: at.args?.[0] ?? op.given[0] } : null;
  }
  return null;
}
// A pass of the rules a request was counted by, among facts: { key, name }.
const YES = /^(?:success|allowed|ok|pass(?:ed)?|isAllowed|allow)$/;
const turnedDown = (f) => !!f.v && !f.t && YES.test(f.v.name ?? '') || f.v?.name === 'isDenied' && f.t;
// what: 'good' where it is the requests that succeed that have to be counted
// (a paid call), 'bad' where it is the ones that fail (a guess).
// The answer that turns away whoever a fact lets by, or the fact itself.
// An error a package throws has no line of the project's own: what it was thrown for has.
const seenAt = (trace, e) => trace.raised?.find((r) => r.node && alts(settled(e.v)).some((a) => a.v === r.v || a.v.born !== undefined && a.v.born === r.v.born && a.v.flungAt === r.v.flungAt)) ?? (restsOn(e) ? e : [...e.facts].reverse().find((f) => restsOn(f)) ?? e);
const turnedAt = (trace, f) => { const r = refusals(trace).find((q) => q.e.facts.has(opposite(f.key))); if (r) return seenAt(trace, r.e); const many = restsOn(f) ? null : refusals(trace).find(tooMany); return many ? seenAt(trace, many.e) : f; };
// env.LIMITER.get(id).hit(), whose class is here and puts back the number it read.
const putBack = (trace) => {
  const kept = trace.events.filter((e) => e.type === 'call' && chain(e.v).at(-2)?.name === 'storage');
  const read = kept.filter((e) => e.v.name === 'get');
  if (!read.length || kept.some((e) => !/^(?:get|put|delete|deleteAll|setAlarm|getAlarm|deleteAlarm|list|sync)$/.test(e.v.name ?? '') || e.v.name === 'put' && !read.some((q) => sameAs(e.v.args?.[1] ?? con0, q.v)))) return null;
  return read[0];
};
// (c.req.header('x-plan') === 'pro' ? wide : narrow).limit(ip). Where it is only
// asked whether a token was sent, both are limits all the same.
const pickedOf = (f, trace) => {
  const all = f.ways ? waysOf(f).map((w) => w.asked && limiterCalls(trace).find((c) => c.v === w.asked)).filter(Boolean) : [];
  return new Set(all.map((c) => c.v.recv && settled(c.v.recv))).size > 1 ? all.find((c) => [...c.e.facts].some((q) => q.eq?.some((v) => settled(v).k === 'c') && q.eq.some((v) => find(v, CHOSEN, opaque)))) : null;
};
const unseen = (c, trace) => ((c.byName || c.bucket) && trace.adds?.counts?.(c.v.name) === false ? `nothing in ${c.name || 'the class'}(), asked at ${c.v.file}:${c.v.line}, was seen to add to a count` : c.byName && !!chain(c.v)[0].v.env && putBack(trace) ? ((e) => `what adds to the count read at ${e.file}:${e.line} was not found on this route`)(putBack(trace)) : c.byName && !refusals(trace).some((r) => tooMany(r) && [...r.e.facts].some((f) => (f.v || f.eq) && askedOf(f)?.v === c.v)) ? `${c.name || 'a call'}(), at ${c.v.file}:${c.v.line}, is named for a limit, and what it counts could not be read` : null);
// Whether a limiter said yes or no, the request goes on: that is no limit.
const waysOf = (f) => (f.ways ? f.ways.flatMap(waysOf) : [f]);
export const eitherWay = (f) => { const all = f.ways ? waysOf(f) : []; return all.some((w) => w.asked && all.some((q) => q.asked === w.asked && q.key === opposite(w.key))); };
function countedBy(facts, trace, what) {
  let maybe = null;
  for (const f of facts) {
    if (f.is === 'limit' && (f.skips?.includes(what) || eitherWay(f))) continue;
    // timeWindow: 60, sixty milliseconds; a key that no two requests share.
    if (f.is === 'limit' && (f.windowMs?.k === 'c' && typeof f.windowMs.v === 'number' && f.windowMs.v < 1000 || f.by && anew(f.by))) continue;
    const one = f.is === 'limit' && pickedOf(f, trace);
    if (one) { maybe ??= `which limiter is asked at ${one.v.file}:${one.v.line} is for the caller to choose`; continue; }
    if (f.is === 'limit' && widened(f.max)) { maybe ??= chosenBy(restsOn(f) ?? {}); continue; }
    if (f.is === 'limit' && !f.some && !f.fresh) return { key: f.by, name: f.name, at: f };
    const c = (f.v || f.eq) && (turnedDown(f) ? null : lookless(askedOf(f), trace) ?? counted(f, trace));
    // const { ok } = c.req.header('x-api-key') ? { ok: true } : await limiter.limit(ip)
    const asked = c?.v && limiterCalls(trace).find((q) => q.v === c.v);
    if (asked && excused({ e: asked.e }, c, facts)) continue;
    const why = c && (c.maybe ?? (c.v ? unseen(c, trace) : null));
    if (why) { maybe ??= why; continue; }
    if (c) return { key: c.key, name: c.name ?? 'its own count', at: turnedAt(trace, f) };
  }
  return maybe ? { maybe } : null;
}
const lookless = (c, trace) => (c?.looks && !limiterCalls(trace).some((q) => /^(?:consume|penalty|limit)$/.test(q.v.name ?? '')) ? null : c);
// Told by something kept, not by what the request sent alone.
const kept429 = (w) => !!w.call && !w.pure && !never(w) && (!!dataOp(w) || !!limiterCall(w) && !limiterCall(w).looks || !!chain(w)[0].v.env || !(w.args ?? []).some(hasInput) || /limit|count|allow|quota|throttl|recent|attempt|incr|hit/i.test(w.name ?? ''));
const madeIn = ({ e }, { from, to, first, last }) => (e.v?.nth !== undefined ? e.v.nth > first && e.v.nth <= last : (e.index ?? -1) >= from && e.index < to);
const LOCKED = /^(?:is_?)?(?:locked|blocked)(?:_?(?:at|until|out))?$/i;
const ofLock = reaches((w) => /^(?:is_?)?(?:locked|blocked)(?:_?(?:at|until|out))?$/i.test(w.name ?? '') || /^(?:exists|get|has|p?ttl)$/.test(w.name ?? '') && /lock|block/i.test(shape(w.args?.[0]) ?? ''));
// An account that nothing in the project ever locks.
const neverLocked = (v, trace) => { const w = find(v, (q) => /^(?:is_?)?(?:locked|blocked)(?:_?(?:at|until|out))?$/i.test(q.name ?? '') && !!q.recv); const op = w && trace.adds && dataOp(find(w.recv, (q) => !!q.call && !!dataOp(q)) ?? w); return !!op?.table && !trace.adds(op.table, w.name); };
// Whether the count a lock waits for, tries >= 9, is one that nothing here adds
// to: it then locks nobody.
const RAISES = /[+]\s*(?:[1-9]|\$|\?|:)/;
function stands(trace, e, sql, v) {
  const names = new Set([...(sql ?? '').matchAll(/(\w+)\s*(?:\+\s*\d+\s*)?[<>]=?\s*(?:\d|\$|\?)/g)].map((m) => m[1]));
  const over = (w) => { if (w.k === 'x' && ORDER.test(w.op ?? '')) for (const q of w.deps ?? []) find(q, (n) => { if (n.k === 'x' && n.recv && !n.call && !!find(n, (o) => !!o.call && !!dataOp(o))) names.add(n.name); return false; }); return false; };
  if (v) find(v, over);
  for (const f of e.facts) if (f.v) find(f.v, over);
  const flat = (n) => n.replace(/_/g, '').toLowerCase();
  const counts = [...names].filter((n) => !LOCKED.test(n) && !/(?:_at|At|until|time|date|expir\w*|seconds|ms)$/i.test(n));
  // const n = await redis.get(key), where nothing here calls incr(key).
  const read = [];
  for (const w of [v, ...[...e.facts].map((f) => f.v)]) if (w) find(w, (q) => { if (q.k === 'x' && ORDER.test(q.op ?? '')) for (const d of q.deps ?? []) find(d, (o) => { if (o.call && /^(?:get|hget)$/.test(o.name ?? '') && !!dataOp(o) && !dataOp(o).sql && !dataOp(o).table) read.push(o); return false; }); return false; });
  if (read.some((o) => { const k = shape(o.args?.[0]); return !!k && !operations(trace).some(({ op }) => op?.write && !/^(?:p?expire\w*|del|unlink)$/i.test(op.verb ?? '') && op.given.some((g) => { const n = shape(g); return !!n && alikeKeys(n, k); })); })) return true;
  const more = (w) => !!find(w, (q) => q.op === '+' && !(q.deps ?? []).some((d) => { const c = settled(d); return c.k === 'c' && c.v === 0; }) || /^(?:increment|\$inc)$/.test(q.name ?? ''));
  const raised = (name) => operations(trace).some(({ op }) => op?.write && (op.sql
    ? [...op.sql.matchAll(new RegExp(`\\b${name}["\`]?\\s*=\\s*([^,]*)`, 'gi'))].some((m) => RAISES.test(m[1]) || /^\s*(?:\$|\?|:)/.test(m[1]) && parameters(op).some(more))
    : op.rows.some((q) => { const o = settled(q); return o.k === 'obj' && [...o.props].some(([k, w]) => flat(k) === flat(name) && (more(w) || settled(w).k === 'obj' && [...settled(w).props.keys()].some((n) => /^(?:increment|\$inc)$/.test(n)) || settled(w).k === 'x' && (settled(w).call || !!settled(w).tagged))); })));
  return counts.length > 0 && !counts.some(raised);
}
// What on this route locks what the refusal looks at: { ok }, or { maybe } where
// tries are counted and nothing seen here locks for them, or null.
function closedBy({ e: refusal }, trace, facts) {
  const marks = [...refusal.facts].filter((f) => !facts.has?.(f.key)).flatMap((f) => (f.is === 'lock' ? f.fact ? sidesOf(f.fact) : [] : sidesOf(f)));
  const names = marks.flatMap((v) => { const out = []; find(v, (w) => { if (w.recv && LOCKED.test(w.name ?? '')) out.push(w.name); return false; }); return out; });
  const keys = marks.flatMap((v) => { const out = []; find(v, (w) => { if (/^(?:exists|get|has|p?ttl)$/.test(w.name ?? '') && /lock|block/i.test(shape(w.args?.[0]) ?? '')) out.push(shape(w.args[0])); return false; }); return out; });
  const flat = (n) => n.replace(/_/g, '').toLowerCase();
  const wanted = new Set(names.map(flat));
  const open = (v) => { const q = settled(v); return q.k === 'c' && !q.v; };
  let counted = null;
  const shuts = (e, said, v = null) => !stands(trace, e, said, v);
  for (const { e, op } of operations(trace)) {
    if (!op?.write) continue;
    if (op.sql) for (const [, set] of op.sql.matchAll(/\bset\b([\s\S]*?)(?:\bwhere\b|\breturning\b|$)/gi)) for (const m of set.matchAll(/["`]?(\w+)["`]?\s*=\s*(null\b|false\b|0\b)?/gi)) if (wanted.has(flat(m[1])) && !m[2]) { if (shuts(e, op.sql, { k: 'arr', items: parameters(op) })) return { ok: true }; counted ??= e; }
    const set = op.sql ? null : op.rows.flatMap((q) => { const o = settled(q); return o.k === 'obj' ? [...o.props].filter(([k, w]) => wanted.has(flat(k)) && !open(w)).map(([, w]) => w) : []; })[0];
    if (set) { if (shuts(e, null, set)) return { ok: true }; counted ??= e; }
    if (!/^(?:del|delete|unlink|remove)/i.test(op.verb ?? '') && op.given.some((g) => { const k = shape(g); return !!k && keys.some((q) => alikeKeys(q, k)); })) { if (shuts(e, null)) return { ok: true }; counted ??= e; }
    if (LOCKS.test(op.sql ? op.sql.replace(/\binsert\s+into\s+\S+/i, '').replace(/'[^']*'/g, '') : op.rows.flatMap((q) => (q.k === 'obj' ? [...q.props.keys()] : [])).join(' '))) counted ??= e;
  }
  counted ??= trace.events.find((e) => e.type === 'call' && !!e.v.recv && /(?:inc|add|record|register|count|bump)\w*(?:fail|attempt|tries)/i.test(e.v.name ?? ''));
  return counted ? { maybe: `a wrong try is written down at ${counted.file}:${counted.line}, and what locks the account for it could not be told` } : null;
}
// is_blocked, which signing in never sets: somebody was turned away for good.
const banned = (v, trace) => { const w = find(v, (q) => /^(?:is_?)?(?:blocked|banned)$/i.test(q.name ?? '') && !!q.recv); return !!w && !operations(trace).some(({ op }) => op?.write && (op.sql ? op.sql.includes(w.name) : op.rows.some((q) => q.k === 'obj' && q.props.has(w.name)))); };
// Locked by one count or by another: which one, the refusal does not say.
keepEither('lock', (f) => (f.is === 'lock' || f.t && sidesOf(f).some(ofLock) ? { key: f.key, fact: f } : null));
// A row that says one is being made, and is changed once it is: the next may
// be asked for as soon as this one is done.
const BUSY = /^(?:running|processing|in_?progress|pending|queued|started|working|generating)$/i;
const atOnce = (v, trace) => { const w = find(v, (q) => !!q.call && !!dataOp(q)); const op = w && dataOp(w); return !!op && !op.write && op.given.some((g) => !!find(g, (q) => isStr(q) && BUSY.test(q.v))) && operations(trace).some(({ op: o }) => o?.write && o.table === op.table && !/insert|create/i.test(o.verb) && o.rows.some((r) => !!find(r, (q) => isStr(q) && !BUSY.test(q.v)))); };
// errors.invalid('Too many attempts. Try again later.'): said in words, with
// whatever status its error has.
const MANY = /\btoo many\b|\brate.?limit|\btry again (?:later|in\b)/i;
const saysTooMany = reaches((w) => (isStr(w) ? MANY.test(w.v) : w.k === 'tpl' && w.parts.some((p) => typeof p === 'string' && MANY.test(p))), (v) => !!v.call && v.name !== 'String');
const tooMany = (r) => r.status === 429 || !!r.e.v && [r.e.v, r.e.v.body, heldBy(r.e.v, 'message')].some((v) => v?.k && saysTooMany(v));
// Whether requests are counted and refused before index i of the trace.
// if (!success && !isMobileApp) return 429, where a header says which it is:
// whoever sends that header is never refused.
const CHOSEN = (w) => ['body', 'query', 'cookie'].includes(w.src?.in) && w.src.path.length > 0 || w.src?.in === 'header' && !/^(?:cf-|cookie$)/.test(w.src.path[0] ?? '');
// Held to a secret the app keeps, a header is no choice; where a page came
// from is no secret.
const excused = (r, c, facts, by = null) => [...r.e.facts].some((f) => f !== by && !facts.has?.(f.key) && !CONFIG(f) && (f.v || f.eq) && askedOf(f)?.v !== c.v && sidesOf(f).some((v) => find(v, CHOSEN, opaque)) && (!sidesOf(f).some((v) => find(v, (w) => !!w.env)) || sidesOf(f).some((v) => find(v, (w) => w.src?.in === 'header' && /^(?:origin|referer)$/.test(w.src.path[0] ?? ''), opaque))));
// Which events stand at a line: a route of thousands asks for each of them.
const placing = new WeakMap();
function byPlace(trace) {
  let of = placing.get(trace);
  if (of?.size !== trace.events.length) {
    placing.set(trace, of = { size: trace.events.length, at: new Map() });
    trace.events.forEach((e, i) => { const k = `${e.type} ${e.file}:${e.line}`; if (!of.at.has(k)) of.at.set(k, []); of.at.get(k).push(i); });
  }
  return of.at;
}
const asking = new WeakMap();
const asksOf = (list) => { if (!asking.has(list)) asking.set(list, [...list].filter((q) => !CONFIG(q)).map((q) => q.key)); return asking.get(list); };
// if (process.env.LIMIT_OFF === 'true') return next(): a way that is there only
// where somebody turned the limiter off, for a test or a machine of their own.
// Asked of a deployment that set nothing, and says that it is production.
const whenUnset = (v) => {
  const all = alts(settled(v)).map((a) => settled(a.v));
  const fixed = all.filter((q) => q.k === 'c');
  if (!all.some((q) => q.k === 'x' && q.recv?.env)) return fixed.length === 1 && all.length === 1 ? { v: fixed[0].v } : null;
  if (all.some((q) => q.k !== 'c' && !(q.k === 'x' && q.recv?.env))) return null;
  if (all.some((q) => q.name === 'NODE_ENV')) return { v: 'production' };
  return fixed.length > 1 ? null : { v: fixed[0]?.v };
};
const onlyWhenSet = (f) => {
  if (f.t === undefined || !(f.v || f.eq) || !sidesOf(f).some((v) => alts(settled(v)).some((a) => !!settled(a.v).recv?.env))) return false;
  const [a, b] = sidesOf(f).map(whenUnset);
  return !!a && (!f.eq || !!b) && (f.eq ? a.v === b.v : !!a.v) !== f.t;
};
// { ok, key, name, at }, at being what shows it (quiet.js); { maybe }; or { none }.
// `been` holds the events already asked: two settings can each lead to the other.
export function limitedAt(trace, facts, before = Infinity, what = null, been = new Set([before])) {
  const r = limitedBy(trace, facts, before, what);
  if (!r.ok && !r.maybe && trace.events[before]) {
    // if (!env.LIMITER) return next(): the way of a deployment that was not
    // given its limiter. What counts is the way of one that was.
    const off = [...facts].find((f) => f.v && !f.t && f.v.recv?.env && limiterCalls(trace).some((c) => c.v.recv && settled(c.v.recv) === settled(f.v)));
    const at = trace.events[before];
    const i = off ? byPlace(trace).get(`${at.type} ${at.file}:${at.line}`).find((n) => !trace.events[n].facts.has(off.key) && !been.has(n)) ?? -1 : -1;
    if (i >= 0) return limitedAt(trace, trace.events[i].facts, i, what, been.add(i));
  }
  if (!r.ok && trace.events[before]) {
    const set = [...facts].find(onlyWhenSet);
    const at = trace.events[before];
    const i = set ? byPlace(trace).get(`${at.type} ${at.file}:${at.line}`).find((n) => !trace.events[n].facts.has(set.key) && !been.has(n)) ?? -1 : -1;
    const other = i >= 0 ? limitedAt(trace, trace.events[i].facts, i, what, been.add(i)) : null;
    if (other?.ok || other?.maybe && !r.maybe) return other;
  }
  const m = r.ok && [...facts].find((f) => f.is === 'maybe' && f.path);
  const at = m && trace.events[before];
  if (!at) return r;
  // The same place, reached where that middleware did not run.
  const i = byPlace(trace).get(`${at.type} ${at.file}:${at.line}`).find((n) => !trace.events[n].facts.has(m.key)) ?? -1;
  return i >= 0 && !limitedBy(trace, trace.events[i].facts, i, what).ok ? { maybe: m.why } : r;
}
const unadded = new WeakMap();
function neverAdded(f, trace) {
  let of = unadded.get(trace);
  if (!of) unadded.set(trace, of = new Map());
  if (!of.has(f.v)) { const w = find(f.v, (q) => !!q.call && starved(q, trace, f.v) === 'never'); of.set(f.v, w && COUNT.test(`${dataOp(w)?.table ?? ''} ${shape(f.v) ?? ''}`) ? w : null); }
  return of.get(f.v);
}
// The refusals of a trace that may count something, sorted out once: a large
// route has thousands of them, and each of its events asks.
const turning = new WeakMap();
function turnsAway(trace) {
  const all = [...refusals(trace), ...caughtThrows(trace)];
  if (turning.get(trace)?.of === all.length) return turning.get(trace);
  const out = { of: all.length, soon: [], counts: [] };
  turning.set(trace, out);
  // if (sentAt > aMinuteAgo) return c.json({ ok: true }): says nothing of it, and
  // sends none. An answer kept from last time is no such wait: another question
  // is asked anew.
  trace.events.forEach((e, i) => {
    if (e.type !== 'respond' || refusesWith(e.v.status)) return;
    for (const f of e.facts) if (ORDER.test(f.v?.op ?? '') && find(f.v, (w) => /sent|request|resend|notif|mail/i.test(w.name ?? '') && SENT_AT.test(w.name) && !!w.recv)) { const k = cooled(f, trace, true); if (k) out.soon.push({ r: { e, i: Math.min(i, (e.v.seq ?? i + 1) - 0.5), status: e.v.status?.v }, f, k }); }
  });
  for (const r of all) {
    const ordered = [...r.e.facts].filter((f) => ORDER.test(f.v?.op ?? ''));
    for (const f of ordered) { const k = cooled(f, trace, true); if (k) out.soon.push({ r, f, k }); }
    const many = tooMany(r);
    const idle = many ? [] : ordered.map((f) => ({ f, w: neverAdded(f, trace) })).filter((q) => q.w);
    if (many || idle.length) out.counts.push({ r, many, idle });
  }
  return out;
}
// Whether one limiter that is called turns callers away before index i:
// { ok, key, name, at }, { maybe } or null.
export function turnedBy(trace, c, facts, before, what = null) {
  const alike = (list) => list === facts || asksOf(list).every((k) => facts.has?.(k));
  if (c.i >= before || c.fresh || !lookless(c, trace) || !alike(c.e.facts) || returned(c, trace, what)) return null;
  // Every refusal it leads to lets by whoever asks to be: whatever else it does.
  const led = [...refusals(trace), ...caughtThrows(trace)].filter((r) => stops(r, before) && [...r.e.facts].some((f) => (f.v || f.eq) && askedOf(f)?.v === c.v));
  const why = led.length ? led : refusals(trace).filter((r) => r.status === 429 && r.i > c.i && stops(r, before));
  if (why.length && why.every((r) => excused(r, c, facts))) return null;
  // consume(key).then(() => next()): what is in there never runs for one
  // that is refused.
  if (unseen(c, trace)) { if (c.v.missing || c.throws || [...refusals(trace), ...caughtThrows(trace)].some((r) => stops(r, before) && [...r.e.facts].some((f) => (f.v || f.eq) && askedOf(f)?.v === c.v))) return { maybe: unseen(c, trace) }; return null; }
  if (c.throws && trace.then.some((t) => t.of === c.v && t.from <= before && before < t.to)) return { ok: true, key: c.key, name: c.name, at: c.e };
  if (c.throws && refusals(trace).some((r) => r.status === 429 && r.i < before && [...r.e.facts].some((f) => f.is === 'refused' && (f.by === c.v || f.ways?.some((w) => w.fact.by === c.v))))) return { ok: true, key: c.key, name: c.name, at: c.e };
  // Called only when it is configured, or refusing by throwing.
  const turned = refusals(trace).find((r) => stops(r, before) && [...r.e.facts].some((f) => (f.v || f.eq) && askedOf(f)?.v === c.v));
  if (c.bucket && refusals(trace).some((r) => r.status === 429 && r.i > c.i && r.i < before) || c.throws && waited.has(c.v) && (!ignored.has(c.v) || refusals(trace).some((r) => r.status === 429 && r.i < before && madeIn(r, ignored.get(c.v)))) || c.v.missing || [...refusals(trace), ...caughtThrows(trace)].some((r) => stops(r, before) && [...r.e.facts].some((f) => (f.v || f.eq) && askedOf(f)?.v === c.v) && !excused(r, c, facts))) return { ok: true, key: c.key, name: c.name, at: turned ? seenAt(trace, turned.e) : c.e };
  return null;
}
function limitedBy(trace, facts, before, what) {
  const held = countedBy(facts, trace, what);
  if (held && !held.maybe) return { ok: true, ...held };
  let named = held?.maybe ?? null;
  const alike = (list) => list === facts || asksOf(list).every((k) => facts.has?.(k));
  for (const c of limiterCalls(trace)) {
    const does = turnedBy(trace, c, facts, before, what);
    if (does?.ok) return does;
    named ??= does?.maybe ?? null;
  }
  let unique = null;
  // UPDATE ... WHERE credits > 0 that throws when no row is left, and a row a
  // day that the database takes only once.
  for (const { e, i, op } of operations(trace)) {
    if (i >= before || !op?.write || !waited.has(e.v) || !alike(e.facts) || ignored.has(e.v) && !refusals(trace).some((r) => r.i < before && madeIn(r, ignored.get(e.v)))) continue;
    if (/prisma/.test(specOf(e.v) ?? '') && /^(?:update|delete)$/.test(op.call) && whileLeft(op)) return { ok: true, key: { k: 'arr', items: op.given }, name: 'its own count', at: e };
    if (onePer(op)) unique ??= `whether ${op.table ?? 'the table'} takes one row a day for each caller (${e.file}:${e.line}) could not be told`;
  }
  // An account, or an address, that a wrong try locks once there were so many:
  // one that somebody else locks, or that tries are only written down beside, is
  // still open to every guess.
  const locked = what === 'bad' && [...refusals(trace), ...sentAway(trace)].find((r) => r.i < before && [...r.e.facts].some((f) => !facts.has?.(f.key) && (f.is === 'lock' || sidesOf(f).some((v) => ofLock(v) && !neverLocked(v, trace) && !banned(v, trace))) && !excused(r, { v: f.v }, facts, f)));
  const closes = locked && closedBy(locked, trace, facts);
  if (closes?.ok) return { ok: true, name: 'its own lock', at: seenAt(trace, locked.e) };
  // Sent a while ago, and not again so soon.
  for (const { r, f, k } of turnsAway(trace).soon) if (stops(r, before) && !facts.has?.(f.key) && !excused(r, { v: f.v }, facts, f)) if (k.wide) named ??= k.maybe; else return { ok: true, key: k.key, name: 'its own count', at: seenAt(trace, r.e) };
  // if (!seen) { hits.set(ip, { n: 1 }); return next(); } if (seen.n >= 10)
  // return 429: the handler is reached from inside the middleware, before the
  // line that turns the next one away.
  const inside = !!trace.events[before]?.own;
  let uncounted = null;
  let lostCount = null;
  let lostRow = null;
  const halves = new Set();
  for (const { r, many, idle } of turnsAway(trace).counts) {
    if (r.lost !== undefined && !stops(r, before) || r.i >= before && !(inside && !r.e.own && r.status === 429)) continue;
    if (!many) {
      const q = uncounted ? null : idle.find(({ f }) => !facts.has?.(f.key));
      if (q) uncounted = `what adds to the count read at ${q.w.file ?? r.e.file}:${q.w.line ?? r.e.line} was not found on this route`;
      continue;
    }
    // The provider's own 429 handed on, or one that a limiter which was
    // never asked properly would give.
    if ([...r.e.facts].some((f) => (f.v || f.eq) && sidesOf(f).some((v) => find(v, (w) => /arcjet/.test(w.ext?.spec ?? '') && !limiterCall(w) && w.name === 'protect')))) continue;
    const why = [...r.e.facts].filter((f) => !facts.has?.(f.key) && (f.v || f.eq || f.inst || f.is === 'within'));
    if (why.some((f) => outOfReach(f) || f.t && sidesOf(f).some((v) => atOnce(v, trace)))) continue;
    if (r.status !== 429) lostCount ??= `${r.e.file}:${r.e.line} says there were too many, and what counts them could not be told`;
    if (!why.length || why.some((f) => f.inst || sidesOf(f).some((v) => find(v, (w) => !!w.err || w.name === 'fetch' && !w.recv || !!limiterCall(w))))) continue;
    // Read by a key that is the same for everyone and held to a word: a
    // switch someone flips.
    if (why.some((f) => f.eq?.some(isStr)) && why.every((f) => (f.eq ? f.eq.some(isStr) : f.t) && sidesOf(f).some((q) => q.k === 'x' && find(q, (w) => !!w.call && !hasInput({ k: 'arr', items: w.args ?? [] }) && /^(?:get|getItem)$/.test(w.name ?? ''))))) continue;
    const lost = why.flatMap((f) => sidesOf(f).flatMap((v) => (ORDER.test(f.v?.op ?? '') ? f.v.deps.map((q, i) => [q, settled(f.v.deps[1 - i] ?? con0).v]) : [[v, null]])).map(([v, most]) => { const whole = ORDER.test(f.v?.op ?? '') ? v : null; const w = find(v, (q) => !!q.call && !inItsKey(q, v) && !!starved(q, trace, whole, most)); return w && { ...w, says: starved(w, trace, whole, most) }; })).find(Boolean);
    if (lost) { if (lost.says === 'never') uncounted ??= `what adds to the count read at ${lost.file ?? r.e.file}:${lost.line ?? r.e.line} was not found on this route`; continue; }
    // A wait that nothing here starts.
    const unstarted = why.map((f) => (ORDER.test(f.v?.op ?? '') ? waits(f, trace, true) : null)).find((q) => q && !q.kept && !q.from.write);
    if (unstarted) { uncounted ??= `what starts the wait read at ${unstarted.at.file ?? r.e.file}:${unstarted.at.line ?? r.e.line} was not found on this route`; continue; }
    // The time a row was kept until is no count: what does count was lost on the way.
    const ofRow = (f) => ORDER.test(f.v?.op ?? '') && !!find(f.v, (q) => !!q.recv && TIMED.test(q.name ?? '')) && !!find(f.v, (q) => !!q.call && keepsARow(q, trace));
    if (why.some(ofRow) && !why.some((f) => !ofRow(f) && counted(f))) { lostRow = lostCount ??= `${r.e.file}:${r.e.line} says there were too many, and what counts them could not be told`; continue; }
    const by = why.map((f) => counted(f));
    const n = [...by, ...why.map((f) => (ORDER.test(f.v?.op ?? '') ? cooled(f, trace, true) : null)).filter((q) => q?.wide)].find((q) => q?.wide) ?? by.find(Boolean) ?? null;
    const tells = (f, i) => !!by[i] || sidesOf(f).some((v) => find(v, kept429, (w) => w.k === 'x' && !!w.call && never(w)));
    // 429 until locked_until: as good as what sets it.
    if (why.some((f) => sidesOf(f).some((v) => ofLock(v) && !!find(v, (w) => !!dataOp(w)))) && !why.some((f) => !sidesOf(f).some(ofLock) && tells(f, why.indexOf(f)))) { const shut = closedBy(r, trace, facts); if (!shut?.ok) { lostCount ??= shut?.maybe ?? `what locks the account that ${r.e.file}:${r.e.line} turns away could not be told`; continue; } }
    // Counted only for some requests: if (model === 'gpt-4o') { ... }.
    const only = why.filter((f, i) => !tells(f, i) && !OPENLY(f));
    // if (token) { count the user } else { count the address }: both are.
    if (n?.wide) { named ??= n.maybe; continue; }
    if (only.length === 1 && (n || why.some(tells))) { if (halves.has(opposite(only[0].key))) return { ok: true, key: n?.key, name: 'its own count', at: seenAt(trace, r.e) }; halves.add(only[0].key); }
    if (only.length) continue;
    if (n || why.some(tells)) return { ok: true, key: n?.key, name: 'its own count', at: seenAt(trace, r.e) };
  }
  for (const q of facts) if (q.is === 'maybe' && !PLAIN.test(q.name ?? '')) return LIMITS.test(q.spec ?? '') ? { ok: true, name: q.name, at: q } : { maybe: q.why };
  if (named) return { maybe: named };
  if (trace.opaque) return { maybe: trace.opaque };
  return unique || uncounted || lostCount || closes?.maybe ? { maybe: unique ?? uncounted ?? lostCount ?? closes.maybe, lost: lostRow } : { none: true };
}

// The ways a route answers a request it did what was asked for.
// c.json(error, auth.status), where the only status there is refuses.
export const refusesWith = (s) => s?.k === 'c' ? s.v >= 400 : s?.k === 'any' && s.alts.some((a) => a.v.k === 'c' && a.v.v >= 400) && s.alts.every((a) => a.v.k === 'c' && (a.v.v === undefined || a.v.v >= 400));
const answering = new WeakMap();
export const answers = (trace) => {
  let had = answering.get(trace);
  if (had?.of !== trace.events.length) answering.set(trace, had = { of: trace.events.length, list: trace.events.filter((e) => e.type === 'respond' && !refusesWith(e.v.status)) });
  return had.list;
};
// Why a route cannot be judged by its own code: all it does is pass the
// request on whole to something this reader cannot see into.
export function handsOver(trace) {
  const all = answers(trace);
  const to = all.find((e) => e.v.k === 'x' && e.v.call && (e.v.args ?? []).some((a) => a.cred || a.k === 'hreq' || a.k === 'ctx'));
  return to && all.every((e) => e.v.k === 'x') ? `it passes the request on to ${chain(to.v).slice(-2).map((l) => l.name).filter(Boolean).join('.')}(), which is not read` : null;
}
export const endpointOf = (r, asAll = 'POST') => ({ method: r.method === 'ALL' ? asAll : r.method, route: r.path });
export const place = (e) => ({ file: e.file, line: e.line, ...(e.column ? { column: e.column } : {}) });

// An event every handler of the app listens to: the same few calls, reached in
// over a thousand ways, took a check ten minutes each.
const TOO_MANY = 1000;
// Runs a judge over every route: judge(r, unknown) reports what it finds
// and says so with true, and calls unknown(why) for what it could not tell.
// A route is reported once, however many apps it is mounted in. Returns the info
// findings that name each route left unjudged, and why.
// With reasons (quiet.js), judge gets a third argument to say why it stays
// silent, and a route it leaves with no reason is one it did not judge.
// Which of the routes that were not judged to look at first: one that changes
// what the request names by an id, then one that changes anything, then one that
// reads by an id. Kept beside the note, for notes.js.
export const weights = new WeakMap();
const named = (op) => filters(op).some((v) => !!find(v, (w) => ['param', 'body', 'query'].includes(w.src?.in)));
function weightOf(r) {
  const all = accesses(r.trace);
  if (all.some(({ op }) => op.write && !/^(?:insert|create|add)/i.test(op.verb ?? '') && named(op))) return 3;
  return all.some(({ op }) => op.write) ? 2 : all.some(({ op }) => named(op)) ? 1 : 0;
}

export function judgeApps(root, check, meta, says, judge, more = null, reasons = null) {
  const found = apps(root);
  if (!found.used.length) return [];
  found.judged = true;
  const open = found.unread.map((u) => ({ ...u }));
  for (const r of found.routes) { const quiet = []; let said = false; for (const each of [r, ...(r.also ?? [])]) {
    const whys = new Set();
    if (each.trace.spent) whys.add(each.trace.spent);
    // One route that stops the judge leaves the others judged.
    let hit;
    const before = cut.times;
    const unknown = (why) => whys.add(why);
    const on = reasons?.on(each, unknown);
    const many = accesses(each.trace).length;
    if (many > TOO_MANY) whys.add(`it reads or changes records in ${many.toLocaleString('en')} ways, one code path after another, and those were not gone through`);
    else try { hit = judge(each, unknown, on); if (!hit && on?.missing()) { if (!whys.size) whys.add(on.missing()); } } catch (e) { if (process.env.KERCKHOFFS_DEBUG) console.error(e); whys.add(`an error stopped its judging (${describe(e)})`); }
    if (cut.times > before) apps(root).ev.short.add(tooLarge(r));
    if (hit || whys.size) said = true;
    if (hit) { whys.clear(); break; }
    if (on) quiet.push(...on.kept);
    if (whys.size && !open.some((o) => o.file === r.file && o.line === r.line && o.method === r.method && o.path === r.path)) open.push({ framework: r.framework, method: r.method, path: r.path, file: r.file, line: r.line, why: [...whys][0], weight: weightOf(each) });
  }
  // Silent on every app it is mounted in, or not at all.
  if (!said) for (const k of quiet) keep(found, check, { method: r.method, path: r.path, file: r.file, line: r.line, ...k }); }
  more?.(found, open);
  return notJudged(root, check, meta, says, open);
}

function notJudged(root, check, meta, says, open) {
  const by = new Map();
  for (const o of open) { const key = `${o.framework}\0${projectOf(root, o.file) ?? '.'}`; if (!by.has(key)) by.set(key, []); by.get(key).push(o); }
  return [...by].map(([key, list]) => {
    const [framework, project] = key.split('\0');
    const say = (o) => `${[o.method, o.path].filter(Boolean).join(' ') || 'a route'} (${o.file}:${o.line}): ${o.why}`;
    const locations = list.slice(0, 50).map((o) => ({ file: o.file, line: o.line }));
    return finding({
      specialist: 'kerckhoffs', check, severity: 'info',
      fingerprint: fingerprint(check, 'not-judged', project, framework.toLowerCase()),
      message: `${check} did not judge ${says} for ${list.length === 1 ? 'one' : list.length} of the ${framework} routes in ${project === '.' ? 'this project' : project}: ${list.slice(0, 5).map(say).join('; ')}${list.length > 5 ? `; and ${list.length - 5} more, listed in notJudged` : ''}. Nothing here says they are safe: check them by hand.`,
      floor: 'security', detection: ['static'], rules: [meta.rule], where: { locations },
      extension: checked({ strength: meta.strength, cwe: meta.cwe, ...(meta.asvs ? { asvs: meta.asvs } : {}), top10: meta.top10, notJudged: { what: 'routes', framework, routes: list.map((o) => { const said = { ...(o.method ? { method: o.method } : {}), ...(o.path ? { path: o.path } : {}), file: o.file, line: o.line, why: o.why.slice(0, 300) }; weights.set(said, o.weight ?? 0); return said; }) } }, list[0].file),
    });
  });
}
