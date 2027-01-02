// unauthenticated-write (AUZ-02): a state-changing route with a path that
// reaches a write before any authentication check. The commonest shape: the
// handler checks ownership only inside if (session) { ... }, so a request
// with no session skips the check and reaches the write.
//
// Read per route (lib/routes.js): the first write in the handler (a query
// whose SQL inserts, updates or deletes, or an insert, update, upsert,
// delete, remove or destroy call) where the caller is not yet known to be
// authenticated: no auth middleware, no refusing guard at the handler's top
// level before it (if (!session) return ...; also inside a top-level try,
// when the guard leaves whichever way: lib/routes.js guardAt), and not
// inside an if (session) block. Judged on DELETE, PUT and PATCH routes always, and on
// POST routes whose handler reads the session itself (a sign-up, a
// contact form or a webhook that never reads one is meant to be open).
// On Hono and Fastify a POST that only adds a row, and refuses nobody, is left
// as not judged: a guest may be meant to.
//
// A check in a function the handler calls, or before its router where another
// file mounts that, is followed (lib/guards.js).
//
// Not seen: a middleware on the route whose name says nothing of auth, and a
// write in a helper the handler calls.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { notReadFindings, untoldFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, authenticatedAt, middlewareOf, authMiddleware, CALLER } from '../lib/routes.js';
import { closing, isName, isPunct, flat, parts } from '../lib/js.js';
import { decode, perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { keepReason, reasonOf } from '../lib/reasons.js';
import { refusedIn } from '../lib/refusal.js';
import { judgeApps, accesses, joinsStaff, adds, filters, writes, ownWrites, holdsOwnSecret, authAt, dataOp, place, find, factsIn, shownBy, refusals, signUp, signUpOf, PEOPLE, signsIn, SESSION, NO_SESSION, TOO_LONG, refusedAt } from '../lib/app/judge.js';
import { chain, isStr, reaches } from '../lib/app/values.js';
import { outsideRoutes } from '../lib/aside.js';
import { TEST as TESTS, apps } from '../lib/app/index.js';
import { specOf } from '../lib/app/known.js';
import { checked } from '../lib/extension.js';
import { UNSURE, weigh } from '../lib/app/weigh.js';
import { kept, quiet } from '../lib/app/quiet.js';
import { byHand } from '../lib/by-hand.js';
import { callsIn, follower } from '../lib/follow.js';
import { NOT_BUILT, aboutWrite, asksAnyone, asksWho, behind, boundTo, callerKnown, keepsNothing, layersBefore, layersOn, limits, notBuilt, onStore, provedByProgram, sendsRequests, signsPeopleIn } from '../lib/guards.js';
import { openWriters } from '../lib/edge-functions.js';
import { expressRoutes, keepsUpload, madeActions } from '../lib/handlers.js';
import { middlewareFor } from '../lib/next.js';
import { projectOf } from '../lib/refs.js';
import { sentNames, usesSent } from '../lib/standing.js';
import { Quiet } from '../lib/quiet.js';
import { mayTurnAway, sentElsewhere } from '../lib/callers.js';
import { asksForCaller, bestOf, callerFor, programFor } from '../lib/proofs.js';
import { reword, swap } from '../lib/said.js';

const TEST = outsideRoutes(TESTS);
export const CHECK = 'unauthenticated-write';
export const REASONS = quiet(CHECK, {
  'only-reads': { says: 'it is a GET, and changes nothing', nothing: true },
  'changes-nothing': { says: 'it was followed to its end, and changes nothing', nothing: true },
  'caller-known': { says: 'a caller nobody knows is refused before the change', breaks: ['drop', 'from-request'] },
  'signs-in': { says: 'the change is part of signing in: the route goes on to make the session', breaks: ['drop'] },
  'ordinary-account': { says: 'it makes the caller an account that may do no more than any other', unbroken: 'what it writes is the reason, and signUp() reads every column of it' },
  'housekeeping': { says: 'the change before the check of who is calling takes nothing the caller chose, and every other change comes after it', breaks: ['drop'] },
  // A call made for a caller already proved is theirs to make.
}, (r, e, i) => { const auth = authAt(r.trace, e.facts, i); return auth.ok || e.type === 'respond' && !!auth.maybe; });
const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\b)?(?:insert|update|delete|upsert|merge|truncate)\b/i;
const WRITE_CALL = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|delete|deleteOne|deleteMany|remove|destroy|create|createMany)$/;
const READS_SESSION = /^(?:sessionOf|getSession|getServerSession|getUser|currentUser|getCurrentUser|verifySession|readSession|getToken|getAuth|auth)$/;

// The first call in the handler that leads to one of the writes in other functions: what refuses has to
// stand before it. A sign-in that renews or ends a session writes too, and cannot come after its own refusal.
function callTo(follow, ctx, from, to, writers) {
  const leads = callsIn(ctx.tokens, from, to).filter((c) => { const def = follow.target(ctx, c); return !!def?.range && follow.reach(def.ctx, def.range, def.within ?? null).bodies.some((b) => writers.some((q) => q.ctx.file === b.ctx.file && q.from === b.range[0])); });
  return (leads.find((c) => !asksForCaller(follow, ctx, c)) ?? (leads.length ? { at: to } : { at: from })).at;
}

