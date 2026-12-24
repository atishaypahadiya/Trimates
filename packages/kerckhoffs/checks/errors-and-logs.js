// Errors and logs (ERR-01 to ERR-03). Three checks, all warnings (SHOULD):
//   error-detail   ERR-01  a response (json, send, end, Response.json,
//                          NextResponse.json, new Response) that carries a
//                          caught error: its stack, message, or a driver's
//                          detail, sql, query, hint or where, the error
//                          itself, or it turned into text. Caught errors
//                          are the names of catch (e), .catch((e) => ...),
//                          and the first parameter of four-parameter error
//                          middleware. Validation details (issues,
//                          flatten(), format()) are for the client and are
//                          not judged; a return in a catch block of
//                          a Next.js server action (its value goes to the
//                          browser) counts as a response, and a TypeScript
//                          cast ((e as Error).message) is read through.
//   debug-mode     ERR-02  configuration that runs development mode or
//                          ships source maps: a start script (package.json
//                          scripts.start, a Procfile web line, a Dockerfile
//                          CMD or ENV) with NODE_ENV=development, next dev,
//                          vite (the dev server), nodemon or --inspect; a
//                          Vite build.sourcemap true, Next.js
//                          productionBrowserSourceMaps true, or a Create
//                          React App build with GENERATE_SOURCEMAP not set
//                          to false; errorhandler() mounted unconditionally.
//   secret-in-log  ERR-03  a log call (console.*, logger.*, log.*) given
//                          the request's headers whole, its Authorization or
//                          Cookie header, its cookies, its session, or a
//                          value named for a password, token, secret, key
//                          or session id, not passed through a function
//                          named for masking (mask, redact, hash, scrub,
//                          truncate) and not only tested (x ? ... : ...).
// Live mode (--live) shows what a running server actually returns.
// Messages name the token that matched (NODE_ENV=development, next dev),
// never the whole script or line: other inline assignments may be secrets.

import { notReadFindings } from '../lib/route-frameworks.js';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing, parts, flat } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { dataOp, hasInput, judgeApps, opposite, place, find } from '../lib/app/judge.js';
import { alts, settled, isStr, keepEither } from '../lib/app/values.js';
import { apps } from '../lib/app/index.js';
import { itsOwn, ownError, raisedTexts, wrappers } from '../lib/app/caught.js';
import { checked } from '../lib/extension.js';
import { frameworkAt, weigh } from '../lib/app/weigh.js';

