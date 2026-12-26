import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fakeAgents, gone } from '../test/fake-agents.js';
import { at, panel, READY, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

let dir: string;
let fake: ReturnType<typeof fakeAgents>;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-agent-ui-')));
  // Claude Code and Antigravity are here; Codex and Grok Build are not.
  fake = fakeAgents(dir, { claude: { version: '2.1.352 (Claude Code)' }, agy: { version: '1.5.25' } });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(unmountAll);

const SIGNED_IN = () => ({ installed: true as const, path: '/bin/claude', version: '2.1.357', signedIn: true });

function chat(config: Record<string, unknown> = {}, columns = 80, claudeCode: boolean = true) {
  const s = services(config, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fake.path }, ...(claudeCode ? { claudeCode: SIGNED_IN } : {}) });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, columns);
  return { s, r };
}
const PICKER = 'Which coding agent?';
async function command(r: ReturnType<typeof renderAt>, name: string) {
  await at(r, READY, name);
  await at(r, name, '\r');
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
      await command(r, '/agent');
      expect(panel(await shows(r, PICKER))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it('moves past the agents that are not installed, saves the choice, and says who writes the fixes and who the person still talks to', async () => {
    const { s, r } = chat();
    await shows(r, READY);
    await command(r, '/agent');
    // It opens on the choice in use, the default, which is what the person talks to; down goes past Codex and
    // Grok Build, which cannot be chosen.
    await at(r, (f) => f.includes(PICKER) && /❯ Same as \/model +default · current/.test(f), DOWN);
    await at(r, /❯ Claude Code +2\.1\.352/, DOWN);
    await at(r, /❯ Antigravity +1\.5\.25/, '\r');
    const picked = await shows(r, "Antigravity will write the fixes. You're still talking to claude-opus-5-5.");
    expect(footer(picked)).toMatch(/ claude-opus-5-5$/);
    expect(s.config.read().agent).toBe('agy');
  }, SCREEN_TEST_MS);

  it('opens on the agent in use and marks it, and Esc keeps it', async () => {
    const { s, r } = chat({ agent: 'agy' });
    await command(r, '/agent');
    expect(await at(r, PICKER, '\x1b')).toMatch(/❯ Antigravity +1\.5\.25 · current/);
    await shows(r, (f) => !f.includes(PICKER));
    expect(s.config.read().agent).toBe('agy');
  }, SCREEN_TEST_MS);

  it('can choose no agent', async () => {
    const { s, r } = chat({ agent: 'claude' });
    await command(r, '/agent');
    await at(r, (f) => f.includes(PICKER) && /❯ Claude Code .*current/.test(f), DOWN, DOWN);
    await at(r, /❯ None \(no agent\)/, '\r');
    const none = await shows(r, 'No coding agent now: runs only report.');
    expect(s.config.read().agent).toBe('none');
    expect(footer(none)).toMatch(/ claude-opus-5-5$/);
  }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 105, 120])
    it(`shows only the model at the right of the footer, whichever agent is chosen, at ${columns} columns`, async () => {
      const { r } = chat({ agent: 'claude' }, columns);
      const shown = footer(await shows(r, READY));
      expect(shown).toMatch(/ claude-opus-5-5$/);
      expect(shown).not.toMatch(/claude$|no agent/);
    }, SCREEN_TEST_MS);

  it('falls back to no agent, with one note, when the saved one is gone from PATH, and keeps the choice for when it is back', async () => {
    const { s, r } = chat({ agent: 'codex' });
    const note = await shows(r, (f) => flat(f).includes('Codex is no longer on your PATH, so no coding agent is in use. /agent chooses another.'));
    expect(footer(note)).toMatch(/ claude-opus-5-5$/);
    expect(s.config.read().agent).toBe('codex');
    // Looking again, as /agent does, says nothing new.
    await command(r, '/agent');
    // The picker opens once its own look is back, which is the look that could have added a second note.
    await at(r, (f) => f.includes(PICKER) && /Claude Code +2\.1\.352/.test(f), '\x1b');
    const after = await shows(r, (f) => !f.includes(PICKER));
    expect(flat(after).split('no longer on your PATH').length - 1).toBe(1);
  }, SCREEN_TEST_MS);

  it('says which agent is in use in /status', async () => {
    const before = fake.versions().length;
    const { r } = chat({ agent: 'claude' });
    // Nothing on screen marks the look on PATH back, which finds
    // the version: each agent found answers --version, and the look is back once every one has, and exited.
    const probes = () => fake.versions().slice(before);
    await shows(r, (f) => READY.test(f) && probes().length === 2);
    for (const probe of probes()) expect(await gone(probe.pid, 5000)).toBe(true);
    await command(r, '/status');
    await shows(r, /Agent +Claude Code 2\.1\.352, read-only/);
  }, SCREEN_TEST_MS);

  // Claude Code is off unless turned on: a choice of it is kept, and said to be off, never swapped unseen.
  it('says in /status that Claude Code is off, lists it nowhere in /agent, and keeps a choice made before', async () => {
    const { s, r } = chat({ agent: 'claude' }, 80, false);
    await shows(r, READY);
    await command(r, '/status');
    await shows(r, /Agent +Claude Code, turned off in this version of Trimates/);
    await command(r, '/agent');
    const frame = await shows(r, (f) => f.includes(PICKER) && f.includes('Antigravity'));
    expect(frame.slice(frame.lastIndexOf(PICKER))).not.toContain('Claude Code');
    await at(r, () => true, '\x1b');
    expect(s.config.read().agent).toBe('claude');
  }, SCREEN_TEST_MS);

  // Off is what matters, installed or not: called gone, it would leave the run with nothing to write the fixes.
  it('says nothing about PATH for a chosen Claude Code that is off and not installed', async () => {
    const without = mkdtempSync(join(tmpdir(), 'trimates-agent-none-'));
    const s = services({ agent: 'claude' }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: without } });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await shows(r, READY);
    // The picker opens once the look on PATH is back.
    await command(r, '/agent');
    await at(r, PICKER, '\x1b');
    expect(flat(await shows(r, (f) => !f.includes(PICKER)))).not.toContain('no longer on your PATH');
    rmSync(without, { recursive: true, force: true });
  }, SCREEN_TEST_MS);
});
