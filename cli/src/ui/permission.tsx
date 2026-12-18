import { Box, Text, useWindowSize } from 'ink';
import type { Decision, PermissionRequest } from '../tools/permissions.js';
import { printable } from './printable.js';
import { type Option, Select } from './select.js';
import { contentWidth, ERROR } from './theme.js';

export type Answer = 'yes' | 'always' | 'no';

const ANSWERS: { value: Answer; label: string }[] = [
  { value: 'yes', label: 'Yes' },
  { value: 'always', label: "Yes, and don't ask again for this" },
  { value: 'no', label: 'No, and tell Trimates what to do instead' },
];

// Asked before Trimates starts a VM, hands a fix to the agent or merges. The border sets the question
// apart from the conversation above it; Esc is No.
export function Permission({ question, detail, onAnswer }: { question: string; detail?: string; onAnswer: (answer: Answer) => void }) {
  const columns = contentWidth(useWindowSize().columns);
  const widest = Math.max(question.length, detail?.length ?? 0, ...ANSWERS.map((a) => a.label.length + 5), 46);
  return (
    <Box borderStyle="round" borderDimColor paddingX={1} flexDirection="column" width={Math.min(columns, widest + 4)}>
      <Text>{printable(question)}</Text>
      {detail && <Text dimColor>{printable(detail)}</Text>}
      <Text> </Text>
      <Select options={ANSWERS} onSelect={onAnswer} onCancel={() => onAnswer('no')} hint="↑↓ or a number to choose · enter to confirm · esc for No" />
    </Box>
  );
}

// Asked before Trimates runs a command that can change something. A dangerous one says why in red and
// cannot become a rule; Esc is No.
const HINT = '↑↓ or a number to choose · enter to confirm · esc for No';

export function CommandPermission({ request, onAnswer }: { request: PermissionRequest; onAnswer: (decision: Decision) => void }) {
  const columns = contentWidth(useWindowSize().columns);
  const options: Option<Decision>[] =
    request.tier === 3
      ? [
          { value: 'once', label: 'Yes, run once' },
          { value: 'no', label: 'No' },
        ]
      : [
          { value: 'once', label: 'Yes' },
          ...(request.prefix ? [{ value: 'always' as const, label: `Yes, and don't ask again for "${printable(request.prefix)}" in this session` }] : []),
          { value: 'no', label: 'No, and tell Trimates what to do instead' },
        ];
  const command = request.command.split('\n').map((l) => printable(l));
  const warning = request.tier === 3 ? `✗ This command ${printable(request.why ?? 'can do lasting damage')}` : '';
  const widest = Math.max(...command.map((l) => l.length + 2), request.cwd.length + 5, (request.reason?.length ?? 0) + 2, warning.length, ...options.map((o) => o.label.length + 5), HINT.length);
  return (
    <Box borderStyle="round" borderDimColor paddingX={1} flexDirection="column" width={Math.min(columns, widest + 4)}>
      {warning && <Text color={ERROR}>{warning}</Text>}
      {warning && <Text> </Text>}
      <Text>Run this command?</Text>
      <Text> </Text>
      {command.map((line, i) => (
        <Text key={i}>{`  ${line}`}</Text>
      ))}
      <Text dimColor>{`  in ${printable(request.cwd)}`}</Text>
      {request.reason && <Text dimColor>{`  ${printable(request.reason)}`}</Text>}
      <Text> </Text>
      <Select options={options} onSelect={onAnswer} onCancel={() => onAnswer('no')} hint={HINT} />
    </Box>
  );
}
