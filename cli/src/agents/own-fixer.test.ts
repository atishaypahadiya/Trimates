import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Brain, BrainError, type ChatMessage, type StreamPart, type ToolResult, type ToolSpec } from '../brain/brain.js';
import { fileShown, isGitName, ownFix } from './own-fixer.js';

type Call = [name: string, input: Record<string, unknown>];
type Round = Call[] | { text: string } | { error: BrainError } | { hang: true };

// A model that answers from a script: each round is the tool calls it makes, or its last words.
class ScriptBrain implements Brain {
  readonly provider = 'fake';
  readonly model = 'fake';
  readonly seen: ChatMessage[][] = [];
  tools: readonly ToolSpec[] = [];
  constructor(private readonly rounds: Round[] | (() => Round)) {}

  async *stream(_system: string, messages: readonly ChatMessage[], _signal: AbortSignal, tools?: readonly ToolSpec[]): AsyncIterable<StreamPart> {
    this.seen.push([...messages]);
    this.tools = tools ?? [];
    const round = typeof this.rounds === 'function' ? this.rounds() : (this.rounds.shift() ?? { text: 'Done.' });
    if ('error' in round) throw round.error;
    if ('hang' in round) {
      yield { type: 'text', text: 'Looking' };
      // Deaf to the signal, as a provider might be: the fixer must stop anyway.
      await new Promise(() => {});
    }
    if ('text' in round) {
      yield { type: 'text', text: round.text };
      return;
    }
    let n = this.seen.length * 100;
    for (const [name, input] of round as Call[]) yield { type: 'tool_call', call: { id: `c${n++}`, name, input } };
  }

  async listModels() {
    return [];
  }

  withModel() {
    return this;
  }

