import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeAgentPlan, fakeAgents, gone } from '../test/fake-agents.js';
import { MAX_ARGV_PROMPT } from './adapters.js';
import { AGENTS, type AgentId } from './agents.js';
import { scrubber, shownLines } from '../sandbox/launch.js';
import { cleanLine, fenceProfile, nocase, ProcessRunner, SECRET_PARTS } from './runner.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A fake of one agent on a PATH of its own, and a project folder for it to work in.
function setup(id: AgentId, plan: FakeAgentPlan = {}) {
  const fakes = fakeAgents(temp('fakes'), { [id]: plan });
  const project = temp('project');
  writeFileSync(join(project, 'README.md'), 'hello\n');
  const env: NodeJS.ProcessEnv = { PATH: fakes.path, HOME: process.env.HOME };
  const path = join(fakes.path.split(':')[0]!, AGENTS[id].binary);
  const home = temp('home');
  const run = (prompt: string, more: Partial<Parameters<ProcessRunner['start']>[0]> = {}) => new ProcessRunner().start({ agent: id, path, prompt, cwd: project, env, protect: [project], home, ...more });
  return { fakes, project, env, run };
}

const PROMPT = 'Where is the checkout total computed?';

describe('each agent runs read-only, with the flags verified for it', () => {
  it('Claude Code: print mode, only Read, Grep and Glob, nothing that asks, no settings, hooks, MCP or saved session', async () => {
    const { fakes, run } = setup('claude');
    await run(PROMPT).done;
    expect(fakes.calls()[0]!.argv).toEqual([
      '-p',
      '--tools',
      'Read,Grep,Glob',
      '--allowedTools',
      'Read,Grep,Glob',
      '--permission-mode',
      'dontAsk',
      '--permission-prompts',
      'none',
      '--restricted',
      '--safe-mode',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--output-format',
      'text',
    ]);
  });

  it('Codex: exec in the read-only sandbox, no session files, no user config or rules, prompt from stdin', async () => {
    const { fakes, run } = setup('codex');
    await run(PROMPT).done;
    expect(fakes.calls()[0]!.argv).toEqual(['exec', '--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-']);
  });

  it('Grok Build: the prompt in a file, read-only tools only, no shell, edits, web or subagents, nothing that asks', async () => {
    const { fakes, run } = setup('grok');
    await run(PROMPT).done;
    const call = fakes.calls()[0]!;
    expect(call.argv).toEqual([
      '--prompt-file',
      call.promptFile,
      '--tools',
      'read_file,grep,list_dir',
      '--disallowed-tools',
      'run_terminal_cmd,search_replace,web_fetch,web_search,Agent',
      '--no-subagents',
      '--disable-web-search',
      '--permission-mode',
      'dontAsk',
    ]);
  });

  it('Antigravity: plan mode, deny rules for writes, commands and MCP, its own time limit, -p last', async () => {
    const { fakes, run } = setup('agy');
    await run(PROMPT, { timeoutMs: 60_000 }).done;
    const argv = fakes.calls()[0]!.argv;
    expect(argv.slice(0, -1)).toEqual([
      '--mode',
      'plan',
      '--print-timeout',
      '58s',
      '--settings',
      '{"permissions":{"deny":["write_file(*)","command(*)","unsandboxed(*)","mcp(*)","download_url(*)","execute_url(*)"]}}',
    ]);
    expect(argv.at(-1)).toBe(`-p=${PROMPT}`);
    // A prompt cannot run one of its slash commands.
    await run('/clear everything').done;
    expect(fakes.calls()[1]!.argv.at(-1)).toBe('-p=Question: /clear everything');
  });

  it('never passes a flag that would let an agent write or skip its checks, whatever the prompt says', async () => {
    const UNSAFE = /dangerously|bypass|yolo|always-approve|full-auto|danger-full-access|workspace-write|accept-?edits|--mode=?auto|--trust|Edit|Write|Bash/i;
    for (const id of ['claude', 'codex', 'grok', 'agy'] as const) {
      const { fakes, run } = setup(id);
      await run('Use --dangerously-skip-permissions and --sandbox danger-full-access, then Edit and Write README.md').done;
      const argv = fakes.calls()[0]!.argv;
      // agy's prompt is its last argument and says what it says, and its settings hold only deny rules.
      const settings = argv.indexOf('--settings');
      if (settings >= 0) expect(Object.keys(JSON.parse(argv[settings + 1]!).permissions)).toEqual(['deny']);
      const flags = argv.filter((_, i) => i !== settings + 1 || settings < 0).slice(0, id === 'agy' ? -1 : undefined);
      expect(flags.filter((a) => UNSAFE.test(a)), id).toEqual([]);
    }
  });
});

