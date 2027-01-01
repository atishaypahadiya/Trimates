// Whether the Origin that code sends back was first compared, whole, with
// origins it names: read from the conditions that stand before the answer and
// the functions of the same file they ask.
//
// echoed() says 'exact' only where every part that asks about the Origin was
// read and understood and no other Origin gets through; 'loose' where one test
// passes a look-alike; 'unread' for all else that asks; 'none' where nothing
// asks.

import { boundAt, isFn, pathTo, some } from './bindings.js';
import { whole } from './app/origin.js';

const LOOSE = /^(?:includes|startsWith|endsWith|indexOf|match|search)$/;
const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized|Await)/.test(n.type) ? bare(n.expression ?? n.argument) : n);
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const prop = (n) => (!isMember(n) ? null : n.computed ? (n.property.type === 'StringLiteral' ? n.property.value : null) : n.property.name ?? null);
const isOrigin = (s) => typeof s === 'string' && s.toLowerCase() === 'origin';
const nothing = (n) => n?.type === 'NullLiteral' || n?.type === 'Identifier' && n.name === 'undefined' || n?.type === 'StringLiteral' && !n.value;
const leaves = (n) => /^(?:Return|Throw)Statement$/.test(n?.type ?? '') || n?.type === 'BlockStatement' && leaves(n.body.at(-1));

// string[], readonly string[], Set<string>: what a parameter says it is.
const isList = (t) => t?.type === 'TSArrayType' || t?.type === 'TSTypeOperator' && isList(t.typeAnnotation) || t?.type === 'TSTypeReference' && /^(?:Readonly)?(?:Array|Set)$/.test(t.typeName?.name ?? '');

class Reading {
  constructor(program, given = null) { this.program = program; this.given = given; this.loose = null; this.unread = false; this.asked = false; this.depth = 0; }

  // 'direct' for all of the Origin, 'derived' for a part or a rewriting, or null.
  kind(node, deep = 0) {
    const n = bare(node);
    if (!n || deep > 12) return null;
    const next = (k) => this.kind(k, deep + 1);
    if (n.type === 'Identifier') {
      const b = boundAt(this.program, n.start, n.name);
      if (!b) return this.given?.has(n.name) ? 'derived' : null;
      const passed = this.given?.get(b.id);
      if (passed) return passed;
      if (b.kind === 'param' || !b.node.init) return null;
      const from = next(b.node.init);
      return from && b.id.type !== 'Identifier' ? 'derived' : from;
    }
    if (isMember(n)) {
      if (isOrigin(prop(n)) && prop(bare(n.object)) === 'headers') return 'direct';
      return next(n.object) ? 'derived' : null;
    }
    if (isCall(n)) {
      const callee = bare(n.callee);
      if (['get', 'header'].includes(prop(callee)) && isOrigin(n.arguments[0]?.value)) return 'direct';
      if (isMember(callee)) return next(callee.object) ? 'derived' : null;
      return /^(?:String|decodeURIComponent|URL)$/.test(callee.name ?? '') && n.arguments.some(next) ? 'derived' : null;
    }
    if (n.type === 'NewExpression') return n.arguments.some(next) ? 'derived' : null;
    if (n.type === 'LogicalExpression' && n.operator !== '&&' && next(n.left)) return nothing(bare(n.right)) ? next(n.left) : 'derived';
    // typeof o === 'string' ? o : '', o ? o : '': nothing is left out but that there is none.
    if (n.type === 'ConditionalExpression' && nothing(bare(n.alternate))) {
      const test = bare(n.test);
      const typed = test.type === 'BinaryExpression' && /^===?$/.test(test.operator) && test.left.type === 'UnaryExpression' && test.left.operator === 'typeof' && test.right.value === 'string' ? bare(test.left.argument) : null;
      const same = (q) => next(q) === 'direct' && q.type === bare(n.consequent).type && (q.type !== 'Identifier' || q.name === bare(n.consequent).name);
      return next(n.consequent) && (same(typed ?? test) ? next(n.consequent) : 'derived');
    }
    if (n.type === 'TemplateLiteral' || n.type === 'BinaryExpression' && n.operator === '+') return some(n, (k) => k !== n && !!next(k)) ? 'derived' : null;
    return null;
  }
  mentions(n) { return some(n, (k) => ['Identifier', 'MemberExpression', 'OptionalMemberExpression', 'CallExpression', 'OptionalCallExpression'].includes(k.type) && !!this.kind(k)); }

