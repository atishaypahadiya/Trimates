import { Box, Text, useInput, useWindowSize } from 'ink';
import { useEffect, useRef, useState } from 'react';
import type { OfferAnswer, OfferRequest } from '../tools/types.js';
import { diffLines } from './blocks.js';
import { type Line, lineText, LinesView, phraseWrap, wrap } from './lines.js';
import { ANSWER_GUARD_MS } from './permission.js';
import { printable } from './printable.js';
import { contentWidth } from './theme.js';

const KEYS: Record<string, OfferAnswer> = { t: 'take', l: 'leave', r: 'leave-rest' };
// What the box and the lines around it take besides the facts, so that a long diff leaves the keys on the screen.
const AROUND = 14;

// Nothing is chosen beforehand, so Enter answers nothing: an offer is taken with its own key or not at all.
export function OfferPermission({ request, onAnswer }: { request: OfferRequest; onAnswer: (answer: OfferAnswer) => void }) {
  const { columns, rows } = useWindowSize();
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(0);
  const timer = useRef<NodeJS.Timeout | undefined>(undefined);
  const arm = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setReady(true), ANSWER_GUARD_MS);
  };
  useEffect(() => {
    setReady(false);
    arm();
    return () => clearTimeout(timer.current);
  }, [request]);

  const width = contentWidth(columns);
  const room = Math.max(1, width - 4 - 2);
  const diff: Line[] = open ? request.diff.flatMap((d) => diffLines(d.path, d.hunks, room)) : [];
  const labelWidth = Math.max(0, ...request.facts.map(([label]) => label.length)) + 2;
  const hang = room - labelWidth >= 20 ? labelWidth : 0;
  const facts = request.facts.flatMap(([label, text]) => wrap([{ text: printable(text) }], room - hang).map((line, i) => ({ label: i === 0 ? printable(label).padEnd(hang || label.length + 1) : ' '.repeat(hang), text: lineText(line) })));
  const height = Math.max(4, rows - facts.length - AROUND);
  const last = Math.max(0, diff.length - height);

  useInput((input, key) => {
    if (key.escape) return onAnswer('leave-rest');
    if (key.ctrl && input === 'o') return setOpen((now) => !now);
    if (key.upArrow || key.downArrow) return setFrom((now) => Math.min(last, Math.max(0, now + (key.downArrow ? 1 : -1))));
    if (!ready) return arm();
    if (key.ctrl || key.meta || !Object.hasOwn(KEYS, input)) return;
    onAnswer(KEYS[input]!);
  });

  const keys = `t to take it · l to leave it · r to leave all the rest · ctrl+o ${open ? 'to hide' : 'for'} the diff${last ? ' · ↑↓ to scroll it' : ''}`;
  return (
    <Box borderStyle="round" borderDimColor paddingX={1} flexDirection="column" width={width}>
      <Text>{`Offer ${request.at} of ${request.of}: change what your users get?`}</Text>
      <Text> </Text>
      {facts.map((line, i) => (
        <Text key={i}>
          {'  '}
          <Text dimColor>{line.label}</Text>
          {line.text}
        </Text>
      ))}
      {request.unasked > 0 && <Text dimColor>{`  ${request.unasked} more ${request.unasked === 1 ? 'is' : 'are'} in the report`}</Text>}
      {open && <Text> </Text>}
      {open && <LinesView lines={diff.slice(Math.min(from, last), Math.min(from, last) + height)} />}
      <Text> </Text>
      <Text dimColor>{phraseWrap(keys, width - 4).join('\n')}</Text>
    </Box>
  );
}
