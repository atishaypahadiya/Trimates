import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { agentEnv } from '../agents/env.js';
import { type Brain, BrainError, type ChatMessage, inWords, type StreamPart, type ToolCall, type ToolSpec } from './brain.js';

// The person's own Claude Code, unmodified, as the model Trimates talks to: `claude -p` with JSON lines both
// ways, and Trimates' tools passed to it as an MCP server that lives on those same pipes (the "sdk" server type
// the Agent SDK uses). Nothing listens anywhere, so only the process Trimates started can call Trimates' tools.
//
// The talking session reads nothing of the project and can do nothing but call Trimates' tools, each of which
// asks the person on Trimates' own screen as it always has:
// - it runs in an empty folder of Trimates' own, so the project's CLAUDE.md, .mcp.json, .claude/ and skills are
//   not there to find;
// - no setting sources, safe mode, no slash commands and only Trimates' MCP server, so the person's own hooks,
//   skills and servers stay out too;
// - no built-in tools at all, and nothing that would ask for permission: Claude Code denies it.
// What it reports when it starts is checked against all of that, so a version that changes what these flags do
// is stopped, not trusted. It is never run in bare mode, which ignores a Claude plan's login.

export const SERVER = 'trimates';
const PREFIX = `mcp__${SERVER}__`;
// The version the protocol and the flags below were checked on.
export const TESTED = '2.1.357';
const MIN = [2, 1, 357];

const later = (v: string) => {
  const n = v.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((n[i] ?? 0) !== MIN[i]) return (n[i] ?? 0) > MIN[i]!;
  return true;
};

export function talkArgs(system: string, tools: readonly ToolSpec[], model?: string): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--tools', '',
    '--strict-mcp-config',
    '--mcp-config', JSON.stringify({ mcpServers: { [SERVER]: { type: 'sdk', name: SERVER } } }),
    '--allowedTools', tools.map((t) => PREFIX + t.name).join(','),
    '--permission-prompts', 'none',
    '--setting-sources', '',
    '--safe-mode',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--system-prompt', system,
    ...(model && model !== 'default' ? ['--model', model] : []),
  ];
}

// Its environment: the person's own, so Claude Code finds its own sign-in, without the keys Trimates holds. A
// tool call waits as long as the person takes to answer a question, so none is ever moved to the background,
// where print mode loses its result; and a Claude Code that Trimates itself runs inside is not inherited.
export function talkEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = agentEnv(env);
  delete out.CLAUDECODE;
  delete out.CLAUDE_CODE_ENTRYPOINT;
  delete out.CLAUDE_CODE_SIMPLE;
  out.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS = '0';
  out.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = '1';
  out.CLAUDE_AUTO_BACKGROUND_TASKS = '0';
  return out;
}

export type ClaudeCodeStatus = { installed: false } | { installed: true; path: string; version?: string; signedIn: boolean; method?: string };

// What Claude Code says of itself: its version, and whether it is signed in. Only loggedIn and authMethod are
// read from its answer: Trimates never reads, keeps or passes on the login itself.
export async function claudeCodeStatus(path: string | undefined, env: NodeJS.ProcessEnv): Promise<ClaudeCodeStatus> {
  if (!path) return { installed: false };
  const run = (args: string[]) =>
    new Promise<string>((done) => execFile(path, args, { env: talkEnv(env), encoding: 'utf8', timeout: 10_000, maxBuffer: 1 << 16 }, (_e, out) => done(typeof out === 'string' ? out : '')));
  const [said, auth] = await Promise.all([run(['--version']), run(['auth', 'status', '--json'])]);
  const version = /(\d+\.\d+\.\d+)/.exec(said)?.[1];
  let signedIn = false;
  let method: string | undefined;
  try {
    const s = JSON.parse(auth) as { loggedIn?: unknown; authMethod?: unknown };
    signedIn = s.loggedIn === true;
    if (typeof s.authMethod === 'string' && /^[\w.-]{1,40}$/.test(s.authMethod)) method = s.authMethod;
  } catch {}
  return { installed: true, path, ...(version ? { version } : {}), signedIn, ...(method ? { method } : {}) };
}

