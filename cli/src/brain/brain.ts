export type ToolCall = { id: string; name: string; input: Record<string, unknown> };
export type ToolResult = { id: string; name: string; output: string; isError?: boolean };
// A tool as the model is told of it: its parameters are a JSON Schema object.
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
// The provider's own form of an assistant turn, sent back as it came: Anthropic needs its thinking blocks
// and Gemini its thought signatures back unchanged when tools are in use. Any other provider ignores it.
export type Native = { provider: string; data: unknown };

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[]; native?: Native }
  | { role: 'tool'; results: ToolResult[] };

// Reasoning models send their thinking before the answer; the screen keeps it apart.
// replacesThinking: what was sent as thinking was the reply after all, as when a reasoning block never closed.
// served: the model that is answering, when the provider can answer with another than the one asked for.
// tool_call: a call the model made, complete; native: the turn in the provider's form, at its end;
// notice: something to tell the person in one dim line, such as a model that cannot use tools.
// search: a web search the provider ran itself, with what it found or why it failed. results is left out
// when the provider does not say, as when its sources only show as citations in the reply.
export type SearchPart = { type: 'search'; query: string; results?: { title: string; url: string }[]; error?: string };
// usage: the provider's own count for this request so far: input is everything it was sent, output what it
// has written, thinking included. Either can come alone, and output grows as the reply does.
export type UsagePart = { type: 'usage'; input?: number; output?: number };
export type TextPart = { type: 'text' | 'thinking'; text: string; replacesThinking?: boolean };
export type StreamPart =
  | TextPart
  | { type: 'served'; model: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'native'; native: Native }
  | { type: 'notice'; text: string }
  | SearchPart
  | UsagePart;

export interface Brain {
  readonly provider: string;
  readonly model: string;
  // The effort Trimates asks this model for, where the provider takes one.
  readonly effort?: string;
  // Whether the provider searches the web itself; if not, Trimates offers its own web_search tool.
  readonly nativeSearch?: boolean;
  // Whether this brain's tools may only read: the talking session of a login that also fixes changes nothing
  // itself, and starts runs, which ask first.
  readonly readsOnly?: boolean;
  // Whether its calls are the person's own typed command, with no model asked.
  readonly typed?: boolean;
  // How many tokens the model can be sent, where the provider says; undefined where it does not.
  contextWindow?(signal?: AbortSignal): Promise<number | undefined>;
  // Yields the reply as it arrives. Throws a BrainError. With tools, the reply may end in tool calls.
  stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  withModel(model: string): Brain;
  // Ends what the brain keeps running between turns, such as a Claude Code process.
  close?(): Promise<void>;
  // Gets ready for a first message with these instructions and tools, where starting takes a while.
  prepare?(system: string, tools: readonly ToolSpec[]): void;
}

export type BrainErrorKind = 'auth' | 'rate' | 'network' | 'refused' | 'not-found' | 'other';

export class BrainError extends Error {
  // advice: what to try, when the provider's answer says more than the kind of error does.
  // stop: Trimates' own line for an error no retry can change, such as a plan's usage limit: work that would
  // ask again stops at the first.
  constructor(
    readonly kind: BrainErrorKind,
    message: string,
    readonly advice?: string,
    readonly stop?: string,
  ) {
    super(message);
    this.name = 'BrainError';
  }
}

const HINTS: Record<BrainErrorKind, string> = {
  auth: 'The provider refused the key. Check it, or paste a new one.',
  rate: 'The provider is limiting requests or the account is out of credit. Wait, or check the account.',
  network: 'Trimates could not reach the provider. Check the connection, or that the local server is running.',
  refused: 'The model declined to answer this.',
  'not-found': 'The provider does not know this model. Pick another with /model.',
  other: 'Something went wrong talking to the provider.',
};

// What a message says in words: tool results say nothing.
export const textOf = (m: ChatMessage) => (m.role === 'tool' ? '' : m.content);

