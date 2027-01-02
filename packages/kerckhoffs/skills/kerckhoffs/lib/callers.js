// For one route or server action: what it does with stored data or something
// paid, and where the code turns away a caller nobody knows before that.
// checks/route-callers.js says the answer for every route of a project.
//
// callersOf gives { does, says, seen, why }: says is 'checked' with the place
// in seen, 'open', or 'unsure' with the reason in why; null where the route
// changes nothing, reads nothing stored and names no single thing.

import { closing, isName, isPunct, parts } from './js.js';
import { callsIn } from './follow.js';
import { asksWho, before, behind, boundTo, byCookie, callerKnown, layersBefore, layersOn, onStore, provedByProgram } from './guards.js';
import { authMiddleware, guardAt, insideCallerIf, middlewareOf } from './routes.js';
import { handlerOf, isFn } from './rows.js';
import { layerProves, nextOnlyAfter, strangersStopped } from './proofs.js';
import { stagesOf } from './nest-handlers.js';
import { closedBy } from '../checks/unauthenticated-read.js';
import { answersWith, mayAsk } from './sentences.js';

const WRITES = /^(?:insert\w*|update\w*|upsert\w*|delete(?:One|Many|From)?|remove|destroy|create(?:Many\w*)?|save|bulkWrite|bulkCreate|findOneAnd\w+|findByIdAnd\w+|set|add|put|increment)$/;
const READS = /^(?:find(?!Index|Last)\w*|select\w*|count\w*|aggregate|groupBy|from|query\w*|execute|raw|\$queryRaw\w*|\$executeRaw\w*|rpc|getDocs?|all|get|run|scan|exec)$/;
// Names that a Map, a list and a form have too: these need a store by name.
const COMMON = /^(?:set|add|put|increment|all|get|run|scan|exec|from|save|remove|create|count\w*|query\w*|execute|raw|select\w*|find\w*|update\w*|delete|insert\w*|upsert\w*|aggregate|destroy)$/;
const STORE = /^(?:db|dbOf|database|prisma\w*|\w+Prisma|knex|\w*[sS]upabase\w*|tx|trx|transaction|drizzle|sequelize|mongoose|conn|connection|pool|sql|collection|firestore|repo|\w+Repo(?:sitory)?|kv|redis|\w*Db|\w*DB|\w+Model)$/;
const BUILT_IN = /^(?:Object|Array|Response|NextResponse|JSON|Promise|Math|Date|Buffer|URL|Map|Set)$/;
const MODEL_CALL = /^(?:find\w*|create|insertMany|update\w+|delete\w+|countDocuments|aggregate)$/;
const SQL = /^\s*(?:with\b|select\b[\s\S]*\bfrom\b|insert\s+into\b|update\s+\S+\s+set\b|delete\s+from\b|upsert\b|merge\s+into\b)/i;
const SQL_WRITES = /^\s*(?:with\b[\s\S]*?\b(?:insert|update|delete)\b|insert|update|delete|upsert|merge)/i;
const PAID = /^(?:openai|@openai\/[\w-]+|@anthropic-ai\/[\w-]+|ai|@ai-sdk\/[\w-]+|replicate|@google\/(?:generative-ai|genai)|groq-sdk|cohere-ai|@mistralai\/[\w-]+|together-ai|elevenlabs|@elevenlabs\/[\w-]+|@fal-ai\/[\w-]+|@huggingface\/inference|langchain|@langchain\/[\w-]+|twilio|resend|@sendgrid\/[\w-]+|nodemailer|postmark|@aws-sdk\/client-(?:bedrock-runtime|ses|sns)|stripe|assemblyai|@deepgram\/sdk)$/;
const PAID_HOST = /https?:\/\/(?:api\.(?:openai|anthropic|groq|mistral|replicate|elevenlabs|deepseek|together|perplexity|cohere|stability|resend|twilio|assemblyai|deepgram)\.\w+|openrouter\.ai|generativelanguage\.googleapis\.com|queue\.fal\.run|fal\.run)/;
const PAID_CALL = /^(?:create|generate\w*|stream\w*|send\w*|run|predict\w*|invoke|complete\w*|chat|embed\w*|transcribe\w*|synthesize|convert|subscribe)$/;
const ASKS = /^(?:auth|(?:get|read|fetch|load|require|current|validate|verify|resolve|ensure|assert|check)_?(?:current|server|request|optional)?_?(?:session|user|auth|caller|viewer)\w*|sessionOf|currentUser|authenticate\w*|isAuthenticated)$/i;
const ASKS_FOR = /^(?:require|ensure|assert|must|get|current|check|verify)\w*(?:User|Auth|Session|Login|Admin|Role|Staff|Caller|Member|Account)/i;
const WITH_CALLER = /^with_?\w*(?:Auth|Session|User|Admin|Member|Role|Permission)/i;
// Reads the caller to make a session or a line in a log, and refuses nobody.
const NO_REFUSAL = /^(?:log|sign|register|create|start)/i;
const CALLER = /user|account|member|admin|uid|auth|log_?ged/i;
const LEAVING = ['redirect', 'notFound', 'unauthorized', 'forbidden'];
const A_CLIENT = /axios|api|http|client|request|fetch|service|instance/i;
const SENDS = /^(?:axios|ky|got|ofetch|undici)$/;
const DEEP = 3;

