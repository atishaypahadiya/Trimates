// unauthenticated-read (AUZ-02): a route or a server action that answers
// anybody with rows about people: their email or phone, an address, a tax
// number, a diagnosis, the list of accounts.
//
// What is answered is followed back to the query (lib/rows.js), so a column
// that is left out is not counted. Who may ask is read by lib/guards.js: in
// the handler, on the route, before its router and in Next.js middleware. It
// is a problem where all of this is in the code:
//   - the rows are of people, by the columns the answer carries;
//   - anyone can ask for all of them, or for one by a number that counts up;
//   - the app signs people in, so it has private parts, or the rows say by
//     themselves that they are private: medical data, a tax number, the address
//     of a client, in a database that is not a file on somebody's computer.
// So is an answer made by a function that asks who is calling, where the route
// hands it a caller written in the code and never looks at the request's.
// Where one of those is missing it is left to a person, and so are rows picked
// for being public, published or shared.
//
// Silent: the row of a
// site's single owner, tables of places and products, and Hono and Fastify.
//
// Not seen: a page rendered on the server, a table that is not declared in
// the repository, and a handler that a class or a loader hands over.

import { jsFiles, readJs, middlewareOf, authMiddleware, guardAt, insideCallerIf } from '../lib/routes.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { Flow, bare, LARGEST } from '../lib/flow.js';
import { Rows, answersOf, handlerOf, keyOf, linksOf, ownRoutes } from '../lib/rows.js';
import { follower, callsIn } from '../lib/follow.js';
import { asksWho, before, behind, byCookie, callerKnown, isRouter, layersBefore, layersOn, notBuilt, provedByProgram, NOT_BUILT } from '../lib/guards.js';
import { holdsPeople, isLogin, isRank, kindOf, mayBeShown, ofSomeone } from '../lib/personal.js';
import { databaseIsAFile } from '../lib/logged.js';
import { flat, isName, parts } from '../lib/js.js';
import { projectOf } from '../lib/refs.js';
import { TESTY } from './secret-in-url.js';
import { Quiet } from '../lib/quiet.js';
import { callerFor, programFor } from '../lib/proofs.js';
import { refusedIn } from '../lib/refusal.js';
import { answersWith, SIGN_IN_FIRST } from '../lib/sentences.js';

