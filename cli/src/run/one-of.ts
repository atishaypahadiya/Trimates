import { stemOf } from '../inspectors/print.js';
import type { Finding } from '../inspectors/types.js';
import type { Inspector } from '../ui/theme.js';
import type { ProvedFinding } from './types.js';

type Named = Pick<Finding, 'rule' | 'file' | 'line' | 'print'> & { inspector: Inspector; app?: string };

const beside = (a: Named, b: Named) => a.inspector === b.inspector && a.rule === b.rule && a.file === b.file && a.line === b.line;

// The one of list that is f. Two reports of one check can stand on one line, and where neither says which it is, as in a file
// of an older Trimates, there is none: never the first. all: where f comes from, whose others on its line count too.
export function oneOf<T extends Named>(list: T[], f: Named, all: Named[]): T | undefined {
  const here = list.filter((x) => beside(x, f));
  const own = f.print === undefined ? [] : here.filter((x) => x.print === f.print);
  if (own.length) return own.length === 1 ? own[0] : undefined;
  return here.length === 1 && all.filter((x) => beside(x, f)).length <= 1 ? here[0] : undefined;
}

// findings with what became of each in fixed, which is some of them.
export function withFixes(findings: ProvedFinding[], fixed: ProvedFinding[]): ProvedFinding[] {
  const made = fixed.filter((f) => f.fix);
  return findings.map((f) => ((m) => (m ? { ...f, fix: m.fix! } : f))(oneOf(made, f, findings)));
}

// A report as a reading has it. at: its line before any change of the run, where no change touched that line.
export type Stood = Finding & { inspector: Inspector; at?: number };

// The message without its numbers, which move with the lines.
const worded = (f: Finding) => `${stemOf(f.print) ?? ''}\u0000${f.message.replace(/\d+/g, '#')}`;

// What became of f, which was read among before, now that after is read: whether it is gone, stands, or cannot be told from
// one like it. Its line before the changes says it best; next its words and the tool's own name for it.
export function becameOf(f: Finding & { inspector: Inspector }, before: Stood[], after: Stood[]): 'gone' | 'stands' | 'unknown' {
  const same = (x: Stood) => x.inspector === f.inspector && x.rule === f.rule && x.file === f.file && !x.notRun;
  const [was, now] = [before.filter(same), after.filter(same)];
  if (!now.length) return 'gone';
  const narrowed = (list: Stood[], tests: ((x: Stood) => boolean)[]) => tests.reduce((left, t) => ((kept) => (kept.length ? kept : left))(left.filter(t)), list);
  const me = narrowed(was, [(x) => worded(x) === worded(f), (x) => x.at === f.line, (x) => x.print === f.print]);
  const could = now.map((a) => {
    const line = a.at === undefined ? [] : was.filter((b) => b.at === a.at);
    return narrowed(line.length ? line : was, [(b) => stemOf(b.print) === stemOf(a.print), (b) => worded(b) === worded(a)]);
  });
  // One that is known to be another's leaves the rest to choose from.
  for (let more = true; more; ) {
    more = false;
    for (const [i, c] of could.entries()) {
      if (c.length !== 1) continue;
      for (const [j, d] of could.entries()) if (j !== i && d.length > 1 && d.includes(c[0]!)) (could[j] = d.filter((x) => x !== c[0])), (more = true);
    }
  }
  const mine = could.filter((c) => c.some((x) => me.includes(x)));
  if (!mine.length) return me.length ? 'gone' : 'unknown';
  return mine.filter((c) => c.every((x) => me.includes(x))).length >= me.length ? 'stands' : 'unknown';
}
