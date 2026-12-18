import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import { printable } from './printable.js';
import { AMBER, type Inspector, INSPECTORS } from './theme.js';

// One inspector at work: what it is doing now and how far along it is.
export type Run = { by: Inspector; phase: string; progress: string; detail: string[]; crossCheck?: boolean };

const DETAIL_LINES = 8;

type Props = {
  runs: Run[];
  // While focused the arrows move between rows; Up from the first row gives the keys back to the input.
  focused: boolean;
  onLeave: () => void;
};

// Under the input box, one row per running inspector. A cross-check is a row of its own.
export function Runs({ runs, focused, onLeave }: Props) {
  const [selected, setSelected] = useState(0);
  const [open, setOpen] = useState<number | undefined>(undefined);
  const at = Math.min(selected, runs.length - 1);

  useInput(
    (_input, key) => {
      if (open !== undefined) {
        if (key.escape || key.return) setOpen(undefined);
        return;
      }
      if (key.upArrow) {
        if (at === 0) return onLeave();
        return setSelected(at - 1);
      }
      if (key.downArrow) return setSelected(Math.min(runs.length - 1, at + 1));
      if (key.return) return setOpen(at);
      if (key.escape) onLeave();
    },
    { isActive: focused && runs.length > 0 },
  );

  if (!runs.length) return null;
  const shown = open !== undefined ? runs[open] : undefined;
  if (shown) {
    const { name, color } = INSPECTORS[shown.by];
    return (
      <Box flexDirection="column" paddingLeft={2}>
        <Text>
          <Text color={color}>● </Text>
          <Text color={color} bold>
            {name}
          </Text>
          {` · ${printable(shown.phase)} · ${printable(shown.progress)}`}
        </Text>
        {shown.detail.slice(-DETAIL_LINES).map((line, i) => (
          <Text key={i} dimColor wrap="truncate-end">{`  ${printable(line)}`}</Text>
        ))}
        <Text dimColor>{'  esc to close'}</Text>
      </Box>
    );
  }
  return (
    <Box flexDirection="column">
      {runs.map((run, i) => {
        const { name, color } = INSPECTORS[run.by];
        return (
          <Text key={i} wrap="truncate-end">
            <Text color={AMBER}>{focused && i === at ? '❯ ' : '  '}</Text>
            <Text color={color}>● </Text>
            <Text color={color} bold>
              {name}
            </Text>
            {` · ${run.crossCheck ? 'cross-check · ' : ''}${printable(run.phase)} · `}
            <Text dimColor>{printable(run.progress)}</Text>
          </Text>
        );
      })}
      {focused && <Text dimColor>{'  ↑↓ to choose · enter for detail · esc to go back'}</Text>}
    </Box>
  );
}
