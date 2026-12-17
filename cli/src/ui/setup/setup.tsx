import { Box, Text } from 'ink';
import { useState } from 'react';
import type { Brain } from '../../brain/brain.js';
import type { BrainChoice } from '../../config/store.js';
import type { Services } from '../../services.js';
import { Select } from '../select.js';
import { ApiKeySetup } from './api-key.js';
import { LocalSetup } from './local.js';

type Way = 'choose' | 'api' | 'local';

export function Setup({ services, restart, onDone }: { services: Services; restart?: Extract<BrainChoice, { kind: 'local' }>; onDone: (brain: Brain) => void }) {
  const [way, setWay] = useState<Way>(restart ? 'local' : 'choose');
  if (way === 'api') return <ApiKeySetup services={services} onDone={onDone} onBack={() => setWay('choose')} />;
  if (way === 'local') return <LocalSetup services={services} {...(restart ? { restart } : {})} onDone={onDone} onBack={() => setWay('choose')} />;
  return (
    <Box flexDirection="column">
      <Text>How should Trimates connect to a model?</Text>
      <Text dimColor>This model talks with you and decides which inspector to send. Your own coding agent makes the fixes.</Text>
      <Text> </Text>
      <Select
        options={[
          { value: 'api' as const, label: 'API key', detail: 'Anthropic, OpenAI, xAI, Google' },
          { value: 'local' as const, label: 'Local model', detail: 'llama-server, LM Studio, Ollama' },
        ]}
        onSelect={setWay}
      />
      <Text> </Text>
      <Text dimColor>↑↓ or a number to choose · enter to confirm · ctrl+c to quit</Text>
    </Box>
  );
}
