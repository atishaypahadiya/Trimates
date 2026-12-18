import { Box, Text, useInput, useWindowSize } from 'ink';
import { useState } from 'react';
import type { Job } from '../agent/background.js';
import type { Brain } from '../brain/brain.js';
import { modelName } from '../local/detect.js';
import type { Command } from './commands.js';
import type { Live, Served } from './conversation.js';
import type { MentionIndex } from './mentions.js';
import { printable } from './printable.js';
import { Jobs } from './jobs.js';
import { type Draft, PromptBox } from './prompt.js';
import { type Run, Runs } from './runs.js';
import { Status } from './status.js';
import { AMBER, contentWidth, ERROR } from './theme.js';

// In a narrow window the hint keeps its first part and the model's name is cut, so it stays one line.
// How full the model's context is, said only once it starts to matter: from 75% in amber, from 90% in red.
export function contextWarning(context: { used: number; window: number } | undefined): { text: string; color: string } | undefined {
  if (!context || context.window <= 0) return undefined;
  const pct = Math.min(100, Math.round((context.used / context.window) * 100));
  if (pct < 75) return undefined;
  return { text: `${pct}% ctx`, color: pct >= 90 ? ERROR : AMBER };
}

function Hint({ brain, served, notice, context }: { brain: Brain; served?: Served; notice?: string; context?: { used: number; window: number } }) {
  const width = contentWidth(useWindowSize().columns);
  // The model that last answered, while the brain is still the one that asked it.
  const model = served?.asked === brain.model ? served.model : brain.model;
  // The program asks apps to say when a request uses the person's ChatGPT plan.
  const warning = contextWarning(context);
  const right = `${warning ? `${warning.text} · ` : ''}${printable(modelName(model))}${brain.provider === 'chatgpt' ? ' · Using ChatGPT plan' : ''} · no agent`;
  const full = notice ?? '/ for commands · esc to stop';
  const left = full.length + 2 + right.length <= width ? full : full.split(' · ')[0]!;
  return (
    <Box justifyContent="space-between">
      <Box flexShrink={0} marginRight={2}>
        <Text dimColor>{left}</Text>
      </Box>
      <Text wrap="truncate-end">
        {warning && <Text color={warning.color} dimColor={warning.color === AMBER}>{warning.text}</Text>}
        <Text dimColor>{warning ? right.slice(warning.text.length) : right}</Text>
      </Text>
    </Box>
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
  mentions?: { index: MentionIndex; cwd: string; home: string };
};

// The bottom of the chat: what is working, what waits its turn, the input box and the hint line.
// What the model is doing this moment; nothing before its first word.
export function phaseOf(live: Live): string | undefined {
  if (live.tools.length) return `running ${live.tools.length} tool${live.tools.length === 1 ? '' : 's'}`;
  return live.last === 'text' ? 'writing' : live.last;
}

export function ChatInput({ brain, live, served, queued, runs = [], jobs, busy, tip, history, commands, load, notice, context, onSubmit, onCommand, onStop, mentions }: ChatInputProps) {
  const running = live !== undefined || runs.length > 0 || busy !== undefined;
  const [focus, setFocus] = useState<'input' | 'runs' | 'jobs'>('input');
  const jobList = jobs?.list ?? [];
  const where = focus === 'runs' && !runs.length ? 'input' : focus === 'jobs' && !jobList.length ? 'input' : focus;
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'b' && jobList.length) return setFocus(where === 'jobs' ? 'input' : 'jobs');
      if (key.escape && running && where === 'input') onStop();
    },
  );
  return (
    <>
      {live && <Status verb="Working" since={live.startedAt} tokens={live.tokens} effort={brain.effort} {...(phaseOf(live) ? { phase: phaseOf(live)! } : {})} {...(tip ? { tip } : {})} />}
      {!live && busy && <Status verb={busy.verb} since={busy.since} />}
      {queued.map((text, i) => (
        <Text key={i} dimColor wrap="truncate-end">
          {`> ${printable(text.split('\n')[0]!)}  · queued`}
        </Text>
      ))}
      {(live || queued.length > 0) && <Text> </Text>}
      <PromptBox
        active={where === 'input'}
        history={history}
        commands={commands}
        {...(load ? { load } : {})}
        hint={<Hint brain={brain} {...(served ? { served } : {})} {...(notice ? { notice } : {})} {...(context ? { context } : {})} />}
        onSubmit={onSubmit}
        onCommand={onCommand}
        {...(mentions ? { mentions } : {})}
        {...(runs.length || jobList.length ? { onDownOut: () => setFocus(runs.length ? 'runs' : 'jobs') } : {})}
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