// A tool call's arguments as JSON text from the provider; anything that is not an object is no arguments.
export function parseArguments(text: string | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// For a model that cannot take tools: what earlier tool calls found, said in words.
export function inWords(messages: readonly ChatMessage[]): { role: 'user' | 'assistant'; content: string }[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages) {
    const next =
      m.role === 'tool'
        ? { role: 'user' as const, content: m.results.map((r) => `[${r.name} returned]\n${r.output}`).join('\n\n') }
        : m.role === 'assistant'
          ? { role: 'assistant' as const, content: [m.content, ...(m.toolCalls ?? []).map((c) => `[called ${c.name} ${JSON.stringify(c.input)}]`)].filter(Boolean).join('\n') }
          : m;
    const last = out.at(-1);
    if (last && last.role === next.role) last.content += `\n\n${next.content}`;
    else if (next.content) out.push({ ...next });
  }
  return out;
}

export function hint(error: BrainError): string {
  return error.advice ?? HINTS[error.kind];
}

// A provider's error text can quote what it was sent; the key must never reach the screen or a log.
export function redact(text: string, secret: string | undefined): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[key]');
}

export function classify(status: number | undefined, message: string, secret?: string): BrainError {
  const safe = redact(message, secret);
  if (status === 401 || status === 403) return new BrainError('auth', safe);
  if (status === 429 || status === 402) return new BrainError('rate', safe);
  if (status === 404) return new BrainError('not-found', safe);
  if (status === undefined) return new BrainError('network', safe);
  return new BrainError('other', safe);
}

const OPEN = '<think>';
const CLOSE = '</think>';

// Some models write their reasoning inline as <think>...</think> at the start of the reply, and a
// tag can be split across chunks. Only a leading tag counts: a reply may mention "<think>" later.
// startsInThought: the server's chat template opens <think> in the prompt, so the model's output begins
// inside its reasoning and only </think> comes over the wire (Ollama with qwen3).
export class ThinkSplitter {
  private state: 'start' | 'thinking' | 'after' | 'text';
  private held = '';
  private implicit: boolean;
  private thought = '';

  constructor(startsInThought = false) {
    this.implicit = startsInThought;
    this.state = 'start';
  }

  // The server separates reasoning itself, so the content is the reply.
  separated() {
    if (this.implicit && this.state === 'start' && !this.held) this.implicit = false;
  }

  push(chunk: string): TextPart[] {
    let text = this.held + chunk;
    this.held = '';
    const out: TextPart[] = [];
    if (this.state === 'start') {
      const lead = text.trimStart();
      if (OPEN.startsWith(lead) && lead.length < OPEN.length) {
        this.held = text;
        return out;
      }
      if (lead.startsWith(OPEN)) {
        this.state = 'thinking';
        text = lead.slice(OPEN.length);
      } else this.state = this.implicit ? 'thinking' : 'text';
    }
    if (this.state === 'thinking') {
      const end = text.indexOf(CLOSE);
      if (end === -1) {
        const keep = partialSuffix(text, CLOSE);
        if (text.length > keep) out.push(this.think(text.slice(0, text.length - keep)));
        this.held = text.slice(text.length - keep);
        return out;
      }
      if (end > 0) out.push(this.think(text.slice(0, end)));
      this.implicit = false;
      this.state = 'after';
      text = text.slice(end + CLOSE.length);
    }
    // The blank lines between the thinking and the reply can come in later chunks.
    if (this.state === 'after') {
      text = text.replace(/^\s+/, '');
      if (text) this.state = 'text';
    }
    if (text) out.push({ type: 'text', text });
    return out;
  }

  flush(): TextPart[] {
    const rest = this.held;
    this.held = '';
    // Reasoning that was only assumed and never closed was the reply all along.
    if (this.implicit && this.state === 'thinking') {
      const all = this.thought + rest;
      return all ? [{ type: 'text', text: all.trimStart(), replacesThinking: true }] : [];
    }
    if (!rest) return [];
    return [{ type: this.state === 'thinking' ? 'thinking' : 'text', text: rest }];
  }

  private think(text: string): TextPart {
    if (this.implicit) this.thought += text;
    return { type: 'thinking', text };
  }
}

function partialSuffix(text: string, tag: string): number {
  for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) if (tag.startsWith(text.slice(-n))) return n;
  return 0;
}
