// Says what ran out first, from what the app measured of itself in the step
// that bent and in the last one that held, and whose line it is. Where no one
// thing stands out it says so.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';

// Shares above which a resource counts as used up, set before the first run on
// the exam apps and not from it.
export const FULL = { loop: 0.9, heap: 0.85, collecting: 0.3, waiting: 0.5, room: 0.8 };
// One place is named only where it is well ahead of the next.
const LEADS = { share: 0.4, times: 1.5 };
const leader = (list, of) => {
  const all = list.map((x) => ({ x, n: of(x) })).filter((q) => q.n > 0).sort((a, b) => b.n - a.n);
  const total = all.reduce((s, q) => s + q.n, 0);
  return all.length && all[0].n / total >= LEADS.share && (all.length < 2 || all[0].n >= all[1].n * LEADS.times) ? all[0].x : null;
};

// Calls by the app's nearest line. A helper that several places go through is
// nobody's wall: the place that called it is.
export function bySite(sites, kind) {
  const mine = sites.filter((s) => s.kind === kind && s.at.length);
  const key = (f) => `${f.file}:${f.line}`;
  const callers = new Map();
  for (const s of mine) { const k = key(s.at[0]); if (!callers.has(k)) callers.set(k, new Set()); if (s.at[1]) callers.get(k).add(key(s.at[1])); }
  const out = new Map();
  for (const s of mine) {
    const at = callers.get(key(s.at[0])).size > 1 && s.at[1] ? s.at[1] : s.at[0];
    if (!out.has(key(at))) out.set(key(at), { file: at.file, line: at.line, pool: s.pool ?? null, through: at === s.at[0] ? null : s.at[0], count: 0, totalMs: 0, waitMs: 0, queryMs: 0 });
    const o = out.get(key(at));
    for (const k of ['count', 'totalMs', 'waitMs', 'queryMs']) o[k] += s[k];
  }
  return [...out.values()];
}

const mean = (s) => (s?.count ? s.totalMs / s.count : 0);

// The one requests waited for, where an app has several.
const fullPool = (m) => m.pools.reduce((a, b) => ((b.waiting ?? 0) > (a.waiting ?? 0) ? b : a));

export function whatRanOut(bad, good = null) {
  const m = bad.seen ?? null;
  if (bad.died && /heap out of memory|Allocation failed/i.test(bad.output ?? '')) return { resource: 'memory', because: 'the process ran out of memory and died' };
  if (!m) return { resource: null, because: bad.died ? 'the process died, and not of memory' : 'the app could not be asked what it was doing' };
  const heap = m.memory.usedBytes / m.memory.limitBytes;
  const collecting = m.memory.gcMs / m.loop.ms;
  if (heap >= FULL.heap || collecting >= FULL.collecting && m.memory.usedBytes > 1.5 * (good?.seen?.memory.usedBytes ?? 0)) return { resource: 'memory', because: `the heap was ${Math.round(100 * heap)}% full, and collecting took ${Math.round(100 * collecting)}% of the time` };
  if (m.loop.busy >= FULL.loop) return { resource: 'event loop', because: `the main thread was busy ${Math.round(100 * m.loop.busy)}% of the time` };
  const waiting = m.waits.samples ? m.waits.waiting / m.waits.samples : 0;
  const holds = bySite(m.sites, 'hold');
  const held = holds.reduce((s, h) => s + h.totalMs, 0);
  const asking = holds.reduce((s, h) => s + h.queryMs, 0);
  const top = leader(bySite(m.sites, 'query'), (q) => q.totalMs);
  const before = top && good?.seen ? bySite(good.seen.sites, 'query').find((q) => q.file === top.file && q.line === top.line) : null;
  const slowed = before && mean(before) ? mean(top) / mean(before) : null;
  if (waiting >= FULL.waiting && m.loop.busy < FULL.room) {
    if (held && asking / held < 0.5) return { resource: 'pool', because: `requests waited for a connection ${Math.round(100 * waiting)}% of the time, while the ones held were querying only ${Math.round(100 * asking / held)}% of theirs` };
    // Every connection is querying: too few of them, or a database that is at
    // its limit? The same rate with more connections tells (settle).
    return { resource: null, ask: 'pool', most: fullPool(m).max, waiting, meanMs: mean(top), because: 'every connection was busy querying' };
  } else if (slowed >= 2 && m.loop.busy < FULL.room) return { resource: 'database', because: `its main query took ${slowed.toFixed(1)} times what it took at the last rate that held` };
  return { resource: null, because: 'no one thing had run out' };
}

