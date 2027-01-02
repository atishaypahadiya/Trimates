// Errors and logs (ERR-01 to ERR-03). Three checks, all warnings (SHOULD):
//   error-detail   ERR-01  a response (json, send, end, Response.json,
//                          NextResponse.json, new Response) that carries a
//                          caught error: its stack, message, or a driver's
//                          detail, sql, query, hint or where, the error
//                          itself, or it turned into text. Caught errors
//                          are the names of catch (e), .catch((e) => ...),
//                          and the first parameter of four-parameter error
//                          middleware; elsewhere than in a Hono or Fastify
//                          app also a name its text was put in, the error a
//                          callback or a database client gives, and what a
//                          function is handed by a catch block (lib/
//                          error-text.js). Validation details (issues,
//                          flatten(), format()) are for the client and are
//                          not judged; a return in a catch block of
//                          a Next.js server action (its value goes to the
//                          browser) counts as a response, and a TypeScript
//                          cast ((e as Error).message) is read through.
//                          What is run once an answer is sent is no part of it.
//                          To be checked by hand: what a React component gives
//                          to something of its own.
//   debug-mode     ERR-02  configuration that runs development mode or
//                          ships source maps: a start script (package.json
//                          scripts.start, a Procfile web line, a Dockerfile
//                          CMD or ENV) with NODE_ENV=development, next dev,
//                          vite (the dev server), nodemon or --inspect; a
//                          Vite build.sourcemap true, Next.js
//                          productionBrowserSourceMaps true, or a Create
//                          React App build with GENERATE_SOURCEMAP not set
//                          to false; errorhandler() mounted unconditionally.
//                          Of a Dockerfile, what its last stage ends up with.
//                          To be checked by hand: an image or a start script
//                          that development alone may use, a watcher that
//                          turns no development mode on, and the maps of a
//                          library or of a project with an open licence.
//   secret-in-log  ERR-03  a log call (console.*, logger.*, log.*) given
//                          the request's headers whole, its Authorization or
//                          Cookie header, its cookies, its session, or a
//                          value named for a password, token, secret, key
//                          or session id (resetToken, STRIPE_SECRET_KEY,
//                          DATABASE_URL), an address or object that carries
//                          one, the whole environment, or a request's body
//                          with a password in it, and not only tested
//                          (x ? ... : ...). Not one that runs only in
//                          development. Left to a person: one passed through a
//                          function named for masking (mask, redact, hash,
//                          scrub, truncate), the id of a session the file does not take
//                          from a sign-in, a script run by hand, the browser's
//                          console, a value the line above it refused, and one
//                          handed to a function whose result is logged.
// Live mode (--live) shows what a running server actually returns.
// Messages name the token that matched (NODE_ENV=development, next dev),
// never the whole script or line: other inline assignments may be secrets.

import { add, alsoMeans, because, meaning, means } from '../lib/said.js';
import { notReadFindings } from '../lib/route-frameworks.js';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from '../lib/env.js';
import { OUTPUT_DIRS, projectOf } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing, parts, flat } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { bodyOfSignIn, carryNames, databaseIsAFile, heldAt, inHook, isCredential, linkHanded, saysCredential, takenOut, takesPassword } from '../lib/logged.js';
import { keepReason } from '../lib/reasons.js';
import { byHand } from '../lib/by-hand.js';
import { nothingToDo, turnedBack } from '../lib/settled.js';
import { aside, proved } from '../lib/quiet.js';
import { SESSION, fromSignIn, MAY_BE_A_RECORD } from '../lib/session-id.js';
import { around, IN_DEVELOPMENT, onlyInDevelopment } from '../lib/runs-when.js';
import { finding, fingerprint } from '../core/finding.js';
import { dataOp, hasInput, judgeApps, opens, opposite, place, find } from '../lib/app/judge.js';
import { alts, settled, isStr, keepEither, once, reaches } from '../lib/app/values.js';
import { apps } from '../lib/app/index.js';
import { HARMLESS, specOf } from '../lib/app/known.js';
import { aliasesIn, alone, askedOf, caughtNames, failing, isListed, FOR_ALL, given, homeOf, itsOwn, keptAt, LIBRARY, namedIn, ofPackage, ofSchema, ownError, raisedTexts, safe, SAME, SCHEMAS, stranger, throwsOf, toldTo, tryAround, tryAt, UNSET, wordsIn, wordsOf, worst, wrappers, KEPT, repeatsOne } from '../lib/app/caught.js';
import { parseText } from '../lib/parse.js';
import { originalPosition, parse } from '../lib/sourcemap.js';
import { checked } from '../lib/extension.js';
import { byDefault } from '../lib/app/notes.js';
import { frameworkAt, NAMES, weigh } from '../lib/app/weigh.js';
import { isAside, isMinified as isPacked, isTool, outsideRoutes } from '../lib/aside.js';
import { ErrorText } from '../lib/error-text.js';
import { errorFrom, errorTaken } from '../lib/error-from.js';
import { onlyHere } from '../lib/headers.js';
import { COMPOSE } from '../lib/compose.js';
import { get, parse as parseYaml } from '../lib/yaml.js';
import { kept, quiet, restsOn } from '../lib/app/quiet.js';
import { failsWith, servedBy } from '../lib/served.js';

export const CHECKS = ['error-detail', 'debug-mode', 'secret-in-log'];
export const META = {
  'error-detail': { rule: 'ERR-01', cwe: ['CWE-209'], asvs: ['v5.0.0-16.5.1'], top10: ['A10:2025'] },
  'debug-mode': { rule: 'ERR-02', cwe: ['CWE-489'], asvs: ['v5.0.0-13.4.2'], top10: ['A02:2025'] },
  'secret-in-log': { rule: 'ERR-03', cwe: ['CWE-532'], asvs: ['v5.0.0-16.2.5'], top10: ['A09:2025'] },
};
export const REASONS = quiet('error-detail', {
  'sends-no-error': { says: 'every answer of it was read, and none holds a caught error', breaks: ['caught', 'lost'] },
  'no-part-of-it': { says: 'the answer where something fails holds nothing of the error, or only what the project wrote in it', breaks: ['stack', 'lost'] },
  'own-words': { says: 'every error that can come there is written by the project, of its own text or of what the caller sent', breaks: ['any-error', 'stack', 'passes'] },
  'empty-as-json': { says: 'the error is sent as JSON, which has nothing of its message, and nothing here puts more in it', breaks: ['stack'] },
  'schema-of-the-callers-input': { says: 'a schema says what is wrong with what the caller sent', breaks: ['any-error', 'stack', 'passes'] },
  'class-of-its-own': { says: 'only errors of a class of the project come there, and none of that class repeats a library', breaks: ['any-error', 'stack', 'passes'] },
  'class-of-the-framework': { says: 'only errors the framework raises for the caller come there', breaks: ['any-error', 'stack', 'passes'] },
  'code-of-its-own': { says: 'only errors with a code or a name the project gives come there', breaks: ['any-error', 'stack', 'passes', 'stranger'] },
  'fixed-text-of-the-platform': { says: 'only errors the platform or the framework words the same each time come there', breaks: ['any-error', 'stack', 'passes', 'stranger'] },
  'status-of-its-own': { says: 'only errors with a status below 500 come there, and nothing else that is asked gives one', breaks: ['any-error', 'stack', 'passes', 'stranger'] },
  'field-of-its-own': { says: 'only errors with a field the project or the framework sets come there', breaks: ['any-error', 'stack', 'passes'] },
  'text-of-its-own': { says: 'only errors with a text the project raises come there', breaks: ['any-error', 'stack', 'passes', 'stranger'] },
  'compared-with-its-text': { says: 'the message is one of the texts written there', breaks: ['any-error', 'stack', 'passes'] },
  'validation-of-the-framework': { says: 'the framework says which field of the request is wrong', breaks: ['stack'] },
  'only-in-development': { says: 'it is sent only where the app runs in development', breaks: ['any-error', 'passes'] },
  'fixed-text-of-the-plugin': { says: 'the plugin that refuses a token words it the same each time', breaks: ['stack'] },
});
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i);
const outside = (f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p));
const LEAKY = new Set(['stack', 'message', 'detail', 'sql', 'query', 'hint', 'where', 'sqlMessage', 'cause']);
const YES_NO = new Set(['some', 'every', 'includes', 'startsWith', 'endsWith', 'test', 'has', '!']);
const CLIENT_SAFE = new Set(['issues', 'flatten', 'format', 'errors', 'status', 'statusCode', 'code', 'name', 'expose']);
const SECRET_NAME = /^(?:password|passwd|pwd|pass|token|accessToken|access_token|refreshToken|refresh_token|idToken|secret|clientSecret|apiKey|api_key|apikey|authorization|cookie|cookies|session|sessionId|session_id|sid|jwt|otp|privateKey|private_key)$/i;
const MASK = /mask|redact|hash|scrub|truncate|censor|obfuscate|present/i;
const LOG_OWNER = /^(?:console|logger|log|winston|pino)$/;
const COMMAND = /(?:^|\/)(?:scripts?|cli|commands|seeds?|seeders?)\/|(?:^|[/.-])(?:cli|seeds?|seeder)\.[cm]?[jt]s$|(?:^|\/)better-auth\.config\.[cm]?[jt]s$/;
const IN_BROWSER = /^\s*['"]use client['"]|\buse(?:State|Effect|Ref|Callback|Memo|Reducer)\s*[<(]|\bwindow\.|\bdocument\.|from\s*['"](?:vue|@vue\/[\w-]+|element-plus)['"]/m;
// Calls that give back what they are given, in another form.
const REWRITES = /^(?:string|stringify|inspect|format|concat|join|push|trim|toString|dump|serialize|encode\w*|decode\w*|pad(?:Start|End)|json|red|green|yellow|blue|cyan|magenta|gray|grey|white|bold|dim|underline|bg\w+)$/i;
const TESTED = /^(?:[!=]==?|&&|[<>]=?|instanceof|in)$/;
const LOG_METHOD = /^(?:log|info|warn|error|debug|trace|fatal|verbose|silly)$/;
const DEV_START = /\bNODE_ENV=(?:development|dev)\b|\bnext\s+dev\b|^vite(?!\s+(?:preview|build|optimize)\b)(?:\s|$)|\bvite\s+(?:dev|serve)\b|\bnodemon\b|--inspect\b|\bnuxt\s+dev\b|\bastro\s+dev\b/;

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const counts = {};
  const small = [];
  const memo = {};
  const { followed, leaks, answered } = leaksOf(root);
  const found = apps(root);
  const read = found.ev?.files;
  const push = (check, file, loc, message, note, detection = 'static', doubt = null, person = null, sign = null) => {
    const m = META[check];
    if (typeof note === 'function') note = note(servedBy(root, file));
    const key = `${check}|${file}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const locations = [{ file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    const framework = check === 'error-detail' ? frameworkAt(root, file) ?? (doubt && NAMES[found.used[0]]) : null;
    const { seen = message, fault = message, open = null, harm = null } = message;
    if (framework) doubt ??= open;
    const f = weigh(framework, finding({
      specialist: 'kerckhoffs', check, severity: 'warning',
      fingerprint: fingerprint(check, file, String(counts[key])),
      message: doubt || person || sign ? seen : fault, floor: 'security', detection: [detection], rules: [m.rule], where: { locations },
      extension: checked({ strength: 'SHOULD', cwe: m.cwe, asvs: m.asvs, top10: m.top10, fix: { kind: 'guided', locations, note } }, file),
    }), doubt);
    const why = doubt || person;
    findings.push(sign ? aside(f, sign) : why ? byHand(f, why) : framework ? f : keepReason(f, open));
    if (harm && f.kerckhoffs.byHand) add(f, ` ${harm}`, 'harm');
  };
  const codeFiles = walk(root, (n) => CODE.test(n)).filter((f) => outside(f) && !TESTY.test(f));
  const texts = new ErrorText(root, codeFiles);
  for (const file of codeFiles) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (!/catch|err|console|log|errorhandler/.test(text)) return;
    let tokens;
    try { tokens = tokenize(text, { jsx: /x$/.test(file) }); } catch (e) {
      try { tokens = tokenize(text, { jsx: true }); } catch { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    }
    const apart = /['"](?:express|koa|next|restify|polka)[/'"]/.test(text);
    const loaded = read?.get(file)?.program;
    const these = !loaded && /catch/.test(text) && ofThese(root, found, file);
    let program = apart ? null : loaded;
    if (these && !apart) try { program = parseText(file, text); } catch { program = null; }
    const packed = these && isMinified(file, text) ? packedIn(text) : null;
    const bundled = !program && isPacked(file, text);
    if (bundled) small.push(file);
    const beside = isTool(file) ? 'it is in the folder of a tool that the repository carries, and whether the app runs it was not seen' : bundled ? 'the file is packed, so it is the build of something, and what its short names stand for was not followed' : null;
    const say = beside ? (check, at, loc, message, note, detection, doubt) => push(check, at, loc, message, note, detection, doubt, null, beside) : push;
    const left = errorDetail(file, tokens, say, followed.get(file), program, these && !apart, packed, texts);
    if (left) {
      small.push(file);
      if (canServe(file, text)) push('error-detail', file, { line: left.line, column: left.column }, `${file} is minified, and what it answers with where something fails was not judged: ${file}:${left.line} may send a caught error to the client. Look at the source it was made from.`, 'Send a generic message and a reference id instead of the caught error, in the source this file was made from.', 'static', 'a place in minified code does not say what is sent, or to whom');
    }
    secretInLog(file, tokens, push, text, root, memo);
    for (let i = 0; i < tokens.length; i++) {
      if (isName(tokens[i], 'errorhandler') && isPunct(tokens[i + 1], '(') && isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], 'use')) {
        const before = text.slice(Math.max(0, tokens[i].start - 200), tokens[i].start);
        const dev = onlyInDevelopment(tokens, i - 2);
        if (dev?.proof && proved({ check: 'debug-mode', file, line: tokens[i].line }, IN_DEVELOPMENT, { file, line: dev.line })) continue;
        const named = dev || /NODE_ENV|development|isDev|dev\b/.test(before.split('\n').slice(-2).join('\n')) ? 'the words around it speak of development, and that it is left out in production was not followed' : null;
        push('debug-mode', file, { line: tokens[i].line, column: tokens[i].column }, `${file}:${tokens[i].line} mounts errorhandler() with no check of the environment: it is a development tool that sends every error's stack trace, and the source around it, to the browser. Mount it only when NODE_ENV is development.`, "Wrap it: if (process.env.NODE_ENV === 'development') app.use(errorhandler()); and keep a generic error handler for production.", 'static', null, null, named);
      }
    }
  });
  debugConfig(root, push, gaps);
  for (const l of leaks) {
    const had = findings.length;
    sayLeak(push, l.at, l.verb, l.leak, l.doubt, l.said, l.from);
    const f = findings.length > had ? findings.at(-1) : null;
    const why = f?.kerckhoffs.byHand && !l.met.includes('') && turnedBack(root, codeFiles, l.at, l.met.map((m) => { const [, file, line] = /^(.*):(\d+)$/.exec(m); return { file, line: Number(line) }; }));
    if (why) nothingToDo(f, why);
  }
  // An app kept both as source and as what it compiles to: a line is said once.
  const twice = copied(root, found, findings.filter((f) => f.check === 'error-detail'));
  if (twice.size) findings.splice(0, findings.length, ...findings.filter((f) => !twice.has(f)));
  if (small.length) notes.push(`minified, so what they may send of an error was not judged: ${small.join(', ')}`);
  const meta = { ...META['error-detail'], strength: 'SHOULD' };
  findings.push(...judgeApps(root, 'error-detail', meta, 'whether they send a caught error back', (r, unknown, on) => judge(r, on, answered), null, REASONS));
  findings.push(...notReadFindings(root, 'error-detail', meta, 'errors its routes send back other than through json(), send(), end() or new Response()'));
  return { findings, run: { notes, quiet: kept(found, 'error-detail') }, incomplete: gaps };
}

