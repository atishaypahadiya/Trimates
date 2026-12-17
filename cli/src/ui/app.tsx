import { Text, useApp, useWindowSize } from 'ink';
import { useEffect, useMemo, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { provider, PROVIDERS } from '../brain/providers.js';
import { resumeBrain } from '../brain/resume.js';
import type { BrainChoice } from '../config/store.js';
import { isTrusted, trust } from '../config/trust.js';
import { modelName } from '../local/detect.js';
import type { Services } from '../services.js';
import { entryLines, stack } from './blocks.js';
import { ChatInput } from './chat.js';
import { useConversation } from './conversation.js';
import { headerLines } from './header-lines.js';
import { ModelPicker } from './model-picker.js';
import { Screen } from './screen.js';
import { Setup } from './setup/setup.js';
import { TrustPrompt } from './trust.js';

const COMMANDS = ['/model', '/exit'];

type LocalChoice = Extract<BrainChoice, { kind: 'local' }>;
type Stage = { name: 'trust' } | { name: 'declined' } | { name: 'setup'; restart?: LocalChoice } | { name: 'chat'; brain: Brain };

// Lines to print once the terminal is back, since the alternate screen is gone by then.
export type ExitReport = { lines: string[] };

function Declined({ onExit }: { onExit?: (report: ExitReport) => void }) {
  const { exit } = useApp();
  useEffect(() => {
    onExit?.({ lines: ['Not trusted. Trimates read nothing and stopped.'] });
    exit();
  }, [exit, onExit]);
  return <Text>Not trusted. Trimates read nothing and stopped.</Text>;
}

export function App({ version, folder, services, onExit }: { version: string; folder: string; services: Services; onExit?: (report: ExitReport) => void }) {
  const { exit } = useApp();
  const { columns } = useWindowSize();
  const afterTrust = (): Stage => {
    const choice = services.config.read().brain;
    if (choice?.kind === 'local' && choice.file) return { name: 'setup', restart: choice };
    const brain = resumeBrain(services);
    return brain ? { name: 'chat', brain } : { name: 'setup' };
  };
  const [stage, setStage] = useState<Stage>(() => (isTrusted(services.config, folder) ? afterTrust() : { name: 'trust' }));
  const [picking, setPicking] = useState(false);
  const convo = useConversation(folder);

  const lines = useMemo(() => {
    const blocks = [headerLines(columns, version), ...convo.entries.map((e) => entryLines(e, columns))];
    if (convo.live?.text) blocks.push(entryLines({ kind: 'assistant', text: convo.live.text }, columns));
    return stack(blocks);
  }, [columns, version, convo.entries, convo.live]);
  const tail = `${convo.entries.length}:${convo.live?.text.length ?? -1}`;

  const answer = (trusted: boolean) => {
    if (!trusted) return setStage({ name: 'declined' });
    trust(services.config, folder);
    setStage(afterTrust());
  };

  const command = (line: string) => {
    const name = line.split(/\s+/)[0];
    if (name === '/exit') return exit();
    if (name === '/model') return setPicking(true);
    convo.append({ kind: 'note', text: `${name} is not a command. Commands: ${COMMANDS.join(' ')}` });
  };

  const pickFor = (brain: Brain): { pick?: string } => (PROVIDERS.some((p) => p.id === brain.provider) ? { pick: provider(brain.provider).model } : {});

  const switchModel = (brain: Brain, model: string) => {
    setPicking(false);
    if (model === brain.model) return;
    const config = services.config.read();
    if (config.brain) services.config.write({ ...config, brain: { ...config.brain, model } });
    convo.append({ kind: 'note', text: `Now talking to ${modelName(model)}.` });
    setStage({ name: 'chat', brain: brain.withModel(model) });
  };

  return (
    <Screen lines={lines} tail={tail}>
      <Text> </Text>
      {stage.name === 'trust' && <TrustPrompt folder={folder} onAnswer={answer} />}
      {stage.name === 'declined' && <Declined {...(onExit ? { onExit } : {})} />}
      {stage.name === 'setup' && <Setup services={services} {...(stage.restart ? { restart: stage.restart } : {})} onDone={(brain) => setStage({ name: 'chat', brain })} />}
      {stage.name === 'chat' &&
        (picking ? (
          <ModelPicker brain={stage.brain} {...pickFor(stage.brain)} onPick={(model) => switchModel(stage.brain, model)} onCancel={() => setPicking(false)} />
        ) : (
          <ChatInput
            brain={stage.brain}
            live={convo.live}
            onStop={convo.stop}
            onSubmit={(text) => (text.startsWith('/') ? command(text) : void convo.send(stage.brain, text))}
          />
        ))}
    </Screen>
  );
}