// The step the climb ended on can lie at the very edge, where nothing is
// clear yet. Then those that bent before it are asked, and only where all that
// say something say the same.
export function verdictOf(steps, wall, good = null) {
  const first = { verdict: whatRanOut(wall, good), step: wall };
  if (first.verdict.resource || first.verdict.ask || wall.died) return first;
  const told = steps.filter((s) => s.bent && s !== wall && !s.died).map((step) => ({ step, verdict: whatRanOut(step, good) })).filter(({ verdict: v }) => v.resource || v.ask);
  return new Set(told.map(({ verdict: v }) => v.resource ?? v.ask)).size === 1 ? told.reduce((a, b) => (b.step.rate <= a.step.rate ? b : a)) : first;
}

// What was closest to full in a step that held: no wall, and worth knowing.
const NEAR = 0.5;
export function fullest(held, root) {
  const m = held.seen;
  const [top] = [['event loop', m.loop.busy], ['memory', m.memory.usedBytes / m.memory.limitBytes], ['pool', m.waits.samples ? m.waits.busy / m.waits.samples : 0]].sort((a, b) => b[1] - a[1]);
  if (top[1] < NEAR) return null;
  return { resource: top[0], share: top[1], ...whoseLine(root, { resource: top[0] }, held) };
}

// pg's own default. A pool that has as many and is full of queries is not
// small: its queries take long.
const USUAL_POOL = 10;

// What the same rate did with a larger pool.
export function settle(verdict, wide, times) {
  const share = `requests waited for a connection ${Math.round(100 * verdict.waiting)}% of the time, and a query took ${Math.round(verdict.meanMs)} ms`;
  if (wide.bent) return { resource: 'database', because: `${share}; ${times} times as many connections did not help` };
  if (verdict.most >= USUAL_POOL) return { resource: 'database', because: `${share}, which kept all ${verdict.most} connections busy; ${times} times as many carried this rate, with more queries at once on the database` };
  return { resource: 'pool', small: true, because: `${share}; it has ${verdict.most} connection${verdict.most === 1 ? '' : 's'}, and with ${times} times as many the same rate held` };
}

// ---- The line.
const trees = new Map();
function tree(root, file) {
  const at = join(root, file);
  if (!trees.has(at)) trees.set(at, ts.createSourceFile(at, readFileSync(at, 'utf8'), ts.ScriptTarget.Latest, true));
  return trees.get(at);
}
const lineOf = (src, n) => src.getLineAndCharacterOfPosition(n.getStart()).line + 1;
function functionAt(src, { from, column }) {
  const pos = src.getPositionOfLineAndCharacter(from - 1, Math.max(0, column - 1));
  let best = null;
  const walk = (n) => { if (pos < n.pos || pos > n.end) return; if (ts.isFunctionLike(n) && n.body) best = n; ts.forEachChild(n, walk); };
  walk(src);
  return best;
}
const inside = (fn, f) => { const out = []; const walk = (n) => { if (f(n)) out.push(n); ts.forEachChild(n, (k) => { if (!ts.isFunctionLike(k) || k === fn) walk(k); }); }; if (fn) ts.forEachChild(fn, walk); return out; };
const lastName = (e) => (ts.isPropertyAccessExpression(e) ? e.name.text : ts.isIdentifier(e) ? e.text : null);

