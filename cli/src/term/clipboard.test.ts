import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyWith } from './clipboard.js';

let dir: string | undefined;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

describe('the clipboard', () => {
  it('hands the text to the copy command on its input, whole and in UTF-8', async () => {
    dir = mkdtempSync(join(tmpdir(), 'trimates-clip-'));
    const out = join(dir, 'copied');
    const text = 'two\nlines, é and 🇮🇳';
    await copyWith(['sh', '-c', 'cat > "$0"; printf %s "$LC_CTYPE" > "$0.locale"', out], text, {});
    expect(readFileSync(out, 'utf8')).toBe(text);
    expect(readFileSync(`${out}.locale`, 'utf8')).toBe('UTF-8');
  });

  it('fails with what the command said', async () => {
    await expect(copyWith(['sh', '-c', 'echo no pasteboard >&2; exit 1'], 'x')).rejects.toThrow('no pasteboard');
  });

  it('fails with what the command said when it stops before it has read the text', async () => {
    await expect(copyWith(['sh', '-c', 'echo no pasteboard >&2; exit 1'], 'x'.repeat(5_000_000))).rejects.toThrow('no pasteboard');
  });

  it('fails when there is no such command', async () => {
    await expect(copyWith(['trimates-no-such-command'], 'x')).rejects.toThrow(/ENOENT/);
  });
});
