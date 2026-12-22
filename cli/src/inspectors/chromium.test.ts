import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chromiumFor, installChromium, playwrightCli } from './chromium.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

// A copy of Itten with a Playwright beside it that answers install --dry-run as Playwright 1.65.1 does, from
// PLAYWRIGHT_BROWSERS_PATH, and whose install writes each folder and its INSTALLATION_COMPLETE last.
function itten() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-chromium-')));
  made.push(dir);
  const pw = join(dir, 'itten', 'node_modules', 'playwright');
  mkdirSync(pw, { recursive: true });
  mkdirSync(join(dir, 'itten', 'inspector'));
  writeFileSync(join(dir, 'itten', 'inspector', 'inspect.js'), '');
  writeFileSync(join(pw, 'package.json'), JSON.stringify({ name: 'playwright', version: '1.65.1', main: 'index.js' }));
  writeFileSync(join(pw, 'index.js'), '');
  writeFileSync(
    join(pw, 'cli.js'),
    `const fs = require('fs'), path = require('path');
const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
const names = ['chromium-1255', 'ffmpeg-1013', 'chromium_headless_shell-1255'];
if (process.env.FAIL) { console.error('Download failed: server returned code 503'); process.exit(1); }
if (process.argv.includes('--dry-run')) {
  for (const n of names) console.log(n + '\\n  Install location:    ' + path.join(root, n) + '\\n  Download url:        https://cdn.playwright.dev/x.zip\\n');
} else for (const n of names) { fs.mkdirSync(path.join(root, n), { recursive: true }); fs.writeFileSync(path.join(root, n, 'INSTALLATION_COMPLETE'), ''); }
`,
  );
  const browsers = join(dir, 'browsers');
  return { script: join(dir, 'itten', 'inspector', 'inspect.js'), cli: join(pw, 'cli.js'), browsers, env: { PATH: '/usr/bin:/bin', HOME: dir, PLAYWRIGHT_BROWSERS_PATH: browsers } };
}

describe('Chromium for Itten', () => {
  it('finds the Playwright beside Itten, and none where there is none', () => {
    const t = itten();
    expect(playwrightCli(t.script)).toBe(t.cli);
    expect(playwrightCli(join(tmpdir(), 'nowhere', 'inspect.js'))).toBeUndefined();
  });

  it('is missing until every folder Playwright names is complete, and ready after the install', async () => {
    const t = itten();
    expect(await chromiumFor(t.script, t.env)).toEqual({ status: 'missing', cli: t.cli, folders: ['chromium-1255', 'ffmpeg-1013', 'chromium_headless_shell-1255'].map((n) => join(t.browsers, n)) });
    // A download cut short leaves a folder without its marker.
    mkdirSync(join(t.browsers, 'chromium-1255'), { recursive: true });
    expect(await chromiumFor(t.script, t.env)).toMatchObject({ status: 'missing', folders: [join(t.browsers, 'chromium-1255'), expect.anything(), expect.anything()] });
    expect(await installChromium(t.cli, t.env)).toEqual({ installed: true });
    expect(await chromiumFor(t.script, t.env)).toEqual({ status: 'ready' });
  });

  it('gives Playwright’s own reason when the install fails, and cannot tell without a Playwright', async () => {
    const t = itten();
    expect(await installChromium(t.cli, { ...t.env, FAIL: '1' })).toEqual({ error: 'Download failed: server returned code 503' });
    expect(await chromiumFor(join(tmpdir(), 'nowhere', 'inspect.js'), t.env)).toEqual({ status: 'unknown', why: 'Playwright could not be found beside Itten' });
  });
});
