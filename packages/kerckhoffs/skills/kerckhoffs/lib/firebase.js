// Firebase projects in a subject, the rules each one deploys, and what those
// rules grant.
//
// Which rules deploy. A firebase.json names them [S63]: "firestore",
// "database" and "storage" are each an object with a "rules" path or a list
// of them (one per database, instance, bucket or deploy target), relative to
// the directory holding firebase.json, which firebase-tools reads with
// comments allowed. A file named there is read; a conventionally named file
// (firestore.rules, storage.rules, database.rules.json) beside or below a
// firebase.json that does not name it is not deployed and is noted, not
// read. A conventionally named file with no firebase.json above it is read,
// with a note: rules are often pasted into the Firebase console, and those
// may differ from the repository's.
//
// What rules grant. Cloud Firestore and Cloud Storage: every allow statement
// whose match path matches a request's path applies, and the request is
// allowed when any of them allows it (overlapping matches combine with OR);
// read is get and list, write is create, update and delete; a recursive
// wildcard {name=**} matches zero or more segments under rules_version 2
// and one or more under version 1 [S60][S61]. Realtime Database: a .read or
// .write at a path applies to it and to everything below it, so a grant
// cannot be taken back deeper down [S62].
//
// The brief (kerckhoffs.brief.json, schema/brief.schema.json) says who may
// reach each path: firestore, storage and database sections keyed by path
// pattern, and anonymousAuth, whether anonymous sign-in is on.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from './env.js';
import { halfFor } from './brief.js';
import { decode, perFile, Plain, describe } from './isolate.js';
import { isOutput } from './fix.js';
import { parseRules, parseJson, parseExpr, stripComments, plain, pathText, RulesSyntax } from './firebase-rules.js';
import { decide, testModeDate } from './firebase-eval.js';

export const CONFIG = 'firebase.json';
export const CONVENTIONAL = { 'firestore.rules': 'firestore', 'storage.rules': 'storage', 'database.rules.json': 'database' };
const SERVICES = { 'cloud.firestore': 'firestore', 'firebase.storage': 'storage' };
const MAX = 1 << 20;
export const READS = ['get', 'list'];
export const WRITES = ['create', 'update', 'delete'];
export const METHODS = { firestore: [...READS, ...WRITES], storage: [...READS, ...WRITES], database: ['read', 'write'] };
const EXPAND = { read: READS, write: WRITES };

// ---- Which rules deploy ----

const dirOf = (file) => (posix.dirname(file) === '.' ? '' : posix.dirname(file));
const shown = (dir) => dir || '.';

function readText(root, file) {
  if (statSync(join(root, file)).size > MAX) throw new Plain('larger than 1 MiB');
  return decode(readFileSync(join(root, file)), true);
}

// The rules files a firebase.json names: [{ service, file, label }].
function named(root, config, json, gaps, notes) {
  const dir = dirOf(config);
  const out = [];
  for (const service of ['firestore', 'database', 'storage']) {
    const section = json[service];
    if (section === undefined) continue;
    for (const entry of [section].flat()) {
      if (!entry || typeof entry !== 'object' || typeof entry.rules !== 'string') continue;
      const label = entry.database ?? entry.instance ?? entry.bucket ?? entry.target ?? null;
      const file = posix.normalize(posix.join(dir, entry.rules));
      if (posix.isAbsolute(entry.rules) || file.startsWith('../') || file === '..') { gaps.push(`${config}: names ${service} rules outside the subject, which were not read`); continue; }
      if (!within(root, join(root, file))) {
        let missing = true;
        try { statSync(join(root, file)); missing = false; } catch { /* missing */ }
        if (missing) gaps.push(`${config}: names ${service} rules at ${file}, which is not there, so the rules it deploys could not be read`);
        else notes.push(`${config}: ${service} rules at ${file} are excluded from the scan or reached through a symlink, so they were not read`);
        continue;
      }
      out.push({ service, file, label: typeof label === 'string' ? label : null });
    }
  }
  return out;
}

