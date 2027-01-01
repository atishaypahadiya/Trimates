// The requests a route sends to an address that is neither written in the code
// nor set where the app runs, in an app that is read from its tokens. Where the
// route also reads stored records, the address may be one that somebody saved:
// whether it is was not followed, and a check that says nothing of it would be
// taken for one that found nothing wrong.

import { boundTo } from './guards.js';
import { callsIn } from './follow.js';
import { closing, isName, isPunct, parts } from './js.js';

const READS = /^(?:find\w*|select\w*|query\w*|execute|get(?:One|Many|RawOne|RawMany)|all|first|aggregate|scan)$/;
const STORE = /prisma|repo(?:sitory|s)?$|repositor|^(?:db|database|knex|orm|em|trx|tx|manager|supabase|mongo|redis|pool|sql)$|model$|entityManager|dataSource|database/i;
const SET = /^(?:env|config\w*|settings|options|opts|environment)$|config(?:uration|service)?$/i;
const CLIENT = /fetch|http|axios/i;
const NO_CLIENT = /exception|error|status|adapter|server/i;
const HOST_WRITTEN = /^[a-z][a-z0-9+.-]*:\/\/[^/${}]+(?:[/?#]|$)/i;
const STEPS = 12;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');

// Whether an address is one of the app's own: false where that was not seen.
function ours(reach, at, [a, b], depth = 0) {
  const { tokens } = at.ctx;
  while (a <= b && (isName(tokens[a], ['await', 'new']) || isPunct(tokens[a], '('))) a++;
  const t = tokens[a];
  if (!t || depth > STEPS) return false;
  if (t.type === 'str') return true;
  if (t.type === 'tpl') return !t.value.startsWith('${}') && HOST_WRITTEN.test(t.value.split('${}')[0]) || !t.holes?.length || t.value.startsWith('${}') && ours(reach, { ctx: { ...at.ctx, tokens: t.holes[0] }, range: at.range, out: at, at: a }, [0, t.holes[0].length - 1], depth + 1);
  if (t.type !== 'name') return false;
  // new URL(path, base), String(url)
  if (isName(t, ['URL', 'String', 'encodeURI']) && isPunct(tokens[a + 1], '(')) { const all = parts(tokens, a + 1, closing(tokens, a + 1)); return all.length > 0 && ours(reach, at, all.at(-1), depth + 1); }
  const chain = [t.value];
  for (let k = a + 1; k < b && dot(tokens[k]) && tokens[k + 1]?.type === 'name'; k += 2) chain.push(tokens[k + 1].value);
  if (chain[0] === 'this' && !isPunct(tokens[a + chain.length * 2 - 1], '(') || chain.some((n) => SET.test(n) || /^[A-Z][A-Z\d_]+$/.test(n))) return true;
  const home = at.out ?? at;
  const near = at.out ? at.at : a;
  const bound = boundTo(home.ctx, home.range[0], near, t.value);
  if (bound) return ours(reach, home, bound, depth + 1);
  const given = parameter(home, t.value);
  if (given) {
    const calls = reach.bodies.flatMap((body) => callsIn(body.ctx.tokens, ...body.range).filter((c) => c.name === given.fn && c.args && !(body.ctx === home.ctx && c.at === given.at)).map((c) => ({ body, c })));
    return calls.length > 0 && calls.every(({ body, c }) => {
      const all = parts(body.ctx.tokens, ...c.args);
      const arg = all[given.n];
      if (!arg) return false;
      if (!given.key) return ours(reach, body, arg, depth + 1);
      if (!isPunct(body.ctx.tokens[arg[0]], '{')) return false;
      const prop = parts(body.ctx.tokens, arg[0], closing(body.ctx.tokens, arg[0])).find(([p]) => isName(body.ctx.tokens[p], given.key));
      return !!prop && ours(reach, body, prop[0] === prop[1] ? prop : [prop[0] + 2, prop[1]], depth + 1);
    });
  }
  // A constant of the file.
  const top = home.ctx.tokens.findIndex((q, k, l) => isName(q, t.value) && isName(l[k - 1], 'const') && isPunct(l[k + 1], '='));
  return top >= 0 && top < home.range[0] && ours(reach, { ctx: home.ctx, range: [0, top] }, [top + 2, home.ctx.tokens.length - 1], depth + 1);
}

// Which parameter of the function around it a name is: { fn, at, n, key }.
function parameter({ ctx, range }, name) {
  const { tokens } = ctx;
  const open = range[0];
  if (!isPunct(tokens[open], '(')) return null;
  const fn = tokens.slice(Math.max(0, open - 4), open).filter((t) => t.type === 'name' && !isName(t, ['async', 'function'])).at(-1)?.value;
  if (!fn) return null;
  for (const [n, [a, b]] of parts(tokens, open, closing(tokens, open)).entries()) {
    if (isPunct(tokens[a], '{')) { const at = parts(tokens, a, closing(tokens, a)).find(([p, q]) => isName(tokens[p], name) && p === q || isPunct(tokens[p + 1], ':') && isName(tokens[p + 2], name)); if (at) return { fn, at: open - 1, n, key: tokens[at[0]].value }; continue; }
    for (let k = a; k <= b && !isPunct(tokens[k], ':') && !isPunct(tokens[k], '='); k++) if (isName(tokens[k], name)) return { fn, at: open - 1, n, key: null };
  }
  return null;
}

// Where a route sends a request to an address that was not traced, and reads
// stored records on the way: { ctx, at }, or null.
export function untracedAddress(reach, outbound) {
  const reads = reach.bodies.some(({ ctx, range }) => callsIn(ctx.tokens, ...range).some((c) => READS.test(c.name) && c.chain.slice(0, -1).some((n) => STORE.test(n ?? ''))));
  if (!reads) return null;
  for (const body of reach.bodies) {
    const { tokens } = body.ctx;
    const sent = outbound(tokens, ...body.range).map((c) => ({ at: c.at, arg: c.arg }));
    for (const c of callsIn(tokens, ...body.range)) {
      const owner = c.chain.slice(0, -1).filter(Boolean).at(-1) ?? '';
      if (!/^(?:fetch|get|post|put|patch|head|request)$/.test(c.name) || !CLIENT.test(owner) || NO_CLIENT.test(owner) || sent.some((s) => s.at <= c.at && c.at <= s.arg[1])) continue;
      const [arg] = parts(tokens, ...c.args);
      if (!arg) continue;
      const url = isPunct(tokens[arg[0]], '{') ? parts(tokens, arg[0], closing(tokens, arg[0])).find(([p]) => isName(tokens[p], ['url', 'uri', 'href'])) : arg;
      if (url) sent.push({ at: c.at, arg: url === arg || url[0] === url[1] ? url : [url[0] + 2, url[1]] });
    }
    const lost = sent.find(({ arg }) => !ours(reach, body, arg));
    if (lost) return { ctx: body.ctx, at: lost.at };
  }
  return null;
}
