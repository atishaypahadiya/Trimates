import OpenAI from 'openai';
import { scrub } from '../term/errors.js';
import type { ResponseInputItem } from 'openai/resources/responses/responses';
import { type Brain, BrainError, type ChatMessage, classify, parseArguments, redact, type SearchPart, type StreamPart, type ToolSpec } from './brain.js';

export type ResponsesOptions = {
  provider: string;
  model: string;
  baseURL: string;
  // A function when the credential is a token that is renewed: it is asked before every request.
  apiKey: string | (() => Promise<string>);
  // The ChatGPT plan route lists models as { models: [{ slug, visibility }] }, not the usual { data: [{ id }] }.
  modelList?: 'standard' | 'chatgpt';
  maxRetries?: number;
};

// Error codes that need their own advice; the rest go by HTTP status.
// ChatGPT plan codes: developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery
const MANAGE_USAGE = 'https://chatgpt.com/settings/usage';
// The ChatGPT plan's answer gives no reset time, and its documentation says not to infer one, so none is said.
const CODES: Record<string, { kind: BrainError['kind']; advice?: string; stop?: string }> = {
  subscription_sharing_usage_limit_exceeded: { kind: 'rate', advice: `Your ChatGPT plan's usage limit is reached for now. Manage usage at ${MANAGE_USAGE}`, stop: 'Your ChatGPT plan hit its usage limit' },
  subscription_sharing_usage_unavailable: { kind: 'network', advice: 'ChatGPT plan usage is unavailable for the moment. Try again in a little while.' },
  subscription_sharing_user_unavailable: { kind: 'network', advice: 'ChatGPT plan usage is unavailable for the moment. Try again in a little while.' },
  subscription_sharing_user_not_eligible: { kind: 'auth', advice: 'This ChatGPT account cannot use its plan in other apps. Connect with an API key or a local model instead.' },
  subscription_sharing_invalid_user: { kind: 'auth', advice: 'ChatGPT did not accept the sign-in. Start Trimates again to sign in once more.' },
  subscription_sharing_unsupported_capability: { kind: 'other' },
  model_not_found: { kind: 'not-found' },
  insufficient_quota: { kind: 'rate' },
  rate_limit_exceeded: { kind: 'rate' },
  invalid_prompt: { kind: 'refused' },
  bio_policy: { kind: 'refused' },
  misalignment_policy_violation: { kind: 'refused' },
};

// The Responses API, for every provider that is not a local server: OpenAI with a key or a ChatGPT
// sign-in, and xAI, which calls its Chat Completions deprecated. Nothing is stored with the provider:
// each request carries the conversation, and store is off.
export class ResponsesBrain implements Brain {
  readonly provider: string;
  readonly model: string;
  private readonly client: OpenAI;

