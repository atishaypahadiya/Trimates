// Whether anything ties the row that an id from the request names to who is
// calling. The handler is gone through in the order it runs, with the
// functions of the project it calls and the middleware before it. A value
// keeps which ids of the request it came from, and whether it is the caller's.
//
// whose().judge gives { says, seen, why }: 'tied' with the place in seen,
// 'loose' with the query in seen, 'nobody' where the table leads to no owner,
// 'unsure' with the reason in why, and null where no id from the request
// picks a row.
//
// A tie is one of: the caller in the same condition as the id; a comparison
// of the row with the caller, or a row asked for with both, that the code
// leaves on or that the query stands inside of; and row security, where the
// database is asked as the caller. What stands only in the values that are
// written, or in the answer, ties nothing.

import { bare, children } from './flow.js';
import { keyOf, linksOf, returnsOf } from './rows.js';
import { OWNER, OWNS, PEOPLE, tableName } from './app/columns.js';
import { projects } from './supabase.js';
import { read } from './migrations.js';
import { render } from './sql.js';
import { middlewareOf } from './routes.js';
import { provedByProgram } from './guards.js';

const FN = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/;
const isFn = (n) => !!n && FN.test(n.type);
const isCall = (n) => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression';
const isMember = (n) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';
const isText = (n) => n?.type === 'StringLiteral' || n?.type === 'TemplateLiteral';
const DEEP = 5;
const STEPS = 30_000;

