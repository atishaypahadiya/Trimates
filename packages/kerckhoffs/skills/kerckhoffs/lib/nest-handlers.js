// What a NestJS method does, for the checks. As lib/next.js does for a Next.js
// handler, the tokens of its body are rewritten into the shapes they know:
// what @Body(), @Param('id'), @Query() and @Headers() hand it becomes req.body,
// req.params.id, req.query and req.headers, and a decorator of the project's
// own that gives the caller becomes req.user. Its address and what its guards
// ask for come from lib/nest.js.

import { closing, isName, isPunct, parts } from './js.js';
import { isAside } from './aside.js';
import { callsIn, expressionEnd, follower, underIf } from './follow.js';
import { texts } from './mounts.js';
import { nestOf } from './nest.js';
import { projectOf } from './refs.js';
import { jsFiles } from './routes.js';

const FROM_NEST = /^@nestjs\//;
const SENT = { Body: 'body', Param: 'params', Query: 'query', Headers: 'headers', Session: 'session', UploadedFile: 'file', UploadedFiles: 'files', Ip: 'ip', HostParam: 'hosts' };
// Tokens written out for one method, past which it is said to be unread.
const MOST = 60_000;
const PLAIN = /^[A-Za-z_$][\w$]*$/;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const tok = (like, type, value) => ({ ...like, type, value });
const opens = (t) => ['(', '[', '{'].some((p) => isPunct(t, p));
const closes = (t) => [')', ']', '}'].some((p) => isPunct(t, p));

// req.params.id, or req.headers['x-id'].
const access = (like, req, chain) => [tok(like, 'name', req), ...chain.flatMap((c) => (PLAIN.test(c) ? [tok(like, 'punct', '.'), tok(like, 'name', c)] : [tok(like, 'punct', '['), tok(like, 'str', c), tok(like, 'punct', ']')]))];

// The fields of a class that a request's body is checked against, those of the
// class it extends included, or null where one was not read.
function fieldsOf(follow, ctx, name, depth = 0) {
  const def = depth < 6 ? follow.define(ctx, name) : null;
  if (!def?.cls) return null;
  const { tokens } = def.ctx;
  const [a, b] = def.range;
  const out = new Set();
  let k = a - 1;
  while (k > 0 && !isName(tokens[k], 'class')) k--;
  const ext = tokens.findIndex((t, i) => i > k && i < a && isName(t, 'extends'));
  if (ext > 0) {
    // PartialType(CreateDto), OmitType(Dto, ['a']): no field that it has not.
    const names = tokens.slice(ext + 1, a).filter((t, i, all) => t.type === 'name' && !dot(all[i - 1]) && !/^(?:Partial|Omit|Pick|Intersection)Type$/.test(t.value) && !isName(t, ['implements', 'as', 'const']));
    const stop = tokens.findIndex((t, i) => i > ext && i < a && isName(t, 'implements'));
    for (const t of stop > 0 ? names.filter((n) => tokens.indexOf(n) < stop) : names) { const more = fieldsOf(follow, def.ctx, t.value, depth + 1); if (!more) return null; for (const f of more) out.add(f); }
  }
  for (let i = a + 1; i < b; i++) {
    if (isPunct(tokens[i], '@')) { i++; while (dot(tokens[i + 1])) i += 2; if (isPunct(tokens[i + 1], '(')) i = closing(tokens, i + 1); continue; }
    if (tokens[i].type === 'name' && [':', '?', '!', '=', ';'].some((p) => isPunct(tokens[i + 1], p))) {
      out.add(tokens[i].value);
      while (i < b && !isPunct(tokens[i], ';') && !(tokens[i + 1]?.line > tokens[i].line && !opens(tokens[i]) && ![':', '=', '|', '&', ','].some((p) => isPunct(tokens[i], p)))) { if (opens(tokens[i])) i = closing(tokens, i); else i++; }
      continue;
    }
    if (opens(tokens[i])) i = closing(tokens, i);
  }
  return out;
}

