import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import type { Job } from '../agent/background.js';
import { jobState } from '../tools/commands.js';
import { printable } from './printable.js';
import { FRAMES } from './status.js';
import { AMBER, ERROR, INSPECTORS, SUCCESS } from './theme.js';

type Props = {
  jobs: Job[];
  focused: boolean;
  frame: number;
  // The newest lines of a job, for the viewer.
  tail: (id: string, n: number) => string[];
  viewRows: number;
  onLeave: () => void;
  onStop: (id: string) => void;
};

// Under the input, one row per background shell: running, done, failed or stopped. Focused, the arrows
// choose a row, Enter shows its output as it comes, x stops it.
export function Jobs({ jobs, focused, frame, tail, viewRows, onLeave, onStop }: Props) {
  const [selected, setSelected] = useState(0);
  const [open, setOpen] = useState<string | undefined>(undefined);
  const at = Math.min(selected, jobs.length - 1);
  const shown = open ? jobs.find((j) => j.id === open) : undefined;

  useInput(
    (input, key) => {
      if (shown) {
        if (input === 'x' || input === 'k') return onStop(shown.id);
        if (key.escape || key.return || input === 'q') setOpen(undefined);
        return;
      }
      if (key.upArrow) {
        if (at === 0) return onLeave();
        return setSelected(at - 1);
      }
      if (key.downArrow) return setSelected(Math.min(jobs.length - 1, at + 1));
      if (key.return) return setOpen(jobs[at]!.id);
      if (input === 'x' || input === 'k') return onStop(jobs[at]!.id);
      if (key.escape) onLeave();
    },
    { isActive: focused && jobs.length > 0 },
  );

  if (!jobs.length) return null;
  if (shown) {
    const lines = tail(shown.id, viewRows);
    return (
      <Box flexDirection="column">
        <Row job={shown} frame={frame} marker="  " />
        <Text dimColor wrap="truncate-end">{shown.kind === 'agent' ? `    asked: ${printable(shown.command.split('\n')[0] ?? '')}` : shown.kind === 'inspector' ? `    ${/^https?:\/\//.test(shown.command) ? 'on' : 'in'} ${printable(shown.command)}` : `    $ ${printable(shown.command)}`}</Text>
        {lines.length ? (
          lines.map((line, i) => (
            <Text key={i} wrap="truncate-end">{`    ${printable(line)}`}</Text>
          ))
        ) : (
          <Text dimColor>{'    no output yet'}</Text>
        )}
        <Text dimColor>{`  ${shown.status === 'running' ? 'x to stop · ' : ''}esc to close`}</Text>
      </Box>
    );
  }
  return (
    <Box flexDirection="column">
      {jobs.map((job, i) => (
        <Row key={job.id} job={job} frame={frame} marker={focused && i === at ? '❯ ' : '  '} />
      ))}
      {focused && <Text dimColor>{`  ↑↓ to choose · enter to see output${jobs[at]?.status === 'running' ? ' · x to stop' : ''} · esc to go back`}</Text>}
    </Box>
  );
}

function Row({ job, frame, marker }: { job: Job; frame: number; marker: string }) {
  // A scan that ended with findings did its work, but green would say all is well.
  const clean = job.kind !== 'inspector' || inspectorFound(job) === 'no findings';
  const mark = job.status === 'running' ? <Text>{FRAMES[frame % FRAMES.length]}</Text> : job.status === 'done' ? <Text {...(clean ? { color: SUCCESS } : {})}>●</Text> : job.status === 'failed' ? <Text color={ERROR}>✗</Text> : <Text dimColor>●</Text>;
  const color = job.kind === 'inspector' && 'inspector' in job ? INSPECTORS[job.inspector as keyof typeof INSPECTORS]?.color : undefined;
  return (
    <Text wrap="truncate-end">
      <Text color={AMBER}>{marker}</Text>
      {mark}
      {job.kind === 'agent' ? ` ${printable(job.label)} · ` : job.kind === 'inspector' ? <Text>{' '}<Text {...(color ? { color } : {})}>{printable(job.label)}</Text>{' · '}</Text> : ` Shell · ${printable(job.label)} · `}
      <Text dimColor>{job.kind === 'agent' ? agentState(job) : job.kind === 'inspector' ? inspectorState(job) : jobState(job)}</Text>
    </Text>
  );
}

const inspectorFound = (job: Job) => ('found' in job && typeof job.found === 'string' ? job.found : undefined);

// A scan's row: scanning as it counts, then what it found, and for how long.
export function inspectorState(job: Job, now = Date.now()): string {
  const s = Math.max(0, Math.round(((job.endedAt ?? now) - job.startedAt) / 1000));
  if (job.status === 'running') return `${('doing' in job && typeof job.doing === 'string' && job.doing) || 'scanning'} · ${s}s`;
  if (job.status === 'done') return `${inspectorFound(job) ?? 'done'} · ${s}s`;
  if (job.status === 'stopped') return `stopped · ${s}s`;
  return `${'timedOut' in job && job.timedOut ? 'timed out' : 'failed'} · ${s}s`;
}

// How long a row stays under the input once its job has ended, so the person sees how it went.
export const JOB_LINGER_MS = 120_000;

// A row stays while its job runs, then a while longer; a fix attempt's goes as it ends, since the run's own
// report says how each attempt went.
export const lingers = (job: Job, now = Date.now()) => job.status === 'running' || (!('doing' in job && job.doing) && now - (job.endedAt ?? 0) < JOB_LINGER_MS);

// A coding agent's row: what it is doing and for how long, in whole seconds as it counts.
export function agentState(job: Job, now = Date.now()): string {
  const s = Math.max(0, Math.round(((job.endedAt ?? now) - job.startedAt) / 1000));
  if (job.status === 'running') return `${('doing' in job && typeof job.doing === 'string' && job.doing) || 'analyzing'} · ${s}s`;
  if (job.status === 'done') return `answered · ${s}s`;
  if (job.status === 'stopped') return `stopped · ${s}s`;
  return `${'timedOut' in job && job.timedOut ? 'timed out' : `exit ${job.exitCode ?? '?'}`} · ${s}s`;
}
