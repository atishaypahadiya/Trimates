// Reading Firebase Security Rules: the rules language that Cloud Firestore
// and Cloud Storage share, the expressions Realtime Database rules hold in
// JSON, and that JSON itself.
//
// The rules language [S60][S61]:
//
//   rules_version = '2';
//   service cloud.firestore {
//     match /databases/{database}/documents {
//       function isOwner(uid) { let me = request.auth.uid; return me == uid; }
//       match /users/{userId} { allow read, write: if isOwner(userId); }
//       match /{document=**} { allow read: if false; }
//     }
//   }
//
// parseRules reads it into { version, services: [{ name, body }] }, where a
// body is { matches, allows, functions } and each match has its path
// segments ({ kind: 'lit' | 'var' | 'rec', value | name }) and a body of
// its own. Every node keeps its line and column, and an allow its span in
// the text, so a fix can replace it. Expressions are CEL as the rules use
// it: || && ! ?: == != < <= > >= in is + - * / %, member, index and call,
// lists, maps, strings, numbers, and path literals (/databases/$(database)/
// documents/users/$(uid)). A syntax error throws a Plain error naming the
// line and column and what was expected, never the text found.
//
// Realtime Database rules are JSON [S62]; firebase-tools reads firebase.json
// with comments allowed (cjson), and comments are accepted in rules files
// too. stripComments blanks comments out, keeping every position, and
// parseJson reads the result keeping the line and column of every key and
// value. An expression in a .read or .write string is read by parseExpr in
// 'database' mode, which adds === and !== and /regex/ literals.

import { Plain } from './isolate.js';

export class RulesSyntax extends Plain {}

const METHODS = new Set(['read', 'write', 'get', 'list', 'create', 'update', 'delete']);
const TYPES = new Set(['bool', 'bytes', 'constraint', 'duration', 'float', 'int', 'latlng', 'list', 'number', 'map', 'map_diff', 'path', 'set', 'string', 'timestamp']);
const LITERAL_SEGMENT = /[A-Za-z0-9_\-.~%@+:]/;

function lineStarts(text) {
  const out = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) out.push(i + 1);
  return out;
}

class Reader {
  constructor(text, { mode = 'rules', base = null } = {}) {
    this.s = text;
    this.i = 0;
    this.mode = mode;
    this.starts = lineStarts(text);
    // For an expression inside a JSON string: where the string starts, so
    // errors point into the file.
    this.base = base;
  }

