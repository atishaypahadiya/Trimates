import { Box, Text } from 'ink';
import { useState } from 'react';
import type { Brain } from '../../brain/brain.js';
import type { Services } from '../../services.js';
import { Select } from '../select.js';
import { ApiKeySetup } from './api-key.js';

type Way = 'choose' | 'api';

export function Setup({ services, onDone }: { services: Services; onDone: (brain: Brain) => void }) {
  const [way, setWay] = useState<Way>('choose');
  if (way === 'api') return <ApiKeySetup services={services} onDone={onDone} onBack={() => setWay('choose')} />;
  return (
    <Box flexDirection="column">
      <Text>How should Trimates connect to a model?</Text>
      <Text dimColor>This model talks with you and decides which inspector to send. Your own coding agent makes the fixes.</Text>
      <Text> </Text>
      <Select
        options={[
          { value: 'api' as const, label: 'API key', detail: 'Anthropic, OpenAI, xAI, Google' },
          { value: 'local' as const, label: 'Local model', disabled: true },
        ]}
        onSelect={(v) => v === 'api' && setWay('api')}
      />
      <Text> </Text>
      <Text dimColor>↑↓ or a number to choose · enter to confirm · ctrl+c to quit</Text>
    </Box>
  );
}
