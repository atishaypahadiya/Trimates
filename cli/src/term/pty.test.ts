import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The real binary in a real pseudo-terminal: the only way to see the alternate screen and the
// terminal's modes come back. Needs python3, which macOS has.
const bin = new URL('../../dist/cli.js', import.meta.url).pathname;
const driver = new URL('../test/pty.py', import.meta.url).pathname;

const ENTER_ALT = '\x1b[?1049h';
const LEAVE_ALT = '\x1b[?1049l';
const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l';
const FOCUS_OFF = '\x1b[?1004l';
const AUTOWRAP_OFF = '\x1b[?7l';
const AUTOWRAP_ON = '\x1b[?7h';
const CLEAR_HOME = '\x1b[2J\x1b[H';

type Step = { send: string } | { wait: string; timeout?: number; new?: boolean } | { sleep: number } | { signal: string } | { resize: [number, number] };
type Result = { code: number | null; killed: boolean; timed_out: string | null; modes_restored: boolean; output: string };

// The model answers from its own process: the driver runs synchronously and would block a server in this one.
const MODEL = `
const chunk = { id: 'c', object: 'chat.completion.chunk', created: 0, model: 'qwen3:4b', choices: [{ index: 0, delta: { content: 'Four.' }, finish_reason: null }] };
const s = require('node:http').createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify(chunk) + '\\n\\ndata: [DONE]\\n\\n');
  });
});
s.listen(0, '127.0.0.1', () => console.log(s.address().port));
`;

let model: ChildProcess;
let home: string;
let folder: string;