// createHash('sha256').update(x), or hmac.update(x) of a name bound to one: node:crypto's update() stores nothing.
const DIGESTS = ['createHash', 'createHmac', 'createSign', 'createVerify', 'createCipheriv', 'createDecipheriv'];
function hashes(ctx, from, i) {
  const { tokens } = ctx;
  let k = i - 2;
  while (k >= from && isPunct(tokens[k], ')')) {
    for (let d = 0; k >= from; k--) if (isPunct(tokens[k], ')')) d++; else if (isPunct(tokens[k], '(') && --d === 0) break;
    k--;
    if (isName(tokens[k], DIGESTS)) return true;
    if (!isPunct(tokens[k - 1], '.')) return false;
    k -= 2;
  }
  const init = tokens[k]?.type === 'name' && !isPunct(tokens[k - 1], '.') ? boundTo(ctx, from, i, tokens[k].value) : null;
  if (!init) return false;
  const at = isPunct(tokens[init[0] + 1], '.') ? init[0] + 2 : init[0];
  return isName(tokens[at], DIGESTS) && isPunct(tokens[at + 1], '(');
}

// The first write in a handler: its token index, or -1.
function firstWrite(ctx, from, to) {
  const { tokens } = ctx;
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    if (WRITE_CALL.test(t.value) && isPunct(tokens[i - 1], '.') && !keepsNothing(ctx, from, i) && !(t.value === 'update' && hashes(ctx, from, i))) return i;
    if (['query', 'execute', 'exec', 'run', 'none', 'any', 'one'].includes(t.value)) {
      const close = closing(tokens, i + 1);
      const first = tokens[i + 2];
      if (close > 0 && first && (first.type === 'str' || first.type === 'tpl') && WRITE_SQL.test(first.value)) return i;
    }
  }
  return -1;
}

// A proof for the first write says nothing of the next: if (user) await log.create(), and then an update
// for everyone. The first place that writes, or may, and that a stranger still gets to; or null.
function leftOpen(follow, way, w) {
  const { ctx, r: { handler: { from, to } } } = way;
  const { tokens } = ctx;
  const at = new Map();
  for (let i = firstWrite(ctx, from, to); i >= 0; i = firstWrite(ctx, i + 1, to)) if (i !== w && onStore(ctx, from, i)) at.set(i, 'writes');
  const writes = new Map();
  const leads = (b) => { const key = `${b.ctx.file}:${b.range[0]}`; if (!writes.has(key)) { const i = firstWrite(b.ctx, ...b.range); writes.set(key, i >= 0 && onStore(b.ctx, b.range[0], i)); } return writes.get(key); };
  for (const c of callsIn(tokens, from, to)) {
    if (c.at === w || at.has(c.at)) continue;
    if (c.name === 'rpc' && c.chain.length > 1) { at.set(c.at, 'runs a function of the database'); continue; }
    const def = follow.target(ctx, c);
    if (def?.range && !asksForCaller(follow, ctx, c) && follow.reach(def.ctx, def.range, def.within ?? null).bodies.some(leads)) at.set(c.at, 'calls what writes');
  }
  for (const [i, does] of [...at].sort((a, b) => a[0] - b[0])) if (!callerFor(follow, way, i)?.proof && !programFor(follow, ctx, from, i)?.proof) return { i, why: `a caller nobody knows is kept from one thing that it writes, and line ${tokens[i].line}, which ${does} too, was not seen to be kept from them` };
  return null;
}

const readsSession = (tokens, from, to, req) => flat(tokens, from, to).some((t, k, all) =>
  (t.type === 'name' && READS_SESSION.test(t.value) && isPunct(all[k + 1], '('))
  || (isName(t, req) && isPunct(all[k + 1], '.') && isName(all[k + 2], ['user', 'session', 'auth'])));

