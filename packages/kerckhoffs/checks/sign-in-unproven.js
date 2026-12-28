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
// is handed on whole is left to a person.
//
// Not seen: a sign-in made with an authentication library's own callbacks,
// one a class hands over, and Hono and Fastify.

import { ownRoutes } from '../lib/rows.js';
import { jsFiles, readJs, middlewareOf, authMiddleware } from '../lib/routes.js';
import { perFile } from '../lib/isolate.js';
import { bodyIn } from '../lib/body.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { follower, callsIn } from '../lib/follow.js';
import { asksWho, before, behind, byCookie, isRouter, provedByProgram } from '../lib/guards.js';
import { flat, isName, isPunct } from '../lib/js.js';
import { TESTY } from './secret-in-url.js';
import { Quiet } from '../lib/quiet.js';
import { callerFor, everyPlace, bestOf, programFor, proofAsked } from '../lib/proofs.js';

export const CHECK = 'sign-in-unproven';
const WHO = /^(?:e_?mail|email_?address|user_?name|login|phone(?:_?number)?|user_?id|account_?id|google_?id|github_?id|facebook_?id|apple_?id|provider_?(?:account_?)?id|firebase_?uid|uid|sub|open_?id)$/i;
const PROOF = /pass|pwd|senha|contrasena|clave|pin$|otp|code|token|secret|signature|signed|credential|assertion|captcha|hash|proof|nonce|jwt|key|answer|message|challenge/i;
const VERIFIES = /verif|compare|validat|authenticate|introspect|tokeninfo|userinfo|oauth|exchange|signInWith|getUser$|check_?(?:pass|otp|code|token|cred)|isValid|timingSafeEqual|scrypt|pbkdf2|recover/i;
const ASKS_OTHERS = /^(?:fetch|axios|got|ky|request|\$fetch|ofetch)$/;
const FINDS = /^(?:find\w*|get\w*|select|query|execute|where|eq|first|one|oneOrNone|all|upsert|load\w*|lookup\w*|fetch\w+)$/;
const SENDS_MAIL = /mail|sendSms|sms|notify/i;
const SIGNERS = /^(?:jsonwebtoken|jose|jwt-simple|@tsndr\/cloudflare-worker-jwt|iron-session)$/;
const SESSION = /sess|token|jwt|auth/i;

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
      if (!looked) continue;
      const issues = (at, c) => { if (/^req(?:uest)?$/.test(c.chain[0] ?? '') && /^(?:login|logIn)$/.test(c.name)) return true; const def = follow.target(at, c); if (def?.ext) return makesSession({ packages: [{ spec: def.ext, name: c.name }], bodies: [] }); return def?.range ? makesSession(follow.reach(def.ctx, def.range, def.within ?? null)) : c.chain.at(-2) === 'jwt' && c.name === 'sign' || c.name === 'SignJWT'; };
      const issued = callsIn(tokens, from, to).filter((c) => c.at >= looked.at && issues(ctx, c)).map((c) => c.at);
      const calls = [...reach.packages, ...reach.lost, ...reach.bodies.flatMap(({ ctx: c, range }) => callsIn(c.tokens, ...range))];
      const quiet = new Quiet({ check: 'sign-in-unproven', file, line: r.line, route: `${r.method} ${r.path}` });
      if (quiet.weigh(everyPlace(ctx, issued.length ? issued : [to], (k) => bestOf(proofAsked(follow, ctx, from, k), callerFor(follow, { r, ctx, home: ctx, uses }, k), programFor(follow, ctx, from, k))))) continue;
      quiet.sign(calls.some((c) => VERIFIES.test(c.name) || VERIFIES.test(c.chain.filter(Boolean).join('.')) || ASKS_OTHERS.test(c.chain[0] ?? '')), 'something it calls is named like a check of a proof, and that a wrong one is refused was not followed');
      quiet.sign(calls.some((c) => SENDS_MAIL.test(c.name)), 'it sends a mail, which may be what the sign-in rests on');
      quiet.sign(read2.some((x) => PROOF.test(x)), 'it is sent something that may be the proof, and what is done with it was not followed');
      if (reach.bodies.some(({ ctx: c, range }) => flat(c.tokens, ...range).some((t, k, l) => isName(t, ['headers', 'NODE_ENV']) && isPunct(l[k - 1], '.')))) quiet.sign(true, 'it reads a header or the mode it runs in, and what it does with that was not followed');
      if (byCookie(reach) === 'yes' && !/session/.test(all.map((t) => t.value).join(' '))) quiet.sign(true, 'it reads a cookie, and what it does with that was not followed');
      const whole = all.some((t, k) => t.type === 'name' && body.wholes.has(t.value) && !isPunct(all[k - 1], '.') && !isPunct(all[k + 1], '.') && !isPunct(all[k + 1], '='));
      const who = read2.find((x) => WHO.test(x));
      const some = before(ctx, from, looked.at).calls.find((c) => !follow.target(ctx, c) && c.chain.length === 1 && flat(tokens, ...c.args).some((t) => t.type === 'name' && locals.has(t.value)));
      const doubt = whole ? 'the whole body of the request is handed on, and what is asked of it there was not read' : some ? `${some.name} is given it first, and its code was not found` : null;
      const route = { file, line: r.line };
      const at = { file, line: tokens[looked.at].line, column: tokens[looked.at].column };
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: 'error', fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${r.method} ${r.path} (${file}:${r.line}) signs in whoever the request names: it finds the account by the ${who} it is sent (line ${at.line}) and hands back a session for it, and asks for no password, code or token that proves who is calling. Anyone who knows the ${who} of an account gets into it. Take the token the provider gave, verify it on the server, and read the ${who} from it.`,
        floor: 'security', detection: ['static'], rules: ['AUZ-02'],
        where: { endpoints: [{ method: r.method, route: r.path }], locations: at.line === route.line ? [route] : [route, at] },
        extension: checked({
          strength: 'MUST', cwe: ['CWE-287', 'CWE-306'], asvs: ['v5.0.0-6.8.2'], top10: ['A07:2025'],
          fix: { kind: 'guided', locations: [route, ...(at.line === route.line ? [] : [at])], note: 'Have the page send the ID token or the code the provider gave it, verify that on the server with the provider\'s library, and find the account by the address in the verified token. For an email alone, send a one-time code there first.' },
        }, file),
      });
      findings.push(quiet.tell(doubt ? byHand(f, doubt) : f));
    }
  });
  return { findings, run: { routes: judged, notes }, incomplete: gaps };
}
