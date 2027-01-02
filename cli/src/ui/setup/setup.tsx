import { Box, Text } from 'ink';
import { useEffect, useState } from 'react';
import type { Brain } from '../../brain/brain.js';
import { cannotTalk, type ClaudeCodeStatus } from '../../brain/claude-code.js';
import { noModel } from '../../brain/no-model.js';
import type { BrainChoice } from '../../config/store.js';
import type { Services } from '../../services.js';
import { Select } from '../select.js';
import { printable } from '../printable.js';
import { ApiKeySetup } from './api-key.js';
import { ChatGPTSetup } from './chatgpt.js';
import { ClaudeCodeSetup } from './claude-code.js';
import { LocalSetup } from './local.js';

type Way = 'choose' | 'claude-code' | 'chatgpt' | 'api' | 'local';

// How long the first screen waits to hear from Claude Code before offering the rest without it.
const LOOK_MS = 3000;

// keep: the model in use when the person came here from /model, which Esc goes back to.
export function Setup({ services, restart, onDone, keep }: { services: Services; restart?: Extract<BrainChoice, { kind: 'local' }>; onDone: (brain: Brain) => void; keep?: { name: string; back: () => void } }) {
  const [way, setWay] = useState<Way>(restart ? 'local' : 'choose');
  // undefined while Claude Code is being asked; null when it is turned off or did not answer in time. The
  // options wait for it, so Enter never lands on an option that moved.
  const [claude, setClaude] = useState<ClaudeCodeStatus | null | undefined>(services.claudeCode ? undefined : null);
  useEffect(() => {
    if (!services.claudeCode) return;
    let live = true;
    const late = setTimeout(() => live && setClaude((c) => (c === undefined ? null : c)), LOOK_MS);
    void services.claudeCode.status().then((s) => live && setClaude(s));
    return () => {
      live = false;
      clearTimeout(late);
    };
  }, [services]);
  if (way === 'claude-code' && claude) return <ClaudeCodeSetup services={services} status={claude} onDone={onDone} onBack={() => setWay('choose')} />;
  if (way === 'chatgpt') return <ChatGPTSetup services={services} onDone={onDone} onBack={() => setWay('choose')} />;
  if (way === 'api') return <ApiKeySetup services={services} onDone={onDone} onBack={() => setWay('choose')} />;
  if (way === 'local') return <LocalSetup services={services} {...(restart ? { restart } : {})} onDone={onDone} onBack={() => setWay('choose')} />;
  if (claude === undefined) return <Text dimColor>Looking for Claude Code…</Text>;
  const why = claude && claude.installed ? cannotTalk(claude) : undefined;
  // A ChatGPT sign-in renews itself into the Keychain, so without one only what lasts the session is offered.
  const noKeychain = services.keys.unreachable?.();
  return (
    <Box flexDirection="column">
      <Text>What should Trimates run on?</Text>
      <Text dimColor>{noKeychain ? "The macOS Keychain can't be reached, so no sign-in can be read or kept." : 'It talks with you and writes the fixes, and a fresh VM proves each one.'}</Text>
      <Text> </Text>
      <Select
        options={[
          ...(claude && claude.installed ? [{ value: 'claude-code' as const, label: 'Claude Code', detail: why ? (claude.signedIn ? 'needs an update' : 'not signed in yet') : 'signed in on this Mac' }] : []),
          ...(noKeychain ? [] : [{ value: 'chatgpt' as const, label: 'Sign in with ChatGPT', detail: 'uses your ChatGPT plan' }]),
          { value: 'api' as const, label: 'API key', detail: noKeychain ? 'held for this session only' : 'Anthropic, OpenAI, xAI, Google' },
          { value: 'local' as const, label: 'Local model', detail: 'talks; fixes need one of the above' },
          ...(services.config.read().brain?.kind === 'none' ? [] : [{ value: 'none' as const, label: 'Continue without a model', detail: 'Reports work. Fixes and chat need a model.' }]),
        ]}
        onSelect={(picked) => {
          if (picked !== 'none') return setWay(picked);
          services.config.write({ ...services.config.read(), brain: { kind: 'none' } });
          onDone(noModel);
        }}
        {...(keep ? { onCancel: keep.back, hint: `↑↓ or a number to choose · enter to confirm · esc to keep ${printable(keep.name)}` } : {})}
      />
    </Box>
  );
}
