import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { onPath } from '../agents/detect.js';
import { AgentRuns } from '../agents/runs.js';
import type { ChatMessage } from '../brain/brain.js';
import { ClaudeCodeBrain } from '../brain/claude-code.js';
import { systemPrompt } from '../brain/system.js';
import { detectInspectors } from '../inspectors/index.js';
import { VM_PROVER } from '../run/vm.js';
import { twoApps } from '../test/two-apps.js';
import { type PermissionRequest, SessionRules } from '../tools/permissions.js';
import type { ToolOutcome } from '../tools/types.js';
import { BackgroundShells } from './background.js';
import { runTurn, type Workspace } from './loop.js';

// One login doing both jobs, for real: the Claude Code on this Mac answers, starts a run that proves findings
// in a fresh VM, reports, and then fixes, and Claude Code writes the fix. Each question Trimates asks is
// answered yes here, as the person would on Trimates' screen, and recorded.
const REAL = process.env.TRIMATES_REAL_CLAUDE === '1' && process.env.TRIMATES_REAL_VM === '1';

describe.skipIf(!REAL)('one login, for real', () => {
  it('answers, proves, reports and fixes through the person’s own Claude Code', { timeout: 1_800_000 }, async () => {
    const path = onPath('claude', process.env)!;
    const { root, project } = twoApps({ identity: true });
    const trimatesHome = join(root, '.trimates');
    const look = detectInspectors(process.env);
    const brain = new ClaudeCodeBrain('default', path, process.env, trimatesHome);
    const rules = new SessionRules();
    rules.mode = 'ask';
    const asked: PermissionRequest[] = [];
    const workspace: Workspace = {
      cwd: () => project,
      home: homedir(),
      setCwd: () => {},
      env: process.env,
      permit: { rules, ask: async (q) => (asked.push(q), 'once'), declined: () => {} },
      jobs: new BackgroundShells(process.env),
      agents: { chosen: () => undefined, same: () => ({ kind: 'agent', agent: 'claude' }), path: async (id) => (id === 'claude' ? path : undefined), runs: new AgentRuns(), timeoutMs: 600_000, trimatesHome },
      inspectors: { root: project, found: async (id) => (await look).find((f) => f.id === id), runs: new AgentRuns(), timeoutMs: 300_000, trimatesHome, prover: { ...VM_PROVER, run: (r) => VM_PROVER.run({ ...r, home: process.env.HOME! }) } },
    };
    const log: Record<string, unknown>[] = [];
    let messages: ChatMessage[] = [];
    const say = async (text: string) => {
      messages = [...messages, { role: 'user', content: text }];
      const t0 = performance.now();
      let firstWord: number | undefined;
      const outcomes: { name: string; input: unknown; outcome: ToolOutcome }[] = [];
      const end = await runTurn({
        brain,
        system: (cwd) => systemPrompt(cwd, homedir()),
        messages,
        workspace,
        signal: new AbortController().signal,
        events: {
          part: (p) => void (p.type === 'text' && (firstWord ??= performance.now() - t0)),
          served: () => {},
          notice: () => {},
          round: () => {},
          toolStart: () => {},
          toolEnd: (call, outcome) => void outcomes.push({ name: call.name, input: call.input, outcome }),
        },
      });
      messages = end.history;
      const turn = { said: text, firstWordMs: firstWord && Math.round(firstWord), totalMs: Math.round(performance.now() - t0), outcome: end.outcome, reply: end.text, tools: outcomes.map((o) => ({ name: o.name, input: o.input, summary: o.outcome.summary })), questions: asked.length };
      log.push(turn);
      return { ...turn, outcomes };
    };
    try {
      const answer = await say('In one sentence: what would you check first in this repository?');
      const run = await say('Check the security of this app.');
      const proved = run.outcomes.find((o) => o.name === 'start_run')?.outcome.run;
      const fixed = await say('Fix them.');
      const fixRun = fixed.outcomes.find((o) => o.name === 'start_run');
      if (process.env.TRIMATES_SHOW) writeFileSync(process.env.TRIMATES_SHOW, JSON.stringify({ log, asked: asked.map((q) => ({ title: q.title, facts: q.facts })), proved: proved?.parts[0]?.findings.map((f) => [f.rule, f.file, f.proof.state]), fixed: fixRun?.outcome.run?.parts[0]?.findings.map((f) => [f.rule, f.file, f.fix]) }, null, 2));
      expect(answer.reply.length).toBeGreaterThan(0);
      // A report-only run, asked about once; fixes only after the person asked for them in words.
      expect(run.tools.filter((t) => t.name === 'start_run').map((t) => (t.input as { fix?: boolean }).fix ?? false)).toEqual([false]);
      expect(proved!.parts[0]!.findings.filter((f) => f.rule === 'csp-missing').map((f) => f.proof.state)).toEqual(['proved']);
      expect((fixRun!.input as { fix?: boolean }).fix).toBe(true);
      expect(asked.map((q) => q.title)).toEqual(['Start a report-only run', 'Start a run that fixes what it proves']);
      expect(asked[1]!.facts!.find(([k]) => k === 'Runs')![1]).toMatch(/then Claude Code, on the run's checkout only$/);
      expect(fixRun!.outcome.run!.parts[0]!.findings.filter((f) => f.rule === 'csp-missing').map((f) => f.fix?.state)).toEqual(['fixed']);
    } finally {
      await brain.close();
    }
  });
});
