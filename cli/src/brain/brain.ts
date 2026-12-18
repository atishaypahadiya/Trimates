export type ChatMessage = { role: 'user' | 'assistant'; content: string };

// Reasoning models send their thinking before the answer; the screen keeps it apart.
// replacesThinking: what was sent as thinking was the reply after all, as when a reasoning block never closed.
// served: the model that is answering, when the provider can answer with another than the one asked for.
export type TextPart = { type: 'text' | 'thinking'; text: string; replacesThinking?: boolean };
export type StreamPart = TextPart | { type: 'served'; model: string };

export interface Brain {
  readonly provider: string;
  readonly model: string;
  // Yields the reply as it arrives. Throws a BrainError.
  stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<StreamPart>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  withModel(model: string): Brain;
}

export type BrainErrorKind = 'auth' | 'rate' | 'network' | 'refused' | 'not-found' | 'other';

export class BrainError extends Error {
  // advice: what to try, when the provider's answer says more than the kind of error does.
  constructor(
    readonly kind: BrainErrorKind,
    message: string,
    readonly advice?: string,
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
