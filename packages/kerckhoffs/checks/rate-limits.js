// Rate limits (LIM-01 to LIM-04), static half, over lib/limits.js. Four
// checks, judged per project (the directory holding package.json):
//   auth-rate-limit        LIM-01  a POST to a sign-in, sign-up, reset,
//                                  one-time-code or token route that runs
//                                  no limiter; a Next.js server action
//                                  named for one (signIn, signUp,
//                                  resetPassword, verifyOtp)
//   limiter-unmounted      LIM-02  a limiter defined and never used; it
//                                  names the open authentication routes,
//                                  which are then not reported again (on
//                                  Hono and Fastify each is, by itself)
//   limiter-spoofable-key  LIM-03  a limiter keyed on X-Forwarded-For or
//                                  another header the client sets
//   costly-unlimited       LIM-04  a route that sends email or SMS, or
//                                  calls a paid AI API, with no limiter
//                                  (authentication and admin routes aside)
//                                  and, on Hono and Fastify, one that
//                                  runs a model on the project's own server
//                                  for a caller who is not signed in
// A route handler calling a managed auth service (Supabase auth's
// signInWithPassword, signUp, signInWithOtp, resetPasswordForEmail,
// verifyOtp) is limited by that service, and is left to a person, since
// how is not in the code. A limit is also looked for in the functions the
// handler calls and in what runs before its router where that is mounted
// (lib/guards.js). Only a limiter package that the route itself runs is taken
// for enough: tries counted in the project's own code are left to a person. Not read: one applied by the host (a WAF, an edge rule).
// A route that takes only a long random token, and a costly one behind a
// permission, are left to a person. So is a route whose address only holds the
// word session, token or refresh, where nothing else speaks for a sign-in.
// limiter-spoofable-key is a warning where the limit guards neither a sign-in
// nor something that costs money.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf } from '../lib/routes.js';
import { projectOf } from '../lib/refs.js';
import { definitionsIn, usedIn, consumesIn, headersRead, spoofedNames, LIMIT_NAME, SPOOFABLE } from '../lib/limits.js';
import { closing, isPunct, isName } from '../lib/js.js';
import { decode, perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, dataOp, parameters, signedBy, operations, refusals, limitedAt, limiterCalls, turnedBy, widened, eitherWay, authAt, adminAt, answers, refusesWith, handsOver, shownBy, accesses, filters, opaque, CARRIES, endpointOf, place, find, factsIn, hasInput, opens, random, isCaller, authsIn, proof } from '../lib/app/judge.js';
import { onCloudflare, setByHost } from '../lib/app/hosts.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { alts, chain, con, settled, isStr, shape, meetAll, reaches, SIGN_IN } from '../lib/app/values.js';
import { apps, otherRouter } from '../lib/app/index.js';
import { specOf } from '../lib/app/known.js';
import { checked } from '../lib/extension.js';
import { frameworkAt, weigh } from '../lib/app/weigh.js';
import { limiterFor, servedBy } from '../lib/served.js';
import { isAside } from '../lib/aside.js';
import { HANDS_OUT } from '../lib/app/left.js';
import { kept, quiet, restsOn } from '../lib/app/quiet.js';
import { bodyIn } from '../lib/body.js';
import { byHand } from '../lib/by-hand.js';
import { callsIn, expressionEnd, follower } from '../lib/follow.js';
import { NOT_BUILT, behind, boundTo, guessable, layersOn, limitSeen, namesRead, sentNoSecret, signsSomebodyIn, limitedFirst, limits, notBuilt, opensSession, provedByProgram, restrictedTo, sendsRequests } from '../lib/guards.js';
import { PLAIN } from '../lib/plain.js';
import { refusedBefore, refusedIn } from '../lib/refusal.js';
import { Quiet, aside } from '../lib/quiet.js';
import { stagesOf } from '../lib/nest-handlers.js';
import { adminFor, eachFrom, everyPlace, limitFor, limitIn, bestOf, programFor } from '../lib/proofs.js';
import { meansFor } from '../lib/harm.js';

// Where a password or a code is first tried, or the end of the handler.
const firstTry = (tokens, from, to) => callsIn(tokens, from, to).find((c) => /^(?:compare(?:Sync)?|verify\w*|sign_?in\w*|sign_?up\w*|log_?in\w*|authenticate\w*|send\w*)$/i.test(c.name))?.at ?? to;
export const CHECKS = ['auth-rate-limit', 'limiter-unmounted', 'limiter-spoofable-key', 'costly-unlimited'];
// Every database call is looked at, also through a client that is generated and
// not in the repository.
const PRISMA = /^(?:find|count|aggregate|groupBy|create|update|upsert|delete)[A-Z]?\w*$/;
const asksData = (e) => e.type === 'call' && (!!dataOp(e.v) || PRISMA.test(e.v.name ?? '') && chain(e.v).length === 3 && chain(e.v)[0].v.name === 'PrismaClient');
// With one limiter gone, another may be left that counts by what the caller picks.
const LIMITED = { says: 'requests are counted, and turned away past a limit, before it', breaks: ['unlimited', 'uncounted', 'counted-elsewhere', 'skipped', 'chosen-limit', 'not-started'], other: 'limiter-spoofable-key' };
export const REASONS = {
  'auth-rate-limit': quiet('auth-rate-limit', {
    'nothing-to-guess': { says: 'it was read to its end, and nothing sent to it is tried against a secret that is kept', nothing: true, other: ['unauthenticated-write', 'deny-by-default'] },
    limited: LIMITED,
    'caller-known': { says: 'a caller nobody knows is refused before it, and no password or code is asked for', breaks: ['drop', 'from-request'] },
    'starts-elsewhere': { says: 'it sends the caller on to sign in somewhere else, and what it reads is a choice from a list', nothing: true },
    'answers-the-same': { says: 'it answers the same whatever is sent', nothing: true },
    'service-limits': { says: 'the sign-in is a call of a service that counts tries itself', breaks: ['switched-off'] },
    // A call made for a caller already known, or one counted, is no stranger's guess.
  }, (r, e, i) => asksData(e) || e.type === 'call' && !!costs(e.v) || authAt(r.trace, e.facts, i).ok || limitedAt(r.trace, e.facts, i, 'bad').ok),
  'costly-unlimited': quiet('costly-unlimited', {
    'nothing-paid': { says: 'it was read to its end, and calls nothing that is paid for', nothing: true },
    limited: LIMITED,
    administrator: { says: 'only an administrator gets to it', breaks: ['drop', 'from-request'] },
    'server-of-its-own': { says: 'only a caller that signs the request or shows a secret kept here gets to it', breaks: ['drop', 'from-request'] },
    'to-ourselves': { says: 'it tells of a failure, at an address the project wrote down', breaks: ['to-anyone', 'copied-to-anyone'] },
    'own-machine': { says: 'the model runs on this machine, and only a caller who is signed in gets to it', breaks: ['drop', 'from-request'] },
    'sent-once': { says: 'it is sent once for each row, and rows are not there for the asking', breaks: ['drop'] },
  }, (r, e, i) => asksData(e) || adminAt(e.facts) || [...e.facts].some(signedBy) || limitedAt(r.trace, e.facts, i, 'good').ok),
  'limiter-spoofable-key': quiet('limiter-spoofable-key', {
    'no-limiter': { says: 'it was read to its end, and no limiter runs on it', nothing: true, other: 'costly-unlimited' },
    'not-chosen': { says: 'what its limiter counts by is not for the caller to choose', breaks: ['chosen-key'], other: 'costly-unlimited' },
    'address-too': { says: 'callers are turned away by the address of the connection before it', breaks: ['chosen-key', 'ignored', 'skipped'] },
    // What sends a mail or asks a model turns nobody away.
  }, (r, e) => asksData(e) || e.type === 'call' && !!costs(e.v)),
  'limiter-unmounted': quiet('limiter-unmounted', {
    'no-limiter': { says: 'it runs none of the limiters the project makes', nothing: true },
    'runs-one': { says: 'it runs the limiter', breaks: ['unmounted'] },
    // What a call does with something else runs no limiter made here.
  }, (r, e) => e.type !== 'call' || !(e.v.args ?? []).some((a) => find(a, (w) => /ratelimit|rate-limit|rate-limiter/i.test(specOf(w) ?? '')))),
};
const AUTH_PATH = /(?:^|\/)(?:log-?in|sign-?in|sign-?up|register(?!\/(?:notifications?|devices?|push|webhooks?)(?:\/|$))|forgot-?password|reset-?password|password-?reset|password\/(?:reset|forgot)|otp|one-time-code|magic-?link|verify-?(?:code|otp|email)|2fa|mfa|totp|token|refresh|sessions?)(?:\/|$)/i;
// A chat, a payment and an import have sessions too, and a feed is refreshed:
// these words speak of a sign-in only at the end of a path, after nothing that
// names another thing, and where what is sent or kept says the same.
const ALSO_OTHER = /(?:^|\/)(?:token|refresh|sessions?)(?=\/|$)/gi;
function otherSession(path, signs) {
  if (AUTH_PATH.test(path.replace(ALSO_OTHER, ''))) return false;
  return !signs();
}
// Nothing but one of these words speaks for a sign-in: the word, or null.
const onlyAWord = (path) => (AUTH_PATH.test(path.replace(ALSO_OTHER, '')) ? null : path.match(ALSO_OTHER)?.[0].replace('/', '') ?? null);
const wordMessage = (r, word) => `${r.method} ${r.path} has the word ${word} in its address, as a part of signing in may have, and no rate limit was found in front of it. Nothing else speaks for a sign-in: no password, code or token was seen by name in what its handler reads of the request, and it was not seen to open a session for anybody. Where it does open or renew the session of a person, limit how often one client may ask.`;
const WORD_FIX = 'Nothing, where this is another kind of session or token. Where it signs somebody in or renews their session, add a limiter before the handler, keyed on the client address and on the account.';
const LONG_ONE = 'all it is sent is a token or a key that is made by a program, which nobody guesses where it is long and random, and how long it is was not read';
const NO_SECRET = 'nothing it is sent was seen to be a secret, so a limit alone would mend little here';
// /login/:provider, /oauth/callback: the code is one that another service gave out.
// One sent beside an address or a name is the app's own, and short.
const WHOSE = /mail|phone|mobile|user|login|account/i;
const ELSEWHERE = /\/[:*]\w*provider|\/(?:oauth2?|oidc|sso)(?:\/|$)/i;
const ITS_CODE = 'its address speaks of a sign-in through another service, whose codes are made by a program and not guessed, and whether this one is such a code was not read';
const HELD = (by) => `${by.name} looks like the limit that is asked for here, and only its settings are left to look at`;
// A new password for the record its path names: whoever sends it guesses nothing.
const setsAnothers = (path, body) => /\/:\w*id\/(?:re)?set-?password\/?$/i.test(path) && !body.wholes.size && !body.through.size
  && body.fields.size + body.direct.length > 0 && [...body.fields.values(), ...body.direct].every((f) => !/pin$|otp|code|answer|token|key|old|current|mail|phone|user/i.test(f.field));
// What a mount is called says what a route is for only where the route has no
// word of its own: POST / under /login signs in, /setup under /mfa does not.
const saysFor = (r) => (/[^/:*]/.test((r.within ?? '').replace(/[:*][^/]*/g, '')) ? r.within : r.path);
// A Next.js server action has no path; its name says what it is for.
// What a passkey signs is not found by trying, however often.
const PASSKEY = /(?:^|\/)(?:passkeys?|webauthn|fido2?)\//i;
const AUTH_ACTION = /^(?:log-?in|sign-?in|sign-?up|register|forgot|reset|requestReset|sendOtp|verify(?:Otp|Code|Email)|sendMagicLink|magicLink|authenticate)/i;
const MANAGED = /\.auth\.(?:signInWithPassword|signUp|signInWithOtp|resetPasswordForEmail|verifyOtp|signInWithIdToken)\s*\(/;
const ADMIN = /admin|staff|role/i;
// Calls that cost money or reach someone's inbox or phone.
const COSTLY = [
  [/^(?:sendMail|sendEmail|sendSms|sendSMS|sendText)$/, 'sends a message'],
  [/^emails\.send$|^sgMail\.send$|^sendgrid\.send$|^mail\.send$/, 'sends email'],
  [/^messages\.create$/, 'sends a message (email, SMS or a paid model)'],
  [/^(?:completions|responses|embeddings)\.create$|^images\.generate$/, 'calls a paid AI API'],
  [/^(?:generateText|streamText|generateObject|generateContent)$/, 'calls a paid AI API'],
];
export const META = {
  'auth-rate-limit': { rule: 'LIM-01', strength: 'MUST', severity: 'error', cwe: ['CWE-307'], asvs: ['v5.0.0-6.1.1', 'v5.0.0-6.3.1'], top10: ['A07:2025'] },
  'limiter-unmounted': { rule: 'LIM-02', strength: 'MUST', severity: 'error', cwe: ['CWE-307'], top10: ['A07:2025'] },
  'limiter-spoofable-key': { rule: 'LIM-03', strength: 'MUST', severity: 'error', cwe: ['CWE-307'], top10: ['A07:2025'] },
  'costly-unlimited': { rule: 'LIM-04', strength: 'SHOULD', severity: 'warning', cwe: ['CWE-770'], asvs: ['v5.0.0-2.4.1'], top10: [] },
};

function costlyIn(tokens, from, to) {
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const name = isPunct(tokens[i - 1], '.') && tokens[i - 2]?.type === 'name' ? `${tokens[i - 2].value}.${t.value}` : t.value;
    for (const [re, what] of COSTLY) if (re.test(name) || re.test(t.value)) return { at: i, name, what };
  }
  return null;
}

const COUNTED_LATE = 'something it runs counts and answers 429, and that this comes before what a script would repeat could not be told';
const ONE_TIME = /^(?:consume|redeem|use|claim|spend)\w*(?:Token|Code|Link|Invite)\w*$/i;
// Why a costly call may cost its sender nothing worth a loop, or null.
function unlikely(ctx, from, at) {
  const { tokens } = ctx;
  if (callsIn(tokens, from, at - 1).some((c) => ONE_TIME.test(c.name))) return 'it uses up a one-time token before it sends, and what limits how many of those are given out was not followed';
  // nodemailer.createTransport({ host: account.smtpHost }): the caller's own server.
  const sender = isPunct(tokens[at - 1], '.') && tokens[at - 2]?.type === 'name' ? boundTo(ctx, from, at, tokens[at - 2].value) : null;
  if (!sender || !callsIn(tokens, ...sender).some((c) => c.name === 'createTransport')) return null;
  const host = tokens.slice(sender[0], sender[1] + 1).findIndex((t, k, all) => isName(t, 'host') && isPunct(all[k + 1], ':') && all[k + 2]?.type === 'name' && !isName(all[k + 2], ['process', 'env', 'config']) && !/^[A-Z_]+$/.test(all[k + 2].value));
  return host < 0 ? null : 'the mail server is looked up for the request and not taken from the settings, so it may be the caller\'s own';
}

const SAYS = {
  'auth-rate-limit': 'whether any sign-in, sign-up or reset route it has is rate-limited',
  'limiter-unmounted': 'whether its limiters are applied to routes',
  'limiter-spoofable-key': 'whether its routes key a limit on a header the client sets',
  'costly-unlimited': 'whether its routes that send email or SMS or call a paid API are limited',
};

