// A reader for the subset of YAML 1.2 that configuration files use [S98]:
// block and flow mappings and sequences, plain, single- and double-quoted
// scalars, literal and folded block scalars, comments, anchors, aliases and
// merge keys (<<). Compose files read it here; workflow files are meant to.
//
// Scalars are never converted: every one stays a string, with whether it was
// quoted, so `on:` stays a key and `no` stays "no". A key or value is kept
// with its line, so a finding can point at it.
//
// Anything outside the subset is an error with its line, and the caller
// reports that file as not read: tags (!!str), directives (%YAML),
// complex keys (?), more than one document, a tab in indentation, an alias to
// an anchor not defined before it, a duplicate key. An error's message is
// fixed text, never what the file holds, so it can go in a report.
//
// A caller may allow the two tags Compose documents for override files
// [S100], with their documented meaning: !reset sets the attribute to its
// default, so the value it is given stands for nothing (an empty node, with
// the value under reset, since it is still written in the file); !override
// replaces where Compose would merge, which
// within one file is the value itself. Any other tag is still an error.
//
// parse(text, { tags }) -> { value, error }. A node is
//   { kind: 'scalar', value, quoted, line, empty? }
//   { kind: 'seq', items, line }
//   { kind: 'map', entries: [{ key, quoted, line, value, merged? }], line }

// Bounds that keep a hostile file from costing more than a large honest one:
// nesting, and the nodes that aliases add when expanded (a file of nested
// aliases, the "billion laughs", expands exponentially).
export const MAX_DEPTH = 64;
export const MAX_EXPANDED = 10000;

class YamlError extends Error {
  constructor(line, reason) { super(reason); this.line = line; }
}

