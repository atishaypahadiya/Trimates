import { useRef, useState } from 'react';
import { MAX_ROUNDS, runTurn, type TurnEnd, type Workspace } from '../agent/loop.js';
import type { Ambient } from '../agent/ambient.js';
import { type Brain, BrainError, type ChatMessage, hint, type ToolCall } from '../brain/brain.js';
import { systemPrompt } from '../brain/system.js';
import type { Decision, PermissionRequest, SessionRules } from '../tools/permissions.js';
import type { Permit, ToolOutcome } from '../tools/types.js';
import { duration, type Entry } from './blocks.js';

// tools: the calls running now, each as the line it shows.
// received counts the characters the model has sent this turn, all rounds, for the estimate of tokens.
export type Live = {
  text: string;
  thinking: string;
  startedAt: number;
  firstTextAt?: number;
  tools: { id: string; verb: string; target: string }[];
  received: number;
  last?: 'thinking' | 'text';
};

// A question waiting for the person's answer, first come first asked.
// id is new for every question, even one asking about the same command again.
export type Asking = { id: number; request: PermissionRequest; answer: (decision: Decision) => void };

// The model that answered last, and the one that was asked: they differ when the provider fell back.
export type Served = { asked: string; model: string };

// A run this long ends with one dim line saying how long it took; a quick reply does not need it.
export const WORKED_MS = 10_000;

const toolEntry = (o: ToolOutcome): Entry => ({ kind: 'tool', verb: o.verb, target: o.target, summary: o.summary, detail: o.detail, ...(o.failed || o.blocked ? { failed: true } : {}) });

