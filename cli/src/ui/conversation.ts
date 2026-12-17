import { useRef, useState } from 'react';
import { type Brain, BrainError, type ChatMessage, hint } from '../brain/brain.js';
import { systemPrompt } from '../brain/system.js';
import type { Entry } from './blocks.js';

export type Live = { text: string; thinking: string; startedAt: number; firstTextAt?: number };

// The conversation: what is on screen, what the model has been sent, and the reply in progress.
export function useConversation(folder: string, initial: { entries?: Entry[]; messages?: ChatMessage[] } = {}) {
  const [entries, setEntries] = useState<Entry[]>(initial.entries ?? []);
  const [live, setLive] = useState<Live | undefined>(undefined);
  const messages = useRef<ChatMessage[]>(initial.messages ?? []);
  const controller = useRef<AbortController | undefined>(undefined);

  const append = (...more: Entry[]) => setEntries((now) => [...now, ...more]);

  // Resolves once the reply is done, failed or stopped; says which.
  const send = async (brain: Brain, text: string): Promise<'done' | 'failed' | 'stopped'> => {
    append({ kind: 'user', text });
    const turn: ChatMessage[] = [...messages.current, { role: 'user', content: text }];
    const abort = new AbortController();
    controller.current = abort;
    const state: Live = { text: '', thinking: '', startedAt: Date.now() };
    setLive({ ...state });
    try {
      for await (const part of brain.stream(systemPrompt(folder), turn, abort.signal)) {
        if (part.type === 'thinking') state.thinking += part.text;
        else {
          state.firstTextAt ??= Date.now();
          state.text += part.text;
        }
        setLive({ ...state });
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        // A failed turn stays on screen but leaves the conversation, so the next message is sent as if it never happened.
        const e = error instanceof BrainError ? error : new BrainError('other', String(error));
        append({ kind: 'error', text: e.message, hint: hint(e) });
        setLive(undefined);
        controller.current = undefined;
        return 'failed';
      }
    }
    controller.current = undefined;
    const stopped = abort.signal.aborted;
    const reply: Entry[] = [];
    if (state.text || state.thinking)
      reply.push({
        kind: 'assistant',
        text: state.text,
        ...(state.thinking ? { thinking: state.thinking, thoughtMs: (state.firstTextAt ?? Date.now()) - state.startedAt } : {}),
      });
    if (stopped) reply.push({ kind: 'interrupted' });
    append(...reply);
    if (state.text) messages.current = [...turn, { role: 'assistant', content: state.text }];
    setLive(undefined);
    return stopped ? 'stopped' : 'done';
  };

  const stop = () => controller.current?.abort();

  const clear = () => {
    stop();
    messages.current = [];
    setEntries([]);
  };

  return { entries, live, append, send, stop, clear, messages };
}
