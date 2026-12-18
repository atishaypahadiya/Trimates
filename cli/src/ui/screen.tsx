import { Box, type DOMElement, measureElement, Text, useInput, useWindowSize } from 'ink';
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { MouseEvent, TerminalInput } from '../term/terminal.js';
import { type Line, LinesView } from './lines.js';
import { blockAt, columnsOf, extract, ordered, type Point, wordAt } from './selection.js';
import { MARGIN } from './theme.js';

export const TerminalContext = createContext<TerminalInput | null>(null);

const WHEEL_LINES = 3;
// Presses this close together on one cell count as a double or triple click.
export const MULTI_CLICK_MS = 350;
// A copied selection stays lit this long, so the person sees what they took.
export const FLASH_MS = 120;
// A drag held at the top or bottom row scrolls this many lines each time the mouse moves.
const DRAG_SCROLL = 2;

type Selection = { anchor: Point; head: Point; mode: 'char' | 'word' | 'block'; moved: boolean };

// The whole window: the conversation fills what the input and its rows leave, and Trimates scrolls
// it, since the alternate screen keeps no scrollback. New output (a changed `tail`) snaps back down.
// Trimates owns the mouse, so it owns selection too: drag, double-click a word or triple-click a line
// or code block in the conversation, and the text is copied on release. Presses on the input and the
// rows under it are left alone. Holding Option (iTerm2, VS Code) or Shift (most others) hands the mouse
// back to the terminal for its own selection.
export function Screen({ lines, tail, onCopy, children }: { lines: Line[]; tail: string; onCopy?: (text: string) => void; children: ReactNode }) {
  const { columns, rows } = useWindowSize();
  const view = useRef<DOMElement>(null);
  const [height, setHeight] = useState(rows);
  const [offset, setOffsetState] = useState(0);
  const offsetNow = useRef(0);
  const terminal = useContext(TerminalContext);
  const selection = useRef<Selection | undefined>(undefined);
  const dragging = useRef(false);
  const pointer = useRef<{ row: number; col: number } | undefined>(undefined);
  const clicks = useRef({ at: 0, row: -1, col: -1, count: 0 });
  const flash = useRef<NodeJS.Timeout | undefined>(undefined);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  const max = Math.max(0, lines.length - height);
  const setOffset = (next: number) => {
    offsetNow.current = Math.min(max, Math.max(0, next));
    setOffsetState(offsetNow.current);
  };

  useLayoutEffect(() => {
    if (!view.current) return;
    const measured = measureElement(view.current).height;
    if (measured !== height) setHeight(measured);
  });
  useEffect(() => setOffset(0), [tail]);

  const clear = () => {
    clearTimeout(flash.current);
    selection.current = undefined;
    dragging.current = false;
    redraw();
  };
  // A new width wraps every line again, so what was selected is no longer where it was.
  useEffect(clear, [columns, rows]);
  useEffect(() => {
    const s = selection.current;
    if (s && Math.max(s.anchor.line, s.head.line) >= lines.length) clear();
  }, [lines.length]);
  useEffect(() => () => clearTimeout(flash.current), []);

  // Which lines are on screen at an offset: the first, and how many rows of the view show lines.
  const shownAt = (off: number) => {
    const o = Math.min(off, max);
    if (lines.length <= height) return { top: 0, count: lines.length };
    return { top: lines.length - height - o, count: o > 0 ? height - 1 : height };
  };
  // A window cell as a place in the conversation; below the last line is the end of the last line.
  const pointAt = (row: number, col: number, off: number): Point | undefined => {
    const { top, count } = shownAt(off);
    if (!count) return undefined;
    const r = Math.min(Math.max(row, 0), count - 1);
    return { line: top + r, col: row >= count ? Infinity : Math.max(0, col - MARGIN.left) };
  };

  const scroll = (by: number) => {
    setOffset(Math.min(offsetNow.current, max) + by);
    // A drag in progress keeps its end under the pointer while the text moves.
    const s = selection.current;
    if (dragging.current && s?.mode === 'char' && pointer.current) {
      const head = pointAt(pointer.current.row, pointer.current.col, offsetNow.current);
      if (head) s.head = head;
      redraw();
    }
  };

  const mouse = (e: MouseEvent) => {
    const off = Math.min(offsetNow.current, max);
    if (e.kind === 'press') {
      if (e.row >= height) return;
      clearTimeout(flash.current);
      const c = clicks.current;
      const now = Date.now();
      const count = now - c.at <= MULTI_CLICK_MS && c.row === e.row && c.col === e.col ? (c.count % 3) + 1 : 1;
      clicks.current = { at: now, row: e.row, col: e.col, count };
      pointer.current = { row: e.row, col: e.col };
      const p = pointAt(e.row, e.col, off);
      dragging.current = true;
      if (!p) selection.current = undefined;
      else if (count > 1) {
        const r = (count === 2 ? wordAt : blockAt)(lines, p);
        selection.current = r ? { anchor: r.start, head: r.end, mode: count === 2 ? 'word' : 'block', moved: true } : undefined;
      } else selection.current = { anchor: p, head: p, mode: 'char', moved: false };
      redraw();
      return;
    }
    const s = selection.current;
    if (e.kind === 'drag') {
      if (!dragging.current || s?.mode !== 'char') return;
      pointer.current = { row: e.row, col: e.col };
      const { count } = shownAt(off);
      let next = off;
      if (e.row <= 0 && off < max) next = Math.min(max, off + DRAG_SCROLL);
      else if (e.row >= count - 1 && off > 0) next = Math.max(0, off - DRAG_SCROLL);
      if (next !== off) setOffset(next);
      const head = pointAt(e.row, e.col, next);
      if (!head) return;
      s.head = head;
      if (head.line !== s.anchor.line || head.col !== s.anchor.col) s.moved = true;
      redraw();
      return;
    }
    if (!dragging.current) return;
    dragging.current = false;
    if (!s || !s.moved) return clear();
    const text = extract(lines, ordered(s.anchor, s.head));
    if (!text) return clear();
    onCopy?.(text);
    flash.current = setTimeout(clear, FLASH_MS);
  };

  useInput((_input, key) => {
    if (key.escape && dragging.current) clear();
    else if (key.pageUp) scroll(Math.max(1, height - 2));
    else if (key.pageDown) scroll(-Math.max(1, height - 2));
  });
  useEffect(() => {
    if (!terminal) return;
    const wheel = (direction: number) => scroll(-direction * WHEEL_LINES);
    terminal.on('wheel', wheel);
    terminal.on('mouse', mouse);
    return () => {
      terminal.off('wheel', wheel);
      terminal.off('mouse', mouse);
    };
  });

  const off = Math.min(offset, max);
  const { top } = shownAt(off);
  const shown = lines.length <= height ? lines : lines.slice(lines.length - height - off, lines.length - off);
  const s = selection.current;
  const range = s && s.moved ? ordered(s.anchor, s.head) : undefined;
  return (
    <Box flexDirection="column" width={columns} height={rows} paddingLeft={MARGIN.left} paddingRight={MARGIN.right}>
      <Box ref={view} flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
        <LinesView lines={off > 0 ? shown.slice(0, -1) : shown} {...(range ? { selected: (i: number) => columnsOf(range, top + i) } : {})} />
        {off > 0 && <Text dimColor>{`↓ ${off} more ${off === 1 ? 'line' : 'lines'} · PgDn`}</Text>}
      </Box>
      <Box flexDirection="column" flexShrink={0}>
        {children}
      </Box>
    </Box>
  );
}