// { projects: [{ dir, config, rules: [{ service, file, label }] }], notes, gaps }
export function firebaseProjects(root) {
  const notes = [];
  const gaps = [];
  const found = walk(root, (name) => name === CONFIG || name in CONVENTIONAL);
  const configs = found.filter((f) => posix.basename(f) === CONFIG);
  const projects = [];
  const covered = new Map();
  for (const config of configs) perFile(gaps, config, () => {
    let json;
    try { json = plain(parseJson(stripComments(readText(root, config)))); } catch (e) {
      if (e instanceof Plain) { gaps.push(`${config}: not read, it is not valid JSON (${e.message})`); return; }
      throw e;
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) { gaps.push(`${config}: not read, it is not a JSON object`); return; }
    const rules = named(root, config, json, gaps, notes);
    for (const r of rules) covered.set(r.file, config);
    projects.push({ dir: dirOf(config), config, rules });
  });
  const configDirs = new Set(configs.map(dirOf));
  const loose = new Map();
  for (const file of found.filter((f) => posix.basename(f) in CONVENTIONAL)) {
    if (covered.has(file) || isOutput(file)) continue;
    let owner = null;
    for (let d = dirOf(file); ; d = dirOf(d)) {
      if (configDirs.has(d)) { owner = d ? `${d}/${CONFIG}` : CONFIG; break; }
      if (d === '') break;
    }
    if (owner) { notes.push(`${file}: ${owner} does not name it, so firebase deploy does not deploy it; not checked`); continue; }
    const dir = dirOf(file);
    if (!loose.has(dir)) loose.set(dir, []);
    loose.get(dir).push({ service: CONVENTIONAL[posix.basename(file)], file, label: null });
    notes.push(`${file}: no ${CONFIG} names it, so it is read as the ${CONVENTIONAL[posix.basename(file)]} rules by its conventional name; rules pasted into the Firebase console may differ from the repository's, and only the repository's are checked`);
  }
  for (const [dir, rules] of loose) projects.push({ dir, config: null, rules });
  projects.sort((a, b) => a.dir.localeCompare(b.dir));
  return { projects, notes, gaps };
}

// ---- Reading rules ----

const PREFIX = { firestore: ['databases', 'documents'], storage: ['b', 'o'] };

// The path below the service's root (/databases/{database}/documents,
// /b/{bucket}/o): segments, or null when the pattern does not start there.
// A pattern that starts with a recursive wildcard covers the root and
// everything below it.
function relOf(pattern, service) {
  const [a, b] = PREFIX[service];
  if (pattern.length >= 3 && pattern[0].kind === 'lit' && pattern[0].value === a && pattern[1].kind !== 'lit' && pattern[2].kind === 'lit' && pattern[2].value === b) return pattern.slice(3);
  if (pattern[0]?.kind === 'rec') return pattern;
  return null;
}

// A ruleset: { service, file, version, statements, blocks }. Each statement
// is one allow (or one .read or .write): { id, methods, cond, fns, line,
// column, start, end, pattern, rel, block, text }. Each block is a match (or
// a Realtime Database node) with statements: { pattern, rel, line, column,
// statements }.
export function readRuleset(root, ref) {
  const text = readText(root, ref.file);
  if (ref.service === 'database') return readDatabase(text, ref);
  let ast;
  try { ast = parseRules(text); } catch (e) {
    if (e instanceof RulesSyntax) throw new Unparsed(`${ref.file}: not read, it could not be parsed as rules (${e.message})`);
    throw e;
  }
  const declared = ast.services.map((s) => SERVICES[s.name]).filter(Boolean);
  const service = declared[0] ?? ref.service;
  const statements = [];
  const blocks = [];
  const top = new Map(ast.functions.map((f) => [f.name, f]));
  for (const s of ast.services.filter((x) => SERVICES[x.name] === service)) {
    const visit = (body, prefix, fns) => {
      for (const m of body.matches) {
        const pattern = [...prefix, ...m.path];
        const scope = [...fns, new Map(m.body.functions.map((f) => [f.name, f]))];
        const block = { pattern, rel: relOf(pattern, service), line: m.line, column: m.column, statements: [] };
        for (const a of m.body.allows) {
          const st = {
            id: statements.length, methods: [...new Set(a.methods.flatMap((x) => EXPAND[x] ?? [x]))], written: a.methods,
            cond: a.cond, fns: scope, line: a.line, column: a.column, start: a.start, end: a.end,
            condText: a.cond_ ? text.slice(a.cond_.start, a.cond_.end).trim() : null,
            pattern, rel: block.rel, block,
          };
          st.text = text.slice(a.start, a.end).replace(/\s+/g, ' ').trim();
          statements.push(st);
          block.statements.push(st);
        }
        if (block.statements.length) blocks.push(block);
        visit(m.body, pattern, scope);
      }
    };
    visit(s.body, [], [top, new Map(s.body.functions.map((f) => [f.name, f]))]);
  }
  return { service, file: ref.file, label: ref.label, version: ast.version, statements, blocks, text };
}

