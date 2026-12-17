export type ChatMessage = { role: 'user' | 'assistant'; content: string };

export interface Brain {
  readonly provider: string;
  readonly model: string;
  // Yields the reply's text as it arrives. Throws a BrainError.
  stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal): AsyncIterable<string>;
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