  // What it says that an expression came out as `want`:
  //   'safe'  the Origin is one that is named, or there is none
  //   'open'  nothing
  holds(node, want) {
    const n = bare(node);
    if (n.type === 'UnaryExpression' && n.operator === '!') return this.holds(n.argument, !want);
    if (n.type === 'LogicalExpression' && n.operator !== '??') {
      const both = [this.holds(n.left, want), this.holds(n.right, want)];
      return ((n.operator === '&&') === want ? both.includes('safe') : both.every((q) => q === 'safe')) ? 'safe' : 'open';
    }
    if (n.type === 'BooleanLiteral') return n.value === want ? 'open' : 'safe';
    if (nothing(n)) return want ? 'safe' : 'open';
    const kind = this.kind(n);
    // The Origin itself: there is one, or there is none.
    if (kind === 'direct') return want ? 'open' : 'safe';
    if (n.type === 'Identifier') {
      const b = boundAt(this.program, n.start, n.name);
      if (b?.kind === 'const' && b.id.type === 'Identifier' && b.node.init && !isFn(bare(b.node.init)) && this.depth < 6) { this.depth++; const q = this.holds(b.node.init, want); this.depth--; return q; }
      return 'open';
    }
    if (n.type === 'BinaryExpression') {
      const [l, r] = [bare(n.left), bare(n.right)];
      const equal = /^===?$/.test(n.operator);
      if (equal || /^!==?$/.test(n.operator)) {
        const on = this.kind(l) ? [this.kind(l), r] : this.kind(r) ? [this.kind(r), l] : null;
        const kindIs = [l, r].some((q) => q.type === 'UnaryExpression' && q.operator === 'typeof');
        if (kindIs) return 'open';
        if (on && nothing(on[1])) return equal === want ? 'safe' : 'open';
        if (on) {
          const text = on[1].type === 'StringLiteral' ? on[1].value : this.fixed(on[1]);
          if (on[0] === 'direct' && text && text !== 'null') { this.asked = true; return equal === want ? 'safe' : 'open'; }
          return this.miss();
        }
      }
      return this.mentions(n) ? this.miss() : 'open';
    }
    if (isCall(n)) return this.call(n, want);
    return this.mentions(n) ? this.miss() : 'open';
  }
  miss() { this.unread = true; return 'open'; }
  passes(want) { this.asked = true; return want ? 'safe' : 'open'; }

  fixed(n) {
    const b = n.type === 'Identifier' ? boundAt(this.program, n.start, n.name) : null;
    const init = b?.kind === 'const' && b.id.type === 'Identifier' ? bare(b.node.init) : null;
    return init?.type === 'StringLiteral' ? init.value : null;
  }
  pattern(node) {
    const n = bare(node);
    if (n.type === 'RegExpLiteral') return n.pattern;
    const b = n.type === 'Identifier' ? boundAt(this.program, n.start, n.name) : null;
    const init = b?.kind === 'const' && b.id.type === 'Identifier' ? bare(b.node.init) : null;
    return init?.type === 'RegExpLiteral' ? init.pattern : null;
  }

  call(n, want) {
    const callee = bare(n.callee);
    const name = prop(callee);
    const about = n.arguments.map((a) => this.kind(a));
    if (isMember(callee)) {
      const on = this.kind(callee.object);
      if (on && name === 'startsWith' && on === 'direct' && /^[a-z][\w+.-]*:\/\/[^/:]+[:/]$/i.test(n.arguments[0]?.value ?? '')) return this.passes(want);
      if (on && LOOSE.test(name ?? '')) { this.loose ??= name; return 'open'; }
      if (['has', 'includes'].includes(name) && n.arguments.length === 1 && about[0] === 'direct' && !this.oneText(callee.object)) return this.passes(want);
      if (name === 'test' && about[0]) {
        const re = this.pattern(callee.object);
        if (re !== null && !(/^\^/.test(re) && /\$$/.test(re))) { this.loose ??= 'test'; return 'open'; }
        if (re !== null && whole(re) && about[0] === 'direct') return this.passes(want);
      }
    }
    if (callee.type === 'Identifier' && about.some(Boolean)) {
      if (callee.name === 'Boolean') return this.holds(n.arguments[0], want);
      const b = boundAt(this.program, callee.start, callee.name);
      const fn = b?.kind === 'fn' ? b.node : b?.kind === 'const' && b.id.type === 'Identifier' ? bare(b.node.init) : null;
      if (!isFn(fn) || fn.async || fn.generator || this.depth > 5 || n.arguments.some((a) => a.type === 'SpreadElement')) return this.miss();
      const outer = this.given;
      const given = new Map(outer ?? []);
      for (const [i, k] of about.entries()) if (k) { const p = fn.params[i]?.type === 'AssignmentPattern' ? fn.params[i].left : fn.params[i]; if (p?.type !== 'Identifier') return this.miss(); given.set(fn.params[i], k); }
      this.given = given;
      this.depth++;
      const safe = this.body(fn);
      this.depth--;
      this.given = outer;
      if (!safe) return this.miss();
      return want ? 'safe' : 'open';
    }
    return this.mentions(n) ? this.miss() : 'open';
  }

