import { EventEmitter } from 'node:events';
import type { Job } from '../agent/background.js';
import { inspect, type InspectRequest } from '../inspectors/runner.js';
import { countsText, type InspectorResult } from '../inspectors/types.js';
import { AGENTS } from './agents.js';
import { type AgentRequest, type AgentResult, type CodingAgentRunner, ProcessRunner } from './runner.js';

// A call to a coding agent, as a row under the input: the same shape as a background shell's, so the rows,
// their output view and x to stop serve both. label is the agent's name; command is what it was asked.
// doing: what a fix attempt is doing, said in its row while it runs; a row with it goes when the attempt ends.
export type AgentRun = Job & { kind: 'agent'; timedOut?: boolean; doing?: string };

// An inspector's scan, as a row of the same list: label is the inspector's name, command the folder it
// scans, found what it found once it has ended. doing: set on a scan that is part of a run, whose own block
// gives the counts; its row goes when it ends, as a fix attempt's does.
export type InspectorRun = Job & { kind: 'inspector'; inspector: string; timedOut?: boolean; found?: string; doing?: string };

type Entry = { run: AgentRun | InspectorRun; lines: string[]; stop: () => void; done: Promise<unknown> };

// The calls to coding agents and the scans this session has made, newest last.
export class AgentRuns extends EventEmitter<{ change: [] }> {
  private readonly entries = new Map<string, Entry>();
  private next = 1;

  constructor(private readonly runner: CodingAgentRunner = new ProcessRunner()) {
    super();
  }

  start(request: Omit<AgentRequest, 'onLine'>, doing?: string): { run: AgentRun; done: Promise<AgentResult> } {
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
      ...(doing ? { doing } : {}),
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

  // shown: the folder as the person reads it, for the row's output view.
  inspect(request: Omit<InspectRequest, 'onLine'>, shown: string, runner: typeof inspect = inspect, doing?: string): { run: InspectorRun; done: Promise<InspectorResult> } {
    const lines: string[] = [];
    const handle = runner({ ...request, onLine: (line) => (lines.push(line), this.emit('change')) });
    const run: InspectorRun = {
      kind: 'inspector',
      inspector: request.adapter.id,
      id: `in-${this.next++}`,
      label: request.adapter.name,
      command: shown,
      cwd: request.target,
      pid: handle.pid ?? -1,
      pgid: handle.pid ?? -1,
      status: 'running',
      exitCode: null,
      startedAt: Date.now(),
      reported: true,
      ...(doing ? { doing } : {}),
    };
    const done = handle.done.then((result) => {
      run.endedAt = Date.now();
      run.timedOut = result.ended === 'timedOut';
      run.status = result.ended === 'stopped' ? 'stopped' : result.status === 'error' ? 'failed' : 'done';
      run.found = countsText(result.counts);
      this.emit('change');
      return result;
    });
    this.entries.set(run.id, { run, lines, stop: handle.stop, done });
    this.emit('change');
    return { run, done };
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  list(): (AgentRun | InspectorRun)[] {
    return [...this.entries.values()].map((e) => e.run);
  }

  running(): (AgentRun | InspectorRun)[] {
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
