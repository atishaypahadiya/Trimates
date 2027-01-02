import type { StartedBy } from '../run/record.js';
import type { Answered } from '../run/answered.js';
import type { chromiumFor, installChromium } from '../inspectors/chromium.js';
import type { BackgroundShells } from '../agent/background.js';
import type { AgentId } from '../agents/agents.js';
import type { AgentRuns } from '../agents/runs.js';
import type { Brain, ToolSpec } from '../brain/brain.js';
import type { InspectorFound } from '../inspectors/index.js';
import type { Finding } from '../inspectors/types.js';
import type { ComparedSummary } from '../run/control.js';
import type { Lsof } from '../run/dev-server.js';
import type { RunStop } from '../ui/report.js';
import type { LiveRun, PartResult, RunPlan } from '../run/types.js';
import type { VmFailure, VmRequest, VmResult } from '../run/vm.js';
import type { Hunk } from '../ui/blocks.js';
import type { Decision, PermissionRequest, SessionRules } from './permissions.js';

// How a tool gets the person's yes: ask shows the question and waits; declined ends the turn after a No, so
// they can say what to do instead.
// call: the id of the tool call that asks, so the screen can tell that call has not started.
// offer: asks about one change to what the app's users get. It is apart from ask, so that no yes, rule or stand-in for ask
// can ever take one, and it is missing wherever nobody can be asked.
export type Permit = { rules: SessionRules; ask: (request: PermissionRequest, call?: string) => Promise<Decision>; offer?: (request: OfferRequest, call?: string) => Promise<OfferAnswer>; declined: () => void };
// at, of: which of the offers asked about this is; unasked: how many more the run has and will not ask about.
export type OfferRequest = { at: number; of: number; unasked: number; facts: [string, string][]; diff: { path: string; hunks: Hunk[] }[] };
// none: nobody answered, as when the turn was stopped.
export type OfferAnswer = 'take' | 'leave' | 'leave-rest' | 'none';

// What a tool has to work with. cwd is Trimates' working directory, which set_workdir can move. Without a
// permit nothing that needs a yes runs; without jobs there are no background shells.
// What a tool tells the screen while it runs, before its outcome: a run, as it goes.
export type ToolProgress = { run: LiveRun };

export type ToolContext = { cwd: string; home: string; setCwd: (dir: string) => void; signal: AbortSignal; env: NodeJS.ProcessEnv; permit?: Permit; fromText?: boolean; readsOnly?: boolean; by?: StartedBy; jobs?: BackgroundShells; agents?: Agents; inspectors?: Inspectors; progress?: (update: ToolProgress) => void };

// The coding agents a tool can ask: the one chosen with /agent, any other found on PATH, and where calls run.
// trimatesHome is kept from every agent, for reading and writing.
export type Agents = {
  chosen: () => AgentId | undefined;
  // Who fixes when no coding agent was ever chosen with /agent: the login the person talks with.
  // always: what the person talks with, even when an agent was chosen, to offer when that agent is off.
  same?: (always?: boolean) => SameLogin | undefined;
  // Why an agent may not run at all in this Trimates, as Claude Code while it is off.
  off?: (id: AgentId) => string | undefined;
  // Waits for the look on PATH under way, so a call right after start finds what is there.
  path: (id: AgentId) => Promise<string | undefined>;
  runs: AgentRuns;
  timeoutMs: number;
  trimatesHome: string;
};

// A brain fixes through Trimates' own file tools (src/agents/own-fixer.ts), Claude Code through its own fenced
// fix mode, and a local model only talks.
export type SameLogin = { kind: 'brain'; name: string; brain: Brain } | { kind: 'agent'; agent: AgentId } | { kind: 'talks-only'; name: string } | { kind: 'none' };

// The inspectors a tool can run: the copy of each that the look found, and where scans run.
export type Inspectors = {
  // The folder Trimates was started in, which the person chose and trusted. Unlike cwd, the model cannot
  // move it, so it alone says which project a scan may read without asking.
  root: string;
  // Waits for the look under way, as Agents.path does.
  found: (id: string) => Promise<InspectorFound | undefined>;
  runs: AgentRuns;
  // Left out, each inspector's own limit.
  timeoutMs?: number;
  trimatesHome: string;
  // How a run proves findings on a copy of the app; without it, none are.
  prover?: Prover;
  // How Itten's browsers are looked for and installed; Playwright's own when left out.
  chromium?: { check: typeof chromiumFor; install: typeof installChromium };
  // How the servers running on this Mac are looked for; lsof itself when left out.
  lsof?: Lsof;
};

export type Prover = {
  unavailable: (env: NodeJS.ProcessEnv, avoid: string[]) => string | undefined;
  tool: (binary: string) => { dir: string; script: string } | { error: string };
  run: (request: VmRequest) => Promise<VmResult | VmFailure>;
};

// output goes to the model; verb, target and summary make the two lines on the screen, and detail is what
// Ctrl+O opens. blocked: a credential was asked for; failed: anything else that did not work. An
// inspector's outcome names it, and Ctrl+O opens its findings in place of detail. A run's outcome shows as its
// plan and its result in place of the row. diff is shown below the row, file by file, and never sent to the model.
// started: a server of the project's own answered in a VM; answered: all that did, whatever they are. Neither is there
// when no copy was tried.
export type ToolOutcome = { output: string; isError?: boolean; blocked?: boolean; failed?: boolean; verb: string; target: string; summary: string; detail: string[]; inspector?: string; findings?: Finding[]; run?: { plan: RunPlan; parts: PartResult[]; notes?: string[]; compared?: ComparedSummary; savedStart?: boolean; stopped?: RunStop; started?: boolean; answered?: Answered[] }; diff?: { path: string; hunks: Hunk[] }[] };

// label: the line shown while the tool runs, as "verb target".
// asksFirst: the tool asks the person before it does anything, every time, whatever the mode.
export type Tool = {
  spec: ToolSpec;
  asksFirst?: true;
  label: (input: Record<string, unknown>, ctx: ToolContext) => { verb: string; target: string };
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>;
};