const ANSWERED_ON = new Set(['ctx', 'hreq', 'freq', 'freply']);
// Middleware of a framework is given the reply as a matter of course.
const LOGS_ONLY = /^(?:pino|winston|@sentry\/|@opentelemetry\/|hono(?:\/|$)|@hono\/|fastify|@fastify\/)/;
// import mail from './mail.html': no code of any kind.
const TEXTS = /\.(?:html?|css|svg|txt|md|sql|xml|csv|graphql|gql|png|jpe?g|webp|ico|woff2?|wasm)(?:\?\w+)?, imported by /;
// Prisma writes its client where the project tells it to, and nobody commits it.
const rows = (q) => { if (q.k !== 'x') return false; if (dataOp(q)) return true; let of = q; while (of.recv) of = settled(of.recv); return of !== q && of.missing && of.name === 'PrismaClient'; };
// What an answer is made of that was not read: it may be anything, an error's
// text as well. What a query finds is rows, though its client be generated and
// not here. A package may put the error it is given in what it makes.
function lostIn(body, e) {
  if (!body) return null;
  const w = find(body, (q) => q.k === 'x' && !q.err && (q.missing || q.unset || !!q.why) && !TEXTS.test(q.why ?? '') && !rows(q), rows);
  if (w) return `what it answers with at ${e.file}:${e.line} is made by something that was not read (${w.why ?? w.name})`;
  const made = find(body, (q) => q.k === 'x' && q.call && !q.pure && !q.conv && !!specOf(q) && !LOGS_ONLY.test(specOf(q)) && (q.args ?? []).some((a) => !!find(a, (g) => !!g.err)));
  return made ? `what ${made.name ?? 'a function'}() of ${specOf(made)} makes of the error it is given (${e.file}:${e.line}) is not known here` : null;
}
// What of a route was not read to its end, and may answer as well.
function unseen(trace) {
  const gone = trace.lost.find((l) => l.handler === false && !l.spec);
  return gone ? `what runs before it at ${gone.file}:${gone.line} may answer, and was not read (${gone.why})` : trace.cut ?? null;
}

const isSet = (f) => !!f && settled(f).k !== 'c';
// What a route sends of an error is said of the line that sends it. Here each
// answer of the route, and of the error handler it ends in, gives why not.
// Those that were seen to be thrown to; or all it could end in, where a library
// is asked and nothing says that it fails.
// A handler that two apps share was followed for the first of them alone.
const handlersOf = (r) => (r.trace.handled?.size ? [...r.trace.handled].map((f) => f.node) : r.trace.events.some((e) => e.type === 'call' && !!specOf(e.v) && !!stranger([specOf(e.v)], true) && getsOut(e)) ? [...new Set([...reading.errors.filter((e) => e.core === r.core).map((e) => e.node), ...(isSet(r.entry.errors) ? [settled(r.entry.errors).node] : [])])] : []);
function judge(r, on, answered) {
  if (r.trace.opaque) { on.unsure(r.trace.opaque); return null; }
  // refuse(reply, err), of code that is not here, may answer with it.
  const handed = r.trace.events.find((e) => e.type === 'call' && (e.v.missing || !!specOf(e.v)) && !LOGS_ONLY.test(specOf(e.v) ?? '') && (e.v.args ?? []).some((a) => ANSWERED_ON.has(settled(a).k)) && (e.v.args ?? []).some((a) => !!find(a, (w) => !!w.err)));
  if (handed) on.unsure(`what ${handed.v.name ?? 'a function'}() answers with (${handed.file}:${handed.line}) was not read, and it is given the error`);
  const more = unseen(r.trace);
  if (more) on.unsure(more);
  const all = [...answered.get(r.trace) ?? [], ...handlersOf(r).flatMap((node) => answered.get(node) ?? [])];
  let leaks = null;
  for (const a of on.each(all)) {
    if (a.leak) leaks = on.hit(a);
    else if (a.lost) on.unsure(a.lost);
    else if (!a.quiet.length) { if (a.failed) on.safe('no-part-of-it', a.e); else on.safe('sends-no-error', a.e); }
    // What is known of an error, or a part of one, has no place but its catch clause: the answer stands below the test.
    else for (const { reason, evidence } of a.quiet) on.safe(reason, (evidence?.loc || evidence?.k === 'obj') && restsOn(evidence) ? evidence : a.e);
  }
  // With no error handler, Fastify answers with error.message, at 500 too.
  const asked = r.framework === 'Fastify' && !r.trace.handled?.size && !isSet(r.entry.errors) && r.trace.events.find((e) => e.type === 'call' && specOf(e.v) && getsOut(e) && !HARMLESS.test(specOf(e.v)) && !SCHEMAS.test(specOf(e.v)) && !FOR_ALL.test(specOf(e.v)));
  if (asked) on.unsure(byDefault(r.core));
  if (!all.length) on.safe('sends-no-error', r);
  return leaks;
}

