// The text in the input box as it is edited. A big paste shows as one label, such as
// [pasted 12 lines], and is kept apart with where it starts, so the cursor and the deleting
// keys take the label as one piece and the right paste goes out wherever it was moved.
export type Paste = { at: number; label: string; text: string };
export type Line = { value: string; cursor: number; pastes: Paste[] };

export const lineOf = (value: string, pastes: Paste[] = []): Line => ({ value, cursor: value.length, pastes });

type Unit = { start: number; end: number; kind: 'space' | 'word' | 'other' | 'paste' };

// The cursor steps over what the eye sees as one character: an emoji with its joiners, a letter with its accent.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const WORD = /^[\p{L}\p{N}_]/u;

function units(line: Line): Unit[] {
  const out: Unit[] = [];
  const plain = (from: number, to: number) => {
    for (const { segment, index } of graphemes.segment(line.value.slice(from, to))) {
      const kind = /^\s/.test(segment) ? 'space' : WORD.test(segment) ? 'word' : 'other';
      out.push({ start: from + index, end: from + index + segment.length, kind });
    }
  };
  let from = 0;
  for (const p of [...line.pastes].sort((a, b) => a.at - b.at)) {
    plain(from, p.at);
    out.push({ start: p.at, end: p.at + p.label.length, kind: 'paste' });
    from = p.at + p.label.length;
  }
  plain(from, line.value.length);
  return out;
}

const before = (line: Line) => units(line).filter((u) => u.end <= line.cursor);
const after = (line: Line) => units(line).filter((u) => u.start >= line.cursor);
const at = (line: Line, cursor: number): Line => ({ ...line, cursor });

// Replaces from..to, which never cuts a paste's label, and moves the pastes after it along.
export function splice(line: Line, from: number, to: number, text: string, paste?: Omit<Paste, 'at'>): Line {
  const shift = text.length - (to - from);
  const pastes = line.pastes.filter((p) => p.at + p.label.length <= from || p.at >= to).map((p) => (p.at >= to ? { ...p, at: p.at + shift } : p));
  if (paste) pastes.push({ ...paste, at: from });
  return { value: line.value.slice(0, from) + text + line.value.slice(to), cursor: from + text.length, pastes };
}

export const insert = (line: Line, text: string, paste?: Omit<Paste, 'at'>) => splice(line, line.cursor, line.cursor, text, paste);

export const left = (line: Line) => at(line, before(line).at(-1)?.start ?? line.cursor);
export const right = (line: Line) => at(line, after(line)[0]?.end ?? line.cursor);

const lineStart = (line: Line) => line.value.lastIndexOf('\n', line.cursor - 1) + 1;
export const home = (line: Line) => at(line, lineStart(line));
export function end(line: Line): Line {
  const next = line.value.indexOf('\n', line.cursor);
  return at(line, next === -1 ? line.value.length : next);
}

// As in the shell: a word is letters, digits and underscores; a paste is a word of its own.
export function wordLeft(line: Line): Line {
  const us = before(line);
  let i = us.length - 1;
  while (i >= 0 && us[i]!.kind !== 'word' && us[i]!.kind !== 'paste') i--;
  if (i >= 0 && us[i]!.kind === 'paste') return at(line, us[i]!.start);
  while (i >= 0 && us[i]!.kind === 'word') i--;
  return at(line, i >= 0 ? us[i]!.end : 0);
}

export function wordRight(line: Line): Line {
  const us = after(line);
  let i = 0;
  while (i < us.length && us[i]!.kind !== 'word' && us[i]!.kind !== 'paste') i++;
  if (i < us.length && us[i]!.kind === 'paste') return at(line, us[i]!.end);
  while (i < us.length && us[i]!.kind === 'word') i++;
  return at(line, i > 0 ? us[i - 1]!.end : line.cursor);
}

export function backspace(line: Line): Line {
  const last = before(line).at(-1);
  return last ? splice(line, last.start, line.cursor, '') : line;
}

// Ctrl+W as in the shell: back over spaces, then back to the previous space.
export function deleteWordBack(line: Line): Line {
  const us = before(line);
  let i = us.length - 1;
  while (i >= 0 && us[i]!.kind === 'space') i--;
  if (i >= 0 && us[i]!.kind === 'paste') i--;
  else while (i >= 0 && (us[i]!.kind === 'word' || us[i]!.kind === 'other')) i--;
  return splice(line, i >= 0 ? us[i]!.end : 0, line.cursor, '');
}

export const deleteToLineStart = (line: Line) => splice(line, lineStart(line), line.cursor, '');

// Spaces around what was typed are dropped; a paste at either end keeps its own.
export function trim(line: Line): Line {
  const tail = line.value.length - line.value.trimEnd().length;
  const lead = line.value.length - line.value.trimStart().length;
  const cut = splice(line, line.value.length - tail, line.value.length, '');
  return splice(cut, 0, Math.min(lead, cut.value.length), '');
}

// What is sent: each label put back as the paste it stands for.
export function expand(line: Line): string {
  let out = '';
  let from = 0;
  for (const p of [...line.pastes].sort((a, b) => a.at - b.at)) {
    out += line.value.slice(from, p.at) + p.text;
    from = p.at + p.label.length;
  }
  return out + line.value.slice(from);
}
