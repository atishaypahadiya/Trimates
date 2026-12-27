// A guard that a setting of the environment can turn off: if (SKIP_AUTH) return.

import { fact, meetAll, reaches, union } from './values.js';

const sent = reaches((v) => v.k === 'x' && !!v.src && !v.verified);
// What is read from a store the environment names (env.DB, env.COUNTS.get(key)) is no setting.
export const ofEnv = (v) => { let at = v; while (at?.k === 'x' && !at.env && (at.recv || at.op && at.deps?.length)) { if (at.call && !TIDIES.test(at.name ?? '')) return false; at = at.recv ?? at.deps[0]; } return !!at?.env; };
const TIDIES = /^(?:trim|toLowerCase|toUpperCase|toString|split|includes|startsWith|endsWith|replace|filter|map|parse|safeParse)$/;
export const opposite = (key) => key.replace(/:(true|false)$/, (_, t) => (t === 'true' ? ':false' : ':true'));
export const setUp = (f) => {
  const sides = (f.eq ?? (f.v ? [f.v] : [])).filter((v) => v && v.k !== 'c');
  if (f.is || !sides.length || !sides.every((v) => v.k === 'x' && !sent(v) && (ofEnv(v) || v.unknown))) return null;
  return /^\w+$/.test(sides[0].name ?? '') && sides[0].name !== 'argument' ? sides[0].name : 'a setting';
};
// SKIP_AUTH === 'true': nothing until somebody sets it. REQUIRE_AUTH !== 'true'
// is the other way round, and so is what production is set to.
// NODE_ENV is always something: that it is set turns nothing on.
export const turnedOn = (f) => !!f.t && !!setUp(f) && (!!f.eq || !/(?:^|_)env(?:ironment)?$/i.test(f.v?.name ?? '')) && (f.eq ? f.eq.some((v) => v.k === 'c' && (v.v === true || typeof v.v === 'string' && !/^(?:|prod(?:uction)?|false|0|no|off)$/i.test(v.v))) : f.v?.k === 'x' && !f.v.op && !/^(?:!|not$)/.test(f.v.name ?? ''));

// What a way shows that the way past the guard does not. The way past is left
// out of what is judged, and stays known: a guard that is only among these is
// one that can be off.
export const marked = (by, off, on) => fact({ is: 'switch', key: by.key, gained: new Set([...on].filter((f) => !off.has?.(f.key)).map((f) => f.key)), why: `the check of who is calling is there only as ${setUp(by)} says, which is set where it runs` });

// if (SKIP_AUTH) return; ...the check: what holds after it is what the check
// shows, for that is how the app runs until somebody sets it. Where the other
// way shows nothing (if (DEBUG) ...), both count.
export const byDefault = (ways) => {
  if (ways.length < 2 || !ways.some((w) => [...w.facts].some(turnedOn))) return ways;
  const got = ways.map((w) => [...w.facts].filter((f) => !ways.every((q) => q === w || q.facts.has?.(f.key))));
  const on = got.map((g, i) => g.find((f) => turnedOn(f) && got.some((h, j) => j !== i && h.length > 1 && h.some((q) => q.key === opposite(f.key)))));
  const kept = ways.filter((w, i) => !on[i]);
  if (!kept.length || kept.length === ways.length) return ways;
  const i = on.findIndex(Boolean);
  const mark = marked(on[i], ways[i].facts, kept.flatMap((w) => [...w.facts]));
  return kept.map((w) => ({ ...w, facts: union(w.facts, [mark]) }));
};
