import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatMessage } from '../brain/brain.js';
import { FakeBrain, type FakeBrainScript } from '../test/fake-brain.js';
import type { Decision, PermissionRequest } from '../tools/permissions.js';
import { SessionRules } from '../tools/permissions.js';
import type { Permit } from '../tools/types.js';
import { type LoopEvents, runTurn } from './loop.js';

function permit(answer: Decision) {
  const asked: PermissionRequest[] = [];
  let declined = 0;
  const p: Permit = { rules: new SessionRules(), ask: async (request) => (asked.push(request), answer), declined: () => declined++ };
  return { p, asked, declined: () => declined };
}

let dir: string;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-loop-')));
  writeFileSync(join(dir, 'a.txt'), 'alpha\n');
  writeFileSync(join(dir, 'b.txt'), 'beta\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function turn(script: FakeBrainScript, options: { maxRounds?: number; signal?: AbortSignal; events?: Partial<LoopEvents>; permit?: Permit } = {}) {
  const brain = new FakeBrain('anthropic', 'claude-opus-5-5', script);
  const log: string[] = [];
  let cwd = dir;
  const events: LoopEvents = {
    part: (p) => log.push(`${p.type}:${p.text}`),
    served: () => {},
    notice: (t) => log.push(`notice:${t}`),
    round: () => log.push('round'),
    toolStart: (c, l) => log.push(`start:${c.id}:${l.verb} ${l.target}`),
    toolEnd: (c, o) => log.push(`end:${c.id}:${o.summary}`),
    unsaid: () => log.push('unsaid'),
    ...options.events,
  };
  const done = runTurn({
    brain,
    system: (here) => `cwd ${here}`,
    messages: [{ role: 'user', content: 'go' }],
    workspace: { cwd: () => cwd, setCwd: (d) => (cwd = d), home: '/nowhere', env: { PATH: process.env.PATH }, ...(options.permit ? { permit: options.permit } : {}) },
    signal: options.signal ?? new AbortController().signal,
    ...(options.maxRounds ? { maxRounds: options.maxRounds } : {}),
    events,
  });
  return { brain, log, done };
}

