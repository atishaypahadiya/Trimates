import { Box, Text } from 'ink';
import { useEffect, useMemo, useState } from 'react';
import { type Brain, BrainError, hint } from '../brain/brain.js';
import { modelName } from '../local/detect.js';
import { printable } from './printable.js';
import { Select } from './select.js';
import { TextInput } from './text-input.js';
import { ERROR } from './theme.js';

// Providers list every model they serve; these cannot hold a conversation.
const NOT_CHAT = /embed|tts|whisper|dall-e|davinci|babbage|moderation|image|audio|realtime|transcribe|search|sora|rerank|veo|imagen/i;

const PICKER_HINT = 'type to filter · ↑↓ to move · enter to switch · esc to keep the current model';

// The row that leaves this provider's list for the choice of provider. No model's name holds a NUL.
const ANOTHER = '\u0000another';
const anotherRow = { value: ANOTHER, label: 'Another provider…' };

type State = { name: 'loading' } | { name: 'list'; models: string[] } | { name: 'failed'; error: BrainError };

export function ModelPicker({ brain, pick, onPick, onAnother, onCancel }: { brain: Brain; pick?: string; onPick: (model: string) => void; onAnother: () => void; onCancel: () => void }) {
  const [state, setState] = useState<State>({ name: 'loading' });
  const [filter, setFilter] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    brain
      .listModels(controller.signal)
      .then((all) => {
        const chat = all.filter((m) => !NOT_CHAT.test(m));
        // The current model first, then Trimates' pick, then the rest as the provider lists them.
        const first = [brain.model, ...(pick ? [pick] : [])].filter((m, i, a) => a.indexOf(m) === i);
        setState({ name: 'list', models: [...first, ...chat.filter((m) => !first.includes(m))] });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ name: 'failed', error: error instanceof BrainError ? error : new BrainError('other', String(error)) });
      });
    return () => controller.abort();
  }, [brain, pick]);

  const shown = useMemo(() => (state.name === 'list' ? state.models.filter((m) => m.toLowerCase().includes(filter.trim().toLowerCase())) : []), [state, filter]);

  if (state.name === 'loading') return <Text>Asking for the models…</Text>;
  if (state.name === 'failed')
    return (
      <Box flexDirection="column">
        <Text>
          <Text color={ERROR}>✗ </Text>
          {printable(state.error.message)}
        </Text>
        <Text dimColor>{hint(state.error)}</Text>
        <Select options={[anotherRow, { value: 'back', label: 'Back' }]} onSelect={(v) => (v === ANOTHER ? onAnother() : onCancel())} onCancel={onCancel} />
      </Box>
    );
  return (
    <Box flexDirection="column">
      <Text>Which model?</Text>
      <Text> </Text>
      <Box>
        <Text dimColor>filter </Text>
        <TextInput value={filter} onChange={setFilter} onSubmit={() => {}} />
      </Box>
      <Text> </Text>
      {shown.length ? (
        <Select
          key={filter}
          limit={10}
          numbers={false}
          options={[
            ...shown.map((m) => ({
              value: m,
              label: printable(modelName(m)),
              ...(m === brain.model ? { detail: 'current' } : m === pick ? { detail: "Trimates' pick" } : {}),
            })),
            anotherRow,
          ]}
          onSelect={(v) => (v === ANOTHER ? onAnother() : onPick(v))}
          onCancel={onCancel}
          hint={PICKER_HINT}
        />
      ) : (
        <>
          <Text dimColor>No model matches.</Text>
          <Text> </Text>
          <Select key={filter} numbers={false} options={[anotherRow]} onSelect={onAnother} onCancel={onCancel} hint={PICKER_HINT} />
        </>
      )}
    </Box>
  );
}
