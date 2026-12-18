import { ApiError, GoogleGenAI } from '@google/genai';
import { type Brain, BrainError, type ChatMessage, classify, type StreamPart } from './brain.js';

export class GoogleBrain implements Brain {
  readonly provider = 'google';
  private readonly client: GoogleGenAI;

  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly baseUrl?: string,
  ) {
    this.client = new GoogleGenAI({ apiKey, ...(baseUrl ? { httpOptions: { baseUrl } } : {}) });
  }

  withModel(model: string): Brain {
    return new GoogleBrain(model, this.apiKey, this.baseUrl);
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<StreamPart> {
    try {
      const stream = await this.client.models.generateContentStream({
        model: this.model,
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        config: { systemInstruction: system, abortSignal: signal },
      });
      for await (const chunk of stream) {
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) yield { type: part.thought ? 'thinking' : 'text', text: part.text };
        }
      }
    } catch (error) {
      throw this.wrap(error);
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const ids: string[] = [];
      const pager = await this.client.models.list();
      for await (const model of pager) {
        if (model.name && (model.supportedActions ?? ['generateContent']).includes('generateContent')) ids.push(model.name.replace(/^models\//, ''));
      }
      return ids;
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private wrap(error: unknown): BrainError {
    if (error instanceof BrainError) return error;
    if (error instanceof ApiError) return classify(error.status, error.message, this.apiKey);
    if (error instanceof TypeError) return classify(undefined, error.message, this.apiKey);
    return classify(0, String(error), this.apiKey);
  }
}