export class Unparsed extends Plain {}

function readDatabase(text, ref) {
  let tree;
  try { tree = parseJson(stripComments(text)); } catch (e) {
    if (e instanceof Plain) throw new Unparsed(`${ref.file}: not read, it is not valid JSON (${e.message})`);
    throw e;
  }
  const rules = tree.type === 'object' ? tree.entries.find((e) => e.key === 'rules') : null;
  if (!rules || rules.value.type !== 'object') throw new Unparsed(`${ref.file}: not read, it has no "rules" object`);
  const statements = [];
  const blocks = [];
  const visit = (node, keys, at) => {
    const pattern = keys.map((k) => (k.startsWith('$') ? { kind: 'var', name: k } : { kind: 'lit', value: k }));
    const block = { pattern, rel: pattern, line: at.line, column: at.column, statements: [] };
    for (const e of node.entries) {
      if (e.key === '.read' || e.key === '.write') {
        const v = e.value;
        let cond;
        if (v.type === 'boolean') cond = { t: 'lit', v: v.value };
        else if (v.type === 'string') {
          try { cond = parseExpr(v.value, { mode: 'database', base: { line: v.line, column: v.column, start: v.start } }); } catch (x) {
            if (x instanceof RulesSyntax) throw new Unparsed(`${ref.file}: not read, the ${e.key} rule at line ${e.at.line} could not be parsed (${x.message})`);
            throw x;
          }
        } else throw new Unparsed(`${ref.file}: not read, the ${e.key} rule at line ${e.at.line} is neither a string nor a boolean`);
        const method = e.key.slice(1);
        const st = {
          id: statements.length, methods: [method], written: [method], cond, fns: [], line: e.at.line, column: e.at.column,
          start: v.start, end: v.end, valueLine: v.line, valueColumn: v.column,
          condText: v.type === 'string' ? v.value : String(v.value), pattern, rel: pattern, block,
        };
        st.text = `"${e.key}": ${v.type === 'string' ? JSON.stringify(v.value) : v.value}`;
        statements.push(st);
        block.statements.push(st);
      } else if (!e.key.startsWith('.') && e.value.type === 'object') {
        visit(e.value, [...keys, e.key], e.at);
      }
    }
    if (block.statements.length) blocks.push(block);
  };
  visit(rules.value, [], rules.at);
  return { service: 'database', file: ref.file, label: ref.label, version: null, statements, blocks, text };
}

// ---- Paths ----

// Bindings of pattern's wildcards for path, or null when it does not match.
export function matchPath(pattern, path, v2, i = 0, j = 0, b = new Map()) {
  if (i === pattern.length) return j === path.length ? b : null;
  const s = pattern[i];
  if (s.kind === 'lit') return path[j] === s.value ? matchPath(pattern, path, v2, i + 1, j + 1, b) : null;
  if (s.kind === 'var') return j < path.length ? matchPath(pattern, path, v2, i + 1, j + 1, new Map(b).set(s.name, path[j])) : null;
  for (let k = path.length; k >= j + (v2 ? 0 : 1); k--) {
    const r = matchPath(pattern, path, v2, i + 1, k, new Map(b).set(s.name, path.slice(j, k).join('/')));
    if (r) return r;
  }
  return null;
}

// Two patterns are the same when their segments are, wildcard names aside.
export const samePattern = (a, b) => a.length === b.length && a.every((s, i) => s.kind === b[i].kind && (s.kind !== 'lit' || s.value === b[i].value));