export const CHECKS = ['error-detail', 'debug-mode', 'secret-in-log'];
export const META = {
  'error-detail': { rule: 'ERR-01', cwe: ['CWE-209'], asvs: ['v5.0.0-16.5.1'], top10: ['A10:2025'] },
  'debug-mode': { rule: 'ERR-02', cwe: ['CWE-489'], asvs: ['v5.0.0-13.4.2'], top10: ['A02:2025'] },
  'secret-in-log': { rule: 'ERR-03', cwe: ['CWE-532'], asvs: ['v5.0.0-16.2.5'], top10: ['A09:2025'] },
};
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TESTY = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i;
const outside = (f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p));
const LEAKY = new Set(['stack', 'message', 'detail', 'sql', 'query', 'hint', 'where', 'sqlMessage', 'cause']);
const YES_NO = new Set(['some', 'every', 'includes', 'startsWith', 'endsWith', 'test', 'has', '!']);
const CLIENT_SAFE = new Set(['issues', 'flatten', 'format', 'errors', 'status', 'statusCode', 'code', 'name', 'expose']);
const SECRET_NAME = /^(?:password|passwd|pwd|pass|token|accessToken|access_token|refreshToken|refresh_token|idToken|secret|clientSecret|apiKey|api_key|apikey|authorization|cookie|cookies|session|sessionId|session_id|sid|jwt|otp|privateKey|private_key)$/i;
const MASK = /mask|redact|hash|scrub|truncate|censor|obfuscate|present/i;
const LOG_OWNER = /^(?:console|logger|log|winston|pino)$/;
const LOG_METHOD = /^(?:log|info|warn|error|debug|trace|fatal|verbose|silly)$/;
const DEV_START = /\bNODE_ENV=(?:development|dev)\b|\bnext\s+dev\b|^vite(?:\s|$)|\bvite\s+(?:dev|serve)\b|\bnodemon\b|--inspect\b|\bnuxt\s+dev\b|\bastro\s+dev\b/;

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const counts = {};
  const { followed, leaks } = leaksOf(root);
  const read = apps(root).ev?.files;
  let wrapping = null;
  const wraps = () => (wrapping ??= wrappers([...read.values()].map((m) => m.program).filter(Boolean)));
  const push = (check, file, loc, message, note, detection = 'static') => {
    const m = META[check];
    const key = `${check}|${file}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const locations = [{ file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    findings.push(weigh(check === 'error-detail' ? frameworkAt(root, file) : null, finding({
      specialist: 'kerckhoffs', check, severity: 'warning',
      fingerprint: fingerprint(check, file, String(counts[key])),
      message, floor: 'security', detection: [detection], rules: [m.rule], where: { locations },
      extension: checked({ strength: 'SHOULD', cwe: m.cwe, asvs: m.asvs, top10: m.top10, fix: { kind: 'guided', locations, note } }, file),
    })));
  };
  for (const file of walk(root, (n) => CODE.test(n)).filter((f) => outside(f) && !TESTY.test(f))) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (!/catch|err|console|log|errorhandler/.test(text)) return;
    let tokens;
    try { tokens = tokenize(text, { jsx: /x$/.test(file) }); } catch (e) {
      try { tokens = tokenize(text, { jsx: true }); } catch { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    }
    errorDetail(file, tokens, push, followed.get(file), /['"](?:express|koa|next|restify|polka)[/'"]/.test(text) ? null : read?.get(file)?.program, wraps);
    secretInLog(file, tokens, push);
    for (let i = 0; i < tokens.length; i++) {
      if (isName(tokens[i], 'errorhandler') && isPunct(tokens[i + 1], '(') && isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], 'use')) {
        const before = text.slice(Math.max(0, tokens[i].start - 200), tokens[i].start);
        if (/NODE_ENV|development|isDev|dev\b/.test(before.split('\n').slice(-2).join('\n'))) continue;
        push('debug-mode', file, { line: tokens[i].line, column: tokens[i].column }, `${file}:${tokens[i].line} mounts errorhandler() with no check of the environment: it is a development tool that sends every error's stack trace, and the source around it, to the browser. Mount it only when NODE_ENV is development.`, "Wrap it: if (process.env.NODE_ENV === 'development') app.use(errorhandler()); and keep a generic error handler for production.");
      }
    }
  });
  debugConfig(root, push, gaps);
  for (const l of leaks) sayLeak(push, l.at, l.verb, l.leak);
  const meta = { ...META['error-detail'], strength: 'SHOULD' };
  findings.push(...judgeApps(root, 'error-detail', meta, 'whether they send a caught error back', (r, unknown) => { if (r.trace.opaque) unknown(r.trace.opaque); }));
  findings.push(...notReadFindings(root, 'error-detail', meta, 'errors its routes send back other than through json(), send(), end() or new Response()'));
  return { findings, run: { notes }, incomplete: gaps };
}

const DEV = /^(?:dev|development|test|local|debug|staging|preview)$/i;
const inDevelopment = (facts) => facts.some((f) => f.eq && f.eq.some((v) => find(v, (w) => w.env)) && f.eq.some((v) => isStr(v) && (f.t ? DEV.test(v.v) : /^prod/i.test(v.v))))
  || facts.some((f) => f.v && f.t && f.v.k === 'x' && (f.v.recv?.env || f.v.recv?.name === 'env' && f.v.recv.recv?.name === 'import.meta') && /debug|dev/i.test(f.v.name ?? ''))
  // options.exposeErrors, options.withStack: off unless whoever runs the app asks for it.
  || facts.some((f) => f.is === 'development' || f.v && f.t && f.v.k === 'x' && !f.v.call && SHOWS.test(f.v.name ?? '') && !hasInput(f.v));
