// blocking-work (OVL-12, OVL-13; fixture L09): synchronous I/O and CPU-heavy
// synchronous calls in code a request handler reaches. While one runs, the
// process serves no other request. Static: reads source, runs nothing.
//
// Reported, from Node's list of synchronous APIs a server should not use
// (S37) and bcrypt's README (S38):
//   - node:crypto pbkdf2Sync, scryptSync, generateKeyPairSync,
//     generatePrimeSync, randomFillSync, and randomBytes with no callback,
//     unless its size is a literal of at most 1024 bytes;
//   - node:zlib, every *Sync function;
//   - node:fs, every *Sync function;
//   - node:child_process execSync, execFileSync and spawnSync;
//   - bcrypt (the native package) hashSync and compareSync;
//   - bcryptjs hash, compare, hashSync and compareSync at a cost of 10 or
//     more, asynchronous forms included: bcryptjs is pure JavaScript, so its
//     asynchronous form does the same work on the request thread, in slices
//     of up to 100 ms (bcryptjs 3.0.3, MAX_EXECUTION_TIME; measured by the
//     L09 trace). The cost is the rounds argument, a genSalt(N) call (10
//     when N is left out) or a literal salt, through a const. compare reads
//     its cost from the stored hash: the cost of the hashes the project
//     stores under the same name (compare(p, user.legacyHash) and
//     legacyHash = hash(p, 12)), or else the highest cost it hashes with.
//     A cost that cannot be found is info. Fixes are guided only.
//   - a regular expression whose matching time grows faster than its input
//     (lib/regex.js: a repeat inside a repeat, alternatives that match the
//     same text under a repeat, two repeats over the same characters side
//     by side, a pattern that starts with a repeat and may start anywhere),
//     applied to request input through test, exec, match, matchAll,
//     replace, replaceAll, search or split. The pattern is a literal, a
//     const that holds one, or new RegExp of a string literal. A pattern
//     whose time is a power of the input's length is not reported when the
//     input is cut first to a length it is quick on (REGEX_SAFE_LENGTH
//     characters for the square, fewer for a higher power: safeLength), by
//     slice or substring from 0 or by an earlier `if (x.length > N)` that
//     returns or throws; a cut does not clear an exponential one, which a
//     few dozen characters make slow.
//     The guided fix also names a linear-time engine where one can run the
//     pattern (engineNote): RE2, which has no lookaheads, lookbehinds or
//     backreferences, and V8's experimental non-backtracking engine, a flag
//     on node's command line for the whole process. A pattern RE2 cannot
//     run is told so, and keeps the rewrite or the length limit as its fix.
//     Both claims are held to the engines in scripts/unit-test.js.
//   - a pattern built at run time, new RegExp(...) or RegExp(...), whose
//     source holds request input that was not escaped first: whoever sends
//     the request writes part of the pattern (axios's cookie reader before
//     1.16.0, GHSA-hfxv-24rg-xrqf). Escaped means RegExp.escape,
//     escape-string-regexp, lodash's escapeRegExp, a replace whose
//     replacement is '\\$&', a function of the project's that returns one of
//     those, or Number, parseInt and parseFloat. Reported whatever text the
//     pattern is matched against, since a few dozen characters of any text
//     are enough. The fix names RegExp.escape when the project's Node has
//     it (24 and later; read from package.json's engines, .nvmrc or
//     .node-version), and escape-string-regexp otherwise.
//     Guided only. Kerckhoffs owns the attacker's side of the same line.
// Only code a request handler reaches is judged. With no request handler
// found, nothing is reported: synchronous calls are ordinary in scripts and
// command-line tools, and the run data says so.
//
// Fixes are auto when the call sits directly in an async function and goes
// through the module's default or namespace import: the asynchronous form,
// awaited (crypto and zlib through their callbacks, bcrypt's promise,
// fs.promises). Otherwise guided: a named import, existsSync and other fs
// calls with no promise form, child_process, or a call in a function that
// is not async; the guided fix names the import too.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ts, build, position, relOf } from '../lib/program.js';
import { unwrap, origin, symbolAt, functionName } from '../lib/resolve.js';
import { functionOf } from '../lib/handlers.js';
import { readSources } from '../lib/sources.js';
import { repeated } from '../lib/doubt.js';
import { perFile } from '../lib/isolate.js';
import { findHandlers } from '../lib/handlers.js';
import { databases, prismaFacts } from '../lib/db.js';
import { indexCalls, tracer } from '../lib/trace.js';
import { superLinear, MAX_PATTERN } from '../lib/regex.js';
import { leftOut } from '../lib/left-out.js';
import { finding, fingerprint } from '../core/finding.js';