// A brief key as segments: users/{userId}, files/{path=**}, users/$uid.
export function keySegments(key) {
  return key.split('/').map((p) => {
    let m = p.match(/^\{([A-Za-z_][A-Za-z0-9_]*)=\*\*\}$/);
    if (m) return { kind: 'rec', name: m[1] };
    m = p.match(/^\{([A-Za-z_][A-Za-z0-9_]*)\}$/) ?? p.match(/^(\$[A-Za-z_][A-Za-z0-9_]*)$/);
    if (m) return { kind: 'var', name: m[1] };
    return { kind: 'lit', value: p };
  });
}

export const relText = (rs, rel) => (rs.service === 'database' ? `/${rel.map((s) => (s.kind === 'lit' ? s.value : s.name)).join('/')}` : pathText(rel));

// A concrete path for a pattern below the service's root: wildcards take the
// values given, else a value named after them; a recursive wildcard takes
// two segments (a document) in Firestore and one in Storage.
export function concrete(rs, rel, values = new Map()) {
  const out = [];
  for (const s of rel) {
    if (s.kind === 'lit') out.push(s.value);
    else if (s.kind === 'var') out.push(values.get(s.name) ?? `kerckhoffs-${s.name.replace(/^\$/, '')}`);
    else out.push(...(rs.service === 'storage' ? [`kerckhoffs-${s.name}`] : [`kerckhoffs-${s.name}`, 'kerckhoffs-doc']));
  }
  if (rs.service === 'firestore') return ['databases', '(default)', 'documents', ...out];
  if (rs.service === 'storage') return ['b', 'kerckhoffs-bucket', 'o', ...out];
  return out;
}

// The statements that apply to a concrete path for a method, each with its
// wildcard bindings: [{ st, vars }].
export function applicable(rs, path, method) {
  const out = [];
  if (rs.service === 'database') {
    // Every node on the way down: a named child, else a $ wildcard.
    const byKey = new Map(rs.blocks.map((b) => [b.pattern.map((s) => (s.kind === 'lit' ? s.value : s.name)).join('/'), b]));
    const vars = new Map();
    const keys = [];
    for (let depth = 0; ; depth++) {
      const b = byKey.get(keys.join('/'));
      if (b) for (const st of b.statements) if (st.methods.includes(method)) out.push({ st, vars: new Map(vars) });
      if (depth === path.length) break;
      if (rs.nodeKeys.has([...keys, path[depth]].join('/'))) keys.push(path[depth]);
      else {
        const w = [...nodesBelow(rs, keys)].find((k) => k.startsWith('$'));
        if (!w) break;
        keys.push(w);
        vars.set(w, path[depth]);
      }
    }
    return out;
  }
  const v2 = rs.version === '2';
  for (const st of rs.statements) {
    if (!st.methods.includes(method)) continue;
    const vars = matchPath(st.pattern, path, v2);
    if (vars) out.push({ st, vars: new Map([...vars, ['database', '(default)']]) });
  }
  return out;
}

function nodesBelow(rs, keys) {
  const prefix = keys.join('/');
  const out = new Set();
  for (const k of rs.nodeKeys) {
    if (k === '') continue;
    const parts = k.split('/');
    if (parts.length === keys.length + 1 && parts.slice(0, -1).join('/') === prefix) out.add(parts.at(-1));
  }
  return out;
}
const nodeExists = (rs, keys) => rs.nodeKeys.has(keys.join('/'));

// ---- What is open whatever the intent ----

// The brief entry declared for a pattern in a service's section, with its key.
export function declared(rs, brief) {
  const section = brief?.[rs.service] ?? {};
  const keys = Object.entries(section).map(([key, entry]) => ({ key, entry, segs: keySegments(key) }));
  return (rel) => keys.find((k) => rel && samePattern(k.segs, rel)) ?? null;
}

const CALLERS = (anonymousAuth) => (anonymousAuth === true ? ['anonymous', 'anonymous-sign-in'] : ['anonymous']);

// Whether the brief allows what a grant gives: methods to who
// ('anyone', 'anonymous-sign-in' or 'signed-in').
function excused(entry, method, who) {
  if (!entry) return false;
  const read = READS.includes(method) || method === 'read';
  switch (halfFor(entry, read).access) {
    case 'public': return true;
    case 'public-read': return read;
    case 'signed-in': return who !== 'anyone';
    case 'signed-in-read': return who !== 'anyone' && read;
    default: return false;
  }
}

