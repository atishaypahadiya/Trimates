import { ApiError, type Content, GoogleGenAI, type Part } from '@google/genai';
import { type Brain, BrainError, type ChatMessage, classify, type StreamPart, type ToolSpec } from './brain.js';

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

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    try {
      const stream = await this.client.models.generateContentStream({
        model: this.model,
        contents: toGemini(messages),
        config: {
          systemInstruction: system,
          abortSignal: signal,
          ...(tools?.length ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] } : {}),
        },
      });
      // Kept to send back: Gemini needs its thought signatures returned with the calls they came with.
      const kept: Part[] = [];
      let n = 0;
      for await (const chunk of stream) {
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) yield { type: part.thought ? 'thinking' : 'text', text: part.text };
          if (part.functionCall) {
            const id = part.functionCall.id ?? `call_${n++}`;
            yield { type: 'tool_call', call: { id, name: part.functionCall.name ?? '', input: (part.functionCall.args ?? {}) as Record<string, unknown> } };
            kept.push({ ...part, functionCall: { ...part.functionCall, id } });
          } else if (!part.thought || part.thoughtSignature) kept.push(part.thought ? { thought: true, thoughtSignature: part.thoughtSignature! } : part);
        }
      }
      yield { type: 'native', native: { provider: 'google', data: kept } };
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

export function toGemini(messages: readonly ChatMessage[]): Content[] {
  const out: Content[] = [];
  const add = (role: 'user' | 'model', parts: Part[]) => {
    if (!parts.length) return;
    const last = out.at(-1);
    if (last?.role === role) last.parts = [...(last.parts ?? []), ...parts];
    else out.push({ role, parts });
  };
  for (const m of messages) {
    if (m.role === 'user') add('user', [{ text: m.content }]);
    else if (m.role === 'tool') add('user', m.results.map((r) => ({ functionResponse: { id: r.id, name: r.name, response: r.isError ? { error: r.output } : { output: r.output } } })));
    else if (m.native?.provider === 'google') add('model', m.native.data as Part[]);
    else add('model', [...(m.content ? [{ text: m.content }] : []), ...(m.toolCalls ?? []).map((c) => ({ functionCall: { id: c.id, name: c.name, args: c.input } }))]);
  }
  return out;
}