// Whether Anthropic's terms allow Trimates to run a person's Claude Code is not settled, so it is off unless
// turned on: TRIMATES_CLAUDE_CODE first, then the config's claudeCode. Off, Trimates never runs Claude Code,
// to talk or to fix.
export function claudeCodeService(env: NodeJS.ProcessEnv, trimatesHome: string, configured: boolean | undefined, find: (env: NodeJS.ProcessEnv) => string | undefined) {
  const said = env.TRIMATES_CLAUDE_CODE ?? '';
  const on = /^(on|1|true|yes)$/i.test(said) || (!/^(off|0|false|no)$/i.test(said) && configured === true);
  if (!on) return undefined;
  return {
    status: () => claudeCodeStatus(find(env), env),
    brain: (model: string): Brain => {
      const path = find(env);
      if (!path) throw new BrainError('not-found', 'Claude Code is not installed.', 'Install Claude Code, or choose another model with /model.');
      return new ClaudeCodeBrain(model, path, env, trimatesHome);
    },
  };
}

export const CLAUDE_CODE_OFF = 'Claude Code is turned off in this version of Trimates.';

// Why a Claude Code cannot be talked through, or undefined when it can.
export function cannotTalk(s: ClaudeCodeStatus): string | undefined {
  if (!s.installed) return 'Claude Code is not installed.';
  if (!s.version) return 'Claude Code did not say its version.';
  if (!later(s.version)) return `Claude Code ${s.version} is older than ${TESTED}, the version Trimates was checked with. Update it with claude update.`;
  if (!s.signedIn) return 'Claude Code is not signed in. Run claude and sign in there, then come back.';
  return undefined;
}

type Init = { version: string };
type Event =
  | { type: 'text' | 'thinking'; text: string }
  | { type: 'call'; call: ToolCall }
  | { type: 'message-end'; uses: string[] }
  | { type: 'settled'; id: string }
  | { type: 'result'; error?: string; input?: number; output?: number }
  | { type: 'gone'; why: string };
type Pending = { control: string; id: unknown };

// Any session still running when Trimates exits is ended with it.
const LIVE = new Set<ChildProcess>();
process.once('exit', () => {
  for (const c of LIVE) c.kill('SIGTERM');
});

// One talking session: one claude process, kept for the whole conversation.
export class ClaudeCodeSession {
  private readonly child: ChildProcess;
  private readonly folder: string;
  private queue: Event[] = [];
  private wake?: () => void;
  private readonly pending = new Map<string, Pending>();
  private next = 0;
  private replies = new Map<string, (r: { subtype: string; error?: string; response?: unknown }) => void>();
  private stderr = '';
  readonly init: Promise<Init | { error: string }>;
  readonly ended: Promise<void>;
  private exited = false;

