import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The real binary in a real pseudo-terminal: the only way to see the alternate screen and the
// terminal's modes come back. Needs python3, which macOS has.
const bin = new URL('../../dist/cli.js', import.meta.url).pathname;
const driver = new URL('../test/pty.py', import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
const VERSION = version.replaceAll('.', '\\.');

const ENTER_ALT = '\x1b[?1049h';
const LEAVE_ALT = '\x1b[?1049l';
const MOUSE_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1006h';
const MOUSE_OFF = '\x1b[?1006l\x1b[?1002l\x1b[?1000l';
const FOCUS_OFF = '\x1b[?1004l';
const AUTOWRAP_OFF = '\x1b[?7l';
const AUTOWRAP_ON = '\x1b[?7h';
const CLEAR_HOME = '\x1b[2J\x1b[H';

type Step =
  | { send: string }
  | { wait: string; timeout?: number; new?: boolean }
  | { shows: string; timeout?: number }
  | { ready: true; timeout?: number }
  | { sleep: number }
  | { signal: string }
  | { resize: [number, number] };
type Result = { code: number | null; killed: boolean; failed: string | null; keys: { at: number; send: string }[]; modes_restored: boolean; output: string };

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

function run(steps: Step[], { args = [] as string[], dev = false, extraEnv = {} as Record<string, string>, pathFirst = '' } = {}): Result {
  const env: Record<string, string> = { PATH: `${pathFirst ? `${pathFirst}:` : ''}${process.env.PATH ?? ''}`, TERM: 'xterm-256color', TRIMATES_HOME: home, HOME: home, LANG: 'en_US.UTF-8', ...extraEnv };
  if (dev) env.TRIMATES_DEV = '1';
  const spec = { argv: [process.execPath, bin, ...args], env, cwd: folder, size: [80, 24], steps };
  // Past every budget the driver keeps, so the driver is the one to stop the program and say how far it got.
  const r = spawnSync('python3', ['-I', driver, JSON.stringify(spec)], { encoding: 'utf8', timeout: 80_000 });
  if (!r.stdout.trim()) throw new Error(`the driver failed: ${r.error?.message ?? ''} ${r.stderr}`);
  return JSON.parse(r.stdout) as Result;
}

// The input box is reading keys; a key sent sooner waits unread for the next one and lands with it.
const READY: Step = { ready: true };

// Text typed once the box reads keys, and on the screen before anything else is sent, so no later key
// lands in the same read or reaches a box that has not taken it yet.
const type = (text: string): Step[] => [READY, { send: text }, { shows: text.trim() }];
const enter = (text: string): Step[] => [...type(text), { send: '\r' }];

const plain = (output: string) => output.replace(/\x1b\[[0-9;?<>]*[A-Za-z]/g, '');

// What is left on the normal screen after the alternate one closes.
const after = (output: string) => output.slice(output.lastIndexOf(LEAVE_ALT) + LEAVE_ALT.length);

// On a step or an exit that never came, what the screen last showed is what tells why.
function expectFinished(r: Result) {
  const why = `${r.failed ?? 'the driver killed the program'}; the output ended with:\n${JSON.stringify(plain(r.output).slice(-1500))}`;
  expect(r.failed, why).toBeNull();
  expect(r.killed, why).toBe(false);
}

function expectRestored(r: Result) {
  expectFinished(r);
  expect(r.output).toContain(ENTER_ALT);
  expect(r.output.lastIndexOf(LEAVE_ALT)).toBeGreaterThan(r.output.lastIndexOf(ENTER_ALT));
  expect(r.output).toContain(MOUSE_OFF);
  expect(r.output).toContain(FOCUS_OFF);
  expect(r.output.lastIndexOf(AUTOWRAP_ON)).toBeGreaterThan(r.output.indexOf(AUTOWRAP_OFF));
  expect(r.output.lastIndexOf('\x1b[?25h')).toBeGreaterThan(r.output.lastIndexOf('\x1b[?25l'));
  expect(r.modes_restored).toBe(true);
}

describe('the real terminal', { timeout: 90_000 }, () => {
  it('enters the alternate screen at launch, and leaves it on /exit with nothing printed for an empty session', () => {
    const r = run(enter('/exit'));
    expectRestored(r);
    expect(r.code).toBe(0);
    expect(plain(after(r.output)).trim()).toBe('');
  });

  it('leaves on Ctrl+C twice, and prints the summary and how to resume', () => {
    const r = run([...enter('2+2?'), { wait: 'Four\\.' }, { send: '\x03' }, { wait: 'press Ctrl\\+C again to exit' }, { send: '\x03' }]);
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
      ...type('x'),
      { send: '\x03' },
      { wait: 'press Ctrl\\+C again to exit' },
      { send: '\x03' },
    ]);
    expectRestored(r);
    expect(r.output).not.toContain('^[');
    expect(plain(r.output)).not.toMatch(/\[\?\d*u|\[[IO]/);
    const dots = r.output.indexOf('●');
    const row0 = plain(r.output.slice(Math.max(r.output.lastIndexOf('\n', dots) + 1, r.output.lastIndexOf(CLEAR_HOME, dots) + CLEAR_HOME.length), r.output.indexOf('\r\n', dots)));
    expect(row0).toMatch(new RegExp(`^ {2}d8888888 .*● ● ● +v${VERSION}$`));
    expect(row0).toHaveLength(79);
    // Ink redraws only what changed: up to Ctrl+C, the last write at column 5, where the input starts, holds only
    // the x. Ctrl+C empties the box a render later, drawn there too or only in the last frame, as timing falls.
    const typed = r.output.slice(0, r.keys.find((k) => k.send === '\x03')!.at);
    const input = typed.slice(typed.lastIndexOf('\x1b[5G'));
    expect(plain(input.slice(0, input.indexOf('\r\n'))).trim()).toBe('x');
    // Ink was told the terminal speaks the kitty protocol, and turns it off again on the way out.
    expect(r.output.indexOf('\x1b[<u')).toBeGreaterThan(r.output.indexOf('\x1b[>1u'));
  });

  it('reopens the last conversation in the folder with --continue', () => {
    const r = run([{ wait: 'Continuing the last conversation' }, ...enter('/exit')], { args: ['--continue'] });
    expectRestored(r);
    expect(plain(r.output)).toContain('> 2+2?');
    expect(plain(r.output)).toContain('Four.');
    expect(after(r.output)).toContain('No new messages.');
  });

  it('restores the terminal on SIGTERM, still says how to resume, and exits as a signal would', () => {
    const r = run([...enter('again'), { wait: 'Four\\.' }, { signal: 'TERM' }]);
    expectRestored(r);
    expect(r.code).toBe(143);
    expect(after(r.output)).toContain('Resume with trimates --continue');
  });

  it('restores the terminal on a crash while drawing, logs the stack and exits 70', () => {
    const r = run(enter('/crash'), { dev: true });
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
    const r = run(enter('/crash later'), { dev: true });
    expectRestored(r);
    expect(r.code).toBe(70);
    expect(after(r.output)).toContain('a crash asked for with /crash later');
  });

  it('keeps /crash for development: without TRIMATES_DEV it is not a command', () => {
    const r = run([...enter('/crash'), { wait: 'Unknown command /crash' }, { send: '\x03' }, ...enter('/exit')]);
    expectRestored(r);
    expect(r.code).toBe(0);
  });

  it('keeps the keys typed right after Ctrl+C: /exit typed before the emptied box is drawn still leaves', () => {
    // Nothing waits for the screen between Ctrl+C and /exit: the box must take /exit, not empty it a render later.
    const r = run([...type('a half thought'), { send: '\x03' }, { send: '/exit' }, { shows: '/exit' }, { send: '\r' }]);
    expectRestored(r);
    expect(r.code).toBe(0);
  });

  it('copies a mouse selection on release through pbcopy and OSC 52, says so, and lets no mouse report into the input', () => {
    const bin = mkdtempSync(join(tmpdir(), 'trimates-pbcopy-'));
    const out = join(bin, 'copied.txt');
    writeFileSync(join(bin, 'pbcopy'), '#!/bin/sh\ncat > "$PBCOPY_OUT"\n', { mode: 0o755 });
    try {
      const r = run(
        [
          ...enter('what is two and two'),
          { wait: 'Four\\.' },
          // From the top-left corner to well below the last line, which ends the selection at the end of the reply.
          // The press comes in two pieces, a drag is cut right after its Escape with the rest later than an
          // Escape key waits, and the wheel turns once on the way.
          { send: '\x1b[<0;1;' },
          { sleep: 0.1 },
          { send: '1M' },
          { send: '\x1b' },
          { sleep: 0.08 },
          { send: '[<32;20;5M' },
          { send: '\x1b[<65;20;5M' },
          { send: '\x1b[<32;40;16M\x1b[<0;40;16m' },
          { wait: 'Copied \\d+ lines' },
          { wait: 'for commands', new: true, timeout: 5 },
          ...enter('/exit'),
        ],
        { extraEnv: { PBCOPY_OUT: out }, pathFirst: bin },
      );
      expectRestored(r);
      expect(r.code).toBe(0);
      expect(r.output).toContain(MOUSE_ON);
      const copied = readFileSync(out, 'utf8');
      expect(copied).toMatch(new RegExp(`v${VERSION}\n`));
      expect(copied.endsWith('\n\nwhat is two and two\n\nFour.')).toBe(true);
      expect(r.output).toContain(`\x1b]52;c;${Buffer.from(copied).toString('base64')}\x07`);
      // Nothing of a report was typed: /exit ran, and no piece of one was ever drawn.
      expect(plain(r.output)).not.toMatch(/\[<\d|\d+;\d+;\d+[Mm]/);
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it('turns the mouse off on the way out through Ctrl+C twice as well', () => {
    const r = run([READY, { send: '\x1b[<0;3;3M\x1b[<0;3;3m' }, { send: '\x03' }, { wait: 'press Ctrl\\+C again to exit' }, { send: '\x03' }]);
    expectRestored(r);
    expect(r.output.lastIndexOf(MOUSE_OFF)).toBeGreaterThan(r.output.lastIndexOf(MOUSE_ON));
  });

  it('opens the gallery with TRIMATES_DEV=1, moves on the arrows and restores the terminal on Ctrl+C', () => {
    const r = run([{ wait: '1 of \\d+ · Header' }, { send: '\x1b[C' }, { wait: '2 of \\d+ · Input box' }, { send: '\x03' }], { args: ['gallery'], dev: true });
    expectFinished(r);
    expect(r.code).toBe(0);
    expect(r.output).toContain(ENTER_ALT);
    expect(r.output.lastIndexOf(LEAVE_ALT)).toBeGreaterThan(r.output.lastIndexOf(ENTER_ALT));
    expect(r.modes_restored).toBe(true);
  });
});

// A model slow enough to type over: the first message gets a long reply in small pieces; any other is
// answered with what it said, so the screen shows what was really sent.
const SLOW_MODEL = `
const chunk = (content) => 'data: ' + JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'qwen3:4b', choices: [{ index: 0, delta: { content }, finish_reason: null }] }) + '\\n\\n';
const s = require('node:http').createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.method !== 'POST') return res.writeHead(404).end('{}');
    const last = JSON.parse(body).messages.at(-1);
    const text = (typeof last.content === 'string' ? last.content : last.content.map((p) => p.text ?? '').join('')).trim().split('\\n').at(-1);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (text !== 'first') return res.end(chunk('Got: ' + text) + 'data: [DONE]\\n\\n');
    let n = 0;
    const timer = setInterval(() => {
      if (++n > 60) {
        clearInterval(timer);
        return res.end(chunk(' END-OF-FIRST') + 'data: [DONE]\\n\\n');
      }
      res.write(chunk('tick '));
    }, 150);
    res.on('close', () => clearInterval(timer));
  });
});
s.listen(0, '127.0.0.1', () => console.log(s.address().port));
`;

describe('typing over a running reply, in the real terminal', { timeout: 90_000 }, () => {
  let slow: ChildProcess;
  let slowHome: string;

  beforeAll(async () => {
    slow = spawn(process.execPath, ['-e', SLOW_MODEL], { stdio: ['ignore', 'pipe', 'inherit'] });
    const port = await new Promise<string>((resolve) => slow.stdout!.once('data', (d: Buffer) => resolve(d.toString().trim())));
    slowHome = mkdtempSync(join(tmpdir(), 'trimates-pty-slow-'));
    writeFileSync(join(slowHome, 'config.json'), JSON.stringify({ trustedFolders: [folder], brain: { kind: 'local', server: 'llama-server', url: `http://127.0.0.1:${port}`, model: 'qwen3:4b' } }));
  });

  afterAll(() => {
    slow.kill();
    rmSync(slowHome, { recursive: true, force: true });
  });

  it('cycles the mode with shift+tab, queues a message, edits it with ↑, and sends it now with ctrl+x ctrl+s', () => {
    const r = run(
      [
        READY,
        { send: '\x1b[Z' },
        { wait: 'auto mode on' },
        ...enter('first'),
        // Ink writes only what changed, a word or the end of a line, so this is what shows the reply under way.
        { wait: 'tokens · writing' },
        ...enter('second'),
        { wait: 'Queued · ctrl\\+x ctrl\\+s to send now' },
        { send: '\x1b[A' },
        { shows: 'second' },
        ...enter(' edited'),
        { wait: 'second edited', new: true },
        { sleep: 0.2 },
        { send: '\x18' },
        { sleep: 0.1 },
        { send: '\x13' },
        { wait: 'Got: second edited' },
        { send: '\x03' },
        { wait: 'press Ctrl\\+C again to exit' },
        { send: '\x03' },
      ],
      { extraEnv: { TRIMATES_HOME: slowHome, HOME: slowHome } },
    );
    expectRestored(r);
    expect(r.code).toBe(0);
    const screen = plain(r.output);
    expect(screen).toContain('Interrupted');
    expect(screen).not.toContain('END-OF-FIRST');
    // The cursor block sat on the placeholder's first letter, in inverse video, rather than before it.
    expect(r.output).toMatch(/\x1b\[7m(?:\x1b\[[0-9;]*m)*A(?:\x1b\[[0-9;]*m)*sk Trimates/);
    expect(after(r.output)).toMatch(/2 messages with qwen3:4b/);
  });
});