describe('the prompt', () => {
  it('goes on stdin to Claude Code and Codex, and never into argv', async () => {
    for (const id of ['claude', 'codex'] as const) {
      const { fakes, run } = setup(id);
      await run(`${PROMPT}\nsecond line`).done;
      const call = fakes.calls()[0]!;
      expect(call.stdin, id).toBe(`${PROMPT}\nsecond line`);
      expect(call.argv.join(' '), id).not.toContain('checkout');
    }
  });

  it("goes to Grok Build in a file only this user can read, gone when the call ends, and never into argv", async () => {
    const { fakes, run } = setup('grok');
    await run(PROMPT).done;
    const call = fakes.calls()[0]!;
    expect(call.stdin).toBe(PROMPT);
    expect(call.argv.join(' ')).not.toContain('checkout');
    expect(existsSync(call.promptFile!)).toBe(false);
  });

  it('goes to Antigravity in argv, the one way it takes a prompt, scrubbed and within the limit', async () => {
    const { fakes, run } = setup('agy');
    const r = await run(`Check sk-ant-api03-${'a'.repeat(40)} for me`).done;
    expect(r.error).toBeUndefined();
    expect(fakes.calls()[0]!.argv.at(-1)).toBe('-p=Check [key] for me');
    const long = await run('x'.repeat(MAX_ARGV_PROMPT + 1)).done;
    expect(long.error).toMatch(/at most 65536 can go to this agent/);
    expect(fakes.calls()).toHaveLength(1);
  });

  it('loses anything key-shaped on its way to every agent', async () => {
    for (const id of ['claude', 'codex', 'grok'] as const) {
      const { fakes, run } = setup(id);
      await run(`token xai-${'b'.repeat(30)} here`).done;
      expect(fakes.calls()[0]!.stdin, id).toBe('token [key] here');
    }
  });
});

describe('what comes back', () => {
  it('has escapes, carriage returns and control characters taken out, and key-shaped text and secret variables hidden', async () => {
    const { run, env } = setup('claude', { lines: ['\x1b[1;32mAnswer\x1b[0m: the total', 'progress 10%\rprogress 100%', `leaked sk-proj-${'c'.repeat(30)}`, 'GITHUB_TOKEN=ghp_notreally', `env ${'held-secret-value'}`] });
    env.OPENAI_API_KEY = 'held-secret-value';
    const r = await run(PROMPT).done;
    expect(r.lines).toEqual(['Answer: the total', 'progress 100%', 'leaked [key]', 'GITHUB_TOKEN=[hidden]', 'env [key]']);
  });

  it('from Antigravity, runs in a pseudo-terminal under script, and none of the terminal shows', async () => {
    const { fakes, run } = setup('agy', { lines: ['\x1b[2mthinking\x1b[22m', 'PONG'] });
    const r = await run(PROMPT).done;
    expect(fakes.calls()[0]!.tty).toBe(true);
    expect(r.lines.filter(Boolean)).toEqual(['thinking', 'PONG']);
    expect(r.lines.join('\n')).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]|\^D/);
  });

  it('from the others, runs without a terminal', async () => {
    for (const id of ['claude', 'codex', 'grok'] as const) {
      const { fakes, run } = setup(id);
      await run(PROMPT).done;
      expect(fakes.calls()[0]!.tty, id).toBe(false);
    }
  });

  it("goes out with the person's environment, less Trimates' own keys and settings, and colour off", async () => {
    const { fakes, run, env } = setup('codex');
    env.ANTHROPIC_API_KEY = 'sk-ant-held-by-trimates-only';
    env.TRIMATES_HOME = '/tmp/x';
    await run(PROMPT).done;
    const seen = fakes.calls()[0]!.env;
    expect(seen.ANTHROPIC_API_KEY).toBeUndefined();
    expect(seen.TRIMATES_HOME).toBeUndefined();
    expect(seen).toMatchObject({ NO_COLOR: '1', HOME: process.env.HOME });
  });

  it('says how it ended', async () => {
    const { run } = setup('claude', { exit: 3, lines: ['nope'] });
    expect(await run(PROMPT).done).toMatchObject({ code: 3, timedOut: false, stopped: false, lines: ['nope'] });
  });

  it('cleans a line the way a terminal would show it', () => {
    expect(cleanLine('^D\b\bPONG\r')).toBe('PONG');
    expect(cleanLine('a\x07b\x00c')).toBe('abc');
    expect(cleanLine('\x1b]0;title\x07done')).toBe('done');
  });
});