// The probe for one statement on its own: its path with every wildcard
// named after itself, a stored document whose fields are unknown (none,
// for create), and no fields fixed.
export function selfProbe(rs, st, method, caller, now) {
  const path = st.rel ? concrete(rs, st.rel) : concrete(rs, []);
  const vars = rs.service === 'database'
    ? new Map(st.pattern.filter((s) => s.kind === 'var').map((s) => [s.name, `kerckhoffs-${s.name.slice(1)}`]))
    : (matchPath(st.pattern, path, rs.version === '2') ?? new Map());
  vars.set('database', '(default)');
  return { service: rs.service, path, vars, method, caller, now, existing: method === 'create' ? null : new Map(), fixed: new Map() };
}

const isCatchAll = (rs, st) => (rs.service === 'database' ? st.rel.length === 0 : st.rel?.length === 1 && st.rel[0].kind === 'rec');

// A grant with no condition at all: allow with no if, if true, or a
// Realtime Database rule of true.
export const unconditional = (st) => st.cond === null || (st.cond?.t === 'lit' && st.cond.v === true);
const PUBLIC_READ = ['public', 'public-read'];

// Grants open whatever the intent: { st, methods, who, catchAll, testMode,
// overrides, explained, entry }. who is 'anyone', 'anonymous-sign-in'
// (anyone, once they sign in anonymously; only when the brief says it is
// on) or 'signed-in' (any signed-in user, on a grant over the whole
// database). Methods the brief allows for that path are left out, except
// that a brief explains an unconditional grant and never erases it
// (AUZ-07): an unconditional write is open whatever the brief declares,
// and an unconditional read on a path the brief declares public or
// public-read is a second grant for the statement, explained: true, which
// open-rules reports as info. A recursive catch-all's explained reads are
// left to catchAllGrants, which reports them with what a catch-all covers.
// entry is the brief's entry for the path, or null. Also notes for
// test-mode rules that have expired.
export function openGrants(rs, brief, now) {
  const anonymousAuth = brief?.anonymousAuth;
  const entryOf = declared(rs, brief);
  const out = [];
  const notes = [];
  for (const st of rs.statements) {
    // An allow directly in match /databases/{database}/documents (or
    // /b/{bucket}/o) is for the root itself, which no request names: every
    // document and file sits below it. It grants nothing.
    if (rs.service !== 'database' && st.rel?.length === 0) {
      notes.push(`${rs.file}:${st.line}: \`${st.text}\` sits directly in ${rs.service === 'firestore' ? 'match /databases/{database}/documents' : 'match /b/{bucket}/o'}, a path no ${rs.service === 'firestore' ? 'document' : 'file'} has, so it grants nothing; rules go in a match below it`);
      continue;
    }
    const entry = st.rel ? entryOf(st.rel)?.entry : null;
    const open = [];
    const explained = [];
    for (const method of st.methods) {
      let who = null;
      for (const caller of CALLERS(anonymousAuth)) {
        if (decide(st.cond, selfProbe(rs, st, method, caller, now), st.fns).verdict === 'allow') { who = caller === 'anonymous' ? 'anyone' : 'anonymous-sign-in'; break; }
      }
      if (!who && isCatchAll(rs, st) && decide(st.cond, selfProbe(rs, st, method, 'signed-in', now), st.fns).verdict === 'allow') who = 'signed-in';
      if (!who) continue;
      if (entry && unconditional(st)) {
        const read = READS.includes(method) || method === 'read';
        if (!read) { open.push({ method, who }); continue; }
        if (PUBLIC_READ.includes(halfFor(entry, true).access)) { if (!isCatchAll(rs, st)) explained.push(method); continue; }
      }
      if (!excused(entry, method, who)) open.push({ method, who });
    }
    const date = st.cond ? testModeDate(st.cond) : null;
    // A Realtime Database grant reaches everything below it, so narrower
    // rules below it for the same method do nothing.
    const overrides = () => (rs.service === 'database'
      ? rs.statements.filter((x) => x !== st && x.methods[0] === st.methods[0] && x.rel.length > st.rel.length && samePattern(x.rel.slice(0, st.rel.length), st.rel))
      : []);
    if (explained.length) out.push({ st, methods: explained, who: 'anyone', catchAll: isCatchAll(rs, st), testMode: date, overrides: overrides(), explained: true, entry });
    if (!open.length) {
      if (date && date < new Date(now).toISOString().slice(0, 10)) notes.push(`${rs.file}:${st.line}: test mode expired on ${date}, so this rule now denies every client. Write rules for each collection that grant what the app needs; do not extend the date, which opens the database to anyone again`);
      continue;
    }
    const rank = { anyone: 0, 'anonymous-sign-in': 1, 'signed-in': 2 };
    const widest = open.reduce((a, b) => (rank[b.who] < rank[a.who] ? b : a)).who;
    const methods = open.filter((o) => o.who === widest).map((o) => o.method);
    out.push({ st, methods, who: widest, catchAll: isCatchAll(rs, st), testMode: date, overrides: overrides(), explained: false, entry });
  }
  return { open: out, notes };
}

