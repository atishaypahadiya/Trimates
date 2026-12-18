import Anthropic from '@anthropic-ai/sdk';
import type { BetaContentBlock, BetaContentBlockParam, BetaMessageParam, BetaToolUnion } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { type Brain, BrainError, type ChatMessage, classify, type SearchPart, type StreamPart, type ToolSpec } from './brain.js';

// Models that take output_config.effort and server-side refusal fallbacks (checked 2026-12-17).
const CURRENT = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-[12]|haiku-5-5)$/;
const FALLBACKS = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-[12])$/;
const MAX_SEARCHES = 5;
// Requests one reply may take when the API pauses a long search turn.
const MAX_LEGS = 5;

// A finished web_search_tool_result block as a search part, with the query from the call it answers.
function searchPart(block: BetaContentBlock | undefined, blocks: readonly BetaContentBlock[]): SearchPart | undefined {
  if (block?.type !== 'web_search_tool_result') return undefined;
  const call = blocks.find((b) => b.type === 'server_tool_use' && b.id === block.tool_use_id);
  const query = String(((call as { input?: { query?: unknown } } | undefined)?.input?.query ?? '') || 'the web');
  if (!Array.isArray(block.content)) return { type: 'search', query, results: [], error: `search failed: ${block.content.error_code.replace(/_/g, ' ')}` };
  return { type: 'search', query, results: block.content.map((r) => ({ title: r.title, url: r.url })) };
}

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

  // Turned off for this brain once the provider refuses the search tool, as where an organization has it off.
  private searchOff = false;
  get nativeSearch(): boolean {
    return !this.searchOff;
  }

  // The newest search for current models, called directly rather than from code; older ones take the first version.
  private searchTool(): BetaToolUnion {
    return this.effort !== undefined
      ? { type: 'web_search_20260318', name: 'web_search', max_uses: MAX_SEARCHES, allowed_callers: ['direct'] }
      : { type: 'web_search_20250305', name: 'web_search', max_uses: MAX_SEARCHES };
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    try {
      const current = this.effort !== undefined;
      const history = toAnthropic(messages);
      // Every block of the reply, across the requests a paused turn takes.
      const content: BetaContentBlock[] = [];
      let served: string | undefined;
      // Output across the requests a paused turn takes, and this request's own so far.
      let earlierOutput = 0;
      let output = 0;
      const serve = function* (model: string | undefined): Generator<StreamPart> {
        if (!model || model === served) return;
        served = model;
        yield { type: 'served', model };
      };
      for (let leg = 0; ; leg++) {
        const search = !!tools?.length && !this.searchOff;
        const own = (tools ?? []).map((t): BetaToolUnion => ({ name: t.name, description: t.description, input_schema: t.parameters as { type: 'object' } }));
        const stream = this.client.beta.messages.stream(
          {
            model: this.model,
            max_tokens: 16000,
            system,
            // A paused turn goes on from where it stopped: the blocks so far, as the last assistant turn.
            messages: content.length ? [...history, { role: 'assistant', content: content as BetaContentBlockParam[] }] : history,
            ...(own.length || search ? { tools: [...own, ...(search ? [this.searchTool()] : [])] } : {}),
            // Summarized, so the collapsed "Thought for" line has something to open; the default sends none.
            ...(current ? { output_config: { effort: this.effort as 'medium' }, thinking: { type: 'adaptive' as const, display: 'summarized' as const } } : {}),
            ...(FALLBACKS.test(this.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          },
          { signal },
        );
        let started = false;
        try {
          for await (const event of stream) {
            started = true;
            // With fallbacks the answer can come from another model: message_start names the one that starts
            // it, and a fallback block marks a switch partway.
            if (event.type === 'message_start') {
              yield* serve(event.message.model);
              const u = event.message.usage;
              output = u.output_tokens ?? 0;
              // Cached input is still input: all of it fills the context window.
              yield { type: 'usage', input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: earlierOutput + output };
            } else if (event.type === 'message_delta' && event.usage?.output_tokens != null) {
              output = event.usage.output_tokens;
              yield { type: 'usage', output: earlierOutput + output };
            }
            if (event.type === 'content_block_start' && event.content_block.type === 'fallback') yield* serve(event.content_block.to.model);
            else if (event.type === 'content_block_delta') {
              if (event.delta.type === 'text_delta') yield { type: 'text', text: event.delta.text };
              else if (event.delta.type === 'thinking_delta' && event.delta.thinking) yield { type: 'thinking', text: event.delta.thinking };
            } else if (event.type === 'content_block_stop') {
              const blocks = stream.currentMessage?.content ?? [];
              const found = searchPart(blocks[event.index], blocks);
              if (found) yield found;
            }
          }
        } catch (error) {
          // Refused before a word came: the same request without the search, and none again for this brain.
          if (search && !started && error instanceof Anthropic.APIError && error.status === 400 && /web.?search/i.test(error.message)) {
            this.searchOff = true;
            yield { type: 'notice', text: 'Web search through Anthropic is off for this account, so Trimates searches by itself.' };
            leg--;
            continue;
          }
          throw error;
        }
        const final = await stream.finalMessage();
        content.push(...final.content);
        earlierOutput += output;
        output = 0;
        if (final.stop_reason === 'refusal') throw new BrainError('refused', 'The model declined to answer.');
        if (final.stop_reason === 'pause_turn' && leg < MAX_LEGS - 1) continue;
        break;
      }
      for (const block of content) if (block.type === 'tool_use') yield { type: 'tool_call', call: { id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> } };
      // Sent back as it came, thinking blocks and search results and all, which the API needs when a turn
      // goes on after tools.
      yield { type: 'native', native: { provider: 'anthropic', data: content } };
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private window?: Promise<number | undefined>;
  contextWindow(signal?: AbortSignal): Promise<number | undefined> {
    this.window ??= this.client.models.retrieve(this.model, {}, { signal: signal ?? null }).then(
      (m) => m.max_input_tokens ?? undefined,
      () => undefined,
    );
    return this.window;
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
