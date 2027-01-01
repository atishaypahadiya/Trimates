// The SameSite of the cookies a project sets, read from all of its code at
// once: for an app whose session cookie is written by hand, or in a helper,
// where which cookie knows the user is not seen from a route.

import { callsIn, expressionEnd } from './follow.js';
import { closing, isName, isPunct, parts } from './js.js';
import { textsOf } from './guards.js';
import { isAside } from './aside.js';

// A cookie that only remembers a choice, or one of a sign-in on its way.
const OTHER = /theme|locale|lang(?:uage)?$|consent|sidebar|state|csrf|xsrf|nonce|verifier|pkce|redirect|return|flash|pref|currency|cart|banner|utm|refer/i;
const WRITTEN = /(?:^|;)\s*samesite\s*=\s*(none|lax|strict)/i;
const ATTRIBUTES = /;\s*(?:path\s*=|httponly\b|max-age\s*=|secure\b)/i;
const ONE = /^\s*(?:httponly|path=.*|max-age=.*)\s*$/i;
const text = (t) => t?.type === 'str' || t?.type === 'tpl';
const isSite = (t) => isName(t, 'sameSite') || t?.type === 'str' && t.value === 'sameSite';

// Libraries that set the session's cookie and give it no SameSite unless told.
const SETS_OWN = /^(?:express-session|cookie-session|@fastify\/(?:session|secure-session)|hono-sessions|koa-session|client-sessions)$/;
// Whether each such library a file brings in is told one: session({ cookie: { sameSite } }).
function ownSite(tokens) {
  const own = tokens.flatMap((t, i) => (t.type !== 'str' || !SETS_OWN.test(t.value) ? [] : [isName(tokens[i - 1], 'from') ? tokens.slice(Math.max(0, i - 12), i - 1).filter((q) => q.type === 'name').map((q) => q.value) : isPunct(tokens[i - 3], '=') ? [tokens[i - 4].value] : []]));
  const calls = callsIn(tokens, 0, tokens.length - 1);
  return own.every((names) => calls.some((c) => (names.includes(c.name) || parts(tokens, ...c.args).some(([a, b]) => a === b && names.includes(tokens[a].value))) && tokens.slice(c.args[0], c.args[1] + 1).some(isSite)));
}

