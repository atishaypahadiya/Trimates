// The third answer beside "it is held" and "nothing was found": something
// turns requests away before a place, and what for was not judged. It is only
// said. It proves nothing and lowers nothing.
import { refusals } from './app/judge.js';
import { isName, isPunct } from './js.js';
import { answersWith } from './sentences.js';

const THROWN = [[/^Unauthori[sz]ed(?:Exception|Error)$/, 401], [/^Forbidden(?:Exception|Error)$/, 403], [/^BadRequest(?:Exception|Error)?$/, 400], [/^NotFound(?:Exception|Error)$/, 404], [/^TooManyRequests(?:Exception|Error)?$/, 429]];
const say = (file, line, status) => ({ file, line, status, says: `${answersWith(file, line, status)} before that` });
// if (e.status === 403) reads an answer and gives none.
const compared = (t) => ['===', '==', '!==', '!=', '<', '>', '<=', '>='].some((p) => isPunct(t, p)) || isName(t, ['case']);

// On a route that lib/app followed: the nearest before event i, by the first status that is there.
export function refusedBefore(trace, before, statuses) {
  const there = refusals(trace).filter((w) => w.i < before && w.e.file && w.e.line);
  const q = statuses.map((n) => there.findLast((w) => w.status === n)).find(Boolean);
  return q ? say(q.e.file, q.e.line, q.status) : null;
}

// In the older reader: in the code itself up to the place, then in what it
// calls, then in the layers that run before it.
export function refusedIn(follow, ctx, range, statuses, layers = []) {
  const own = follow.reach(ctx, range);
  const at = (body) => {
    const out = [];
    const [from, to] = body.range;
    const all = body.ctx.tokens;
    for (let k = from; k <= to; k++) {
      const t = all[k];
      const status = t.type === 'num' && !compared(all[k - 1]) && !compared(all[k + 1]) ? Number(t.value) : t.type === 'name' && (isName(all[k - 1], ['new']) || isPunct(all[k + 1], '(')) ? THROWN.find(([re]) => re.test(t.value))?.[1] : null;
      if (statuses.includes(status)) out.push(say(body.ctx.file, t.line, status));
    }
    return out;
  };
  for (const list of [[...own.bodies.slice(0, 1)], own.bodies.slice(1), layers.flatMap((l) => l.bodies)]) {
    const there = list.flatMap(at);
    const q = statuses.map((n) => there.findLast((w) => w.status === n)).find(Boolean);
    if (q) return q;
  }
  return null;
}
