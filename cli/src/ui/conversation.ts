import { useRef, useState } from 'react';
import { type Brain, BrainError, type ChatMessage, hint } from '../brain/brain.js';
import { systemPrompt } from '../brain/system.js';
import type { Entry } from './blocks.js';

export type Live = { text: string; thinking: string; startedAt: number; firstTextAt?: number };

// The model that answered last, and the one that was asked: they differ when the provider fell back.
export type Served = { asked: string; model: string };

// A run this long ends with one dim line saying how long it took; a quick reply does not need it.
export const WORKED_MS = 10_000;

// The conversation: what is on screen, what the model has been sent, and the reply in progress.
export function useConversation(folder: string, initial: { entries?: Entry[]; messages?: ChatMessage[] } = {}) {
  const [entries, setEntries] = useState<Entry[]>(initial.entries ?? []);
  const [live, setLive] = useState<Live | undefined>(undefined);
  const [served, setServed] = useState<Served | undefined>(undefined);
  const messages = useRef<ChatMessage[]>(initial.messages ?? []);
  const controller = useRef<AbortController | undefined>(undefined);

  const append = (...more: Entry[]) => setEntries((now) => [...now, ...more]);

  // Resolves once the reply is done, failed or stopped; says which.
  const send = async (brain: Brain, text: string): Promise<{ outcome: 'done' | 'failed' | 'stopped'; ms: number }> => {
    append({ kind: 'user', text });
    const turn: ChatMessage[] = [...messages.current, { role: 'user', content: text }];
    const abort = new AbortController();
    controller.current = abort;
    const state: Live = { text: '', thinking: '', startedAt: Date.now() };
    setLive({ ...state });
    try {
      for await (const part of brain.stream(systemPrompt(folder), turn, abort.signal)) {
        if (abort.signal.aborted) break;
        if (part.type === 'served') {
          setServed({ asked: brain.model, model: part.model });
          continue;
        }
        if (part.replacesThinking) state.thinking = '';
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
        return { outcome: 'failed', ms: Date.now() - state.startedAt };
      }
    }
    controller.current = undefined;
    const stopped = abort.signal.aborted;
    const reply: Entry[] = [];
    const thoughtMs = (state.firstTextAt ?? Date.now()) - state.startedAt;
    // Stopped mid-thought, the reasoning is unfinished and dropped: at most the line saying how long it ran stays.
    const cutOff = stopped && state.firstTextAt === undefined;
    const thought = !state.thinking ? {} : cutOff ? (thoughtMs >= 1000 ? { thoughtMs } : {}) : { thinking: state.thinking, thoughtMs };
    if (state.text || 'thoughtMs' in thought) reply.push({ kind: 'assistant', text: state.text, ...thought });
    if (stopped) reply.push({ kind: 'interrupted' });
    const ms = Date.now() - state.startedAt;
    if (!stopped && ms >= WORKED_MS) reply.push({ kind: 'worked', ms });
    append(...reply);
    if (state.text) messages.current = [...turn, { role: 'assistant', content: state.text }];
    setLive(undefined);
    return { outcome: stopped ? 'stopped' : 'done', ms };
  };

  const stop = () => controller.current?.abort();

  const clear = () => {
    stop();
    messages.current = [];
    setEntries([]);
  };

  return { entries, live, served, append, send, stop, clear, messages };
}
