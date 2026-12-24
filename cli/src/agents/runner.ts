import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { failedLaunch, type LaunchResult, launch } from '../sandbox/launch.js';
import { scrub } from '../term/errors.js';
import { ADAPTERS, MAX_ARGV_PROMPT } from './adapters.js';
import type { AgentId } from './agents.js';
import { agentEnv } from './env.js';

// How long one call may run unless the config says otherwise.
export const AGENT_TIMEOUT_MS = 120_000;
const SCRIPT = '/usr/bin/script';

export { cleanLine, MAX_BYTES, MAX_LINES } from '../sandbox/launch.js';
export { type Fence, fenceProfile, nocase, SECRET_PARTS } from '../sandbox/fence.js';

export type AgentRequest = {
  agent: AgentId;
  // The program as detection found it on PATH.
  path: string;
  prompt: string;
  cwd: string;
  // The person's environment; the agent gets it less Trimates' own keys and settings (src/agents/env.ts).
  env: NodeJS.ProcessEnv;
  // Folders the agent may not write in, whatever it is told: the project and Trimates' own home.
  protect: string[];
  // A fix: the folder it may edit, a run's own checkout, and nothing else. Without it the agent runs read-only.
  fix?: { checkout: string };
  // Links guarded as themselves: see Fence.links.
  links?: string[];
  // The home folder, whose credentials it may not read; and folders it may not read at all.
  home: string;
  hide?: string[];
  // Run on each line it prints before redaction, while the values it hides are still whole.
  hideText?: (text: string) => string;
  timeoutMs?: number;
  signal?: AbortSignal;
  // Each line as it comes, cleaned and scrubbed.
  onLine?: (line: string) => void;
};

export type AgentResult = LaunchResult;

export type AgentHandle = { pid: number | undefined; done: Promise<AgentResult>; stop: () => void };

// One way to run an agent; tests and the app share this one, which runs the real program.
export interface CodingAgentRunner {
  start(request: AgentRequest): AgentHandle;
}

export class ProcessRunner implements CodingAgentRunner {
  start(request: AgentRequest): AgentHandle {
    const adapter = ADAPTERS[request.agent];
    const timeoutMs = request.timeoutMs ?? AGENT_TIMEOUT_MS;
    // Nothing that looks like a key leaves for another program, in argv, a file or stdin.
    const prompt = scrub(request.prompt, request.env);
    const fail = failedLaunch;
    if (adapter.via === 'argv' && prompt.length > MAX_ARGV_PROMPT) return fail(`The prompt is ${prompt.length} characters; at most ${MAX_ARGV_PROMPT} can go to this agent. Ask a shorter question.`);

    // A prompt that must be a file sits alone in a folder only this user can open, and goes when the call does.
    let promptDir: string | undefined;
    let promptFile: string | undefined;
    if (adapter.via === 'file') {
      promptDir = mkdtempSync(join(tmpdir(), 'trimates-prompt-'));
      promptFile = join(promptDir, 'prompt.txt');
      writeFileSync(promptFile, prompt, { mode: 0o600 });
    }
    const cleanup = () => {
      if (promptDir) rmSync(promptDir, { recursive: true, force: true });
      promptDir = undefined;
    };

    if (request.fix && (!adapter.fix || !adapter.fence)) {
      cleanup();
      return fail(adapter.noFix ?? `${request.agent} cannot fix code in a Trimates run`);
    }
    const args = (request.fix ? adapter.fix! : adapter.args)({ prompt, timeoutMs, ...(promptFile ? { promptFile } : {}) });
    const program = [...(adapter.pty ? [SCRIPT, '-q', '/dev/null'] : []), request.path, ...args];
    const fence = { protect: request.protect, ...(request.links?.length ? { links: request.links } : {}), home: request.home, ...(adapter.state ? { state: adapter.state } : {}), ...(adapter.ownSecrets ? { ownSecrets: adapter.ownSecrets } : {}), ...(request.hide ? { hide: request.hide } : {}), ...(request.fix ? { writable: [request.fix.checkout] } : {}) };
    const env = agentEnv(request.env);
    for (const name of adapter.dropEnv ?? []) delete env[name];

    return launch({
      argv: program,
      cwd: request.cwd,
      env,
      redact: request.env,
      ...(request.hideText ? { hide: request.hideText } : {}),
      ...(adapter.via === 'stdin' ? { stdin: prompt } : {}),
      ...(adapter.fence ? { fence } : {}),
      timeoutMs,
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.onLine ? { onLine: request.onLine } : {}),
      cleanup,
    });
  }
}
