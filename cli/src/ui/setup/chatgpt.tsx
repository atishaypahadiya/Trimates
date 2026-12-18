import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { ChatGPTSession, chatgptBrain, MANAGE_USAGE, SignInError, startSignIn } from '../../auth/chatgpt.js';
import { type Brain, BrainError, hint } from '../../brain/brain.js';
import type { Services } from '../../services.js';
import { errorMessage } from '../../term/errors.js';
import { Paragraph } from '../lines.js';
import { printable } from '../printable.js';
import { Select } from '../select.js';
import { ERROR, SUCCESS } from '../theme.js';

type Step =
  | { name: 'waiting'; url?: string; copied: boolean; checking: boolean }
  | { name: 'connected'; brain: Brain; first: boolean }
  | { name: 'failed'; error: SignInError | BrainError };

// Stands for a model until ChatGPT says which ones the plan has.
const NOT_CHOSEN = '';

export function ChatGPTSetup({ services, onDone, onBack }: { services: Services; onDone: (brain: Brain) => void; onBack: () => void }) {
  const [step, setStep] = useState<Step>({ name: 'waiting', copied: false, checking: false });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { endpoints, openBrowser } = services.chatgpt;
    let live = true;
    void (async () => {
      try {
        const signIn = await startSignIn({ endpoints, config: services.config, signal: controller.signal });
        if (!live) return;
        setStep({ name: 'waiting', url: signIn.url, copied: false, checking: false });
        // A browser that does not open is not an error: the link can still be copied.
        openBrowser(signIn.url).catch(() => {});
        const credential = await signIn.done;
        if (!live) return;
        setStep((s) => (s.name === 'waiting' ? { ...s, checking: true } : s));
        const session = new ChatGPTSession(credential, { endpoints, keys: services.keys });
        // No picker after connecting: the plan's first model, in ChatGPT's own order.
        const models = await chatgptBrain(NOT_CHOSEN, session, endpoints).listModels(controller.signal);
        if (!models[0]) throw new BrainError('not-found', 'ChatGPT lists no model this plan can use.', 'Check the plan, or connect with an API key or a local model.');
        const brain = chatgptBrain(models[0], session, endpoints);
        services.keys.set('chatgpt', JSON.stringify(credential));
        const config = services.config.read();
        const first = !config.chatgpt?.welcomed;
        services.config.write({ ...config, brain: { kind: 'chatgpt', model: brain.model }, chatgpt: { ...config.chatgpt!, welcomed: true } });
        if (live) setStep({ name: 'connected', brain, first });
      } catch (error) {
        if (!live || controller.signal.aborted) return;
        setStep({ name: 'failed', error: error instanceof SignInError || error instanceof BrainError ? error : new SignInError('refused', errorMessage(error)) });
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
  }, [attempt, services]);

  useInput(
    (input, key) => {
      if (step.name === 'connected' && key.return) return onDone(step.brain);
      if (step.name !== 'waiting') return;
      if (key.escape) return onBack();
      if (input === 'c' && step.url) {
        const url = step.url;
        void services.clipboard(url).then(() => setStep((s) => (s.name === 'waiting' ? { ...s, copied: true } : s)));
      }
    },
    { isActive: step.name === 'waiting' || step.name === 'connected' },
  );

  switch (step.name) {
    case 'waiting':
      if (step.checking) return <Text>Signed in. Asking ChatGPT which models your plan has…</Text>;
      return (
        <Box flexDirection="column">
          <Text>Continue with ChatGPT in your browser.</Text>
          <Paragraph dim text={step.copied ? 'Copied the sign-in link. Paste it into a browser if none opened.' : 'If no browser opened, copy the sign-in link and paste it into one.'} />
          <Text> </Text>
          <Text dimColor>{step.url ? 'c to copy the link · esc to cancel' : 'esc to cancel'}</Text>
        </Box>
      );
    case 'connected':
      return (
        <Box flexDirection="column">
          <Text>
            <Text color={SUCCESS}>✓ </Text>
            {`Signed in with ChatGPT · ${printable(step.brain.model)} · Using ChatGPT plan`}
          </Text>
          {step.first && (
            <>
              <Text> </Text>
              <Text>You're using your ChatGPT plan</Text>
              <Paragraph dim text={`Eligible usage in Trimates uses your ChatGPT plan. Manage usage at ${MANAGE_USAGE}`} />
            </>
          )}
          <Text> </Text>
          <Text dimColor>enter to start</Text>
        </Box>
      );
    case 'failed':
      return (
        <Failed
          error={step.error}
          onRetry={() => {
            setStep({ name: 'waiting', copied: false, checking: false });
            setAttempt((n) => n + 1);
          }}
          onBack={onBack}
        />
      );
  }
}

const SAID: Record<SignInError['reason'], string> = {
  denied: 'The sign-in was declined in the browser.',
  timeout: 'The sign-in was not finished in ten minutes.',
  cancelled: 'The sign-in was cancelled.',
  refused: 'ChatGPT did not complete the sign-in.',
  network: 'Trimates could not reach ChatGPT.',
};

const TRY: Record<SignInError['reason'], string> = {
  denied: 'Try again and allow Trimates, or connect another way.',
  timeout: 'Try again, and finish in the browser that opens.',
  cancelled: 'Try again when you are ready.',
  refused: 'Try again. If it keeps failing, connect with an API key or a local model.',
  network: 'Check the connection, then try again.',
};

function Failed({ error, onRetry, onBack }: { error: SignInError | BrainError; onRetry: () => void; onBack: () => void }) {
  const what = error instanceof SignInError ? SAID[error.reason] : 'Signed in, but ChatGPT would not let Trimates use the plan.';
  const tryThis = error instanceof SignInError ? TRY[error.reason] : hint(error);
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={ERROR}>✗ </Text>
        {what}
      </Text>
      <Paragraph dim text={printable(error.message)} />
      <Paragraph text={tryThis} />
      <Text> </Text>
      <Select
        options={[
          { value: 'retry' as const, label: 'Try again' },
          { value: 'back' as const, label: 'Back' },
        ]}
        onSelect={(v) => (v === 'retry' ? onRetry() : onBack())}
        onCancel={onBack}
      />
    </Box>
  );
}
