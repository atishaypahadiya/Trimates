import Anthropic from '@anthropic-ai/sdk';
import { type Brain, BrainError, type ChatMessage, classify } from './brain.js';

// Models that take output_config.effort and server-side refusal fallbacks (checked 2026-12-17).
const CURRENT = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-[12]|haiku-5-5)$/;
const FALLBACKS = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-[12])$/;

export class AnthropicBrain implements Brain {
  readonly provider = 'anthropic';
  private readonly client: Anthropic;

  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly baseURL?: string,
  ) {
    this.client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}), maxRetries: 1 });
  }

  withModel(model: string): Brain {
    return new AnthropicBrain(model, this.apiKey, this.baseURL);
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<string> {
    try {
      // Effort is set explicitly: Claude Opus 5.5 defaults to medium. A chat turn does not need more.
      const current = CURRENT.test(this.model);
      const stream = this.client.beta.messages.stream(
        {
          model: this.model,
          max_tokens: 16000,
          system,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          ...(current ? { output_config: { effort: 'medium' as const } } : {}),
          ...(FALLBACKS.test(this.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal },
      );
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
      }
      const final = await stream.finalMessage();
      if (final.stop_reason === 'refusal') throw new BrainError('refused', 'The model declined to answer.');
    } catch (error) {
      throw this.wrap(error);
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    try {
      const ids: string[] = [];
      for await (const model of this.client.models.list({}, { signal })) ids.push(model.id);
      return ids;
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private wrap(error: unknown): BrainError {
    if (error instanceof BrainError) return error;
    if (error instanceof Anthropic.APIConnectionError) return classify(undefined, error.message, this.apiKey);
    if (error instanceof Anthropic.APIError) return classify(error.status, error.message, this.apiKey);
    return classify(0, String(error), this.apiKey);
  }
}
