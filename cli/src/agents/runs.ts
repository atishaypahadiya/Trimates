import { EventEmitter } from 'node:events';
import type { Job } from '../agent/background.js';
import { AGENTS } from './agents.js';
import { type AgentRequest, type AgentResult, type CodingAgentRunner, ProcessRunner } from './runner.js';

// A call to a coding agent, as a row under the input: the same shape as a background shell's, so the rows,
// their output view and x to stop serve both. label is the agent's name; command is what it was asked.
export type AgentRun = Job & { kind: 'agent'; timedOut?: boolean };

type Entry = { run: AgentRun; lines: string[]; stop: () => void; done: Promise<AgentResult> };

// The calls this session has made, newest last.
export class AgentRuns extends EventEmitter<{ change: [] }> {
  private readonly entries = new Map<string, Entry>();
  private next = 1;

  constructor(private readonly runner: CodingAgentRunner = new ProcessRunner()) {
    super();
  }

  start(request: Omit<AgentRequest, 'onLine'>): { run: AgentRun; done: Promise<AgentResult> } {
    const lines: string[] = [];
    const handle = this.runner.start({ ...request, onLine: (line) => (lines.push(line), this.emit('change')) });
    const run: AgentRun = {
      kind: 'agent',
      id: `ag-${this.next++}`,
      label: AGENTS[request.agent].name,
      command: request.prompt,
      cwd: request.cwd,
      pid: handle.pid ?? -1,
      pgid: handle.pid ?? -1,
      status: 'running',
      exitCode: null,
      startedAt: Date.now(),
      reported: true,
    };
    const done = handle.done.then((result) => {
      run.endedAt = Date.now();
      run.exitCode = result.code;
      run.timedOut = result.timedOut;
      run.status = result.stopped ? 'stopped' : result.code === 0 && !result.timedOut && !result.error ? 'done' : 'failed';
      this.emit('change');
      return result;
    });
    this.entries.set(run.id, { run, lines, stop: handle.stop, done });
    this.emit('change');
    return { run, done };
  }

  list(): AgentRun[] {
    return [...this.entries.values()].map((e) => e.run);
  }

  running(): AgentRun[] {
    return this.list().filter((r) => r.status === 'running');
  }

  tail(id: string, n: number): string[] {
    return this.entries.get(id)?.lines.slice(-n) ?? [];
  }

  // Stops it now: SIGTERM to everything it started, SIGKILL after the grace period.
  async stop(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry || entry.run.status !== 'running') return;
    entry.stop();
    await entry.done;
  }

  async stopAll(): Promise<void> {
    await Promise.all(this.running().map((r) => this.stop(r.id)));
  }
}
