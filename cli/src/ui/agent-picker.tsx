import { Box, Text, useWindowSize } from 'ink';
import { useEffect, useState } from 'react';
import { AGENT_IDS, AGENTS, type AgentId } from '../agents/agents.js';
import { DETECT_TIMEOUT_MS, type Detected } from '../agents/detect.js';
import { cut } from './footer.js';
import { type Option, Select } from './select.js';
import { contentWidth } from './theme.js';

// same: no agent of its own; the login the person talks with fixes too. It is what a new setup starts with.
export type AgentChoice = AgentId | 'none' | 'same';

const HINT = '↑↓ to move · enter to choose · esc to go back';
const NONE = 'None (no agent)';
const SAME = 'Same as /model';
const LABEL = Math.max(NONE.length, SAME.length, ...AGENT_IDS.map((id) => AGENTS[id].name.length)) + 2;

// What a row says after the name: the version, or why it cannot be chosen and how to get it. A command cut
// short is no use, so a narrow window gets none.
function detailOf(d: Detected, current: boolean, room: number): string {
  if (d.status === 'missing') {
    const full = `not installed · ${AGENTS[d.id].install}`;
    return full.length <= room ? full : 'not installed';
  }
  if (d.status === 'hung') return `no answer to --version in ${DETECT_TIMEOUT_MS / 1000}s`;
  return [d.version ?? 'installed', ...(current ? ['current'] : [])].join(' · ');
}

// The agents on this Mac and the ones that are not, looked for afresh each time this opens; only an
// installed one can be chosen.
export function AgentPicker({ detect, current, onPick, onCancel }: { detect: () => Promise<Detected[]>; current: AgentChoice; onPick: (choice: AgentChoice) => void; onCancel: () => void }) {
  const [found, setFound] = useState<Detected[] | undefined>(undefined);
  const width = contentWidth(useWindowSize().columns);
  useEffect(() => {
    let live = true;
    void detect().then((d) => live && setFound(d));
    return () => {
      live = false;
    };
  }, [detect]);

  if (!found) return <Text>Looking for coding agents…</Text>;
  // The marker takes two columns, and two spaces part the name from its detail.
  const room = Math.max(8, width - 2 - LABEL - 2);
  const options: Option<AgentChoice>[] = [
    { value: 'same', label: SAME.padEnd(LABEL), detail: current === 'same' ? 'default · current' : 'default' },
    ...found.map((d) => ({
      value: d.id,
      label: AGENTS[d.id].name.padEnd(LABEL),
      detail: cut(detailOf(d, d.id === current, room), room),
      ...(d.status === 'found' ? {} : { disabled: true }),
    })),
    { value: 'none', label: current === 'none' ? NONE.padEnd(LABEL) : NONE, ...(current === 'none' ? { detail: 'current' } : {}) },
  ];
  // Opens on the agent in use, when it can be chosen.
  const start = options.findIndex((o) => o.value === current && !o.disabled);
  return (
    <Box flexDirection="column">
      <Text>Which coding agent?</Text>
      <Text dimColor>{cut('Who writes the fixes. By default, what you talk to does.', width)}</Text>
      <Text> </Text>
      <Select key={start} options={options} numbers={false} {...(start >= 0 ? { initial: start } : {})} onSelect={onPick} onCancel={onCancel} hint={HINT} />
    </Box>
  );
}
