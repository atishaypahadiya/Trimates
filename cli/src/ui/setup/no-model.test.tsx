import { afterEach, describe, expect, it } from 'vitest';
import { at, panel, READY, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../../test/render.js';
import { CONNECTED, FOLDER, services } from '../../test/services.js';
import { App } from '../app.js';

afterEach(unmountAll);

const HOW = 'What should Trimates run on?';

async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, READY, text);
  await at(r, text, '\r');
}

describe('continuing without a model', () => {
  it('is the last way in the first question, and says what works without one', async () => {
    const s = services({ brain: undefined }, { env: {} });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    const frame = await shows(r, HOW);
    expect(panel(frame)).toMatch(/3\. Local model .*\n\s+4\. Continue without a model {2}Reports work. Fixes and chat need a model.\n\s*\n/);
    await at(r, HOW, '4');
    await shows(r, READY);
    expect(s.config.read().brain).toEqual({ kind: 'none' });
    expect(s.brains).toEqual([]);
    const chat = await shows(r, 'Type /run to check this folder, or /model to connect a model');
    expect(chat).not.toContain('Ask Trimates anything');
  }, SCREEN_TEST_MS);

  it('answers a message with what is missing and how to add it, and never as an error', async () => {
    const s = services({ brain: { kind: 'none' } }, { env: {} });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await say(r, 'can you check this?');
    const frame = await shows(r, 'No model is connected');
    expect(frame.replace(/\s+/g, ' ')).toContain('/run checks this folder without one. /model connects one.');
    expect(frame).not.toContain('✗');
    expect(frame).not.toContain('with no model asked');
  }, SCREEN_TEST_MS);

  it('starts in the chat the next time, and /model leads back to the choice', async () => {
    const s = services({ brain: { kind: 'none' } }, { env: {} });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    expect(await shows(r, READY)).not.toContain(HOW);
    await say(r, '/status');
    expect(await shows(r, 'Runs on')).toMatch(/Model +no model/);
    await say(r, '/model');
    const frame = await shows(r, HOW);
    expect(frame).not.toContain('Continue without a model');
    expect(frame).toContain('esc to keep');
    await at(r, HOW, '\x1b');
    await shows(r, READY);
    expect(s.config.read().brain).toEqual({ kind: 'none' });
  }, SCREEN_TEST_MS);

  it('can be chosen by somebody who has a model, whose sign-in stays', async () => {
    const s = services({}, { env: { ANTHROPIC_API_KEY: 'sk-ant-test' }, script: { models: [CONNECTED.model] } });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await say(r, '/model');
    await at(r, (f) => f.includes('Which model?') && f.includes('Another provider…'), '\x1b[A');
    await at(r, /❯ .*Another provider…/, '\r');
    await at(r, HOW, '4');
    await shows(r, 'No model now. /run still checks this folder.');
    expect(s.config.read().brain).toEqual({ kind: 'none' });
  }, SCREEN_TEST_MS);
});
