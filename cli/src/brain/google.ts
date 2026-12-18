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

  // Turned off for this brain once the model refuses Google Search next to function calls.
  private searchOff = false;
  get nativeSearch(): boolean {
    return !this.searchOff;
  }

  private request(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools: readonly ToolSpec[] | undefined, search: boolean) {
    const own = tools?.length ? [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] : [];
    return this.client.models.generateContentStream({
      model: this.model,
      contents: toGemini(messages),
      config: { systemInstruction: system, abortSignal: signal, ...(own.length || search ? { tools: [...own, ...(search ? [{ googleSearch: {} }] : [])] } : {}) },
    });
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    try {
      const search = !!tools?.length && !this.searchOff;
      let stream: Awaited<ReturnType<GoogleBrain['request']>>;
      try {
        stream = await this.request(system, messages, signal, tools, search);
      } catch (error) {
        // Some models take Google Search or function calls, not both: the same request without the search.
        if (!search || !(error instanceof ApiError) || error.status !== 400 || !/google.?search|search|tool use|built-in tool|function calling/i.test(error.message)) throw error;
        this.searchOff = true;
        yield { type: 'notice', text: `${this.model} cannot use Google Search alongside Trimates' tools, so Trimates searches by itself.` };
        stream = await this.request(system, messages, signal, tools, false);
      }
      // Grounding comes with the last chunks: the queries Gemini ran and the pages it drew on.
      const queries = new Set<string>();
      const sources = new Map<string, string>();
      // Kept to send back: Gemini needs its thought signatures returned with the calls they came with.
      const kept: Part[] = [];
      let n = 0;
      for await (const chunk of stream) {
        // Gemini counts its thinking apart from the reply; both are what it wrote.
        const u = chunk.usageMetadata;
        if (u) yield { type: 'usage', ...(u.promptTokenCount != null ? { input: u.promptTokenCount } : {}), output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
        const grounding = chunk.candidates?.[0]?.groundingMetadata;
        for (const q of grounding?.webSearchQueries ?? []) queries.add(q);
        for (const c of grounding?.groundingChunks ?? []) if (c.web?.uri) sources.set(c.web.uri, c.web.title ?? c.web.uri);
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) yield { type: part.thought ? 'thinking' : 'text', text: part.text };
          if (part.functionCall) {
            const id = part.functionCall.id ?? `call_${n++}`;
            yield { type: 'tool_call', call: { id, name: part.functionCall.name ?? '', input: (part.functionCall.args ?? {}) as Record<string, unknown> } };
            kept.push({ ...part, functionCall: { ...part.functionCall, id } });
          } else if (!part.thought || part.thoughtSignature) kept.push(part.thought ? { thought: true, thoughtSignature: part.thoughtSignature! } : part);
        }
      }
      if (queries.size) yield { type: 'search', query: [...queries].join('", "'), results: [...sources].map(([url, title]) => ({ title, url })) };
      yield { type: 'native', native: { provider: 'google', data: kept } };
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private window?: Promise<number | undefined>;
  contextWindow(): Promise<number | undefined> {
    this.window ??= this.client.models.get({ model: this.model }).then(
      (m) => m.inputTokenLimit ?? undefined,
      () => undefined,
    );
    return this.window;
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
