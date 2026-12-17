// Text from outside Trimates (folder names, model replies, server errors) can carry terminal control
// sequences that redraw the screen, such as a fake trust question, or invisible Unicode that makes
// text read as something else (a right-to-left override, a zero-width space). Show each as a visible
// escape instead.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// Single-line text: every format character and line or paragraph separator.
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}]/u;
// Replies keep the joiners emoji and some scripts need (U+200C, U+200D); direction controls,
// separators and the byte order mark are still escaped.
const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029\ufeff]/;

export function printable(text: string, { multiline = false }: { multiline?: boolean } = {}): string {
  let out = '';
  for (const ch of text) {
    if (multiline && (ch === '\n' || ch === '\t')) out += ch;
    else if (CONTROL.test(ch) || (multiline ? DIRECTION : INVISIBLE).test(ch)) out += escape(ch);
    else out += ch;
  }
  return out;
}

function escape(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  return code <= 0xff ? `\\x${code.toString(16).padStart(2, '0')}` : `\\u{${code.toString(16)}}`;
}
