import { Box, Text, useInput, useWindowSize } from 'ink';
import { useEffect, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { modelName } from '../local/detect.js';
import type { Live } from './conversation.js';
import { printable } from './printable.js';
import { Status } from './status.js';
import { TextInput } from './text-input.js';
import { AMBER } from './theme.js';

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

// The bottom of the chat: what is working, the input box and the hint line.
type ChatInputProps = {
  brain: Brain;
  live: Live | undefined;
  // Bumped by each Ctrl+C, which clears what is typed.
  clears?: number;
  notice?: string;
  onSubmit: (text: string) => void;
  onStop: () => void;
};

export function ChatInput({ brain, live, clears = 0, notice, onSubmit, onStop }: ChatInputProps) {
  const [text, setText] = useState('');
  useEffect(() => setText(''), [clears]);
  const running = live !== undefined;
  useInput(
    (_input, key) => {
      if (key.escape) onStop();
    },
    { isActive: running },
  );
  return (
    <>
      {live && <Status verb={live.text ? 'Writing' : 'Thinking'} since={live.startedAt} />}
      {live && <Text> </Text>}
      <Box borderStyle="round" borderDimColor paddingX={1}>
        <Text color={AMBER}>{'> '}</Text>
        <TextInput
          value={text}
          onChange={setText}
          active={!running}
          onCancel={() => setText('')}
          onSubmit={(value) => {
            const message = value.trim();
            if (!message) return;
            setText('');
            onSubmit(message);
          }}
        />
      </Box>
      <Hint brain={brain} running={running} {...(notice ? { notice } : {})} />
    </>
  );
}
