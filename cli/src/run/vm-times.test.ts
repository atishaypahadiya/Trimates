import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { recordVmTime, vmMinutes } from './vm-times.js';

const home = mkdtempSync(join(tmpdir(), 'trimates-times-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('how long a VM takes on this Mac', () => {
  it('is not known before any VM was timed, and then the middle of the last twenty, in minutes', () => {
    expect(vmMinutes(home)).toBeUndefined();
    for (const m of [3, 4, 30]) recordVmTime(home, m * 60_000);
    expect(vmMinutes(home)).toEqual({ minutes: 4, runs: 3 });
    for (let i = 0; i < 25; i++) recordVmTime(home, 6 * 60_000);
    expect(vmMinutes(home)).toEqual({ minutes: 6, runs: 20 });
  });

  it('reads nothing it did not write', () => {
    const other = mkdtempSync(join(tmpdir(), 'trimates-times-'));
    writeFileSync(join(other, 'vm-times.json'), '["x", -1, 1e99, {"a":1}]');
    expect(vmMinutes(other)).toBeUndefined();
    rmSync(other, { recursive: true, force: true });
  });
});
