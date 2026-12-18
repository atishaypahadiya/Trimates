import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeAgents } from '../test/fake-agents.js';
import { detectAgents, onPath, parseVersion } from './detect.js';
import { agentEnv } from './env.js';

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-agents-')));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('finding the coding agents', () => {
  it('finds each agent on PATH with its version, and says which are missing', async () => {
    const fakes = fakeAgents(temp(), { claude: { version: '2.1.352 (Claude Code)' }, agy: { version: '1.5.25' }, codex: { version: 'codex-cli 0.99.0' } });
    const found = await detectAgents({ PATH: fakes.path });
    expect(found).toEqual([
      { id: 'claude', status: 'found', path: expect.stringMatching(/\/claude$/), version: '2.1.352' },
      { id: 'codex', status: 'found', path: expect.stringMatching(/\/codex$/), version: '0.99.0' },
      { id: 'grok', status: 'missing' },
      { id: 'agy', status: 'found', path: expect.stringMatching(/\/agy$/), version: '1.5.25' },
    ]);
  });

  it('gives up on one that never answers, in time, all at once, and leaves nothing running', async () => {
    const fakes = fakeAgents(temp(), { claude: { version: 'hang' }, codex: { version: 'hang' }, grok: { version: 'hang' }, agy: { version: '1.5.25' } });
    const started = Date.now();
    const found = await detectAgents({ PATH: fakes.path }, 400);
    const took = Date.now() - started;
    expect(found.map((d) => d.status)).toEqual(['hung', 'hung', 'hung', 'found']);
    // Three hung ones in parallel take one timeout, not three.
    expect(took).toBeLessThan(1500);
    const { execFileSync } = await import('node:child_process');
    const still = execFileSync('/bin/ps', ['-A', '-o', 'command='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(fakes.path.split(':')[0]!));
    expect(still).toEqual([]);
  });

  it('under the default limit a hung one takes at most two seconds', async () => {
    const fakes = fakeAgents(temp(), { claude: { version: 'hang' } });
    const started = Date.now();
    const [claude] = await detectAgents({ PATH: fakes.path });
    expect(claude!.status).toBe('hung');
    expect(Date.now() - started).toBeLessThan(2600);
  });

  it('asks only --version, and nothing on an empty PATH', async () => {
    const fakes = fakeAgents(temp(), { claude: { version: '2.0.0' } });
    await detectAgents({ PATH: fakes.path });
    // --version is answered before the fake logs a call: a call in the log would mean more was asked.
    expect(fakes.calls()).toEqual([]);
    expect((await detectAgents({})).every((d) => d.status === 'missing')).toBe(true);
  });

  it('skips a folder entry that is not an executable file', () => {
    const dir = temp();
    fakeAgents(join(dir, 'b'), { claude: {} });
    expect(onPath('claude', { PATH: `${join(dir, 'missing')}::${join(dir, 'b')}` })).toBe(join(dir, 'b', 'claude'));
    expect(onPath('claude', { PATH: dir })).toBeUndefined();
  });

  it('reads the version from what each program prints', () => {
    expect(parseVersion('2.1.352 (Claude Code)\n')).toBe('2.1.352');
    expect(parseVersion('codex-cli 0.99.0')).toBe('0.99.0');
    expect(parseVersion('grok v0.2.112-beta.3')).toBe('0.2.112-beta.3');
    expect(parseVersion('1.5.25')).toBe('1.5.25');
    expect(parseVersion('')).toBeUndefined();
    expect(parseVersion('nightly')).toBe('nightly');
  });
});

describe("an agent's environment", () => {
  it("keeps the person's own, and none of Trimates' keys or settings", () => {
    const shell = { ANTHROPIC_API_KEY: 'sk-ant-from-the-shell-000000000000', PATH: '/usr/bin' };
    const env = agentEnv({ ...shell, OPENAI_API_KEY: 'sk-proj-trimates-held-key-0000000000', TRIMATES_HOME: '/x', FORCE_COLOR: '3', HOME: '/Users/someone' }, shell);
    expect(env).toEqual({ ANTHROPIC_API_KEY: shell.ANTHROPIC_API_KEY, PATH: '/usr/bin', HOME: '/Users/someone', NO_COLOR: '1' });
  });

  it('drops a key whose value Trimates changed from the shell', () => {
    expect(agentEnv({ ANTHROPIC_API_KEY: 'sk-ant-changed' }, { ANTHROPIC_API_KEY: 'sk-ant-original' }).ANTHROPIC_API_KEY).toBeUndefined();
  });
});
