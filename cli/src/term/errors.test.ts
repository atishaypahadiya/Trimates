import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorLines, errorMessage, scrub, writeLog } from './errors.js';

const plainStream = { isTTY: false } as NodeJS.WriteStream;

describe('errors', () => {
  it('have one look: a ✗ with what happened, then what to try, indented', () => {
    expect(errorLines('The chat needs a terminal.', 'Run trimates in a terminal window.', plainStream)).toBe('✗ The chat needs a terminal.\n  Run trimates in a terminal window.\n');
  });

  it('never carry a key to the screen or a log', () => {
    const env = { OPENAI_API_KEY: 'plain-looking-secret-value' };
    const text = 'failed: sk-ant-abcdefghijklmnopqrstuvwxyz0123 and xai-ABCDEFGHIJKLMNOPQRSTUV and AIzaSyA0123456789abcdefghijklmnopqrstu, Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc, plain-looking-secret-value';
    const out = scrub(text, env);
    expect(out).toBe('failed: [key] and [key] and [key], Authorization: Bearer [key], [key]');
  });

  it('show one line of the message on screen, and write the stack to a private log', () => {
    const home = mkdtempSync(join(tmpdir(), 'trimates-logs-'));
    try {
      const error = new Error('broke with sk-proj-abcdefghijklmnopqrstuvwxyz\nsecond line');
      expect(errorMessage(error)).toBe('broke with [key]');
      const shown = writeLog(home, error, new Date('2026-12-17T10:00:00Z'));
      const file = join(home, 'logs', shown.split('/').at(-1)!);
      const log = readFileSync(file, 'utf8');
      expect(log).toMatch(/\n\s+at /);
      expect(log).not.toContain('sk-proj-');
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(join(home, 'logs')).mode & 0o777).toBe(0o700);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
