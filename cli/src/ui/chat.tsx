import { Text, useInput, useWindowSize } from 'ink';
import { type Ref, useRef, useState } from 'react';
import stringWidth from 'string-width';
import type { Job } from '../agent/background.js';
import type { Brain } from '../brain/brain.js';
import { NO_MODEL } from '../brain/no-model.js';
import { modelName } from '../local/detect.js';
import type { Command } from './commands.js';
import type { Live, Served } from './conversation.js';
import type { MentionIndex } from './mentions.js';
import { printable } from './printable.js';
import { Jobs } from './jobs.js';
import { type Draft, PromptBox, type PromptHandle } from './prompt.js';
import { type Run, Runs } from './runs.js';
import { Status } from './status.js';
import type { Mode } from '../tools/permissions.js';
import { Footer } from './footer.js';
import { AMBER, contentWidth, ERROR } from './theme.js';

// In a narrow window the hint keeps its first part and the model's name is cut, so it stays one line.
// How full the model's context is, said only once it starts to matter: from 75% in amber, from 90% in red,
// and when full, in words, with the command that empties it.
export function contextWarning(context: { used: number; window: number } | undefined): { text: string; color: string } | undefined {
  if (!context || context.window <= 0) return undefined;
  const pct = Math.min(100, Math.round((context.used / context.window) * 100));
  if (pct < 75) return undefined;
  return { text: pct === 100 ? 'memory full · /clear' : `${pct}% ctx`, color: pct >= 90 ? ERROR : AMBER };
}

// What an empty box says, the first that applies; once a conversation is going, nothing.
export function placeholderFor({ queued, running, fresh, noModel }: { queued: number; running: boolean; fresh: boolean; noModel?: boolean }): string | undefined {
  if (queued) return 'Press up to edit queued messages';
  if (running) return 'Type to queue a follow-up message...';
  if (fresh && noModel) return 'Type /run to check this folder, or /model to connect a model';
  if (fresh) return 'Ask Trimates anything, or type / for commands';
  return undefined;
}

const QUEUE_BAND = '#2E2E2E';
const QUEUE_LINES = 3;
// ctrl+x then ctrl+s, the second within this long of the first.
export const CHORD_MS = 1500;

// Messages waiting for the reply to end, on a band so they read as not sent yet; a long one shows its start.
function Queue({ queued }: { queued: string[] }) {
  const width = contentWidth(useWindowSize().columns);
  const band = (text: string, key: string, dim = false) => {
    const fits = printable(text);
    return (
      <Text key={key} backgroundColor={QUEUE_BAND} dimColor={dim} wrap="truncate-end">
        {fits + ' '.repeat(Math.max(0, width - stringWidth(fits)))}
      </Text>
    );
  };
  return (
    <>
      {queued.flatMap((text, i) => {
        const lines = text.split('\n');
        const shown = lines.length > QUEUE_LINES ? lines.slice(0, QUEUE_LINES) : lines;
        return [
          ...shown.map((line, j) => band(`${j ? '  ' : '> '}${line}`, `${i}.${j}`)),
          ...(shown.length < lines.length ? [band(`  ... +${lines.length - shown.length} lines`, `${i}.more`, true)] : []),
        ];
      })}
      <Text dimColor wrap="truncate-end">
        {queued.length === 1 ? '  └ Queued · ctrl+x ctrl+s to send now' : `  └ ${queued.length} queued · ctrl+x ctrl+s to send next`}
      </Text>
    </>
  );
}

type ChatInputProps = {
  brain: Brain;
  live: Live | undefined;
  served?: Served;
  queued: string[];
  runs?: Run[];
  // Background shells, and what they need to show and stop themselves.
  jobs?: { list: Job[]; frame: number; tail: (id: string, n: number) => string[]; viewRows: number; onStop: (id: string) => void };
  // A command run with ! that has not finished.
  busy?: { verb: string; since: number };
  // One line under the working line, about what is on the screen now.
  tip?: string;
  history: string[];
  commands: Command[];
  load?: Draft;
  notice?: string;
  // Tokens the last request filled, against what the model can take.
  context?: { used: number; window: number };
  onSubmit: (text: string) => void;
  onCommand: (name: string, arg: string) => boolean;
  onStop: () => void;
  // The folder as the header shows it, for the hint after a lone !.
  folder?: string;
  // Nothing has been asked yet in this conversation.
  fresh?: boolean;
  // The permission mode, and shift+tab's next one.
  mode?: Mode;
  onCycleMode?: () => void;
  // ctrl+x ctrl+s: the oldest queued message, now.
  onSendNow?: () => void;
  // ↑ in an empty box: the newest queued message, taken off the queue to edit.
  onPullQueued?: () => string | undefined;
  mentions?: { index: MentionIndex; cwd: string; home: string };
  // The input box, to empty it the moment Ctrl+C is handled.
  prompt?: Ref<PromptHandle>;
};