  pos(i = this.i) {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.starts[mid] <= i) lo = mid; else hi = mid - 1; }
    const p = { line: lo + 1, column: i - this.starts[lo] + 1, start: i };
    return this.base ? { line: this.base.line, column: this.base.column + 1 + i, start: this.base.start + 1 + i } : p;
  }

  fail(what, at = this.i) {
    const { line, column } = this.pos(at);
    throw new RulesSyntax(`line ${line}, column ${column}: expected ${what}`);
  }

  skip() {
    for (;;) {
      while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
      if (this.s.startsWith('//', this.i)) { const n = this.s.indexOf('\n', this.i); this.i = n === -1 ? this.s.length : n; continue; }
      if (this.s.startsWith('/*', this.i)) {
        const n = this.s.indexOf('*/', this.i + 2);
        if (n === -1) this.fail('the end of a comment');
        this.i = n + 2;
        continue;
      }
      return;
    }
  }

  eof() { this.skip(); return this.i >= this.s.length; }
  peek(str) { this.skip(); return this.s.startsWith(str, this.i); }
  eat(str) { if (this.peek(str)) { this.i += str.length; return true; } return false; }
  expect(str, what = `"${str}"`) { if (!this.eat(str)) this.fail(what); }

  // An operator that is not the start of a longer one.
  op(str, not = []) {
    if (!this.peek(str)) return false;
    if (not.some((x) => this.s.startsWith(x, this.i))) return false;
    this.i += str.length;
    return true;
  }

  ident() {
    this.skip();
    const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(this.s.slice(this.i, this.i + 256));
    if (!m) return null;
    if (this.mode !== 'database' && m[0].includes('$')) return null;
    this.i += m[0].length;
    return m[0];
  }

  keyword(k) {
    this.skip();
    if (!this.s.startsWith(k, this.i) || /[A-Za-z0-9_$]/.test(this.s[this.i + k.length] ?? '')) return false;
    this.i += k.length;
    return true;
  }

  // ---- The rules file ----

  file() {
    let version = '1';
    let versionAt = null;
    const services = [];
    const functions = [];
    while (!this.eof()) {
      const at = this.pos();
      if (this.keyword('rules_version')) {
        this.expect('=');
        const v = this.string();
        if (v === null) this.fail('a version string');
        version = v;
        versionAt = at;
        this.eat(';');
      } else if (this.keyword('service')) {
        const name = this.dotted();
        this.expect('{');
        services.push({ name, ...at, body: this.block() });
      } else if (this.keyword('function')) {
        functions.push(this.func(at));
      } else {
        this.fail('rules_version, service or the end of the file');
      }
    }
    return { version, versionAt, services, functions };
  }

  dotted() {
    const parts = [this.ident()];
    if (!parts[0]) this.fail('a service name');
    while (this.eat('.')) { const p = this.ident(); if (!p) this.fail('a service name'); parts.push(p); }
    return parts.join('.');
  }

  block() {
    const body = { matches: [], allows: [], functions: [] };
    for (;;) {
      if (this.eat('}')) return body;
      if (this.eof()) this.fail('"}"');
      this.skip();
      const at = this.pos();
      if (this.keyword('match')) {
        const path = this.matchPath();
        this.expect('{');
        body.matches.push({ path, ...at, body: this.block() });
      } else if (this.keyword('allow')) {
        body.allows.push(this.allow(at));
      } else if (this.keyword('function')) {
        body.functions.push(this.func(at));
      } else {
        this.fail('match, allow, function or "}"');
      }
    }
  }

  matchPath() {
    this.skip();
    const segments = [];
    if (this.s[this.i] !== '/') this.fail('a path starting with /');
    while (this.s[this.i] === '/') {
      this.i++;
      if (this.s[this.i] === '{') {
        this.i++;
        const m = /^([A-Za-z_][A-Za-z0-9_]*)(=\*\*)?\}/.exec(this.s.slice(this.i, this.i + 256));
        if (!m) this.fail('a wildcard, {name} or {name=**}');
        this.i += m[0].length;
        segments.push(m[2] ? { kind: 'rec', name: m[1] } : { kind: 'var', name: m[1] });
      } else {
        const from = this.i;
        while (this.i < this.s.length && LITERAL_SEGMENT.test(this.s[this.i])) this.i++;
        if (this.i === from) this.fail('a path segment');
        segments.push({ kind: 'lit', value: this.s.slice(from, this.i) });
      }
    }
    return segments;
  }

  allow(at) {
    const methods = [];
    do {
      const m = this.ident();
      if (!m || !METHODS.has(m)) this.fail('a method: read, write, get, list, create, update or delete');
      methods.push(m);
    } while (this.eat(','));
    let cond = null;
    let condAt = null;
    if (this.eat(':')) {
      if (!this.keyword('if')) this.fail('"if"');
      this.skip();
      condAt = this.i;
      cond = this.expr();
    }
    const condEnd = this.i;
    this.eat(';');
    return { methods, cond, ...at, end: this.i, cond_: cond ? { start: condAt, end: condEnd } : null };
  }

  func(at) {
    const name = this.ident();
    if (!name) this.fail('a function name');
    this.expect('(');
    const params = [];
    if (!this.eat(')')) {
      do { const p = this.ident(); if (!p) this.fail('a parameter name'); params.push(p); } while (this.eat(','));
      this.expect(')');
    }
    this.expect('{');
    const lets = [];
    while (this.keyword('let')) {
      const n = this.ident();
      if (!n) this.fail('a name after let');
      this.expect('=');
      lets.push({ name: n, expr: this.expr() });
      this.eat(';');
    }
    if (!this.keyword('return')) this.fail('let or return');
    const ret = this.expr();
    this.eat(';');
    this.expect('}');
    return { name, params, lets, ret, ...at };
  }

  // ---- Expressions ----

  expr() {
    const c = this.or();
    if (this.op('?')) {
      const a = this.expr();
      this.expect(':');
      const b = this.expr();
      return { t: 'cond', c, a, b };
    }
    return c;
  }

  or() {
    let l = this.and();
    while (this.op('||')) l = { t: 'bin', op: '||', l, r: this.and() };
    return l;
  }

  and() {
    let l = this.rel();
    while (this.op('&&')) l = { t: 'bin', op: '&&', l, r: this.rel() };
    return l;
  }

  rel() {
    let l = this.add();
    for (;;) {
      let op = null;
      if (this.mode === 'database' && this.op('===')) op = '==';
      else if (this.mode === 'database' && this.op('!==')) op = '!=';
      else if (this.op('==')) op = '==';
      else if (this.op('!=')) op = '!=';
      else if (this.op('<=')) op = '<=';
      else if (this.op('>=')) op = '>=';
      else if (this.op('<')) op = '<';
      else if (this.op('>')) op = '>';
      else if (this.keyword('in')) op = 'in';
      else if (this.keyword('is')) {
        const type = this.ident();
        if (!type || !TYPES.has(type)) this.fail('a type name');
        l = { t: 'is', e: l, type };
        continue;
      }
      if (!op) return l;
      l = { t: 'bin', op, l, r: this.add() };
    }
  }

  add() {
    let l = this.mul();
    for (;;) {
      if (this.op('+')) l = { t: 'bin', op: '+', l, r: this.mul() };
      else if (this.op('-')) l = { t: 'bin', op: '-', l, r: this.mul() };
      else return l;
    }
  }

  mul() {
    let l = this.unary();
    for (;;) {
      if (this.op('*')) l = { t: 'bin', op: '*', l, r: this.unary() };
      else if (this.op('/', ['//', '/*'])) l = { t: 'bin', op: '/', l, r: this.unary() };
      else if (this.op('%')) l = { t: 'bin', op: '%', l, r: this.unary() };
      else return l;
    }
  }

  unary() {
    if (this.op('!', ['!='])) return { t: 'un', op: '!', e: this.unary() };
    if (this.op('-')) return { t: 'un', op: '-', e: this.unary() };
    return this.postfix();
  }

  postfix() {
    let e = this.primary();
    for (;;) {
      if (this.op('.')) {
        const name = this.ident();
        if (!name) this.fail('a field or method name');
        e = { t: 'member', obj: e, name };
      } else if (this.op('[')) {
        const idx = this.expr();
        this.expect(']');
        e = { t: 'index', obj: e, idx };
      } else if (this.peek('(') && (e.t === 'id' || e.t === 'member')) {
        this.i++;
        e = { t: 'call', fn: e, args: this.list(')') };
      } else {
        return e;
      }
    }
  }

  list(close) {
    const items = [];
    if (this.eat(close)) return items;
    do { if (this.peek(close)) break; items.push(this.expr()); } while (this.eat(','));
    this.expect(close);
    return items;
  }

  string() {
    this.skip();
    const q = this.s[this.i];
    if (q !== "'" && q !== '"') return null;
    let out = '';
    this.i++;
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined || c === '\n') this.fail('the end of a string');
      this.i++;
      if (c === q) return out;
      if (c === '\\') {
        const e = this.s[this.i++];
        out += { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '/': '/' }[e] ?? e;
      } else {
        out += c;
      }
    }
  }

  primary() {
    this.skip();
    const c = this.s[this.i];
    if (c === '(') { this.i++; const e = this.expr(); this.expect(')'); return e; }
    if (c === '[') { this.i++; return { t: 'list', items: this.list(']') }; }
    if (c === '{') {
      this.i++;
      const entries = [];
      if (!this.eat('}')) {
        do {
          if (this.peek('}')) break;
          const k = this.expr();
          this.expect(':');
          entries.push([k, this.expr()]);
        } while (this.eat(','));
        this.expect('}');
      }
      return { t: 'map', entries };
    }
    if (c === "'" || c === '"') return { t: 'lit', v: this.string() };
    if (c !== undefined && /[0-9]/.test(c)) {
      const m = /^(?:0x[0-9A-Fa-f]+|[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)u?/.exec(this.s.slice(this.i, this.i + 64));
      this.i += m[0].length;
      return { t: 'lit', v: Number(m[0].replace(/u$/, '')) };
    }
    if (c === '/') return this.mode === 'database' ? this.regex() : this.pathLiteral();
    const at = this.i;
    const name = this.ident();
    if (name === null) this.fail('an expression');
    if (name === 'true') return { t: 'lit', v: true };
    if (name === 'false') return { t: 'lit', v: false };
    if (name === 'null') return { t: 'lit', v: null };
    return { t: 'id', name, at };
  }

  // /databases/$(database)/documents/users/$(request.auth.uid), or with a
  // database named in parentheses, /databases/(default)/documents/..., as
  // Storage rules write it to read Firestore [S60].
  pathLiteral() {
    const parts = [];
    while (this.s[this.i] === '/') {
      this.i++;
      if (this.s.startsWith('$(', this.i)) {
        this.i += 2;
        parts.push(this.expr());
        this.expect(')');
      } else if (this.s[this.i] === '(') {
        const m = /^\(([A-Za-z0-9_\-]+)\)/.exec(this.s.slice(this.i, this.i + 128));
        if (!m) this.fail('a database name in parentheses, such as (default)');
        this.i += m[0].length;
        parts.push(m[0]);
      } else {
        const from = this.i;
        while (this.i < this.s.length && LITERAL_SEGMENT.test(this.s[this.i])) this.i++;
        if (this.i === from) this.fail('a path segment');
        parts.push(this.s.slice(from, this.i));
      }
    }
    return { t: 'path', parts };
  }

  // /pattern/flags in a Realtime Database expression.
  regex() {
    this.i++;
    let src = '';
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined || c === '\n') this.fail('the end of a regular expression');
      this.i++;
      if (c === '/') break;
      if (c === '\\') { src += c + (this.s[this.i++] ?? ''); continue; }
      src += c;
    }
    const m = /^[a-z]*/.exec(this.s.slice(this.i, this.i + 8));
    this.i += m[0].length;
    return { t: 'regex', src, flags: m[0] };
  }
}

