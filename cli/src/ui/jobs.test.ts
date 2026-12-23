import { describe, expect, it } from 'vitest';
import type { AgentRun } from '../agents/runs.js';
import { agentState, lingers } from './jobs.js';

const NOW = 1_000_000;
const run = (over: Partial<AgentRun> = {}): AgentRun => ({ kind: 'agent', id: 'ag-1', label: 'Claude Code', command: 'fix it', cwd: '/w', pid: 1, pgid: 1, status: 'running', exitCode: null, startedAt: NOW - 10_000, reported: true, ...over });

describe("a coding agent's row", () => {
  it('says what a fix attempt is doing, and for how long', () => {
    expect(agentState(run({ doing: 'fixing the missing Content-Security-Policy · attempt 1 of 3' }), NOW)).toBe('fixing the missing Content-Security-Policy · attempt 1 of 3 · 10s');
    expect(agentState(run(), NOW)).toBe('analyzing · 10s');
  });

  it('goes when a fix attempt ends, and lingers a while after any other call', () => {
    expect(lingers(run({ doing: 'fixing x · attempt 1 of 3' }), NOW)).toBe(true);
    expect(lingers(run({ doing: 'fixing x · attempt 1 of 3', status: 'done', endedAt: NOW - 1 }), NOW)).toBe(false);
    expect(lingers(run({ status: 'done', endedAt: NOW - 1 }), NOW)).toBe(true);
    expect(lingers(run({ status: 'done', endedAt: NOW - 200_000 }), NOW)).toBe(false);
  });
});