export const CHECK = 'blocking-work';
const SMALL_RANDOM = 1024;
// A quadratic pattern on 10,000 characters holds the thread about 40 ms
// (Node 26.13.1, docs/numbers.md); on 100,000, about 4 s.
export const REGEX_SAFE_LENGTH = 10000;
// The same budget at a higher power: n^k is what 10,000^2 is at
// n = 10,000^(2/k), which is 464 characters for a cubic pattern.
export const safeLength = (degree) => Math.floor(REGEX_SAFE_LENGTH ** (2 / degree));
const COUNT = { 2: 'two', 3: 'three', 4: 'four' };
const POWER = { 2: 'square', 3: 'cube' };
// docs/numbers.md, Regular expressions.
const MEASURED = { 2: 'about 4 s on 100,000 characters', 3: 'about 1.3 s on 2,000 characters and 10 s on 4,000' };
// Node 24.0.0 (V8 13.6) is the first with RegExp.escape.
const REGEXP_ESCAPE_NODE = 24;
const ESCAPERS = { 'escape-string-regexp': 'default', 'lodash': 'escapeRegExp', 'lodash-es': 'escapeRegExp', 'lodash.escaperegexp': 'default', 'lodash/escapeRegExp': 'default', 'lodash/escapeRegExp.js': 'default' };
const DIGITS_ONLY = new Set(['Number', 'parseInt', 'parseFloat']);
const USES = { lookahead: 'a lookahead', lookbehind: 'a lookbehind', backreference: 'a backreference' };
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);

// Why RE2 would not run the pattern as it is written, as phrases; none when
// it would. scripts/unit-test.js compiles each pattern on RE2 (the re2
// package, a devDependency) and holds this to what RE2 does.
export function re2Stops(slow) {
  const uses = slow.uses ?? [];
  const missing = uses.filter((u) => u in USES);
  return [
    ...(missing.length ? [`it has no lookaheads, lookbehinds or backreferences, and the pattern uses ${list(missing.map((u) => USES[u]))}`] : []),
    ...(uses.includes('repeat-1000') ? ['it takes no repeat count over 1,000, counts inside counts multiplied'] : []),
    ...(uses.includes('empty-class') ? ['it refuses an empty character class, [] or [^]'] : []),
    ...(uses.includes('letter-escape') ? ['it refuses, or reads as something else, a backslash before a letter that JavaScript reads as the letter'] : []),
  ];
}
// What keeps V8's non-backtracking engine from taking the pattern over,
// measured on Node 26.13.1 (docs/numbers.md).
export function v8Stops(slow, flags) {
  const uses = slow.uses ?? [];
  return [
    ...(/i/.test(flags) ? ['its i flag'] : []),
    ...(/[uv]/.test(flags) ? [`its ${/u/.test(flags) ? 'u' : 'v'} flag`] : []),
    ...uses.filter((u) => u === 'lookahead' || u === 'backreference').map((u) => USES[u]),
    ...(uses.includes('repeat-16') || uses.includes('repeat-1000') ? ['a repeat count over 16'] : []),
  ];
}

// What a linear-time engine would do for one pattern, for the guided fix.
export function engineNote(slow, flags) {
  const cut = slow.growth === 'exponential' ? 'the rewrite is the fix' : 'the rewrite or the length limit is the fix';
  const no = re2Stops(slow);
  const re2 = no.length
    ? `RE2 (the re2 package on npm), whose matching time is linear in the input, cannot run this pattern as it is written: ${no.join('; ')}`
    : 'Or keep the pattern and run it on an engine whose matching time is linear in the input. RE2 (the re2 package on npm, a native addon) runs this one: it has no lookaheads, lookbehinds or backreferences, none of which the pattern uses, and it always matches in Unicode mode, so compare its results on your own inputs first';
  const stops = v8Stops(slow, flags);
  const v8 = stops.length
    ? `V8's experimental non-backtracking engine does not take this pattern over${no.length ? ' either' : ''} (${list(stops)})${no.length ? `, so ${cut}` : ''}`
    : `${no.length ? `V8's own non-backtracking engine can take it over, but it` : `V8's own non-backtracking engine`} is experimental and is set for the whole process by a flag on node's command line, which NODE_OPTIONS does not accept: with --enable-experimental-regexp-engine-on-excessive-backtracks a match moves to it after 50,000 backtracks${no.length ? `. Short of that, ${cut}` : ''}`;
  return `${re2}. ${v8}.`;
}

// The lowest Node major the project says it runs on: { major, from, text }
// or null. Only what the project wrote is read; nothing is run.
export function nodeOf(root) {
  const read = (name) => { try { return existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : null; } catch { return null; } };
  const sources = [];
  try { const range = JSON.parse(read('package.json') ?? '{}')?.engines?.node; if (typeof range === 'string') sources.push(['package.json', range.trim()]); } catch { /* not JSON: the next source */ }
  for (const name of ['.nvmrc', '.node-version']) { const text = read(name)?.trim(); if (text) sources.push([name, text]); }
  for (const [from, text] of sources) {
    if (text.length > 100 || /^\s*</.test(text)) continue;
    const majors = [...text.matchAll(/(?<![\d.])(\d+)(?:\.[\dx*]+)*/g)].map((m) => Number(m[1]));
    if (majors.length) return { major: Math.min(...majors), from, text };
  }
  return null;
}
const escapeAdvice = (node) => (!node
  ? `RegExp.escape(value) on Node ${REGEXP_ESCAPE_NODE} or later, or the escape-string-regexp package on an older one (the project names no Node version)`
  : node.major >= REGEXP_ESCAPE_NODE
    ? `RegExp.escape(value), which this project's Node has (${node.from} asks for ${node.text}; Node ${REGEXP_ESCAPE_NODE} is the first with it)`
    : `the escape-string-regexp package (${node.from} allows Node ${node.major}, which has no RegExp.escape; Node ${REGEXP_ESCAPE_NODE} is the first with it)`);

