import type { AgentId } from './agents.js';

// How one agent is run read-only. via: where the prompt goes; stdin keeps it out of ps and clear of ARG_MAX,
// and only an agent that cannot read it there gets it another way. fence: run inside Trimates' own write
// fence (src/agents/runner.ts). pty: run under script(1), for a program that wants a terminal. args gets the
// prompt only when via is argv, and the prompt file's path only when via is file.
export type AgentAdapter = {
  id: AgentId;
  via: 'stdin' | 'file' | 'argv';
  fence: boolean;
  pty: boolean;
  args: (input: { prompt: string; promptFile?: string; timeoutMs: number }) => string[];
  // Variables taken out of its environment on top of what every agent loses.
  dropEnv?: string[];
  // Its own folders under the home folder, where the fence lets it keep sessions and logs.
  state?: string[];
  // Credentials it reads to sign in, which the fence otherwise hides.
  ownSecrets?: string[];
};

// The Keychain's files are encrypted: what is in them comes out only through the Security server, for the
// program the item belongs to. An agent reads them to find its own sign-in.
const KEYCHAIN = ['Library/Keychains'];

// The read-only tools, each named the way its own agent names it.
const CLAUDE_READ = 'Read,Grep,Glob';
const GROK_READ = 'read_file,grep,list_dir';

export const ADAPTERS: Record<AgentId, AgentAdapter> = {
  // Verified 2026-12-18 against the installed Claude Code 2.1.352 (`claude --help`):
  //   -p/--print runs once and exits; with no prompt argument it reads the prompt from stdin.
  //   --tools leaves only the named built-in tools, so Edit, Write, Bash and the rest do not exist;
  //   --allowedTools pre-approves the same three, and --permission-mode dontAsk with --permission-prompts
  //   none denies anything else without asking. --restricted ignores user, project and local settings (and
  //   their hooks) and confines file tools to the working directory; --safe-mode turns off CLAUDE.md, skills,
  //   plugins, hooks and MCP servers; --strict-mcp-config with no --mcp-config loads no MCP server.
  //   --no-session-persistence saves no transcript. Never --dangerously-skip-permissions or bypassPermissions.
  claude: {
    id: 'claude',
    via: 'stdin',
    fence: true,
    pty: false,
    args: () => [
      '-p',
      '--tools',
      CLAUDE_READ,
      '--allowedTools',
      CLAUDE_READ,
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
    ],
    // Set when Trimates itself runs in a Claude Code terminal, where it would stop the agent starting.
    dropEnv: ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'],
    // Its sign-in is in the Keychain (seen: "Not logged in" without it). ~/.claude stays hidden and unwritable.
    ownSecrets: KEYCHAIN,
  },
  // Not installed on the Mac this was written on; verified 2026-12-18 against OpenAI's CLI reference and
  // non-interactive guide (developers.openai.com/codex, now learn.chatgpt.com/docs):
  //   `codex exec -` reads the prompt from stdin. --sandbox read-only runs every command it starts under its
  //   own Seatbelt profile, which allows no writes; it is exec's default, and said here so no config can
  //   change it. --ephemeral saves no session files; --ignore-user-config skips $CODEX_HOME/config.toml and
  //   its MCP servers, which can run outside the sandbox; --ignore-rules skips execpolicy .rules files;
  //   --skip-git-repo-check lets it run outside a repository. No --trust, so project config and project MCP
  //   servers stay off. Never --full-auto, --dangerously-bypass-approvals-and-sandbox or danger-full-access.
  // Not fenced: Codex applies its own Seatbelt sandbox to each command, and macOS refuses a sandbox inside
  // another (sandbox_apply: Operation not permitted), so a fenced Codex could run no command at all.
  codex: {
    id: 'codex',
    via: 'stdin',
    fence: false,
    pty: false,
    args: () => ['exec', '--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-'],
  },
  // Not installed on the Mac this was written on; verified 2026-12-18 against xAI's own user guide in
  // github.com/xai-org/grok-build (14-headless-mode, 18-sandbox, 22-permissions-and-safety):
  //   headless mode "does not read piped stdin into the prompt", so the prompt goes in a file through
  //   --prompt-file, which also starts headless mode. --tools leaves only the read-only tools named;
  //   --disallowed-tools takes away the shell, edits, the web and subagents again, since it wins over --tools;
  //   --permission-mode dontAsk denies whatever no allow rule covers. No --trust, so project hooks and MCP
  //   servers stay off. Never --yolo, --always-approve, bypassPermissions or --allow Bash.
  // No --sandbox read-only: it is a no-op for the network on macOS, it applies to the whole process and
  // cannot nest inside Trimates' fence, which does the same job for the folder and is checked by test.
  grok: {
    id: 'grok',
    via: 'file',
    fence: true,
    pty: false,
    // Where its own read-only sandbox lets it write.
    state: ['.grok'],
    ownSecrets: KEYCHAIN,
    args: ({ promptFile }) => [
      '--prompt-file',
      promptFile!,
      '--tools',
      GROK_READ,
      '--disallowed-tools',
      'run_terminal_cmd,search_replace,web_fetch,web_search,Agent',
      '--no-subagents',
      '--disable-web-search',
      '--permission-mode',
      'dontAsk',
    ],
  },
  // Verified 2026-12-18 against the installed Antigravity CLI 1.5.25 (`agy --help`, and by running it):
  //   -p/--print runs one prompt headless. -p takes its value: `agy -p --mode plan` makes "--mode" the
  //   prompt, `-p=-` makes "-" the prompt, and nothing reads stdin outside --input-format stream-json, which
  //   cannot pass through script's terminal (its input lines are capped and echoed). So the prompt goes in
  //   argv as -p=<prompt>, after Trimates' scrub and within MAX_ARGV_PROMPT. --mode plan analyses first and
  //   keeps it out of auto mode, which headless runs use when no mode is given; a
  //   tool that would need a yes is soft-denied in headless mode (seen: a command was denied, exit 0), and the
  //   deny rules in --settings refuse writes, commands and MCP in every mode (Google's permissions docs:
  //   deny > ask > allow). --print-timeout ends it on its own just before Trimates would.
  //   Never --dangerously-skip-permissions, --mode auto or --mode accept-edits.
  // Under script(1): 1.5.25 answered without a terminal too, but script keeps it on the path it was built for.
  agy: {
    id: 'agy',
    via: 'argv',
    fence: true,
    pty: true,
    // Without it agy prints its internal log in place of the answer (seen, 1.5.25). Only this folder: its
    // settings and MCP servers are in ~/.gemini/config, its instructions in ~/.gemini/GEMINI.md.
    state: ['.gemini/antigravity-cli'],
    // Without the Keychain it starts a new sign-in in the browser (seen, 1.5.25).
    ownSecrets: KEYCHAIN,
    args: ({ prompt, timeoutMs }) => [
      '--mode',
      'plan',
      '--print-timeout',
      `${Math.max(1, Math.floor(timeoutMs / 1000) - 2)}s`,
      '--settings',
      JSON.stringify({ permissions: { deny: ['write_file(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)', 'download_url(*)', 'execute_url(*)'] } }),
      // Not --disable-slash-commands: with it, agy says "--mode plan has no effect" (seen, 1.5.25), and plan
      // mode is what keeps it out of auto, its headless default. A prompt cannot start a slash command instead.
      `-p=${prompt.startsWith('/') ? `Question: ${prompt}` : prompt}`,
    ],
  },
};

// The longest prompt an agent may get in argv, well inside macOS's ARG_MAX of 1 MiB with the environment.
export const MAX_ARGV_PROMPT = 64 * 1024;