// One parameter of a method: what the decorators on it hand it.
function givenTo(follow, ctx, [a, b]) {
  const { tokens } = ctx;
  let from = null;
  let k = a;
  while (isPunct(tokens[k], '@')) {
    const chain = [];
    for (k++; tokens[k]?.type === 'name'; k += 2) { chain.push(tokens[k].value); if (!dot(tokens[k + 1])) break; }
    k++;
    const args = isPunct(tokens[k], '(') ? parts(tokens, k, closing(tokens, k)) : [];
    if (isPunct(tokens[k], '(')) k = closing(tokens, k) + 1;
    const def = follow.target(ctx, { chain });
    const text = args[0] && !isPunct(tokens[args[0][0]], '{') ? texts(follow, ctx, args[0]) : null;
    const said = text?.length === 1 ? text : [];
    if (def?.ext && FROM_NEST.test(def.ext)) {
      const name = def.name === '*' ? chain.at(-1) : def.name;
      if (['Req', 'Request'].includes(name)) from = { whole: true };
      else if (['Res', 'Response', 'Next'].includes(name)) from = { res: name !== 'Next' };
      else if (SENT[name]) from = { chain: [SENT[name], ...said], checked: args.slice(said.length ? 1 : 0).map((range) => ({ ctx, range })) };
      continue;
    }
    // createParamDecorator((field, context) => context...getRequest().user)
    if (def?.range && isName(def.ctx.tokens[def.range[0]], 'createParamDecorator')) {
      const all = def.ctx.tokens.slice(def.range[0], def.range[1] + 1);
      // The user of a body or a header is whoever the sender says.
      from = !all.some((t) => isName(t, Object.values(SENT)) && !isName(t, 'session')) && all.some((t, i) => isName(t, 'user') && (dot(all[i - 1]) || isPunct(all[i - 1], '{'))) ? { chain: ['user', ...said] } : { unread: true };
    } else from ??= { unread: true };
  }
  while (isName(tokens[k], ['private', 'public', 'readonly'])) k++;
  const pattern = isPunct(tokens[k], '{') ? [k, closing(tokens, k)] : null;
  const name = tokens[k]?.type === 'name' ? tokens[k].value : null;
  let t = pattern ? pattern[1] + 1 : k + 1;
  if (isPunct(tokens[t], '?')) t++;
  const type = isPunct(tokens[t], ':') && tokens[t + 1]?.type === 'name' && (t + 1 === b || isPunct(tokens[t + 2], '=')) ? tokens[t + 1].value : null;
  return { name, pattern, type, ...(from ?? {}) };
}

