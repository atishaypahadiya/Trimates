import type { BackgroundShells } from '../agent/background.js';
import type { AgentId } from '../agents/agents.js';
import type { AgentRuns } from '../agents/runs.js';
import type { ToolSpec } from '../brain/brain.js';
import type { Decision, PermissionRequest, SessionRules } from './permissions.js';

// How a tool gets the person's yes: ask shows the question and waits; declined ends the turn after a No, so
// they can say what to do instead.
export type Permit = { rules: SessionRules; ask: (request: PermissionRequest) => Promise<Decision>; declined: () => void };

// What a tool has to work with. cwd is Trimates' working directory, which set_workdir can move. Without a
// permit nothing that needs a yes runs; without jobs there are no background shells.
export type ToolContext = { cwd: string; home: string; setCwd: (dir: string) => void; signal: AbortSignal; env: NodeJS.ProcessEnv; permit?: Permit; jobs?: BackgroundShells; agents?: Agents };

// The coding agents a tool can ask: the one chosen with /agent, any other found on PATH, and where calls run.
// trimatesHome is kept from every agent, for reading and writing.
export type Agents = {
  chosen: () => AgentId | undefined;
  // Waits for the look on PATH under way, so a call right after start finds what is there.
  path: (id: AgentId) => Promise<string | undefined>;
  runs: AgentRuns;
  timeoutMs: number;
  trimatesHome: string;
};

// output goes to the model; verb, target and summary make the two lines on the screen, and detail is what
// Ctrl+O opens. blocked: a credential was asked for; failed: anything else that did not work.
export type ToolOutcome = { output: string; isError?: boolean; blocked?: boolean; failed?: boolean; verb: string; target: string; summary: string; detail: string[] };

// label: the line shown while the tool runs, as "verb target".
export type Tool = {
  spec: ToolSpec;
  label: (input: Record<string, unknown>, ctx: ToolContext) => { verb: string; target: string };
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>;
};
