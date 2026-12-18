import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { AMBER } from './theme.js';

export type Option<T> = { value: T; label: string; detail?: string; disabled?: boolean };

// limit: show at most this many options, scrolling with the marker. numbers: pick by digit,
// off where digits are typed into a filter. Every choice carries its key hint, built from the
// keys this list handles unless the screen words it itself.
export function Select<T>({
  options,
  onSelect,
  onCancel,
  limit,
  numbers = true,
  hint,
  active = true,
  initial,
}: {
  options: Option<T>[];
  onSelect: (value: T) => void;
  onCancel?: () => void;
  limit?: number;
  numbers?: boolean;
  hint?: string;
  active?: boolean;
  // Where the marker starts, when not on the first option that can be chosen.
  initial?: number;
}) {
  const first = () => Math.max(0, options.findIndex((o) => !o.disabled));
  const [index, setIndex] = useState(() => (initial !== undefined && options[initial] && !options[initial]!.disabled ? initial : first()));
  useEffect(() => {
    if (index >= options.length) setIndex(first());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.length]);

  const move = (step: number) => {
    let next = index;
    for (let i = 0; i < options.length; i++) {
      next = (next + step + options.length) % options.length;
      if (!options[next]?.disabled) break;
    }
    setIndex(next);
  };

  useInput((input, key) => {
    if (key.upArrow) move(-1);
    else if (key.downArrow) move(1);
    else if (key.escape) onCancel?.();
    else if (key.return) {
      const option = options[index];
      if (option && !option.disabled) onSelect(option.value);
    } else if (numbers && /^[1-9]$/.test(input)) {
      const option = options[Number(input) - 1];
      if (option && !option.disabled) onSelect(option.value);
    }
  }, { isActive: active });

  const size = limit && options.length > limit ? limit : options.length;
  const start = Math.min(Math.max(0, index - Math.floor(size / 2)), options.length - size);
  const shown = options.slice(start, start + size);

  return (
    <Box flexDirection="column">
      {shown.map((o, j) => {
        const i = start + j;
        return (
          <Text key={i} dimColor={o.disabled}>
            <Text color={AMBER}>{i === index ? '❯ ' : '  '}</Text>
            {numbers ? `${i + 1}. ${o.label}` : o.label}
            {o.detail && <Text dimColor>{`  ${o.detail}`}</Text>}
          </Text>
        );
      })}
      {size < options.length && <Text dimColor>{`  ${start + 1}–${start + size} of ${options.length}`}</Text>}
      <Text> </Text>
      <Text dimColor>{hint ?? `↑↓${numbers ? ' or a number' : ''} to choose · enter to confirm${onCancel ? ' · esc to go back' : ''}`}</Text>
    </Box>
  );
}
