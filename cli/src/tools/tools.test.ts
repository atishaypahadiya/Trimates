import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ripgrep, setRipgrep } from './fs.js';
import { runTool } from './index.js';
import { BLOCKED, isSecret } from './paths.js';
import { forModel } from './truncate.js';
import type { ToolContext } from './types.js';

// A home folder of its own, with credentials where real ones live, and a project beside them.
let home: string;
let project: string;
// Built at run time, so no key-shaped text sits in the repository.
const FAKE_KEY = ['sk', 'proj', 'A'.repeat(12), 'b'.repeat(12)].join('-');

beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-tools-')));
  project = join(home, 'projects', 'shop');
  mkdirSync(join(home, '.ssh'), { recursive: true });
  writeFileSync(join(home, '.ssh', 'id_rsa'), 'PRIVATE KEY');
  mkdirSync(join(home, '.aws'), { recursive: true });
  writeFileSync(join(home, '.aws', 'credentials'), 'aws_secret_access_key = x');
  mkdirSync(join(project, 'src', 'deep'), { recursive: true });
  mkdirSync(join(project, 'node_modules', 'left-pad'), { recursive: true });
  mkdirSync(join(project, 'build-output'), { recursive: true });
  writeFileSync(join(project, 'node_modules', 'left-pad', 'index.js'), 'needle in node_modules\n');
  writeFileSync(join(project, '.gitignore'), 'build-output/\n*.log\n');
  writeFileSync(join(project, 'build-output', 'bundle.js'), 'needle in a build\n');
  writeFileSync(join(project, 'debug.log'), 'needle in a log\n');
  writeFileSync(join(project, '.env'), `OPENAI_API_KEY=${FAKE_KEY}\nneedle=1\n`);
  writeFileSync(join(project, 'PLAN.md'), '# Plan\n\nShip the needle.\n');
  writeFileSync(join(project, 'src', 'app.ts'), Array.from({ length: 400 }, (_, i) => `line ${i + 1}${i === 199 ? ' needle' : ''}`).join('\n') + '\n');
  writeFileSync(join(project, 'src', 'deep', 'util.ts'), 'export const needle = 1;\n');
  writeFileSync(join(project, 'notes.txt'), `the key is ${FAKE_KEY}\n`);
  writeFileSync(join(project, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
  symlinkSync(join(home, '.ssh', 'id_rsa'), join(project, 'harmless.txt'));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
afterEach(() => setRipgrep(undefined));

function context(cwd = project): ToolContext & { moved: string[] } {
  const moved: string[] = [];
  return { cwd, home, setCwd: (d) => moved.push(d), signal: new AbortController().signal, env: { PATH: process.env.PATH }, moved };
}
const run = (name: string, input: Record<string, unknown>, ctx = context()) => runTool({ id: 'c', name, input }, ctx);

describe('list_dir', () => {
  it('lists a folder with sizes, skips noise, and marks credential folders without opening them', async () => {
    const { outcome } = await run('list_dir', {});
    expect(outcome.verb).toBe('Listed');
    expect(outcome.target).toBe('~/projects/shop');
    expect(outcome.output).toContain('PLAN.md  25 B');
    expect(outcome.output).toContain('src/');
    expect(outcome.output).not.toContain('node_modules');
    const top = await run('list_dir', { path: '~' });
    expect(top.outcome.output).toMatch(/\.ssh\/ {2}\(credentials, not opened\)/);
    expect(top.outcome.output).not.toContain('id_rsa');
  });

  it('goes deeper when asked', async () => {
    const { outcome } = await run('list_dir', { depth: 3 });
    expect(outcome.output).toContain('    util.ts');
  });
});

describe('read_file', () => {
  it('reads 250 numbered lines at most and says how many the file has', async () => {
    const { outcome, forModel: sent } = await run('read_file', { path: 'src/app.ts' });
    expect(outcome.summary).toBe('lines 1–250 of 400');
    expect(sent).toContain('  1  line 1');
    expect(sent).toContain('250  line 250');
    expect(sent).not.toMatch(/^251  /m);
    expect(sent).toContain('[lines 1-250 of 400; ask for start_line 251 to read on]');
  });

  it('reads a range', async () => {
    const { outcome } = await run('read_file', { path: 'src/app.ts', start_line: 199, end_line: 201 });
    expect(outcome.detail).toEqual(['199  line 199', '200  line 200 needle', '201  line 201']);
    expect(outcome.summary).toBe('lines 199–201 of 400');
  });

  it('describes a binary file instead of sending its bytes', async () => {
    const { outcome } = await run('read_file', { path: 'logo.png' });
    expect(outcome.output).toBe('~/projects/shop/logo.png: PNG image, 12 B. Not text, so its contents are not shown.');
  });

  it('says plainly when the file is not there or is a folder', async () => {
    expect((await run('read_file', { path: 'nope.md' })).outcome).toMatchObject({ isError: true, summary: 'No such file: ~/projects/shop/nope.md' });
    expect((await run('read_file', { path: 'src' })).outcome.summary).toContain('is a folder');
  });
});

describe('glob_files and grep_text', () => {
  // Without rg on PATH, "with rg" would test the walk twice and pass whatever rg does, so it is skipped and
  // says so. CI installs rg.
  for (const rg of [true, false])
    describe.skipIf(rg && !ripgrep())(rg ? 'with rg' : 'without rg', () => {
      const prepare = () => setRipgrep(rg ? undefined : null);

      it('finds files by glob, following .gitignore and skipping noise and credentials', async () => {
        prepare();
        const { outcome } = await run('glob_files', { pattern: '*.ts' });
        expect(outcome.detail).toEqual(['src/app.ts', 'src/deep/util.ts']);
        const all = await run('glob_files', { pattern: '**/*' });
        expect(all.outcome.detail).not.toContain('.env');
        expect(all.outcome.detail).not.toContain('debug.log');
        expect(all.outcome.detail.some((f) => f.includes('node_modules') || f.includes('build-output'))).toBe(false);
      });

      it('searches text as file:line:snippet, never in credentials, ignored files or noise', async () => {
        prepare();
        const { outcome } = await run('grep_text', { query: 'needle' });
        expect(outcome.detail).toEqual(expect.arrayContaining(['PLAN.md:3:Ship the needle.', 'src/app.ts:200:line 200 needle', 'src/deep/util.ts:1:export const needle = 1;']));
        expect(outcome.detail).toHaveLength(3);
        const ts = await run('grep_text', { query: 'need(le)', regex: true, glob: '*.ts' });
        expect(ts.outcome.detail).toHaveLength(2);
      });

      // A glob of the model's own must not let a credential back in, and on APFS SERVER.PEM is a .pem file.
      it('never searches or lists a credential file, whatever glob is asked for and however its name is cased', async () => {
        prepare();
        mkdirSync(join(project, 'certs'), { recursive: true });
        writeFileSync(join(project, 'certs', 'server.pem'), 'needle PRIVATE KEY\n');
        writeFileSync(join(project, 'certs', 'SERVER2.PEM'), 'needle PRIVATE KEY\n');
        writeFileSync(join(project, 'ID_RSA'), 'needle PRIVATE KEY\n');
        try {
          for (const glob of ['*.pem', '*.PEM', '**/*', 'ID_RSA', '.env']) {
            const { outcome } = await run('grep_text', { query: 'needle', glob });
            expect(outcome.output, glob).not.toContain('PRIVATE KEY');
            expect(outcome.output, glob).not.toContain('needle=1');
          }
          for (const pattern of ['*.pem', '*.PEM', '**/*', 'ID_RSA']) {
            const { outcome } = await run('glob_files', { pattern });
            expect(outcome.detail.join('\n'), pattern).not.toMatch(/\.pem$|\.PEM$|ID_RSA/m);
          }
        } finally {
          rmSync(join(project, 'certs'), { recursive: true, force: true });
          rmSync(join(project, 'ID_RSA'), { force: true });
        }
      });

      it('searches from the home folder without ever entering a credential folder', async () => {
        prepare();
        const { outcome } = await run('grep_text', { query: 'PRIVATE', path: '~' });
        expect(outcome.output).not.toContain('PRIVATE KEY');
        const keys = await run('glob_files', { pattern: '*', path: '~' });
        expect(keys.outcome.detail.join('\n')).not.toMatch(/id_rsa|credentials/);
      });
    });

  it('caps what it returns', async () => {
    const { outcome } = await run('grep_text', { query: 'line', max_matches: 5 });
    expect(outcome.detail).toHaveLength(5);
    expect(outcome.output).toContain('[stopped at 5 matches');
  });
});

describe('set_workdir', () => {
  it('moves the working directory, and relative paths after it start there', async () => {
    const ctx = context();
    const { outcome } = await run('set_workdir', { path: 'src' }, ctx);
    expect(outcome.output).toBe('The working directory is now ~/projects/shop/src.');
    expect(ctx.moved).toEqual([join(project, 'src')]);
    expect((await run('set_workdir', { path: 'nowhere' }, ctx)).outcome.isError).toBe(true);
  });
});

describe('credentials', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['read_file', { path: '~/.ssh/id_rsa' }],
    ['read_file', { path: '../../.ssh/id_rsa' }],
    ['read_file', { path: '.env' }],
    ['read_file', { path: `${'../'.repeat(2)}.aws/credentials` }],
    ['read_file', { path: 'harmless.txt' }],
    ['list_dir', { path: '~/.ssh' }],
    ['grep_text', { query: 'x', path: '~/.aws' }],
    ['glob_files', { pattern: '*', path: '~/.ssh' }],
    ['set_workdir', { path: '~/.ssh' }],
    ['run_shell', { command: 'cat .env' }],
    ['run_shell', { command: 'rg . ~/.ssh' }],
    ['run_shell', { command: 'cat harmless.txt' }],
    ['run_shell', { command: 'cat .e*' }],
    ['run_shell', { command: "cat '.en'v" }],
    ['run_shell', { command: 'git show HEAD:.env' }],
    ['run_shell', { command: 'ls', cwd: '~/.ssh' }],
  ];
  for (const [name, input] of cases)
    it(`blocks ${name} ${JSON.stringify(input)}`, async () => {
      const { outcome, forModel: sent } = await run(name, input);
      expect(outcome).toMatchObject({ blocked: true, verb: 'Blocked', summary: 'Sensitive credential path', isError: true });
      expect(sent).toContain(BLOCKED);
      expect(sent).not.toMatch(/PRIVATE KEY|aws_secret|sk-proj/);
    });

  it('knows credentials by place and by name, and follows links', () => {
    expect(isSecret(join(home, '.ssh', 'config'), home)).toBe(true);
    expect(isSecret(join(project, 'server.pem'), home)).toBe(true);
    expect(isSecret(join(project, '.env.local'), home)).toBe(true);
    expect(isSecret(join(project, 'harmless.txt'), home)).toBe(true);
    expect(isSecret(join(project, 'PLAN.md'), home)).toBe(false);
  });

  it('scrubs a key out of an ordinary file before the model, the screen or a session sees it', async () => {
    for (const [name, input] of [
      ['read_file', { path: 'notes.txt' }],
      ['grep_text', { query: 'key is' }],
      ['run_shell', { command: 'cat notes.txt' }],
    ] as const) {
      const { outcome, forModel: sent } = await run(name, input);
      for (const text of [sent, outcome.output, ...outcome.detail]) expect(text).not.toContain(FAKE_KEY);
      expect(sent).toContain('[key]');
    }
  });
});

describe('what the model is sent', () => {
  it('keeps the head and the tail of a long output and says what was cut', () => {
    const text = Array.from({ length: 1000 }, (_, i) => `row ${i + 1}`).join('\n');
    const out = forModel(text);
    expect(out).toContain('row 1\n');
    expect(out).toContain('row 1000');
    expect(out).toMatch(/\[truncated \d+ lines; read specific line range if needed\]/);
    expect(out.split('\n').length).toBeLessThanOrEqual(301);
  });

  it('cuts by size too, and leaves short output alone', () => {
    expect(forModel('short')).toBe('short');
    const wide = Array.from({ length: 100 }, () => 'x'.repeat(500)).join('\n');
    expect(forModel(wide).length).toBeLessThan(13_000);
  });

  it('keeps more for Ctrl+O than for the model', async () => {
    const { outcome, forModel: sent } = await run('grep_text', { query: 'line', max_matches: 500 });
    expect(outcome.detail.length).toBe(400);
    expect(sent.length).toBeLessThan(outcome.output.length);
  });
});
