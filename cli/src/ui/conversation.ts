import { useRef, useState } from 'react';
import { MAX_ROUNDS, runTurn, type TurnEnd, type Workspace } from '../agent/loop.js';
import type { Ambient } from '../agent/ambient.js';
import { type Brain, BrainError, type ChatMessage, hint, type ToolCall } from '../brain/brain.js';
import { systemPrompt } from '../brain/system.js';
import type { Decision, PermissionRequest, SessionRules } from '../tools/permissions.js';
import type { OfferAnswer, OfferRequest, Permit, ToolOutcome } from '../tools/types.js';
import type { LiveRun } from '../run/types.js';
import { duration, type Entry } from './blocks.js';
import { type Inspector, INSPECTORS } from './theme.js';

// tools: the calls running now, each as the line it shows, and a run as far as it has got.
// tokens: what the model has written this turn, all rounds; it only ever goes up while shown.
export type Live = {
  text: string;
  thinking: string;
  startedAt: number;
  firstTextAt?: number;
  tools: { id: string; verb: string; target: string; run?: LiveRun }[];
  tokens: number;
  last?: 'thinking' | 'text';
};

// A question waiting for the person's answer, first come first asked.
// id is new for every question, even one asking about the same command again.
// call: the tool call waiting on it, which has not started yet.
export type Asking = { id: number; call?: string } & ({ request: PermissionRequest; offer?: undefined; answer: (decision: Decision) => void } | { offer: OfferRequest; answer: (answer: OfferAnswer) => void });

// How a turn asks the person: each question waits in line, and a turn that is stopped answers what is still open, a command
// with No and an offer with nobody's answer.
export function permitOver(rules: SessionRules, signal: AbortSignal, line: { next: () => number; put: (a: Asking) => void; drop: (a: Asking) => void; declined: () => void }): Permit {
  const wait = <T>(stopped: T, make: (answer: (a: T) => void) => Asking) =>
    new Promise<T>((resolve) => {
      if (signal.aborted) return resolve(stopped);
      const answered = (a: T) => {
        line.drop(item);
        resolve(a);
      };
      const item = make(answered);
      signal.addEventListener('abort', () => answered(stopped), { once: true });
      line.put(item);
    });
  return {
    rules,
    declined: line.declined,
    ask: (request, call) => wait<Decision>('no', (answer) => ({ id: line.next(), request, ...(call ? { call } : {}), answer })),
    offer: (offer, call) => wait<OfferAnswer>('none', (answer) => ({ id: line.next(), offer, ...(call ? { call } : {}), answer })),
  };
}

// The model that answered last, and the one that was asked: they differ when the provider fell back.
export type Served = { asked: string; model: string };

// A run this long, or one that ran tools, ends with one dim line saying how long it took and what it wrote.
export const WORKED_MS = 2_000;

// A run shows as its plan and its result; any other tool as its row, with the diff it shows below it.
export const toolEntries = (o: ToolOutcome): Entry[] =>
  o.run
    ? [
        { kind: 'run-plan', plan: o.run.plan },
        { kind: 'run-result', parts: o.run.parts, plan: o.run.plan, ...(o.run.notes?.length ? { notes: o.run.notes } : {}), ...(o.run.compared ? { compared: o.run.compared } : {}), ...(o.run.savedStart ? { savedStart: true } : {}), ...(o.run.stopped ? { stopped: o.run.stopped } : {}) },
      ]
    : [toolEntry(o), ...(o.diff ?? []).map((d): Entry => ({ kind: 'diff', path: d.path, hunks: d.hunks }))];

const toolEntry = (o: ToolOutcome): Entry => ({
  kind: 'tool',
  verb: o.verb,
  target: o.target,
  summary: o.summary,
  detail: o.detail,
  ...(o.failed || o.blocked ? { failed: true } : {}),
  ...(o.inspector && o.inspector in INSPECTORS ? { by: o.inspector as Inspector } : {}),
  ...(o.findings?.length ? { findings: o.findings } : {}),
});

