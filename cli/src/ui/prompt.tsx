import { Box, Text, useInput, usePaste, useWindowSize } from 'ink';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { type Command, matchCommands, SHORTCUTS } from './commands.js';
import { accept, type MentionIndex, mentionAt, references } from './mentions.js';
import * as edit from './edit.js';
import { printable } from './printable.js';
import { AMBER, contentWidth, ERROR } from './theme.js';

// A paste this long shows as one line in the box and is sent whole.
const COLLAPSE_LINES = 4;
const COLLAPSE_CHARS = 800;
const MENU_ROWS = 8;
// Every command fits without scrolling.
const COMMAND_ROWS = 10;

export type Draft = { text: string; seq: number; error?: string };
// Empties the box at once, so keys that come before the next render build on the empty box.
export type PromptHandle = { clear: () => void };

export function pasteLabel(text: string): string {
  const n = text.split('\n').length;
  return `[pasted ${n} ${n === 1 ? 'line' : 'lines'}]`;
}

const shouldCollapse = (text: string) => text.split('\n').length >= COLLAPSE_LINES || text.length > COLLAPSE_CHARS;

type Props = {
  active: boolean;
  history: string[];
  commands: Command[];
  // Set from outside to replace what is in the box: Ctrl+C empties it, an interrupt hands back what was queued.
  load?: Draft;
  // Shown in place of the hint line while there is no menu or error.
  hint: React.ReactNode;
  // Straight under the box, above any menu or hint: the rows of running work.
  below?: React.ReactNode;
  onSubmit: (text: string) => void;
  onCommand: (name: string, arg: string) => boolean;
  // Down past the newest message: the rows under the box take the keys if there are any.
  onDownOut?: () => void;
  // ← in an empty box: into the rows under it.
  onLeftOut?: () => void;
  // Dim text in the empty box, gone at the first key; bangPlaceholder follows a lone !.
  placeholder?: string;
  bangPlaceholder?: string;
  // ↑ in an empty box, before history: text to edit, or nothing to go on to history.
  onUpOut?: () => string | undefined;
  // Where @ finds files and folders: the working directory, and the home folder for ~.
  mentions?: { index: MentionIndex; cwd: string; home: string };
  ref?: Ref<PromptHandle>;
};

