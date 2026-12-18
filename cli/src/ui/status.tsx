import { Text } from 'ink';
import { useEffect, useState } from 'react';
import { duration } from './blocks.js';

export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// While working: a spinner, a short verb, the time so far and how to stop. `now` freezes it for the gallery and tests.
export function Status({ verb, since, now }: { verb: string; since: number; now?: number }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (now !== undefined) return;
    const timer = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(timer);
  }, [now]);
  const elapsed = (now ?? Date.now()) - since;
  return (
    <Text>
      {`${FRAMES[tick % FRAMES.length]} ${verb}…`}
      <Text dimColor>{`  ${elapsed < 1000 ? '0s' : duration(elapsed)} · esc to interrupt`}</Text>
    </Text>
  );
}
