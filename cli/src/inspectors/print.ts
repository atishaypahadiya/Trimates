import { createHash } from 'node:crypto';

// What tells one report of a check from another on the same line: a digest of the fingerprint its tool gave it, with the
// number the tool counted it by kept beside that, since a count moves when an earlier report goes. A digest, because a
// fingerprint can hold any words of the project.
export const PRINT = /^[0-9a-f]{16}(?:\|\d{1,9})?(?:~\d{1,6})?$/;

export function printOf(fingerprint: unknown): string | undefined {
  if (typeof fingerprint !== 'string' || !fingerprint) return undefined;
  const [, stem, n] = /^([^]*?)(?:\|#?(\d{1,9}))?$/.exec(fingerprint)!;
  return `${createHash('sha256').update(stem!).digest('hex').slice(0, 16)}${n ? `|${n}` : ''}`;
}

export const stemOf = (print: string | undefined) => print?.slice(0, 16);

type Placed = { rule: string; file: string; line?: number; print?: string };

// Reports of one check on one line that share a fingerprint, numbered in the order they come.
export function tellApart<F extends Placed>(list: F[]): F[] {
  const times = new Map<string, number>();
  return list.map((f) => {
    if (!f.print) return f;
    const key = `${f.rule}\u0000${f.file}\u0000${f.line ?? ''}\u0000${f.print}`;
    const n = (times.get(key) ?? 0) + 1;
    times.set(key, n);
    return n === 1 ? f : { ...f, print: `${f.print}~${n}` };
  });
}
