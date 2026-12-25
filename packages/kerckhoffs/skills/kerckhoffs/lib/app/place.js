// Of what somebody is an administrator: of everything, or of one team, and
// whether that is the team whose row is reached. Asked by each check that lets
// an administrator by.
import { PEOPLE, adminAt, dataOp, filters, find, isCaller, opaque, opens, rowOf } from './judge.js';
import { teamOf } from './authority.js';
import { isStr, seeks } from './values.js';

// A table whose rows belong to a team is reached by whoever belongs to it.
export const GROUP = /^(?:team|org|organi[sz]ation|workspace|tenant|company)_?id$/i;
export const ID = (f) => /^ids?$/i.test(f) || /(?:Ids?|IDs?|_ids?|Uuid|_uuid)$/.test(f) || /^(?:uuid|slug)$/i.test(f);
const NOT_ID = /^(?:locale|lang|language|page|limit|offset|cursor|year|month|day|date|type|kind|category|status|state|format|version|sort|order|filter|token|code|\*)$/i;
export const named = (w) => ['param', 'body', 'query'].includes(w.src?.in) && w.src.path.length > 0 && !w.verified && (ID(w.src.path.at(-1)) || w.src.in === 'body' && /^\d+$|^\[\]$|^\*$/.test(w.src.path.at(-1)) && ID(w.src.path.at(-2) ?? '') || w.src.in === 'param' && !NOT_ID.test(w.src.path.at(-1)));
export const sameField = (a, b) => !!a.src && !!b.src && a.src.in === b.src.in && a.src.path.join('.') === b.src.path.join('.');
const ofTeam = (c) => GROUP.test(c) || ID(c) && !/^_?id$/i.test(c) && teamOf(c);
const OF_USER = /^(?:_?id|user_?id|account_?id|member_?id|person_?id)$/i;
// role: 'superadmin' is of everything by its own word.
const inToken = (v) => !!find(v, (w) => w.k === 'x' && !w.call && /role|admin|rank/i.test(w.name ?? '') && isCaller(w) && !rowOf(w), () => false);
const OVER_ALL = /super|platform|system|global|root|internal|staff/i;
const ofOneTeam = seeks((w) => !!w.call && (/^getActiveMember/.test(w.name ?? '') || /member/i.test(dataOp(w)?.table ?? '') && dataOp(w).links.some((l) => (l.args ?? []).some((a) => find(a, (q) => GROUP.test(q.name ?? '') || GROUP.test(q.src?.path.at(-1) ?? '') || /org(?:ani[sz]ation)?Id$/i.test(q.name ?? ''))))), opens, true);
const lookedUp = seeks((w) => !!w.call && !!dataOp(w), opens);
// { userId, orgId, role }: the role is of that place. Kept with the account
// itself, beside a team, it may be of either.
export function placeOf(facts, columnsOf, op = null) {
  for (const f of facts) {
    if (f.ways) { const by = f.ways.map((w) => w.fact && adminAt([w.fact]) && placeOf([w.fact], columnsOf, op)).find(Boolean); if (by) return by; continue; }
    if (!adminAt([f])) continue;
    for (const v of f.eq ?? [f.v]) {
      const role = v && find(v, (w) => w.k === 'x' && !w.call && !w.src && /role|admin|rank/i.test(w.name ?? '') && !!rowOf(w), () => false);
      const from = role && dataOp(rowOf(role));
      const cols = from && columnsOf(from);
      if (cols?.some(ofTeam) || !PEOPLE.test(from?.table ?? '') && cols?.some((c) => /^user_?id$/i.test(c)) && cols.some((c) => /\w(?:_id|Id)$/.test(c) && !OF_USER.test(c))) return { table: from.table, account: PEOPLE.test(from.table ?? ''), why: `whether the role kept in ${from.table} is of everything or of one team could not be told` };
      // The token says { role, orgId }, or only the role: what is written to is some team's.
      if (!role && op && v && !ofOneTeam(v) && inToken(v) && !(f.eq ?? f.v.recv?.items ?? []).some((q) => isStr(q) && OVER_ALL.test(q.v)) && columnsOf(op)?.some(ofTeam)) return { table: null, account: true, why: `whether the role the caller's token says is of everything or of the one team a row of ${op.table} belongs to could not be told` };
    }
  }
  return null;
}
// An administrator of the one team the request names is none of another's.
export function overOther(facts, given) {
  const f = facts.find((q) => adminAt([q]));
  // An administrator one way or another: of a team, if any of the ways is.
  if (f?.ways) return f.ways.some((w) => overOther([w.fact ?? w], given));
  // One of an organisation's own administrators.
  if (f && (f.eq ?? [f.v]).some((v) => v && ofOneTeam(v))) return true;
  const place = f && (f.eq ?? [f.v]).map((v) => v && lookedUp(v)).find(Boolean);
  const over = place && filters(dataOp(place)).map((v) => find(v, (w) => named(w), opaque)).find(Boolean);
  return !!over && !given.some((v) => find(v, (w) => sameField(w, over)));
}
