import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentId } from '../agents/agents.js';
import { AgentRuns } from '../agents/runs.js';
import { type FakeAgentPlan, fakeAgents, gone } from '../test/fake-agents.js';
import { projectRoot } from './agent.js';
import { runTool } from './index.js';
import { type Decision, type Mode, type PermissionRequest, SessionRules } from './permissions.js';
import type { ToolContext } from './types.js';

let home: string;
let project: string;
let trimatesHome: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ask-')));
  project = join(home, 'shop');
  trimatesHome = join(home, '.trimates');
  mkdirSync(join(project, '.git'), { recursive: true });
  mkdirSync(join(project, 'src'), { recursive: true });
  mkdirSync(join(home, '.ssh'), { recursive: true });
  mkdirSync(trimatesHome, { recursive: true });
  writeFileSync(join(project, 'README.md'), 'hello\n');
  writeFileSync(join(trimatesHome, 'config.json'), '{}');
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

type Setup = { chosen?: AgentId; plans?: Partial<Record<AgentId, FakeAgentPlan>>; answer?: Decision; mode?: Mode; cwd?: string; signal?: AbortSignal };

function setup({ chosen, plans = {}, answer = 'once', mode = 'ask', cwd = project, signal = new AbortController().signal }: Setup) {
  const fakes = fakeAgents(mkdtempSync(join(home, 'fakes-')), plans);
  const dir = fakes.path.split(':')[0]!;
  const asked: PermissionRequest[] = [];
  let declined = 0;
  const rules = new SessionRules();
  rules.mode = mode;
  const runs = new AgentRuns();
  const ctx: ToolContext = {
    cwd,
    home,
    setCwd: () => {},
    signal,
    env: { PATH: fakes.path },
    permit: { rules, ask: async (r) => (asked.push(r), answer), declined: () => void declined++ },
    agents: {
      chosen: () => chosen,
      path: async (id) => (plans[id] ? join(dir, { claude: 'claude', codex: 'codex', grok: 'grok', agy: 'agy' }[id]) : undefined),
      runs,
      timeoutMs: 10_000,
      trimatesHome,
    },
  };
  return { ctx, asked, rules, runs, fakes, declined: () => declined };
}

const ask = (ctx: ToolContext, input: Record<string, unknown>) => runTool({ id: 't1', name: 'ask_coding_agent', input }, ctx);

