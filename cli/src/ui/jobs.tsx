import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import type { Job } from '../agent/background.js';
import { jobState } from '../tools/commands.js';
import { printable } from './printable.js';
import { FRAMES } from './status.js';
import { AMBER, ERROR, SUCCESS } from './theme.js';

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
        <Text dimColor wrap="truncate-end">{`    $ ${printable(shown.command)}`}</Text>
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
  const mark = job.status === 'running' ? <Text>{FRAMES[frame % FRAMES.length]}</Text> : job.status === 'done' ? <Text color={SUCCESS}>●</Text> : job.status === 'failed' ? <Text color={ERROR}>✗</Text> : <Text dimColor>●</Text>;
  return (
    <Text wrap="truncate-end">
      <Text color={AMBER}>{marker}</Text>
      {mark}
      {` Shell · ${printable(job.label)} · `}
      <Text dimColor>{jobState(job)}</Text>
    </Text>
  );
}