// A project's routes share their helpers, so what one does is worked out once.
const known = new WeakMap();
function once(ctx, key, make) {
  if (!known.has(ctx)) known.set(ctx, new Map());
  const m = known.get(ctx);
  if (!m.has(key)) m.set(key, make());
  return m.get(key);
}
const reachOf = (follow, def) => once(def.ctx, `reach ${def.range} ${def.cls ?? ''}`, () => follow.reach(def.ctx, def.range, def.within ?? null));
const asksIn = (follow, def) => once(def.ctx, `asks ${def.range}`, () => asks(reachOf(follow, def)));
const stopsIn = (follow, def) => once(def.ctx, `stops ${def.range}`, () => stops(reachOf(follow, def)));
const usesIn = (follow, def) => once(def.ctx, `uses ${def.range}`, () => reachOf(follow, def).bodies.map(({ ctx, range }) => usesAt(ctx, range)).filter(Boolean));
const usesAt = (ctx, range) => once(ctx, `use ${range}`, () => firstUse(ctx, range));

const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const paid = (c) => PAID.test(c.spec) && PAID_CALL.test(c.name);

// The first use of a store or of something paid in tokens a..b, and the kinds
// of all of them.
function firstUse(ctx, [a, b]) {
  const { tokens } = ctx;
  const kinds = new Set();
  let first = null;
  const hit = (kind, at) => { kinds.add(kind); if (!first || at < first.at) first = { kind, at }; };
  for (let i = a; i <= b; i++) {
    const t = tokens[i];
    if (t.type !== 'tpl' && t.type !== 'str') continue;
    const said = t.value.slice(0, 4000);
    if (SQL.test(said) && (t.type === 'tpl' || isPunct(tokens[i - 1], '('))) hit(SQL_WRITES.test(said) ? 'changes' : 'reads', i);
    if (PAID_HOST.test(said)) hit('spends', i);
  }
  for (const c of callsIn(tokens, a, b)) {
    if (c.chain.length < 2) continue;
    const owner = c.chain.slice(0, -1).filter(Boolean);
    const model = c.chain.length === 2 && /^[A-Z][a-zA-Z]+$/.test(owner[0] ?? '') && !BUILT_IN.test(owner[0]) && MODEL_CALL.test(c.name);
    if (!model && !owner.some((n) => STORE.test(n)) && (COMMON.test(c.name) || !onStore(ctx, a, c.at))) continue;
    if (WRITES.test(c.name) && (c.name !== 'set' || /kv|redis/i.test(owner.join('.')))) hit('changes', c.at);
    else if (READS.test(c.name) && owner.at(-1) !== 'auth') hit('reads', c.at);
  }
  return first && { ...first, kinds };
}

const asks = (reach) => byCookie(reach) === 'yes' || [...reach.packages, ...reach.lost].some((c) => ASKS.test(c.name))
  || reach.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => ASKS.test(c.name)));

const stops = (reach) => reach.bodies.some(({ ctx: { tokens }, range: [a, b] }) => {
  for (let i = a; i <= b; i++) if (isName(tokens[i], 'throw') || isName(tokens[i], LEAVING) && isPunct(tokens[i + 1], '(')) return true;
  return false;
});

