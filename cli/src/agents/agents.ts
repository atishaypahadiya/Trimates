// The coding agents Trimates can hand work to. Each uses its own sign-in: Trimates runs the program and
// never opens its files (~/.claude, ~/.codex, ~/.grok, ~/.gemini).
export type AgentId = 'claude' | 'codex' | 'grok' | 'agy';
export const AGENT_IDS: readonly AgentId[] = ['claude', 'codex', 'grok', 'agy'];

// name: as people call it; short: the program, as the footer shows it.
export type AgentInfo = { id: AgentId; name: string; binary: string; install: string };

export const AGENTS: Record<AgentId, AgentInfo> = {
  claude: { id: 'claude', name: 'Claude Code', binary: 'claude', install: 'npm i -g @anthropic-ai/claude-code' },
  codex: { id: 'codex', name: 'Codex', binary: 'codex', install: 'npm i -g @openai/codex' },
  grok: { id: 'grok', name: 'Grok Build', binary: 'grok', install: 'curl -fsSL https://x.ai/cli/install.sh | bash' },
  agy: { id: 'agy', name: 'Antigravity', binary: 'agy', install: 'brew install --cask antigravity-cli' },
};

export const isAgentId = (value: unknown): value is AgentId => typeof value === 'string' && (AGENT_IDS as readonly string[]).includes(value);
