// Rate limits (LIM-01 to LIM-04), static half, over lib/limits.js. Four
// checks, judged per project (the directory holding package.json):
//   auth-rate-limit        LIM-01  a POST to a sign-in, sign-up, reset,
//                                  one-time-code or token route that runs
//                                  no limiter; a Next.js server action
//                                  named for one (signIn, signUp,
//                                  resetPassword, verifyOtp)
//   limiter-unmounted      LIM-02  a limiter defined and never used; it
//                                  names the open authentication routes,
//                                  which are then not reported again
//   limiter-spoofable-key  LIM-03  a limiter keyed on X-Forwarded-For or
//                                  another header the client sets
//   costly-unlimited       LIM-04  a route that sends email or SMS, or
//                                  calls a paid AI API, with no limiter
//                                  (authentication and admin routes aside)
// A route handler calling a managed auth service (Supabase auth's
// signInWithPassword, signUp, signInWithOtp, resetPasswordForEmail,
// verifyOtp) is limited by that service: noted, not reported (LIM-01 asks
// for that to be recorded). Not read: a limiter applied by a router
// mounted elsewhere (app.use('/api', router)) or by the host (a WAF, an
// edge rule); name it at the route, or the route is reported.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf } from '../lib/routes.js';
import { projectOf } from '../lib/refs.js';
import { definitionsIn, usedIn, consumesIn, headersRead, spoofedNames, LIMIT_NAME, SPOOFABLE } from '../lib/limits.js';
import { isPunct, isName } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { judgeApps, operations, limitedAt, limiterCalls, authAt, adminAt, answers, handsOver, onCloudflare, endpointOf, place, find } from '../lib/app/judge.js';
import { chain, settled, isStr, meetAll, SIGN_IN } from '../lib/app/values.js';
import { apps } from '../lib/app/index.js';
import { specOf } from '../lib/app/known.js';
import { checked } from '../lib/extension.js';

export const CHECKS = ['auth-rate-limit', 'limiter-unmounted', 'limiter-spoofable-key', 'costly-unlimited'];
const AUTH_PATH = /(?:^|\/)(?:log-?in|sign-?in|sign-?up|register|forgot-?password|reset-?password|password-?reset|password\/(?:reset|forgot)|otp|one-time-code|magic-?link|verify-?(?:code|otp|email)|2fa|mfa|totp|token|refresh|sessions?)(?:\/|$)/i;
// A Next.js server action has no path; its name says what it is for.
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

const SAYS = {
  'auth-rate-limit': 'whether its sign-in, sign-up and reset routes are rate-limited',
  'limiter-unmounted': 'whether its limiters are applied to routes',
  'limiter-spoofable-key': 'whether its routes key a limit on a header the client sets',
  'costly-unlimited': 'whether its routes that send email or SMS or call a paid API are limited',
};

const PAID_HOST = /api\.(?:openai|anthropic|mistral|cohere|groq|together|perplexity|replicate|deepseek|x)\.(?:com|ai|xyz)|generativelanguage\.googleapis|openrouter\.ai|api\.(?:resend|sendgrid|postmarkapp|mailgun|twilio|brevo)\.com|api\.elevenlabs\.io|fal\.run/;
const PAID_PACKAGE = /^(?:openai|@anthropic-ai\/sdk|@google\/(?:genai|generative-ai)|groq-sdk|@mistralai\/mistralai|cohere-ai|replicate|resend|twilio|nodemailer|@sendgrid\/mail|postmark|mailgun\.js|@aws-sdk\/client-(?:ses|sesv2|sns|bedrock-runtime))$/;
const PAID_CALL = /^(?:send|sendMail|sendEmail|create|stream|parse|run|generate|generateContent|generateContentStream|chat|complete|embed|messages)$/;
function costs(v) {
  const links = chain(v);
  const name = links.slice(-2).map((l) => l.name).filter(Boolean).join('.');
  for (const [re, what] of COSTLY) if (re.test(name) || re.test(v.name ?? '')) return { name, what };
  if (links.some((l) => l.v.env) && links.at(-2)?.name === 'AI' && v.name === 'run') return { name, what: 'runs a paid AI model' };
  const spec = specOf(v);
  if (spec && PAID_PACKAGE.test(spec) && !v.made && PAID_CALL.test(v.name ?? '')) return { name, what: /mail|resend|twilio|postmark|ses|sns/.test(spec) ? 'sends a message' : 'calls a paid AI API' };
  if (v.name === 'fetch' && !v.recv) {
    const to = find(v.args?.[0], (w) => (isStr(w) && PAID_HOST.test(w.v)) || (w.k === 'tpl' && w.parts.some((p) => typeof p === 'string' && PAID_HOST.test(p))));
    if (to) return { name: 'fetch', what: 'calls a paid API' };
  }
  return null;
}

