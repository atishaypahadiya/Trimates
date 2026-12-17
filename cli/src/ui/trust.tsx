import { Box, Text } from 'ink';
import { printable } from './printable.js';
import { Select } from './select.js';

export function TrustPrompt({ folder, onAnswer }: { folder: string; onAnswer: (trusted: boolean) => void }) {
  return (
    <Box flexDirection="column">
      <Text>Trust this folder? Trimates will read its files.</Text>
      <Text dimColor>{printable(folder)}</Text>
      <Text> </Text>
      <Select
        options={[
          { value: true, label: 'Yes' },
          { value: false, label: 'No' },
        ]}
        onSelect={onAnswer}
        onCancel={() => onAnswer(false)}
        hint="↑↓ or a number to choose · enter to confirm · esc for No"
      />
    </Box>
  );
}