export const CHECK = 'unauthenticated-read';
const PUBLIC = /publi[cs]|(?<!un)publish|visib|(?<!un)approved|(?<!un)listed|shared?\b|share_|featured/i;
// published: false, eq(notes.published, false), published = false.
const HIDDEN = /["'`]?\w*(?:publi[cs]|publish|visib|approved|listed|shared|featured)\w*["'`]?\s*(?:[:=,]|=>|\bis\b)\s*(?:false|null|0)\b/gi;
const OPEN_PATH = /\/(?:public|share|shared|embed|webhooks?|health\w*|status|demo|mock\w*|test|example)(?:\/|$)/i;
const HARD = /(?:^id_|(?:^|_)(?:id|uuid|token|code|slug|email|mail|phone|key|ref|hash|secret|number|cpf|ssn|username|name)$)/i;
const NUMBER = /(?:^|_)id(?:_|$)|id$/i;
const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();

// Packages and calls that sign somebody in.
const SIGNS_IN = /['"](?:@nestjs\/(?:jwt|passport)|next-auth(?:\/[\w/-]+)?|@auth\/[\w/-]+|@clerk\/[\w/-]+|better-auth(?:\/[\w/-]+)?|iron-session|lucia|passport(?:-[\w-]+)?|express-session|cookie-session|firebase-admin\/auth|@workos-inc\/[\w-]+|@kinde-oss\/[\w-]+|@auth0\/[\w-]+|express-oauth2-jwt-bearer|supertokens-node)['"]|\bjwt\.sign\s*\(|\bnew\s+SignJWT\s*\(|\b(?:bcrypt|bcryptjs|argon2)\.(?:compare|compareSync|verify)\s*\(|\.auth\.(?:signInWith\w+|signUp|getUser|getSession)\s*\(/;

// A session of the project's own: export function login(, getCurrentUser(.
const KNOWS_CALLERS = /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const)\s+(?:login|signIn|logIn|get\w*(?:Session|CurrentUser|UserBy(?:Session|Token))|require(?:User|Auth|Session))\b/;
function signIn(root, files, flow, project, signs = SIGNS_IN) {
  for (const file of files) {
    if (TESTY.test(file) || (projectOf(root, file) ?? '.') !== project && project !== '.') continue;
    const text = flow.text(file);
    const m = text && signs.exec(text);
    if (m) return { file, line: text.slice(0, m.index).split('\n').length };
  }
  return null;
}

// Whether anyone can ask for the rows of a query: 'all' of them, 'one' by a
// number that counts up, 'public' where they are picked for being so,
// 'known' where the caller must know something that is hard to guess, or
// 'single' where the query names no row and gives one.
function pickedBy(op, rows) {
  const asked = [];
  let text = '';
  const each = (column, node, f) => {
    const v = bare(node);
    const fixed = !v || /Literal$/.test(v.type) && v.type !== 'TemplateLiteral';
    asked.push({ column, fixed, node: v, f });
  };
  const object = (o, f) => {
    for (const p of o.properties) {
      if (p.type === 'SpreadElement') continue;
      const key = keyOf(p);
      const v = bare(p.value);
      if (/^(?:AND|OR|\$and|\$or)$/.test(key ?? '')) { for (const e of v?.type === 'ArrayExpression' ? v.elements : [v]) if (bare(e)?.type === 'ObjectExpression') object(bare(e), f); } else if (key) each(key, v?.type === 'ObjectExpression' && v.properties.length === 1 && /^(?:equals|\$eq)$/.test(keyOf(v.properties[0]) ?? '') ? v.properties[0].value : v, f);
    }
  };
  if (op.byId) each(op.table.kind === 'mongoose' ? '_id' : 'id', null, op.f), asked.at(-1).fixed = false;
  else if (op.cond !== undefined) {
    text = op.cond;
    for (const m of op.cond.matchAll(/["`]?(\w+)["`]?\s*(?:=|\bin\b|\bilike\b|\blike\b)\s*(\$\w+|\?|:\w+|@\w+|\(|ANY)/gi)) asked.push({ column: m[1], fixed: false });
  } else if (op.filters) for (const x of op.filters) each(x.column, x.value, op.f);
  else if (op.where) {
    const w = bare(op.where);
    text = op.f.text.slice(w.start, w.end);
    const o = rows.object(w, op.f);
    if (o) object(o, op.f);
    else if (op.table.kind === 'drizzle') {
      const visit = (n) => { const { links } = linksOf(n); const l = links.at(-1); if (!l?.args) return; if (/^(?:and|or)$/.test(l.name)) l.args.forEach((a) => visit(bare(a))); else each(bare(l.args[0])?.property?.name ?? '?', l.args[1], op.f); };
      visit(w);
    } else asked.push({ column: '?', fixed: false });
  }
  const hidden = (a) => a.fixed && a.node && ['BooleanLiteral', 'NullLiteral', 'NumericLiteral'].includes(a.node.type) && !a.node.value;
  if (PUBLIC.test(text.replace(HIDDEN, '')) || asked.some((a) => PUBLIC.test(a.column) && !hidden(a) && !(a.node && op.f.text.slice(a.node.start, a.node.end) === 'false'))) return { how: 'public' };
  const loose = asked.filter((a) => !a.fixed);
  if (!op.many && !loose.length) return { how: 'single' };
  const col = (name) => op.table.cols.get(name) ?? [...op.table.cols.values()].find((c) => c.as === name || words(c.name) === words(name));
  const counted = (a) => { const c = col(a.column); return c?.counted || /^(?:Int|BigInt)$/.test(c?.type ?? '') && NUMBER.test(a.column); };
  const hard = loose.filter((a) => a.column === '?' || HARD.test(words(a.column)) && !counted(a));
  if (hard.length) return { how: 'known', by: hard[0].column };
  return loose.some(counted) ? { how: 'one', by: loose.find(counted).column } : op.many ? { how: 'all' } : { how: 'known', by: loose[0].column };
}

const WHAT = { password: 'password hashes', credential: 'the tokens that let someone in', health: 'medical data', identity: 'what identifies a person', contact: "people's contact details" };

function peopleIn(cells) {
  const kinds = new Map();
  for (const c of cells) { const k = kindOf(c.table, c.col.name); if (k) { if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(c); } }
  const login = cells.find((c) => isLogin(c.table, c.col.name));
  const rank = cells.find((c) => isRank(c.table, c.col.name) && c.table === login?.table);
  if (!kinds.size && login && rank && login.op.many) kinds.set('accounts', [login, rank]);
  return kinds;
}

const PROVES = /^(?:express-jwt|express-oauth2-jwt-bearer|express-basic-auth|passport|@clerk\/express|express-openid-connect|connect-ensure-login)$/;
const PROVING = /^(?:authorization|x-[\w-]*(?:key|token|secret|auth|signature)[\w-]*)$/i;
const refuses = ({ ctx, range }) => flat(ctx.tokens, ...range).some((t) => t.type === 'num' && /^40[13]$/.test(t.value));
const indexAt = (tokens, start) => tokens.findIndex((t) => t.start >= start);

// Why nobody can say that the route is open, or null where it is; false where
// it is not open at all.
export function closedBy(follow, ctx, r, uses, h, node) {
  const own = h.f.file === ctx.file ? ctx : follow.at(h.f.file);
  if (!own) return 'the file of its handler was not read';
  // auth.required says it in its first word.
  if (middlewareOf(r, uses).some((m) => [m.name, ...(m.text?.match(/^[\w$.]+/)?.[0].split('.') ?? [])].some(authMiddleware) && !isRouter(follow, ctx, m.name))) return false;
  const from = own === ctx && r.handler ? r.handler.from : indexAt(own.tokens, h.fn.body.start) + (h.fn.body.type === 'BlockStatement' ? 1 : 0);
  let w = own.tokens.findIndex((t, i) => i >= from && t.start >= node.loc.start.index);
  if (w < 0) w = indexAt(own.tokens, node.start);
  const to = own.tokens.findLastIndex((t) => t.end <= h.fn.body.end);
  if (callerKnown(follow, own, from, w) || provedByProgram(follow, own, from, w)) return false;
  const guard = guardAt(own.tokens, from, to);
  if (guard >= 0 && guard < w || insideCallerIf(own.tokens, from, w)) return false;
  if (behind(follow, ctx, r, uses, (layer) => asksWho(layer) || layer.packages.some((c) => PROVES.test(c.spec)))) return false;
  const { ifs } = before(own, from, w);
  if (ifs.some(({ cond }) => flat(own.tokens, ...cond).some((t) => isName(t, 'NODE_ENV')))) return false;
  if (ifs.some(({ cond }) => flat(own.tokens, ...cond).some((t) => isName(t, 'env') || t.type === 'name' && /secret|token|key|password|auth|session/i.test(t.value)))) return 'the handler turns some callers away, and by what could not be told';
  const reach = follow.reach(own, [from, to]);
  const outer = r.kind ? [] : follow.mounts(ctx.file).flatMap((m) => m.layers.filter(([a, b]) => !(a === b && isRouter(follow, m.ctx, m.ctx.tokens[a].value))).map((range) => follow.layer(m.ctx, range)));
  const layers = r.kind ? [] : [...layersOn(follow, ctx, r), ...layersBefore(follow, ctx, r, uses), ...outer];
  if (byCookie(reach) !== 'no') return 'the handler reads who is calling, and what it does with that could not be told';
  if (reach.bodies.some(({ ctx: c, range }) => flat(c.tokens, ...range).some((t) => isName(t, 'authorization') || t.type === 'str' && PROVING.test(t.value)))) return 'the handler reads a header that may prove who is calling, and what it does with that could not be told';
  if (reach.bodies.slice(1).some(refuses)) return 'a function it calls turns some callers away, and by what could not be told';
  if (layers.some((l) => byCookie(l) !== 'no' || l.lost.some((c) => c.name !== 'next') || l.bodies.some(refuses))) return 'a middleware stands before it that was not read to its end';
  if (r.kind && r.middleware.length) {
    const m = follow.at(r.middleware[0].file);
    if (!m || byCookie(follow.reach(m, [0, m.tokens.length - 1])) !== 'no') return `${r.middleware[0].file} runs before it, and whom it turns away could not be told`;
  }
  if (!r.kind && !follow.mounts(ctx.file).length && !callsIn(ctx.tokens, 0, ctx.tokens.length - 1).some((c) => /^(?:express|createServer|listen)$/.test(c.name))) return 'where its router is mounted, and behind what, was not found';
  return null;
}

export function shutAt(follow, ctx, r, uses, h, node) {
  const own = h.f.file === ctx.file ? ctx : follow.at(h.f.file);
  if (!own) return [];
  const from = own === ctx && r.handler ? r.handler.from : indexAt(own.tokens, h.fn.body.start) + (h.fn.body.type === 'BlockStatement' ? 1 : 0);
  let w = own.tokens.findIndex((t, i) => i >= from && t.start >= node.loc.start.index);
  if (w < 0) w = indexAt(own.tokens, node.start);
  const handler = { ...r.handler, from, to: own.tokens.findLastIndex((t) => t.end <= h.fn.body.end) };
  return [callerFor(follow, { r: { ...r, handler }, ctx: own, home: ctx, uses }, w), programFor(follow, own, from, w)];
}

// The same for a check: false on a proof alone, and where only a sign was
// found, quiet keeps it and the report stands.
export function closedFor(quiet, follow, ctx, r, uses, h, node) {
  if (shutAt(follow, ctx, r, uses, h, node).some((held) => quiet.weigh(held))) return false;
  const closed = closedBy(follow, ctx, r, uses, h, node);
  // Both are told from a route with nothing in front of it: front is why it may be shut.
  if (closed === false) quiet.sign(true, (quiet.front = 'something in front of it looks like a check of who is calling, and that it refuses a stranger was not followed'));
  else if (closed) quiet.front = closed;
  return closed || null;
}

// The lines that mount a file's router: one guard there covers every route in it.
function mountedAt(follow, file) {
  return [...new Set(follow.mounts(file).map((m) => m.ctx))].flatMap((ctx) => callsIn(ctx.tokens, 0, ctx.tokens.length - 1).filter((c) => c.name === 'use' && parts(ctx.tokens, ...c.args).some(([a, b]) => a === b && ctx.tokens[a].type === 'name' && follow.define(ctx, ctx.tokens[a].value)?.ctx?.file === file)).map((c) => ({ file: ctx.file, line: ctx.tokens[c.at].line })));
}

// A server action is called by a page's code in the browser: one that only
// the server's own code takes in has no address there.
function calledFromPage(flow, files, file, name) {
  for (const other of files) {
    const text = flow.text(other);
    if (other === file || !text || !text.includes(name) || !/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/.test(text) && !/\buse[A-Z]\w+\s*\(/.test(text)) continue;
    const f = flow.open(other);
    for (const b of f?.top.names.values() ?? []) if (b.kind === 'import' && (b.want === name || b.want === '*') && flow.module(other, b.from).file === file) return other;
  }
  return null;
}

const LOCAL_DB = /['"](?:bun:sqlite|node:sqlite|@electric-sql\/pglite|expo-sqlite)['"]/;
const named = (r) => (r.kind === 'action' ? r.path.replace(/ \(.*\)$/, '') : `${r.method} ${r.path}`);
const made = (r, file, locations, message) => finding({
  specialist: 'kerckhoffs', check: CHECK, severity: 'error', fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`), message,
  floor: 'security', detection: ['static'], rules: ['AUZ-02'],
  where: { endpoints: [{ method: r.method, route: r.path }], locations },
  extension: checked({
    strength: 'MUST', cwe: ['CWE-862', 'CWE-306'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025', 'A07:2025'],
    fix: { kind: 'guided', locations, note: `${SIGN_IN_FIRST}: put the auth middleware on the route or its router, or refuse in the first lines of the handler. Then ask the database only for the rows and columns the caller may see.` },
  }, file),
});

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const files = jsFiles(root);
  const flow = new Flow(root, files);
  const rows = new Rows(flow, files);
  const follow = follower(root);
  const signs = new Map();
  const database = {};
  const local = () => database.local ??= databaseIsAFile(root, null, database) || files.some((f) => LOCAL_DB.test(flow.text(f) ?? ''));
  const signsIn = (file) => { const p = projectOf(root, file) ?? '.'; if (!signs.has(p)) signs.set(p, signIn(root, files, flow, p) ?? signIn(root, files, flow, '.')); return signs.get(p); };
  for (const file of files) if (!TESTY.test(file)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = ownRoutes(root, file, text, tokens);
    const ctx = follow.own(file, text, tokens);
    for (const r of routes) {
      if (r.kind === 'action' ? false : r.method !== 'GET') continue;
      const quiet = new Quiet({ check: 'unauthenticated-read', file, line: r.line, route: `${r.method} ${r.path}` });
      const h = handlerOf(r, file, tokens, flow);
      if (!h && read.text.length > LARGEST) { gaps.push(`${file}: too large to follow, so what its routes answer with was not judged`); break; }
      if (!h) continue;
      judged++;
      const all = [];
      for (const a of answersOf(rows, h.fn, h.f, !r.kind)) {
        const carried = rows.carried(a.value);
        const cells = carried.filter((c) => !c.op.write);
        if (carried.as) all.push({ rank: 1, as: carried.as, node: a.node });
        if (!cells.length) continue;
        const byOp = Map.groupBy(cells, (c) => c.op);
        for (const [op, own] of byOp) {
          const kinds = peopleIn(own);
          if (!kinds.size) continue;
          const picked = pickedBy(op, rows);
          const shown = picked.how === 'public' || own.some((c) => c.sifted?.some((s) => PUBLIC.test(s ?? '')));
          // One row that the code itself names is no way to reach another's.
          if (quiet.proof(picked.how === 'single', 'the row is the one that the code names', { file: op.f.file, line: op.node.loc.start.line })) continue;
          const rank = (picked.how === 'known' || shown ? 0 : 10) + (kinds.has('password') ? 5 : 0) + kinds.size;
          all.push({ rank, op, kinds, picked, node: a.node, cells: own, shown });
        }
      }
      if (rows.cut) gaps.push(`${file}: what ${r.method} ${r.path} answers with was not followed to its end; the code behind it is too long to follow`);
      if (!all.length) continue;
      all.sort((a, b) => b.rank - a.rank);
      // What one answer is held to says nothing of another: the worst that a stranger still gets is the one to judge.
      const best = all.find((a) => !shutAt(follow, ctx, r, uses, h, a.node).some((held) => held?.proof)) ?? all[0];
      const closed = closedFor(quiet, follow, ctx, r, uses, h, best.node);
      if (closed === false) continue;
      quiet.sign(best.shown, 'a column that says whether a row is public is asked for, and what it lets through was not followed');
      quiet.sign(OPEN_PATH.test(r.path), 'its address reads as one that is meant for everyone');
      if (best.as) {
        const { who, node } = best.as;
        const project = projectOf(root, file) ?? '.';
        const signed = signsIn(file) ?? signIn(root, files, flow, project, KNOWS_CALLERS);
        const route = { file, line: r.line };
        const at = { file: best.as.f.file, line: node.loc.start.line };
        const f = made(r, file, [route, at], `${named(r)} (${file}:${r.line}) never asks who is calling: it hands ${linksOf(node).links.at(-1).name} a ${who.param} that is written in the code (${at.file}:${at.line}), and answers anyone with what that ${who.param} may see. Take the ${who.param} from the session, and refuse whoever has none.`);
        findings.push(quiet.tell(closed || !signed ? byHand(f, closed ?? 'no sign-in that is known here was found in the project, so it may be a demonstration with one user') : f));
        continue;
      }
      const { op, kinds, picked } = best;
      const signed = signsIn(file);
      const client = r.kind === 'action' ? calledFromPage(flow, files, file, r.name ?? r.path.match(/server action (\S+)/)?.[1]) : true;
      const doubt = closed
        ?? (r.kind === 'action' && notBuilt(follow, ctx, r) ? NOT_BUILT : null)
        ?? (!client ? 'no page code that runs in the browser was found to call this server action, so it may have no address of its own' : null)
        ?? (op.supabase ? 'the policies of the database may keep the rows from a caller who is not signed in' : null)
        ?? (picked.how === 'known' ? `a caller must know the ${picked.by} of a row, and whether that can be guessed or listed is not in the code` : null)
        ?? (kinds.size === 1 && kinds.get('contact')?.every((c) => mayBeShown(c.table)) ? 'staff, members and profiles may be shown to everyone on purpose' : null)
        ?? (kinds.size === 1 && kinds.get('contact')?.every((c) => c.inside && !c.whole) && !holdsPeople(op.table) ? 'the columns were picked by name to go with something else, and may be meant to be seen, as the phone of a seller is' : null)
        ?? ([...kinds.values()].flat().some((c) => c.unclear) ? 'which columns come back is worked out as the code runs' : null)
        ?? (!signed && !(picked.how === 'all' && !local() && (kinds.has('health') || kinds.has('identity') || kinds.get('contact')?.some((c) => ofSomeone(c.col.name)))) ? 'no sign-in that is known here was found in the project, so it may run where only its owner reaches it' : null);
      const said = [...kinds].map(([k, list]) => (k === 'accounts' ? `the login names and roles of accounts (${list.map((c) => `${c.table.name}.${c.col.name}`).join(', ')})` : `${WHAT[k]} (${[...new Set(list.map((c) => `${c.table.name}.${c.col.name}`))].slice(0, 5).join(', ')})`)).join(' and ');
      const route = { file, line: r.line };
      const at = { file: op.f.file, line: op.node.loc.start.line };
      const mounts = r.kind ? [] : mountedAt(follow, file).slice(0, 3);
      const locations = [...(at.file === route.file && at.line === route.line ? [route] : [route, at]), ...mounts];
      // Something turns requests away before the answer: that it answers anyone is then more than was seen.
      const end = h.f.file === file ? tokens.findLastIndex((t) => t.end <= best.node.start) : -1;
      const turns = r.handler && end > r.handler.from ? refusedIn(follow, ctx, [r.handler.from, end], [401, 403]) : null;
      const open = quiet.front ? '' : turns ? `answers with ${said}, and no check of who is calling was found. ${answersWith(turns.file, turns.line, turns.status)} to some requests before that` : `answers anyone, signed in or not, with ${said}`;
      const f = made(r, file, locations, `${named(r)} (${file}:${r.line}${mounts.length ? `, mounted at ${mounts.map((x) => `${x.file}:${x.line}`).join(' and ')}` : ''}) ${quiet.front ? `answers with ${said}, and ${quiet.front}${turns ? ` (${turns.file}:${turns.line} answers ${turns.status} to some requests)` : ''}` : open}${picked.how === 'one' && !turns ? `, asked for by ${picked.by}, a number that counts up` : ''}${signed || doubt ? '' : ', and nothing in the project signs anyone in'}. ${quiet.front ? 'See that it turns away everyone who is not signed in' : 'Refuse whoever is not signed in before the query runs'}, and answer only with rows the caller may see.`);
      const held = doubt ?? (turns ? `what ${turns.file}:${turns.line} turns away was not judged` : null);
      findings.push(quiet.tell(held ? byHand(f, held) : f));
    }
  });
  return { findings, run: { routes: judged, notes }, incomplete: gaps };
}