function namesIn(tokens, a, b) {
  const out = new Set();
  for (let i = a; i <= b; i++) if (tokens[i].type === 'name' && !dot(tokens[i - 1])) out.add(tokens[i].value);
  return out;
}

// The first token of a function's own code, past what it takes.
function codeOf({ tokens }, [a, b]) {
  let depth = 0;
  for (let i = a; i <= b; i++) {
    if (isPunct(tokens[i], '(') || isPunct(tokens[i], '[')) depth++;
    else if (isPunct(tokens[i], ')') || isPunct(tokens[i], ']')) depth--;
    else if (!depth && isPunct(tokens[i], '=>')) return isPunct(tokens[i + 1], '{') ? i + 2 : i + 1;
    else if (!depth && isPunct(tokens[i], '{') && isPunct(tokens[i - 1], ')')) return i + 1;
  }
  return isPunct(tokens[a], '{') ? a + 1 : a;
}

// Where a caller nobody knows is turned away before token w: in this code, in
// the function that does the work, or in the one that runs the code w is in.
function refusedAt(follow, ctx, from, w, to, depth = 0) {
  const { tokens } = ctx;
  const { ifs, calls } = before(ctx, from, w);
  for (const { at, cond, leave } of ifs) {
    const refused = tokens.slice(cond[0], cond[1] + 1).some((t) => ['!', '==', '===', '!='].some((p) => isPunct(t, p)) || isName(t, 'instanceof'));
    if (refused && CALLER.test(tokens.slice(cond[0], cond[1] + 1).map((t) => t.value).join(' ')) && byCookie(follow.reach(ctx, cond)) === 'yes') return { file: ctx.file, line: tokens[at].line };
    const left = namesIn(tokens, ...leave);
    for (const name of namesIn(tokens, ...cond)) {
      if (!refused && !left.has(name)) continue;
      const init = boundTo(ctx, from, at, name);
      if (init && asks(follow.reach(ctx, init))) return { file: ctx.file, line: tokens[at].line };
    }
  }
  for (const c of calls) {
    const def = follow.target(ctx, c);
    if (def?.range && !NO_REFUSAL.test(c.name) && asksIn(follow, def) && stopsIn(follow, def)) return { file: ctx.file, line: tokens[c.at].line };
  }
  const proved = depth > 0 ? firstHolding(ctx, from, w, (k) => provedByProgram(follow, ctx, from, k)) : null;
  if (proved) return proved;
  if (depth >= DEEP) return null;
  for (const c of callsIn(tokens, from, to)) {
    const holds = c.args && c.args[0] <= w && w <= c.args[1];
    if (c.at !== w && !holds) continue;
    const def = follow.target(ctx, c);
    if (!def?.range) continue;
    const start = codeOf(def.ctx, def.range);
    let next = null;
    if (c.at === w) next = workOf(follow, def.ctx, start, def.range[1]);
    else {
      const takes = namesIn(def.ctx.tokens, def.range[0], start - 1);
      next = callsIn(def.ctx.tokens, start, def.range[1]).find((x) => x.chain.length === 1 && takes.has(x.name))?.at ?? null;
    }
    const got = next === null ? null : refusedAt(follow, def.ctx, start, next, def.range[1], depth + 1);
    if (got) return got;
  }
  return null;
}

// The call after which test holds, of those before token w.
function firstHolding(ctx, from, w, test) {
  if (!test(w)) return null;
  let last = from;
  for (const c of callsIn(ctx.tokens, from, w - 1)) { if (test(c.at)) break; last = c.at; }
  return { file: ctx.file, line: ctx.tokens[last].line };
}

