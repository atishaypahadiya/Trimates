import { Box, Text } from 'ink';
import { useEffect, useState } from 'react';
import { duration } from './blocks.js';
import { AMBER } from './theme.js';

export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// About four characters a token: close enough to watch a reply grow, and the providers' counts only
// arrive when it ends.
export function tokens(characters: number): string {
  const n = Math.round(characters / 4);
  return n < 1000 ? `${n} tokens` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k tokens`;
}

type Props = {
  verb: string;
  since: number;
  // Characters received so far, shown as an estimate of tokens.
  received?: number;
  // What the model is doing now: thinking, writing, running 2 tools.
  phase?: string;
  effort?: string;
  tip?: string;
  // Freezes the clock and spinner, for the gallery and tests.
  now?: number;
};

// While working: a spinner, a verb, and in dim what it has cost so far; under it, one tip.
export function Status({ verb, since, received, phase, effort, tip, now }: Props) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (now !== undefined) return;
    const timer = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(timer);
  }, [now]);
  const elapsed = (now ?? Date.now()) - since;
  const facts = [elapsed < 1000 ? '0s' : duration(elapsed), ...(received ? [`↓ ${tokens(received)}`] : []), ...(phase ? [phase] : []), ...(effort ? [`effort: ${effort}`] : [])];
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text color={AMBER}>{FRAMES[tick % FRAMES.length]}</Text>
        {` ${verb}… `}
        <Text dimColor>{`(${facts.join(' · ')})`}</Text>
      </Text>
      {tip && <Text dimColor wrap="truncate-end">{`  └ Tip: ${tip}`}</Text>}
    </Box>
  );
}
