// What requests that write did to a copy (vmrun/guest/writes.mjs). seen: what stood in the database after, each with the
// request that did it and no value it carried. It is no finding by itself: a contact form is open on purpose and a row
// may be shared, so only where the code says that the route wants a sign-in, or the row's owner, does it show a hole.
// why: what left nothing seen, which never says that the route is shut; refused: it turned this one away.

export type WritesInput = { routes: string[] };
type As = 'a stranger' | 'another person';
// role: what the copy's own row of that person says they may do. nobodys: the table has no column for a person.
// marked: the row stays, and the column that says it is gone, or off, changed.
type Did = 'made' | 'changed' | 'deleted' | 'marked';
export type WriteSeen = { route: string; as: As; role?: string; did: Did; nobodys?: true; marked?: string; table?: string; fields: string[] };
export type Written = { why?: string; trying?: string; stopped?: string; seen: WriteSeen[]; sent: { route: string; as?: As | typeof OWNER; role?: string; refused?: true; why?: string }[] };

const OWNER = 'the first person';
const MAX_ROUTES = 60;
const PLAIN = /^(?:POST|PUT|PATCH|DELETE) \/[^*[\](){}?#\s]{0,200}$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;
export const routesToWrite = (routes: string[]) => [...new Set(routes)].filter((r) => PLAIN.test(r)).slice(0, MAX_ROUTES);

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const str = (v: unknown): v is string => typeof v === 'string' && v.length <= 300;
const route = (v: unknown): v is string => str(v) && PLAIN.test(v);
const isAs = (v: unknown): v is As => v === 'a stranger' || v === 'another person';
const isDid = (v: unknown): v is Did => v === 'made' || v === 'changed' || v === 'deleted' || v === 'marked';
const isField = (v: unknown): v is string => str(v) && FIELD.test(v);
const isRole = (v: unknown): v is string => str(v) && /^[A-Za-z][\w, -]{0,99}$/.test(v);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

// say: hides and escapes, for one that a machine which ran the project's code wrote, or a record somebody may have edited.
export function writeSeenOf(v: unknown, say: (s: string) => string): WriteSeen | undefined {
  const p = obj(v);
  const fields = p?.fields;
  if (!p || !route(p.route) || !isAs(p.as) || !isDid(p.did) || (p.did === 'marked' ? !isField(p.marked) : p.marked !== undefined) || (p.table !== undefined && !str(p.table)) || !Array.isArray(fields) || fields.length > 50 || !fields.every(isField)) return undefined;
  return { route: p.route, as: p.as, ...(isRole(p.role) ? { role: say(p.role) } : {}), did: p.did, ...(p.nobodys === true ? { nobodys: true as const } : {}), ...(isField(p.marked) ? { marked: say(p.marked) } : {}), ...(str(p.table) ? { table: say(p.table) } : {}), fields: fields.map(say) };
}

// Written by a machine that ran the project's code, so only what has the expected form is taken. say: hides and escapes.
export function readWrites(text: string, say: (s: string) => string): Written | undefined {
  let o: Record<string, unknown> | undefined;
  try {
    o = obj(JSON.parse(text));
  } catch {
    return undefined;
  }
  if (o?.format !== 'trimates-writes/1') return undefined;
  const after = obj(o.stopped)?.after;
  return {
    ...(str(o.why) ? { why: say(o.why) } : {}),
    ...(route(o.trying) ? { trying: o.trying } : {}),
    ...(route(after) ? { stopped: after } : {}),
    seen: list(o.seen, 2 * MAX_ROUTES).flatMap((v): WriteSeen[] => {
      const p = obj(v);
      const seen = p && writeSeenOf({ ...p, fields: obj(p.request)?.fields }, say);
      return seen ? [seen] : [];
    }),
    sent: list(o.sent, 3 * MAX_ROUTES).flatMap((v): Written['sent'] => {
      const s = obj(v);
      return s && route(s.route) ? [{ route: s.route, ...(isAs(s.as) || s.as === OWNER ? { as: s.as as As | typeof OWNER } : {}), ...(isRole(s.role) ? { role: say(s.role) } : {}), ...(s.refused === true ? { refused: true } : {}), ...(str(s.why) ? { why: say(s.why) } : {}) }] : [];
    }),
  };
}
