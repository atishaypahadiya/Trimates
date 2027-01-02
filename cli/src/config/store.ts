import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type BrainChoice =
  | { kind: 'api'; provider: string; model: string }
  // file: the model file Trimates started llama-server with, so the next launch can start it again.
  | { kind: 'local'; server: string; url: string; model: string; file?: string }
  // Signed in with ChatGPT: the tokens are in the Keychain.
  | { kind: 'chatgpt'; model: string }
  // The person's own Claude Code, signed in with its own login, which Trimates never holds.
  | { kind: 'claude-code'; model: string }
  // The person chose to go on without one.
  | { kind: 'none' };

export type UserConfig = {
  trustedFolders: string[];
  brain?: BrainChoice;
  // Rounds of tool calls one message may take before Trimates asks whether to go on (src/agent/loop.ts).
  toolRounds?: number;
  // This install's registration with ChatGPT, kept after a sign-out so the next sign-in reuses it. Not secret.
  chatgpt?: { hostId: string; clientId?: string; welcomed?: boolean };
  // The coding agent chosen with /agent: claude, codex, grok, agy or none. Kept when the program goes missing,
  // so it comes back once installed again.
  agent?: string;
  // How long one call to a coding agent may run before it is stopped (src/agents/runner.ts).
  agentTimeoutMs?: number;
  // Off unless true: whether Anthropic's terms allow running a person's Claude Code is not settled.
  // TRIMATES_CLAUDE_CODE, on or off, is read before it (src/brain/claude-code.ts).
  claudeCode?: boolean;
};

export interface ConfigStore {
  read(): UserConfig;
  write(config: UserConfig): void;
}

export function trimatesHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TRIMATES_HOME ?? join(homedir(), '.trimates');
}

const EMPTY: UserConfig = { trustedFolders: [] };

// Keys never go in this file: they live in the Keychain (src/keys).
export class FileConfigStore implements ConfigStore {
  private readonly file: string;
  constructor(private readonly home: string) {
    this.file = join(home, 'config.json');
  }
  read(): UserConfig {
    try {
      return { ...EMPTY, ...(JSON.parse(readFileSync(this.file, 'utf8')) as Partial<UserConfig>) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY };
      throw error;
    }
  }
  write(config: UserConfig): void {
    mkdirSync(this.home, { recursive: true, mode: 0o700 });
    // Write then rename, so a crash never leaves half a file.
    const temp = `${this.file}.${process.pid}`;
    writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, this.file);
  }
}

export class MemoryConfigStore implements ConfigStore {
  constructor(private config: UserConfig = { ...EMPTY }) {}
  read(): UserConfig {
    return structuredClone(this.config);
  }
  write(config: UserConfig): void {
    this.config = structuredClone(config);
  }
}