const BLANK = /^\s*(?:#.*)?$/;
const MARKER = /^(?:---|\.\.\.)(?:\s|$)/;
const ESCAPES = { 0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: ' ', P: ' ' };
const HEX = { x: 2, u: 4, U: 8 };
const scalar = (value, line, quoted = false) => ({ kind: 'scalar', value, quoted, line });
const empty = (line) => ({ kind: 'scalar', value: '', quoted: false, line, empty: true });
const space = (c) => c === ' ' || c === '\t';
// Where a comment starts in s (a # at the start or after a space), or -1.
const commentAt = (s) => { const m = s.match(/(?:^|[ \t])#/); return m ? m.index + (m[0].length - 1) : -1; };

class Reader {
  constructor(text, tags) {
    this.tags = new Set(tags);
    this.lines = text.replace(/^﻿/, '').split(/\r?\n/);
    this.ln = 0;
    this.anchors = new Map();
    this.expanded = 0;
    this.sizes = new WeakMap();
  }

  fail(reason, ln = this.ln) { throw new YamlError(ln + 1, reason); }

  // A line's indentation; -1 for a document marker, which ends every block.
  indent(ln) {
    const line = this.lines[ln];
    if (MARKER.test(line)) return -1;
    const n = line.match(/^ */)[0].length;
    if (line[n] === '\t' && !BLANK.test(line)) this.fail('a tab in indentation', ln);
    return n;
  }

  skipBlank() { while (this.ln < this.lines.length && BLANK.test(this.lines[this.ln]) && !MARKER.test(this.lines[this.ln])) this.ln++; }

  // The rest of line ln from col must be empty or a comment.
  endOfLine(ln, col, what) {
    if (!BLANK.test(this.lines[ln].slice(col))) this.fail(`text after ${what}`, ln);
    this.ln = ln + 1;
  }

  document() {
    this.skipBlank();
    if (this.ln >= this.lines.length) return empty(1);
    if (this.lines[this.ln].startsWith('%')) this.fail('a directive (%YAML or %TAG)');
    let value;
    if (/^---(?:\s|$)/.test(this.lines[this.ln])) {
      const start = this.ln;
      const col = 3 + this.lines[start].slice(3).match(/^[ \t]*/)[0].length;
      if (BLANK.test(this.lines[start].slice(3))) { this.ln++; value = null; } else value = this.node(start, col, -1, 0, { inline: true });
    }
    if (!value) {
      this.skipBlank();
      value = this.ln >= this.lines.length || MARKER.test(this.lines[this.ln]) ? empty(this.ln + 1) : this.node(this.ln, this.indent(this.ln), -1, 0, {});
    }
    this.skipBlank();
    if (this.ln < this.lines.length) {
      if (/^\.\.\.(?:\s|$)/.test(this.lines[this.ln])) {
        this.ln++;
        this.skipBlank();
        if (this.ln < this.lines.length) this.fail('more than one document');
      } else if (/^---(?:\s|$)/.test(this.lines[this.ln])) this.fail('more than one document');
      else this.fail('a line indented where no key or item fits');
    }
    return value;
  }

  // The node that starts at (ln, col). parent is the indentation of the
  // collection it belongs to. inline: it follows "key:" on the same line,
  // where no block collection may start. value: it is a mapping's value, so a
  // block sequence on the next lines may sit at the key's own indentation.
  node(ln, col, parent, depth, { inline = false, value = inline, props = 0 } = {}) {
    const line = this.lines[ln];
    const c = line[col];
    // YAML gives a node one anchor and one tag at most.
    if ((c === '!' || c === '&') && props >= 2) this.fail('more than one anchor or tag on a node', ln);
    if (c === '!') {
      const m = line.slice(col).match(/^!([a-z]+)(?=\s|$)/);
      if (!m || !this.tags.has(m[1])) this.fail('a tag (!)', ln);
      let at = col + m[0].length;
      while (space(line[at])) at++;
      let target;
      if (BLANK.test(line.slice(at))) { this.ln = ln + 1; target = this.nextLine(parent, depth, { value, props: props + 1 }); } else {
        if (this.key(ln, at)) this.fail('a tag on a key', ln);
        target = this.node(ln, at, parent, depth, { inline, value, props: props + 1 });
      }
      return this.tagged(m[1], target, ln);
    }
    if (c === '&') {
      const m = line.slice(col).match(/^&([^\s,[\]{}]+)/);
      if (!m) this.fail('an anchor with no name', ln);
      let at = col + m[0].length;
      while (space(line[at])) at++;
      let target;
      if (BLANK.test(line.slice(at))) { this.ln = ln + 1; target = this.nextLine(parent, depth, { value, props: props + 1 }); } else {
        if (this.key(ln, at)) this.fail('an anchor on a key', ln);
        target = this.node(ln, at, parent, depth, { inline, value, props: props + 1 });
      }
      this.anchors.set(m[1], target);
      return target;
    }
    if (c === '*') {
      const m = line.slice(col).match(/^\*([^\s,[\]{}]+)/);
      if (!m) this.fail('an alias with no name', ln);
      const rest = line.slice(col + m[0].length);
      if (/^\s*:(?:\s|$)/.test(rest)) this.fail('an alias as a key', ln);
      const target = this.alias(m[1], ln);
      this.endOfLine(ln, col + m[0].length, 'an alias');
      return target;
    }
    if (c === '?' && (line.length === col + 1 || space(line[col + 1]))) this.fail('a complex key (?)', ln);
    if (c === '[' || c === '{') {
      this.flowAt = { ln, i: col };
      this.flowOpened = ln;
      const v = this.flow(depth + 1);
      const { ln: eln, i } = this.flowAt;
      if (/^\s*:(?:\s|$)/.test(this.lines[eln].slice(i))) this.fail('a flow collection as a key', eln);
      this.endOfLine(eln, i, 'a flow collection');
      return v;
    }
    if (c === '|' || c === '>') return this.blockScalar(ln, col, parent);
    if (c === '-' && (line.length === col + 1 || space(line[col + 1]))) {
      if (inline) this.fail('a block sequence on the same line as its key', ln);
      return this.seq(ln, col, depth + 1);
    }
    if (this.key(ln, col)) {
      if (inline) this.fail('a block mapping on the same line as its key', ln);
      return this.map(ln, col, depth + 1);
    }
    if (c === '"' || c === "'") {
      const q = this.quoted(ln, col);
      this.endOfLine(q.ln, q.i, 'a quoted scalar');
      return scalar(q.value, ln + 1, true);
    }
    if (c === '@' || c === '`') this.fail('a reserved indicator (@ or `)', ln);
    return this.plain(ln, col, parent);
  }

  // The node on the lines after the current one, indented past parent; for
  // a mapping's value, a block sequence at parent's own indentation too. A
  // value with nothing under it is empty.
  nextLine(parent, depth, { value, props = 0 }) {
    const keyLine = this.ln;
    this.skipBlank();
    if (this.ln >= this.lines.length) return empty(keyLine);
    const n = this.indent(this.ln);
    if (n > parent) return this.node(this.ln, n, parent, depth, { props });
    const line = this.lines[this.ln];
    if (value && n === parent && line[n] === '-' && (line.length === n + 1 || space(line[n + 1]))) return this.seq(this.ln, n, depth + 1);
    return empty(keyLine);
  }

  tagged(tag, node, ln) {
    return tag === 'reset' ? { ...empty(ln + 1), reset: node } : node;
  }

  alias(name, ln) {
    if (!this.anchors.has(name)) this.fail('an alias to an anchor not defined before it', ln);
    const target = this.anchors.get(name);
    this.expanded += this.size(target);
    if (this.expanded > MAX_EXPANDED) this.fail(`aliases that expand past ${MAX_EXPANDED} nodes`, ln);
    return target;
  }

  size(node) {
    if (node.kind === 'scalar') return 1;
    if (this.sizes.has(node)) return this.sizes.get(node);
    const n = 1 + (node.kind === 'seq' ? node.items : node.entries.map((e) => e.value)).reduce((s, v) => s + this.size(v), 0);
    this.sizes.set(node, n);
    return n;
  }

  // A key at (ln, col): { key, quoted, end } with end just past its colon,
  // or null when the line holds no key there.
  key(ln, col) {
    const line = this.lines[ln];
    const c = line[col];
    let key;
    let quoted = false;
    let i;
    if (c === '"' || c === "'") {
      const save = this.ln;
      let q;
      try { q = this.quoted(ln, col); } catch { this.ln = save; return null; }
      this.ln = save;
      if (q.ln !== ln) return null;
      ({ value: key } = q);
      i = q.i;
      while (space(line[i])) i++;
      if (line[i] !== ':' || !(i + 1 === line.length || space(line[i + 1]))) return null;
      quoted = true;
    } else {
      if (/[[\]{}#&*!|>%@`,]/.test(c ?? '') || c === undefined) return null;
      for (i = col; i < line.length; i++) {
        if (line[i] === '#' && space(line[i - 1])) return null;
        if (line[i] === ':' && (i + 1 === line.length || space(line[i + 1]))) break;
      }
      if (i >= line.length) return null;
      key = line.slice(col, i).trimEnd();
      if (!key) return null;
    }
    return { key, quoted, end: i + 1 };
  }

  map(ln, col, depth) {
    if (depth > MAX_DEPTH) this.fail(`nesting deeper than ${MAX_DEPTH} levels`, ln);
    const node = { kind: 'map', entries: [], line: ln + 1 };
    const seen = new Set();
    const merges = [];
    let at = ln;
    for (;;) {
      const k = this.key(at, col);
      if (!k) this.fail('a line in a mapping that is not a key', at);
      const line = this.lines[at];
      let p = k.end;
      while (space(line[p])) p++;
      let value;
      if (BLANK.test(line.slice(p))) { this.ln = at + 1; value = this.nextLine(col, depth, { value: true }); } else value = this.node(at, p, col, depth, { inline: true });
      if (k.key === '<<' && !k.quoted) merges.push({ value, ln: at });
      else {
        if (seen.has(k.key)) this.fail('a duplicate key', at);
        seen.add(k.key);
        node.entries.push({ key: k.key, quoted: k.quoted, line: at + 1, value });
      }
      this.skipBlank();
      if (this.ln >= this.lines.length) break;
      const n = this.indent(this.ln);
      if (n < col) break;
      if (n > col) this.fail('a line indented where no key or item fits');
      const next = this.lines[this.ln];
      if (next[n] === '-' && (next.length === n + 1 || space(next[n + 1]))) break;
      at = this.ln;
    }
    merge(node, seen, merges, (reason, l) => this.fail(reason, l));
    return node;
  }

  seq(ln, col, depth) {
    if (depth > MAX_DEPTH) this.fail(`nesting deeper than ${MAX_DEPTH} levels`, ln);
    const node = { kind: 'seq', items: [], line: ln + 1 };
    let at = ln;
    for (;;) {
      const line = this.lines[at];
      let p = col + 1;
      while (space(line[p])) p++;
      if (BLANK.test(line.slice(p))) { this.ln = at + 1; node.items.push(this.nextLine(col, depth, { value: false })); } else node.items.push(this.node(at, p, col, depth, {}));
      this.skipBlank();
      if (this.ln >= this.lines.length) break;
      const n = this.indent(this.ln);
      if (n < col) break;
      if (n > col) this.fail('a line indented where no key or item fits');
      const next = this.lines[this.ln];
      if (!(next[n] === '-' && (next.length === n + 1 || space(next[n + 1])))) break;
      at = this.ln;
    }
    return node;
  }

  // A plain scalar from (ln, col), with the lines after it that are indented
  // past parent folded in: a line break is a space, a blank line a newline.
  plain(ln, col, parent) {
    const cut = (s) => { const h = commentAt(s); return { text: (h < 0 ? s : s.slice(0, h)).trim(), comment: h >= 0 }; };
    const first = cut(this.lines[ln].slice(col));
    let value = first.text;
    this.ln = ln + 1;
    if (first.comment) return scalar(value, ln + 1);
    let at = ln + 1;
    let blanks = 0;
    while (at < this.lines.length) {
      const line = this.lines[at];
      if (/^\s*$/.test(line)) { blanks++; at++; continue; }
      if (MARKER.test(line) || /^\s*#/.test(line)) break;
      const n = this.indent(at);
      if (n <= parent) break;
      if (this.key(at, n)) this.fail('a key indented under a scalar value', at);
      const part = cut(line.slice(n));
      value += blanks ? '\n'.repeat(blanks) + part.text : ` ${part.text}`;
      blanks = 0;
      at++;
      this.ln = at;
      if (part.comment) break;
    }
    return scalar(value, ln + 1);
  }

  // A quoted scalar from (ln, col), which may run over several lines:
  // { value, ln, i } with (ln, i) just past the closing quote.
  quoted(ln, col) {
    const q = this.lines[ln][col];
    let line = this.lines[ln];
    let i = col + 1;
    // Each line's text is kept apart until its end, so trimming its
    // trailing spaces costs that line, not everything read so far. keep is
    // how much of it an escape wrote, which is never trimmed.
    const parts = [];
    let out = '';
    let keep = 0;
    const done = () => ({ value: parts.join('') + out, ln, i: i + 1 });
    for (;;) {
      if (i >= line.length) {
        let end = out.length;
        while (end > keep && space(out[end - 1])) end--;
        parts.push(out.slice(0, end));
        out = '';
        keep = 0;
        let blanks = 0;
        do {
          ln++;
          if (ln >= this.lines.length) this.fail('a quoted scalar that is not closed', ln - 1);
          line = this.lines[ln];
          if (/^\s*$/.test(line)) blanks++;
        } while (/^\s*$/.test(line));
        parts.push(blanks ? '\n'.repeat(blanks) : ' ');
        i = line.match(/^[ \t]*/)[0].length;
        continue;
      }
      const c = line[i];
      if (q === "'") {
        if (c === "'") {
          if (line[i + 1] === "'") { out += "'"; i += 2; continue; }
          return done();
        }
      } else {
        if (c === '"') return done();
        if (c === '\\') {
          const e = line[i + 1];
          if (e === undefined) {
            ln++;
            if (ln >= this.lines.length) this.fail('a quoted scalar that is not closed', ln - 1);
            line = this.lines[ln];
            i = line.match(/^[ \t]*/)[0].length;
            continue;
          }
          if (e in ESCAPES) { out += ESCAPES[e]; keep = out.length; i += 2; continue; }
          if (e in HEX) {
            const hex = line.slice(i + 2, i + 2 + HEX[e]);
            if (!new RegExp(`^[0-9A-Fa-f]{${HEX[e]}}$`).test(hex)) this.fail('a malformed escape in a double-quoted scalar', ln);
            const cp = parseInt(hex, 16);
            if (cp > 0x10ffff) this.fail('a malformed escape in a double-quoted scalar', ln);
            out += String.fromCodePoint(cp);
            keep = out.length;
            i += 2 + HEX[e];
            continue;
          }
          this.fail('an unknown escape in a double-quoted scalar', ln);
        }
      }
      out += c;
      i++;
    }
  }

  // A literal (|) or folded (>) block scalar whose header is at (ln, col).
  blockScalar(ln, col, parent) {
    const m = this.lines[ln].slice(col).match(/^([|>])(?:([1-9])([+-]?)|([+-])([1-9]?)|)(?:[ \t]+#.*|[ \t]*)$/);
    if (!m) this.fail('a block scalar header this reader does not take', ln);
    const folded = m[1] === '>';
    const digit = m[2] || m[5];
    const chomp = m[3] || m[4] || '';
    const base = Math.max(parent, 0);
    let indent = digit ? base + Number(digit) : null;
    let at = ln + 1;
    const lines = [];
    for (; at < this.lines.length; at++) {
      const line = this.lines[at];
      if (/^ *$/.test(line)) { lines.push(indent !== null && line.length > indent ? line.slice(indent) : ''); continue; }
      const n = line.match(/^ */)[0].length;
      if (indent === null) {
        if (n <= parent || MARKER.test(line)) break;
        indent = n;
      }
      if (n < indent || (n === 0 && MARKER.test(line))) break;
      lines.push(line.slice(indent));
    }
    this.ln = at;
    let out = '';
    let blanks = 0;
    let read = false;
    let more = false;
    for (const l of lines) {
      if (l === '') { blanks++; continue; }
      if (!folded) out += '\n'.repeat(read ? 1 + blanks : blanks);
      else if (space(l[0])) { more = true; out += '\n'.repeat(read ? 1 + blanks : blanks); } else if (more) { more = false; out += '\n'.repeat(blanks + 1); } else if (blanks === 0) { if (read) out += ' '; } else out += '\n'.repeat(blanks);
      out += l;
      read = true;
      blanks = 0;
    }
    if (chomp === '+') out += '\n'.repeat(read ? 1 + blanks : blanks);
    else if (chomp === '' && read) out += '\n';
    return scalar(out, ln + 1, true);
  }

  // Flow collections, read with their own cursor this.flowAt = { ln, i },
  // which may cross lines.
  flowSkip() {
    const f = this.flowAt;
    for (;;) {
      const line = this.lines[f.ln];
      if (line === undefined) this.fail('a flow collection that is not closed', this.flowOpened);
      while (space(line[f.i])) f.i++;
      if (f.i >= line.length || (line[f.i] === '#' && (f.i === 0 || space(line[f.i - 1])))) { f.ln++; f.i = 0; continue; }
      return line[f.i];
    }
  }

  flow(depth) {
    const f = this.flowAt;
    if (depth > MAX_DEPTH) this.fail(`nesting deeper than ${MAX_DEPTH} levels`, f.ln);
    const open = this.lines[f.ln][f.i];
    const close = open === '[' ? ']' : '}';
    const node = open === '[' ? { kind: 'seq', items: [], line: f.ln + 1 } : { kind: 'map', entries: [], line: f.ln + 1 };
    const seen = new Set();
    const merges = [];
    f.i++;
    for (;;) {
      let c = this.flowSkip();
      if (c === close) { f.i++; break; }
      if (c === ',') this.fail('an empty entry in a flow collection', f.ln);
      if (node.kind === 'seq') {
        node.items.push(this.flowNode(depth));
        c = this.flowSkip();
        if (c === ':') this.fail('a key and value inside a flow sequence', f.ln);
      } else {
        const line = f.ln;
        let key;
        let quoted = false;
        if (c === '"' || c === "'") {
          const q = this.quoted(f.ln, f.i);
          f.ln = q.ln; f.i = q.i;
          key = q.value;
          quoted = true;
        } else if (c === '[' || c === '{') this.fail('a flow collection as a key', f.ln);
        else if (c === '?' && space(this.lines[f.ln][f.i + 1] ?? ' ')) this.fail('a complex key (?)', f.ln);
        else if (c === '*') this.fail('an alias as a key', f.ln);
        else if (c === '!' || c === '&') this.fail(c === '!' ? 'a tag (!)' : 'an anchor on a key', f.ln);
        else key = this.flowPlain();
        c = this.flowSkip();
        let value;
        if (c === ':') {
          f.i++;
          c = this.flowSkip();
          value = c === ',' || c === close ? empty(f.ln + 1) : this.flowNode(depth);
        } else value = empty(line + 1);
        if (key === '<<' && !quoted) merges.push({ value, ln: line });
        else {
          if (seen.has(key)) this.fail('a duplicate key', line);
          seen.add(key);
          node.entries.push({ key, quoted, line: line + 1, value });
        }
      }
      c = this.flowSkip();
      if (c === ',') { f.i++; continue; }
      if (c !== close) this.fail('a flow collection with something other than a comma between entries', f.ln);
    }
    if (node.kind === 'map') merge(node, seen, merges, (reason, l) => this.fail(reason, l));
    return node;
  }

  flowNode(depth, props = 0) {
    const f = this.flowAt;
    const c = this.flowSkip();
    const line = f.ln + 1;
    if ((c === '!' || c === '&') && props >= 2) this.fail('more than one anchor or tag on a node', f.ln);
    if (c === '!') {
      const m = this.lines[f.ln].slice(f.i).match(/^!([a-z]+)(?=[\s,\]}]|$)/);
      if (!m || !this.tags.has(m[1])) this.fail('a tag (!)', f.ln);
      f.i += m[0].length;
      return this.tagged(m[1], this.flowNode(depth, props + 1), f.ln);
    }
    if (c === '[' || c === '{') return this.flow(depth + 1);
    if (c === '"' || c === "'") {
      const q = this.quoted(f.ln, f.i);
      f.ln = q.ln; f.i = q.i;
      return scalar(q.value, line, true);
    }
    if (c === '&') {
      const m = this.lines[f.ln].slice(f.i).match(/^&([^\s,[\]{}]+)/);
      if (!m) this.fail('an anchor with no name', f.ln);
      f.i += m[0].length;
      const target = this.flowNode(depth, props + 1);
      this.anchors.set(m[1], target);
      return target;
    }
    if (c === '*') {
      const m = this.lines[f.ln].slice(f.i).match(/^\*([^\s,[\]{}]+)/);
      if (!m) this.fail('an alias with no name', f.ln);
      f.i += m[0].length;
      return this.alias(m[1], f.ln);
    }
    if (c === '|' || c === '>') this.fail('a block scalar inside a flow collection', f.ln);
    if (c === '@' || c === '`') this.fail('a reserved indicator (@ or `)', f.ln);
    return scalar(this.flowPlain(false), line);
  }

  // A plain scalar inside a flow collection: it ends at , [ ] { }, at a
  // colon followed by a space or one of those, or at a comment, and may run
  // over lines, folded.
  flowPlain() {
    const f = this.flowAt;
    let out = '';
    for (;;) {
      const line = this.lines[f.ln];
      let j = f.i;
      while (j < line.length) {
        const ch = line[j];
        if (',[]{}'.includes(ch)) break;
        if (ch === ':' && (j + 1 === line.length || space(line[j + 1]) || ',[]{}'.includes(line[j + 1]))) break;
        if (ch === '#' && space(line[j - 1])) break;
        j++;
      }
      out += (out ? ' ' : '') + line.slice(f.i, j).trim();
      f.i = j;
      if (j < line.length && line[j] !== '#') break;
      const save = { ...f };
      const c = this.flowSkip();
      if (',[]{}:'.includes(c)) break;
      if (save.ln === f.ln) break;
    }
    if (!out) this.fail('an empty entry in a flow collection', f.ln);
    return out.trim();
  }
}

// Merge keys: what the maps named by << hold, under every key the mapping
// does not set itself; of several maps, the first named wins [S99]. The
// merged entries are the anchored map's own, so their lines are where the
// values are written.
function merge(node, seen, merges, fail) {
  for (const { value, ln } of merges) {
    const sources = value.kind === 'map' ? [value] : value.kind === 'seq' ? value.items : null;
    if (!sources || sources.some((s) => s.kind !== 'map')) fail('a merge key (<<) whose value is not a mapping or a list of them', ln);
    for (const s of sources) {
      for (const e of s.entries) {
        if (seen.has(e.key)) continue;
        seen.add(e.key);
        node.entries.push(e);
      }
    }
  }
}

export function parse(text, { tags = [] } = {}) {
  try {
    return { value: new Reader(text, tags).document(), error: null };
  } catch (e) {
    if (e instanceof YamlError) return { value: null, error: { line: e.line, message: e.message } };
    throw e;
  }
}

// The entry under key in a mapping node, or null.
export const get = (node, key) => (node?.kind === 'map' ? node.entries.find((e) => e.key === key) ?? null : null);

// A node as plain data: mappings as objects, sequences as arrays, scalars as
// strings (an empty value as null).
export function plain(node) {
  if (node.kind === 'scalar') return node.empty ? null : node.value;
  if (node.kind === 'seq') return node.items.map(plain);
  return Object.fromEntries(node.entries.map((e) => [e.key, plain(e.value)]));
}