// The profile names what was called and not the line of the call: that is read
// from the function it was called in, and only where it is called there once.
function callLine(root, p) {
  if (p.line) return p.line;
  const src = tree(root, p.file);
  const name = p.call.split(' ').at(-1).split('.').at(-1);
  const calls = inside(functionAt(src, p), (n) => (ts.isCallExpression(n) || ts.isNewExpression(n)) && lastName(n.expression) === name);
  return calls.length === 1 ? lineOf(src, calls[0]) : null;
}
// What a function keeps: the one place in it that puts something into what
// outlives the call.
function keepLine(root, p) {
  const src = tree(root, p.file);
  // What a callback makes is often kept by the function it is written in.
  for (let fn = functionAt(src, p); fn; fn = ts.findAncestor(fn.parent, (n) => ts.isFunctionLike(n) && !!n.body)) { const line = keptBy(src, fn); if (line) return line; }
  return null;
}
function keptBy(src, fn) {
  const own = new Set();
  const names = (n) => { if (ts.isIdentifier(n)) own.add(n.text); else n.elements?.forEach((e) => e.name && names(e.name)); };
  for (const q of fn.parameters) names(q.name);
  for (const d of inside(fn, ts.isVariableDeclaration)) names(d.name);
  const rootName = (e) => { let at = e; while (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at) || ts.isCallExpression(at)) at = at.expression; return at.kind === ts.SyntaxKind.ThisKeyword ? 'this' : ts.isIdentifier(at) ? at.text : null; };
  const outlives = (e) => { const n = rootName(e); return !!n && !own.has(n); };
  const keeps = inside(fn, (n) => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['push', 'set', 'add', 'unshift'].includes(n.expression.name.text) && outlives(n.expression.expression)
    || ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isElementAccessExpression(n.left) && outlives(n.left));
  return keeps.length === 1 ? lineOf(src, keeps[0]) : null;
}

const KEEPS = ['push', 'set', 'add', 'unshift'];
const TIMERS = ['setTimeout', 'setInterval'];
const uses = (n, names) => { if (ts.isIdentifier(n)) return names.has(n.text); if (ts.isPropertyAccessExpression(n)) return false; let yes = false; ts.forEachChild(n, (k) => { yes ||= uses(k, names); }); return yes; };
const within = (n, one) => { if (n === one) return true; let yes = false; ts.forEachChild(n, (k) => { yes ||= within(k, one); }); return yes; };

// The function a plain call goes to, here or in a file of the app beside it.
function calleeOf(root, file, name) {
  const src = tree(root, file);
  let found = null;
  let from = null;
  for (const s of src.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === name && s.body) found = s;
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer && ts.isFunctionLike(d.initializer)) found = d.initializer;
    if (ts.isImportDeclaration(s) && s.moduleSpecifier.text.startsWith('.') && s.importClause?.namedBindings?.elements) for (const e of s.importClause.namedBindings.elements) if (e.name.text === name) from = { to: posix.join(posix.dirname(file), s.moduleSpecifier.text), name: (e.propertyName ?? e.name).text };
  }
  if (found) return { file, fn: found };
  if (!from) return null;
  const at = [from.to, `${from.to}.js`, `${from.to}.ts`, from.to.replace(/\.js$/, '.ts')].find((f) => existsSync(join(root, f)) && /\.[cm]?[jt]s$/.test(f));
  return at ? calleeOf(root, at, from.name) : null;
}