const CREDENTIAL_WORK = /^(?:compare|compareSync|verify|hash|scrypt|scryptSync|pbkdf2|pbkdf2Sync|timingSafeEqual|sign)$/;

function judgeRoutes(root, push, notes, openAuth, unused) {
  const out = [];
  const each = (check, f, more) => out.push(...judgeApps(root, check, META[check], SAYS[check].replace(/^whether its/, 'whether their'), f, more));
  const projectAt = (file) => projectOf(root, file) ?? '.';
  const isAuth = (r) => ['POST', 'ALL'].includes(r.method) && AUTH_PATH.test(r.path) && !/log-?out|sign-?out/i.test(r.path);
  each('auth-rate-limit', (r, unknown) => {
    if (!isAuth(r)) return false;
    const all = operations(r.trace);
    const work = all.find(({ e, op }) => e.own && (op || CREDENTIAL_WORK.test(e.v.name ?? '')));
    const managed = all.find(({ e, op }) => !op && SIGN_IN.test(specOf(e.v) ?? ''));
    const facts = work?.e.facts ?? meetAll(answers(r.trace).map((e) => e.facts));
    const limit = limitedAt(r.trace, facts, work?.i);
    if (limit.ok) return false;
    if (managed) { notes.push(`${r.file}:${r.line}: ${r.method} ${r.path} calls a managed auth service, whose own limits apply; record which (LIM-01)`); return false; }
    if (limit.maybe) { unknown(limit.maybe); return false; }
    const to = !work && handsOver(r.trace);
    if (to) { unknown(to); return false; }
    // Only a caller already known gets here: there is nothing to guess.
    if (authAt(r.trace, facts).ok) return false;
    const project = projectAt(r.file);
    if (!openAuth.has(project)) openAuth.set(project, []);
    openAuth.get(project).push({ r, file: r.file });
    return true;
  });
  each('costly-unlimited', (r, unknown) => {
    if (isAuth(r) || adminAt([], r.path)) return false;
    for (const { e, i } of operations(r.trace)) {
      const c = costs(e.v);
      if (!c || adminAt(e.facts, r.path)) continue;
      const limit = limitedAt(r.trace, e.facts, i);
      if (limit.ok) continue;
      if (limit.maybe) { unknown(limit.maybe); continue; }
      push('costly-unlimited', [r.file, `${r.method} ${r.path}`], projectAt(r.file), e, costlyMessage(r, c.what, c.name, `${e.file}:${e.line}`), COSTLY_FIX, [endpointOf(r)]);
      return true;
    }
  });
  const told = new Set();
  each('limiter-spoofable-key', (r, unknown) => {
    const keys = [];
    const seen = new Set();
    for (const e of r.trace.events) for (const f of e.facts) if (f.is === 'limit' && f.key?.k && !seen.has(f.node)) { seen.add(f.node); keys.push({ key: f.key, name: f.name ?? 'its limiter', at: null }); }
    for (const c of limiterCalls(r.trace)) if (c.key) keys.push({ key: c.key, name: c.name, at: c.e });
    for (const k of keys) {
      const h = spoofable(k.key, onCloudflare(root, r.file));
      if (!h) continue;
      if (h.why) { unknown(h.why); continue; }
      const at = k.at ?? { file: r.file, line: r.line };
      const once = `${at.file}:${at.line}:${h.name}`;
      if (told.has(once)) return false;
      told.add(once);
      push('limiter-spoofable-key', [r.file, `${r.method} ${r.path}`, k.name], projectAt(r.file), place(at),
        `${r.method} ${r.path} limits by ${h.name} (${k.name}, ${at.file}:${at.line}), a header the client sets: each request can carry a new value and so a fresh allowance. Key the limit on the connection's address and on the account.`,
        'On Cloudflare, key on cf-connecting-ip, which Cloudflare sets itself. On Node, Bun or Deno, take the address from getConnInfo(c) when nothing stands in front, or from the entry your own proxy adds. Add the account or normalized email as a second key.', [endpointOf(r)]);
      return true;
    }
  });
  each('limiter-unmounted', () => {}, (found) => {
    const used = new Set();
    for (const r of found.routes) for (const t of [r.trace, ...(r.also ?? []).map((a) => a.trace)]) for (const e of t.events) for (const f of e.facts) if (f.is === 'limit' && f.made) used.add(f.made);
    for (const l of found.web.limiters) {
      if (l.options?.k !== 'obj' || used.has(l.options) || unused.some((d) => d.file === l.file && Math.abs(d.line - l.line) < 2)) continue;
      const skip = l.options.props.get('skip');
      if (skip || found.unread.length) continue;
      push('limiter-unmounted', [l.file, `${l.name}:${l.line}`], projectAt(l.file), place(l),
        `${l.file}:${l.line} makes a rate limiter that no route runs: it is never added, is added after the routes it was written for, or is added on a path none of them has. Hono runs middleware in the order it is added, so one added after a route does not guard it.`,
        'Add the limiter before the routes it protects (app.use(\'/api/*\', limiter) above them), on a path that takes in each one, and check the order.');
    }
  });
  return out;
}

