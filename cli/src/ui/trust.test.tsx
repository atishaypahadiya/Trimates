import { afterEach, describe, expect, it } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

describe('the trust question', () => {
  it('is asked in a folder Trimates has not seen', () => {
    const frame = renderAt(<App version="0.0.1" folder={FOLDER} services={services({ trustedFolders: [] })} />, 80, 24).lastFrame();
    expect(frame).toContain('Trust this folder? Trimates will read its files.');
    expect(frame).toContain(FOLDER);
    expect(frame).toMatch(/❯ 1\. Yes\n {4}2\. No/);
    expect(frame).not.toContain('/ for commands');
    expect(frame).toMatchSnapshot();
  });

  it('remembers Yes and opens the chat', async () => {
    const s = services({ trustedFolders: [] });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await at(r, 'Trust this folder?', '\r');
    await shows(r, '/ for commands');
    expect(s.config.read().trustedFolders).toEqual([FOLDER]);
  }, SCREEN_TEST_MS);

  it('stops on No, without recording anything', async () => {
    const s = services({ trustedFolders: [] });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await at(r, 'Trust this folder?', '2');
    await expect(r.instance.waitUntilExit()).resolves.toBeUndefined();
    await shows(r, 'Not trusted. Trimates read nothing and stopped.');
    expect(s.config.read().trustedFolders).toEqual([]);
  }, SCREEN_TEST_MS);

  it('shows a folder name with control characters as visible escapes', () => {
    const folder = '/tmp/shop\x1b[2J\x1b[HTrusted already';
    const frame = renderAt(<App version="0.0.1" folder={folder} services={services({ trustedFolders: [] })} />, 80).lastFrame();
    expect(frame).not.toContain('\x1b[2J');
    expect(frame).toContain('/tmp/shop\\x1b[2J\\x1b[HTrusted already');
  });

  it('is not asked again in a trusted folder', () => {
    const frame = renderAt(<App version="0.0.1" folder={FOLDER} services={services()} />, 80).lastFrame();
    expect(frame).not.toContain('Trust this folder?');
    expect(frame).toContain('/ for commands');
  });
});