const PAID_HOST = /(?:api\.(?:openai|anthropic|mistral|cohere|groq|together|perplexity|replicate|deepseek|x|stability|assemblyai|deepgram)\.(?:com|ai|xyz)|generativelanguage\.googleapis\.com|openrouter\.ai|gateway\.ai\.cloudflare\.com|\.openai\.azure\.com|api\.(?:eu\.)?(?:resend|sendgrid|postmarkapp|mailgun|twilio|brevo|mailersend|sendinblue|mailjet|plivo|vonage|mailchannels|telnyx)\.(?:com|net)|api\.elevenlabs\.io|fal\.run|(?:rest|api)\.nexmo\.com|rest\.messagebird\.com|rest\.clicksend\.com|api\.africastalking\.com|api\.smtp2go\.com|api\.sparkpost\.com|mandrillapp\.com|api\.elasticemail\.com)/;
const MAIL_HOST = /resend|sendgrid|postmark|mailgun|twilio|brevo|mailersend|sendinblue|mailjet|plivo|vonage|mailchannels|telnyx|nexmo|messagebird|clicksend|africastalking|smtp2go|sparkpost|mandrill|elasticemail/;
const PAID_PACKAGE = /^(?:openai|@anthropic-ai\/sdk|@google\/(?:genai|generative-ai)|groq-sdk|@mistralai\/mistralai|cohere-ai|replicate|together-ai|@fal-ai\/client|elevenlabs|@elevenlabs\/elevenlabs-js|@huggingface\/inference|loops|@getbrevo\/brevo|@vonage\/(?:server-sdk|sms|messages)|@azure\/(?:communication-(?:email|sms)|openai)|@openai\/agents(?:-.*)?|@mastra\/.*|resend|twilio|nodemailer|@sendgrid\/mail|mailersend|telnyx|plivo|postmark|mailgun\.js|@aws-sdk\/client-(?:ses|sesv2|sns|bedrock-runtime)|@cloudflare\/ai|@deepgram\/sdk|assemblyai|fireworks-ai|@cartesia\/cartesia-js|node-mailjet|worker-mailer)$/;
const PAID_CALL = /^(?:send[A-Z]\w*|transcribe\w*|request|beginSend|edit|convert\w*|chatCompletion\w*|text(?:Generation|To[A-Z])\w*|aiSearch|send|sendMail|sendEmail|create|stream|parse|run|generate|generateContent|generateContentStream|chat|complete|embed|messages|subscribe|submit|runTools|generate(?:Images?|Videos?))$/;
// Lists, checks and settings of the same services, which nobody pays for.
const KEPT_FREE = /^(?:moderations|contacts|audiences|domains|webhooks|files|templates|topics|segments|apiKeys|verificationChecks|lookups)$/;
// `${env.OPENAI_BASE_URL}/chat/completions`
const PAID_ENV = /^(?:OPENAI|ANTHROPIC|GROQ|MISTRAL|GEMINI|COHERE|DEEPSEEK|OPENROUTER|TOGETHER|REPLICATE|ELEVENLABS|AZURE_OPENAI|RESEND|SENDGRID|MAILGUN|POSTMARK|TWILIO)_\w*(?:URL|HOST|ENDPOINT|BASE)$/;
const AI_SDK = /^(?:experimental_)?(?:generate|stream)(?:Text|Object|Image|Speech|UI)$|^embed(?:Many)?$|^transcribe$|^rerank$/;
const LOCAL = /ollama|llamafile|llama-cpp|lmstudio|transformers|web-llm|chrome-ai/i;
const ASKS_ONLY = /^(?:(?:Get|List|Describe|Delete|Update|Put|Tag|Unsubscribe|Create(?:Contact|Configuration|Template|Topic|Platform))\w*|CreateEmailTemplate)Command$/;
// Whoever's host it is, a model is asked at one of these.
const AI_PATH = /^https:\/\/[^/]+\/(?:[\w.-]+\/)*(?:chat\/completions|images\/generations|audio\/(?:speech|transcriptions)|v1\/(?:messages|responses|completions|embeddings))$/;
const HTTP = /^(?:axios|got|ky|ofetch|undici|node-fetch|cross-fetch|needle|superagent|wretch|phin)$/;
// Reading what an account has or a service offers costs nothing.
const AI_NAME = /(?:^|[^a-z])ai(?:$|[^a-z])|gpt|llm|claude|groq|mistral|portkey|helicone|langfuse|langsmith|openrouter/i;
const AT_HOME = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host\.docker\.internal)(?:[:/]|$)/;
const GRANTS = /^https:\/\/[^/]+\/(?:[\w.-]+\/)*(?:auth\/keys|oauth2?\/(?:v\d\/)?(?:token|revoke|introspect))\/?(?:\?|$)/;
const FREE_PATH = /\/(?:auth\/keys|voices|models|usage|balance|status|health|account)\/?(?:\?|$)/;
// A word asked back, a check of a person, a sign-in, a note to one's own team.
const FREE_HOST = /^https:\/\/(?:challenges\.cloudflare\.com|(?:www\.)?(?:google|recaptcha)\.(?:com|net)\/recaptcha|(?:api\.)?hcaptcha\.com|api\.github\.com|github\.com|hooks\.slack\.com|slack\.com|discord(?:app)?\.com|api\.telegram\.org|api\.stripe\.com|api\.(?:lemonsqueezy|paddle)\.com|api\.cloudflare\.com|accounts\.google\.com|oauth2\.googleapis\.com|login\.microsoftonline\.com|exp\.host|fcm\.googleapis\.com)(?:[:/]|$)/;
const sends = (v) => /^post$/i.test(v.name ?? '') || (v.args ?? []).some((a) => { const m = a.k === 'obj' && a.props.get('method'); return !!m && !(isStr(m) && /^(?:get|head)$/i.test(m.v)); });
const athome = (a) => a.k === 'obj' && ['baseURL', 'baseUrl', 'basePath'].some((k) => { const b = settled(a.props.get(k) ?? { k: 'c' }); return isStr(b) && AT_HOME.test(b.v); });
// A model the project serves itself: no bill comes, but each answer takes the
// machine for as long as it lasts.
const SERVERS = /ollama|vllm|llama_?(?:cpp|server|file)|local_?ai|local_?llm|lm_?studio|(?:^|_)tgi(?:_|$)|text_?generation/i;
const PRIVATE_HOST = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host\.docker\.internal|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|[\w-]+|[\w.-]+\.(?:internal|local|lan|svc|ts\.net))(?::\d+)?(?:\/|$)/i;
const GENERATES = /\/(?:api\/(?:generate|chat|embed|embeddings)|(?:v1\/)?(?:chat\/completions|completions?|embeddings|responses)|generate(?:_stream)?|infill)\/?$/;
const settingOf = (w) => (w.k === 'x' && (w.recv?.env || w.recv?.name === 'process.env' || !!w.env && !!w.name) ? w.name : null);
// Where a client or a request is pointed: 'own' for this machine, or a host or
// a setting named for such a server; 'private' for a host of the project's own
// network that is not (a gateway there hands on to a provider that bills);
// 'set' for a setting that names neither, or null. A public address among what
// it may be leaves it open whose it is.
const NAMED_HOST = (text) => { const host = text.match(/^https?:\/\/([^/]*)/i)?.[1] ?? ''; return AT_HOME.test(text) || /:11434$/.test(host) || SERVERS.test(host.replaceAll('-', '_')); };
function pointsTo(v) {
  let own = false;
  let near = false;
  let set = false;
  for (const { v: at } of alts(settled(v))) {
    const head = at.k === 'tpl' ? at.parts.find((p) => p !== '') : at;
    const said = typeof head === 'string' ? head : isStr(head) ? head.v : null;
    if (said !== null) { if (!said) continue; if (!/^https?:/i.test(said)) return null; const whole = /^https?:\/\/[^/]+$/.test(said) && at.k === 'tpl' ? `${said}/` : said; if (!PRIVATE_HOST.test(whole)) return null; if (NAMED_HOST(whole)) own = true; else near = true; continue; }
    const inner = head && head !== at ? alts(settled(head)) : null;
    if (inner?.length > 1 || head?.k === 'any') { const got = pointsTo(head); if (!got) return null; if (got === 'own') own = true; else if (got === 'private') near = true; else set = true; continue; }
    const name = head && find(head, (w) => !!settingOf(w));
    if (!name || find(head, hasInput)) return null;
    if (PAID_ENV.test(settingOf(name))) return null;
    if (SERVERS.test(settingOf(name))) own = true; else set = true;
  }
  return own ? 'own' : near ? 'private' : set ? 'set' : null;
}
const endsWith = (v) => { const o = settled(v); const last = o.k === 'tpl' ? o.parts.at(-1) : isStr(o) ? o.v : null; return typeof last === 'string' ? last.replace(/\?.*$/, '') : null; };
const baseOf = (args) => { for (const a of args ?? []) { const o = settled(a); if (o.k === 'obj') for (const k of ['baseURL', 'baseUrl', 'basePath', 'host']) if (o.props.has(k)) return o.props.get(k); } return null; };
// /api/chat and /generate are any server's paths: that a model answers there is
// said by the server's name, its usual port or what is sent.
const ONLY_MODELS = /\/(?:chat\/completions|v1\/(?:completions|embeddings|responses))\/?$/;
const asksModel = (v, to) => ONLY_MODELS.test(endsWith(to) ?? '') || !!find(to, (w) => SERVERS.test(settingOf(w) ?? '') || isStr(w) && (/:11434\b/.test(w.v) || SERVERS.test(w.v)) || w.k === 'tpl' && w.parts.some((p) => typeof p === 'string' && (/:11434\b/.test(p) || SERVERS.test(p))))
  || (v.args ?? []).some((a) => !!find(a, (w) => w.k === 'obj' && (w.props.has('model') && ['prompt', 'messages', 'input'].some((k) => w.props.has(k)) || w.props.has('inputs') && w.props.has('parameters'))));
