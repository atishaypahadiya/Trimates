import { Box, Text, useInput, useWindowSize } from 'ink';
import { type ReactNode, useRef, useState } from 'react';
import { type Brain, BrainError, type ChatMessage, hint } from '../brain/brain.js';
import { systemPrompt } from '../brain/system.js';
import { modelName } from '../local/detect.js';
import { LinesView } from './lines.js';
import { markdown } from './markdown.js';
import { printable } from './printable.js';
import { TextInput } from './text-input.js';

export const PROMPT_COLOR = '#E8A951';
// Indented to the text typed in the box: its border, its padding and the "> ".
const HINT_INDENT = 4;

export type Entry =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; stopped: boolean; thinking?: string; thoughtMs?: number }
  | { kind: 'error'; text: string; hint: string }
  | { kind: 'note'; text: string };

export function EntryView({ entry }: { entry: Entry }) {
  const { columns } = useWindowSize();
  switch (entry.kind) {
    case 'user':
      return (
        <Text>
          <Text color={PROMPT_COLOR}>{'> '}</Text>
          {printable(entry.text)}
        </Text>
      );
    case 'assistant':
      return (
        <Box flexDirection="column">
          {entry.thoughtMs !== undefined && <Text dimColor>{`Thought for ${seconds(entry.thoughtMs)}`}</Text>}
          <LinesView lines={markdown(entry.text, columns)} />
          {entry.stopped && <Text dimColor>stopped</Text>}
        </Box>
      );
    case 'error':
      return (
        <Box flexDirection="column">
          <Text>
            <Text color="#C1282D">✗ </Text>
            {printable(entry.text)}
          </Text>
          <Text dimColor>{entry.hint}</Text>
        </Box>
      );
    case 'note':
      return <Text dimColor>{printable(entry.text, { multiline: true })}</Text>;
  }
}

export function seconds(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function Hint({ brain, streaming }: { brain: Brain; streaming: boolean }) {
  return (
    <Box justifyContent="space-between" paddingLeft={HINT_INDENT}>
      <Text dimColor>{streaming ? 'esc to stop' : '/ for commands · ? for shortcuts'}</Text>
      <Text dimColor>{`${printable(modelName(brain.model))} · no agent`}</Text>
    </Box>
  );
}

export function Chat({
  brain,
  folder,
  onEntry,
  onCommand,
  overlay,
}: {
  brain: Brain;
  folder: string;
  onEntry: (entry: Entry) => void;
  onCommand: (command: string) => boolean;
  // Shown in place of the input, such as the model list; the conversation stays.
  overlay?: ReactNode;
}) {
  const { columns } = useWindowSize();
  const [text, setText] = useState('');
  const [reply, setReply] = useState<string | undefined>(undefined);
  const history = useRef<ChatMessage[]>([]);
  const controller = useRef<AbortController | undefined>(undefined);
  const streaming = reply !== undefined;

  useInput((_input, key) => {
    if (key.escape) controller.current?.abort();
  }, { isActive: streaming });

  const send = async (message: string) => {
    onEntry({ kind: 'user', text: message });
    const messages: ChatMessage[] = [...history.current, { role: 'user', content: message }];
    const abort = new AbortController();
    controller.current = abort;
    let answer = '';
    let thinking = '';
    let thoughtMs: number | undefined;
    const started = Date.now();
    setReply('');
    try {
      for await (const part of brain.stream(systemPrompt(folder), messages, abort.signal)) {
        if (part.type === 'thinking') {
          thinking += part.text;
          continue;
        }
        if (thinking && thoughtMs === undefined) thoughtMs = Date.now() - started;
        answer += part.text;
        setReply(answer);
      }
      if (thinking && thoughtMs === undefined) thoughtMs = Date.now() - started;
    } catch (error) {
      if (!abort.signal.aborted) {
        // A failed turn stays on screen but leaves the conversation, so the next message is sent as if it never happened.
        const e = error instanceof BrainError ? error : new BrainError('other', String(error));
        onEntry({ kind: 'error', text: e.message, hint: hint(e) });
        setReply(undefined);
        return;
      }
    } finally {
      controller.current = undefined;
    }
    const stopped = abort.signal.aborted;
    onEntry({ kind: 'assistant', text: answer, stopped, ...(thinking ? { thinking, thoughtMs: thoughtMs ?? Date.now() - started } : {}) });
    if (answer) history.current = [...messages, { role: 'assistant', content: answer }];
    setReply(undefined);
  };

  return (
    <>
      {streaming && (
        <Box marginBottom={1} flexDirection="column">
          {reply ? <LinesView lines={markdown(reply, columns)} /> : <Text dimColor>Thinking…</Text>}
        </Box>
      )}
      {overlay || (
        <>
          <Box borderStyle="round" borderDimColor paddingX={1}>
            <Text color={PROMPT_COLOR}>{'> '}</Text>
            <TextInput
              value={text}
              onChange={setText}
              active={!streaming}
              onCancel={() => setText('')}
              onSubmit={(value) => {
                const message = value.trim();
                if (!message) return;
                setText('');
                if (message.startsWith('/') && onCommand(message)) return;
                void send(message);
              }}
            />
          </Box>
          <Hint brain={brain} streaming={streaming} />
        </>
      )}
    </>
  );
}
