import { Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { type ReactNode, useState } from 'react';
import type { Job } from '../agent/background.js';
import type { Brain } from '../brain/brain.js';
import { PHASES, type ProvedFinding } from '../run/types.js';
import { type Entry, entryLines, stack } from './blocks.js';
import { ChatInput } from './chat.js';
import { COMMANDS } from './commands.js';
import { headerLines } from './header-lines.js';
import { LinesView } from './lines.js';
import { CommandPermission, Permission } from './permission.js';
import type { Run } from './runs.js';
import { Status } from './status.js';
import { contentWidth, MARGIN } from './theme.js';
import { TrustPrompt } from './trust.js';

// A brain that is never asked anything: the gallery shows the screens, not a conversation.
const BRAIN: Brain = {
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  stream: async function* () {},
  listModels: async () => [],
  withModel: () => BRAIN,
};

const REPLY = `**Kerckhoffs** found three ways in. The worst is in \`src/auth.ts\`:

- the login compares passwords as plain strings;
- there is no limit on attempts, so it can be guessed;
- the session id rides in the URL.

\`\`\`ts
// The fix: compare hashes in constant time.
const ok = await verify(user.hash, password);
if (!ok) return deny(429);
\`\`\`

Hand the fix to your agent, then let Kerckhoffs check it again.`;

const RUNS: Run[] = [
  { by: 'kerckhoffs', phase: 'proving', progress: '3 of 7', detail: ['copy of the app is up on the VM', 'proving SQL injection in email', 'proved: no limit on login attempts'] },
  { by: 'erlang', phase: 'ramping', progress: '400 users', detail: ['p95 220 ms at 300 users', 'p95 410 ms at 400 users'] },
  { by: 'itten', phase: 'judging', progress: '2 of 5 pages', detail: ['checkout: buttons fight for attention'], crossCheck: true },
];

const lines = (entries: Entry[], columns: number, expanded = false) => <LinesView lines={stack(entries.map((e) => entryLines(e, columns, expanded)))} />;

const noop = () => {};
const chatInput = (extra: Partial<Parameters<typeof ChatInput>[0]> = {}) => (
  <ChatInput brain={BRAIN} live={undefined} queued={[]} history={[]} commands={COMMANDS} onSubmit={noop} onCommand={() => true} onStop={noop} {...extra} />
);

const job = (id: string, label: string, status: Job['status'], seconds: number, exitCode: number | null = null): Job => {
  const now = Date.now();
  const ended = status === 'running' ? {} : { endedAt: now };
  return { id, label, command: label, cwd: '/Users/someone/projects/shop', pid: 0, pgid: 0, status, exitCode, startedAt: now - seconds * 1000, ...ended, reported: false };
};
const jobs = (): Job[] => [job('bg-1', 'pytest', 'running', 18), job('bg-2', 'npm run build', 'done', 12, 0), job('bg-3', 'npm run lint', 'failed', 19, 1)];

const ACTION: Entry = {
  kind: 'action',
  by: 'kerckhoffs',
  what: 'attacked /api/login',
  result: '3 findings',
  detail: ['SQL injection in the email field', 'No limit on login attempts', 'Session id in the URL'],
};

const RUN_PLAN: Entry = {
  kind: 'run-plan',
  plan: {
    id: 'k3f9a2',
    scope: 'src/checkout and src/cart',
    parts: [
      { inspector: 'kerckhoffs', branch: 'trimates/kerckhoffs/k3f9a2' },
      { inspector: 'itten', branch: 'trimates/itten/k3f9a2' },
      { inspector: 'erlang', branch: 'trimates/erlang/k3f9a2' },
    ],
    phases: PHASES,
  },
};

const NO_COPY = { state: 'couldnt-test', reason: 'no copy of the app could start, so nothing was tried against it' } as const;
const RUN_RESULT: Entry = {
  kind: 'run-result',
  parts: [
    {
      inspector: 'kerckhoffs',
      findings: [
        { inspector: 'kerckhoffs', rule: 'session-in-url', severity: 'medium', file: 'src/session.ts', line: 8, message: 'The session id rides in the URL', proof: NO_COPY },
        { inspector: 'kerckhoffs', rule: 'sql-injection', severity: 'high', file: 'src/auth.ts', line: 14, message: 'SQL injection in the email field', proof: NO_COPY },
        { inspector: 'kerckhoffs', rule: 'no-rate-limit', severity: 'high', file: 'src/auth.ts', line: 31, message: 'No limit on login attempts', proof: NO_COPY },
      ] satisfies ProvedFinding[],
    },
    { inspector: 'itten', findings: [], couldntTest: 'the dev server at localhost:3000 never answered' },
    {
      inspector: 'erlang',
      findings: [
        { inspector: 'erlang', rule: 'slow-orders', severity: 'medium', file: 'GET /orders', message: 'p95 410 ms at 400 users', proof: { state: 'proved' } },
        { inspector: 'erlang', rule: 'pool-exhausted', severity: 'low', file: 'src/db.ts', line: 3, message: 'The pool runs out of connections under load', proof: { state: 'couldnt-test', reason: 'the copy has one database connection' } },
      ],
      partial: 'the admin routes, which need a signed-in user',
    },
  ],
};

// Every piece of the shell with sample data, one per page. The snapshot tests draw these same pages.
export const PAGES: { name: string; render: (columns: number) => ReactNode }[] = [
  { name: 'Header', render: (c) => <LinesView lines={headerLines(c, '0.0.1', { where: 'Ollama', model: 'qwen3:4b', folder: '~/projects/trimates' })} /> },
  { name: 'Input box and hint line', render: () => chatInput() },
  { name: 'Your message and a reply in markdown', render: (c) => lines([{ kind: 'user', text: 'what did Kerckhoffs find?' }, { kind: 'assistant', text: REPLY }], c) },
  { name: 'Reasoning, collapsed', render: (c) => lines([{ kind: 'assistant', text: 'Four.', thinking: 'Two and two make four.', thoughtMs: 4000 }], c) },
  { name: 'Reasoning, opened with Ctrl+O', render: (c) => lines([{ kind: 'assistant', text: 'Four.', thinking: 'Two and two make four. The user wants only the number.', thoughtMs: 4000 }], c, true) },
  { name: 'Actions, one per inspector', render: (c) => lines([ACTION, { kind: 'action', by: 'erlang', what: 'ramped to 400 users', result: 'p95 410 ms', detail: [] }, { kind: 'action', by: 'itten', what: 'read 5 pages', result: '120 lines', detail: ['…'] }], c) },
  { name: 'An action, opened with Ctrl+O', render: (c) => lines([ACTION], c, true) },
  { name: 'A failed action', render: (c) => lines([{ kind: 'action', by: 'erlang', what: 'started k6', result: 'k6 is not installed. Install it with brew install k6.', detail: [], failed: true }], c) },
  {
    name: 'Diff',
    render: (c) =>
      lines(
        [
          {
            kind: 'diff',
            path: 'src/auth.ts',
            hunks: [
              { oldStart: 12, newStart: 12, lines: [{ type: ' ', text: 'const user = await find(email);' }, { type: '-', text: 'if (user.password == password) {' }, { type: '+', text: 'if (await verify(user.hash, password)) {' }, { type: '+', text: '  audit(user);' }, { type: '+', text: '  limit(email);' }] },
              { oldStart: 40, newStart: 42, lines: [{ type: ' ', text: 'return session(user);' }] },
            ],
          },
        ],
        c,
      ),
  },
  {
    name: 'Plan',
    render: (c) =>
      lines(
        [
          {
            kind: 'plan',
            items: [
              { text: 'Copy the app to a VM', state: 'done' },
              { text: 'Map the routes', state: 'done' },
              { text: 'Attack the login', state: 'current' },
              { text: 'Prove each finding', state: 'todo' },
              { text: 'Write the report', state: 'todo' },
            ],
          },
        ],
        c,
      ),
  },
  { name: 'Permission', render: () => <Permission question="Start a VM to attack a copy of the app?" detail="A Linux VM with 4 GB of memory; it stops when the run ends." onAnswer={noop} /> },
  { name: 'Parallel work under the input', render: () => chatInput({ runs: RUNS }) },
  {
    name: 'Working',
    render: () => (
      <Box flexDirection="column">
        <Status verb="Working" since={0} now={66_000} tokens={6_200} phase="thinking" effort="medium" tip="Press Ctrl+O to expand tool output" />
      </Box>
    ),
  },
  {
    name: 'Tool calls',
    render: (c) =>
      lines(
        [
          { kind: 'tool', verb: 'Listed', target: '~/projects/shop', summary: '12 entries', detail: [] },
          { kind: 'tool', verb: 'Read', target: '~/projects/shop/PLAN.md', summary: '94 lines', detail: [] },
          { kind: 'tool', verb: 'Blocked', target: '~/.ssh/id_rsa', summary: 'Sensitive credential path', detail: [], failed: true },
          { kind: 'tool', verb: 'Ran', target: 'git log --oneline -5 · ~/projects/shop', summary: 'exit 0 · 5 lines', detail: [] },
        ],
        c,
      ),
  },
  { name: 'Worked for', render: (c) => lines([{ kind: 'assistant', text: 'All seven findings are proved.' }, { kind: 'worked', ms: 73_000 }], c) },
  { name: 'A message queued while a reply runs', render: () => chatInput({ live: { text: 'Part', thinking: '', startedAt: Date.now(), tools: [], tokens: 1, last: 'text' }, queued: ['and check the signup page too'] }) },
  { name: 'Interrupted', render: (c) => lines([{ kind: 'user', text: 'attack every route' }, { kind: 'assistant', text: 'Starting with /api/login.' }, { kind: 'interrupted' }], c) },
  { name: 'Slash menu', render: () => chatInput({ load: { text: '/', seq: 1 } }) },
  { name: 'Unknown command', render: () => chatInput({ load: { text: '/foo', seq: 1, error: 'Unknown command /foo · try /help' } }) },
  { name: 'A big paste, collapsed', render: () => chatInput({ load: { text: Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n'), seq: 1 } }) },
  { name: 'Ctrl+C once', render: () => chatInput({ notice: 'press Ctrl+C again to exit' }) },
  { name: 'Error', render: (c) => lines([{ kind: 'error', text: '429 Rate limit reached for requests', hint: 'The provider is limiting requests or the account is out of credit. Wait, or check the account.' }], c) },
  { name: 'Status', render: (c) => lines([{ kind: 'info', rows: [['Model', 'claude-opus-5-5'], ['Runs on', 'Anthropic'], ['Folder', '/Users/someone/projects/shop'], ['Agent', 'none yet: coding agents come next'], ['Conversation', '3 messages']] }], c) },
  { name: 'Trust', render: () => <TrustPrompt folder="/Users/someone/projects/shop" onAnswer={noop} /> },
  { name: 'Asking to run a command', render: () => <CommandPermission request={{ command: 'npm install zod', cwd: '~/projects/shop', reason: 'To add the validation library.', tier: 2, prefix: 'npm install' }} onAnswer={noop} /> },
  { name: 'A dangerous command', render: () => <CommandPermission request={{ command: 'rm -rf dist node_modules', cwd: '~/projects/shop', tier: 3, why: 'deletes files recursively without asking' }} onAnswer={noop} /> },
  { name: 'Background shells', render: () => chatInput({ jobs: { list: jobs(), frame: 0, tail: () => [], viewRows: 10, onStop: noop } }) },
  {
    name: 'A ! command',
    render: (c) =>
      lines(
        [
          { kind: 'shell', command: 'git status --short', output: [' M src/auth.ts', '?? src/rate-limit.ts'], code: 0, ms: 80 },
          { kind: 'shell', command: 'npm test', output: ['FAIL src/auth.test.ts', '  login › rejects a wrong password'], code: 1, ms: 4200 },
          { kind: 'shell', command: 'cd src', output: [], code: 0, ms: 0, note: 'Working directory: ~/projects/shop/src' },
        ],
        c,
      ),
  },
  { name: "A run's plan", render: (c) => lines([RUN_PLAN], c) },
  { name: "A run's result", render: (c) => lines([RUN_RESULT], c) },
  { name: "A run's result, opened with Ctrl+O", render: (c) => lines([RUN_RESULT], c, true) },
];

export function Page({ index, columns }: { index: number; columns: number }) {
  const page = PAGES[index]!;
  return (
    <Box flexDirection="column" paddingLeft={MARGIN.left} paddingRight={MARGIN.right}>
      <Text dimColor wrap="truncate-end">{`${index + 1} of ${PAGES.length} · ${page.name}`}</Text>
      <Text> </Text>
      {page.render(contentWidth(columns))}
    </Box>
  );
}

export function Gallery() {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [index, setIndex] = useState(0);
  useInput((input, key) => {
    if (key.rightArrow) setIndex((i) => (i + 1) % PAGES.length);
    else if (key.leftArrow) setIndex((i) => (i - 1 + PAGES.length) % PAGES.length);
    else if (key.ctrl && input === 'c') exit();
  });
  return (
    <Box flexDirection="column" width={columns} height={rows}>
      <Box flexDirection="column" flexGrow={1} overflow="hidden">
        <Page key={index} index={index} columns={columns} />
      </Box>
      <Box paddingLeft={MARGIN.left}>
        <Text dimColor>← → to move between components · ctrl+c to quit</Text>
      </Box>
    </Box>
  );
}