// Shown to be this machine by its address, not by what a host or a setting is called.
const onThis = (v) => { const all = alts(settled(v)); return all.length > 0 && all.every(({ v: at }) => { const head = at.k === 'tpl' ? at.parts.find((p) => p !== '') : at; const said = typeof head === 'string' ? head : isStr(head) ? head.v : null; return said !== null && AT_HOME.test(said); }); };
const MODEL = { what: 'runs a model on a server of the project\'s own', own: true };
function runsOwnModel(v) {
  if (v.made || dataOp(v)) return null;
  const links = chain(v);
  const spec = specOf(v);
  const last = v.name ?? '';
  const name = links.slice(-2).map((l) => l.name).filter(Boolean).join('.') || last;
  const base = baseOf(links.flatMap((l) => l.args ?? []));
  if (spec === 'ollama' && /^(?:chat|generate|embed|embeddings)$/.test(last)) return base && !pointsTo(base) ? null : { name, ...MODEL };
  if (/^@langchain\/ollama$/.test(spec ?? '') && /^(?:invoke|stream|batch|embedQuery|embedDocuments)$/.test(last)) return base && !pointsTo(base) ? null : { name, ...MODEL };
  if (spec === 'openai' && /^(?:create|stream|parse|runTools)$/.test(last) && /^(?:completions|responses|embeddings)$/.test(links.at(-2)?.name ?? '')) return base && pointsTo(base) === 'own' ? { name, ...MODEL } : null;
  if (spec === 'ai' && AI_SDK.test(last)) {
    const by = (v.args ?? []).map((a) => find(a, (w) => !!baseOf(w.args) || /ollama|lmstudio/i.test(w.ext?.spec ?? ''))).find(Boolean);
    const at = by && baseOf(by.args);
    return by && (at ? pointsTo(at) === 'own' : /ollama|lmstudio/i.test(by.ext?.spec ?? '')) ? { name, ...MODEL } : null;
  }
  if (last === 'fetch' && !(v.recv && !v.recv.glob) || HTTP.test(spec ?? '')) {
    const [to] = links.flatMap((l) => l.args ?? []).map((a) => { const o = settled(a); return o.k === 'obj' ? o.props.get('url') : a; }).filter(Boolean);
    if (!to || !links.some((l) => sends(l.v)) || !alts(settled(to)).some((a) => GENERATES.test(endsWith(a.v) ?? '')) || !asksModel(v, to)) return null;
    const at = base && /^\//.test(shape(to) ?? '') ? base : to;
    const whose = pointsTo(at);
    return whose ? { name: name || 'fetch', ...MODEL, unnamed: whose !== 'own' && whose } : null;
  }
  return null;
}
export function costs(v) { return runsOwnModel(v) ?? pays(v); }
// Where a model of the project's own is asked, taken for one by a name.
function byName(v) {
  const links = chain(v);
  const base = baseOf(links.flatMap((l) => l.args ?? [])) ?? (v.args ?? []).map((a) => find(a, (w) => !!baseOf(w.args))).filter(Boolean).map((w) => baseOf(w.args))[0];
  const [to] = v.name === 'fetch' || HTTP.test(specOf(v) ?? '') ? links.flatMap((l) => l.args ?? []).map((a) => { const o = settled(a); return o.k === 'obj' ? o.props.get('url') : a; }).filter(Boolean) : [];
  const at = to && !(base && /^\//.test(shape(to) ?? '')) ? to : base;
  return !!at && !onThis(at);
}
function pays(v) {
  if (v.made || dataOp(v)) return null;
  const links = chain(v);
  const name = links.slice(-2).map((l) => l.name).filter(Boolean).join('.');
  const spec = specOf(v);
  const last = v.name ?? '';
  const env = links.some((l) => l.v.env);
  if ((v.args ?? []).some((a) => a.k === 'x' && ASKS_ONLY.test(a.name ?? ''))) return null;
  // A model served on the machine itself.
  if (links.some((l) => (l.args ?? []).some(athome)) || spec === 'ai' && (v.args ?? []).some((a) => find(a, (w) => athome(w) || (w.of?.args ?? []).some(athome)))) return null;
  if (KEPT_FREE.test(links.at(-2)?.name ?? '') && (!spec || PAID_PACKAGE.test(spec))) return null;
  if (spec === 'ai' && links.some((l) => /Agent$/.test(l.name ?? '')) && /^(?:generate|stream|respond)$/.test(last)) return { name, what: 'calls a paid AI API' };
  if (spec === 'ai') return AI_SDK.test(last) && !(v.args ?? []).some((a) => find(a, (w) => LOCAL.test(w.ext?.spec ?? ''))) ? { name, what: 'calls a paid AI API' } : null;
  if (spec && /^@?langchain(?:\/|$)/.test(spec)) return /^(?:invoke|stream|batch|call|predict)$/.test(last) && !LOCAL.test(links.map((l) => l.name).join(' ')) ? { name, what: 'calls a paid AI API' } : null;
  const other = !!spec && !PAID_PACKAGE.test(spec) && !AI_NAME.test(spec) && !/mail|sms|message|resend|twilio/i.test(spec);
  // ws.raw.sendText(...): to a socket that is open.
  if (last === 'sendText' && links.some((l) => l.v.socket || l.v.stream || /^(?:raw|ws|socket)$/.test(l.name ?? ''))) return null;
  for (const [re, what] of COSTLY) if (re.test(name) || re.test(last)) return other && (/^(?:completions|responses|embeddings|messages)\./.test(name) || /^(?:generateText|generateObject|streamText)$/.test(last)) ? null : LOCAL.test(spec ?? '') ? null : { name, what };
  const binding = links.at(-2)?.name ?? '';
  if (env && last === 'run' && (/(?:^|_)AI(?:_|$)/.test(binding) || isStr(v.args?.[0]) && /^@(?:cf|hf)\//.test(v.args[0].v))) return { name, what: 'runs a paid AI model' };
  if (env && links.some((l) => /(?:^|_)AI(?:_|$)/.test(l.name ?? '')) && /^(?:run|aiSearch|aiSearchStream|search)$/.test(last)) return { name, what: 'runs a paid AI model' };
  if (env && last === 'send' && ((v.args ?? []).some((a) => a.k === 'obj' && ['to', 'from', 'subject'].every((k) => a.props.has(k))) || /mail/i.test(binding) && (v.args ?? []).some((a) => a.k !== 'obj' || a.props.has('to')) || (v.args ?? []).some((a) => a.name === 'EmailMessage'))) return { name, what: 'sends email' };
  if (spec && PAID_PACKAGE.test(spec) && PAID_CALL.test(last)) return { name, what: /mail|resend|twilio|postmark|ses|sns/.test(spec) ? 'sends a message' : 'calls a paid AI API' };
  if (last === 'fetch' && !(v.recv && !v.recv.glob) || last === 'proxy' && spec === 'hono/proxy' || HTTP.test(spec ?? '')) {
    const text = (w) => (isStr(w) ? w.v : w.k === 'tpl' ? w.parts.map((p) => (typeof p === 'string' ? p : '')).join('') : '');
    const texts = [];
    // settings.pagerUrl, read from settings that were not followed: the paid one may be something else they hold.
    const near = [];
    const besides = (w) => w.k === 'x' && !w.call && !w.env && !!w.recv && typeof w.name === 'string' && !w.url;
    // url.host = 'api.openai.com'
    const set = (a) => (a.url ? a.sets ?? [] : []).map((q) => con(`${/:\/\//.test(q.v) ? '' : 'https://'}${q.v}/`));
    for (const a of links.flatMap((l) => [...(l.args ?? []).flatMap((q) => [q, ...set(q)]), ...l.v.of?.args ?? []])) for (const [list, stop] of [[texts], [near, besides]]) find(a, (w) => { const t = text(w); if (/^(?:https?:|\/)/.test(t)) list.push(t); return false; }, stop);
    const calls = (is) => !near.some((t) => is.test(t));
    if (links.some((l) => sends(l.v)) && links.some((l) => (l.args ?? []).slice(0, 1).some((a) => !!find(a, (w) => !!w.recv?.env && PAID_ENV.test(w.name ?? ''))))) return { name: name || 'fetch', what: 'calls a paid API' };
    if (texts.some((t) => AI_PATH.test(t)) && !texts.some((t) => AT_HOME.test(t))) return { name: name || 'fetch', what: 'calls a paid AI API', either: calls(AI_PATH) };
    // A code changed for a key at the same service.
    if (texts.length && texts.every((t) => !PAID_HOST.test(t) || GRANTS.test(t))) return null;
    if (texts.some((t) => PAID_HOST.test(t)) && !(texts.some((t) => FREE_PATH.test(t.replace(/^https?:\/\/[^/]+/, ''))) && !links.some((l) => sends(l.v)))) return { name: name || 'fetch', what: 'calls a paid API', either: calls(PAID_HOST), mail: texts.some((t) => MAIL_HOST.test(t)) };
  }
  return null;
}

// Sent on with a key the deployment keeps, to a host this list does not know:
// whose bill that is, only the host can say. The host, or null.
const KEYS = (w) => (w.env || w.recv?.env || w.recv?.name === 'process.env') && /key|token|secret|pass|auth|sid/i.test(w.name ?? '');
function unlisted(v) {
  if (v.made || dataOp(v) || !(v.name === 'fetch' && !(v.recv && !v.recv.glob) || HTTP.test(specOf(v) ?? '')) || costs(v)) return null;
  const args = chain(v).flatMap((l) => l.args ?? []);
  if (!chain(v).some((l) => sends(l.v)) || !args.some((a) => find(a, KEYS))) return null;
  const [to] = args.map((a) => { const o = settled(a); return o.k === 'obj' ? o.props.get('url') : a; }).filter(Boolean);
  const said = to ? alts(settled(to)).map(({ v: at }) => { const head = at.k === 'tpl' ? at.parts.find((p) => p !== '') : at; return typeof head === 'string' ? head : isStr(head) ? head.v : null; }) : [];
  if (!said.length) return null;
  if (said.some((t) => t === null)) return find(to, (w) => !!settingOf(w)) && !pointsTo(to) ? 'the host a setting names' : pointsTo(to) === 'set' ? 'the host a setting names' : null;
  const out = said.find((t) => /^https?:\/\//.test(t) && !PRIVATE_HOST.test(t) && !FREE_HOST.test(t) && !GRANTS.test(t) && !FREE_PATH.test(t.replace(/^https?:\/\/[^/]+/, '')));
  return out ? out.match(/^https?:\/\/([^/]*)/)[1] : null;
}

const CREDENTIAL_WORK = /^(?:compare|compareSync|verify|hash|scrypt|scryptSync|pbkdf2|pbkdf2Sync|timingSafeEqual|sign)$/;
const GUESSED = /^(?:pass(?:word|wd|phrase|code)?|pwd|pin|code|otp|totp|mfa_?code|token|(?:verification|login|auth|sms|email|otp|confirm\w*|invite|invitation|security|access)_?code)$/i;
const CODE = /^(?:code|otp|totp|pin|\w+_?code)$/i;
// A secret someone types, tried against one that is kept: what a script would
// guess, whatever the path is called.
// String(code), code.trim(): what was typed is still all of it.
// c.req.query('code') ?? ''
const sole = (v) => { const o = settled(v); const some = o.k === 'any' ? o.alts.filter((a) => a.v.k !== 'c') : []; return some.length === 1 ? settled(some[0].v) : o; };
const bareOf = (v) => { let o = sole(v); for (let i = 0; i < 5 && o.k === 'x' && !o.src && (o.conv || o.pure || /^(?:String|Number|parseInt|trim|toString|toUpperCase|toLowerCase)$/.test(o.name ?? '')) && !o.op; i++) o = sole(o.recv ?? o.deps?.[0] ?? o.args?.[0] ?? { k: 'c' }); return o; };
// Wherever in the request it stands: x-pin, ?pin=, /enter/:pin.
const SENT = new Set(['body', 'query', 'param', 'header']);
const secretly = (w) => SENT.has(w.src?.in) && GUESSED.test(sentName(w));
// The token of a link is made to be long: one that is short is found by how it is made.
const typed = (w) => secretly(w) && (w.src.in === 'body' || !/token$/i.test(sentName(w)));
const sentName = (w) => { const n = w.src.path.at(-1) ?? ''; return w.src.in === 'header' && typeof n === 'string' ? n.replace(/^x-/i, '').replace(/-/g, '_') : n; };
const isTyped = reaches(typed);
const fromBody = reaches((w) => w.src?.in === 'body');
// A try written down before the code is looked at: { tries: tries + 1 }.
const strikes = (op) => !op.sql && op.rows.length > 0 && op.rows.every((q) => { const o = settled(q); return o.k === 'obj' && o.props.size > 0 && [...o.props.keys()].every((k) => /attempts?$|tries$|^failed/i.test(k)); });
// A currency's code, or a country's, is no secret.
const LISTED = /(?:^|_)(?:currenc(?:y|ies)|countr(?:y|ies)|lang(?:uage)?s?|locales?|regions?|airports?|zip_?codes?|post(?:al)?_?codes?|products?|skus?|categor(?:y|ies)|units?|status(?:es)?|errors?)$/i;
const SECRETS = /code_?hash|otp|login|verif|challenge|user|account|member|invit|token|secret|session/i;
const ofListed = (v) => !!find(v, (w) => { const t = dataOp(w)?.table ?? ''; return LISTED.test(t) && !SECRETS.test(t); });
// row.answer !== body.answer: the same, by a name that is not on the list.
// What a header of HTTP's own says, and which row a path is about, is no secret.
const NO_WORD = (w) => w.src.in === 'header' && !/^x-/i.test(w.src.path[0] ?? '') || w.src.in === 'param' && /(?:^|_|-)(?:id|slug|name|version|type|kind)$|Id$/.test(w.src.path[0] ?? '');
const otherWord = (b) => b.k === 'x' && SENT.has(b.src?.in) && b.src.path.length > 0 && !typed(b) && !oneOf(b) && !NO_WORD(b);
// sha256(body.word), of which a kept row holds the same.
const digested = (p) => { const w = find(p, (q) => !!q.call && /^(?:digest|sha_?\d+|hash\w*|hmac\w*|pbkdf2\w*|scrypt\w*)$/i.test(q.name ?? '')); return w && find(w, otherWord); };
const wordOf = (f) => { for (const p of f.eq) { const b = bareOf(p); if (otherWord(b)) return b; const d = digested(p); if (d) return d; } return null; };
const otherGuess = (f) => f.eq?.length === 2 && !!wordOf(f) && f.eq.some((q) => q.k === 'x' && !q.src && !ofListed(q) && !find(q, (w) => w.src?.in === 'body', opaque) && !!find(q, (w) => !!dataOp(w)));
// What a statement puts in, or looks for by, as [column, value] pairs.
const columnsOf = (op, set) => {
  if (op.sql) {
    const at = parameters(op);
    const nth = [...op.sql.matchAll(/\$(\d+)|\?(?!\?)/g)].map((m, i) => ({ from: m.index, v: at[m[1] ? m[1] - 1 : i] }));
    const where = op.sql.search(/\bwhere\b/i);
    const [, names, row] = /\(([^()]*)\)\s*values\s*\((.*)\)/is.exec(op.sql) ?? [];
    const starts = row === undefined ? -1 : op.sql.indexOf(row, op.sql.search(/\bvalues\b/i));
    return nth.filter(({ v }) => v).flatMap(({ from, v }) => {
      const before = op.sql.slice(0, from);
      if (set && starts >= 0 && from >= starts && from < starts + row.length) return [[names.split(',')[op.sql.slice(starts, from).split(',').length - 1]?.trim(), v]];
      return (where >= 0 && from > where) === !set ? [[/([\w"`]+)\s*=\s*(?:\w+\(\s*)?$/.exec(before)?.[1], v]] : [];
    });
  }
  const pairs = (v) => { const o = settled(v); return o.k === 'obj' ? [...o.props].flatMap(([k, w]) => (/^(?:where|AND|OR|equals|\$(?:and|or|eq))$/.test(k) ? pairs(w).map(([n, q]) => [n ?? k, q]) : [[k, w]])) : o.k === 'arr' ? o.items.flatMap(pairs) : /^(?:and|or)$/.test(o.name ?? '') ? (o.args ?? []).flatMap(pairs) : /^(?:eq|where)$/.test(o.name ?? '') && o.args?.length > 1 ? [[isStr(o.args[0]) ? o.args[0].v : settled(o.args[0]).name, o.args.at(-1)]] : []; };
  return (set ? op.rows : [...filters(op), ...op.links.filter((l) => /^(?:eq|where)$/.test(l.name ?? '') && l.args?.length > 1)]).flatMap(pairs);
};
const columnIn = (op, name) => (op.table && name ? `${op.table}.${name.replace(/["`_]/g, '')}`.toLowerCase() : null);
// Few enough to try them all: what a number, or a few bytes, is drawn from.
const few = (v) => !!find(v, (w) => {
  const top = (n) => (typeof n === 'number' ? n : NaN);
  if (w.name === 'randomInt' && w.call) return Math.max(...(w.args ?? []).map((a) => top(settled(a).v))) <= 1e9;
  if (w.name === 'randomBytes' && w.call) return top(settled(w.args?.[0] ?? w).v) <= 4;
  return w.op === '*' && (w.deps ?? []).some((q) => /(?:^|\.)random$/.test(settled(q).name ?? '')) && (w.deps ?? []).some((q) => top(settled(q).v) <= 1e9);
});
const KEEPS = /bcrypt|argon2|scrypt|@phc\/|^bun$/i;
const EVEN = /^(?:node:)?crypto$|hono\/utils\/buffer|constant-?time|safe-?(?:equal|compare)/i;
// The calls that hold something sent against something kept: [{ e, w }].
const triedBy = (trace, by) => operations(trace).flatMap(({ e }) => {
  if (!/^(?:compare\w*|verify\w*|\w*Verify|timingSafeEqual|safeEqual|constantTimeEqual)$/i.test(e.v.name ?? '') || !by.test(specOf(e.v) ?? '')) return [];
  const args = e.v.args ?? [];
  const w = args.map((a) => find(a, (q) => typed(q) || otherWord(q), (q) => !!q.call && !!dataOp(q))).find(Boolean);
  return w && args.some((a) => !!find(a, (q) => !!dataOp(q)) && !ofListed(a)) ? [{ e, w }] : [];
});
function guesses(trace) { return trace.guesses ??= asksToGuess(trace); }
const isGuess = (f) => !!f.eq?.some((p) => typed(bareOf(p)) && CODE.test(bareOf(p).src.path.at(-1))) && f.eq.some((q) => q.k === 'x' && !q.src && !ofListed(q) && !!find(q, (w) => !!dataOp(w) || !!w.store && w.name === 'get') && !find(q, (w) => w.src?.in === 'body', opaque));
function asksToGuess(trace) {
  // WHERE password_hash = sha256(password), WHERE pin = ?
  if (accesses(trace).some(({ op }) => filters(op).some((v) => !!find(v, (w) => typed(w) && /^(?:pin|otp|totp|pass(?:word|wd|phrase|code)|pwd)$/i.test(w.src.path.at(-1)), opaque) || !!find(v, (w) => /^(?:digest|createHash|sha\d+|md5|hash\w*)$/i.test(w.name ?? '') && !!find(w, (q) => typed(q) && (/pass|pwd|pin/i.test(q.src.path.at(-1)) || CODE.test(q.src.path.at(-1))))) && !op.write))) return true;
  const inAuth = (op) => /code|otp|login|verif|challenge|user|account|member|invit/i.test(op.table ?? '');
  // redis.getdel(`login-code:${code}`)
  if (accesses(trace).some(({ op }) => !op.sql && !op.table && op.given.some((g) => /(?:code|otp|pin|verif|magic|reset)[\w-]*[:/]/i.test(shape(g) ?? '') && !!find(g, (w) => typed(w) && CODE.test(w.src.path.at(-1)), opaque)))) return true;
  if (accesses(trace).some(({ op }) => inAuth(op) && (op.sql && /\bcrypt\s*\(/i.test(op.sql) || filters(op).some((v) => find(v, (w) => typed(w) && CODE.test(w.src.path.at(-1)), opaque))))) return true;
  if (operations(trace).some(({ e }) => e.v.name === 'timingSafeEqual' && (e.v.args ?? []).some((a) => find(a, (w) => typed(w) && CODE.test(w.src.path.at(-1)))) && e.v.args.some((a) => find(a, (w) => !!dataOp(w))))) return true;
  if (operations(trace).some(({ e }) => /^(?:compare|compareSync|verify|(?:argon2|bcrypt|scrypt)Verify|verifyPassword|timingSafeEqual|check|checkDelta|validate)$/.test(e.v.name ?? '') && (e.v.args ?? []).some((a) => find(a, (w) => typed(w) && (/pass|pwd|pin/i.test(w.src.path.at(-1)) || /otp|speakeasy/i.test(specOf(e.v) ?? '')))))) return true;
  // bcrypt.compare(code, row.codeHash)
  if (operations(trace).some(({ e }) => /^(?:compare|compareSync|verify)$/.test(e.v.name ?? '') && (e.v.args ?? []).some((a) => find(a, (w) => typed(w) && CODE.test(w.src.path.at(-1)))) && e.v.args.some((a) => find(a, (w) => !!dataOp(w))))) return true;
  // bcrypt is asked about secrets alone, whatever the field is called.
  if (triedBy(trace, KEEPS).length) return true;
  // User.authenticate(email, password), whose code is a model's own.
  if (operations(trace).some(({ e }) => /^(?:authenticate|log_?in|sign_?in|(?:check|verify|validate|compare|match)_?(?:password|credentials|user|login))$/i.test(e.v.name ?? '') && !SIGN_IN.test(specOf(e.v) ?? '') && (e.v.args ?? []).some((a) => find(a, (w) => typed(w) && /pass|pwd|pin/i.test(w.src.path.at(-1)))))) return true;
  // row.code !== code, the row being the one kept for that address.
  if (factsIn(trace).some(isGuess)) return true;
  // client.bind(dn, password)
  if (operations(trace).some(({ e }) => /^(?:bind|authenticate)$/.test(e.v.name ?? '') && /ldap/i.test(specOf(e.v) ?? '') && (e.v.args ?? []).some((a) => find(a, (w) => typed(w) && /pass|pwd/i.test(w.src.path.at(-1)))))) return true;
  // SHA256(password + SALT).toString() === row.password
  const hashed = (p) => isTyped(p) && !!find(p, (w) => !!w.call && /sha_?\d|hash|digest|md5|pbkdf2|scrypt|hmac/i.test(w.name ?? '') && !!find(w, (q) => typed(q) && /pass|pwd|pin/i.test(q.src.path.at(-1))));
  if (factsIn(trace).some((f) => f.eq?.some(hashed) && f.eq.some((q) => !isTyped(q) && !!find(q, (w) => !!dataOp(w))))) return true;
  return factsIn(trace).some((f) => f.eq?.some((p) => isTyped(p) && find(p, typed)) && f.eq.some((q) => q.k !== 'c' && !ofListed(q) && !(isTyped(q) && find(q, typed)) && !(fromBody(q) && find(q, (w) => w.src?.in === 'body'))));
}

// What a sign-in, a sign-up, a reset or a code is asked for with.
const IDENTIFIES = /pass|pwd|\bpin\b|code|otp|totp|token|secret|mail|phone|mobile|user|login|account|^(?:nick|handle|name)|identif|credential|assertion|signature|\bkey\b|api_?key|refresh|challenge|captcha|ticket|jwt|grant|client_?id/i;
// { data: { attributes: { password } } }; the name of a tool, further in, is nobody's.
const DEEP = /pass|pwd|otp|secret|credential|mail|phone/i;
const SCHEMAS = /^(?:zod|valibot|yup|joi|superstruct|arktype|@sinclair\/typebox|typebox|ajv|runtypes|io-ts|@hono\/(?:zod|standard|valibot)-validator|zod-openapi|@hono\/zod-openapi)(?:\/|$)/;
const SENDS_IT = /^(?:user-agent|referer|origin|host|accept.*|content-.*|x-forwarded-.*|x-real-ip|cf-.*|x-request-id)$/i;
// What says how a sign-in is to go, and nothing of who signs in.
const SAYS_HOW = /^(?:(?:redirect|return|callback|success|error|cancel|next)(?:_?(?:to|url|uri|path))?|state|scopes?|provider(?:_?id)?|connection|locale|lang(?:uage)?|platform|prompt|mode|display|timeout\w*|force\w*|ttl\w*|expires\w*|nonce|code_?challenge_?method|response_?(?:type|mode)|theme|time_?zone|remember(?:_?me)?)$/i;
// Named like a sign-in, and what it reads was seen: nothing in it names an
// account or can be guessed, and none of it reaches a table, a comparison or
// a message. It starts a sign-in somewhere else, or says how one would go.
// true, false, or { maybe } where a field of another name is handed on: false
// where the answer turns on what came of it, which is how a guess is tried.
function startsElsewhere(r) {
  const { trace } = r;
  if (trace.opaque || trace.spent || handsOver(trace) || guesses(trace) || operations(trace).some(({ op }) => op)) return false;
  let whole = false;
  let read = false;
  let asks = false;
  const odd = (w) => w.k === 'x' && ['body', 'query'].includes(w.src?.in) && w.src.path.length > 0 && !oneOf(w) && !SAYS_HOW.test(w.src.path.findLast((k) => !/^(?:\[\]|\*|\d+)$/.test(k)) ?? '');
  const handed = new Map();
  let how = null;
  const look = (v) => find(v, (w) => {
    if (!w.src) return false;
    const name = w.src.path.at(-1);
    if (w.src.in === 'body' && !w.src.path.length || w.missing) whole = true;
    else if (['body', 'query'].includes(w.src.in)) { read = true; asks ||= IDENTIFIES.test(name ?? ''); } else if (w.src.in === 'param' && GUESSED.test(name ?? '') || w.src.in === 'cookie' || w.src.in === 'header' && !SENDS_IT.test(name ?? '')) asks = true;
    return false;
  }, (w) => !!w.src?.valid || !!w.call && SCHEMAS.test(specOf(w) ?? ''));
  for (const e of trace.events) {
    if (e.type === 'call' && SCHEMAS.test(specOf(e.v) ?? '')) {
      // What a schema lets through is all there is to read.
      if (/parse|validate|check|decode/i.test(e.v.name ?? '') && (e.v.args ?? []).some((a) => find(a, (w) => w.src?.in === 'body'))) {
        const keys = [];
        find({ k: 'arr', items: chain(e.v).flatMap((l) => [...(l.args ?? []), ...(l.v.of ? [l.v.of] : [])]) }, (w) => { if (w.k === 'obj') keys.push([...w.props.keys()]); return false; });
        if (!keys.length || keys.some((of, i) => of.some((k) => (i ? DEEP : IDENTIFIES).test(k)))) return false;
        read = true;
      }
      continue;
    }
    if (e.type === 'call' && (costs(e.v) || CREDENTIAL_WORK.test(e.v.name ?? '') || SIGN_IN.test(specOf(e.v) ?? '') || opens(e.v.args?.[0] ?? { k: 'c' }))) return false;
    const sent = e.type === 'call' && !e.v.pure && !e.v.conv && !e.v.op && find({ k: 'arr', items: e.v.args ?? [] }, odd);
    if (sent) handed.set(e.v, sent.src.path.at(-1));
    else if (e.type === 'call' && !e.v.pure && !e.v.conv && !e.v.op) how ??= find({ k: 'arr', items: e.v.args ?? [] }, (w) => w.k === 'x' && ['body', 'query'].includes(w.src?.in) && w.src.path.length > 0 && !oneOf(w))?.src.path.at(-1) ?? null;
    look({ k: 'arr', items: [...(e.v?.k ? [e.v] : []), ...(e.v?.args ?? []), ...(e.v?.body?.k ? [e.v.body] : [])] });
  }
  for (const f of factsIn(trace)) for (const v of f.eq ?? (f.v ? [f.v] : [])) look(v);
  if (!read || whole || asks) return false;
  // word !== env.WORD, whatever the word is called.
  if (factsIn(trace).some((f) => f.eq?.some((q) => !!find(q, odd)) && f.eq.some((q) => settled(q).k !== 'c' && !find(q, odd)))) return false;
  if (!handed.size) return how ? { maybe: `it hands on ${how}, which is named for how a sign-in goes and not for who signs in: whether a script could guess it could not be told` } : true;
  const came = (v) => !!v?.k && !!find(v, (w) => handed.has(w));
  const turns = refusals(trace).some((q) => q.status < 500 && [...q.e.facts].some((f) => (f.eq ?? [f.v]).some(came))) || trace.events.some((e) => e.type === 'respond' && came(e.v.status));
  return turns ? false : { maybe: `it hands on ${[...handed.values()][0]}, and whether that is something a script could guess could not be told` };
}

// Where a limiter made here is asked by hand outside every route: in a queue's
// consumer, a socket's callback, a class of the project's own.
const TESTS = /(?:^|\/)(?:tests?|__tests__|specs?|e2e)\/|\.(?:test|spec)\.\w+$/;
function askedElsewhere(root, l) {
  let text;
  try { text = decode(readFileSync(join(root, l.file))); } catch { return null; }
  const lines = text.split('\n');
  const name = lines[l.line - 1]?.match(/([\w]+)\s*(?::[^=]*)?=\s*new\b/)?.[1];
  // limiters.digest.limit(team), or const { digest } = limiters.
  const part = !name && lines[l.line - 1]?.match(/^\s*['"]?([\w-]+)['"]?\s*:\s*new\b/)?.[1];
  const holder = part && lines.slice(0, l.line - 1).reverse().map((s) => s.match(/(?:const|let|var)\s+(\w+)\s*(?::.*)?=\s*\{\s*$/)?.[1]).find(Boolean);
  if (holder) {
    const taken = new RegExp(`(?<![\\w$])${holder}\\s*(?:\\??\\.\\s*${part}(?![\\w$-])|\\[\\s*['"]${part}['"])|\\{[^{}]*(?<![\\w$])${part}(?![\\w$-])[^{}]*\\}\\s*=\\s*${holder}(?![\\w$])`);
    for (const file of [l.file, ...jsFiles(root).filter((f) => f !== l.file)]) {
      let there;
      try { there = decode(readFileSync(join(root, file))); } catch { continue; }
      const n = there.includes(holder) ? there.split('\n').findIndex((s) => taken.test(s)) : -1;
      if (n >= 0) return `it is asked at ${file}:${n + 1}`;
    }
    return null;
  }
  // take(limiter, key): asked by a function it is given to.
  const lent = name?.length > 3 && new RegExp(`(?<![\\w$.])(?!(?:if|while|for|switch|return)\\b)[\\w$]+\\(\\s*(?:[^()]*,\\s*)?${name}\\s*[,)]`);
  if (lent) for (const file of jsFiles(root)) {
    if (TESTS.test(file)) continue;
    let there;
    try { there = decode(readFileSync(join(root, file))); } catch { continue; }
    const n = there.includes(name) ? there.split('\n').findIndex((s) => lent.test(s)) : -1;
    if (n >= 0) return `it is given to a function at ${file}:${n + 1}`;
  }
  const at = name ? lines.findIndex((s) => new RegExp(`(?<![\\w$])${name}\\s*\\.\\s*(?:limit|consume|blockUntilReady)\\s*\\(`).test(s)) : -1;
  if (at >= 0) return `it is asked at ${l.file}:${at + 1}`;
  if (!name || name.length < 4) return null;
  const asked = new RegExp(`(?<![\\w$])${name}\\s*\\.\\s*(?:limit|consume|blockUntilReady)\\s*\\(`);
  for (const file of jsFiles(root)) {
    if (file === l.file || TESTS.test(file)) continue;
    let there;
    try { there = decode(readFileSync(join(root, file))); } catch { continue; }
    const n = there.includes(name) ? there.split('\n').findIndex((s) => asked.test(s)) : -1;
    if (n >= 0) return `it is asked at ${file}:${n + 1}`;
  }
  return null;
}

// What a write asks of a column before it changes it, and what it sets it to:
// [{ column, to, from, not }], from being the words it may hold, not the one it
// may not. A value the code does not write out is to: undefined, and column:
// null is a write that may set any of them.
const columnOf = (v) => { const q = settled(v); return q.k === 'x' && !q.call ? q.name : isStr(q) ? q.v.split('.').at(-1) : null; };
const bare = (name) => (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const singular = (name) => bare(name).replace(/ies$/, 'y').replace(/s$/, '');
// Commas between the parts of SET, not those of a call in one of them.
const setParts = (text) => { const out = ['']; let deep = 0; for (const ch of text.replace(/'[^']*'/g, (q) => q.replace(/[,()]/g, ' '))) { if (ch === '(') deep++; else if (ch === ')') deep--; if (ch === ',' && !deep) out.push(''); else out[out.length - 1] += ch; } return out; };
function movesIn(sql) {
  const out = [];
  for (const [, set, where = ''] of sql.matchAll(/\bset\b([\s\S]*?)(?:\bwhere\b([\s\S]*?))?(?=;|\breturning\b|$)/gi)) for (const part of setParts(set)) {
    const [, column, value] = part.match(/^\s*(?:\w+\.)?["`[]?(\w+)["`\]]?\s*=\s*([\s\S]*?)\s*$/) ?? [];
    if (!column) { if (part.trim()) out.push({ column: null }); continue; }
    if (bare(value.replace(/^\w+\./, '')) === bare(column)) continue;
    const to = value.match(/^'([^']*)'(?:::\w+)?$/)?.[1];
    const [, how, one, list] = /\bor\b/i.test(where) ? [] : where.match(new RegExp(`(?<!\\bnot\\s+)\\b${column}["\`]?\\s*(=|<>|!=|in)\\s*(?:'([^']*)'|\\(([^)]*)\\))`, 'i')) ?? [];
    const words = one !== undefined ? [one] : /[$?{:]/.test(list ?? '') ? [] : [...(list ?? '').matchAll(/'([^']*)'/g)].map((m) => m[1]);
    out.push(!how || !words.length ? { column, to } : /^(?:<>|!=)$/.test(how) ? { column, to, not: words[0] } : { column, to, from: words });
  }
  return out;
}
const ADDS = /^(?:insert|create|add|bulkcreate|findorcreate)/i;
const EITHER = /^(?:upsert|save|persist|merge|replace|put|set|findoneandreplace|doupdateset|onconflict)/i;
const GONE = /^(?:delete|remove|destroy|truncate|softremove)/i;
// Whether a row, or what is spread into it, may hold a column.
function mayHold(value, column, depth = 0) {
  const v = settled(value);
  if (depth > 4) return true;
  if (v.k === 'c') return false;
  if (v.k === 'any') return v.alts.some((a) => mayHold(a.v, column, depth + 1));
  if (v.k === 'arr') return !!v.open || v.items.some((i) => mayHold(i, column, depth + 1));
  if (v.k === 'obj') return v.props.has(column) || (v.spread ?? []).some((q) => mayHold(q, column, depth + 1));
  return !(v.schema?.type === 'object' && v.schema.extra !== 'loose' && !v.schema.fields.has(column));
}
// update(stays).set({ state }): the first of the two names the table.
function rowsIn(op) {
  const names = op.links.filter((l, i) => /^(?:update|insert)$/.test(l.name ?? '') && l.args?.length === 1 && op.links.slice(i + 1).some((n) => n.args && n.name === (l.name === 'update' ? 'set' : 'values'))).map((l) => settled(l.args[0]));
  return op.rows.map(settled).filter((row) => row.k === 'obj' || !names.includes(row));
}
function moves(op, about = null) {
  if (op.sql) return movesIn(op.sql);
  const out = [];
  // insert(...).onConflictDoUpdate({ set: { state } })
  if (op.links.some((l) => /conflict.*update|duplicate|doUpdateSet/i.test(l.name ?? ''))) return [{ column: null }];
  if (ADDS.test(op.verb ?? '') || GONE.test(op.verb ?? '')) return out;
  const rows = rowsIn(op);
  // stay: { update: { state } }, or a call that writes in a way of its own.
  if (!rows.length) return [{ column: null }];
  for (const row of rows) {
    if (row.k !== 'obj') { if (!about || mayHold(row, about)) out.push({ column: null }); continue; }
    if (about && !row.props.has(about) && mayHold(row, about)) out.push({ column: null });
    for (const [column, value] of row.props) {
      const to = settled(value);
      const move = { column, to: to.k === 'c' ? to.v : undefined, v: to };
      const words = (v) => { const q = settled(v); return q.k === 'c' ? [q.v] : q.k === 'arr' && !q.open && q.items.every((w) => settled(w).k === 'c') ? q.items.map((w) => settled(w).v) : null; };
      for (const g of filters(op)) find(g, (w) => {
        if (w.k === 'obj' && w.props.has(column)) { const q = settled(w.props.get(column)); const from = words(q) ?? (q.k === 'obj' && q.props.has('in') ? words(q.props.get('in')) : null); const not = q.k === 'obj' && q.props.has('not') ? words(q.props.get('not')) : null; if (from) move.from = from; else if (not) [move.not] = not; }
        if (w.k === 'x' && w.call && /^(?:eq|inArray|ne)$/.test(w.name ?? '') && columnOf(w.args?.[0] ?? { k: 'c' }) === column) { const from = words(w.args[1]); if (from) { if (w.name === 'ne') [move.not] = from; else move.from = from; } }
        return false;
      });
      out.push(move);
    }
  }
  return out;
}
const leavesIt = (m) => m.to !== undefined && (m.from ? !m.from.includes(m.to) : m.not !== undefined && m.not === m.to);
// order.create({ data: { stay: { create: { ... } } } }): a table reached through
// another one's row.
const through = (op, table) => op.given.some((g) => find(g, (w) => w.k === 'obj' && [...w.props].some(([k, q]) => singular(k) === table && settled(q).k === 'obj' && ['create', 'createMany', 'connectOrCreate', 'update', 'updateMany', 'upsert'].some((how) => settled(q).props.has(how)))));
// Whether a message that is sent as a row goes from one state to the next is
// sent once for each caller: the write takes only a row still in the first, or
// the row was looked at; nothing puts the row back; and new rows are not there
// for the asking. { ok }, { maybe }, or {} where that is not so, or where a
// route that writes could not be read: it may be the one that puts it back.
function sentOnce(root, r, e, i) {
  const holds = (a, b) => [...a].every((f) => b.has?.(f.key) ?? true);
  const once = [];
  const kept = (table, column) => (q) => q?.k === 'x' && !q.call && bare(q.name) === bare(column) && !!find(q.recv ?? { k: 'c' }, (z) => dataOp(z)?.table === table);
  for (const { e: w, i: at, op } of operations(r.trace)) {
    if (!op?.write || !op.table) continue;
    for (const m of moves(op)) {
      if (m.to === undefined || !m.column) continue;
      const refused = (f) => (f.eq ?? [f.v]).some((q) => !!q && !!find(q, (z) => z === w.v));
      if (leavesIt(m) && at < i && ([...e.facts].some(refused) || refusals(r.trace).some((q) => q.i > at && q.i < i && [...q.e.facts].some(refused)))) once.push({ op, m, w });
      const from = [...e.facts].filter((f) => f.eq?.some(kept(op.table, m.column))).map((f) => ({ t: f.t, word: f.eq.find((q) => q.k === 'c')?.v })).filter((q) => q.word !== undefined);
      if (from.some((q) => (q.t ? q.word !== m.to : q.word === m.to)) && (holds(w.facts, e.facts) || holds(e.facts, w.facts))) once.push({ op, m: { ...m, from: from.filter((q) => q.t).map((q) => q.word), not: m.to }, w });
    }
  }
  if (!once.length) return {};
  const found = apps(root);
  const traces = found.routes.flatMap((q) => [q, ...(q.also ?? [])]);
  const lost = traces.filter((q) => q.trace.opaque || q.trace.spent || handsOver(q.trace));
  if (lost.some((q) => !/^(?:GET|HEAD|OPTIONS)$/.test(q.method ?? r.method))) return {};
  const all = traces.flatMap((q) => accesses(q.trace).filter(({ op }) => op.write).map((w) => ({ ...w, trace: q.trace })));
  // What only an administrator or a server that signs can do, or anyone only so often.
  const held = ({ e: w, i: n, trace }) => (adminAt(w.facts) || [...w.facts].some(signedBy) ? { ok: true } : limitedAt(trace, w.facts, n, 'good'));
  let maybe = null;
  for (const { op, m, w: moved } of once) {
    const table = singular(op.table);
    // One table may have a name in the code and another in the database.
    const others = all.filter(({ op: o }) => o !== op && (!o.table || singular(o.table) === table || !!o.sql !== !!op.sql && moves(o).some((n) => bare(n.column) === bare(m.column))));
    const nested = all.filter(({ op: o }) => singular(o.table) !== table && !o.sql && through(o, table));
    if (nested.length) continue;
    const back = others.filter((w) => !held(w).ok).flatMap(({ op: o }) => moves(o, m.column)).filter((n) => !n.column || bare(n.column) === bare(m.column) && !(n.to === undefined && kept(op.table, m.column)(n.v)));
    const sends = (state) => (m.from?.length ? m.from.includes(state) : state !== m.to);
    const leadsBack = (first) => {
      const at = new Set([first]);
      for (const state of at) for (const n of back) {
        if (n.from ? !n.from.includes(state) : n.not !== undefined && n.not === state) continue;
        if (n.to === undefined || sends(n.to)) return true;
        at.add(n.to);
      }
      return false;
    };
    if (leadsBack(m.to)) continue;
    // A row made in a state that no message is sent from, and that never gets to one.
    const idle = ({ op: o }) => ADDS.test(o.verb ?? '') && !o.sql && rowsIn(o).length > 0 && rowsIn(o).every((row) => {
      const as = row.k === 'obj' ? settled([...row.props].find(([k]) => bare(k) === bare(m.column))?.[1] ?? { k: 'x' }) : null;
      return as?.k === 'c' && !sends(as.v) && !leadsBack(as.v);
    });
    const made = others.filter(({ op: o }) => ADDS.test(o.verb ?? '') || EITHER.test(o.verb ?? '')).filter((w) => !idle(w));
    if (!made.length) { maybe ??= `it is sent once for each row of ${op.table}, and what makes one was not found on the routes that were read`; continue; }
    const free = made.map(held).filter((l) => !l.ok);
    if (!free.length && !lost.length && !found.unread.length) return { ok: true, at: moved };
    if (free.every((l) => l.maybe)) maybe ??= free[0]?.maybe ?? `it is sent once for each row of ${op.table}, and some routes that may put a row back could not be read`;
  }
  return { maybe };
}

// createUser() of an admin kit is asked by this server, for whoever comes: what
// the service counts is not the visitor.
const byStaff = (v) => /firebase-admin/.test(specOf(v) ?? '') && !/^(?:signIn|verify)\w*$/.test(v.name ?? '') || chain(v).some((l) => l.name === 'admin') || /@clerk\/|@workos-inc|auth0/.test(specOf(v) ?? '') && /^(?:create(?:User|_user)?|(?:get|list|find|search)_?\w*|update\w*|delete\w*)$/i.test(v.name ?? '');
// What is open of a paid call that nothing was seen to count.
function openCost(r, e, c, who) {
  const lost = r.trace.opaque ?? (r.trace.spent ? 'its code is longer than this reader follows' : null);
  if (lost) return `not all that runs there was read, and a limit may be in the rest: ${lost}`;
  if (!who.ok || !c.mail && !/^sends (?:email|a message)$/.test(c.what ?? '')) return PLAIN['costly-unlimited'];
  const by = placed(restsOn(shownBy(r.trace, who)));
  return `it asks first who is calling${by ? ` (${by})` : ''}, so not everybody can set it off, and how often one caller would have it sent is not in the code`;
}
// What is open of a sign-in that nothing was seen to count.
function openOf(r, sent, tries) {
  const lost = r.trace.opaque ?? handsOver(r.trace) ?? (r.trace.spent ? 'its code is longer than this reader follows' : null);
  if (lost) return `not all that runs there was read, and a limit may be in the rest: ${lost}`;
  if (r.unplaced) return 'what runs before its router is not known, and a limit may be there';
  if (tries || sent === 'password' || sent === 'code') return PLAIN['auth-rate-limit'];
  if (sent === 'theirs') return ITS_CODE;
  if (sent === 'token' && !SIGNS_UP.test(r.path)) return LONG_ONE;
  return sent === 'none' && !SIGNS_UP.test(r.path) && !SENDS.test(r.path) ? NO_SECRET : PLAIN['auth-rate-limit'];
}
function judgeRoutes(root, push, notes, openAuth, unused, loose, signIns) {
  const out = [];
  const each = (check, f, more) => out.push(...judgeApps(root, check, META[check], SAYS[check].replace(/^whether its/, 'whether their'), f, more, REASONS[check]));
  const projectAt = (file) => projectOf(root, file) ?? '.';
  // By the last part of the path that says what it is: /sessions/:id/messages
  // is not a sign-in.
  const named = (r) => { const said = r.path.replace(/(?<=.)\/$/, '').replace(/(?:\/[:*][^/]*)+$/, '').match(/[^/:]+(?:\/[^/:]+)?$/)?.[0] ?? ''; return (AUTH_PATH.test(`/${said.split('/').at(-1)}`) || AUTH_PATH.test(`/${said}`) && /password|verify|2fa|mfa|otp|(?:sign-?(?:up|in)|log-?in|register)\/(?:e-?mail|phone|local|credentials|username)$/i.test(said)) && !/log-?out|sign-?out/i.test(r.path); };
  // /orders/:id/refresh acts on an order.
  const GENERAL = /^(?:api|v\d+|\w*auth\w*|users?|accounts?|sessions?|identity|jwt|tokens?|me|admin|log-?in|sign-?in|sso|app|mobile|web|public|rest|otp|\w*verif\w*|password|security|2fa|mfa|:\w+|\*)$/i;
  // /feed/refresh, /notifications/token: named for what stands before it.
  const ofThing = (r) => { const p = r.path.split('/').filter(Boolean); return /^(?:refresh|token)$/i.test(p.at(-1) ?? '') && p.length > 1 && !GENERAL.test(p.at(-2)) && !p.slice(0, -1).some((s) => /auth|oidc|connect|passw|passkey|magic|reset|recover|log-?in|sign-?(?:in|up)|verif|invit|otp|mfa|2fa/i.test(s)); };
  const ofOne = (r) => { if (ofThing(r)) return true; const m = r.path.match(/^(.*)\/[:*]([^/]*)\/(?:refresh|token|verify|sessions?)$/i); return !!m && !/auth|otp|2fa|mfa|log-?in|sign-?(?:in|up)|password|challenge|verif|magic/i.test(m[1]) && !/tenant|provider|version|locale|realm|lang|org|workspace/i.test(m[2]); };
  // /checkout/session opens a payment, /chat/sessions a conversation.
  const opensOther = (r) => /\/sessions?$/i.test(r.path) && !/^(?:\/(?:api|v\d+|auth|users?|account|admin|login|me|rest))*\/sessions?$/i.test(r.path);
  const MORE = /\/(?:two-?factor|create-?account|passwordless|passcode|one-time-(?:code|password)|recover(?:y|-account)?)(?:\/(?:verify|confirm|login|check))?$|\/(?:2fa|mfa|totp|two-?factor(?:-auth\w*)?)\/(?:disable|turn-?off|remove|(?:view-?)?(?:recovery|backup)-?codes)$/i;
  // /push/register keeps a device, /webhooks/register an address.
  // POST /oauth/register makes a client known, and asks for no secret.
  const things = (r) => /\/(?:oauth2?|oidc|connect|clients?)\/register$/i.test(r.path) || /\/(?:push|devices?|webhooks?|events?|domains?|services?|notifications?|endpoints?|classes|courses|webinars?|meetups?|tournaments?)(?:\/[:*][^/]*)?\/register$/i.test(r.path);
  // GET /confirm?email=...&code=...: a code looked up in the address.
  const linked = (r) => r.method === 'GET' && accesses(r.trace).some(({ op }) => /login|otp|verif|magic|code/i.test(op.table ?? '') && ['code', 'mail|phone|user'].every((n) => filters(op).some((v) => find(v, (w) => w.src?.in === 'query' && new RegExp(n, 'i').test(w.src.path.at(-1) ?? ''), opaque))));
  // POST /users with a password that is hashed and kept: an account is made.
  const signsUp = (r) => r.method === 'POST' && /\/(?:users|accounts|customers|members|(?:register|sign-?up)(?:\/[\w-]+)?)\/?$/i.test(r.path) && operations(r.trace).some(({ e, op }) => op?.write && /user|account|customer|member/i.test(op.table ?? '') && !authAt(r.trace, e.facts).ok && op.rows.concat(op.given).some((v) => find(v, (w) => /hash|bcrypt|argon|scrypt/i.test(w.name ?? '') && !!w.call && !!find(w, (q) => q.src?.in === 'body' && /^pass/i.test(q.src.path.at(-1) ?? '')))));
  // A new game's session, asked for with nothing in the request: nothing is guessed.
  const bare = (r) => /\/sessions?\/?$/i.test(r.path) && !operations(r.trace).some(({ e }) => (e.v.args ?? []).some((a) => find(a, (w) => ['body', 'header', 'query'].includes(w.src?.in)))) && accesses(r.trace).some(({ op }) => op.write) && !r.trace.opaque;
  const asked = (r) => r.method === 'GET' && factsIn(r.trace).some((f) => f.eq?.some((p) => { const b = bareOf(p); return b.src?.in === 'query' && /^(?:otp|pin|(?:\w+_?)?code)$/i.test(b.src.path.at(-1) ?? ''); }) && f.eq.some((q) => q.k === 'x' && /code|otp|pin/i.test(q.name ?? '') && !!find(q, (w) => /login|otp|verif|magic|code|user|account/i.test(dataOp(w)?.table ?? '')))) && !authAt(r.trace, meetAll(answers(r.trace).map((e) => e.facts))).ok;
  const signsIn = (r) => !bare(r) && (linked(r) || asked(r) || signsUp(r) || r.method !== 'GET' && unlimitedAuth(r.trace) || ['POST', 'ALL', 'PUT', 'PATCH'].includes(r.method) && !/^P(?:UT|ATCH)$/.test(r.method) && (named(r) && !ofOne(r) && !opensOther(r) && !things(r) || MORE.test(r.path)));
  const isAuth = (r) => signsIn(r) || !bare(r) && ['POST', 'ALL', 'PUT', 'PATCH'].includes(r.method) && guesses(r.trace);
  // ?password= beside a body guards a thing that is shared: what is sent then is
  // no part of a sign-in, and is judged as well.
  const sendsMore = (r) => !signsIn(r) && operations(r.trace).some(({ e }) => (e.v.args ?? []).some((a) => !!find(a, (w) => typed(w) && w.src.in !== 'body')));
  // Routes left to a service's own limits, and where it is called.
  const lent = new Map();
  const spoken = new Map();
  // Named like a sign-in, and taken for something else by the rest of its path.
  const alike = (r) => ['POST', 'ALL', 'PUT', 'PATCH'].includes(r.method) && named(r) && !bare(r);
  // A reset token of six digits is a code, whatever it is called.
  const short = new Set(apps(root).routes.flatMap((r) => accesses(r.trace)).filter(({ op }) => op.write).flatMap(({ op }) => columnsOf(op, true).filter(([, v]) => few(v)).map(([k]) => columnIn(op, k))).filter(Boolean));
  if (short.size) for (const r of apps(root).routes) if (accesses(r.trace).some(({ op }) => columnsOf(op, false).some(([k, v]) => short.has(columnIn(op, k)) && !!find(v, secretly)))) r.trace.guesses = true;
  each('auth-rate-limit', (r, say, on) => {
    const unknown = (why) => { if (!spoken.has(r)) spoken.set(r, why); on.unsure(why); };
    const elsewhere = startsElsewhere(r);
    if (!isAuth(r)) {
      const at = meetAll(answers(r.trace).map((e) => e.facts));
      const f = r.method === 'GET' ? null : answers(r.trace).flatMap((e) => [...e.facts]).find((q) => q.t && otherGuess(q));
      const even = r.method === 'GET' || f ? null : triedBy(r.trace, EVEN)[0];
      const why = r.trace.opaque ?? (alike(r) ? 'it is named like a sign-in, and whether it is one could not be told' : f || even ? `it compares ${(even?.w ?? wordOf(f)).src.path.at(-1)} with a value that is kept, and whether that is a secret someone could guess could not be told` : handsOver(r.trace));
      if (!why) { on.safe('nothing-to-guess', r); return false; }
      if (!r.trace.opaque && elsewhere === true) { on.safe('starts-elsewhere', r); return false; }
      const known = authAt(r.trace, at);
      if (known.ok) { on.safe('caller-known', shownBy(r.trace, known)); return false; }
      const limit = limitedAt(r.trace, at, undefined, 'bad');
      if (limit.ok) on.safe('limited', limit.at); else if (r.trace.opaque) on.unsure(why); else unknown(why);
      return false;
    }
    if (elsewhere === true) { on.safe('starts-elsewhere', r); return false; }
    const all = operations(r.trace);
    // Answered 501, or 410, whatever is sent: nobody signs in here.
    if (!all.length && !r.trace.opaque && !r.trace.spent && !answers(r.trace).length && r.trace.events.some((e) => e.own && e.type === 'respond' && [410, 501].includes(e.v.status?.v))) { on.safe('answers-the-same', r); return false; }
    // The same words for everyone, whatever is sent.
    const does = r.trace.events.filter((e) => e.own || e.mine);
    if (!r.trace.opaque && !r.trace.spent && does.length && !guesses(r.trace) && does.every((e) => e.type === 'respond' && e.v.k !== 'x' && !find(e.v.body ?? e.v, (w) => w.k === 'x'))) { on.safe('answers-the-same', r); return false; }
    // What a limit has to stand before: the comparison, or else the write.
    // A password looked at in the route's own hook comes before what follows it.
    const own = all.filter(({ e }) => e.own || e.mine);
    const work = own.find(({ e }) => (/^(?:compare|compareSync|verify\w*|timingSafeEqual)$/.test(e.v.name ?? '') || /^check(?:Delta)?$/.test(e.v.name ?? '') && (e.v.args ?? []).some(isTyped)) && !/captcha|turnstile/i.test(specOf(e.v) ?? '')) ?? own.find(({ op }) => op?.write && !/attempt|limit/i.test(op.table ?? '') && !strikes(op) && !/\bset\b[^;]*attempts?\w*\s*=\s*\w*attempts?\w*\s*\+/i.test(op.sql ?? '')) ?? own.findLast(({ e, op }) => op || CREDENTIAL_WORK.test(e.v.name ?? ''));
    const managed = all.find(({ e, op }) => !op && (SIGN_IN.test(specOf(e.v) ?? '') || /cognito/.test(specOf(e.v) ?? '')) && !/firestore|storage|database|messaging/.test(specOf(e.v)) && !chain(e.v).some((l) => l.name === 'api') && !byStaff(e.v));
    // A script of the owner's own shows a secret and is let by the limiter.
    const open = work ? [] : answers(r.trace).filter((e) => ((a) => !(a.ok && a.kind === 'secret'))(authAt(r.trace, e.facts)));
    const facts = work?.e.facts ?? meetAll((open.length ? open : answers(r.trace)).map((e) => e.facts));
    const limit = limitedAt(r.trace, facts, work?.i, 'bad');
    // Two ways in, and only one of them counted.
    const other = limit.ok && own.length && answers(r.trace).find((e) => e.own && !(e.v.status?.k === 'c' && e.v.status.v >= 400) && [...e.facts].some((f) => f.t && isGuess(f)) && ((l) => !l.ok && !l.maybe)(limitedAt(r.trace, e.facts, r.trace.events.indexOf(e), 'bad')));
    if (limit.ok && !other) { on.safe('limited', limit.at); return false; }
    if (elsewhere.maybe) { unknown(elsewhere.maybe); return false; }
    // generateLink hands the link back: sending it is the app's own doing.
    if (managed && managed.e.v.name !== 'generateLink' && !unlimitedAuth(r.trace) && !guesses(r.trace)) { notes.push(`${r.file}:${r.line}: ${r.method} ${r.path} calls a managed auth service, whose own limits apply; record which (LIM-01)`); lent.set(r, managed.i); on.safe('service-limits', managed.e); return false; }
    if (limit.maybe) { unknown(limit.maybe); return false; }
    const to = !work && handsOver(r.trace);
    if (to && !unlimitedAuth(r.trace)) { unknown(to); return false; }
    // Only a caller already known gets here: there is nothing to guess,
    // unless a password or a code is what is asked for now.
    // Knowing the password is what makes the caller known.
    const before = guesses(r.trace) ? (own.find(({ op }) => op) ?? own.find(({ e }) => (e.v.args ?? []).some((a) => !!find(a, secretly))))?.e.facts ?? [...facts].filter((f) => f.is) : facts;
    const known = authAt(r.trace, before);
    // POST /login behind basicAuth: the password is in the header.
    if (known.ok && !((named(r) || MORE.test(r.path)) && (guesses(r.trace) || all.some(({ e }) => /^(?:compare|compareSync|verify\w*|\w*Verify)$/.test(e.v.name ?? '') && (e.v.args ?? []).some((a) => find(a, (w) => w.src?.in === 'header' && w.src.path[0] === 'authorization')) && (e.v.args ?? []).some((a) => find(a, (w) => !!dataOp(w))))))) {
      if (guesses(r.trace)) unknown('whoever is signed in can try one password or code after another here, and no limit on that was seen'); else on.safe('caller-known', shownBy(r.trace, known));
      return false;
    }
    if (!work && !answers(r.trace).length && !r.trace.events.some((e) => e.own && e.type !== 'throw')) { unknown('what its handler does was not reached'); return false; }
    const project = projectAt(r.file);
    if (!openAuth.has(project)) openAuth.set(project, []);
    const tries = !named(r) && !signsIn(r);
    const called = sentTo(r.trace, r.path);
    // A token that the project makes short is a code, whatever it is called.
    const sent = called === 'token' && guesses(r.trace) ? 'code' : called;
    openAuth.get(project).push({ r, file: r.file, tries, sent, doubt: limiterBy(root, r) ? null : openOf(r, sent, tries) });
    spoken.set(r, null);
    return true;
  });
  each('costly-unlimited', (r, unknown, on) => {
    const paid = r.trace.events.map((e, i) => ({ e, i, c: e.type === 'call' && (costs(e.v) ?? ((host) => host && { host })(unlisted(e.v))) })).filter(({ c }) => c);
    for (const { e, i, c } of on.each(paid)) {
      const admin = [...e.facts].find((f) => adminAt([f]));
      if (admin) { on.safe('administrator', shownBy(r.trace, { from: admin })); continue; }
      const ours = toOurselves(e);
      if (ours && !fails(r.trace, e, i)) { on.safe('to-ourselves', e); continue; }
      const who = authAt(r.trace, e.facts);
      // Nobody is billed for it: what counts is that anyone at all can.
      if (c.own && who.ok && !c.unnamed && !byName(e.v)) { on.safe('own-machine', shownBy(r.trace, who)); continue; }
      if (c.own && who.maybe) { on.unsure(who.maybe); continue; }
      // A sign-in is judged as one; another server holds a secret of its own.
      if (spoken.has(r) && isAuth(r) && !sendsMore(r) && !who.ok && !limitedAt(r.trace, e.facts, i, 'bad').ok && !(lent.get(r) > i)) { if (spoken.get(r)) { on.unsure(spoken.get(r)); continue; } if (signIns) return on.hit(true); }
      const signed = [...e.facts].find(signedBy);
      if (signed) { on.safe('server-of-its-own', shownBy(r.trace, { from: signed })); continue; }
      if (who.ok && (who.kind === 'secret' || /^(?:stripe|svix|standardwebhooks|@octokit\/webhooks|twilio)/.test(specOf(who.by ?? {}) ?? ''))) { on.safe('server-of-its-own', shownBy(r.trace, who)); continue; }
      const limit = limitedAt(r.trace, e.facts, i, 'good');
      if (limit.ok) { on.safe('limited', limit.at); continue; }
      if (ours) { on.unsure(limit.maybe ?? `the failure it tells of, at ${e.file}:${e.line}, may be one that a request brings about: whoever sends that request again and again has a message sent each time`); continue; }
      const once = !c.own && who.ok ? sentOnce(root, r, e, i) : {};
      if (once.ok) { on.safe('sent-once', once.at); continue; }
      if (limit.maybe ?? once.maybe) { on.unsure(limit.maybe ?? once.maybe); continue; }
      if (c.own && who.ok) { on.unsure(`whether the model ${c.name} asks at ${e.file}:${e.line} is the project's own or one that is paid for could not be told`); continue; }
      if (c.either) { on.unsure(`the address called at ${e.file}:${e.line} is kept beside that of a paid API, and which of them it calls could not be told`); continue; }
      if (c.host) { on.unsure(`what ${c.host} does with what ${e.file}:${e.line} sends it, and whether each request is paid for, is not known`); continue; }
      push('costly-unlimited', [r.file, `${r.method} ${r.path}`], projectAt(r.file), e, c.own ? ownMessage(r, c, `${e.file}:${e.line}`) : alsoTurned((/^calls a paid/.test(c.what) && !c.mail ? paidMessage : costlyMessage)(r, c.what, c.name, `${e.file}:${e.line}`), refusedBefore(r.trace, i, [429, 403, 401])), c.own ? OWN_FIX : costlyFix(r.framework), [endpointOf(r)], [], r.framework, openCost(r, e, c, who));
      return on.hit(true);
    }
    const why = r.trace.opaque ?? handsOver(r.trace) ?? unheard(r.trace) ?? queued(r.trace);
    const limit = why && limitedAt(r.trace, meetAll(answers(r.trace).map((e) => e.facts)));
    if (limit?.ok) on.safe('limited', limit.at); else if (why) on.unsure(why); else if (!paid.length) on.safe('nothing-paid', r);
    return false;
  });
  const told = new Map();
  const desk = [];
  // A followed value no longer knows its line, so the header is looked for by its name.
  const readAt = (at, h) => {
    if (h.field) return '';
    const all = [...new Set(jsFiles(root).filter((f) => projectAt(f) === projectAt(at.file) && !TESTS.test(f)).flatMap((f) => (readJs(root, f, [])?.tokens ?? []).filter((t) => t.type === 'str' && t.value.toLowerCase() === String(h.name).toLowerCase()).map((t) => `${f}:${t.line}`)))];
    if (!all.length || all.includes(`${at.file}:${at.line}`)) return '';
    return all.length === 1 ? `; that header is named at ${all[0]}` : `; that header is named at ${all.slice(0, 3).join(', ')}${all.length > 3 ? ` and ${all.length - 3} more places` : ''}, and which of them it goes by was not told`;
  };
  // One limiter on several routes means the worst of what stands behind them.
  const WORST = ['data', 'money', 'down'];
  const behind = (r) => (isAuth(r) ? 'data' : r.trace.events.some((e) => e.type === 'call' && !!costs(e.v)) ? 'money' : 'down');
  const worst = new Map();
  const worth = (r, f) => { const kind = behind(r); if (WORST.indexOf(kind) < WORST.indexOf(worst.get(f) ?? 'down') || !worst.has(f)) { worst.set(f, kind); meansFor(f, kind); } return f; };
  const tell = ({ r, k, h, at, once, turned = k.at ? refusedBefore(r.trace, k.at.index ?? -1, [400, 403, 401]) : null }, doubt = null) => told.set(once, worth(r, push('limiter-spoofable-key', [r.file, `${r.method} ${r.path}`, k.name], projectAt(r.file), place(at),
    byChosen(r, `${h.field ? '' : 'the header '}${h.name}`, `${k.name}, ${k.name === 'its own count' ? 'which turns away at ' : ''}${at.file}:${at.line}${readAt(at, h)}`, h.field, [h.trusted ? `It counts by request.ip, which is the first entry of that header because trustProxy is on${trustAt(r)}.` : '', h.gate ? `It reads the header only where ${h.gate} is set.` : '', turned ? `${turned.says.replace(/ before that$/, ' before it')}, and whether that is for a made-up value was not judged.` : ''].filter(Boolean).join(' ')),
    h.field ? FIELD_FIX : addressFix(r, onCloudflare(root, r.file)), [endpointOf(r)], [], r.framework, doubt ?? (h.gate ? `whether ${h.gate} is set where this runs, and whether a proxy there writes the header anew or only adds to it, is not in the code` : PLAIN[h.field ? 'limiter-spoofable-key/field' : 'limiter-spoofable-key']))));
  // trustProxy, where the project sets it in one place.
  const trustAt = (r) => {
    const all = jsFiles(root).filter((f) => projectAt(f) === projectAt(r.file) && !TESTS.test(f)).flatMap((f) => (readJs(root, f, [])?.tokens ?? []).filter((t, i, l) => isName(t, 'trustProxy') && isPunct(l[i + 1], ':')).map((t) => `${f}:${t.line}`));
    return all.length === 1 ? ` (${all[0]})` : '';
  };
  each('limiter-spoofable-key', (r, unknown, on) => {
    const keys = [];
    const seen = new Set();
    for (const e of r.trace.events) for (const f of e.facts) for (const l of f.is === 'limit' ? f.ways ?? [f] : []) if (l.by?.k && !seen.has(l.key)) { seen.add(l.key); keys.push({ key: l.by, name: l.name ?? 'its limiter', at: null, from: l, open: eitherWay(f), facts: e.facts, after: authAt(r.trace, [...e.facts].slice(0, [...e.facts].indexOf(f))).ok === true }); }
    for (const c of limiterCalls(r.trace)) if (c.key) keys.push({ key: c.key, name: c.name, at: c.e, from: c.e, call: c });
    const blind = r.trace.events.flatMap((e) => [...e.facts]).find((f) => f.is === 'limit' && !f.by?.k && !f.ways) ?? limiterCalls(r.trace).find((c) => !c.key && !c.fresh && !c.looks);
    if (blind) on.unsure(`what ${blind.name || 'its limiter'} counts by could not be told`);
    const header = authHeader(root, r.trace);
    if (header && PROXIES.test(header)) { if (setByHost(root, r.file, header.toLowerCase()) !== true) on.unsure(`better-auth's limiter is keyed on ${header}: whether a proxy that writes it stands in front could not be told`); }
    else if (header) keys.push({ key: { k: 'x', name: header, src: { in: 'header', path: [header.toLowerCase()] } }, name: "better-auth's limiter", at: null, facts: [] });
    // A count of the project's own.
    // One that answered before the count was read was not counted.
    const answered = new Set(answers(r.trace));
    for (const [i, e] of r.trace.events.entries()) if (answered.has(e)) { const l = limitedAt(r.trace, e.facts, Math.min(i, (e.v?.seq ?? i + 1) - 0.5)); if (l.ok && l.key && l.name === 'its own count') keys.push({ key: l.key, name: l.name, at: null, from: restsOn(l.at) ? l.at : e, facts: e.facts }); }
    // A job's own tries, or how old something kept is, turns a caller away as well.
    const others = keys.some((k) => k.name !== 'its own count');
    const placeOf = (k) => k.at ?? k.from?.set ?? (k.from ? restsOn(k.from) : null);
    const odd = (k) => k.name === 'its own count' && !limitsTries(root, others ? null : r.trace, placeOf(k));
    const doubted = keys.some(odd) ? placeOf(keys.find(odd)) : null;
    if (doubted) keys.splice(0, keys.length, ...keys.filter((k) => !odd(k)));
    if (doubted) on.unsure(`whether what is counted or timed at ${doubted.file}:${doubted.line} is how often a caller asks could not be told`);
    const anyone = !isAuth(r);
    // An address nobody can choose is counted too, and before.
    const bill = r.trace.events.findIndex((e) => e.type === 'call' && !!costs(e.v));
    const paid = r.trace.events[bill]?.index ?? Infinity;
    // Asked is not enough: it has to turn callers away on the way there.
    const goal = bill < 0 ? { facts: meetAll(answers(r.trace).map((e) => e.facts)) } : { facts: r.trace.events[bill].facts, i: bill };
    const looks = /[:*]/.test(r.path);
    // What is left of a stock is nobody's allowance: one is spent on something.
    const pays = r.trace.events.some((e) => e.type === 'call' && (costs(e.v) || unlisted(e.v)));
    const solidOnes = new Set(keys.filter((k) => !k.at && find(k.key, (w) => !!w.peer)));
    const what = isAuth(r) ? 'bad' : 'good';
    const solid = keys.filter((k) => !k.open).filter((k) => k.at || k.call || k.from?.is !== 'limit' || !k.from.some && !k.from.fresh && !k.from.skips?.includes(what) && !widened(k.from.max)).filter((k) => find(k.key, (w) => !!w.peer) && !spoofable(k.key, { sets: () => false, anyone, known: false, looks })).filter((k) => (k.at?.index ?? -1) < paid && (!k.call || turnedBy(r.trace, k.call, goal.facts, goal.i, 'good')?.ok));
    const away = r.trace.opaque ?? handsOver(r.trace);
    if (!keys.length && away) on.unsure(away);
    else if (!keys.length) on.safe('no-limiter', r);
    for (const k of on.each(keys)) {
      const known = authAt(r.trace, k.facts ?? k.at?.facts ?? []).ok === true;
      const beside = k.at || !solidOnes.has(k) ? solid.find((q) => q !== k) : null;
      if (beside) { on.safe('address-too', keyAt(beside)); continue; }
      const h = spoofable(k.key, { secret: ownRow(r.trace, k.key), row: anyone && k.name === 'its own count' && pays && spentFrom(r.trace, k.key), cloudflare: onCloudflare(root, r.file), sets: (name) => setByHost(root, r.file, name), anyone, known, signedIn: k.after ?? (k.at ? known : false), facts: k.facts ?? k.at?.facts ?? [], own: !anyone && k.name === 'its own count', asks: anyone ? null : askedFor(r.trace), joins: /(?:^|\/)(?:register|sign-?up|create-?account)$/i.test(r.path), looks: /[:*]/.test(r.path) && (isAuth(r) || r.trace.events.some((e) => e.type === 'call' && costs(e.v)) || accesses(r.trace).some(({ op }) => filters(op).some((v) => find(v, (w) => w.src?.in === 'param' && /code|token|coupon|pin|key/i.test(w.src.path.at(-1) ?? ''), opaque)))) });
      if (!h) { on.safe('not-chosen', keyAt(k)); continue; }
      if (h.why) { on.unsure(h.why); continue; }
      const at = k.at ?? k.from?.set ?? (k.from ? restsOn(k.from) : null) ?? { file: r.file, line: r.line };
      const once = `${at.file}:${at.line}:${h.name}`;
      // A fresh allowance is worth nothing to somebody who runs the place.
      const good = answers(r.trace).filter((a) => !refusesWith(a.v.status));
      if (!isAuth(r) && good.length && adminAt(meetAll(good.map((a) => a.facts)))) { desk.push({ r, k, h, at, once }); return on.hit(true); }
      // One limiter is one finding, which names each route it runs on.
      if (told.has(once)) { worth(r, told.get(once)); const { endpoints } = told.get(once).where; const to = endpointOf(r); if (!endpoints.some((q) => q.method === to.method && q.route === to.route)) endpoints.push(to); return on.hit(true); }
      tell({ r, k, h, at, once });
      return on.hit(true);
    }
  }, () => {
    for (const d of desk) if (told.has(d.once)) told.get(d.once).where.endpoints.push(endpointOf(d.r)); else tell(d, 'only an administrator gets past what stands before the routes it runs on, so there is little for a fresh allowance to win');
  });
  each('limiter-unmounted', (r, unknown, on) => {
    const made = apps(root).web?.limiters ?? [];
    const runs = [...new Set(r.trace.events.flatMap((e) => [...e.facts]))].filter((f) => f.is === 'limit' && f.node && made.some((l) => l.file === restsOn(f)?.file && l.line === restsOn(f).line));
    const asks = r.trace.events.filter((e) => e.type === 'call' && chain(e.v).some((q) => made.some((l) => l.made === q.v)));
    if (!runs.length && !asks.length) on.safe('no-limiter', r);
    for (const l of on.each([...runs, ...asks])) on.safe('runs-one', l);
    return false;
  }, (found, open) => {
    const used = tried(found);
    const told = new Set();
    const seen = found.web?.limiters ?? [];
    for (const d of loose) if (!TESTS.test(d.file) && !seen.some((l) => l.file === d.file && Math.abs(d.line - l.line) < 2)) open.push({ framework: frameworkAt(root, d.file) ?? 'Hono', method: '', path: '', file: d.file, line: d.line, why: `no route that was followed runs the limiter ${d.name}` });
    for (const l of seen) {
      if (told.has(`${l.file}:${l.line}`)) continue;
      if (l.at ? found.web.used.has(l.at) : l.made ? used.has(l.made) : ranOf(found, l)) continue;
      if (unused.some((d) => d.file === l.file && Math.abs(d.line - l.line) < 2)) continue;
      told.add(`${l.file}:${l.line}`);
      const left = (why) => open.push({ framework: l.framework ?? 'Hono', method: '', path: '', file: l.file, line: l.line, why });
      if (!l.at && !l.made && l.options?.k !== 'obj') { left('what this limiter is given could not be read, so neither could where it is used'); continue; }
      if (found.unread.length) { left('no route that was followed runs it, and some could not be'); continue; }
      const by = l.made && askedElsewhere(root, l);
      if (by) { left(`${by}, which no route that was followed gets to`); continue; }
      const other = otherRouter(root, l.file);
      if (other) { left(`no ${l.framework ?? 'Hono'} route runs it, and whether one of ${other}'s does was not judged`); continue; }
      push('limiter-unmounted', [l.file, `${l.name}:${l.line}`], projectAt(l.file), place(l),
        `${l.file}:${l.line} makes a rate limiter that none of the routes that were read runs: it is never added, is added after the routes it was written for, or is added on a path none of them has. ${l.framework === 'Fastify' ? '@fastify/rate-limit reaches only routes added once it has loaded, so one registered without await misses the routes written beside it.' : 'Hono runs middleware in the order it is added, so one added after a route does not guard it.'}`,
        l.framework === 'Fastify' ? 'Await the registration (await app.register(rateLimit, ...)) before adding routes, or add the routes in a plugin registered after it. With global: false, name config.rateLimit on each route that needs it.' : 'Add the limiter before the routes it protects (app.use(\'/api/*\', limiter) above them), on a path that takes in each one, and check the order.', null, [], l.framework ?? 'Hono');
    }
  });
  return out;
}

// What an emitter tells its listeners, and what a container makes, is done
// where this reader does not see it.
const QUEUES = /^(?:bullmq|bull|bee-queue|agenda|pg-boss|graphile-worker|inngest|amqplib|kafkajs|nats|mqtt|faktory-worker|@trigger\.dev\/sdk(?:\/.*)?|@upstash\/(?:qstash|workflow)|@vercel\/queue|@google-cloud\/(?:tasks|pubsub)|@aws-sdk\/client-(?:sqs|sns|eventbridge))$/;
const PUTS = /^(?:add\w*|send\w*|publish\w*|enqueue\w*|schedule|now|every|trigger\w*|batchTrigger\w*|createJob|createTask|save)$/i;
const queued = (trace) => { const j = trace.events.find((q) => q.type === 'call' && QUEUES.test(specOf(q.v) ?? '') && PUTS.test(q.v.name ?? '') && !costs(q.v)); if (j) return `what is done with the job that ${j.file}:${j.line} hands to ${specOf(j.v)} is not followed`; const e = trace.events.find((q) => q.type === 'call' && chain(q.v)[0].v.env && /^send(?:Batch)?$/.test(q.v.name ?? '') && !costs(q.v) && !/mail/i.test(q.v.recv?.name ?? '')); return e ? `what reads the queue ${e.v.recv?.name ?? ''} that ${e.file}:${e.line} adds to is not followed` : null; };
function unheard(trace) {
  for (const e of trace.events) {
    if (e.type !== 'call') continue;
    const spec = specOf(e.v) ?? '';
    if (/^(?:mitt|eventemitter3|emittery|eventemitter2|tiny-emitter|nanoevents)$/.test(spec) && /^emit\w*$/.test(e.v.name ?? '')) return `what listens for ${isStr(e.v.args?.[0]) ? `'${e.v.args[0].v}'` : 'the event'} emitted at ${e.file}:${e.line} is not followed`;
    if (HANDS_OUT.test(spec) && chain(e.v).length > 2) return `what ${e.v.name}() at ${e.file}:${e.line} does is not followed: a container makes the object it is called on`;
  }
  return null;
}
// Accounts better-auth keeps, its own limiter switched off.
// customRules: { '/sign-in/email': false } switches it off for that path.
const field = (v, ...path) => path.reduce((o, k) => settled(o?.props?.get(k) ?? { k: 'c' }), settled(v ?? { k: 'c' }));
const authOptions = (trace) => { for (const e of answers(trace)) { const w = find(e.v, (q) => q.k === 'x' && q.name === 'betterAuth'); if (w) return w.args?.[0]; } return null; };
const unlimitedAuth = (trace) => { const o = authOptions(trace); return !!o && (field(o, 'rateLimit', 'enabled').v === false || [...field(o, 'rateLimit', 'customRules').props ?? []].some(([k, w]) => settled(w).v === false && /^\/(?:\*+$|sign-in|forget-password|request-password|reset-password|two-factor|email-otp|\*)/.test(k))); };
// The header its limiter takes the address from, where the app names one that
// no platform writes.
const PROXIES = /^(?:cf-connecting-ip|true-client-ip|x-forwarded-for|x-real-ip|x-vercel-\S+|fly-client-ip|x-nf-client-connection-ip)$/i;
const given = (trace) => trace.events.some((e) => e.type === 'call' && e.v.name === 'handler' && chain(e.v).some((l) => l.name === 'betterAuth'));
const authHeader = (root, trace) => { const o = given(trace) ? authOptions(trace) : null; const [first] = o ? field(o, 'advanced', 'ipAddress', 'ipAddressHeaders').items ?? [] : []; return isStr(first) && !unlimitedAuth(trace) && !written(root, first.v) ? first.v : null; };
// headers.set('x-our-client-ip', address): the app's own word, not the caller's.
const WRITTEN = new Map();
function written(root, name) {
  const key = `${root}\0${name.toLowerCase()}`;
  if (!WRITTEN.has(key)) {
    const texts = jsFiles(root).flatMap((f) => { try { return [decode(readFileSync(join(root, f)))]; } catch { return []; } });
    const quoted = `['"\`]${name.replace(/[^\w-]/g, '')}['"\`]`;
    const names = texts.flatMap((t) => [...t.matchAll(new RegExp(`\\b([A-Za-z_]\\w*)\\s*=\\s*${quoted}`, 'gi'))].map((m) => m[1]));
    const sets = new RegExp(`\\bset\\(\\s*(?:${quoted}|(\\w+))\\s*,`, 'gi');
    WRITTEN.set(key, texts.some((t) => [...t.matchAll(sets)].some((m) => !m[1] || names.includes(m[1]))));
  }
  return WRITTEN.get(key);
}
// Every value a followed request reached: what a limiter was asked through.
const reachedBy = new WeakMap();
function tried(found) {
  if (reachedBy.has(found)) return reachedBy.get(found);
  const out = new Set();
  const traces = [...found.routes.flatMap((r) => [r.trace, ...(r.also ?? []).map((a) => a.trace)]), ...found.errors.map((e) => e.trace)];
  for (const t of traces) for (const e of t.events) if (e.type === 'call') for (const l of chain(e.v)) out.add(l.v);
  // A union asks each of its limiters, and one may stand in for another.
  for (const v of [...out]) if (v.made && /RateLimiter/.test(v.name ?? '')) find({ k: 'arr', items: v.args ?? [] }, (w) => { if (w.made) out.add(w); return false; });
  reachedBy.set(found, out);
  return out;
}
const ranOf = (found, l) => found.web.limited.has(l.options) && (!l.ran || found.web.limited.has(l.ran));
const usedByApps = (root) => {
  const found = apps(root);
  if (!found.web) return () => false;
  const lines = new Set([...tried(found)].filter((v) => v.made && v.file).map((v) => `${v.file}:${v.line}`));
  for (const l of found.web.limiters) if (ranOf(found, l)) lines.add(`${l.file}:${l.line}`);
  return (d) => lines.has(`${d.file}:${d.line}`);
};

// What in a limiter's key the caller chooses: { name }, or { why } when that
// depends on what stands in front, or null. One chosen part is enough: each
// new value of it is a fresh allowance. A sign-in is counted by the account
// it is for, which its body names; anything else counted that way is not.
const ACCOUNT = /mail|user|login|phone|account|name|identifier|handle|number/i;
const sentAs = (w) => (['body', 'query', 'param'].includes(w.src?.in) && w.src.path.length ? `${w.src.in}:${w.src.path.join('.')}` : null);
// What the row a guess is tried against is found by: another studentId is
// another account, and its own allowance. The guess itself is no such thing.
function askedFor(trace) {
  const out = new Set();
  const guess = (v) => !!find(v, typed);
  const tried = [...factsIn(trace).filter((f) => f.eq).map((f) => f.eq), ...operations(trace).filter(({ e }) => CREDENTIAL_WORK.test(e.v.name ?? '') || /verify|check|validate/i.test(e.v.name ?? '')).map(({ e }) => e.v.args ?? [])].filter((sides) => sides.some(guess));
  const against = (e, op) => filters(op).some(guess) || tried.some((sides) => sides.some((v) => find(v, (w) => w === e.v)));
  for (const { e, op } of accesses(trace)) if ((!op.write || /^(?:delete|update)/i.test(op.verb)) && against(e, op)) for (const v of filters(op)) find(v, (w) => { const k = sentAs(w); if (k && !GUESSED.test(w.src.path.at(-1))) out.add(k); return false; });
  return out;
}
const COOKIE = /^(?:authorization|cookie)$/i;
const oneOf = (w) => w.k === 'x' && ['choice', 'boolean'].includes(w.schema?.type);
const DECODES = /^(?:decode|decodeJwt|jwtDecode|jwt_decode)$/;
// Written by the host it is named for, over what the client sent.
const PLATFORM = /^(?:x-vercel-forwarded-for|x-vercel-ip|fly-client-ip|x-nf-client-connection-ip|x-appengine-user-ip|x-azure-clientip)$/;
// Whether a value the request sent was found among what the app keeps, or in
// a list it wrote, on the way to the limiter.
// A row somebody else has is found as well, and what is left on it is spent:
// unless it is found by what proves who is asking.
const byCaller = (op) => filters(op).some((g) => !!find(g, (q) => isCaller(q) || !!q.verified || !!q.session));
const settledBy = (w, facts, own = false) => { const same = (q) => q === w || !!q.src && q.src.in === w.src?.in && q.src.path.length > 0 && q.src.path.join('.') === w.src.path.join('.'); if (own && authsIn(facts).some((a) => a.kind === 'user' && a.by?.k && find(a.by, same))) return true; return [...facts].some((f) => (f.v && f.t || f.eq && !f.t && f.eq.some((q) => q.k === 'c' && (q.v === null || q.v === undefined))) && (f.eq ?? [f.v]).some((q) => !!find(q, (o) => o.op === 'in' && !!find(o.deps[0], same) && !hasInput(o.deps[1]) || ['includes', 'has'].includes(o.name) && !!o.recv && !hasInput(o.recv) && (o.args ?? []).some((a) => find(a, same)) || !!o.call && !!dataOp(o) && !dataOp(o).write && filters(dataOp(o)).some((g) => find(g, same)) && (!own || byCaller(dataOp(o)) || SECRET_NAME.test(w.src?.path.at(-1) ?? ''))))); };
// Spent from a row that has to be there already, and that is found by a secret
// of its own: a key nobody was given has nothing to spend. An id is no secret,
// and whoever sends the next one spends what somebody else has left.
const SECRET_NAME = /api_?key|secret|token|licen[cs]e|(?:^|[_-])key$/i;
const rowOf = (trace, key) => key.k === 'arr' && accesses(trace).some(({ op }) => !!op.table && !op.keyed && !/^(?:insert|create|add|upsert)/i.test(op.verb ?? '') && [...op.given, ...filters(op)].some((v) => key.items.includes(v)));
// A row that is only looked up holds no allowance: one that is written to may.
const spentFrom = (trace, key) => rowOf(trace, key) && accesses(trace).some(({ op }) => op.write && accesses(trace).some(({ op: q }) => q.table === op.table && [...q.given, ...filters(q)].some((v) => key.items.includes(v))));
const ownRow = (trace, key) => rowOf(trace, key) && !addsTo(trace, key);
const addsTo = (trace, key) => { const ops = accesses(trace).map(({ op }) => op); return key.k === 'arr' && ops.some((op) => !op.write && !!op.table && filters(op).some((v) => key.items.includes(v)) && ops.some((q) => q.write && q.table === op.table && /^(?:insert|create|add|upsert)/i.test(q.verb))); };
function spoofable(key, { secret = false, row = false, cloudflare, sets = () => false, anyone, known = false, facts = [], signedIn = false, own = false, joins = false, looks = false, asks = null }) {
  let why = null;
  // A header that is read only where a setting says so, unless it is read elsewhere as well.
  let gated = null;
  let held = [...facts];
  let sure = known;
  const whole = !(key.k === 'tpl' && key.parts.filter((p) => typeof p !== 'string').length > 1) && key.k !== 'arr';
  // request.hostname is the Host header, whatever the caller wrote in it.
  const calledBy = (w) => w.k === 'x' && w.src?.in === 'host' && ['host', 'hostname'].includes(w.src.path[0]);
  const chosen = (w) => calledBy(w) || w.k === 'x' && !w.verified && !oneOf(w) && !(secret && w.src?.path.length && SECRET_NAME.test(w.src.path.at(-1))) && !(w.cred && sure) && !asks?.has(sentAs(w)) && (w.src?.in === 'url' && (!w.src.path.length || w.src.path[0] === 'search') || looks && !!w.path || w.src?.in === 'header' && !(COOKIE.test(w.src.path[0] ?? '') && sure) && sets(w.src.path[0] ?? '') !== true
    || w.src?.in === 'cookie' && !sure && !w.signed
    // login:${kioskId}, where the account is found by the email.
    || w.src?.in === 'param' && known === false && !!asks?.size
    || ['body', 'query'].includes(w.src?.in) && (anyone || asks?.size > 0 && ACCOUNT.test(w.src.path.at(-1) ?? '') && [...asks].some((k) => k.startsWith('body:') && ACCOUNT.test(k)) || !w.src.path.length && !!asks?.size || joins && whole && /mail|phone|user/i.test(w.src.path.at(-1) ?? '') || !!w.src.path.length && !(ACCOUNT.test(w.src.path.at(-1)) && !/^(?:device|client|browser|app|platform|session)/i.test(w.src.path.at(-1))) && !(own && /challenge|request|session|attempt/i.test(w.src.path.at(-1))))
    || anyone && (whole && !known || looks) && w.src?.in === 'param') && !settledBy(w, held, row);
  const parts = (v) => (v.k === 'tpl' ? v.parts.filter((p) => typeof p !== 'string') : v.k === 'obj' ? [...v.props.values()] : v.k === 'arr' ? v.items : null);
  const walk = (value, depth) => {
    const v = settled(value);
    if (depth > 8) return null;
    const inner = parts(v);
    if (inner) { for (const p of inner) { const h = walk(p, depth + 1); if (h) return h; } return null; }
    // A caller who sends no cookie is given a new name, and a new allowance.
    if (v.k === 'any' && v.alts.some((a) => random(a.v)) && find(v, (w) => w.src?.in === 'cookie')) return { name: find(v, (w) => w.src?.in === 'cookie').src.path.at(-1) ?? 'cookie', field: true };
    if (!known && v.k === 'any' && v.alts.some((a) => random(a.v)) && find(v, (w) => !!w.session || w.k === 'x' && !w.call && w.name === 'session')) return { name: 'the session', field: true };
    if (v.k === 'any') for (const a of v.alts) {
      // `ip:${ip}` where nobody is signed in, in a limiter that runs after the
      // sign-in was asked for.
      if (signedIn && [...a.facts].some((f) => (f.v && !f.t ? [f.v] : f.eq && f.t && f.eq.some((q) => q.k === 'c' && !q.v) ? f.eq : []).some(isCaller))) continue;
      // Taken from a server of its own that signed it.
      if ([...a.facts].some(signedBy)) continue;
      // One key for all may be a server's, or stand in a page that anyone opens.
      if (authsIn(a.facts).some((q) => q.kind === 'secret' && q.how !== 'a list of keys')) {
        const by = find(a.v, chosen);
        if (by) why ??= `its limiter is keyed on ${by.src?.path.at(-1) ?? 'what the request names'} behind one key that every caller shares: whether only a server of the project's own holds that key could not be told`;
        continue;
      }
      // What the server saw itself is always there, so what is taken only
      // without it never is.
      if ([...a.facts].some((f) => (f.v && !f.t ? settled(f.v).peer : f.eq && f.t && f.eq.some((q) => settled(q).peer) && f.eq.some((q) => q.k === 'c' && !q.v)))) continue;
      // Read only from a proxy whose address the app wrote down, or where it
      // was told that one stands in front. The first entry of x-forwarded-for
      // is the sender's all the same.
      let gate = null;
      const sent = find(a.v, (w) => w.src?.in === 'header');
      if (sent) {
        const first = sent.src.path[0] === 'x-forwarded-for';
        if (!first && [...a.facts].some((f) => f.t && (f.eq ?? [f.v]).some((q) => q && find(q, (w) => !!w.peer)) && !(f.eq ?? [f.v]).some((q) => q && hasInput(q)) && (f.eq || ['has', 'includes'].includes(f.v?.name)))) continue;
        const told = [...a.facts].flatMap((f) => (f.eq && f.t || f.v && f.t ? (f.eq ?? [f.v]).map((q) => find(q, (w) => w.k === 'x' && /proxy|trust|behind|cloudflare|nginx/i.test(w.name ?? '') && !!find(w, (o) => !!o.env || o.name === 'process.env'))) : [])).find(Boolean);
        if (told && first) gate = told.name;
        else if (told) { why = `its limiter is keyed on ${sent.src.path[0]} where ${told.name} is set: whether a proxy that writes it stands in front could not be told`; continue; }
      }
      const outer = held;
      const were = sure;
      held = [...outer, ...a.facts];
      // The token itself, once it was found to be good.
      sure ||= authsIn(a.facts).length > 0;
      const h = walk(a.v, depth + 1);
      held = outer;
      sure = were;
      if (h && gate && !h.field) { gated ??= { ...h, gate }; continue; }
      if (h) return h;
      if (cloudflare && find(a.v, (w) => w.src?.in === 'header' && w.src.path[0] === 'cf-connecting-ip')) return null;
    }
    if (v.k === 'any') return null;
    // The entry nearest the server is the one a proxy in front adds.
    const first = v.name === '0' && !find(v, (w) => w.name === 'reverse');
    const last = !first && find(v, (w) => w.name === 'at' && w.args?.[0]?.v < 0 || w.name === 'slice' && w.args?.[0]?.v < 0 || w.k === 'x' && !!w.recv && (w.args ?? w.deps ?? []).some((q) => q.op === '-' && !!find(q, (o) => o.name === 'length')) || w.name === 'pop' || w.name === '0' && w.recv?.name === 'reverse' || w.name === '[]' && (w.recv?.name === 'split' || w.recv?.name === 'map' && w.recv.recv?.name === 'split') || w.name === 'slice' && !!find(w.args?.[0] ?? w, (q) => q.name === 'lastIndexOf'));
    if (last && find(last, chosen)) { { const at = find(last, chosen)?.src?.path[0] ?? 'x-forwarded-for'; why = `its limiter is keyed on one of the addresses in ${at}: whether it is the one a proxy of the project's own adds could not be told`; }; return null; }
    if (SPOOFABLE.test(v.name ?? '') && find(v, (w) => w.name === 'headers' || !!w.cred)) return { name: v.name };
    if (specOf(v) === 'proxy-addr' && v.args?.[1]?.k === 'fn' && settled(v.args[1]).node?.body?.value === true) return { name: 'x-forwarded-for' };
    const h = find(v, chosen, (w) => !!w.src?.path.length || w.k === 'x' && !!w.call && proof(w) === 'yes' || w.k === 'x' && !!w.call && !w.pure && !w.recv && !/^drizzle-orm/.test(specOf(w) ?? '') && !DECODES.test(w.name ?? '') && !/^ipKey/.test(w.name ?? '') && !CARRIES.test(w.name ?? '') && !HASHES.test(`${w.name ?? ''} ${specOf(w) ?? ''}`));
    if (!h && find(v, (w) => /nax-ipware$/.test(w.ext?.spec ?? ''))) return { name: 'x-forwarded-for' };
    if (!h && /^request-ip$|^@supercharge\/request-ip$/.test(specOf(v) ?? '')) return { name: 'x-client-ip' };
    if (!h) {
      // What a call that was not read makes of something the caller sent.
      const inner = (w) => !(secret && SECRET_NAME.test(w.src?.path.at(-1) ?? '')) && ['header', 'body', 'query', 'cookie'].includes(w.src?.in) && !w.verified && !oneOf(w) && !(w.cred && sure) && !w.signed && !asks?.has(sentAs(w)) && !settledBy(w, held) && !(w.src.in === 'header' && sets(w.src.path[0] ?? '') === true);
      const by = find(v, (w) => opaque(w) && !w.recv && !dataOp(w) && proof(w) !== 'yes' && !find(w, (q) => !!q.peer) && (w.args ?? []).some((a) => !!find(a, inner, (q) => !!q.call && (!!dataOp(q) || proof(q) === 'yes'))), (w) => !!w.call && (!!dataOp(w) || proof(w) === 'yes'));
      if (by) why ??= `its limiter is keyed on what ${by.name || 'a call'}() makes of something the request sends, and that call could not be read`;
      const taken = !anyone && !find(v, (w) => !!w.peer) && find(v, (w) => ['body', 'query'].includes(w.src?.in) && w.src.path.length > 0 && !oneOf(w) && !w.verified && !asks?.has(sentAs(w)) && !settledBy(w, held), (w) => !!w.call && !!dataOp(w));
      if (taken) why ??= `its limiter is keyed on ${taken.src.path.at(-1)}, and whether that is the account being tried could not be told`;
      return null;
    }
    if (h.path || h.src?.in === 'url') return { name: h.path ? 'the path' : 'the address of the request', field: true };
    if (calledBy(h)) return { name: 'host' };
    const name = h.src.path.at(-1) ?? ({ body: 'the body as a whole', query: 'the query as a whole' }[h.src.in] ?? 'the whole of what it is sent');
    if (h.src.in === 'header' && PLATFORM.test(h.src.path[0] ?? '')) { why = `its limiter is keyed on ${h.src.path[0]}, which only the host it is named for sets: whether every request comes through it could not be told`; return null; }
    if (h.src.in !== 'header') return { name, field: true };
    if (sets(h.src.path[0] ?? '') === 'unsure') { why = `its limiter is keyed on ${h.src.path[0]}, which a proxy or a host this project names writes: whether every request comes through it could not be told`; return null; }
    if (h.src.path[0] !== 'cf-connecting-ip') return { name: h.src.path.length ? h.src.path[0] : v.name ?? 'any header' };
    if (!cloudflare) why = 'its limiter is keyed on cf-connecting-ip, which only Cloudflare sets: whether every request comes through Cloudflare could not be told';
    return null;
  };
  const got = walk(key, 0) ?? gated;
  // Fastify's own reading of request.ip, and no line of the project.
  if (got && !got.field && find(key, (w) => w.name === 'split' && w.always && !w.node && w.recv?.src?.path[0] === 'x-forwarded-for')) got.trusted = true;
  return got ?? (why ? { why } : null);
}

// Where what is counted by is read, or else the limiter that has its own way.
const keyAt = ({ key, from }) => find(key, (w) => w.k === 'x' && !!(w.peer || w.session || w.cred || w.verified || w.src?.path.length) && !!restsOn(w)) ?? from;
const HASHES = /md5|sha\d|hash|digest|fingerprint|xxh|murmur/i;
// A failure told to an address written in the code, and to no other.
const OURS = (v) => { const to = settled(v); return isStr(to) || !!to.env || to.k === 'arr' && !to.open && to.items.length > 0 && to.items.every(OURS); };
// What the request says was read before it: a body that is no JSON is failure enough.
const readsBody = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(readsBody) : n.type === 'CallExpression' && /^(?:json|text|formData|parseBody|arrayBuffer|blob)$/.test(n.callee.property?.name ?? '') && /^(?:req|request|raw)$/.test(n.callee.object?.property?.name ?? n.callee.object?.name ?? '') || Object.entries(n).some(([k, v]) => k !== 'loc' && v && typeof v === 'object' && readsBody(v)));
const fails = (trace, e, i) => { const sent = (v) => !!v?.k && !!find(v, (w) => !!w.src && !w.peer); return readsBody(e.tried) || trace.events.slice(0, i).some((q) => q.type === 'call' && (sent(q.v) || (q.v.args ?? []).some(sent))) || [...e.facts].some((f) => (f.eq ?? [f.v]).some(sent)); };
const toOurselves = (e) => { const m = settled(e.v.args?.[0] ?? { k: 'c' }); return !!e.caught && m.k === 'obj' && !m.spread?.length && m.props.has('to') && ['to', 'cc', 'bcc'].every((k) => !m.props.has(k) || OURS(m.props.get(k))); };
// A count or a time that turns a caller away may be a job's tries, or how old
// something kept is. One of tries of a caller says 429, or calls itself a limit.
const LIMITS = /rate_?-?limit|too_?-?\s?many|throttl|quota|lock(?:ed)?[-_]?\s?out|retry-?\s?after|allowance|\b429\b|per_?(?:minute|hour|day)|max_?(?:tries|requests|per)|failed_?(?:login|attempt)|login_?attempt|\bcount\b|\bincr\b|credits?\b|balance|budget|\+\+|\+=\s*1\b|\+ 1\b/i;
function limitsTries(root, trace, at) {
  // Where another limiter runs as well, the 429 may be that one's.
  if (trace && refusals(trace).some((q) => q.status === 429) || !at?.file || LIMITS.test(at.file)) return true;
  try { return LIMITS.test(decode(readFileSync(join(root, at.file))).split('\n').slice(Math.max(0, at.line - 31), at.line + 30).join('\n')); } catch { return true; }
}
const FIELD_FIX = "Count by the address of the connection as well, whatever the request says, and count what the request names only as a second key.";
const addressFix = (r, cloudflare) => `${cloudflare ? 'Key on cf-connecting-ip, which Cloudflare sets itself.' : r.framework === 'Fastify' ? 'Key on request.ip, and set trustProxy to the number or the addresses of the proxies that stand in front, and never to true: request.ip is then the address the nearest of them saw.' : 'Take the address from getConnInfo(c) where nothing stands in front, and otherwise the entry that your own proxy adds, which is the last one.'} Add the account or the normalized email as a second key.`;
const byChosen = (r, what, where, field = false, how = '') => `${r.method} ${r.path} limits by ${what} (${where}), which ${field ? 'the request names itself' : 'a client can send itself'}.${how && ` ${how}`} Where nothing checks it${field ? '' : ' or writes over it'} first, each request can carry a new value and so has a fresh allowance. ${field ? "Count by the connection's address as well." : "Key the limit on the connection's address and on the account."}`;
const paidMessage = (r, what, name, at) => `${r.method} ${r.path} ${what} (${name}, ${at}), and no rate limit was found before that. With none, whoever may call it can do so in a loop, and the provider's bill is yours. Limit it per account and per client address, and cap what one account can spend in a day.`;
const costlyMessage = (r, what, name, at) => `${r.method} ${r.path} ${what} (${name}, ${at}), and no rate limit was found before that. With none, whoever may call it can have as many sent as they like, wherever a repeated call sends again: the provider's bill is yours, and your domain ends up on spam lists. Limit it per account and per client address, and cap what one account can send in a day.`;
const ownMessage = (r, { name, unnamed }, at) => (unnamed
  ? `${r.method} ${r.path} asks a model at ${unnamed === 'set' ? 'an address the deployment sets' : 'a private address'} (${name}, ${at}), and neither a sign-in nor a rate limit was found before that. With neither, a script can call it in a loop: that runs up a bill where the model is paid for, and keeps the machine busy where it is the project's own. Limit it per client address, and cap how many answers are made at once.`
  : `${r.method} ${r.path} runs a model on a server of the project's own (${name}, ${at}), and neither a sign-in nor a rate limit was found before that. No bill comes for it, but each answer takes the machine while it is made: a script that calls it in a loop keeps the server busy, and nobody else gets an answer. Limit it per client address, and cap how many answers are made at once.`);
// The limiter that stands on the way to a route, and where: one the route names
// before its handler, or one that was seen to run.
const limiterBy = (root, r) => {
  const ran = r.trace && ([...new Set(r.trace.events.flatMap((e) => [...e.facts]))].find((f) => f.is === 'limit') ?? limiterCalls(r.trace)[0]);
  const tokens = readJs(root, r.file, [])?.tokens ?? [];
  const at = tokens.findIndex((t) => t.line >= r.line);
  const end = tokens.findIndex((t, k) => k > at && (isPunct(t, '=>') || isName(t, 'function')));
  const t = at < 0 || end < 0 ? null : tokens.slice(at, Math.min(end, at + 80)).find((q) => q.type === 'name' && STANDS.test(q.value) && !/body|size|payload/i.test(q.value));
  if (t) return { name: t.value, at: { file: r.file, line: t.line } };
  return ran ? { name: ran.name || 'a limiter', at: restsOn(ran.e ?? ran) } : null;
};
const STANDS = /limit(?:er|ed|s)?$|^(?:rate|ip|login|auth)\w*limit|throttl/i;
const placed = (at) => (at?.file && at.line ? `${at.file}:${at.line}` : null);
// Named where it stands, with what of it is left to look at.
const standing = ({ name, at, answers: says, inside }) => { const where = [placed(at), placed(says) && placed(says) !== placed(at) ? `it answers 429 at ${placed(says)}` : null].filter(Boolean).join('; '); return `${name} ${inside ? 'is asked in what it runs' : 'stands before it'}${where ? ` (${where})` : ''}. How many tries it lets by, whom it counts them for, and whether anything switches it off was not judged`; };
const noLimit = (by) => (by ? standing(by) : 'no rate limit was found in front of it or in what it runs');
// What the request hands a sign-in, by the names of what is read of it.
const CODES = /otp|totp|mfa|2fa|\bpin\b|^pin|code|answer/i;
const PASSWORDS = /pass|pwd/i;
const TOKENS = /token|refresh|assertion|signature|credential|secret|(?:^|_|-)key$|apikey|authorization|cookie|ticket|jwt/i;
const CODE_ASIDE = /(?:country|currency|postal?|zip|area|language|status|error)_?code|code_?(?:verifier|challenge)/i;
// Beside a reset code or its token, the password is the new one, which nobody has to guess.
function sortOf(names, path = '') {
  const all = names.filter((n) => !CODE_ASIDE.test(n));
  const own = /reset|recover|forgot/i.test(path) && all.some((n) => !PASSWORDS.test(n) && (CODES.test(n) || TOKENS.test(n))) ? all.filter((n) => !PASSWORDS.test(n)) : all;
  return own.some((n) => PASSWORDS.test(n)) ? 'password' : own.some((n) => CODES.test(n)) ? ELSEWHERE.test(path) && !own.some((n) => WHOSE.test(n)) ? 'theirs' : 'code' : own.some((n) => TOKENS.test(n)) ? 'token' : all.every((n) => WHOSE.test(n) || n === 'id') ? 'none' : 'unread';
}
// What a server action is given: its parameters, form.get('x'), and what is
// taken out of the form once a schema has read it.
function namesGiven({ tokens }, r) {
  const { from, to } = r.handler;
  const out = [];
  for (let i = r.call; i <= to; i++) {
    if (isName(tokens[i], ['get', 'getAll']) && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'str') out.push(tokens[i + 2].value);
    if (i < from && tokens[i].type === 'name' && (isPunct(tokens[i - 1], '(') || isPunct(tokens[i - 1], ',') || isPunct(tokens[i - 1], '{'))) out.push(tokens[i].value);
    if (!isPunct(tokens[i], '{') || !isName(tokens[i - 1], ['const', 'let', 'var'])) continue;
    const end = closing(tokens, i);
    if (end < 0 || !isPunct(tokens[end + 1], '=')) continue;
    const [a, b] = [end + 2, expressionEnd(tokens, end + 2)];
    if (callsIn(tokens, a, b).some((c) => !/^(?:parse|safeParse|parseAsync|safeParseAsync|validate\w*|fromEntries)$/.test(c.name))) continue;
    for (let k = i + 1; k < end; k++) if (tokens[k].type === 'name' && (isPunct(tokens[k - 1], '{') || isPunct(tokens[k - 1], ','))) out.push(tokens[k].value);
  }
  return out;
}
function sentTo(trace, path) {
  const names = new Set();
  const given = new Set();
  let whole = !!trace.opaque || !!trace.spent;
  const look = (v) => v?.k && find(v, (w) => {
    if (!['body', 'query', 'param', 'header', 'cookie'].includes(w.src?.in)) { if (w.cred) names.add('authorization'); return false; }
    const name = w.src.path.findLast((k) => !/^(?:\[\]|\*|\d+)$/.test(k));
    if (name === undefined) whole ||= w.src.in === 'body'; else { names.add(w.src.in === 'cookie' ? 'cookie' : String(name)); if (['body', 'query'].includes(w.src.in)) given.add(String(name)); }
    return false;
  });
  for (const e of trace.events) for (const v of [e.v, ...(e.v?.args ?? []), ...[...e.facts].flatMap((f) => f.eq ?? [f.v])]) look(v);
  const sort = sortOf([...names], path);
  // A bearer token that is looked at on every route is not what a log-in is asked with.
  if (sort === 'token' && ASKS_PASSWORD.test(path) && sortOf([...given], path) !== 'token') return given.size ? 'none' : 'unread';
  return sort === 'none' && (whole || trace.opaque) && !given.size ? 'unread' : sort;
}
const SIGNS_UP = /sign-?up|regist|create-?account|\/users?\/?$/i;
const ASKS_PASSWORD = /sign-?in|log-?in|passw|authenticate/i;
const SENDS = /forgot|recover|resend|request|send|magic/i;
// What a script can do there, by what it is sent, and by its name only where that was not read.
function riskOf(name, sent) {
  if (SIGNS_UP.test(name)) return 'make accounts';
  if (sent === 'password') return 'try passwords';
  if (SENDS.test(name) && sent !== 'code') return 'have mails or codes sent';
  if (sent === 'code') return 'try codes';
  if (sent !== 'unread') return 'call it';
  return /reset|verif|otp|code|confirm|pin\b/i.test(name) ? 'try codes' : ASKS_PASSWORD.test(name) ? 'try passwords' : 'call it';
}
// Something that looks like a limit was seen: it is not said that none was found.
// Beside a limit that was not found: who is turned away before the call at all.
const alsoTurned = (text, turned) => (!turned ? text
  : turned.status === 429 ? text.replace('and no rate limit was found before that.', `and ${turned.says}: whether that holds back how often one caller may have this done was not judged.`)
    : text.replace('was found before that.', `was found before that. ${turned.says.replace(/ before that$/, ' before it')}, and whom that turns away was not judged.`));
const halfSeen = (text, why) => (/looks? like a limit|named like a limit/.test(why ?? '') ? text.replace(/no rate limit was found (?:in front of it or in what it runs|before that)\./, 'whether a limit holds callers back first was not settled.') : text);
// The sign-in itself is at the API, and that is where a limit holds a script back.
const passedOnMessage = (r, at) => `${r.method} ${r.path} is a part of signing in, and passes what it is sent on to an API (${at}). No rate limit was found in it, and one there would not hold back a script that asks the API itself: see that the API's own route limits attempts per account (or email) and per client address. Behind this action every visitor has the server's address, so the action has to hand the visitor's own on.`;
const PASSED_ON_FIX = 'Limit the route of the API that checks the password, sends the mail or makes the account: a few tries in 15 minutes for each account or normalized email, and a limit for each client address that lets the web server through only with the address of the visitor.';
// It keeps its accounts itself, or has a service for them.
const KEEPS_ACCOUNTS = /prisma|drizzle|mongoose|mongodb|knex|typeorm|sequelize|kysely|mysql|sqlite|postgres|(?:^|\/)pg$|supabase|firebase|bcrypt|argon|auth|clerk|redis/i;
function passedOnTo(follow, ctx, range) {
  const reach = follow.reach(ctx, range);
  if (reach.packages.some((c) => KEEPS_ACCOUNTS.test(c.spec))) return null;
  for (const { ctx: at, range: [a, b] } of reach.bodies) {
    const sent = callsIn(at.tokens, a, b).find((c) => /^(?:post|put|patch|request)$/i.test(c.name) && c.chain.length === 2 && sendsRequests(follow, at, at.tokens.findLastIndex((t, k) => k < c.at && isName(t, c.chain[0]))));
    if (sent) return `${at.file}:${at.tokens[sent.at].line}`;
  }
  return null;
}
const LIMIT_SO = 'Limit attempts per account (or email) and per client address, and say what the limits are.';
const saysName = (r) => (/^server action (\w+)/.exec(r.path)?.[1] ?? r.path).replace(/([a-z])([A-Z])/g, '$1-$2');
function authMessage(r, sent, tries = false, by = null) {
  if (sent === 'theirs') sent = 'token';
  const name = saysName(r);
  const risk = tries ? 'try one after another' : riskOf(name, sent);
  const what = tries ? `compares a password or a code it is sent with one that is kept${by ? '.' : ', and'}` : `is a part of signing in${by ? '.' : ', and'}`;
  if (by) return `${r.method} ${r.path} ${what} ${standing(by)}. Where it lets more than a few tries a minute by, a script can ${risk} at that pace: see that it is set for a sign-in, and that it counts per account (or email) as well as per client address.`;
  const nothing = !tries && sent === 'none' && risk === 'call it' ? ' No password, code or token was seen in what it reads of the request: where it signs a caller in, see what proves who that is.' : '';
  return `${r.method} ${r.path} ${what} no rate limit was found in front of it or in what it runs.${nothing} With none, a script can ${risk} as fast as the server answers. ${tries ? LIMIT_SO.replace('(or email)', '(or whatever the password opens)') : LIMIT_SO}`;
}
const limitFix = (by) => `Add a limiter before the handler, keyed on the client address, and a second keyed on the normalized email or account, such as 5 attempts per 15 minutes.${limiterFor(by)}`;
const HELD_FIX = (by) => `Read what ${by.name} counts by and how many it lets by. For a sign-in about 5 tries in 15 minutes is enough, counted once by the client address and once by the account or the normalized email.`;
const OWN_FIX = 'Add a limiter to the route keyed on the client address, and hold how many requests reach the model server at one time to what the machine can do; or ask for a sign-in first and count per account.';
const costlyFix = (by) => `Add a limiter to the route keyed on the signed-in account (and one on the client address), and a daily cap per account.${limiterFor(by)}`;

export function run(root, { only = null } = {}) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const files = [];
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (read) files.push({ file, project: projectOf(root, file) ?? '.', ...read });
  });
  const defs = files.flatMap((f) => definitionsIn(f.file, f.tokens).map((d) => ({ ...d, project: f.project })));
  const inApps = usedByApps(root);
  // limits.mailLimiter.consume(), in a file no route gets to.
  const read = apps(root).projects;
  const asked = (d) => read.has(d.project) && files.some((f) => f.project === d.project && f.file !== d.file && new RegExp(`\\.\\s*${d.name}\\s*\\.\\s*(?:limit|consume|blockUntilReady)\\b`).test(f.text));
  // import { loginLimit } from '@lamps/core/limits', in another package of the repository.
  const named = new Map();
  const packageOf = (dir) => { if (!named.has(dir)) try { named.set(dir, JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).name ?? null); } catch { named.set(dir, null); } return named.get(dir); };
  const brings = ({ tokens }, name, from) => !!from && tokens.some((t, i) => isName(t, 'from') && (tokens[i + 1]?.value === from || `${tokens[i + 1]?.value}`.startsWith(`${from}/`)) && tokens.slice(Math.max(0, tokens.findLastIndex((q, k) => k < i && isName(q, 'import'))), i).some((q) => isName(q, name)));
  const unused = defs.filter((d) => !inApps(d) && !asked(d) && !files.some((f) => (f.project === d.project || !isAside(f.file) && brings(f, d.name, packageOf(d.project))) && usedIn(d.name, f.text, f.tokens)));
  const push = (check, key, project, loc, message, note, endpoints = null, extra = [], framework = null, doubt = null) => {
    const m = META[check];
    const locations = [{ file: loc.file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }, ...extra];
    const f = weigh(framework, finding({
      specialist: 'kerckhoffs', check, severity: m.severity,
      fingerprint: fingerprint(check, project, ...key),
      message, floor: 'security', detection: ['static'], rules: [m.rule],
      where: { ...(endpoints ? { endpoints } : {}), locations },
      extension: checked({ strength: m.strength, cwe: m.cwe, ...(m.asvs ? { asvs: m.asvs } : {}), top10: m.top10, fix: { kind: 'guided', locations, note } }, loc.file),
    }), doubt);
    findings.push(f);
    return f;
  };
  const openAuth = new Map(); // project → [{ r, file, why }]
  const follow = follower(root);
  for (const f of files) {
    const { file, project, tokens } = f;
    const names = new Set(defs.filter((d) => d.project === project).map((d) => d.name));
    const home = follow.own(file, f.text, tokens);
    const { routes, uses } = routesIn(file, f.text, tokens);
    for (const r of routes) {
      if (!r.handler || !r.kind && sendsRequests(follow, home, r.call)) continue;
      const isAuth = ['POST', 'ALL'].includes(r.method) && (r.kind === 'action' ? AUTH_ACTION.test(r.handler.name ?? '') : AUTH_PATH.test(saysFor(r)) && !PASSKEY.test(r.path) && !/log-?out|sign-?out/i.test(r.path));
      // The service of a NestJS controller sends the mail, and is judged in its place.
      const stages = isAuth || r.kind !== 'nest' ? [] : stagesOf(follow, home, r);
      const stage = stages.find((s) => costlyIn(s.ctx.tokens, s.r.handler.from, s.r.handler.to));
      const ctx = stage?.ctx ?? home;
      const { file: at, text, tokens } = ctx;
      const { from, to } = (stage?.r ?? r).handler;
      const mw = middlewareOf(r, uses);
      const quiet = new Quiet({ check: 'rate-limits', file, line: r.line, route: `${r.method} ${r.path}` });
      const named = mw.some((m) => m.name && names.has(m.name)) || consumesIn(tokens, from, to, names).length > 0;
      quiet.sign(named, 'a limiter of the project stands in front of it or is asked in it, and that it refuses was not followed');
      quiet.sign(mw.some((m) => m.name && LIMIT_NAME.test(m.name)), 'a layer in front of it is named like a limit, and that it counts and refuses was not followed');
      const body = text.slice(tokens[from].start, tokens[to].end);
      const endpoints = [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }];
      const costly = isAuth ? null : costlyIn(tokens, from, to);
      const places = costly ? eachFrom(from, to, (k) => costlyIn(tokens, k, to)?.at ?? null) : isAuth ? eachFrom(from, to, (k) => firstTry(tokens, k, to)) : [];
      quiet.about.check = isAuth ? 'auth-rate-limit' : 'costly-unlimited';
      if ((isAuth || costly) && (quiet.weigh(limitFor(follow, { r, home, uses })) || quiet.weigh(everyPlace(ctx, places, (k) => limitIn(follow, ctx, from, k))))) continue;
      const counted = (isAuth || costly) && [ctx, ...(stage ? [home] : [])].some((c) => limits(follow.reach(c, c === home ? [r.handler.from, r.handler.to] : [from, to])));
      const first = counted && limitedFirst(follow, ctx, [from, to], costly?.at ?? null);
      quiet.sign(first, 'something in it looks like a limit, and that tries are counted and refused was not followed');
      if (isAuth) {
        quiet.sign(MANAGED.test(body), 'it calls a managed auth service, whose own limits apply, and what they are is not in the code');
        const sent = bodyIn(tokens, from, to, r.handler.req);
        const says = saysFor(r);
        if (r.kind !== 'action' && (setsAnothers(says, sent) || otherSession(says, () => !sentNoSecret(sent) || opensSession(follow.reach(ctx, [from, to]))))) continue;
        const takes = guessable(ctx, r, sent);
        if (quiet.proof(takes === 'nothing', 'it takes nothing that a script could try', { file, line: tokens[from].line })) continue;
        const names = r.kind === 'action' ? namesGiven(ctx, r) : namesRead(ctx, [from, to], sent);
        const reach = follow.reach(ctx, [from, to]);
        const word = r.kind !== 'action' && onlyAWord(says);
        if (word && !signsSomebodyIn(reach, names)) {
          const said = push('auth-rate-limit', [file, `${r.method} ${r.path}`], project, { file, line: r.line }, wordMessage(r, word), WORD_FIX, endpoints);
          aside(said, 'sessions, tokens and refreshes are kept for many things besides signing in, and nothing else here speaks of it');
          continue;
        }
        const by = limitSeen(follow, { r, ctx, home, uses });
        const sort = r.kind !== 'action' && sentNoSecret(sent) ? 'none' : ((got) => (got === 'none' ? 'unread' : got))(sortOf(names.filter((n) => n !== null), r.kind === 'action' ? r.handler.name : says));
        const why = notBuilt(follow, ctx, r) ? NOT_BUILT : counted && !first ? COUNTED_LATE : by ? HELD(by) : takes === 'long' ? LONG_ONE : sort === 'none' && !SIGNS_UP.test(says) ? NO_SECRET : sort === 'theirs' ? ITS_CODE : quiet.seen;
        if (!openAuth.has(project)) openAuth.set(project, []);
        openAuth.get(project).push({ r, file, why, by, sent: sort, on: r.kind === 'action' && !by && !why ? passedOnTo(follow, ctx, [from, to]) : null });
        continue;
      }
      const c = costly;
      if (!c) continue;
      const who = restrictedTo(follow, ctx, from, c.at);
      if (quiet.weigh(everyPlace(ctx, places, (k) => bestOf(adminFor(follow, { r: stage?.r ?? r, ctx, home, uses }, k, who === 'admin' || mw.some((m) => m.name && ADMIN.test(m.name))), programFor(follow, ctx, from, k))))) continue;
      const why = notBuilt(follow, ctx, r) ? NOT_BUILT : counted && !first ? COUNTED_LATE : who ? 'it asks for a permission first, and who is given that is not in the code' : unlikely(ctx, from, c.at);
      const said = push('costly-unlimited', [file, `${r.method} ${r.path}`], project, { file: at, line: tokens[c.at].line, column: tokens[c.at].column },
        alsoTurned(halfSeen((/AI/.test(c.what) ? paidMessage : costlyMessage)(r, c.what, c.name, `${at}:${tokens[c.at].line}`), why ?? quiet.seen), refusedIn(follow, ctx, [from, c.at], [429, 403, 401], stage ? [] : layersOn(follow, ctx, r))),
        costlyFix(servedBy(root, file)), endpoints);
      if (why) byHand(said, why);
      quiet.tell(said);
    }
    // Spoofable keys: keyGenerator of a middleware limiter, or a consume
    // call's argument, reading (directly or through one bound name) a
    // header the client sets.
    for (const d of defs.filter((x) => x.file === file && x.key)) {
      const h = headersRead(tokens, d.key[0], d.key[1]).find((x) => SPOOFABLE.test(x.name));
      const said = h && push('limiter-spoofable-key', [file, d.name], project, { file, line: tokens[h.at].line, column: tokens[h.at].column },
        `The limiter ${d.name} (${file}:${d.line}) is keyed on the ${h.name} header, which the client sets: each request can carry a new value and so a fresh allowance, and the limit stops nothing. Key it on the connection's address (req.socket.remoteAddress, or req.ip with trust proxy set to the exact number of proxies in front) and on the account.`,
        "Key on the address the server sees (req.ip with app.set('trust proxy', <number of proxies>), never true) and on the account or email; drop the header.", null, [{ file, line: d.line, column: d.column }]);
      if (said && setByHost(root, file, h.name.toLowerCase())) byHand(said, `the host this project is set up for writes ${h.name} itself, over what the client sent; it is wrong wherever else the same code runs`);
    }
    for (const r of routes) {
      if (!r.handler) continue;
      const { from, to } = r.handler;
      const spoofed = spoofedNames(tokens, from, to);
      for (const c of consumesIn(tokens, from, to, new Set(defs.filter((x) => x.project === project).map((x) => x.name)))) {
        if (!c.arg) continue;
        const direct = headersRead(tokens, c.arg[0], c.arg[1]).find((x) => SPOOFABLE.test(x.name));
        let at = direct?.at ?? null;
        let header = direct?.name ?? null;
        if (at === null) for (let k = c.arg[0]; k <= c.arg[1]; k++) if (tokens[k].type === 'name' && spoofed.has(tokens[k].value) && !isPunct(tokens[k - 1], '.')) { at = spoofed.get(tokens[k].value); header = headersRead(tokens, at, at)[0]?.name ?? 'a client header'; break; }
        if (at === null) continue;
        const named = (header ?? '').toLowerCase();
        const set = setByHost(root, file, named);
        const after = provedByProgram(follow, home, from, c.at);
        const signs = r.kind === 'action' ? AUTH_ACTION.test(r.handler.name ?? '') : AUTH_PATH.test(saysFor(r));
        const guards = signs || !!costlyIn(tokens, from, to);
        const said = push('limiter-spoofable-key', [file, `${r.method} ${r.path}`, c.name], project, { file, line: tokens[at].line, column: tokens[at].column },
          byChosen(r, `the header ${header}`, `read at ${file}:${tokens[at].line}, passed to ${c.name} at line ${tokens[c.at].line}`, false, ((q) => (q ? `${q.says.replace(/ before that$/, ' before it')}, and whether that is for a made-up value was not judged.` : ''))(refusedIn(follow, home, [from, c.at], [400, 403, 401]))),
          'Pass the address the server sees (req.socket.remoteAddress, or req.ip with trust proxy set to the number of proxies) and, as a second key, the account or normalized email.', [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], tokens[c.at].line !== tokens[at].line ? [{ file, line: tokens[c.at].line, column: tokens[c.at].column }] : []);
        // What a fresh allowance buys on any other route is more of the same requests.
        if (!guards) said.severity = 'warning';
        if (!signs) meansFor(said, guards ? 'money' : 'down');
        if (set) byHand(said, `the host this project is set up for writes ${named} itself, over what the client sent; it is wrong wherever else the same code runs`);
        else if (after) byHand(said, 'a secret or a signature is asked for before the limit, so only a program that has it picks the key');
      }
    }
  }
  // redis ? new RateLimiterRedis(...) : new RateLimiterMemory(...), in a file no
  // route asks for: neither read nor taken for a definition.
  const alone = files.filter((f) => read.has(f.project)).flatMap((f) => f.tokens.flatMap((t, i) => (isName(t, 'new') && /^(?:Ratelimit|RateLimiter\w*)$/.test(f.tokens[i + 1]?.value ?? '') && !defs.some((d) => d.file === f.file && Math.abs(d.line - t.line) < 2) ? [{ name: f.tokens[i + 1].value, file: f.file, line: t.line }] : [])));
  const unread = judgeRoutes(root, push, notes, openAuth, unused, [...defs.filter((d) => read.has(d.project) && !inApps(d) && !unused.includes(d)), ...alone], !only || only.includes('auth-rate-limit'));
  // Unused limiters, naming the project's open authentication routes.
  for (const d of unused) {
    // A finding that only asks for a look does not stand for the routes.
    const framework = frameworkAt(root, d.file);
    const open = framework ? [] : openAuth.get(d.project) ?? [];
    if (!framework) openAuth.delete(d.project);
    const listed = open.map(({ r }) => `${r.method} ${r.path}`).join(', ');
    push('limiter-unmounted', [d.file, d.name], d.project, { file: d.file, line: d.line, column: d.column },
      `${d.file}:${d.line} defines the limiter ${d.name}, and no code that was read uses it.${open.length ? ` ${open.length === 1 ? 'This authentication route runs' : 'These authentication routes run'} no limiter: ${listed}.` : ''} Apply it to the routes it was written for${open.length ? ' (as middleware, before the handler)' : ''}, or delete it.`,
      `Pass ${d.name} to each route it protects, before the handler${framework === 'Fastify' ? ' (as its preHandler)' : servedBy(root, d.file) === 'NestJS' ? ' (as a guard)' : ` (app.post('/api/login', ${d.name}, handler)), or app.use it on their path`}; check the same for any WebSocket upgrade that reaches the same handlers.`,
      open.length ? open.map(({ r }) => ({ method: 'POST', route: r.path })) : null, open.map(({ r, file }) => ({ file, line: r.line })), framework);
  }
  for (const [project, open] of openAuth) for (const { r, file, why, by = null, sent, tries, doubt, on = null } of open) {
    const held = by ?? limiterBy(root, r);
    const said = push('auth-rate-limit', [file, `${r.method} ${r.path}`], project, { file, line: r.line },
      on ? passedOnMessage(r, on) : halfSeen(authMessage(r, sent, tries, held), why), on ? PASSED_ON_FIX : held ? HELD_FIX(held) : limitFix(servedBy(root, file)), [{ method: 'POST', route: r.path }], [], r.framework, doubt ?? (held ? HELD(held) : null));
    // Many accounts are a nuisance; a password that is guessed is somebody's account.
    if (said.severity === 'error' && (on || !tries && SIGNS_UP.test(saysName(r)))) said.severity = 'warning';
    if (why) byHand(said, why);
  }
  findings.push(...unread);
  for (const c of CHECKS) findings.push(...notReadFindings(root, c, META[c], SAYS[c]));
  const found = apps(root);
  return { findings, run: { limiters: defs.length, notes, quiet: CHECKS.flatMap((check) => kept(found, check).map((k) => ({ check, ...k }))) }, incomplete: gaps };
}
