import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// How long each VM that proved an app took on this Mac, newest last: what a run says it will take before the
// person says yes. A time from another Mac, or a guess, would read as a promise.
const FILE = 'vm-times.json';
const KEEP = 20;

function read(trimatesHome: string): number[] {
  try {
    const x = JSON.parse(readFileSync(join(trimatesHome, FILE), 'utf8')) as unknown;
    return Array.isArray(x) ? x.filter((n): n is number => Number.isFinite(n) && n > 0 && n < 6 * 3600_000).slice(-KEEP) : [];
  } catch {
    return [];
  }
}

export function recordVmTime(trimatesHome: string, ms: number): void {
  try {
    mkdirSync(trimatesHome, { recursive: true, mode: 0o700 });
    const tmp = join(trimatesHome, `${FILE}.${process.pid}`);
    writeFileSync(tmp, JSON.stringify([...read(trimatesHome), Math.round(ms)].slice(-KEEP)), { mode: 0o600 });
    renameSync(tmp, join(trimatesHome, FILE));
  } catch {}
}

// The middle of the timed runs, in whole minutes, and how many there were; undefined when none was timed.
export function vmMinutes(trimatesHome: string): { minutes: number; runs: number } | undefined {
  const times = read(trimatesHome).sort((a, b) => a - b);
  if (!times.length) return undefined;
  return { minutes: Math.max(1, Math.round(times[Math.floor(times.length / 2)]! / 60_000)), runs: times.length };
}
