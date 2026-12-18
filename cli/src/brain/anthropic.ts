import Anthropic from '@anthropic-ai/sdk';
import type { BetaContentBlockParam, BetaMessageParam, BetaToolUnion } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { type Brain, BrainError, type ChatMessage, classify, type StreamPart, type ToolSpec } from './brain.js';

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

  // Set explicitly: Claude Opus 5.5 defaults to medium. A chat turn does not need more.
  get effort(): string | undefined {
    return CURRENT.test(this.model) ? 'medium' : undefined;
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    try {
      const current = this.effort !== undefined;
      const stream = this.client.beta.messages.stream(
        {
          model: this.model,
          max_tokens: 16000,
          system,
          messages: toAnthropic(messages),
          ...(tools?.length ? { tools: tools.map((t): BetaToolUnion => ({ name: t.name, description: t.description, input_schema: t.parameters as { type: 'object' } })) } : {}),
          // Summarized, so the collapsed "Thought for" line has something to open; the default sends none.
          ...(current ? { output_config: { effort: this.effort as 'medium' }, thinking: { type: 'adaptive' as const, display: 'summarized' as const } } : {}),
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
      for (const block of final.content) if (block.type === 'tool_use') yield { type: 'tool_call', call: { id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> } };
      // Sent back as it came, thinking blocks and all, which the API needs when a turn goes on after tools.
      yield { type: 'native', native: { provider: 'anthropic', data: final.content } };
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

// The conversation as the Messages API takes it: a turn of this provider's goes back in its own blocks,
// tool results go in a user turn, and turns from the same side next to each other are made one.
export function toAnthropic(messages: readonly ChatMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = [];
  const add = (role: 'user' | 'assistant', blocks: BetaContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last?.role === role) last.content = [...(last.content as BetaContentBlockParam[]), ...blocks];
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'user') add('user', [{ type: 'text', text: m.content }]);
    else if (m.role === 'tool') add('user', m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.output, ...(r.isError ? { is_error: true } : {}) })));
    else if (m.native?.provider === 'anthropic') add('assistant', m.native.data as BetaContentBlockParam[]);
    else add('assistant', [...(m.content ? [{ type: 'text' as const, text: m.content }] : []), ...(m.toolCalls ?? []).map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input }))]);
  }
  return out;
}
