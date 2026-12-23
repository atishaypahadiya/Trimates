import type { ChatGPTEndpoints } from './auth/chatgpt.js';
import type { Brain } from './brain/brain.js';
import type { ClaudeCodeStatus } from './brain/claude-code.js';
import type { ProviderId } from './brain/providers.js';
import type { SessionStore } from './config/sessions.js';
import type { ConfigStore } from './config/store.js';
import type { KeyStore } from './keys/keys.js';
import type { FoundServer, ServerKind } from './local/detect.js';
import type { DiskModel } from './local/disk.js';
import type { Starting } from './local/start.js';

export type LocalServices = {
  detect: () => Promise<FoundServer[]>;
  detectAt: (url: string) => Promise<FoundServer | undefined>;
  scanDisk: () => DiskModel[];
  llamaServer: string | undefined;
  start: (binary: string, file: string, name: string) => Promise<Starting>;
  totalMemory: number;
};

// What the app reaches outside itself through, so tests can stand in for each piece.
export type Services = {
  config: ConfigStore;
  sessions: SessionStore;
  keys: KeyStore;
  env: NodeJS.ProcessEnv;
  // The home folder, which paths shown to the person and sent to the model write as ~.
  home: string;
  // Where Trimates keeps its config and saved conversations, which no coding agent may read or change.
  trimatesHome: string;
  apiBrain: (id: ProviderId, model: string, key: string) => Brain;
  localBrain: (kind: ServerKind, url: string, model: string, apiKey?: string) => Brain;
  local: LocalServices;
  // The person's own Claude Code; left out when running on it is turned off.
  claudeCode?: { status: () => Promise<ClaudeCodeStatus>; brain: (model: string) => Brain };
  clipboard: (text: string) => Promise<void>;
  chatgpt: { endpoints: ChatGPTEndpoints; openBrowser: (url: string) => Promise<void> };
  // How long the quiet look at a folder may take; AMBIENT_BUDGET_MS when left out. Tests on busy machines need longer.
  lookBudgetMs?: number;
  // Where the bundled inspectors are; BUNDLED_INSPECTORS when left out. Tests point it at nothing.
  bundledInspectors?: string;
};
