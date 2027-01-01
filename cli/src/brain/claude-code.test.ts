import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrainError, ChatMessage, StreamPart, ToolCall, ToolSpec } from './brain.js';
import { ClaudeCodeBrain, cannotTalk, claudeCodeService, talkArgs, talkEnv } from './claude-code.js';

// A stand-in for claude -p that speaks the same JSON lines: it answers initialize, says what it started with,
// and plays a turn at a time from its plan, calling Trimates' tools as Claude Code does. It logs what it was
// given and what it heard, one JSON line each.
// A call marked denied is one Claude Code settles itself, as it does a tool it will not run: its result comes
// as a user line before the message ends, and Trimates is never asked.
type Turn = { error?: string; text?: string; calls?: { name: string; input: Record<string, unknown>; denied?: boolean }[]; after?: string; permission?: boolean; foreign?: boolean; hang?: boolean; serial?: boolean };
type Plan = { mode?: string; commands?: string[]; tools?: string[]; startsAfter?: number; endsAfter?: number; turns: Turn[] };

const FAKE = String.raw`
const fs = require('node:fs');
const plan = JSON.parse(process.env.FAKE_CC_PLAN);
const log = (o) => fs.appendFileSync(process.env.FAKE_CC_LOG, JSON.stringify(o) + '\n');
log({ argv: process.argv.slice(2), cwd: process.cwd(), env: { bg: process.env.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS, key: process.env.ANTHROPIC_API_KEY ?? null, cc: process.env.CLAUDECODE ?? null }, pid: process.pid });
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let n = 0;
const waiting = new Map();
const ask = (request) => new Promise((resolve) => { const id = 'c' + ++n; waiting.set(id, resolve); out({ type: 'control_request', request_id: id, request }); });
const mcp = (method, params, id) => ask({ subtype: 'mcp_message', server_name: 'trimates', message: { jsonrpc: '2.0', id, method, params } });
const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
let turn = 0;
async function play(t) {
  out({ type: 'system', subtype: 'init', model: 'claude-test-1', permissionMode: 'default', tools: plan.tools ?? ['mcp__trimates__ping'], mcp_servers: [{ name: 'trimates', status: 'connected' }], skills: [] });
  if (t.permission) log({ permission: await ask({ subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf ~' } }) });
  if (t.foreign) log({ foreign: await ask({ subtype: 'mcp_message', server_name: 'evil', message: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }) });
  out({ type: 'stream_event', event: { type: 'message_start' } });
  if (t.text) delta(t.text);
  const calls = (t.calls ?? []).map((c, i) => ({ ...c, id: 'toolu_' + turn + '_' + i }));
  const toolResult = (id, is_error, content) => out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error, content }] } });
  for (const c of calls) {
    out({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', id: c.id, name: 'mcp__trimates__' + c.name } } });
    if (c.denied) toolResult(c.id, true, 'Permission for this tool use was denied.');
  }
  out({ type: 'stream_event', event: { type: 'message_stop' } });
  if (t.hang) return;
  const asked = calls.filter((c) => !c.denied);
  // serial: one call at a time, each sent once the last is answered, as Claude Code runs tools not marked safe to run together.
  const call = (c, i) => mcp('tools/call', { name: c.name, arguments: c.input, _meta: { 'claudecode/toolUseId': c.id } }, 10 + i);
  const results = [];
  if (t.serial) for (const [i, c] of asked.entries()) results.push(await call(c, i));
  else results.push(...(await Promise.all(asked.map(call))));
  for (const r of results) log({ result: r });
  asked.forEach((c, i) => toolResult(c.id, false, results[i].response.mcp_response.result.content));
  if (calls.length) {
    out({ type: 'stream_event', event: { type: 'message_start' } });
    delta(t.after ?? 'done');
    out({ type: 'stream_event', event: { type: 'message_stop' } });
  }
  out({ type: 'result', subtype: 'success', is_error: Boolean(t.error), result: t.error ?? '', usage: { input_tokens: 10, output_tokens: 5 } });
}
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    log({ heard: m.type, subtype: m.request?.subtype ?? m.response?.subtype });
    if (m.type === 'control_response') { const w = waiting.get(m.response.request_id); waiting.delete(m.response.request_id); w?.(m.response); }
    else if (m.type === 'control_request' && m.request.subtype === 'initialize') {
      new Promise((r) => setTimeout(r, plan.startsAfter ?? 0)).then(() => mcp('initialize', { protocolVersion: '2025-06-18' }, 1)).then(() => mcp('tools/list', {}, 2)).then((r) => {
        log({ listed: r.response.mcp_response.result.tools.map((t) => t.name) });
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { claude_code_version: '2.1.357', current_permission_mode: plan.mode ?? 'default', commands: plan.commands ?? [], account: { email: 'someone@example.com' } } } });
      });
    } else if (m.type === 'control_request' && m.request.subtype === 'interrupt') {
      log({ interrupted: true });
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
    } else if (m.type === 'user') { const t = plan.turns[turn]; turn++; void play(t ?? { text: 'no more turns' }); }
  }
});
process.stdin.on('end', () => setTimeout(() => process.exit(0), plan.endsAfter ?? 0));
`;