describe('ask_coding_agent', () => {
  it('with no agent chosen, tells the model to suggest /agent, and asks nothing', async () => {
    const { ctx, asked } = setup({});
    const { outcome, forModel } = await ask(ctx, { prompt: 'Where is the cart total computed?' });
    expect(outcome.isError).toBe(true);
    expect(outcome.summary).toBe('no coding agent chosen');
    expect(forModel).toContain('/agent');
    expect(asked).toEqual([]);
  });

  it('never runs Claude Code while it is off in Trimates, and asks nothing', async () => {
    const { ctx, asked, fakes } = setup({ chosen: 'claude', plans: { claude: {} } });
    ctx.agents!.off = (id) => (id === 'claude' ? 'Claude Code is turned off in this version of Trimates.' : undefined);
    const { outcome, forModel } = await ask(ctx, { prompt: 'Explain the cart.' });
    expect(outcome.isError).toBe(true);
    expect(forModel).toBe('Claude Code is turned off in this version of Trimates. Tell the user they can choose another agent with /agent; their choice of Claude Code is kept.');
    expect(asked).toEqual([]);
    expect(fakes.calls()).toEqual([]);
  });

  it('names the agents that are installed when the one asked for is not', async () => {
    const { ctx } = setup({ chosen: 'claude', plans: { agy: {} } });
    const { forModel } = await ask(ctx, { prompt: 'Explain the cart.', agent: 'codex' });
    expect(forModel).toBe('Codex is not installed on this Mac. Installed: agy.');
    expect((await ask(ctx, { prompt: 'x', agent: 'cursor' })).forModel).toContain('There is no coding agent called cursor');
  });

  it('asks once in ask mode, with the agent, the folder and the whole question, then runs it read-only', async () => {
    const { ctx, asked, fakes } = setup({ chosen: 'claude', plans: { claude: { lines: ['The total is computed in', 'src/cart.ts, line 40.'] } }, cwd: join(project, 'src') });
    const { outcome, forModel } = await ask(ctx, { prompt: 'Where is the cart total computed?\nName the file.' });
    expect(asked).toEqual([
      {
        title: 'Ask Claude Code (read-only) in ~/shop/src',
        command: 'Where is the cart total computed?\nName the file.',
        cwd: '',
        tier: 2,
        reason: 'It reads the project and can change nothing. It uses your own Claude Code plan or credits.',
        always: "Yes, and don't ask again for Claude Code in this session",
      },
    ]);
    const call = fakes.calls()[0]!;
    expect(call.stdin).toBe('Where is the cart total computed?\nName the file.');
    expect(call.argv.join(' ')).not.toContain('cart total');
    expect(outcome).toMatchObject({ verb: 'Asked', target: 'Claude Code', detail: ['The total is computed in', 'src/cart.ts, line 40.'] });
    expect(outcome.summary).toMatch(/^2 lines · \d+\.\ds$/);
    expect(forModel).toMatch(/^Claude Code answered, read-only, in \d+\.\ds:\nThe total is computed in\nsrc\/cart\.ts, line 40\.$/);
  });

  it("does not ask again for that agent after \"don't ask again\", and /permissions can list it", async () => {
    const { ctx, asked, rules } = setup({ chosen: 'claude', plans: { claude: { lines: ['ok'] }, agy: { lines: ['ok'] } }, answer: 'always' });
    await ask(ctx, { prompt: 'One?' });
    await ask(ctx, { prompt: 'Two?' });
    expect(asked).toHaveLength(1);
    expect(rules.listAgents()).toEqual(['claude']);
    // Another agent is asked about on its own.
    await ask(ctx, { prompt: 'Three?', agent: 'agy' });
    expect(asked).toHaveLength(2);
  });

  it('runs nothing on a No, and ends the turn', async () => {
    const { ctx, fakes, declined } = setup({ chosen: 'claude', plans: { claude: {} }, answer: 'no' });
    const { outcome, forModel } = await ask(ctx, { prompt: 'Anything?' });
    expect(fakes.calls()).toEqual([]);
    expect(declined()).toBe(1);
    expect(outcome).toMatchObject({ verb: 'Declined', target: 'asking Claude Code', summary: 'You said no' });
    expect(forModel).toContain('Stop here');
  });

  it('asks nothing in auto mode, and asks in read-only mode, since the call spends the agent plan', async () => {
    const auto = setup({ chosen: 'claude', plans: { claude: { lines: ['ok'] } }, mode: 'auto' });
    await ask(auto.ctx, { prompt: 'Q?' });
    expect(auto.asked).toEqual([]);
    expect(auto.fakes.calls()).toHaveLength(1);
    const readOnly = setup({ chosen: 'claude', plans: { claude: { lines: ['ok'] } }, mode: 'read-only' });
    await ask(readOnly.ctx, { prompt: 'Q?' });
    expect(readOnly.asked).toHaveLength(1);
    expect(readOnly.fakes.calls()).toHaveLength(1);
  });

  it('shows the first lines of a long question in the box, and sends all of it', async () => {
    const { ctx, asked, fakes } = setup({ chosen: 'codex', plans: { codex: {} } });
    const prompt = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
    await ask(ctx, { prompt });
    expect(asked[0]!.command.split('\n')).toEqual([...Array.from({ length: 8 }, (_, i) => `line ${i + 1}`), '… 4 more lines']);
    expect(fakes.calls()[0]!.stdin).toBe(prompt);
  });

  it('fences the whole project from a subfolder, and hides Trimates\' own home', async () => {
    const { ctx } = setup({ chosen: 'claude', plans: { claude: { writeTo: [join(project, 'README.md'), join(trimatesHome, 'config.json')], readFrom: [join(trimatesHome, 'config.json'), join(project, 'README.md')] } }, cwd: join(project, 'src'), mode: 'auto' });
    const { outcome } = await ask(ctx, { prompt: 'Try.' });
    const out = outcome.detail.join('\n');
    expect(out).toContain(`write ${join(project, 'README.md')}: EPERM`);
    expect(out).toContain(`write ${join(trimatesHome, 'config.json')}: EPERM`);
    expect(out).toContain(`read ${join(trimatesHome, 'config.json')}: EPERM`);
    expect(out).toContain(`read ${join(project, 'README.md')}: done`);
    expect(readFileSync(join(project, 'README.md'), 'utf8')).toBe('hello\n');
  });

  it('asks about Codex even in auto mode, saying it can read any file, since Trimates cannot fence it', async () => {
    const { ctx, asked, fakes } = setup({ chosen: 'codex', plans: { codex: { lines: ['ok'] } }, mode: 'auto' });
    await ask(ctx, { prompt: 'Q?' });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).toBe('Its own sandbox stops it changing anything, but it can read any file you can, ~/.ssh included. It uses your own Codex plan or credits.');
    expect(fakes.calls()).toHaveLength(1);
  });

  it('keeps a folder name to one printable line in the box', async () => {
    const odd = join(project, 'a\u001b[2Jb\nc');
    mkdirSync(odd);
    const { ctx, asked } = setup({ chosen: 'claude', plans: { claude: {} }, cwd: odd });
    await ask(ctx, { prompt: 'Q?' });
    expect(asked[0]!.title).toBe('Ask Claude Code (read-only) in ~/shop/a?[2Jb?c');
  });

  it('refuses a credential folder, the home folder or one above it, and a folder that is not there, before asking', async () => {
    const { ctx, asked } = setup({ chosen: 'claude', plans: { claude: {} } });
    expect((await ask(ctx, { prompt: 'Q', cwd: home })).forModel).toBe("~ holds the home folder's credentials. Ask from a project folder, with cwd.");
    expect((await ask(ctx, { prompt: 'Q', cwd: '/' })).forModel).toBe("/ holds the home folder's credentials. Ask from a project folder, with cwd.");
    expect((await ask(ctx, { prompt: 'Q', cwd: join(home, '.ssh') })).outcome.summary).toBe('Sensitive credential path');
    expect((await ask(ctx, { prompt: 'Q', cwd: 'nowhere' })).forModel).toBe('No such folder: ~/shop/nowhere');
    expect(asked).toEqual([]);
  });

  it('says the agent was stopped when the turn is, and leaves nothing running', async () => {
    const stop = new AbortController();
    const { ctx, runs, fakes } = setup({ chosen: 'claude', plans: { claude: { hang: true, child: true } }, mode: 'auto', signal: stop.signal });
    const pending = ask(ctx, { prompt: 'Think forever.' });
    await new Promise((r) => setTimeout(r, 600));
    expect(runs.running()).toHaveLength(1);
    stop.abort();
    const { outcome } = await pending;
    expect(outcome.summary).toMatch(/^stopped after/);
    expect(runs.list()[0]!.status).toBe('stopped');
    const { pid, childPid } = fakes.calls()[0]!;
    for (const p of [pid, childPid]) expect(await gone(p)).toBe(true);
  });

  it('tells the model when the person stopped it from its row, with what it had said', async () => {
    const { ctx, runs } = setup({ chosen: 'claude', plans: { claude: { lines: ['Looking at the cart…'], hang: true } }, mode: 'auto' });
    const pending = ask(ctx, { prompt: 'Q' });
    await new Promise((r) => setTimeout(r, 600));
    await runs.stop(runs.running()[0]!.id);
    const { forModel } = await pending;
    expect(forModel).toMatch(/^The user stopped Claude Code after \d+\.\ds\. What it had said:\nLooking at the cart…$/);
  });

  it('finds the project from any folder in it', () => {
    expect(projectRoot(join(project, 'src'))).toBe(project);
    const loose = mkdtempSync(join(tmpdir(), 'trimates-loose-'));
    expect(projectRoot(loose)).toBe(loose);
    rmSync(loose, { recursive: true });
    expect(existsSync(project)).toBe(true);
  });
});