// Where a function puts something that outlives it: the values are those the
// names hold and what the given call returns, also inside an object made of them.
function keptIn(root, file, fn, names, call, depth = 0) {
  const src = tree(root, file);
  const holds = (n) => uses(n, names) || !!call && within(n, call);
  const vars = inside(fn, (n) => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && !!n.initializer);
  const whole = (n) => (ts.isObjectLiteralExpression(n) ? n.properties.some((p) => (ts.isShorthandPropertyAssignment(p) ? names.has(p.name.text) : ts.isPropertyAssignment(p) && whole(p.initializer))) : ts.isArrayLiteralExpression(n) ? n.elements.some(whole) : ts.isAwaitExpression(n) || ts.isParenthesizedExpression(n) ? whole(n.expression) : ts.isIdentifier(n) ? names.has(n.text) : n === call);
  for (let grew = true; grew;) { grew = false; for (const d of vars) if (!names.has(d.name.text) && whole(d.initializer)) { names.add(d.name.text); grew = true; } }
  const own = new Set([...fn.parameters.map((p) => p.name.getText()), ...inside(fn, ts.isVariableDeclaration).map((d) => d.name.getText())]);
  const base = (e) => { let at = e; while (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at)) at = at.expression; return ts.isIdentifier(at) ? !own.has(at.text) : at.kind === ts.SyntaxKind.ThisKeyword; };
  const out = [];
  for (const n of inside(fn, (k) => ts.isCallExpression(k) || ts.isBinaryExpression(k))) {
    if (ts.isBinaryExpression(n)) { if (n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isElementAccessExpression(n.left) && base(n.left) && whole(n.right)) out.push(`${file}:${lineOf(src, n)}`); continue; }
    const to = n.expression;
    if (ts.isPropertyAccessExpression(to) && KEEPS.includes(to.name.text) && base(to.expression) && n.arguments.some(whole)) out.push(`${file}:${lineOf(src, n)}`);
    else if (ts.isIdentifier(to) && TIMERS.includes(to.text) && n.arguments.some(holds)) out.push(`${file}:${lineOf(src, n)}`);
    else if (ts.isIdentifier(to) && depth < 3) {
      const i = n.arguments.findIndex(whole);
      const k = i < 0 ? null : calleeOf(root, file, to.text);
      const param = k?.fn.parameters[i]?.name;
      if (param && ts.isIdentifier(param)) out.push(...keptIn(root, k.file, k.fn, new Set([param.text]), null, depth + 1));
    }
  }
  return out;
}

// The function that made what is kept often only gives it back: the ones that
// called it are read for where it goes. One place, or none is named.
function keptBeyond(root, p) {
  let callee = p.name;
  for (const f of p.via ?? []) {
    const fn = functionAt(tree(root, f.file), f);
    const calls = fn && callee ? inside(fn, (n) => ts.isCallExpression(n) && lastName(n.expression) === callee) : [];
    const places = new Set(calls.flatMap((c) => keptIn(root, f.file, fn, new Set(), c)));
    if (places.size) return places.size === 1 ? [...places][0] : null;
    callee = f.name;
  }
  return null;
}

export function whoseLine(root, verdict, bad, good = null) {
  const m = bad.seen ?? (bad.heap && verdict.resource === 'memory' ? { memory: bad.heap } : good?.seen);
  const none = (why) => ({ line: null, why });
  if (!verdict.resource || !m) return none('nothing was measured that names one');
  const say = (at, line) => (line ? { line: `${at.file}:${line}`, through: at.through ? `${at.through.file}:${at.through.line}` : null } : none(`it is in ${at.name || 'a function'} at ${at.file}:${at.from}, and which line of it was not told apart`));
  if (verdict.resource === 'event loop') { const p = leader(m.loop.cpu.places, (q) => q.ms); return p ? say(p, callLine(root, p)) : none('the time was spread over several places'); }
  if (verdict.resource === 'memory') { const p = leader(m.memory.kept.places, (q) => q.bytes); if (!p) return none('what is kept was made in several places'); const own = keepLine(root, p); if (own) return say(p, own); const k = keptBeyond(root, p); return k ? { line: k, through: null } : say(p, null); }
  if (verdict.resource === 'database') { const q = leader(bySite(m.sites, 'query'), (s) => s.totalMs); return q ? say(q, q.line) : none('the time was spread over several queries'); }
  if (verdict.small) { const p = fullPool(m).at[0]; return p ? { ...say(p, p.line), pool: `${p.file}:${p.line}` } : none('the pool was not made in code of the app'); }
  const h = leader(bySite(m.sites, 'hold'), (s) => s.totalMs - s.queryMs);
  return h ? { ...say(h, h.line), pool: h.pool && `${h.pool.file}:${h.pool.line}` } : none('several places held connections for as long');
}
