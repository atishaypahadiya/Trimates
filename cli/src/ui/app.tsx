import { Text, useApp, useInput, useWindowSize } from 'ink';
import { Component, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { provider, PROVIDERS } from '../brain/providers.js';
import { resumeBrain } from '../brain/resume.js';
import type { BrainChoice } from '../config/store.js';
import { isTrusted, trust } from '../config/trust.js';
import { modelName } from '../local/detect.js';
import type { Services } from '../services.js';
import { duration, entryLines, stack } from './blocks.js';
import { ChatInput } from './chat.js';
import { useConversation } from './conversation.js';
import { headerLines } from './header-lines.js';
import { ModelPicker } from './model-picker.js';
import { Screen } from './screen.js';
import { Setup } from './setup/setup.js';
import { TrustPrompt } from './trust.js';

const COMMANDS = ['/model', '/exit'];
const DOUBLE_PRESS_MS = 2000;

type LocalChoice = Extract<BrainChoice, { kind: 'local' }>;
type Stage = { name: 'trust' } | { name: 'declined' } | { name: 'setup'; restart?: LocalChoice } | { name: 'chat'; brain: Brain };

// What to print once the terminal is back, since the alternate screen is gone by then. dim marks secondary lines.
export type ExitReport = { lines: { text: string; dim?: boolean }[] };

type Props = {
  version: string;
  folder: string;
  services: Services;
  resume?: boolean;
  // Development only: /crash, to prove every way out restores the terminal.
  dev?: boolean;
  onReport?: (report: ExitReport) => void;
  onCrash?: (error: unknown) => void;
};

// A fault while drawing goes to onCrash, which logs it and restores the terminal; Ink's own error screen would show the stack.
class Boundary extends Component<{ onCrash?: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  // Unmounting from inside React's commit would hand the error to Ink's error screen instead.
  override componentDidCatch(error: unknown) {
    setTimeout(() => this.props.onCrash?.(error), 0);
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Crash(): ReactNode {
  throw new Error('a crash asked for with /crash');
}

export function App(props: Props) {
  return (
    <Boundary {...(props.onCrash ? { onCrash: props.onCrash } : {})}>
      <Shell {...props} />
    </Boundary>
  );
}

function Shell({ version, folder, services, resume = false, dev = false, onReport }: Props) {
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
  const [crashing, setCrashing] = useState(false);
  const [saved] = useState(() => (resume && isTrusted(services.config, folder) ? services.sessions.load(folder) : undefined));
  const convo = useConversation(folder, saved ? { entries: [...saved.entries, { kind: 'note', text: 'Continuing the last conversation in this folder.' }], messages: saved.messages } : resume ? { entries: [{ kind: 'note', text: 'No earlier conversation in this folder. This is a new one.' }] } : {});
  const startedAt = useRef(Date.now());
  const sentHere = useRef(0);
  const [lastCtrlC, setLastCtrlC] = useState(0);
  const [clears, setClears] = useState(0);

  // Saved after each finished turn, so --continue has it however Trimates stops.
  useEffect(() => {
    if (convo.live || !convo.messages.current.length) return;
    services.sessions.save({ folder, savedAt: new Date().toISOString(), entries: convo.entries, messages: convo.messages.current });
  }, [convo.entries, convo.live, folder, services.sessions, convo.messages]);

  const report = (): ExitReport => {
    if (stage.name === 'declined') return { lines: [{ text: 'Not trusted. Trimates read nothing and stopped.' }] };
    if (!convo.messages.current.length) return { lines: [] };
    const n = sentHere.current;
    const model = stage.name === 'chat' ? modelName(stage.brain.model) : undefined;
    const summary = n ? `${n} ${n === 1 ? 'message' : 'messages'}${model ? ` with ${model}` : ''} · ${duration(Date.now() - startedAt.current)}` : 'No new messages.';
    return { lines: [{ text: summary, dim: true }, { text: 'Resume with trimates --continue' }] };
  };
  useEffect(() => {
    onReport?.(report());
  });

  const leave = () => {
    onReport?.(report());
    exit();
  };

  useEffect(() => {
    if (stage.name !== 'declined') return;
    onReport?.(report());
    exit();
  });

  useEffect(() => {
    if (!lastCtrlC) return;
    const timer = setTimeout(() => setLastCtrlC(0), DOUBLE_PRESS_MS);
    return () => clearTimeout(timer);
  }, [lastCtrlC]);

  useInput((input, key) => {
    if (!(key.ctrl && input === 'c')) return;
    if (lastCtrlC && Date.now() - lastCtrlC <= DOUBLE_PRESS_MS) return leave();
    setLastCtrlC(Date.now());
    setClears((c) => c + 1);
    convo.stop();
  });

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
    const [name, arg] = line.split(/\s+/);
    if (name === '/exit') return leave();
    if (name === '/model') return setPicking(true);
    if (dev && name === '/crash') {
      if (arg === 'later')
        return void setTimeout(() => {
          throw new Error('a crash asked for with /crash later');
        }, 0);
      return setCrashing(true);
    }
    convo.append({ kind: 'note', text: `${name} is not a command. Commands: ${COMMANDS.join(' ')}` });
  };

  const send = (brain: Brain, text: string) => {
    sentHere.current++;
    void convo.send(brain, text);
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

  const notice = lastCtrlC ? 'press Ctrl+C again to exit' : undefined;
  return (
    <Screen lines={lines} tail={tail}>
      {crashing && <Crash />}
      <Text> </Text>
      {stage.name === 'trust' && <TrustPrompt folder={folder} onAnswer={answer} />}
      {stage.name === 'declined' && <Text>Not trusted. Trimates read nothing and stopped.</Text>}
      {stage.name === 'setup' && <Setup services={services} {...(stage.restart ? { restart: stage.restart } : {})} onDone={(brain) => setStage({ name: 'chat', brain })} />}
      {stage.name === 'chat' &&
        (picking ? (
          <ModelPicker brain={stage.brain} {...pickFor(stage.brain)} onPick={(model) => switchModel(stage.brain, model)} onCancel={() => setPicking(false)} />
        ) : (
          <ChatInput
            brain={stage.brain}
            live={convo.live}
            clears={clears}
            {...(notice ? { notice } : {})}
            onStop={convo.stop}
            onSubmit={(text) => (text.startsWith('/') ? command(text) : send(stage.brain, text))}
          />
        ))}
      {stage.name !== 'chat' && notice && <Text dimColor>{notice}</Text>}
    </Screen>
  );
}
