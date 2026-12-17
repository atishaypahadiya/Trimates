import { type Brain, BrainError, type ChatMessage } from '../brain/brain.js';

export type FakeBrainScript = { models?: string[]; failWith?: BrainError; replies?: string[][] };

export class FakeBrain implements Brain {
  readonly sent: { system: string; messages: ChatMessage[] }[] = [];
  constructor(
    readonly provider: string,
    readonly model: string,
    private readonly script: FakeBrainScript = {},
  ) {}
  withModel(model: string): Brain {
    return new FakeBrain(this.provider, model, this.script);
  }
  async listModels(): Promise<string[]> {
    if (this.script.failWith) throw this.script.failWith;
    return this.script.models ?? [this.model];
  }
  async *stream(system: string, messages: readonly ChatMessage[]): AsyncIterable<string> {
    this.sent.push({ system, messages: [...messages] });
    if (this.script.failWith) throw this.script.failWith;
    const reply = this.script.replies?.shift() ?? ['ok'];
    for (const part of reply) yield part;
  }
}