const NAMES_GROUP = /(?:org\w*|tenant|team|workspace|company|project)-?_?id$/i;
const IDISH = /(?:^|[._])(?:_?id|uuid|slug|key|pk)$|[a-z\d]I[dD]$|_id$/;
const CALLERISH = /^_?(?:user|session|currentUser|authUser|caller|viewer|me|claims|auth|account|principal|actor|identity|member|profile|(?:user|account|org|organi[sz]ation|tenant|workspace|team|company|member|profile)_?id|uid)$/i;
const REQUEST_OWN = /^(?:params|query|body|headers|cookies|url|originalUrl|path|method|ip|ips|protocol|hostname|host|app|baseUrl|files?|route|secure|socket|connection|get|header|json|text|formData|nextUrl|signedCookies|log|id|rawBody)$/;
const ASKS = /^(?:auth|(?:get|read|fetch|load|require|current|validate|verify|resolve|ensure|assert|check)_?(?:current|server|request|optional|auth\w*|logged\w*)?_?(?:session|user|auth|caller|viewer|identity)\w*|sessionOf|currentUser|authenticate\w*|jwtVerify|verify_?(?:access|id)?_?(?:token|jwt)\w*|get_?claims)$/i;
const BY_ID = /(?:By|For)[A-Z]\w*$/;
const OF_TOKEN = /^(?:verify|decode)$/;
const GROUP = /^(?:org(?:ani[sz]ation)?|tenant|team|workspace|company|household|family|group|clinic|school|store|shop|business|agency|firm|client)_?(?:id|slug)?$/i;
const SOMEBODY = /^(?:sender|seller|buyer|host|guest|creator|created_?by|uploaded_?by|uploader|recipient|receiver|organi[sz]er|student|teacher|patient|doctor|driver|employee|requester|requested_?by|submitted_?by|assigned_?to|assignee|owner|user|author)_?(?:user_?)?id$/i;
// The groups that people sign in to; a shop or a school may be a mere place.
const TEAM = /^(?:org(?:ani[sz]ation)?|tenant|team|workspace)_?(?:id|slug)?$/i;
// Who wrote a row down: its owner only where the app asks by it.
const MAKER = /^(?:created|uploaded|submitted|entered|recorded|added)_?by(?:_?(?:user_?)?id)?$/i;
const CLIENTELE = /^(?:customer|client|contact)s?$/i;
const MAY_OWN = /mail|phone|user_?name|login|person|holder|belong|assign|private|(?:^|_)by$|[a-z]By$/i;
// What is known to name nobody: a kind of value that can't, or a name made of
// these words alone. Any other column leaves the table unclear, so a word that
// is missing here never makes a row nobody's.
const NAMES_NOBODY = /^(?:bool(?:ean)?|timestamp\w*|date\w*|time\w*|interval|decimal|numeric|real|float\w*|double\w*|money|vector|tsvector|now)$/i;
const THINGS = new Set(`abbreviation active alt amount answer app archived area article background badge banner barcode base big body brand bucket bytes calories caption capacity category categories cents code color colour config content cost count country cover created currency current day days default deleted depth desc description details difficulty dimensions discount display duration emoji enabled end event excerpt expires extra featured features file filename flag font footer format full game genre header heading headline height hero hex hidden html hour icon image images index info ingredients instructions intro is isbn iso item items kind label lang language large lat latitude layout length level limit link list lng locale location logo lon long longitude main markdown max media message method min minutes model mode month name notes number numbers options order origin page pages path percent photo picture platform plural position poster pretty preview price prices priority product published quantity question questions rank rate rating reading region release released required requirements rich rows rule rules score season seconds section seo sequence series settings short singular size sku slug small sort source start state stats status step steps stock style subject subtitle subtype summary svg symbol table tag tagline tags tax template text theme thumb thumbnail tier time timezone title tone total track translations type unit units updated uri url value values variant variants version video views visible volume week weight width word words year years zone`.split(' '));
const wordsOf = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split(/[_\d]+/).filter(Boolean);
const ELSEWHERE = /^(?:stripe|paddle)_?(?:price|product)_?id$/i;
const namesNobody = (name, c) => OWN_ID.test(name) || NAMES_NOBODY.test(c.type ?? c.typed ?? '') || ELSEWHERE.test(name) || wordsOf(name).every((w) => THINGS.has(w));
const person = (name) => { const n = tableName(name ?? ''); return !!n && (PEOPLE.test(n) || PEOPLE.test(`${n}s`)); };
const MEMBERS = /member|participant|collaborator|^users?_|_?users?$/i;
const OPEN = /publi[cs]|publish|visib|shared?\b|unlisted/i;
// Seen by everyone, and not by a team or by whoever a variable says.
const isOpen = (text) => { const said = [...text.matchAll(/['"`]([\w -]*)['"`]/g)].map((m) => m[1]); return OPEN.test(text) && !/\bfalse\b|\$\w/i.test(text) && (said.length ? said.some((x) => /^(?:public|published|everyone|anyone|open|unlisted|world|all|link)$/i.test(x)) : !/\bshared?\b|shared?[A-Z_]|[a-z]Shared?\b/.test(text)); };
// What of a caller names them or their team, what only leads there, and what
// many callers have in common. Anything else of theirs is in doubt.
const NAMES_CALLER = /(?:^|_)(?:ids?|uid|uuid|sub|oid|email|user_?name|login|handle|phone(?:_?number)?|wallet|address|key|by)$|[a-z\d](?:Ids?|Uid|Uuid|Email|Wallet|Address|By)$/i;
const LEADS_ON = /^(?:rows?|data|docs?|items|results?|value|payload|props|user_?metadata|app_?metadata|session_?claims|get|find\w*|filter|map|\d+)$/i;
const IN_COMMON = /^(?:is|has|can)[A-Z_]|^(?:plan|roles?|tier|region|locale|lang(?:uage)?|country|city|state|status|type|kind|level|time_?zone|verified|active|permissions?|scopes?|aud|iss|iat|exp|department|gender|age|theme|currency|subscription|grade)(?:_?(?:id|slug|key|name|code))?$/i;
// Tables that a project fills itself, whoever's rows may point to them. A
// table of any other name may hold what is private, owner column or none.
const CATALOGUE = new Set('country state city region province district currency language locale category subcategory tag genre product variant brand plan price tier role permission feature faq color colour size unit ingredient movie film show episode season book author publisher chapter course lesson module quiz question song album artist airport airline station holiday timezone skill industry sector exercise menu dish cuisine venue hotel room museum park banner template theme icon badge achievement level coupon announcement changelog release model make species breed plant planet element sport league game'.split(' '));
const singular = (w) => w.replace(/ies$/, 'y').replace(/(ss|sh|ch|x|z)es$/, '$1').replace(/([^s])s$/, '$1');
const inCatalogue = (name) => { const words = wordsOf(name).map(singular); return words.some((w) => CATALOGUE.has(w)) && words.every((w) => CATALOGUE.has(w) || THINGS.has(w)); };
const MAY_GUARD = /auth|perm|access|owner|role|guard|allow|polic|protect|can[A-Z_]|may[A-Z_]|belong|verify|check|ensure|assert|require/i;
const SAME = /^(?:equals|isEqual|includes|has|some|every|find|findLast|findIndex|indexOf|timingSafeEqual)$/;
const ROWS_LEFT = /^(?:filter|find|findLast)$/;
const PICKS = /^(?:find\w*|count|aggregate|groupBy|exists|distinct|first|get|select\w*|from)$/;
const CHANGES = /^(?:update\w*|delete\w*|upsert\w*|remove|destroy|del|replaceOne|findOneAnd\w+|findByIdAnd\w+|set|increment|decrement|restore)$/;
const ADDS = /^(?:create\w*|insert\w*|add|bulkCreate)$/;
const NOT = /^\$?(?:not|none|ne|nin|notIn|neq|notInArray|notExists|isNot|whereNot|gte?|lte?|gt|lt)$/i;
const BUILT_IN = /^(?:String|Number|parseInt|parseFloat|BigInt|Boolean|(?:de|en)codeURI(?:Component)?|isNaN|fetch|set(?:Timeout|Interval|Immediate)|structuredClone|revalidate\w*)$/;
const DOES = /^(?:delete|remove|drop|destroy|update|save|set|edit|move|copy|get|fetch|load|find|read|archive|publish|share|send|pay|refund|cancel)/i;
const LEAVES = /^(?:redirect|permanentRedirect|notFound|unauthorized|forbidden|abort)$/;
const SAVES = /^(?:save|deleteOne|remove|destroy|update|updateOne|delete)$/;
const LISTED = /^(?:updateMany|deleteMany|updateOne|deleteOne|findMany|find|findAll|select|selectDistinct|groupBy|insertMany)$/;
// Whoever runs the place gets to every row.
const ANY = '*';
const ANSWERS = /^(?:json|send|jsonp|end|render|download|sendFile|write)$/;

// A question about a role, and not a client or a page that is called admin.
const ASKS_ADMIN = /^(?:is|are|has|require|assert|ensure|must|check|verify|validate|only|authori[sz]e|with|can)_?\w*(?:admin|staff|super_?user|moderator)|^(?:admin|staff|moderator)_?(?:only|guard|required)$/i;
const ORDINARY = /^(?:users?|members?|viewers?|customers?|guests?|students?|clients?|editors?|authors?|readers?|buyers?|sellers?|free|basic|employees?|authenticated|any|public)$/i;
const ONE_ROW = /^(?:get|one|oneOrNone|first|single|maybeSingle|findOne|findFirst\w*|findUnique\w*)$/;
const COUNTS = /^(?:length|rowCount|count|size|deletedCount|modifiedCount|matchedCount|affectedRows|changes|numDeletedRows)$/;
// The session or the user itself, and not something of theirs that may be missing.
const PRESENT = /^_?(?:user|session|currentUser|authUser|caller|viewer|me|claims|auth|principal|actor|identity|user_?id|uid)$/i;
// What a sign-in puts on a request. Another name may hold what an address says.
const SIGNED_IN = /^_?(?:user|session|currentUser|authUser|claims|auth|principal|user_?id|uid)$/i;
// The column that names a row of its own table.
const OWN_ID = /^(?:_?id|uuid|slug|key|pk|public_?id)$/i;
const ADMIN = /admin|staff|super_?user|moderator/i;
const IS_ADMIN = /^is_?(?:super_?|site_?|platform_?|system_?)?(?:admin(?:istrator)?|super_?user|staff)$/i;
const EMPTY = new Set();
const NO_PLACE = new Map();
// own: the ids shown to be the caller's where the value holds; not: those
// where it doesn't. some: ids of a list of which only one is shown to be. mine:
// read from rows that were asked for as the caller's. A value that is one of several keeps them apart in alts.
const label = (more = {}) => ({ from: EMPTY, me: false, own: NO_PLACE, not: NO_PLACE, some: NO_PLACE, many: EMPTY, mine: false, list: false, of: null, part: null, ext: false, team: null, looked: false, pair: false, acc: EMPTY, whole: null, props: null, truth: null, alts: null, ...more });
const NONE = label();
// Whether what is spread in may hold a key that the request filled.
const mayCarry = (v, key) => (v.props && !v.more ? !!v.props.get(key)?.from.size : v.alts?.length > 1 ? v.alts.some((x) => mayCarry(x.v, key)) : v.from.size > 0 && !v.acc.size && !v.props);
// An id whose row is not there has no place: nothing to protect, and no tie.
const better = (x, y) => (!x ? y : !y ? x : x.read && !y.read ? y : x);
const plus = (a, b) => {
  if (!b.size) return a;
  if (!a.size) return b;
  if (!(a instanceof Map)) return new Set([...a, ...b]);
  const out = new Map(a);
  for (const [k, at] of b) out.set(k, better(out.get(k), at));
  return out;
};
const ordinary = (text) => [...text.matchAll(/['"`]([\w-]+)['"`]/g)].some((m) => ORDINARY.test(m[1]));
const both = (a, b) => (a === NONE ? b : b === NONE ? a : label({ from: plus(a.from, b.from), me: a.me || b.me, own: plus(a.own, b.own), some: plus(a.some, b.some), many: plus(a.many, b.many), mine: a.from.size && b.from.size ? a.mine && b.mine : a.mine || b.mine, list: a.list || b.list, of: a.of ?? b.of, acc: plus(a.acc, b.acc), maybe: a.maybe ?? b.maybe, part: !a.me ? b.part : !b.me ? a.part : a.part && b.part, ext: a.ext === 'id' || b.ext === 'id' ? 'id' : a.ext || b.ext, team: a.team ?? b.team, looked: a.looked || b.looked, pair: a.pair || b.pair, whole: a.whole ?? b.whole, props: a.props ?? b.props, req: a.req ?? b.req }));
const inEach = (maps) => {
  const rest = maps.filter((m) => !m.has(ANY));
  if (!maps.length) return NO_PLACE;
  if (!rest.length) return maps[0];
  return new Map([...rest[0]].filter(([k]) => rest.every((m) => m.has(k))).map(([k]) => { const at = rest.map((m) => m.get(k)).filter(Boolean); return [k, at.find((x) => x.read) ?? at[0] ?? null]; }));
};
const readOnly = (keys) => new Map([...keys].map(([k, at]) => [k, at && { ...at, read: true }]));
// A list is there even where it is empty.
const asked = (v) => (v.list ? { ...v, own: NO_PLACE } : v);
const oneOf = (list) => {
  const sum = list.map((x) => x.v).reduce(both, NONE);
  return label({ from: sum.from, me: sum.me, acc: sum.acc, many: sum.many, mine: sum.mine, list: sum.list, of: sum.of, part: sum.part, ext: sum.ext, team: sum.team, looked: sum.looked, pair: sum.pair, maybe: sum.maybe, whole: list.length === 1 ? sum.whole : null,
    own: inEach(list.filter((x) => x.v.truth !== false).map((x) => plus(x.v.own, x.keys))), not: inEach(list.filter((x) => x.v.truth !== true).map((x) => plus(x.v.not, x.keys))),
    truth: list.length && list.every((x) => x.v.truth === list[0].v.truth) ? list[0].v.truth : null, alts: list });
};
const all = (list) => list.reduce(both, NONE);
// Of several rows in one value, what is shown is shown of each.
const mixed = (list) => { const v = all(list); const rows = list.filter((x) => x.acc.size); return rows.length > 1 ? { ...v, own: inEach(rows.map((x) => x.own)) } : v; };
const sent = (name) => label({ from: new Set([name]), whole: name });
const lineOf = (f, n) => ({ file: f.file, line: n.loc.start.line });

// What a condition asks: me where it holds the row to the caller, via where only
// a row that is public does without; each: ids of which every one has to be shown.
const ASKED = { me: false, via: false, ids: EMPTY, self: EMPTY, any: EMPTY, many: EMPTY, each: null };
const merged = (list) => list.reduce((x, y) => ({ ...x, ids: plus(x.ids, y.ids), self: plus(x.self, y.self), any: plus(x.any, y.any), many: plus(x.many, y.many), each: x.each ?? y.each, open: x.open || y.open, why: x.why ?? y.why, out: x.out || y.out }), ASKED);
// team: every part that holds it to the caller does so by a team that they may
// not have.
const teamOf = (list) => { const mine = list.filter((x) => x.me); return mine.length && mine.every((x) => x.team) ? mine[0].team : null; };
const join = (list) => ({ ...merged(list), team: teamOf(list), me: list.some((x) => x.me), via: list.some((x) => x.me) && list.every((x) => !x.me || x.via) });
// One of several: it is the caller's only where each of them is.
const either = (list) => {
  const asks = list.filter((x) => x.ids.size);
  const me = list.some((x) => x.me) && list.every((x) => x.me || x.open && !x.ids.size);
  return { ...merged(list), team: list.find((x) => x.me && x.team)?.team ?? null, me, via: me && list.some((x) => !x.me || x.via), each: asks.length > 1 ? asks.flatMap((x) => x.each ?? [x.ids]) : asks[0]?.each ?? null };
};

// The parts of a condition in SQL that a word stands between, outside of
// brackets: [from, to] in the text.
function partsAt(text, from, to, word) {
  const out = [];
  let deep = 0;
  let start = from;
  let between = false;
  for (let i = from; i < to; i++) {
    if (text[i] === "'") { const end = text.indexOf("'", i + 1); i = end < 0 || end > to ? to : end; continue; }
    if (text[i] === '(') deep++;
    if (text[i] === ')') deep--;
    if (deep || /\w/.test(text[i - 1] ?? '')) continue;
    const said = text.slice(i, i + 8).match(/^(or|and|between|case|end)\b/i)?.[1].toLowerCase();
    if (said === 'between') between = true;
    else if (said === 'and' && between) between = false;
    else if (said === word) { out.push([start, i]); start = i + word.length; }
  }
  return [...out, [start, to]];
}
const closes = (text, at, to) => { let deep = 0; for (let i = at; i < to; i++) { if (text[i] === '(') deep++; if (text[i] === ')' && !--deep) return i; } return to; };

const blanked = (text) => { let deep = 0; let out = ''; for (const c of text) { if (c === ')') deep--; out += deep > 0 ? ' ' : c; if (c === '(') deep++; } return out; };

// A policy without the questions that have nothing to do with the row: a
// profile of the caller's is there for every row alike.
function tiedToRow(text, t, tables) {
  let out = text;
  for (let at = 0; ;) {
    const m = /\(\s*select\b/i.exec(out.slice(at));
    if (!m) return out;
    const from = at + m.index;
    const to = closes(out, from, out.length);
    const inner = out.slice(from + 1, to);
    at = from + 1;
    if (!/\bfrom\b/i.test(inner)) continue;
    const lead = out.slice(0, from).match(/(?:\bexists|auth\s*\.\s*uid\s*\(\s*\)\s*(?:in|=\s*any|=)|\(\s*select\s+auth\s*\.\s*uid\s*\(\s*\)\s*\)\s*(?:in|=\s*any|=))\s*$/i);
    if (!lead || new RegExp(`\\b${t.name}\\s*\\.`, 'i').test(inner)) continue;
    const bareWords = [...inner.matchAll(/(?<![\w.])([a-z_]\w*)(?!\s*[.(\w])/gi)].map((w) => w[1].toLowerCase());
    // A bare name is the inner table's where that has it, or can't be read.
    const near = [...inner.matchAll(/\b(?:from|join)\s+(?:(\w+)\s*\.\s*)?(\w+)/gi)].map((m) => tables.get(m[2].toLowerCase()) ?? [...tables.values()].find((x) => x.name === m[2].toLowerCase()));
    if (near.every(Boolean) && [...t.columns].some((c) => bareWords.includes(c) && !near.some((x) => [...x.columns].includes(c)))) continue;
    out = `${out.slice(0, lead.index)}true${out.slice(to + 1)}`;
    at = 0;
  }
}

// Where the condition after a where ends.
const partsEnd = (text, where) => { let deep = 0; for (let i = where; i < text.length; i++) { if (text[i] === '(') deep++; if (text[i] === ')' && --deep < 0) return i; if (!deep && /^\s(?:group\s+by|order\s+by|limit|returning|union|offset|for\s+update|on\s+conflict)\b/i.test(text.slice(i, i + 14))) return i; } return text.length; };

const UNLIKE = /<>|!=|\bnot\b|\bis\s+distinct\s+from\b/i;
// Whether a query inside another names a table of the outer one.
const outward = (text) => { const own = new Set([...text.matchAll(/\b(?:from|join)\s+(?:\w+\.)?["`]?(\w+)["`]?(?:\s+(?:as\s+)?(?!on\b|where\b|join\b|inner\b|left\b)(\w+))?/gi)].flatMap((m) => [m[1], m[2]]).filter(Boolean).map((x) => x.toLowerCase())); return [...text.matchAll(/["`]?(\w+)["`]?\.["`]?\w+/g)].some((m) => !own.has(m[1].toLowerCase()) && !/^(?:auth|public)$/i.test(m[1])); };

// What a condition in SQL asks, told from what each of its values does.
function askedIn(text, from, to, of) {
  while (/\s/.test(text[from] ?? '') && from < to) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  if (text[from] === '(' && closes(text, from, to) === to - 1) return askedIn(text, from + 1, to - 1, of);
  for (const [word, make] of [['or', either], ['and', join]]) {
    const parts = partsAt(text, from, to, word);
    if (parts.length > 1) return make(parts.map(([a, b]) => askedIn(text, a, b, of)));
  }
  if (/^not\b/i.test(text.slice(from, to))) { const x = askedIn(text, from + 3, to, of); return { ...ASKED, any: x.any }; }
  const atom = (a, b) => { const x = of(a, b); return UNLIKE.test(text.slice(a, b).replace(/\bis\s+not\s+(?:distinct\s+from|null|true|false)\b/gi, '')) ? { ...ASKED, any: x.any, why: x.why } : x; };
  const inner = text.slice(from, to).search(/\(\s*select\b/i);
  if (inner >= 0) {
    const end = closes(text, from + inner, to);
    const where = text.slice(from, end).search(/\bwhere\b/i);
    if (where >= 0) {
      const lead = text.slice(from, from + inner);
      const got = join([atom(from, from + where), askedIn(text, from + where + 5, end, of), of(end, to)]);
      if (UNLIKE.test(lead)) return { ...ASKED, any: got.any };
      // A row of the caller's own is there for every row alike.
      return got.me && !got.ids.size && /\bexists\s*$/i.test(lead) && !outward(text.slice(from + inner, end)) ? { ...got, me: false, via: false, why: got.why ?? 'what its query asks of the caller has no tie to the row that could be read' } : got;
    }
  }
  return { ...atom(from, to), open: isOpen(text.slice(from, to)) };
}

const plainName = (c) => c.replaceAll('_', '').toLowerCase();

export class Whose {
  constructor(root, flow, rows) { this.root = root; this.flow = flow; this.rows = rows; this.owned = new Map(); }

  // ---- Whose a table's rows are ----

  // 'owned', 'nobody', or null where the table is not declared.
  ownerOf(t, name) {
    if (this.person(t?.name ?? name)) return { says: 'owned' };
    if (!t || t.unread || !t.cols.size) return null;
    if (!this.owned.has(t)) this.owned.set(t, this.leads(t, 3, new Set()));
    return this.owned.get(t);
  }

  // Customers of a business that keeps them as addresses: other people sign in.
  person(name) { return person(name) && !(CLIENTELE.test(tableName(name)) && this.kept(tableName(name))); }

  kept(name) {
    this.keeps ??= new Map();
    if (!this.keeps.has(name)) {
      const t = this.declared().find((x) => tableName(x.name) === name);
      const users = this.declared().filter((x) => /^(?:user|account|admin|staff|employee)s?$/.test(tableName(x.name)));
      const signsIn = (x) => [...x.cols.keys(), ...x.rels.keys()].some((c) => /pass(?:word|wd)|hash|salt|otp|auth|clerk|supabase|firebase|session|token|login|^(?:user|account|owner)/i.test(c));
      const led = users.some((u) => [...u.cols.keys(), ...u.rels.keys()].some((c) => plainName(c).replace(/id$/, '').startsWith(name.replace(/s$/, ''))));
      this.keeps.set(name, !!t && !t.unread && t.cols.size > 0 && !t.spread && users.length > 0 && !signsIn(t) && !led);
    }
    return this.keeps.get(name);
  }

  // Whether the app anywhere compares a column, or asks for rows by it.
  asksBy(column) {
    this.askedBy ??= new Map();
    const key = plainName(column);
    if (!this.askedBy.has(key)) {
      const c = [...key].join('_?');
      const by = new RegExp(`\\b${c}["'\`]?\\s*[!=]==?\\s|[!=]==?\\s*[\\w.?!]*\\.${c}\\b|\\b(?:eq|inArray)\\(\\s*(?:[\\w.]+\\.|['"\`])${c}\\b|\\b(?:where|find\\w*)\\b[^;]{0,300}?\\b${c}\\s*[:,}]|\\b(?:where|and|or|on)\\s+\\(*["'\`\\w.]*?\\b${c}["'\`]?\\s*(?:=|\\bin\\b)`, 'i');
      this.askedBy.set(key, this.rows.files.some((x) => by.test(this.flow.text(x) ?? '')));
    }
    return this.askedBy.get(key);
  }

  // Both answers need proof: 'owned' a column that leads to a person or a
  // team, 'nobody' that none could. What stands between is 'unclear', with the
  // column in at.
  leads(t, deep, seen) {
    if (seen.has(t)) return { says: 'nobody' };
    seen.add(t);
    const only = (c) => MAKER.test(c) && !this.asksBy(c);
    const rels = [...t.rels].filter(([k]) => !only(k));
    const cols = [...t.cols].filter(([k, c]) => !only(k) && !(c.as && only(c.as)));
    const maker = [...t.cols.keys(), ...t.rels.keys()].find(only);
    const clientele = (c) => { const m = c.match(/^(customer|client|contact)_?(?:id|email)?$/i); return !!m && this.kept(tableName(m[1])); };
    const says = (c) => !clientele(c) && (SOMEBODY.test(c) || OWNER.test(c) && /id$|by$/i.test(c) || /^(?:user|owner|account|customer|member)_?email$/i.test(c) || OWNS.test(c) && /id$|by$/i.test(c) || TEAM.test(c) && /id$|slug$/i.test(c));
    if (TEAM.test(tableName(t.name)) || this.membersOf(t)) return { says: 'owned' };
    if (cols.some(([k, c]) => this.person(c.to) || says(k) || c.as && says(c.as))) return { says: 'owned' };
    if (rels.some(([k, r]) => (r.ofId ? this.person(r.ref) || TEAM.test(k) || says(k) : !r.many && this.person(r.to?.name)))) return { says: 'owned' };
    if (rels.some(([, r]) => r.many && this.person(r.to?.name) && [...r.to.rels.values()].some((b) => b.many && b.to === t))) return { says: 'owned' };
    const tied = t.kind === 'sequelize' ? this.associated(t) : [];
    if (tied.some((x) => this.person(x))) return { says: 'owned' };
    const at = (c) => ({ says: 'unclear', at: `${t.name}.${c}` });
    let unclear = tied.length ? { says: 'unclear', at: `${t.name}, which ${tied[0]} is associated with` } : GROUP.test(tableName(t.name)) ? { says: 'unclear', at: t.name } : maker ? at(maker) : null;
    for (const p of this.parentsOf(t, only)) {
      const got = this.person(p.name) ? { says: 'owned' } : deep ? this.leads(p, deep - 1, seen) : { says: 'unclear', at: p.name };
      if (got.says === 'owned') return got;
      if (got.says === 'unclear') unclear ??= got;
    }
    for (const [k, c] of cols) {
      if (unclear) break;
      const name = c.as ?? k;
      if (OWNER.test(k) || OWNS.test(k) || OWNER.test(name) || OWNS.test(name) || MAY_OWN.test(name) || !this.parentBy(t, k) && !namesNobody(name, c)) unclear = at(k);
    }
    for (const [k, r] of rels) if (!unclear && r.ofId && !this.rows.to(r)) unclear = at(k);
    if (!unclear && t.spread) unclear = { says: 'unclear', at: `${t.name}, which takes in columns from elsewhere` };
    if (!unclear && !inCatalogue(t.name)) unclear = { says: 'unclear', at: 'its columns, and by its name they may' };
    return unclear ?? { says: 'nobody' };
  }

  // Note.belongsTo(User), User.hasMany(Note), this.belongsTo(models.User).
  associated(t) {
    this.pairs ??= this.rows.files.flatMap((file) => [...(this.flow.text(file) ?? '').matchAll(/\b(\w+)\s*\.\s*(belongsTo|belongsToMany|hasMany|hasOne)\s*\(\s*(?:\w+\s*\.\s*)?(\w+)/g)].map((m) => ({ file, a: m[1], b: m[3] })));
    const is = (x) => tableName(x) === tableName(t.name);
    return this.pairs.flatMap((p) => (is(p.a) || p.a === 'this' && p.file === t.file ? [p.b] : is(p.b) ? [p.a] : []));
  }

  // A table of members that holds an id of this one beside one of a person.
  membersOf(t) {
    const own = tableName(t.name);
    return this.declared().some((o) => o !== t && MEMBERS.test(o.name) && [...o.cols].some(([c, d]) => c.replace(/_?id$/i, '').replaceAll('_', '').toLowerCase() === own || d.to && tableName(d.to) === own) && [...o.cols.keys()].some((c) => OWNER.test(c) || OWNS.test(c)));
  }

  declared() { return [...this.rows.sql.values(), ...this.rows.drizzle.values(), ...this.rows.prisma.values()]; }

  parentsOf(t, less = () => false) { return [...[...t.cols.keys()].filter((c) => !less(c)).map((c) => this.parentBy(t, c)), ...[...t.rels].filter(([k]) => !less(k)).map(([, r]) => r).filter((r) => r.ofId).map((r) => this.rows.to(r)), ...[...t.rels.values()].filter((r) => !r.ofId && !r.many && r.to).map((r) => r.to)].filter((p) => p && p !== t); }

  // The table a column holds an id of: what it references, or by its name.
  parentBy(t, column) {
    const r = t?.rels.get(column);
    if (r?.ofId) return this.rows.to(r);
    const c = t?.cols.get(column) ?? [...t?.cols.values() ?? []].find((x) => x.as === column);
    const name = c?.to ?? column.match(/^(\w+?)_?id$/i)?.[1];
    return name ? this.tableNamed(name) : null;
  }

  tableNamed(name) {
    const key = tableName(name);
    this.byName ??= new Map(this.declared().map((t) => [tableName(t.name), t]));
    return this.byName.get(key) ?? this.rows.mongooseNamed(name) ?? this.rows.mongooseNamed(name[0].toUpperCase() + name.slice(1)) ?? null;
  }

  // ---- What the database asks by itself ----

  policies(name) {
    if (!this.secured) {
      this.secured = new Map();
      for (const p of projects(this.root)) {
        try { const state = read(this.root, p); for (const t of state.tables.values()) this.secured.set(tableName(t.name), { t, state }); } catch { continue; }
      }
    }
    return this.secured.get(tableName(name)) ?? null;
  }

  // Whose rows a client that asks as the caller gets to: { place } where every
  // policy for it names the caller, { open } where nothing does, or { why }.
  // column: one that the policy has to ask about as well.
  held(name, cmd, column = null) {
    const got = this.policies(name);
    if (!got) return { why: `the database may keep the rows of ${name} apart by itself, and its policies are not in the repository` };
    const { t, state } = got;
    if (!t.rls.on) return t.rls.maybe ? { why: `whether row security is on for ${name} could not be told` } : { open: true };
    const mine = [...t.policies.values()].filter((p) => p.cmd === 'all' || p.cmd === cmd);
    const let_ = mine.filter((p) => p.permissive);
    if (!let_.length) return { place: t.rls.at };
    const caller = String.raw`(?:auth\s*\.\s*(?:uid|jwt|email)|current_setting)\s*\([^()]*\)`;
    const compared = new RegExp(`(?:=|<@|@>|\\bin\\b|\\bany\\b)\\s*\\(*\\s*(?:select\\s+)?\\(*\\s*${caller}|${caller}[^=<>]*(?:=|\\bin\\b|<@|@>)(?!\\s*null)`, 'i');
    const through = [...state.functions.values()].filter((fn) => compared.test(typeof fn.body === 'string' ? fn.body : JSON.stringify(fn.body ?? '')));
    // A function is asked about the row where it is handed a column of it, or
    // its answer is compared with one that holds an id.
    const ofRow = (fn, part) => {
      const m = part.match(new RegExp(`\\b${fn.name}\\s*\\(([^()]*)\\)`, 'i'));
      const has = (s, only) => [...t.columns].some((c) => only.test(c) && new RegExp(`\\b${c}\\b`, 'i').test(s));
      return !!m && (has(m[1], /./) || /=|\bin\b|\bany\b/i.test(part) && has(part.replace(m[0], ''), /id$|_by$|owner|email/i));
    };
    const names = (p) => {
      const half = cmd === 'insert' ? p.check ?? p.using : p.using;
      if (!half) return false;
      const text = tiedToRow(render(half), t, state.tables);
      const got = askedIn(text, 0, text.length, (from, to) => { const part = text.slice(from, to); return { ...ASKED, me: !/user_meta/i.test(part) && compared.test(part) || through.some((fn) => ofRow(fn, part)) }; });
      return got.me && !(got.via && cmd !== 'select');
    };
    const held = mine.find((p) => !p.permissive && names(p)) ?? (let_.every(names) ? let_[0] : null);
    if (held && column && !new RegExp(`\\b${column}\\b`, 'i').test(render((cmd === 'insert' ? held.check ?? held.using : held.using) ?? held.check))) return { open: true };
    return held ? { place: held.at } : { why: `a policy of ${name} lets by more than the caller's own rows` };
  }

  // What stands behind the names that a client is made with.
  keyIn(n, f) {
    const made = [...f.calls.values()].flat().filter((c) => c.start >= n.start && c.end <= n.end && /^create\w*Client$/.test(linksOf(c).links.at(-1)?.name ?? ''));
    return made.flatMap((c) => c.arguments).map((a) => { const x = bare(a); const d = x?.type === 'Identifier' ? this.rows.madeAt(x, f) : null; return d?.node ? d.f.text.slice(d.node.start, d.node.end) : ''; }).join(' ');
  }

  // Whether a client asks the database as the caller, as the service, or null.
  clientKind(node, f, deep = 0) {
    const n = bare(node);
    if (!n || deep > 4) return null;
    const text = f.text.slice(n.start, n.end);
    if (/service_?role|SECRET_KEY|SERVICE_KEY/i.test(text)) return 'service';
    if (/\b(?:createServerClient|createRouteHandlerClient|createServerComponentClient|createServerActionClient|createPagesServerClient|createMiddlewareClient|createSSRClient)\s*[(<]/.test(text) || /createClient[\s\S]*(?:Authorization|accessToken)/.test(text)) {
      const key = this.keyIn(n, f);
      return /service_?role|SECRET_KEY|SERVICE_KEY/i.test(key) ? 'service' : !/\bcreate(?:Server|SSR)?Client\s*[(<]/.test(text) || /anon|publishable|NEXT_PUBLIC\w*KEY|PUBLIC_\w*KEY/i.test(`${text} ${key}`) ? 'caller' : null;
    }
    if (n.type === 'Identifier') {
      const b = this.flow.lookup(this.flow.scopeOf(f, n), n.name);
      if (b?.kind === 'var' && b.init) return this.clientKind(b.init, f, deep + 1);
      const made = this.rows.madeAt(n, f);
      return made?.node && made.node !== n ? this.clientKind(made.node, made.f, deep + 1) : null;
    }
    if (isCall(n)) {
      const d = this.flow.def(n.callee, f);
      if (d?.node && isFn(bare(d.node))) return this.clientKind(bare(d.node), d.f, deep + 1);
      if (/admin|service/i.test(linksOf(n).links.at(-1)?.name ?? '')) return 'service';
    }
    if (isFn(n)) {
      for (const r of returnsOf(n)) {
        const o = bare(r);
        const inside = o?.type === 'ObjectExpression' ? o.properties.filter((p) => /supabase|client|db/i.test(keyOf(p) ?? '')).map((p) => p.value) : [o];
        for (const x of inside) { const got = x && this.clientKind(x, f, deep + 1); if (got) return got; }
      }
    }
    return null;
  }

  // ---- One route ----

  judge({ fn, f, kind, wrapped, layers = [] }) {
    this.steps = 0;
    this.time = 0;
    this.accesses = [];
    this.ties = [];
    this.answers = [];
    this.doubts = [];
    this.put = new Map();
    this.stack = [];
    this.cut = false;
    this.lost = null;
    this.unread = [];
    this.main = { fn, f };
    this.ends = new Map();
    this.labels = new Map();
    this.went = new Map();
    const top = { id: 0, fn: null, f: null, fns: new Set(), params: new Map(), up: null };
    this.top = top;
    for (const m of layers) this.enter(m.fn, m.f, [label({ req: true }), NONE, NONE], { up: top, layer: true });
    const args = kind === 'action' ? fn.params.map((p, i) => (wrapped ? CALLERISH.test(p.name ?? '') ? label({ me: true }) : label({ ...sent(`arg${i}`), action: true }) : sent(`$${i}`)))
      : [label({ req: true }), label({ ctx: true })];
    this.enter(fn, f, args, { up: top, handler: true, named: kind === 'action' && !wrapped });
    return this.verdict();
  }

  verdict() {
    const writes = this.accesses.some((a) => a.write);
    const judged = [];
    for (const a of this.accesses) {
      if (!a.ids.size) continue;
      const shown = this.answers.filter((x) => x.acc.has(a));
      if (!a.write && !shown.length) continue;
      judged.push(this.one(a, shown));
    }
    // What was not read may do to another row what the rest does not.
    if (judged.length) for (const u of this.unread) if (!this.one({ ...u, write: true, me: false, each: null, table: null, name: null }, []).seen?.held) judged.push({ says: 'unsure', why: `the id goes to ${u.to}, whose code was not found`, seen: u.at });
    const worst = ['loose', 'unsure', 'tied', 'nobody'].map((s) => judged.find((j) => j.says === s)).find(Boolean);
    if (!worst && judged.length) return null;
    if (worst) return this.cut ? { says: 'unsure', why: 'the code behind it is too long to follow' } : worst;
    if (this.cut) return { says: 'unsure', why: 'the code behind it is too long to follow' };
    return !writes && this.lost ? { says: 'unsure', why: `the id goes to ${this.lost}, whose code was not found` } : null;
  }

  one(a, shown) {
    if (a.me) return { says: 'tied', seen: a.at };
    const covers = (t, sites, time, ids) => {
      if (time !== null && t.time > time || ![...t.keys].some(([k, at]) => (ids.has(k) || k === ANY) && (at && !(a.write && at.read) || t.why))) return false;
      if (!t.block) return true;
      const site = sites.get(t.frame);
      return !!site && this.inside(site.node, t.block, site.f);
    };
    const holds = (list, own, ids) => {
      const direct = list.find((t) => covers(t, a.sites, a.time, ids));
      if (direct) return direct;
      return !a.write && shown.length && shown.every((x) => own && [...x.own].some(([k, at]) => at && ids.has(k)) || list.some((t) => covers(t, x.sites, x.time, ids))) ? list.find((t) => covers(t, shown[0].sites, shown[0].time, ids)) ?? { keys: shown[0].own } : null;
    };
    const every = (list, own) => { const got = (a.each ?? [a.ids]).map((ids) => holds(list, own, ids)); return got.every(Boolean) ? got[0] : null; };
    const tie = every(this.ties, true);
    if (tie) {
      // Prisma drops a filter that is undefined, and a body may leave it out.
      const hits = [...tie.keys.keys()].filter((k) => a.ids.has(k));
      if (a.lib === 'prisma' && a.self.size && hits.length && !hits.some((k) => a.self.has(k) || /^(?:params|path|headers)\b/.test(k) || /^query\b/.test(k) && /searchParams/.test(this.main.f.text) || this.given(k.split('.').at(-1)) || new RegExp(`\\b${k.split('.').at(-1)}\\s*[!=]==|[!=]==\\s*${k.split('.').at(-1)}\\b`).test(this.main.f.text.slice(this.main.fn.start, this.main.fn.end)))) return { says: 'unsure', why: `it is held by ${hits[0].split('.').at(-1)}, which the request may leave out (${a.at.file}:${a.at.line})`, seen: a.at };
      const at = [...tie.keys].find(([k, x]) => x && a.ids.has(k))?.[1];
      return at ? { says: 'tied', seen: { file: at.file, line: at.line, ...(a.to ? { held: true } : {}) } } : { says: 'run', seen: { held: true } };
    }
    if (a.to) return { says: 'unsure' };
    const owner = this.ownerOf(a.table, a.name);
    const brings = owner?.says === 'nobody' && a.brings?.find((x) => this.ownerOf(x.table, x.name)?.says !== 'nobody');
    if (brings) return { says: 'unsure', why: `rows of ${brings.name} come with it, and they may belong to somebody`, seen: a.at };
    if (owner?.says === 'nobody') return { says: 'nobody', seen: a.at, table: a.table.name };
    if (a.client) {
      if (a.client.kind === 'caller') {
        const h = a.via ? this.held(a.via.name, a.cmd, a.via.column) : this.held(a.name, a.cmd);
        if (h.place) return { says: 'tied', seen: h.place };
        if (h.why) return { says: 'unsure', why: h.why, seen: a.at };
      } else if (!a.client.kind) return { says: 'unsure', why: `whether the database is asked as the caller or as the service could not be told (${a.at.file}:${a.at.line})`, seen: a.at };
    }
    if (a.why) return { says: 'unsure', why: `${a.why} (${a.at.file}:${a.at.line})`, seen: a.at };
    const doubt = every(this.doubts);
    if (doubt) return { says: 'unsure', why: doubt.why, seen: a.at };
    if (!owner) return { says: 'unsure', why: `${a.name ? `the table ${/_?id$/i.test(a.name) ? `that ${a.name} leads to` : a.name}` : 'the table'} is not declared in the repository, so whether its rows belong to anybody is not known`, seen: a.at };
    if (owner.says === 'unclear') return { says: 'unsure', why: `whether the rows of ${a.table?.name ?? a.name} belong to somebody could not be told from ${owner.at}`, seen: a.at };
    return { says: 'loose', seen: a.at, table: a.table?.name ?? a.name };
  }

  // Whether the handler, or the function a name stands in, asks for a value.
  // own: a name of its own, and not the last part of a path.
  given(name, fn = this.main.fn, f = this.main.f, own = false) {
    const path = own ? '' : '(?:[\\w$]+\\??\\.)*';
    const text = f.text.slice(fn.start, fn.end);
    return new RegExp(`!\\s*${path}${name}\\b|\\b${name}\\s*[!=]==?\\s*(?:null|undefined)|\\bif\\s*\\(\\s*${path}${name}\\s*[)&]`).test(text) || fn === this.main.fn && /\b(?:safeParse|parse|parseAsync|safeParseAsync|validate\w*)\s*\((?!\s*await\s+\w+\.text)/.test(text.replace(/JSON\s*\.\s*parse/g, ''));
  }

  // A column that may hold nothing, so far as the schema says.
  mayBeEmpty(t, column) { const c = t?.cols.get(column) ?? [...t?.cols.values() ?? []].find((x) => x.as === column); return !!c && (t.kind === 'prisma' ? !!c.empty : t.kind === 'mongoose' || t.kind === 'sequelize' ? false : !c.filled); }

  // Where a user belongs to a team, an administrator may be one of that team.
  ofOneTeam(text) {
    this.teamy ??= this.declared().some((t) => person(t.name) && !/member|participant|collaborator/i.test(t.name) && t.cols.has('role') && [...t.cols.keys()].some((c) => GROUP.test(c))) ? 1 : 0;
    return !/super|platform|system|site/i.test(text) && (!!this.teamy || /(?:org|team|workspace|tenant|member)\w*_?role|\borg:/i.test(text));
  }

  // ---- Going through the code ----

  enter(fn, f, args, { up, handler = false, layer = false, named = false, call = null, from = null, waited = true }) {
    const frame = { id: this.stack.length + 1, fn, f, fns: new Set([fn]), params: new Map(), up, handler, rets: [], next: layer ? [] : null, then: layer ? fn.params[2]?.name ?? null : null, ret: NONE, call, from };
    fn.params.forEach((p, i) => { let v = args[i] ?? NONE; if (p.type === 'RestElement') v = all(args.slice(i)); this.bind(p, named ? this.asSent(p, i, f) : v, f, frame); });
    this.stack.push(frame);
    if (fn.body.type === 'BlockStatement') this.walk(fn.body, frame);
    else { this.walk(fn.body, frame); this.returned(fn.body, frame); }
    this.stack.pop();
    const ends = frame.next ?? this.endsOf(fn, frame);
    frame.ret = layer ? NONE : oneOf(ends);
    // What holds however a function came back holds after its call.
    const where = { frame: from ?? this.top, block: call ? this.blockOf(call, from.f) : null };
    const held = inEach(ends.map((x) => x.keys));
    if (held.size && waited) this.shows(where.frame, where.block, held);
    const doubt = this.doubts.find((d) => d.frame === frame && ends.length && ends.every((x) => this.inside(x.node, d.block, frame.f)));
    if (doubt && waited) this.doubts.push({ ...doubt, ...where, time: ++this.time });
    return frame;
  }

  // Every way a function comes back, and what is shown on it.
  endsOf(fn, frame) { return [...frame.rets, ...(fn.body.type !== 'BlockStatement' || /^(?:Return|Throw)/.test(fn.body.body.at(-1)?.type ?? '') ? [] : [this.site(fn.body.body.at(-1) ?? fn.body, frame, label({ truth: false }))])]; }

  // An argument of a server action is what its caller sends, by its name.
  asSent(p, i) { const id = p.type === 'AssignmentPattern' ? p.left : p; return sent(id.type === 'Identifier' ? id.name : `$${i}`); }

  // A refusal inside a loop over all of them holds after the loop as well.
  shows(frame, block, keys, quits = true) {
    this.ties.push({ frame, block, keys, time: ++this.time });
    const loop = block && frame.f && frame.f.parent.get(block);
    if (quits && loop?.type === 'ForOfStatement' && loop.body === block) { const all_ = this.ofRows(this.eval(loop.right, frame), keys); if (all_.size) this.shows(frame, this.blockOf(loop, frame.f), all_); }
  }

  // What is shown of every row of a list, where the list may be empty: only
  // ids that name the rows themselves have nothing left to protect then.
  ofRows(v, keys) { return v.acc.size ? new Map([...keys].filter(([k]) => k === ANY || [...v.acc].every((a) => a.self?.has(k)))) : keys; }

  inside(n, block, f) { if (!block) return true; for (let at = n; at; at = f.parent.get(at)) if (at === block) return true; return false; }

  // A value where it is given back or written, with what is shown there.
  site(node, frame, v) { return { node, v, keys: this.ties.filter((t) => t.frame === frame && this.inside(node, t.block, frame.f)).reduce((m, t) => plus(m, t.keys), NO_PLACE) }; }

  blockOf(n, f) { let at = f.parent.get(n); while (at && !/^(?:BlockStatement|Program|SwitchCase)$/.test(at.type) && !(isFn(at) && at.body.type !== 'BlockStatement')) at = f.parent.get(at); return at; }

  bind(p, v, f, frame) {
    if (!p) return;
    if (p.type === 'Identifier') frame.params.set(p, v);
    else if (p.type === 'AssignmentPattern') this.bind(p.left, v, f, frame);
    else if (p.type === 'TSParameterProperty') this.bind(p.parameter, v, f, frame);
    else if (p.type === 'RestElement') this.bind(p.argument, v, f, frame);
    else if (p.type === 'ArrayPattern') p.elements.forEach((e) => this.bind(e, v, f, frame));
    else if (p.type === 'ObjectPattern') for (const q of p.properties) q.type === 'RestElement' ? this.bind(q.argument, v, f, frame) : this.bind(q.value, this.field(v, keyOf(q)), f, frame);
  }

  sites(node, f) { const out = new Map(); this.stack.forEach((fr, i) => { const next = this.stack[i + 1]; out.set(fr, next?.call ? { node: next.call, f: fr.f } : { node, f: fr.f }); }); return out; }

  walk(n, frame) {
    if (!n || this.cut) return;
    if (++this.steps > STEPS) { this.cut = true; return; }
    const { f } = frame;
    if (isFn(n) || /^(?:Class|TS(?:Interface|TypeAlias|Enum|Module))/.test(n.type)) return;
    if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') { this.branch(n, frame); return; }
    if (n.type === 'LogicalExpression') {
      this.walk(n.left, frame);
      const t = asked(this.eval(n.left, frame));
      if (n.operator !== '??') this.tie(n.operator === '&&' ? t.own : t.not, t, n.right, frame);
      this.walk(n.right, frame);
      return;
    }
    if (n.type === 'ReturnStatement') { this.walk(n.argument, frame); if (n.argument) this.returned(n.argument, frame); else frame.rets.push(this.site(n, frame, label({ truth: false }))); return; }
    if (isCall(n) || n.type === 'NewExpression') { this.eval(n, frame); return; }
    if (n.type === 'TaggedTemplateExpression') { this.eval(n, frame); return; }
    if (n.type === 'AssignmentExpression') {
      this.walk(n.right, frame);
      const left = bare(n.left);
      if (isMember(left) && this.eval(left.object, frame).req && !left.computed) this.put.set(left.property.name, this.eval(n.right, frame));
      return;
    }
    const known = [this.ties.length, this.doubts.length];
    for (const c of children(n)) this.walk(c, frame);
    // What refused in a try holds after it, where its catch leaves whatever was thrown.
    if (n.type === 'TryStatement' && (!n.handler || this.leaving(n.handler.body, frame))) {
      const rest = this.blockOf(n, f);
      for (const x of this.ties.slice(known[0])) if (x.frame === frame && x.block === n.block) this.shows(frame, rest, x.keys);
      for (const x of this.doubts.slice(known[1])) if (x.frame === frame && x.block === n.block) this.doubts.push({ ...x, block: rest, time: ++this.time });
    }
  }

  returned(node, frame) {
    const v = this.eval(node, frame);
    frame.rets.push(this.site(node, frame, v));
    if (!frame.handler) return;
    // if (got instanceof Response) return got: there is no row in it.
    const up = frame.f.parent.get(node.type === 'ReturnStatement' ? node : frame.f.parent.get(node));
    const test = [up, frame.f.parent.get(up)].find((x) => x?.type === 'IfStatement')?.test;
    if (bare(node).type === 'Identifier' && test && new RegExp(`\\b${bare(node).name}\\s+instanceof\\s+\\w*Response\\b`).test(frame.f.text.slice(test.start, test.end))) return;
    const answer = (x) => { const n = bare(x); if (n?.type === 'ConditionalExpression') { answer(n.consequent); answer(n.alternate); return; } const got = this.eval(x, frame); this.answers.push({ acc: got.acc, own: got.own, time: ++this.time, sites: this.sites(n ?? x, frame.f) }); };
    answer(node);
  }

  branch(n, frame) {
    this.walk(n.test, frame);
    const t = asked(this.eval(n.test, frame));
    this.tie(t.own, t, n.consequent, frame);
    if (n.alternate) this.tie(t.not, t, n.alternate, frame);
    const known = this.ties.length;
    this.walk(n.consequent, frame);
    const inside = this.ties.slice(known);
    this.walk(n.alternate, frame);
    if (n.type !== 'IfStatement') return;
    const rest = this.blockOf(n, frame.f);
    // if (user) { ... }: without a caller or a row there is nothing to compare.
    const plain = bare(n.test);
    if (!n.alternate && this.there(plain, frame)) for (const x of inside) if (x.frame === frame && x.block === n.consequent) this.shows(frame, rest, x.keys);
    const then = this.leaving(n.consequent, frame);
    const other = !then && n.alternate && this.leaving(n.alternate, frame);
    if (then) this.tie(t.not, t, rest, frame, then !== 'on');
    else if (other) this.tie(t.own, t, rest, frame, other !== 'on');
  }

  tie(keys, t, block, frame, quits = false) {
    if (keys.size) this.shows(frame, block, keys, quits);
    if (t.maybe) this.doubts.push({ frame, block, keys: new Map([...t.maybe.keys].map((k) => [k, null])), why: t.maybe.why, time: ++this.time });
  }

  leaving(n, frame) {
    if (!n) return false;
    if (n.type === 'ContinueStatement') return 'on';
    if (n.type === 'ReturnStatement') return true;
    if (n.type === 'ThrowStatement') return true;
    if (n.type === 'IfStatement') return !!n.alternate && this.leaving(n.consequent, frame) && this.leaving(n.alternate, frame);
    if (n.type === 'BlockStatement') { for (const s of n.body) { const got = this.leaving(s, frame); if (got) return got; } return false; }
    if (n.type === 'ExpressionStatement') {
      const c = bare(n.expression);
      if (!isCall(c)) return false;
      const { root, links } = linksOf(c);
      if (LEAVES.test(links.at(-1).name ?? '') && links.length === 1 && links[0].first && root?.type === 'Identifier') return true;
      const d = links.length === 1 ? this.flow.def(c.callee, frame.f) : null;
      const fn = d?.node && bare(d.node);
      if (isFn(fn) && fn.body.type === 'BlockStatement' && fn.body.body.at(-1)?.type === 'ThrowStatement') return true;
    }
    return false;
  }

  // ---- What a value is ----

  eval(node, frame) {
    const n = bare(node);
    if (!n || this.cut) return NONE;
    const key = this.labels.get(frame) ?? this.labels.set(frame, new Map()).get(frame);
    if (key.has(n)) return key.get(n);
    if (++this.steps > STEPS) { this.cut = true; return NONE; }
    key.set(n, NONE);
    const v = this.value(n, frame);
    key.set(n, v);
    return v;
  }

  value(n, frame) {
    const { f } = frame;
    if (n.type === 'Identifier') return this.name(n, frame);
    if (isMember(n)) return this.member(n, frame);
    if (isCall(n) || n.type === 'NewExpression') return this.call(n, frame);
    if (n.type === 'TaggedTemplateExpression') { const op = this.accessOf(n, frame); for (const x of n.quasi.expressions) this.walk(x, frame); return op ? this.record(op, n, frame) : all(n.quasi.expressions.map((x) => this.eval(x, frame))); }
    if (n.type === 'ObjectExpression') {
      const props = new Map();
      let rest = NONE;
      for (const p of n.properties) {
        if (p.type === 'SpreadElement') { const v = this.eval(p.argument, frame); rest = both(rest, v); for (const [k, x] of v.props ?? []) props.set(k, x); } else if (p.type === 'ObjectProperty') { const v = this.eval(p.value, frame); if (keyOf(p)) props.set(keyOf(p), v); else rest = both(rest, v); }
      }
      const sum = both(all([...props.values()]), rest);
      const shown = [...props.values()].filter((v) => v.acc.size);
      return label({ from: sum.from, me: sum.me, acc: sum.acc, own: rest.acc.size ? NO_PLACE : inEach(shown.map((v) => v.own)), maybe: sum.maybe, props, more: n.properties.some((p) => p.type === 'SpreadElement'), truth: true });
    }
    if (/^(?:Null|Boolean|String|Numeric)Literal$/.test(n.type)) return label({ truth: n.type !== 'NullLiteral' && !!n.value, lit: n.type === 'StringLiteral' ? `'${n.value}'` : null });
    if (n.type === 'ArrayExpression' && n.elements.every((e) => e && e.type !== 'SpreadElement')) {
      const each = n.elements.map((e) => this.eval(e, frame));
      const shown = each.filter((v) => v.acc.size);
      return label({ ...this.flat(all(each)), own: inEach(shown.map((v) => v.own)), list: true, row: each, lit: each.length && each.every((v) => v.lit) ? each.map((v) => v.lit).join() : null });
    }
    if (n.type === 'ArrayExpression') return this.flat({ ...mixed(n.elements.map((e) => (e ? this.eval(e.type === 'SpreadElement' ? e.argument : e, frame) : NONE))), list: true });
    if (n.type === 'TemplateLiteral') return this.flat(mixed(n.expressions.map((e) => this.eval(e, frame))));
    if (n.type === 'BinaryExpression') return this.compared(n, frame);
    if (n.type === 'LogicalExpression') {
      if (n.operator === '??') {
        const [a, b] = [this.eval(n.left, frame), this.eval(n.right, frame)];
        return this.orElse(n, a, b, label({ ...both(a, b), own: inEach([a, b].filter((x) => x.acc.size).map((x) => x.own)) }));
      }
      const [a, b] = [asked(this.eval(n.left, frame)), asked(this.eval(n.right, frame))];
      const sum = both(a, b);
      const and = n.operator === '&&';
      const side = and ? 'not' : 'own';
      const other = and ? 'own' : 'not';
      const kept = this.unless(n, a, b, side, frame);
      return this.orElse(n, a, b, { ...sum, truth: null, alts: null, [other]: plus(a[other], b[other]), [side]: kept.keys, maybe: sum.maybe ?? kept.maybe });
    }
    if (n.type === 'ConditionalExpression') {
      const t = asked(this.eval(n.test, frame));
      const [a, b] = [this.eval(n.consequent, frame), this.eval(n.alternate, frame)];
      const got = oneOf([{ v: a, keys: t.own }, { v: b, keys: t.not }]);
      return a.props && !b.props && b.truth === false ? { ...got, props: a.props } : got;
    }
    if (n.type === 'UnaryExpression') { const v = asked(this.eval(n.argument, frame)); return n.operator === '!' ? label({ own: v.not, not: v.own, maybe: v.maybe, from: v.from, me: v.me, ext: v.ext, of: v.of, truth: v.truth === null ? null : !v.truth }) : label({ from: v.from, me: v.me }); }
    if (n.type === 'AssignmentExpression') return this.eval(n.right, frame);
    if (n.type === 'SequenceExpression') return this.eval(n.expressions.at(-1), frame);
    return NONE;
  }

  // a ?? b, a || b: the caller only where neither may be somebody else.
  orElse(n, a, b, v) {
    const empty = (x, node) => x.me || x.truth !== null || x.from.size || /^(?:Null|String|Numeric|Boolean)Literal$|^NewExpression$/.test(bare(node).type) || bare(node).name === 'undefined';
    return label(n.operator !== '&&' && v.me && !(empty(a, n.left) && empty(b, n.right)) ? { ...v, part: 'maybe' } : v);
  }

  flat(v) { return label({ part: v.part, ext: v.ext, team: v.team, looked: v.looked, from: v.from, me: v.me, own: v.own, many: v.many, mine: v.mine, list: v.list, of: v.of, acc: v.acc, maybe: v.maybe }); }

  // The ids that are shown where a value is the caller's.
  same(a, b, n, f) {
    const at = lineOf(f, n);
    const sure = (x) => x.me && !x.from.size && !x.ext && !x.part;
    if (sure(a) && b.from.size) return new Map([...b.from].map((k) => [k, at]));
    if (sure(b) && a.from.size) return new Map([...a.from].map((k) => [k, at]));
    return NO_PLACE;
  }

  // What a name stands for where a word was handed in under it: role, of requireRole('admin').
  said(node, frame) { return this.eval(node, frame).lit ?? frame.f.text.slice(bare(node).start, bare(node).end); }

  // RANK[actual] >= RANK[required], where the administrator's rank is the highest.
  outranks(n, frame) {
    const [high, low] = (n.operator[0] === '>' ? [n.left, n.right] : [n.right, n.left]).map(bare);
    if (![high, low].every((x) => isMember(x) && x.computed)) return false;
    const [who, role] = [this.eval(high.property, frame), this.eval(low.property, frame)];
    if (!who.me || who.of || who.ext || who.from.size || !role.lit || !ADMIN.test(role.lit)) return false;
    const ranks = [high, low].map((x) => this.rows.object(x.object, frame.f));
    if (!ranks[0] || ranks[0] !== ranks[1]) return false;
    const of = (p) => (bare(p.value)?.type === 'NumericLiteral' ? bare(p.value).value : NaN);
    const own = ranks[0].properties.find((p) => `'${keyOf(p)}'` === role.lit);
    return !!own && ranks[0].properties.every((p) => p === own || of(p) < of(own));
  }

  compared(n, frame) {
    const [a, b] = [this.eval(n.left, frame), this.eval(n.right, frame)];
    const sum = both(a, b);
    const admin = (x, node) => x.me && !x.of && !x.from.size && ADMIN.test(this.said(node, frame));
    const team = (x, node) => admin(x, node) && this.ofOneTeam(frame.f.text.slice(n.start, n.end));
    const say = (own, not) => label({ from: sum.from, me: sum.me, ext: sum.ext, of: sum.of, own, not, maybe: sum.maybe });
    if (n.operator === 'in') { const v = isText(bare(n.left)) ? this.field(b, bare(n.left).value) : NONE; return say(v.own, v.not); }
    if (n.operator === 'instanceof') {
      const answers = (x) => /Response$/.test(linksOf(x.node ?? n).root?.name ?? '') || /^(?:json|jsonError|unauthorized|forbidden|errorResponse)$/i.test(linksOf(x.node ?? n).links.at(-1)?.name ?? '');
      return a.alts && /Response$/.test(bare(n.right)?.name ?? '') ? say(NO_PLACE, inEach(a.alts.filter((x) => !answers(x)).map((x) => plus(x.keys, x.v.own)))) : say(NO_PLACE, NO_PLACE);
    }
    const nothing = (x) => { const v = bare(x); return v.type === 'NullLiteral' || v.type === 'Identifier' && v.name === 'undefined' || v.type === 'BooleanLiteral' && !v.value || v.type === 'NumericLiteral' && !v.value || v.type === 'UnaryExpression' && v.operator === '-'; };
    const eq = /^[!=]==?$/.test(n.operator);
    if (eq && (nothing(n.left) || nothing(n.right)) || /^(?:<|<=)$/.test(n.operator) && /^(?:Numeric|Unary)/.test(bare(n.right).type)) {
      const v = nothing(n.left) && eq ? b : a;
      return n.operator[0] === '!' ? say(v.own, v.not) : say(v.not, v.own);
    }
    if (eq) {
      const gone = a.me && this.missing(n.right, frame) || b.me && this.missing(n.left, frame);
      if (gone) return label({ from: sum.from, me: sum.me, maybe: { keys: sum.from, why: `it is compared with ${gone}, which the table does not have (${frame.f.file}:${n.loc.start.line})` } });
      const half = [[a, b], [b, a]].some(([x, y]) => x.me && !x.from.size && !x.ext && x.part === 'maybe' && y.from.size) ? { keys: sum.from, why: `it is compared with something of the caller's that may not be theirs alone (${frame.f.file}:${n.loc.start.line})` } : null;
      const many = [[a, b], [b, a]].flatMap(([x, y]) => [...x.some].filter(([k]) => y.from.has(k)));
      const [asA, asB] = [{ me: true, of: a.of ?? b.of, from: b.from }, { me: true, of: a.of ?? b.of, from: a.from }];
      if (a.me && !a.ext && team(asA, n.right) || b.me && !b.ext && team(asB, n.left)) return label({ from: sum.from, me: sum.me, maybe: { keys: new Set([ANY]), why: `an administrator may be one of a single team (${frame.f.file}:${n.loc.start.line})` } });
      // null !== null turns nobody away.
      const bare_ = [[a, b, n.right], [b, a, n.left]].find(([x, y, node]) => x.me && x.team && y.acc.size === 1 && isMember(bare(node)) && this.mayBeEmpty([...y.acc][0].table, bare(node).property.name) && !this.given(x.team, frame.fn ?? this.main.fn, frame.fn ? frame.f : this.main.f));
      if (bare_) return label({ from: sum.from, me: sum.me, maybe: { keys: sum.from, why: `the caller and the row may both have no ${bare_[0].team} (${frame.f.file}:${n.loc.start.line})` } });
      const runs = a.me && admin({ me: true, of: a.of ?? b.of, from: b.from }, n.right) || b.me && admin({ me: true, of: a.of ?? b.of, from: a.from }, n.left) ? new Map([[ANY, lineOf(frame.f, n)]]) : NO_PLACE;
      const keys = [plus(asked(a).own, asked(b).own), new Map(many), runs].reduce(plus, this.same(a, b, n, frame.f));
      const v = n.operator[0] === '!' ? say(NO_PLACE, keys) : say(keys, NO_PLACE);
      return half && !keys.size ? { ...v, maybe: v.maybe ?? half } : v;
    }
    if (/^<=?$/.test(n.operator) && a.some.size) return say(NO_PLACE, new Map([...a.some].filter(([k]) => b.from.has(k))));
    if (/^[<>]=$/.test(n.operator) && this.outranks(n, frame)) return this.ofOneTeam(frame.f.text.slice(n.start, n.end)) ? label({ me: true, maybe: { keys: new Set([ANY]), why: `an administrator may be one of a single team (${frame.f.file}:${n.loc.start.line})` } }) : say(new Map([[ANY, lineOf(frame.f, n)]]), NO_PLACE);
    return /^[<>]/.test(n.operator) ? say(sum.own, NO_PLACE) : say(NO_PLACE, NO_PLACE);
  }

  // note.ownerId, where a declared table has no such column.
  missing(node, frame) {
    const n = bare(node);
    const name = isMember(n) && !n.computed ? n.property.name : null;
    const on = name ? bare(n.object) : null;
    if (!on || isMember(on) && !on.computed) return null;
    const acc = [...this.eval(on, frame).acc];
    const t = acc.length === 1 ? acc[0].table : null;
    if (!t || t.unread || !t.cols.size || t.kind === 'mongoose' || isMember(bare(on.object)) && !on.computed) return null;
    const has = [...t.cols.keys(), ...[...t.cols.values()].map((c) => c.as).filter(Boolean), ...t.rels.keys()].some((c) => plainName(c) === plainName(name));
    const f = this.flow.open(acc[0].at.file);
    const said = acc[0].said ?? (f && acc[0].node ? f.text.slice(acc[0].node.start, acc[0].node.end) : name);
    return has || /\bjoin\b/i.test(said) || new RegExp(`\\b${name}\\b`).test(said) ? null : frame.f.text.slice(n.start, n.end);
  }

  // Where one of two is enough, both have to show it, unless the other is
  // about who the caller is, whether the row is there, or whether it is public.
  // A role on a row of a team says who runs that team.
  ofTeam(v) { return !!v.of; }

  there(n, frame) {
    const name = n.type === 'Identifier' ? n.name : isMember(n) ? n.property.name ?? '' : null;
    if (name === null) return false;
    const v = this.eval(n, frame);
    return v.me && !v.from.size && PRESENT.test(name) || n.type === 'Identifier' && v.not.size > 0;
  }

  // when: what the test gives where nothing needs to hold the row.
  aside(node, v, frame, when) {
    let n = bare(node);
    while (n.type === 'UnaryExpression' && n.operator === '!') { n = bare(n.argument); when = !when; }
    if (n.type === 'BinaryExpression' && n.operator[0] === '!') when = !when;
    if (n.type === 'LogicalExpression') { const [a, b] = [n.left, n.right].map((x) => this.aside(x, this.eval(x, frame), frame, when)); return a && b && (a === 'open' || b === 'open' ? 'open' : true); }
    const text = frame.f.text.slice(n.start, n.end);
    if (this.there(n, frame)) return !when;
    if (n.type === 'BinaryExpression' && v.me && !v.from.size && /^[!=]==?$/.test(n.operator) && [n.left, n.right].some((x) => /^(?:NullLiteral)$/.test(bare(x).type) || bare(x).name === 'undefined') && [n.left, n.right].some((x) => this.there(bare(x), frame))) return when;
    const row = n.type === 'BinaryExpression' ? both(this.eval(n.left, frame), this.eval(n.right, frame)) : this.eval(n, frame);
    if (!when) return false;
    if (isOpen(text) && row.acc.size) return 'open';
    return ADMIN.test(text) && !this.ofOneTeam(text) && !row.maybe && !row.ext && !ordinary(text) && !row.from.size && !this.ofTeam(row);
  }

  unless(n, a, b, side, frame) {
    const [x, y] = [a[side], b[side]];
    if (x.size && y.size) return { keys: inEach([x, y]) };
    const keys = x.size ? x : y;
    if (!keys.size) return { keys };
    if (keys.has(ANY)) return { keys: NO_PLACE };
    const [node, v] = x.size ? [n.right, b] : [n.left, a];
    const aside = this.aside(node, v, frame, side === 'own');
    if (aside) return { keys: aside === 'open' ? readOnly(keys) : keys };
    // if (lock && lock.userId !== me): without a lock nothing is asked.
    if (v.from.size && (!this.eval(node, frame).acc.size && !v.acc.size || bare(node).type === 'Identifier')) return { keys: NO_PLACE };
    return { keys: NO_PLACE, maybe: { keys: new Set(keys.keys()), why: `it is compared with the caller, and something else is enough as well (${frame.f.file}:${n.loc.start.line})` } };
  }

  frameOf(b, f, frame) {
    let fn = b.fn ?? null;
    if (!fn) for (let at = b.id ?? b.decl ?? b.init; at; at = f.parent.get(at)) if (isFn(at) && at !== b.init) { fn = at; break; }
    for (let fr = frame; fr; fr = fr.up) if (fr.fns.has(fn)) return fr;
    return null;
  }

  name(n, frame) {
    const { f } = frame;
    const b = this.flow.lookup(this.flow.scopeOf(f, n), n.name);
    if (!b) return NONE;
    if (b.kind === 'param') {
      for (let fr = frame; fr; fr = fr.up) if (fr.params.has(b.id)) return fr.params.get(b.id);
      return NONE;
    }
    if (b.kind !== 'var') return NONE;
    const home = this.frameOf(b, f, frame);
    if (!home) return NONE;
    const at = (x) => { let v = x ? this.eval(x, home) : label({ truth: false }); for (const p of b.path) v = p === '*' || p === '...' ? v : /^\d+$/.test(p) ? this.nth(v, p) : this.field(v, p); return v; };
    let v = b.init || b.writes.length ? at(b.init) : NONE;
    if (b.writes.length) v = oneOf([{ v, keys: NO_PLACE }, ...b.writes.map((w) => this.site(w, home, this.eval(w, home)))]);
    if (b.init && bare(b.init).type === 'ArrayExpression') for (const p of b.puts) v = both(v, this.flat(this.eval(p.node, home)));
    return v;
  }

  field(v, key) {
    if (v === NONE || !key) return v === NONE ? NONE : this.flat(v);
    // What a user writes about themselves.
    if (v.me && /^(?:raw_?)?(?:user|unsafe)_?meta_?data$/i.test(key)) return label({ ext: true });
    if (v.req) {
      if (/^(?:params|query|body)$/.test(key)) return sent(key);
      if (/^(?:url|originalUrl|nextUrl)$/.test(key)) return label({ url: true });
      if (key === 'headers' || key === 'cookies') return label({ head: true });
      if (this.put.has(key)) return this.put.get(key);
      return CALLERISH.test(key) && !REQUEST_OWN.test(key) ? label({ me: true, part: SIGNED_IN.test(key) ? null : 'maybe' }) : NONE;
    }
    if (v.ctx) return key === 'params' ? sent('params') : key === 'searchParams' ? sent('query') : CALLERISH.test(key) ? label({ me: true }) : key === 'ctx' || key === 'context' ? v : NONE;
    if (v.url) return key === 'searchParams' ? sent('query') : /^(?:pathname|href|path)$/.test(key) ? sent('path') : NONE;
    if (v.head) return NAMES_GROUP.test(key) ? sent(`headers.${key}`) : label({ ext: /user|account|member|customer|email|(?:^|[_-])u?id$|Id$/i.test(key) && !/token|session|auth/i.test(key) ? 'id' : true });
    if (v.action && /^(?:ctx|context|user|session|auth|userId)$/.test(key)) return key === 'ctx' || key === 'context' ? label({ ctx: true }) : label({ me: true });
    if (v.alts?.length > 1 || v.alts?.[0]?.v.props) return oneOf(v.alts.map((x) => ({ ...x, v: x.v === NONE ? NONE : x.v.truth === false ? label({ truth: false }) : this.field(x.v, key) })));
    if (v.props) return v.props.get(key) ?? (v.more ? this.flat({ ...v, own: NO_PLACE }) : label({ truth: false }));
    if (v.whole !== null) return /^(?:length|size)$/.test(key) ? this.flat(v) : /^(?:data|success|error)$/.test(key) ? v : sent(`${v.whole}.${key}`);
    const kept = this.flat(v);
    if (v.me && !v.from.size) kept.part = v.part === 'known' || IN_COMMON.test(key) ? 'known' : NAMES_CALLER.test(key) ? (v.part === 'maybe' && !v.odd ? 'maybe' : null) : LEADS_ON.test(key) || CALLERISH.test(key) || GROUP.test(key) || COUNTS.test(key) ? v.part : 'maybe';
    if (kept.part === 'maybe' && v.part !== 'maybe') kept.odd = true;
    if (v.me && GROUP.test(key)) kept.team = key;
    return /^(?:rows|data|docs)$/.test(key) ? label({ ...kept, not: v.not, some: v.some }) : COUNTS.test(key) ? label({ ...kept, not: v.not, some: v.some, list: false }) : label({ ...kept, list: false, ...(v.list ? { own: NO_PLACE } : {}) });
  }

  // One of a list. Of a list of ids, one that is found says nothing of the others.
  nth(v, i = null) { if (v.whole !== null && i !== null) return sent(`${v.whole}.${i}`); if (v.whole !== null) return label({ ...this.flat(v), whole: v.whole, list: false }); if (v.pair && i !== null) return label({ ...this.flat(v), not: v.not, list: true }); return v.row ? (i === null ? this.flat({ ...v, list: false }) : v.row[i] ?? NONE) : label({ ...this.flat(v), not: v.not, list: false }); }

  member(n, frame) {
    const o = this.eval(n.object, frame);
    if (n.computed && n.property.type !== 'StringLiteral') return this.nth(o, bare(n.property).type === 'NumericLiteral' ? bare(n.property).value : null);
    const key = n.property.name ?? n.property.value ?? n.property.id?.name;
    const got = this.field(o, key);
    const runs = o.me && !o.from.size && !o.ext && !o.of && !o.maybe && !o.req && IS_ADMIN.test(key ?? '') && !this.ofOneTeam(key);
    return runs ? label({ ...got, own: new Map([[ANY, lineOf(frame.f, n)]]) }) : got;
  }

  // The functions handed to a call run in it: users.filter((u) => ...).
  inline(fn, frame, args) {
    frame.fns.add(fn);
    fn.params.forEach((p, i) => this.bind(p, args[i] ?? NONE, frame.f, frame));
    if (fn.body.type !== 'BlockStatement') { this.walk(fn.body, frame); const got = this.eval(fn.body, frame); this.ends.set(fn, [this.site(fn.body, frame, got)]); return got; }
    const { handler, rets } = frame;
    Object.assign(frame, { handler: false, rets: [] });
    this.walk(fn.body, frame);
    const got = oneOf(frame.rets);
    this.ends.set(fn, this.endsOf(fn, frame));
    Object.assign(frame, { handler, rets });
    return got;
  }

  waits(n, f) {
    let at = f.parent.get(n);
    while (at && /^(?:TS|Parenthesized|Conditional|Logical)/.test(at.type)) at = f.parent.get(at);
    return /^(?:AwaitExpression|ReturnStatement|ArrowFunctionExpression|ArrayExpression|YieldExpression)$/.test(at?.type) || isMember(at) && /^(?:then|catch|finally)$/.test(at.property.name) || isCall(at) && at.callee !== n;
  }

  // isAdmin(user), requireAdmin(): whoever gets on runs the place.
  runsIt(n, name, v, frame, fn = null, f = null) {
    const keys = new Map([[ANY, lineOf(frame.f, n)]]);
    const refuses = fn ? /\bthrow\b|\b(?:redirect|notFound|forbidden|unauthorized)\s*\(|\b(?:require|assert|ensure)\w*\s*\(/.test(f.text.slice(fn.body.start, fn.body.end)) : /require|assert|ensure|must|only/i.test(name);
    const body = fn ? f.text.slice(fn.body.start, fn.body.end) : name;
    // A role that users write themselves, or that they have in one team.
    if (v.ext || v.of || v.maybe || /(?:user|unsafe)_?metadata/i.test(body) || this.ofOneTeam(body)) {
      const maybe = v.maybe ?? { keys: new Set([ANY]), why: `${name} may let by more than whoever runs the place (${frame.f.file}:${n.loc.start.line})` };
      if (refuses) this.doubts.push({ frame, block: this.blockOf(n, frame.f), keys: new Map([[ANY, null]]), why: maybe.why, time: ++this.time });
      return label({ ...v, me: true, truth: null, maybe });
    }
    if (refuses) this.shows(frame, this.blockOf(n, frame.f), keys);
    else if (!fn && /check|verify|validate|authori[sz]e/i.test(name)) this.doubts.push({ frame, block: this.blockOf(n, frame.f), keys: new Map([[ANY, null]]), why: `${name} may turn away whoever is no administrator, and its code was not found (${frame.f.file}:${n.loc.start.line})`, time: ++this.time });
    return label({ ...v, me: true, own: plus(v.own, keys), truth: null });
  }

  // Whether the code of a method asks the database itself.
  reaches(n, code, frame) {
    if (this.stack.length > DEEP || this.stack.some((x) => x.fn === bare(code.node))) return false;
    const [accesses, ties, doubts, steps] = [this.accesses.length, this.ties.length, this.doubts.length, this.steps];
    this.enter(bare(code.node), code.f, n.arguments.map((a) => this.eval(a, frame)), { up: this.top, call: n, from: frame });
    const did = this.accesses.length > accesses;
    this.accesses.length = accesses; this.ties.length = ties; this.doubts.length = doubts; this.steps = steps;
    return did;
  }

  call(n, frame) {
    const { f } = frame;
    const { root, links } = linksOf(n);
    const last = links.at(-1);
    const name = last.name ?? '';
    const after = !last.first && /^(?:then|catch|finally)$/.test(name);
    const op = after ? null : this.accessOf(n, frame);
    // A model of the project's own is read before it is taken for a library's.
    const code = op && !op.table && !last.first ? this.flow.def(n.callee, f) : null;
    if (op && !(code?.node && isFn(bare(code.node)) && this.reaches(n, code, frame))) {
      for (const l of links) for (const a of l.args ?? []) this.walk(a, frame);
      const got = this.record(op, n, frame);
      const back = bare(op.node?.arguments.at(-1));
      if (isFn(back)) this.inline(back, frame, [NONE, got]);
      return got;
    }
    const known = this.ties.length;
    const on = !last.first ? this.eval(bare(n.callee).object, frame) : NONE;
    // .catch(() => null): the refusal goes nowhere.
    if (name === 'catch' && after) { this.ties.length = known; const fn = bare(n.arguments[0]); return isFn(fn) ? oneOf([{ v: on, keys: NO_PLACE }, { v: this.inline(fn, frame, []), keys: NO_PLACE }]) : on; }
    const plain = n.arguments.filter((a) => !isFn(bare(a)));
    for (const a of plain) this.walk(a.type === 'SpreadElement' ? a.argument : a, frame);
    const given = n.arguments.map((a) => (isFn(bare(a)) ? NONE : this.eval(a.type === 'SpreadElement' ? a.argument : a, frame)));
    const sum = mixed(given);

    if (name === 'Promise' && n.type === 'NewExpression') for (const a of n.arguments) if (isFn(bare(a))) this.inline(bare(a), frame, []);
    if (n.type === 'NewExpression') return name === 'URL' && given[0]?.url ? label({ url: true }) : label({ ...this.flat(sum), truth: true });
    if (/^(?:Next)?Response$/.test(root?.name ?? '')) return label({ ...this.flat(sum), truth: true });
    if (last.first && /^(?:cookies|headers)$/.test(name) && !given.length) return label({ head: true });
    if (on.req) {
      if (/^(?:get|header)$/.test(name) && isText(bare(n.arguments[0]))) return this.field(label({ head: true }), bare(n.arguments[0]).value ?? '');
      if (/^(?:json|formData|text)$/.test(name)) return sent('body');
      if (/^(?:param|query)$/.test(name) && isText(bare(n.arguments[0]))) return sent(`${name === 'param' ? 'params' : 'query'}.${bare(n.arguments[0]).value}`);
      return this.put.get(name) ?? (ASKS.test(name) ? label({ me: true }) : NONE);
    }
    if (on.head) return name === 'get' && isText(bare(n.arguments[0])) ? this.field(on, bare(n.arguments[0]).value ?? '') : NONE;
    if (on.url) return sent('path');
    if (on.whole !== null && /^(?:pop|shift|at)$/.test(name)) return sent(`${on.whole}.${name}${n.start}`);
    if (on.whole !== null && /^(?:get|getAll)$/.test(name) && isText(bare(n.arguments[0]))) return sent(`${on.whole}.${bare(n.arguments[0]).value}`);
    if (ANSWERS.test(name) && !last.first && /^(?:res|response|reply)$/i.test(root?.name ?? '')) this.answers.push({ acc: sum.acc, own: sum.own, time: ++this.time, sites: this.sites(n, f) });
    if (frame.then && last.first && name === frame.then && !given.length) frame.next.push(this.site(n, frame, NONE));

    const fns = n.arguments.map(bare).filter(isFn);
    const seen = fns.length ? all(fns.map((fn) => this.inline(fn, frame, [after ? on : this.nth(on), NONE]))) : NONE;
    if (after) return seen;
    const together = name === 'map' && fns.length === 1 ? f.parent.get(n) : null;
    if (isCall(together) && linksOf(together).links.at(-1).name === 'all' && this.waits(together, f)) {
      const held = this.ofRows(on, inEach((this.ends.get(fns[0]) ?? []).map((x) => x.keys)));
      if (held.size) this.shows(frame, this.blockOf(n, f), held);
    }
    if (SAVES.test(name) && on.acc.size === 1) {
      const [a] = on.acc;
      this.accesses.push({ ...a, write: true, client: null, me: on.mine, at: lineOf(f, n), time: ++this.time, sites: this.sites(n, f) });
      return NONE;
    }
    if (SAME.test(name)) {
      const list = last.first ? '' : this.said(bare(n.callee).object, frame);
      const role = n.arguments[0] ? this.said(n.arguments[0], frame) : '';
      if (!on.of && !sum.of && (on.me && sum.truth && ADMIN.test(role) || sum.me && !sum.from.size && ADMIN.test(list) && !ordinary(list))) return label({ own: new Map([[ANY, lineOf(f, n)]]) });
      if (name === 'every') return label({ own: this.ofRows(on, seen.own), maybe: seen.maybe });
      const one = new Map([...seen.own].filter(([k]) => !on.many.has(k) && !(/^(?:some|find\w*)$/.test(name) && !on.acc.size && on.from.has(k))));
      const held = { own: plus(one, this.same(on, sum, n, f)), not: this.ofRows(on, seen.not), maybe: seen.maybe };
      if (ROWS_LEFT.test(name)) return label({ ...this.flat(on), own: plus(on.own, held.own), mine: on.mine || [...held.own.values()].some((x) => x && !x.read), list: name === 'filter' });
      return label({ own: plus(held.own, sum.own), not: held.not, maybe: held.maybe ?? sum.maybe });
    }

    const d = this.flow.def(n.callee, f);
    const fn = d?.node && bare(d.node);
    const byId = sum.from.size && (BY_ID.test(name) || /^(?:get|fetch|load|read)/i.test(name) && !/token|jwt|session|claims/i.test(name) && ![...sum.from].every((k) => /token|jwt|session|code|authorization|cookie/i.test(k)));
    const several = /(?:users|sessions|viewers|accounts|identities)$|^\w+?authors?(?:$|[A-Z])/i.test(name);
    const asks = ASKS.test(name) && !byId && !several || OF_TOKEN.test(name) && /jwt|jose|token/i.test(root?.name ?? '');
    if (isFn(fn)) {
      if (this.stack.length > DEEP || this.stack.some((x) => x.fn === fn)) { if (sum.from.size) this.cut = true; return asks ? label({ me: true }) : NONE; }
      const args = asks && !sum.from.size ? given.map((g) => (g.req ? g : NONE)) : given;
      const up = d.f === f ? frame : this.top;
      const waited = !fn.async || this.waits(n, f);
      const got = this.enter(fn, d.f, args, { up, call: n, from: frame, waited });
      this.went.set(n, { from: frame, frame: got });
      if (!waited) return asks ? label({ me: true, truth: true }) : label({ from: got.ret.from, acc: got.ret.acc, truth: true });
      if (ASKS_ADMIN.test(name) && !sum.from.size) return this.runsIt(n, name, got.ret, frame, fn, d.f);
      // A cookie or a token proves nothing until something verifies it.
      const checked = /createHmac|timingSafe|verif|unseal|decrypt|unsign|validat/i.test(d.f.text.slice(fn.start, fn.end));
      const known = (v) => ({ ...v, me: true, ext: false, ...(v.ext === 'id' || v.ext && !checked ? { part: 'maybe' } : {}) });
      return asks && !sum.from.size ? { ...known(got.ret), alts: got.ret.alts?.map((x) => ({ ...x, v: known(x.v) })) ?? null } : got.ret;
    }
    if (ASKS_ADMIN.test(name) && !sum.from.size) return this.runsIt(n, name, label({ me: asks }), frame);
    if (asks) return label({ me: true, part: name === 'decode' ? 'maybe' : null });
    if (sum.from.size && MAY_GUARD.test(name) && (sum.me || !d?.ext)) {
      const maybe = { keys: sum.from, why: `${links.map((l) => l.name).filter(Boolean).join('.')} is handed the id, and its code was not found (${f.file}:${n.loc.start.line})` };
      this.doubts.push({ frame, block: this.blockOf(n, f), keys: new Map([...sum.from].map((k) => [k, null])), why: maybe.why, time: ++this.time });
      return label({ maybe, from: sum.from });
    }
    const ids = new Set([...sum.from].filter((k) => IDISH.test(k)));
    const asksDb = !last.first && (name === 'rpc' || /^(?:get|hget|hgetall|getItem)$/i.test(name) && /redis|cache|kv\b|store/i.test(root?.name ?? ''));
    if (ids.size && (!d && last.first && root?.type === 'Identifier' && !BUILT_IN.test(name) || asksDb)) {
      this.lost ??= name;
      if (asksDb || DOES.test(name)) this.unread.push({ to: name, ids, at: lineOf(f, n), time: ++this.time, sites: this.sites(n, f) });
    }
    // What a package makes of a value is still that value: z.parse(body).
    const kept = both(on.props && !given.length ? on : { ...mixed([on, sum]) }, this.flat(seen));
    return kept === NONE ? NONE : label({ ...kept, req: undefined });
  }

  // ---- Queries ----

  record(op, n, frame) {
    const { f } = frame;
    let c = join(op.conds);
    // An undefined filter is dropped, and null finds the rows that have none.
    if (c.me && c.team && op.lib === 'prisma' && !c.team.given && (/^org_?id$/i.test(c.team.name) || c.team.loose || this.mayBeEmpty(op.table, c.team.column))) c = { ...c, me: false, via: false, why: `it is held by the caller's ${c.team.name}, which they may not have` };
    const at = { ...lineOf(f, op.node ?? n), ...(c.via ? { read: true } : {}) };
    const a = { ...op, me: c.me && !(c.via && op.write), ids: c.ids, self: c.self, each: c.each, why: c.me ? null : c.why ?? null, at: lineOf(f, op.node ?? n), time: ++this.time, sites: this.sites(n, f) };
    for (const u of op.takes ?? []) if (u.v.from.size) this.accesses.push({ ...a, me: u.v.mine, ids: u.v.from, self: EMPTY, each: null, why: null, brings: null, table: u.table, name: u.name, write: true });
    const parents = (op.under ?? []).filter((u) => u.v.from.size);
    if (parents.length) for (const u of parents) this.accesses.push({ ...a, me: u.v.mine, ids: u.v.from, each: null, table: u.table, name: u.name, write: true, client: a.client && { ...a.client }, via: { name: op.name, column: u.column }, why: null, self: EMPTY, brings: null });
    if (!op.adds) this.accesses.push(a);
    if (c.me && !c.any.size) return label({ me: true, of: this.team(op), part: c.via ? 'maybe' : null, looked: true });
    const under = !c.me && !c.each && !op.write && !op.adds && LISTED.test(op.verb) && c.ids.size && [...c.ids].every((k) => !c.self.has(k)) && [...c.ids].some((k) => this.shownBefore(k, a));
    if (under) return label({ me: true, of: 'parent', mine: true, list: true, looked: true });
    const keys = (many) => new Map([...c.any].filter((k) => c.many.has(k) === many).map((k) => [k, at]));
    const own = c.me ? keys(false) : NO_PLACE;
    const maybe = !c.me && c.why && c.any.size ? { keys: c.any, why: `${c.why} (${at.file}:${at.line})` } : null;
    const verbs = linksOf(n.type === 'TaggedTemplateExpression' ? n.tag : n).links.map((l) => l.name ?? '');
    if (own.size && (verbs.some((v) => /OrThrow$|^orFail$/.test(v)) || op.lib === 'prisma' && /^(?:update|delete)$/.test(op.verb))) this.shows(frame, this.blockOf(n, f), own);
    const list = !verbs.some((v) => ONE_ROW.test(v)) && (!!op.said || !!op.returns || LISTED.test(op.verb)) || !!op.lib && !this.waited(n, f);
    return label({ ext: c.out && person(op.name) ? 'id' : false, from: c.any, own, some: c.me ? keys(true) : NO_PLACE, pair: !!op.said && this.mysql() && /^(?:query|execute)$/.test(verbs.at(-1) ?? ''), many: c.many, mine: c.me && !c.via, list, not: c.me ? NO_PLACE : new Map([...c.self].map((k) => [k, null])), acc: new Set([a]), maybe });
  }

  // Whether an id was shown to be the caller's on the way to a query.
  shownBefore(k, a) {
    return this.ties.some((t) => { const at = t.keys.get(k); const site = a.sites.get(t.frame); return at && !at.read && (!t.block || !!site && this.inside(site.node, t.block, site.f)); });
  }

  // mysql2 answers [rows, fields], and rows is there without a row.
  mysql() { return this.isMysql ??= /"(?:mysql2?|mariadb)"/.test(this.flow.text('package.json') ?? '') || this.rows.files.some((x) => /(?:from|require\()\s*['"](?:mysql2?|mariadb)\b/.test(this.flow.text(x) ?? '')); }

  // A row of members, which says of the caller what they are in one team.
  team(op) { const t = op.table; if (/^(?:user|account|profile|customer)$/.test(tableName(op.name ?? ''))) return null; return !!t && [...t.cols.keys(), ...t.rels.keys()].some((c) => GROUP.test(c)) || MEMBERS.test(op.name ?? '') || null; }

  // const note = db.note.findFirst(...): a promise, unless it is waited for later.
  waited(n, f) {
    const up = f.parent.get(n);
    if (up?.type !== 'VariableDeclarator' || up.id.type !== 'Identifier') return true;
    return new RegExp(`(?:await|yield|return)\\s+${up.id.name}\\b|\\[[^\\]]*\\b${up.id.name}\\b|\\b${up.id.name}\\.(?:then|exec|lean|sort)\\b`).test(f.text);
  }

  // What a condition asks: { me, ids, any }. ids are what of the request a
  // column that holds an id is held to.
  cond(node, frame, column = null) {
    const n = bare(node);
    const none = ASKED;
    if (!n) return none;
    const f = frame.f;
    if (n.type === 'ObjectExpression') return join(n.properties.map((p, i) => {
      if (p.type === 'SpreadElement') return this.cond(p.argument, frame);
      // What is spread in after it and was sent may say another.
      const over = n.properties.slice(i + 1).some((q) => q.type === 'SpreadElement' && mayCarry(this.eval(q.argument, frame), keyOf(p)));
      if (over) { const got = this.cond({ ...n, properties: [p] }, frame); return { ...got, me: false, via: false }; }
      const key = keyOf(p) ?? '';
      const v = bare(p.value);
      if (/^\$?or$/i.test(key)) return either((v?.type === 'ArrayExpression' ? v.elements : [v]).map((e) => this.cond(e, frame)));
      if (NOT.test(key)) return { ...ASKED, any: this.eval(v, frame).from };
      const got = this.cond(v, frame, /^(?:\$?and|\$?in|\$?eq|equals|some|is|every|\$elemMatch|has|where|[a-z]+_[a-z]+_[a-z]+)$/i.test(key) && !IDISH.test(key) ? column : key);
      return { ...got, open: isOpen(f.text.slice(p.start, p.end)) && (/^(?:String|Boolean)Literal$/.test(v?.type) || /^(?:is|has)?_?publi/i.test(key) && !v?.name), ...(/^\$?in$/i.test(key) ? { many: got.any } : {}) };
    }));
    if (n.type === 'ArrayExpression') return (column ? either : join)(n.elements.map((e) => this.cond(e, frame, column)));
    if (isFn(n)) { frame.fns.add(n); return join(returnsOf(n).map((r) => this.cond(r, frame, column))); }
    if (n.type === 'ConditionalExpression') { const [a, b] = [this.cond(n.consequent, frame, column), this.cond(n.alternate, frame, column)]; return (a.me !== b.me && this.aside(n.test, this.eval(n.test, frame), frame, b.me) ? join : either)([a, b]); }
    if (n.type === 'LogicalExpression' && n.operator === '&&') { const v = this.cond(n.right, frame, column); return this.aside(n.left, this.eval(n.left, frame), frame, false) ? v : { ...v, me: false }; }
    if (isCall(n)) {
      const name = linksOf(n).links.at(-1).name ?? '';
      if (name === 'or') return either(n.arguments.map((a) => this.cond(a, frame)));
      if (name === 'and') return join(n.arguments.map((a) => this.cond(a, frame)));
      if (NOT.test(name)) return { ...none, any: all(n.arguments.map((a) => this.eval(a, frame))).from };
      if (/^(?:eq|inArray|is|arrayContains)$/.test(name) && n.arguments.length > 1) {
        const c = bare(n.arguments[0]);
        const col = c?.property?.name ?? c?.value ?? null;
        const got = join(n.arguments.map((a) => this.cond(a, frame, col)));
        return { ...got, open: isOpen(f.text.slice(n.start, n.end)), ...(name === 'inArray' ? { many: got.any } : {}) };
      }
    }
    if (n.type === 'TaggedTemplateExpression') {
      const text = n.quasi.quasis.map((q) => q.value.cooked ?? '').join(' $ ');
      const parts = n.quasi.expressions;
      const got = join(parts.map((e) => this.cond(e, frame, parts.map(bare).find((x) => isMember(x) && !this.eval(x, frame).me && !this.eval(x, frame).from.size)?.property?.name ?? text.match(/(\w+)["`]?\s*(?:=|\bin\b)/i)?.[1] ?? column)));
      return /=|\bin\b|\bany\b/i.test(text) && !UNLIKE.test(text) && !/[<>]|\bor\b/i.test(text) ? got : { ...ASKED, any: got.any, why: got.me ? 'what its SQL asks of the caller could not be read' : null };
    }
    if (n.type === 'Identifier') {
      const b = this.flow.lookup(this.flow.scopeOf(f, n), n.name);
      const init = b?.kind === 'var' && !b.path.length && !b.writes.length ? bare(b.init) : null;
      const home = init && this.frameOf(b, f, frame);
      if (home && (init.type === 'ObjectExpression' || init.type === 'ArrayExpression' || isCall(init) && /^(?:and|or|eq)$/.test(linksOf(init).links.at(-1).name ?? ''))) {
        const first = this.cond(init, home, column);
        const rest = b.puts.filter((p) => !this.within(p.node, home)).map((p) => this.cond(p.node, home, p.path.at(-1) === '*' ? column : p.path.at(-1)));
        const said = new Set((init.properties ?? []).map(keyOf));
        const over = b.puts.some((p) => (p.path.length ? said.has(p.path[0]) && !this.cond(p.node, home, p.path[0]).me : this.eval(p.node, home).from.size && !this.eval(p.node, home).props)) || new RegExp(`\\bdelete\\s+${n.name}\\s*[.[]`).test(f.text);
        return over && first.me ? { ...join([first, ...rest]), me: false, via: false, why: `${n.name} is changed before it is asked` } : join([first, ...rest]);
      }
    }
    const v = this.eval(n, frame);
    const half = v.me && this.halfMine(n, v, frame);
    const went = !half && isCall(n) ? this.went.get(n) : null;
    const back = went?.from === frame ? returnsOf(went.frame.fn).map(bare) : [];
    if (back.length === 1 && back[0]?.type === 'ObjectExpression' && !column) return this.cond(back[0], went.frame);
    const ids = new Set([...v.from].filter((k) => IDISH.test(column ?? '') || IDISH.test(k)));
    const open = !v.mine && v.from.size > 0 && [...v.from].every((k) => v.own.get(k)?.read);
    const mine = v.me && !v.from.size && !v.ext;
    const root = linksOf(n).root?.name;
    // user?.id, where the caller's own row may not be there.
    const gone = v.looked && n.type === 'OptionalMemberExpression' && root && !this.given(root, frame.fn ?? this.main.fn, f, true);
    const team = gone ? { name: root, column, loose: true } : v.team && { name: v.team, column, given: this.given(v.team, frame.fn ?? this.main.fn, f), loose: isMember(n) && n.type === 'OptionalMemberExpression' && !PRESENT.test(root ?? '') && !this.given(root, frame.fn ?? this.main.fn, f) };
    if (half) return { ...ASKED, ids, any: v.from, why: `${f.text.slice(n.start, n.end)} is the caller's on one way through the code, and not on another` };
    return { ...ASKED, team, out: !!v.ext && OWN_ID.test(column ?? ''), why: mine && v.part === 'maybe' ? "it is held to something of the caller's that may not be theirs alone" : null, me: mine && !v.part || v.mine || open, via: open, ids, self: OWN_ID.test(column ?? '') ? ids : EMPTY, any: v.from };
  }

  // A name that is the caller's by one way and nobody's by another, unless the
  // other is for whoever runs the place.
  halfMine(n, v, frame) {
    if (isCall(n)) return v.alts?.length > 1 && v.alts.every((x) => x.v.props) && v.alts.some((x) => !x.v.me);
    const b = n.type === 'Identifier' ? this.flow.lookup(this.flow.scopeOf(frame.f, n), n.name) : null;
    const home = b?.kind === 'var' && !b.path.length ? this.frameOf(b, frame.f, frame) : null;
    if (!home) return false;
    const empty = (x) => !x || x.type === 'NullLiteral' || x.type === 'Identifier' && x.name === 'undefined';
    const ways = (x) => {
      const e = bare(x);
      if (e?.type !== 'ConditionalExpression') return [e];
      const [yes, no] = [ways(e.consequent), ways(e.alternate)];
      const mine = (l) => l.every((y) => this.eval(y, home).me);
      return mine(yes) !== mine(no) && this.aside(e.test, this.eval(e.test, home), home, mine(no)) ? (mine(yes) ? yes : no) : [...yes, ...no];
    };
    const all_ = [...(empty(bare(b.init)) ? [] : ways(b.init)), ...b.writes.flatMap(ways)];
    return all_.length > 1 && all_.some((x) => !this.eval(x, home).me);
  }

  // Whether a condition is added only sometimes, and not for who the caller is.
  within(node, frame) {
    const { f } = frame;
    for (let at = f.parent.get(node); at && !isFn(at); at = f.parent.get(at)) if (/^(?:If|Switch|Conditional)/.test(at.type) && !(at.test && this.aside(at.test, this.eval(at.test, frame), frame, !this.inside(node, at.consequent, f)))) return true;
    return false;
  }

  accessOf(n, frame) {
    const { f } = frame;
    const { root, links } = n.type === 'TaggedTemplateExpression' ? linksOf(n.tag) : linksOf(n);
    if (n.type === 'TaggedTemplateExpression') return /^(?:sql|\$queryRaw|\$executeRaw|query|db|client|pool|raw)$/.test(links.at(-1)?.name ?? root?.name ?? '') ? this.ofSql(n.quasi, [], frame, n) : null;
    if (n.type === 'NewExpression') return null;
    const at = (names) => links.findIndex((l) => l.args && names.test(l.name ?? ''));
    const kinds = (verb) => ({ write: CHANGES.test(verb), adds: ADDS.test(verb), verb });
    const arg = (l, i = 0) => l?.args?.[i];
    const under = (t, values) => {
      const out = [];
      const o = (v) => { const x = this.rows.object(v, f); if (x) return [x]; const y = bare(v); return y?.type === 'ArrayExpression' ? y.elements.flatMap((e) => (bare(e)?.type === 'ObjectExpression' ? [bare(e)] : [])) : []; };
      for (const x of o(values)) for (const p of x.properties) {
        const key = keyOf(p);
        if (!key || !p.value || !IDISH.test(key)) continue;
        const table = this.parentBy(t, key);
        const v = this.eval(p.value, frame);
        if (t && v.from.size && (table || OWNER.test(key))) out.push({ v, column: key, table, name: table?.name ?? (OWNER.test(key) ? 'users' : key) });
      }
      return out;
    };

    // A change puts a row of one's own under a parent, as adding one does.
    const moved = (t, values) => under(t, values).filter((u) => u.table && !person(u.table.name));

    // Prisma, and Drizzle's db.query.notes.findFirst({ where }).
    let i = at(/^(?:find(?:Many|First|Unique|FirstOrThrow|UniqueOrThrow)|count|aggregate|groupBy|create(?:Many|ManyAndReturn)?|update(?:Many|ManyAndReturn)?|upsert|delete(?:Many)?)$/);
    if (i > 0 && !links[i - 1].args && links[i - 1].name) {
      const model = links[i - 1].name;
      const asked = links[i - 2]?.name === 'query' || root?.name === 'query';
      const t = asked ? this.rows.drizzle.get(model) : this.rows.prisma.get(model.toLowerCase());
      if (t || asked || /^(?:db|prisma\w*|tx|trx|client|database|orm)$/i.test(links[i - 2]?.name ?? root?.name ?? '')) {
        const o = this.rows.object(arg(links[i]), f);
        const verb = kinds(links[i].name);
        const where = this.rows.prop(o, 'where');
        const conds = where ? [this.cond(where, frame)] : arg(links[i]) && !o ? [this.cond(arg(links[i]), frame)] : [];
        return { ...verb, lib: asked ? 'drizzle' : 'prisma', table: t ?? null, name: t?.name ?? model, conds, under: verb.adds ? under(t, this.rows.prop(o, 'data')) : links[i].name === 'upsert' ? under(t, this.rows.prop(o, 'create')) : moved(t, this.rows.prop(o, 'data')), takes: this.taken(t, this.rows.object(this.rows.prop(o, 'data'), f), verb.adds, frame), brings: this.brought(t, o, f), node: links[i].node };
      }
    }
    // Drizzle's builder.
    const w = links.filter((l) => l.args && /^(?:where|andWhere)$/.test(l.name ?? ''));
    i = at(/^(?:update|delete|insert)$/);
    if (i >= 0 && bare(arg(links[i]))?.type === 'Identifier' && (w.length || at(/^values$/) > i || i === links.length - 1 && this.rows.tableAt(arg(links[i]), f))) {
      const t = this.rows.tableAt(arg(links[i]), f);
      const over = at(/^(?:onConflictDoUpdate|onDuplicateKeyUpdate)$/) > i;
      const verb = over ? { write: true, adds: false, verb: 'upsert' } : kinds(links[i].name);
      if (t || at(/^(?:set|values)$/) > i || root?.name === 'db') return { ...verb, returns: true, table: t, name: t?.name ?? bare(arg(links[i])).name, conds: over ? [this.written(arg(links[at(/^values$/)]), frame)] : w.map((l) => this.cond(arg(l), frame)), under: verb.adds || over ? under(t, arg(links[at(/^values$/)])) : moved(t, arg(links[at(/^set$/)])), node: links[i].node };
    }
    i = at(/^from$/);
    const s = at(/^(?:select|selectDistinct|selectDistinctOn)$/);
    if (i >= 0 && s >= 0 && s < i) {
      const t = this.rows.tableAt(arg(links[i]), f);
      if (t || bare(arg(links[i]))?.type === 'Identifier') return { ...kinds('select'), table: t, name: t?.name ?? bare(arg(links[i])).name, conds: [...w, ...links.filter((l) => l.args && /^(?:inner)?Join$/i.test(l.name ?? '')).map((l) => ({ args: [l.args[1]] }))].map((l) => this.cond(arg(l), frame)), node: links[i].node };
    }
    // Supabase's client: .from('notes').delete().eq('id', id).
    if (i >= 0 && bare(arg(links[i]))?.type === 'StringLiteral' && links.length > i + 1 && links[i - 1]?.name !== 'storage') {
      const name = bare(arg(links[i])).value;
      const verb = links.slice(i + 1).find((l) => /^(?:select|insert|update|upsert|delete)$/.test(l.name ?? ''))?.name;
      if (verb) {
        const t = this.rows.sql.get(tableName(name)) ?? null;
        const selected = links.slice(i + 1).filter((l) => l.name === 'select' && l.args?.[0]).map((l) => f.text.slice(l.args[0].start, l.args[0].end)).join(' ');
        const conds = links.slice(i + 1).filter((l) => l.args && /^(?:eq|in|match|filter|contains|or)$/.test(l.name ?? '')).map((l) => {
          // Without !inner a filter on what is embedded leaves the row itself.
          const on = bare(arg(l))?.value ?? '';
          const inside = typeof on === 'string' && l.name !== 'or' && on.includes('.') && !new RegExp(`\\b${on.split('.')[0]}\\s*!\\s*inner`).test(selected);
          if (inside || l.name === 'filter' && !/^(?:eq|in|is|cs)$/.test(bare(l.args[1])?.value ?? '')) return { ...ASKED, any: this.eval(l.args.at(-1), frame).from };
          if (l.name === 'match') return this.cond(arg(l), frame);
          const v = this.cond(l.args.at(-1), frame, bare(arg(l))?.value ?? null);
          return l.name === 'or' ? { ...v, me: false } : l.name === 'in' ? { ...v, many: v.any } : v;
        });
        if (verb === 'upsert') conds.push(this.written(arg(links.find((l) => l.name === 'upsert')), frame));
        const node = links[i].node;
        const callee = bare(node.callee);
        return { ...kinds(verb), returns: true, table: t, name, conds, under: /^(?:insert|upsert)$/.test(verb) ? under(t, arg(links.find((l) => l.name === verb))) : verb === 'update' ? moved(t, arg(links.find((l) => l.name === 'update'))) : [], node, cmd: verb === 'upsert' ? 'update' : verb, brings: [...selected.matchAll(/(\w+)\s*(?:!\w+\s*)?\(/g)].map((m) => ({ name: m[1], table: this.tableNamed(m[1]) })), client: { kind: this.clientKind(isMember(callee) ? callee.object : callee, f) } };
      }
    }
    // MongoDB's driver: db.collection('notes').findOne({ ... }), and Knex's db('notes').where({ ... }).
    i = at(/^collection$/);
    if (i >= 0 && isText(bare(arg(links[i]))) && links[i + 1]?.args && (PICKS.test(links[i + 1].name ?? '') || CHANGES.test(links[i + 1].name ?? '') || ADDS.test(links[i + 1].name ?? ''))) {
      const name = bare(arg(links[i])).value ?? '';
      const verb = kinds(links[i + 1].name);
      return { ...verb, table: this.tableNamed(name || '?'), name, conds: verb.adds ? [] : [this.cond(arg(links[i + 1]), frame)], node: links[i + 1].node };
    }
    const k = links.filter((l) => l.args && /^(?:or|and)?_?where(?:In|Not|NotIn|Raw|Null|NotNull|Between|Exists)?$/i.test(l.name ?? ''));
    if (links[0]?.first && isText(bare(arg(links[0]))) && k.length) {
      const name = bare(arg(links[0])).value ?? '';
      const verb = links.slice(1).find((l) => l.args && (CHANGES.test(l.name ?? '') || l.name === 'first' || l.name === 'select'))?.name ?? 'select';
      return { ...kinds(verb), table: this.tableNamed(name || '?'), name, conds: [either(k.reduce((sides, l) => {
        const col = bare(l.args[0])?.value?.split?.('.').at(-1) ?? null;
        const plain = /^(?:and|or)?_?where(?:In)?$/i.test(l.name) && (l.args.length < 3 || /^(?:=|in)$/i.test(bare(l.args[1])?.value ?? ''));
        const got = !plain ? { ...ASKED, any: all(l.args.map((a) => this.eval(a, frame))).from, why: 'part of what it asks could not be read' } : l.args.length > 1 ? this.cond(l.args.at(-1), frame, col) : this.cond(arg(l), frame);
        if (/^or/i.test(l.name) && sides.at(-1).length) sides.push([]);
        sides.at(-1).push(/In$/.test(l.name) ? { ...got, many: got.any } : got);
        return sides;
      }, [[]]).map(join))], node: links[0].node };
    }
    // Mongoose and Sequelize.
    i = at(/^(?:find|findOne|findById|findAll|findByPk|findAndCountAll|findOneAnd\w+|findByIdAnd\w+|updateOne|updateMany|update|deleteOne|deleteMany|destroy|countDocuments|exists|create|insertMany)$/);
    if (i >= 0 && root?.type === 'Identifier' && links.slice(0, i).every((l) => !l.args)) {
      const t = this.rows.modelAt(links.slice(0, i), root, f);
      const called = links[i - 1]?.name ?? root.name;
      if (t || /^[A-Z][a-zA-Z]+$/.test(called) && !/^(?:Object|Array|Promise|Math|JSON|Response|NextResponse|Date|Map|Set)$/.test(called)) {
        const verb = kinds(links[i].name);
        const byId = /ById|ByPk/.test(links[i].name);
        const options = this.rows.object(arg(links[i], links[i].name === 'update' ? 1 : 0), f);
        const own = t?.kind === 'sequelize' || !t && /^(?:findAll|update|destroy|findAndCountAll)$/.test(links[i].name) || !!options && options.properties.length > 0 && !!this.rows.prop(options, 'where');
        const first = bare(arg(links[i]));
        const byArg = !t && !!first && first.type !== 'ObjectExpression' && links[i].args.length > 1;
        const conds = verb.adds ? [] : byId || byArg ? [this.cond(byId && first?.type === 'ObjectExpression' ? this.rows.prop(first, '_id') ?? this.rows.prop(first, 'id') : arg(links[i]), frame, 'id')] : own ? [this.cond(this.rows.prop(options, 'where'), frame)] : [this.cond(arg(links[i]), frame)];
        return { ...verb, table: t ?? this.tableNamed(called), name: t?.name ?? called, conds, under: verb.adds ? under(t, arg(links[i])) : verb.write && links[i].args.length > 1 ? moved(t, own && t?.kind === 'sequelize' ? arg(links[i]) : this.rows.prop(this.rows.object(arg(links[i], 1), f), '$set') ?? arg(links[i], 1)) : [], returns: links[i].name === 'update', node: links[i].node };
      }
    }
    // SQL as text, with its values beside it or in the call that runs it.
    i = at(/^(?:query|execute|all|get|run|any|many|manyOrNone|one|oneOrNone|none|raw|unsafe|prepare|\$queryRawUnsafe|\$executeRawUnsafe|\$queryRaw|\$executeRaw)$/);
    if (i >= 0) {
      let text = bare(arg(links[i]));
      let from = f;
      const steps = text?.type === 'Identifier' && this.flow.lookup(this.flow.scopeOf(f, text), text.name)?.writes.length > 0;
      if (text?.type === 'Identifier') { const m = this.rows.madeAt(text, f); text = m?.node; from = m?.f ?? f; }
      let values = links[i].args.slice(1);
      if (text?.type === 'ObjectExpression') { values = [this.rows.prop(text, 'values')].filter(Boolean); text = bare(this.rows.prop(text, 'text') ?? this.rows.prop(text, 'sql')); }
      if (text?.type === 'TaggedTemplateExpression') text = text.quasi;
      if (!isText(text) || from !== f && text.type === 'TemplateLiteral' && text.expressions.length) return null;
      if (links[i].name === 'prepare') values = links.slice(i + 1).flatMap((l) => (l.args && /^(?:get|all|run|bind|first|values|iterate)$/.test(l.name ?? '') ? l.args : []));
      const got = this.ofSql(text, values.flatMap((v) => { const x = bare(v); const y = x?.type === 'ArrayExpression' ? x : bare(this.rows.madeAt(x, f)?.node); return y?.type === 'ArrayExpression' && y.elements.every((e) => e && f.parent.has(e)) ? y.elements : [v]; }), frame, links[i].node);
      return got && steps ? { ...got, conds: [{ ...join(got.conds), me: false, via: false, why: 'its SQL is written in steps' }] } : got;
    }
    return null;
  }

  // Rows of others that a change takes in: data: { lines: { connect: { id } } }.
  taken(t, data, adds, frame) {
    const out = [];
    for (const p of data?.properties ?? []) {
      const r = t?.rels.get(keyOf(p));
      const o = r && !r.ofId && (r.many || adds || !person(r.to?.name)) ? bare(p.value) : null;
      for (const q of o?.type === 'ObjectExpression' ? o.properties : []) if (/^(?:connect|set|connectOrCreate)$/.test(keyOf(q) ?? '')) out.push({ v: this.eval(q.value, frame), table: r.to, name: r.to?.name ?? keyOf(p) });
    }
    return out;
  }

  // The tables whose rows come back with it: include: { orders: true }.
  brought(t, o, f) {
    return ['include', 'select', 'with'].flatMap((k) => this.rows.object(this.rows.prop(o, k), f)?.properties ?? []).map((p) => t?.rels.get(keyOf(p))).filter((r) => r?.to).map((r) => ({ name: r.to.name, table: r.to }));
  }

  // The id that a row is written over by.
  written(values, frame) {
    const o = this.rows.object(values, frame.f) ?? bare(bare(values)?.elements?.[0]);
    const id = o?.type === 'ObjectExpression' ? this.rows.prop(o, 'id') ?? this.rows.prop(o, '_id') : null;
    return id ? this.cond(id, frame, 'id') : ASKED;
  }

  ofSql(text, values, frame, node) {
    const holes = [];
    const whole = text.type === 'StringLiteral' ? text.value : text.quasis.map((q, i) => (q.value.cooked ?? '') + (text.expressions[i] ? ` $hole${holes.push(text.expressions[i])} ` : '')).join('');
    // SELECT ... FOR UPDATE reads, and locks what it read.
    const said = whole.replace(/\bfor\s+(?:no\s+key\s+)?update\b/gi, (x) => ' '.repeat(x.length));
    const m = said.match(/\b(select|update|delete|insert)\b/i);
    if (!/^\s*(?:with|select|update|delete|insert)\b/i.test(said) || !m) return null;
    const verb = (said.match(/\b(update|delete\s+from|insert\s+into)\b/i)?.[1] ?? 'select').split(/\s/)[0].toLowerCase();
    // What stands in brackets is a question of its own.
    const flatText = blanked(said);
    const name0 = (from) => from.match(verb === 'update' ? /\bupdate\s+(?:only\s+)?["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)/i : verb === 'insert' ? /\binto\s+["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)/i : /\bfrom\s+["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)/i)?.[1];
    const main = name0(flatText) ? flatText : said;
    const name = name0(main);
    if (!name) return null;
    const t = this.rows.sql.get(tableName(name)) ?? this.tableNamed(name);
    let asked = 0;
    const params = [...said.matchAll(/\$hole(\d+)|\$(\d+)|\?|[:@](?!:)([a-z_]\w*)/gi)].filter((q) => !(q[3] && said[q.index - 1] === ':')).map((q) => {
      if (q[1]) return { q, node: holes[q[1] - 1] };
      if (q[2]) return { q, node: values[q[2] - 1] };
      if (q[3]) { const o = this.rows.object(values[0], frame.f); return { q, node: o && this.rows.prop(o, q[3]) }; }
      return { q, node: values[asked++] };
    }).filter((p) => p.node);
    const where = main.search(/\bwhere\b/i);
    const columnBefore = (at) => said.slice(0, at).match(/["`]?(\w+)["`]?\s*(?:=|\bin\b|\bis\b)\s*(?:any\s*)?\(?\s*(?:\$\w+\s*,\s*)*$/i)?.[1] ?? null;
    const base = { write: verb === 'update' || verb === 'delete', adds: verb === 'insert', verb, table: t, name, node, said };
    if (verb === 'insert' && where < 0) {
      const columns = said.match(/\binto\s+[\w."`[\]]+\s*\(([^)]*)\)/i)?.[1].split(',').map((c) => c.replace(/["`\s[\]]/g, '')) ?? [];
      const under = params.map((p, k) => ({ column: columns[k], v: this.eval(p.node, frame) })).filter((x) => x.column && IDISH.test(x.column) && x.v.from.size).map((x) => { const table = this.parentBy(t, x.column); return { v: x.v, column: x.column, table, name: table?.name ?? (OWNER.test(x.column) ? 'users' : x.column) }; });
      return { ...base, conds: [], under };
    }
    const of = (from, to) => join(params.filter((p) => p.q.index >= from && p.q.index < to).map((p) => {
      const c = this.cond(p.node, frame, columnBefore(p.q.index));
      return /(?:<>|!=|\bnot\s+in\s*\()\s*$/i.test(said.slice(0, p.q.index)) ? { ...ASKED, any: c.any } : /\b(?:any|in)\s*\([^()]*$/i.test(said.slice(0, p.q.index)) ? { ...c, many: c.any } : c;
    }));
    const end = where < 0 ? said.length : partsEnd(said, where);
    const conds = where < 0 ? [] : [askedIn(said, where + 5, end, of), join(params.filter((p) => p.q.index < where && /\bon\b/i.test(main.slice(0, p.q.index)) && /(?:^|\s)(?:inner\s+)?join\b(?!.*\bjoin\b)/is.test(main.slice(0, p.q.index)) && !/\b(?:left|right|full|cross)\s+(?:outer\s+)?join\b(?!.*\bjoin\b)/is.test(main.slice(0, p.q.index))).map((p) => this.cond(p.node, frame, columnBefore(p.q.index))))];
    if (verb === 'update') base.under = params.filter((p) => p.q.index < where).map((p) => ({ column: columnBefore(p.q.index), v: this.eval(p.node, frame) })).filter((x) => x.column && IDISH.test(x.column) && !OWN_ID.test(x.column) && x.v.from.size).map((x) => ({ ...x, table: this.parentBy(t, x.column) })).filter((x) => x.table && !person(x.table.name)).map((x) => ({ ...x, name: x.table.name }));
    const brings = [...said.matchAll(/\bjoin\s+["`]?(?:\w+["`]?\.["`]?)?(\w+)/gi)].map((q) => ({ name: q[1], table: this.tableNamed(q[1]) }));
    if (/\b(?:union|except|intersect)\b/i.test(main)) return { ...base, brings, conds: [{ ...join(conds), me: false, via: false, why: 'only the first half of its query was read' }] };
    return { ...base, brings, conds };
  }
}

const LOOKS_AT_ROWS = /own|belong|access|member|permission|can[A-Z_]/;

// The middleware before a route, as functions, and the names of those whose
// code was not found.
function layersOf(flow, r, ctx) {
  const f = flow.open(ctx.file);
  const start = ctx.tokens[r.call]?.start;
  const calls = [...f.calls.values()].flat().sort((a, b) => a.start - b.start);
  const own = calls.find((c) => c.start === start && c.arguments.length > 1);
  if (!own) return { found: [], lost: [], admins: [] };
  const on = bare(bare(own.callee).object);
  const before = calls.filter((c) => {
    const callee = bare(c.callee);
    if (c.end > own.start || !isMember(callee) || callee.property.name !== 'use' || bare(callee.object)?.name !== on?.name) return false;
    const path = bare(c.arguments[0]);
    return !isText(path) || r.path.startsWith(path.value ?? '\0');
  });
  const found = [];
  const lost = [];
  const admins = [];
  const fnOf = (n, g, deep = 0) => {
    const x = bare(n);
    if (isFn(x)) return { fn: x, f: g };
    // wrap(requireAdmin): what is wrapped does the asking.
    const inner = isCall(x) && x.arguments.length === 1 && deep < 3 && bare(x.arguments[0]).type === 'Identifier' ? fnOf(x.arguments[0], g, deep + 1) : null;
    if (inner?.fn.params.length > 1) return inner;
    const d = x && flow.def(x, g);
    const node = d?.node && bare(d.node);
    if (isFn(node)) return { fn: node, f: d.f };
    if (!isCall(x) || deep > 2) return null;
    const made = fnOf(x.callee, g, deep + 1);
    const back = made && returnsOf(made.fn).map(bare).find(isFn);
    return back ? { fn: back, f: made.f } : x.arguments.length === 1 ? fnOf(x.arguments[0], g, deep + 1) : null;
  };
  for (const n of [...before.flatMap((c) => c.arguments), ...own.arguments.slice(1, -1)].flatMap((a) => (a.type === 'ArrayExpression' ? a.elements : [a]))) {
    if (!n || isText(bare(n))) continue;
    const got = fnOf(n, f);
    const text = f.text.slice(n.start, n.end);
    if (forAdmins({ name: text.match(/^[\w$.]+/)?.[0], text })) admins.push({ text, asks: got && asksForRole(got) });
    if (got && got.fn.params.length > 1) found.push(got); else if (!got) lost.push(f.text.slice(n.start, n.end));
  }
  return { found, lost, admins };
}

// Whether a guard with an administrator's name asks for a role and refuses.
function asksForRole({ fn, f }) {
  const body = f.text.slice(fn.body.start, fn.body.end);
  return /role|admin|staff|super|permission/i.test(body) && /\bthrow\b|\b(?:status|sendStatus|writeHead)\s*\(\s*40\d|status:\s*40\d|\bnext\s*\(\s*[^)\s]|\b(?:redirect|notFound|forbidden|unauthorized)\w*\s*\(|\b(?:require|assert|ensure|authori[sz]e)\w*\s*\(/i.test(body);
}

// requireAdmin, or authorize('admin'), and not authorize('admin', 'user').
function forAdmins(m) {
  const text = m.text ?? m.name ?? '';
  const called = text.match(/^[\w$.]+/)?.[0] ?? '';
  const roles = [...text.slice(0, 200).matchAll(/['"`]([\w-]+)['"`]/g)].map((x) => x[1]);
  if (/^[\w$.]+\s*\(/.test(text) && roles.length) return roles.some((x) => ADMIN.test(x)) && !roles.some((x) => ORDINARY.test(x));
  return ADMIN.test(m.name ?? '') || ADMIN.test(called);
}

// What callersOf said of a route is in got; null where the question is not
// asked: nobody was, or whoever gets there runs the place.
export function whoseOf({ follow, whose, ctx, uses }, r, got) {
  if (got.says !== 'checked' || !got.at) return null;
  const { own, from, w, h } = got.at;
  if (provedByProgram(follow, own, from, w)) return null;
  for (let at = h.fn; at; at = h.f.parent.get(at)) if (isCall(at) && ADMIN.test(h.f.text.slice(at.callee.start, at.callee.end))) return null;
  const { found, lost, admins } = r.kind ? { found: [], lost: [], admins: [] } : layersOf(whose.flow, r, ctx);
  if (admins.some((x) => x.asks)) return null;
  // A name whose code was read and asks for no role says nothing.
  const named = middlewareOf(r, uses).find((m) => forAdmins(m) && !admins.some((x) => x.asks === false && x.text.startsWith(m.name)));
  const said = whose.judge({ fn: h.fn, f: h.f, kind: r.kind, wrapped: isCall(h.f.parent.get(h.fn)), layers: found });
  if (named && said?.says === 'loose') return { says: 'unsure', why: `${named.name} may turn away whoever is no administrator, and its code was not found`, seen: said.seen };
  const unread = said?.says === 'loose' && lost.find((n) => LOOKS_AT_ROWS.test(n));
  return unread ? { says: 'unsure', why: `${unread} runs before it, and its code was not found`, seen: said.seen } : said;
}
