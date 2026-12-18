import { Box, Text, useWindowSize } from 'ink';
import { printable } from './printable.js';
import { Select } from './select.js';
import { contentWidth } from './theme.js';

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
