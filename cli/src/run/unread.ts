import type { Unread } from '../inspectors/types.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';

// What no inspector read, before the fixes and with them, and every file the fixes changed. before and now are missing
// where an inspector left something out without naming each place.
export type Unreads = { before?: Unread[]; now?: Unread[]; changed: string[] };

const keyOf = (u: Unread) => JSON.stringify([u.by, u.why, [...u.files].sort()]);
const fileOf = (place: string) => place.replace(/:\d+$/, '');
// One of the two may be named from the app's own folder and the other from the repository's.
const sameFile = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

// How Kerckhoffs says that it stopped for the machine's sake and not for the code's.
const BY_THE_MACHINE = /\btime the run was given\b|\bmemory there is\b|\bno (?:time|memory) left\b|\bits time was over\b|\bran out of (?:time|memory)\b/;

// Why a fix that only reading can judge must not be kept on a folder read in part; undefined when it may be. by: who
// found what it mends. commits: whether that goes by the old commits too.
export function unreadBars(u: Unreads | undefined, by: Inspector, commits: boolean): string | undefined {
  if (!u?.before || !u.now) return 'Trimates could not tell whether the same parts were left out before the fix';
  const [was, is] = [u.before, u.now].map((list) => list.map(keyOf).sort());
  if (was!.length !== is!.length || was!.some((k, i) => k !== is![i])) return 'these are not the same parts as before the fix';
  if (u.now.some((x) => BY_THE_MACHINE.test(x.why))) return 'the reading stopped for time or memory, so it can stop somewhere else each time';
  const files = u.now.flatMap((x) => x.files).map(fileOf);
  const touched = u.changed.find((c) => files.some((f) => sameFile(c, f)));
  if (touched !== undefined) return 'the fix changes a file that was not read whole';
  if (u.now.some((x) => x.by === by && (x.files.length || commits))) return `${INSPECTORS[by].name}, which found this, did not read everything itself`;
  return undefined;
}

// What a lock says its own tool left out, in words. By the rule above that is never a place, which would go out of date.
export const unreadWords = (u: Unreads | undefined, by: Inspector): string[] => [...new Set((u?.now ?? []).filter((x) => x.by === by).map((x) => x.why))].sort();

// Whether all that is left out now has no place, and the lock told of it when it was written.
export const onlyTold = (now: Unread[] | undefined, told: string[]): boolean => now !== undefined && now.every((x) => !x.files.length && !BY_THE_MACHINE.test(x.why) && told.includes(x.why));

const MAX_LINES = 10;
const MAX_LINE = 300;
export function unreadLines(list: Unread[]): string[] {
  const lines = [...new Set(list.map((u) => `${INSPECTORS[u.by].name}: ${u.why}${u.files.length ? `: ${u.files.join(', ')}` : ''}`.slice(0, MAX_LINE)))].sort();
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES - 1), `and ${lines.length - MAX_LINES + 1} more`] : lines;
}
