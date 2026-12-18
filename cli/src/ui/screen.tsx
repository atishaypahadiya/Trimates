import { Box, type DOMElement, measureElement, Text, useInput, useWindowSize } from 'ink';
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TerminalInput } from '../term/terminal.js';
import { type Line, LinesView } from './lines.js';
import { MARGIN } from './theme.js';

export const TerminalContext = createContext<TerminalInput | null>(null);

const WHEEL_LINES = 3;

// The whole window: the conversation fills what the input and its rows leave, and Trimates scrolls
// it, since the alternate screen keeps no scrollback. New output (a changed `tail`) snaps back down.
export function Screen({ lines, tail, children }: { lines: Line[]; tail: string; children: ReactNode }) {
  const { columns, rows } = useWindowSize();
  const view = useRef<DOMElement>(null);
  const [height, setHeight] = useState(rows);
  const [offset, setOffset] = useState(0);
  const terminal = useContext(TerminalContext);

  useLayoutEffect(() => {
    if (!view.current) return;
    const measured = measureElement(view.current).height;
    if (measured !== height) setHeight(measured);
  });
  useEffect(() => setOffset(0), [tail]);

  const max = Math.max(0, lines.length - height);
  const scroll = (by: number) => setOffset((o) => Math.min(max, Math.max(0, Math.min(o, max) + by)));
  useInput((_input, key) => {
    if (key.pageUp) scroll(Math.max(1, height - 2));
    else if (key.pageDown) scroll(-Math.max(1, height - 2));
  });
  useEffect(() => {
    if (!terminal) return;
    const wheel = (direction: number) => scroll(-direction * WHEEL_LINES);
    terminal.on('wheel', wheel);
    return () => {
      terminal.off('wheel', wheel);
    };
  });

  const off = Math.min(offset, max);
  const shown = lines.length <= height ? lines : lines.slice(lines.length - height - off, lines.length - off);
  return (
    <Box flexDirection="column" width={columns} height={rows} paddingLeft={MARGIN.left} paddingRight={MARGIN.right}>
      <Box ref={view} flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
        <LinesView lines={off > 0 ? shown.slice(0, -1) : shown} />
        {off > 0 && <Text dimColor>{`↓ ${off} more ${off === 1 ? 'line' : 'lines'} · PgDn`}</Text>}
      </Box>
      <Box flexDirection="column" flexShrink={0}>
        {children}
      </Box>
    </Box>
  );
}
