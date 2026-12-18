import { type Brain, BrainError, type ChatMessage, type StreamPart, type ToolSpec } from '../brain/brain.js';

// delayMs spaces the parts of a reply out, so a test can stop one partway; modelsDelayMs holds back the model list.
// failTimes: how many calls fail with failWith before the rest succeed; every call fails without it.
// A reply part is its text, { thinking } for reasoning, { tool, input } for a tool call, whose id is made up,
// { search, results } for a search the provider ran itself, or { usage } for the provider's token count.
export type FakePart =
  | string
  | { thinking: string }
  | { tool: string; input: Record<string, unknown>; id?: string }
  | { search: string; results: { title: string; url: string }[] }
  | { usage: { input?: number; output?: number } };
// contextWindow: what the model can take, as a provider would say; left out, the brain cannot say.
export type FakeBrainScript = { models?: string[]; failWith?: BrainError; failTimes?: number; replies?: FakePart[][]; delayMs?: number; modelsDelayMs?: number; contextWindow?: number };

let calls = 0;

export class FakeBrain implements Brain {
  // Shared with the brains withModel makes, so a test sees every call in order.
  constructor(
    readonly provider: string,
    readonly model: string,
    private readonly script: FakeBrainScript = {},
    readonly sent: { model: string; system: string; messages: ChatMessage[]; tools?: ToolSpec[] }[] = [],
  ) {}
  withModel(model: string): Brain {
    return new FakeBrain(this.provider, model, this.script, this.sent);
  }
  async contextWindow(): Promise<number | undefined> {
    return this.script.contextWindow;
  }
  async listModels(): Promise<string[]> {
    if (this.script.modelsDelayMs) await new Promise((resolve) => setTimeout(resolve, this.script.modelsDelayMs));
    if (this.script.failWith) throw this.script.failWith;
    return this.script.models ?? [this.model];
  }
  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: ToolSpec[]): AsyncIterable<StreamPart> {
    this.sent.push({ model: this.model, system, messages: [...messages], ...(tools ? { tools } : {}) });
    if (this.script.failWith && (this.script.failTimes === undefined || this.script.failTimes-- > 0)) throw this.script.failWith;
    const reply = this.script.replies?.shift() ?? ['ok'];
    for (const part of reply) {
      if (this.script.delayMs) await new Promise((resolve) => setTimeout(resolve, this.script.delayMs));
      if (signal.aborted) throw new BrainError('network', 'Request was aborted.');
      if (typeof part === 'string') yield { type: 'text', text: part };
      else if ('thinking' in part) yield { type: 'thinking', text: part.thinking };
      else if ('search' in part) yield { type: 'search', query: part.search, results: part.results };
      else if ('usage' in part) yield { type: 'usage', ...part.usage };
      else yield { type: 'tool_call', call: { id: part.id ?? `call_${++calls}`, name: part.tool, input: part.input } };
    }
  }
}
