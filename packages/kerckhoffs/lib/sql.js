// Reading Postgres SQL without a database or a parser package: a lexer and a
// statement splitter, enough for the migration reader (lib/migrations.js) to
// pick out the statements that decide row-level security. It does not parse
// expressions; it hands them on as token lists.
//
// Lexes, as Postgres does: -- and nested /* */ comments; '...' strings ('' is
// a quote), E'...' strings (backslash escapes); $tag$...$tag$ bodies;
// "quoted" identifiers ("" is a quote, case kept); unquoted words, folded to
// lower case. Statements end at a ; outside all of these.

const WORD_START = /[A-Za-z_\u0080-￿]/;
const WORD = /[A-Za-z0-9_$\u0080-￿]/;

// Tokens: { type, value, line, index }. type is word (lower-cased), ident (a
// quoted identifier, case kept), string (escaped: an E'' string whose
// backslash escapes value does not decode), dollar (a $tag$ body; value is the
// body), number, param ($1), op (operators: one or more of + - * / < > = ~ !
// @ # % ^ & | ` ? and ::) or punct (( ) , ; . [ ]).
export function lex(text) {
  const out = [];
  let i = 0;
  let line = 1;
  const n = text.length;
  const advance = (to) => {
    for (let k = i; k < to; k++) if (text[k] === '\n') line++;
    i = to;
  };
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r' || c === '\f') { advance(i + 1); continue; }
    if (c === '-' && d === '-') { let e = i + 2; while (e < n && text[e] !== '\n' && text[e] !== '\r') e++; advance(e); continue; }
    if (c === '/' && d === '*') {
      let depth = 0;
      let k = i;
      while (k < n) {
        if (text[k] === '/' && text[k + 1] === '*') { depth++; k += 2; continue; }
        if (text[k] === '*' && text[k + 1] === '/') { depth--; k += 2; if (depth === 0) break; continue; }
        k++;
      }
      if (depth !== 0) throw new SqlError('a /* comment is never closed', line);
      advance(k);
      continue;
    }
    const start = { line, index: i };
    if (c === '\'' || ((c === 'E' || c === 'e') && d === '\'')) {
      const escapes = c !== '\'';
      let k = escapes ? i + 2 : i + 1;
      let value = '';
      let escaped = false;
      for (;;) {
        if (k >= n) throw new SqlError('a string is never closed', start.line);
        const ch = text[k];
        if (escapes && ch === '\\') { escaped = true; value += text[k + 1] ?? ''; k += 2; continue; }
        if (ch === '\'') { if (text[k + 1] === '\'') { value += '\''; k += 2; continue; } k++; break; }
        value += ch;
        k++;
      }
      advance(k);
      out.push({ type: 'string', value, ...start, ...(escaped && { escaped }) });
      continue;
    }
    if (c === '"') {
      let k = i + 1;
      let value = '';
      for (;;) {
        if (k >= n) throw new SqlError('a quoted identifier is never closed', start.line);
        if (text[k] === '"') { if (text[k + 1] === '"') { value += '"'; k += 2; continue; } k++; break; }
        value += text[k++];
      }
      advance(k);
      out.push({ type: 'ident', value, ...start });
      continue;
    }
    if (c === '$') {
      if (/[0-9]/.test(d ?? '')) {
        let k = i + 1;
        while (k < n && /[0-9]/.test(text[k])) k++;
        out.push({ type: 'param', value: text.slice(i, k), ...start });
        advance(k);
        continue;
      }
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
      if (m) {
        const tag = m[0];
        const end = text.indexOf(tag, i + tag.length);
        if (end === -1) throw new SqlError(`a ${tag} body is never closed`, start.line);
        out.push({ type: 'dollar', value: text.slice(i + tag.length, end), ...start });
        advance(end + tag.length);
        continue;
      }
    }
    if (WORD_START.test(c)) {
      let k = i + 1;
      while (k < n && WORD.test(text[k])) k++;
      out.push({ type: 'word', value: text.slice(i, k).toLowerCase(), ...start });
      advance(k);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d ?? ''))) {
      const m = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i));
      out.push({ type: 'number', value: m[0], ...start });
      advance(i + m[0].length);
      continue;
    }
    if (c === ':' && d === ':') { out.push({ type: 'op', value: '::', ...start }); advance(i + 2); continue; }
    if ('(),;.[]'.includes(c)) { out.push({ type: 'punct', value: c, ...start }); advance(i + 1); continue; }
    if ('+-*/<>=~!@#%^&|`?:'.includes(c)) {
      let k = i + 1;
      while (k < n && '+-*/<>=~!@#%^&|`?'.includes(text[k]) && !(text[k] === '-' && text[k + 1] === '-') && !(text[k] === '/' && text[k + 1] === '*')) k++;
      out.push({ type: 'op', value: text.slice(i, k), ...start });
      advance(k);
      continue;
    }
    throw new SqlError(`unexpected character ${JSON.stringify(c)}`, line);
  }
  return out;
}

export class SqlError extends Error {
  constructor(message, line) { super(`line ${line}: ${message}`); this.line = line; }
}