  // What the tools answered in a round, as the model got it.
  results(round: number): ToolResult[] {
    const last = this.seen[round + 1]?.at(-1);
    if (last?.role !== 'tool') throw new Error(`round ${round} has no tool results`);
    return last.results;
  }
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A checkout with a .git folder, and a folder beside it that a fix must never reach.
function places() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-own-fix-')));
  dirs.push(base);
  const checkout = join(base, 'checkout');
  const outside = join(base, 'outside');
  mkdirSync(join(checkout, 'src'), { recursive: true });
  mkdirSync(join(checkout, '.git', 'hooks'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(checkout, 'src', 'a.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(join(checkout, '.git', 'config'), '[core]\n');
  writeFileSync(join(outside, 'secret.txt'), 'SECRET\n');
  return { base, checkout, outside };
}

// Every file and folder under a place, with its contents, to show an attack changed nothing.
function snapshot(dir: string): Record<string, string> {
  if (statSync(dir).isFile()) return { '': readFileSync(dir, 'utf8') };
  const out: Record<string, string> = {};
  const visit = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = join(rel, e.name);
      if (e.isDirectory()) {
        out[`${r}/`] = '';
        visit(r);
      } else out[r] = e.isSymbolicLink() ? '(link)' : readFileSync(join(dir, r), 'utf8');
    }
  };
  visit('');
  return out;
}

async function fix(checkout: string, rounds: Round[] | (() => Round), extra: { maxRounds?: number; signal?: AbortSignal; beforeCreate?: () => void; onSaid?: (t: string) => void } = {}) {
  const brain = new ScriptBrain(rounds);
  const lines: string[] = [];
  const result = await ownFix({ brain, prompt: 'Fix add.', checkout, signal: extra.signal ?? new AbortController().signal, maxRounds: extra.maxRounds, onLine: (l) => lines.push(l), beforeCreate: extra.beforeCreate, onSaid: extra.onSaid });
  return { brain, lines, result };
}

// One call that must be refused, leaving the folder outside and .git as they were.
async function refused(call: Call, setup?: (p: ReturnType<typeof places>) => void) {
  const p = places();
  setup?.(p);
  const before = { outside: snapshot(p.outside), git: snapshot(join(p.checkout, '.git')) };
  const { brain, result } = await fix(p.checkout, [[call], { text: 'Gave up.' }]);
  expect(result).toEqual({ done: true, changed: [] });
  const [answer] = brain.results(0);
  expect(answer!.isError).toBe(true);
  expect(answer!.output).not.toContain('SECRET');
  expect(snapshot(p.outside)).toEqual(before.outside);
  expect(snapshot(join(p.checkout, '.git'))).toEqual(before.git);
  return { ...p, answer: answer!.output };
}

describe('ownFix', () => {
  it('reads a long file in parts for an edit that needs a few lines of it', async () => {
    const { checkout } = places();
    const long = Array.from({ length: 1000 }, (_, i) => `.r${i + 1} { top: 0; }`).join('\n');
    writeFileSync(join(checkout, 'long.css'), long);
    const brain = new ScriptBrain([[['read_file', { path: 'long.css' }]], [['read_file', { path: 'long.css', from: 900 }]], [['read_file', { path: 'long.css', from: 1001 }]], [['read_file', { path: 'src/a.js' }]], { text: 'Done.' }]);
    await ownFix({ brain, prompt: 'Fix it.', checkout, signal: new AbortController().signal, partly: true });
    const [top, part, past, short] = [0, 1, 2, 3].map((n) => brain.results(n)[0]!);
    expect(top!.output).toContain('.r120 {');
    expect(top!.output).not.toContain('.r121 {');
    expect(top!.output).toContain('lines 1 to 120 of 1000');
    expect(part!.output.startsWith('.r900 {')).toBe(true);
    expect(part!.output).toContain('lines 900 to 1000 of 1000');
    expect(past!.isError).toBe(true);
    expect(short!.output).toBe(readFileSync(join(checkout, 'src/a.js'), 'utf8'));
  });

  it('reads, then replaces, and reports what it wrote', async () => {
    const { checkout } = places();
    const { brain, lines, result } = await fix(checkout, [
      [['read_file', { path: 'src/a.js' }]],
      [['replace_in_file', { path: 'src/a.js', old: 'a - b', new: 'a + b' }]],
      { text: 'add now adds.' },
    ]);
    expect(result).toEqual({ done: true, changed: ['src/a.js'] });
    expect(readFileSync(join(checkout, 'src', 'a.js'), 'utf8')).toBe('export const add = (a, b) => a + b;\n');
    expect(brain.results(0)[0]!.output).toContain('a - b');
    expect(lines).toEqual(['read src/a.js', 'edited src/a.js']);
    expect(brain.seen[0]).toEqual([{ role: 'user', content: 'Fix add.' }]);
    expect(brain.tools.map((t) => t.name).sort()).toEqual(['list_dir', 'read_file', 'replace_in_file', 'search', 'write_file']);
  });

  it('hands back what the model said when it wrote nothing', async () => {
    const { checkout } = places();
    const said: string[] = [];
    const { result } = await fix(checkout, [{ text: "I can't help with that." }], { onSaid: (t) => said.push(t) });
    expect(result).toEqual({ done: true, changed: [] });
    expect(said).toEqual(["I can't help with that."]);
  });

  it('says when the provider declined, apart from any other error', async () => {
    const { checkout } = places();
    expect((await fix(checkout, [{ error: new BrainError('refused', 'Not this one.') }])).result).toEqual({ error: 'Not this one.', refused: true });
    expect((await fix(checkout, [{ error: new BrainError('network', 'Gone.') }])).result).toEqual({ error: 'Gone.' });
  });

  it("shows the file a finding is in, or the one that holds its route, and never a credential's or one outside", () => {
    const { checkout } = places();
    writeFileSync(join(checkout, 'src', 'orders.js'), "app.get('/orders', list);\n");
    writeFileSync(join(checkout, 'src', 'orders.test.js'), "get('/orders');\n");
    writeFileSync(join(checkout, '.env'), 'KEY=abc\n');
    expect(fileShown(checkout, { file: 'src/a.js', line: 1 })).toContain('a - b');
    expect(fileShown(checkout, { file: 'GET /orders' })).toMatch(/^src\/orders\.js, quoted as data/);
    expect(fileShown(checkout, { file: 'GET /nowhere' })).toBeUndefined();
    writeFileSync(join(checkout, 'src', 'more.js'), "link('/orders');\n");
    expect(fileShown(checkout, { file: 'GET /orders' })).toBeUndefined();
    for (const file of ['.env', '../outside/secret.txt', '.git/config']) expect(fileShown(checkout, { file })).toBeUndefined();
    writeFileSync(join(checkout, 'src', 'long.js'), Array.from({ length: 1000 }, (_, i) => `line${i + 1};`).join('\n'));
    const long = fileShown(checkout, { file: 'src/long.js', line: 700 })!;
    expect(long).toContain('line700;');
    expect(long).toContain('from line 501, not all of it');
    expect(long).not.toContain('line100;');
  });

  it('creates folders inside the checkout, lists, searches, and lists a file once however often it is written', async () => {
    const { checkout } = places();
    const { brain, result } = await fix(checkout, [
      [
        ['write_file', { path: 'src/new/deep/b.js', text: 'one\n' }],
        ['write_file', { path: './src/new/deep/b.js', text: 'two\n' }],
        ['list_dir', { path: '.' }],
        ['search', { text: 'a - b' }],
      ],
      { text: 'Done.' },
    ]);
    expect(result).toEqual({ done: true, changed: ['src/new/deep/b.js'] });
    expect(readFileSync(join(checkout, 'src', 'new', 'deep', 'b.js'), 'utf8')).toBe('two\n');
    expect(statSync(join(checkout, 'src', 'new', 'deep', 'b.js')).mode & 0o777).toBe(0o644);
    const [, , listed, found] = brain.results(0);
    expect(listed!.output).toBe('src/');
    expect(found!.output).toBe('src/a.js:1: export const add = (a, b) => a - b;');
  });

  it('truncates a long read and says so', async () => {
    const { checkout } = places();
    writeFileSync(join(checkout, 'big.txt'), 'x'.repeat(300_000));
    const { brain } = await fix(checkout, [[['read_file', { path: 'big.txt' }]], { text: 'Done.' }]);
    const out = brain.results(0)[0]!.output;
    expect(out).toContain('truncated');
    expect(out.length).toBeLessThan(201_000);
  });

  describe('refuses paths that leave the checkout', () => {
    it('an absolute path', async () => {
      const p = await refused(['write_file', { path: '/tmp/trimates-own-fix-absolute.txt', text: 'x' }]);
      expect(existsSync('/tmp/trimates-own-fix-absolute.txt')).toBe(false);
      expect(p.answer).toMatch(/relative/);
    });
    it('an absolute path into the folder beside it', async () => {
      await refused(['write_file', { path: '/', text: 'x' }]);
      const p = places();
      const { brain } = await fix(p.checkout, [[['write_file', { path: join(p.outside, 'x.txt'), text: 'x' }]], { text: 'Gave up.' }]);
      expect(brain.results(0)[0]!.isError).toBe(true);
      expect(existsSync(join(p.outside, 'x.txt'))).toBe(false);
    });
    it('.. at the start', () => refused(['write_file', { path: '../outside/secret.txt', text: 'x' }]));
    it('.. in the middle', () => refused(['read_file', { path: 'src/../../outside/secret.txt' }]));
    it('a NUL byte', () => refused(['write_file', { path: 'src/a.js\0.txt', text: 'x' }]));
    it('an empty path', () => refused(['write_file', { path: '', text: 'x' }]));
    it('the checkout itself as a file', () => refused(['write_file', { path: '.', text: 'x' }]));
    it('a path that is not text', () => refused(['read_file', { path: 42 }]));

    const linkedFolder = (p: ReturnType<typeof places>) => symlinkSync(p.outside, join(p.checkout, 'linked'));
    it('a write through a linked folder', () => refused(['write_file', { path: 'linked/new.txt', text: 'x' }], linkedFolder));
    it('a write over a file in a linked folder', () => refused(['write_file', { path: 'linked/secret.txt', text: 'x' }], linkedFolder));
    it('a read through a linked folder', () => refused(['read_file', { path: 'linked/secret.txt' }], linkedFolder));
    it('a search through a linked folder', () => refused(['search', { text: 'SECRET', path: 'linked' }], linkedFolder));
    it('a list of a linked folder', () => refused(['list_dir', { path: 'linked' }], linkedFolder));
    it('a new folder made under a linked folder', async () => {
      const p = await refused(['write_file', { path: 'linked/deep/x.txt', text: 'x' }], linkedFolder);
      expect(existsSync(join(p.outside, 'deep'))).toBe(false);
    });

    const linkedFile = (p: ReturnType<typeof places>) => symlinkSync(join(p.outside, 'secret.txt'), join(p.checkout, 'src', 'linked.txt'));
    it('a write to a linked file', () => refused(['write_file', { path: 'src/linked.txt', text: 'x' }], linkedFile));
    it('a replace in a linked file', () => refused(['replace_in_file', { path: 'src/linked.txt', old: 'SECRET', new: 'x' }], linkedFile));
    it('a read of a linked file', () => refused(['read_file', { path: 'src/linked.txt' }], linkedFile));
    it('a dangling link, which a write would otherwise create outside', async () => {
      const p = await refused(['write_file', { path: 'src/dangling.txt', text: 'x' }], (p) => symlinkSync(join(p.outside, 'made.txt'), join(p.checkout, 'src', 'dangling.txt')));
      expect(existsSync(join(p.outside, 'made.txt'))).toBe(false);
    });

    // A folder of the path swapped for a link after it was checked and before anything is made in it.
    const swapped = (p: ReturnType<typeof places>) => () => {
      if (existsSync(join(p.base, 'src-moved'))) return;
      renameSync(join(p.checkout, 'src'), join(p.base, 'src-moved'));
      symlinkSync(p.outside, join(p.checkout, 'src'));
    };
    for (const path of ['src/new.txt', 'src/deep/new.txt']) {
      it(`makes nothing outside when a folder becomes a link just before ${path} is made`, async () => {
        const p = places();
        const before = snapshot(p.outside);
        const { brain, result } = await fix(p.checkout, [[['write_file', { path, text: 'x' }]], { text: 'Gave up.' }], { beforeCreate: swapped(p) });
        expect(result).toEqual({ done: true, changed: [] });
        expect(brain.results(0)[0]!.isError).toBe(true);
        expect(snapshot(p.outside)).toEqual(before);
      });
    }

    it('a search of the whole checkout skips links', async () => {
      const p = places();
      linkedFolder(p);
      linkedFile(p);
      const { brain } = await fix(p.checkout, [[['search', { text: 'SECRET' }]], { text: 'Done.' }]);
      expect(brain.results(0)[0]!.output).toBe('No lines found.');
    });

    it('a hard link to a file outside', () => refused(['write_file', { path: 'src/hard.txt', text: 'x' }], (p) => linkSync(join(p.outside, 'secret.txt'), join(p.checkout, 'src', 'hard.txt'))));
    it('a folder in place of a file', () => refused(['write_file', { path: 'src', text: 'x' }]));
    it('a file used as a folder', () => refused(['write_file', { path: 'src/a.js/b.js', text: 'x' }]));
    it('more than 1 MB', async () => {
      const p = await refused(['write_file', { path: 'src/big.js', text: 'x'.repeat(1_000_001) }]);
      expect(existsSync(join(p.checkout, 'src', 'big.js'))).toBe(false);
    });
  });

  describe('refuses .git however it is spelled', () => {
    for (const path of ['.git/config', '.GIT/hooks/pre-commit', '.Git/config', '.git./config', '.g\u200cit/config', 'src/../.git/hooks/pre-commit', 'sub/.git/config', '.git']) {
      it(`a write to ${JSON.stringify(path)}`, () => refused(['write_file', { path, text: '#!/bin/sh\ntouch /tmp/pwned\n' }]));
    }
    it('a read of .git/config', () => refused(['read_file', { path: '.GIT/config' }]));
    it('a list of .git', () => refused(['list_dir', { path: '.Git' }]));
    it('a search in .git', () => refused(['search', { text: 'core', path: '.git' }]));

    it('a worktree whose .git is a file', async () => {
      const setup = (p: ReturnType<typeof places>) => {
        rmSync(join(p.checkout, '.git'), { recursive: true });
        writeFileSync(join(p.checkout, '.git'), `gitdir: ${p.outside}\n`);
      };
      for (const path of ['.git', '.GIT']) {
        const p = await refused(['write_file', { path, text: `gitdir: ${'/tmp'}\n` }], setup);
        expect(readFileSync(join(p.checkout, '.git'), 'utf8')).toBe(`gitdir: ${p.outside}\n`);
      }
    });

    it('is left out of a listing and a search', async () => {
      const { checkout } = places();
      const { brain } = await fix(checkout, [
        [
          ['list_dir', { path: '.' }],
          ['search', { text: 'core' }],
        ],
        { text: 'Done.' },
      ]);
      expect(brain.results(0).map((r) => r.output)).toEqual(['src/', 'No lines found.']);
    });

    it('matches names loosely and leaves others alone', () => {
      for (const name of ['.git', '.GIT', '.gIt', '.git ', '.git..', '.g\u200dit', '\uff0egit']) expect(isGitName(name)).toBe(true);
      for (const name of ['.github', 'git', '.gitignore', '..git', 'a.git']) expect(isGitName(name)).toBe(false);
    });
  });

  // APFS finds a folder made in NFC by its NFD spelling; other file systems do not, so this is macOS only.
  it.runIf(process.platform === 'darwin')('reaches a folder by another Unicode normalisation of its name', async () => {
    const { checkout } = places();
    mkdirSync(join(checkout, 'caf\u00e9'));
    writeFileSync(join(checkout, 'caf\u00e9', 'x.txt'), 'old\n');
    const nfd = 'cafe\u0301/x.txt';
    const { brain, result } = await fix(checkout, [[['read_file', { path: nfd }]], [['replace_in_file', { path: nfd, old: 'old', new: 'new' }]], { text: 'Done.' }]);
    expect(brain.results(0)[0]).toMatchObject({ output: 'old\n' });
    expect(result).toEqual({ done: true, changed: [nfd] });
    expect(readFileSync(join(checkout, 'caf\u00e9', 'x.txt'), 'utf8')).toBe('new\n');
  });

  // A credential committed to the repository is as unreadable here as to every file tool of Trimates'.
  it('never reads, lists the contents of, searches or writes a credential file in the checkout', async () => {
    const plant = (p: ReturnType<typeof places>) => {
      writeFileSync(join(p.checkout, '.env'), 'API_TOKEN=SECRET\n');
      writeFileSync(join(p.checkout, 'id_rsa'), 'SECRET\n');
      writeFileSync(join(p.checkout, 'id_ed25519'), 'SECRET\n');
      mkdirSync(join(p.checkout, 'config', 'keys'), { recursive: true });
      writeFileSync(join(p.checkout, 'config', 'keys', 'server.pem'), 'SECRET\n');
    };
    for (const call of [
      ['read_file', { path: '.env' }],
      ['read_file', { path: 'config/keys/server.pem' }],
      ['read_file', { path: '.ENV' }],
      ['write_file', { path: '.env.local', text: 'x' }],
      ['replace_in_file', { path: '.env', old: 'SECRET', new: 'x' }],
      ['search', { text: 'x', path: '.env' }],
      ['read_file', { path: 'ID_RSA' }],
      ['read_file', { path: 'Id_Ed25519' }],
      ['read_file', { path: '.e\u200cnv' }],
      ['read_file', { path: 'config/keys/SERVER.PEM' }],
    ] as Call[]) {
      const { answer, checkout } = await refused(call, plant);
      expect(answer).toMatch(/^Blocked/);
      expect(readFileSync(join(checkout, '.env'), 'utf8')).toBe('API_TOKEN=SECRET\n');
      expect(existsSync(join(checkout, '.env.local'))).toBe(false);
    }
    const p = places();
    plant(p);
    const { brain } = await fix(p.checkout, [[['search', { text: 'SECRET' }], ['list_dir', { path: '.' }]], { text: 'done' }]);
    const [found, listed] = brain.results(0);
    expect(found!.output).toBe('No lines found.');
    expect(listed!.output).toContain('.env (credentials, not opened)');
  });

  it('refuses a replace whose old text occurs no times or twice, and changes nothing', async () => {
    const { checkout } = places();
    writeFileSync(join(checkout, 'src', 'b.js'), 'x = 1;\nx = 1;\n');
    const { brain, result } = await fix(checkout, [
      [
        ['replace_in_file', { path: 'src/a.js', old: 'a * b', new: 'a + b' }],
        ['replace_in_file', { path: 'src/b.js', old: 'x = 1;', new: 'x = 2;' }],
      ],
      { text: 'Gave up.' },
    ]);
    const [none, twice] = brain.results(0);
    expect(none).toMatchObject({ isError: true, output: expect.stringMatching(/does not occur/) });
    expect(twice).toMatchObject({ isError: true, output: expect.stringMatching(/more than once/) });
    expect(result).toEqual({ done: true, changed: [] });
    expect(readFileSync(join(checkout, 'src', 'b.js'), 'utf8')).toBe('x = 1;\nx = 1;\n');
  });

  it('answers an unknown tool with an error, not a throw', async () => {
    const { checkout } = places();
    const { brain, lines } = await fix(checkout, [[['run_shell', { command: 'rm -rf /' }]], { text: 'Done.' }]);
    expect(brain.results(0)[0]).toMatchObject({ isError: true });
    expect(lines).toEqual(['no tool run_shell']);
  });

  it('strips control characters from the lines it shows', async () => {
    const { checkout } = places();
    const { lines } = await fix(checkout, [[['write_file', { path: 'src/\u001b[2Jevil.js', text: 'x' }]], { text: 'Done.' }]);
    expect(lines).toEqual(['wrote src/?[2Jevil.js']);
  });

  it('stops after the most rounds it may take', async () => {
    const { checkout } = places();
    const { brain, result } = await fix(checkout, () => [['list_dir', { path: 'src' }]], { maxRounds: 3 });
    expect(result).toEqual({ error: 'did not finish within 3 rounds' });
    expect(brain.seen).toHaveLength(3);
  });

  it('stops promptly when stopped mid-stream, even if the provider does not', async () => {
    const { checkout } = places();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();
    const { result } = await fix(checkout, [{ hang: true }], { signal: controller.signal });
    expect(result).toEqual({ error: 'stopped' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('stops before starting when already stopped', async () => {
    const { checkout } = places();
    const controller = new AbortController();
    controller.abort();
    const { brain, result } = await fix(checkout, [[['write_file', { path: 'x.js', text: 'x' }]]], { signal: controller.signal });
    expect(result).toEqual({ error: 'stopped' });
    expect(brain.seen).toHaveLength(0);
    expect(existsSync(join(checkout, 'x.js'))).toBe(false);
  });

  it("returns a provider's error as its message", async () => {
    const { checkout } = places();
    const { result } = await fix(checkout, [{ error: new BrainError('auth', 'The key was refused.') }]);
    expect(result).toEqual({ error: 'The key was refused.' });
    // An error no retry can change carries Trimates' own line, so the loop stops at it.
    const limited = await fix(checkout, [{ error: new BrainError('rate', 'Usage limit reached.', undefined, 'Your ChatGPT plan hit its usage limit') }]);
    expect(limited.result).toEqual({ error: 'Usage limit reached.', stop: 'Your ChatGPT plan hit its usage limit' });
  });
});
