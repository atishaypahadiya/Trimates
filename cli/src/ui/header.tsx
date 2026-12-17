import { Box, Text, useWindowSize } from 'ink';
import { LARGE, SMALL } from './header-art.js';

const TAGLINE = 'Three verifiers for your web app.';
const LARGE_WIDTH = 80;

// The first dot takes the terminal's own foreground, as the letters do: the canvas's cream
// would vanish on a light background.
const DOT_COLORS: readonly (string | undefined)[] = [undefined, '#1F8F52', '#C1282D'];

function Row({ row }: { row: string }) {
  const parts = row.split('●');
  return (
    <Text wrap="truncate-end">
      {parts.map((part, i) => (
        <Text key={i}>
          {part}
          {i < parts.length - 1 && <Text color={DOT_COLORS[i]}>●</Text>}
        </Text>
      ))}
    </Text>
  );
}

export function Header({ version }: { version: string }) {
  const { columns } = useWindowSize();
  const art = columns >= LARGE_WIDTH ? LARGE : SMALL;
  const width = Math.max(...art.map((row) => row.length));
  const label = `v${version}`;
  const gap = Math.max(1, width - TAGLINE.length - label.length);
  return (
    <Box flexDirection="column">
      {art.map((row, i) => (
        <Row key={i} row={row} />
      ))}
      <Text dimColor wrap="truncate-end">
        {'─'.repeat(width)}
      </Text>
      <Text dimColor wrap="truncate-end">
        {TAGLINE + ' '.repeat(gap) + label}
      </Text>
    </Box>
  );
}
