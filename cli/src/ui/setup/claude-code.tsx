import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import type { Brain } from '../../brain/brain.js';
import { cannotTalk, type ClaudeCodeStatus } from '../../brain/claude-code.js';
import type { Services } from '../../services.js';
import { printable } from '../printable.js';
import { ERROR } from '../theme.js';

// Running on the person's own Claude Code: Trimates checks it is there and signed in, and never signs it in
// itself. When it is not ready, this says what to run, and Enter looks again.
export function ClaudeCodeSetup({ services, status, onDone, onBack }: { services: Services; status: ClaudeCodeStatus; onDone: (brain: Brain) => void; onBack: () => void }) {
  const [now, setNow] = useState(status);
  const [looking, setLooking] = useState(false);
  const why = cannotTalk(now);
  useEffect(() => {
    if (why) return;
    const config = services.config.read();
    services.config.write({ ...config, brain: { kind: 'claude-code', model: 'default' } });
    onDone(services.claudeCode!.brain('default'));
  }, [why]);
  useInput((_input, key) => {
    if (key.escape) return onBack();
    if (key.return && !looking) {
      setLooking(true);
      void services.claudeCode!.status().then((s) => {
        setNow(s);
        setLooking(false);
      });
    }
  });
  if (!why) return <Text dimColor>Starting Claude Code…</Text>;
  return (
    <Box flexDirection="column">
      <Text color={ERROR}>{printable(why)}</Text>
      {now.installed && !now.signedIn ? <Text dimColor>Sign-in happens in Claude Code's own window; Trimates never sees it.</Text> : null}
      <Text> </Text>
      <Text dimColor>{looking ? 'Looking again…' : 'enter to look again · esc to go back'}</Text>
    </Box>
  );
}
