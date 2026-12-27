// What a signed-in caller may do in a group they are in: whether anything
// asks what they are there before members are changed, and whether the thing
// a guard was shown is the thing the handler goes on to use. For routes that
// are not Hono or Fastify, over lib/follow.js.

import { closing, flat, isName, isPunct, parts } from './js.js';
import { callsIn, expressionEnd } from './follow.js';
import { aboutWrite, settledFor, textsOf } from './guards.js';
import { decides, keptAs, withoutLogs } from './decides.js';
import { askedByOwner } from './proofs.js';

const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const tokensOf = ({ ctx, range: [a, b] }) => flat(ctx.tokens, a, b);
const spoken = (body) => withoutLogs(tokensOf(body));
const EQUALS = ['===', '==', '!==', '!='];

const RANK = /\brole\s*[!=]==?\s*(?:['"](?:owner|admin|administrator|manager|moderator)['"]|\w*Role\.(?:OWNER|ADMIN|MANAGER)\b)/i;
// Whether a project's own code treats some members as more than others.
export const ranks = (follow, project) => textsOf(follow, project).some(({ text }) => RANK.test(text));

const MEMBERS = /member(?:ship)?s?\b|invit(?:e|ation)s?\b/i;
const ASKS_RANK = /^(?:is|has|can|may|assert|require|ensure|check|verify|authorize|guard|enforce|must|with|validate)\w*(?:Owner|Admin|Role|Permission|Access|Manage|Invite|Allow|Member|Right|Abilit|Polic|Can)|^(?:authorize|can|cannot|permit|hasRole|enforce|ability|protect)$/i;
const RANKED = /^(?:roles?|permissions?|is_?owner|is_?admin|owner_?id|owner|created_?by(?:_?id)?|access_?level|scopes?)$/i;
const MAY_ASK = /auth|perm|access|role|guard|allow|polic|protect/i;

// Whether code a route runs looks at what the caller is in the group: 'yes',
// 'maybe' where a call that may was not read, or 'no'.
export function asksRank(reaches) {
  for (const { bodies, packages, lost } of reaches) {
    if ([...packages, ...lost].some((c) => ASKS_RANK.test(c.name))) return 'yes';
    for (const body of bodies) {
      if (callsIn(body.ctx.tokens, ...body.range).some((c) => ASKS_RANK.test(c.name))) return 'yes';
      const all = spoken(body);
      if (all.some((t, k) => {
        if (t.type === 'str' || t.type === 'tpl') return /\brole\b\s*(?:=|in\b)|\bowner_id\b\s*=/i.test(t.value);
        if (t.type !== 'name' || !RANKED.test(t.value)) return false;
        if (EQUALS.some((p) => isPunct(all[k + 1], p) || isPunct(all[k - 1], p))) return true;
        if (dot(all[k + 1]) && isName(all[k + 2], ['includes', 'has', 'some', 'can'])) return true;
        let q = k;
        while (dot(all[q - 1])) q -= 2;
        if (isPunct(all[q - 1], '!') || EQUALS.some((p) => isPunct(all[q - 1], p))) return true;
        if (isPunct(all[q - 1], '(') && isName(all[q - 2], ['includes', 'has', 'if', 'eq', 'inArray', 'switch'])) return true;
        // where: { role: 'owner' }, and not the row a new member is given.
        return isPunct(all[k + 1], ':') && (isPunct(all[k + 2], '{') && isName(all[k + 3], ['in', 'equals', 'not']));
      })) return 'yes';
    }
  }
  return reaches.some((r) => r.cut || [...r.lost, ...r.packages].some((c) => MAY_ASK.test(c.name) && !/^(?:getServerSession|auth|authenticate\w*)$/.test(c.name))) ? 'maybe' : 'no';
}

// The names a handler holds of what was sent: { name: field }. from what
// parameter or part of the request they are taken is given as sources, each a
// dotted name such as data or req.body.
export function sentNames(ctx, from, to, sources) {
  const { tokens } = ctx;
  const out = new Map();
  const at = (i) => sources.find((s) => s.every((p, n) => isName(tokens[i + n * 2], p) && (n === 0 ? !dot(tokens[i - 1]) : dot(tokens[i + n * 2 - 1]))));
  for (let i = from; i <= to; i++) {
    const s = at(i);
    if (!s) continue;
    const end = i + s.length * 2 - 1;
    if (isPunct(tokens[i - 1], '=') && isPunct(tokens[i - 2], '}') && !dot(tokens[end])) {
      let k = i - 2;
      for (let d = 0; k >= from; k--) { if (isPunct(tokens[k], '}')) d++; else if (isPunct(tokens[k], '{') && --d === 0) break; }
      for (let q = k + 1; q < i - 2; q++) if (tokens[q].type === 'name' && !isPunct(tokens[q + 1], ':')) out.set(tokens[q].value, isPunct(tokens[q - 1], ':') ? tokens[q - 2].value : tokens[q].value);
    } else if (dot(tokens[end]) && tokens[end + 1]?.type === 'name') {
      const field = tokens[end + 1].value;
      out.set([...s, field].join('.'), field);
      if (isPunct(tokens[i - 1], '=') && tokens[i - 2]?.type === 'name' && isPunct(tokens[end + 2], ';')) out.set(tokens[i - 2].value, field);
    }
  }
  return out;
}

// Where tokens a..b use a name of sent: its field, or null.
export function usesSent(tokens, a, b, sent, only = null) {
  const all = flat(tokens, a, b);
  for (let k = 0; k < all.length; k++) {
    if (all[k].type !== 'name' || dot(all[k - 1]) || isPunct(all[k + 1], ':') && !isPunct(all[k - 1], '?')) continue;
    let name = all[k].value;
    for (let q = k; ; q += 2) {
      if (sent.has(name) && (!only || only.test(sent.get(name)))) return sent.get(name);
      if (!dot(all[q + 1]) || all[q + 2]?.type !== 'name') break;
      name += `.${all[q + 2].value}`;
    }
  }
  return null;
}

const CHANGES = /^(?:insert|insertOne|create|createMany|update|updateOne|updateMany|upsert|delete|deleteOne|deleteMany|remove|destroy|findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate|findOneAndDelete)$/;
// A change of who is in a group, or of what they are there, that takes its
// target or its rank from what was sent: { at, what, field }, or null.
export function changesMembers(ctx, from, to, sent) {
  const { tokens } = ctx;
  for (let i = from; i <= to; i++) {
    if (tokens[i].type !== 'name' || !CHANGES.test(tokens[i].value) || !isPunct(tokens[i + 1], '(') || !dot(tokens[i - 1])) continue;
    const end = Math.min(expressionEnd(tokens, i), to);
    const first = tokens[i + 2]?.type === 'name' && !isPunct(tokens[i + 2], '{') ? tokens[i + 2].value : '';
    const about = `${aboutWrite(ctx, from, i).trim().split(/\s+/).slice(-3).join(' ')} ${first}`;
    if (!MEMBERS.test(about.replace(/([a-z])([A-Z])/g, '$1$2'))) continue;
    if (/^(?:delete|remove|destroy|findByIdAndDelete|findOneAndDelete)/.test(tokens[i].value)) {
      const field = usesSent(tokens, i, end, sent, /id$|email|member|user/i);
      if (field && !/invit/i.test(about)) return { at: i, what: 'removes', field, about };
      continue;
    }
    for (let k = i; k <= end; k++) {
      if (!isName(tokens[k], 'role') || dot(tokens[k - 1])) continue;
      if (isPunct(tokens[k + 1], ':') ? usesSent(tokens, k + 2, expressionEnd(tokens, k + 2), sent, /role/i) : (isPunct(tokens[k + 1], ',') || isPunct(tokens[k + 1], '}')) && sent.has('role')) return { at: i, what: 'gives', field: 'role', about };
    }
  }
  return null;
}

// The names of a server action's own arguments, as sent by whoever calls it.
export function argsOf({ tokens }, name) {
  const out = new Map();
  const i = tokens.findIndex((t, k) => t.type === 'name' && t.value === name && (isName(tokens[k - 1], 'function') || isName(tokens[k - 1], 'const')));
  const open = i < 0 ? -1 : tokens.findIndex((t, k) => k > i && isPunct(t, '('));
  if (open > 0) for (const [a] of parts(tokens, open, closing(tokens, open))) if (tokens[a].type === 'name') out.set(tokens[a].value, tokens[a].value);
  return out;
}

const OWNED_BY = '(?:userId|user_id|ownerId|owner_id|createdBy|created_by|authorId|author_id)';
// A row put under a parent that the caller names, where other code of the
// project follows the same column to the parent and asks whose it is:
// { at, table, column, field, parent }, or null.
export function underAnother(follow, project, ctx, from, to, sent) {
  const { tokens } = ctx;
  for (let i = from; i <= to; i++) {
    if (!isName(tokens[i], 'insert') || !dot(tokens[i - 1]) || !isPunct(tokens[i + 1], '(') || tokens[i + 2]?.type !== 'name' || !isPunct(tokens[i + 3], ')') || !isName(tokens[i + 5], 'values') || !isPunct(tokens[i + 6], '(')) continue;
    const table = tokens[i + 2].value;
    for (let k = i + 7; k < closing(tokens, i + 6); k++) {
      if (tokens[k].type !== 'name' || !IDS.test(tokens[k].value) || /^(?:user|owner)_?id$/i.test(tokens[k].value) || dot(tokens[k - 1])) continue;
      const field = isPunct(tokens[k + 1], ':') ? usesSent(tokens, k + 2, expressionEnd(tokens, k + 2), sent) : (isPunct(tokens[k + 1], ',') || isPunct(tokens[k + 1], '}')) && sent.get(tokens[k].value);
      if (!field) continue;
      const column = tokens[k].value;
      const link = new RegExp(`\\beq\\(\\s*(?:${table}\\.${column}\\s*,\\s*(\\w+)\\.id|(\\w+)\\.id\\s*,\\s*${table}\\.${column})\\s*,?\\s*\\)`);
      for (const { text } of textsOf(follow, project)) {
        const m = text.match(link);
        const parent = m?.[1] ?? m?.[2];
        if (parent && new RegExp(`\\b${parent}\\.${OWNED_BY}\\b`).test(text) && /(?:[!=]==?\s*(?:user|session|currentUser)\b[\w.?]*|eq\([^)]*(?:user|session|currentUser)\.[\w.]+\s*\))/.test(text)) return { at: i, table, column, field, parent };
      }
    }
  }
  return null;
}
// Whether tokens a..b name the caller beyond asking that there is one.
export const usesCaller = (tokens, a, b) => flat(tokens, a, b).some((t, k, all) => t.type === 'name' && CALLER.test(t.value) && !dot(all[k - 1]) && !isPunct(all[k + 1], ':') && (dot(all[k + 1]) || isPunct(all[k + 1], ',') && !isName(all[k - 1], ['const', 'let'])));

// Where code a route runs opens the page on which a group's plan and card are
// changed.
export const opensBilling = (reach) => reach.bodies.some((b) => tokensOf(b).some((t, k, all) => isName(t, 'billingPortal') && dot(all[k + 1]) && isName(all[k + 2], 'sessions') && isName(all[k + 4], 'create')));
export const changesPlan = (reach) => reach.bodies.some((b) => tokensOf(b).some((t, k, all) => isName(t, ['checkout', 'subscriptions']) && dot(all[k + 1]) || t.type === 'name' && /^(?:planId|plan|subscriptionStatus)$/.test(t.value) && isPunct(all[k + 1], ':')));

const CALLER = /^(?:user|session|user_?id|currentUser|caller|account|auth|claims|uid|member|viewer)$/i;
const IDS = /(?:^|_)id$|Id$|[a-z]id$/;
const ID = { test: (f) => IDS.test(f) && !/(?:valid|paid|void|grid|android|uuid)$/i.test(f) };
// Whether the caller is named for more than being there: if (!req.user) asks nothing of an id.
const asksAsWho = (all) => all.some((t, k) => {
  if (t.type !== 'name' || !CALLER.test(t.value) || isPunct(all[k + 1], '=') || isPunct(all[k + 1], ':') || isName(all[k - 1], ['const', 'let', 'var'])) return false;
  let s = k;
  while (dot(all[s - 1])) s -= 2;
  return dot(all[k + 1]) || !isPunct(all[s - 1], '!') && !(isPunct(all[k + 1], ')') && isPunct(all[s - 1], '(') && isName(all[s - 2], 'if'));
});
// What a middleware holds to the caller: the names of the ids it takes from
// the request, where it also names the caller and turns some away.
export function heldBy(layer) {
  const out = new Set();
  for (const body of layer.bodies) {
    const all = withoutLogs(tokensOf(body));
    if (!asksAsWho(all) || !all.some((t) => t.type === 'num' && /^40[134]$/.test(t.value) || isName(t, 'throw'))) continue;
    all.forEach((t, k) => {
      if (!isName(t, ['params', 'body', 'query']) || !dot(all[k - 1])) return;
      if (dot(all[k + 1]) && all[k + 2]?.type === 'name' && ID.test(all[k + 2].value) && decides(all, k + 2)) out.add(all[k + 2].value);
      if (isPunct(all[k - 3], '=') && isPunct(all[k - 4], '}')) for (let q = k - 5; q >= 0 && !isPunct(all[q], '{'); q--) if (all[q].type === 'name' && ID.test(all[q].value) && keptAs(all, k).some((n) => all.some((x, j) => j > k && isName(x, n) && !dot(all[j - 1]) && decides(all, j)))) out.add(all[q].value);
    });
  }
  return out;
}

const RUNS = /^(?:findUnique|findFirst|findOne|findById|findMany|find|findAll|findByPk|all|get|run|query|execute|first|update|updateOne|updateMany|delete|deleteOne|deleteMany|destroy|create|insertOne|insert|findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate|findOneAndDelete)$/;
// Where a handler reads or writes by an id that no guard was shown, and
// never names the one that a guard was: { at, field, held, writes }, or null.
export function untied(follow, ctx, r, held) {
  const { tokens } = ctx;
  const { from, to, req } = r.handler;
  if (!held.size || !req) return null;
  const sent = sentNames(ctx, from, to, ['params', 'body', 'query'].map((p) => [req, p]));
  const other = new Map([...sent].filter(([, f]) => ID.test(f) && !held.has(f) && !/^(?:last|after|before|cursor|request|client|correlation)/i.test(f) && !/^(?:user_?id|email)$/i.test(f)));
  if (!other.size) return null;
  // Only the same query holds the two together. A line in the log does not, and what else uses it was not followed.
  const mentions = follow.reach(ctx, [from, to]).bodies.some((b) => withoutLogs(tokensOf(b)).some((t) => t.type === 'name' && held.has(t.value)));
  const guarded = new Map([...sent].filter(([, f]) => held.has(f)));
  for (const c of callsIn(tokens, from, to)) {
    if (!RUNS.test(c.name) || c.chain.length < 2 || /^(?:Map|Set|params|headers|cookies)$/.test(c.chain.at(-2) ?? '')) continue;
    const field = usesSent(tokens, c.args[0] + 1, c.args[1] - 1, other);
    if (!field) continue;
    if (usesSent(tokens, c.args[0] + 1, c.args[1] - 1, guarded)) return null;
    const local = [...other].find(([, f]) => f === field)[0];
    const isId = (t, k, all) => (local.includes('.') ? isName(t, local.split('.')[0]) && local === [t.value, all[k + 2]?.value, all[k + 4]?.value].join('.') : isName(t, local) && !dot(all[k - 1]));
    const asked = settledFor(follow, ctx, from, c.at, isId);
    const sql = flat(tokens, from, c.at).filter((t) => t.type === 'str' || t.type === 'tpl').map((t) => t.value).join(' ');
    const adds = /^(?:create|insert)/.test(c.name) || c.name === 'run' && /\binsert\b/i.test(sql);
    // A row that is also held to who is calling is theirs, whatever the group.
    if (!adds && flat(tokens, c.args[0] + 1, c.args[1] - 1).some((t, k, all) => t.type === 'name' && CALLER.test(t.value) && !isPunct(all[k + 1], ':'))) return askedByOwner(follow, ctx, from, c.args)?.proof ? null : { at: c.at, field, held: [...held][0], adds, doubt: 'the query names who is calling too, and whether that holds the row to them was not followed' };
    return { at: c.at, field, held: [...held][0], adds, doubt: asked ? 'something is handed that id first, and that it refuses the wrong one was not followed' : mentions ? `it names ${[...held][0]} as well, and whether that holds the two together was not followed` : null };
  }
  return null;
}