// The header in a limiter's key that a client can set: { name }, or { why }
// when that depends on what stands in front, or null.
function spoofable(key, cloudflare) {
  const named = (v) => find(v, (w) => w.src?.in === 'header' && SPOOFABLE.test(w.src.path[0] ?? ''));
  const flat = (v) => (v.k === 'any' ? v.alts.flatMap((a) => flat(settled(a.v))) : [v]);
  let why = null;
  const parts = key.k === 'tpl' ? key.parts.filter((p) => typeof p !== 'string') : key.k === 'obj' ? [...key.props.values()] : [key];
  // An address the server saw, or an account, in the key as well holds.
  if (parts.length > 1 && parts.some((p) => find(p, (w) => w.peer || w.verified))) return null;
  for (const part of parts) for (const v of flat(settled(part))) {
    const h = named(v);
    if (!h) continue;
    const name = h.src.path[0];
    if (name !== 'cf-connecting-ip') return { name };
    // Cloudflare always sets it, so what comes after it is never reached.
    if (cloudflare) return null;
    why = 'its limiter is keyed on cf-connecting-ip, which only Cloudflare sets: whether every request comes through Cloudflare could not be told';
  }
  return why ? { why } : null;
}

const costlyMessage = (r, what, name, at) => `${r.method} ${r.path} ${what} (${name}, ${at}) with no rate limit. A script can call it in a loop: inboxes and phones are flooded from your domain, which lands it on spam lists, and the provider's bill is yours. Limit it per account and per client address, and cap what one account can send in a day.`;
const COSTLY_FIX = 'Add a limiter to the route keyed on the signed-in account (and one on the client address), such as express-rate-limit with keyGenerator: (req) => req.user.id, and a daily cap per account.';

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const files = [];
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (read) files.push({ file, project: projectOf(root, file) ?? '.', ...read });
  });
  const defs = files.flatMap((f) => definitionsIn(f.file, f.tokens).map((d) => ({ ...d, project: f.project })));
  const unused = defs.filter((d) => !files.some((f) => f.project === d.project && usedIn(d.name, f.text, f.tokens)));
  const push = (check, key, project, loc, message, note, endpoints = null, extra = []) => {
    const m = META[check];
    const locations = [{ file: loc.file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }, ...extra];
    findings.push(finding({
      specialist: 'kerckhoffs', check, severity: m.severity,
      fingerprint: fingerprint(check, project, ...key),
      message, floor: 'security', detection: ['static'], rules: [m.rule],
      where: { ...(endpoints ? { endpoints } : {}), locations },
      extension: checked({ strength: m.strength, cwe: m.cwe, ...(m.asvs ? { asvs: m.asvs } : {}), top10: m.top10, fix: { kind: 'guided', locations, note } }, loc.file),
    }));
  };
  const openAuth = new Map(); // project → [{ r, file }]
  for (const f of files) {
    const { file, project, text, tokens } = f;
    const names = new Set(defs.filter((d) => d.project === project).map((d) => d.name));
    const { routes, uses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler) continue;
      const { from, to } = r.handler;
      const mw = middlewareOf(r, uses);
      const limited = mw.some((m) => m.name && (names.has(m.name) || LIMIT_NAME.test(m.name))) || consumesIn(tokens, from, to, names).length > 0;
      const body = text.slice(tokens[from].start, tokens[to].end);
      const endpoints = [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }];
      const isAuth = ['POST', 'ALL'].includes(r.method) && (r.kind === 'action' ? AUTH_ACTION.test(r.handler.name ?? '') : AUTH_PATH.test(r.path) && !/log-?out|sign-?out/i.test(r.path));
      if (isAuth && !limited) {
        if (MANAGED.test(body)) { notes.push(`${file}:${r.line}: ${r.method} ${r.path} calls a managed auth service, whose own limits apply; record which (LIM-01)`); continue; }
        if (!openAuth.has(project)) openAuth.set(project, []);
        openAuth.get(project).push({ r, file });
        continue;
      }
      if (isAuth || limited || mw.some((m) => m.name && ADMIN.test(m.name))) continue;
      const c = costlyIn(tokens, from, to);
      if (!c) continue;
      push('costly-unlimited', [file, `${r.method} ${r.path}`], project, { file, line: tokens[c.at].line, column: tokens[c.at].column },
        costlyMessage(r, c.what, c.name, `${file}:${tokens[c.at].line}`),
        COSTLY_FIX, endpoints);
    }
    // Spoofable keys: keyGenerator of a middleware limiter, or a consume
    // call's argument, reading (directly or through one bound name) a
    // header the client sets.
    for (const d of defs.filter((x) => x.file === file && x.key)) {
      const h = headersRead(tokens, d.key[0], d.key[1]).find((x) => SPOOFABLE.test(x.name));
      if (h) push('limiter-spoofable-key', [file, d.name], project, { file, line: tokens[h.at].line, column: tokens[h.at].column },
        `The limiter ${d.name} (${file}:${d.line}) is keyed on the ${h.name} header, which the client sets: each request can carry a new value and so a fresh allowance, and the limit stops nothing. Key it on the connection's address (req.socket.remoteAddress, or req.ip with trust proxy set to the exact number of proxies in front) and on the account.`,
        "Key on the address the server sees (req.ip with app.set('trust proxy', <number of proxies>), never true) and on the account or email; drop the header.", null, [{ file, line: d.line, column: d.column }]);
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
        push('limiter-spoofable-key', [file, `${r.method} ${r.path}`, c.name], project, { file, line: tokens[at].line, column: tokens[at].column },
          `${r.method} ${r.path} limits by ${header} (read at ${file}:${tokens[at].line}, passed to ${c.name} at line ${tokens[c.at].line}), a header the client sets: each request can carry a new value and so a fresh allowance. Key the limit on the connection's address and on the account.`,
          'Pass the address the server sees (req.socket.remoteAddress, or req.ip with trust proxy set to the number of proxies) and, as a second key, the account or normalized email.', [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], tokens[c.at].line !== tokens[at].line ? [{ file, line: tokens[c.at].line, column: tokens[c.at].column }] : []);
      }
    }
  }
  const unread = judgeRoutes(root, push, notes, openAuth, unused);
  // Unused limiters, naming the project's open authentication routes.
  for (const d of unused) {
    const open = openAuth.get(d.project) ?? [];
    openAuth.delete(d.project);
    const listed = open.map(({ r }) => `${r.method} ${r.path}`).join(', ');
    push('limiter-unmounted', [d.file, d.name], d.project, { file: d.file, line: d.line, column: d.column },
      `${d.file}:${d.line} defines the limiter ${d.name}, and nothing uses it: it protects no route.${open.length ? ` ${open.length === 1 ? 'This authentication route runs' : 'These authentication routes run'} no limiter: ${listed}.` : ''} Apply it to the routes it was written for${open.length ? ' (as middleware, before the handler)' : ''}, or delete it.`,
      `Pass ${d.name} to each route it protects, before the handler (app.post('/api/login', ${d.name}, handler)), or app.use it on their path; check the same for any WebSocket upgrade that reaches the same handlers.`,
      open.length ? open.map(({ r }) => ({ method: 'POST', route: r.path })) : null, open.map(({ r, file }) => ({ file, line: r.line })));
  }
  for (const [project, open] of openAuth) for (const { r, file } of open) {
    push('auth-rate-limit', [file, `${r.method} ${r.path}`], project, { file, line: r.line },
      `${r.method} ${r.path} is an authentication route with no rate limit: a script can try passwords, codes or sign-ups as fast as the server answers. Limit attempts per account (or email) and per client address, and say what the limits are.`,
      "Add a limiter before the handler, keyed on the client address (express-rate-limit's default, req.ip with trust proxy set right) and a second keyed on the normalized email or account, such as 5 attempts per 15 minutes.", [{ method: 'POST', route: r.path }]);
  }
  findings.push(...unread);
  for (const c of CHECKS) findings.push(...notReadFindings(root, c, META[c], SAYS[c]));
  return { findings, run: { limiters: defs.length, notes }, incomplete: gaps };
}