// Whether a file is in a project of Hono or Fastify and of no other framework,
// whose files are read as they always were.
const ELSE = ['express', 'koa', 'next', 'restify', 'polka'];
function ofThese(root, found, file) {
  if (!found.ev) return false;
  for (let dir = projectOf(root, file); dir; dir = dir === '.' ? null : posix.dirname(dir)) {
    const pkg = found.modules.read(dir === '.' ? 'package.json' : `${dir}/package.json`, JSON.parse);
    if (pkg && ELSE.some((n) => pkg.dependencies?.[n] || pkg.devDependencies?.[n] || pkg.peerDependencies?.[n])) return false;
  }
  return true;
}
// What a minifier leaves has next to no lines, and a place in it says nothing.
const isMinified = (file, text) => /\.[cm]?js$/.test(file) && text.length > 2000 && text.length / text.split('\n').length > 400;
// Whether a token stands on one of its packed lines: a file written by hand may
// hold one long line, and is read everywhere else.
const packedIn = (text) => { const lines = text.split('\n'); return (t) => (lines[t.line - 1]?.length ?? 0) > 400; };
// A browser loads no package by its bare name, and serves nobody.
const canServe = (file, text) => file.endsWith('.cjs') || /(?:\bfrom\s*|\bimport\s*|\brequire\()["'](?:node:)?(?:https?|http2|net|tls)["']|\b(?:Bun|Deno)\.serve\b/.test(text)
  || !/\bdefine\.amd\b/.test(text) && (/(?:\bfrom\s*|\bimport\s*|\brequire\()["'](?!https?:)[\w@]/.test(text) || /\bexport\s*default\b|\bas default\b/.test(text) && /\bnew Response\(/.test(text));
// The findings in compiled files that were made of the same line of their
// source too. A map is the scanned project's own word: it counts only where the
// file names it, it leads to a source that was read, and the same is said there,
// and each finding there stands for one in a compiled file.
function copied(root, found, findings) {
  const out = new Set();
  const place = (f) => f.where.locations[0];
  const said = (f) => f.message.replace(`${place(f).file}:${place(f).line} `, '');
  for (const file of new Set(findings.map((f) => place(f).file))) {
    if (!/\.[cm]?js$/.test(file)) continue;
    let map = null;
    let to = null;
    try {
      const named = decode(readFileSync(join(root, file))).match(/^\/\/[#@] sourceMappingURL=(\S+)\s*$/m)?.[1];
      to = named && !/^[a-z]+:/i.test(named) ? posix.join(posix.dirname(file), named) : null;
      if (!to || !within(root, join(root, to)) || !ofThese(root, found, file)) continue;
      map = parse(decode(readFileSync(join(root, to))));
    } catch { continue; }
    const used = new Set();
    for (const f of findings) {
      if (place(f).file !== file) continue;
      const at = originalPosition(map, place(f).line - 1, (place(f).column ?? 1) - 1);
      const source = at && posix.join(posix.dirname(to), at.source);
      const same = source && source !== file && findings.find((q) => !used.has(q) && !out.has(q) && place(q).file === source && place(q).line === at.line + 1 && said(q) === said(f) && q.severity === f.severity);
      if (same) { used.add(same); out.add(f); }
    }
  }
  return out;
}

const DEV = /^(?:dev|development|test|local|debug|staging|preview)$/i;
// import.meta.env.DEV is Vite's own, and false in what it builds.
const MODE = /^(?:\w+_)?(?:ENV|ENVIRONMENT|STAGE)$|^(?:(?:NODE|APP|VITE|RUN|BUILD)_)?MODE$|^(?:node|app)(?:Env|Environment|Stage|Mode)$/i;
const ofSettings = reaches((w) => !!w.env, opens);
const namesMode = reaches((w) => MODE.test(w.name ?? ''), opens);
const asksMode = once((f) => f.eq.some((v) => ofSettings(v) && namesMode(v)));
const inDevelopment = (facts) => facts.some((f) => f.is === 'development' || f.v && f.t && f.v.name === 'DEV' && f.v.recv?.name === 'env' && f.v.recv.recv?.name === 'import.meta' || f.eq && f.eq.some((v) => isStr(v) && (f.t ? DEV.test(v.v) : /^prod/i.test(v.v))) && asksMode(f));
// if (env.DEBUG), options.exposeErrors: whoever runs the app may have asked for it.
const switched = (facts) => facts.some((f) => f.eq && f.t && f.eq.some((v) => isStr(v) && DEV.test(v.v)) && f.eq.some(ofSettings) && !asksMode(f) || f.v && f.t && f.v.k === 'x' && ((f.v.recv?.env || f.v.recv?.name === 'env' && f.v.recv.recv?.name === 'import.meta') && /debug|dev/i.test(f.v.name ?? '') || !f.v.call && SHOWS.test(f.v.name ?? '') && !hasInput(f.v)));
const SWITCHED = 'it is sent only where a setting asks for it, and what that is where this runs was not seen';
const SHOWS = /^(?:expose|show|include|with|return|send)_?(?:internal_?)?(?:errors?|stack(?:_?trace)?s?|error_?(?:details?|messages?|stack))$/i;
// !(env !== 'development' && env !== 'local'): one or the other.
keepEither('development', (f) => (inDevelopment([f]) ? { key: f.key, fact: f } : null));
// Sent unless NODE_ENV is 'production', and what sets it was not seen; or it is
// NODE_ENV || 'development'.
const unset = (f) => f.is === 'unset' || f.is === 'maybe' && /^mode:/.test(f.how) || f.v && !f.t && !!f.v.recv?.env && /^(?:NODE|APP)_ENV$/.test(f.v.name ?? '');
keepEither('unset', (f) => (unset(f) || inDevelopment([f]) ? { key: f.key, fact: f, empty: !unset(f) } : null));
// An error of the database's own, whatever class or code it is told by.
const DATABASE = /prisma|drizzle|database|postgres|sql|mongo|query|typeorm|sequelize|knex|kysely/i;
const DB_CODE = /^(?:\d{5}|\d{2}[0-9A-Z]{3}|P\d{4}|ER_\w+|SQLITE_\w+|\d{4,5})$/;
// What the platform and a cloud's own client raise is not the app's either.
const SYSTEM = /^E[A-Z]{3,}$|^UND_ERR/;
// Mongoose names the type or the rule that failed in an error's kind.
const OF_LIBRARY = /^(?:ObjectI[dD]|Number|Date|Boolean|String|Buffer|Decimal128|Map|Embedded|\[?\w+\]|required|unique|min|max|minlength|maxlength|enum|regexp|user defined|CastError|StrictModeError|VersionError|AxiosError|FetchError|ResponseError)$/;
const BUILT_IN = /^(?:Object|Function|Error|TypeError|SyntaxError|ReferenceError|EvalError|AggregateError|DOMException)$/;
// Fastify's error.validation: the message says which field of the request is wrong.
const FOR_CALLER = /^(?:expose|validation|validationContext|isOperational|isPublic|public|userFacing|is(?:App|Api|Http|Domain|Business|Custom|Public)Error)$/;
const TOLD = /^(?:is(?:App|Api|Http|Domain|Business|Custom|Public)\w*(?:Error|Exception)|isOperational\w*|isZodError|isValiError|isJoi)$/;
// An error the project raises for the caller to read.
// The project's own error classes that are given a caught error's text.
let carriers = new Set();
let framed = false;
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
const keysOf = (l) => (l.set ? [...l.map.values()] : [...l.map.keys()].map((v) => ({ k: 'c', v })));
// The messages a fact says to hold such a text, or null.
function quoted(f, any = false) {
  if (!f.t || !f.v) return null;
  const ways = alts(f.v).map((a) => a.v).filter((w) => w.k !== 'c');
  if (!ways.length || !ways.every((w) => w.k === 'x' && ['includes', 'startsWith'].includes(w.name) && isStr(w.args?.[0]) && (any || itsOwn(w.args[0].v, texts)))) return null;
  const from = ways.flatMap((w) => alts(w.recv).map((a) => a.v).filter((m) => m.k === 'x' && m.name === 'message'));
  return from.length ? from.map((m) => m.recv) : null;
}
// Whether a fact says that the project raised an error, or that it is one for
// the caller to read: false, why it is safe where the code shows it, or what was only taken
// from a name.
const NOBODY = 'the project gives that code or name to no error of its own, and what an error that has it says was not seen';
// The platform's own, with one text each.
const FIXED = /^(?:AbortError|TimeoutError)$/;
// Object.assign(new Error(err.message), { expose: true }): what is tested is the
// project's, and the text is a library's.
const mixed = (v) => {
  const thrown = thrownIn(v) ?? readBefore();
  return thrown.lost.has('another text') || thrown.made?.size ? because('another', 'an error of the project is given the text of another, and whether that one gets here was not seen') : null;
};
const ownBy = (v, reason, f) => mixed(v) ?? safe(reason, f);
function byName(names, v, f) {
  if (!names.length || names.some((q) => !isStr(q) || OF_LIBRARY.test(q.v) || DB_CODE.test(q.v) || SYSTEM.test(q.v) || DATABASE.test(q.v) && !words().given.has(q.v))) return false;
  const asked = new Set(thrownIn(v)?.outside.keys() ?? clients);
  const thrown = thrownIn(v);
  const doubts = names.filter((q) => !FIXED.test(q.v) && !/^FST_/.test(q.v)).map((q) => {
    if (/^(?:Zod|Vali|Validation|Yup|Joi)\w*Error$/.test(q.v)) return ofSchema(thrown ?? readBefore());
    const shared = stranger(asked);
    if (words().given.has(q.v)) return shared ? SAME(shared, 'name or code') : ownBy(v, 'code-of-its-own', f);
    return thrown && [...thrown.outside.keys()].some(LIBRARY) ? null : NOBODY;
  });
  const other = names.some((q) => FIXED.test(q.v)) && stranger(asked, true);
  if (other) doubts.push(SAME(other, 'name'));
  return doubts.length ? worst(doubts) ?? false : safe('fixed-text-of-the-platform', f);
}
// createError(422, err.message): the framework's class, and a library's text.
const ofFramework = (v, f) => (thrownIn(v) ? thrownIn(v).lost.has('another text') : framed) ? false : ownBy(v, 'class-of-the-framework', f);
function byClass(of, v, f) {
  if (carriers.has(of) || of.k !== 'cls' && BUILT_IN.test(of.name ?? '')) return false;
  if (of.k !== 'x') return safe('class-of-its-own', f);
  const spec = specOf(of);
  if (!spec) return DATABASE.test(of.name ?? '') ? false : `where ${of.name ?? 'its class'} comes from was not read`;
  if (FOR_ALL.test(spec)) return ofFramework(v, f);
  if (SCHEMAS.test(spec)) return ofSchema(thrownIn(v) ?? readBefore());
  const thrown = thrownIn(v);
  if (LIBRARY(spec) || DATABASE.test(spec) || DATABASE.test(of.name ?? '') || askedOf(thrown, spec)) return false;
  const made = `${homeOf(spec)} ${of.name}`;
  return thrown && !thrown.lost.size && thrown.news.some((n) => n.of === made) ? wordsOf(thrown, made, 'message') ?? false : ofPackage(of.name ?? 'its class', spec);
}
// error.statusCode < 500: whoever threw it gave it one, and so does a client
// whose own request was refused.
function byStatus(v, f) {
  const thrown = thrownIn(v);
  if (!thrown) { const by = stranger(clients); return by ? means('which-status', `${by} is used on these routes, and whether an error of it that has a status can get here was not followed`, { by }) : ownBy(v, 'status-of-its-own', f); }
  const others = [...thrown.outside.keys()].filter((s) => !/^(?:fetch|a binding)$/.test(s) && !FOR_ALL.test(s));
  if (others.some(LIBRARY)) return false;
  return others.length || thrown.lost.size ? 'an error with a status may be of something else that is asked there' : safe('status-of-its-own', f);
}
const NAMED = /^(?:show\w*|expose\w*|(?:is_?)?(?:public|operational|safe|user_?facing)|(?:user|public|safe|client|friendly)_?(?:message|error|facing|visible))$/i;
// showToUser, isOperational: of the project's own where it sets that itself.
const byField = (name, v, f) => (/^(?:validation|validationContext|expose)$/.test(name) || words().fields.has(name) ? ownBy(v, 'field-of-its-own', f) : `${name} is set by nothing in this project that was read`);
function raisedBy(f, v) {
  if (quoted(f)) { if (!quoted(f).includes(v)) return false; const by = stranger(thrownIn(v)?.outside.keys() ?? clients); return by ? SAME(by, 'words') : safe('text-of-its-own', f); }
  if (f.inst) return f.t && (f.inst === v || f.inst.k === 'any' && f.inst.alts.some((a) => a.v === v)) ? byClass(f.of, v, f) : false;
  if (f.is === 'raised') { const ways = f.ways.map((w) => raisedBy(w, v)); return ways.includes(false) ? false : worst(ways); }
  // if ('showToUser' in err)
  if (f.v?.op === 'in') return f.t && f.v.deps[1] === v && isStr(f.v.deps[0]) && NAMED.test(f.v.deps[0].v) ? byField(f.v.deps[0].v, v, f) : false;
  if (ofStatus(f, v)) return byStatus(v, f);
  // switch (err.constructor) { case NotFound:
  if (f.eq?.some((q) => q.k === 'cls')) return f.t && f.eq.some((q) => q.name === 'constructor' && q.recv === v) && !f.eq.some((q) => carriers.has(q)) ? safe('class-of-its-own', f) : false;
  if (f.eq) return f.t && f.eq.some((q) => alts(q).some(({ v: w }) => w.recv === v && ['name', 'code', '_tag', 'type', 'kind'].includes(w.name))) ? byName(f.eq.filter(isStr), v, f) : false;
  if (!f.t || f.v?.k !== 'x') return false;
  const { name, args = [] } = f.v;
  if (FOR_CALLER.test(name ?? '') && f.v.recv === v) return byField(name, v, f);
  if (TOLD.test(name ?? '') && args.includes(v)) return /^is(?:Zod|Vali|Joi)/.test(name) ? ofSchema(thrownIn(v) ?? readBefore()) ?? false : FOR_ALL.test(specOf(f.v) ?? '') ? ofFramework(v, f) : `what ${name}() looks at was not read`;
  const list = f.v.recv && settled(settled(f.v.recv).store ?? f.v.recv);
  // KNOWN.has(err.code), a list written there of codes with fixed texts.
  if (name === 'has' && args.some((a) => a.name === 'code' && a.recv === v)) return byName(list?.open ? [] : list?.k === 'arr' ? list.items : list?.k === 'map' ? keysOf(list) : [], v, f);
  // STATUS.get(err.constructor): one of the classes in a list.
  if (['get', 'has', 'includes'].includes(name) && args.some((a) => a.name === 'constructor' && a.recv === v)) { const all = list?.open ? [] : list?.k === 'arr' ? list.items : list?.k === 'map' ? [...(list.set ? list.map.values() : list.map.keys())] : []; return all.length && all.every((q) => q?.k === 'cls' && !carriers.has(q)) ? safe('class-of-its-own', f) : 'which classes are in the list it is looked up in was not seen'; }
  return false;
}
// err.issues[0] is as much the caller's as err is.
const raised = (facts, v) => {
  let doubt = false;
  const heed = (d) => { if (d !== false && !doubt.reason) doubt = d; };
  for (let at = v; at; at = at.recv) {
    if (at.name === 'validation' && !at.call && at.recv) return safe('validation-of-the-framework', at);
    if (at.name === 'issues' && !at.call && at.recv) heed(ofSchema(thrownIn(at.recv) ?? readBefore()) ?? false);
    for (const f of facts) heed(raisedBy(f, at));
    if (given500(facts, at)) heed(byStatus(at, facts.find((f) => f.eq?.some((q) => statusOf(q, at)))));
  }
  return doubt;
};
// const status = err.statusCode || 500; status === 500 ? 'Something broke' : err.message
const given500 = (facts, v) => facts.some((f) => f.t && f.v && statusOf(f.v, v)) && facts.some((f) => f.eq && !f.t && f.eq.some((q) => statusOf(q, v)) && f.eq.some((q) => q.k === 'c' && q.v === 500));
const words = () => wordsIn(reading.ev);
// Of the traces that are judged: the project's classes that were seen raised,
// those whose text has a setting or a secret in it, and the clients asked.
let seen = new Set();
// One of those was read in part: what is raised past that place is not among them.
let partly = false;
let secretive = new Set();
let clients = new Set();
// Whether what a library throws at a call goes on to an error handler.
const getsOut = (e) => { const mod = reading.ev.files.get(e.file); return !mod?.program || !keptAt(mod.program, e.node.start); };
// The texts of errors the app makes that have a setting of the server in them,
// and what such an error's own toJSON() gives.
let ownWords = new Map();
let spoken = new Map();
// JSON.parse(process.env.KEEPERS) beside request.jwtVerify(), which is all that made it one of the plugin's.
const onlyToken = (v) => { const t = thrownIn(v); return !t || !t.parsed.length && !t.news.length && !t.made.size && !stranger(t.outside.keys(), true); };
const SETTING = 'a setting of the server, in the text of an error,';
// An app's class that is given a caught error's text in a field of its own.
let telling = new Map();
// One whose own toJSON() sends it.
let outspoken = new Set();
// new HTTPException(502, { cause: err }), where the handler sends err.cause.
let caused = false;
const tells = (facts, v) => facts.some((f) => f.inst && f.t && f.inst === v.recv && (telling.get(f.of)?.has(v.name) || caused && v.name === 'cause' && f.of?.name === 'HTTPException'));
// if (e instanceof NotFound || e instanceof Denied)
// if (err instanceof ApiError || err.name === 'ApiError')
// if (err instanceof Denied) said = err.message; else if (err.statusCode === 429) said = err.message
const ofOne = (f) => [f.v, ...(f.v?.deps ?? []), ...(f.eq ?? [])].flatMap((q) => (q ? alts(q).map((a) => a.v.recv) : [])).find((q) => q?.err && ofStatus(f, q)) || f.t && f.v?.recv?.err && FOR_CALLER.test(f.v.name ?? '') || f.t && TOLD.test(f.v?.name ?? '') && (f.v.args ?? []).some((a) => a.err);
keepEither('raised', (f) => (f.inst && f.t || f.is === 'raised' || quoted(f, true) || ofOne(f) || f.t && f.eq?.some((q) => ['name', 'code', '_tag'].includes(q.name) && q.recv?.err) && f.eq.some(isStr) ? f : null));

const SENT = new Set([...LEAKY, 'details', 'meta', 'params', 'parameters', 'table', 'table_name', 'column', 'column_name', 'constraint', 'constraint_name', 'schema_name', 'internalQuery', 'address', 'syscall', 'path', 'stderr', 'config', 'cmd', 'request', 'response']);
// What an error has besides its text: a code, a number, or what is wrong with
// what the caller sent.
// The reference an error was logged under, or whether it is of a kind.
const saysLittle = (v) => /^capture[A-Z]/.test(v.name ?? '') && /^(?:@sentry\/|@bugsnag\/|posthog-node$|toucan-js$)/.test(specOf(v) ?? '');
const PLAINLY = /^(?:name|code|status|statusCode|expose|issues|errors|flatten|format|validation|validationContext|_tag|type|kind|errno|length|retryAfter|constructor)$/;
// if (err.message === 'Seat is taken'): then it says that and nothing else.
const isWritten = (facts, v) => v.name === 'message' && facts.some((f) => { const same = (q) => q?.name === 'message' && q.recv === v.recv || q?.k === 'any' && q.alts.some((a) => same(a.v)); if (f.eq) return f.t && f.eq.some(same) && f.eq.some(isStr); const from = f.t && ['has', 'includes'].includes(f.v?.name) && f.v.recv && settled(f.v.recv); const list = from && (from.store ?? from); return !!list && (f.v.args ?? []).some(same) && (list.k === 'arr' ? !list.open && list.items.every(isStr) : list.k === 'map' && !!list.set && !list.open); });
// The caught error an answer's body holds: err.message, err; or null.
// The text only an HTTPException has, where every one of those has been answered.
const cannotBe = (more, held) => { if (!more.length) return false; const not = new Set([...more].filter((f) => f.key && !f.is).map((f) => opposite(f.key))); return [...held].some((f) => not.has(f.key)); };
// What a try block can throw, asked once of each.
let reading = null;
function thrownIn(v) {
  const mod = v.file && reading?.ev.files.get(v.file);
  if (!mod?.program) return null;
  const key = `${v.file}:${v.line}:${v.column}`;
  if (!reading.tries.has(key)) { const t = tryAt(mod.program, v.line, v.column); reading.tries.set(key, t && throwsOf(reading.ev, mod, t.block, reading.wraps(), reading.named, true)); }
  return reading.tries.get(key);
}
// An Error's message and stack are not enumerable: JSON has only what a
// library sets on it besides. These set nothing.
const ROWS_ONLY = /^(?:@prisma\/|drizzle-orm|kysely|knex|mongoose|typeorm|pg$|postgres$|mysql2|mongodb$)/;
const COLUMN = 'the column error of a stored row';
const BARE = /^(?:fetch|a binding|drizzle-orm(?:\/d1)?|hono(?!\/client)(?:\/.*)?)$/;
// Drizzle's own error, which has the query on it, came with 0.44.
const isBare = (spec, file) => BARE.test(spec) && (!/^drizzle/.test(spec) || ((v) => !!v && Number(v[1]) === 0 && Number(v[2]) < 44)(String(reading.modules.version(file, 'drizzle-orm').version ?? '').match(/(\d+)\.(\d+)/)));
const SIGNED = /^(?:constructEvent(?:Async)?|verify|verifyAsync|jwtVerify|verifyIdToken)$/;
// Whose verify() is that of a signature: a mail client's opens a connection.
const SIGNS = /^(?:jose|jsonwebtoken|fast-jwt|njwt|paseto|aws-jwt-verify|stripe|svix|standardwebhooks|google-auth-library|firebase-admin|@clerk|@octokit\/webhooks[\w-]*|@tsndr\/cloudflare-worker-jwt|@fastify\/jwt|hono\/jwt)(?:\/|$)/;
const FROM_CALLER = 'all that can fail before it is the reading of what the caller sent, and that error says little more than where it stopped';
const BY_RUNTIME = 'all that can fail before it is the code itself, and what the runtime says of that names the fields the code reads';
const FROM_ANYONE = 'all that can fail before it is the reading of a text that the error quotes, and whether that is what the caller sent or something the server keeps was not seen';
// Why a caught error is no certain leak: { reason } where it says nothing at all, or
// what is unsure of it; null where it may be any library's.
// part: 'message', 'json' (the error as JSON has it), 'cause', or 'stack',
// which has the paths of the server's files whoever wrote the message.
function weighed(thrown, file, part) {
  const whole = part === 'json';
  if (!thrown || part === 'stack' || thrown.lost.size || thrown.made.size || whole && thrown.kept) return null;
  // As JSON a SyntaxError is empty, and what new URL() throws has its input.
  const quoted = thrown.parsed.filter((p) => !whole || /^(?:URL|a schema)$/.test(p.name));
  if (quoted.some((p) => p.from.has('server'))) return null;
  const words = wordsOf(thrown, undefined, part);
  if (words === null) return null;
  const asked = [...thrown.outside];
  // client.rides.$get() is fetch(): only parseResponse() puts the answer on its error.
  const bare = whole && asked.every(([spec, methods]) => isBare(spec, file) || spec === 'hono/client' && methods.every((m) => /^\$|^hc$/.test(m ?? '')));
  if (asked.length && !bare) return asked.every(([spec, methods]) => SIGNS.test(spec) && methods.every((m) => SIGNED.test(m))) ? 'all that can fail before it is the check of a signature or a token, and what a library says of one is seldom more than what is wrong with it' : null;
  if (typeof words === 'string') return words;
  if (thrown.guess.size) return [...thrown.guess][0];
  if (quoted.some((p) => p.from.has('unknown'))) return FROM_ANYONE;
  // What a schema says of the caller's own input is meant for the caller.
  if (!whole && (thrown.reads || quoted.some((p) => p.name !== 'a schema' && p.from.size))) return FROM_CALLER;
  return part === 'message' && thrown.deep && !thrown.news.length && !quoted.length ? BY_RUNTIME : words;
}
// What the schemas on the routes that end in an error handler are given to read.
let ending = [];
function readBefore() {
  const all = { parsed: [], lost: new Set(), outside: new Map(), made: new Set() };
  for (const t of ending) {
    const { node: fn, mod } = settled(t.entry?.r?.handler ?? { k: 'c' });
    if (t.spent || !fn?.body || !mod?.program) all.lost.add('a route that was not read');
    if (!fn?.body || !mod?.program) continue;
    if (!reading.tries.has(fn)) reading.tries.set(fn, throwsOf(reading.ev, mod, fn.body, reading.wraps(), reading.named, true));
    const one = reading.tries.get(fn);
    all.parsed.push(...one.parsed);
    for (const w of one.lost) all.lost.add(w);
    for (const w of one.made) all.made.add(w);
    for (const [w, by] of one.outside) all.outside.set(w, by);
  }
  return all;
}
const harmless = (v, part) => weighed(thrownIn(v), v.file, part);
// if (err instanceof ApiError), of a class some of which repeat a library's
// text: null when one of those is thrown in the same try.
function repeated(facts, v, part) {
  if (part === 'stack') return null;
  const thrown = thrownIn(v);
  const classes = facts.flatMap((q) => (q.is === 'raised' ? q.ways : [q])).filter((f) => f.inst === v && f.t && f.of.k === 'cls').map((f) => f.of);
  if (!thrown) return part !== 'field' && classes.some((c) => secretive.has(c)) ? null : classes.map((c) => elsewhere(c)).find(Boolean) ?? safe('own-words', classes[0]?.node ?? null);
  for (const c of classes) { const q = given(thrown, c.name, reading.wraps(), c); if (q !== null) return q === true ? null : q; }
  const said = classes.length ? classes.map((c) => wordsOf(thrown, c, part)) : [wordsOf(thrown, undefined, part)];
  return worst(said);
}
// A class that is given a library's text somewhere no followed route comes by.
const elsewhere = (c) => (reading?.wraps().has(c.name) && (partly || !seen.has(c)) ? repeatsOne(c.name) : '');
// { text, doubt }: what is sent, and what is unsure of it. json: whether what
// is sent goes through JSON.stringify(), to which an Error is an empty object.
function leakOf(body, facts, json = false, quiet = [], met = null) {
  const dev = (held) => { if (!inDevelopment(held)) return false; quiet.push(safe('only-in-development', held.find ? held.find((f) => inDevelopment([f])) : [...held].find((f) => inDevelopment([f])))); return true; };
  if (dev(facts)) return null;
  // What was gone through already with nothing more known: once is enough.
  const [asText, asJson] = [new Map(), new Map()];
  let maybe = null;
  // An error, or a part of one, unless the project wrote it or it says nothing.
  const told = (text, err, known, part = 'message') => {
    met?.add(err?.file && err.line ? `${err.file}:${err.line}` : '');
    const by = raised(known, err);
    // What tells it apart is only a guess: the whole try may still be harmless.
    const alone = by.reason ? null : harmless(err, part);
    const said = by === false || alone?.reason ? alone : ((q) => (q?.reason ? by : q))(repeated(known, err, part));
    const doubt = said ?? (known.some(unset) ? UNSET : switched(known) ? SWITCHED : null);
    if (doubt?.reason) { quiet.push(doubt); return null; }
    if (doubt === null) return { text, doubt, of: err };
    maybe ??= { text, doubt, of: err };
    return null;
  };
  const walk = (value, held, depth, bare = false) => {
    if (depth > 12) { if (find(value, (w) => !!w.err || !!w.stack)) maybe ??= { text: 'something', doubt: 'it is made of more parts within parts than were read' }; return null; }
    const clean = bare ? asJson : asText;
    if (!clean.has(held)) clean.set(held, new Set());
    if (clean.get(held).has(value)) return null;
    clean.get(held).add(value);
    for (const { v, facts: more } of alts(settled(value))) {
      const known = more.length ? [...held, ...more] : held;
      if (cannotBe(more, held) || find(v, (w) => !!w.err || !!w.stack) && dev(known)) continue;
      if (inDevelopment(known)) continue;
      if (ownWords.has(v)) { const doubt = ownWords.get(v); if (doubt === null && !known.some(unset) && !switched(known)) return { text: SETTING, doubt }; maybe ??= { text: SETTING, doubt: doubt ?? (known.some(unset) ? UNSET : SWITCHED) }; continue; }
      if (v.stack && !v.err) { if (!known.some(unset) && !switched(known)) return { text: 'err.stack', doubt: null }; maybe ??= { text: 'err.stack', doubt: known.some(unset) ? UNSET : SWITCHED }; continue; }
      // An error the app made: as JSON it is what its class says or what was set
      // on it, and as a text its message.
      if (v.k === 'obj' && ['message', 'stack', 'cause'].every((k) => v.props.has(k))) {
        const said = bare && spoken.get(v);
        const parts = said ? [said] : bare ? [...v.props].filter(([k]) => !['name', 'message', 'stack', 'cause'].includes(k)).map(([, p]) => p) : [v.props.get('message')];
        for (const p of parts) { const l = walk(p, known, depth + 1, bare && !said); if (l) return l; }
        quiet.push(safe(bare ? 'empty-as-json' : 'own-words', v));
        continue;
      }
      if (v.k === 'obj') { for (const p of v.props.values()) { const l = walk(p, known, depth + 1, bare); if (l) return l; } for (const p of v.spread) { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      if (v.k === 'arr') { for (const p of v.items) { const l = walk(p, known, depth + 1, bare); if (l) return l; } continue; }
      if (v.k === 'tpl') { for (const p of v.parts) if (typeof p !== 'string') { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      if (v.k !== 'x') continue;
      // const { error } = await supabase.from(...): the database's answer.
      if (v.name === 'error' && !v.call && v.recv?.call && !!dataOp(v.recv)) {
        // These throw their errors, so what stands under that name is a column of a row.
        if (!ROWS_ONLY.test(specOf(v.recv) ?? '')) return { text: 'error', doubt: null };
        maybe ??= { text: COLUMN, doubt: 'who writes that, and whether it is ever the text of a database or a library, was not followed' };
        continue;
      }
      if (SENT.has(v.name) && v.recv?.name === 'error' && !v.recv.err && find(v.recv, (w) => !!dataOp(w))) return { text: `${v.recv.name}.${v.name}`, doubt: null };
      // const { error } = await mailer.send(...): the package's own.
      const from = v.recv?.name === 'error' && !v.recv.err && !PLAINLY.test(v.name ?? '') ? v.recv : v.name === 'error' && !v.err ? v : null;
      if (from && !from.call && from.recv?.call && !v.call && !dataOp(from.recv) && !(from.recv.args ?? []).some((a) => settled(a)?.k === 'fn')) { const spec = specOf(from.recv); if (spec && !FOR_ALL.test(spec) && !SCHEMAS.test(spec)) { maybe ??= { text: `the error that ${from.recv.name ?? 'a call'}() gave back`, doubt: `what ${homeOf(spec)} says in it is not known here` }; continue; } }
      // What @fastify/jwt says is its own fixed text.
      if ((v.told || v.recv?.told) && !['stack', 'cause'].includes(v.name) && onlyToken(v.told ? v : v.recv)) { quiet.push(safe('fixed-text-of-the-plugin', v)); continue; }
      // err[key], for each of its names.
      if (v.recv?.err && v.name === '[]') { const l = told(`${v.recv.name ?? 'err'}[...]`, v.recv, known); if (l) return l; }
      if (v.recv?.err && !v.args) { if (isWritten(known, v)) { quiet.push(safe('compared-with-its-text', v)); continue; } const text = `${v.recv.name ?? 'err'}.${v.name}`; if (tells(known, v)) { if (![...known].some((f) => ofStatus(f, v.recv))) return { text, doubt: null }; maybe ??= { text, doubt: because('another', 'some of that class are given a library\'s text there, and whether one of those has such a status was not seen') }; continue; } if (v.name === 'errors' && !raised(known, v.recv).reason && !thrownIn(v.recv)?.parsed.some((p) => p.name === 'a schema')) { maybe ??= { text, doubt: fieldUnseen(text) }; continue; } if (PLAINLY.test(v.name ?? '')) { const l = told(text, v.recv, known, 'field'); if (l) maybe ??= { text, doubt: ((said) => (v.name === 'validation' ? because('schema', said) : said))(`only its name says that ${text} is not the error's text`) }; continue; } const l = told(text, v.recv, known, ['stack', 'cause', 'message'].includes(v.name) ? v.name : 'field'); if (l && (SENT.has(v.name) || l.doubt)) return l; if (l) maybe ??= { text, doubt: fieldUnseen(text) }; continue; }
      if (v.each) { const l = walk(v.each, known, depth + 1, bare); if (l) return l; continue; }
      if (v.err) { const text = v.name && v.name !== 'err' ? v.name : 'the caught error'; if (known.some((f) => f.inst === v && f.t && outspoken.has(f.of))) return { text, doubt: null }; const l = told(text, v, known, bare ? 'json' : 'message'); if (l) return l; continue; }
      if (v.when || YES_NO.has(v.name)) continue;
      // inspect(err) and serializeError(err) write out the stack, whoever's it is.
      if (v.call && /^(?:inspect|serializeError)$/.test(v.name ?? '')) for (const a of v.args ?? []) for (const { v: w } of alts(settled(a))) {
        const l = w.err && !w.recv?.err ? told('the caught error', w, known, 'stack') : w.k === 'obj' && w.props.get('stack')?.stack ? walk(w.props.get('stack'), known, depth + 1) : null;
        if (l) return l;
      }
      // What another package than JSON makes of an object has its errors' texts.
      if (v.call && /^(?:stringify|serialize|uneval|pack|encode)$/.test(v.name ?? '') && specOf(v)) { for (const a of v.args ?? []) { const l = walk(a, known, depth + 1); if (l) return l; } continue; }
      if (v.call && !v.pure && /serialize|inspect|stringify|format|toJSON|toString|^encode$/i.test(v.name ?? '')) { const e = (v.args ?? []).find((a) => a.err && !a.recv?.err) ?? (/^(?:encode|format|inspect)$/.test(v.name) ? (v.args ?? []).map((a) => walk(a, known, depth + 1)).find(Boolean) : null); if (e?.text) return e; const l = e && told(e.name && e.name !== 'err' ? e.name : 'the caught error', e, known); if (l) return l; }
      if (v.call && /^(?:slice|substring|substr|trim|trimEnd|toUpperCase|toLowerCase)$/.test(v.name ?? '') && find(v.recv, (w) => w.recv?.err && SENT.has(w.name), (w) => !!w.call)) { const l = walk(v.recv, known, depth + 1); if (l) return l; continue; }
      // toProblem(err), of a package or of code that was not read, and err.getResponse().
      const into = v.call && !v.pure && !v.conv && !saysLittle(v) ? (v.recv?.err && !PLAINLY.test(v.name ?? '') ? v.recv : (v.args ?? []).flatMap((a) => alts(settled(a)).map((q) => q.v)).find((a) => a.err && !a.told && (!a.recv?.err || SENT.has(a.name)))) : null;
      if (into) { const from = into.recv?.err ? into.recv : into; const l = told(`what ${v.name ?? 'a call'}() makes of the error`, from, known); if (l) maybe ??= { ...l, doubt: l.doubt ?? because('field', `what ${v.name ?? 'a call'}() gives back was not seen`) }; continue; }
      if (v.tagged || v.jsx) { for (const p of [...v.args ?? [], ...v.deps ?? []]) { const l = walk(p, known, depth + 1); if (l) return l; } continue; }
      // [err.name, err.message].join(': '), err.message.split('\n')[0]
      const cut = v.recv?.name === 'split' ? v.recv : v.name === 'split' ? v : null;
      if (cut?.recv) { const l = walk(cut.recv, known, depth + 1); if (l) return l; }
      if (v.conv || v.pure || v.name === 'join') for (const p of [...(v.worked ? v.args : []), ...(v.deps ?? []), ...(v.recv ? [v.recv] : [])]) { const l = walk(p, known, depth + 1); if (l) return l; }
    }
    return null;
  };
  return walk(body, [...facts], 0, json) ?? maybe;
}

// Whether a route has a response schema for an answer of a status: Fastify then
// reads error.message itself, where JSON.stringify() finds an Error empty.
function reshaped(status, routes) {
  // The app says itself how an error is written.
  if (reading && words().written) return true;
  const part = (v, k) => { const o = v && settled(v); return !o || o.k === 'c' ? null : o.k === 'obj' && !o.spread.length ? o.props.get(k) ?? null : { k: 'x' }; };
  const code = status && settled(status).k === 'c' ? String(settled(status).v) : null;
  return routes.some((r) => {
    if (!r?.opts) return false;
    const table = part(part(r.opts, 'schema'), 'response');
    const t = table && settled(table);
    if (!t || t.k === 'c') return false;
    if (t.k !== 'obj' || t.spread.length || code === null) return true;
    return [code, `${code[0]}xx`, `${code[0]}XX`, 'default'].some((k) => t.props.has(k));
  });
}

// What the followed routes and error handlers send back of an error, and
// the lines they answer at.
function leaksOf(root) {
  const followed = new Map();
  const leaks = new Map();
  // By answer: where every error that one of its ways may hold was caught.
  const caught = new Map();
  // Each answer of a trace, or of an error handler: { e, leak, quiet }, quiet
  // being why what it has of an error is not reported.
  const answered = new Map();
  const found = apps(root);
  carriers = new Set();
  let wrapping = null;
  const named = found.ev ? namedIn(found.ev) : null;
  // Reading what a try block calls may load more files.
  const wraps = () => { const { size } = found.ev.files; if (wrapping?.size !== size) wrapping = { size, of: wrappers([...found.ev.files.values()].map((m) => m.program).filter(Boolean), named) }; return wrapping.of; };
  reading = found.ev ? { ev: found.ev, modules: found.modules, tries: new Map(), wraps, named, errors: found.errors } : null;
  seen = new Set();
  secretive = new Set();
  clients = new Set();
  texts = found.ev ? raisedTexts([...found.ev.files.values()].map((m) => m.program).filter(Boolean)) : [];
  const traces = found.routes.flatMap((r) => [r.trace, ...(r.also ?? []).map((a) => a.trace)]);
  caused = found.routes.flatMap((r) => r.trace.raised ?? []).some((e) => e.v.error === 'HTTPException' && ((c) => !!c && alts(settled(c)).some((a) => !!a.v.err))(e.v.props?.get('cause')));
  telling = new Map();
  outspoken = new Set();
  const certain = (v, facts) => ((l) => !!l && l.doubt === null)(v && leakOf(v, facts));
  ownWords = new Map();
  spoken = new Map();
  const counted = (w) => /^(?:Number|parseInt|parseFloat|length)$/.test(w.name ?? '') || !!w.call && !w.conv && !w.pure;
  const setting = (w) => w.k === 'x' && !w.call && (!!w.recv?.env || w.recv?.name === 'env' && !!w.recv.recv?.env);
  const secret = (v) => !!v && !!find(v, setting, counted);
  const raising = new Map();
  const framing = new Set();
  for (const t of traces) for (const e of t.raised ?? []) if (e.message ? e.v.error === 'HTTPException' && certain(e.message, e.facts) : e.v.k === 'x' && FOR_ALL.test(specOf(e.v) ?? '') && (e.v.args ?? []).some((a) => certain(a, e.facts))) framing.add(e);
  for (const t of traces) for (const e of t.raised ?? []) if (e.cls && e.message) raising.set(e, { secret: secret(e.message), message: certain(e.message, e.facts), said: certain(e.said, e.facts), fields: (e.held ?? []).filter(([k, v]) => !['message', 'cause', 'stack', 'name'].includes(k) && certain(v, e.facts)).map(([k]) => k) });
  for (const t of traces) for (const e of t.raised ?? []) {
    if (e.message && secret(e.message)) for (const { v } of alts(e.message)) if (secret(v)) ownWords.set(v, null);
    if (e.said) spoken.set(e.v, e.said);
  }
  // Which of the project's classes repeat a library's text in these traces.
  const during = (some, left) => {
    [carriers, outspoken, telling, seen, secretive, clients] = [new Set(), new Set(), new Map(), new Set(), new Set(), new Set()];
    partly = some.some((t) => !!t.spent);
    ending = left ? some : [];
    framed = left && some.some((t) => (t.raised ?? []).some((e) => !e.cls && framing.has(e)));
    if (left) for (const t of some) for (const e of t.events) if (e.type === 'call' && specOf(e.v) && getsOut(e)) clients.add(specOf(e.v));
    for (const t of some) for (const e of t.raised ?? []) {
      const said = raising.get(e);
      if (!said || left && e.over && !t.events.some((q) => q.type === 'throw' && q.v?.cls === e.cls || q.type === 'respond' && q.v.body?.cls === e.cls)) continue;
      for (let c = e.cls; c; c = c.sup) {
        seen.add(c);
        if (said.secret) secretive.add(c);
        if (said.message) carriers.add(c);
        if (said.said) outspoken.add(c);
        for (const k of said.fields) { if (!telling.has(c)) telling.set(c, new Set()); telling.get(c).add(k); }
      }
    }
  };
  // An error handler is told of what was thrown on the routes that end in it.
  const ended = (node) => ((led) => (led.length ? led : traces))(traces.filter((t) => !t.handled?.size || [...t.handled].some((f) => f.node === node)));
  for (const { t, of, from, left } of [...traces.map((t) => ({ t, of: t, from: [t], left: false })), ...found.errors.map((e) => ({ t: e.trace, of: e.node, from: ended(e.node), left: true }))]) { during(from, left); for (const e of t.events) {
    const body = e.type === 'respond' ? e.v.type === 'redirect' ? e.v.to : e.v.body : e.type === 'throw' && e.v.error === 'HTTPException' ? (settled(e.v.props?.get('res') ?? { k: 'c' }).body ?? e.v.props?.get('message')) : e.type === 'field' && e.key === 'res' && e.v?.k === 'resp' ? e.v.body : e.type === 'header' || e.type === 'cookie' ? e.v : e.type === 'call' && (e.v.recv?.stream && (/^write/.test(e.v.name ?? '') || e.v.recv.socket && e.v.name === 'send') || e.v.name === 'enqueue' && /^controller$|^ctrl$/i.test(e.v.recv?.name ?? '')) ? e.v.args?.[0]
      // toUIMessageStreamResponse({ onError: (error) => error.message })
      : e.type === 'call' && /^(?:to\w*|pipe\w*|create\w*)Stream(?:Response|ToResponse)?$/.test(e.v.name ?? '') && settled(e.v.args?.[0] ?? { k: 'c' }).props?.has('onError') && e.v.deps?.length ? { k: 'arr', items: e.v.deps.filter((d) => d !== e.v.of) } : null;
    // reply.send(err): what is sent is the error handler's to say.
    if (e.type === 'throw' && !body && !t.spent && t.handled?.size && e.file) { if (!followed.has(e.file)) followed.set(e.file, new Set()); followed.get(e.file).add(e.line); }
    if (e.type !== 'respond' && !body) continue;
    // Sent by the framework itself: said of the route.
    const at = e.file && e.line ? e : t.entry?.r;
    if (!at?.file) continue;
    if (!t.spent && at === e) { if (!followed.has(e.file)) followed.set(e.file, new Set()); followed.get(e.file).add(e.line); }
    const why = [];
    const key = `${at.file}:${at.line}`;
    if (!caught.has(key)) caught.set(key, new Set());
    const met = caught.get(key);
    // c.json(body, 500, { 'x-why': err.message })
    const beside = e.type === 'respond' && e.v.headers?.k ? e.v.headers : e.type === 'cookie' && e.args?.length > 3 ? { k: 'arr', items: e.args.slice(3) } : null;
    const leak = body && leakOf(body, e.facts, e.type === 'respond' && e.v.type === 'json' && !reshaped(e.v.status, t.entry?.r ? [t.entry.r] : found.routes.map((r) => r.entry)), why, met) || beside && leakOf(beside, e.facts, false, why, met);
    if (!answered.has(of)) answered.set(of, []);
    answered.get(of).push({ e: at, leak, lost: leak ? null : lostIn(beside, e) ?? lostIn(body ?? (e.type === 'respond' && e.v.k === 'x' ? e.v : null), e), quiet: why, failed: left || !!e.node && !!found.ev.files.get(e.file)?.program && failing(found.ev.files.get(e.file).program, e.node.start) });
    if (leak && (!leaks.has(key) || leaks.get(key).doubt && !leak.doubt)) leaks.set(key, { at, verb: 'sends', leak: leak.text, doubt: leak.doubt, from: whenceErr(leak, e, found), ...whence(leak, at, e, found, t) });
  } }
  return { followed, leaks: [...leaks.entries()].map(([key, l]) => ({ ...l, met: [...caught.get(key)] })), answered };
}

// Where the error in a followed answer may come from: what stands around the answer, or around the place that takes it.
function whenceErr({ of: err }, e, found) {
  const mod = found.ev.files.get(e.file);
  const taken = err?.file && err.line ? err : null;
  const near = mod?.program && e.node && (!taken || taken.file === e.file) ? errorFrom(mod.program, mod.text ?? '', e.node.start, null, taken?.line) : null;
  if (near || !taken) return near;
  const far = found.ev.files.get(taken.file);
  return errorTaken(far?.program, offset(far?.text ?? '', taken), `${taken.file}:${taken.line}`);
}

// How an answer is said to hold an error where its own line does not show it:
// by what the line calls it, or by where the error was caught.
function whence(leak, at, e, found, t) {
  const program = found.ev.files.get(at.file)?.program;
  const text = found.ev.files.get(at.file)?.text ?? '';
  // What a route that fails is answered with is said of the line that adds it.
  const adds = at !== e || !!t.entry?.r && t.entry.r.file === at.file && t.entry.r.line === at.line && !/\b(?:json|text|html|body|send|code|status)\s*\(/.test(text.split('\n')[at.line - 1] ?? '');
  const node = adds ? null : e.node;
  const line = program && node ? text.slice(node.start, node.end) : '';
  const field = /\.([\w$]+)$/.exec(leak.text)?.[1];
  const shown = field && new RegExp(`(?<![\\w$])[\\w$]{0,40}(?:err|error|^e|\\be|ex|reason|cause)\\)?[?!]?\\.${field}\\b`, 'i').exec(line)?.[0];
  if (!line && !adds || shown || !field && new RegExp(`\\b${leak.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`).test(line)) return shown && !/^Error/.test(shown) ? ((name) => ({ leak: name, doubt: leak.doubt === fieldUnseen(leak.text) ? fieldUnseen(name) : typeof leak.doubt === 'string' ? alsoMeans(leak.doubt, leak.doubt.replaceAll(leak.text, name)) : leak.doubt }))(shown.replace(/[)?!]/g, '')) : {};
  const err = leak.of;
  const caught = err?.file && err.line && failing(found.ev.files.get(err.file)?.program ?? { type: 'Program' }, offset(found.ev.files.get(err.file)?.text ?? '', err)) ? ` (caught at ${err.file === at.file ? `line ${err.line}` : `${err.file}:${err.line}`})` : '';
  const what = field ? `the ${field} of an error` : caught ? 'an error' : leak.text === 'error' ? 'the error that a call gave back' : leak.text;
  if (leak.text === COLUMN) return { said: adds ? `adds a route that answers with ${COLUMN}` : `sends the client ${COLUMN}` };
  return { said: means('leak', adds ? `adds a route that, where it fails, may answer with ${what} in it${caught}` : `sends the client an answer with ${what} in it${caught}`, { field }) };
}
const offset = (text, { line, column = 1 }) => { let at = 0; for (let n = 1; n < line; n++) at = text.indexOf('\n', at) + 1; return at + column; };

// What is open of every such answer in a Hono or Fastify app, where nothing more is known of this one.
export const UNFOLLOWED = [
  'where this error is made or taken, and what writes its text, was not followed',
  'nothing was seen that keeps it to development, and a setting outside the code that was read may',
];
const NAMED_SECRET = 'that it is a secret is read from its name, and what the value is was not followed';
const ANSWER = ' Log that on the server, and answer with a message of your own.';
const STACK_SHOWN = 'If it is sent in production it is a problem: it shows the files and packages the server runs. Log it there, and answer with a message of your own.';
// What would make it a problem, by what was left open: only the errors that can get there count.
const HARMS = {
  field: `If it repeats what a database or a library said, it is a problem: that can name tables, files or queries.${ANSWER}`,
  another: `If one of those does, it is a problem: such a text can name tables, files or queries.${ANSWER}`,
  part: `If it is what a database or a library said, it is a problem: that can name tables, files or queries.${ANSWER}`,
  schema: 'If it says more than which field of the request was wrong, it is a problem: name the field, in a message of your own.',
  server: 'If that server writes what its database or a library says there, it is a problem: show a message of your own for such an answer.',
  any: `If an error of a database or a library gets here it is a problem: its text can name tables, files or queries.${ANSWER}`,
};
const SHOWS_PLACE = /stack|cause/;
// toBody() of err.toBody: where the project writes it, for a person to read.
function writtenAt(name) {
  const at = [];
  for (const [file, mod] of reading?.ev.files ?? []) if (mod.program && (mod.text ?? '').includes(name)) {
    const look = (n) => { if (/^(?:ClassMethod|ClassProperty)$/.test(n.type) && !n.computed && n.key?.name === name) at.push(`${file}:${n.loc.start.line}`); for (const v of Object.values(n)) for (const k of Array.isArray(v) ? v : [v]) if (typeof k?.type === 'string' && k.loc) look(k); };
    look(mod.program);
  }
  return at;
}
// What a field of an error says, with what the field is.
const fieldUnseen = (leak) => means('which-field', because('field', `what ${leak} says was not seen`), { whole: leak, name: /^(\S+)\.\w+$/.exec(leak)?.[1], field: /\.(\w+)$/.exec(leak)?.[1] });
function sayLeak(push, at, verb, leak, doubt = null, said = means('leak', `${verb} ${leak} to the client`, verb !== 'sends' ? {} : { leak, field: /\.(\w+)$/.exec(leak)?.[1], called: /^(?:String\()?([\w$]+)(?:\.\w+)?\)?$/.exec(leak)?.[1] }), from = null) {
  if (doubt === KEPT) doubt = because('schema', 'it is what a schema says, and one of the schemas that can fail before this reads something the server keeps, so it may name the fields of that');
  const stack = SHOWS_PLACE.test(leak);
  // A class is named as one of those the project has: this answer may be for others. Its text is not in a field such as kind.
  const some = doubt && meaning('repeats', doubt);
  const field = /\.(\w+)$/.exec(leak)?.[1];
  const own = field && doubt === fieldUnseen(leak) ? writtenAt(field) : [];
  if (own.length) doubt = `${field} is written in the project (${own.slice(0, 2).join(', ')}), and whether all that it gives is a text of its own was not judged`;
  if (some) doubt = field && !SENT.has(field) ? fieldUnseen(leak) : because('another', `an error of the project (${some.name}, for one) ${some.rest}`);
  push('error-detail', at.file, place(at), {
    // What was caught in another file is known to get here by some way, not by this one.
    seen: `${at.file}:${at.line} ${said.replace(/ an answer with (.+ in it \(caught at )(?!line )/, ' an answer that may have $1')}.`,
    fault: `${at.file}:${at.line} ${said}. Error text can name the query, the table, the file and the framework, and a stack trace shows the server's code: it tells an attacker where to aim. Log the error on the server with a reference id, and answer with a generic message and that id.`,
    open: stack ? UNFOLLOWED[1] : from ?? UNFOLLOWED[0],
    harm: stack ? STACK_SHOWN : HARMS[doubt && meaning('cause', doubt)?.cause] ?? HARMS.any,
  }, (by) => `Replace the body with a generic message and a reference: const ref = crypto.randomUUID(); console.error(ref, err); ${failsWith(by, "{ error: 'Something went wrong', ref }")} Send details only for errors you raise for the client on purpose (validation), never for caught ones.`, 'static', doubt);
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
// res.json(await load().catch((e) => { throw e; })): what a function inside
// throws does not come back to the answer around it.
function withoutThrown(args) {
  const out = [];
  let depth = -1;
  for (const [i, t] of args.entries()) {
    const opens = ['(', '[', '{'].some((x) => isPunct(t, x));
    const closes = [')', ']', '}'].some((x) => isPunct(t, x));
    if (depth < 0 && isName(t, 'throw') && !isPunct(args[i - 1], '.')) depth = 0;
    else if (depth === 0 && (closes || isPunct(t, ';'))) depth = -1;
    else if (depth >= 0) depth += opens ? 1 : closes ? -1 : 0;
    if (depth < 0) out.push(t);
  }
  return out;
}

// socket.send(bytes, (error) => { ... }): what is run once it is sent is no part of it, where it gives nothing back.
function withoutCallback(args) {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    if (depth === 0 && isPunct(args[i], ',')) {
      const n = isName(args[i + 1], 'async') ? i + 2 : i + 1;
      // The brace that stands right after its own arrow or its own parameters: an arrow without one gives something back.
      const own = isName(args[n], 'function') ? args.findIndex((a, k) => k > n && isPunct(a, '(')) : isPunct(args[n], '(') ? n : -1;
      const close = own > 0 ? closing(args, own) : args[n]?.type === 'name' ? n : -1;
      const from = close < 0 ? -1 : isName(args[n], 'function') ? close + 1 : isPunct(args[close + 1], '=>') ? close + 2 : -1;
      if (from > 0 && isPunct(args[from], '{')) {
        const body = closing(args, from);
        const gives = body > 0 && args.slice(from, body).some((a, k, all) => isName(a, 'return') && !isPunct(all[k + 1], ';') && k + 1 < all.length && !isPunct(all[k + 1], '}'));
        if (body > 0 && !gives) return [...args.slice(0, i), ...withoutCallback(args.slice(body + 1))];
      }
    }
    if (['(', '[', '{'].some((x) => isPunct(args[i], x))) depth++;
    else if ([')', ']', '}'].some((x) => isPunct(args[i], x))) depth--;
  }
  return args;
}

function leakIn(given, names, app = false, all = false) {
  const args = all ? given : withoutThrown(given);
  let other = null;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.type !== 'name' || !names.has(a.value) || isPunct(args[k - 1], '.') || isPunct(args[k + 1], ':')) continue;
    // (e) => null: the name of what a function takes.
    if (!all && (isPunct(args[k + 1], '=>') || isPunct(args[k + 1], ')') && isPunct(args[k + 2], '=>'))) continue;
    // err instanceof SeatTaken && err.message. Only in an app that is followed:
    // elsewhere what is said stays as it was.
    if (app && isName(args[k + 1], 'instanceof')) continue;
    // (err as Error).message: past the cast and its parenthesis.
    let n = k + 1;
    if (isName(args[n], 'as')) { while (n < args.length && !isPunct(args[n], ')')) n++; n++; }
    const prop = isPunct(args[n], '.') || isPunct(args[n], '?.') ? args[n + 1]?.value : null;
    if (prop && LEAKY.has(prop)) return `${a.value}.${prop}`;
    if (prop && (CLIENT_SAFE.has(prop) || app && PLAINLY.test(prop))) continue;
    // err.inner: what is in it is asked about, unless its message stands beside it.
    if (prop && app) { if (SENT.has(prop) || /^to(?:String|JSON)$/.test(prop)) return `${a.value}.${prop}`; other ??= `${a.value}.${prop}`; }
    if (!prop) return isName(args[k - 2], 'String') ? `String(${a.value})` : a.value;
  }
  return other;
}

const heldIn = ({ name, err, field }) => means('leak', err ? `sends the client ${name}, which holds ${err}.${field ?? 'message'}` : `sends the client ${name}, which is the ${field ?? 'message'} of a caught error`, { called: err });

// Where the error that leakIn() named stands.
const placeOf = (args, leak) => args.findLast((a) => a.type === 'name' && a.value === leak.match(/^(?:String\()?([\w$]+)/)[1])?.start;

// The names that a catch fills from what its error carries.
function takenFrom(tokens, from, to, names) {
  const out = [];
  for (let i = from; i < to; i++) {
    if (!isName(tokens[i], ['const', 'let'])) continue;
    let e = i + 1;
    while (e < to && !isPunct(tokens[e], '=')) e++;
    let v = e + 1;
    while (isName(tokens[v], 'await') || isPunct(tokens[v], '(')) v++;
    if (names.has(tokens[v]?.value) && isPunct(tokens[v + 1], '.') && !PLAINLY.test(tokens[v + 2]?.value) && !CLIENT_SAFE.has(tokens[v + 2]?.value)) out.push(...tokens.slice(i + 1, e).filter((t, k, all) => t.type === 'name' && !isPunct(all[k + 1], ':')).map((t) => t.value));
  }
  return out;
}

// Whether the file holds Next.js server actions: what they return is sent
// to the browser.
const hasActions = (tokens) => tokens.some((t, i) => t.type === 'str' && t.value === 'use server' && (i === 0 || isPunct(tokens[i - 1], '{')));

// ipcRenderer.send(), window.ipcRenderer.send(): how a window of an Electron app talks to it.
const inWindow = (tokens, i) => isPunct(tokens[i - 1], '.') && isName(tokens[i - 2], 'ipcRenderer');

// A hook of React is called in a component: what a file with one gives an error to is seldom an answer.
const pageHook = (tokens) => (tokens.some((t, i) => t.type === 'str' && t.value === 'react' && isName(tokens[i - 1], 'from')) ? tokens.find((t, i) => isName(t, ['useState', 'useEffect', 'useCallback', 'useMemo', 'useRef', 'useReducer']) && isPunct(tokens[i + 1], '(')) ?? null : null);

function errorDetail(file, tokens, push, followed = null, quiet = null, beside = false, packed = null, texts = null) {
  let left = null;
  const names = errorNames(tokens);
  if (quiet) for (const n of caughtNames(quiet)) names.add(n);
  const heard = quiet ? null : texts.heard(file);
  for (const n of heard?.names ?? []) names.add(n);
  if (!names.size && !quiet && !heard.parts.length) return null;
  let aliases = heard?.parts ?? null;
  const known = heard ? new Set([...names, ...heard.parts.map((q) => q.name)]) : names;
  const standsFor = (args, at) => aliases.find((q) => q.from <= at && at < q.to && args.some((a, k) => isName(a, q.name) && !isListed(texts.program(file), a.start, a.value) && !isPunct(args[k - 1], '.') && !isPunct(args[k + 1], ':') && !['.', '?.'].some((d) => isPunct(args[k + 1], d))));
  const found = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    let told = 'caller';
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const dotted = isPunct(tokens[i - 1], '.');
    const response = (dotted && ['json', 'send', 'end'].includes(t.value) && !isName(tokens[i - 2], 'JSON')) || (isName(t, 'Response') && isName(tokens[i - 1], 'new'));
    // queue.send(), emails.send(): in a file of an app that is followed whole,
    // only what is named as an answer is one, or is a connection where it is
    // handed in. No route leads to a file beside the app, so there what is sent
    // on something nobody can name is said to be unsure.
    if (!response) continue;
    if (quiet && dotted && t.value !== 'json' && !isName(tokens[i - 2], ['res', 'reply', 'response', 'resp']) && !isPunct(tokens[i - 2], ')') && !(beside && t.value === 'send' && isName(tokens[i - 2], ['ws', 'socket', 'webSocket', 'websocket']))) {
      let on = i - 2;
      while (isPunct(tokens[on - 1], '.') || isPunct(tokens[on - 1], '?.')) on -= 2;
      const args = flat(tokens, i + 2, closing(tokens, i + 1) - 1);
      const said = leakIn(args, names, true);
      told = said ? toldTo(quiet, tokens[on]?.start, placeOf(args, said), reading.named) : 'other';
      if (told === 'other') continue;
    }
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = withoutCallback(flat(tokens, i + 2, close - 1));
    const leak = leakIn(args, names, !!quiet);
    if (!leak && !quiet && leakIn(args, names, false, true) && proved({ check: 'error-detail', file, line: t.line }, 'the error is thrown on or let go inside what is sent, which holds nothing of it', { file, line: t.line })) continue;
    if (leak && packed?.(t)) { left ??= t; continue; }
    if (leak) { found.push({ t, leak, by: makerOf(args, leak), verb: 'sends', told, at: placeOf(args, leak), span: [tokens[i + 1].start, tokens[close].start] }); continue; }
    const as = quiet && (aliases ??= aliasesIn(quiet)).find((q) => q.from <= t.start && t.start < q.to && !PLAINLY.test(q.field ?? '') && args.some((a, k) => isName(a, q.name) && !isListed(quiet, a.start, a.value) && !isPunct(args[k - 1], '.') && !isPunct(args[k + 1], ':')));
    if (as && packed?.(t)) left ??= t; else if (as) found.push({ t, leak: `${as.err ?? 'err'}.${as.field ?? 'message'}`, said: heldIn(as), verb: 'sends', told, at: as.at });
    const part = !quiet && standsFor(args, t.start);
    if (part) found.push({ t, leak: `${part.err}.${part.field}`, said: heldIn(part), verb: 'sends', told, span: [tokens[i + 1].start, tokens[close].start] });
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
          // return { error } } console.error(error): with no semicolon, where
          // the block ends.
          if (d === 0 && isPunct(u, '}')) break;
          if (u.type === 'punct' && ['(', '[', '{'].includes(u.value)) d++;
          else if (u.type === 'punct' && [')', ']', '}'].includes(u.value)) d--;
          else if (d === 0 && isPunct(u, ';')) break;
          if (d === 0 && e > k + 1 && u.line !== tokens[e - 1].line && !isPunct(tokens[e - 1], ',') && !isPunct(u, '.') && !isPunct(u, '?.')) break;
        }
        const said = flat(tokens, k + 1, e - 1);
        const part = !quiet && standsFor(said, tokens[k].start);
        const leak = leakIn(said, names) ?? (part ? `${part.err}.${part.field}` : null);
        if (leak && packed?.(tokens[k])) { left ??= tokens[k]; continue; }
        // const { message } = await error.response.json(), and message returned.
        const taken = !leak && !quiet && takenFrom(tokens, pe + 2, k, names).find((n) => said.some((u, q) => isName(u, n) && !isPunct(said[q - 1], '.') && !isPunct(said[q - 1], '?.') && !isPunct(said[q + 1], ':')));
        if (taken && !found.some((f) => f.t.line === tokens[k].line)) { found.push({ t: tokens[k], leak: taken, verb: 'returns, from a server action,', carried: tokens.slice(pe + 2, k).some((u, q, all) => isName(u, 'response') && isPunct(all[q - 1], '.')) ? 'answer' : true, span: [tokens[k].start, tokens[Math.min(e, be)].start] }); continue; }
        if (leak && !found.some((f) => f.t.line === tokens[k].line)) found.push({ t: tokens[k], leak, verb: 'returns, from a server action,', span: [tokens[k].start, tokens[Math.min(e, be)].start] });
      }
    }
  }
  const hook = !quiet && pageHook(tokens);
  for (const { t, leak, verb, told = 'caller', at = t.start, span, carried = false, by = null, said: shown = undefined } of found) {
    // Followed as an answer of a route, which says more than its words do.
    if (followed?.has(t.line)) continue;
    const on = tokens.indexOf(t) - 2;
    const inPage = hook && verb === 'sends' && isPunct(tokens[on + 1], '.') && t.value !== 'json' && tokens[on]?.type === 'name' && !isName(tokens[on], ['res', 'reply', 'response', 'resp']);
    let doubt = null;
    if (quiet) {
      const name = leak.match(/^(?:String\()?([\w$]+)/)[1];
      const mod = reading.ev.files.get(file);
      const from = mod?.program === quiet ? tryAround(quiet, at, name) : null;
      const thrown = from && throwsOf(reading.ev, mod, from.block, reading.wraps(), reading.named);
      const part = /\.(stack|cause)$/.exec(leak)?.[1] ?? (leak === name && t.value === 'json' && alone(quiet, at, t.start) && !words().written ? 'json' : 'message');
      const own = ownError(quiet, at, name, reading.wraps(), texts, thrown, reading.named, part);
      if (own === true) continue;
      const by = weighed(thrown, file, part);
      doubt = own && !by?.reason ? own : by;
      const field = /\.(\w+)$/.exec(leak)?.[1];
      if (doubt === null && field && !SENT.has(field) && !/^to(?:String|JSON)$/.test(field)) doubt = fieldUnseen(leak);
      if (doubt?.reason) continue;
      const handed = doubt === null ? texts.handedOver(file, at, name) : null;
      if (handed === true && proved({ check: 'error-detail', file, line: t.line }, 'every call hands it a text that is written there, and no error', { file, line: t.line })) continue;
      if (typeof handed === 'string') doubt = handed;
      if (told === null) doubt ??= 'what it is sent on is handed in, and whether that leads to the caller was not seen';
    }
    // A server that no framework runs, in a project that uses one elsewhere.
    const apart = quiet && !/['"](?:hono|fastify|@hono\/[^'"]*|@fastify\/[^'"]*)(?:\/[^'"]*)?['"]/.test(texts.text(file));
    if (span && (!quiet || apart && doubt === null)) {
      const said = quiet ? texts.reach(file, span[0]) : texts.judge(file, span[0], span[1], known, verb !== 'sends');
      const line = tokens.find((x) => x.start >= span[0])?.line ?? t.line;
      if (said === true && proved({ check: 'error-detail', file, line: t.line }, 'the answer holds no text of the error, only what the code says of it', { file, line })) continue;
      doubt = said ?? (/(?:^|\/)(?:scripts|tools)\//.test(file) && onlyHere(tokens) ? 'a script starts this server for this machine alone, so whoever reads it may be who runs it' : null);
    }
    if (verb === 'sends' && !quiet && inWindow(tokens, tokens.indexOf(t))) doubt ??= 'it goes from a window of a desktop app to the app it belongs to, and no caller reads it';
    if (carried) doubt ??= carried === 'answer' ? because('server', 'it is read from what another server answered, and what that one writes there was not followed') : 'it is taken out of what the error carries, and whether that is made to be read by anyone was not followed';
    if (inPage) doubt ??= 'the file holds a part of a page, and whether what it gives this to hands it on to a caller was not followed';
    const program = quiet ?? texts.program(file);
    const from = program ? errorFrom(program, texts.text(file), at ?? t.start, /^(?:String\()?([\w$]+)/.exec(leak)?.[1] ?? null) ?? errorFrom(program, texts.text(file), t.start) : null;
    sayLeak(push, { file, line: t.line, column: t.column }, verb, leak, doubt, shown ?? (by ? means('leak', `sends the client what ${by}() makes of ${leak}`, { by }) : inPage ? `gives ${leak} to ${tokens[on].value}.${t.value}()` : undefined), from);
  }
  return left;
}

// The function of the project that alone is handed the error in what is sent: { error: saveText(err) }.
function makerOf(args, name) {
  const at = args.flatMap((t, i) => (isName(t, name) && !isPunct(args[i - 1], '.') && !isPunct(args[i + 1], ':') ? [i] : []));
  const by = at.map((i) => (isPunct(args[i - 1], '(') && isPunct(args[i + 1], ')') && args[i - 2]?.type === 'name' && !isPunct(args[i - 3], '.') && !isName(args[i - 3], 'new') ? args[i - 2].value : null));
  return by.length && by.every((n) => n && n === by[0]) && !/^(?:String|Error|inspect|serializeError|structuredClone)$/.test(by[0]) ? by[0] : null;
}

// Whether the block around token i is the one taken when a check refused name.
const refused = (tokens, i, name) => around(tokens, i).some((b) => b.cond && !b.not && isPunct(tokens[b.cond[0]], '!') && tokens[b.cond[0] + 1]?.type === 'name' && /valid|verif|check|match/i.test(tokens[b.cond[0] + 1].value)
  && isPunct(tokens[b.cond[0] + 2], '(') && closing(tokens, b.cond[0] + 2) === b.cond[1] && tokens.slice(b.cond[0] + 3, b.cond[1]).some((t) => isName(t, name)));

// const secret = make(); log(secret); and no other use of it: the line is what the file is for.
const madeToBeRead = (tokens, i, name) => around(tokens, i).length === 0 && !tokens.some((t) => isName(t, 'export')) && flat(tokens).filter((t) => isName(t, name)).length === 2;

// const mask = (v) => (v ? '[present]' : '-'): a function of this file that
// only asks about what it is given, and answers with words of its own.
function hides(tokens, name) {
  const at = tokens.findIndex((t, k) => isName(t, name) && (isName(tokens[k - 1], ['const', 'let']) && isPunct(tokens[k + 1], '=') || isName(tokens[k - 1], 'function')));
  const open = at < 0 ? -1 : tokens.findIndex((t, k) => k > at && k < at + 4 && isPunct(t, '('));
  const close = open < 0 ? -1 : closing(tokens, open);
  if (close !== open + 2 || tokens[open + 1].type !== 'name') return false;
  let end = close + 1;
  if (isPunct(tokens[end], '=>')) end++;
  if (!isPunct(tokens[end], '(') && !isPunct(tokens[end], '{')) return false;
  const uses = flat(tokens, end, closing(tokens, end)).map((t, k, all) => (isName(t, tokens[open + 1].value) ? [all[k - 1], all[k + 1]] : null)).filter(Boolean);
  return uses.length > 0 && uses.every(([a, b]) => isPunct(b, '?') || isPunct(a, '!') || isName(a, 'typeof'));
}
const MASKED = 'it goes through a function that is named like one that hides a value, and what that gives back was not followed';
const COUNTED = 'beside a count of the others, pass is most likely a count too';

export function secretInLog(file, tokens, push, text, root, memo = {}) {
  const inBrowser = /x$/.test(file) && IN_BROWSER.test(text);
  let holds = null;
  // What a chain that no plain name gives away carries: an address, an object, a body.
  const carried = (chain, i) => {
    const name = chain.join('.');
    const last = chain.at(-1);
    if (/ur[il]$/i.test(last) && saysCredential(last) && databaseIsAFile(root, chain.length === 1 ? (holds ??= carryNames(tokens)).env.get(last) : null, memo)) return null;
    if (chain.includes('env') && chain.length > 1 && last !== 'env') return isCredential(last) ? name : null;
    if (/^process\.env$/.test(name)) return 'every environment variable';
    if (saysCredential(last)) return name;
    const body = (as) => {
      const has = bodyOfSignIn(tokens, i, as);
      if (has) return `the request's body, which holds ${has},`;
      const taken = inHook(tokens, i) && takesPassword(root, memo);
      return taken ? `the body of every request, the one with the password that ${taken} takes too,` : null;
    };
    if (/^(?:req|request|ctx\.request)\.body$/.test(name)) return body(null);
    if (chain.length > 1) return null;
    holds ??= carryNames(tokens);
    if (holds.env.has(last)) return name;
    if (linkHanded(tokens, i, last)) return `the link in ${last}`;
    const h = heldAt(tokens, holds.bound, last, i);
    if (h ? h.body : last === 'body' && takenOut(tokens, last, i)) return body(last);
    return h?.what ?? (last === 'headers' && takenOut(tokens, last, i) ? "the request's headers" : null);
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !LOG_METHOD.test(t.value) || !isPunct(tokens[i - 1], '.') || !isPunct(tokens[i + 1], '(') || !LOG_OWNER.test(tokens[i - 2]?.value ?? '')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    let what = null;
    let unsure = null;
    let shownOnly = null;
    for (const [a, b] of parts(tokens, i + 1, close)) {
      const arg = flat(tokens, a, b);
      for (let k = 0; k < arg.length && !what; k++) {
        const x = arg[k];
        if (x.type !== 'name') continue;
        // Inside a masking call, or only tested: skip.
        let masked = false;
        let by = null;
        let into = null;
        let depth = 0;
        for (let q = k - 1; q >= 0; q--) {
          if (isPunct(arg[q], ')')) depth++;
          else if (isPunct(arg[q], '(')) { if (depth === 0) { const callee = arg[q - 1]; if (callee?.type === 'name') { if (callee.value === 'Boolean' || hides(tokens, callee.value)) masked = true; else if (MASK.test(callee.value)) by ??= callee.value; else if (!REWRITES.test(callee.value)) into = callee.value; } } else depth--; }
        }
        if (isPunct(arg[k - 1], '!')) masked = true;
        if (masked) { if (SECRET_NAME.test(x.value)) shownOnly ??= x; continue; }
        let end = k;
        const optional = () => isPunct(arg[end + 1], '?.') && isPunct(arg[end + 2], '[') && arg[end + 3]?.type === 'str' && isPunct(arg[end + 4], ']');
        while (isPunct(arg[end + 1], '.') || isPunct(arg[end + 1], '?.') || (isPunct(arg[end + 1], '[') && arg[end + 2]?.type === 'str' && isPunct(arg[end + 3], ']'))) end += optional() ? 4 : isPunct(arg[end + 1], '[') ? 3 : 2;
        if (isPunct(arg[end + 1], '?')) { k = end; continue; }
        const chain = arg.slice(k, end + 1).filter((y) => y.type === 'name' || y.type === 'str').map((y) => y.value);
        if (isPunct(arg[k - 1], '.') || isPunct(arg[k - 1], '?.')) continue;
        const last = chain.at(-1);
        const before = arg[k - 1];
        if (isPunct(before, '!') || TESTED.test(arg[end + 1]?.value ?? '') || (before?.type === 'punct' && /^[!=]==?$/.test(before.value)) || isName(before, 'typeof')) { k = end; continue; }
        if (by) { if (SECRET_NAME.test(last) || chain.includes('headers')) unsure ??= { what: chain.join('.'), why: MASKED }; k = end; continue; }
        if (/^(?:req|request)$/.test(chain[0]) && chain.length === 2 && ['headers', 'cookies', 'session'].includes(chain[1]) && !isPunct(arg[end + 1], '(')) what = `the request's ${chain[1]}`;
        else if (chain.includes('headers') && /^(?:authorization|cookie|x-api-key|proxy-authorization)$/i.test(last)) what = `the ${last} header`;
        else if (/^(?:get|header)$/.test(last) && /^(?:req|request|headers?|c|ctx)$/.test(chain.at(-2) ?? '') && isPunct(arg[end + 1], '(') && arg[end + 2]?.type === 'str' && /^(?:authorization|cookie|x-api-key)$/i.test(arg[end + 2].value) && !TESTED.test(arg[end + 4]?.value ?? '') && !isPunct(arg[end + 4], '?')) what = `the ${arg[end + 2].value} header`;
        else if (SECRET_NAME.test(last) && !(chain.length === 1 && isPunct(arg[k + 1], ':'))) {
          const name = chain.join('.');
          // let pass = 0: a count of what went well, unless another pass stands in the same file.
          const number = last === 'pass' && chain.length === 1 && tokens.find((y, q) => isName(y, 'pass') && (isPunct(tokens[q + 1], '=') && tokens[q + 2]?.type === 'num' || isPunct(tokens[q + 1], '++')));
          const masks = k <= 2 && String(arg[0]?.value ?? '').startsWith('::add-mask::');
          // Beside a count of the others, pass is a count too.
          const counted = last === 'pass' && arg.some((y) => y.type === 'name' && /^(?:fail|total|count)/i.test(y.value));
          const why = masks ? "::add-mask:: is GitHub's way to take a value out of the log of a build, and whether this runs there was not seen" : counted ? COUNTED : number ? 'pass is a number that is counted up elsewhere in this file, and whether it is the same one was not followed' : into ? `it is handed to ${into}, and what that gives back to be logged was not followed`
            : SESSION.test(last) && !fromSignIn(text, name) ? MAY_BE_A_RECORD
            : refused(tokens, i, last) ? 'the check around this line has just refused it, so it opens nothing here, though it may be an old one or one that was mistyped'
            : null;
          if (why) unsure ??= { what: name, why }; else what = name;
        }
        else if (!into && !isPunct(arg[end + 1], '(') && !isPunct(arg[end + 1], '[') && !(chain.length === 1 && isPunct(arg[k + 1], ':'))) {
          what = carried(chain, i);
          if (what && chain.length === 1 && madeToBeRead(tokens, i, last)) { unsure ??= { what, why: 'it is made at the top of this file, which does nothing with it but write it out, as a command that makes a secret for somebody to copy does' }; what = null; }
        }
        k = end;
      }
      if (what) break;
    }
    if (!what && !unsure) { if (shownOnly) proved({ check: 'secret-in-log', file, line: t.line }, 'only whether it is there is written', { file, line: shownOnly.line }); continue; }
    const dev = onlyInDevelopment(tokens, i);
    if (dev?.proof && proved({ check: 'secret-in-log', file, line: t.line }, IN_DEVELOPMENT, { file, line: dev.line })) continue;
    let person = what ? null : unsure.why;
    const sign = dev ? 'a name in the condition around it says development, and where that name gets its value was not followed' : [MASKED, COUNTED].includes(person) ? person : null;
    what ??= unsure.what;
    if (COMMAND.test(file)) person ??= 'it is written to the screen of whoever runs this command, and whether it is ever run where the output is kept, as in CI, was not seen';
    else if (inBrowser && isName(tokens[i - 2], 'console')) person ??= "it is written to the console of the visitor's own browser, and whether a tool here collects that console was not seen";
    const spoken = /^the |^its /.test(what) ? what : `\`${what}\``;
    push('secret-in-log', file, { line: t.line, column: t.column }, {
      seen: `${file}:${t.line} writes ${spoken} to ${COMMAND.test(file) || inBrowser ? 'the console' : 'the log'}.`,
      fault: `${file}:${t.line} writes ${what} to the log. Logs are kept longer and read by more people and tools than the systems they record; a token, password or session id in them works for whoever reads it. Log that one was present, masked, never its value.`,
      open: NAMED_SECRET,
      harm: 'If it opens anything, and others can read where that is kept, it is a problem: log that it was present, or a masked form.',
    },
      "Log a masked form instead (a helper such as mask = (v) => (v ? '[present]' : '-')), or configure the logger to redact the field (pino: redact: ['req.headers.authorization', 'req.headers.cookie']).", 'static', null, person, sign);
  }
}

const WATCHER = /^nodemon$/;
const WATCHES = 'a watcher starts the server again when a file changes, and turns no development mode on by itself';
const RUNS_DEV = /\b(?:npm|yarn|pnpm|bun)["',\s]+(?:run["',\s]+)?dev\b/;
const RUNS_START = /\b(?:npm|yarn|pnpm|bun)["',\s]+(?:run["',\s]+)?start\b/;
const plain = (line) => line.replace(/["\[\],]/g, ' ');

// The lines of a Dockerfile that say how its image runs: the last ENV
// NODE_ENV, CMD and ENTRYPOINT of the last stage and the stages it is built
// from. What another stage says is not in the image a plain build makes.
function saidLast(lines) {
  const stages = [];
  lines.forEach((l, i) => {
    const from = l.match(/^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i);
    if (from) stages.push({ of: from[1].toLowerCase(), name: from[2]?.toLowerCase(), at: i, says: {} });
    const key = /^\s*ENV\s+(?:\S+=\S*\s+)*NODE_ENV[\s=]/i.test(l) ? 'mode' : l.match(/^\s*(CMD|ENTRYPOINT)\b/i)?.[1].toLowerCase();
    if (key) (stages.at(-1) ?? (stages.push({ says: {} }), stages.at(-1))).says[key] = i;
  });
  let says = {};
  for (let k = stages.length - 1; k >= 0;) {
    says = { ...stages[k].says, ...says };
    const { of } = stages[k];
    k = stages.findLastIndex((s, n) => n < k && s.name && s.name === of);
  }
  return Object.values(says).sort((x, y) => x - y);
}

// What the compose files do with a Dockerfile: whether one keeps the source
// mounted over the image, as only development does, and which files build it.
function composed(root, dockerfile) {
  const out = { mounted: null, by: [] };
  const at = (dir, p) => posix.normalize(posix.join(dir, p)).replace(/\/$/, '');
  for (const file of walk(root, (n) => COMPOSE.test(n)).filter(outside)) {
    let value = null;
    try { value = parseYaml(decode(readFileSync(join(root, file))), { tags: ['reset', 'override'] }).value; } catch { continue; }
    const text = (node) => (node?.kind === 'scalar' && !node.empty ? node.value : null);
    for (const s of get(value, 'services')?.value.entries ?? []) {
      const build = get(s.value, 'build')?.value;
      const context = build && at(posix.dirname(file), text(build) ?? text(get(build, 'context')?.value) ?? '.');
      if (!build || at(context, text(get(build, 'dockerfile')?.value) ?? 'Dockerfile') !== dockerfile) continue;
      out.by.push(file);
      const mounts = get(s.value, 'volumes')?.value;
      const own = (mounts?.kind === 'seq' ? mounts.items : []).map((v) => text(v)?.match(/^(\.{1,2}(?:\/[^:]*)?):\//)?.[1] ?? text(get(v, 'source')?.value)).filter((v) => v?.startsWith('.'));
      const folder = posix.dirname(dockerfile);
      if (own.some((v) => [context, folder, `${folder}/src`, `${context}/src`].map((d) => posix.normalize(d)).includes(at(posix.dirname(file), v)))) out.mounted = file;
    }
  }
  return out;
}

const DEV_NAME = /[.-](?:dev|development|local)(?:[.-]|$)/i;
const OPEN = /\bMIT License\b|\bApache License\b|\bGENERAL PUBLIC LICENSE\b|\bMozilla Public License\b|\bISC License\b|Permission is hereby granted, free of charge|Redistribution and use in source and binary forms/i;
// npm init writes ISC for everyone, so alone it says nothing.
const OPEN_ID = /^\(?(?:MIT|Apache-2\.0|A?GPL-|LGPL-|MPL-2\.0|BSD-|Unlicense|0BSD)/i;
function openLicence(root, dir) {
  for (let d = dir; ; d = posix.dirname(d)) {
    for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'COPYING']) try { if (OPEN.test(decode(readFileSync(join(root, d, f))))) return posix.join(d, f); } catch {}
    try { if (OPEN_ID.test(JSON.parse(decode(readFileSync(join(root, d, 'package.json')))).license ?? '')) return posix.join(d, 'package.json'); } catch {}
    if (d === '.' || d === '/') return null;
  }
}

// A development server that builds pages shows their source. One that answers JSON has none to show.
const servesPages = (deps) => ['next', 'vite', 'nuxt', 'react-scripts', 'astro', '@sveltejs/kit', '@remix-run/dev', '@angular/cli', 'gatsby', 'webpack-dev-server'].some((d) => Object.hasOwn(deps, d));

function debugConfig(root, push, gaps) {
  const files = walk(root, (n) => n === 'package.json' || n === 'Procfile' || /^Dockerfile(?:\..+)?$/.test(n) || /^(?:vite|next)\.config\.(?:[cm]?js|ts)$/.test(n)).filter(outside);
  const said = push;
  push = (check, file, loc, message, note, detection, doubt, person) => said(check, file, loc, message, note, detection, doubt, person, isAside(file) ? 'it stands in a test, a fixture or a tool that the repository carries, and whether anything is served from there was not seen' : null);
  const read = (f) => { try { return decode(readFileSync(join(root, f))); } catch { return ''; } };
  const scriptsAt = (dir) => { for (let d = dir; ; d = posix.dirname(d)) { try { return JSON.parse(read(posix.join(d, 'package.json'))).scripts ?? {}; } catch {} if (d === '.' || d === '/') return {}; } };
  const depsAt = (dir) => { for (let d = dir; ; d = posix.dirname(d)) { try { const p = JSON.parse(read(posix.join(d, 'package.json'))); return { ...p.dependencies, ...p.devDependencies }; } catch {} if (d === '.' || d === '/') return {}; } };
  const startIsRun = (dir) => files.some((f) => posix.dirname(f) === dir && (posix.basename(f) === 'Procfile' ? /^web\s*:.*/m.test(read(f)) && RUNS_START.test(read(f).match(/^web\s*:.*/m)[0]) : /^Dockerfile/.test(posix.basename(f)) && saidLast(read(f).split('\n')).some((i) => RUNS_START.test(read(f).split('\n')[i]))));
  const publicMaps = (file) => { const by = openLicence(root, posix.dirname(file)); return by ? `${by} gives the project an open licence, and maps show nothing new where the source is public` : null; };
  for (const file of files) perFile(gaps, file, () => {
    if (!within(root, join(root, file))) return;
    const text = decode(readFileSync(join(root, file)));
    const lines = text.split('\n');
    const base = posix.basename(file);
    const lineOf = (re) => { const i = lines.findIndex((l) => re.test(l)); return i < 0 ? 1 : i + 1; };
    if (base === 'package.json') {
      const pkg = JSON.parse(text);
      const start = pkg.scripts?.start;
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      const dev = typeof start === 'string' ? start.match(DEV_START)?.[0].trim() : null;
      const siteOnly = /^vite$|^vite\s+(?:dev|serve)$/.test(dev ?? '') && /\bvite\s+build\b/.test(pkg.scripts.build ?? '') && !startIsRun(posix.dirname(file));
      const unsure = !dev ? null : siteOnly ? 'the site is what the build script writes, and nothing that was read runs start where it is served' : WATCHER.test(dev) ? WATCHES : null;
      const forProduction = (() => {
        const dir = posix.dirname(file);
        const [name] = Object.entries(pkg.scripts ?? {}).find(([k, v]) => k !== 'start' && /prod/i.test(k) && !/build|test|lint|migrat|deploy|install/i.test(k) && typeof v === 'string' && !DEV_START.test(v)) ?? [];
        if (!name) return null;
        const runs = new RegExp(`\\b(?:npm|yarn|pnpm|bun)["',\\s]+(?:run["',\\s]+)?${name.replace(/[^\w-]/g, '\\$&')}(?![\\w:-])`);
        const by = files.filter((f) => posix.dirname(f) === dir && /^Dockerfile$/.test(posix.basename(f))).flatMap((f) => saidLast(read(f).split('\n')).flatMap((i) => { const ls = read(f).split('\n'); let k = i; while (/\\\s*$/.test(ls[k] ?? '') && !runs.test(ls[k])) k++; return runs.test(ls[k] ?? '') ? [`${f}:${k + 1}`] : []; }))[0];
        return { name, line: lineOf(new RegExp(`"${name.replace(/[^\w-]/g, '\\$&')}"\\s*:`)), by };
      })();
      if (/^vite\s+preview\b/.test(start ?? '')) proved({ check: 'debug-mode', file, line: lineOf(/"start"\s*:/) }, 'vite preview serves what was built, and is not the development server', { file, line: lineOf(/"start"\s*:/) });
      if (dev) push('debug-mode', file, { line: lineOf(/"start"\s*:/) }, `${file}: the start script ${unsure === WATCHES ? 'starts the app under a watcher' : 'runs in development mode'} (${start.match(DEV_START)[0].trim()}), and start is what hosts run in production unless told otherwise. ${unsure === WATCHES ? 'A watcher is made for the developer who changes the files, and does no work on a server' : servesPages(deps) ? 'A development server shows stack traces and source to the browser, and skips production optimisations' : 'Libraries that look at NODE_ENV then act as in development, where error answers often say more'}. ${forProduction ? `The script ${forProduction.name} (line ${forProduction.line}) is by its name the one for production${forProduction.by ? `, and ${forProduction.by} runs it` : ''}: see that the place it is hosted runs that one and not start` : 'Start the production build (NODE_ENV=production, next start, node on the built server)'}.`, 'Set start to the production command (NODE_ENV=production node server.js, next start, vite preview is not a server either) and keep the development one under dev.', 'config', unsure);
      if (deps['react-scripts'] && typeof pkg.scripts?.build === 'string' && !/GENERATE_SOURCEMAP=false/.test(pkg.scripts.build)) {
        const dir = posix.dirname(file) === '.' ? '' : `${posix.dirname(file)}/`;
        const envs = walk(root, (n) => /^\.env(?:\.production)?$/.test(n)).filter((f) => f.startsWith(dir) && !f.slice(dir.length).includes('/'));
        const off = envs.some((f) => /^\s*GENERATE_SOURCEMAP\s*=\s*false\b/m.test(decode(readFileSync(join(root, f)))));
        if (!off) push('debug-mode', file, { line: lineOf(/"build"\s*:/) }, `${file}: a Create React App build writes source maps by default, with the original source inside, and serves them with the app. Set GENERATE_SOURCEMAP=false for the build unless the source is public.`, "Prefix the build script with GENERATE_SOURCEMAP=false (or set it in .env.production); upload maps to an error tracker if you need them.", 'config', publicMaps(file));
      }
      return;
    }
    if (base === 'Procfile') {
      const i = lines.findIndex((l) => /^web\s*:/.test(l) && (DEV_START.test(l.replace(/^web\s*:\s*/, '')) || /\b(?:npm|yarn|pnpm)\s+(?:run\s+)?dev\b/.test(l)));
      if (i >= 0) push('debug-mode', file, { line: i + 1 }, `${file}:${i + 1}: the web process runs the development command (${(lines[i].match(/\b(?:npm|yarn|pnpm)\s+(?:run\s+)?dev\b/) ?? lines[i].replace(/^web\s*:\s*/, '').match(DEV_START))[0].trim()}), and web is the process that a host serves the site from. Run the production build there.`, 'Point web at the production start command.', 'config');
      return;
    }
    if (base.startsWith('Dockerfile')) {
      const i = saidLast(lines).find((k) => ((l) => (/^\s*ENV\s+NODE_ENV[\s=]+(?:development|dev)\b/i.test(l)) || (/^\s*(?:CMD|ENTRYPOINT)\b/i.test(l) && (/\b(?:npm|yarn|pnpm)["',\s]+(?:run["',\s]+)?dev\b/.test(l) || DEV_START.test(plain(l)))))(lines[k])) ?? -1;
      const runs = (l) => /^\s*ENV\s+NODE_ENV[\s=]+(?:development|dev)\b/i.test(l) || /^\s*(?:CMD|ENTRYPOINT)\b/i.test(l) && (/\b(?:npm|yarn|pnpm|bun)["',\s]+(?:run["',\s]+)?dev\b/.test(l) || DEV_START.test(plain(l)));
      if (i < 0) { for (const [k, l] of lines.entries()) if (runs(l)) proved({ check: 'debug-mode', file, line: k + 1 }, 'the image is made of a later stage, which sets this otherwise or is not built on it', { file, line: lines.findLastIndex((q) => /^\s*FROM\b/i.test(q)) + 1 }); return; }
      const dir = posix.dirname(file);
      const beside = files.filter((f) => f !== file && posix.dirname(f) === dir && /^Dockerfile/.test(posix.basename(f)) && !DEV_NAME.test(posix.basename(f)));
      const { mounted, by } = composed(root, posix.normalize(file));
      const script = /NODE_ENV/i.test(lines[i]) || !RUNS_DEV.test(lines[i]) ? null : scriptsAt(dir).dev;
      const started = script ?? lines[i].match(DEV_START)?.[0] ?? '';
      const unsure = DEV_NAME.test(base) ? `${base} is by its name the image for development${beside.length ? `, and ${beside[0]} is beside it` : ''}`
        : beside.some((f) => /prod/i.test(posix.basename(f))) ? `${beside.find((f) => /prod/i.test(posix.basename(f)))} is beside it, and this one may be for development alone`
          : mounted ? `${mounted} mounts the source over this image, as is done for development, and whether it is deployed too was not seen`
            : by.length && by.every((f) => DEV_NAME.test(posix.basename(f))) ? `only ${by[0]} builds it, and whether it is deployed too was not seen`
              : /\bnodemon\b/.test(started) && !DEV_START.test(started.replace(/\bnodemon\b/g, '')) ? WATCHES : null;
      push('debug-mode', file, { line: i + 1 }, `${file}:${i + 1}: the image ${unsure === WATCHES ? 'starts the app by its development command' : 'runs in development mode'} (${(lines[i].match(/NODE_ENV[\s=]+\w+/i) ?? lines[i].replace(/["\[\],]/g, ' ').match(DEV_START) ?? lines[i].replace(/["',\[\]\s]+/g, ' ').match(/\b(?:npm|yarn|pnpm)\s+(?:run\s+)?dev\b/) ?? ['a development command'])[0].trim()}). ${unsure === WATCHES ? 'A watcher is made for the developer who changes the files, and does no work in an image' : servesPages(depsAt(dir)) ? 'A development server shows stack traces and source to the browser' : 'Libraries that look at NODE_ENV then act as in development, where error answers often say more'}. Build and start the production server in the image.`, 'Set ENV NODE_ENV=production and CMD the production start command.', 'config', unsure);
      return;
    }
    let tokens;
    try { tokens = tokenize(text); } catch { return; }
    for (let i = 0; i + 2 < tokens.length; i++) {
      const vite = base.startsWith('vite') && isName(tokens[i], 'sourcemap') && isPunct(tokens[i + 1], ':') && (isName(tokens[i + 2], 'true') || (tokens[i + 2].type === 'str' && tokens[i + 2].value === 'inline'));
      const next = base.startsWith('next') && isName(tokens[i], 'productionBrowserSourceMaps') && isPunct(tokens[i + 1], ':') && isName(tokens[i + 2], 'true');
      if (!vite && !next) continue;
      push('debug-mode', file, { line: tokens[i].line, column: tokens[i].column }, `${file}:${tokens[i].line} turns on source maps for the production build${vite ? ' (build.sourcemap)' : ' (productionBrowserSourceMaps)'}: the maps are served with the app, and their sourcesContent is the original source, comments included. Turn them off unless the source is public; upload them to an error tracker instead.`, `Set ${vite ? "sourcemap to false (or 'hidden', and keep the .map files off the server)" : 'productionBrowserSourceMaps to false'}.`, 'config', vite && tokens.some((t, k) => isName(t, 'lib') && isPunct(tokens[k + 1], ':') && isPunct(tokens[k + 2], '{')) ? 'this builds a library, which other projects take in and no site serves as it is' : publicMaps(file));
    }
  });
}