// Where a caller nobody knows yet is meant to come.
const ENTRY = /(?:^|\/)(?:log-?in|log-?out|sign-?in|sign-?up|sign-?out|register|registration|callback|oauth2?|sso|otp|magic-?link|forgot[\w-]*|reset-[\w-]+|(?:password|pw|auth|account)\/reset|verify[\w-]*|verification[\w-]*|refresh[\w-]*|token|webhooks?|unlock|subscribe)(?:\/|$)|(?:^|\/)(?:contact|waitlist|newsletter)(?:\/(?:subscribe|unsubscribe|confirm|join|sign-?up))?\/?$|(?:^|\/)contact\/(?:send|submit|message)\/?$|\/(?:comments?|reactions?)\/?$/i;
// A token, a hook or a refresh of one thing that exists already.
const OF_ONE = /\/[:{][^/]+\/(?:.*\/)?(?:token|refresh[\w-]*|verify[\w-]*|webhooks?|unlock|register|registration)\/?$/i;
// deletePost(id) of @acme/data, a package whose code is not here.
const ofCaller = (w) => w.session || (w.src?.in === 'cookie' && SESSION.test(w.src.path[0] ?? 'session') && !NO_SESSION.test(w.src.path[0] ?? '')) || (w.src?.in === 'header' && /^(?:authorization|cookie|x-(?:api|auth|access)[\w-]*)$/.test(w.src.path[0] ?? 'authorization')) || w.cred;
// What is changed outside of a database: a file, an object in a bucket, a graph.
const OF_FILE = /^(?:unlink|rm|rmdir|writeFile|appendFile|rename|truncate|copyFile)(?:Sync)?$/;
const elsewhere = (v) => {
  const spec = specOf(v) ?? '';
  const sent = (list) => (list ?? []).some((a) => !!find(a, (w) => ['param', 'body', 'query'].includes(w.src?.in)));
  if (/^(?:node:)?fs(?:\/promises)?$|^fs-extra$/.test(spec)) return OF_FILE.test(v.name ?? '') && sent(v.args);
  const command = v.name === 'send' && v.args?.[0];
  if (command?.k === 'x' && /^@aws-sdk\/client-s3$/.test(specOf(command) ?? '')) return /^(?:Delete|Put|Copy)Object/.test(command.name ?? '') && sent(command.args);
  const of = chain(v).map((l) => l.name);
  if (spec === 'stripe') return (['refunds', 'transfers', 'payouts'].some((n) => of.includes(n)) ? /^(?:create|cancel|update|createReversal)$/ : of.includes('subscriptions') ? /^(?:cancel|update|del)$/ : /^del$/).test(v.name ?? '') && sent(v.args);
  if (/^firebase-admin/.test(spec)) return /^(?:setCustomUserClaims|deleteUsers?|updateUser|revokeRefreshTokens)$/.test(v.name ?? '') && sent(v.args);
  return spec === 'neo4j-driver' && /^(?:run|executeQuery)$/.test(v.name ?? '') && isStr(v.args?.[0]) && /\b(?:DELETE|CREATE|MERGE|SET|REMOVE)\b/i.test(v.args[0].v) && sent(v.args);
};
const isKnown = reaches(ofCaller);
// What lets somebody in is no guest's to add.
const GRANTS = /tokens?$|api_?keys?$|secrets?$|credentials?$|members?(?:hips?)?$|roles?$|invit/i;
const LOGS = /^(?:log|debug|info|warn|error|trace|child|capture\w*|track\w*)$/;
// A challenge or a code is used up before it is checked, or it could be tried
// again: part of signing in, where the route goes on to make a session.
const ONE_TIME = /(?:^|_)(?:challenges?|verifications?|nonces?|otps?|one_?times?|magic|(?:reset|login|verification)_?(?:codes?|tokens?|links?)|(?:oauth|auth)_?(?:states?|codes?))(?:_|$)/i;
const words = (s) => s.replace(/([a-z\d])([A-Z])/g, '$1_$2');
const literal = (s) => s.replace(/[^\w]/g, '\\$&');
const inSql = (s) => literal(s).replace(/_/g, '_?').replace(/[A-Z]/g, (c) => `_?${c}`);
// A role the caller sends, limited where no fact of the route says so: a map or
// a switch it is looked up in (OPEN[role]), and an enum or a check in the schema.
function limitedIn(root, files, { column, field }) {
  const read = (file) => { try { return decode(readFileSync(join(root, file))); } catch { return null; } };
  const picks = new RegExp(`\\[\\s*(?:[\\w$]+\\??\\.)*${literal(field)}\\s*(?:as\\s[^\\]]*)?\\]|switch\\s*\\([^)]*\\b${literal(field)}\\b`);
  if (files.map(read).some((text) => text === null || picks.test(text))) return true;
  const schemas = walk(root, (n) => /\.(?:sql|prisma)$/.test(n)).map(read);
  if (schemas.includes(null)) return true;
  const enums = new Set(['enum', ...schemas.flatMap((text) => [...text.matchAll(/\btype\s+(?:"?\w+"?\.)?"?(\w+)"?\s+as\s+enum\b|^\s*enum\s+(\w+)\s*\{/gim)].map((m) => (m[1] ?? m[2]).toLowerCase()))]);
  const checks = new RegExp(`\\bcheck\\s*\\([^;]*\\b${inSql(column)}\\b`, 'i');
  const types = new RegExp(`(?:^|[\\s,(])["\`]?${inSql(column)}["\`]?\\s+(?:"?\\w+"?\\.)?["\`]?(\\w+)`, 'gim');
  return schemas.some((text) => checks.test(text) || [...text.matchAll(types)].some((m) => enums.has(m[1].toLowerCase())));
}

const chosen = (op) => op.rows.concat(filters(op), op.given ?? []).some((v) => find(v, (w) => ['param', 'body', 'query'].includes(w.src?.in)));
// A route's first write with the caller not known: { e, reads, decoded },
// or { judged } when every write is behind a check.
function judge(r, unknown, root, on = REASONS.on(r, unknown)) {
  const staff = joinsStaff(r);
  if (staff?.power) {
    const auth = authAt(r.trace, staff.e.facts, staff.i);
    // The row of an invitation, found by what was sent with it.
    const invited = accesses(r.trace).some(({ op }) => !op.write && holdsOwnSecret(op));
    if (!auth.ok && !auth.maybe) return on.hit({ e: staff.e, staff, doubt: invited ? 'something the caller sends is looked up first, and whether it is an invitation could not be told' : undefined, judged: true });
  }
  // A way in is open to anyone, and so must give no more than any account has.
  if (r.method === 'POST' && ENTRY.test(r.path ?? '')) {
    const made = signUpOf(r, []);
    if (['raised', 'unclear'].includes(made?.kind)) { const auth = authAt(r.trace, made.e.facts, made.i); if (auth.maybe) on.unsure(auth.maybe); else if (!auth.ok) return on.hit({ e: made.e, gives: made.kind, asks: made.asks, sure: made.sure === 'written' || !!made.sure?.some((q) => !limitedIn(root, [r.file, made.e.file], q)), judged: true }); }
  }
  const { trace } = r;
  const known = (v) => isKnown(v) && !!find(v, ofCaller);
  // What the whole app does with a session before any handler (a cookie that
  // is looked up, a visitor who is counted) does not make this route one that
  // asks who is calling.
  const own = trace.events.filter((e) => e.own || e.mine);
  const before = new Set([...(own[0]?.facts ?? [])].map((f) => f.key));
  const reads = own.some((e) => e.type === 'call' && !LOGS.test(e.v.name ?? '') && (dataOp(e.v) ? (e.v.args ?? []).some((a) => !!find(a, (w) => !!w.session)) : (e.v.args ?? []).some(known)))
    || own.some((e) => [...e.facts].some((f) => !before.has(f.key) && (f.eq ?? [f.v]).some((v) => v && known(v))));
  // A hook that changes the row the path names, before anyone was asked.
  const early = writes(trace).filter(({ e, op }) => !e.own && !e.mine && /^(?:update|delete|remove)/i.test(op.verb) && !/\b(\w+)\s*=\s*\1\s*[+-]/i.test(op.sql ?? '') && filters(op).some((v) => find(v, (w) => w.src?.in === 'param')));
  const done = [...ownWrites(trace), ...early, ...trace.events.map((e, i) => ({ e, i, op: null })).filter(({ e }) => (e.own || e.mine) && e.type === 'call' && elsewhere(e.v))].sort((a, b) => a.i - b.i);
  // GET /notes/:id/delete: a link that changes something is a change.
  const link = !['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method);
  if (link && !done.length) { on.safe('only-reads', r); return null; }
  const wayIn = (r.method === 'POST' || link) && ENTRY.test(r.path) && !OF_ONE.test(r.path);
  const makes = r.method === 'POST' && !!done.length && signUp(r, apps(root).routes.filter((q) => q.core === r.core)) === 'ordinary';
  for (const { e, i, op } of on.each(done)) {
    const auth = authAt(trace, e.facts, i);
    if (auth.ok) { on.safe('caller-known', shownBy(trace, auth)); continue; }
    // Rows that have run out are cleared, or a visit is counted, and then it is asked who is calling.
    const asked = op && !chosen(op) && refusals(trace).find((q) => q.status === 401 && q.e.own && q.i > i);
    if (asked && done.some((d) => d.i > asked.i)) { on.safe('housekeeping', asked.e); continue; }
    const session = op && (wayIn || ONE_TIME.test(words(op.table ?? ''))) && signsIn(trace.events.slice(i + 1));
    if (session) {
      const by = authAt(trace, session.facts, trace.events.indexOf(session));
      // A new password kept before the old one is asked for is anyone's to set.
      if (by.ok && PEOPLE.test(op.table ?? '') && op.rows.some((v) => find(v, (w) => w.src?.in === 'body'))) { on.unsure(`it changes an account at ${e.file}:${e.line} before the one who signs in has proved to be its owner`); continue; }
      if (by.ok) { on.safe('signs-in', shownBy(trace, by)); continue; }
      if (makes) { on.safe('ordinary-account', e); continue; }
      on.unsure(`it goes on to make a session at ${session.file}:${session.line}, and what proves who is signing in could not be told`);
      continue;
    }
    if (makes) { on.safe('ordinary-account', e); continue; }
    if (op && /^(?:delete|update|remove|destroy|findOneAnd)/i.test(op.verb) && holdsOwnSecret(op)) { on.unsure(`the change at ${e.file}:${e.line} is found by something the caller sends that is named like a secret: whether it is one could not be told`); continue; }
    // Open when it is set up so: said of the route, and left to whoever knows how it is.
    if (auth.setUp && !wayIn) return on.hit({ e, doubt: auth.maybe, judged: true });
    if (auth.maybe) { on.unsure(auth.maybe); continue; }
    if (staff && staff.e === e) { on.unsure(`${adds(staff)}, at ${e.file}:${e.line}, and no code on the way asks who is calling: whether that is meant could not be told`); continue; }
    if (wayIn) { on.unsure(`its path says callers nobody knows yet come here, and what the change at ${e.file}:${e.line} is for could not be told`); continue; }
    if (link) {
      if (/^(?:delete|remove|destroy|truncate|update)/i.test(op?.verb ?? '') && filters(op).some((v) => find(v, (w) => ['param', 'query'].includes(w.src?.in), (w) => !!w.call && !w.conv && !w.pure))) return on.hit({ e, link: true, doubt: 'it is a GET, and whether the change is one that only its owner should make could not be told', judged: true });
      on.unsure(`it is a GET that changes something at ${e.file}:${e.line}, and no code on the way asks who is calling: whether that is meant could not be told`); continue;
    }
    if (r.method === 'POST' && !reads) { on.unsure(`anyone may ${/^(?:update|delete|remove|destroy|truncate|findOneAnd)/i.test(op?.verb ?? '') ? 'change a record' : /^(?:add|create|insert|push|save|upsert)/i.test(op?.verb ?? '') ? 'add' : 'change something'} with it, at ${e.file}:${e.line}, and no code on the way asks who is calling: whether that is meant could not be told`); continue; }
    // A guest's order, a like, a link shortened: something added, with the
    // session read for whoever has one and nobody refused for having none.
    if (reads && r.method === 'POST' && !auth.decoded && !trace.coded && !/^(?:update|delete|remove|destroy|truncate)/i.test(op?.verb ?? '') && !GRANTS.test(op?.table ?? '') && !refusals(trace).some((q) => [401, 403].includes(q.status))) { on.unsure(`it asks who is calling, and a caller it does not know still gets to the write at ${e.file}:${e.line}: whether that is meant could not be told`); continue; }
    return on.hit({ e, reads, decoded: auth.decoded, judged: true });
  }
  if (!done.length) on.safe('changes-nothing', r); else on.rest();
  return { judged: done.length > 0 };
}

// A visitor with no account is the one these are for.
const FOR_VISITORS = /(?:sign|log)[_ -]?(?:up|in|out|on|off)\b|regist(?:er|ration)|contact|newsletter|subscribe|waitlist|webhook|forgot|reset|verif|otp|oauth|\bsso\b|callback|refresh|\bauth\b/i;
const INTAKE = /lead|feedback|review|rating|comment|message|enquir|inquir|appointment|booking|reserv|order|checkout|cart|donat|apply|application|submission|survey|vote|event|track|analytic|view|visit|click|log|report|rsvp|guest|webhook|hook|callback|cron|session|verification|(?:sign|log)_?-?(?:in|up|out|on)|register|registr|password|otp|oauth|sso|setup|onboard|install|seed|public/i;
// Of a route that a probe found open (checks/live.js): its name alone may lower
// what is said of it, never settle it.
export const forVisitors = (r) => { const words = r.path.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' '); return FOR_VISITORS.test(words) || /\bpublic\b/i.test(words) || r.method === 'POST' && (INTAKE.test(words) || /\b(?:join|accept|invit\w*|rsvp)\b/i.test(words)); };
const SAID = /^(?:message|comment|feedback|rating|subject|enquiry|inquiry)$/i;
const ACCOUNT = /\b(?:users?|accounts?|admins?)\b/i;
// Where a sign-in is under way and nobody is signed in yet.
const UNDER_WAY = /\b(?:auth|login|sign ?in|device|magic|pairing|verification) ?(?:requests?|links?|codes?|flows?|attempts?|challenges?|tokens?)\b|\botps?\b/i;
const PROOF = /(?:token|secret|signature|ticket|nonce)$/i;
const STANDS = 'the check at';
const PAST = 'and a way to the write that goes past it was found';
const NOT_SETTLED = 'and whether it keeps every stranger from the change was not settled';
const NEVER_ASKS = 'nothing on the way to it asks who is calling';
const OTHERS_ASK = `${NEVER_ASKS}, though other code in the project signs people in`;
const OPENS = /^(Check by hand: )(.*?) reaches its write \((.*?)\) with no authentication: (.*?)\. Anyone, signed in or not, can make this change\. Refuse .*? make the change\./;
// What was seen, for a person who is to look: no more than that, and null for a fault the code shows.
const MAY_ASK = /^\w+ runs before it, and whom|^it reads .* from the request|^the request carries a token|looks like a check of who is calling$|^it seems to ask who is calling|some of that may ask who is calling$/;
const leftToSee = (how, why, turns) => {
  // To find nothing and to have seen something that may be it are not the same.
  if (MAY_ASK.test(why)) return ', and whether something on the way turns strangers away was not told. See that it does, or that the change is meant for everyone.';
  const unless = ' If it is not meant for everyone, refuse whoever is not signed in before it.';
  if (turns && !how.startsWith(STANDS)) return `. Before that, ${turns} to some requests, and whether that holds back whoever is not signed in was not told. See that it does, or that the change is meant for everyone.`;
  if (how.startsWith(NEVER_ASKS) || how === 'nothing on the route authenticates the caller') return `, and no check of who is calling was recognised before it.${unless}`;
  if (how.startsWith("the handler reads the caller's")) return `. The handler reads the caller's credentials, and a request without them was not seen to be refused before the change.${unless}`;
  if (how.startsWith(STANDS)) return `. T${how.slice(1).replace(PAST, NOT_SETTLED)}. See that nobody gets to the change without it.`;
  return how.startsWith('whether the check') ? `, and ${how}.${unless}` : null;
};
const A_FEW = 5;
const CLIENT_POLICY = 'the database may refuse it by a policy on the table, which is not in the code of the route';
// Why a new row that anyone can write may be meant, or null where the code
// shows that the project knows its people and this route asks for none.
function meant(follow, home, { r, ctx, uses, layers, project }, at, sent) {
  const { from, to } = r.handler;
  const about = aboutWrite(at.ctx, at.from, at.w);
  const words = `${r.path} ${r.kind === 'action' ? r.handler.name : ''} ${about} ${at.ctx.tokens[at.w + 2]?.type === 'name' ? at.ctx.tokens[at.w + 2].value : ''}`.replace(/([a-z])([A-Z])/g, '$1 $2');
  if (!signsPeopleIn(follow, project)) return 'no sign-in that is known here was found in the project, so it may be meant to be open, or to run where only its owner gets to it';
  if (/\/internal(?:\/|$)/i.test(r.path)) return 'its address calls it internal, and whether others are kept from reaching it is for the proxy or the compose file to say';
  if (INTAKE.test(words) || [...sent.values()].some((f) => SAID.test(f))) return 'its name, or what it is sent, is of a kind that is often open on purpose';
  if (/supabase/i.test(about)) return CLIENT_POLICY;
  if ([follow.reach(ctx, [from, to]), ...layers].some(limits)) return 'it counts how often it is called, as a route that is open on purpose does';
  if (r.kind === 'action' && middlewareFor(follow.root, project === '.' ? '' : project)?.auth) return 'the middleware of the project asks for a sign-in on its pages, and whether a page it leaves open can reach this action could not be told';
  return null;
}

// creators.set(name, { name, wallet }) on a Map of the whole module that is
// read elsewhere in the file: whoever sends the same key again takes the
// place of what is there. A cache or a counter holds nothing that was sent.
function overwrites(home, r, ctx) {
  if (r.kind || ctx !== home || !r.handler.req) return null;
  const { tokens } = ctx;
  const { from, to, req } = r.handler;
  const sent = sentNames(ctx, from, to, ['params', 'body', 'query'].map((p) => [req, p]));
  for (let i = from; i <= to; i++) {
    if (!isName(tokens[i], 'set') || !isPunct(tokens[i - 1], '.') || tokens[i - 2]?.type !== 'name' || isPunct(tokens[i - 3], '.') || !isPunct(tokens[i + 1], '(')) continue;
    const name = tokens[i - 2].value;
    const [key, value] = parts(tokens, i + 1, closing(tokens, i + 1));
    if (!key || !value || !isPunct(tokens[value[0]], '{') || !usesSent(tokens, ...key, sent) || !usesSent(tokens, value[0] + 1, value[1], sent) && !tokens.slice(...value).some((t, k, all) => sent.has(t.value) && (isPunct(all[k + 1], ',') || isPunct(all[k + 1], '}') || k === all.length - 1))) continue;
    const made = tokens.some((t, k) => isName(t, 'const') && isName(tokens[k + 1], name) && isPunct(tokens[k + 2], '=') && isName(tokens[k + 3], 'new') && isName(tokens[k + 4], 'Map'));
    const read = tokens.some((t, k) => (k < from || k > to) && isName(t, name) && isPunct(tokens[k + 1], '.') && isName(tokens[k + 2], ['get', 'values', 'entries']));
    if (made && read) return { at: i, name };
  }
  return null;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const stood = new Map();
  const turnedBy = new Map();
  const asksOf = new Map();
  let judged = 0;
  const follow = follower(root);
  const report = (r, write, how, named, locations, gives = null, open = null, staff = null, sure = false, asked = null) => {
    const doubt = open ?? (gives === 'unclear' ? `it is a sign-up, and ${asked ? `which ${asked} a caller may ask for` : 'what the new account may do'} could not be read from the code` : r.framework && r.method === 'POST' && !/^(?:delete|remove|destroy|truncate)/i.test(dataOp(write.v)?.verb ?? '') && /\/public\//i.test(`${r.path}/`) && !/admin|private|internal/i.test(r.path) ? 'its path calls it public, and whether this change is meant for everyone is for whoever wrote it to say' : null);
    findings.push(weigh(r.framework, finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
      message: staff ? `${r.method} ${r.path} asks nobody who they are, and ${adds(staff)} (${write.file}:${write.line}). Refuse everyone who is not already an admin before the row is written, and make the first one with a script or a setting.` : gives ? `${r.method} ${r.path} is open to anyone, and ${gives === 'raised' ? 'the account it makes is given more than an ordinary one, or as much as the request asks for' : asked ? `the account it makes takes its ${asked} from the request` : 'what the account it makes may do could not be read'} (${write.file}:${write.line}). Give a new account the least there is, in the code and not from the request, and let someone who is already an admin raise it.` : `${r.method} ${r.path} reaches its write (${write.file}:${write.line}) with no authentication: ${how}. Anyone, signed in or not, can make this change. Refuse unauthenticated requests before the handler runs (auth middleware on the route${named ? '' : ', such as requireUser'}) or at its top (if (!session) return 401), and then check the caller may make the change.`,
      floor: 'security',
      detection: ['static'],
      rules: ['AUZ-02'],
      where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-862', 'CWE-306'],
        asvs: ['v5.0.0-8.2.1'],
        top10: ['A01:2025', 'A07:2025'],
        fix: {
          kind: 'guided',
          locations,
          note: staff ? 'Put the check for an admin on the route, before the row is written. Make the first admin with a script or a setting.' : gives ? 'Set the role of a new account to the least there is, on the server. Make the first admin with a script or a setting, and have an admin raise anyone else.' : 'Authenticate first, on every path: put the auth middleware on the route, or refuse at the top of the handler when there is no session, before any branch. Then check the caller owns what they change.',
        },
      }, r.file),
    }), doubt ?? (staff || sure ? false : null)));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = routesIn(file, text, tokens);
    const home = follow.own(file, text, tokens);
    // The rest of the routes: a new row that nobody was asked for, and every
    // one whose handler is not in the file or takes typed parameters.
    if (!TEST.test(file)) for (const { r, ctx, layer, given, other } of [...expressRoutes(follow, home, routes), ...madeActions(follow, home).map((m) => ({ ...m, ctx: home }))]) {
      if (other || !['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method) || !r.handler || !r.kind && sendsRequests(follow, home, r.call)) continue;
      const { from, to, req } = r.handler;
      if (!layer && ctx === home && routes.some((q) => q.call === r.call && q.handler) && (r.method !== 'POST' || readsSession(tokens, from, to, req)) && firstWrite(ctx, from, to) >= 0) continue;
      const here = firstWrite(ctx, from, to);
      const reach = follow.reach(ctx, [from, to]);
      // In the handler, or in a function it calls.
      const writers = here >= 0 ? [] : reach.bodies.slice(1).map((b) => ({ ctx: b.ctx, from: b.range[0], w: firstWrite(b.ctx, ...b.range) })).filter((b) => b.w >= 0 && onStore(b.ctx, b.from, b.w));
      let at = here >= 0 ? (onStore(ctx, from, here) ? { ctx, from, w: here } : null) : writers[0];
      const kept = at ? -1 : keepsUpload(follow, home, r);
      if (!at && kept >= 0) at = { ctx: home, from: kept, w: kept };
      const stored = at ? null : overwrites(home, r, ctx);
      if (stored) at = { ctx, from, w: stored.at };
      if (!at) continue;
      const w = stored ? stored.at : at.ctx === ctx && here >= 0 ? here : at.ctx === home && kept >= 0 ? to : callTo(follow, ctx, from, to, writers);
      judged++;
      const layers = layer ? [layer] : r.kind ? [] : [...layersOn(follow, home, r), ...layersBefore(follow, home, r, uses)];
      const quiet = new Quiet({ check: 'unauthenticated-write', file, line: r.line, route: `${r.method} ${r.path}` });
      const way = { r, ctx, home, uses, layer };
      const held = [callerFor(follow, way, w), programFor(follow, ctx, from, w)];
      const left = held.some((h) => h?.proof) ? leftOpen(follow, way, w) : null;
      if (left) { quiet.sign(true, left.why); at = { ctx, from, w: left.i }; } else if (quiet.weigh(bestOf(...held))) continue;
      quiet.sign(layer === null, 'it is made by a function whose code was not found');
      quiet.sign(layers.some(asksWho), 'a layer in front of it looks like a check of who is calling');
      const asks = asksAnyone(here >= 0 ? follow.reach(ctx, [from, w]) : reach);
      quiet.sign(asks, 'it seems to ask who is calling, and what it does with the answer was not followed');
      const sources = r.kind === 'action' && given ? given.flatMap(([a]) => (tokens[a].type === 'name' ? [[tokens[a].value]] : [])) : req ? ['params', 'body', 'query'].map((p) => [req, p]) : [];
      const sent = sentNames(ctx, from, to, sources);
      const makes = ACCOUNT.test(aboutWrite(at.ctx, at.from, at.w)) && /^(?:create|insert)/.test(at.ctx.tokens[at.w].value);
      quiet.sign(makes, 'it makes an account, which is most often open to everyone');
      if (FOR_VISITORS.test(`${file.split('/').at(-1)} ${r.path.replace(/\([^)]*\)$/, '')} ${r.handler.name ?? ''}`.replace(/([a-z])([A-Z])/g, '$1 $2'))) quiet.sign(true, 'by its name it is for visitors who are not signed in');
      const project = projectOf(root, file) ?? '.';
      const spoken = `${aboutWrite(at.ctx, at.from, at.w)} ${at.ctx.tokens[at.w + 2]?.type === 'name' ? at.ctx.tokens[at.w + 2].value : ''}`.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
      quiet.sign(UNDER_WAY.test(spoken), 'by its name what it writes belongs to a sign-in that is under way');
      const may = r.kind === 'nest' && !makes ? mayTurnAway(follow, home, r) : null;
      const why = may ?? (stored ? `it keeps this in memory only (${stored.name}), and what rests on it could not be told` : [...sent.values()].some((f) => PROOF.test(f)) ? 'the request carries a token, which the caller may have to know before anything is changed' : asks === null ? 'it runs more code than was followed, and some of that may ask who is calling' : meant(follow, home, { r, ctx, uses, layers, project }, at, sent));
      const elsewhere = stored || kept >= 0 ? null : sentElsewhere(follow, at.ctx, at.w);
      const route = { file, line: r.line };
      const write = { file: at.ctx.file, line: at.ctx.tokens[at.w].line, column: at.ctx.tokens[at.w].column };
      report({ method: r.method, path: r.path, file }, write, signsPeopleIn(follow, project) ? OTHERS_ASK : NEVER_ASKS, false, write.file === file && write.line === route.line ? [route] : [route, write]);
      if (notBuilt(follow, home, r)) byHand(findings.at(-1), NOT_BUILT);
      else if (elsewhere) { asksOf.set(findings.at(-1), elsewhere); byHand(findings.at(-1), 'the other server is the one to ask who is calling, and what it does was not read here'); }
      else if (why) byHand(findings.at(-1), why);
      quiet.tell(findings.at(-1));
      if (held[0] && !left) stood.set(findings.at(-1), { r, file, why: held[0].says });
    }
    for (const r of routes) {
      if (!['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method) || !r.handler) continue;
      const { from, to, req } = r.handler;
      const reads = readsSession(tokens, from, to, req);
      if (r.method === 'POST' && !reads) continue;
      const ctx = follow.own(file, text, tokens);
      let w = firstWrite(ctx, from, to);
      if (w < 0) continue;
      judged++;
      const quiet = new Quiet({ check: 'unauthenticated-write', file, line: r.line, route: `${r.method} ${r.path}` });
      const held = [callerFor(follow, { r, ctx, home, uses }, w), programFor(follow, ctx, from, w)];
      const left = held.some((h) => h?.proof) ? leftOpen(follow, { r, ctx, home, uses }, w) : null;
      if (left) { quiet.sign(true, left.why); w = left.i; } else if (quiet.weigh(bestOf(...held))) continue;
      const route = { file, line: r.line };
      const write = { file, line: tokens[w].line, column: tokens[w].column };
      const locations = write.line === route.line ? [route] : [route, write];
      if (r.uncovered) locations.push(r.uncovered);
      // The first if before the write that tests the caller: the check a
      // request with no session skips, and where the fix goes.
      const branch = flat(tokens, from, w).find((t, k, all) => isName(t, 'if') && isPunct(all[k + 1], '(') && all.slice(k + 2, k + 12).some((x) => x.type === 'name' && CALLER.test(x.value)));
      const branches = !!branch;
      if (reads && branch && branch.line !== route.line && branch.line !== write.line) locations.push({ file, line: branch.line, column: branch.column });
      const how = [
        reads && branches ? 'the handler reads the session but checks it only in a branch (if (session) { ... }, if (session && ...)), so a request with no session skips the check'
          : reads ? 'the handler reads the session and never refuses a request without one'
            : 'nothing on the route authenticates the caller',
        r.uncovered ? `; ${r.uncovered.file} authenticates the paths its matcher lists, and the matcher (line ${r.uncovered.line}) leaves ${r.path} out` : '',
      ].join('');
      report({ method: r.method, path: r.path, file }, write, how, middlewareOf(r, uses).some((m) => authMiddleware(m.name)), locations);
      const turned = refusedIn(follow, ctx, [from, w], [401, 403]);
      turnedBy.set(findings.at(-1), turned && `${turned.file}:${turned.line} answers ${turned.status}`);
      if (notBuilt(follow, ctx, r)) byHand(findings.at(-1), NOT_BUILT);
      quiet.tell(findings.at(-1));
      if (held[0] && !left && !reads) stood.set(findings.at(-1), { r, file, why: held[0].says });
    }
  });
  const meta = { rule: 'AUZ-02', strength: 'MUST', cwe: ['CWE-862', 'CWE-306'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025', 'A07:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether they change data with no sign-in', (r, unknown, on) => {
    const hit = judge(r, unknown, root, on);
    if (hit?.judged) judged++;
    if (!hit?.e) return false;
    const way = apps(root).spelled(r, (trace) => { let why = null; return judge({ ...r, trace }, (w) => { why ??= w; }, root)?.e ? true : why && !/ for this path /.test(why) ? undefined : false; });
    if (way === null) { unknown(`what a check on the way makes of the address could not be followed for every spelling of it. The address as it is written is refused, and so are the other spellings tried; whether another gets to the write at ${hit.e.file}:${hit.e.line} could not be told`); return false; }
    const route = { file: r.file, line: r.line };
    // startsWith('/api/') that only says when a cookie is renewed lets nobody by:
    // it does where a path read as the router reads it is refused.
    const plain = r.trace.coded ? apps(root).plainly(r) : null;
    let left = null;
    const same = !!plain && !!judge({ ...r, trace: plain }, (why) => { left ??= why; }, root)?.e;
    // Only a reading that came to its end can say that the other spelling is refused.
    const short = !!(plain?.spent || plain?.cut);
    const raw = way && !way.coded || same || short ? null : r.trace.coded ?? way?.trace.coded;
    const turned = short && !same && refusals(r.trace).find((q) => q.status === 401 && q.i < hit.e.index);
    if (short && !same) { unknown(turned ? `the check at ${turned.e.file}:${turned.e.line} answers 401, and the way past it is too long to follow to its end` : TOO_LONG); return false; }
    const asked = (r.trace.spent || r.trace.cut || plain?.spent) && refusals(r.trace).find((q) => q.status === 401 && !q.e.own && !q.e.mine);
    if (asked && (!raw || left || plain?.spent)) hit.doubt ??= `the check at ${asked.e.file}:${asked.e.line} answers 401, and the way past it is too long to follow to its end`;
    const stands = !hit.link && !raw && !hit.decoded && !hit.doubt && !hit.staff && !hit.gives && refusals(r.trace).find((q) => q.status === 401 && q.e.line > 1);
    const how = hit.link ? 'nothing on the route authenticates the caller' : stands ? `${STANDS} ${stands.e.file}:${stands.e.line} answers 401, ${PAST}` : hit.doubt ? 'whether the check of who is calling stands in its way could not be told' : raw ? `the check at ${raw.file}:${raw.line} reads the path as the caller wrote it, and the router decodes it first, so a letter written as %61 gets past the check and still reaches this route (compare ${r.framework === 'Fastify' ? 'request.routeOptions.url' : 'c.req.path'} instead)`
      : hit.decoded ? 'the handler reads a token and never checks its signature, so anyone can write one'
      : hit.reads ? 'the handler reads the caller\'s credentials, and a request without them, or with ones that are not good, still gets to it' : 'nothing on the route authenticates the caller';
    report(r, { ...hit.e, ...place(hit.e) }, how, false, place(hit.e).file === r.file && place(hit.e).line === r.line ? [route] : [route, place(hit.e)], hit.gives, hit.doubt, hit.staff, hit.sure, hit.asks);
    // 404 for a row that what was sent does not find: a code, or the secret of a client.
    turnedBy.set(findings.at(-1), refusedAt(r.trace, hit.e.index, [401, 403, 404]));
    return true;
  }, null, REASONS));
  // A check that stands there is not one that was not found. Said route by
  // route for a few, and once for all where a whole project is built so.
  for (const some of Map.groupBy([...stood], ([, { file }]) => projectOf(root, file) ?? '.').values()) {
    if (some.length > A_FEW) {
      for (const [f] of some) findings.splice(findings.indexOf(f), 1);
      findings.push(...untoldFindings(root, CHECK, meta, some.map(([, at]) => at), 'change data, and something that stands before the change looks like a check of who is calling. Whether it turns away everyone who is not signed in was not followed', null, 'check-not-followed'));
    } else for (const [f, { why }] of some) if (f.kerckhoffs.byHand) swap(f, OPENS, (all, by, route, at) => `${by}${route} changes data (${at}), and what stands before the change was not followed to its end: ${why}. See that it turns away everyone who is not signed in.`);
  }
  findings.push(...notReadFindings(root, CHECK, meta, 'which of its routes change data with no sign-in'));
  for (const f of openWriters(root, notes)) perFile(gaps, f.file, () => {
    judged++;
    const words = f.name.replace(/[-_]/g, ' ');
    const place = { file: f.file, line: f.line, column: f.column };
    report({ method: 'POST', path: `/functions/v1/${f.name}`, file: f.file }, place, `${f.config} sets verify_jwt = false for it, and the function asks for no token or secret, so it runs for whoever calls its address${f.spends ? ', spending the paid key it calls another service with,' : ''} and writes with the service role, past row-level security`, false, [place]);
    const said = findings.at(-1);
    if (f.asks === 'maybe') byHand(said, 'it hands the request to a function in another file, which may ask who is calling');
    else if (FOR_VISITORS.test(words) || INTAKE.test(words)) byHand(said, 'its name says that a visitor with no account, or another service, is meant to call it');
  });
  // What is left to a person may have been asked in a way that was not followed: a password, a signature.
  // One that names a fault of the check it saw keeps its words.
  for (const f of findings) {
    if (!f.kerckhoffs.byHand) {
      // lib/turned-down.js leaves most of these to a person later, in these words.
      const said = `Check by hand: ${f.message}`.match(OPENS);
      const turns = turnedBy.get(f);
      const seen = said && leftToSee(said[4], '', turns);
      if (seen) keepReason(f, reasonOf(f) ?? (turns ? 'what that refusal asks for was not judged' : 'whether the host, or a proxy in front of the app, asks who is calling cannot be seen in the code'), { seen: `${said[2]} changes data (${said[3]})${seen}` });
      continue;
    }
    const said = f.message.match(OPENS);
    const seen = said && leftToSee(said[4], f.kerckhoffs.byHand.why, turnedBy.get(f));
    const other = said && asksOf.get(f);
    if (other) { reword(f, `${said[1]}${said[2]} asks another server for a change (${said[3]}) through ${other.name} (${other.file}:${other.line}), and no check of who is calling was recognised before it here. See that the other server turns away whoever is not signed in, and that what is sent along says who that is.${f.message.slice(said[0].length)}`); continue; }
    if (seen) reword(f, `${said[1]}${said[2]} changes data (${said[3]})${seen}${f.message.slice(said[0].length)}`);
    // What may stand in front was just named.
    if (seen && (turnedBy.get(f) || said[4].startsWith(STANDS))) swap(f, UNSURE[CHECK], 'the check that stands before it was not judged');
  }
  return { findings, run: { judged, notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
