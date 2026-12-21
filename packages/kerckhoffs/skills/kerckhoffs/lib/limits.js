// Rate limiters in a project's code: where they are defined, whether they
// are used, what they are keyed on, and whether a route runs one.
//   - defined: const NAME = rateLimit({...}) / slowDown / expressRateLimit
//     (middleware), or new RateLimiterMemory / RateLimiterRedis / ... /
//     Ratelimit({...}) (rate-limiter-flexible, @upstash/ratelimit:
//     consumed in the handler);
//   - used: NAME appears in the project outside its declaration and
//     import / export lines;
//   - keyed on: a middleware's keyGenerator, or the argument of
//     NAME.consume(...) / NAME.limit(...), with names bound in the handler
//     followed one step;
//   - a route runs one when its middleware (its own, or app.use before it)
//     is a defined limiter or is named for one (limit, throttle, slowDown),
//     or its handler calls .consume / .limit on a limiter, or a function
//     named for one.

import { isName, isPunct, closing, parts } from './js.js';

export const LIMIT_NAME = /limit|throttle|slowdown|slow_down/i;
const MIDDLEWARE = /^(?:rateLimit|RateLimit|slowDown|expressRateLimit|expressSlowDown)$/;
const CONSUMER = /^(?:RateLimiterMemory|RateLimiterRedis|RateLimiterPostgres|RateLimiterMongo|RateLimiterMySQL|RateLimiterCluster|RateLimiterUnion|Ratelimit)$/;
// Headers a client can set: keying a limit on one lets it pick a fresh key.
export const SPOOFABLE = /^(?:x-forwarded-for|x-real-ip|forwarded|true-client-ip|x-client-ip|cf-connecting-ip|fastly-client-ip|x-cluster-client-ip)$/i;

// Limiter definitions in one file: [{ name, file, line, column, kind, at, key: [a, b] | null }].
export function definitionsIn(file, tokens) {
  const out = [];
  for (let i = 0; i + 4 < tokens.length; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name') continue;
    // const limiter: Ratelimit = new Ratelimit(...): past a type annotation.
    let eq = i + 2;
    if (isPunct(tokens[eq], ':')) while (eq < tokens.length && !isPunct(tokens[eq], '=') && !isPunct(tokens[eq], ';')) eq++;
    if (!isPunct(tokens[eq], '=')) continue;
    let c = eq + 1;
    if (isName(tokens[c], 'new')) c++;
    const f = tokens[c];
    if (f?.type !== 'name' || !isPunct(tokens[c + 1], '(')) continue;
    const kind = MIDDLEWARE.test(f.value) ? 'middleware' : CONSUMER.test(f.value) ? 'consumer' : null;
    if (!kind) continue;
    let key = null;
    const close = closing(tokens, c + 1);
    const obj = close > 0 ? parts(tokens, c + 1, close).find(([a]) => isPunct(tokens[a], '{')) : null;
    if (obj && kind === 'middleware') {
      const inner = parts(tokens, obj[0], closing(tokens, obj[0])).find(([a]) => isName(tokens[a], 'keyGenerator'));
      if (inner) key = [inner[0] + 2, inner[1]];
    }
    out.push({ name: tokens[i + 1].value, file, line: tokens[i + 1].line, column: tokens[i + 1].column, kind, at: i + 1, key });
  }
  return out;
}

// Whether NAME is used in a file's tokens beyond its declaration and
// import / export lines.
export function usedIn(name, text, tokens) {
  const lines = text.split('\n');
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type !== 'name' || t.value !== name) continue;
    if (isName(tokens[k - 1], ['const', 'let', 'var']) || isPunct(tokens[k - 1], '.')) continue;
    if (/^\s*(?:import\b|export\s*\{)/.test(lines[t.line - 1] ?? '')) continue;
    return true;
  }
  return false;
}

// Calls in from..to that consume a limit: [{ at, arg: [a, b] | null, name }].
export function consumesIn(tokens, from, to, limiterNames) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const dotted = isPunct(tokens[i - 1], '.');
    const owner = dotted ? tokens[i - 2] : null;
    const onLimiter = dotted && owner?.type === 'name' && (limiterNames.has(owner.value) || LIMIT_NAME.test(owner.value)) && ['consume', 'limit', 'penalty', 'get'].includes(t.value);
    const named = !dotted && LIMIT_NAME.test(t.value) && !/^(?:limit|Math)$/.test(t.value);
    if (!onLimiter && !named) continue;
    const close = closing(tokens, i + 1);
    const args = close > 0 ? parts(tokens, i + 1, close) : [];
    out.push({ at: i, arg: args[0] ?? null, name: dotted ? `${owner.value}.${t.value}` : t.value });
  }
  return out;
}

// Header names a token range reads: req.headers['x'], req.headers.x,
// req.get('x'), req.header('x'), headers.get('x').
export function headersRead(tokens, a, b) {
  const out = [];
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (isName(t, 'headers') && isPunct(tokens[k + 1], '[') && tokens[k + 2]?.type === 'str') out.push({ name: tokens[k + 2].value, at: k });
    else if (isName(t, 'headers') && isPunct(tokens[k + 1], '.') && tokens[k + 2]?.type === 'name' && tokens[k + 3]?.value !== '(') out.push({ name: tokens[k + 2].value.replace(/_/g, '-'), at: k });
    else if (isName(t, ['get', 'header']) && isPunct(tokens[k - 1], '.') && isPunct(tokens[k + 1], '(') && tokens[k + 2]?.type === 'str') out.push({ name: tokens[k + 2].value, at: k });
  }
  return out;
}

// Names bound in from..to whose initializer reads a spoofable header:
// Map(name → token index of the read).
export function spoofedNames(tokens, from, to) {
  const out = new Map();
  for (let i = from; i <= to; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name' || !isPunct(tokens[i + 2], '=')) continue;
    let end = i + 3;
    let depth = 0;
    for (; end <= to; end++) {
      const t = tokens[end];
      if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
      else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { if (depth === 0) break; depth--; } else if (depth === 0 && isPunct(t, ';')) break;
      if (depth === 0 && t.line !== tokens[i].line && !isPunct(tokens[end - 1], '?.') && t.type === 'name' && isName(tokens[end - 1], ['const', 'let', 'var'])) break;
    }
    const read = headersRead(tokens, i + 3, end - 1).find((h) => SPOOFABLE.test(h.name));
    if (read) out.set(tokens[i + 1].value, read.at);
  }
  return out;
}
