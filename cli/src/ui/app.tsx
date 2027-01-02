import { spawn } from 'node:child_process';
import { CLAUDE_CODE_OFF } from '../brain/claude-code.js';
import { statSync } from 'node:fs';
import { BackgroundShells, type Job } from '../agent/background.js';
import { AgentRuns } from '../agents/runs.js';
import { AGENT_TIMEOUT_MS } from '../agents/runner.js';
import { AGENTS, type AgentId, isAgentId } from '../agents/agents.js';
import { type Detected, detectAgents } from '../agents/detect.js';
import { detectInspectors, type InspectorFound, inspectorOf } from '../inspectors/index.js';
import { Ambient } from '../agent/ambient.js';
import { describeReferences, MentionIndex, references } from './mentions.js';
import { MAX_ROUNDS, specsFor, type Workspace } from '../agent/loop.js';
import { declinedRun, RUN_USAGE, RUN_WITHOUT_MODEL, runCommand, withoutModel } from '../agent/run-command.js';
import { systemPrompt } from '../brain/system.js';
import { jobState } from '../tools/commands.js';
import { isSecret, oneLine, resolvePath, tidy } from '../tools/paths.js';
import { type Mode, MODES, SessionRules } from '../tools/permissions.js';
import { KILL_GRACE_MS } from '../tools/shell.js';
import { forModel } from '../tools/truncate.js';
import { Text, useApp, useInput, useWindowSize } from 'ink';
import { Component, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Brain } from '../brain/brain.js';
import { revoke, savedCredential } from '../auth/chatgpt.js';
import { provider, type ProviderId, PROVIDERS } from '../brain/providers.js';
import { NO_MODEL } from '../brain/no-model.js';
import { resumeBrain } from '../brain/resume.js';
import type { BrainChoice } from '../config/store.js';
import { isTrusted, trust } from '../config/trust.js';
import { modelName, SERVER_NAMES, type ServerKind } from '../local/detect.js';
import { errorMessage, scrub } from '../term/errors.js';
import type { Services } from '../services.js';
import { ctrlOGroup, duration, entryLines, runningRunLines, runningToolLine, stack } from './blocks.js';
import { ChatInput } from './chat.js';
import { instructionTokens, windowNote } from './window.js';
import { COMMANDS, SHORTCUTS } from './commands.js';
import { useConversation } from './conversation.js';
import { type HeaderInfo, headerLines } from './header-lines.js';
import { type AgentChoice, AgentPicker } from './agent-picker.js';
import { ModelPicker } from './model-picker.js';
import { lingers } from './jobs.js';
import { OfferPermission } from './offer.js';
import { CommandPermission } from './permission.js';
import type { PromptHandle } from './prompt.js';
import { Screen, TerminalContext } from './screen.js';
import { Setup } from './setup/setup.js';
import { contentWidth } from './theme.js';
import { FRAMES } from './status.js';
import { TrustPrompt } from './trust.js';
import { VM_PROVER } from '../run/vm.js';

export const DOUBLE_PRESS_MS = 2000;
// A finished background shell stays under the input this long.
// What a ! command keeps of its output, for the screen and the model.
const BANG_LINES = 2000;
// How long the hint line says what a selection copied.
export const TOAST_MS = 1500;
// A run this long rings when it ends, if the terminal is not in front.
const NOTIFY_MS = 30_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Shown under the working line when nothing on the screen calls for a tip of its own; one a turn.
const TIPS = ['Start a message with ! to run a shell command yourself', 'Keep typing: a message sent now waits its turn', '/permissions lists what runs without asking this session'];
const providerName = (choice: Exclude<BrainChoice, { kind: 'local' }>) =>
  choice.kind === 'none' ? 'nothing: /model connects a model' : choice.kind === 'chatgpt' ? 'ChatGPT plan' : choice.kind === 'claude-code' ? 'Claude Code' : (PROVIDERS.find((p) => p.id === choice.provider)?.name ?? choice.provider);

type LocalChoice = Extract<BrainChoice, { kind: 'local' }>;
// back: the brain in use when the person chose another provider from /model, kept until they pick one.
// was: what it was reached with, to say afterwards what stays signed in.
type Stage = { name: 'trust' } | { name: 'declined' } | { name: 'setup'; restart?: LocalChoice; back?: Brain; was?: BrainChoice } | { name: 'chat'; brain: Brain };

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

