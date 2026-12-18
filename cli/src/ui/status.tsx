import { Box, Text } from 'ink';
import { useEffect, useState } from 'react';
import { duration, formatTokens } from './blocks.js';
import { AMBER } from './theme.js';

export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];



type Props = {
  verb: string;
  since: number;
  // Tokens written so far this turn.
  tokens?: number;
  // What the model is doing now: thinking, writing, running 2 tools.
  phase?: string;
  effort?: string;
  tip?: string;
  // Freezes the clock and spinner, for the gallery and tests.
  now?: number;
};

// While working: a spinner, a verb, and in dim what it has cost so far; under it, one tip.
export function Status({ verb, since, tokens, phase, effort, tip, now }: Props) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (now !== undefined) return;
    const timer = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(timer);
  }, [now]);
  const elapsed = (now ?? Date.now()) - since;
  const facts = [elapsed < 1000 ? '0s' : duration(elapsed), ...(tokens ? [`↓ ${formatTokens(tokens)}`] : []), ...(phase ? [phase] : []), ...(effort ? [`effort: ${effort}`] : [])];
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
