import OpenAI from 'openai';
import { type Brain, BrainError, type ChatMessage, classify } from './brain.js';

export type OpenAICompatibleOptions = { provider: string; model: string; baseURL: string; apiKey: string };

// Chat Completions, not the Responses API: llama-server, LM Studio, Ollama and xAI all serve it.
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

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<string> {
    try {
      const stream = await this.client.chat.completions.create(
        { model: this.model, stream: true, messages: [{ role: 'system', content: system }, ...messages] },
        { signal },
      );
      for await (const chunk of stream) {
        const text = chunk.choices[0]?.delta?.content;
        if (text) yield text;
      }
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