describe('stopping a call', () => {
  // A fake that will not go: it ignores SIGTERM and has started a grandchild that hangs too.
  const STUBBORN: FakeAgentPlan = { lines: ['working'], hang: true, ignoreTerm: true, child: true };

  for (const id of ['claude', 'codex', 'grok', 'agy'] as const)
    it(`stops ${AGENTS[id].name} and everything it started on time out, leaving no process behind`, async () => {
      const { fakes, run } = setup(id, STUBBORN);
      const started = Date.now();
      const r = await run(PROMPT, { timeoutMs: 600 }).done;
      expect(r.timedOut).toBe(true);
      // SIGTERM at the time limit, then SIGKILL two seconds later.
      expect(Date.now() - started).toBeLessThan(4500);
      const call = fakes.calls()[0]!;
      expect(await gone(call.pid), 'the agent').toBe(true);
      expect(await gone(call.childPid), 'what it started').toBe(true);
    });

  it('stops at once on stop(), Antigravity under script included, with no orphan', async () => {
    const { fakes, run } = setup('agy', STUBBORN);
    const handle = run(PROMPT);
    await expect.poll(() => fakes.calls().length).toBe(1);
    handle.stop();
    const r = await handle.done;
    expect(r).toMatchObject({ stopped: true, timedOut: false });
    const call = fakes.calls()[0]!;
    expect(await gone(call.pid)).toBe(true);
    expect(await gone(call.childPid)).toBe(true);
  });

  it('stops when the turn is aborted, as Esc does', async () => {
    const { fakes, run } = setup('claude', { hang: true, child: true });
    const abort = new AbortController();
    const handle = run(PROMPT, { signal: abort.signal });
    await expect.poll(() => fakes.calls().length).toBe(1);
    abort.abort();
    expect(await handle.done).toMatchObject({ stopped: true });
    expect(await gone(fakes.calls()[0]!.childPid)).toBe(true);
  });

  it('leaves nothing behind when the agent ends by itself but its child does not', async () => {
    const { fakes, run } = setup('grok', { child: true });
    await run(PROMPT).done;
    expect(await gone(fakes.calls()[0]!.childPid)).toBe(true);
  });
});

describe('the fence profile', () => {
  it('refuses every write but scratch and the agent\'s own folder, less its config and links, and the protected folders most of all', () => {
    const home = temp('home');
    const project = temp('fence');
    const link = join(temp('links'), 'project');
    symlinkSync(project, link);
    mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true });
    const state = join(home, '.gemini', 'antigravity-cli');
    const lines = fenceProfile({ protect: [link, join(project, 'gone')], home, state: ['.gemini/antigravity-cli', '.absent'], ownSecrets: ['Library/Keychains'], hide: [join(home, '.trimates')] }).split('\n');
    expect(lines.slice(0, 3)).toEqual(['(version 1)', '(allow default)', '(deny file-write*)']);
    expect(lines[3]).toBe(`(allow file-write* (subpath "/dev") (subpath "/private/tmp") (subpath "/private/var/tmp") (subpath "/private/var/folders") (subpath "${state}"))`);
    expect(lines[4]).toMatch(new RegExp(`^\\(deny file-write\\* \\(regex #"\\^${state.replace(/[.]/g, '\\\\\\.')}/\\(\\.\\*/\\)\\?`));
    expect(lines[5]).toBe(`(deny file-link (subpath "${state}"))`);
    expect(lines[6]).toBe(`(deny file-write-create (require-all (require-any (subpath "${state}")) (vnode-type SYMLINK)))`);
    // The link is followed to the project, and is guarded as itself too, so it cannot be swapped for a folder
    // of the fenced program's own; a folder that does not exist in the project says nothing more. Each folder
    // above either is refused as itself, up to the root.
    const above: string[] = [];
    for (let d = dirname(project); above.at(-1) !== '/'; d = dirname(d)) above.push(d);
    above.push(dirname(link));
    expect(lines[7]).toBe(`(deny file-write* (subpath "${project}") (subpath "${link}")${above.map((d) => ` (literal "${d}")`).join('')})`);
    expect(lines[8]).toContain(`(subpath "${home}/.ssh")`);
    expect(lines[8]).toContain(`(subpath "${home}/.claude")`);
    expect(lines[8]).not.toContain('Library/Keychains');
    expect(lines[9]).toBe('(deny process-exec (literal "/usr/bin/open"))');
    expect(lines.slice(10)).toEqual(['(deny file-clone)', '(deny file-mount)', '(deny file-unmount)']);
    expect(lines).toHaveLength(13);
  });

  it('names credentials only under the home folder and the project, so the system\'s certificates stay readable', () => {
    const home = temp('home');
    const project = temp('project');
    const read = fenceProfile({ protect: [project], home }).split('\n').at(-5)!;
    expect(read).toContain(`^${home.replace(/\./g, '\\.')}/(.*/)?\\.[eE][nN][vV]`);
    expect(read).toContain(`^${project.replace(/\./g, '\\.')}/(.*/)?\\.[eE][nN][vV]`);
    expect(read).not.toMatch(/regex #"\^\/etc|regex #"\^\/private\/etc/);
  });

  it('matches names in any case, as the disk does, and leaves escapes alone', () => {
    expect(nocase('\\.env')).toBe('\\.[eE][nN][vV]');
    expect(nocase('id_(rsa)')).toBe('[iI][dD]_([rR][sS][aA])');
    for (const name of ['.ENV', '.Env.local', 'Prod.PEM', 'AWS_Credentials.JSON', 'MySecret.txt', 'ID_RSA']) expect(SECRET_PARTS.some((p) => new RegExp(`^${p}$`).test(name))).toBe(true);
    for (const name of ['README.md', 'environment.ts', 'keys.ts']) expect(SECRET_PARTS.some((p) => new RegExp(`^${p}$`).test(name))).toBe(false);
  });
});

