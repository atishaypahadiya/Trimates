import { Box, Text, useApp, useInput } from 'ink';
import { useEffect, useState } from 'react';
import type { ConfigStore } from '../config/store.js';
import { isTrusted, trust } from '../config/trust.js';
import { Header } from './header.js';
import { TrustPrompt } from './trust.js';

const PROMPT_COLOR = '#E8A951';

export type Services = { config: ConfigStore };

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

function Declined() {
  const { exit } = useApp();
  useEffect(() => exit(), [exit]);
  return <Text>Not trusted. Trimates read nothing and stopped.</Text>;
}

type Stage = 'trust' | 'declined' | 'chat';

export function App({ version, folder, services }: { version: string; folder: string; services: Services }) {
  const [stage, setStage] = useState<Stage>(() => (isTrusted(services.config, folder) ? 'chat' : 'trust'));

  const answer = (trusted: boolean) => {
    if (!trusted) return setStage('declined');
    trust(services.config, folder);
    setStage('chat');
  };

  return (
    <Box flexDirection="column">
      <Header version={version} />
      <Text> </Text>
      {stage === 'trust' && <TrustPrompt folder={folder} onAnswer={answer} />}
      {stage === 'declined' && <Declined />}
      {stage === 'chat' && (
        <>
          <Input />
          <Hint />
        </>
      )}
    </Box>
  );
}