// new ValidationPipe({ whitelist: true }) for all routes of each app that the
// project makes: a body then has the fields of its class and no other.
const WHITE = new WeakMap();
const cuts = (tokens, a, b) => callsIn(tokens, a, b).some((c) => c.name === 'ValidationPipe' && tokens.slice(...c.args).some((t, k, all) => isName(t, 'whitelist') && isPunct(all[k + 1], ':') && isName(all[k + 2], 'true')));
// The module that provides it is named by another file that is no test, or makes the app itself.
function imported(follow, files, ctx, i) {
  const at = ctx.tokens.findIndex((t, k) => k > i && isName(t, 'class'));
  const name = ctx.tokens[at + 1]?.value;
  return at > 0 && files.some((f) => !isAside(f) && f !== ctx.file && follow.at(f)?.tokens.some((t, k, l) => isName(t, name) && !isPunct(l[k - 1], '.')));
}
function whitelists(follow, files, file) {
  const project = projectOf(follow.root, file) ?? '.';
  if (!WHITE.has(follow)) WHITE.set(follow, new Map());
  const kept = WHITE.get(follow);
  if (kept.has(project)) return kept.get(project);
  let made = 0;
  let cut = 0;
  let provided = false;
  for (const f of files) {
    if (isAside(f) || (projectOf(follow.root, f) ?? '.') !== project) continue;
    const ctx = follow.at(f);
    if (!ctx || !/NestFactory|APP_PIPE/.test(ctx.text)) continue;
    const { tokens } = ctx;
    const calls = callsIn(tokens, 0, tokens.length - 1);
    const makes = calls.filter((c) => c.chain[0] === 'NestFactory').length;
    if (makes) {
      made += makes;
      // Of two apps made in one file, which is given it is not told.
      if (makes === 1 && calls.some((c) => c.name === 'useGlobalPipes' && !underIf(tokens, c.at) && parts(tokens, ...c.args).some(([a, b]) => {
        if (a !== b) return cuts(tokens, a, b);
        const at = tokens.findIndex((t, i) => isName(t, tokens[a].value) && isName(tokens[i - 1], 'const') && isPunct(tokens[i + 1], '='));
        return at > 0 && cuts(tokens, at + 2, expressionEnd(tokens, at + 2));
      }))) cut++;
    }
    for (let i = 0; i < tokens.length; i++) {
      if (!isName(tokens[i], 'APP_PIPE') || !isName(tokens[i - 2], 'provide')) continue;
      let open = i;
      while (open > 0 && !isPunct(tokens[open], '{')) open--;
      if (cuts(tokens, open, closing(tokens, open)) && imported(follow, files, ctx, i)) provided = true;
    }
  }
  kept.set(project, made > 0 && (cut === made || made === 1 && provided));
  return kept.get(project);
}

// The body with the names of its parameters written as what they stand for.
// @Inject(REQUEST) private readonly request: the class's own field is the request.
function requestIn(follow, ctx, i) {
  const cls = follow.classAround(ctx, i);
  const fields = new Set();
  if (!cls) return fields;
  const { tokens } = ctx;
  for (let k = cls.range[0]; k < cls.range[1]; k++) {
    if (!isName(tokens[k], 'Inject') || !isPunct(tokens[k + 1], '(') || !isName(tokens[k + 2], 'REQUEST') || !isPunct(tokens[k + 3], ')')) continue;
    let n = k + 4;
    while (isName(tokens[n], ['private', 'public', 'protected', 'readonly'])) n++;
    if (tokens[n]?.type === 'name') fields.add(tokens[n].value);
  }
  return fields;
}

const boundAgain = (tokens, open, end, name) => tokens.slice(open + 1, end).some((t, k, l) => isName(t, name) && !dot(l[k - 1]) && (isName(l[k - 1], ['const', 'let', 'var']) || isPunct(l[k + 1], '=') || isPunct(l[k + 1], '=>')));

// { a: 1, b } as a map: a to its value's tokens, b to itself.
const propsOf = (given) => new Map(parts(given, 0, given.length - 1).flatMap(([p, q]) => (given[p]?.type !== 'name' ? [] : isPunct(given[p + 1], ':') ? [[given[p].value, given.slice(p + 2, q + 1)]] : p === q ? [[given[p].value, [given[p]]]] : [])));