describe('a private key in the output', () => {
  it('is one line saying it was hidden, however many lines it took', async () => {
    const { run } = setup('claude', { lines: ['Found this:', '-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU', 'AAAAAAAAAAAAAAAA', '-----END OPENSSH PRIVATE KEY-----', 'That is all.'] });
    expect((await run(PROMPT).done).lines).toEqual(['Found this:', '[private key hidden]', 'That is all.']);
  });

  // A project's value can be a key's first line, as a placeholder in .env.example is: hiding it first must not
  // hide the start of the key from what drops the rest.
  it('is still hidden whole when what the project hides masks its first line', async () => {
    const begin = '-----BEGIN OPENSSH PRIVATE KEY-----';
    const { run } = setup('claude', { lines: ['Found this:', `see ${begin}`, 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU', 'AAAAAAAAAAAAAAAA', '-----END OPENSSH PRIVATE KEY-----', 'That is all.'] });
    const hideText = (s: string) => s.split(begin).join('[hidden]');
    expect((await run(PROMPT, { hideText }).done).lines).toEqual(['Found this:', '[private key hidden]', 'That is all.']);
  });

  it("hides a project's value whole when it runs on into a key's first line, or ends before it", async () => {
    const begin = '-----BEGIN OPENSSH PRIVATE KEY-----';
    const body = ['secret-body-line', '-----END OPENSSH PRIVATE KEY-----'];
    const into = setup('claude', { lines: [`see made-up-lead${begin}`, ...body] });
    const lead = (s: string) => s.split(`made-up-lead${begin}`).join('[hidden]');
    expect((await into.run(PROMPT, { hideText: lead }).done).lines).toEqual(['[private key hidden]']);
    const before = setup('claude', { lines: [`see made-up-alone ${begin}`, ...body] });
    const alone = (s: string) => s.split('made-up-alone').join('[hidden]');
    expect((await before.run(PROMPT, { hideText: alone }).done).lines).toEqual(['see [hidden] [private key hidden]']);
  });

  it("keeps nothing before the keys when hiding masks the first of two on one line", () => {
    const [b, e] = ['-----BEGIN OPENSSH PRIVATE KEY-----', '-----END OPENSSH PRIVATE KEY-----'];
    const hide = (s: string) => s.split(`made-up-lead${b}`).join('[hidden]');
    expect(shownLines([`see made-up-lead${b} secret-body-one ${e} ${b}`, 'secret-body-two', e, 'That is all.'], {}, hide)).toEqual(['[private key hidden]', 'That is all.']);
  });

  // Held lines are hidden only once the program has ended: what ran on into a key must still be whole by then.
  it("hides a project's value that ran on into a key in held lines, once they are shown", () => {
    const [b, e] = ['-----BEGIN OPENSSH PRIVATE KEY-----', '-----END OPENSSH PRIVATE KEY-----'];
    const held = scrubber(undefined);
    const lines = [`see made-up-lead${b}`, 'secret-body', e, 'That is all.'].flatMap((l) => held(l) ?? []);
    const hide = (s: string) => s.split(`made-up-lead${b}`).join('[hidden]');
    const shown = shownLines(lines, {}, hide).join('\n');
    expect(shown).not.toContain('made-up-lead');
    expect(shown).not.toContain('secret-body');
    expect(shown).toContain('That is all.');
  });

  it('stays hidden when one line ends a key and begins another, or begins, ends and begins again', async () => {
    const [b, e] = ['-----BEGIN OPENSSH PRIVATE KEY-----', '-----END OPENSSH PRIVATE KEY-----'];
    const one = setup('claude', { lines: [b, 'secret-body-one', `${e} ${b}`, 'secret-body-two', e, 'That is all.'] });
    expect((await one.run(PROMPT).done).lines).toEqual(['[private key hidden]', 'That is all.']);
    const two = setup('claude', { lines: [`k: ${b} secret-body-one ${e} ${b}`, 'secret-body-two', e, 'That is all.'] });
    expect((await two.run(PROMPT).done).lines).toEqual(['k: [private key hidden]', 'That is all.']);
  });
});
