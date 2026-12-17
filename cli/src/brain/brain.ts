export type ChatMessage = { role: 'user' | 'assistant'; content: string };

// Reasoning models send their thinking before the answer; the screen keeps it apart.
export type StreamPart = { type: 'text' | 'thinking'; text: string };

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
  constructor(
    readonly kind: BrainErrorKind,
    message: string,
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
  return HINTS[error.kind];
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
export class ThinkSplitter {
  private state: 'start' | 'thinking' | 'after' | 'text' = 'start';
  private held = '';

  push(chunk: string): StreamPart[] {
    let text = this.held + chunk;
    this.held = '';
    const out: StreamPart[] = [];
    if (this.state === 'start') {
      const lead = text.trimStart();
      if (OPEN.startsWith(lead) && lead.length < OPEN.length) {
        this.held = text;
        return out;
      }
      if (lead.startsWith(OPEN)) {
        this.state = 'thinking';
        text = lead.slice(OPEN.length);
      } else this.state = 'text';
    }
    if (this.state === 'thinking') {
      const end = text.indexOf(CLOSE);
      if (end === -1) {
        const keep = partialSuffix(text, CLOSE);
        if (text.length > keep) out.push({ type: 'thinking', text: text.slice(0, text.length - keep) });
        this.held = text.slice(text.length - keep);
        return out;
      }
      if (end > 0) out.push({ type: 'thinking', text: text.slice(0, end) });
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

  flush(): StreamPart[] {
    const rest = this.held;
    this.held = '';
    if (!rest) return [];
    return [{ type: this.state === 'thinking' ? 'thinking' : 'text', text: rest }];
  }
}

function partialSuffix(text: string, tag: string): number {
  for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) if (tag.startsWith(text.slice(-n))) return n;
  return 0;
}
