import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const bin = new URL('../dist/cli.js', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const usage = 'usage: trimates [--continue] | trimates --version';

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe('trimates --version', () => {
  it('prints the package version and exits 0', () => {
    expect(run('--version')).toEqual({ code: 0, stdout: `trimates ${pkg.version}\n`, stderr: '' });
  });

  it('accepts -v', () => {
    expect(run('-v')).toEqual({ code: 0, stdout: `trimates ${pkg.version}\n`, stderr: '' });
  });

  it('loads no terminal UI code', () => {
    // Static imports only: the chat is loaded with a dynamic import when it starts.
    for (const file of ['cli.js', 'args.js', 'version.js']) {
      const source = readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8');
      expect(source).not.toMatch(/^import [^;]*from ['"](ink|react)/m);
    }
  });
});

describe('an invocation trimates does not accept', () => {
  for (const args of [['--nope'], ['--help'], ['--version', 'extra'], ['chat'], ['--continue', 'extra'], ['gallery']]) {
    it(`exits 64 for ${args.join(' ')}, with the usage line and nothing on stdout`, () => {
      const r = run(...args);
      expect(r.code).toBe(64);
      expect(r.stdout).toBe('');
      expect(r.stderr).toBe(`✗ trimates does not take ${args.join(' ')}\n  ${usage}\n`);
    });
  }
});

describe('trimates with no arguments', () => {
  it('refuses to start the chat without a terminal, with exit 64', () => {
    // spawnSync gives the child pipes, not a terminal.
    const r = run();
    expect(r.code).toBe(64);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/^✗ The chat needs a terminal\.\n {2}Run trimates in a terminal window/);
  });
});
