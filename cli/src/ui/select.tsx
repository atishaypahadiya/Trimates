import { Box, Text, useInput } from 'ink';
import { useState } from 'react';

export type Option<T> = { value: T; label: string; detail?: string; disabled?: boolean };

const MARKER_COLOR = '#E8A951';

export function Select<T>({ options, onSelect, onCancel }: { options: Option<T>[]; onSelect: (value: T) => void; onCancel?: () => void }) {
  const [index, setIndex] = useState(() => Math.max(0, options.findIndex((o) => !o.disabled)));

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
    } else if (/^[1-9]$/.test(input)) {
      const option = options[Number(input) - 1];
      if (option && !option.disabled) onSelect(option.value);
    }
  });

  return (
    <Box flexDirection="column">
      {options.map((o, i) => (
        <Text key={i} dimColor={o.disabled}>
          <Text color={MARKER_COLOR}>{i === index ? '❯ ' : '  '}</Text>
          {`${i + 1}. ${o.label}`}
          {o.detail && <Text dimColor>{`  ${o.detail}`}</Text>}
        </Text>
      ))}
    </Box>
  );
}
