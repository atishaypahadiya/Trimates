import { Box, Text, useApp } from 'ink';
import { useEffect, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import type { BrainChoice } from '../config/store.js';
import { modelName } from '../local/detect.js';
import { resumeBrain } from '../brain/resume.js';
import { isTrusted, trust } from '../config/trust.js';
import type { Services } from '../services.js';
import { Header } from './header.js';
import { printable } from './printable.js';
import { Setup } from './setup/setup.js';
import { TextInput } from './text-input.js';
import { TrustPrompt } from './trust.js';

const PROMPT_COLOR = '#E8A951';

// Indented to the text typed in the box: its border, its padding and the "> ".
const HINT_INDENT = 4;

function Hint({ brain }: { brain: Brain }) {
  return (
    <Box justifyContent="space-between" paddingLeft={HINT_INDENT}>
      <Text dimColor>/ for commands · ? for shortcuts</Text>
      <Text dimColor>{`${printable(modelName(brain.model))} · no agent`}</Text>
    </Box>
  );
}

function Chat({ brain }: { brain: Brain }) {
  const { exit } = useApp();
  const [text, setText] = useState('');
  return (
    <>
      <Box borderStyle="round" borderDimColor paddingX={1}>
        <Text color={PROMPT_COLOR}>{'> '}</Text>
        <TextInput
          value={text}
          onChange={setText}
          onSubmit={(value) => {
            if (value.trim() === '/exit') exit();
          }}
        />
      </Box>
      <Hint brain={brain} />
    </>
  );
}

function Declined() {
  const { exit } = useApp();
  useEffect(() => exit(), [exit]);
  return <Text>Not trusted. Trimates read nothing and stopped.</Text>;
}

type LocalChoice = Extract<BrainChoice, { kind: 'local' }>;
type Stage = { name: 'trust' } | { name: 'declined' } | { name: 'setup'; restart?: LocalChoice } | { name: 'chat'; brain: Brain };

export function App({ version, folder, services }: { version: string; folder: string; services: Services }) {
  const afterTrust = (): Stage => {
    const choice = services.config.read().brain;
    if (choice?.kind === 'local' && choice.file) return { name: 'setup', restart: choice };
    const brain = resumeBrain(services);
    return brain ? { name: 'chat', brain } : { name: 'setup' };
  };
  const [stage, setStage] = useState<Stage>(() => (isTrusted(services.config, folder) ? afterTrust() : { name: 'trust' }));

  const answer = (trusted: boolean) => {
    if (!trusted) return setStage({ name: 'declined' });
    trust(services.config, folder);
    setStage(afterTrust());
  };

  return (
    <Box flexDirection="column">
      <Header version={version} />
      <Text> </Text>
      {stage.name === 'trust' && <TrustPrompt folder={folder} onAnswer={answer} />}
      {stage.name === 'declined' && <Declined />}
      {stage.name === 'setup' && <Setup services={services} {...(stage.restart ? { restart: stage.restart } : {})} onDone={(brain) => setStage({ name: 'chat', brain })} />}
      {stage.name === 'chat' && <Chat brain={stage.brain} />}
    </Box>
  );
}