// The statements of a SQL text: [{ tokens, line }], line being the first
// token's. Empty statements are dropped.
export function statements(text) {
  const out = [];
  let cur = [];
  for (const t of lex(text)) {
    if (t.type === 'punct' && t.value === ';') {
      if (cur.length) out.push({ tokens: cur, line: cur[0].line });
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length) out.push({ tokens: cur, line: cur[0].line });
  return out;
}

// Tokens back to text, normalised: lower-case words, one space only where two
// words or numbers would otherwise run together. Used to compare expressions
// by shape, so `( select  auth.uid() )` and `(select auth.uid())` are equal.
// SQL as a person would write it, for quoting in a message: a space
// between tokens, none inside a call's or a subscript's brackets, before a
// comma or after a dot or a cast. Never compared: render is for that.
const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'exists', 'any', 'all', 'some', 'select', 'from', 'where', 'when', 'then', 'else', 'case', 'is', 'like', 'ilike', 'between', 'array', 'on', 'as', 'using']);
export function pretty(tokens) {
  let s = '';
  let prev = null;
  for (const t of tokens) {
    const text = t.type === 'string' ? `'${t.value.replaceAll('\'', '\'\'')}'`
      : t.type === 'ident' ? (/^[a-z_][a-z0-9_$]*$/.test(t.value) ? t.value : `"${t.value.replaceAll('"', '""')}"`)
        : t.type === 'dollar' ? `$$${t.value}$$` : t.value;
    const tight = !prev
      || (t.type === 'punct' && [',', ')', ']', '.'].includes(t.value))
      || (prev.type === 'punct' && ['(', '[', '.'].includes(prev.value))
      || (t.type === 'op' && t.value === '::') || (prev.type === 'op' && prev.value === '::')
      || (t.type === 'punct' && t.value === '(' && (prev.type === 'ident' || (prev.type === 'word' && !KEYWORDS.has(prev.value))))
      || (t.type === 'punct' && t.value === '[' && prev.type === 'punct' && prev.value === ')');
    s += (tight ? '' : ' ') + text;
    prev = t;
  }
  return s;
}

export function render(tokens) {
  let s = '';
  let prev = null;
  for (const t of tokens) {
    const text = t.type === 'string' ? `'${t.value.replaceAll('\'', '\'\'')}'`
      : t.type === 'ident' ? (/^[a-z_][a-z0-9_$]*$/.test(t.value) ? t.value : `"${t.value.replaceAll('"', '""')}"`)
        : t.type === 'dollar' ? `$$${t.value}$$` : t.value;
    const wordy = (x) => x && ['word', 'ident', 'number', 'param', 'string'].includes(x.type);
    const closes = (x) => x && x.type === 'punct' && (x.value === ')' || x.value === ']');
    if (prev && (((wordy(prev) || closes(prev)) && wordy(t)) || (prev.type === 'op' && t.type === 'op'))) s += ' ';
    s += text;
    prev = t;
  }
  return s;
}

// A cursor over one statement's tokens, for the recognisers in
// lib/migrations.js.
export class Cursor {
  constructor(tokens) { this.t = tokens; this.i = 0; }
  get done() { return this.i >= this.t.length; }
  peek(k = 0) { return this.t[this.i + k]; }
  // Consumes the given words in order if they all come next.
  words(...ws) {
    for (let k = 0; k < ws.length; k++) {
      const t = this.t[this.i + k];
      if (!t || t.type !== 'word' || t.value !== ws[k]) return false;
    }
    this.i += ws.length;
    return true;
  }
  punct(p) { const t = this.peek(); if (t?.type === 'punct' && t.value === p) { this.i++; return true; } return false; }
  // An identifier: a word or a quoted identifier. Returns its name or null.
  ident() {
    const t = this.peek();
    if (t && (t.type === 'word' || t.type === 'ident')) { this.i++; return t.value; }
    return null;
  }
  // A possibly qualified name: { schema, name } (schema null if unqualified).
  name() {
    const a = this.ident();
    if (a === null) return null;
    if (this.punct('.')) {
      const b = this.ident();
      if (b === null) return null;
      return { schema: a, name: b };
    }
    return { schema: null, name: a };
  }
  // The tokens inside a ( ... ) group that comes next, without the parens.
  group() {
    if (!this.punct('(')) return null;
    let depth = 1;
    const start = this.i;
    while (this.i < this.t.length) {
      const t = this.t[this.i];
      if (t.type === 'punct' && t.value === '(') depth++;
      if (t.type === 'punct' && t.value === ')' && --depth === 0) { this.i++; return this.t.slice(start, this.i - 1); }
      this.i++;
    }
    return null;
  }
  rest() { const r = this.t.slice(this.i); this.i = this.t.length; return r; }
}

// Splits a token list at top-level commas.
export function commaSplit(tokens) {
  const out = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (t.type === 'punct' && t.value === '(') depth++;
    if (t.type === 'punct' && t.value === ')') depth--;
    if (depth === 0 && t.type === 'punct' && t.value === ',') { out.push([]); continue; }
    out[out.length - 1].push(t);
  }
  return out.filter((x) => x.length);
}