// The bottom of the chat: what is working, what waits its turn, the input box and the hint line.
// What the model is doing this moment; nothing before its first word.
export function phaseOf(live: Live): string | undefined {
  if (live.tools.length) return `running ${live.tools.length} tool${live.tools.length === 1 ? '' : 's'}`;
  return live.last === 'text' ? 'writing' : live.last;
}

export function ChatInput({ brain, live, served, queued, runs = [], jobs, busy, tip, history, commands, load, notice, context, folder, fresh, mode = 'ask', onCycleMode, onSubmit, onCommand, onStop, onSendNow, onPullQueued, mentions, prompt }: ChatInputProps) {
  const running = live !== undefined || runs.length > 0 || busy !== undefined;
  const [focus, setFocus] = useState<'input' | 'runs' | 'jobs'>('input');
  const jobList = jobs?.list ?? [];
  const where = focus === 'runs' && !runs.length ? 'input' : focus === 'jobs' && !jobList.length ? 'input' : focus;
  const chord = useRef(0);
  const { columns } = useWindowSize();
  const busyJobs = jobList.filter((j) => j.status === 'running' && (j.kind ?? 'shell') === 'shell').length;
  const busyAgents = jobList.filter((j) => j.status === 'running' && j.kind === 'agent').length;
  const busyScans = jobList.filter((j) => j.status === 'running' && j.kind === 'inspector').length;
  const placeholder = placeholderFor({ queued: queued.length, running, fresh: !!fresh, noModel: brain.provider === NO_MODEL });
  // The model that last answered, while the brain is still the one that asked it.
  const model = served?.asked === brain.model ? served.model : brain.model;
  const warning = contextWarning(context);
  const footer = {
    columns,
    mode,
    running,
    jobs: busyJobs,
    agents: runs.length + busyAgents,
    scans: busyScans,
    model: printable(modelName(model)),
    // The program asks apps to say when a request uses the person's ChatGPT plan. The coding agent is in /status.
    tail: brain.provider === 'chatgpt' ? ' · Using ChatGPT plan' : brain.provider === 'claude-code' ? ' · Claude Code' : '',
    ...(warning ? { warning: warning.text } : {}),
    ...(notice ? { notice } : {}),
  };
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'x') {
        chord.current = Date.now();
        return;
      }
      if (key.ctrl && input === 's' && Date.now() - chord.current <= CHORD_MS) {
        chord.current = 0;
        return onSendNow?.();
      }
      chord.current = 0;
      if (key.tab && key.shift) return onCycleMode?.();
      if (key.ctrl && input === 'b' && jobList.length) return setFocus(where === 'jobs' ? 'input' : 'jobs');
      if (key.escape && running && where === 'input') onStop();
    },
  );
  return (
    <>
      {queued.length > 0 && <Queue queued={queued} />}
      {live && <Status verb="Working" since={live.startedAt} tokens={live.tokens} effort={brain.effort} {...(phaseOf(live) ? { phase: phaseOf(live)! } : {})} {...(tip ? { tip } : {})} />}
      {!live && busy && <Status verb={busy.verb} since={busy.since} />}
      {(live || queued.length > 0) && <Text> </Text>}
      <PromptBox
        ref={prompt}
        active={where === 'input'}
        history={history}
        commands={commands}
        {...(load ? { load } : {})}
        hint={<Footer input={footer} {...(warning ? { warningColor: warning.color } : {})} />}
        onSubmit={onSubmit}
        onCommand={onCommand}
        {...(mentions ? { mentions } : {})}
        {...(onPullQueued && queued.length ? { onUpOut: onPullQueued } : {})}
        {...(placeholder ? { placeholder } : {})}
        {...(folder ? { bangPlaceholder: `run shell command in ${folder}` } : {})}
        {...(runs.length || jobList.length ? { onDownOut: () => setFocus(runs.length ? 'runs' : 'jobs') } : {})}
        {...(runs.length || busyJobs || busyAgents || busyScans ? { onLeftOut: () => setFocus(busyJobs || busyAgents || busyScans ? 'jobs' : 'runs') } : {})}
        below={
          <>
            <Runs runs={runs} focused={where === 'runs'} onLeave={() => setFocus('input')} />
            {jobs && <Jobs jobs={jobList} focused={where === 'jobs'} frame={jobs.frame} tail={jobs.tail} viewRows={jobs.viewRows} onLeave={() => setFocus('input')} onStop={jobs.onStop} />}
          </>
        }
      />
    </>
  );
}
