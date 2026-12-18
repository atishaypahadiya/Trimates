import OpenAI from 'openai';
import { type Brain, BrainError, type ChatMessage, classify, type StreamPart, ThinkSplitter } from './brain.js';

// startsInThought: asked once per stream, whether this model's output begins inside its reasoning.
export type OpenAICompatibleOptions = { provider: string; model: string; baseURL: string; apiKey: string; startsInThought?: (model: string, signal: AbortSignal) => Promise<boolean> };

// Chat Completions, for the local servers only: llama-server, LM Studio and Ollama serve it, and not all of them the Responses API.
export class OpenAICompatibleBrain implements Brain {
  readonly provider: string;
  readonly model: string;
  private readonly client: OpenAI;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.provider = options.provider;
    this.model = options.model;
    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: 1 });
  }

  withModel(model: string): Brain {
    return new OpenAICompatibleBrain({ ...this.options, model });
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<StreamPart> {
    try {
      const stream = await this.client.chat.completions.create(
        { model: this.model, stream: true, messages: [{ role: 'system', content: system }, ...messages] },
        { signal },
      );
      const inline = new ThinkSplitter((await this.options.startsInThought?.(this.model, signal)) ?? false);
      for await (const chunk of stream) {
        // Reasoning outside the reply: llama-server and DeepSeek name it reasoning_content, Ollama reasoning.
        const delta = chunk.choices[0]?.delta as { content?: string | null; reasoning_content?: string | null; reasoning?: string | null } | undefined;
        const thinking = delta?.reasoning_content ?? delta?.reasoning;
        if (thinking) {
          inline.separated();
          yield { type: 'thinking', text: thinking };
        }
        if (delta?.content) yield* inline.push(delta.content);
      }
      // A stopped stream ends here: what is held is unfinished, and unclosed reasoning is never the reply.
      if (!signal.aborted) yield* inline.flush();
    } catch (error) {
      throw this.wrap(error);
    }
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
