import type { Finding } from '../inspectors/types.js';

// What the scripts and styles of the start page weigh on their way to a browser that offers to take them compressed,
// before a change and after it. The VM names each file only by a digest, the same in every VM of a run.
export type Weighed = { file: string; bytes: number; packed: boolean };
export type Sizes = { files: number; before: number; after: number };

const MAX_FILES = 30;
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const uncompressed = (f: Pick<Finding, 'rule' | 'about'>) => f.rule === 'oversized-payload' && f.about?.payload === 'uncompressed';

// Whole or not at all: a sum over a part of the files would read as all of them.
export function weighedOf(v: unknown): Weighed[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > MAX_FILES) return undefined;
  const files = v.map((x) => obj(x));
  return files.every((f) => typeof f.file === 'string' && /^[0-9a-f]{16}$/.test(f.file) && count(f.bytes) && typeof f.packed === 'boolean') ? files.map((f) => ({ file: f.file as string, bytes: f.bytes as number, packed: f.packed as boolean })) : undefined;
}
export function weighedIn(control: string | undefined): Weighed[] | undefined {
  try {
    return weighedOf(obj(JSON.parse(control ?? '')).sizes);
  } catch {
    return undefined;
  }
}

// Only the same files twice are two sizes of one thing.
export function sizesBetween(before: Weighed[] | undefined, after: Weighed[] | undefined): Sizes | undefined {
  const names = (list: Weighed[]) => list.map((f) => f.file).sort().join();
  const sum = (list: Weighed[]) => list.reduce((all, f) => all + f.bytes, 0);
  return before && after && names(before) === names(after) ? { files: before.length, before: sum(before), after: sum(after) } : undefined;
}
export function sizesOf(v: unknown): Sizes | undefined {
  const o = obj(v);
  return count(o.files) && o.files > 0 && o.files <= MAX_FILES && count(o.before) && count(o.after) ? { files: o.files, before: o.before, after: o.after } : undefined;
}

const n = (x: number) => x.toLocaleString('en-US');
export function sizesSaid(s: Sizes | undefined): string {
  if (!s) return '';
  const what = s.files === 1 ? 'the one script or style its start page loads' : `the ${s.files} scripts and styles its start page loads`;
  return ` Asked on the copy as a browser asks, ${what} came to ${n(s.before)} bytes before the change and ${n(s.after)} after it${s.after < s.before ? '' : ', so it made them no smaller'}.`;
}
