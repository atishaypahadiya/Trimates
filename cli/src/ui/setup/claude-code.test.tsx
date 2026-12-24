import { afterEach, describe, expect, it } from 'vitest';
import type { ClaudeCodeStatus } from '../../brain/claude-code.js';
import { at, panel, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../../test/render.js';
import { FOLDER, services } from '../../test/services.js';
import { App } from '../app.js';

afterEach(unmountAll);

const ASK = 'What should Trimates run on?';
const READY: ClaudeCodeStatus = { installed: true, path: '/usr/local/bin/claude', version: '2.1.357', signedIn: true, method: 'claude.ai' };

function start(says: () => ClaudeCodeStatus, config = {}) {
  const s = services({ brain: undefined, ...config }, { env: {}, claudeCode: says });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r };
}

describe('running on Claude Code', () => {
  it('offers a signed-in Claude Code first, and Enter runs on it', async () => {
    const { s, r } = start(() => READY);
    const frame = await shows(r, ASK);
    expect(panel(frame)).toMatchSnapshot();
    await at(r, ASK, '\r');
    await shows(r, / · Claude Code/);
    expect(s.config.read().brain).toEqual({ kind: 'claude-code', model: 'default' });
    expect(s.brains.at(-1)?.provider).toBe('claude-code');
    expect(s.keysSeen).toEqual([]);
  }, SCREEN_TEST_MS);

  it('says what to run when Claude Code is not signed in, and looks again on Enter', async () => {
    let status: ClaudeCodeStatus = { ...READY, signedIn: false };
    const { s, r } = start(() => status);
    expect(await shows(r, ASK)).toContain('Claude Code  not signed in yet');
    const said = await at(r, ASK, '\r');
    expect(panel(await shows(r, 'Run claude and sign in there'))).toMatchSnapshot();
    expect(said).not.toContain('Starting Claude Code');
    expect(s.config.read().brain).toBeUndefined();
    status = READY;
    await at(r, 'enter to look again', '\r');
    await shows(r, / · Claude Code/);
    expect(s.config.read().brain).toEqual({ kind: 'claude-code', model: 'default' });
  }, SCREEN_TEST_MS);

  it('asks for an update when Claude Code is older than the version Trimates was checked with', async () => {
    const { r } = start(() => ({ ...READY, version: '2.1.300' }));
    await at(r, ASK, '\r');
    expect(await shows(r, 'claude update')).toContain('older than 2.1.357');
  }, SCREEN_TEST_MS);

  it('leaves Claude Code out when it is not installed, or running on it is turned off', async () => {
    const { r } = start(() => ({ installed: false }));
    expect(await shows(r, ASK)).not.toContain('Claude Code');
    const off = services({ brain: undefined }, { env: {} });
    const r2 = renderAt(<App version="0.0.1" folder={FOLDER} services={off} />, 80);
    expect(await shows(r2, ASK)).toContain('1. Sign in with ChatGPT');
  }, SCREEN_TEST_MS);

  it('starts on Claude Code again next time, and /logout leaves its own sign-in alone', async () => {
    const { s, r } = start(() => READY, { brain: { kind: 'claude-code', model: 'default' } });
    await shows(r, / · Claude Code/);
    await at(r, 'Claude Code', '/logout\r');
    expect(await shows(r, ASK)).toBeTruthy();
    expect(r.allFrames()).toContain('Claude Code itself stays signed in');
    expect(s.config.read().brain).toBeUndefined();
  }, SCREEN_TEST_MS);
});