  constructor(
    path: string,
    env: NodeJS.ProcessEnv,
    home: string,
    system: string,
    private readonly tools: readonly ToolSpec[],
    model?: string,
  ) {
    // A folder of its own, empty and new, so Claude Code finds no project around it.
    mkdirSync(join(home, 'talk'), { recursive: true, mode: 0o700 });
    this.folder = mkdtempSync(join(home, 'talk', 'session-'));
    this.child = spawn(path, talkArgs(system, tools, model), { cwd: this.folder, env: talkEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
    LIVE.add(this.child);
    this.child.stderr!.on('data', (d: Buffer) => {
      if (this.stderr.length < 8192) this.stderr += d.toString('utf8');
    });
    let started: (r: Init | { error: string }) => void = () => {};
    this.init = new Promise((r) => (started = r));
    const lines = createInterface({ input: this.child.stdout! });
    let uses: string[] = [];
    lines.on('line', (line) => {
      let m: Record<string, any>;
      try {
        m = JSON.parse(line) as Record<string, any>;
      } catch {
        return;
      }
      if (m.type === 'control_request') return void this.onRequest(m.request_id, m.request);
      if (m.type === 'control_response') return this.replies.get(m.response?.request_id)?.(m.response);
      if (m.type === 'system' && m.subtype === 'init') {
        if (typeof m.model === 'string') this.model = m.model.slice(0, 80);
        const why = this.checkTurn(m);
        if (why) this.fail(why);
        return;
      }
      if (m.type === 'stream_event') {
        const e = m.event;
        if (e?.type === 'message_start') uses = [];
        if (e?.type === 'content_block_start' && e.content_block?.type === 'tool_use') uses.push(e.content_block.id);
        if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') this.push({ type: 'text', text: e.delta.text });
        if (e?.type === 'content_block_delta' && e.delta?.type === 'thinking_delta') this.push({ type: 'thinking', text: e.delta.thinking });
        if (e?.type === 'message_stop') this.push({ type: 'message-end', uses });
        return;
      }
      // A tool use Claude Code answers itself, as one it will not run, reaches Trimates only as its result. The
      // results of the calls Trimates answered come back the same way, and are not news.
      if (m.type === 'user') {
        for (const b of Array.isArray(m.message?.content) ? m.message.content : [])
          if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string' && !this.called.has(b.tool_use_id)) this.push({ type: 'settled', id: b.tool_use_id });
        return;
      }
      if (m.type === 'result') {
        const u = m.usage ?? {};
        const input = [u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens].reduce((a: number, n: unknown) => a + (typeof n === 'number' ? n : 0), 0);
        this.push({ type: 'result', ...(m.is_error ? { error: String(m.result ?? m.subtype ?? 'error').slice(0, 400) } : {}), ...(input ? { input } : {}), ...(typeof u.output_tokens === 'number' ? { output: u.output_tokens } : {}) });
      }
    });
    this.ended = new Promise((done) => this.child.once('close', () => done()));
    this.child.on('close', (code) => {
      this.exited = true;
      LIVE.delete(this.child);
      rmSync(this.folder, { recursive: true, force: true });
      const why = this.stderr.trim().split('\n').at(-1)?.slice(0, 300) || `exit ${code ?? 'by signal'}`;
      started({ error: `Claude Code stopped before it started: ${why}` });
      if (!this.exitedOnPurpose) this.push({ type: 'gone', why });
    });
    this.child.on('error', (e) => started({ error: `Claude Code could not be started: ${e.message}` }));
    void this.control({ subtype: 'initialize', sdkMcpServers: [SERVER] }).then((r) => {
      if (r.subtype !== 'success') return started({ error: `Claude Code refused to start: ${String(r.error ?? 'no reason given').slice(0, 300)}` });
      const why = this.checkStart((r.response ?? {}) as Record<string, any>);
      if (why) {
        void this.close();
        return started({ error: this.refusal(why) });
      }
      started({ version: this.version });
    });
  }

  private version = '?';
  private refusal(why: string) {
    return `Claude Code ${this.version} did not start the way Trimates asks: ${why}. Trimates stopped it. This version may have changed what Trimates' flags do; until Trimates is checked with it, use another model with /model.`;
  }

  // What Claude Code says before anything is sent to it. Only these fields are read: its answer also names
  // the account, which is not Trimates' to read.
  private checkStart(r: Record<string, any>): string | undefined {
    this.version = typeof r.claude_code_version === 'string' && /^\d+\.\d+\.\d+/.test(r.claude_code_version) ? r.claude_code_version.slice(0, 20) : '?';
    if (r.current_permission_mode !== 'default') return `it started in permission mode ${String(r.current_permission_mode).slice(0, 40)}`;
    if (!Array.isArray(r.commands) || r.commands.length) return 'it loaded slash commands';
    return undefined;
  }

  // Stops a turn that started with more than Trimates asked for: nothing more is sent, and the process ends.
  private fail(why: string) {
    this.push({ type: 'gone', why: this.refusal(why) });
    this.exitedOnPurpose = true;
    void this.close();
  }
  private exitedOnPurpose = false;

  // What Claude Code says each turn starts with, held against what Trimates asked for.
  private checkTurn(m: Record<string, any>): string | undefined {
    const tools: string[] = Array.isArray(m.tools) ? m.tools : [];
    const wanted = new Set(this.tools.map((t) => PREFIX + t.name));
    const extra = tools.filter((t) => !wanted.has(t));
    const servers: { name?: string; status?: string }[] = Array.isArray(m.mcp_servers) ? m.mcp_servers : [];
    return extra.length
      ? `it gave the talking session tools Trimates did not ask for (${extra.slice(0, 5).join(', ')})`
      : servers.length !== 1 || servers[0]?.name !== SERVER || servers[0]?.status !== 'connected'
        ? `its MCP servers were not Trimates' alone (${servers.map((s) => `${s.name}: ${s.status}`).join(', ') || 'none'})`
        : m.permissionMode !== 'default'
          ? `it started in permission mode ${m.permissionMode}`
          : Array.isArray(m.skills) && m.skills.length
            ? 'it loaded skills'
            : undefined;
  }

  // The model Claude Code answers with, as it says at the start of each turn.
  model = '';

  private write(o: unknown) {
    if (!this.exited) this.child.stdin!.write(`${JSON.stringify(o)}\n`);
  }

  private control(request: Record<string, unknown>): Promise<{ subtype: string; error?: string; response?: unknown }> {
    const id = `t${++this.next}`;
    const done = new Promise<{ subtype: string; error?: string; response?: unknown }>((r) => this.replies.set(id, r));
    this.write({ type: 'control_request', request_id: id, request });
    return done;
  }

  private reply(id: string, response: unknown) {
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
  }

  private onRequest(id: string, request: Record<string, any>) {
    if (request?.subtype === 'mcp_message' && request.server_name === SERVER) {
      const msg = request.message ?? {};
      const answer = (result: unknown) => this.reply(id, { mcp_response: { jsonrpc: '2.0', id: msg.id, result } });
      if (msg.id === undefined) return this.reply(id, { mcp_response: { jsonrpc: '2.0', result: {}, id: 0 } });
      if (msg.method === 'initialize') return answer({ protocolVersion: msg.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '1' } });
      if (msg.method === 'tools/list') return answer({ tools: this.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) });
      if (msg.method === 'tools/call') {
        const name = String(msg.params?.name ?? '');
        const callId = String(msg.params?._meta?.['claudecode/toolUseId'] ?? `call-${id}`);
        const input = msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {};
        this.pending.set(callId, { control: id, id: msg.id });
        this.called.add(callId);
        return this.push({ type: 'call', call: { id: callId, name, input } });
      }
      return this.write({ type: 'control_response', response: { subtype: 'success', request_id: id, response: { mcp_response: { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not found' } } } } });
    }
    // Nothing else is Trimates' to answer: a permission prompt here would be one Claude Code meant to deny.
    this.write({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'Trimates answers only its own tools.' } });
  }

  private readonly called = new Set<string>();

  private push(e: Event) {
    this.queue.push(e);
    this.wake?.();
  }

  async take(signal: AbortSignal): Promise<Event> {
    while (!this.queue.length) {
      if (signal.aborted) throw signal.reason ?? new Error('stopped');
      await new Promise<void>((r) => {
        this.wake = r;
        signal.addEventListener('abort', () => r(), { once: true });
      });
      this.wake = undefined;
    }
    return this.queue.shift()!;
  }

  send(text: string) {
    this.write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' });
  }

  answer(callId: string, output: string, isError?: boolean) {
    const p = this.pending.get(callId);
    if (!p) return;
    this.pending.delete(callId);
    this.reply(p.control, { mcp_response: { jsonrpc: '2.0', id: p.id, result: { content: [{ type: 'text', text: output }], ...(isError ? { isError: true } : {}) } } });
  }

  // Stops the turn: each call still waiting is told it was stopped, and Claude Code is asked to stop.
  async interrupt() {
    for (const id of [...this.pending.keys()]) this.answer(id, 'Stopped: the person pressed Esc.', true);
    this.queue = [];
    if (!this.exited) await Promise.race([this.control({ subtype: 'interrupt' }), new Promise((r) => setTimeout(r, 3000))]);
    this.queue = [];
  }

  get running() {
    return !this.exited;
  }

  // Ends the process: its input first, then TERM, then KILL. Resolves once it has exited.
  close(): Promise<void> {
    if (this.exited) return Promise.resolve();
    return new Promise((done) => {
      this.child.once('close', () => done());
      this.child.stdin!.end();
      const term = setTimeout(() => this.child.kill('SIGTERM'), 2000);
      const kill = setTimeout(() => this.child.kill('SIGKILL'), 5000);
      this.child.once('close', () => {
        clearTimeout(term);
        clearTimeout(kill);
      });
    });
  }
}

// Claude Code's own model names; 'default' leaves the choice to Claude Code.
export const CLAUDE_CODE_MODELS = ['default', 'opus', 'sonnet', 'haiku', 'fable'];

// What a conversation's messages say, as far as Claude Code was told them, to tell whether a new call goes on
// from the last one.
const said = (messages: readonly ChatMessage[]) =>
  JSON.stringify(messages.map((m) => (m.role === 'tool' ? ['t', m.results.map((r) => [r.id, r.output])] : [m.role, m.content])));

// Paragraphs of the new instructions that the old did not have: what changes between turns is the working
// folder and what is in it, which Claude Code is told in the conversation, since its own instructions are fixed
// when it starts.
function changed(before: string, now: string): string {
  const old = new Set(before.split('\n\n'));
  return now
    .split('\n\n')
    .filter((p) => !old.has(p))
    .join('\n\n');
}

export class ClaudeCodeBrain implements Brain {
  readonly provider = 'claude-code';
  readonly nativeSearch = false;
  readonly readsOnly = true;
  private session?: ClaudeCodeSession;
  // Every program started that may still run, one still starting or already ending too, so that closing waits for them all.
  private readonly started = new Set<ClaudeCodeSession>();
  private opening?: Promise<ClaudeCodeSession | BrainError>;
  private tools = '';
  // The instructions the session holds: those it started with, and any change it was told of since.
  private system = '';
  // What the session was sent, as said() has it, and how many messages that was; undefined until it is sent any.
  private held?: { said: string; length: number };
  // The tool uses of Claude Code's last message that have not reached Trimates yet. It runs tools not marked
  // safe to run together one at a time, sending the next call only once the last is answered, so these are
  // waited for in the rounds that follow.
  private owed: string[] = [];
  private told = false;

  constructor(
    readonly model: string,
    private readonly path: string,
    private readonly env: NodeJS.ProcessEnv,
    private readonly home: string,
  ) {}

  withModel(model: string): Brain {
    void this.close();
    return new ClaudeCodeBrain(model, this.path, this.env, this.home);
  }

  async listModels(): Promise<string[]> {
    return CLAUDE_CODE_MODELS;
  }

  async close() {
    this.session = undefined;
    this.opening = undefined;
    this.held = undefined;
    this.owed = [];
    await Promise.all([...this.started].map((s) => s.close()));
  }

  // Starts Claude Code before the first message, so its start is not part of the wait for the first word.
  prepare(system: string, tools: readonly ToolSpec[]) {
    if (!this.session && !this.opening) void this.open(system, tools);
  }

  private open(system: string, tools: readonly ToolSpec[]): Promise<ClaudeCodeSession | BrainError> {
    const names = tools.map((t) => t.name).join(',');
    if (this.opening && this.tools === names) return this.opening;
    void this.close();
    this.told = false;
    this.tools = names;
    this.system = system;
    const s = new ClaudeCodeSession(this.path, this.env, this.home, system, tools, this.model);
    this.started.add(s);
    void s.ended.then(() => this.started.delete(s));
    const opening = s.init.then((init) => {
      if ('error' in init) {
        if (this.opening === opening) this.opening = undefined;
        return new BrainError('other', init.error, init.error);
      }
      if (this.opening === opening) this.session = s;
      return s;
    });
    this.opening = opening;
    return opening;
  }

  async *stream(system: string, messages: readonly ChatMessage[], signal: AbortSignal, tools: readonly ToolSpec[] = []): AsyncIterable<StreamPart> {
    const last = messages.at(-1);
    if (!last) return;
    const prior = messages.slice(0, -1);
    // A session that was sent anything is reused only for the call that goes on from it: anything else, as
    // after /clear, starts a new one, so nothing of an earlier conversation stays in it.
    const follows = this.session?.running && this.held !== undefined && this.held.length === prior.length - 1 && said(prior.slice(0, this.held.length)) === this.held.said;
    if (this.held !== undefined && !follows) await this.close();
    if (this.session && !this.session.running) await this.close();
    const opened = await this.open(system, tools);
    if (opened instanceof BrainError) throw opened;
    const s = opened;
    const update = changed(this.system, system);
    const sendText = (text: string) => {
      s.send(update ? `[From Trimates, not the person: your instructions changed. Now:\n${update}]\n\n${text}` : text);
      if (update) this.system = system;
    };
    if (follows && last.role === 'tool') for (const r of last.results) s.answer(r.id, r.output, r.isError);
    else if (follows && last.role === 'user') sendText(last.content);
    else {
      // A conversation Claude Code has not seen all of, as after a restart or a resumed session: told in words.
      const earlier = inWords(prior);
      const now = last.role === 'user' ? last.content : inWords([last]).map((m) => m.content).join('\n');
      sendText(earlier.length ? `Earlier in this conversation, which Trimates kept:\n\n${earlier.map((m) => `${m.role === 'user' ? 'The person' : 'You'}: ${m.content}`).join('\n\n')}\n\nNow:\n${now}` : now);
    }
    this.held = { said: said(messages), length: messages.length };
    const stop = () => void s.interrupt();
    signal.addEventListener('abort', stop, { once: true });
    const calls: ToolCall[] = [];
    const settled = new Set<string>();
    let waiting: string[] = this.owed;
    this.owed = [];
    try {
      for (;;) {
        const e = await s.take(signal);
        if (!this.told && s.model) {
          this.told = true;
          yield { type: 'served', model: s.model };
        }
        if (e.type === 'text' || e.type === 'thinking') yield { type: e.type, text: e.text };
        else if (e.type === 'call') calls.push(e.call);
        else if (e.type === 'settled') settled.add(e.id);
        else if (e.type === 'message-end' && e.uses.length) waiting = e.uses;
        else if (e.type === 'result') {
          if (e.input !== undefined || e.output !== undefined) yield { type: 'usage', ...(e.input !== undefined ? { input: e.input } : {}), ...(e.output !== undefined ? { output: e.output } : {}) };
          if (e.error) throw resultError(e.error);
          return;
        } else if (e.type === 'gone') throw new BrainError('other', `Claude Code stopped: ${e.why}`);
        // Each use the last message asked for either reaches Trimates as a call or is settled by Claude Code. The
        // calls that have come go to the loop at once, as Claude Code may wait for their answers before sending
        // the rest; if Claude Code settled every one, it goes on by itself.
        if (waiting.length) {
          const mine = calls.filter((c) => waiting.includes(c.id));
          const rest = waiting.filter((u) => !settled.has(u) && !mine.some((c) => c.id === u));
          if (mine.length) {
            this.owed = rest;
            for (const call of mine) yield { type: 'tool_call', call: { ...call } };
            return;
          }
          if (!rest.length) waiting = [];
        }
      }
    } catch (error) {
      // A turn that did not end cleanly leaves the session in a state the next call cannot go on from, and
      // holding the conversation so far: it ends, and the next call starts afresh.
      void this.close();
      throw error;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }
}

function resultError(text: string): BrainError {
  // Bare mode, which is to become the default for claude -p, never reads a Claude plan's sign-in: a Claude Code
  // that says it is signed in but answers this way may have made it so. Trimates does not fall back to a key.
  if (/log ?in|logged in|sign ?in|authenticat|api key|oauth|401/i.test(text))
    return new BrainError('auth', `Claude Code: ${text}`, `Claude Code did not use its sign-in. If running claude yourself works, this version may run claude -p without it (bare mode), which Trimates, checked with ${TESTED}, does not work around; choose another model with /model until Trimates supports it. Otherwise run claude and sign in there (/login), then send the message again.`);
  if (/rate|limit|usage|429|overloaded/i.test(text)) return new BrainError('rate', `Claude Code: ${text}`, 'Claude Code says the plan or account is at its limit. Wait, or check it in Claude Code.');
  return new BrainError('other', `Claude Code: ${text}`);
}