beforeAll(async () => {
  model = spawn(process.execPath, ['-e', MODEL], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise<string>((resolve) => model.stdout!.once('data', (d: Buffer) => resolve(d.toString().trim())));
  home = mkdtempSync(join(tmpdir(), 'trimates-pty-'));
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-pty-folder-')));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ trustedFolders: [folder], brain: { kind: 'local', server: 'llama-server', url: `http://127.0.0.1:${port}`, model: 'qwen3:4b' } }));
});

afterAll(() => {
  model.kill();
  rmSync(home, { recursive: true, force: true });
  rmSync(folder, { recursive: true, force: true });
});

function run(steps: Step[], { args = [] as string[], dev = false } = {}): Result {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', TERM: 'xterm-256color', TRIMATES_HOME: home, HOME: home, LANG: 'en_US.UTF-8' };
  if (dev) env.TRIMATES_DEV = '1';
  const spec = { argv: [process.execPath, bin, ...args], env, cwd: folder, size: [80, 24], steps };
  const r = spawnSync('python3', ['-I', driver, JSON.stringify(spec)], { encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0) throw new Error(`the driver failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as Result;
}

const READY = { wait: 'for commands' };

const plain = (output: string) => output.replace(/\x1b\[[0-9;?<>]*[A-Za-z]/g, '');

// What is left on the normal screen after the alternate one closes.
const after = (output: string) => output.slice(output.lastIndexOf(LEAVE_ALT) + LEAVE_ALT.length);

function expectRestored(r: Result) {
  expect(r.timed_out).toBeNull();
  expect(r.killed).toBe(false);
  expect(r.output).toContain(ENTER_ALT);
  expect(r.output.lastIndexOf(LEAVE_ALT)).toBeGreaterThan(r.output.lastIndexOf(ENTER_ALT));
  expect(r.output).toContain(MOUSE_OFF);
  expect(r.output).toContain(FOCUS_OFF);
  expect(r.output.lastIndexOf(AUTOWRAP_ON)).toBeGreaterThan(r.output.indexOf(AUTOWRAP_OFF));
  expect(r.output.lastIndexOf('\x1b[?25h')).toBeGreaterThan(r.output.lastIndexOf('\x1b[?25l'));
  expect(r.modes_restored).toBe(true);
}

describe('the real terminal', { timeout: 40_000 }, () => {
  it('enters the alternate screen at launch, and leaves it on /exit with nothing printed for an empty session', () => {
    const r = run([READY, { send: '/exit' }, { sleep: 0.1 }, { send: '\r' }]);
    expectRestored(r);
    expect(r.code).toBe(0);
    expect(plain(after(r.output)).trim()).toBe('');
  });

  it('leaves on Ctrl+C twice, and prints the summary and how to resume', () => {
    const r = run([READY, { send: '2+2?' }, { sleep: 0.1 }, { send: '\r' }, { wait: 'Four\\.' }, { send: '\x03' }, { wait: 'press Ctrl\\+C again to exit' }, { send: '\x03' }]);
    expectRestored(r);
    expect(r.code).toBe(0);
    const tail = after(r.output);
    expect(tail).toMatch(/1 message with qwen3:4b · \d+s/);
    expect(tail).toContain('Resume with trimates --continue');
  });

  it('never prints the answers a terminal sends at launch, such as the focus report and kitty reply from VS Code', () => {
    // Answered the moment they are asked, as VS Code does; bytes sent before Trimates starts would be echoed by any program.
    const r = run([
      { wait: '\\x1b\\[\\?u' },
      { send: '\x1b[?0u' },
      { wait: '\\x1b\\[\\?1004h' },
      { send: '\x1b[I' },
      READY,
      { send: '\x1b[O' },
      { sleep: 0.1 },
      { send: '\x1b[I' },
      { sleep: 0.1 },
      { send: 'x' },
      { sleep: 0.3 },
      { send: '\x03' },
      { wait: 'press Ctrl\\+C again to exit' },
      { send: '\x03' },
    ]);
    expectRestored(r);
    expect(r.output).not.toContain('^[');
    expect(plain(r.output)).not.toMatch(/\[\?\d*u|\[[IO]/);
    const dots = r.output.indexOf('●');
    const row0 = plain(r.output.slice(Math.max(r.output.lastIndexOf('\n', dots) + 1, r.output.lastIndexOf(CLEAR_HOME, dots) + CLEAR_HOME.length), r.output.indexOf('\r\n', dots)));
    expect(row0).toMatch(/^ {2}d8888888 .*● ● ● +v0\.0\.1$/);
    expect(row0).toHaveLength(79);
    // Ink redraws only what changed: the last write at column 5, where the input starts, holds only the x.
    const input = r.output.slice(r.output.lastIndexOf('\x1b[5G'));
    expect(plain(input.slice(0, input.indexOf('\r\n'))).trim()).toBe('x');
    // Ink was told the terminal speaks the kitty protocol, and turns it off again on the way out.
    expect(r.output.indexOf('\x1b[<u')).toBeGreaterThan(r.output.indexOf('\x1b[>1u'));
  });

  it('reopens the last conversation in the folder with --continue', () => {
    const r = run([{ wait: 'Continuing the last conversation' }, { send: '/exit' }, { sleep: 0.1 }, { send: '\r' }], { args: ['--continue'] });
    expectRestored(r);
    expect(plain(r.output)).toContain('> 2+2?');
    expect(plain(r.output)).toContain('Four.');
    expect(after(r.output)).toContain('No new messages.');
  });

  it('restores the terminal on SIGTERM, still says how to resume, and exits as a signal would', () => {
    const r = run([READY, { send: 'again' }, { sleep: 0.1 }, { send: '\r' }, { wait: 'Four\\.' }, { signal: 'TERM' }]);
    expectRestored(r);
    expect(r.code).toBe(143);
    expect(after(r.output)).toContain('Resume with trimates --continue');
  });

  it('restores the terminal on a crash while drawing, logs the stack and exits 70', () => {
    const r = run([READY, { send: '/crash' }, { sleep: 0.1 }, { send: '\r' }], { dev: true });
    expectRestored(r);
    expect(r.code).toBe(70);
    const tail = after(r.output);
    expect(tail).toMatch(/✗.* Trimates stopped on an internal error: a crash asked for with \/crash\r?\n/);
    expect(tail).toMatch(/The details are in ~\/.*\.log\./);
    expect(tail).not.toMatch(/\n\s+at /);
    const logs = readdirSync(join(home, 'logs'));
    const log = join(home, 'logs', logs.at(-1)!);
    expect(readFileSync(log, 'utf8')).toMatch(/\n\s+at /);
    expect(statSync(log).mode & 0o777).toBe(0o600);
  });

  it('restores the terminal on a crash outside drawing, and exits 70', () => {
    const r = run([READY, { send: '/crash later' }, { sleep: 0.1 }, { send: '\r' }], { dev: true });
    expectRestored(r);
    expect(r.code).toBe(70);
    expect(after(r.output)).toContain('a crash asked for with /crash later');
  });

  it('keeps /crash for development: without TRIMATES_DEV it is not a command', () => {
    const r = run([READY, { send: '/crash' }, { sleep: 0.1 }, { send: '\r' }, { wait: 'Unknown command /crash' }, { send: '\x03' }, { sleep: 0.1 }, { send: '/exit' }, { sleep: 0.1 }, { send: '\r' }]);
    expectRestored(r);
    expect(r.code).toBe(0);
  });

  it('opens the gallery with TRIMATES_DEV=1, moves on the arrows and restores the terminal on Ctrl+C', () => {
    const r = run([{ wait: '1 of \\d+ · Header' }, { send: '\x1b[C' }, { wait: '2 of \\d+ · Input box' }, { send: '\x03' }], { args: ['gallery'], dev: true });
    expect(r.timed_out).toBeNull();
    expect(r.code).toBe(0);
    expect(r.output).toContain(ENTER_ALT);
    expect(r.output.lastIndexOf(LEAVE_ALT)).toBeGreaterThan(r.output.lastIndexOf(ENTER_ALT));
    expect(r.modes_restored).toBe(true);
  });
});