// Whether open-rules reports st for method as open (an error). An
// explained grant (info) does not count: the brief's word for one path
// does not excuse the same rule on a narrower path it reaches.
export const reportedOpen = (open) => (st, method) => open.some((o) => !o.explained && o.st === st && o.methods.includes(method));

// Whether a condition's only undecidable parts are role checks: a sign-in
// token claim compared with a fixed value (request.auth.token.admin ==
// true, request.auth.token.role in ['staff']), or a read of another
// document (get(), exists(), as a role kept in a users document). Any other
// use of a claim (token.email.matches(...), a claim used as a boolean, a
// claim compared with another claim) is not: an email-domain rule admits
// anyone who signs up with an unverified address. Helper functions the
// rules define are followed.
const DOC_READS = new Set(['get', 'exists', 'getAfter', 'existsAfter']);
export function roleOnly(cond, fns = []) {
  let other = false;
  const fnOf = (name) => { for (let i = fns.length - 1; i >= 0; i--) if (fns[i].has(name)) return fns[i].get(name); return null; };
  const isAuth = (n) => (n?.t === 'member' && n.name === 'auth' && n.obj?.t === 'id' && n.obj.name === 'request') || (n?.t === 'id' && n.name === 'auth');
  const isClaim = (n) => n?.t === 'member' && n.obj?.t === 'member' && n.obj.name === 'token' && isAuth(n.obj.obj);
  const fixed = (n) => n?.t === 'lit' || (n?.t === 'list' && n.items.every((x) => x.t === 'lit'));
  const seen = new Set();
  const walk = (n, depth = 0) => {
    if (!n || typeof n !== 'object' || other || depth > 32) return;
    if (n.t === 'bin' && ['==', '!=', 'in'].includes(n.op) && ((isClaim(n.l) && fixed(n.r)) || (isClaim(n.r) && fixed(n.l)))) return;
    if (isClaim(n) || (n.t === 'member' && n.name === 'token' && isAuth(n.obj))) { other = true; return; }
    if (n.t === 'call') {
      const name = n.fn.t === 'id' ? n.fn.name : n.fn.t === 'member' && n.fn.obj?.t === 'id' && n.fn.obj.name === 'firestore' ? n.fn.name : null;
      if (name && DOC_READS.has(name)) return;
      const f = n.fn.t === 'id' ? fnOf(n.fn.name) : null;
      if (f && !seen.has(f)) { seen.add(f); for (const l of f.lets ?? []) walk(l.expr, depth + 1); walk(f.ret, depth + 1); }
    }
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach((x) => (Array.isArray(x) ? x.forEach((y) => walk(y, depth + 1)) : walk(x, depth + 1)));
      else if (v && typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(cond);
  return !other;
}

// Cloud Firestore's and Cloud Storage's recursive catch-alls (match
// /{document=**} at the root of the documents, /{allPaths=**} at the root
// of the bucket) that grant anything, whatever the brief declares
// (AUZ-07): one per statement, { st, methods, callers, write, certain, why,
// entry }. Both combine rules by OR, so such a grant overrides every
// narrower rule beneath it and covers collections (or folders) added later; a brief can
// say who the data is for, but not that. A method is granted when the
// condition does not deny every caller (anyone; anyone signed in
// anonymously, when the brief says that is on; any signed-in user): a
// condition that might let one through counts. certain: some write lets
// one of those callers through for certain; when no write does, the
// condition restricts writes to callers Kerckhoffs cannot tell apart from
// the rules alone, and why says what it could not decide; role: those
// undecidable parts are only role checks (roleOnly), which makes the grant
// info rather than a warning. Methods open-rules already
// reports as open for the statement are left out, so the grant is reported
// once, at the higher severity. entry is the brief's entry for the path,
// or null.
export function catchAllGrants(rs, brief, now, open) {
  if (rs.service === 'database') return [];
  const entryOf = declared(rs, brief);
  const callers = [...CALLERS(brief?.anonymousAuth), 'signed-in'];
  const WHO_OF = { anonymous: 'anyone', 'anonymous-sign-in': 'anonymous-sign-in', 'signed-in': 'signed-in' };
  const out = [];
  for (const st of rs.statements) {
    if (!isCatchAll(rs, st)) continue;
    const reported = new Set(open.filter((o) => o.st === st).flatMap((o) => o.methods));
    const through = new Set();
    let certain = false;
    let why = null;
    const methods = st.methods.filter((m) => {
      if (reported.has(m)) return false;
      const verdicts = callers.map((c) => [c, decide(st.cond, selfProbe(rs, st, m, c, now), st.fns)]).filter(([, r]) => r.verdict !== 'deny');
      for (const [c, r] of verdicts) {
        through.add(WHO_OF[c]);
        if (READS.includes(m)) continue;
        if (r.verdict === 'allow') certain = true;
        else why ??= r.why ?? null;
      }
      return verdicts.length > 0;
    });
    if (!methods.length) continue;
    out.push({ st, methods, callers: [...through], write: methods.some((m) => !READS.includes(m)), certain, why: certain ? null : why, role: !certain && roleOnly(st.cond, st.fns), entry: entryOf(st.rel)?.entry ?? null });
  }
  return out;
}

// ---- Reading every project ----

// Every Firebase project with its brief and readable rulesets:
// [{ dir, config, brief, briefFile, rulesets }], with notes and gaps. A
// ruleset that cannot be read is a gap, and the others are still read.
export function readProjects(root, briefFor) {
  const { projects, notes, gaps } = firebaseProjects(root);
  const out = [];
  for (const p of projects) {
    const { brief, file: briefFile, gaps: briefGaps } = briefFor(root, p.dir);
    gaps.push(...briefGaps);
    const rulesets = [];
    for (const ref of p.rules) perFile(gaps, ref.file, () => {
      try {
        const rs = readRuleset(root, ref);
        if (rs.service === 'database') rs.nodeKeys = new Set(allNodeKeys(rs));
        rulesets.push(rs);
      } catch (e) {
        if (e instanceof Unparsed) { gaps.push(e.message); return; }
        throw e;
      }
    });
    out.push({ dir: shown(p.dir), config: p.config, brief, briefFile, briefBroken: briefGaps.length > 0, rulesets });
  }
  return { projects: out, notes, gaps };
}

// Every node path in a Realtime Database ruleset, including nodes with no
// rule of their own, so a walk down can take a named child.
function allNodeKeys(rs) {
  const tree = parseJson(stripComments(rs.text));
  const rules = tree.entries.find((e) => e.key === 'rules').value;
  const out = [''];
  const visit = (node, keys) => {
    for (const e of node.entries) {
      if (e.key.startsWith('.') || e.value.type !== 'object') continue;
      const k = [...keys, e.key];
      out.push(k.join('/'));
      visit(e.value, k);
    }
  };
  visit(rules, []);
  return out;
}

// How the brief's anonymousAuth reads in a message.
export function anonymousSentence(brief, briefFile) {
  if (brief?.anonymousAuth === true) return `Anonymous sign-in is on (${briefFile} says so), so anyone can get a signed-in token.`;
  if (brief?.anonymousAuth === false) return `Anonymous sign-in is off, as ${briefFile} says.`;
  return 'Whether anonymous sign-in is on cannot be judged from the repository (it is set in the Firebase console); if it is, anyone can sign in. Declare "anonymousAuth" in the brief.';
}

export const anonymousState = (brief) => (brief?.anonymousAuth === true ? 'on' : brief?.anonymousAuth === false ? 'off' : 'undeclared');

export { describe };