export function PromptBox({ ref, active, history, commands, load, hint, below, onSubmit, onCommand, onDownOut, onUpOut, onLeftOut, placeholder, bangPlaceholder, mentions }: Props) {
  const width = contentWidth(useWindowSize().columns);
  const [line, setLine] = useState<edit.Line>(() => edit.lineOf(''));
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | undefined>(undefined);
  const [shortcuts, setShortcuts] = useState(false);
  // Keys can arrive faster than the screen redraws; each must build on the one before, not on the last render.
  const latest = useRef<edit.Line>(line);
  const walk = useRef<{ index: number; draft: edit.Line } | undefined>(undefined);
  const value = line.value;

  const apply = (next: edit.Line) => {
    const changed = next.value !== latest.current.value;
    latest.current = next;
    setLine(next);
    if (!changed) return;
    setError(undefined);
    setSelected(0);
  };
  const set = (next: string) => apply(edit.lineOf(next));
  const reset = (text = '') => {
    walk.current = undefined;
    if (shouldCollapse(text)) return apply(edit.insert(edit.lineOf(''), pasteLabel(text), { label: pasteLabel(text), text }));
    set(text);
  };
  useImperativeHandle(ref, () => ({ clear: () => reset() }));
  useEffect(() => {
    if (!load) return;
    reset(load.text);
    if (load.error) setError(load.error);
  }, [load?.seq]);

  const matches = matchCommands(value, commands);
  const menu = active && matches.length > 0 && !value.includes(' ');
  // The @ menu: the word the cursor is in, until Escape closes it for that word as typed.
  const [dismissed, setDismissed] = useState<string | undefined>(undefined);
  const at = active && mentions ? mentionAt(value, line.cursor) : undefined;
  const atKey = at && `${at.start}:${at.query}`;
  const found = at && atKey !== dismissed ? mentions!.index.suggest(at.query, mentions!.cwd) : [];
  const atMenu = found.length > 0;
  const chooseMention = () => {
    const now = mentionAt(latest.current.value, latest.current.cursor);
    const pick = found[Math.min(selected, found.length - 1)];
    if (!now || !pick) return;
    const r = accept(latest.current.value, now, pick, latest.current.value.startsWith('!'));
    change(edit.splice(latest.current, r.from, r.to, r.text));
  };

  const submit = () => {
    const typed = latest.current.value.trim();
    if (!typed) return;
    if (typed.startsWith('/')) {
      const [name = '', ...rest] = typed.split(/\s+/);
      const chosen = menu && !commands.some((c) => c.name === name) ? matches[Math.min(selected, matches.length - 1)]!.name : name;
      if (!onCommand(chosen, rest.join(' '))) {
        setError(`Unknown command ${name} · try /help`);
        return;
      }
      return reset();
    }
    const text = edit.expand(edit.trim(latest.current));
    // Each @path must lead somewhere that is not a credential; a ! command goes to the shell as typed.
    const problem = mentions && !typed.startsWith('!') ? references(text, mentions.cwd, mentions.home).error : undefined;
    if (problem) return setError(problem);
    reset();
    onSubmit(text);
  };

  const change = (next: edit.Line) => {
    walk.current = undefined;
    apply(next);
  };
  const insert = (text: string) => change(edit.insert(latest.current, text));
  const move = (to: (line: edit.Line) => edit.Line) => apply(to(latest.current));

  useInput(
    (input, key) => {
      if (key.ctrl && input === 'c') return;
      if (shortcuts) {
        setShortcuts(false);
        if (key.escape) return;
      }
      if (key.escape) {
        if (atMenu) return setDismissed(atKey);
        if (menu) set('');
        return;
      }
      if (atMenu && ((key.tab && !key.shift) || (key.return && !key.shift && !key.meta))) return chooseMention();
      if (atMenu && (key.upArrow || key.downArrow)) return setSelected((s) => (s + (key.upArrow ? -1 : 1) + found.length) % found.length);
      if (key.return) {
        if (key.shift || key.meta) return insert('\n');
        const { value: now, cursor } = latest.current;
        if (now[cursor - 1] === '\\') return change(edit.splice(latest.current, cursor - 1, cursor, '\n'));
        return submit();
      }
      if (key.tab) {
        if (key.shift) return;
        if (menu) set(`${matches[Math.min(selected, matches.length - 1)]!.name} `);
        return;
      }
      if (key.upArrow || key.downArrow) {
        if (menu) return setSelected((s) => (s + (key.upArrow ? -1 : 1) + matches.length) % matches.length);
        if (key.downArrow && !walk.current && onDownOut) return onDownOut();
        if (key.upArrow && !walk.current && !latest.current.value && onUpOut) {
          const taken = onUpOut();
          if (taken !== undefined) return set(taken);
        }
        return recall(key.upArrow ? -1 : 1);
      }
      if (key.backspace || key.delete) return change(edit.backspace(latest.current));
      // Option+arrow arrives as Esc b or Esc f from most Mac terminals, or as an arrow with Alt held.
      if ((key.meta && key.leftArrow) || (key.meta && !key.ctrl && input === 'b')) return move(edit.wordLeft);
      if ((key.meta && key.rightArrow) || (key.meta && !key.ctrl && input === 'f')) return move(edit.wordRight);
      if (key.leftArrow) return !latest.current.value && onLeftOut ? onLeftOut() : move(edit.left);
      if (key.rightArrow) return move(edit.right);
      if (key.home || (key.ctrl && input === 'a')) return move(edit.home);
      if (key.end || (key.ctrl && input === 'e')) return move(edit.end);
      if (key.ctrl && input === 'w') return change(edit.deleteWordBack(latest.current));
      if (key.ctrl && input === 'u') return change(edit.deleteToLineStart(latest.current));
      if (key.ctrl || key.meta || key.pageUp || key.pageDown) return;
      if (input === '?' && latest.current.value === '') return setShortcuts(true);
      // Without bracketed paste, a paste arrives as typed text with line breaks inside it.
      const at = input.search(/[\r\n]/);
      if (at === -1) return insert(input);
      if (at < input.length - 1 && input.slice(at).trim()) return paste(input.replace(/\r\n?/g, '\n'));
      insert(input.slice(0, at));
      submit();
    },
    { isActive: active },
  );

  const paste = (text: string) => {
    if (!shouldCollapse(text)) return insert(text);
    const label = pasteLabel(text);
    change(edit.insert(latest.current, label, { label, text }));
  };
  usePaste((text) => paste(text.replace(/\r\n?/g, '\n')), { isActive: active });

  const recall = (step: number) => {
    if (!history.length) return;
    const now = walk.current ?? { index: history.length, draft: latest.current };
    const index = Math.max(0, Math.min(history.length, now.index + step));
    if (index === history.length) apply(now.draft);
    else reset(history[index]!);
    walk.current = index === history.length ? undefined : { index, draft: now.draft };
  };

  // A leading ! runs the rest in the shell: it becomes the prompt mark, and the box shows what follows it.
  const bang = value.startsWith('!');
  const lines = (bang ? value.slice(1) : value).split('\n');
  const cursorRow = value.slice(0, line.cursor).split('\n').length - 1;
  const cursorCol = Math.max(0, line.cursor - (value.lastIndexOf('\n', line.cursor - 1) + 1) - (bang && cursorRow === 0 ? 1 : 0));
  const ghost = value === '' ? placeholder : value === '!' ? bangPlaceholder : undefined;
  const nameWidth = Math.max(...commands.map((c) => c.name.length)) + 3;
  const first = Math.max(0, Math.min(selected - COMMAND_ROWS + 1, matches.length - COMMAND_ROWS));
  const firstFound = Math.max(0, Math.min(selected - MENU_ROWS + 1, found.length - MENU_ROWS));
  return (
    <>
      <Text dimColor>{'─'.repeat(width)}</Text>
      <Box>
        <Text color={AMBER}>{bang ? '! ' : '> '}</Text>
        <Box flexDirection="column" flexGrow={1}>
          {ghost !== undefined ? (
            <Ghost text={ghost} cursor={active} />
          ) : (
            lines.map((text, i) => (active && i === cursorRow ? <WithCursor key={i} text={text} col={cursorCol} /> : <Text key={i}>{printable(text)}</Text>))
          )}
        </Box>
      </Box>
      <Text dimColor>{'─'.repeat(width)}</Text>
      {below}
      {error ? (
        <Text color={ERROR}>{`✗ ${error}`}</Text>
      ) : shortcuts ? (
        <Box flexDirection="column">
          {SHORTCUTS.map(([keys, what]) => (
            <Text key={keys} wrap="truncate-end">
              {keys.padEnd(14)}
              <Text dimColor>{what}</Text>
            </Text>
          ))}
        </Box>
      ) : atMenu ? (
        <Box flexDirection="column">
          {found.slice(firstFound, firstFound + MENU_ROWS).map((s, i) => (
            <Text key={s.path} wrap="truncate-end">
              <Text color={AMBER}>{firstFound + i === selected ? '❯ ' : '  '}</Text>
              {printable(s.path)}
            </Text>
          ))}
        </Box>
      ) : menu ? (
        <Box flexDirection="column">
          {matches.slice(first, first + COMMAND_ROWS).map((c, i) => (
            <Text key={c.name} wrap="truncate-end">
              <Text color={AMBER}>{first + i === selected ? '❯ ' : '  '}</Text>
              {c.name.padEnd(nameWidth)}
              <Text dimColor>{c.description}</Text>
            </Text>
          ))}
        </Box>
      ) : bang ? (
        <Text dimColor>shell · enter to run</Text>
      ) : (
        hint
      )}
    </>
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// The cursor is the character under it shown inverse, or an inverse space past the end of the line.
// The cursor sits on the hint's first letter rather than pushing it along.
function Ghost({ text, cursor }: { text: string; cursor: boolean }) {
  const first = graphemes.segment(text)[Symbol.iterator]().next().value?.segment ?? '';
  return (
    <Text wrap="truncate-end">
      <Text inverse={cursor} dimColor={!cursor}>
        {first}
      </Text>
      <Text dimColor>{text.slice(first.length)}</Text>
    </Text>
  );
}

function WithCursor({ text, col }: { text: string; col: number }) {
  const rest = text.slice(col);
  const under = graphemes.segment(rest)[Symbol.iterator]().next().value?.segment ?? '';
  return (
    <Text>
      {printable(text.slice(0, col))}
      <Text inverse>{under ? printable(under) : ' '}</Text>
      {printable(rest.slice(under.length))}
    </Text>
  );
}
