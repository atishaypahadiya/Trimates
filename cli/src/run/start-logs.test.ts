import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { keepStartLog } from './start-logs.js';

const home = mkdtempSync(join(tmpdir(), 'trimates-start-logs-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('what an app printed as it failed to start', () => {
  it('is kept whole, every try of it, for this person alone', () => {
    const file = keepStartLog(home, 'apps/api', [{ start: 'npm start', why: 'it wants KEY to be set', log: 'one\ntwo' }, { start: 'node dist/a.js' }])!;
    expect(readFileSync(file, 'utf8')).toBe('Try 1: npm start\nWhat stopped it: it wants KEY to be set\n\none\ntwo\n\nTry 2: node dist/a.js\n\n(it printed nothing)\n');
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('is not kept when nothing was printed, and only the newest twenty are', () => {
    expect(keepStartLog(home, 'api', [{ start: 'npm start', log: ' \n' }])).toBeUndefined();
    for (let i = 0; i < 25; i++) keepStartLog(home, '../x', [{ start: 'a', log: 'b' }], new Date(Date.UTC(2030, 0, 1, 0, 0, i)));
    const kept = readdirSync(join(home, 'start-logs'));
    expect(kept).toHaveLength(20);
    expect(kept.sort()[0]).toBe('2030-01-01T00-00-05-000Z-x.txt');
  });
});