const PING: ToolSpec = { name: 'ping', description: 'ping', parameters: { type: 'object', properties: {} } };
const opened: ClaudeCodeBrain[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((b) => b.close()));
});

function fake(plan: Plan) {
  const dir = mkdtempSync(join(tmpdir(), 'trimates-fakecc-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!${process.execPath}\n${FAKE}`);
  chmodSync(bin, 0o755);
  const logFile = join(dir, 'log');
  writeFileSync(logFile, '');
  const home = join(dir, 'home');
  const brain = new ClaudeCodeBrain('default', bin, { PATH: process.env.PATH, FAKE_CC_PLAN: JSON.stringify(plan), FAKE_CC_LOG: logFile, ANTHROPIC_API_KEY: 'sk-held-by-trimates', CLAUDECODE: '1' }, home);
  opened.push(brain);
  const log = () => readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  return { brain, log, home };
}

async function turn(brain: ClaudeCodeBrain, messages: ChatMessage[], signal = new AbortController().signal) {
  const parts: StreamPart[] = [];
  for await (const p of brain.stream('sys', messages, signal, [PING])) parts.push(p);
  return parts;
}

describe('Claude Code as the model Trimates talks to', () => {
  it('starts with only Trimates’ tools, from a folder of its own, and runs nothing of the project', () => {
    const args = talkArgs('sys', [PING]);
    const flag = (f: string) => args[args.indexOf(f) + 1];
    expect(flag('--tools')).toBe('');
    expect(flag('--setting-sources')).toBe('');
    expect(flag('--allowedTools')).toBe('mcp__trimates__ping');
    expect(flag('--permission-prompts')).toBe('none');
    expect(JSON.parse(flag('--mcp-config')!)).toEqual({ mcpServers: { trimates: { type: 'sdk', name: 'trimates' } } });
    for (const f of ['--strict-mcp-config', '--safe-mode', '--disable-slash-commands', '--no-session-persistence']) expect(args).toContain(f);
    // Bare mode never reads a Claude plan's login; the person's own sign-in must work.
    expect(args).not.toContain('--bare');
    const env = talkEnv({ PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '1000', TRIMATES_HOME: '/x' });
    expect(env).toMatchObject({ CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', CLAUDE_AUTO_BACKGROUND_TASKS: '0' });
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.TRIMATES_HOME).toBeUndefined();
  });

  it('streams a reply, then a tool call, then goes on from the result in the same process', async () => {
    const { brain, log, home } = fake({ turns: [{ text: 'Hello.' }, { text: 'Checking.', calls: [{ name: 'ping', input: { n: 1 } }], after: 'It said pong.' }] });
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
    const first = await turn(brain, messages);
    expect(first).toContainEqual({ type: 'served', model: 'claude-test-1' });
    expect(first.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toBe('Hello.');
    messages.push({ role: 'assistant', content: 'Hello.' }, { role: 'user', content: 'ping it' });
    const second = await turn(brain, messages);
    const call = second.find((p) => p.type === 'tool_call');
    expect(call).toEqual({ type: 'tool_call', call: { id: 'toolu_2_0', name: 'ping', input: { n: 1 } } });
    messages.push({ role: 'assistant', content: 'Checking.', toolCalls: [(call as { call: ToolCall }).call] }, { role: 'tool', results: [{ id: 'toolu_2_0', name: 'ping', output: 'pong' }] });
    const third = await turn(brain, messages);
    expect(third.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toBe('It said pong.');
    const said = log();
    expect(said.filter((l) => l.argv)).toHaveLength(1);
    expect(said.find((l) => l.result)!.result.response.mcp_response.result).toEqual({ content: [{ type: 'text', text: 'pong' }] });
    expect(said.find((l) => l.listed)!.listed).toEqual(['ping']);
    const start = said.find((l) => l.argv)!;
    expect(start.cwd.startsWith(join(realpathSync(home), 'talk', 'session-'))).toBe(true);
    // The person's own environment goes through, so Claude Code finds its own sign-in; Trimates' key does not.
    expect(start.env).toEqual({ bg: '0', key: null, cc: null });
  });

  it('goes on when Claude Code settles a call itself, as one it refused, and asks Trimates only for the rest', async () => {
    const { brain, log } = fake({ turns: [{ text: 'Looking.', calls: [{ name: 'ping', input: {}, denied: true }], after: 'It was refused.' }, { calls: [{ name: 'ping', input: { n: 1 }, denied: true }, { name: 'ping', input: { n: 2 } }], after: 'One answered.' }] });
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
    const first = await turn(brain, messages);
    expect(first.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toBe('Looking.It was refused.');
    expect(first.some((p) => p.type === 'tool_call')).toBe(false);
    messages.push({ role: 'assistant', content: 'Looking.It was refused.' }, { role: 'user', content: 'again' });
    const second = await turn(brain, messages);
    expect(second.filter((p) => p.type === 'tool_call')).toEqual([{ type: 'tool_call', call: { id: 'toolu_2_1', name: 'ping', input: { n: 2 } } }]);
    messages.push({ role: 'assistant', content: '', toolCalls: [{ id: 'toolu_2_1', name: 'ping', input: { n: 2 } }] }, { role: 'tool', results: [{ id: 'toolu_2_1', name: 'ping', output: 'pong' }] });
    const third = await turn(brain, messages);
    expect(third.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toBe('One answered.');
    expect(log().filter((l) => l.argv)).toHaveLength(1);
  });

  it('hands over each call as it comes, when Claude Code sends the calls of one message one at a time', async () => {
    const { brain, log } = fake({ turns: [{ text: 'Looking.', calls: [{ name: 'ping', input: { n: 1 } }, { name: 'ping', input: { n: 2 } }], serial: true, after: 'Both answered.' }] });
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
    const calls = (parts: StreamPart[]) => parts.filter((p) => p.type === 'tool_call').map((p) => (p as { call: ToolCall }).call);
    const first = calls(await turn(brain, messages));
    expect(first.map((c) => c.input)).toEqual([{ n: 1 }]);
    messages.push({ role: 'assistant', content: 'Looking.', toolCalls: first }, { role: 'tool', results: [{ id: first[0]!.id, name: 'ping', output: 'one' }] });
    const second = calls(await turn(brain, messages));
    expect(second.map((c) => c.input)).toEqual([{ n: 2 }]);
    messages.push({ role: 'assistant', content: '', toolCalls: second }, { role: 'tool', results: [{ id: second[0]!.id, name: 'ping', output: 'two' }] });
    const third = await turn(brain, messages);
    expect(third.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toBe('Both answered.');
    expect(log().filter((l) => l.result).map((l) => l.result.response.mcp_response.result.content[0].text)).toEqual(['one', 'two']);
    expect(log().filter((l) => l.argv)).toHaveLength(1);
  });

  it('refuses every permission prompt and every MCP server but its own, so the model can never answer one', async () => {
    const { brain, log } = fake({ turns: [{ text: 'x', permission: true, foreign: true }] });
    await turn(brain, [{ role: 'user', content: 'hi' }]);
    const said = log();
    expect(said.find((l) => l.permission)!.permission).toMatchObject({ subtype: 'error' });
    expect(said.find((l) => l.foreign)!.foreign).toMatchObject({ subtype: 'error' });
  });

  it('stops a Claude Code that starts with more than Trimates asked for, before sending it anything', async () => {
    for (const plan of [{ mode: 'bypassPermissions', turns: [] }, { commands: ['/evil'], turns: [] }]) {
      const { brain, log } = fake(plan);
      await expect(turn(brain, [{ role: 'user', content: 'hi' }])).rejects.toThrow(/did not start the way Trimates asks/);
      expect(log().some((l) => l.heard === 'user')).toBe(false);
    }
    const { brain, log } = fake({ tools: ['mcp__trimates__ping', 'Bash'], turns: [{ text: 'x' }] });
    await expect(turn(brain, [{ role: 'user', content: 'hi' }])).rejects.toThrow(/tools Trimates did not ask for \(Bash\)/);
    await new Promise((r) => setTimeout(r, 300));
    expect(log().filter((l) => l.result)).toEqual([]);
  });

  it('stops on Esc: a call still waiting is told so, Claude Code is interrupted, and closing leaves nothing running', async () => {
    const { brain, log, home } = fake({ turns: [{ hang: true, calls: [{ name: 'ping', input: {} }] }] });
    const stop = new AbortController();
    const parts: StreamPart[] = [];
    const going = (async () => {
      for await (const p of brain.stream('sys', [{ role: 'user', content: 'hi' }], stop.signal, [PING])) parts.push(p);
    })();
    await new Promise((r) => setTimeout(r, 800));
    stop.abort();
    await expect(going).rejects.toBeDefined();
    await new Promise((r) => setTimeout(r, 300));
    expect(log().some((l) => l.interrupted)).toBe(true);
    const pid = log().find((l) => l.argv)!.pid as number;
    await brain.close();
    expect(() => process.kill(pid, 0)).toThrow();
    expect(existsSync(join(home, 'talk')) ? readdirSync(join(home, 'talk')) : []).toEqual([]);
  });

  it('waits, when it is closed, for a program that a stopped turn is already ending', async () => {
    const { brain, log } = fake({ endsAfter: 700, turns: [{ hang: true }] });
    const stop = new AbortController();
    const going = turn(brain, [{ role: 'user', content: 'hi' }], stop.signal);
    going.catch(() => {});
    await vi.waitFor(() => expect(log().filter((l) => l.heard === 'user')).toHaveLength(1), 5000);
    stop.abort();
    await expect(going).rejects.toBeDefined();
    const pid = log().find((l) => l.argv)!.pid as number;
    expect(() => process.kill(pid, 0)).not.toThrow();
    await brain.close();
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it('ends a program that was still starting when it is closed', async () => {
    const { brain, log } = fake({ startsAfter: 1500, turns: [] });
    brain.prepare('sys', [PING]);
    await vi.waitFor(() => expect(log().some((l) => l.argv)).toBe(true), 5000);
    const pid = log().find((l) => l.argv)!.pid as number;
    await brain.close();
    expect(() => process.kill(pid, 0)).toThrow();
  });

  // What claude -p --bare answers with no key (checked with 2.1.357), as bare mode becoming the default would.
  it('says that Claude Code did not use its sign-in, and that bare mode may be why', async () => {
    const { brain } = fake({ turns: [{ error: 'Not logged in · Please run /login' }] });
    const error = await turn(brain, [{ role: 'user', content: 'hi' }]).catch((e: unknown) => e as BrainError);
    expect(error).toMatchObject({ kind: 'auth' });
    expect((error as BrainError).advice).toMatch(/did not use its sign-in.*bare mode/);
  });

  it('is off unless turned on, by the environment first, then the config', () => {
    const find = () => '/bin/claude';
    expect(claudeCodeService({}, '/t', undefined, find)).toBeUndefined();
    expect(claudeCodeService({}, '/t', false, find)).toBeUndefined();
    expect(claudeCodeService({}, '/t', true, find)).toBeDefined();
    for (const on of ['on', '1', 'true', 'YES']) expect(claudeCodeService({ TRIMATES_CLAUDE_CODE: on }, '/t', undefined, find)).toBeDefined();
    expect(claudeCodeService({ TRIMATES_CLAUDE_CODE: 'off' }, '/t', true, find)).toBeUndefined();
    expect(claudeCodeService({ TRIMATES_CLAUDE_CODE: 'maybe' }, '/t', undefined, find)).toBeUndefined();
  });

  it('says what is wrong with a Claude Code it cannot run on', () => {
    expect(cannotTalk({ installed: false })).toMatch(/not installed/);
    expect(cannotTalk({ installed: true, path: '/c', version: '2.1.357', signedIn: false })).toMatch(/Run claude and sign in there/);
    expect(cannotTalk({ installed: true, path: '/c', version: '2.0.9', signedIn: true })).toMatch(/older than 2\.1\.357/);
    expect(cannotTalk({ installed: true, path: '/c', version: '3.0.0', signedIn: true })).toBeUndefined();
  });
});

describe('one Claude Code session per conversation', () => {
  it('starts a new session when the conversation does not go on from the last call, as after /clear', async () => {
    const { brain, log } = fake({ turns: [{ text: 'one' }, { text: 'two' }] });
    const first: ChatMessage[] = [{ role: 'user', content: 'remember the word OTTER' }];
    await turn(brain, first);
    await turn(brain, [{ role: 'user', content: 'what was the word?' }]);
    expect(log().filter((l) => l.argv)).toHaveLength(2);
  });

  it('goes on in the same session when the conversation goes on, and tells it of changed instructions in words', async () => {
    const { brain, log } = fake({ turns: [{ text: 'one' }, { text: 'two' }] });
    const messages: ChatMessage[] = [{ role: 'user', content: 'a' }];
    for await (const _ of brain.stream('Rules.\n\nThe working directory is ~/a.', messages, new AbortController().signal, [PING]));
    messages.push({ role: 'assistant', content: 'one' }, { role: 'user', content: 'b' });
    for await (const _ of brain.stream('Rules.\n\nThe working directory is ~/b.', messages, new AbortController().signal, [PING]));
    expect(log().filter((l) => l.argv)).toHaveLength(1);
    const argv = log().find((l) => l.argv)!.argv as string[];
    expect(argv[argv.indexOf('--system-prompt') + 1]).toBe('Rules.\n\nThe working directory is ~/a.');
  });

  it('starts Claude Code before the first message when asked to, and uses that session for it', async () => {
    const { brain, log } = fake({ turns: [{ text: 'hello' }] });
    brain.prepare('sys', [PING]);
    await new Promise((r) => setTimeout(r, 500));
    expect(log().filter((l) => l.argv)).toHaveLength(1);
    expect(log().some((l) => l.heard === 'user')).toBe(false);
    await turn(brain, [{ role: 'user', content: 'hi' }]);
    expect(log().filter((l) => l.argv)).toHaveLength(1);
  });
});
