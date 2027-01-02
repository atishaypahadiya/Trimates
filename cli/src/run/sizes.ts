import type { Finding } from '../inspectors/types.js';

// What the scripts and styles of the start page weigh on their way to a browser that offers to take them compressed,
// before a change and after it. The VM names each file only by a digest, the same in every VM of a run.
export type Weighed = { file: string; bytes: number; packed: boolean };
// packed: how many came compressed after it; newly: how many of those did not before. others: more changes than the one
// were in the copy, and any of them may have changed a file too.
export type Sizes = { files: number; before: number; after: number; packed: number; newly: number; others?: true };

const MAX_FILES = 100;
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
  if (!before || !after || names(before) !== names(after)) return undefined;
  const packed = after.filter((f) => f.packed);
  const was = new Set(before.filter((f) => f.packed).map((f) => f.file));
  return { files: before.length, before: sum(before), after: sum(after), packed: packed.length, newly: packed.filter((f) => !was.has(f.file)).length };
}
export function sizesOf(v: unknown): Sizes | undefined {
  const o = obj(v);
  return count(o.files) && o.files > 0 && o.files <= MAX_FILES && count(o.before) && count(o.after) && count(o.packed) && o.packed <= o.files && count(o.newly) && o.newly <= o.packed ? { files: o.files, before: o.before, after: o.after, packed: o.packed, newly: o.newly, ...(o.others === true ? { others: true as const } : {}) } : undefined;
}

const n = (x: number) => x.toLocaleString('en-US');
export function sizesSaid(s: Sizes | undefined): string {
  if (!s) return '';
  const what = s.files === 1 ? 'the one script or style its start page loads' : `the ${s.files} scripts and styles its start page loads`;
  const asked = ' Asked on the copy as a browser asks,';
  if (!s.packed) return `${asked} ${what} still came uncompressed.`;
  if (!s.newly) return `${asked} of ${what} none came compressed that did not before.`;
  const [change, it] = s.others ? ['fixes', 'them'] : ['change', 'it'];
  return `${asked} ${what} came to ${n(s.before)} bytes before the ${change} and ${n(s.after)} after ${it}.`;
}
