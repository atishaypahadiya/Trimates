import { Box, Text } from 'ink';
import { useState } from 'react';
import type { Brain } from '../../brain/brain.js';
import type { BrainChoice } from '../../config/store.js';
import type { Services } from '../../services.js';
import { Select } from '../select.js';
import { printable } from '../printable.js';
import { ApiKeySetup } from './api-key.js';
import { ChatGPTSetup } from './chatgpt.js';
import { LocalSetup } from './local.js';

type Way = 'choose' | 'chatgpt' | 'api' | 'local';

// keep: the model in use when the person came here from /model, which Esc goes back to.
export function Setup({ services, restart, onDone, keep }: { services: Services; restart?: Extract<BrainChoice, { kind: 'local' }>; onDone: (brain: Brain) => void; keep?: { name: string; back: () => void } }) {
  const [way, setWay] = useState<Way>(restart ? 'local' : 'choose');
  if (way === 'chatgpt') return <ChatGPTSetup services={services} onDone={onDone} onBack={() => setWay('choose')} />;
  if (way === 'api') return <ApiKeySetup services={services} onDone={onDone} onBack={() => setWay('choose')} />;
  if (way === 'local') return <LocalSetup services={services} {...(restart ? { restart } : {})} onDone={onDone} onBack={() => setWay('choose')} />;
  return (
    <Box flexDirection="column">
      <Text>How should Trimates connect to a model?</Text>
      <Text dimColor>This model talks with you and decides which inspector to send. Your own coding agent makes the fixes.</Text>
      <Text> </Text>
      <Select
        options={[
          { value: 'chatgpt' as const, label: 'Sign in with ChatGPT', detail: 'uses your ChatGPT plan' },
          { value: 'api' as const, label: 'API key', detail: 'Anthropic, OpenAI, xAI, Google' },
          { value: 'local' as const, label: 'Local model', detail: 'llama-server, LM Studio, Ollama' },
        ]}
        onSelect={setWay}
        {...(keep ? { onCancel: keep.back, hint: `↑↓ or a number to choose · enter to confirm · esc to keep ${printable(keep.name)}` } : {})}
      />
    </Box>
  );
}
