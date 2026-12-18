import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fakeAgents } from '../test/fake-agents.js';
import { panel, renderAt, screen, tick, unmountAll, until } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

let dir: string;
let PATH: string;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-agent-ui-')));
  // Claude Code and Antigravity are here; Codex and Grok Build are not.
  PATH = fakeAgents(dir, { claude: { version: '2.1.352 (Claude Code)' }, agy: { version: '1.5.25' } }).path;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(unmountAll);

function chat(config: Record<string, unknown> = {}, columns = 80) {
  const s = services(config, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH } });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, columns);
  return { s, r };
}
async function type(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  for (const key of keys) {
    await tick();
    r.stdin.write(key);
  }
  await tick();
}
const footer = (frame: string) => screen(frame).below.at(-1)!.trimEnd();
const DOWN = '\x1b[B';
const UP = '\x1b[A';
// Text as it reads, whatever the width broke it into.
const flat = (frame: string) => frame.replace(/\s+/g, ' ');

describe('/agent', () => {
  for (const columns of [60, 80, 105, 120])
    it(`lists the four agents, each found one with its version and each missing one with how to get it, at ${columns} columns`, async () => {
      const { r } = chat({}, columns);
      await type(r, '/agent', '\r');
      const frame = await until(r, (f) => f.includes('Which coding agent?'));
      expect(panel(frame)).toMatchSnapshot();
    });

  it('moves past the agents that are not installed, saves the choice, and the footer names it at once', async () => {
    const { s, r } = chat();
    await until(r, (f) => f.includes('no agent'));
    await type(r, '/agent', '\r');
    await until(r, (f) => f.includes('Which coding agent?'));
    // It opens on the choice in use, none; up goes past Codex and Grok Build, which cannot be chosen.
    expect(r.lastFrame()).toMatch(/❯ None \(no agent\) +current/);
    await type(r, UP, UP);
    expect(r.lastFrame()).toMatch(/❯ Claude Code +2\.1\.352/);
    await type(r, DOWN);
    expect(r.lastFrame()).toMatch(/❯ Antigravity +1\.5\.25/);
    await type(r, '\r');
    await expect.poll(() => r.lastFrame()).toContain('Antigravity is the coding agent now. Trimates asks it read-only.');
    expect(footer(r.lastFrame())).toMatch(/claude-opus-5-5 · agy$/);
    expect(s.config.read().agent).toBe('agy');
  });

  it('opens on the agent in use and marks it, and Esc keeps it', async () => {
    const { s, r } = chat({ agent: 'agy' });
    await until(r, (f) => /· agy$/m.test(f));
    await type(r, '/agent', '\r');
    await until(r, (f) => f.includes('Which coding agent?'));
    expect(r.lastFrame()).toMatch(/❯ Antigravity +1\.5\.25 · current/);
    await type(r, '\x1b');
    await expect.poll(() => r.lastFrame()).not.toContain('Which coding agent?');
    expect(s.config.read().agent).toBe('agy');
    expect(footer(r.lastFrame())).toMatch(/· agy$/);
  });

  it('can choose no agent', async () => {
    const { s, r } = chat({ agent: 'claude' });
    await type(r, '/agent', '\r');
    await until(r, (f) => f.includes('Which coding agent?'));
    await type(r, DOWN, DOWN, '\r');
    await expect.poll(() => r.lastFrame()).toContain('No coding agent now.');
    expect(s.config.read().agent).toBe('none');
    expect(footer(r.lastFrame())).toMatch(/· no agent$/);
  });

  for (const columns of [60, 80, 105, 120])
    it(`names the agent at the right of the footer at ${columns} columns`, async () => {
      const { r } = chat({ agent: 'claude' }, columns);
      const frame = await until(r, (f) => /· claude$/m.test(f));
      expect(footer(frame)).toMatchSnapshot();
    });

  it('falls back to no agent, with one note, when the saved one is gone from PATH, and keeps the choice for when it is back', async () => {
    const { s, r } = chat({ agent: 'codex' });
    await expect.poll(() => flat(r.lastFrame())).toContain('Codex is no longer on your PATH, so no coding agent is in use. /agent chooses another.');
    expect(footer(r.lastFrame())).toMatch(/· no agent$/);
    expect(s.config.read().agent).toBe('codex');
    // Looking again, as /agent does, says nothing new.
    await type(r, '/agent', '\r');
    await until(r, (f) => f.includes('Which coding agent?'));
    await type(r, '\x1b');
    await tick();
    expect(flat(r.lastFrame()).split('no longer on your PATH').length - 1).toBe(1);
  });

  it('says which agent is in use in /status', async () => {
    const { r } = chat({ agent: 'claude' });
    // The footer names the saved agent at once; the look on PATH, which finds the version, comes just after.
    await new Promise((resolve) => setTimeout(resolve, 800));
    await type(r, '/status', '\r');
    await expect.poll(() => r.lastFrame()).toMatch(/Agent +Claude Code 2\.1\.352, read-only/);
  });
});