function rewritten(tokens, from, to, names, req, fields = new Set()) {
  const out = [];
  const around = [];
  for (let i = from; i <= to; i++) {
    if (out.length > MOST) return null;
    const t = tokens[i];
    if (opens(t)) around.push(t.value); else if (closes(t)) around.pop();
    if (fields.size && isName(t, 'this') && dot(tokens[i + 1]) && fields.has(tokens[i + 2]?.value)) { out.push(tok(t, 'name', req)); i += 2; continue; }
    const as = t.type === 'name' && !dot(tokens[i - 1]) ? names.get(t.value) : undefined;
    const key = as && isPunct(tokens[i + 1], ':') && around.at(-1) === '{' && (isPunct(tokens[i - 1], '{') || isPunct(tokens[i - 1], ','));
    if (!as || key) { out.push(t); continue; }
    // { id } is { id: req.params.id }.
    if (around.at(-1) === '{' && (isPunct(tokens[i - 1], '{') || isPunct(tokens[i - 1], ',')) && (isPunct(tokens[i + 1], ',') || isPunct(tokens[i + 1], '}'))) out.push(t, tok(t, 'punct', ':'));
    if (as.tokens) {
      const prop = as.props && dot(tokens[i + 1]) ? as.props.get(tokens[i + 2]?.value) : undefined;
      // Where it was written says nothing here: it stands where it is used.
      for (const x of prop ?? as.tokens) out.push({ ...x, line: t.line, column: t.column });
      if (prop) i += 2;
      continue;
    }
    if (as.fields && !dot(tokens[i + 1])) {
      const all = [...as.fields].flatMap((f, n) => [...(n ? [tok(t, 'punct', ',')] : []), tok(t, 'name', f), tok(t, 'punct', ':'), ...access(t, req, [...as.chain, f])]);
      if (isPunct(out.at(-1), '...') && around.at(-1) === '{') { out.pop(); out.push(...all); } else out.push(tok(t, 'punct', '{'), ...all, tok(t, 'punct', '}'));
    } else out.push(...access(t, req, as.chain));
  }
  return out;
}

// { tokens, routes } of a file with controllers, or null for any other.
export function readNest(root, file, tokens, files) {
  // @Api('pets') may be the project's own name for @Controller('pets').
  if (!tokens.some((t, i) => t.type === 'name' && isPunct(tokens[i - 1], '@') || isName(t, 'class') && isName(tokens[i - 1], 'abstract'))) return null;
  const rows = new Map();
  for (const r of nestOf(root).routes) if (r.file === file) { const at = r.cls.ctx.tokens[r.m.at].start; const key = `${at}:${r.method}`; rows.set(key, [...rows.get(key) ?? [], r]); }
  if (!rows.size) return null;
  const follow = follower(root);
  const own = [...rows.values()][0][0].cls.ctx;
  // Read from the file as it is written: the same tokens, one by one.
  if (own.tokens.length !== tokens.length) return null;
  let toks = tokens;
  const routes = [];
  const done = new Map();
  for (const all of [...rows.values()].sort((a, b) => b[0].m.at - a[0].m.at)) {
    const { m } = all[0];
    if (!done.has(m)) {
      const [b, stop] = m.body;
      const from = b + 1;
      const to = stop - 1;
      const given = parts(own.tokens, ...m.params).map((p) => givenTo(follow, own, p));
      const whole = given.find((g) => g.whole && g.name);
      const req = whole?.name ?? (tokens.slice(from, to + 1).some((t) => isName(t, 'req')) ? 'request$' : 'req');
      const names = new Map();
      const first = [];
      let unread = false;
      const checked = [];
      for (const g of given) {
        if (g.unread) unread = true;
        if (g.chain?.[0] === 'body' && g.checked?.length) checked.push(...g.checked);
        if (!g.chain && !(g.whole && g.pattern)) continue;
        if (g.pattern) { const like = tokens[g.pattern[0]]; first.push(tok(like, 'name', 'const'), ...tokens.slice(g.pattern[0], g.pattern[1] + 1), tok(like, 'punct', '='), ...access(like, req, g.chain ?? []), tok(like, 'punct', ';')); continue; }
        // A name that the body gives to something else as well stays as it is.
        const again = tokens.slice(from, to + 1).some((t, k, l) => isName(t, g.name) && !dot(l[k - 1]) && (isName(l[k - 1], ['const', 'let', 'var']) || isPunct(l[k + 1], '=>') || isPunct(l[k + 1], ')') && isPunct(l[k + 2], '=>')));
        if (!g.name || again) { unread = true; continue; }
        const shaped = g.type && g.chain.length === 1 && g.chain[0] !== 'user' && whitelists(follow, files(), file);
        const fields = shaped ? fieldsOf(follow, own, g.type) : null;
        if (shaped && !fields) unread = true;
        names.set(g.name, { chain: g.chain, fields: fields?.size ? fields : null });
      }
      const written = rewritten(tokens, from, to, names, req, requestIn(follow, own, m.at));
      if (!written) unread = true;
      const body = [...first, ...written ?? tokens.slice(from, to + 1)];
      const shift = body.length - (to - from + 1);
      toks = [...toks.slice(0, from), ...body, ...toks.slice(to + 1)];
      for (const r of routes) { r.call += shift; r.handler.from += shift; r.handler.to += shift; }
      done.set(m, { from, to: from + body.length - 1, line: own.tokens[m.at].line, name: m.name, req, res: given.find((g) => g.res)?.name ?? null, unread, checked });
    }
    const paths = [...new Set(all.map((r) => r.path))];
    const signedIn = all.every((r) => r.signedIn);
    routes.push({ kind: 'nest', method: all[0].method, path: paths[0], places: paths.map((path) => ({ path })), file, line: all[0].line, call: m.at, handler: { ...done.get(m) }, middleware: [], guard: { marks: [...new Set(all.flatMap((r) => r.marks ?? []))], signedIn, behind: signedIn ? null : all.find((r) => r.behind)?.behind ?? null, names: [...new Set(all.flatMap((r) => r.unsure ?? []))], admin: all.every((r) => r.admin), throttle: all.map((r) => r.throttle ?? null), limit: all.every((r) => r.limit === 'sure') ? 'sure' : all.some((r) => r.limit) ? 'maybe' : null } });
  }
  routes.sort((a, b) => a.call - b.call);
  return { tokens: toks, routes };
}

