import type { ToolSpec } from '../brain/brain.js';

// What a tool has to work with. cwd is Trimates' working directory, which set_workdir can move.
export type ToolContext = { cwd: string; home: string; setCwd: (dir: string) => void; signal: AbortSignal; env: NodeJS.ProcessEnv };

// output goes to the model; verb, target and summary make the two lines on the screen, and detail is what
// Ctrl+O opens. blocked: a credential was asked for; failed: anything else that did not work.
export type ToolOutcome = { output: string; isError?: boolean; blocked?: boolean; failed?: boolean; verb: string; target: string; summary: string; detail: string[] };

// label: the line shown while the tool runs, as "verb target".
export type Tool = {
  spec: ToolSpec;
  label: (input: Record<string, unknown>, ctx: ToolContext) => { verb: string; target: string };
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>;
};