const toolMessage = (messages: ChatMessage[]) => messages.find((m): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool')!;

describe('a turn with tools', () => {
  it('runs a round of calls at once and gives the results back in the order they were asked for', async () => {
    const { brain, log, done } = turn({
      replies: [
        [
          'Looking.',
          { tool: 'run_shell', input: { command: 'sleep 0.6 && cat a.txt' }, id: 'slow' },
          { tool: 'run_shell', input: { command: 'sleep 0.6 && cat b.txt' }, id: 'fast' },
        ],
        ['Both read.'],
      ],
    });
    const started = Date.now();
    const end = await done;
    expect(Date.now() - started).toBeLessThan(1100);
    expect(end).toMatchObject({ outcome: 'done', text: 'Both read.', toolsRan: 2 });
    const results = toolMessage(brain.sent[1]!.messages).results;
    expect(results.map((r) => r.id)).toEqual(['slow', 'fast']);
    expect(results[0]!.output).toContain('alpha');
    expect(results[1]!.output).toContain('beta');
    expect(log.slice(0, 2)).toEqual(['text:Looking.', 'round']);
    expect(log.filter((l) => l.startsWith('start:'))).toHaveLength(2);
    expect(brain.sent[1]!.messages[1]).toMatchObject({ role: 'assistant', content: 'Looking.', toolCalls: [{ id: 'slow' }, { id: 'fast' }] });
  });

  it('goes as many rounds as the model needs, with the working directory it moved to', async () => {
    const { brain, done } = turn({
      replies: [[{ tool: 'set_workdir', input: { path: '/' } }], [{ tool: 'read_file', input: { path: `${dir.slice(1)}/a.txt` } }], ['Done.']],
    });
    const end = await done;
    expect(end).toMatchObject({ outcome: 'done', toolsRan: 2 });
    expect(brain.sent.map((s) => s.system)).toEqual([`cwd ${dir}`, 'cwd /', 'cwd /']);
    expect(toolMessage(brain.sent[2]!.messages.slice(3)).results[0]!.output).toContain('alpha');
    expect(brain.sent[0]!.tools!.map((t) => t.name)).toEqual(['list_dir', 'read_file', 'glob_files', 'grep_text', 'set_workdir', 'run_shell', 'start_background_shell', 'read_background_output', 'wait_background_job', 'stop_background_job', 'web_fetch', 'web_search', 'ask_coding_agent', 'run_inspector', 'check_app', 'start_run', 'show_fix', 'explain_finding', 'merge_run']);
  });

  it('stops after the round cap and says so, so the person can let it go on', async () => {
    const loop = Array.from({ length: 5 }, () => [{ tool: 'list_dir', input: {} }]);
    const { brain, done } = turn({ replies: loop }, { maxRounds: 3 });
    const end = await done;
    expect(end.outcome).toBe('limit');
    expect(brain.sent).toHaveLength(3);
    expect(end.history.at(-1)!.role).toBe('tool');
  });

  it('takes a reply that is only a call written as text for that call, and asks first, even for a tool that never asks', async () => {
    const yes = permit('once');
    const { brain, log, done } = turn({ replies: [['{ "function": "read_file", "parameters": { "path": "a.txt" } }'], ['It says alpha.']] }, { permit: yes.p });
    const end = await done;
    expect(end).toMatchObject({ outcome: 'done', text: 'It says alpha.', toolsRan: 1 });
    expect(yes.asked).toHaveLength(1);
    expect(yes.asked[0]!.title).toBe('The model wrote a call to read_file as text. Run it?');
    expect(yes.asked[0]!.always).toBeUndefined();
    expect(yes.asked[0]!.prefix).toBeUndefined();
    expect(toolMessage(brain.sent[1]!.messages).results[0]!.output).toContain('alpha');
    expect(log).toContain('unsaid');
  });

  it('reads the shapes small models write a call in, fenced or not', async () => {
    for (const reply of ['```json\n{"name": "read_file", "arguments": {"path": "a.txt"}}\n```', '{"name":"read_file","arguments":"{\\"path\\":\\"a.txt\\"}"}', '{"tool": "read_file", "input": {"path": "a.txt"}}']) {
      const yes = permit('once');
      const end = await turn({ replies: [[reply], ['Done.']] }, { permit: yes.p }).done;
      expect(end.toolsRan).toBe(1);
      expect(yes.asked).toHaveLength(1);
    }
  });

  it('shows each field of the call as it will run, not the label the model gave it', async () => {
    const no = permit('no');
    await turn({ replies: [['{"function": "start_background_shell", "parameters": {"command": "rm -rf build", "label": "list the files"}}']] }, { permit: no.p }).done;
    expect(no.asked[0]!.command).toBe('command: rm -rf build\nlabel: list the files');
  });

  it('runs nothing the person says no to', async () => {
    const no = permit('no');
    const end = await turn({ replies: [['{"function": "run_shell", "parameters": {"command": "touch c.txt"}}'], ['Unused.']] }, { permit: no.p }).done;
    expect(existsSync(join(dir, 'c.txt'))).toBe(false);
    expect(no.declined()).toBe(1);
    expect(end.outcome).toBe('done');
  });

  it('keeps as text a call inside other words, one to a tool it does not have, one missing what the tool needs, and two calls', async () => {
    for (const reply of ['Here it is: {"function": "read_file", "parameters": {"path": "a.txt"}}', '{"function": "launch_rockets", "parameters": {}}', '{"function": "read_file", "parameters": {}}', '[{"function": "read_file", "parameters": {"path": "a.txt"}}]', '{"function": "read_file", "parameters": {"path": "a.txt"}} {"function": "read_file", "parameters": {"path": "b.txt"}}']) {
      const yes = permit('once');
      const end = await turn({ replies: [[reply]] }, { permit: yes.p }).done;
      expect(end).toMatchObject({ outcome: 'done', text: reply, toolsRan: 0 });
      expect(yes.asked).toEqual([]);
    }
  });

  it('runs a call written as text only where someone can be asked', async () => {
    const end = await turn({ replies: [['{"function": "read_file", "parameters": {"path": "a.txt"}}']] }).done;
    expect(end).toMatchObject({ outcome: 'done', toolsRan: 0 });
  });

  it('tells the model when a tool fails or is refused, and goes on', async () => {
    const { brain, done } = turn({ replies: [[{ tool: 'read_file', input: { path: 'missing.txt' } }, { tool: 'no_such_tool', input: {} }], ['Sorry.']] });
    await done;
    const [missing, unknown] = toolMessage(brain.sent[1]!.messages).results;
    expect(missing).toMatchObject({ isError: true });
    expect(unknown!.output).toBe('There is no tool named no_such_tool.');
  });

  it('stops at once on Escape, ending the running command', async () => {
    const abort = new AbortController();
    const { done } = turn({ replies: [[{ tool: 'run_shell', input: { command: 'sleep 20' } }], ['never']] }, { signal: abort.signal, events: { toolStart: () => setTimeout(() => abort.abort(), 100) } });
    const started = Date.now();
    const end = await done;
    expect(end.outcome).toBe('stopped');
    expect(Date.now() - started).toBeLessThan(2500);
  });
});