// What a NestJS route is sent that may be what lets the caller in, on any stage of its work.
const KEY = /^(?:[\w-]*(?:token|password|secret|signature)(?:_?header)?|credential|assertion)$/i;
const toldKey = ({ key, turns }) => mayAsk(`it reads ${key} from the request${turns ? ` and turns some callers away (${turns})` : ''}, and whether ${turns ? 'each wrong one is among them' : 'a wrong one is refused'} was not followed`);
function sentKey(follow, home, route) {
  const stages = stagesOf(follow, home, route);
  const turns = () => { for (const { r: { handler: { from, to } }, ctx: { file, tokens } } of stages) for (let i = from; i <= to; i++) if (isName(tokens[i], 'throw') && isName(tokens[i + 1], 'new') && isName(tokens[i + 2], ['UnauthorizedException', 'ForbiddenException'])) return `${file}:${tokens[i].line}`; return null; };
  for (const { r: { handler: { from, to, req } }, ctx: { tokens } } of stages) {
    for (let i = from; req && i <= to; i++) {
      const t = tokens[i];
      if (!['name', 'str'].includes(t.type) || !KEY.test(t.value) || !dot(tokens[i - 1]) && !isPunct(tokens[i - 1], '[')) continue;
      if (tokens.slice(Math.max(from, i - 8), i).some((x) => isName(x, req))) return { key: /^[A-Z_]+$/.test(t.value) ? t.value.toLowerCase().replace(/_?header$/, '').replaceAll('_', ' ') : t.value, turns: turns() };
    }
  }
  return null;
}

// Why a NestJS route that seems to ask nobody may turn some away after all, or null.
export function mayTurnAway(follow, home, route) {
  const guard = route.guard?.marks.find((m) => /Guard$/.test(m) && !/throttl|limit/i.test(m));
  if (guard) return mayAsk(`${guard} runs before it, and whom it lets through was not followed`);
  // The first password of an account has nothing to be wrong against.
  const key = /set-?up|sign-?_?up|regist(?:er|ration)/i.test(route.path) ? null : sentKey(follow, home, route);
  return key ? toldKey(key) : null;
}

// The first thing tokens a..b do with a store, past asking who is calling.
function workOf(follow, ctx, a, b) {
  const own = usesAt(ctx, [a, b])?.at ?? null;
  for (const c of callsIn(ctx.tokens, a, b)) {
    if (own !== null && c.at >= own) break;
    const def = follow.target(ctx, c);
    if (!def?.range) continue;
    if (asksIn(follow, def)) { if (c.args && callsIn(ctx.tokens, ...c.args).length) return c.at; } else if (usesIn(follow, def).length) return c.at;
  }
  return own ?? b;
}

const argsOf = ({ tokens }, r) => r.args ?? (isPunct(tokens[r.call + 3], '(') ? parts(tokens, r.call + 3, closing(tokens, r.call + 3)).slice(1) : []);

// controller.list, or a wrapper around it: asyncHandler(controller.list).
function handlerByName(follow, flow, ctx, r) {
  const { tokens } = ctx;
  let last = argsOf(ctx, r).at(-1);
  for (let deep = 0; last && deep < DEEP; deep++) {
    const chain = [];
    let [k, b] = last;
    while (tokens[k]?.type === 'name' && k <= b) { chain.push(tokens[k].value); if (!isPunct(tokens[k + 1], '.')) break; k += 2; }
    if (!chain.length) return null;
    if (k !== b && isPunct(tokens[k + 1], '(')) {
      if (chain.at(-1) !== 'bind') { last = parts(tokens, k + 1, closing(tokens, k + 1)).at(-1); continue; }
      chain.pop();
    }
    const def = follow.target(ctx, { chain });
    const f = def?.range && flow.open(def.ctx.file);
    if (!f) return null;
    const from = def.ctx.tokens[def.range[0]].start;
    const to = def.ctx.tokens[def.range[1]].end;
    const size = (n) => n.body.end - n.body.start;
    let fn = null;
    for (const n of f.parent.keys()) if (isFn(n) && n.start <= to && n.body.end <= to + 1 && n.body.start >= from && (!fn || size(n) > size(fn))) fn = n;
    if (!fn) for (const n of f.parent.keys()) if (isFn(n) && n.body.start <= from && n.body.end >= to && (!fn || size(n) < size(fn))) fn = n;
    return fn && { fn, f };
  }
  return null;
}

