import { Box, Text, useInput, useWindowSize } from 'ink';
import { useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { modelName } from '../local/detect.js';
import type { Command } from './commands.js';
import type { Live, Served } from './conversation.js';
import { printable } from './printable.js';
import { type Draft, PromptBox } from './prompt.js';
import { type Run, Runs } from './runs.js';
import { Status } from './status.js';
import { contentWidth } from './theme.js';

// In a narrow window the hint keeps its first part and the model's name is cut, so it stays one line.
function Hint({ brain, served, notice }: { brain: Brain; served?: Served; notice?: string }) {
  const width = contentWidth(useWindowSize().columns);
  // The model that last answered, while the brain is still the one that asked it.
  const model = served?.asked === brain.model ? served.model : brain.model;
  // The program asks apps to say when a request uses the person's ChatGPT plan.
  const right = `${printable(modelName(model))}${brain.provider === 'chatgpt' ? ' · Using ChatGPT plan' : ''} · no agent`;
  const full = notice ?? '/ for commands · esc to stop';
  const left = full.length + 2 + right.length <= width ? full : full.split(' · ')[0]!;
  return (
    <Box justifyContent="space-between">
      <Box flexShrink={0} marginRight={2}>
        <Text dimColor>{left}</Text>
      </Box>
      <Text dimColor wrap="truncate-end">
        {right}
      </Text>
    </Box>
  );
}

type ChatInputProps = {
  brain: Brain;
  live: Live | undefined;
  served?: Served;
  queued: string[];
  runs?: Run[];
  history: string[];
  commands: Command[];
  load?: Draft;
  notice?: string;
  onSubmit: (text: string) => void;
  onCommand: (name: string, arg: string) => boolean;
  onStop: () => void;
};

// The bottom of the chat: what is working, what waits its turn, the input box and the hint line.
export function ChatInput({ brain, live, served, queued, runs = [], history, commands, load, notice, onSubmit, onCommand, onStop }: ChatInputProps) {
  const running = live !== undefined || runs.length > 0;
  const [inRuns, setInRuns] = useState(false);
  useInput(
    (_input, key) => {
      if (key.escape) onStop();
    },
    { isActive: running },
  );
  return (
    <>
      {live && <Status verb={live.text ? 'Writing' : 'Thinking'} since={live.startedAt} />}
      {queued.map((text, i) => (
        <Text key={i} dimColor wrap="truncate-end">
          {`> ${printable(text.split('\n')[0]!)}  · queued`}
        </Text>
      ))}
      {(live || queued.length > 0) && <Text> </Text>}
      <PromptBox
        active={!inRuns}
        history={history}
        commands={commands}
        {...(load ? { load } : {})}
        hint={<Hint brain={brain} {...(served ? { served } : {})} {...(notice ? { notice } : {})} />}
        onSubmit={onSubmit}
        onCommand={onCommand}
        {...(runs.length ? { onDownOut: () => setInRuns(true) } : {})}
        below={<Runs runs={runs} focused={inRuns} onLeave={() => setInRuns(false)} />}
      />
    </>
  );
}