// The conversation: what is on screen, what the model has been sent, and the reply in progress.
export function useConversation(_folder: string, initial: { entries?: Entry[]; messages?: ChatMessage[] } = {}) {
  const [entries, setEntries] = useState<Entry[]>(initial.entries ?? []);
  const [live, setLive] = useState<Live | undefined>(undefined);
  const [served, setServed] = useState<Served | undefined>(undefined);
  const [asking, setAsking] = useState<Asking[]>([]);
  const messages = useRef<ChatMessage[]>(initial.messages ?? []);
  const controller = useRef<AbortController | undefined>(undefined);
  const asked = useRef(0);
  // How many tokens the last request filled of the model's context, as the provider counted them.
  const [context, setContext] = useState<number | undefined>(undefined);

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
    const permit =
      options.rules &&
      permitOver(options.rules, abort.signal, {
        next: () => ++asked.current,
        put: (item) => setAsking((q) => [...q, item]),
        drop: (item) => setAsking((q) => q.filter((x) => x !== item)),
        declined: () => abort.abort(),
      });
    const state: Live = { text: '', thinking: '', startedAt: Date.now(), tools: [], tokens: 0 };
    // Tokens per request: estimated from characters while it streams, the provider's count once it gives
    // one, whichever is more, so the number on screen never goes back. done adds up the finished requests.
    // A request is over when its round ends, but its tool calls are counted after that, so it is closed only
    // when the next one starts sending, or the turn ends.
    const count = { done: 0, chars: 0, output: undefined as number | undefined, input: undefined as number | undefined, over: false };
    const estimate = () => Math.round(count.chars / 4);
    const recount = () => {
      state.tokens = Math.max(state.tokens, count.done + Math.max(count.output ?? 0, estimate()));
    };
    // A request is over: its own count if the provider gave one, and what it filled of the context.
    const settle = () => {
      count.over = false;
      if (!count.chars && count.output === undefined) return;
      const written = count.output ?? estimate();
      count.done += written;
      if (count.input !== undefined) setContext(count.input + written);
      count.chars = 0;
      count.output = undefined;
      count.input = undefined;
    };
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
            if (count.over) settle();
            count.chars += part.text.length;
            recount();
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
          round() {
            count.over = true;
            flush();
          },
          usage(part) {
            if (count.over) settle();
            if (part.output !== undefined) count.output = part.output;
            if (part.input !== undefined) count.input = part.input;
            recount();
            show();
          },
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
            count.chars += JSON.stringify(call.input).length;
            recount();
            pending.push({ call });
            state.tools.push({ id: call.id, ...label });
            show();
          },
          unsaid() {
            state.text = '';
            show();
          },
          toolProgress(call, update) {
            const tool = state.tools.find((t) => t.id === call.id);
            if (!tool) return;
            tool.run = update.run;
            show();
          },
          toolEnd(call, outcome) {
            pending.find((p) => p.call === call)!.outcome = outcome;
            state.tools = state.tools.filter((t) => t.id !== call.id);
            // In the order they were asked for, each as soon as those before it are done too.
            const done: Entry[] = [];
            while (pending[0]?.outcome) done.push(...toolEntries(pending.shift()!.outcome!));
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
    settle();
    const stopped = abort.signal.aborted || end.outcome === 'stopped';
    const reply: Entry[] = [];
    const thoughtMs = (state.firstTextAt ?? Date.now()) - roundStart;
    // Stopped mid-thought, the reasoning is unfinished and dropped: at most the line saying how long it ran stays.
    const cutOff = stopped && state.firstTextAt === undefined;
    const thought = !state.thinking ? {} : cutOff ? (thoughtMs >= 1000 ? { thoughtMs } : {}) : { thinking: state.thinking, thoughtMs };
    const ms = Date.now() - state.startedAt;
    const worked = !stopped && (end.toolsRan > 0 || ms >= WORKED_MS);
    // With no tools, the thinking line already says how long it took when the two are the same: it takes the
    // count, and no second line repeats the time.
    const same = end.toolsRan === 0 && 'thoughtMs' in thought && duration(thought.thoughtMs!) === duration(ms);
    const tokens = count.done ? { tokens: count.done } : {};
    if (state.text || 'thoughtMs' in thought) reply.push({ kind: 'assistant', text: state.text, ...thought, ...(worked && same ? tokens : {}) });
    if (stopped) reply.push({ kind: 'interrupted' });
    if (end.outcome === 'limit') reply.push({ kind: 'note', text: `Trimates stopped after ${maxRounds} rounds of tool calls. Say continue to let it go on.` });
    if (worked && !same) reply.push({ kind: 'worked', ms, ...tokens });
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
    setContext(undefined);
    messages.current = [];
    setEntries([]);
  };

  return { entries, live, served, asking: asking[0], append, send, stop, clear, messages, context };
}
