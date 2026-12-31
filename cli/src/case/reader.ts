import { readOnly, Refused } from '../agents/own-fixer.js';
import { withholds } from '../run/recipe-model.js';
import type { Place } from './board.js';

const MAX_LINES = 600;
const MAX_CHARS = 60_000;

const lineCount = (text: string) => text.split('\n').length;
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

export type Reader = ReturnType<typeof makeReader>;

// What one conversation can read of the snapshot, and which lines it was really shown. hide takes the values
// of credentials out before anything leaves.
export function makeReader(at: string, hide: (text: string) => string) {
  const fence = readOnly(at);
  const shown = new Map<string, Set<number>>();
  const lines = (path: unknown): { file: string; lines: string[]; whole: boolean } => {
    const { file, text, whole } = fence.read(path);
    if (withholds(file)) throw new Refused('Blocked: Trimates never shows a file named as a credential');
    if (text.includes('\0')) throw new Refused(`${file} is not text`);
    const safe = hide(text);
    // Line numbers are what evidence stands on, so a file whose lines moved in hiding cannot be cited.
    if (lineCount(safe) !== lineCount(text)) throw new Refused(`${file} holds a credential over several lines, so it is not shown`);
    return { file, lines: safe.split('\n'), whole };
  };
  const whole = (n: unknown, or: number) => (Number.isInteger(n) && (n as number) > 0 ? (n as number) : or);
  return {
    list: (path: unknown) => fence.list(path),
    search: (text: unknown, path: unknown, signal: AbortSignal) =>
      hide(
        fence
          .search(text, path, signal)
          .split('\n')
          .filter((l) => !withholds(l.slice(0, l.indexOf(':'))))
          .join('\n'),
      ) || 'No lines found.',
    read(path: unknown, from?: unknown, to?: unknown): string {
      const f = lines(path);
      const start = whole(from, 1);
      const last = Math.min(whole(to, f.lines.length), f.lines.length, start + MAX_LINES - 1);
      if (start > f.lines.length) throw new Refused(f.whole ? `${f.file} has ${f.lines.length} lines` : `${f.file} goes on after line ${f.lines.length}, and the rest is too large to show`);
      const out: string[] = [];
      let chars = 0;
      let n = start;
      for (; n <= last; n++) {
        const line = `${n}\t${f.lines[n - 1]}`;
        if ((chars += line.length + 1) > MAX_CHARS && out.length) break;
        out.push(line.slice(0, MAX_CHARS));
      }
      const seen = shown.get(f.file) ?? new Set<number>();
      shown.set(f.file, seen);
      for (let i = start; i < n; i++) seen.add(i);
      const on = f.whole ? '' : `the file goes on after ${n <= f.lines.length ? 'that' : 'this'}, and the rest is too large to show`;
      const rest = n <= f.lines.length ? `\n(lines ${n} to ${f.lines.length} not shown; ask with from${on && `; ${on}`})` : on && `\n(${on})`;
      return `${f.file}\n${out.join('\n')}${rest}`;
    },
    sawLines(file: string, from: number, to: number): boolean {
      const seen = shown.get(file);
      if (!seen) return false;
      for (let i = from; i <= to; i++) if (!seen.has(i)) return false;
      return true;
    },
    shownOf: (file: string) => shown.get(file)?.size ?? 0,
    // Undefined when the place stands: the lines were shown in this conversation and hold what is quoted.
    doubt(p: Place): string | undefined {
      if (!this.sawLines(p.file, p.from, p.to)) return `you have not read ${p.file} lines ${p.from} to ${p.to}`;
      if (!flat(p.quote)) return `the quote from ${p.file} is empty`;
      const said = flat(lines(p.file).lines.slice(p.from - 1, p.to).join('\n'));
      return said.includes(flat(p.quote)) ? undefined : `${p.file} lines ${p.from} to ${p.to} do not say that; they say: ${said.slice(0, 300)}`;
    },
    linesOf: (path: string) => lines(path).lines,
    length: (path: string) => lines(path).lines.length,
  };
}