// The handler of a route and the methods of the project it hands something of
// the request to, each written as if that were read there: [{ r, ctx }].
// notes.drop(req.params.id) with drop(id) { ... delete({ where: { id } }) }
// is judged as ... delete({ where: { id: req.params.id } }).
const FAR = 5;
export function stagesOf(follow, ctx, r) {
  if (r.kind !== 'nest' || !r.handler) return [{ r, ctx }];
  const first = { r: { ...r, followed: [] }, ctx };
  const out = [first];
  const { req } = r.handler;
  const seen = new Set();
  let size = 0;
  const visit = (at, from, to, depth) => {
    const { tokens } = at.ctx;
    for (const c of callsIn(tokens, from, to)) {
      const def = follow.target(at.ctx, c, at.within);
      if (!def?.range || def.cls || !isPunct(def.ctx.tokens[def.range[0]], '(')) continue;
      const args = parts(tokens, ...c.args);
      const sent = args.map(([a, b]) => tokens.slice(a, b + 1).some((t, k, all) => isName(t, req) && dot(all[k + 1])));
      const id = `${def.ctx.file}:${def.range[0]}:${args.map(([a, b]) => tokens.slice(a, b + 1).map((t) => t.value).join('')).join(',')}`;
      if (!sent.some(Boolean) || seen.has(id) || seen.size > 60) continue;
      seen.add(id);
      at.r.followed.push(c.args);
      const own = def.ctx.tokens;
      const shut = closing(own, def.range[0]);
      let open = shut + 1;
      while (open < def.range[1] && closing(own, open) !== def.range[1]) open++;
      if (!isPunct(own[open], '{')) continue;
      const names = new Map();
      const first = [];
      parts(own, def.range[0], shut).forEach(([a], n) => {
        if (!args[n] || isPunct(own[a], '...')) return;
        const [x, y] = args[n];
        const given = tokens.slice(x, y + 1);
        while (isName(own[a], ['private', 'public', 'readonly'])) a++;
        // { url } given { url: req.body.url }: each name is what was given for it, and is followed on under that.
        const taken = isPunct(own[a], '{') && isPunct(given[0], '{') ? parts(own, a, closing(own, a)) : [];
        if (taken.length && taken.every(([p, q]) => p === q && own[p].type === 'name' && !boundAgain(own, open, def.range[1], own[p].value))) {
          const all = propsOf(given);
          if (taken.every(([p]) => all.has(own[p].value))) { for (const [p] of taken) names.set(own[p].value, { tokens: all.get(own[p].value) }); return; }
        }
        if (isPunct(own[a], '{')) { const like = own[a]; first.push(tok(like, 'name', 'const'), ...own.slice(a, closing(own, a) + 1), tok(like, 'punct', '='), ...given.map((t) => ({ ...t, line: like.line, column: like.column })), tok(like, 'punct', ';')); return; }
        if (own[a]?.type !== 'name') return;
        if (boundAgain(own, open, def.range[1], own[a].value)) return;
        const props = isPunct(given[0], '{') ? propsOf(given) : null;
        names.set(own[a].value, { tokens: given, props });
      });
      const written = (size += args.reduce((n, [a, b]) => n + b - a, 0)) > MOST ? null : rewritten(own, open + 1, def.range[1] - 1, names, req, requestIn(follow, def.ctx, open));
      if (!written || (size += written.length) > MOST) { out[0].r.handler = { ...out[0].r.handler, unread: true }; continue; }
      const body = [...first, ...written];
      const all = [...own.slice(0, open + 1), ...body, ...own.slice(def.range[1])];
      const next = { ...def.ctx, tokens: all, had: new Map(), names: undefined, links: def.ctx.links, classes: undefined, mounted: undefined };
      const to = open + body.length;
      const stage = { ...r, followed: [], stage: true, call: open, handler: { ...r.handler, from: open + 1, to, line: own[def.range[0]].line, res: null } };
      out.push({ ctx: next, r: stage });
      if (depth < FAR) visit({ r: stage, ctx: next, within: follow.classAround(next, open + 1) }, open + 1, to, depth + 1);
    }
  };
  visit({ r: first.r, ctx, within: follow.classAround(ctx, r.handler.from) }, r.handler.from, r.handler.to, 0);
  return out;
}