  constructor(private readonly options: ResponsesOptions) {
    this.provider = options.provider;
    this.model = options.model;
    // A reasoning model can think for many minutes before its first word.
    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: options.maxRetries ?? 1, timeout: 15 * 60_000, fetch: plainErrors });
  }

  withModel(model: string): Brain {
    return new ResponsesBrain({ ...this.options, model });
  }

  // Turned off for this brain once the provider refuses its own web search tool.
  private searchOff = false;
  get nativeSearch(): boolean {
    return !this.searchOff;
  }

  private request(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools: readonly ToolSpec[] | undefined, search: boolean) {
    const own = (tools ?? []).map((t) => ({ type: 'function' as const, name: t.name, description: t.description, parameters: t.parameters, strict: false }));
    return this.client.responses.create(
      {
        model: this.model,
        instructions: system,
        input: toResponses(messages),
        ...(own.length || search ? { tools: [...own, ...(search ? [{ type: 'web_search' as const }] : [])] } : {}),
        stream: true,
        store: false,
      },
      { signal },
    );
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    let completed = false;
    try {
      const search = !!tools?.length && !this.searchOff;
      let stream: Awaited<ReturnType<ResponsesBrain['request']>>;
      try {
        stream = await this.request(system, messages, signal, tools, search);
      } catch (error) {
        // Refused for the search tool: the same request without it, and none again for this brain.
        if (!search || !(error instanceof OpenAI.APIError) || error.status !== 400 || !/web.?search|tool type|unsupported tool/i.test(error.message)) throw error;
        this.searchOff = true;
        yield { type: 'notice', text: `Web search through ${this.provider === 'chatgpt' ? 'ChatGPT' : this.provider === 'xai' ? 'xAI' : 'OpenAI'} is not available here, so Trimates searches by itself.` };
        stream = await this.request(system, messages, signal, tools, false);
      }
      for await (const event of stream) {
        switch (event.type) {
          case 'response.output_text.delta':
            if (event.delta) yield { type: 'text', text: event.delta };
            break;
          // What a model says when it declines comes apart from its text.
          case 'response.refusal.delta':
            if (event.delta) yield { type: 'text', text: event.delta };
            break;
          // xAI sends its reasoning as a summary; other models may send the reasoning text itself.
          case 'response.reasoning_summary_text.delta':
          case 'response.reasoning_text.delta':
            if (event.delta) yield { type: 'thinking', text: event.delta };
            break;
          case 'response.output_item.done':
            if (event.item.type === 'function_call') yield { type: 'tool_call', call: { id: event.item.call_id, name: event.item.name, input: parseArguments(event.item.arguments) } };
            else if (event.item.type === 'web_search_call') {
              const found = searchPart(event.item);
              if (found) yield found;
            }
            break;
          case 'response.completed': {
            completed = true;
            const u = event.response.usage;
            if (u) yield { type: 'usage', input: u.input_tokens, output: u.output_tokens };
            break;
          }
          case 'response.failed':
            throw fromCode(event.response.error?.code, event.response.error?.message ?? 'The reply failed.');
          case 'response.incomplete':
            throw new BrainError(event.response.incomplete_details?.reason === 'content_filter' ? 'refused' : 'other', `The reply stopped before it finished (${event.response.incomplete_details?.reason ?? 'no reason given'}).`);
          case 'error':
            throw fromCode(event.code ?? undefined, event.message);
        }
      }
      // A reply counts only once the provider says it is complete; a dropped connection is not an answer.
      if (!completed && !signal.aborted) throw new BrainError('network', 'The connection closed before the reply finished.');
    } catch (error) {
      throw this.wrap(error);
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    try {
      if (this.options.modelList === 'chatgpt') {
        const list = await this.client.get<{ models?: { slug?: unknown; visibility?: unknown }[] }>('/models', { signal: signal ?? null });
        // In the order ChatGPT gives them: the plan's own ranking.
        return (list.models ?? []).filter((m) => m.visibility === 'list' && typeof m.slug === 'string').map((m) => m.slug as string);
      }
      const ids: string[] = [];
      for await (const model of this.client.models.list({ signal })) ids.push(model.id);
      return ids.sort();
    } catch (error) {
      throw this.wrap(error);
    }
  }

  private wrap(error: unknown): BrainError {
    const secret = typeof this.options.apiKey === 'string' ? this.options.apiKey : undefined;
    const clean = (e: BrainError) => new BrainError(e.kind, scrub(redact(e.message, secret)), e.advice, e.stop);
    if (error instanceof BrainError) return clean(error);
    // The SDK wraps what the token function throws, such as a sign-in that has ended.
    if (error instanceof OpenAI.OpenAIError && error.cause instanceof BrainError) return clean(error.cause);
    if (error instanceof OpenAI.APIConnectionError) return clean(classify(undefined, error.message, secret));
    if (error instanceof OpenAI.APIError) {
      const message = error.message.replace(/^\d{3} /, '');
      const known = typeof error.code === 'string' ? CODES[error.code] : undefined;
      if (known) return clean(new BrainError(known.kind, message, known.advice, known.stop));
      // xAI answers a wrong key with 400 invalid-argument, not 401.
      if (error.status === 400 && /api key/i.test(message)) return clean(new BrainError('auth', message));
      return clean(classify(error.status, message, secret));
    }
    return clean(classify(0, String(error), secret));
  }
}

// A finished web_search_call as a search part. Only a search names a query; opening or reading a page does not.
function searchPart(item: { status?: string; action?: unknown }): SearchPart | undefined {
  const action = item.action as { type?: string; query?: string; sources?: { url?: string; title?: string }[] } | undefined;
  if (action && action.type !== 'search') return undefined;
  const query = action?.query || 'the web';
  if (item.status === 'failed') return { type: 'search', query, error: 'search failed' };
  const sources = action?.sources?.flatMap((s) => (s.url ? [{ title: s.title ?? s.url, url: s.url }] : []));
  return { type: 'search', query, ...(sources?.length ? { results: sources } : {}) };
}

// The conversation as input items: with nothing stored at the provider, every call and its output go back each time.
export function toResponses(messages: readonly ChatMessage[]): ResponseInputItem[] {
  return messages.flatMap((m): ResponseInputItem[] => {
    if (m.role === 'user') return [{ role: 'user', content: m.content }];
    if (m.role === 'tool') return m.results.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.output }));
    return [
      ...(m.content ? [{ role: 'assistant' as const, content: m.content }] : []),
      ...(m.toolCalls ?? []).map((c) => ({ type: 'function_call' as const, call_id: c.id, name: c.name, arguments: JSON.stringify(c.input) })),
    ];
  });
}

function fromCode(code: string | undefined, message: string): BrainError {
  const known = code ? CODES[code] : undefined;
  return new BrainError(known?.kind ?? 'other', message, known?.advice, known?.stop);
}

// The SDK reads an error from { error: { message, code } }. xAI sends { code, error: "text" } and the
// ChatGPT route can send { detail: "text" }; both are rewritten to that shape so their words reach the screen.
const plainErrors: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.ok) return res;
  const text = await res.text();
  // The body is already decoded and is about to change length.
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(text, { status: res.status, statusText: res.statusText, headers });
  }
  const b = body as { error?: unknown; code?: unknown; detail?: unknown };
  const message = typeof b.error === 'string' ? b.error : typeof b.detail === 'string' ? b.detail : undefined;
  const fixed = message === undefined ? body : { error: { message, ...(typeof b.code === 'string' ? { code: b.code } : {}) } };
  return new Response(JSON.stringify(fixed), { status: res.status, statusText: res.statusText, headers });
};
