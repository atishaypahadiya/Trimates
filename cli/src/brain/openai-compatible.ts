import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { type Brain, BrainError, type ChatMessage, classify, inWords, parseArguments, type StreamPart, ThinkSplitter, type ToolSpec } from './brain.js';

// startsInThought: asked once per stream, whether this model's output begins inside its reasoning.
// contextLength: how many tokens the server holds for this model, from the server's own API.
export type OpenAICompatibleOptions = {
  provider: string;
  model: string;
  baseURL: string;
  apiKey: string;
  startsInThought?: (model: string, signal: AbortSignal) => Promise<boolean>;
  contextLength?: (model: string, signal?: AbortSignal) => Promise<number | undefined>;
};

// Chat Completions, for the local servers only: llama-server, LM Studio and Ollama serve it, and not all of them the Responses API.
export class OpenAICompatibleBrain implements Brain {
  readonly provider: string;
  readonly model: string;
  private readonly client: OpenAI;
  // Set once the server has said this model takes no tools; from then on it is asked without them.
  private noTools = false;
  private noUsage = false;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.provider = options.provider;
    this.model = options.model;
    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: 1 });
  }

  withModel(model: string): Brain {
    return new OpenAICompatibleBrain({ ...this.options, model });
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    try {
      const ask = (withTools: boolean) =>
        this.client.chat.completions.create(
          {
            model: this.model,
            stream: true,
            // The count comes in a last chunk with no choices; a server that knows no such field is asked without it.
            ...(this.noUsage ? {} : { stream_options: { include_usage: true } }),
            messages: [{ role: 'system', content: system }, ...(withTools ? toChat(messages) : inWords(messages))],
            ...(withTools ? { tools: tools!.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
          },
          { signal },
        );
      let stream;
      const useTools = !!tools?.length && !this.noTools;
      try {
        stream = await ask(useTools).catch((error: unknown) => {
          if (this.noUsage || !(error instanceof OpenAI.APIError) || error.status !== 400 || !/stream_options|include_usage/i.test(error.message)) throw error;
          this.noUsage = true;
          return ask(useTools);
        });
      } catch (error) {
        // Ollama says "does not support tools" with a 400; llama-server without --jinja refuses the tools field.
        if (!useTools || !(error instanceof OpenAI.APIError) || !/tool/i.test(error.message)) throw error;
        this.noTools = true;
        yield { type: 'notice', text: `${this.model} does not support tools; answering without local access` };
        stream = await ask(false);
      }
      const calls = new Map<number, { id: string; name: string; args: string }>();
      const inline = new ThinkSplitter((await this.options.startsInThought?.(this.model, signal)) ?? false);
      for await (const chunk of stream) {
        if (chunk.usage) yield { type: 'usage', input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens };
        // Reasoning outside the reply: llama-server and DeepSeek name it reasoning_content, Ollama reasoning.
        const delta = chunk.choices[0]?.delta as { content?: string | null; reasoning_content?: string | null; reasoning?: string | null } | undefined;
        const thinking = delta?.reasoning_content ?? delta?.reasoning;
        if (thinking) {
          inline.separated();
          yield { type: 'thinking', text: thinking };
        }
        if (delta?.content) yield* inline.push(delta.content);
        for (const piece of chunk.choices[0]?.delta?.tool_calls ?? []) {
          const call = calls.get(piece.index) ?? { id: '', name: '', args: '' };
          call.id ||= piece.id ?? '';
          call.name += piece.function?.name ?? '';
          call.args += piece.function?.arguments ?? '';
          calls.set(piece.index, call);
        }
      }
      if (!signal.aborted)
        for (const [index, c] of [...calls].sort(([a], [b]) => a - b)) yield { type: 'tool_call', call: { id: c.id || `call_${index}`, name: c.name, input: parseArguments(c.args) } };
      // A stopped stream ends here: what is held is unfinished, and unclosed reasoning is never the reply.
      if (!signal.aborted) yield* inline.flush();
    } catch (error) {
      throw this.wrap(error);
    }
  }

  // Asked again until the server knows: Ollama says only once the model is loaded.
  async contextWindow(signal?: AbortSignal): Promise<number | undefined> {
    return this.options.contextLength?.(this.model, signal);
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    try {
      const ids: string[] = [];
      for await (const model of this.client.models.list({ signal })) ids.push(model.id);
      return ids.sort();
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private wrap(error: unknown): BrainError {
    if (error instanceof BrainError) return error;
    if (error instanceof OpenAI.APIConnectionError) return classify(undefined, error.message, this.options.apiKey);
    if (error instanceof OpenAI.APIError) return classify(error.status, error.message, this.options.apiKey);
    return classify(0, String(error), this.options.apiKey);
  }
}

export function toChat(messages: readonly ChatMessage[]): ChatCompletionMessageParam[] {
  return messages.flatMap((m): ChatCompletionMessageParam[] => {
    if (m.role === 'user') return [{ role: 'user', content: m.content }];
    if (m.role === 'tool') return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.output }));
    if (!m.toolCalls?.length) return [{ role: 'assistant', content: m.content }];
    return [{ role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) }];
  });
}