// The conversation: what is on screen, what the model has been sent, and the reply in progress.
export function useConversation(_folder: string, initial: { entries?: Entry[]; messages?: ChatMessage[] } = {}) {
  const [entries, setEntries] = useState<Entry[]>(initial.entries ?? []);
  const [live, setLive] = useState<Live | undefined>(undefined);
  const [served, setServed] = useState<Served | undefined>(undefined);
  const [asking, setAsking] = useState<Asking[]>([]);
  const messages = useRef<ChatMessage[]>(initial.messages ?? []);
  const controller = useRef<AbortController | undefined>(undefined);
  const asked = useRef(0);

  const append = (...more: Entry[]) => setEntries((now) => [...now, ...more]);

  // Resolves once the reply is done, failed or stopped; says which. context goes to the model ahead of the
  // message, unseen: what the person ran with ! and how background jobs ended.
  const send = async (
    brain: Brain,
    text: string,
    workspace: Workspace,
    options: { maxRounds?: number; rules?: SessionRules; context?: string[]; ambient?: Ambient } = {},
  ): Promise<{ outcome: 'done' | 'failed' | 'stopped' | 'limit'; ms: number }> => {
    const maxRounds = options.maxRounds ?? MAX_ROUNDS;
    append({ kind: 'user', text });
    const content = options.context?.length ? `${options.context.join('\n\n')}\n\n${text}` : text;
    const turn: ChatMessage[] = [...messages.current, { role: 'user', content }];
    const abort = new AbortController();
    controller.current = abort;
    // A No ends the turn, so the person can say what to do instead; Escape, or any end, answers what is still open with No.
    const permit: Permit | undefined = options.rules && {
      rules: options.rules,
      declined: () => abort.abort(),
      ask: (request) =>
        new Promise<Decision>((resolve) => {
          const item: Asking = {
            id: ++asked.current,
            request,
            answer: (decision) => {
              setAsking((q) => q.filter((x) => x !== item));
              resolve(decision);
            },
          };
          if (abort.signal.aborted) return resolve('no');
          abort.signal.addEventListener('abort', () => item.answer('no'), { once: true });
          setAsking((q) => [...q, item]);
        }),
    };
    const state: Live = { text: '', thinking: '', startedAt: Date.now(), tools: [], received: 0 };
    // When the current round began: the first, or the one after the last tools finished.
    let roundStart = state.startedAt;
    const pending: { call: ToolCall; outcome?: ToolOutcome }[] = [];
    const show = () => setLive({ ...state, tools: [...state.tools] });
    // What the model wrote before a tool call or a search stays above its lines.
    const flush = () => {
      const thoughtMs = (state.firstTextAt ?? Date.now()) - roundStart;
      if (state.text || state.thinking) append({ kind: 'assistant', text: state.text, ...(state.thinking ? { thinking: state.thinking, thoughtMs } : {}) });
      state.text = '';
      state.thinking = '';
      delete state.firstTextAt;
      show();
    };
    show();
    let end: TurnEnd;
    try {
      // Started when the folder was entered, so usually ready; it never takes longer than its budget.
      await options.ambient?.look(workspace.cwd());
      end = await runTurn({
        brain,
        system: (cwd) => systemPrompt(cwd, workspace.home, options.ambient?.now(cwd)),
        messages: turn,
        workspace: permit ? { ...workspace, permit } : workspace,
        signal: abort.signal,
        maxRounds,
        events: {
          part(part) {
            if (part.replacesThinking) state.thinking = '';
            state.received += part.text.length;
            state.last = part.type === 'thinking' ? 'thinking' : 'text';
            if (part.type === 'thinking') state.thinking += part.text;
            else {
              state.firstTextAt ??= Date.now();
              state.text += part.text;
            }
            show();
          },
          served: (model) => setServed({ asked: brain.model, model }),
          notice: (note) => append({ kind: 'note', text: note }),
          round: flush,
          // A search the provider ran mid-reply sits between what came before it and what comes after.
          search(part) {
            flush();
            append({
              kind: 'tool',
              verb: 'Searched',
              target: `"${part.query}"`,
              summary: part.error ?? (part.results ? `${part.results.length} result${part.results.length === 1 ? '' : 's'}` : 'sources cited in the reply'),
              detail: (part.results ?? []).map((r) => `${r.url} · ${r.title}`),
              ...(part.error ? { failed: true } : {}),
            });
          },
          toolStart(call, label) {
            state.received += JSON.stringify(call.input).length;
            pending.push({ call });
            state.tools.push({ id: call.id, ...label });
            show();
          },
          toolEnd(call, outcome) {
            pending.find((p) => p.call === call)!.outcome = outcome;
            state.tools = state.tools.filter((t) => t.id !== call.id);
            // In the order they were asked for, each as soon as those before it are done too.
            const done: Entry[] = [];
            while (pending[0]?.outcome) done.push(toolEntry(pending.shift()!.outcome!));
            if (done.length) append(...done);
            if (!pending.length) roundStart = Date.now();
            show();
          },
        },
      });
    } catch (error) {
      // A failed turn stays on screen but leaves the conversation, so the next message is sent as if it never happened.
      const e = error instanceof BrainError ? error : new BrainError('other', String(error));
      append({ kind: 'error', text: e.message, hint: hint(e) });
      setLive(undefined);
      controller.current = undefined;
      return { outcome: 'failed', ms: Date.now() - state.startedAt };
    }
    controller.current = undefined;
    const stopped = abort.signal.aborted || end.outcome === 'stopped';
    const reply: Entry[] = [];
    const thoughtMs = (state.firstTextAt ?? Date.now()) - roundStart;
    // Stopped mid-thought, the reasoning is unfinished and dropped: at most the line saying how long it ran stays.
    const cutOff = stopped && state.firstTextAt === undefined;
    const thought = !state.thinking ? {} : cutOff ? (thoughtMs >= 1000 ? { thoughtMs } : {}) : { thinking: state.thinking, thoughtMs };
    if (state.text || 'thoughtMs' in thought) reply.push({ kind: 'assistant', text: state.text, ...thought });
    if (stopped) reply.push({ kind: 'interrupted' });
    if (end.outcome === 'limit') reply.push({ kind: 'note', text: `Trimates stopped after ${maxRounds} rounds of tool calls. Say continue to let it go on.` });
    const ms = Date.now() - state.startedAt;
    // With no tools, the thinking line already says how long it took when the two are the same.
    const same = end.toolsRan === 0 && 'thoughtMs' in thought && duration(thought.thoughtMs!) === duration(ms);
    if (!stopped && ms >= WORKED_MS && !same) reply.push({ kind: 'worked', ms });
    append(...reply);
    const history = stopped && state.text ? [...end.history, { role: 'assistant' as const, content: state.text }] : end.history;
    // A turn stopped before anything came of it leaves the conversation, as a failed one does.
    if (!stopped || state.text || end.toolsRan) messages.current = history;
    setLive(undefined);
    return { outcome: stopped ? 'stopped' : end.outcome, ms };
  };

  const stop = () => controller.current?.abort();

  const clear = () => {
    stop();
    messages.current = [];
    setEntries([]);
  };

  return { entries, live, served, asking: asking[0], append, send, stop, clear, messages };
}