// Whether app.post('/x', ...) serves a request. A page that asks an API for
// something is written the same way.
function serves(ctx, r) {
  const { tokens } = ctx;
  const prev = tokens[r.call - 1];
  if (isName(prev, ['await', 'return']) || ['=', '.', '(', ':', '=>'].some((p) => isPunct(prev, p))) return false;
  if (A_CLIENT.test(tokens[r.call].value) && !/['"]express['"]/.test(ctx.text)) return false;
  const args = argsOf(ctx, r);
  return args.length > 0 && !isPunct(tokens[args.at(-1)[0]], '{') && !isPunct(tokens[closing(tokens, r.call + 3) + 1], '.');
}

const words = (m) => [m.name, ...(m.text?.match(/^[\w$.]+/)?.[0].split('.') ?? [])];
const named = (r, uses) => middlewareOf(r, uses).find((m) => words(m).some(authMiddleware))?.name ?? null;
const optional = (m) => words(m).some((w) => /optional/i.test(w ?? ''));

// A layer whose every next() stands behind a refusal, or a package that is known to refuse.
const refusesSome = (follow, layer) => !!layerProves(follow, layer)?.proof
  || (asksWho(layer) || layer.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => ASKS.test(c.name)))) && nextOnlyAfter(follow, layer, (at, a, k) => refusedAt(follow, at, a, k, k, DEEP));

function guardBefore(follow, ctx, r, uses) {
  return behind(follow, ctx, r, uses, (l) => refusesSome(follow, l)) || strangersStopped(follow, { r, home: ctx, uses })?.proof ? { file: ctx.file, line: r.line } : null;
}

// Where the check stands that closedBy found, or null where it only says that
// there is one.
function placeOf(follow, own, from, w, end, ctx, r, uses) {
  const at = (i) => ({ file: own.file, line: own.tokens[i].line });
  const guard = guardAt(own.tokens, from, own.tokens.findLastIndex((t) => t.end <= end));
  if (guard >= 0 && guard < w) return at(guard);
  const front = guardBefore(follow, ctx, r, uses);
  if (front) return front;
  if (insideCallerIf(own.tokens, from, w)) return at(w);
  return firstHolding(own, from, w, (k) => callerKnown(follow, own, from, k) || provedByProgram(follow, own, from, k));
}

// withSession(token, async (caller) => ...): its code runs for a caller it knows.
const runsKnown = (follow, own, calls, w) => calls.find((c) => {
  if (!c.args || c.args[0] > w || w > c.args[1]) return false;
  if (WITH_CALLER.test(c.name)) return true;
  const def = follow.target(own, c);
  return !!def?.range && asksWho({ ...reachOf(follow, def), packages: [], lost: [] });
});

// fetch, a package that sends requests, or a client made with one.
// export const api = ky.create({ ... }): what it is asked for, another server does.
const clientOf = (follow, ctx, name) => {
  const def = name ? follow.define(ctx, name) : null;
  const made = def?.range && callsIn(def.ctx.tokens, ...def.range).find((x) => x.chain.length === 2 && SENDS.test(x.chain[0]) && /^(?:create|extend)$/.test(x.name));
  return made ? { file: def.ctx.file, line: def.ctx.tokens[def.range[0]].line, name } : null;
};
export const sentElsewhere = (follow, ctx, at) => (ctx.tokens[at - 1]?.value === '.' && ctx.tokens[at - 2]?.type === 'name' && ctx.tokens[at - 3]?.value !== '.' ? clientOf(follow, ctx, ctx.tokens[at - 2].value) : null);
const asksElsewhere = (follow, reach) => reach.lost.some((c) => c.name === 'fetch') || reach.packages.some((c) => SENDS.test(c.spec))
  || reach.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => c.chain.length > 1 && !!clientOf(follow, ctx, c.chain[0])));

const refusalIn = (reach) => {
  for (const { ctx, range } of reach.bodies) for (const t of ctx.tokens.slice(range[0], range[1] + 1)) {
    if (t.type === 'num' && /^40[13]$/.test(t.value) || t.type === 'name' && /^(?:Unauthorized|Forbidden)(?:Exception|Error)$/.test(t.value)) return answersWith(ctx.file, t.line, /^(?:401|Un)/.test(t.value) ? 401 : 403);
  }
  return null;
};