const REGEX_ON_PATTERN = new Set(['test', 'exec']);
const REGEX_ON_STRING = new Set(['match', 'matchAll', 'replace', 'replaceAll', 'search', 'split']);

const CRYPTO = { pbkdf2Sync: 'pbkdf2', scryptSync: 'scrypt', generateKeyPairSync: 'generateKeyPair', generatePrimeSync: 'generatePrime', randomFillSync: 'randomFill', randomBytes: 'randomBytes' };
const CHILD = new Set(['execSync', 'execFileSync', 'spawnSync']);
const BCRYPT = { hashSync: 'hash', compareSync: 'compare' };
const BCRYPTJS = new Set(['hash', 'compare', 'hashSync', 'compareSync']);
const BCRYPTJS_COST = 10;
const BCRYPTJS_DEFAULT = 10;
const FS_PROMISES = new Set(['readFile', 'writeFile', 'appendFile', 'readdir', 'stat', 'lstat', 'mkdir', 'mkdtemp', 'unlink', 'rm', 'rmdir', 'copyFile', 'cp', 'rename', 'access', 'realpath', 'readlink', 'chmod', 'utimes', 'truncate', 'symlink', 'link']);
const WHY = {
  pbkdf2Sync: 'key derivation is slow by design, and the synchronous form runs on the request thread',
  scryptSync: 'key derivation is slow by design, and the synchronous form runs on the request thread',
  generateKeyPairSync: 'generating a key pair takes a long time, on the request thread',
  generatePrimeSync: 'searching for a prime takes a long time, on the request thread',
  randomFillSync: 'it fills the whole buffer on the request thread',
  randomBytes: 'without a callback, it makes every byte on the request thread',
  compress: 'it compresses the whole input on the request thread',
  decompress: 'it decompresses the whole input on the request thread, and its size is the sender\'s to choose',
  fs: 'it waits on the disk on the request thread',
  child_process: 'it waits for the whole child process on the request thread',
  bcrypt: 'bcrypt is slow by design, and the synchronous form runs on the request thread',
};
const GUIDED_NOTE = {
  crypto: 'Use the callback form, which runs on the worker pool (crypto.pbkdf2, crypto.scrypt, ...), promisified and awaited, or move the work to a worker thread (OVL-12).',
  zlib: 'Take the compression off the main thread, one of two ways: the callback or stream form, which runs on the worker pool (zlib.gzip, zlib.createGzip), awaited; or a worker thread (node:worker_threads) that compresses and returns one buffer, which also keeps the output\'s chunks, and the garbage collections they cause, off the main thread for a large input (OVL-12).',
  fs: 'Use node:fs/promises and await it, or read the file once at startup if it does not change (OVL-12). existsSync has no promise form: use fs.promises.access, or open the file and handle ENOENT.',
  child_process: 'Use execFile or spawn, promisified or with their events, so the request thread is free while the child runs (OVL-12).',
  bcrypt: 'Use bcrypt.hash and bcrypt.compare, which return promises, and await them (OVL-12).',
  regex: 'Rewrite the pattern so that no run of characters can be split in more than one way, or cut the input to a length the pattern is quick on before it is matched (where the time is a power of the length only: a cut does not help an exponential one). A fixed text is found with includes or indexOf, and a parser from a library reads an email address or a URL in linear time (OVL-13).',
  bcryptjs: 'Hash off the request thread: Node\'s crypto.scrypt (its callback form runs on the worker pool), the native bcrypt package, or bcryptjs in a worker thread. Existing bcrypt hashes need a migration path: verify a login with the old hash, then re-hash the password with the new scheme and store it, so each account moves over at its next login (OVL-12).',
};

// Calls whose work does not depend on how much a file holds.
const ONE_TOUCH = new Set(['existsSync', 'accessSync', 'statSync', 'lstatSync', 'fstatSync', 'realpathSync', 'readlinkSync', 'mkdirSync', 'mkdtempSync', 'rmdirSync', 'unlinkSync', 'renameSync', 'chmodSync', 'utimesSync', 'openSync', 'closeSync', 'symlinkSync', 'linkSync']);

