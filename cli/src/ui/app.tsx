import { Box, Static, Text, useApp } from 'ink';
import { useEffect, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { resumeBrain } from '../brain/resume.js';
import type { BrainChoice } from '../config/store.js';
import { isTrusted, trust } from '../config/trust.js';
import type { Services } from '../services.js';
import { provider, PROVIDERS } from '../brain/providers.js';
import { modelName } from '../local/detect.js';
import { Chat, type Entry, EntryView } from './chat.js';
import { ModelPicker } from './model-picker.js';
import { Header } from './header.js';
import { Setup } from './setup/setup.js';
import { TrustPrompt } from './trust.js';

function Declined() {
  const { exit } = useApp();
  useEffect(() => exit(), [exit]);
  return <Text>Not trusted. Trimates read nothing and stopped.</Text>;
}

const COMMANDS = ['/model', '/exit'];

type LocalChoice = Extract<BrainChoice, { kind: 'local' }>;
type Stage = { name: 'trust' } | { name: 'declined' } | { name: 'setup'; restart?: LocalChoice } | { name: 'chat'; brain: Brain };
type Item = { kind: 'header' } | Entry;

export function App({ version, folder, services }: { version: string; folder: string; services: Services }) {
  const { exit } = useApp();
  const afterTrust = (): Stage => {
    const choice = services.config.read().brain;
    if (choice?.kind === 'local' && choice.file) return { name: 'setup', restart: choice };
    const brain = resumeBrain(services);
    return brain ? { name: 'chat', brain } : { name: 'setup' };
  };
  const [stage, setStage] = useState<Stage>(() => (isTrusted(services.config, folder) ? afterTrust() : { name: 'trust' }));
  // The header follows the window's width until the first message; then it scrolls away with the conversation.
  const [items, setItems] = useState<Item[]>([]);
  const [picking, setPicking] = useState(false);
  const append = (entry: Entry) => setItems((now) => [...(now.length ? now : [{ kind: 'header' } as const]), entry]);

  const answer = (trusted: boolean) => {
    if (!trusted) return setStage({ name: 'declined' });
    trust(services.config, folder);
    setStage(afterTrust());
  };

  const command = (line: string): boolean => {
    const name = line.split(/\s+/)[0];
    if (name === '/exit') {
      exit();
      return true;
    }
    if (name === '/model') {
      setPicking(true);
      return true;
    }
    append({ kind: 'note', text: `${name} is not a command. Commands: ${COMMANDS.join(' ')}` });
    return true;
  };

  const pickFor = (brain: Brain): { pick?: string } => (PROVIDERS.some((p) => p.id === brain.provider) ? { pick: provider(brain.provider).model } : {});

  const switchModel = (brain: Brain, model: string) => {
    setPicking(false);
    if (model === brain.model) return;
    const config = services.config.read();
    if (config.brain) services.config.write({ ...config, brain: { ...config.brain, model } });
    append({ kind: 'note', text: `Now talking to ${modelName(model)}.` });
    setStage({ name: 'chat', brain: brain.withModel(model) });
  };

  return (
    <Box flexDirection="column">
      <Static items={items}>
        {(item, i) =>
          item.kind === 'header' ? (
            <Box key={i} flexDirection="column">
              <Header version={version} />
              <Text> </Text>
            </Box>
          ) : (
            <Box key={i} marginBottom={1}>
              <EntryView entry={item} />
            </Box>
          )
        }
      </Static>
      {items.length === 0 && (
        <>
          <Header version={version} />
          <Text> </Text>
        </>
      )}
      {stage.name === 'trust' && <TrustPrompt folder={folder} onAnswer={answer} />}
      {stage.name === 'declined' && <Declined />}
      {stage.name === 'setup' && <Setup services={services} {...(stage.restart ? { restart: stage.restart } : {})} onDone={(brain) => setStage({ name: 'chat', brain })} />}
      {stage.name === 'chat' && (
        <Chat
          brain={stage.brain}
          folder={folder}
          onEntry={append}
          onCommand={command}
          overlay={picking && <ModelPicker brain={stage.brain} {...pickFor(stage.brain)} onPick={(model) => switchModel(stage.brain, model)} onCancel={() => setPicking(false)} />}
        />
      )}
    </Box>
  );
}