export function callersOf({ follow, flow, ctx, tokens, uses }, r) {
  let h = handlerOf(r, ctx.file, tokens, flow);
  if (!h && !r.kind && !serves(ctx, r)) return null;
  h ??= r.kind ? null : handlerByName(follow, flow, ctx, r);
  const own = h && (h.f.file === ctx.file ? ctx : follow.at(h.f.file));
  // The guards of a NestJS route stand outside its handler, and lib/nest.js read them.
  const guard = r.guard?.signedIn ? { says: 'checked', seen: { file: ctx.file, line: r.line } }
    : r.guard?.behind ? { says: 'unsure', why: `${r.guard.names[0] ?? 'a guard'} runs before it, and that it turns a stranger away was not followed` } : null;
  if (!own) {
    if (guard) return { does: [], ...guard };
    const front = guardBefore(follow, ctx, r, uses);
    return front ? { does: [], says: 'checked', seen: front } : { does: [], says: 'unsure', why: named(r, uses) ? `${named(r, uses)} runs before it, and that it turns a stranger away was not followed` : 'the code that answers it was not found' };
  }
  const from = own.tokens.findIndex((t) => t.start >= h.fn.body.start) + (h.fn.body.type === 'BlockStatement' ? 1 : 0);
  const to = own.tokens.findLastIndex((t) => t.end <= h.fn.body.end);
  const calls = callsIn(own.tokens, from, to);
  const hits = [];
  const does = new Set();
  const add = (at, use, via) => { hits.push({ at, kind: use.kind, via }); for (const k of use.kinds) does.add(k); };
  const mine = usesAt(own, [from, to]);
  if (mine) add(mine.at, mine);
  const spends = { kind: 'spends', kinds: ['spends'] };
  for (const c of calls) {
    const def = follow.target(own, c);
    if (def?.ext) { if (paid({ spec: def.ext, name: c.name }) || paid({ spec: def.ext, name: def.name ?? '' })) add(c.at, spends, c); continue; }
    if (!def?.range) continue;
    for (const use of usesIn(follow, def)) add(c.at, use, c);
    if (reachOf(follow, def).packages.some(paid)) add(c.at, spends, c);
  }
  const plainGet = r.method === 'GET' && r.kind !== 'action' && !/[:[]\w/.test(r.path);
  if (['OPTIONS', 'HEAD'].includes(r.method) || !hits.length && (plainGet || !calls.length)) return null;

  // Looking up who is calling reads the store too, and is the check itself.
  const isCheck = ({ via }) => {
    if (!via) return false;
    const def = follow.target(own, via);
    return ASKS_FOR.test(via.name) || !via.args && !!def?.range && byCookie(reachOf(follow, def)) === 'yes';
  };
  const work = hits.sort((a, b) => a.at - b.at).filter((x) => !isCheck(x));
  const w = (work.find((x) => x.kind !== 'reads') ?? work.at(-1))?.at ?? to - 1;
  const answer = (more) => ({ does: [...does].sort(), ...more });

  if (guard?.seen) return answer(guard);
  const wrap = runsKnown(follow, own, calls, w);
  if (wrap) return answer({ says: 'checked', seen: { file: own.file, line: own.tokens[wrap.at].line } });
  const layers = middlewareOf(r, uses);
  const soft = !r.kind && layers.some(optional) && !layers.some((m) => !optional(m) && words(m).some(authMiddleware));
  const t = own.tokens[w];
  const closed = soft ? null : closedBy(follow, ctx, r, uses, h, { start: t.start, end: t.end, loc: { start: { index: t.start, line: t.line } } });
  const seen = closed === false ? placeOf(follow, own, from, w, h.fn.body.end, ctx, r, uses) : refusedAt(follow, own, from, w, to);
  if (seen) return answer({ says: 'checked', seen });
  if (guard) return answer(guard);
  // Something it is sent may be what lets the caller in, and the refusal another's to throw.
  const may = r.kind === 'nest' && closed === null ? mayTurnAway(follow, ctx, r) : null;
  if (may) return answer({ says: 'unsure', why: may });
  if (closed === null) return !does.size && asksElsewhere(follow, follow.reach(own, [from, to])) ? answer({ says: 'unsure', why: 'it hands the request to another server, which may be the one that asks' }) : (() => {
    // It turns some away, if not for who they are as far as could be seen.
    const turns = refusalIn(follow.reach(own, [from, to]));
    return answer(turns ? { says: 'unsure', turns, why: `${turns}, and whom it turns away was not judged` } : { says: 'open' });
  })();
  return answer({ says: 'unsure', why: closed || (named(r, uses) ? `${named(r, uses)} runs before it, and that it turns a stranger away was not followed` : 'something turns callers away before it, and where was not found') });
}
