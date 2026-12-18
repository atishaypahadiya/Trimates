import Anthropic from '@anthropic-ai/sdk';
import { type Brain, BrainError, type ChatMessage, classify, type StreamPart } from './brain.js';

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

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<StreamPart> {
    try {
      // Effort is set explicitly: Claude Opus 5.5 defaults to medium. A chat turn does not need more.
      const current = CURRENT.test(this.model);
      const stream = this.client.beta.messages.stream(
        {
          model: this.model,
          max_tokens: 16000,
          system,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          // Summarized, so the collapsed "Thought for" line has something to open; the default sends none.
          ...(current ? { output_config: { effort: 'medium' as const }, thinking: { type: 'adaptive' as const, display: 'summarized' as const } } : {}),
          ...(FALLBACKS.test(this.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal },
      );
      // With fallbacks the answer can come from another model: message_start names the one that starts it,
      // and a fallback block marks a switch partway. The final message is built from message_start, so it
      // would name the first model even after a switch.
      let served: string | undefined;
      const serve = function* (model: string | undefined): Generator<StreamPart> {
        if (!model || model === served) return;
        served = model;
        yield { type: 'served', model };
      };
      for await (const event of stream) {
        if (event.type === 'message_start') yield* serve(event.message.model);
        else if (event.type === 'content_block_start' && event.content_block.type === 'fallback') yield* serve(event.content_block.to.model);
        else if (event.type === 'content_block_delta') {
          if (event.delta.type === 'text_delta') yield { type: 'text', text: event.delta.text };
          else if (event.delta.type === 'thinking_delta' && event.delta.thinking) yield { type: 'thinking', text: event.delta.thinking };
        }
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
