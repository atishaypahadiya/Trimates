import { Box, Text, useInput, usePaste, useWindowSize } from 'ink';
import { useEffect, useRef, useState } from 'react';
import { type Command, matchCommands, SHORTCUTS } from './commands.js';
import { printable } from './printable.js';
import { AMBER, contentWidth, ERROR } from './theme.js';

// A paste this long shows as one line in the box and is sent whole.
const COLLAPSE_LINES = 4;
const COLLAPSE_CHARS = 800;
const MENU_ROWS = 6;

export type Draft = { text: string; seq: number; error?: string };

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
};

export function PromptBox({ active, history, commands, load, hint, below, onSubmit, onCommand, onDownOut }: Props) {
  const width = contentWidth(useWindowSize().columns);
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | undefined>(undefined);
  const [shortcuts, setShortcuts] = useState(false);
  // Keys can arrive faster than the screen redraws; each must build on the one before, not on the last render.
  const latest = useRef('');
  const pastes = useRef<{ label: string; text: string }[]>([]);
  const walk = useRef<{ index: number; draft: string } | undefined>(undefined);

  const set = (next: string) => {
    latest.current = next;
    setValue(next);
    setError(undefined);
    setSelected(0);
  };
  const reset = (text = '') => {
    pastes.current = [];
    walk.current = undefined;
    if (shouldCollapse(text)) {
      const label = pasteLabel(text);
      pastes.current.push({ label, text });
      return set(label);
    }
    set(text);
  };
  useEffect(() => {
    if (!load) return;
    reset(load.text);
    if (load.error) setError(load.error);
  }, [load?.seq]);

  const expand = (text: string) => {
    let out = text;
    for (const p of pastes.current) out = out.replace(p.label, () => p.text);
    return out;
  };

  const matches = matchCommands(value, commands);
  const menu = active && matches.length > 0 && !value.includes(' ');

  const submit = () => {
    const typed = latest.current.trim();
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
    const text = expand(typed);
    reset();
    onSubmit(text);
  };

  const insert = (text: string) => {
    walk.current = undefined;
    set(latest.current + text);
  };

  useInput(
    (input, key) => {
      if (key.ctrl && input === 'c') return;
      if (shortcuts) {
        setShortcuts(false);
        if (key.escape) return;
      }
      if (key.escape) {
        if (menu) set('');
        return;
      }
      if (key.return) {
        if (key.shift || key.meta) return insert('\n');
        if (latest.current.endsWith('\\')) return set(`${latest.current.slice(0, -1)}\n`);
        return submit();
      }
      if (key.tab) {
        if (menu) set(`${matches[Math.min(selected, matches.length - 1)]!.name} `);
        return;
      }
      if (key.upArrow || key.downArrow) {
        if (menu) return setSelected((s) => (s + (key.upArrow ? -1 : 1) + matches.length) % matches.length);
        if (key.downArrow && !walk.current && onDownOut) return onDownOut();
        return recall(key.upArrow ? -1 : 1);
      }
      if (key.backspace || key.delete) {
        const last = pastes.current.at(-1);
        if (last && latest.current.endsWith(last.label)) {
          pastes.current.pop();
          return set(latest.current.slice(0, -last.label.length));
        }
        return set([...latest.current].slice(0, -1).join(''));
      }
      if (key.ctrl || key.meta || key.leftArrow || key.rightArrow || key.pageUp || key.pageDown || key.home || key.end) return;
      if (input === '?' && latest.current === '') return setShortcuts(true);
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
    pastes.current.push({ label, text });
    insert(label);
  };
  usePaste((text) => paste(text.replace(/\r\n?/g, '\n')), { isActive: active });

  const recall = (step: number) => {
    if (!history.length) return;
    const now = walk.current ?? { index: history.length, draft: latest.current };
    const index = Math.max(0, Math.min(history.length, now.index + step));
    const keepPastes = pastes.current;
    reset(index === history.length ? now.draft : history[index]!);
    if (index === history.length) pastes.current = keepPastes;
    walk.current = index === history.length ? undefined : { index, draft: now.draft };
  };

  const lines = value.split('\n');
  const nameWidth = Math.max(...commands.map((c) => c.name.length)) + 3;
  const first = Math.max(0, Math.min(selected - MENU_ROWS + 1, matches.length - MENU_ROWS));
  return (
    <>
      <Text dimColor>{'─'.repeat(width)}</Text>
      <Box>
        <Text color={AMBER}>{'> '}</Text>
        <Box flexDirection="column" flexGrow={1}>
          {lines.map((line, i) => (
            <Text key={i}>
              {printable(line)}
              {i === lines.length - 1 && active && <Text inverse> </Text>}
            </Text>
          ))}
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
      ) : menu ? (
        <Box flexDirection="column">
          {matches.slice(first, first + MENU_ROWS).map((c, i) => (
            <Text key={c.name} wrap="truncate-end">
              <Text color={AMBER}>{first + i === selected ? '❯ ' : '  '}</Text>
              {c.name.padEnd(nameWidth)}
              <Text dimColor>{c.description}</Text>
            </Text>
          ))}
        </Box>
      ) : (
        hint
      )}
    </>
  );
}
