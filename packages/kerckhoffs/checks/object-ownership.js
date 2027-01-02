// object-ownership (AUZ-01): a signed-in route that loads, changes or
// deletes a record by an id from the request, and never compares it with
// the caller. Any user who changes the id reaches anyone's record.
//
// Read per route (lib/routes.js), on routes that authenticate the caller
// (who is known, so could be compared) and are not admin routes:
//   - an id from the request: req.params.x, req.body.xId, req.query.id, or
//     a name taken from them (const { id } = req.params, const id = ...);
//   - a data access that uses it: a call (db.query, .from, .eq, findById,
//     findUnique, findOne, update, delete, ...) whose arguments name it;
//   - no query held to the caller's id (req.user.id, session.user.id,
//     claims.sub, a userId taken from them), and no comparison with it that
//     refuses before a row is changed, or before one that is read is sent.
// A table the migrations create without an owner-like column (user_id,
// owner_id, author_id, account_id, created_by, ...) holds shared rows,
// such as products, and is left to a person. The migrations are the route's own
// project's (the directory with its package.json) and those in the
// directories above it; a sibling project's never count.
//
// A helper that is handed the id and the caller, and a role in a group that is
// asked for first, leave it to a person.
//
// The commonest shape only: ownership checked in middleware that loads the
// record, or by row-level security, is not seen. A handler that
// names the caller for something else is left to a person. lib/routes.js says
// which routes are not read.

import { comesFrom } from '../lib/lets-through.js';
import { notReadFindings, untoldFindings } from '../lib/route-frameworks.js';
import { projectOf } from '../lib/refs.js';
import { jsFiles, readJs, routesIn, middlewareOf, authenticatedAt, guardAt } from '../lib/routes.js';
import { source, closing, isName, isPunct, flat, dottedFrom } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { always, signedBy, signedOver, parameters, placed, shownBy, judgeApps, accesses, authAt, authsIn, callerOf, provedFor, rowOf, readFrom, heldOn, columnsHeld, ADMINISH, keepsSecret, adminAt, leaveAt, barredAt, isCaller, holdsCaller, credential, dataOp, answers, found, opaque, place, find, filters, opens, isOpen, isInput, refusedAt } from '../lib/app/judge.js';
import { MODELS, PAYMENTS, specOf } from '../lib/app/known.js';
import { isTally, unread } from '../lib/app/left.js';
import { kept as quietOf, quiet, restsOn } from '../lib/app/quiet.js';
import { UNDEF, alts, chain, gathered, isStr, keepEither, reaches, seeks, settled, shape, within } from '../lib/app/values.js';
import { ofSql, teamOf } from '../lib/app/authority.js';
import { GROUP, ID, named, overOther, placeOf, sameField } from '../lib/app/place.js';
import { OWNER, OWNS, PEOPLE, columnsIn, declared, plain, randomlyFilled, sqlFilesOf, tableName, tablesFor } from '../lib/app/columns.js';
import { apps } from '../lib/app/index.js';
import { checked } from '../lib/extension.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand } from '../lib/by-hand.js';
import { callsIn, follower } from '../lib/follow.js';
import { boundTo, NOT_BUILT, asksWho, behind, callerKnown, layersBefore, layersOn, notBuilt, settledFor } from '../lib/guards.js';
import { expressRoutes, madeActions } from '../lib/handlers.js';
import { asksAbout, stagesOf } from '../lib/nest-handlers.js';
import { argsOf, asksRank, changesMembers, changesPlan, heldBy, opensBilling, ranks, sentNames, underAnother, untied, usesCaller } from '../lib/standing.js';
import { aside, Quiet } from '../lib/quiet.js';
import { comparedWithCaller, adminFor, askedByOwner, bestOf, eachFrom, everyPlace, heldByLayers, heldToThem } from '../lib/proofs.js';
import { reword, swap } from '../lib/said.js';

export const CHECK = 'object-ownership';
// Where nothing was found, it is the whole route that shows it, and not the one
// query it was asked of: the route is what is given with those reasons.
export const REASONS = quiet(CHECK, {
  'reaches-no-record': { says: 'it was followed to its end, and reaches no kept record', nothing: true },
  'picks-none-by-request': { says: 'nothing of the request picks the record by its id', nothing: true },
  'answers-with-none-of-it': { says: 'the record is read, and no answer holds it', nothing: true },
  'only-its-id': { says: 'all the answer says of the record is the id it was asked for by', nothing: true },
  'open-to-everyone': { says: 'a caller nobody knows gets the same: who may is not a question of whose it is', nothing: true, other: ['unauthenticated-write', 'deny-by-default', 'auth-rate-limit'] },
  'scoped-to-caller': { says: 'the query asks for what the caller is known by beside the id', breaks: ['unscoped', 'asked-of-request', 'shared-column'], other: 'client-derived-value' },
  'compared-with-caller': { says: 'the record was held against what the caller is known by first', breaks: ['not-compared', 'compared-with-request', 'unscoped'] },
  'caller-has-a-part': { says: 'a row that ties the caller to the record was found first', breaks: ['unscoped', 'asked-of-request', 'drop'] },
  'one-of-theirs': { says: 'the id was found among those of the caller\'s own rows', breaks: ['not-compared', 'unscoped', 'asked-of-request'] },
  'all-of-them-theirs': { says: 'every row asked for was counted or looked at as the caller\'s', breaks: ['not-compared', 'unscoped'] },
  'random-secret': { says: 'it is asked for by a column declared, or filled, with what nobody can guess', breaks: ['guessable', 'secret-beside'] },
  'proved-secret': { says: 'a secret kept for the record was proved first', breaks: ['drop', 'not-compared'] },
  'signed-over': { says: 'who sent it signed the id', breaks: ['drop'] },
  administrator: { says: 'only an administrator of everything gets here', breaks: ['drop', 'not-compared', 'of-a-team'] },
  'app-key': { says: 'only a program with the app\'s own key gets here, and it names no user', breaks: ['drop'], other: 'unauthenticated-write' },
  'runs-as-caller': { says: 'the database is asked with the caller\'s own token', breaks: ['as-the-service'] },
  'table-without-owner': { says: 'the table is declared, and no column of it leads to a user or a group', breaks: ['give-owner', 'owner-otherwise'] },
}, (r, e) => MODELS.test(specOf(e.v) ?? '') || isTally(e));
const ADMIN = /admin|staff|role/i;
const ACCESS = /^(?:query|execute|exec|run|all|one|oneOrNone|many|from|eq|match|findById|findByPk|findUnique|findFirst|findOne|findMany|get|getOne|update|updateOne|deleteOne|delete|destroy|remove|select|where|doc)$/;
// Conversions that keep a value what it was: String(req.body.id).
const CONVERT = ['String', 'Number', 'parseInt', 'BigInt', 'decodeURIComponent'];
const CALLER_ID = /^(?:id|sub|uid|userId|user_id)$/;
const CALLER_ROOT = /^(?:user|session|currentUser|caller|viewer|me|claims|auth|account|principal|token)$/;

// Names in the handler that hold an id from the request, and where each
// was read.
function requestIds(tokens, from, to, req) {
  const ids = new Map();
  for (let i = from; i <= to; i++) {
    const [chain, end] = dottedFrom(tokens, i);
    if (!chain || chain[0] !== req || isPunct(tokens[i - 1], '.')) continue;
    const src = chain[1];
    if (!['params', 'body', 'query'].includes(src)) { i = end; continue; }
    const field = chain[2];
    const isId = (f) => f && (/^id$/i.test(f) || /Id$/.test(f) || /_id$/.test(f));
    if (field && isId(field)) {
      // const x = req.params.id; const x = String(req.body.xId) (a
      // conversion is still the request's id); or used directly.
      const conv = isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], CONVERT) && isPunct(tokens[closing(tokens, i - 1) + 1], ';') ? 2 : 0;
      const bound = isPunct(tokens[i - 1 - conv], '=') && tokens[i - 2 - conv]?.type === 'name' && isName(tokens[i - 3 - conv], ['const', 'let', 'var']) ? tokens[i - 2 - conv].value : null;
      const at = bound ? tokens[i - 3 - conv] : tokens[i];
      ids.set(bound ?? `${req}.${src}.${field}`, { line: at.line, column: bound ? at.column : undefined, field, direct: !bound });
    } else if (!field && isPunct(tokens[i - 1], '=') && isPunct(tokens[i - 2], '}')) {
      // const { id, orderId } = req.params;
      let k = i - 2;
      let depth = 0;
      for (; k >= from; k--) { if (isPunct(tokens[k], '}')) depth++; else if (isPunct(tokens[k], '{') && --depth === 0) break; }
      const decl = isName(tokens[k - 1], ['const', 'let', 'var']) ? tokens[k - 1] : null;
      for (let q = k + 1; q < i - 2; q++) if (tokens[q].type === 'name' && isId(tokens[q].value) && !isPunct(tokens[q + 1], ':')) ids.set(tokens[q].value, { line: decl?.line ?? tokens[q].line, ...(decl ? { column: decl.column } : {}), field: tokens[q].value, direct: false });
    }
    i = end;
  }
  return ids;
}

// Whether the handler names the caller's id: req.user.id, session.user.id,
// user.sub, a userId, or auth.uid() in a string. sent: a name that holds
// what the request was sent, which is whom it asks for.
function namesCaller(tokens, from, to, req, sent = () => false) {
  const all = flat(tokens, from, to);
  for (let i = 0; i < all.length; i++) {
    const t = all[i];
    if ((t.type === 'str' || t.type === 'tpl') && /auth\.uid\(\)/.test(t.value)) return t;
    if (t.type !== 'name' || isPunct(all[i - 1], '.')) continue;
    if (/^(?:userId|ownerId|callerId|uid|currentUserId|sessionUserId)$/.test(t.value) && !sent(t.value)) return t;
    const [chain] = dottedFrom(all, i);
    if (!chain) continue;
    const rest = chain[0] === req ? chain.slice(1) : chain;
    // req.userId, which the auth middleware puts there.
    if (chain[0] === req && /^(?:userId|user_id|uid|ownerId|accountId|currentUserId)$/.test(rest[0] ?? '')) return t;
    if (rest.length >= 2 && CALLER_ROOT.test(rest[0]) && rest.slice(1).some((p) => CALLER_ID.test(p))) return t;
  }
  return null;
}

// The table a data access names: a SQL string's from, update, into or
// delete from, or .from('name') / collection('name').
function tableIn(tokens, a, b) {
  for (const t of flat(tokens, a, b)) {
    if (t.type === 'str' || t.type === 'tpl') {
      const m = t.value.match(/\b(?:from|update|into)\s+"?(?:[A-Za-z_][\w$]*"?\.)?"?([A-Za-z_][\w$]*)/i);
      if (m) return m[1].toLowerCase();
    }
  }
  for (let i = a; i <= b; i++) if (isName(tokens[i], ['from', 'collection', 'table']) && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'str') return tokens[i + 2].value.toLowerCase();
  return null;
}

// The first data access in the handler whose call names one of the ids:
// the statement's token range and the line of the call.
function accessUsing(tokens, from, to, ids) {
  for (let i = from; i <= to; i++) {
    if (tokens[i].type !== 'name' || !ACCESS.test(tokens[i].value) || !isPunct(tokens[i + 1], '(')) continue;
    if (!isPunct(tokens[i - 1], '.') && !['query', 'findById', 'findUnique', 'findOne'].includes(tokens[i].value)) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = flat(tokens, i + 2, close - 1);
    const named = [...ids.keys()].find((k) => {
      if (!k.includes('.')) return args.some((t) => isName(t, k));
      const [r, s, f] = k.split('.');
      return args.some((t, q) => isName(t, r) && isName(args[q + 2], s) && isName(args[q + 4], f));
    });
    if (!named) continue;
    // The whole statement, for the table: back to its start.
    let a = i;
    while (a > from && !isPunct(tokens[a - 1], ';') && !isPunct(tokens[a - 1], '{') && !isPunct(tokens[a - 1], '}')) a--;
    return { at: i, line: tokens[i].line, id: named, range: [a, close] };
  }
  return null;
}

