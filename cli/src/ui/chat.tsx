import { Box, Text, useInput, useWindowSize } from 'ink';
import { useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { modelName } from '../local/detect.js';
import type { Command } from './commands.js';
import type { Live } from './conversation.js';
import { printable } from './printable.js';
import { type Draft, PromptBox } from './prompt.js';
import { type Run, Runs } from './runs.js';
import { Status } from './status.js';

// Indented to the text typed in the box: its border, its padding and the "> ".
const HINT_INDENT = 4;

// In a narrow window the hint keeps its first part and the model's name is cut, so it stays one line.
function Hint({ brain, running, notice }: { brain: Brain; running: boolean; notice?: string }) {
  const { columns } = useWindowSize();
  const right = `${printable(modelName(brain.model))} · no agent`;
  const full = notice ?? (running ? 'esc to interrupt' : '/ for commands · ? for shortcuts');
  const left = HINT_INDENT + full.length + 2 + right.length <= columns ? full : full.split(' · ')[0]!;
  return (
    <Box justifyContent="space-between" paddingLeft={HINT_INDENT}>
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
export function ChatInput({ brain, live, queued, runs = [], history, commands, load, notice, onSubmit, onCommand, onStop }: ChatInputProps) {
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
        hint={<Hint brain={brain} running={running} {...(notice ? { notice } : {})} />}
        onSubmit={onSubmit}
        onCommand={onCommand}
        {...(runs.length ? { onDownOut: () => setInRuns(true) } : {})}
        below={<Runs runs={runs} focused={inRuns} onLeave={() => setInRuns(false)} />}
      />
    </>
  );
}