// A host for each customer, or a cookie sent to every host under a domain:
// somebody else's page may then be the same site, which Lax and Strict let by.
const HOST = /headers?\s*(?:\.\s*get\s*)?(?:\.|\(\s*['"`]|\[\s*['"`])(?:x-forwarded-)?host\b|\.hostname\b|\breq(?:uest)?\.host\b/i;
const TENANT = /\.split\(\s*['"`]\.['"`]\s*\)|sub_?domain|tenant|custom_?domain/i;
export const hostPerCustomer = (source) => HOST.test(source) && TENANT.test(source);
export function sharesDomain(follow, project) {
  const had = (follow.sharedDomains ??= new Map());
  if (!had.has(project)) had.set(project, textsOf(follow, project).some(({ file, text: source }) => !isAside(file) && (hostPerCustomer(source) || /cookie/i.test(source) && (/crossSubDomainCookies|;\s*domain\s*=/i.test(source) || /\bdomain['"]?\s*:\s*(?!undefined\b|string\b|null\b)\S/.test(source) || /\bdomain\s*,\s*$|[{,]\s*domain\s*[,}]|\.domain\s*=[^=]/m.test(source)))));
  return had.get(project);
}

// What stands after sameSite: or sameSite =, as a list of 'none', 'lax',
// 'strict', 'absent' and 'open' (not settled here), or null for a type.
function given(tokens, i) {
  let a = i;
  let b = expressionEnd(tokens, a);
  if (tokens.slice(a, b + 1).some((t) => isPunct(t, '|'))) {
    const to = tokens.findIndex((t, k) => k >= a && k < a + 16 && (isPunct(t, '=') || [',', ';', '}', ')'].some((p) => isPunct(t, p))));
    if (!isPunct(tokens[to], '=')) return null;
    a = to + 1;
    b = expressionEnd(tokens, a);
  }
  const value = tokens.slice(a, b + 1);
  if (value.some((t) => isPunct(t, '('))) return ['open'];
  const out = [];
  const asked = value.findIndex((t) => isPunct(t, '?'));
  for (const [k, t] of value.entries()) {
    if (k < asked) continue;
    if (t.type === 'str') out.push(/^(?:none|lax|strict)$/i.test(t.value) ? t.value.toLowerCase() : 'open');
    else if (isName(t, 'true')) out.push('strict');
    else if (isName(t, ['undefined', 'null', 'false'])) out.push('absent');
  }
  // sameSite: options.sameSite hands on what is read where it is written.
  return out.length || value.some(isSite) ? out : ['open'];
}

// { site, file, line }: 'lax' or 'strict' where every cookie the code sets has
// it, 'says lax' or 'says strict' where every SameSite the code writes is that
// and a cookie may be set without one, or null. names: the cookies it was seen
// to set. Only for one of them does the answer hold.
export function cookieSite(follow, project) {
  const had = (follow.cookieSites ??= new Map());
  if (had.has(project)) return had.get(project);
  const seen = new Map();
  let open = false;
  // A helper that takes it as a parameter: a caller may hand it 'none'.
  let taken = false;
  let none = false;
  let handed = false;
  let written = false;
  const names = new Set();
  // 'sid', or a constant that holds it.
  const spelt = (ctx, a, b) => {
    const { tokens } = ctx;
    const def = a === b && tokens[a]?.type === 'name' ? follow.define(ctx, tokens[a].value) : null;
    const t = def?.range ? (def.range[0] === def.range[1] ? def.ctx.tokens[def.range[0]] : null) : a === b ? tokens[a] : null;
    return t?.type === 'str' || t?.type === 'tpl' && !t.holes.length ? t.value : null;
  };
  const note = (what, file, line) => { if (what === 'open') open = true; else if (!seen.has(what)) seen.set(what, { file, line }); };
  for (const { file, text: whole } of textsOf(follow, project)) {
    if (isAside(file) || !/same_?site|cookie/i.test(whole)) continue;
    const ctx = follow.at(file);
    if (!ctx) { open = true; continue; }
    const { tokens } = ctx;
    if (tokens.some((t) => t.type === 'str' && SETS_OWN.test(t.value)) && !ownSite(tokens)) open = true;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (text(t) && !isPunct(tokens[i + 1], ')')) {
        const own = t.value.match(/^([\w.-]+)=/)?.[1] ?? null;
        const hole = t.type === 'tpl' && /^\$\{\}=/.test(t.value) && t.holes[0]?.length === 1 && t.holes[0][0].type === 'name' ? follow.define(ctx, t.holes[0][0].value) : null;
        const name = own ?? (hole?.range ? spelt(hole.ctx, ...hole.range) : null);
        if (name && !OTHER.test(name)) names.add(name);
      }
      if (t.type === 'str' && /^none$/i.test(t.value) && !tokens.slice(Math.max(0, i - 2), i).some((q) => isName(q, 'display'))) none = true;
      if (isSite(t) && !isPunct(tokens[i - 1], '.')) {
        const at = isPunct(tokens[i + 1], '?') && isPunct(tokens[i + 2], ':') ? i + 2 : i + 1;
        const stop = tokens.findIndex((q, k) => k >= at && (k > at + 11 || ['=', ',', ';', ')', '}'].some((p) => isPunct(q, p))));
        if (isPunct(tokens[stop], '=') || [',', '}', ')'].some((p) => isPunct(tokens[at], p))) taken = true;
        if (isPunct(tokens[at], ':') || isPunct(tokens[at], '=')) for (const w of given(tokens, at + 1) ?? []) note(w, file, t.line);
      }
      if (!text(t)) continue;
      const m = t.value.match(WRITTEN);
      if (m) { note(m[1].toLowerCase(), file, t.line); written = true; }
      else if (/samesite\s*=/i.test(t.value)) continue;
      else if (ATTRIBUTES.test(t.value) && /=/.test(t.value.split(';')[0]) && !isName(tokens[i - 2], 'cookie') && !OTHER.test(t.value.split('=')[0]) && !/=\s*;|max-age=0/i.test(t.value)) {
        // `sid=${id}; ${flags(secure)}`: what the hole holds is read where it is written.
        if (/;\s*\$\{\}/.test(t.value)) handed = true; else note('absent', file, t.line);
      }
      else if (ONE.test(t.value)) {
        // ['sid=' + id, 'Path=/', 'HttpOnly'].join('; ')
        let a = i;
        while (a > 0 && !isPunct(tokens[a], '[') && i - a < 60) a--;
        if (isPunct(tokens[a], '[') && closing(tokens, a) > i && !tokens.slice(a, closing(tokens, a)).some((q) => text(q) && /samesite/i.test(q.value))) open = true;
      }
    }
    for (const c of callsIn(tokens, 0, tokens.length - 1)) {
      const first = /^(?:setCookie|setSignedCookie)$/.test(c.name) ? (c.chain.length > 1 ? 0 : 1)
        : c.name === 'cookie' && c.chain.length > 1 || c.name === 'set' && tokens.slice(Math.max(0, c.at - 6), c.at).some((q) => q.type === 'name' && /cookie/i.test(q.value)) || /^serialize(?:Cookie)?$/.test(c.name) && /cookie/i.test(c.chain.join('.')) ? 0 : -1;
      if (first < 0) continue;
      const args = parts(tokens, ...c.args).slice(first);
      const called = args[0] ? tokens.slice(args[0][0], args[0][1] + 1).filter((q) => q.type !== 'punct').map((q) => q.value).join(' ') : '';
      if (!args.length || OTHER.test(called)) continue;
      const name = args[0] ? spelt(ctx, ...args[0]) : null;
      if (name) names.add(name);
      const empty = args[1] && args[1][0] === args[1][1] && text(tokens[args[1][0]]) && !tokens[args[1][0]].value;
      if (empty) continue;
      const opts = args.length === 1 ? args[0] : args[c.name === 'setSignedCookie' ? 3 : 2];
      if (!opts) { if (args.length > 1) note('absent', file, tokens[c.at].line); continue; }
      const all = tokens.slice(opts[0], opts[1] + 1);
      if (all.some(isSite)) continue;
      const made = callsIn(tokens, ...opts).find((q) => q.start === opts[0]);
      const def = all.length === 1 && all[0].type === 'name' ? follow.define(ctx, all[0].value) : made ? follow.target(ctx, made) : null;
      if (def?.range) { if (!def.ctx.tokens.slice(def.range[0], def.range[1] + 1).some(isSite)) open = true; continue; }
      if (isPunct(all[0], '{') && !all.some((q) => isPunct(q, '...'))) note('absent', file, tokens[c.at].line); else open = true;
    }
  }
  if (taken && none || handed && !written) open = true;
  const has = [...seen.keys()];
  const all = has.length > 0 && has.every((w) => w === 'lax' || w === 'strict');
  const site = has.includes('lax') ? 'lax' : 'strict';
  const got = all ? { site: open ? `says ${site}` : site, names, ...seen.get(site) } : null;
  had.set(project, got);
  return got;
}