const MODE_NOTE: Record<Mode, string> = {
  ask: 'Every command that changes something asks first. Answer "don\'t ask again" to allow one for this session.',
  auto: 'Auto mode: a command that "don\'t ask again" could allow runs without asking. Anything Trimates warns about still asks, and credentials stay refused.',
  'read-only': 'Read-only mode: only commands that read run, and nothing is fetched from this computer or its network.',
};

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
  const offAgent = (id: AgentId) => (id === 'claude' && !services.claudeCode ? CLAUDE_CODE_OFF : undefined);
  const afterTrust = (): Stage => {
    const choice = services.config.read().brain;
    if (choice?.kind === 'local' && choice.file) return { name: 'setup', restart: choice };
    const brain = resumeBrain(services);
    return brain ? { name: 'chat', brain } : { name: 'setup' };
  };
  const [stage, setStage] = useState<Stage>(() => (isTrusted(services.config, folder) ? afterTrust() : { name: 'trust' }));
  const talking = useRef<Brain | undefined>(undefined);
  talking.current = stage.name === 'chat' ? stage.brain : undefined;
  // A brain no longer in use, nor kept to go back to, ends what it keeps running.
  const lastBrain = useRef<Brain | undefined>(undefined);
  useEffect(() => {
    const now = stage.name === 'chat' ? stage.brain : stage.name === 'setup' ? stage.back : undefined;
    if (lastBrain.current && lastBrain.current !== now) void lastBrain.current.close?.();
    lastBrain.current = now;
  }, [stage]);
  useEffect(() => () => void lastBrain.current?.close?.(), []);
  const [picking, setPicking] = useState(false);
  const [pickingAgent, setPickingAgent] = useState(false);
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
  // For the whole session: what the person allowed without asking, and the shells running in the background.
  const [rules] = useState(() => new SessionRules());
  // Kept on the rules, where the tools read it as they run, and here to redraw the footer.
  const [mode, setMode] = useState<Mode>(rules.mode);
  const cycleMode = () => {
    rules.mode = MODES[(MODES.indexOf(rules.mode) + 1) % MODES.length]!;
    setMode(rules.mode);
  };
  const [jobs] = useState(() => new BackgroundShells(services.env));
  const [agentRuns] = useState(() => new AgentRuns());
  // Read by the tool as it runs, so a choice made with /agent mid-session counts at once.
  const agentNow = useRef<AgentId | undefined>(undefined);
  const lastLook = useRef<Promise<Detected[]> | undefined>(undefined);
  const inspectorLook = useRef<Promise<InspectorFound[]> | undefined>(undefined);
  const [ambient] = useState(() => new Ambient(services.home, services.env, services.lookBudgetMs));
  // The files @ suggests, read the first time @ is typed in a folder; the screen redraws as they come in.
  const [, setFilesRead] = useState(0);
  const [mentionIndex] = useState(() => new MentionIndex(services.home, () => setFilesRead((n) => n + 1)));
  const workspace: Workspace = {
    cwd: () => cwdNow.current,
    setCwd: (dir) => {
      cwdNow.current = dir;
      setCwdState(dir);
    },
    home: services.home,
    env: services.env,
    jobs,
    agents: {
      chosen: () => agentNow.current,
      // Only while no agent was ever chosen: a choice made with /agent, none included, stands.
      same: (always) => {
        const config = services.config.read();
        const brain = talking.current;
        if ((config.agent !== undefined && !always) || !brain || !config.brain) return undefined;
        if (config.brain.kind === 'none') return { kind: 'none' };
        if (config.brain.kind === 'claude-code') return { kind: 'agent', agent: 'claude' };
        if (config.brain.kind === 'local') return { kind: 'talks-only', name: modelName(brain.model) };
        return { kind: 'brain', name: modelName(brain.model), brain };
      },
      off: offAgent,
      // Nothing can start an agent that is off: it has no path.
      path: async (id) => {
        if (id === 'claude' && !services.claudeCode) return undefined;
        const look = (await lastLook.current)?.find((d) => d.id === id);
        return look?.status === 'found' ? look.path : undefined;
      },
      runs: agentRuns,
      timeoutMs: services.config.read().agentTimeoutMs ?? AGENT_TIMEOUT_MS,
      trimatesHome: services.trimatesHome,
    },
    inspectors: {
      root: folder,
      // One not found at start is looked for again, so installing it mid-session needs no restart.
      found: async (id) => {
        const first = (await (inspectorLook.current ??= detectInspectors(services.env, undefined, services.bundledInspectors))).find((f) => f.id === id);
        if (first?.status === 'found') return first;
        inspectorLook.current = detectInspectors(services.env, undefined, services.bundledInspectors);
        return (await inspectorLook.current).find((f) => f.id === id);
      },
      runs: agentRuns,
      trimatesHome: services.trimatesHome,
      prover: VM_PROVER,
    },
  };
  // What the next message tells the model first: ! commands the person ran since the last one.
  const context = useRef<string[]>([]);
  const [bang, setBang] = useState<{ command: string; output: string[]; startedAt: number } | undefined>(undefined);
  const bangStop = useRef<(() => void) | undefined>(undefined);
  const [, setJobTick] = useState(0);
  const [frame, setFrame] = useState(0);
  const toolsRunning = !!convo.live?.tools.length || jobs.running().length > 0 || agentRuns.running().length > 0 || bang !== undefined;
  useEffect(() => {
    if (!toolsRunning) return;
    const timer = setInterval(() => setFrame((f) => f + 1), 100);
    return () => clearInterval(timer);
  }, [toolsRunning]);
  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    const changed = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        setJobTick((n) => n + 1);
      }, 100);
    };
    // A job that ends while the person is in another window rings, as a long reply does.
    const ended = (job: Job) => {
      if (terminal?.focused === false) terminal.notify(`Trimates: ${job.label} ${jobState(job)}`);
    };
    jobs.on('change', changed);
    jobs.on('end', ended);
    agentRuns.on('change', changed);
    return () => {
      clearTimeout(timer);
      jobs.off('change', changed);
      jobs.off('end', ended);
      agentRuns.off('change', changed);
      void agentRuns.stopAll();
      // Closed from outside, by SIGTERM or the terminal going away: the jobs go at once, and the summary still counts them.
      const running = jobs.running().length;
      if (running && !leaving.current) {
        stoppedJobs.current = running;
        onReport?.(reportNow.current());
      }
      jobs.killAll();
    };
  }, []);
  const stoppedJobs = useRef(0);
  const leaving = useRef(false);
  const startedAt = useRef(Date.now());
  const sentHere = useRef(0);
  const [lastCtrlC, setLastCtrlC] = useState(0);
  const prompt = useRef<PromptHandle>(null);
  const [queued, setQueued] = useState<string[]>([]);
  // The queue as of the last render, for a key that takes from it before the next.
  const queuedNow = useRef<string[]>([]);
  queuedNow.current = queued;
  // After Esc the queue waits for the person rather than going on; sending anything lets it go on again.
  const [held, setHeld] = useState(false);
  // Taken from the queue by ctrl+x ctrl+s, to send once the reply it stopped has ended.
  const sendNext = useRef<string | undefined>(undefined);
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

  // Saved after each finished turn, so --continue has it however Trimates stops.
  useEffect(() => {
    if (convo.live || !convo.messages.current.length) return;
    services.sessions.save({ folder, savedAt: new Date().toISOString(), entries: convo.entries, messages: convo.messages.current, ...(cwd !== folder ? { cwd } : {}) });
  }, [convo.entries, convo.live, folder, services.sessions, convo.messages, cwd]);

  const report = (): ExitReport => {
    if (stage.name === 'declined') return { lines: [{ text: 'Not trusted. Trimates read nothing and stopped.' }] };
    const stopped = stoppedJobs.current ? [{ text: `Stopped ${plural(stoppedJobs.current, 'background job')}`, dim: true }] : [];
    if (!convo.messages.current.length) return { lines: stopped };
    const n = sentHere.current;
    const model = stage.name === 'chat' && stage.brain.provider !== NO_MODEL ? modelName(stage.brain.model) : undefined;
    const summary = n ? `${plural(n, 'message')}${model ? ` with ${model}` : ''} · ${duration(Date.now() - startedAt.current)}` : 'No new messages.';
    return { lines: [{ text: summary, dim: true }, ...stopped, { text: 'Resume with trimates --continue' }] };
  };
  const reportNow = useRef(report);
  reportNow.current = report;
  useEffect(() => {
    onReport?.(report());
  });

  // Background shells are stopped first, and the summary says how many there were.
  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    bangStop.current?.();
    const running = jobs.running().length;
    const finish = () => {
      stoppedJobs.current = running;
      onReport?.(report());
      exit();
    };
    const asking = agentRuns.running().filter((r) => r.kind === 'agent').length;
    const scanning = agentRuns.running().length - asking;
    if (!running && !asking && !scanning) return finish();
    setToast(running ? `Stopping ${plural(running, 'background job')}…` : asking ? `Stopping ${plural(asking, 'coding agent')}…` : `Stopping ${plural(scanning, 'scan')}…`);
    void Promise.all([jobs.shutdown(), agentRuns.stopAll()]).then(finish);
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
      // A question with details takes Ctrl+O for them.
      if (convo.asking && (convo.asking.offer || (convo.asking.request.facts && convo.asking.request.reason))) return;
      const group = ctrlOGroup(convo.entries, !!convo.live?.tools.length);
      if (!group.length) return;
      return setExpanded((now) => {
        const next = new Set(now);
        const open = next.has(group.at(-1)!);
        for (const i of group) open ? next.delete(i) : next.add(i);
        return next;
      });
    }
    if (!(key.ctrl && input === 'c')) return;
    if (lastCtrlC && Date.now() - lastCtrlC <= DOUBLE_PRESS_MS) return leave();
    setLastCtrlC(Date.now());
    // Emptied now rather than a render later: keys typed right after Ctrl+C go into the empty box, not out with it.
    prompt.current?.clear();
    setQueued([]);
    setHeld(false);
    sendNext.current = undefined;
    convo.stop();
    bangStop.current?.();
  });

  // A quiet look at the folder for the model, once it is trusted and the chat is on screen, and again on
  // each move; a turn waits for it at most its short budget.
  const chatting = stage.name === 'chat';
  useEffect(() => {
    if (!chatting) return;
    const later = setTimeout(() => {
      // A brain slow to start starts now, with the look at the folder when it is back, so the first message
      // does not wait for it.
      const brain = talking.current;
      if (brain?.prepare) void ambient.look(cwd).then(() => brain.prepare!(systemPrompt(cwd, services.home, ambient.now(cwd)), specsFor(brain, offAgent)));
      else void ambient.look(cwd);
    }, 0);
    return () => clearTimeout(later);
  }, [chatting, cwd, ambient]);

  // The coding agent chosen with /agent, and what the last look on PATH found. Until that look is back the
  // choice stands; after it, an agent no longer there is not used.
  const [agentChoice, setAgentChoice] = useState<AgentChoice>(() => {
    const saved = services.config.read().agent;
    return isAgentId(saved) ? saved : saved === undefined ? 'same' : 'none';
  });
  const [detected, setDetected] = useState<Detected[] | undefined>(undefined);
  const detect = useCallback(() => {
    const look = detectAgents(services.env).then((d) => (setDetected(d), d));
    lastLook.current = look;
    return look;
  }, [services.env]);
  // The picker shows no agent that is off, installed or not.
  const detectShown = useCallback(() => detect().then((d) => d.filter((x) => !offAgent(x.id))), [detect]);
  useEffect(() => {
    if (!chatting) return;
    void detect();
    inspectorLook.current = detectInspectors(services.env, undefined, services.bundledInspectors);
  }, [chatting, detect, services.env]);
  const chosenFound = agentChoice === 'none' || agentChoice === 'same' ? undefined : detected?.find((d) => d.id === agentChoice);
  const agentGone = agentChoice !== 'none' && agentChoice !== 'same' && !offAgent(agentChoice) && chosenFound !== undefined && chosenFound.status !== 'found';
  const activeAgent = agentChoice === 'none' || agentChoice === 'same' || agentGone ? undefined : agentChoice;
  agentNow.current = activeAgent;
  const goneNoted = useRef(false);
  useEffect(() => {
    if (!agentGone || goneNoted.current) return;
    goneNoted.current = true;
    const name = AGENTS[agentChoice].name;
    convo.append({ kind: 'note', text: chosenFound?.status === 'hung' ? `${name} did not answer, so no coding agent is in use. /agent chooses another.` : `${name} is no longer on your PATH, so no coding agent is in use. /agent chooses another.` });
  }, [agentGone, agentChoice]);
  const pickAgent = (choice: AgentChoice) => {
    setPickingAgent(false);
    goneNoted.current = false;
    if (choice === agentChoice && !agentGone) return;
    const { agent: _, ...rest } = services.config.read();
    services.config.write(choice === 'same' ? rest : { ...rest, agent: choice });
    setAgentChoice(choice);
    // Picking an agent never changes who the person talks to; it says so, since the footer names only the model.
    const talking = stage.name === 'chat' && stage.brain.provider !== NO_MODEL ? ` You're still talking to ${modelName(stage.brain.model)}.` : '';
    const off = choice === 'claude' && !services.claudeCode;
    convo.append({ kind: 'note', text: choice === 'none' ? 'No coding agent now: runs only report.' : choice === 'same' ? 'What you talk to writes the fixes too.' : off ? `${CLAUDE_CODE_OFF} Your choice is saved; a run that fixes will ask whether the model you talk to can write the fixes instead.` : `${AGENTS[choice].name} will write the fixes.${talking}` });
  };

  const width = contentWidth(columns);
  const info = useMemo((): HeaderInfo => {
    const home = services.home;
    const shown = cwd === home || cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
    if (stage.name !== 'chat') return { folder: shown };
    const choice = services.config.read().brain;
    if (stage.brain.provider === NO_MODEL) return { model: 'no model', folder: shown };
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
    const spin = FRAMES[frame % FRAMES.length]!;
    // A tool waiting on its question has not started, so it gets no spinner until the answer.
    const running = (convo.live?.tools ?? []).filter((t) => !t.run && t.id !== convo.asking?.call).flatMap((t) => runningToolLine(spin, t.verb, t.target, width));
    if (running.length) {
      if (convo.entries.at(-1)?.kind === 'tool') blocks.at(-1)!.push(...running);
      else blocks.push(running);
    }
    // A run draws as it will end, so nothing moves when it does.
    for (const t of convo.live?.tools ?? []) if (t.run) blocks.push(...runningRunLines(spin, t.run, width));
    if (convo.live?.text) blocks.push(entryLines({ kind: 'assistant', text: convo.live.text, live: true }, width));
    if (bang) blocks.push(entryLines({ kind: 'shell', command: bang.command, output: bang.output }, width));
    return stack(blocks);
  }, [width, rows, version, info, convo.entries, convo.live, convo.asking, expanded, frame, bang]);
  const tail = `${convo.entries.length}:${convo.live?.text.length ?? -1}:${bang?.output.length ?? -1}`;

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
      case '/run': {
        const typed = arg ? `${name} ${arg}` : name;
        if (runCommand(typed)) send(brain, typed);
        else convo.append({ kind: 'note', text: RUN_USAGE });
        return true;
      }
      case '/model':
        // No provider to list models of: the choice of one comes first.
        if (brain.provider === NO_MODEL) setStage({ name: 'setup', back: brain });
        else setPicking(true);
        return true;
      case '/agent':
        setPickingAgent(true);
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
            ['Agent', agentStatus()],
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
      case '/permissions': {
        const allowed = rules.list();
        const addresses = rules.listOrigins();
        const asked = rules.listAgents().flatMap((id) => (isAgentId(id) ? [AGENTS[id].name] : []));
        const pages = rules.listInspectors().map((key) => {
          const [id, address] = key.split(' ');
          return `${inspectorOf(id)?.name ?? id} on ${address}`;
        });
        const any = allowed.length || addresses.length || asked.length || pages.length;
        convo.append(
          any
            ? {
                kind: 'info',
                rows: [
                  ...(allowed.length ? [['Allowed without asking', allowed.join(', ')] as [string, string]] : []),
                  ...(addresses.length ? [['Addresses to fetch', addresses.join(', ')] as [string, string]] : []),
                  ...(asked.length ? [['Agents to ask', asked.join(', ')] as [string, string]] : []),
                  ...(pages.length ? [['Pages to inspect', pages.join(', ')] as [string, string]] : []),
                  ['Lasts', 'until Trimates quits'],
                ],
              }
            : { kind: 'note', text: MODE_NOTE[mode] },
        );
        if (any && mode !== 'ask') convo.append({ kind: 'note', text: MODE_NOTE[mode] });
        return true;
      }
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

  const agentStatus = (): string => {
    if (agentChoice === 'none') return 'none';
    if (agentChoice === 'same' && services.config.read().brain?.kind === 'none') return 'none: fixes need a model (/model) or a coding agent (/agent)';
    if (agentChoice === 'same') return services.config.read().brain?.kind === 'local' ? 'none: a local model only talks (/agent or /model for fixes)' : 'the same as /model, for fixes';
    const name = AGENTS[agentChoice].name;
    if (agentChoice === 'claude' && !services.claudeCode) return `${name}, turned off in this version of Trimates`;
    if (agentGone) return `none (${name} is not on your PATH)`;
    const version = chosenFound?.status === 'found' ? chosenFound.version : undefined;
    return `${name}${version ? ` ${version}` : ''}, read-only`;
  };

  // A ! command the person runs themselves: no question asked, Escape stops it, and the model hears of it
  // with their next message.
  const runBang = (raw: string) => {
    const command = raw.slice(1).trim();
    if (!command) return;
    const home = services.home;
    const cd = /^cd(?:\s+(.+))?$/.exec(command);
    if (cd) {
      const target = resolvePath((cd[1] ?? '~').trim().replace(/^(["'])(.*)\1$/, '$2'), { cwd: cwdNow.current, home });
      let folder = false;
      try {
        folder = statSync(target).isDirectory();
      } catch {}
      if (!folder || isSecret(target, home)) return convo.append({ kind: 'shell', command, output: [folder ? 'Blocked: sensitive credential path' : `No such folder: ${tidy(target, home)}`], code: 1, ms: 0 });
      workspace.setCwd(target);
      context.current.push(`The user moved the working directory to ${oneLine(tidy(target, home))}.`);
      return convo.append({ kind: 'shell', command, output: [], code: 0, ms: 0, note: `Working directory: ${tidy(target, home)}` });
    }
    const dir = cwdNow.current;
    const startedAt = Date.now();
    const output: string[] = [];
    let partial = '';
    let stopped = false;
    setBang({ command, output: [], startedAt });
    const child = spawn(services.env.SHELL || '/bin/zsh', ['-lc', command], { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: services.env });
    const take = (chunk: Buffer) => {
      const parts = (partial + chunk.toString('utf8')).split('\n');
      partial = parts.pop()!;
      for (const p of parts) output.push(scrub(p.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split('\r').filter(Boolean).at(-1) ?? '', services.env));
      if (output.length > BANG_LINES) output.splice(0, output.length - BANG_LINES);
      setBang({ command, output: [...output], startedAt });
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    let killer: NodeJS.Timeout | undefined;
    const kill = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch {}
    };
    bangStop.current = () => {
      stopped = true;
      kill('SIGTERM');
      killer = setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS);
    };
    const finish = (code: number | null, error?: Error) => {
      clearTimeout(killer);
      kill('SIGKILL');
      bangStop.current = undefined;
      if (partial) output.push(scrub(partial, services.env));
      if (error) output.push(error.message);
      const ms = Date.now() - startedAt;
      setBang(undefined);
      convo.append({ kind: 'shell', command, output, code, ms, ...(stopped ? { stopped: true } : {}) });
      const ended = stopped ? 'stopped' : `exit ${code ?? '?'}`;
      context.current.push(`The user ran this in their own shell, in ${oneLine(tidy(dir, home))}:\n$ ${command}\n${forModel(output.join('\n')) || '(no output)'}\n[${ended}]`);
    };
    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code));
  };

  // What the model is told first: ! commands since the last message, and background jobs that ended without its hearing.
  const takeContext = (): string[] => {
    const notes = context.current.splice(0);
    for (const job of jobs.list())
      if (job.status !== 'running' && !job.reported) {
        job.reported = true;
        notes.push(`Background job ${job.id} (${job.label}) ended: ${jobState(job)}. read_background_output with id ${job.id} shows its output.`);
      }
    return notes;
  };

  const run = (brain: Brain, text: string) => {
    if (text.startsWith('!')) return runBang(text);
    sentHere.current++;
    // Read when the message goes, which for a queued one may be after a move.
    const pointed = describeReferences(references(text, cwdNow.current, services.home).refs, services.home);
    const started = runCommand(text);
    const before = convo.messages.current.length;
    void convo.send(started ? withoutModel(brain, started) : brain, text, workspace, { maxRounds: services.config.read().toolRounds ?? MAX_ROUNDS, rules, context: [...takeContext(), ...(pointed ? [pointed] : [])], ambient }).then(({ outcome, ms }) => {
      if (outcome === 'done' && !started && declinedRun(text, convo.messages.current.slice(before))) convo.append({ kind: 'note', text: RUN_WITHOUT_MODEL });
      if (outcome !== 'stopped' && ms >= NOTIFY_MS && terminal?.focused === false) terminal.notify(`Trimates: ${outcome === 'done' ? 'the reply is ready' : 'the reply failed'} after ${duration(ms)}`);
    });
  };

  const send = (brain: Brain, text: string) => {
    if (convo.live || bang) return setQueued((q) => [...q, text]);
    setHeld(false);
    run(brain, text);
  };

  // Queued messages go in the order they came, each when the reply before it is done, unless Esc holds them.
  const brainNow = stage.name === 'chat' ? stage.brain : undefined;
  useEffect(() => {
    if (convo.live || bang || !brainNow) return;
    if (sendNext.current !== undefined) {
      const text = sendNext.current;
      sendNext.current = undefined;
      return run(brainNow, text);
    }
    if (held || !queued.length) return;
    const [next, ...rest] = queued;
    setQueued(rest);
    run(brainNow, next!);
  }, [convo.live, bang, queued, brainNow, held]);

  // Esc stops what is running and keeps the queue, to edit with ↑ or send with ctrl+x ctrl+s.
  const stop = () => {
    convo.stop();
    bangStop.current?.();
    if (queuedNow.current.length) setHeld(true);
  };

  // ctrl+x ctrl+s: the oldest queued message goes now, stopping the reply in its way the way Esc does.
  const sendNow = () => {
    const [first, ...rest] = queuedNow.current;
    if (first === undefined || !brainNow) return;
    setQueued(rest);
    setHeld(false);
    if (!convo.live && !bang) return run(brainNow, first);
    sendNext.current = first;
    convo.stop();
    bangStop.current?.();
  };

  // ↑ in an empty box takes back the newest queued message to edit; Enter queues it again.
  const pullQueued = (): string | undefined => {
    const last = queuedNow.current.at(-1);
    if (last === undefined) return undefined;
    queuedNow.current = queuedNow.current.slice(0, -1);
    setQueued(queuedNow.current);
    return last;
  };

  const history = useMemo(() => convo.entries.flatMap((e) => (e.kind === 'user' ? [e.text] : e.kind === 'shell' ? [`!${e.command}`] : [])), [convo.entries]);
  // The tip fits what is on the screen: output to open, then shells to see, then one of the rest.
  const lastUser = convo.entries.findLastIndex((e) => e.kind === 'user');
  const toolOutput = !!convo.live?.tools.length || convo.entries.some((e, i) => i > lastUser && e.kind === 'tool' && e.detail.length > 0);
  const tip = toolOutput
    ? `Press Ctrl+O to ${convo.entries.some((e, i) => i > lastUser && expanded.has(i)) ? 'collapse' : 'expand'} tool output`
    : jobs.list().length
      ? 'Press Ctrl+B to see background shells'
      : TIPS[sentHere.current % TIPS.length]!;
  const shownJobs = [...jobs.list(), ...agentRuns.list()].filter((j) => lingers(j));
  const isAgentRun = (id: string) => agentRuns.has(id);

  // Forgets the model in use and what it was reached with, then goes back to choosing one.
  const logout = () => {
    convo.stop();
    setQueued([]);
    setPicking(false);
    const config = services.config.read();
    const choice = config.brain;
    const { brain: _, ...rest } = config;
    services.config.write(rest);
    const notes: string[] = [];
    // A sign-in the Keychain still holds is said, so no one is told it is gone when it is not.
    const forget = (name: Parameters<typeof services.keys.delete>[0], who: string) => {
      try {
        services.keys.delete(name);
      } catch (e) {
        notes.push(`${who}'s saved sign-in could not be removed from the Keychain: ${oneLine(e instanceof Error ? e.message : String(e)).slice(0, 200).replace(/\.$/, '')}. Remove it in Keychain Access, under the name trimates.`);
      }
    };
    if (choice?.kind === 'chatgpt') {
      let credential: ReturnType<typeof savedCredential>;
      try {
        credential = savedCredential(services.keys);
      } catch {}
      notes.push('Signed out of ChatGPT');
      forget('chatgpt', 'ChatGPT');
      // Removed here first, so an offline sign-out is still a sign-out; OpenAI is told when it can be reached.
      if (credential)
        void revoke(credential, services.chatgpt.endpoints).then((ok) => {
          if (!ok) convo.append({ kind: 'note', text: 'OpenAI could not be reached, so the sign-in was removed from this Mac only.' });
        });
    } else if (choice?.kind === 'api') {
      const p = PROVIDERS.find((x) => x.id === choice.provider);
      notes.push(`Signed out of ${p?.name ?? choice.provider}`);
      forget(choice.provider as ProviderId, p?.name ?? choice.provider);
      if (p && services.env[p.envVar]?.trim()) notes.push(`The key comes from ${p.envVar}; Trimates cannot remove it.`);
    } else if (choice?.kind === 'local') {
      notes.push(`Disconnected from ${SERVER_NAMES[choice.server as ServerKind] ?? choice.server}`);
    } else if (choice?.kind === 'claude-code') {
      notes.push('Trimates no longer runs on Claude Code. Claude Code itself stays signed in: to sign it out, run claude and /logout there.');
    } else notes.push(choice?.kind === 'none' ? 'No model was connected' : 'Nothing was signed in');
    for (const text of notes) convo.append({ kind: 'note', text });
    setStage({ name: 'setup' });
  };

  // A sign-in left saved when the person switched provider from /model: /logout signs out only of the one in
  // use, so they are told it stays, and how to remove it.
  const stillSignedIn = (was: BrainChoice | undefined, now: BrainChoice | undefined): string => {
    const name = was?.kind === 'chatgpt' ? 'ChatGPT' : was?.kind === 'api' ? PROVIDERS.find((p) => p.id === was.provider)?.name : undefined;
    const key = was?.kind === 'chatgpt' ? 'chatgpt' : was?.kind === 'api' ? (was.provider as ProviderId) : undefined;
    if (!name || !key || (now?.kind === was!.kind && (now.kind !== 'api' || (was as { provider: string }).provider === now.provider))) return '';
    let saved: string | undefined;
    try {
      saved = services.keys.get(key);
    } catch {}
    return saved ? ` ${name} stays signed in on this Mac, for switching back. To sign out of it, switch to it with /model, then /logout.` : '';
  };

  const pickFor = (brain: Brain): { pick?: string } => (PROVIDERS.some((p) => p.id === brain.provider) ? { pick: provider(brain.provider).model } : {});

  const switchModel = (brain: Brain, model: string) => {
    setPicking(false);
    if (model === brain.model) return;
    const config = services.config.read();
    if (config.brain && config.brain.kind !== 'none') services.config.write({ ...config, brain: { ...config.brain, model } });
    convo.append({ kind: 'note', text: `Now talking to ${modelName(model)}.` });
    setStage({ name: 'chat', brain: brain.withModel(model) });
  };

  const notice = lastCtrlC ? 'press Ctrl+C again to exit' : toast;
  // The model's context window, asked again after each reply until the provider says: Ollama knows only once
  // loaded. A question open mid-reply means the model has loaded, so it is asked then too, before the answer.
  const [modelWindow, setWindow] = useState<{ model: string; tokens: number } | undefined>(undefined);
  const chatBrain = stage.name === 'chat' ? stage.brain : undefined;
  const asking = convo.asking?.id;
  useEffect(() => {
    if (!chatBrain?.contextWindow || modelWindow?.model === chatBrain.model || (convo.live && !asking)) return;
    let current = true;
    void chatBrain.contextWindow().then((tokens) => {
      if (current && tokens) setWindow({ model: chatBrain.model, tokens });
    });
    return () => {
      current = false;
    };
  }, [chatBrain, Boolean(convo.live), asking, modelWindow?.model]);
  const warnedWindow = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!modelWindow || !chatBrain || modelWindow.model !== chatBrain.model || warnedWindow.current === modelWindow.model) return;
    warnedWindow.current = modelWindow.model;
    const note = windowNote(chatBrain.provider, modelName(chatBrain.model), modelWindow.tokens, instructionTokens(folder, services.home));
    if (note) convo.append({ kind: 'note', text: note });
  }, [modelWindow, chatBrain]);
  const fullness = convo.context !== undefined && modelWindow?.model === chatBrain?.model && modelWindow ? { used: convo.context, window: modelWindow.tokens } : undefined;
  return (
    <Screen lines={lines} tail={tail} onCopy={copySelection}>
      {crashing && <Crash />}
      <Text> </Text>
      {stage.name === 'trust' && <TrustPrompt folder={folder} onAnswer={answer} />}
      {stage.name === 'declined' && <Text>Not trusted. Trimates read nothing and stopped.</Text>}
      {stage.name === 'setup' && (
        <Setup
          services={services}
          {...(stage.restart ? { restart: stage.restart } : {})}
          {...(stage.back ? { keep: { name: stage.back.provider === NO_MODEL ? 'going without one' : modelName(stage.back.model), back: () => setStage({ name: 'chat', brain: stage.back! }) } } : {})}
          onDone={(brain) => {
            if (stage.back) convo.append({ kind: 'note', text: `${brain.provider === NO_MODEL ? 'No model now. /run still checks this folder.' : `Now talking to ${modelName(brain.model)}.`}${stillSignedIn(stage.was, services.config.read().brain)}` });
            setStage({ name: 'chat', brain });
          }}
        />
      )}
      {stage.name === 'chat' &&
        (convo.asking?.offer ? (
          <OfferPermission key={convo.asking.id} request={convo.asking.offer} onAnswer={convo.asking.answer} />
        ) : convo.asking ? (
          <CommandPermission key={convo.asking.id} request={convo.asking.request} onAnswer={convo.asking.answer} />
        ) : pickingAgent ? (
          <AgentPicker detect={detectShown} current={agentChoice} onPick={pickAgent} onCancel={() => setPickingAgent(false)} />
        ) : picking ? (
          <ModelPicker brain={stage.brain} {...pickFor(stage.brain)} onPick={(model) => switchModel(stage.brain, model)} onAnother={() => {
              setPicking(false);
              const was = services.config.read().brain;
              setStage({ name: 'setup', back: stage.brain, ...(was ? { was } : {}) });
            }} onCancel={() => setPicking(false)} />
        ) : (
          <ChatInput
            brain={stage.brain}
            live={convo.live}
            {...(convo.served ? { served: convo.served } : {})}
            queued={queued}
            mode={mode}
            onCycleMode={cycleMode}
            folder={info.folder}
            fresh={!convo.entries.some((e) => e.kind === 'user')}
            tip={tip}
            {...(bang ? { busy: { verb: 'Running', since: bang.startedAt } } : {})}
            jobs={{ list: shownJobs, frame, tail: (id, n) => (isAgentRun(id) ? agentRuns.tail(id, n) : jobs.tail(id, n)), viewRows: Math.max(4, rows - 14), onStop: (id) => void (isAgentRun(id) ? agentRuns.stop(id) : jobs.stop(id)) }}
            history={history}
            commands={dev ? [...COMMANDS, { name: '/crash', description: 'Crash on purpose, to test the way out' }] : COMMANDS}
            prompt={prompt}
            {...(notice ? { notice } : {})}
            {...(fullness ? { context: fullness } : {})}
            onStop={stop}
            onSendNow={sendNow}
            onPullQueued={pullQueued}
            onSubmit={(text) => send(stage.brain, text)}
            mentions={{ index: mentionIndex, cwd, home: services.home }}
            onCommand={(name, arg) => command(stage.brain, name, arg)}
          />
        ))}
      {stage.name !== 'chat' && notice && <Text dimColor>{notice}</Text>}
    </Screen>
  );
}
