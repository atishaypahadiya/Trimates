import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from '../brain/brain.js';
import { scrub } from '../term/errors.js';
import type { Entry } from '../ui/blocks.js';

// The last conversation in a folder: what was on screen, and what the model was sent.
// cwd: where set_workdir had moved the tools, when that is not the folder itself.
export type Session = { folder: string; savedAt: string; entries: Entry[]; messages: ChatMessage[]; cwd?: string };

export interface SessionStore {
  load(folder: string): Session | undefined;
  save(session: Session): void;
}

const ENTRY_KINDS = new Set(['user', 'assistant', 'interrupted', 'note', 'info', 'error', 'tool', 'worked']);

const isCall = (c: unknown) => !!c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string' && typeof (c as { name?: unknown }).name === 'string' && typeof (c as { input?: unknown }).input === 'object';
const isResult = (r: unknown) => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string' && typeof (r as { output?: unknown }).output === 'string';
function isMessage(m: unknown): m is ChatMessage {
  if (!m || typeof m !== 'object') return false;
  const x = m as { role?: unknown; content?: unknown; toolCalls?: unknown; results?: unknown };
  if (x.role === 'user') return typeof x.content === 'string';
  if (x.role === 'assistant') return typeof x.content === 'string' && (x.toolCalls === undefined || (Array.isArray(x.toolCalls) && x.toolCalls.every(isCall)));
  if (x.role === 'tool') return Array.isArray(x.results) && x.results.every(isResult);
  return false;
}

// A session file is read back as data from disk: anything not in the shape is dropped, not trusted.
export function parseSession(raw: unknown, folder: string): Session | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Partial<Session>;
  if (s.folder !== folder || !Array.isArray(s.entries) || !Array.isArray(s.messages)) return undefined;
  const messages = s.messages.filter(isMessage);
  const entries = s.entries.filter((e): e is Entry => !!e && typeof e === 'object' && ENTRY_KINDS.has((e as Entry).kind));
  if (!messages.length) return undefined;
  return { folder, savedAt: typeof s.savedAt === 'string' ? s.savedAt : '', entries, messages, ...(typeof s.cwd === 'string' ? { cwd: s.cwd } : {}) };
}

// One file per folder, named by a hash so the folder's path is not in the file name.
export class FileSessionStore implements SessionStore {
  private readonly dir: string;
  constructor(
    home: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.dir = join(home, 'sessions');
  }
  private file(folder: string) {
    return join(this.dir, `${createHash('sha256').update(folder).digest('hex').slice(0, 32)}.json`);
  }
  load(folder: string): Session | undefined {
    try {
      return parseSession(JSON.parse(readFileSync(this.file(folder), 'utf8')), folder);
    } catch {
      return undefined;
    }
  }
  save(session: Session): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(session.folder);
    const temp = `${file}.${process.pid}`;
    writeFileSync(temp, this.scrubbed(session), { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, file);
  }
  // A key pasted into the chat, or said back by the model, goes through the same scrub as the logs before
  // it reaches the disk. The folder is left as it is: loading checks it, and it is not text anyone typed.
  private scrubbed(session: Session): string {
    const env = this.env;
    return JSON.stringify(session, function (this: unknown, key, value: unknown) {
      return typeof value === 'string' && !(this === session && key === 'folder') ? scrub(value, env) : value;
    });
  }
}

export class MemorySessionStore implements SessionStore {
  readonly saved = new Map<string, Session>();
  load(folder: string) {
    const s = this.saved.get(folder);
    return s && structuredClone(s);
  }
  save(session: Session) {
    this.saved.set(session.folder, structuredClone(session));
  }
}
