import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { type Brain, BrainError, hint, redact } from '../../brain/brain.js';
import { PROVIDERS, provider, type ProviderId } from '../../brain/providers.js';
import { describeSource, findKey, type FoundKey } from '../../keys/keys.js';
import type { Services } from '../../services.js';
import { printable } from '../printable.js';
import { Select } from '../select.js';
import { TextInput } from '../text-input.js';
import { ERROR, SUCCESS } from '../theme.js';

type Step =
  | { name: 'providers' }
  | { name: 'paste'; id: ProviderId }
  | { name: 'checking'; id: ProviderId; found: FoundKey }
  | { name: 'connected'; id: ProviderId; found: FoundKey; brain: Brain }
  | { name: 'refused'; id: ProviderId; found: FoundKey; error: BrainError };

export function ApiKeySetup({ services, onDone, onBack }: { services: Services; onDone: (brain: Brain) => void; onBack: () => void }) {
  const [step, setStep] = useState<Step>({ name: 'providers' });
  const [pasted, setPasted] = useState('');

  const choose = (id: ProviderId) => {
    const found = findKey(id, services.keys, services.env);
    if (found) setStep({ name: 'checking', id, found });
    else {
      setPasted('');
      setStep({ name: 'paste', id });
    }
  };

  useEffect(() => {
    if (step.name !== 'checking') return;
    const controller = new AbortController();
    const brain = services.apiBrain(step.id, provider(step.id).model, step.found.key);
    brain
      .listModels(controller.signal)
      .then(() => {
        if (step.found.from === 'keychain' && services.keys.get(step.id) !== step.found.key) services.keys.set(step.id, step.found.key);
        const config = services.config.read();
        services.config.write({ ...config, brain: { kind: 'api', provider: step.id, model: brain.model } });
        setStep({ name: 'connected', id: step.id, found: step.found, brain });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const brainError = error instanceof BrainError ? error : new BrainError('other', String(error));
        setStep({ name: 'refused', id: step.id, found: step.found, error: brainError });
      });
    return () => controller.abort();
  }, [step, services]);

  useInput(
    (_input, key) => {
      if (step.name === 'connected' && key.return) onDone(step.brain);
    },
    { isActive: step.name === 'connected' },
  );

  switch (step.name) {
    case 'providers':
      return (
        <Box flexDirection="column">
          <Text>Which provider?</Text>
          <Text> </Text>
          <Select
            options={PROVIDERS.map((p) => {
              const found = findKey(p.id, services.keys, services.env);
              return { value: p.id, label: p.name, ...(found ? { detail: describeSource(found) } : {}) };
            })}
            onSelect={choose}
            onCancel={onBack}
          />
        </Box>
      );
    case 'paste':
      return (
        <Box flexDirection="column">
          <Text>{`Paste your ${provider(step.id).name} API key. ${services.keys.unreachable?.() ? "Trimates holds it for this session only: the macOS Keychain can't be reached." : 'Trimates keeps it in the macOS Keychain.'}`}</Text>
          <Text dimColor>{`Or set ${provider(step.id).envVar} before starting Trimates.`}</Text>
          <Text> </Text>
          <Box borderStyle="round" borderDimColor paddingX={1}>
            <TextInput
              value={pasted}
              onChange={setPasted}
              mask
              onSubmit={(value) => {
                const key = value.trim();
                if (key) setStep({ name: 'checking', id: step.id, found: { key, from: 'keychain' } });
              }}
              onCancel={() => setStep({ name: 'providers' })}
            />
          </Box>
          <Text dimColor>enter to check the key · esc to go back</Text>
        </Box>
      );
    case 'checking':
      return <Text>{`Checking the key with ${provider(step.id).name}…`}</Text>;
    case 'connected':
      return (
        <Box flexDirection="column">
          <Text>
            <Text color={SUCCESS}>✓ </Text>
            {`Connected to ${provider(step.id).name} · ${printable(step.brain.model)} · ${describeSource(step.found)}`}
          </Text>
          <Text> </Text>
          <Text dimColor>enter to start</Text>
        </Box>
      );
    case 'refused':
      return <Refused step={step} onPaste={() => { setPasted(''); setStep({ name: 'paste', id: step.id }); }} onBack={() => setStep({ name: 'providers' })} />;
  }
}

function Refused({ step, onPaste, onBack }: { step: Extract<Step, { name: 'refused' }>; onPaste: () => void; onBack: () => void }) {
  const name = provider(step.id).name;
  const variable = step.found.from === 'env' ? step.found.variable : undefined;
  const fromEnv = variable !== undefined;
  const what = step.error.kind === 'auth' ? `${name} refused the key${variable ? ` in ${variable}` : ''}.` : `Trimates could not check the key with ${name}.`;
  const tryThis = variable && step.error.kind === 'auth' ? `Fix or unset ${variable}; Trimates reads it but never changes it.` : hint(step.error);
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={ERROR}>✗ </Text>
        {what}
      </Text>
      <Text dimColor>{printable(redact(step.error.message, step.found.key))}</Text>
      <Text>{tryThis}</Text>
      <Text> </Text>
      <Select
        options={[
          ...(fromEnv ? [] : [{ value: 'paste' as const, label: 'Paste another key' }]),
          { value: 'back' as const, label: 'Back' },
        ]}
        onSelect={(v) => (v === 'paste' ? onPaste() : onBack())}
        onCancel={onBack}
      />
    </Box>
  );
}