export function run(root, { handlers: brief = [] } = {}) {
  const node = nodeOf(root);
  const { files, gaps } = readSources(root);
  const cx = { ...build(files), files };
  const rels = [...files.keys()].sort();
  const H = findHandlers(cx, rels, gaps, brief);
  const stats = { files: files.size, handlers: H.handlers.length, calls: 0, skipped: { outsideRequests: 0, smallRandom: 0, noHandlers: 0 }, notes: [...H.notes] };
  const findings = [];
  const { dbCall } = databases(cx, prismaFacts(root, gaps).models);
  const { callers } = indexCalls(cx, rels, gaps);
  const { sizeOf } = tracer(cx, { H, callers, dbCall });
  stats.regexes = 0;

  // A call that matches a pattern against a string: { pattern, input,
  // method } or null.
  function matchOf(call) {
    const callee = unwrap(call.expression);
    if (!ts.isPropertyAccessExpression(callee)) return null;
    const method = callee.name.text;
    if (REGEX_ON_PATTERN.has(method) && call.arguments.length === 1) return { pattern: callee.expression, input: call.arguments[0], method };
    if (REGEX_ON_STRING.has(method) && call.arguments.length >= 1) return { pattern: call.arguments[0], input: callee.expression, method };
    return null;
  }
  // The pattern an expression holds: { source, flags, node } or null; node
  // is where the pattern is written.
  function patternOf(e, depth = 0) {
    e = unwrap(e);
    if (!e) return null;
    if (e.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = e.getText();
      const end = text.lastIndexOf('/');
      return { source: text.slice(1, end), flags: text.slice(end + 1), node: e };
    }
    if ((ts.isNewExpression(e) || ts.isCallExpression(e)) && ts.isIdentifier(e.expression) && e.expression.text === 'RegExp' && !cx.checker.getSymbolAtLocation(e.expression)?.declarations?.length) {
      const [src, fl] = (e.arguments ?? []).map(unwrap);
      if (src && ts.isStringLiteralLike(src) && (!fl || ts.isStringLiteralLike(fl))) return { source: src.text, flags: fl?.text ?? '', node: e };
      return null;
    }
    if (ts.isIdentifier(e) && depth < 2) {
      const d = cx.checker.getSymbolAtLocation(e)?.declarations?.[0];
      if (d && ts.isVariableDeclaration(d) && d.initializer && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const)) return patternOf(d.initializer, depth + 1);
    }
    return null;
  }
  const isRegExp = (e) => (ts.isNewExpression(e) || ts.isCallExpression(e)) && ts.isIdentifier(e.expression) && e.expression.text === 'RegExp' && !cx.checker.getSymbolAtLocation(e.expression)?.declarations?.length;
  const constOf = (e) => {
    const d = ts.isIdentifier(e) ? cx.checker.getSymbolAtLocation(e)?.declarations?.[0] : null;
    return d && ts.isVariableDeclaration(d) && d.initializer && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) ? d.initializer : null;
  };
  // The new RegExp(...) an expression holds whose source is not a literal.
  function builtOf(e, depth = 0) {
    e = unwrap(e);
    if (!e) return null;
    if (isRegExp(e)) { const src = unwrap(e.arguments?.[0]); return src && !ts.isStringLiteralLike(src) ? { node: e, src } : null; }
    const init = depth < 2 ? constOf(e) : null;
    return init ? builtOf(init, depth + 1) : null;
  }
  // The values a pattern's source is put together from.
  function pieces(e, depth = 0, out = []) {
    e = unwrap(e);
    if (!e || depth > 6) return out;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { pieces(e.left, depth + 1, out); pieces(e.right, depth + 1, out); }
    else if (ts.isTemplateExpression(e)) for (const span of e.templateSpans) pieces(span.expression, depth + 1, out);
    else if (ts.isStringLiteralLike(e)) return out;
    else if (constOf(e) && [ts.SyntaxKind.BinaryExpression, ts.SyntaxKind.TemplateExpression].includes(unwrap(constOf(e)).kind)) pieces(constOf(e), depth + 1, out);
    else out.push(e);
    return out;
  }
  function escaped(e, depth = 0) {
    e = unwrap(e);
    if (!e || depth > 4) return false;
    if (constOf(e)) return escaped(constOf(e), depth + 1);
    if (!ts.isCallExpression(e)) return false;
    const callee = unwrap(e.expression);
    if (ts.isPropertyAccessExpression(callee)) {
      const recv = unwrap(callee.expression);
      if (callee.name.text === 'escape' && ts.isIdentifier(recv) && recv.text === 'RegExp' && !cx.checker.getSymbolAtLocation(recv)?.declarations?.length) return true;
      const repl = unwrap(e.arguments[1]);
      if (['replace', 'replaceAll'].includes(callee.name.text) && repl && ts.isStringLiteralLike(repl) && repl.text.includes('\\$&')) return true;
    }
    if (ts.isIdentifier(callee) && DIGITS_ONLY.has(callee.text) && !cx.checker.getSymbolAtLocation(callee)?.declarations?.length) return true;
    const o = origin(cx, callee);
    if (o.k === 'import' && o.path?.length && ESCAPERS[o.module] === o.path.at(-1)) return true;
    const fn = functionOf(cx, callee);
    if (!fn?.body) return false;
    if (!ts.isBlock(fn.body)) return escaped(fn.body, depth + 1);
    const rets = [];
    const visit = (n) => { if (n !== fn.body && ts.isFunctionLike(n)) return; if (ts.isReturnStatement(n) && n.expression) rets.push(n.expression); ts.forEachChild(n, visit); };
    visit(fn.body);
    return rets.length > 0 && rets.every((r) => escaped(r, depth + 1));
  }
  function judgeBuilt(n, m) {
    const built = builtOf(m.pattern);
    if (!built) return;
    stats.regexesBuilt = (stats.regexesBuilt ?? 0) + 1;
    let from = null;
    for (const piece of pieces(built.src)) {
      if (escaped(piece)) continue;
      const size = sizeOf(piece);
      if (size.kind === 'request') { from = size; break; }
    }
    if (!from) { stats.skipped.regexBuiltNotRequestInput = (stats.skipped.regexBuiltNotRequestInput ?? 0) + 1; return; }
    const reach = H.reach(n);
    if (!reach.length) { stats.skipped.outsideRequests++; leftOut('no-handler', n); return; }
    let named;
    for (let f = n.parent; f && !named; f = f.parent) if (ts.isFunctionLike(f)) named = functionName(f);
    const who = named ?? `The ${reach[0].label} handler`;
    const labels = [...new Set(reach.map((h) => h.label))];
    const endpoints = [...new Map(reach.filter((h) => h.endpoint).map((h) => [h.label, h.endpoint])).values()];
    const loc = locationOf(n);
    findings.push({
      keyParts: [`${loc.file}#${loc.symbol ?? '<module>'}`, 'regex.built'],
      locations: [loc], endpoints,
      message: `${who} builds a pattern around request input (${from.text}) with RegExp, unescaped, in code that ${labels.join(' and ')} run${labels.length > 1 ? '' : 's'}: whoever sends the request writes part of the pattern. A repeat inside a repeat in it, such as (a+)+$, makes the match exponential in the text it is run on: each extra character about doubles it, so a few dozen characters hold the thread for seconds. V8 tries every way on the request thread, and while it runs, the process serves no other request (axios's cookie reader before 1.16.0, GHSA-hfxv-24rg-xrqf; OVL-13).`,
      fix: { kind: 'guided', locations: [lineOnly(n), ...(lineOnly(built.node).line !== lineOnly(n).line || built.node.getSourceFile() !== n.getSourceFile() ? [lineOnly(built.node)] : [])], note: `Escape the input before it goes into the pattern, so that it is matched as the text it is: ${escapeAdvice(node)}. Or build no pattern: split the text and compare the pieces, or find a fixed text with includes or indexOf (OVL-13).` },
      blocking: 'regex',
      growth: 'exponential',
      rule: 'OVL-13',
      unresolved: false,
    });
  }
  const literalNumber = (e) => { e = unwrap(e); return e && ts.isNumericLiteral(e) ? Number(e.text.replaceAll('_', '')) : null; };
  // The most characters the input can have where the pattern meets it, as
  // far as a cut written in the code says; null when nothing cuts it.
  function cutOf(input, call) {
    const e = unwrap(input);
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(unwrap(e.expression))) {
      const name = unwrap(e.expression).name.text;
      if (['slice', 'substring', 'substr'].includes(name) && literalNumber(e.arguments[0]) === 0 && literalNumber(e.arguments[1]) !== null) return literalNumber(e.arguments[1]);
      if (['trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'normalize'].includes(name)) return cutOf(unwrap(e.expression).expression, call);
    }
    if (!ts.isIdentifier(e)) return null;
    const d = cx.checker.getSymbolAtLocation(e)?.declarations?.[0];
    if (d && ts.isVariableDeclaration(d) && d.initializer && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const)) {
      const c = cutOf(d.initializer, call);
      if (c !== null) return c;
    }
    const fn = enclosingFunction(call);
    if (!fn?.body || !ts.isBlock(fn.body)) return null;
    for (const st of fn.body.statements) {
      if (st.end > call.getStart()) break;
      if (!ts.isIfStatement(st)) continue;
      const leaves = ts.isBlock(st.thenStatement) ? st.thenStatement.statements.at(-1) : st.thenStatement;
      if (!leaves || !(ts.isReturnStatement(leaves) || ts.isThrowStatement(leaves))) continue;
      let limit = null;
      const visit = (n) => {
        if (ts.isBinaryExpression(n) && [ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken].includes(n.operatorToken.kind)) {
          const l = unwrap(n.left);
          if (ts.isPropertyAccessExpression(l) && l.name.text === 'length' && unwrap(l.expression).getText() === e.text && literalNumber(n.right) !== null) limit = literalNumber(n.right);
        }
        ts.forEachChild(n, visit);
      };
      visit(st.expression);
      if (limit !== null) return limit;
    }
    return null;
  }
  function judgeRegex(n) {
    const m = matchOf(n);
    const p = m && patternOf(m.pattern);
    if (m && !p) judgeBuilt(n, m);
    if (!p) return;
    stats.regexes++;
    if (p.source.length > MAX_PATTERN) { stats.skipped.regexTooLong = (stats.skipped.regexTooLong ?? 0) + 1; return; }
    const slow = superLinear(p.source, p.flags);
    if (!slow) return;
    const from = sizeOf(m.input);
    if (from.kind !== 'request') { stats.skipped.regexNotRequestInput = (stats.skipped.regexNotRequestInput ?? 0) + 1; return; }
    const reach = H.reach(n);
    if (!reach.length) { stats.skipped.outsideRequests++; leftOut('no-handler', n); return; }
    const cut = cutOf(m.input, n);
    if (slow.degree && cut !== null && cut <= safeLength(slow.degree)) { stats.skipped.regexInputCut = (stats.skipped.regexInputCut ?? 0) + 1; return; }
    let named;
    for (let f = n.parent; f && !named; f = f.parent) if (ts.isFunctionLike(f)) named = functionName(f);
    const who = named ?? `The ${reach[0].label} handler`;
    const labels = [...new Set(reach.map((h) => h.label))];
    const endpoints = [...new Map(reach.filter((h) => h.endpoint).map((h) => [h.label, h.endpoint])).values()];
    const loc = locationOf(n);
    const how = {
      nested: `${slow.part} is a repeat inside a repeat, so one run of characters can be split between the two in many ways`,
      alternation: `the alternatives in ${slow.part} match the same text, so each stretch of it can be read in more than one way`,
      adjacent: `${slow.part} puts ${COUNT[slow.repeats] ?? slow.repeats} repeats over the same characters side by side, so one run can be split between them at every position${slow.anywhere ? ', and the pattern may start anywhere, so it does that again from every starting position' : ''}`,
      unanchored: `the pattern starts with the repeat ${slow.part} and may start anywhere, so when the rest refuses it starts again one character later, over the same run`,
    }[slow.shape];
    const scale = slow.growth === 'exponential'
      ? 'each extra character about doubles it, so a few dozen characters hold the thread for seconds'
      : `it grows with the ${POWER[slow.degree] ?? `power ${slow.degree}`} of the input's length: ${MEASURED[slow.degree] ?? 'a few hundred characters hold the thread for seconds'}${cut !== null ? `, and the input is cut at ${cut}, which is not short enough` : ''}`;
    findings.push({
      keyParts: [`${loc.file}#${loc.symbol ?? '<module>'}`, `regex.${slow.shape}`],
      locations: [loc], endpoints,
      message: `${who} matches request input (${from.text}) against /${p.source}/${p.flags} in code that ${labels.join(' and ')} run${labels.length > 1 ? '' : 's'}: ${how}. When the match fails, V8 tries them all on the request thread, and the time is ${slow.growth}: ${scale}. While it runs, the process serves no other request (Node.js, "Don't Block the Event Loop"; OVL-13).`,
      fix: { kind: 'guided', locations: [lineOnly(n), ...(lineOnly(p.node).line !== lineOnly(n).line || p.node.getSourceFile() !== n.getSourceFile() ? [lineOnly(p.node)] : [])], note: `${GUIDED_NOTE.regex} ${engineNote(slow, p.flags)}` },
      blocking: 'regex',
      growth: slow.growth, degree: slow.degree,
      rule: 'OVL-13',
      unresolved: false,
    });
  }

  // What a call is: { kind, module, name, ns, imp } or null. ns is the
  // default or namespace import's local text (crypto in crypto.pbkdf2Sync).
  function blockingOf(call) {
    const o = origin(cx, call.expression);
    if (o.k !== 'import' || !o.path?.length) return null;
    const module = o.module.replace(/^node:/, '');
    const name = o.path.at(-1);
    const viaNs = o.path.length === 2 && (o.path[0] === 'default' || o.path[0] === '*');
    if (o.path.length > 2 || (o.path.length === 2 && !viaNs)) return null;
    let kind = null;
    if (module === 'crypto' && name in CRYPTO) kind = 'crypto';
    else if (module === 'zlib' && name.endsWith('Sync')) kind = 'zlib';
    else if (module === 'fs' && name.endsWith('Sync')) kind = 'fs';
    else if (module === 'child_process' && CHILD.has(name)) kind = 'child_process';
    else if (module === 'bcrypt' && name in BCRYPT) kind = 'bcrypt';
    else if (module === 'bcryptjs' && BCRYPTJS.has(name)) kind = 'bcryptjs';
    if (!kind) return null;
    const callee = unwrap(call.expression);
    const ns = viaNs && ts.isPropertyAccessExpression(callee) ? callee.expression.getText() : null;
    return { kind, module: o.module, name, ns, imp: importOf(callee) };
  }

  // The import declaration a callee's name comes from, in this file.
  function importOf(callee) {
    const id = ts.isPropertyAccessExpression(callee) ? unwrap(callee.expression) : callee;
    if (!ts.isIdentifier(id)) return null;
    const s = cx.checker.getSymbolAtLocation(id);
    for (const d of s?.declarations ?? []) {
      for (let n = d; n; n = n.parent) {
        if (ts.isImportDeclaration(n)) return n;
        if (ts.isVariableStatement(n)) return n;
        if (ts.isSourceFile(n)) break;
      }
    }
    return null;
  }

  // bcryptjs's cost: the rounds, from a number, a genSalt(N) call or a salt
  // string; null when it cannot be read.
  function costOf(arg, depth = 0) {
    const a = unwrap(arg);
    if (!a) return null;
    if (ts.isNumericLiteral(a)) return Number(a.text.replaceAll('_', ''));
    if (ts.isStringLiteralLike(a)) { const m = /^\$2[abxy]?\$(\d\d)\$/.exec(a.text); return m ? Number(m[1]) : null; }
    if (ts.isAwaitExpression(a)) return costOf(a.expression, depth);
    if (ts.isCallExpression(a)) {
      const o = origin(cx, a.expression);
      if (o.k === 'import' && o.module === 'bcryptjs' && ['genSalt', 'genSaltSync'].includes(o.path?.at(-1))) return a.arguments.length && !ts.isFunctionLike(unwrap(a.arguments[0])) ? costOf(a.arguments[0], depth) : BCRYPTJS_DEFAULT;
      return null;
    }
    if (ts.isIdentifier(a) && depth < 2) {
      const d = cx.checker.getSymbolAtLocation(a)?.declarations?.[0];
      if (d && ts.isVariableDeclaration(d) && d.initializer && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const)) return costOf(d.initializer, depth + 1);
    }
    return null;
  }
  // The costs the project hashes with through bcryptjs: the highest overall,
  // and the highest per name the hash is stored under (a variable or a
  // property). null when none is known.
  let hashing;
  const nameOf = (n) => (n && (ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n)) ? n.text : null);
  function storedUnder(call) {
    let n = call;
    while (n.parent && (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent))) n = n.parent;
    const p = n.parent;
    if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && p.initializer === n) return nameOf(p.name);
    if (p && ts.isBinaryExpression(p) && p.right === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return ts.isPropertyAccessExpression(p.left) ? p.left.name.text : nameOf(p.left);
    return null;
  }
  function hashingCosts() {
    if (hashing) return hashing;
    hashing = { max: null, byName: new Map() };
    for (const rel of rels) {
      const visit = (n) => {
        if (ts.isCallExpression(n)) {
          const o = origin(cx, n.expression);
          if (o.k === 'import' && o.module === 'bcryptjs' && ['hash', 'hashSync'].includes(o.path?.at(-1))) {
            const c = costOf(n.arguments[1]);
            if (c !== null) {
              hashing.max = Math.max(hashing.max ?? 0, c);
              const name = storedUnder(n);
              if (name) hashing.byName.set(name, Math.max(hashing.byName.get(name) ?? 0, c));
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      try { visit(cx.sourceFile(rel)); } catch { /* an unreadable file adds nothing */ }
    }
    return hashing;
  }
  // compare's cost: that of the hashes stored under the name it reads.
  function compareCost(call) {
    const h = hashingCosts();
    const a = unwrap(call.arguments[1]);
    const name = !a ? null : ts.isPropertyAccessExpression(a) ? a.name.text : ts.isElementAccessExpression(a) ? nameOf(unwrap(a.argumentExpression)) : nameOf(a);
    return (name && h.byName.get(name)) ?? h.max;
  }
  const bcryptjsCost = (b, call) => (b.name.startsWith('hash') ? costOf(call.arguments[1]) : compareCost(call));

  function whyOf(b) {
    if (b.kind === 'crypto') return WHY[b.name];
    if (b.kind === 'zlib') return WHY[/^(gunzip|inflate|unzip|brotliDecompress|zstdDecompress)/.test(b.name) ? 'decompress' : 'compress'];
    return WHY[b.kind];
  }

  // randomBytes with a callback runs on the worker pool; with a small
  // literal size, the synchronous form is quick.
  function quick(b, call) {
    if (b.name !== 'randomBytes') return false;
    if (call.arguments.length >= 2) return true;
    const size = unwrap(call.arguments[0]);
    if (size && ts.isNumericLiteral(size) && Number(size.text.replaceAll('_', '')) <= SMALL_RANDOM) { stats.skipped.smallRandom++; return true; }
    return false;
  }

  const enclosingFunction = (node) => { for (let n = node.parent; n; n = n.parent) if (ts.isFunctionLike(n)) return n; return null; };
  const isAsync = (fn) => !!fn?.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);

  function locationOf(node) {
    const anchor = ts.isCallExpression(node) ? node.expression : node;
    const p = position(anchor);
    const symbol = symbolAt(node);
    return { file: relOf(node.getSourceFile().fileName), line: p.line, column: p.column, ...(symbol ? { symbol } : {}) };
  }
  const lineOnly = (n) => { const l = locationOf(n); return { file: l.file, line: l.line }; };

  // The asynchronous form, awaited, in place of the call; or null.
  function asyncText(b, call) {
    if (!b.ns) return null;
    const args = call.arguments.map((a) => a.getText());
    const viaCallback = (fn, result) => `(await new Promise((resolve, reject) => ${b.ns}.${fn}(${[...args, result].join(', ')})))`;
    if (b.kind === 'crypto') {
      const fn = CRYPTO[b.name];
      if (fn === 'generateKeyPair') return viaCallback(fn, '(err, publicKey, privateKey) => (err ? reject(err) : resolve({ publicKey, privateKey }))');
      return viaCallback(fn, '(err, result) => (err ? reject(err) : resolve(result))');
    }
    if (b.kind === 'zlib') return viaCallback(b.name.slice(0, -4), '(err, result) => (err ? reject(err) : resolve(result))');
    if (b.kind === 'bcrypt') return `(await ${b.ns}.${BCRYPT[b.name]}(${args.join(', ')}))`;
    if (b.kind === 'fs') {
      const fn = b.name.slice(0, -4);
      return FS_PROMISES.has(fn) ? `(await ${b.ns}.promises.${fn}(${args.join(', ')}))` : null;
    }
    return null;
  }

  function fixOf(b, call) {
    const text = b.kind !== 'bcryptjs' && isAsync(enclosingFunction(call)) ? asyncText(b, call) : null;
    if (text) {
      const sf = call.getSourceFile();
      const p = sf.getLineAndCharacterOfPosition(call.getStart());
      return {
        kind: 'auto',
        edits: [{ file: relOf(sf.fileName), line: p.line + 1, column: p.character + 1, length: call.end - call.getStart(), replace: text }],
        note: `The call is replaced by its asynchronous form, awaited, so the work runs off the request thread (OVL-12).${b.kind === 'crypto' || b.kind === 'zlib' ? ' The worker pool has 4 threads by default (UV_THREADPOOL_SIZE): heavy use queues there instead, so measure it under load.' : ''}${b.kind === 'zlib' ? ' The other way to take compression off the main thread is a worker thread (node:worker_threads) that compresses and returns one buffer: the asynchronous form still hands its output back to the main thread in chunks, which for a large input costs the main thread allocations and garbage collections that a worker keeps off it.' : ''}`,
      };
    }
    const locations = [lineOnly(call)];
    if (b.imp && b.imp.getSourceFile() === call.getSourceFile() && !b.ns) locations.push(lineOnly(b.imp));
    return { kind: 'guided', locations, note: GUIDED_NOTE[b.kind] };
  }

  for (const rel of rels) {
    perFile(gaps, rel, () => {
      const visit = (n) => {
        if (ts.isCallExpression(n) && H.handlers.length) judgeRegex(n);
        if (ts.isCallExpression(n)) {
          const b = blockingOf(n);
          const cost = b?.kind === 'bcryptjs' ? bcryptjsCost(b, n) : null;
          if (b?.kind === 'bcryptjs' && cost !== null && cost < BCRYPTJS_COST) stats.skipped.lowCost = (stats.skipped.lowCost ?? 0) + 1;
          else if (b && !quick(b, n)) {
            stats.calls++;
            const reach = H.reach(n);
            if (!reach.length) { stats.skipped[H.handlers.length ? 'outsideRequests' : 'noHandlers']++; leftOut('no-handler', n); }
            else {
              let named;
              for (let m = n.parent; m && !named; m = m.parent) if (ts.isFunctionLike(m)) named = functionName(m);
              const who = named ?? `The ${reach[0].label} handler`;
              const labels = [...new Set(reach.map((h) => h.label))];
              const endpoints = [...new Map(reach.filter((h) => h.endpoint).map((h) => [h.label, h.endpoint])).values()];
              const callee = unwrap(n.expression).getText();
              const loc = locationOf(n);
              const sized = n.arguments.some((a) => sizeOf(a).kind === 'request');
              const doubt = repeated(cx, n) || (b.kind !== 'fs' || !ONE_TOUCH.has(b.name)) && sized ? null
                : b.kind === 'fs' ? 'it touches the disk once for a request, and the code does not show a file large enough to be felt'
                  : b.name === 'randomBytes' ? 'the code does not show that a request can ask for many bytes' : null;
              findings.push({
                doubt,
                keyParts: [`${loc.file}#${loc.symbol ?? '<module>'}`, `${b.module}.${b.name}`],
                locations: [loc], endpoints,
                message: b.kind === 'bcryptjs'
                  ? `${who} calls ${callee}()${b.name.endsWith('Sync') ? ', synchronous,' : ''} in code that ${labels.join(' and ')} run${labels.length > 1 ? '' : 's'}, ${cost === null ? 'at a cost Erlang cannot read' : `at cost ${cost} (2^${cost} rounds)`}. bcryptjs is pure JavaScript: ${b.name.endsWith('Sync') ? 'the whole hash runs' : 'even its asynchronous form runs the whole hash'} on the request thread${b.name.endsWith('Sync') ? '' : ', in slices of up to 100 ms with a yield between them (bcryptjs 3.0.3)'}, so the process serves fewer requests while it hashes, and a client that sends many logins can stall the service (OVL-12).${cost === null ? ' At a cost of 10 or more this is a warning.' : ''}`
                  : `${who} calls ${callee}(), synchronous, in code that ${labels.join(' and ')} run${labels.length > 1 ? '' : 's'}: ${whyOf(b)}. While it runs, the process serves no other request, so every request waits behind it, and a client that can make it slow can stall the service (Node.js, "Don't Block the Event Loop"; OVL-12).`,
                fix: fixOf(b, n),
                blocking: b.kind,
                unresolved: b.kind === 'bcryptjs' && cost === null,
              });
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(cx.sourceFile(rel));
    });
  }
  if (!H.handlers.length && stats.calls) stats.notes.push('No request handler was found, so synchronous calls were not judged: in scripts and tools they block nothing that matters. Name entry points under handlers in erlang.config.json to judge them.');

  const counts = new Map();
  const doubts = new Map();
  const out = findings.map((f) => {
    const fp = fingerprint(CHECK, ...f.keyParts);
    const n = (counts.get(fp) ?? 0) + 1;
    counts.set(fp, n);
    const made = finding({
      specialist: 'erlang',
      check: CHECK,
      severity: f.unresolved ? 'info' : 'warning',
      fingerprint: n === 1 ? fp : `${fp}|${n}`,
      message: f.message,
      detection: ['static'],
      rules: [f.rule ?? 'OVL-12'],
      where: { locations: f.locations, ...(f.endpoints.length ? { endpoints: f.endpoints } : {}) },
      extension: { strength: f.rule === 'OVL-13' ? 'MUST' : 'SHOULD', blocking: f.blocking, ...(f.growth ? { growth: f.growth } : {}), ...(f.degree ? { degree: f.degree } : {}), fix: f.fix },
    });
    if (f.doubt) doubts.set(made.fingerprint, f.doubt);
    return made;
  });
  return { findings: out, doubts, run: stats, incomplete: gaps };
}