// A rules file: { version, versionAt, services, functions }.
export function parseRules(text) {
  return new Reader(text).file();
}

// One expression, the whole of text. mode 'database' for a Realtime
// Database rule; base is the place of the string holding it, for errors.
export function parseExpr(text, { mode = 'rules', base = null } = {}) {
  const r = new Reader(text, { mode, base });
  const e = r.expr();
  if (!r.eof()) r.fail('the end of the expression');
  return e;
}

// ---- JSON, with positions ----

// Comments blanked to spaces (newlines kept), strings left alone, so every
// position in the result is the position in the file.
export function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (text.startsWith('//', i)) {
      let j = text.indexOf('\n', i);
      if (j === -1) j = text.length;
      out += ' '.repeat(j - i);
      i = j;
    } else if (text.startsWith('/*', i)) {
      let j = text.indexOf('*/', i + 2);
      j = j === -1 ? text.length : j + 2;
      out += text.slice(i, j).replace(/[^\n]/g, ' ');
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

// JSON read into nodes: { type: 'object', entries: [{ key, at, value }] },
// { type: 'array', items }, { type: 'string' | 'number' | 'boolean' |
// 'null', value }, each with line, column, start and end. Errors throw a
// Plain error with the line and column.
export function parseJson(text) {
  const r = new Reader(text, { mode: 'json' });
  const value = () => {
    r.skip();
    const at = r.pos();
    const c = r.s[r.i];
    if (c === '{') {
      r.i++;
      const entries = [];
      if (!r.eat('}')) {
        do {
          r.skip();
          const kat = r.pos();
          if (r.s[r.i] !== '"') r.fail('a key in double quotes');
          const key = r.string();
          r.expect(':');
          entries.push({ key, at: kat, value: value() });
        } while (r.eat(','));
        r.expect('}', '"," or "}"');
      }
      return { type: 'object', entries, ...at, end: r.i };
    }
    if (c === '[') {
      r.i++;
      const items = [];
      if (!r.eat(']')) {
        do { items.push(value()); } while (r.eat(','));
        r.expect(']', '"," or "]"');
      }
      return { type: 'array', items, ...at, end: r.i };
    }
    if (c === '"') { const v = r.string(); return { type: 'string', value: v, ...at, end: r.i }; }
    const m = /^(?:-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null)/.exec(r.s.slice(r.i, r.i + 64));
    if (!m) r.fail('a JSON value');
    r.i += m[0].length;
    if (m[0] === 'true' || m[0] === 'false') return { type: 'boolean', value: m[0] === 'true', ...at, end: r.i };
    if (m[0] === 'null') return { type: 'null', value: null, ...at, end: r.i };
    return { type: 'number', value: Number(m[0]), ...at, end: r.i };
  };
  const v = value();
  if (!r.eof()) r.fail('the end of the file');
  return v;
}

// A JSON node as a plain value.
export function plain(node) {
  if (node.type === 'object') return Object.fromEntries(node.entries.map((e) => [e.key, plain(e.value)]));
  if (node.type === 'array') return node.items.map(plain);
  return node.value;
}

// The text of a match path, as written.
export const pathText = (segments) => segments.map((s) => (s.kind === 'lit' ? `/${s.value}` : s.kind === 'var' ? `/{${s.name}}` : `/{${s.name}=**}`)).join('');
