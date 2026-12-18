import { statSync } from 'node:fs';
import { MAX_ROUNDS, type Workspace } from '../agent/loop.js';
import { Text, useApp, useInput, useWindowSize } from 'ink';
import { Component, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { revoke, savedCredential } from '../auth/chatgpt.js';
import { provider, type ProviderId, PROVIDERS } from '../brain/providers.js';
import { resumeBrain } from '../brain/resume.js';
import type { BrainChoice } from '../config/store.js';
import { isTrusted, trust } from '../config/trust.js';
import { modelName, SERVER_NAMES, type ServerKind } from '../local/detect.js';
import { errorMessage } from '../term/errors.js';
import type { Services } from '../services.js';
import { collapsible, duration, entryLines, runningToolLine, stack } from './blocks.js';
import { ChatInput } from './chat.js';
import { COMMANDS, SHORTCUTS } from './commands.js';
import { useConversation } from './conversation.js';
import { type HeaderInfo, headerLines } from './header-lines.js';
import { ModelPicker } from './model-picker.js';
import type { Draft } from './prompt.js';
import { Screen, TerminalContext } from './screen.js';
import { Setup } from './setup/setup.js';
import { contentWidth } from './theme.js';
import { FRAMES } from './status.js';
import { TrustPrompt } from './trust.js';

const DOUBLE_PRESS_MS = 2000;
// How long the hint line says what a selection copied.
export const TOAST_MS = 1500;
// A run this long rings when it ends, if the terminal is not in front.
const NOTIFY_MS = 30_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const providerName = (choice: Exclude<BrainChoice, { kind: 'local' }>) =>
  choice.kind === 'chatgpt' ? 'ChatGPT plan' : (PROVIDERS.find((p) => p.id === choice.provider)?.name ?? choice.provider);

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
  const { columns, rows } = useWindowSize();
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
  // Where the tools work from: the launch folder until set_workdir moves it, kept with the conversation.
  const [cwd, setCwdState] = useState(() => {
    try {
      if (saved?.cwd && statSync(saved.cwd).isDirectory()) return saved.cwd;
    } catch {}
    return folder;
  });
  const cwdNow = useRef(cwd);
  const workspace: Workspace = {
    cwd: () => cwdNow.current,
    setCwd: (dir) => {
      cwdNow.current = dir;
      setCwdState(dir);
    },
    home: services.home,
    env: services.env,
  };
  const [frame, setFrame] = useState(0);
  const toolsRunning = !!convo.live?.tools.length;
  useEffect(() => {
    if (!toolsRunning) return;
    const timer = setInterval(() => setFrame((f) => f + 1), 100);
    return () => clearInterval(timer);
  }, [toolsRunning]);
  const startedAt = useRef(Date.now());
  const sentHere = useRef(0);
  const [lastCtrlC, setLastCtrlC] = useState(0);
  const [load, setLoad] = useState<Draft | undefined>(undefined);
  const [queued, setQueued] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const terminal = useContext(TerminalContext);
  const [toast, setToast] = useState<string | undefined>(undefined);
  const toastTimer = useRef<NodeJS.Timeout | undefined>(undefined);
  const pbcopyFailed = useRef(false);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  // Both ways at once: pbcopy for this Mac, OSC 52 for a terminal that copies itself, as over SSH.
  const copySelection = (text: string) => {
    terminal?.copy(text);
    services.clipboard(text).catch((error: unknown) => {
      if (pbcopyFailed.current) return;
      pbcopyFailed.current = true;
      convo.append({ kind: 'note', text: `pbcopy failed (${errorMessage(error)}), so selections are copied through the terminal only.` });
    });
    const n = text.split('\n').length;
    setToast(n === 1 ? 'Copied' : `Copied ${n} lines`);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(undefined), TOAST_MS);
  };
  const fill = (text: string) => setLoad((d) => ({ text, seq: (d?.seq ?? 0) + 1 }));

  // Saved after each finished turn, so --continue has it however Trimates stops.
  useEffect(() => {
    if (convo.live || !convo.messages.current.length) return;
    services.sessions.save({ folder, savedAt: new Date().toISOString(), entries: convo.entries, messages: convo.messages.current, ...(cwd !== folder ? { cwd } : {}) });
  }, [convo.entries, convo.live, folder, services.sessions, convo.messages, cwd]);

  const report = (): ExitReport => {
    if (stage.name === 'declined') return { lines: [{ text: 'Not trusted. Trimates read nothing and stopped.' }] };
    if (!convo.messages.current.length) return { lines: [] };
    const n = sentHere.current;
    const model = stage.name === 'chat' ? modelName(stage.brain.model) : undefined;
    const summary = n ? `${plural(n, 'message')}${model ? ` with ${model}` : ''} · ${duration(Date.now() - startedAt.current)}` : 'No new messages.';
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
    if (key.ctrl && input === 'o') {
      const latest = convo.entries.findLastIndex(collapsible);
      if (latest === -1) return;
      // Tools that ran together open together.
      let first = latest;
      while (convo.entries[latest]!.kind === 'tool' && convo.entries[first - 1]?.kind === 'tool') first--;
      const group = Array.from({ length: latest - first + 1 }, (_, i) => first + i).filter((i) => collapsible(convo.entries[i]!));
      return setExpanded((now) => {
        const next = new Set(now);
        const open = next.has(latest);
        for (const i of group) open ? next.delete(i) : next.add(i);
        return next;
      });
    }
    if (!(key.ctrl && input === 'c')) return;
    if (lastCtrlC && Date.now() - lastCtrlC <= DOUBLE_PRESS_MS) return leave();
    setLastCtrlC(Date.now());
    fill('');
    setQueued([]);
    convo.stop();
  });

  const width = contentWidth(columns);
  const info = useMemo((): HeaderInfo => {
    const home = services.home;
    const shown = cwd === home || cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
    if (stage.name !== 'chat') return { folder: shown };
    const choice = services.config.read().brain;
    const where = choice?.kind === 'local' ? (SERVER_NAMES[choice.server as ServerKind] ?? choice.server) : choice ? providerName(choice) : undefined;
    return { ...(where ? { where } : {}), model: modelName(stage.brain.model), folder: shown };
  }, [stage, cwd, services.config]);
  const lines = useMemo(() => {
    // The input takes five rows: a blank one, its two rules, the input row and the status row.
    const blocks = [headerLines(width, version, info, rows - 5)];
    // Tools one after another stack without blank lines between them; a blank line comes before the reply.
    convo.entries.forEach((e, i) => {
      const block = entryLines(e, width, expanded.has(i));
      if (e.kind === 'tool' && convo.entries[i - 1]?.kind === 'tool') blocks.at(-1)!.push(...block);
      else blocks.push(block);
    });
    const running = (convo.live?.tools ?? []).flatMap((t) => runningToolLine(FRAMES[frame % FRAMES.length]!, t.verb, t.target, width));
    if (running.length) {
      if (convo.entries.at(-1)?.kind === 'tool') blocks.at(-1)!.push(...running);
      else blocks.push(running);
    }
    if (convo.live?.text) blocks.push(entryLines({ kind: 'assistant', text: convo.live.text }, width));
    return stack(blocks);
  }, [width, rows, version, info, convo.entries, convo.live, expanded, frame]);
  const tail = `${convo.entries.length}:${convo.live?.text.length ?? -1}`;

  const answer = (trusted: boolean) => {
    if (!trusted) return setStage({ name: 'declined' });
    trust(services.config, folder);
    setStage(afterTrust());
  };

  // True when the command exists; the input box says so when it does not.
  const command = (brain: Brain, name: string, arg: string): boolean => {
    switch (name) {
      case '/exit':
        leave();
        return true;
      case '/model':
        setPicking(true);
        return true;
      case '/help':
        convo.append({ kind: 'info', rows: COMMANDS.map((c) => [c.name, c.description]) }, { kind: 'info', rows: SHORTCUTS });
        return true;
      case '/status': {
        const choice = services.config.read().brain;
        const where = choice?.kind === 'local' ? `${choice.server} at ${choice.url}` : choice ? providerName(choice) : 'not set up';
        convo.append({
          kind: 'info',
          rows: [
            ['Model', modelName(brain.model)],
            ['Runs on', where],
            ['Folder', cwd],
            ['Agent', 'none yet: coding agents come next'],
            ['Conversation', plural(convo.messages.current.filter((m) => m.role === 'user').length, 'message')],
          ],
        });
        return true;
      }
      case '/copy': {
        const last = convo.entries.findLast((e) => e.kind === 'assistant' && e.text.trim() !== '');
        if (!last || last.kind !== 'assistant') {
          convo.append({ kind: 'note', text: 'No reply to copy yet' });
          return true;
        }
        services.clipboard(last.text).then(
          () => convo.append({ kind: 'note', text: 'Copied last reply' }),
          (error: unknown) => convo.append({ kind: 'error', text: 'Could not copy the reply.', hint: errorMessage(error) }),
        );
        return true;
      }
      case '/clear':
        convo.clear();
        setExpanded(new Set());
        return true;
      case '/logout':
        logout();
        return true;
    }
    if (dev && name === '/crash') {
      if (arg === 'later')
        setTimeout(() => {
          throw new Error('a crash asked for with /crash later');
        }, 0);
      else setCrashing(true);
      return true;
    }
    return false;
  };

  const run = (brain: Brain, text: string) => {
    sentHere.current++;
    void convo.send(brain, text, workspace, { maxRounds: services.config.read().toolRounds ?? MAX_ROUNDS }).then(({ outcome, ms }) => {
      if (outcome !== 'stopped' && ms >= NOTIFY_MS && terminal?.focused === false) terminal.notify(`Trimates: ${outcome === 'done' ? 'the reply is ready' : 'the reply failed'} after ${duration(ms)}`);
    });
  };

  const send = (brain: Brain, text: string) => {
    if (convo.live) return setQueued((q) => [...q, text]);
    run(brain, text);
  };

  // A queued message goes when the reply before it is done; an interrupt hands the queue back to the input instead.
  const brainNow = stage.name === 'chat' ? stage.brain : undefined;
  useEffect(() => {
    if (convo.live || !queued.length || !brainNow) return;
    const [next, ...rest] = queued;
    setQueued(rest);
    run(brainNow, next!);
  }, [convo.live, queued, brainNow]);

  const stop = () => {
    convo.stop();
    if (queued.length) {
      fill(queued.join('\n'));
      setQueued([]);
    }
  };

  const history = useMemo(() => convo.entries.flatMap((e) => (e.kind === 'user' ? [e.text] : [])), [convo.entries]);

  // Forgets the model in use and what it was reached with, then goes back to choosing one.
  const logout = () => {
    convo.stop();
    setQueued([]);
    setPicking(false);
    const config = services.config.read();
    const choice = config.brain;
    const { brain: _, ...rest } = config;
    services.config.write(rest);
    const forget = (name: Parameters<typeof services.keys.delete>[0]) => {
      try {
        services.keys.delete(name);
      } catch {}
    };
    const notes: string[] = [];
    if (choice?.kind === 'chatgpt') {
      const credential = savedCredential(services.keys);
      forget('chatgpt');
      notes.push('Signed out of ChatGPT');
      // Removed here first, so an offline sign-out is still a sign-out; OpenAI is told when it can be reached.
      if (credential)
        void revoke(credential, services.chatgpt.endpoints).then((ok) => {
          if (!ok) convo.append({ kind: 'note', text: 'OpenAI could not be reached, so the sign-in was removed from this Mac only.' });
        });
    } else if (choice?.kind === 'api') {
      const p = PROVIDERS.find((x) => x.id === choice.provider);
      forget(choice.provider as ProviderId);
      notes.push(`Signed out of ${p?.name ?? choice.provider}`);
      if (p && services.env[p.envVar]?.trim()) notes.push(`The key comes from ${p.envVar}; Trimates cannot remove it.`);
    } else if (choice?.kind === 'local') {
      notes.push(`Disconnected from ${SERVER_NAMES[choice.server as ServerKind] ?? choice.server}`);
    } else notes.push('Nothing was signed in');
    for (const text of notes) convo.append({ kind: 'note', text });
    setStage({ name: 'setup' });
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

  const notice = lastCtrlC ? 'press Ctrl+C again to exit' : toast;
  return (
    <Screen lines={lines} tail={tail} onCopy={copySelection}>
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
            {...(convo.served ? { served: convo.served } : {})}
            queued={queued}
            history={history}
            commands={dev ? [...COMMANDS, { name: '/crash', description: 'Crash on purpose, to test the way out' }] : COMMANDS}
            {...(load ? { load } : {})}
            {...(notice ? { notice } : {})}
            onStop={stop}
            onSubmit={(text) => send(stage.brain, text)}
            onCommand={(name, arg) => command(stage.brain, name, arg)}
          />
        ))}
      {stage.name !== 'chat' && notice && <Text dimColor>{notice}</Text>}
    </Screen>
  );
}