const SHOWS = /^(?:expose|show|include|with|return|send)_?(?:internal_?)?(?:errors?|stack(?:_?trace)?s?|error_?(?:details?|messages?|stack))$/i;
// !(env !== 'development' && env !== 'local'): one or the other.
keepEither('development', (f) => (f.is === 'development' || inDevelopment([f]) ? { key: f.key, fact: f } : null));
// An error of the database's own, whatever class or code it is told by.
const DATABASE = /prisma|drizzle|database|postgres|sql|mongo|query|typeorm|sequelize|knex|kysely/i;
const DB_CODE = /^(?:\d{5}|\d{2}[0-9A-Z]{3}|P\d{4}|ER_\w+|SQLITE_\w+|\d{4,5})$/;
// What the platform and a cloud's own client raise is not the app's either.
const SYSTEM = /^E[A-Z]{3,}$|^UND_ERR/;
// Mongoose names the type or the rule that failed in an error's kind.
const OF_LIBRARY = /^(?:ObjectI[dD]|Number|Date|Boolean|String|Buffer|Decimal128|Map|Embedded|\[?\w+\]|required|unique|min|max|minlength|maxlength|enum|regexp|user defined|CastError|StrictModeError|VersionError|AxiosError|FetchError|ResponseError)$/;
const BUILT_IN = /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError|EvalError|URIError|AggregateError|DOMException)$/;
// Fastify's error.validation: the message says which field of the request is wrong.
const FOR_CALLER = /^(?:expose|validation|validationContext|isOperational|isPublic|public|userFacing|is(?:App|Api|Http|Domain|Business|Custom|Public)Error)$/;
const TOLD = /^(?:is(?:App|Api|Http|Domain|Business|Custom|Public)\w*(?:Error|Exception)|isOperational\w*|isZodError|isValiError|isJoi)$/;
// An error the project raises for the caller to read.
// The project's own error classes that are given a caught error's text.
let carriers = new Set();
// A client's own errors say what it asked, of whom and with what.
const CLIENTS = /^(?:axios|openai|@anthropic-ai\/|groq-sdk|ai$|@ai-sdk\/|got$|ky$|ofetch$|@elastic\/|@opensearch-project\/|mongoose$|undici|googleapis|@google|@octokit\/|octokit|twilio|ioredis|redis|@upstash\/|nodemailer|kafkajs|amqplib)/;
const STATUS = /^status(?:Code)?$/;
const statusOf = (q, v) => (q.k === 'any' ? q.alts.find((a) => a.v.k === 'x')?.v : q)?.recv === v && STATUS.test((q.k === 'any' ? q.alts.find((a) => a.v.k === 'x')?.v : q).name ?? '');
function ofStatus(f, v) {
  const four = (n) => n?.k === 'c' && n.v >= 400 && n.v < 500;
  // Not 500, which is what one without a status is given.
  if (f.eq) return f.eq.some((q) => statusOf(q, v)) && (f.t ? f.eq.some(four) : f.eq.some((q) => q.k === 'c' && q.v === 500) && f.eq.some((q) => q.k === 'any' && q.alts.some((a) => a.v.k === 'c' && a.v.v === 500)));
  const { op, deps } = f.v ?? {};
  if (!/^[<>]=?$/.test(op ?? '') || deps?.length !== 2) return false;
  const at = deps.findIndex((q) => statusOf(q, v));
  const to = deps[1 - at];
  if (at < 0 || to?.k !== 'c') return false;
  // Below 500, one way or the other.
  const below = (op[0] === '<') === (at === 0);
  return below === f.t && to.v > 400 && to.v <= 500;
}
// if (err.message.includes('File too large')), a text the app's own code raises.
let texts = [];
// The messages a fact says to hold such a text, or null.
function quoted(f, any = false) {
  if (!f.t || !f.v) return null;
  const ways = alts(f.v).map((a) => a.v).filter((w) => w.k !== 'c');
  if (!ways.length || !ways.every((w) => w.k === 'x' && ['includes', 'startsWith'].includes(w.name) && isStr(w.args?.[0]) && (any || itsOwn(w.args[0].v, texts)))) return null;
  const from = ways.flatMap((w) => alts(w.recv).map((a) => a.v).filter((m) => m.k === 'x' && m.name === 'message'));
  return from.length ? from.map((m) => m.recv) : null;
}
const raisedBy = (f, v) => (quoted(f) ? quoted(f).includes(v) : f.inst ? f.t && !carriers.has(f.of) && !(f.of.k !== 'cls' && BUILT_IN.test(f.of.name ?? '')) && !(f.of.k === 'x' && (/^@aws-sdk\//.test(f.of.ext?.spec ?? '') || CLIENTS.test(f.of.ext?.spec ?? '') || DATABASE.test(f.of.ext?.spec ?? '') || DATABASE.test(f.of.name ?? ''))) && (f.inst === v || f.inst.k === 'any' && f.inst.alts.some((a) => a.v === v))
  : f.is === 'raised' ? f.ways.every((w) => raisedBy(w, v))
    // switch (err.constructor) { case NotFound:
    // if ('showToUser' in err)
    : f.v?.op === 'in' ? f.t && f.v.deps[1] === v && isStr(f.v.deps[0]) && /^(?:show\w*|expose\w*|(?:is_?)?(?:public|operational|safe|user_?facing)|(?:user|public|safe|client|friendly)_?(?:message|error|facing|visible))$/i.test(f.v.deps[0].v)
    // error.statusCode < 500, error.statusCode === 429: whoever threw it gave it one.
    : ofStatus(f, v) ? true
    : f.eq?.some((q) => q.k === 'cls') ? f.t && f.eq.some((q) => q.name === 'constructor' && q.recv === v) && !f.eq.some((q) => carriers.has(q))
    : f.eq ? f.t && f.eq.some((q) => q.recv === v && ['name', 'code', '_tag', 'type', 'kind'].includes(q.name)) && f.eq.some((q) => isStr(q) && !OF_LIBRARY.test(q.v) && !DB_CODE.test(q.v) && !SYSTEM.test(q.v) && !DATABASE.test(q.v))
      : !!f.t && f.v?.k === 'x' && (FOR_CALLER.test(f.v.name ?? '') && f.v.recv === v || TOLD.test(f.v.name ?? '') && (f.v.args ?? []).includes(v)
        // KNOWN.has(err.code), a list written there of codes with fixed texts.
        || f.v.name === 'has' && (f.v.args ?? []).some((a) => a.name === 'code' && a.recv === v) && ((l) => l?.k === 'arr' && !l.open && l.items.length > 0 && l.items.every((q) => isStr(q) && !OF_LIBRARY.test(q.v) && !DB_CODE.test(q.v) && !SYSTEM.test(q.v) && !DATABASE.test(q.v)))(f.v.recv && settled(settled(f.v.recv).store ?? f.v.recv))
        // STATUS.get(err.constructor): one of the classes in a list.
        || ['get', 'has', 'includes'].includes(f.v.name) && (f.v.args ?? []).some((a) => a.name === 'constructor' && a.recv === v)));
// err.issues[0] is as much the caller's as err is.
const raised = (facts, v) => { for (let at = v; at; at = at.recv) if (/^(?:issues|validation)$/.test(at.name ?? '') && !at.call && !!at.recv || facts.some((f) => raisedBy(f, at)) || given500(facts, at)) return true; return false; };
// const status = err.statusCode || 500; status === 500 ? 'Something broke' : err.message
const given500 = (facts, v) => facts.some((f) => f.t && f.v && statusOf(f.v, v)) && facts.some((f) => f.eq && !f.t && f.eq.some((q) => statusOf(q, v)) && f.eq.some((q) => q.k === 'c' && q.v === 500));
// An app's class that is given a caught error's text in a field of its own.
let telling = new Map();
// One whose own toJSON() sends it.
let outspoken = new Set();
// new HTTPException(502, { cause: err }), where the handler sends err.cause.
let caused = false;
const tells = (facts, v) => facts.some((f) => f.inst && f.t && f.inst === v.recv && (telling.get(f.of)?.has(v.name) || caused && v.name === 'cause' && f.of?.name === 'HTTPException'));
// if (e instanceof NotFound || e instanceof Denied)
// if (err instanceof ApiError || err.name === 'ApiError')
keepEither('raised', (f) => (f.inst && f.t || f.is === 'raised' || quoted(f, true) || f.t && f.eq?.some((q) => ['name', 'code', '_tag'].includes(q.name) && q.recv?.err) && f.eq.some(isStr) ? f : null));

const SENT = new Set([...LEAKY, 'details', 'meta', 'params', 'parameters', 'table', 'table_name', 'column', 'column_name', 'constraint', 'constraint_name', 'schema_name', 'internalQuery', 'address', 'syscall', 'path', 'stderr', 'config', 'cmd', 'request', 'response']);
// if (err.message === 'Seat is taken'): then it says that and nothing else.
const isWritten = (facts, v) => v.name === 'message' && facts.some((f) => { const same = (q) => q?.name === 'message' && q.recv === v.recv || q?.k === 'any' && q.alts.some((a) => same(a.v)); if (f.eq) return f.t && f.eq.some(same) && f.eq.some(isStr); const from = f.t && ['has', 'includes'].includes(f.v?.name) && f.v.recv && settled(f.v.recv); const list = from && (from.store ?? from); return !!list && (f.v.args ?? []).some(same) && (list.k === 'arr' ? !list.open && list.items.every(isStr) : list.k === 'map' && !!list.set && !list.open); });
// The caught error an answer's body holds: err.message, err; or null.
// The text only an HTTPException has, where every one of those has been answered.
const cannotBe = (more, held) => { if (!more.length) return false; const not = new Set([...more].filter((f) => f.key && !f.is).map((f) => opposite(f.key))); return [...held].some((f) => not.has(f.key)); };
function leakOf(body, facts) {
  if (inDevelopment(facts)) return null;
  // What was gone through already with nothing more known: once is enough.
  const clean = new Map();
  const walk = (value, held, depth) => {
    if (depth > 12) return null;
    if (!clean.has(held)) clean.set(held, new Set());
    if (clean.get(held).has(value)) return null;
    clean.get(held).add(value);
    for (const { v, facts: more } of alts(settled(value))) {
      const known = more.length ? [...held, ...more] : held;
      if (inDevelopment(known) || cannotBe(more, held)) continue;
      if (v.k === 'obj') { for (const p of [...v.props.values(), ...v.spread]) { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      if (v.k === 'arr') { for (const p of v.items) { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      if (v.k === 'tpl') { for (const p of v.parts) if (typeof p !== 'string') { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      if (v.k !== 'x') continue;
      // const { error } = await supabase.from(...): the database's answer.
      if (v.name === 'error' && !v.call && v.recv?.call && !!dataOp(v.recv)) return 'error';
      if (SENT.has(v.name) && v.recv?.name === 'error' && !v.recv.err && find(v.recv, (w) => !!dataOp(w), () => false)) return `${v.recv.name}.${v.name}`;
      // What @fastify/jwt says is its own fixed text.
      if (v.told || v.recv?.told) continue;
      // err[key], for each of its names.
      if (v.recv?.err && v.name === '[]' && !raised(known, v.recv)) return `${v.recv.name ?? 'err'}[...]`;
      if (v.recv?.err && !v.args) { if (isWritten(known, v)) continue; if (tells(known, v) || SENT.has(v.name) && !raised(known, v.recv)) return `${v.recv.name ?? 'err'}.${v.name}`; continue; }
      if (v.each) { const l = walk(v.each, known, depth + 1); if (l) return l; continue; }
      if (v.err) { if (!raised(known, v) || known.some((f) => f.inst === v && f.t && outspoken.has(f.of))) return v.name && v.name !== 'err' ? v.name : 'the caught error'; continue; }
      if (v.when || YES_NO.has(v.name)) continue;
      if (v.call && !v.pure && /serialize|inspect|stringify|format|toJSON|toString|^encode$/i.test(v.name ?? '')) { const e = (v.args ?? []).find((a) => a.err && !a.recv?.err) ?? (/^(?:encode|format|inspect)$/.test(v.name) ? (v.args ?? []).map((a) => walk(a, known, depth + 1)).find(Boolean) : null); if (typeof e === 'string') return e; if (e && !raised(known, e)) return e.name && e.name !== 'err' ? e.name : 'the caught error'; }
      if (v.tagged || v.jsx) { for (const p of [...v.args ?? [], ...v.deps ?? []]) { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      // [err.name, err.message].join(': '), err.message.split('\n')[0]
      const cut = v.recv?.name === 'split' ? v.recv : v.name === 'split' ? v : null;
      if (cut?.recv) { const l = walk(cut.recv, known, depth + 1); if (l) return l; }
      if (v.conv || v.pure || v.name === 'join') for (const p of [...(v.worked ? v.args : []), ...(v.deps ?? []), ...(v.recv ? [v.recv] : [])]) { const l = walk(p, known, depth + 1); if (l) return l; }
    }
    return null;
  };
  return walk(body, [...facts], 0);
}

// What the followed routes and error handlers send back of an error, and
// the lines they answer at.
function leaksOf(root) {
  const followed = new Map();
  const leaks = new Map();
  const found = apps(root);
  carriers = new Set();
  texts = found.ev ? raisedTexts([...found.ev.files.values()].map((m) => m.program).filter(Boolean)) : [];
  const thrown = found.routes.flatMap((r) => [r.trace, ...(r.also ?? []).map((a) => a.trace)]).flatMap((t) => t.raised ?? []).filter((e) => e.cls && e.message);
  caused = found.routes.flatMap((r) => r.trace.raised ?? []).some((e) => e.v.error === 'HTTPException' && ((c) => !!c && alts(settled(c)).some((a) => !!a.v.err))(e.v.props?.get('cause')));
  telling = new Map();
  outspoken = new Set();
  for (const e of thrown) {
    if (leakOf(e.message, e.facts)) carriers.add(e.cls);
    if (e.said && leakOf(e.said, e.facts)) outspoken.add(e.cls);
    for (const [k, v] of e.held ?? []) if (!['message', 'cause', 'stack', 'name'].includes(k) && leakOf(v, e.facts)) { if (!telling.has(e.cls)) telling.set(e.cls, new Set()); telling.get(e.cls).add(k); }
  }
  for (const t of [...found.routes.flatMap((r) => [r.trace, ...(r.also ?? []).map((a) => a.trace)]), ...found.errors.map((e) => e.trace)]) for (const e of t.events) {
    const body = e.type === 'respond' ? e.v.type === 'redirect' ? e.v.to : e.v.body : e.type === 'throw' && e.v.error === 'HTTPException' ? (settled(e.v.props?.get('res') ?? { k: 'c' }).body ?? e.v.props?.get('message')) : e.type === 'field' && e.key === 'res' && e.v?.k === 'resp' ? e.v.body : e.type === 'header' ? e.v : e.type === 'call' && (e.v.recv?.stream && (/^write/.test(e.v.name ?? '') || e.v.recv.socket && e.v.name === 'send') || e.v.name === 'enqueue' && /^controller$|^ctrl$/i.test(e.v.recv?.name ?? '')) ? e.v.args?.[0]
      // toUIMessageStreamResponse({ onError: (error) => error.message })
      : e.type === 'call' && /^(?:to\w*|pipe\w*|create\w*)Stream(?:Response|ToResponse)?$/.test(e.v.name ?? '') && settled(e.v.args?.[0] ?? { k: 'c' }).props?.has('onError') && e.v.deps?.length ? { k: 'arr', items: e.v.deps.filter((d) => d !== e.v.of) } : null;
    // reply.send(err): what is sent is the error handler's to say.
    if (e.type === 'throw' && !body && !t.spent && t.handled?.size && e.file) { if (!followed.has(e.file)) followed.set(e.file, new Set()); followed.get(e.file).add(e.line); }
    if (e.type !== 'respond' && !body) continue;
    // Sent by the framework itself: said of the route.
    const at = e.file && e.line ? e : t.entry?.r;
    if (!at?.file) continue;
    if (!t.spent && at === e) { if (!followed.has(e.file)) followed.set(e.file, new Set()); followed.get(e.file).add(e.line); }
    const leak = body && leakOf(body, e.facts);
    if (leak && !leaks.has(`${at.file}:${at.line}`)) leaks.set(`${at.file}:${at.line}`, { at, verb: 'sends', leak });
  }
  return { followed, leaks: [...leaks.values()] };
}

function sayLeak(push, at, verb, leak) {
  push('error-detail', at.file, place(at), `${at.file}:${at.line} ${verb} ${leak} to the client. Error text names the query, the table, the file and the framework, and a stack trace maps the server's code: it tells an attacker where to aim. Log the error on the server with a reference id, and answer with a generic message and that id.`,
    "Replace the body with a generic message and a reference: const ref = crypto.randomUUID(); console.error(ref, err); res.status(500).json({ error: 'Something went wrong', ref }). Send details only for errors you raise for the client on purpose (validation), never for caught ones.");
}

function errorNames(tokens) {
  const names = new Set();
  for (let i = 0; i < tokens.length; i++) {
    if (isName(tokens[i], 'catch') && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'name' && isPunct(tokens[i + 3], ')')) names.add(tokens[i + 2].value);
    if (isName(tokens[i], 'catch') && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '(')) {
      const p = isPunct(tokens[i + 2], '(') ? tokens[i + 3] : tokens[i + 2];
      if (p?.type === 'name') names.add(p.value);
    }
    // (err, req, res, next) =>  /  function (err, req, res, next)
    if (isPunct(tokens[i], '(') && [1, 3, 5, 7].every((k) => tokens[i + k]?.type === 'name') && [2, 4, 6].every((k) => isPunct(tokens[i + k], ',')) && isPunct(tokens[i + 8], ')') && /^(?:req|request)$/.test(tokens[i + 3].value)) names.add(tokens[i + 1].value);
  }
  return names;
}

// The caught error tokens args (a response's arguments) carry: a name,
// e.message, (e as Error).stack, String(e); null when none.
function leakIn(args, names, app = false) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.type !== 'name' || !names.has(a.value) || isPunct(args[k - 1], '.') || isPunct(args[k + 1], ':')) continue;
    // err instanceof SeatTaken && err.message. Only in an app that is followed:
    // elsewhere what is said stays as it was.
    if (app && isName(args[k + 1], 'instanceof')) continue;
    // (err as Error).message: past the cast and its parenthesis.
    let n = k + 1;
    if (isName(args[n], 'as')) { while (n < args.length && !isPunct(args[n], ')')) n++; n++; }
    const prop = isPunct(args[n], '.') || isPunct(args[n], '?.') ? args[n + 1]?.value : null;
    if (prop && LEAKY.has(prop)) return `${a.value}.${prop}`;
    if (prop && CLIENT_SAFE.has(prop)) continue;
    if (!prop) return isName(args[k - 2], 'String') ? `String(${a.value})` : a.value;
  }
  return null;
}

// Whether the file holds Next.js server actions: what they return is sent
// to the browser.
const hasActions = (tokens) => tokens.some((t, i) => t.type === 'str' && t.value === 'use server' && (i === 0 || isPunct(tokens[i - 1], '{')));

function errorDetail(file, tokens, push, followed = null, quiet = null, wraps = null) {
  const names = errorNames(tokens);
  if (!names.size) return;
  const found = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const dotted = isPunct(tokens[i - 1], '.');
    const response = (dotted && ['json', 'send', 'end'].includes(t.value) && !isName(tokens[i - 2], 'JSON')) || (isName(t, 'Response') && isName(tokens[i - 1], 'new'));
    // queue.send(), emails.send(): in a file of an app that is followed whole,
    // only what is named as an answer is one.
    if (!response || quiet && dotted && t.value !== 'json' && !isName(tokens[i - 2], ['res', 'reply', 'response', 'resp']) && !isPunct(tokens[i - 2], ')')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = flat(tokens, i + 2, close - 1);
    const leak = leakIn(args, names, !!quiet);
    if (leak) found.push({ t, leak, verb: 'sends', at: args.findLast((a) => a.type === 'name' && a.value === leak.match(/^(?:String\()?([\w$]+)/)[1])?.start });
  }
  // A server action's return value goes back to the browser: a return in
  // a catch block, in a file with actions, is a response.
  if (hasActions(tokens)) {
    for (let i = 0; i < tokens.length; i++) {
      if (!isName(tokens[i], 'catch') || !isPunct(tokens[i + 1], '(')) continue;
      const pe = closing(tokens, i + 1);
      if (pe < 0 || !isPunct(tokens[pe + 1], '{')) continue;
      const be = closing(tokens, pe + 1);
      for (let k = pe + 2; k < be; k++) {
        if (!isName(tokens[k], 'return')) continue;
        let e = k + 1;
        let d = 0;
        for (; e < be; e++) {
          const u = tokens[e];
          if (u.type === 'punct' && ['(', '[', '{'].includes(u.value)) d++;
          else if (u.type === 'punct' && [')', ']', '}'].includes(u.value)) d--;
          else if (d === 0 && isPunct(u, ';')) break;
          if (d === 0 && e > k + 1 && u.line !== tokens[e - 1].line && !isPunct(tokens[e - 1], ',') && !isPunct(u, '.') && !isPunct(u, '?.')) break;
        }
        const leak = leakIn(flat(tokens, k + 1, e - 1), names);
        if (leak && !found.some((f) => f.t.line === tokens[k].line)) found.push({ t: tokens[k], leak, verb: 'returns, from a server action,' });
      }
    }
  }
  for (const { t, leak, verb, at = t.start } of found) {
    // Followed as an answer of a route, which says more than its words do.
    if (followed?.has(t.line) || quiet && ownError(quiet, at, leak.match(/^(?:String\()?([\w$]+)/)[1], wraps(), texts)) continue;
    sayLeak(push, { file, line: t.line, column: t.column }, verb, leak);
  }
}

function secretInLog(file, tokens, push) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !LOG_METHOD.test(t.value) || !isPunct(tokens[i - 1], '.') || !isPunct(tokens[i + 1], '(') || !LOG_OWNER.test(tokens[i - 2]?.value ?? '')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    let what = null;
    for (const [a, b] of parts(tokens, i + 1, close)) {
      const arg = flat(tokens, a, b);
      for (let k = 0; k < arg.length && !what; k++) {
        const x = arg[k];
        if (x.type !== 'name') continue;
        // Inside a masking call, or only tested: skip.
        let masked = false;
        let depth = 0;
        for (let q = k - 1; q >= 0; q--) {
          if (isPunct(arg[q], ')')) depth++;
          else if (isPunct(arg[q], '(')) { if (depth === 0) { if (arg[q - 1]?.type === 'name' && MASK.test(arg[q - 1].value)) masked = true; } else depth--; }
        }
        if (masked) continue;
        let end = k;
        while (isPunct(arg[end + 1], '.') || isPunct(arg[end + 1], '?.') || (isPunct(arg[end + 1], '[') && arg[end + 2]?.type === 'str' && isPunct(arg[end + 3], ']'))) end += isPunct(arg[end + 1], '[') ? 3 : 2;
        if (isPunct(arg[end + 1], '?')) { k = end; continue; }
        const chain = arg.slice(k, end + 1).filter((y) => y.type === 'name' || y.type === 'str').map((y) => y.value);
        if (isPunct(arg[k - 1], '.') || isPunct(arg[k - 1], '?.')) continue;
        const last = chain.at(-1);
        if (/^(?:req|request)$/.test(chain[0]) && chain.length === 2 && ['headers', 'cookies', 'session'].includes(chain[1]) && !isPunct(arg[end + 1], '(')) what = `the request's ${chain[1]}`;
        else if (chain.includes('headers') && /^(?:authorization|cookie|x-api-key|proxy-authorization)$/i.test(last)) what = `the ${last} header`;
        else if (isName(arg[end + 1], 'get') || (isPunct(arg[end + 1], '.') && isName(arg[end + 2], 'get') && arg[end + 4]?.type === 'str' && /^(?:authorization|cookie)$/i.test(arg[end + 4].value))) what = `the ${arg[end + 4].value} header`;
        else if (SECRET_NAME.test(last) && !(chain.length === 1 && isPunct(arg[k + 1], ':'))) what = chain.join('.');
        k = end;
      }
      if (what) break;
    }
    if (!what) continue;
    push('secret-in-log', file, { line: t.line, column: t.column }, `${file}:${t.line} writes ${what} to the log. Logs are kept longer and read by more people and tools than the systems they record; a token, password or session id in them works for whoever reads it. Log that one was present, masked, never its value.`,
      "Log a masked form instead (a helper such as mask = (v) => (v ? '[present]' : '-')), or configure the logger to redact the field (pino: redact: ['req.headers.authorization', 'req.headers.cookie']).");
  }
}

function debugConfig(root, push, gaps) {
  const files = walk(root, (n) => n === 'package.json' || n === 'Procfile' || /^Dockerfile(?:\..+)?$/.test(n) || /^(?:vite|next)\.config\.(?:[cm]?js|ts)$/.test(n)).filter(outside);
  for (const file of files) perFile(gaps, file, () => {
    if (!within(root, join(root, file))) return;
    const text = decode(readFileSync(join(root, file)));
    const lines = text.split('\n');
    const base = posix.basename(file);
    const lineOf = (re) => { const i = lines.findIndex((l) => re.test(l)); return i < 0 ? 1 : i + 1; };
    if (base === 'package.json') {
      const pkg = JSON.parse(text);
      const start = pkg.scripts?.start;
      if (typeof start === 'string' && DEV_START.test(start)) push('debug-mode', file, { line: lineOf(/"start"\s*:/) }, `${file}: the start script runs in development mode (${start.match(DEV_START)[0].trim()}), and start is what hosts run in production. Development mode shows full stack traces and source to the browser and skips production optimisations. Start the production build (NODE_ENV=production, next start, node on the built server).`, 'Set start to the production command (NODE_ENV=production node server.js, next start, vite preview is not a server either) and keep the development one under dev.', 'config');
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if (deps['react-scripts'] && typeof pkg.scripts?.build === 'string' && !/GENERATE_SOURCEMAP=false/.test(pkg.scripts.build)) {
        const dir = posix.dirname(file) === '.' ? '' : `${posix.dirname(file)}/`;
        const envs = walk(root, (n) => /^\.env(?:\.production)?$/.test(n)).filter((f) => f.startsWith(dir) && !f.slice(dir.length).includes('/'));
        const off = envs.some((f) => /^\s*GENERATE_SOURCEMAP\s*=\s*false\b/m.test(decode(readFileSync(join(root, f)))));
        if (!off) push('debug-mode', file, { line: lineOf(/"build"\s*:/) }, `${file}: a Create React App build writes source maps by default, with the original source inside, and serves them with the app. Set GENERATE_SOURCEMAP=false for the build unless the source is public.`, "Prefix the build script with GENERATE_SOURCEMAP=false (or set it in .env.production); upload maps to an error tracker if you need them.", 'config');
      }
      return;
    }
    if (base === 'Procfile') {
      const i = lines.findIndex((l) => /^web\s*:/.test(l) && (DEV_START.test(l.replace(/^web\s*:\s*/, '')) || /\b(?:npm|yarn|pnpm)\s+(?:run\s+)?dev\b/.test(l)));
      if (i >= 0) push('debug-mode', file, { line: i + 1 }, `${file}:${i + 1}: the web process runs the development server. Run the production build.`, 'Point web at the production start command.', 'config');
      return;
    }
    if (base.startsWith('Dockerfile')) {
      const i = lines.findIndex((l) => (/^\s*ENV\s+NODE_ENV[\s=]+(?:development|dev)\b/i.test(l)) || (/^\s*(?:CMD|ENTRYPOINT)\b/i.test(l) && (/\b(?:npm|yarn|pnpm)["',\s]+(?:run["',\s]+)?dev\b/.test(l) || DEV_START.test(l.replace(/["\[\],]/g, ' ')))));
      if (i >= 0) push('debug-mode', file, { line: i + 1 }, `${file}:${i + 1}: the image runs in development mode (${(lines[i].match(/NODE_ENV[\s=]+\w+/i) ?? lines[i].replace(/["\[\],]/g, ' ').match(DEV_START) ?? lines[i].match(/\b(?:npm|yarn|pnpm)\b.*?\bdev\b/) ?? ['a development command'])[0].trim()}). Development mode shows stack traces and source to the browser. Build and start the production server in the image.`, 'Set ENV NODE_ENV=production and CMD the production start command.', 'config');
      return;
    }
    let tokens;
    try { tokens = tokenize(text); } catch { return; }
    for (let i = 0; i + 2 < tokens.length; i++) {
      const vite = base.startsWith('vite') && isName(tokens[i], 'sourcemap') && isPunct(tokens[i + 1], ':') && (isName(tokens[i + 2], 'true') || (tokens[i + 2].type === 'str' && tokens[i + 2].value === 'inline'));
      const next = base.startsWith('next') && isName(tokens[i], 'productionBrowserSourceMaps') && isPunct(tokens[i + 1], ':') && isName(tokens[i + 2], 'true');
      if (!vite && !next) continue;
      push('debug-mode', file, { line: tokens[i].line, column: tokens[i].column }, `${file}:${tokens[i].line} turns on source maps for the production build${vite ? ' (build.sourcemap)' : ' (productionBrowserSourceMaps)'}: the maps are served with the app, and their sourcesContent is the original source, comments included. Turn them off unless the source is public; upload them to an error tracker instead.`, `Set ${vite ? "sourcemap to false (or 'hidden', and keep the .map files off the server)" : 'productionBrowserSourceMaps to false'}.`, 'config');
    }
  });
}