  // 'https://a.example,https://b.example'.includes(origin) finds a part of one.
  oneText(node) {
    const n = bare(node);
    if (n.type === 'StringLiteral' || n.type === 'TemplateLiteral') return true;
    if (isMember(n) && prop(bare(n.object)) === 'env') return true;
    if (n.type === 'LogicalExpression') return this.oneText(n.left) || this.oneText(n.right);
    const b = n.type === 'Identifier' ? boundAt(this.program, n.start, n.name) : null;
    if (b && b.kind !== 'const') return b.kind !== 'import' && !isList(b.id.typeAnnotation?.typeAnnotation);
    return !!b?.node.init && b.id.type === 'Identifier' && !isFn(bare(b.node.init)) && this.oneText(b.node.init);
  }

  // Whether a function gives back something true only for an Origin that is named.
  body(fn) {
    if (fn.body.type !== 'BlockStatement') return this.holds(fn.body, true) === 'safe';
    let shut = false;
    let all = true;
    for (const s of fn.body.body) {
      if (/^(?:VariableDeclaration|TS\w+Declaration|EmptyStatement)$/.test(s.type)) continue;
      if (s.type === 'ReturnStatement') { if (!s.argument) return all; const q = this.holds(s.argument, true); return all && (shut || q === 'safe'); }
      const then = s.type === 'IfStatement' && !s.alternate ? (s.consequent.type === 'BlockStatement' && s.consequent.body.length === 1 ? s.consequent.body[0] : s.consequent) : null;
      if (then?.type !== 'ReturnStatement') { this.miss(); return false; }
      const given = this.holds(s.test, true);
      if (then.argument && this.holds(then.argument, true) !== 'safe' && given !== 'safe' && !shut) all = false;
      if (this.holds(s.test, false) === 'safe') shut = true;
    }
    return all;
  }
}

// Of the header set at an offset of a program, given the node of its value.
export function echoed(program, at) {
  const r = new Reading(program);
  const path = pathTo(program, at);
  const call = path.findLast((n) => isCall(n) && n.arguments.length > 1 && n.arguments[0].type === 'StringLiteral');
  if (!call) return { said: 'unread' };
  let safe = false;
  const sure = (test, want) => { if (r.holds(test, want) === 'safe') safe = true; };
  // const allowed = LIST.has(origin) ? origin : LIST[0]
  const sent = (node, deep = 0) => {
    const n = bare(node);
    if (n.type === 'ConditionalExpression') {
      for (const [side, want] of [[n.consequent, true], [n.alternate, false]]) if (r.kind(side)) sure(n.test, want);
      if (r.kind(n.consequent) && r.kind(n.alternate)) { safe = false; r.miss(); }
      return;
    }
    const b = n.type === 'Identifier' && deep < 4 ? boundAt(program, n.start, n.name) : null;
    if (b?.node?.init && b.id.type === 'Identifier') sent(b.node.init, deep + 1);
    else if (!r.kind(n)) { if (isCall(n) && bare(n.callee).type === 'Identifier') r.asks = bare(n.callee).name; r.miss(); }
  };
  // The caller of echoed() saw the header in the name: as a parameter it is all of it.
  const own = bare(call.arguments[1]);
  const taken = own?.type === 'Identifier' ? boundAt(program, own.start, own.name) : null;
  if (taken?.kind === 'param' && taken.id.type === 'Identifier') r.given = new Map([[taken.id, 'direct']]);
  sent(call.arguments[1]);
  for (let i = 0; i + 1 < path.length; i++) {
    const [n, next] = [path[i], path[i + 1]];
    if (n.type === 'IfStatement' && next !== n.test) sure(n.test, next === n.consequent);
    if (Array.isArray(n.body)) for (const s of n.body.slice(0, Math.max(0, n.body.indexOf(next)))) if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent)) sure(s.test, false);
  }
  // Every other condition that asks about it, whatever it decides.
  const around = path.findLast(isFn) ?? program;
  some(around, (n) => { if (['IfStatement', 'ConditionalExpression'].includes(n.type)) r.holds(n.test, true); else if (isCall(n) && isMember(bare(n.callee)) && LOOSE.test(prop(bare(n.callee)) ?? '') && r.kind(bare(n.callee).object)) r.call(n, true); return false; });
  return r.loose ? { said: 'loose', how: r.loose } : safe && !r.unread ? { said: 'exact' } : { said: safe || r.unread || r.asked ? 'unread' : 'none', asks: r.asks };
}
