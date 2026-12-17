import { Box, Text, useApp, useInput } from 'ink';
import { useState } from 'react';
import { Header } from './header.js';

const PROMPT_COLOR = '#E8A951';

function Input() {
  const { exit } = useApp();
  const [text, setText] = useState('');

  useInput((input, key) => {
    if (key.return) {
      if (text.trim() === '/exit') exit();
      return;
    }
    if (key.backspace || key.delete) {
      setText((t) => t.slice(0, -1));
      return;
    }
    if (key.ctrl || key.meta || key.escape || key.tab || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow) return;
    setText((t) => t + input);
  });

  return (
    <Box borderStyle="round" borderDimColor paddingX={1}>
      <Text>
        <Text color={PROMPT_COLOR}>{'> '}</Text>
        {text}
        <Text inverse> </Text>
      </Text>
    </Box>
  );
}

// Indented to the text typed in the box: its border, its padding and the "> ".
const HINT_INDENT = 4;

function Hint() {
  return (
    <Box justifyContent="space-between" paddingLeft={HINT_INDENT}>
      <Text dimColor>/ for commands · ? for shortcuts</Text>
      <Text dimColor>no model · no agent</Text>
    </Box>
  );
}

export function App({ version }: { version: string }) {
  return (
    <Box flexDirection="column">
      <Header version={version} />
      <Text> </Text>
      <Input />
      <Hint />
    </Box>
  );
}