// How many routes of NestJS a project has, and those with something in them
// that a check cannot see: { routes, left }.
export function nestLeft(root, project) {
  const rows = nestOf(root).routes.filter((r) => (projectOf(root, r.file) ?? '.') === project);
  const left = [];
  for (const [file, own] of Map.groupBy(rows, (r) => r.file)) {
    const read = readNest(root, file, own[0].cls.ctx.tokens, () => jsFiles(root));
    const whole = new Set((read?.routes ?? []).filter((r) => r.handler && !r.handler.unread).map((r) => `${r.method} ${r.path}`));
    left.push(...own.filter((r) => !whole.has(`${r.method} ${r.path}`)));
  }
  const { lost, gaps } = nestOf(root);
  const here = (x) => (projectOf(root, x.file) ?? '.') === project;
  const unmade = lost.filter(here);
  left.push(...unmade);
  return { routes: rows.length + unmade.length, left, gaps: gaps.filter(here) };
}

const ROLE = /staff|admin|role|permi|polic|owner|member|abilit|scope|access|only|can(?=[A-Z])/i;
// Why it cannot be told whether a record is the caller's: what a route runs
// reads who is calling, or something before it asks for a role.
export function asksAbout(stages) {
  const [{ r }] = stages;
  if (r.guard.admin || r.handler.unread) return true;
  if (r.guard.marks.some((w) => ROLE.test(w))) return true;
  return stages.some(({ r: s, ctx }) => {
    const { from, to, req } = s.handler;
    for (let k = from; k <= to; k++) {
      const past = s.followed.find(([a, b]) => a <= k && k <= b);
      if (past) { k = past[1]; continue; }
      if (isName(ctx.tokens[k], req) && dot(ctx.tokens[k + 1]) && isName(ctx.tokens[k + 2], ['user', 'session', 'auth'])) return true;
    }
    return false;
  });
}
