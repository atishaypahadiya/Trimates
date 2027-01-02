// sign-in-unproven (AUZ-02): a sign-in that believes whoever it is told is
// calling. The handler takes an email or an id from the request, finds that
// account and hands out a session for it, with no password, no code and no
// token of the provider asked for. Whoever knows the address has the account.
//
// It is a problem where the code shows all of it: which fields are read from
// the request, that the account is looked up by one that says who, and that a
// token or a cookie goes back. Any field that could prove it (a password, a
// code, a token, a signature), any call that verifies or asks somebody else,
// a guard before the route, or a mail that carries the token keeps it silent:
// whether those are used well is another check's question. A password or a code
// that a helper checks is left to a person. A request body that
// is handed on whole is left to a person. A session made straight from what was
// sent, with no account looked up, is the same fault, in Hono and Fastify too;
// where the request names a user name or the route makes an account, whether
// there is an account to take over is left to a person.
//
// The other way to the same end is found here too: a new password kept for the
// account the request names, with no mailed code or token, old password or
// signed-in caller asked for (lib/account-taken.js).
//
// Not seen: a token that is sent and never looked at, a new address in place
// of a new password, a sign-in made with an authentication library's own callbacks,
// one a class hands over, and in Hono and Fastify an account looked up first.

import { ownRoutes } from '../lib/rows.js';
import { jsFiles, readJs, middlewareOf, authMiddleware } from '../lib/routes.js';
import { perFile } from '../lib/isolate.js';
import { projectOf } from '../lib/refs.js';
import { bodyIn } from '../lib/body.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { follower, callsIn, expressionEnd } from '../lib/follow.js';
import { authAt, dataOp, answers, filters, find, judgeApps, refusals, signUp, writes, NO_SESSION } from '../lib/app/judge.js';
import { asksWho, before, behind, byCookie, isRouter, provedByProgram, textsOf } from '../lib/guards.js';
import { flat, isName, isPunct } from '../lib/js.js';
import { TESTY } from './secret-in-url.js';
import { Quiet } from '../lib/quiet.js';
import { apps } from '../lib/app/index.js';
import { specOf } from '../lib/app/known.js';
import { takenIn, takenInApp } from '../lib/account-taken.js';
import { callerFor, comparedAround, everyPlace, bestOf, programFor, proofAsked } from '../lib/proofs.js';
import { reword } from '../lib/said.js';

export const CHECK = 'sign-in-unproven';
const WHO = /^(?:e_?mail|email_?address|user_?name|login|phone(?:_?number)?|user_?id|account_?id|google_?id|github_?id|facebook_?id|apple_?id|provider_?(?:account_?)?id|firebase_?uid|uid|sub|open_?id)$/i;
const PROOF = /pass|pwd|senha|contrasena|clave|pin$|otp|code|token|secret|signature|signed|credential|assertion|captcha|hash|proof|nonce|jwt|key|answer|message|challenge/i;
const VERIFIES = /verif|compare|validat|authenticate|introspect|tokeninfo|userinfo|oauth|exchange|signInWith|getUser$|check_?(?:pass|otp|code|token|cred)|isValid|timingSafeEqual|scrypt|pbkdf2|recover/i;
const ASKS_OTHERS = /^(?:fetch|axios|got|ky|request|\$fetch|ofetch)$/;
const FINDS = /^(?:find\w*|get\w*|select|query|execute|where|eq|first|one|oneOrNone|all|upsert|load\w*|lookup\w*|fetch\w+)$/;
const SENDS_MAIL = /mail|sendSms|sms|notify/i;
const SIGNERS = /^(?:jsonwebtoken|jose|jwt-simple|@tsndr\/cloudflare-worker-jwt|iron-session)$/;
const SESSION = /sess|token|jwt|auth/i;
const SESSION_COOKIE = /sess|token|auth|jwt|user|sid/i;

// Where the code a sign-in runs makes a session: a signed token, a session
// field, req.login().
function makesSession(reach) {
  for (const c of reach.packages) if (SIGNERS.test(c.spec) && /^(?:sign|SignJWT|encode|getIronSession)$/.test(c.name)) return true;
  return reach.bodies.some(({ ctx, range: [a, b] }) => {
    const { tokens } = ctx;
    for (let i = a; i <= b; i++) if (isName(tokens[i], 'session') && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '.') && isPunct(tokens[i + 3], '=')) return true;
    return callsIn(tokens, a, b).some((c) => c.chain.at(-2) === 'jwt' && c.name === 'sign' || c.name === 'SignJWT' || /^req(?:uest)?$/.test(c.chain[0] ?? '') && /^(?:login|logIn)$/.test(c.name));
  });
}