const isTable = (w) => !!w.call && /(?:Table|table|collection|model|createTable)$/.test(w.name ?? '') && isStr(w.args?.[0]);
// A list that leaves some out says that not all of them are for everyone.
const HELD_BACK = /status|state|public|publish|visib|draft|private|shared|approv|hidden|unlisted|active/i;
// The picture a user's row names is asked for by its key, and is no more theirs
// than anyone's: who they are is what makes rows somebody's. Nor is the plan
// they are on, which many share. Any other column may be a household's.
const KEPT = /^(?:profile_?)?(?:avatar|image|picture|photo|icon|logo|banner|cover|thumb(?:nail)?|file|upload|attachment|media|blob|storage|object|s3|r2)(?:_?(?:image|file))?(?:_?(?:key|path|url|name|hash))?$/i;
const MANY_SHARE = /^(?:roles?|permissions?|scopes?)$/i;
const manyShare = (w) => SHARED.test(w.name ?? '') || MANY_SHARE.test(w.name ?? '');
const kept = (w) => w.k === 'x' && !w.call && !!w.recv && isCaller(w) && !ID(w.name ?? '') && (KEPT.test(w.name ?? '') || manyShare(w)) && !!rowOf(w);
const sharesOne = seeks((w) => kept(w) && manyShare(w), opens);
const namesThem = seeks((w) => isCaller(w) && !kept(w), (w) => opens(w) || kept(w), true);
// Tables some route scopes to the caller: rows in them belong to someone.
// The columns of an access that say which team a row is of, and what they are given.
const teamsOf = (op) => [...columnsHeld(op), ...op.sql ? [] : op.rows.map(settled).filter((o) => o.k === 'obj').flatMap((o) => [...o.props])].filter(([c]) => !!c && teamOf(c));
function ownedTables(root) {
  const out = new Set();
  out.asked = new Set();
  // Those held to what the caller has in common with many: a region, a plan.
  out.common = new Map();
  // Tables the caller may put themselves in, for whatever id they send.
  out.open = new Set();
  // Whoever signs up is the owner of what they start.
  out.founders = apps(root).routes.some((r) => accesses(r.trace).some(({ op }) => op.write && op.rows.some((w) => ((q) => isStr(q) && /^owner$/i.test(q.v))(settled(settled(w).props?.get('role') ?? { k: 'c' })))));
  // Shown whole to whoever is signed in.
  out.listed = new Map();
  for (const r of apps(root).routes) if (r.method === 'GET' && !/[:{]/.test(r.path ?? '')) for (const { e, op } of accesses(r.trace)) {
    if (op.write || !op.table || PEOPLE.test(op.table) || out.listed.has(op.table) || !(op.sql ? !/\blimit\s+1\b/i.test(op.sql) : /^(?:findMany|findAll|find|select|all|getMany|toArray|from)$/.test(op.call) || op.links.some((l) => /^(?:findMany|findAll|select|toArray)$/.test(l.name ?? '')))) continue;
    const asks = filters(op);
    if (asked(op).some(callerIn) || !op.sql && asks.some(callerIn) || asks.some((v) => requestId(v) || find(v, (w) => !isTable(w) && (HELD_BACK.test(w.name ?? '') || w.k === 'obj' && [...w.props.keys()].some((k) => HELD_BACK.test(k))), isTable)) || op.sql && /\bwhere\b/i.test(op.sql) && HELD_BACK.test(op.sql.slice(op.sql.search(/\bwhere\b/i)))) continue;
    if (answers(r.trace).some((a) => a.v.body && [...within(a.v.body)].includes(e.v) && !adminAt(a.facts) && !leaveAt(a.facts) && authAt(r.trace, a.facts).kind !== 'secret' && !barredAt(r.trace, a.facts, Infinity))) out.listed.set(op.table, `${r.method} ${r.path}`);
  }
  // notes.holder, filled with who asks: whose the row is, whatever it is called.
  out.filled = new Map();
  // workspace_id, held to or filled with the caller's own on some route.
  out.teams = new Set();
  sure = true;
  try {
    for (const r of apps(root).routes) for (const { op } of accesses(r.trace)) if (op.table && op.write && !PEOPLE.test(op.table)) {
      const pairs = op.sql ? ofSql(op, placed(op)) ?? [] : op.rows.map(settled).filter((o) => o.k === 'obj').flatMap((o) => [...o.props, ...(settled(o.props.get('data') ?? UNDEF).props ?? [])]);
      for (const [c, v] of pairs) if (find(v, (w) => isCaller(w) && identifies(w), (w) => PLACED(w) || !!w.call)) out.filled.set(`${op.table}\0${plain(c)}`, c);
    }
  } finally { sure = false; }
  for (const r of apps(root).routes) for (const { op } of accesses(r.trace)) for (const [c, v] of teamsOf(op)) if (alts(settled(v)).every((a) => !requestId(a.v) && !!find(a.v, isCaller))) out.teams.add(plain(c));
  // Asked for by the caller, or only marked with who made it.
  for (const r of apps(root).routes) for (const { op } of accesses(r.trace)) if (op.table) { if (filters(op).some(namesThem)) { out.add(op.table); out.asked.add(op.table); } else if (op.rows.some(callerIn)) out.add(op.table); const by = filters(op).map(sharesOne).find(Boolean); if (by) out.common.set(op.table, by.name); }
  for (const r of apps(root).routes) for (const { e, op } of accesses(r.trace)) if (op.table && op.write && /^(?:insert|create|upsert)/i.test(op.verb) && op.rows.some(callerIn)) {
    const id = op.rows.map((v) => find(v, (w) => named(w) && ID(w.src.path.at(-1)), opaque)).find(Boolean);
    if (id && !op.rows.some((v) => find(v, (w) => /^(?:role|status|state)$/i.test(w.name ?? ''))) && ![...e.facts].some((f) => (f.ways ?? [f]).some((w) => ((w.fact ?? w).eq ?? [(w.fact ?? w).v]).some((v) => v && find(v, (q) => sameField(q, id) || q.src?.in === 'body' && !sameField(q, id)))))) out.open.add(op.table);
  }
  return out;
}

// Whoever put it up may take it down; anyone may look at it.
const SELLS = /^(?:seller|vendor|merchant|host|organi[sz]er|instructor|publisher|poster|uploader|sender|buyer)_?id$/i;
// { id: c.req.query('note') }: what a value is compared with says it is an id.
const asId = (v) => { const o = settled(v); if (o.k !== 'obj') return null; for (const [k, w] of o.props) { const q = settled(w); const s = q.k === 'any' ? q.alts.map((a) => a.v).find((a) => a.src) : q; if (ID(k) && s?.src && !s.verified && ['param', 'body', 'query'].includes(s.src.in) && s.src.path.length) return s; } return null; };
// eq(notes.id, note), .eq('id', note): the column says it is an id.
const onColumn = seeks((q) => q.k === 'x' && !!q.call && /^(?:eq|inArray|where|in)$/.test(q.name ?? '') && q.args?.length > 1 && /^_?id$/i.test(isStr(q.args[0]) ? q.args[0].v.split('.').at(-1) : q.args[0].name ?? ''), opens);
const byColumn = (v) => { const w = onColumn(v); return w && find(w.args.at(-1), (q) => ['param', 'body', 'query'].includes(q.src?.in) && q.src.path.length > 0 && !q.verified, opaque); };
const sentIn = gathered((w, out) => { if (['param', 'body', 'query'].includes(w.src?.in) && !w.verified && w.src.path.length) out.push(w); }, opens);
// The first thing sent that a column which fits is held against.
function sentFor(op, fits) {
  const by = new Map();
  for (const [c, v] of columnsHeld(op)) for (const w of sentIn(v)) (by.get(w) ?? by.set(w, []).get(w)).push(c);
  for (const [w, columns] of by) if (columns.some(fits)) return w;
  return null;
}
const byUnique = (op, cols) => (cols?.some((c) => OWNER.test(c)) ? sentFor(op, (c) => !!c && declared(op, cols, c).unique) : null);
// orderBy the address that was sent: { where: { email: c.req.query('email') } }.
const WHOM = /^(?:e_?mail|phone|user_?name|login)$/i;
const whom = (op) => (PEOPLE.test(op.table ?? '') || SECRET_ROW.test(op.table ?? '') ? null : sentFor(op, (c) => WHOM.test(c) || OWNS.test(c) || OWNER.test(c)));
// An id written shorter, or an X-Org-Id, is the request's to choose too.
const UNPACKS = /^(?:decode|decodeId|fromPublicId|unhash|decodeHex)$/;
const tenant = (w) => w.src?.in === 'header' && !w.verified && /^x-(?:\w+-)?(?:org(?:ani[sz]ation)?|tenant|team|workspace|account|user|project)(?:-?id)?$/i.test(w.src.path[0] ?? '');
// getCookie(c, 'org_id'), which nobody signed.
const inCookie = (w) => w.src?.in === 'cookie' && !w.verified && !w.signed && /^(?:\w+[-_.])?(?:org(?:ani[sz]ation)?|tenant|team|workspace|account|company|project|user|customer)[-_]?(?:id|slug)?$/i.test(w.src.path[0] ?? '');
const past = (w) => opaque(w) && !(UNPACKS.test(w.name ?? '') && /sqids|hashids|^$/.test(specOf(w) ?? '') );
const sentId = seeks((w) => named(w) || tenant(w) || inCookie(w), (w) => opens(w) || past(w));
const requestId = (v) => sentId(v) ?? asId(v) ?? byColumn(v);
// The row an id was read from, itself found by an id the request names.
// Beside it stands the column it is compared with, which is read from none.
const loaded = (v) => {
  let row = null;
  find(v, (q) => {
    if (q.k !== 'x' || q.call || !ID(q.name ?? '') || q.recv?.k !== 'x') return false;
    for (let at = q.recv; at; at = at.recv) { const op = at.call && dataOp(at); if (op) { row = op.write ? null : at; return !!row; } }
    return false;
  }, opaque);
  return row;
};
const callerIn = (v) => !!holdsCaller(v);
// The account of whoever was just proved, made on their first visit out of
// that proof alone: it says who they are, and gives them a part in nothing.
const ownAccount = (op) => /^(?:users?|accounts?|profiles?)$/i.test(op.table ?? '') && !op.rows.some((v) => find(v, isInput, isCaller));

// ids, and ids[0].
const partOf = (a, b) => !!a.src && !!b.src && a.src.in === b.src.in && a.src.path.slice(0, b.src.path.length).every((p, i) => p === b.src.path[i]);

// Whether a condition holds the query to rows of the caller's, or of
// something the caller was shown to belong to. A choice between the id and
// the caller holds it to neither.
// Rows anyone may read.
const saysOpen = (q) => isOpenTo(q, OPEN) || isOpenTo(q, MAYBE_OPEN) && trust('whether the rows it lets by beside the caller\'s own are open to everyone could not be told');
const OPEN = /public|publish|unlisted/i;
const MAYBE_OPEN = /visib|shared|listed|^is_?active$/i;
const isOpenTo = (q, said) => !!find(q, (w) => said.test(w.name ?? '') || isStr(w) && /^(?:public|published|shared|unlisted)$/i.test(w.v) && said.test(w.v), (w) => /[tT]able$/.test(w.name ?? '') || w.k === 'x' && !w.call && w.recv?.call) || settled(q).k === 'obj' && [...settled(q).props.keys()].some((k) => said.test(k));
// exists(select from members where user_id = me): true of every row alike,
// where nothing in it speaks of the row, or of the id that was sent.
function apart(args, id) {
  const column = (v) => v?.k === 'x' && !v.call && /[tT]able$/.test(v.recv?.name ?? '');
  let conditions = 0;
  const speaks = (args ?? []).some((a) => find(a, (w) => {
    if (w.k === 'fn' || w.tagged || w.k === 'tpl' || id.src && sameField(w, id)) return true;
    if (w.k !== 'x' || !w.call) return false;
    if (/^(?:whereRef|onRef|raw|sql|ref|whereRaw|whereColumn)$/.test(w.name ?? '')) return true;
    if (/^(?:eq|where|andWhere|on)$/.test(w.name ?? '') && (w.args ?? []).length > 1) conditions++;
    return w.name === 'eq' && (w.args ?? []).length === 2 && w.args.every((q) => column(settled(q)));
    // Past the builder a callback is given stands the outer query itself.
  }, (w) => w.k === 'x' && !w.call));
  return conditions > 0 && !speaks;
}
// Newer than the caller's last visit, as unlike theirs as can be: a query that
// only leaves some out, or takes what lies beyond, is held to nobody's rows.
const AGAINST = /^(?:!=|<>|!==|not in|is not|[<>]=?|i?like)$/i;
let changing = false;
// One condition stands in many queries, and in many places of one: kept, with
// what was taken on trust for it. What was asked nearer the top saw more of it.
const scoped = new WeakMap();
function scopes(v, mine, id, depth = 0) {
  if (depth > 12) return false;
  const o = settled(v);
  const mode = (sure ? 1 : 0) + (changing ? 2 : 0) + (depth ? 4 : 0);
  const under = (map, key) => map.get(key) ?? map.set(key, new WeakMap()).get(key);
  if (!scoped.has(mine)) scoped.set(mine, new WeakMap());
  const by = under(scoped.get(mine), o);
  const kept = by.get(id) ?? by.set(id, []).get(id);
  let one = kept[mode];
  if (!one || one.depth > depth) {
    const before = taken;
    taken = null;
    one = { depth, says: scopesHere(o, mine, id, depth), why: taken };
    kept[mode] = one;
    taken = before;
  }
  if (one.why) taken ??= one.why;
  return one.says;
}
function scopesHere(o, mine, id, depth) {
  // if (role !== 'admin') filters.push(eq(userId, me))
  // request.user?.sub ?? null: with nobody signed in, nobody's rows.
  if (o.k === 'any') return !!mine.whole?.(o) || o.alts.filter((a) => !(a.v.k === 'c' && (a.v.v === null || a.v.v === ''))).length > 0 && o.alts.every((a) => a.v.k === 'c' && (a.v.v === null || a.v.v === '') || scopes(a.v, mine, id, depth + 1) || [...a.facts].some(overAll) || !changing && o.alts.some((b) => find(b.v, mine)) && saysOpen(a.v));
  // ids.filter((id) => mine.includes(id)), mine being those of the caller's rows.
  if (o.holding && [...o.holding].some((f) => f.t && /^(?:has|includes)$/.test(f.v?.name ?? '') && ownIds(f.v.recv, mine, id))) return true;
  if (o.k === 'x' && o.call && (/^(?:neq?|not|notEq|isNot|notInArray|whereNot|notIn|nin|notExists|notLike|[gl]te?|between|i?like)$/.test(o.name ?? '') || (o.args ?? []).some((a) => isStr(a) && AGAINST.test(a.v)))) return false;
  const or = (list) => list.length > 0 && list.some((q) => find(q, mine, mine.past)) && list.every((q) => find(q, mine, mine.past) || !changing && !find(q, (w) => sameField(w, id)) && saysOpen(q));
  if (o.k === 'obj') return [...o.props].some(([k, w]) => (/^\$?(?:not|none|ne|nin|notIn|[gl]te?|contains|startsWith|endsWith)$/i.test(k) ? false : k === 'where' && settled(w).k === 'arr' ? settled(w).items.every((q) => scopes(q, mine, id, depth + 1)) : /^\$?or$/i.test(k) ? or(settled(w).items ?? []) : scopes(w, mine, id, depth + 1))) || o.spread.some((q) => scopes(q, mine, id, depth + 1));
  if (o.k === 'x' && o.call && o.name === 'or') return or(o.args.flatMap((a) => (a.k === 'arr' ? a.items : [a])));
  if (o.k === 'x' && o.call && o.name === 'and') return o.args.some((a) => scopes(a, mine, id, depth + 1));
  // TypeORM's where: [a, b] is either; elsewhere a list is all of it.
  // An aggregation's stages are gone through one after another.
  if (o.k === 'arr') return o.items[depth || o.items.some((i) => settled(i).props?.has?.('$match')) ? 'some' : 'every']((w) => scopes(w, mine, id, depth + 1));
  if (o.k === 'x' && o.call && /^(?:where)?exists$/i.test(o.name ?? '') && apart(o.args, id)) return false;
  // eq(users.id, sent === 'me' ? me : sent): the caller's one way only.
  if (o.k === 'x' && o.call && o.name === 'eq' && o.args?.length === 2 && o.args.some((w) => settled(w).k === 'any' && settled(w).alts.filter((a) => a.v.k !== 'c').length > 1)) return o.args.some((w) => scopes(w, mine, id, depth + 1));
  if (o.k === 'x' && o.call && o.args?.length && !isCaller(o) && o.recv?.k !== 'x' && !mine(o)) return o.args.some((w) => scopes(w, mine, id, depth + 1));
  return !!find(o, mine, mine.past);
}
function ownIds(v, mine, id) {
  const from = v?.recv?.store?.of ?? v?.store?.of ?? v?.recv?.store ?? v;
  return !!from && !!find(from, (w) => { const op = !!w.call && dataOp(w); return !!op && !op.write && asked(op).some((q) => scopes(q, mine, id)); });
}
// The one with that id, among the rows that are the caller's.
const oneOfTheirs = (facts, id, table) => [...facts].some((f) => f.t && f.eq?.some((v) => sameField(v, id)) && f.eq.some((v) => ID(v.name ?? '') && ownIds(v, whoAsks, id) && !!find(v, (w) => !!w.call && dataOp(w)?.table === table)));
const EITHER = /\bid\s*=\s*\S+\s+or\s+\w*(?:user|owner|author|member)|(?:user|owner|author)_?id\s*=\s*\S+\s+or\s+(?:\w+\.)?id\s*=/i;

const SHARED = /^(?:region|country|city|locale|lang(?:uage)?|time_?zone|currency|plan|tier|status|version|quota\w*|level|theme|type|kind|active|enabled)$/i;
const COMPARED = /^[<>]=?$/;
const LIMITS = /rate_?limit|limiter|throttl/i;
// A fact that ties the caller to the record, or to something named in the
// query for it: not one that only says who the caller is, or what else is theirs.
// SELECT ..., user_id = ? AS mine, and mine found to be true.
const saidMine = (f, record) => {
  const v = f.t && f.v;
  const op = v && v.name && readFrom(v, record) && v !== record && dataOp(record);
  if (!op) return false;
  if (op.sql) { const m = [...op.sql.matchAll(/(\w+)\s*=\s*(?:\?|\$\d+)\s*\)?\s+as\s+["`]?(\w+)/gi)].find((q) => q[2] === v.name); return !!m && (OWNER.test(m[1]) || OWNS.test(m[1])) && op.given.some(callerIn); }
  return op.links.some((l) => l.name === 'select' && l.args?.some((a) => settled(a).k === 'obj' && settled(a).props.has(v.name) && callerIn(settled(a).props.get(v.name))));
};
// Their own, or an administrator of everything: not of one team the request names.
const overAll = (f) => adminAt([f]) && !overOther([f], []);
// ids.map((id) => find(id)): asked for one at a time, and so for each.
const eachOf = (op) => filters(op).some((v) => find(v, (w) => /^(?:\[\]|\*)$/.test(w.src?.path.at(-1) ?? '')));
// What of the request and which look-ups a value was made of, kept: every fact is
// asked for every record, and most speak of neither. One too large to be gone
// through may speak of anything.
const madeOf = gathered((w, out) => { out.seen = (out.seen ?? 0) + 1; if (w.src || w.call && dataOp(w)) out.push(w); });
const maySpeak = (v, about) => { const all = madeOf(v); return all.seen >= 4000 || all.some(about); };
// An answer made many ways has the same facts on each of them: what one of them
// was found to say is kept, with what was taken on trust for it.
const tied1 = new WeakMap();
const ties = (facts, about, record = null, many = false, own = whoAsks) => [...facts].some((f) => {
  if (!tied1.has(about)) tied1.set(about, new Map());
  const kept = tied1.get(about);
  if (!kept.has(f)) kept.set(f, []);
  let one = kept.get(f).find((q) => q.record === record && q.many === many && q.own === own && q.sure === sure && q.changing === changing);
  if (!one) {
    const before = taken;
    taken = null;
    one = { record, many, own, sure, changing, says: tiesOne(f, about, record, many, own), why: taken };
    kept.get(f).push(one);
    taken = before;
  }
  if (one.why) taken ??= one.why;
  return one.says;
});
function tiesOne(f, about, record, many, own) {
  // let ok = note.ownerId === me; if (query.force) ok = true
  if (f.t && f.v?.k === 'any' && f.v.alts.some((a) => a.v.k === 'c' && !!a.v.v && ![...a.facts].some(overAll) && !(a.facts.length && ties(a.facts, about, record, many, own)))) return false;
  if (f.is === 'caller' || f.is === 'tied') return f.ways.some((w) => !w.open) && f.ways.every((w) => (w.gone ? f.ways.some((q) => !q.gone && q.fact?.v !== w.fact.v) && !!find(w.fact.v, about) : w.open ? !changing && (w.fact.eq ?? [w.fact.v]).some((v) => find(v, about)) : overAll(w.fact ?? w) || ties([w.fact ?? w], about, record, many, own)));
  if (record && saidMine(f, record)) return true;
  // One of the ids looked at, or one row found: nothing about the rest.
  if (many && (found(f) && !(f.eq ?? f.v.deps ?? [f.v]).every((v) => v.k !== 'c') || (f.eq ?? [f.v]).some((v) => v && find(v, (w) => /^\d+$/.test(w.src?.path.at(-1) ?? '') || w.name === '0' && !!w.recv?.src || /^(?:0|\[\])$/.test(w.name ?? '') && !!w.recv && !!dataOp(w.recv) && !eachOf(dataOp(w.recv)) || /^(?:find|some|findLast|at)$/.test(w.name ?? '') && !!w.call)))) return false;
  // mine.length !== reasons.length: allTheirs() asks what it was held to.
  if (many && f.eq?.some((v) => v.name === 'length' && find(v, (w) => !!w.call && !!dataOp(w)))) return false;
  // The key a limiter counts by says nothing of whose the record is.
  if ((f.eq ?? [f.v]).some((v) => v && chain(v).some((l) => l.v.call && LIMITS.test(chain(l.v).map((q) => q.name ?? '').join(' '))))) return false;
  // Only the owner turned away: everyone else gets by.
  if (!f.t && !found(f) && !/^(?:err|error|errors)$/.test(f.v?.name ?? '') && !COMPARED.test(f.v?.op ?? '')) return false;
  // if (!allowed.has(order.storeId)) return 404, allowed being the stores of the caller's.
  if (f.t && /^(?:has|includes)$/.test(f.v?.name ?? '') && f.v.args?.length && f.v.recv?.keys?.some((q) => find(q, about)) && !!find(f.v.args[0], whoAsks, whoAsks.past)) return true;
  if (f.t && /^(?:has|includes)$/.test(f.v?.name ?? '') && f.v.args?.length && find(f.v.args[0], about) && ownIds(f.v.recv, whoAsks, {})) return true;
  // const mine = await findMany(...): a list is there with nothing in it.
  if (f.t && f.v?.k === 'x' && !f.eq && always(f.v)) return false;
  const sides = f.eq ?? (f.v ? [f.v] : []);
  // file.size > user.quota, file.region === user.region: many share those.
  if (COMPARED.test(f.v?.op ?? '') && !found(f)) return false;
  if (f.eq && !found(f) && f.eq.some((v) => SHARED.test(v.name ?? '') && find(v, own))) return false;
  // That the record is there says nothing of whose it is.
  // note.id === (query.from ?? id): the one looked at may be the other.
  const other = (w) => w.k === 'any' && w.alts.some((a) => a.v.src && !about(a.v));
  if (!sides.some((v) => maySpeak(v, about))) return false;
  const by = !f.eq && f.v?.call && toldBy(f.v);
  // member.role === 'owner': it has a role, so there is such a row, and what
  // that was asked for by says whose it is.
  const there = f.t && (f.eq ? f.eq.some((v) => (v.k === 'c' ? !!v.v : !find(v, (w) => !!w.src || !!w.call))) : f.v?.k === 'x' && !f.v.op);
  const itself = there ? new Set(sides.flatMap((v) => (v.k === 'any' ? v.alts.map((a) => a.v) : [v])).flatMap((v) => { const out = []; for (let at = v; at && !(at.call && dataOp(at)); at = at.recv) out.push(at); return rowOf(v) ? out : []; })) : null;
  // note.ownerId === (query.owner ?? me): held against whoever they say, unless only an administrator may say it.
  const named = (w) => w.k === 'any' && w.alts.some((a) => ['body', 'query', 'param', 'header'].includes(a.v.src?.in) && !own(a.v) && ![...a.facts].some(overAll));
  return sides.some((v) => find(v, (w) => own(w) && !readFrom(w, record), (w) => w === record || named(w) || !itself?.has(w) && !!own.past?.(w))) && sides.some((v) => find(v, about, other)) && (!by || trust(`whether ${by}() keeps the record to the caller could not be told`));
}
// canOpen(me, note), whose code was not read: it was given both, and what it
// asked of them is only its name's to say. A query that found a row, and a list
// that has the caller in it, say so themselves.
const toldBy = (v) => { const all = chain(v); return all.some((l) => l.v.call && (dataOp(l.v) || l.v.pure || l.v.store)) || /^(?:has|includes|some|every|find|equals?|isEqual|contains|test|match)$/.test(v.name ?? '') ? null : v.name ?? 'a call'; };
// if (rows.length !== ids.length) return 404, where rows are those of the ids
// that are the caller's: as many as were asked for, so every one of them is.
const sameList = (w, id) => !!w.src && partOf(id, w);
// ids.slice(0, 50), where it is those that were looked at and no others.
const cutFrom = (w, id) => w.name === 'slice' && !!w.pure && !!w.recv && sameList(w.recv, id);
function allTheirs(facts, id, table, op = null) {
  // A join may give one row twice, and so the count of one that is not theirs.
  const joined = (v) => chain(v).some((l) => /join/i.test(l.name ?? ''));
  const query = (v) => { const at = v?.k !== 'x' ? null : v.name === 'length' ? v.recv : v.name === 'count' ? v : null; const op = at && !joined(at) && dataOp(at); return op && !op.write && op.table === table && !op.sql ? op : null; };
  const counted = (v) => v?.k === 'x' && (v.name === 'length' && !!v.recv && sameList(v.recv, id) || !!v.unique && sameList(v.unique, id));
  // Every row the ids name was looked at, and none is another's.
  const whole = (list) => { const op = list?.k === 'x' && dataOp(list); return !!op && !op.write && op.table === table && !op.sql && !op.links.some((l) => /^(?:limit|take|offset|skip)$/.test(l.name ?? '')) && !op.given.some((v) => settled(v).k === 'obj' && ['take', 'skip', 'limit'].some((k) => settled(v).props.has(k))) && onlyIds(op, (w) => sameList(w, id)); };
  const theirs = (held) => !!held && [...held].some((q) => q.eq && q.t && q.eq.some((v) => isCaller(v)) && q.eq.some((v) => OWNER.test(v.name ?? '') || OWNS.test(v.name ?? '')));
  const none = (f) => { const at = (f.eq ?? f.v?.deps ?? [f.v]).find((v) => v?.name === 'length' && v.recv?.name === 'filter' && v.recv.without); return at && !found(f) && (f.eq ? f.t && f.eq.some((v) => v.k === 'c' && v.v === 0) : f.v === at ? !f.t : f.v?.op === '>' && !f.t && f.v.deps[0] === at && f.v.deps[1].v === 0) ? at.recv : null; };
  return [...facts].some((f) => {
    if (f.is === 'each') return whole(f.list) && theirs(f.held) || (sameList(f.list, id) || cutFrom(f.list, id) && !!op && op.given.some((g) => !!find(g, (w) => w === f.list))) && ties(f.held, (w) => !!w.src && partOf(w, id));
    const kept = f.eq && f.t && f.eq.find((v) => v?.name === 'length' && v.recv?.holding);
    if (kept && counted(f.eq.find((v) => v !== kept))) return whole(settled(kept.recv.deps[0])) && theirs(kept.recv.holding);
    const left = none(f);
    if (left) return whole(settled(left.deps[0])) && theirs(left.without);
    const [a, b] = f.eq && f.t ? f.eq : !f.t && f.v?.op === '<' ? f.v.deps : !f.t && f.v?.op === '>' ? [...f.v.deps].reverse() : [];
    const pairs = f.eq ? [[a, b], [b, a]] : [[a, b]];
    return pairs.some(([rows, ids]) => { const op = query(rows); return !!op && counted(ids) && asked(op).some((v) => scopes(v, whoAsks, id)) && asked(op).some((v) => scopes(v, (w) => sameList(w, id), id)); });
  });
}
// Asked for by the ids and nothing else: with archived = false beside them,
// the rows it leaves out were never looked at.
const PLAIN_STEP = /^(?:select\w*|from|selectFrom|drizzle|knex|createClient|collection|model|getRepository|orderBy|order|sort|toArray|lean|exec|execute|returning)$/;
function onlyIds(op, ids) {
  const only = (v) => { const o = settled(v); return ids(o) || (o.k === 'obj' ? o.props.size === 1 && !o.spread.length && [...o.props.values()].every(only) : o.k === 'x' && !!o.call && (o.name === 'and' ? o.args.length === 1 && only(o.args[0]) : /^(?:inArray|In|in)$/.test(o.name ?? '') && ids(settled(o.args.at(-1))))); };
  const steps = op.links.filter((l) => l.args?.length && !l.v.made && !PLAIN_STEP.test(l.name ?? ''));
  if (steps.length !== 1) return false;
  const [{ args }] = steps;
  const first = settled(args[0]);
  if (first.k === 'obj' && first.props.has('where')) return only(first.props.get('where'));
  return args.length === 1 ? only(first) : args.length === 2 && isStr(first) && /^(?:in|whereIn)$/.test(steps[0].name) && ids(settled(args[1]));
}
// Whether every way a record goes into an answer is one where it was tied.
function shown(v, record, facts, about, own = whoAsks, depth = 0) {
  const o = settled(v);
  if (depth > 12 || !find(o, (w) => w === record)) return true;
  if (ties(facts, about, record, false, own) || facts.some(overAll)) return true;
  if (o.k === 'any') return o.alts.every((a) => shown(a.v, record, [...facts, ...a.facts], about, own, depth + 1));
  if (o.k === 'obj') return [...o.props.values(), ...o.spread].every((w) => shown(w, record, facts, about, own, depth + 1));
  if (o.k === 'arr') return o.items.every((w) => shown(w, record, facts, about, own, depth + 1));
  if (o.holding) return ties([...o.holding], about, record, false, own);
  return false;
}

// The parameters of a statement that hold it to some rows: those of its own
// WHERE and of the tables it joins, not of a sub-select in what it shows, and
// not beside an OR that lets other rows by.
const JOINED = /\b(?:inner\s+join|(?<!left\s+|right\s+|full\s+|outer\s+)join)\b/i;
function heldTo(op, given) {
  const { sql } = op;
  const marks = placed(op);
  if (/^\s*insert\b/i.test(sql)) return given;
  // Which of them the text has a place for is not known, and one may have none.
  if (!marks) return given.filter((v) => !callerIn(v));
  const level = [];
  let d = 0;
  for (const ch of sql) { if (ch === ')') d--; level.push(d); if (ch === '(') d++; }
  const first = (re, from = 0) => { for (const m of sql.matchAll(new RegExp(re.source, 'gi'))) if (m.index >= from && level[m.index] === 0) return m.index; return -1; };
  const where = first(/\bwhere\b/);
  const join = first(JOINED);
  // hidden_for <> ?, or in a NOT EXISTS: whose rows it leaves out.
  const against = (at) => {
    if (/^(?:\?|\$\d+|\w*)\)*\s*is\s+(?:not\s+)?null\b/i.test(sql.slice(at))) return true;
    if (/(?:<>|!=|[<>]=?|\bi?like|\bnot\s+(?:i?like|in\s*\()|\bis\s+distinct\s+from|\bis\s+not)\s*\(?$/i.test(sql.slice(0, at).trimEnd())) return true;
    for (let q = at, depth = level[at]; q >= 0 && depth > 0; q--) if (sql[q] === '(' && level[q] < depth) { if (/\bnot\s+(?:exists|in)\s*$/i.test(sql.slice(0, q))) return true; depth = level[q]; }
    return false;
  };
  const end = first(/\b(?:returning|(?:order|group)\s+by|limit|offset|for\s+update)\b/, Math.max(where, 0));
  // exists (select 1 from members where user_id = ?): true of every row alike.
  const loose = (at) => {
    for (let q = at, depth = level[at]; q >= 0 && depth > 0; q--) if (sql[q] === '(' && level[q] < depth) {
      if (/\bexists\s*$/i.test(sql.slice(0, q))) {
        let to = q + 1;
        while (to < sql.length && level[to] > level[q]) to++;
        const inner = sql.slice(q, to);
        return !/[\w"`.]+\s*=\s*["`]?(?!(?:true|false|null|any|current_\w+)\b)[a-z_]/i.test(inner) && !/\b(?:using|natural|in)\b/i.test(inner) && !marks.some((m) => m.at > q && m.at < to && !callerIn(m.v) && m.v.k !== 'c');
      }
      depth = level[q];
    }
    return false;
  };
  const mine = marks.filter((m) => callerIn(m.v) && !against(m.at));
  const out = new Set();
  for (const m of marks) {
    const from = where >= 0 && m.at > where ? where : join >= 0 && m.at > join ? join : -1;
    if (from < 0 || end >= 0 && m.at > end) continue;
    // Each pair of brackets it stands in, outwards: every way through an OR
    // is the caller's.
    let ok = true;
    let [a, b] = [m.at, m.at];
    for (let depth = level[m.at]; ok && depth >= 0; depth--) {
      while (a > from && level[a - 1] >= depth) a--;
      while (b < sql.length - 1 && level[b + 1] >= depth) b++;
      const cuts = [...sql.slice(a, b + 1).matchAll(/\bor\b/gi)].map((q) => q.index + a).filter((q) => level[q] === depth);
      const parts = [a, ...cuts].map((q, i) => [q, cuts[i] ?? b + 1]);
      if (cuts.length) ok = parts.every(([p, q]) => mine.some((w) => w.at >= p && w.at < q) || !op.write && /public|publish|visib|shared|listed/i.test(sql.slice(p, q)));
    }
    if (ok && !against(m.at) && !loose(m.at)) out.add(m.v);
  }
  return [...out];
}
// What a query asks for, step by step, less the steps that turn a condition
// round or offer another way: neq(), orWhere(), where('user_id', '!=', me).
const TURNED = /^(?:neq?|not|whereNot|andWhereNot|nin)$/;

function asked(op) {
  const given = filters(op);
  if (op.sql) return heldTo(op, given);
  const drop = new Set();
  const picks = op.links.find((l) => l.name === 'select' && isStr(l.args?.[0]))?.args[0].v ?? '';
  for (const [i, l] of op.links.entries()) {
    if (!l.args) continue;
    // What is shown beside a row, or joined to it where there is one, picks none.
    if (/^(?:select\w*|(?:left|right|full)(?:Outer)?Join\w*|returning|orderBy|groupBy|populate)$/.test(l.name ?? '')) l.args.forEach((a) => drop.add(a));
    if (l.name === 'eq' && isStr(l.args[0]) && l.args[0].v.includes('.') && !picks.includes('!inner')) l.args.forEach((a) => drop.add(a));
    if (TURNED.test(l.name ?? '') || l.args.some((a) => isStr(a) && AGAINST.test(a.v))) l.args.forEach((a) => drop.add(a));
    // .or('id.eq.1,user_id.eq.2'), .where(id).orWhere(owner)
    if (/^or(?:[A-Z]\w*)?$/.test(l.name ?? '')) for (const q of op.links.slice(/^or$/.test(l.name) && !isCallerIn(l.args) ? i : 0, i + 1)) q.args?.forEach((a) => drop.add(a));
  }
  return [...given.filter((v) => !drop.has(v) && v.k !== 'fn'), ...built(op, true)];
}
// where((eb) => ...): what the function gives back. What $if() adds is there
// only sometimes, unless it is an administrator it is left out for.
const RULES_ALL = /admin|owner|staff|root/i;
const built = (op, sure = false) => (op.sql ? [] : op.links.flatMap((l) => (sure && /^(?:left|right|full)(?:Outer)?Join\w*$/.test(l.name ?? '') ? [] : sure && /^(?:\$if|when|if)$/.test(l.name ?? '') && !find(l.args?.[0] ?? l.v, (w) => RULES_ALL.test(w.name ?? '') || isStr(w) && RULES_ALL.test(w.v)) ? [] : (l.args?.some((a) => a.k === 'fn' || settled(a).k === 'obj' && settled(settled(a).props.get('where') ?? a).k === 'fn') ? (l.v.deps ?? []).filter((d) => d !== l.v.of && d.k !== 'fn') : []))));
const isCallerIn = (list) => list.some(callerIn);

// A row saved whole under an id the request names: it takes the place of
// whoever's row had that id, unless the owner is part of what must match.
function overwrites(op) {
  const link = op.links.find((l) => ['upsert', 'save', 'onConflictDoUpdate'].includes(l.name) && l.args);
  if (!link) return null;
  const how = link.name === 'save' ? null : settled(link.args.at(-1));
  if (how?.k === 'obj' && ['where', 'setWhere', 'targetWhere'].some((k) => callerIn(how.props.get(k) ?? { k: 'c' }))) return null;
  const on = how?.k === 'obj' ? how.props.get('target') ?? how.props.get('onConflict') : null;
  if (on && ((isStr(on) ? on.v.split(/\s*,\s*/) : (on.k === 'arr' ? on.items : [on]).map((q) => q.name ?? q.v ?? '')).some((c) => OWNER.test(c) || OWNS.test(c)))) return null;
  for (const v of op.rows) { const o = settled(v); if (o.k !== 'obj') continue; for (const [k, q] of o.props) { const w = settled(q); if (/^_?id$|^uuid$/i.test(k) && ['param', 'body', 'query'].includes(w.src?.in) && !w.verified) return w; } }
  return null;
}
// data: { notes: { connect: { id } } }: another's note becomes the caller's.
function joins(op, owned) {
  for (const row of op.rows) { const o = settled(row); if (o.k === 'obj') for (const [k, v] of o.props) {
    const by = settled(v).k === 'obj' && (settled(v).props.get('connect') ?? settled(v).props.get('set'));
    const id = by && requestId(by);
    const table = id && [...owned.asked].find((t) => t.replace(/s$/, '') === k.toLowerCase().replace(/s$/, ''));
    if (table && !scopes(by, isCaller, id)) return { id, table };
  } }
  return null;
}
// Row-level security: the database is told whose token it is asked with.
const asCaller = (op) => op.links.some((l) => /^\$?withAuth$/.test(l.name ?? '') && l.args?.some((a) => find(a, credential))) || ownToken(op) === true;
// { global: { headers: { Authorization } } }, setSession(token): the token itself,
// and no header that only stands beside the app's own key.
const withTheirToken = (op) => op.links.some((l) => /^(?:setSession|setAuth|auth|withAuth|authenticate)$/.test(l.name ?? '') && (l.args ?? []).some((a) => find(a, credential))) || !!find(op.links[0].v, (w) => w.k === 'obj' && [...w.props].some(([k, v]) => /^(?:authorization|cookies?|access_?token|auth_?token|token|jwt|session)$/i.test(k) && !!find(v, credential)))
  || (op.links[0].v.args ?? []).some((a) => settled(a).k !== 'obj' && !!find(a, credential));
// createClient(url, key, { accessToken: () => auth.getToken() }): whose token
// it is, or null where that is not known.
function ownToken(op) {
  const top = op.links.find((l) => (l.args ?? []).some((a) => settled(a).k === 'obj' && settled(a).props.has('accessToken')))?.v;
  if (!top) return false;
  const given = settled(settled(top.args.find((a) => settled(a).props?.has('accessToken'))).props.get('accessToken'));
  return (given.k === 'fn' ? top.deps ?? [] : [given]).some((v) => find(v, (w) => credential(w))) || null;
}

// SELECT ... WHERE user_id = ?, given that id: the query itself says that the
// rows have an owner.
const byOwner = (op, id, given = filters(op).flatMap((v) => (v.k === 'arr' ? v.items : [v]))) => !!op.sql && [...op.sql.matchAll(/(\w+)["`]?\s*=\s*(?:\?|\$(\d+))/g)].some((m) => {
  const nth = m[2] ? m[2] - 1 : op.sql.slice(0, m.index + m[0].length).split('?').length - 2;
  return OWNER.test(m[1]) && m.index > op.sql.search(/\bwhere\b/i) && !!given[nth] && !!find(given[nth], (w) => w === id);
});
// Whether a signature was made over the id: one in the address, or in a field
// beside those that were signed, is whoever sent it's to choose.
const covers = (over, id) => id.src?.in === 'body' && (!over || over.has(`body:${id.src.path.join('.')}`));
// A route's first access to a record by an id the request names that
// nothing ties to the caller: { found, judged }.
// c.json({ error: 'not yours', document }, 403): turned away, and given it.
const bears = (body, row, depth = 0) => depth < 4 && alts(settled(body)).some(({ v }) => v === row || v.k === 'obj' && [...v.props.values(), ...v.spread].some((w) => bears(w, row, depth + 1)) || v.k === 'arr' && v.items.some((w) => bears(w, row, depth + 1)));
// Other ways a record reaches whoever asked: a stream, the address they are
// sent to, a mail to where they say, a copy of it that is theirs.
// Each call some test of the route turns on. Kept, for it is asked of every call
// after every query, and a route may make thousands of either.
const askedOf = new WeakMap();
function askedIn(trace) {
  if (askedOf.has(trace)) return askedOf.get(trace);
  const out = new Set();
  const been = new Set();
  for (const q of trace.events) for (const f of q.facts) if (!been.has(f)) { been.add(f); for (const v of f.eq ?? [f.v]) if (v) find(v, (w) => { if (w.call) out.add(w); return false; }); }
  askedOf.set(trace, out);
  return out;
}
// Which later calls and redirects of a route hold each record it read.
const recordsIn = gathered((w, out) => { if (w.call && dataOp(w)) out.push(w); }, opens);
const later = new WeakMap();
const heldLater = (trace) => {
  if (later.has(trace)) return later.get(trace);
  const by = new Map();
  later.set(trace, by);
  trace.events.forEach((e, n) => {
    const given = e.type === 'call' ? e.v.args ?? [] : e.type === 'respond' && e.v.type === 'redirect' ? [e.v.to ?? UNDEF] : [];
    for (const w of new Set(given.flatMap((a) => recordsIn(a)))) (by.get(w) ?? by.set(w, []).get(w)).push(n);
  });
  return by;
};
const leaving = (trace, record, from) => (heldLater(trace).get(record) ?? []).filter((n) => n > from).map((n) => trace.events[n]).flatMap((e) => {
  const holds = (v) => recordsIn(v).includes(record);
  if (e.type === 'respond' && e.v.type === 'redirect' && find(e.v.to ?? UNDEF, (w) => w.call && w !== record && holds(w))) return [{ ...e, v: { body: e.v.to } }];
  if (e.type !== 'call') return [];
  const args = (e.v.args ?? []).filter(holds);
  if (!args.length) return [];
  if (/^write(?:ln|SSE)?$/.test(e.v.name ?? '') && chain(e.v).some((l) => l.v.stream)) return [{ ...e, v: { body: args[0] } }];
  const mail = args.map(settled).find((a) => a.k === 'obj' && a.props.has('to'));
  if (mail && find(mail.props.get('to'), (w) => ['body', 'query'].includes(w.src?.in))) return [{ ...e, v: { body: mail } }];
  const op = dataOp(e.v);
  // redis.setex(key, 300, JSON.stringify(rows)): kept in the app's own cache.
  if (!op && /^(?:ioredis|redis|@upstash\/redis|@vercel\/kv)$/.test(specOf(e.v) ?? '')) return [];
  const text = (v) => !!find(v, (w) => w.k === 'x' && !w.call && readFrom(w, record) && /^(?:body|content|text|html|data|notes?|description|payload|message|markdown)$/i.test(w.name ?? ''));
  if (op?.write && op.table === dataOp(record)?.table && op.rows.some(callerIn) && op.rows.some(text)) return [{ ...e, v: { body: args[0] } }];
  // stripe.refunds.create({ payment_intent: order.paymentIntentId }): done with it outside.
  const posts = e.v.name === 'fetch' && settled(e.v.args[1] ?? UNDEF).props?.has('method') && !/^(?:get|head)$/i.test(settled(settled(e.v.args[1]).props.get('method')).v ?? '');
  // capture and confirm end what its payer has approved; mayOpen(me, row) is
  // asked, and what comes back is what decides.
  const ends = posts ? /\/(?:capture|confirm|verify)\b[^/]*$/.test(spelt(e.v.args[0])) : /^(?:capture|confirm|verify)/.test(e.v.name ?? '');
  const asked = () => !posts && !PAYMENTS.test(specOf(e.v) ?? '') && askedIn(trace).has(e.v);
  if (!op && !mail && !ends && (posts || !e.v.missing && unread(e)) && !asked()) return [{ ...e, v: { body: { k: 'arr', items: args } } }];
  return [];
});
const ownRole = (v) => v?.k === 'x' && /^(?:role|type|userType)$/i.test(v.name ?? '') && callerIn(v) && !find(v, (w) => /member|team|org|workspace/i.test(dataOp(w)?.table ?? ''));
const RUNS_IT = /^(?:owner|(?:super_?)?admin(?:istrator)?)$/i;
const ownerRole = (facts) => [...facts].some((f) => f.t && (f.eq ? f.eq.some((v) => isStr(v) && /^owner$/i.test(v.v)) && f.eq.some(ownRole)
  : ['includes', 'has'].includes(f.v?.name) && f.v.recv?.k === 'arr' && f.v.recv.items.length > 0 && f.v.recv.items.every((q) => isStr(q) && RUNS_IT.test(q.v)) && (f.v.args ?? []).some((a) => ownRole(settled(a)))));
// Where the caller was looked up before the ways parted, that they are known
// either way says nothing: only what ties them to something the request names,
// or makes them an administrator, is worth keeping of each.
const holdsAsked = seeks((w) => ['param', 'body', 'query'].includes(w.src?.in) && !w.verified, opens, true);
keepEither('tied', (f) => {
  if (f.is === 'tied') return f;
  if (f.is && f.is !== 'admin') return null;
  const sides = (f.eq ?? [f.v]).filter(Boolean);
  return overAll(f) || f.t && !!sides.length && sides.some(holdsCaller) && sides.some(holdsAsked) ? { key: f.key, fact: f } : isOpen(f) ? { key: f.key, fact: f, open: true, empty: true } : null;
});
// What the caller was shown to have a part in, a step at a time: a team whose
// member they are, the project of that team, the task of that project.
// The columns of such a row that say which one it is: a boat of theirs has a type
// and a colour as well, and so has everybody's.
// Its modelId is of a model that anybody's may be: only its own, or a team's.
const SAYS_WHICH = /^(?:_?id|uuid|uid|sub|slug|ref|key|token|e?mail|user_?name|handle)$/i;
const saysWhich = (w, row) => SAYS_WHICH.test(w.name ?? '') || GROUP.test(w.name ?? '') || teamOf(w.name ?? '') && ID(w.name) || OWNER.test(w.name ?? '') || OWNS.test(w.name ?? '') || ID(w.name ?? '') && ofTable(w.name.replace(/_?(?:id|uuid)$/i, ''), dataOp(row).table);
// What a value of the caller's says: who they are ('who'), what they share with
// many ('many': a language, a plan, when they were last here), or something the
// name of which does not tell.
const BY_MANY = /^(?:regions?|country|countries|city|cities|state|province|locale|lang|language|timezone|currency|plan|tier|status|version|quota|level|theme|type|kind|active|enabled|roles?|permissions?|scopes?|gender|age|rank|grade|category|limit|count|total|balance|credits?|points|score|errors?|success|ok|valid|message)$/;
const PERSONAL = /^(?:phone|mobile|wallet|address|login|pubkey|did|account|principal|user|person|me|session|payload|claims|value|identity|subject|actor|owner|customer|profile)$/;
// Columns that some table pairs with a user: crew_members(user_id, crew_id).
let groups = new Set();
function kindOf(name, row) {
  if (SAYS_WHICH.test(name) || GROUP.test(name) || teamOf(name) && ID(name) || OWNER.test(name) || OWNS.test(name)) return 'who';
  const words = wordsOf(name);
  if (words.some((w) => BY_MANY.test(w)) || /^(?:is|has|can|last|first)$/.test(words[0] ?? '') || /^(?:at|date|time|on|since|until)$/.test(words.at(-1) ?? '')) return 'many';
  if (ID(name) && groups.has(plain(name))) return 'who';
  // githubUserId, and not managerUserId.
  if (/user_?id$/i.test(name) && !/manager|invit|parent|assign|target|other|refer|friend|owner|last|added|created|partner/i.test(name)) return 'who';
  if (PERSONAL.test(words.at(-1) ?? '') || ID(name) && row && ofTable(name.replace(/_?(?:id|uuid)$/i, ''), dataOp(row)?.table)) return 'who';
  return 'maybe';
}
const PLACED = (w) => w.k === 'x' && !w.call && !w.src && !w.pure && !w.conv && !!w.recv && !/^(?:\d+|length|count|data|rows|results?)$/.test(w.name ?? '');
// and(...), String(...): what is in it is looked at, not the whole of it.
const HOLDER = /^(?:and|or|eq|equals?|is|in|inArray|where|andWhere|match|sql|raw|val|String|Number|BigInt|parseInt|toString|trim|toLowerCase|toUpperCase|ObjectId|then|either)$/;
function identifies(w) {
  if (w.k !== 'x' || w.pure || w.conv || w.op || w.tagged || (w.call || !w.recv) && HOLDER.test(w.name ?? '')) return false;
  if (w.call || !PLACED(w)) return true;
  const kind = kindOf(w.name ?? '', rowOf(w));
  return kind === 'who' || kind === 'maybe' && trust(`whether the caller's ${w.name} is theirs alone, or a group's they belong to, could not be told`);
}
const whoAsks = Object.assign((w) => isCaller(w) && identifies(w), { past: (w) => PLACED(w) && isCaller(w) });
// What lets a route pass in silence is asked twice: first by what the code
// shows alone, then with what only a name or a habit says. What passes the
// second time is named, with what was taken on trust.
let sure = false;
let taken = null;
const trust = (why) => { if (sure) return false; taken ??= why; return true; };
function passes(ask) {
  sure = true;
  try { if (ask()) return { shown: true }; } finally { sure = false; }
  taken = null;
  return ask() ? { shown: !taken, why: taken } : null;
}
function reached(facts, base, id, record) {
  const known = new Map();
  const signedIn = sessionsIn(facts);
  const me = ((by) => (signedIn.length ? (w) => by(w) || ID(w.name ?? '') && signedIn.includes(rowOf(w)) : by))(callerOf(facts));
  // How that row was found is not looked at for a column that says nothing.
  // Nor is a value handed to a query whose text has no place for it.
  const unread = (w) => { const q = w.call ? dataOp(w) : null; const marks = q?.sql ? placed(q) : null; return !!marks && !marks.some((m) => callerIn(m.v)) && isCallerIn(parameters(q)); };
  const past = (w) => PLACED(w) && (!!rowOf(w) || me(w)) || unread(w);
  // The session kept under the token they came with.
  const byTheirKey = (row) => filters(dataOp(row)).some((v) => find(v, credential, past));
  // What an answer took on trust is kept with it, and said again with it.
  const answered = (key, ask) => {
    if (!known.has(key)) {
      const before = taken;
      const one = { says: false, why: null };
      known.set(key, one);
      taken = null;
      one.says = ask();
      one.why = taken;
      taken = before;
    }
    const one = known.get(key);
    if (one.why) taken ??= one.why;
    return one.says;
  };
  const theirs = (row, depth) => answered(row, () => {
    const mine = Object.assign((q) => near(base)(q, depth + 1), { past });
    return asked(dataOp(row)).some((v) => scopes(v, mine, id)) || ties(base, (q) => readFrom(q, row), row, false, mine);
  });
  const near = (on) => (w, depth = 0) => {
    const row = depth < 5 ? rowOf(w) : null;
    // A row found by the caller's language is not the caller's.
    const by = row ?? (depth < 5 && w.call && dataOp(w) && !dataOp(w).write ? w : null);
    if (me(w)) return identifies(w) && !(by && unread(by)) && (!by || by === record || !isCallerIn(filters(dataOp(by))) || byTheirKey(by) || theirs(by, depth));
    // The token they came with holds more than what was checked of it.
    if (w.src) { if (partOf(w, id) || ['header', 'cookie'].includes(w.src.in) && credential(w)) return false; const key = `${on === facts}${w.src.in}:${w.src.path.join('.')}`; return answered(key, () => depth < 5 && ties(on, (q) => sameField(q, w), null, false, Object.assign((q) => near(on)(q, depth + 1), { past }))); }
    return !!row && row !== record && saysWhich(w, row) && theirs(row, depth);
  };
  return Object.assign(near(facts), { past });
}
// A share token, a one-time code: whoever holds it was given it, for the row
// it is kept in. A code of a product is a word, and Prisma asks nothing where
// it was not sent.
// /tickets/:ticket and /invites/:invite name a row, unless what they are held
// against says that a secret is kept there.
const ONLY_A_SECRET = /(?:token|secret|signature|\bsig|hmac|\botp|password|passcode|passphrase|api_?-?key|access_?-?key|jwt|bearer|nonce)$/i;
const ofTable = (name, table) => ((plain) => plain(name) === plain(table ?? ''))((s) => s.replace(/_/g, '').replace(/s$/i, '').toLowerCase());
const wasSent = (w, facts) => w.src.in === 'param' || w.src.in !== 'header' && !!w.src.valid && !!w.schema?.type && !w.schema.optional || [...facts].some((f) => f.t && f.v === w);
const asSecret = (op, facts, keeps, given_) => (w) => {
  if (!['param', 'body', 'query', 'header'].includes(w.src?.in) || w.cred || w.verified || !w.src.path.length) return false;
  // The reset itself, by an id nobody can guess.
  if ((given_ || wasSent(w, facts)) && SECRET_ROW.test(op.table ?? '') && heldOn(op, (q) => q === w || sameField(q, w)).some((c) => /^_?id$/i.test(c) && keeps(op, [c]))) return true;
  if (!credential(w)) return false;
  const name = w.src.path.at(-1);
  if (/(?:^|_)id$|Id$/.test(name) || !given_ && !wasSent(w, facts)) return false;
  const on = heldOn(op, (q) => q === w || sameField(q, w));
  return on.some((c) => c && keeps(op, [c])) || ONLY_A_SECRET.test(name) && !(w.src.in === 'param' && ofTable(name, op.table)) && trust(`whether the ${name} it is asked for by is a secret nobody can guess could not be told`);
};
const LEAVES_OUT = /^(?:@prisma\/|\.prisma\/|typeorm$)/;
function bySecret(op, id, facts, keeps) {
  const holds = asSecret(op, facts, keeps, !op.links.some((l) => LEAVES_OUT.test(specOf(l.v) ?? '')));
  return holds(id) || asked(op).some((v) => scopes(v, (w) => holds(w) && !partOf(id, w), id));
}
// The row as it stands, and not a name or a picture out of it.
const handsOver = (body, record, depth = 0) => !!body && depth < 6 && alts(settled(body)).some(({ v }) => v === record || v.k === 'x' && !v.call && /^\d+$/.test(v.name ?? '') && v.recv === record || v.k === 'obj' && [...v.props.values(), ...v.spread].some((w) => handsOver(w, record, depth + 1)) || v.k === 'arr' && v.items.some((w) => handsOver(w, record, depth + 1)));
// Of someone else's row, more than who they are: their address, their phone.
const SHOWN = /^(?:_?id|uuid|uid|slug|handle|(?:user|nick|first|last|full|display|given|family)?_?name|(?:profile_?)?(?:avatar|image|picture|photo)(?:_?(?:url|key|path|src))?|bio|(?:is_?)?(?:private|verified|public)|(?:is_?)?(?:follow(?:ed|ers?|ing)|blocked|muted|friends)(?:_?by)?(?:_?counts?)?)$/i;
const OF_SHOWN = /^(?:url|src|key|path|length|\d+)$/i;
const onlyItsId = (body, record) => !find(body, (w) => w === record || !!w.call && opaque(w) && !!find(w, (q) => q === record), (w) => w.k === 'x' && !w.call && /^_?id$/i.test(w.name ?? '') && readFrom(w, record));
const tellsMore = (body, record) => !!find(body, (w) => {
  if (w.k !== 'x' || w.call || w === record || !readFrom(w, record)) return false;
  const names = chain(w).slice(chain(record).length).filter((l) => !l.args).map((l) => l.name ?? '');
  while (/^(?:\d+|data|rows|results?)$/.test(names[0] ?? '')) names.shift();
  return names.length > 0 && !(SHOWN.test(names[0]) && names.slice(1).every((n) => OF_SHOWN.test(n)));
}, (w) => w === record || opaque(w));
// What an answer holds of a row: the columns, or '*' for all of it.
function fieldsOf(body, record) {
  const out = new Set();
  const its = (w) => w.k === 'x' && !w.call && readFrom(w, record);
  find(body, (w) => {
    if (w === record) out.add('*');
    else if (its(w)) { const names = chain(w).slice(chain(record).length).filter((l) => !l.args).map((l) => l.name ?? ''); while (/^(?:\d+|data|rows|results?)$/.test(names[0] ?? '')) names.shift(); out.add(names[0] ?? '*'); }
    return false;
  }, (w) => w === record || its(w));
  return out;
}
// Whoever is followed or blocked is somebody else.
const FOLLOWS = /follow|friend|block|mute/i;
// One more like, beside the row that says whose it is. What the column counts
// is said in full, or is what the other table is a list of: a hold is written
// beside an inventory_count, and is no inventory.
const COUNTED = /^(?:up|down)?(?:likes?|votes?|views?|follow(?:s|ers?|ing)?|claps?|reactions?|favou?rites?|bookmarks?|reposts?)$/;
// Shares may be of a company, and stars and hearts be what a player spends.
const COUNTED_IF_SAID = /^(?:shares?|stars?|hearts?)$/;
const COUNTING = /^(?:counts?|counter|cnt|num|number|no|of|total|up|down|cached)$/;
const wordsOf = (s) => s.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split('_').filter(Boolean);
const one = (w) => w.replace(/ies$/, 'y').replace(/s$/, '');
function counts(column, tables) {
  const all = wordsOf(column);
  const what = all.filter((w) => !COUNTING.test(w));
  return what.length > 0 && (what.every((w) => COUNTED.test(w) || what.length < all.length && COUNTED_IF_SAID.test(w)) || what.length < all.length && tables.some((t) => ((of) => what.every((w) => of.includes(one(w))))(wordsOf(t).map(one))));
}
const oneMore = (v) => { const o = settled(v); return o.k === 'x' && (['+', '-'].includes(o.op) && o.deps?.some((d) => settled(d).v === 1) || o.name === 'sql' && /^\s*(?:\w+\((?:\s*0\s*,\s*)?)?\$?\{\}\s*[+-]\s*1\b/.test(shape(o.args?.[0]) ?? '')) || o.k === 'obj' && o.props.size === 1 && ['increment', 'decrement'].some((k) => settled(o.props.get(k) ?? UNDEF).v === 1); };
function tallied(op, id, all) {
  if (!op.write || !op.rows.length) return false;
  const beside = all.filter((q) => q.op.write && q.op.table && q.op.table !== op.table && q.op.rows.some(callerIn)).map((q) => q.op.table);
  const only = op.sql ? /\bset\s+["`]?(\w+)["`]?\s*=\s*[^,]*?\1["`]?\s*[+-]\s*1\b[^,]*?\bwhere\b/i.test(op.sql) && counts(op.sql.match(/\bset\s+["`]?(\w+)/i)[1], beside)
    : op.rows.some((q) => settled(q).k === 'obj') && op.rows.every((q) => { const o = settled(q); return o.k !== 'obj' ? !find(o, (w) => !!w.src) : !o.spread.length && o.props.size === 1 && [...o.props].every(([k, v]) => counts(k, beside) && oneMore(v)); });
  return only && all.some((q) => q.op.write && q.op.table !== op.table && (q.op.rows.some(callerIn) && q.op.rows.some((v) => find(v, (w) => sameField(w, id))) || filters(q.op).some(callerIn) && filters(q.op).some((v) => find(v, (w) => sameField(w, id)))));
}
// A row found by a secret, or whose own secret was asked for: a card's token,
// charged for an order's total, says nothing of whose the order is.
const isOf = (by, row) => readFrom(by, row) || filters(dataOp(row)).some((v) => find(v, credential)) || !!find(by, (w) => rowOf(w) === row && keepsSecret(dataOp(row).table, w.name ?? ''));
// The rows found by what was sent in the body or the path that say who signed
// in: a session, or somebody's own row.
const sessionsIn = (facts) => authsIn(facts).filter((a) => a.kind !== 'secret' && a.by && !callerIn(a.by)).flatMap((a) => { const row = find(a.by, (w) => !!w.call && !!dataOp(w) && !dataOp(w).write); return row && ofPerson(dataOp(row)) !== false && isOf(a.by, row) ? [row] : []; });
// Rows made to be used once by whoever was sent the id.
const SECRET_ROW = /token|verif|(?<!p)reset|invit|magic|recover|confirm|one_?time/i;
const SECRET_BESIDE = /^(?:\w+_)?(?:token|hash(?:ed)?|digest|secret|code|otp|pin|api_?key|key_?hash)$|(?:Token|Hash|Digest|Secret|Code|Otp|Pin|ApiKey)$|(?:token|hashed|secret|code|key)_?(?:hash|digest|token)$/;
const spelt = (v) => { const w = settled(v ?? UNDEF); return isStr(w) ? w.v : w.k === 'tpl' ? w.parts.map((p) => (typeof p === 'string' ? p : 'x')).join('') : ''; };
// That it is used once, or for a while, its columns show.
const RUNS_OUT = /expir|(?:used|consumed|accepted|redeemed|claimed|revoked)(?:_?(?:at|by|on))?$|^valid_?(?:until|to)$|^ttl$/i;
// Null where neither its name nor its columns say.
const ofPerson = (op) => PEOPLE.test(op.table ?? '') || /session|login|sign_?in/i.test(op.table ?? '') || (op.columns ? op.columns.some((c) => OWNER.test(c) || OWNS.test(c) || SELLS.test(c) || /^e?mail$/i.test(c)) || (op.columns.some((c) => /\w(?:_id|Id)$/.test(c) && !GROUP.test(c) && !teamOf(c)) ? null : false) : null);
// if (!note) return 404: there is one, and that is all that was asked.
const onlyThere = (f) => { if (!f.t || f.eq || f.v?.k !== 'x') return false; const read = /^(?:0|rows|data)$/.test(f.v.name ?? '') && f.v.recv ? f.v.recv : f.v; return !!read.call && !!dataOp(read) && !dataOp(read).write && !asksMore(dataOp(read)); };
const asksMore = (op) => (op.sql ? /\bwhere\b[^;]*\band\b/i.test(op.sql) : new Set(columnsHeld(op).map(([c]) => c).filter(Boolean)).size > 1);
// What was asked one way or another, each by itself.
const each = (f) => (f.ways ? f.ways.flatMap((w) => each(w.fact ?? w)) : [f]);
// A column that may say whose a row is, though it has no name that does, or null
// where each is shown not to: what it points to is a table that was read and
// that belongs to nobody. A payslip has an employee_id, a page a language_id.
// orders(customer, email, address): somebody is named, if by no id.
const NAMES_WHOM = /^(?:customer|client|buyer|patient|guest|recipient|subscriber|passenger|student|tenant|payer)(?:_?(?:name|phone))?$|e_?mail(?:_?address)?$/i;
const BY = /(?:_by|By)$|^(?:user_?name|login)$/;
function mayBelong(cols, op, table, named, depth = 0, been = new Set()) {
  been.add(tableName(table));
  for (const c of cols) {
    const def = declared(op, cols, c);
    if (/^_?id$|^uuid$/i.test(c) || plain(c) === `${tableName(table)}id`) continue;
    const ofRow = /\w(?:_id|Id|_uuid|Uuid)$/.test(c);
    if (!ofRow && !def.to) { if (BY.test(c)) return c; continue; }
    const to = def.to ?? c.replace(/_?(?:id|uuid)$/i, '');
    if (been.has(tableName(to)) || /^(?:parent|root|previous|next|original)$/i.test(to)) continue;
    const there = PEOPLE.test(to.toLowerCase()) || depth > 3 ? null : named(to);
    if (!there || there.some((k) => OWNER.test(k) || OWNS.test(k) || GROUP.test(k)) || mayBelong(there, null, to, named, depth + 1, been)) return c;
  }
  return null;
}
// A token or a session made out to the user a row names, and nothing asked of
// the caller that whoever sent the id could not answer.
const MAKES = /^(?:sign(?:JWT|Token|Async)?|(?:create|start|new|issue|generate)\w*(?:Session|Token|Jwt))$/i;
// Whether something the caller sent was held against what is kept of them.
function provedAt(facts) {
  const asks = (v) => !!v && !!find(v, (w) => !!w.recv && !!rowOf(w) && !/^\d*$|^length$|expir|At$|_at$/i.test(w.name ?? '') || !!w.call && !w.pure && !!w.args?.length && !dataOp(w) && !/limit|consume/i.test(w.name ?? ''), (w) => !!w.call && !!dataOp(w) || /limit|consume/i.test(w.name ?? ''));
  // That the row is there, and how many there are, proves nobody: what was sent
  // has to be held against what the row keeps.
  const sent = (v) => !!v && !!find(v, (w) => !!w.src && !w.verified, (w) => !!w.call && !!dataOp(w));
  const column = (v) => !!v && !!find(v, (w) => !!w.recv && !!rowOf(w) && w.name !== 'length', (w) => !!w.call && !!dataOp(w));
  const proof = (f) => { const sides = f.eq ?? [f.v]; return sides.some(asks) && (!sides.some(column) || sides.some(sent)); };
  return [...facts].some((f) => f.is === 'auth' || f.ways || proof(f));
}
// sign({ sub: body.email }): a session for whoever the request says, which only
// the account that is made with it in the same breath may have for the asking.
const IDENTITY = /^(?:sub|id|uid|user_?id|email|phone|username)$/i;
function namesItself(trace) {
  const made = (w) => trace.events.some((q) => { const o = q.type === 'call' && dataOp(q.v); return !!o?.write && !/delete|remove|destroy/i.test(o.verb ?? '') && o.rows.some((v) => !!find(v, (u) => sameField(u, w))); });
  const said = (v) => find(v, (w) => w.k === 'obj' && [...w.props].some(([k, u]) => IDENTITY.test(k) && !!find(u, (x) => ['param', 'body', 'query'].includes(x.src?.in) && !x.verified && !made(x), (x) => !!x.call && !x.pure)));
  const makes = (w) => !!w.call && !dataOp(w) && MAKES.test(w.name ?? '') && (w.args ?? []).slice(0, 1).some(said);
  return trace.events.some((q) => (q.type === 'call' ? makes(q.v) : q.type === 'respond' && !!q.v.body && !!find(q.v.body, makes)) && !provedAt(q.facts));
}
function unprovedLogin(trace, row, i) {
  const its = (v) => !!v && !!find(v, (w) => readFrom(w, row) && (ID(w.name ?? '') || OWNER.test(w.name ?? '') || WHOM.test(w.name ?? '')));
  const at = trace.events.find((q, n) => n > i && (q.type === 'call' && !dataOp(q.v) && MAKES.test(q.v.name ?? '') && (q.v.args ?? []).some(its) || q.type === 'respond' && !!q.v.body && !!find(q.v.body, (w) => !!w.call && !dataOp(w) && MAKES.test(w.name ?? '') && (w.args ?? []).some(its)) || q.type === 'cookie' && !q.gone && its(q.value) || q.type === 'call' && dataOp(q.v)?.write && /session/i.test(dataOp(q.v).table ?? '') && dataOp(q.v).rows.some(its)));
  // where email = ? and password_hash = ?: the query itself asked for the proof.
  const { table } = dataOp(row);
  if (!at || heldOn(dataOp(row), (w) => !!w.src || !!w.call && !w.pure && !dataOp(w)).some((c) => keepsSecret(table, c))) return null;
  return provedAt(at.facts) ? null : at;
}
const unproved = (op) => `it signs the caller in as whoever the row of ${op.table ?? 'a table'} found by what was sent names, and whether they proved to be them could not be told`;
const cameOf = (w) => { if (w.k !== 'x' || w.call) return null; for (let at = w.recv; at; at = at.recv) if (at.call && dataOp(at)) return at; return null; };
// The query itself asks for the caller's, and not only through a row read before.
const directly = (at, signedIn = []) => { const q = dataOp(at.v ?? at); return !!q && !!find({ k: 'arr', items: [...(q.sql ? q.given : filters(q)), ...q.write ? q.rows : []] }, (w) => w.k === 'x' && !w.op && isCaller(w) && !(w.call && (dataOp(w) || HOLDER.test(w.name ?? ''))) && !((from) => from && !signedIn.includes(from) && !(!dataOp(from).write && filters(dataOp(from)).some((v) => find(v, credential))))(cameOf(w)), (w) => !!w.call && !!dataOp(w)); };
const rowIn = (v, but) => { const by = v && find(v, (w) => { const q = cameOf(w); return !!q && !but.includes(q); }); return by && cameOf(by); };
// insert(reviews).values({ bookingId: body.bookingId }): kept under a row that
// other routes keep to its owner: [the id that was sent, that row's table].
function addsUnder(op, cols, columnsNamed, owned) {
  if (!/^(?:insert|create|save|add)/i.test(op.verb)) return [];
  const own = (t) => [...owned.asked].some((q) => tableName(q) === tableName(t));
  return op.rows.map(settled).filter((o) => o.k === 'obj').flatMap((o) => [...o.props]).flatMap(([k, v]) => {
    if (!ID(k) || /^_?id$|^uuid$/i.test(k) || OWNER.test(k) || OWNS.test(k)) return [];
    const row = loaded(v);
    const id = row ? filters(dataOp(row)).map(requestId).find(Boolean) : requestId(v);
    const to = (row && dataOp(row).table) ?? declared(op, cols, k).to ?? k.replace(/_?(?:id|uuid)$/i, '');
    const there = columnsNamed(to);
    // Found by the key they came with: that is who they are.
    if (row && filters(dataOp(row)).some((q) => find(q, credential))) return [];
    return id && there && !PEOPLE.test(to) && ![...owned.listed.keys()].some((q) => tableName(q) === tableName(to)) && (groups.has(plain(k)) || there.some((c) => OWNER.test(c) || OWNS.test(c)) && own(to)) ? [{ id, row, to }] : [];
  });
}
// insert(guides).values({ workspaceId: body.workspaceId }), where the rest of the
// app writes the caller's own there.
function elsewhereTo(op, owned) {
  if (!/^(?:insert|create|save|add)/i.test(op.verb)) return null;
  for (const [k, v] of teamsOf(op)) if (owned.teams.has(plain(k))) for (const a of alts(settled(v))) { const id = requestId(a.v); if (id) return { id, row: null, to: k }; }
  return null;
}
// An administrator by a role that is kept beside a team: of that one alone.
const ofOneTeam = (facts, columnsOf) => [...facts].filter((f) => adminAt([f])).every((f) => { const role = [...f.eq ?? [f.v], ...(f.v?.deps ?? []).map((d) => d.picked)].map((v) => v && find(v, (w) => w.k === 'x' && !w.call && /role|admin/i.test(w.name ?? '') && !!rowOf(w))).find(Boolean); return !!role && !!columnsOf(dataOp(rowOf(role)))?.some((c) => teamOf(c)); });
// The look-up that says what part the caller has in it: not the record's own.
const partIn = (f, records) => { for (const g of each(f)) for (const v of g.eq ?? [g.v]) { const w = v && find(v, (q) => !!q.call && !!dataOp(q) && !dataOp(q).write && !records.includes(q) && find({ k: 'arr', items: filters(dataOp(q)) }, isCaller)); if (w) return w; } return null; };
const every = (f) => f && { ...f, v: f.v ?? f.list };
function judge(r, on, { of: columnsOf, named: tableNamed, everywhere, groups: paired }, owned, random) {
  let judged = 0;
  groups = paired();
  const all = accesses(r.trace);
  let made = null;
  // Looked up and then taken away: it opens the way once. A route that is there
  // to delete says nothing of that.
  const takenAway = (table) => r.method !== 'DELETE' && all.some(({ op }) => !op.write && op.table === table) && all.some(({ op }) => op.write && op.table === table && /delete|remove|destroy/i.test(op.verb ?? ''));
  // A column keeps a secret where it is filled with something nobody can guess;
  // by its name alone, it is taken to.
  const keeps = (q, path) => {
    const column = path.at(-1) ?? '';
    let def = declared(q, columnsOf(q), column);
    const known = columnsOf(q);
    if (known && !known.some((c) => plain(c) === plain(column))) { const all = everywhere(column); if (all.length && all.every((d) => d.random)) def = all[0]; }
    const filled = random.get(tableName(q?.table))?.get(plain(column));
    // apiTokens(id, hash, expires_at): the secret is the hash, and the id is shown in every list.
    if ((def.random || filled) && /^_?id$/i.test(column) && known?.some((c) => plain(c) !== plain(column) && SECRET_BESIDE.test(c))) return false;
    if (def.random || filled) { made = def.random ? def.at : filled; return keepsSecret(q?.table, column) || SECRET_ROW.test(q?.table ?? '') && (!!known?.some((c) => RUNS_OUT.test(c)) || takenAway(q.table) || trust(`whether the id of a row of ${q.table} is told to nobody but whom it is for could not be told`)); }
    return !def.counted && path.some((c) => keepsSecret(q?.table, c)) && trust(`whether ${q?.table ?? 'a row'}.${column} is a secret nobody can guess could not be told`);
  };
  // Told to the database, for its own rules to use.
  const session = all.some(({ op }) => op.sql && /set_config|\bset\s+(?:local|session)\b/i.test(op.sql) && op.given.some(callerIn));
  for (const { e, i, op } of on.each(all)) {
    const given = [...filters(op), ...built(op)];
    let id = given.map(requestId).find(Boolean);
    const over = !id && overwrites(op);
    if (over) id = over;
    changing = op.write;
    const taken = !over && op.write && joins(op, owned);
    if (taken && !ties(e.facts, (w) => w === taken.id || sameField(w, taken.id)) && authAt(r.trace, e.facts, i).ok && !adminAt(e.facts)) return { found: on.hit({ e, op: { ...op, table: taken.table }, id: taken.id, cols: null }), judged: judged + 1 };
    const row = id || !op.write ? null : given.map(loaded).find(Boolean) ?? (op.call === 'flush' ? given.find((v) => !!v.call && !!dataOp(v)) : null);
    const first = row && dataOp(row);
    if (row) id = filters(first).map(requestId).find(Boolean);
    // /letters/:code: no word for an id, and a column that no two rows share.
    const key = id ? null : byUnique(op, columnsOf(op)) ?? (op.write ? null : whom(op));
    id ??= key;
    if (!id) {
      const auth = op.write ? null : authAt(r.trace, e.facts, i);
      if (auth && !auth.ok && !auth.maybe && given.some((v) => find(v, (w) => ['param', 'body', 'query'].includes(w.src?.in) && !w.verified, opens)) && unprovedLogin(r.trace, e.v, i)) { on.unsure(unproved(op)); continue; }
      const known = op.write && ((by) => by.ok && by.kind !== 'secret')(authAt(r.trace, e.facts, i));
      const under = known && !adminAt(e.facts) ? addsUnder(op, columnsOf(op), tableNamed, owned) : [];
      const astray = known && ofOneTeam(e.facts, columnsOf) && elsewhereTo(op, owned);
      const loose = under.find((u) => { const is = (w) => w === u.row || sameField(w, u.id); return !passes(() => ties(e.facts, is, u.row, false, reached(e.facts, e.facts, u.id, u.row)) || !!u.row && [...asked(dataOp(u.row))].some((v) => scopes(v, reached(e.facts, e.facts, u.id, u.row), u.id)))?.shown; });
      if (loose) on.unsure(`whether the row of ${loose.to} it adds to is one the caller may add to could not be told`);
      else if (astray && !passes(() => ties(e.facts, (w) => sameField(w, astray.id), undefined, false, reached(e.facts, e.facts, astray.id)))?.shown) on.unsure(`the request may name the ${astray.to} of what it adds to ${op.table ?? 'a table'}, where other routes use the caller's own, and whether that is meant could not be told`);
      else on.safe('picks-none-by-request', r);
      continue;
    }
    // Read first, and the caller asked for afterwards: the answers say who sees it.
    const good = op.write ? null : new Set(answers(r.trace));
    let out = op.write ? [] : [...r.trace.events.filter((a) => a.type === 'respond' && a.v.body && (good.has(a) ? [...within(a.v.body)].includes(e.v) : bears(a.v.body, e.v))), ...leaving(r.trace, e.v, i)];
    let auth = authAt(r.trace, e.facts, i);
    // A stranger is told the title, and whoever is signed in gets all of it.
    const strangers = out.length < 2 ? [] : out.filter((a) => ((q) => !q.ok && !q.maybe)(authAt(r.trace, a.facts)));
    const told = new Set(strangers.flatMap((a) => [...fieldsOf(a.v.body, e.v)]));
    const more = !strangers.length || told.has('*') ? [] : out.filter((a) => authAt(r.trace, a.facts).ok && [...fieldsOf(a.v.body, e.v)].some((k) => !told.has(k)));
    if (more.length) { out = more; auth = authAt(r.trace, more[0].facts); }
    if (!auth.ok && !auth.maybe && out.length) auth = out.map((a) => authAt(r.trace, a.facts)).find((a) => !a.ok) ?? authAt(r.trace, out[0].facts);
    if (!auth.ok) { if (auth.maybe) on.unsure(auth.maybe); else if (!op.write && unprovedLogin(r.trace, e.v, i)) on.unsure(unproved(op)); else on.safe('open-to-everyone', r); continue; }
    // row.code !== code: the secret is that of the row itself, and no key of the app's.
    const heldTo = (facts) => [...facts].find((f) => f.t && f.eq?.some((v) => find(v, (w) => !!w.recv && !w.call && !!op.table && !!rowOf(w) && dataOp(rowOf(w))?.table === op.table && keepsSecret(op.table, w.name ?? ''))) && f.eq.some((v) => find(v, (w) => ['param', 'body', 'query'].includes(w.src?.in))));
    const held = auth.kind === 'secret' && (heldTo(e.facts) ?? (!op.write && out.length && out.every((q) => heldTo(q.facts)) ? heldTo(out[0].facts) : null));
    if (held) { on.safe('proved-secret', held); continue; }
    if (auth.kind === 'secret') { on.safe('app-key', shownBy(r.trace, auth)); continue; }
    const signed = [...e.facts].find((f) => signedBy(f) && covers(signedOver(f), id));
    if (signed) { on.safe('signed-over', signed); continue; }
    const place = adminAt(e.facts) ? placeOf(e.facts, columnsOf, op) : null;
    if (adminAt(e.facts) && !place && !overOther(e.facts, [...given, ...(first ? filters(first) : [])])) { on.safe('administrator', [...e.facts].find((f) => adminAt([f]))); continue; }
    judged++;
    if (!op.write && !out.length && !r.trace.cut && !r.trace.opaque) { on.safe('answers-with-none-of-it', r); continue; }
    let onTrust = place?.account ? place.why : null;
    if (op.sql && !placed(op) && given.some(callerIn)) onTrust ??= 'whether the SQL has a place for the caller\'s id could not be told';
    // Lets it by for good, or keeps what it was let by on.
    const by = (mine = known()) => { let at = e.v; for (let n = 0; n < 5 && !directly(at, sessionsIn(e.facts)); n++) { const on = n ? null : steps.find((v) => scopes(v, mine, id)); const next = rowIn(on, [at]) ?? rowIn({ k: 'arr', items: ((q) => [...filters(q), ...q.write ? q.rows : []])(at === e.v ? op : dataOp(at)) }, [at]) ?? (n ? null : row); if (!next || next === at) break; at = next; } return at === e.v ? e : at; };
    const settledBy = (key, ask, on_) => { const by = passes(ask); if (by && !by.shown) onTrust ??= by.why; if (!by?.shown) return false; sure = true; try { on.safe(typeof key === 'function' ? key() : key, [on_(), row, e].find((q) => restsOn(q))); } finally { sure = false; } return true; };
    const one = (list, ask) => [...list].find((f) => ask([f]));
    const itsRow = (v) => v === e.v || v === row || filters(dataOp(v)).some((q) => find(q, (w) => sameField(w, id)));
    // A server that shows the app's own key, and names no user of its own.
    if (((by) => by.some((a) => a.kind === 'secret') && by.every((a) => a.kind === 'secret' || a.kind === 'user' && !!a.by && !callerIn(a.by)))(authsIn(e.facts))) {
      const people = sessionsIn(e.facts).map(dataOp);
      const unsure = people.length > 0 && people.every((q) => ofPerson({ ...q, columns: columnsOf(q) }) === null) && people[0];
      if (unsure) { on.unsure(`whether the row of ${unsure.table ?? 'a table'} found by what was sent says which user asks could not be told`); continue; }
      if (!people.some((q) => ofPerson({ ...q, columns: columnsOf(q) }))) { on.safe('app-key', shownBy(r.trace, authsIn(e.facts)[0])); continue; }
    }
    if (settledBy('random-secret', () => bySecret(op, id, e.facts, keeps) || first && bySecret(first, id, e.facts, keeps), () => made)) continue;
    const proves = (list) => provedFor(list, itsRow, keeps);
    if (settledBy('proved-secret', () => proves(e.facts) || !op.write && out.length && out.every((a) => proves(a.facts)), () => one(e.facts, proves) ?? one(out[0].facts, proves))) continue;
    settledBy('proved-secret', () => tallied(op, id, all) && trust(`whether what it counts up in ${op.table} is only how many there are could not be told`));
    const steps = [...asked(op), ...(first ? asked(first) : [])];
    // Something else of the request the caller was shown to belong to.
    // (header ?? query).tenant: looked at whole, and asked for whole.
    const either = (w) => w.k === 'any' && w.alts.every((a) => !!a.v.src && !partOf(a.v, id)) && ties(e.facts, (q) => w.alts.some((a) => sameField(q, a.v)));
    const gave = new Set(all.filter((q) => q.i < i && q.op.write && /^(?:insert|create|upsert|save|add|put)/i.test(q.op.verb) && q.op.rows.some(callerIn) && !ownAccount(q.op)).map((q) => q.op.table));
    const without = (facts, tables) => (tables.size ? [...facts].filter((f) => ![f, ...(f.ways ?? []).map((w) => w.fact ?? w)].some((g) => (g.eq ?? [g.v]).some((v) => v && maySpeak(v, (w) => !!w.call && tables.has(dataOp(w)?.table)) && find(v, (w) => !!w.call && tables.has(dataOp(w)?.table))))) : facts);
    const byOthers = new Set([...owned.open, ...gave].filter((t) => t !== op.table));
    const allowances = new Map();
    const allowedAt = (facts) => {
      const kept = allowances.get(facts) ?? allowances.set(facts, new Map()).get(facts);
      return kept.get(sure) ?? kept.set(sure, reached(facts, without(facts, byOthers), id, e.v)).get(sure);
    };
    const sayings = new Map();
    const known = () => sayings.get(sure) ?? sayings.set(sure, Object.assign(reached(e.facts, without(e.facts, byOthers), id, e.v), { whole: either })).get(sure);
    const allowed = known();
    // Scoped in the query, or run as the caller (row-level security).
    if (!over && !(op.sql && EITHER.test(op.sql)) && settledBy(() => (directly(by(), sessionsIn(e.facts)) ? 'scoped-to-caller' : 'compared-with-caller'), () => { const mine = known(); return steps.some((v) => scopes(v, mine, id)); }, () => { const mine = known(); return by(mine); })) continue;
    if (asCaller(op) || (!op.sql || op.links.length > 1) && withTheirToken(op) || op.sql && /auth\.uid\(\)/.test(op.sql)) { on.safe('runs-as-caller', e); continue; }
    // current_setting('app.user_id'): one the app sets. 'TimeZone' is the database's own.
    if (op.sql && /current_setting\(\s*'\w+\.[\w.]+'/.test(op.sql)) { on.unsure(`who the setting is that ${op.table ?? 'the table'} is asked with could not be told`); continue; }
    if (ownToken(op) === null) { on.unsure(`whose token the client at ${e.file}:${e.line} is given could not be told`); continue; }
    if (op.links.some((l) => l.name === '$extends' && l.args)) { on.unsure(`what $extends() adds to the queries on ${op.table ?? 'the table'} could not be followed`); continue; }
    const about = (w) => w === id || w === e.v || w === row || sameField(w, id);
    const less = (facts) => without(facts, gave);
    const many = /ids$/i.test(id.src?.path.findLast((p) => !/^(?:\d+|\*|\[\])$/.test(p)) ?? '');
    // A place in it that the caller gave themselves just now is no permission.
    let self = null;
    for (const t of owned.open) if (t !== op.table && !gave.has(t)) { const by = [...e.facts].filter((f) => ![f, ...(f.ways ?? []).map((w) => w.fact ?? w)].some((g) => (g.eq ?? [g.v]).some((v) => v && find(v, (w) => !!w.call && dataOp(w)?.table === t)))); if (by.length < [...e.facts].length && ties(e.facts, about, row ?? e.v) && !ties(by, about, row ?? e.v)) self = t; }
    // Theirs through that row two steps on: the boat of a crew anyone may join.
    if (!self && owned.open.size) {
      const by = [...owned.open].find((t) => t !== op.table && !gave.has(t) && without(e.facts, new Set([t])).length < [...e.facts].length);
      const kept = by && less(e.facts);
      const all = by && reached(e.facts, kept, id, e.v);
      if (all && (!over && steps.some((v) => scopes(v, all, id)) || ties(kept, about, row ?? e.v, many, all) && !ties(kept, about, row ?? e.v, many, allowed))) self = by;
    }
    if (self) { on.unsure(`it asks for a row of ${self}, and another route lets anyone add their own`); continue; }
    if (settledBy('one-of-theirs', () => oneOfTheirs(e.facts, id, op.table), () => one(e.facts, (f) => oneOfTheirs(f, id, op.table)))) continue;
    const tied = (list, mine) => { const f = one(list, (q) => ties(q, about, row ?? e.v, many, mine)); return f && (partIn(f, [e.v, row]) ?? f); };
    const part = (list, mine) => { const f = one(list, (q) => ties(q, about, row ?? e.v, many, mine)); return !!f && !!partIn(f, [e.v, row]); };
    const byTie = () => ties(less(e.facts), about, row ?? e.v, many, known());
    if (settledBy('caller-has-a-part', () => byTie() && part(less(e.facts), known()), () => tied(less(e.facts), known())) || settledBy('compared-with-caller', byTie, () => tied(less(e.facts), known()))) continue;
    if (settledBy('all-of-them-theirs', () => id.src && allTheirs(e.facts, id, op.table, op), () => every(one(e.facts, (f) => allTheirs(f, id, op.table, op))))) continue;
    if (op.write && r.trace.events.some((q, n) => n > i && q.type === 'call' && q.v.name === 'rollback' && q.v.recv && (q.v.recv === op.links[0].v || q.v.recv === op.links[0].v.recv))) { on.unsure(`whether the write at ${e.file}:${e.line} is rolled back for a record that is not the caller's could not be told`); continue; }
    if (session) { on.unsure(`the caller is given to the database first, and whether a policy on ${op.table ?? 'the table'} uses it could not be told`); continue; }
    // A file kept under a row's key is as much anyone's as the row is.
    const from = columnsOf(op) || !op.write ? null : dataOp(first ? row : given.map((v) => find(v, rowOf, opaque)).filter(Boolean).map(rowOf)[0] ?? {});
    const cols = columnsOf(op) ?? (from ? columnsOf(from) : null);
    const people = PEOPLE.test(op.table ?? '');
    // The owner of the whole install, or of one team in it.
    if (ownerRole(e.facts) && !owned.founders) { on.unsure('only a caller whose role is owner or admin gets here, and whether that is of everything or of one team could not be told'); continue; }
    let later = null;
    // profileId, that the schema points at settings_profiles: no one's.
    const elsewhere = (c) => { const to = declared(op, cols, c).to; return !!to && !PEOPLE.test(to.toLowerCase()) && !PEOPLE.test(tableName(to)) && !teamOf(`${tableName(to)}_id`) && !GROUP.test(`${tableName(to)}_id`); };
    if (cols && !cols.some((c) => (OWNER.test(c) || GROUP.test(c) || OWNS.test(c)) && !elsewhere(c)) && !people && !owned.asked.has(op.table) && !(op.write && cols.some((c) => SELLS.test(c) && (owned.has(op.table) || !/^host/i.test(c))))) {
      const by = cols.find((c) => owned.filled.has(`${op.table}\0${plain(c)}`)) ?? cols.through?.() ?? cols.find((c) => { const m = c.match(/^(\w+?)_?[iI]d$/); return !!m && [...owned.asked].some((t) => t === m[1].toLowerCase() || t === `${m[1].toLowerCase()}s`); })
        // A host is whoever invites, or a machine.
        ?? (op.write ? cols.find((c) => SELLS.test(c)) : null) ?? mayBelong(cols, op, op.table, tableNamed) ?? cols.find((c) => NAMES_WHOM.test(c));
      const common = owned.common.get(op.table);
      if (common && !by) later = (`another query keeps ${op.table} to the caller's ${common}, and whether this one should could not be told`);
      if (by) later = `whether a row of ${op.table} belongs to one user through its ${by} could not be told`;
      if (!later && ((k) => groups.ranked?.has(k) || groups.has(k) && (GROUP.test(k) || teamOf(k)))(plain(`${tableName(op.table)}_id`))) later = `another table gives users a part in ${op.table}, and whether the caller has to have one could not be told`;
      if (!later) { on.safe('table-without-owner', op.declares ?? cols.at); continue; }
    }
    // The same read, for a caller nobody knows: it is public by design, and
    // whether it should be is not this question. One they get only where it
    // has no owner is not.
    if (!op.write && !more.length && all.some((o) => !o.op.write && o.e.file === e.file && o.e.line === e.line && answers(r.trace).some((a) => !['error'].includes(a.v.type) && a.v.body && [...within(a.v.body)].includes(o.e.v) && ((q) => !q.ok && !q.maybe)(authAt(r.trace, a.facts)) && ![...a.facts].some((f) => (f.eq ?? [f.v]).some((v) => v && find(v, (w) => !!w.recv && OWNER.test(w.name ?? ''))))))) { on.safe('open-to-everyone', r); continue; }
    if (!op.write) {
      // Read, then compared before it is answered with.
      if (!out.length) { on.safe('answers-with-none-of-it', r); continue; }
      const at = () => out.map((a) => tied([...less(a.facts), ...alts(settled(a.v.body)).flatMap((q) => [...q.facts])], allowedAt(a.facts)) ?? every(one(a.facts, (f) => id.src && allTheirs(f, id, op.table, op)))).find(Boolean);
      const byShown = () => out.every((a) => shown(a.v.body, e.v, less(a.facts), about, allowedAt(a.facts)) || id.src && allTheirs(a.facts, id, op.table, op));
      if (settledBy('caller-has-a-part', () => byShown() && !!at()?.call, at) || settledBy('compared-with-caller', byShown, at)) continue;
    }
    // That there is one, and the id it was asked for by, is all that is said of it.
    if (!op.write && out.every((a) => onlyItsId(a.v.body, e.v))) { on.safe('only-its-id', r); continue; }
    if (later) { on.unsure(later); continue; }
    if (!op.write && people && !out.some((a) => handsOver(a.v.body, e.v) || tellsMore(a.v.body, e.v)) && all.some((q) => q.op.write && [...q.op.rows, ...filters(q.op)].some(callerIn) && [...q.op.rows, ...filters(q.op)].some((v) => find(v, (w) => FOLLOWS.test(q.op.table ?? '') && sameField(w, id) || readFrom(w, e.v) && w !== e.v)) && (FOLLOWS.test(q.op.table ?? '') || q.op.rows.some((v) => settled(v).k === 'obj' && [...settled(v).props.keys()].some((k) => FOLLOWS.test(k)))))) onTrust ??= `whether what it shows of ${op.table} is for everyone to see could not be told`;
    if (onTrust) { on.unsure(onTrust); continue; }
    // isAdmin(c), whose code was not found: it was asked, and let them by.
    const lost = [...e.facts].map((f) => f.t && f.v).find((v) => v?.call && (v.missing || !v.recv && !v.pure && !specOf(v)) && (v.args ?? []).some((a) => opens(a) || find(a, (w) => isCaller(w) || about(w))));
    if (lost) { on.unsure(`what ${lost.name ?? 'a call'}() checks could not be followed`); continue; }
    // Where another route keeps to the caller's own, the open list is as likely the mistake.
    if (!op.write && owned.listed.has(op.table) && !owned.asked.has(op.table)) { on.unsure(`${owned.listed.get(op.table)} shows every signed-in caller the rows of ${op.table}, and whether any of them is one user's alone could not be told`); continue; }
    // user.isAdmin, of a user found by something nobody was shown to be.
    const lead = [...e.facts].filter((f) => f.t).flatMap((f) => f.eq ?? [f.v]).find((v) => v?.k === 'x' && !v.call && ADMINISH.test(v.name ?? '') && !!rowOf(v) && !find(v, about));
    if (lead) { on.unsure(`whether ${lead.name} is asked of the caller could not be told`); continue; }
    // Asked of something that was given both, whose code is not read.
    const put = [...e.facts].flatMap(each).filter((f) => !onlyThere(f)).flatMap((f) => f.eq ?? [f.v]).find((v) => v && find(v, (w) => past(w) && !LIMITS.test(chain(w).map((l) => l.name ?? '').join(' ')) && w !== e.v && !accesses(r.trace).some((q) => q.e.v === w) && [...(w.args ?? []), w.recv].some((a) => a && find(a, about))));
    if (put) { const by = chain(put).findLast((l) => l.args && l.name && !l.name.startsWith('[')); on.unsure(by ? `whether ${by.name}() keeps the record to the caller could not be told` : 'whether what is asked on the way keeps the record to the caller could not be told'); continue; }
    if (!cols && !(op.table && owned.has(op.table)) && !byOwner(op, id)) { on.unsure(`whether ${op.table ? `a row of ${op.table}` : 'the record it reaches'} (${e.file}:${e.line}) belongs to one user could not be told`); continue; }
    const asks = leaveAt(e.facts, false) ?? (op.write || !out.length ? barredAt(r.trace, e.facts, i) : ((ways) => (ways.every(Boolean) ? ways[0] : null))(out.map((a) => (a.v.status?.v >= 400 ? null : barredAt(r.trace, a.facts, ((n) => (n < 0 ? Infinity : n))(r.trace.events.indexOf(a)))))));
    if (asks) { on.unsure(asks); continue; }
    if (key) { on.unsure(`whether the ${key.src.path.at(-1)} that picks a row of ${op.table} is known to its owner alone could not be told`); continue; }
    return { found: on.hit({ e, op, id, cols }), judged };
  }
  if (namesItself(r.trace)) on.unsure('it signs the caller in as whoever the request names, and whether they proved to be them could not be told');
  if (!all.length) { if (r.trace.opaque) on.unsure(r.trace.opaque); else on.safe('reaches-no-record', r); }
  return { judged };
}

const CHANGES = /^(?:insert|create|update|upsert|delete|destroy|remove|save|set)/i;
// A row may be read first to see whose it is: a check counts until something
// is changed, or for a route that only reads until its end.
// Where what was read at token `at` first leaves the handler: in an answer, or
// handed on together with the response. A check that stands after it refuses
// nobody. The end of the handler where no such place is seen.
function firstAnswer(tokens, at, from, to, res, since = at) {
  const held = new Set();
  const uses = (a, b) => { for (let k = a; k <= b; k++) if (tokens[k].type === 'name' && held.has(tokens[k].value) && !isPunct(tokens[k - 1], '.') && !isPunct(tokens[k + 1], ':')) return true; return false; };
  for (let k = from; k <= to; k++) {
    const declares = isName(tokens[k], ['const', 'let', 'var']);
    if (declares || tokens[k].type === 'name' && isPunct(tokens[k + 1], '=')) {
      const eq = declares ? tokens.findIndex((t, n) => n > k && n <= to && isPunct(t, '=')) : k + 1;
      if (eq < 0 || eq - k > 40) continue;
      let end = eq + 1;
      for (let deep = 0; end <= to; end++) {
        const t = tokens[end];
        if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) deep++;
        else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { if (!deep) break; deep--; }
        else if (!deep && (isPunct(t, ';') || end > eq + 1 && t.line > tokens[end - 1].line && t.type === 'name' && !isPunct(tokens[end - 1], '.'))) break;
      }
      if (at >= eq && at < end || uses(eq + 1, end - 1)) for (let n = k; n < eq; n++) if (tokens[n].type === 'name' && !isName(tokens[n], ['const', 'let', 'var'])) held.add(tokens[n].value);
      continue;
    }
    if (k < since || !isPunct(tokens[k], '(')) continue;
    const close = closing(tokens, k);
    if (close < 0 || close > to) continue;
    const answers = isName(tokens[k - 1], ['json', 'send', 'end', 'write', 'render', 'jsonp', 'Response']);
    const handed = !!res && tokens.slice(k + 1, close).some((t, n, all) => isName(t, res) && !isPunct(all[n + 1], '.'));
    if ((answers || handed) && uses(k + 1, close - 1)) return k;
  }
  return to;
}

function firstChange(tokens, at, to) {
  for (let i = at; i <= to; i++) if (tokens[i].type === 'name' && isPunct(tokens[i + 1], '(') && isPunct(tokens[i - 1], '.') && (CHANGES.test(tokens[i].value) || ['query', 'execute', 'run'].includes(tokens[i].value) && /^\s*(?:insert|update|delete)\b/i.test(tokens[i + 2]?.value ?? ''))) return i;
  return to + 1;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const sql = sqlFilesOf(root, gaps);
  const seen = new Map();
  const follow = follower(root);
  const bars = new Map();
  const barOf = (r) => {
    if (r.trace) return refusedAt(r.trace, Infinity, [403]);
    const tokens = r.handler ? readJs(root, r.file, [])?.tokens : null;
    const t = tokens?.slice(r.handler.from, r.handler.to + 1).find((q) => q.type === 'num' && q.value === '403');
    return t ? `${r.file}:${t.line} answers 403` : null;
  };
  const say = (r, key, message, note, locations) => {
    findings.push(finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`, key),
      message, floor: 'security', detection: ['static'], rules: ['AUZ-01'],
      where: { endpoints: [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }], locations },
      extension: checked({ strength: 'MUST', cwe: ['CWE-639', 'CWE-863'], asvs: ['v5.0.0-8.2.2'], top10: ['A01:2025'], fix: { kind: 'guided', locations, note } }, r.file),
    }));
    return findings.at(-1);
  };
  const handed = (r, at, layer, given) => {
    const sources = given ? given.flatMap(([a]) => (at.tokens[a].type === 'name' && !/^(?:_|user|session|ctx|context|team|org|member|prev\w*)$/i.test(at.tokens[a].value) ? [[at.tokens[a].value]] : [])) : r.handler.req ? ['params', 'body', 'query'].map((p) => [r.handler.req, p]) : [];
    const sent = sentNames(at, r.handler.from, r.handler.to, sources);
    if (r.kind === 'action' && !layer) for (const [n, f] of argsOf(at, r.handler.name)) sent.set(n, f);
    return sent;
  };
  // A row put under a parent that is someone else's, for the actions that no
  // other rule here has spoken of.
  const adopts = (r, at, ctx, layer, given) => {
    if (findings.some((f) => f.where.endpoints[0]?.route === r.path)) return;
    const { tokens, file } = at;
    const { from, to } = r.handler;
    const sent = handed(r, at, layer, given);
    const under = underAnother(follow, projectOf(root, file) ?? '.', at, from, to, sent);
    if (!under || usesCaller(tokens, from, to) || !(layer ? asksWho(layer) : callerKnown(follow, at, from, under.at))) return;
    const isId = (t, k, all) => isName(t, under.field) && !isPunct(all[k - 1], '.');
    const asked = settledFor(follow, at, from, under.at, isId);
    if (asked === 'yes') return;
    const where = { file, line: tokens[under.at].line, column: tokens[under.at].column };
    const said = say(r, 'parent', `${r.method} ${r.path} adds a row to ${under.table} under the ${under.column} that the request names (${under.field}) (${where.file}:${where.line}) for anyone who is signed in, and never asks whose that is, though other code in the project follows ${under.table}.${under.column} to ${under.parent} and asks it: whoever knows the id of someone else's can add to it. Read ${under.parent} by the id and the caller first, and refuse when there is none.`, `Before the insert, read ${under.parent} where its id is ${under.field} and its owner is the caller, and refuse when nothing comes back.`, [where]);
    if (notBuilt(follow, ctx, r)) byHand(said, NOT_BUILT);
    else if (asked) byHand(said, 'something that is handed the id is asked first, and its code is not here to read');
  };
  // The billing page of a group, where another action of the same file asks
  // what the caller is before it changes the plan.
  const peers = new Map();
  const billing = (r, at) => {
    if (r.kind !== 'action' || !opensBilling(follow.reach(at, [r.handler.from, r.handler.to]))) return null;
    if (!peers.has(r.file)) peers.set(r.file, [...(byAction.get(r.file) ?? [])].some((q) => { const reach = follow.reach(at, [q.handler.from, q.handler.to]); return changesPlan(reach) && asksRank([reach]) === 'yes'; }));
    const shown = callsIn(at.tokens, r.handler.from, r.handler.to).find((c) => /portal|billing/i.test(c.chain.join('.')));
    return peers.get(r.file) ? { at: shown?.at ?? r.handler.to, what: 'bills', field: null, about: '' } : null;
  };
  const byAction = new Map();
  const untold = [];
  // Who may do it in the group, and whether the guard was shown the same thing.
  const standing = (r, at, uses, ctx, layer, given) => {
    const { tokens, file } = at;
    const { from, to, req } = r.handler;
    const layers = layer ? [layer] : r.kind ? [] : [...layersOn(follow, ctx, r), ...layersBefore(follow, ctx, r, uses)];
    const spot = (i) => ({ file, line: tokens[i].line, column: tokens[i].column });
    const loose = r.kind ? null : untied(follow, at, r, new Set(layers.flatMap((l) => [...heldBy(l)])));
    if (loose) {
      const where = spot(loose.at);
      const untiedSaid = say(r, 'untied', `${r.method} ${r.path} asks whether the caller may use the ${loose.held} of the request, and then ${loose.adds ? 'writes' : 'reaches a record'} by its ${loose.field} (${where.file}:${where.line}), which nothing ties to that ${loose.held}: whoever passes the check for one of their own can name a ${loose.field} of anyone else's. Put both in the query, or look up which ${loose.held} the ${loose.field} belongs to and ask about that one.`, `Hold the ${loose.field} to the ${loose.held} that was checked: add it to the where of the query, or load the row by ${loose.field} first and check the ${loose.held} it names.`, [{ file: r.file, line: r.line }, where]);
      if (loose.doubt) byHand(untiedSaid, loose.doubt);
      return true;
    }
    const sent = handed(r, at, layer, given);
    const change = changesMembers(at, from, to, sent) ?? billing(r, at);
    if (!change || !ranks(follow, projectOf(root, file) ?? '.')) return false;
    if (!(layer ? asksWho(layer) : authenticatedAt(r, uses, tokens, change.at) || callerKnown(follow, at, from, change.at) || behind(follow, ctx, r, uses, asksWho))) return false;
    const outer = [];
    if (!r.kind) follow.outside(ctx.file, (l) => { outer.push(l); return false; });
    const asks = asksRank([follow.reach(at, [from, to]), ...layers, ...outer]);
    const about = new Quiet({ check: CHECK, file: r.file, line: r.line, route: `${r.method} ${r.path}` });
    about.sign(asks === 'yes', 'something it runs looks at a role, and that whoever has too low a one is refused was not followed');
    const where = spot(change.at);
    const said = say(r, 'rank', `${r.method} ${r.path} ${change.what === 'bills' ? "opens the page where the group's plan and card are changed" : change.what === 'gives' ? 'gives the role that the request names' : `removes the member that the request names (${change.field})`} (${where.file}:${where.line}) for anyone who is signed in, and never looks at what the caller is in the group, though the project's own code holds an owner or an admin to be more than a member. ${change.what === 'gives' ? 'Any member can make an owner, of themselves under a second address too' : 'Any member can remove any other, the owner included'}. Look up the caller's own role in that group first, and refuse where it does not allow this.`, 'Load the caller\'s own membership of the group, compare its role on the server, and answer 403 where it does not allow this. What the page shows or hides is no check.', [{ file: r.file, line: r.line }, where]);
    if (notBuilt(follow, ctx, r)) byHand(said, NOT_BUILT);
    else if (about.seen) about.tell(said);
    else if (asks === 'maybe') byHand(said, 'something it calls may look at the role, and its code is not here to read');
    else if (/supabase/i.test(change.about)) byHand(said, 'the database may refuse it by a policy on the table, which is not in the code of the route');
    return true;
  };
  const report = (r, { read, verb, table, column }, access, locations) => {
    findings.push(weigh(r.framework, finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
      message: `${r.method} ${r.path} ${verb} ${table ? `the ${table} row` : 'the record'} whose id the request names (${read.field}, ${read.file}:${read.line}) and never compares what it reaches at ${access.file}:${access.line} with the signed-in caller: if it belongs to one user, any other who changes the id reaches it. Scope the query to the caller (where id is $1 and ${column ?? 'owner_id'} is $2, with the caller's id from the session) and answer 404 when nothing matches.`,
      floor: 'security',
      detection: ['static'],
      rules: ['AUZ-01'],
      where: { endpoints: [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }], locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-639', 'CWE-566'],
        asvs: ['v5.0.0-8.2.2'],
        top10: ['A01:2025'],
        fix: {
          kind: 'guided',
          locations,
          note: `Add the owner to the query, compared with the caller's id from the session (never from the request), and return 404 when no row matches; or load the row and compare its owner with the caller before answering. Row-level security${table ? ` on ${table}` : ''} does the same in the database if the query runs as the caller.`,
        },
      }, r.file),
    })));
    bars.set(findings.at(-1), barOf(r));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text } = read;
    const home = follow.own(file, text, read.tokens);
    const tables = tablesFor(root, sql, projectOf(root, file), seen);
    const { routes, uses } = routesIn(file, text, read.tokens);
    const made = madeActions(follow, home);
    byAction.set(file, [...routes.filter((r) => r.kind === 'action' && r.handler), ...made.map((m) => m.r)]);
    for (const { r, layer, given } of made) standing(r, home, uses, home, layer, given);
    const said = new Set();
    const asks = new Set();
    for (const { r, ctx, other } of expressRoutes(follow, home, routes).flatMap((one) => {
      if (one.r.kind !== 'nest') return [one];
      const stages = stagesOf(follow, one.ctx, one.r);
      if (asksAbout(stages)) asks.add(`${one.r.method} ${one.r.path}`);
      return stages;
    })) {
      if (r.kind === 'nest' && said.has(`${r.method} ${r.path}`)) continue;
      if (!r.stage && !other && r.handler && standing(r, ctx, uses, home, null, null) || !r.handler?.req) continue;
      // A handler in another file most often asks whose record it is after the
      // read, or in a service it hands the caller to: too often to say here.
      if (!r.stage && (ctx !== home || !routes.some((q) => q.call === r.call && q.handler))) continue;
      const { tokens } = ctx;
      const { from, to, req } = r.handler;
      const g = guardAt(tokens, from, to);
      const named = middlewareOf(r, uses).some((m) => m.name && ADMIN.test(m.name)) || g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value));
      const ids = requestIds(tokens, from, to, req);
      if (!ids.size) continue;
      const heldAt = (one) => {
        const isId = (t, k, all) => (one.id.includes('.') ? isName(t, req) && one.id === [t.value, all[k + 2]?.value, all[k + 4]?.value].join('.') : isName(t, one.id) && !isPunct(all[k - 1], '.'));
        const holds = ([a, b]) => tokens.slice(a, b + 1).some((t, k, all) => isId(t, k, all) || isName(t, ids.get(one.id).field) && isName(all[k - 2], ['params', 'body', 'query']) && isName(all[k - 4], req));
        const leaves = eachFrom(one.at, to, (k) => (r.method === 'GET' ? firstAnswer(tokens, one.at, from, to, r.handler.res, k) : firstChange(tokens, k, to)));
        return [adminFor(follow, { r, ctx, home, uses }, one.at, named), askedByOwner(follow, ctx, from, one.range),
          everyPlace(ctx, leaves.length ? leaves : [to + 1], (w) => heldToThem(follow, ctx, from, w, (x, at) => { const init = tokens[x[0]]?.type === 'name' ? boundTo(ctx, from, at, tokens[x[0]].value) : null; return holds(x) || !!init && holds(init); })),
          heldByLayers(follow, { r, home, uses }, ids.get(one.id).field)];
      };
      const reached = [];
      for (let one = accessUsing(tokens, from, to, ids); one; one = accessUsing(tokens, one.range[1] + 1, to, ids)) reached.push(one);
      // One record held to the caller says nothing of the next that the request names.
      const open = reached.findIndex((one) => !heldAt(one).some((x) => x?.proof));
      const access = reached[Math.max(open, 0)];
      if (!access || !authenticatedAt(r, uses, tokens, access.at)) continue;
      judged++;
      const table = tableIn(tokens, access.range[0], access.range[1]);
      const cols = table ? tables.get(table) : null;
      const quiet = new Quiet({ check: 'object-ownership', file, line: r.line, route: `${r.method} ${r.path}` });
      const change = firstChange(tokens, access.at, to);
      const ownerless = !!cols && !cols.some((c) => OWNER.test(c));
      if (quiet.weigh(bestOf(...heldAt(access)))) continue;
      quiet.sign(open > 0, 'another record that the request names is held to the caller here, and whether this one is for everyone who is signed in was not seen');
      const isId = (t, k, all) => (access.id.includes('.') ? isName(t, req) && access.id === [t.value, all[k + 2]?.value, all[k + 4]?.value].join('.') : isName(t, access.id) && !isPunct(all[k - 1], '.'));
      const asked = settledFor(follow, ctx, from, change, isId);
      quiet.sign(asked === 'yes', 'something that is handed the id and the caller is asked first, and that it refuses the wrong one was not followed to the end');
      const caller = namesCaller(tokens, from, to, req, (name) => ids.has(name));
      // From the last place that is given the id on: a change that stands before the comparison is told with it.
      const given = tokens.flatMap((t, k) => (k > access.at && k <= to && (isId(t, k, tokens) || tokens.slice(k, k + 5).some((q, n, all) => !n && isId(q, 0, all))) ? [k] : []));
      const beside = [to + 1, ...given.reverse()].map((w) => comparedWithCaller(follow, ctx, from, w)).find(Boolean);
      const person = caller ? null : namesCaller(tokens, from, to, req);
      quiet.sign(caller, 'the handler names who is calling, and whether the record is held to them was not followed: see whether that value is compared with the owner of the record', { file: ctx.file, line: caller?.line });
      quiet.sign(person, `\`${person?.value}\` is the id of the person asked for, and not of whoever is calling: see who may ask for another person`, { file: ctx.file, line: person?.line });
      // As for a handler of Express in another file: the service it hands the
      // caller to, or a role it asks for, most often settles whose record it is.
      if (r.kind === 'nest' && asks.has(`${r.method} ${r.path}`)) { untold.push({ r, file }); said.add(`${r.method} ${r.path}`); continue; }
      const read = ids.get(access.id);
      const layers = r.kind ? [] : [...layersOn(follow, home, r), ...layersBefore(follow, home, r, uses)];
      if (!r.kind) follow.outside(file, (l) => { layers.push(l); return false; });
      const held = new Set(layers.flatMap((l) => [...heldBy(l)]));
      quiet.sign(held.has(read.field) || flat(tokens, ...access.range).some((t) => t.type === 'name' && held.has(t.value)), 'a layer in front of it asks about this id, and that it refuses the wrong caller was not followed');
      quiet.sign(asksRank(layers) === 'yes', 'a layer in front of it asks for a role, and whether that settles whose record this is was not followed');
      const locations = [{ file: ctx.file, line: access.line }];
      if (read.line !== access.line) locations.push({ file: ctx.file, line: read.line, ...(read.column ? { column: read.column } : {}) });
      const verb = { GET: 'reads', DELETE: 'deletes' }[r.method] ?? 'reads or changes';
      report({ method: r.method, path: r.path, file }, { read: { field: read.field, file: ctx.file, line: read.line }, verb, table, column: cols?.find((c) => OWNER.test(c)) }, { file: ctx.file, line: access.line }, locations);
      said.add(`${r.method} ${r.path}`);
      if (beside) {
        const f = findings.at(-1);
        const owner = source(ctx.text, tokens, ...beside.owner).replace(/\s+/g, ' ');
        const sentBy = source(ctx.text, tokens, ...beside.caller).replace(/\s+/g, ' ');
        const more = tokens.slice(beside.cond[0], beside.cond[1] + 1).some((t) => isPunct(t, '&&')) ? ', with more asked in the same condition' : '';
        reword(f, `${r.method} ${r.path} ${verb} ${table ? `the ${table} row` : 'the record'} whose id the request names (${read.field}, ${ctx.file}:${read.line}). At line ${beside.line} a request is turned away where \`${owner}\` is not \`${sentBy}\`${more}. ${comesFrom(root, ctx.file, beside.line, /^[\w$]+/.exec(owner)?.[0]).trimStart().replace(/(?<=.)$/, ' ')}See that this is the owner of what is reached at line ${access.line}.${change <= to && change < beside.at ? ` ${tokens[change].value}() at line ${tokens[change].line} runs before that: see that it changes nothing.` : ''}`);
        f.kerckhoffs.fix.note = `Where \`${owner}\` is the owner of another record than the one reached, compare the owner of that one too. Otherwise nothing is to be changed.`;
        byHand(f, `which record \`${owner}\` (line ${beside.line}) is the owner of was not followed`);
      } else if (notBuilt(follow, home, r)) byHand(findings.at(-1), NOT_BUILT);
      else if (asked === 'maybe') byHand(findings.at(-1), 'something that is handed the id and the caller is asked first, and its code is not here to read');
      quiet.tell(findings.at(-1));
      if (ownerless) aside(findings.at(-1), 'no column of its table is named like the owner of a row, and whether the row belongs to somebody some other way was not seen');
    }
    for (const r of routes) if (r.kind === 'action' && r.handler) adopts(r, home, home, null, null);
    for (const { r, layer, given } of made) adopts(r, home, home, layer, given);
  });
  const meta = { rule: 'AUZ-01', strength: 'MUST', cwe: ['CWE-639', 'CWE-566'], asvs: ['v5.0.0-8.2.2'], top10: ['A01:2025'] };
  const columns = columnsIn(root, gaps, sql, seen);
  const owned = ownedTables(root);
  findings.push(...judgeApps(root, CHECK, meta, 'whether they reach a record by an id from the request without checking its owner', (r, unknown, on) => {
    const hit = judge(r, on, columns(r.file), owned, randomlyFilled(root));
    judged += hit.judged;
    if (!hit.found) return false;
    const { e, op, id, cols } = hit.found;
    const at = id.file ? { file: id.file, line: id.line } : { file: e.file, line: e.line };
    const verb = !op.write ? 'reads' : /delete|remove|destroy/i.test(op.verb) ? 'deletes' : 'changes';
    report(r, { read: { field: id.src.path.at(-1), ...at }, verb, table: op.table, column: cols?.find((c) => OWNER.test(c)) }, e, [place(e), ...(at.line === e.line && at.file === e.file ? [] : [at])]);
    return true;
  }, null, REASONS));
  findings.push(...untoldFindings(root, CHECK, meta, untold, 'reach a record by an id from the request, and read who is calling or ask for a role on the way: whether that holds the record to its owner was not followed to the end', 'it reaches a record by an id from the request, and whether what it reads of the caller holds the record to its owner was not followed to the end'));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes reach records by an id from the request without checking the owner'));
  // Left to a person, it says what was looked for and not that there is none.
  for (const f of findings) if (f.kerckhoffs.byHand && bars.has(f)) {
    const bar = bars.get(f);
    swap(f, / and never compares what it reaches at (\S+) with the signed-in caller: if it belongs to one user, any other who changes the id reaches it\. Scope the query/, (_, at) => `, and no check that what it reaches at ${at} is the caller's own was recognised.${bar ? ` ${bar} to some requests: see whether that is for a record that is not theirs.` : ''} If it belongs to one user, any other who changes the id reaches it: then scope the query`); swap(f, /(and answer 404 when nothing matches\.)/, '$1 If it is there for a role, or for everyone who is signed in, nothing is to be changed.');
  }
  return { findings, run: { judged, notes, quiet: quietOf(apps(root), CHECK) }, incomplete: gaps };
}
