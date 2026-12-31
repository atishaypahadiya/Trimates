import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, truncateSync } from 'node:fs';
import type { Brain, ChatMessage, StreamPart, ToolCall } from '../brain/brain.js';
import { Budget, type Ended, type Thread } from './converse.js';

// A conversation as it was held, so that one that was killed goes on. Each request is written before it is sent and each
// answer before anything is done with it. Started again, the same code runs from the beginning: answers that were given
// are taken from here, and every request holds what was sent then to the byte, marks and all, so a provider's cache holds.

type Sent = { sent: ChatMessage[]; asked: string; ms: number; spent: number; again: number; before: number; state: Record<string, unknown> };
type Line = Sent | { got: StreamPart[]; ms: number } | { cut: ToolCall[]; ms: number } | { ended: Ended };

// Time that passed before a kill counts, and the time between does not.
export class Clock extends Budget {
  private from = Date.now();
  private earlier = 0;
  get gone(): number {
    return this.earlier + Date.now() - this.from;
  }
  set gone(ms: number) {
    this.earlier = ms;
    this.from = Date.now();
  }
  override over(share = 1, timeShare = share): 'tokens' | 'minutes' | undefined {
    if (this.spent >= this.tokens * share) return 'tokens';
    return this.gone >= this.ms * timeShare ? 'minutes' : undefined;
  }
  override left(share = 1): number {
    return Math.max(0, this.ms * share - this.gone);
  }
}

// The whole lines of a file; one that a kill broke off goes, or the next would be written onto it.
export function wholeLines(file: string): string[] {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').split('\n').slice(0, -1);
  const good = lines.findIndex((l) => !parsed(l));
  const kept = good < 0 ? lines : lines.slice(0, good);
  truncateSync(file, Buffer.byteLength(kept.map((l) => `${l}\n`).join('')));
  return kept;
}
const parsed = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

export class TimeUp extends Error {}

export type Progress = { ended?: Ended; turns: number; files: number };
export function progress(file: string): Progress {
  const lines = existsSync(file) ? (readFileSync(file, 'utf8').split('\n').flatMap((l) => parsed(l) ?? []) as Line[]) : [];
  const calls = lines.flatMap((l) => ('got' in l ? l.got.flatMap((p) => (p.type === 'tool_call' ? [p.call] : [])) : []));
  const ended = lines.flatMap((l) => ('ended' in l ? [l.ended] : [])).at(-1);
  return { ...(ended ? { ended } : {}), turns: lines.filter((l) => 'got' in l).length, files: new Set(calls.filter((c) => c.name === 'read_file').map((c) => String(c.input.path))).size };
}

export type Kept = { budget: Clock; thread: Thread; state?: { get: () => Record<string, unknown>; set: (s: Record<string, unknown>) => void } };

export function journal(file: string, brain: Brain, { budget, thread, state }: Kept) {
  const lines = wholeLines(file).map((l) => JSON.parse(l) as Line);
  let at = 0;
  const write = (line: Line) => {
    appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    lines.push(line);
    at = lines.length;
  };
  async function* stream(...[system, messages, signal, tools]: Parameters<Brain['stream']>): AsyncIterable<StreamPart> {
    const asked = createHash('sha256').update(JSON.stringify([brain.provider, brain.model, system, tools])).digest('hex');
    const from = messages.findLastIndex((m) => m.role === 'assistant') + 1;
    const was = lines[at];
    if (was) {
      if (!('sent' in was) || was.asked !== asked) throw new Error('the conversation that was kept is another one: start a new run');
      at++;
      (messages as ChatMessage[]).splice(from, messages.length - from, ...structuredClone(was.sent));
      [budget.spent, budget.again, thread.before] = [was.spent, was.again, was.before];
      state?.set(was.state);
      const then = lines[at];
      if (then && 'got' in then) {
        at++;
        const next = lines[at];
        yield* structuredClone(then.got);
        budget.gone = next && 'sent' in next ? next.ms : then.ms;
        return;
      }
      if (then && 'cut' in then) {
        at++;
        for (const call of then.cut) yield { type: 'tool_call', call };
        budget.gone = then.ms;
        throw new TimeUp();
      }
    } else write({ sent: messages.slice(from), asked, ms: budget.gone, spent: budget.spent, again: budget.again, before: thread.before, state: state?.get() ?? {} });
    const got: StreamPart[] = [];
    for await (const part of brain.stream(system, messages, signal, tools)) {
      got.push(part);
      yield part;
    }
    write({ got, ms: budget.gone });
  }
  const kept: Brain = { ...brain, provider: brain.provider, model: brain.model, stream, listModels: (s) => brain.listModels(s), withModel: (m) => brain.withModel(m) };
  return {
    brain: kept,
    // Whether what is being done now was done before the kill.
    again: () => at < lines.length,
    // An answer that the end of its time broke off is not asked for again.
    cut: (calls: ToolCall[]) => {
      if (at === lines.length && lines.length && 'sent' in lines.at(-1)!) write({ cut: calls, ms: budget.gone });
    },
    // One that broke off for an error or was stopped is asked again when the run goes on.
    end: (ended: Ended) => {
      if (at === lines.length && ended.why !== 'error' && ended.why !== 'stopped') write({ ended });
    },
  };
}