// Whether the handler itself hands a session back: a token in its answer, a
// cookie, or the session it writes.
function handsBack(tokens, from, to) {
  for (let i = from; i <= to; i++) if (isName(tokens[i], 'session') && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '.') && isPunct(tokens[i + 3], '=')) return true;
  return callsIn(tokens, from, to).some((c) => {
    const given = flat(tokens, c.args[0] + 1, c.args[1] - 1);
    if (/^(?:json|send)$/.test(c.name)) return given.some((t) => t.type === 'name' && SESSION.test(t.value));
    return /^(?:cookie|set|login|logIn|setSession|createSession|startSession)$/.test(c.name) && (c.name !== 'set' || c.chain.some((x) => /cookie/i.test(x ?? ''))) && (!/^(?:cookie|set)$/.test(c.name) || given.some((t) => ['name', 'str'].includes(t.type) && SESSION.test(t.value)));
  });
}

// The session or the signed token that is made of the name itself, as it was sent:
// req.session.user = { email }, sign({ email }). A session that only keeps an
// address on the way to a code has it under another name.
const OF_USER = /^(?:user|user_?id|uid|account(?:_?id)?|member(?:_?id)?|auth|authenticated|(?:is_?)?logged_?in|current_?user)$/i;
function madeOf(follow, ctx, from, to, isWho) {
  const { tokens } = ctx;
  for (let i = from; i <= to; i++) {
    if (isName(tokens[i], 'session') && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '.') && OF_USER.test(tokens[i + 2]?.value ?? '') && isPunct(tokens[i + 3], '=')) { if (isWho(i + 4, expressionEnd(tokens, i + 4))) return i; }
  }
  return callsIn(tokens, from, to).find((c) => {
    const def = follow.target(ctx, c);
    const signs = def?.ext ? SIGNERS.test(def.ext) && /^(?:sign|encode)$/.test(c.name) || SIGNERS.test(def.ext) && c.name === 'SignJWT' : c.chain.at(-2) === 'jwt' && c.name === 'sign' || c.name === 'signAsync' && /jwt/i.test(c.chain.at(-2) ?? '');
    return signs && isWho(c.args[0] + 1, c.args[1] - 1);
  })?.at ?? null;
}
// if (req.session) req.session.user = ...: that there is a session to write in
// says nothing of who is calling, where no guard stands on the route and the
// session is read nowhere else.
function onlyIsThere(tokens, from, to, r, uses) {
  if (r.guard?.behind || r.guard?.marks?.length || middlewareOf(r, uses).some((m) => authMiddleware(m.name ?? ''))) return false;
  let asked = false;
  for (let i = from; i <= to; i++) {
    if (!isName(tokens[i], 'session')) continue;
    if (!isPunct(tokens[i - 1], '.') || tokens[i - 2]?.type !== 'name') return false;
    if (isPunct(tokens[i + 1], ')') && isPunct(tokens[i - 3], '(') && isName(tokens[i - 4], 'if')) asked = true;
    else if (!(isPunct(tokens[i + 1], '.') && OF_USER.test(tokens[i + 2]?.value ?? '') && isPunct(tokens[i + 3], '='))) return false;
  }
  return asked;
}
const MAKES = /^(?:create|insert|add|new|register|signUp|sign_?up|save)/i;
const OF_PEOPLE = /user|account|member|customer|profile|people|person|sign_?up|regist/i;
const LOOSE = /^(?:user_?name|login|sub)$/i;
const FIX = 'Have the page send the ID token or the code the provider gave it, verify that on the server with the provider\'s library, and find the account by the address in the verified token. For an email alone, send a one-time code there first.';
const extensionOf = (locations, file) => checked({
  strength: 'MUST', cwe: ['CWE-287', 'CWE-306'], asvs: ['v5.0.0-6.8.2'], top10: ['A07:2025'],
  fix: { kind: 'guided', locations, note: FIX },
}, file);
const believed = (r, file, who, at, doubt) => `${r.method} ${r.path} (${file}:${r.line}) signs in whoever the request names: it makes a session of the ${who} it is sent (${at.file === file ? 'line ' : `${at.file}:`}${at.line}), ${doubt ? `and nothing was seen that proves who is calling. If nothing does, anyone` : `and asks for no password, code or token that proves who is calling. Anyone`} who knows the ${who} of somebody can sign in as them. Take the token the provider gave, verify it on the server, and read the ${who} from it.`;
// Accounts kept in a table or a model, or a store of them that is asked.
const ACCOUNTS = /\b(?:model|table|pgTable|mysqlTable|sqliteTable|collection|into|from|update|entity|schema)\b[\s("'`]*(?:if\s+not\s+exists\s+)?["'`]?(?:public\.)?(?:app_|auth_)?(?:users?|accounts?|members?|customers?|profiles?|employees?|staff)\b|\b(?:users?|accounts?|members?|customers?|profiles?)(?:Model|Repo(?:sitory)?|Service|Store|Table|s)?\s*\.\s*(?:find\w*|get\w*|create\w*|upsert|insert\w*|save)\b/i;
const keepsAccounts = (root, follow, file) => textsOf(follow, projectOf(root, file) ?? '.').some(({ text }) => ACCOUNTS.test(text));
const namedOnly = (r, file, who, at) => `${r.method} ${r.path} (${file}:${r.line}) signs in whoever the request names: it makes a session of the ${who} it is sent (${at.file === file ? 'line ' : `${at.file}:`}${at.line}), and asks for no password, code or token that proves who is calling. No store of accounts was found in the code, so there may be nobody's account to get into yet. As soon as something is kept for a user, or a page trusts the session, anyone who knows the ${who} of somebody gets it. Take the token the provider gave, verify it on the server, and read the ${who} from it.`;
const LOOSELY = (who) => `the request names a ${who}, and whether there is an account behind it to get into could not be told`;
const NEW_ACCOUNT = 'the route also makes something new, and it may be the account of whoever signs up';

const taken = (r, file, { at, who, doubt }) => {
  const route = { file, line: r.line };
  const locations = at.file === file && at.line === r.line ? [route] : [route, at];
  const f = finding({
    specialist: 'kerckhoffs', check: CHECK, severity: 'error', fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`, 'password'),
    message: `${r.kind === 'action' ? r.path : `${r.method} ${r.path}`} (${file}:${r.line}) sets a new password for whichever account the request names: it takes the ${who} it is sent and keeps the new password (${at.file === file ? 'line ' : `${at.file}:`}${at.line}), and no mailed code or token, old password or signed-in caller was found to be asked for. ${doubt ? `If nothing asks for one, anyone who knows the ${who} of somebody can` : `Anyone who knows the ${who} of somebody can`} take their account. Send a link with a random token that runs out to the address on file, and set the password only for the account that token belongs to.`,
    floor: 'security', detection: ['static'], rules: ['AUZ-02'],
    where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
    extension: checked({
      strength: 'MUST', cwe: ['CWE-640', 'CWE-287'], asvs: ['v5.0.0-6.4.3'], top10: ['A07:2025'],
      fix: { kind: 'guided', locations, note: 'Keep a hash of a random token with the account and a time it runs out, mail the token to the address on file, and find the account by that token when the new password comes. Use it up once. For a signed-in person, ask for the old password.' },
    }, file),
  });
  return doubt ? byHand(f, doubt) : f;
};

const META = { rule: 'AUZ-02', strength: 'MUST', cwe: ['CWE-287', 'CWE-306'], asvs: ['v5.0.0-6.8.2'], top10: ['A07:2025'] };
// The same in an app that was followed: the value a session is made of.
// A token counts where it is handed back: one that only goes out in a mail signs nobody in.
const SIGNS = (v) => v.call && (/^(?:SignJWT|jwtSign|signJWT|signAsync)$/.test(v.name ?? '') || v.name === 'sign' && /^(?:hono\/jwt|@fastify\/jwt|jsonwebtoken|jose|jwt-simple|@tsndr\/cloudflare-worker-jwt)$/.test(specOf(v) ?? ''));
const isSession = (e) => e.type === 'cookie' && !e.gone && SESSION_COOKIE.test(e.name?.v ?? '') && !NO_SESSION.test(e.name?.v ?? '');
const givenBack = (trace, v) => trace.events.some((e) => isSession(e) && e.v && !!find(e.v, (w) => w === v)) || answers(trace).some((e) => !!find(e.v.k === 'resp' ? e.v.body ?? e.v : e.v, (w) => w === v));
const ofSession = (trace, e) => (isSession(e) ? [e.v] : e.type === 'call' && SIGNS(e.v) && givenBack(trace, e.v) ? e.v.args ?? [] : null);
// A record found by the name that was sent.
const lookedUp = (v, field) => { const sent = (q) => !!q && !!find(q, (w) => w.src?.in === 'body' && w.src.path.at(-1) === field); const row = find(v, (w) => !!w.call && (dataOp(w) ? !dataOp(w).write : /^(?:find|lookup|exists|get)/i.test(w.name ?? ''))); return !!row && (dataOp(row) ? filters(dataOp(row)) : row.args ?? []).some(sent); };
const FOR_DEVELOPERS = /(?:^|[/_-])(?:dev|test|demo|debug|local|mock)(?:[/_-]|$)/i;
const sentWho = (v) => find(v, (w) => w.src?.in === 'body' && WHO.test(w.src.path.at(-1) ?? ''), (w) => !!w.call && !!dataOp(w));
function inApps(root) {
  const out = [];
  out.push(...judgeApps(root, CHECK, META, 'whether they sign in whoever the request names', (r, unknown) => {
    const set = takenInApp(r);
    if (set) { out.push(taken(r, r.file, set)); return true; }
    if (r.method !== 'POST' || signUp(r, apps(root).routes.filter((q) => q.core === r.core)) === 'ordinary') return false;
    for (const [i, e] of r.trace.events.entries()) {
      const who = (e.own || e.mine) && ofSession(r.trace, e)?.map((v) => v && sentWho(v)).find(Boolean);
      if (!who) continue;
      const auth = authAt(r.trace, e.facts, i);
      if (auth.ok) continue;
      const field = who.src.path.at(-1);
      // Only for an address that was looked up and has no account: a sign-up, which takes nobody's.
      if ([...e.facts].some((f) => f.v && f.t === false && lookedUp(f.v, field))) return false;
      if (FOR_DEVELOPERS.test(r.path) && refusals(r.trace).some((q) => [403, 404].includes(q.status) || q.status >= 500 && !q.e.own && !q.e.mine)) { unknown('its name says that it is for whoever works on the app, and where the app refuses it was not followed'); return false; }
      const made = writes(r.trace).some(({ op }) => MAKES.test(op.verb ?? '') && OF_PEOPLE.test(op.table ?? ''));
      // An account made with a password of its own is a sign-up, and nobody else's.
      if (made && r.trace.events.some((q) => q.type === 'call' && (q.v.args ?? []).some((v) => v && find(v, (w) => w.src?.in === 'body' && /pass|pwd/i.test(w.src.path.at(-1) ?? ''))))) return false;
      const at = { file: e.file, line: e.line, ...(e.column ? { column: e.column } : {}) };
      const route = { file: r.file, line: r.line };
      const locations = at.file === r.file && at.line === r.line ? [route] : [route, at];
      const doubt = auth.maybe ? auth.maybe
        : r.trace.spent || r.trace.cut ? 'the way to it is too long to follow to its end'
          : r.trace.events.some((q) => q.type === 'call' && (VERIFIES.test(q.v.name ?? '') || SENDS_MAIL.test(q.v.name ?? '') || ASKS_OTHERS.test(q.v.name ?? ''))) ? 'something it calls may check a proof or send one, and that a wrong one is refused was not followed'
            : [...e.facts].some((f) => (f.eq ?? [f.v]).some((v) => v && find(v, (w) => w.src && PROOF.test(w.src.path.at(-1) ?? '')))) ? 'it is sent something that may be the proof, and what is done with it was not followed'
              : made ? NEW_ACCOUNT : LOOSE.test(field) ? LOOSELY(field) : FOR_DEVELOPERS.test(r.path) ? 'its name says that it is for whoever works on the app, and whether it is there for others could not be told' : null;
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: 'error', fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
        message: believed(r, r.file, field, at, doubt), floor: 'security', detection: ['static'], rules: ['AUZ-02'],
        where: { endpoints: [{ method: r.method, route: r.path }], locations }, extension: extensionOf(locations, r.file),
      });
      out.push(doubt ? byHand(f, doubt) : f);
      return true;
    }
    return false;
  }));
  return out;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const follow = follower(root);
  for (const file of jsFiles(root)) if (!TESTY.test(file)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = ownRoutes(root, file, text, tokens);
    for (const r of routes) {
      const set = takenIn(follow, { r, ctx: follow.own(file, text, tokens), uses });
      if (set) { judged++; findings.push(taken(r, file, set)); continue; }
      if (r.kind === 'action' || r.method !== 'POST' || !r.handler) continue;
      const { from, to, req } = r.handler;
      const body = bodyIn(tokens, from, to, req);
      const fields = [...body.fields].map(([local, x]) => ({ local, field: x.field }));
      const read2 = [...body.fields.values(), ...body.direct].map((x) => x.field);
      const all = flat(tokens, from, to);
      all.forEach((t, k) => { if (t.type === 'name' && body.wholes.has(t.value) && isPunct(all[k + 1], '.') && all[k + 2]?.type === 'name' && !isPunct(all[k - 1], '.')) read2.push(all[k + 2].value); });
      if (!read2.some((x) => WHO.test(x))) continue;
      const ctx = follow.own(file, text, tokens);
      const reach = follow.reach(ctx, [from, to]);
      if (!handsBack(tokens, from, to) || !makesSession(reach)) continue;
      judged++;
      const locals = new Set([...fields.filter((x) => WHO.test(x.field)).map((x) => x.local), ...body.wholes.keys()]);
      const looked = callsIn(tokens, from, to).find((c) => {
        const given = flat(tokens, c.args[0] + 1, c.args[1] - 1);
        return given.some((t, k) => t.type === 'name' && (locals.has(t.value) && !isPunct(given[k - 1], '.') || WHO.test(t.value) && isPunct(given[k - 1], '.') && (isName(given[k - 2], 'body') || body.wholes.has(given[k - 2]?.value)))) && (FINDS.test(c.name) || /user|account|member|customer/i.test(c.name) && !/^(?:create|insert|add|new|register|generate|sign)/i.test(c.name));
      });
      const isWho = (a, b) => { const given = flat(tokens, a, b); return given.some((t, k) => t.type === 'name' && WHO.test(t.value) && (locals.has(t.value) && !isPunct(given[k - 1], '.') && !(isPunct(given[k + 1], ':')) || isPunct(given[k - 1], '.') && (isName(given[k - 2], 'body') || body.wholes.has(given[k - 2]?.value)))); };
      const made = looked ? null : madeOf(follow, ctx, from, to, isWho);
      if (!looked && made === null) continue;
      const issues = (at, c) => { if (/^req(?:uest)?$/.test(c.chain[0] ?? '') && /^(?:login|logIn)$/.test(c.name)) return true; const def = follow.target(at, c); if (def?.ext) return makesSession({ packages: [{ spec: def.ext, name: c.name }], bodies: [] }); return def?.range ? makesSession(follow.reach(def.ctx, def.range, def.within ?? null)) : c.chain.at(-2) === 'jwt' && c.name === 'sign' || c.name === 'SignJWT'; };
      const issued = callsIn(tokens, from, to).filter((c) => looked && c.at >= looked.at && issues(ctx, c)).map((c) => c.at);
      if (made !== null) issued.push(made);
      const calls = [...reach.packages, ...reach.lost, ...reach.bodies.flatMap(({ ctx: c, range }) => callsIn(c.tokens, ...range))];
      const quiet = new Quiet({ check: 'sign-in-unproven', file, line: r.line, route: `${r.method} ${r.path}` });
      if (quiet.weigh(everyPlace(ctx, issued.length ? issued : [to], (k) => bestOf(proofAsked(follow, ctx, from, k), onlyIsThere(tokens, from, to, r, uses) ? null : callerFor(follow, { r, ctx, home: ctx, uses }, k), programFor(follow, ctx, from, k))))) continue;
      quiet.sign(calls.some((c) => VERIFIES.test(c.name) || VERIFIES.test(c.chain.filter(Boolean).join('.')) || ASKS_OTHERS.test(c.chain[0] ?? '')), 'something it calls is named like a check of a proof, and that a wrong one is refused was not followed');
      quiet.sign(calls.some((c) => SENDS_MAIL.test(c.name)), 'it sends a mail, which may be what the sign-in rests on');
      quiet.sign(read2.some((x) => PROOF.test(x)), 'it is sent something that may be the proof, and what is done with it was not followed');
      if (reach.bodies.some(({ ctx: c, range }) => flat(c.tokens, ...range).some((t, k, l) => isName(t, ['headers', 'NODE_ENV']) && isPunct(l[k - 1], '.')))) quiet.sign(true, 'it reads a header or the mode it runs in, and what it does with that was not followed');
      if (byCookie(reach) === 'yes' && !/session/.test(all.map((t) => t.value).join(' '))) quiet.sign(true, 'it reads a cookie, and what it does with that was not followed');
      const whole = all.some((t, k) => t.type === 'name' && body.wholes.has(t.value) && !isPunct(all[k - 1], '.') && !isPunct(all[k + 1], '.') && !isPunct(all[k + 1], '='));
      const who = read2.find((x) => WHO.test(x));
      const some = before(ctx, from, looked?.at ?? made).calls.find((c) => !follow.target(ctx, c) && c.chain.length === 1 && flat(tokens, ...c.args).some((t) => t.type === 'name' && locals.has(t.value)));
      const doubt = whole ? 'the whole body of the request is handed on, and what is asked of it there was not read' : some ? `${some.name} is given it first, and its code was not found` : looked ? null : calls.some((c) => MAKES.test(c.name) && OF_PEOPLE.test(c.chain.filter(Boolean).join('.'))) ? NEW_ACCOUNT : LOOSE.test(who) ? LOOSELY(who) : null;
      const route = { file, line: r.line };
      const seen = tokens[looked?.at ?? made];
      const at = { file, line: seen.line, column: seen.column };
      const locations = at.line === route.line ? [route] : [route, at];
      const nobody = made !== null && !keepsAccounts(root, follow, file);
      // What it is sent that may be the proof, and the call that is given it.
      const proof = read2.find((x) => PROOF.test(x));
      const compared = proof && callsIn(tokens, from, to).find((c) => c.args && VERIFIES.test(c.name) && flat(tokens, ...c.args).some((t) => t.type === 'name' && t.value === proof));
      const around = issued.length ? issued.map((k) => comparedAround(follow, ctx, from, k)) : [null];
      const read3 = around.every(Boolean) && !whole ? around[0] : null;
      const asked = proof ? `and whether the ${proof} it is sent is proved right before that was not settled${compared ? `: ${compared.name}() is given it at line ${tokens[compared.at].line}` : ''}. Where it is not, anyone` : 'and asks for no password, code or token that proves who is calling. Anyone';
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: nobody ? 'warning' : 'error', fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: nobody ? namedOnly(r, file, who, at) : made !== null ? believed(r, file, who, at, doubt ?? quiet.seen) : `${r.method} ${r.path} (${file}:${r.line}) signs in whoever the request names: it finds the account by the ${who} it is sent (line ${at.line}) and hands back a session for it, ${asked} who knows the ${who} of an account gets into it. ${proof ? 'Refuse a wrong one before the session is made.' : `Take the token the provider gave, verify it on the server, and read the ${who} from it.`}`,
        floor: 'security', detection: ['static'], rules: ['AUZ-02'],
        where: { endpoints: [{ method: r.method, route: r.path }], locations },
        extension: extensionOf(locations, file),
      });
      if (read3) {
        const said = text.slice(tokens[read3.a].start, tokens[read3.b].end).replace(/\s+/g, ' ');
        reword(f, `${r.method} ${r.path} (${file}:${r.line}) finds the account by the ${who} it is sent (line ${at.line}) and hands back a session for it only where \`${said.length <= 120 ? said : `${compared?.name ?? 'the comparison'}(...)`}\` holds (line ${read3.line}).`);
        f.kerckhoffs.fix.note = 'Nothing is to be changed for this.';
        findings.push(byHand(f, `the code compares what was sent at line ${read3.line} before it makes a session`));
        continue;
      }
      findings.push(quiet.tell(doubt ? byHand(f, doubt) : f));
    }
  });
  findings.push(...inApps(root));
  return { findings, run: { routes: judged, notes }, incomplete: gaps };
}
