import type { Finding } from '../inspectors/types.js';
import type { LooksReport, Note, Problem } from './looks.js';
import { atRoute } from './board.js';
import { type CopyProof, onRoute, probeSaid } from './prove.js';

const NEAR = 15;

const words = (x: Note) => `${x.title}\n${x.wrong}\n${x.follows}`;
const sentence = (t: string) => (/^(.+?[.!?])(?:\s|$)/.exec(t)?.[1] ?? t).replace(/[.]$/, '');

// What the copy showed, each a note beside those of the looks: it may be the same as one of theirs, or told by none.
// counted: Erlang's reports that rows could show, by their place among those that were counted.
export function seenNotes(copy: CopyProof, after: number, counted: readonly Finding[] = []): Note[] {
  const rows = (copy.counted ?? []).flatMap((c) => (c.state === 'seen' && counted[c.at] ? [{ says: `${counted[c.at]!.message} ${c.reason}`, on: c.on, file: counted[c.at]!.file, line: counted[c.at]!.line ?? 1 }] : []));
  const tried = copy.tried.filter((t) => t.state === 'seen' && t.finding.severity !== 'info').map((t) => ({ says: t.finding.message, on: [...new Set([...t.on, ...(t.on.length ? [] : (t.finding.routes ?? []))])], file: onRoute(t.finding) === t.finding.file && !/ \//.test(t.finding.file) ? t.finding.file : undefined, line: t.finding.line ?? 1 }));
  return [...tried, ...rows].map(({ says, on, file, line }, i) => ({ n: after + i + 1, look: 0, title: sentence(says), wrong: says, follows: '', fix: '', sure: true, where: file ? [{ file, from: line, to: line }] : [], on }));
}

// The model says which notes tell the same problem; that a proof is about one is settled here, by its route or its lines.
const same = (shown: Note, x: Note) => atRoute(words(x), shown.on ?? []) || shown.where.some((a) => x.where.some((b) => a.file === b.file && a.from <= b.to + NEAR && a.to >= b.from - NEAR));

export function judged(r: LooksReport, copy: CopyProof): LooksReport {
  const by = new Map(r.notes.map((x) => [x.n, x]));
  const groups = r.groups.flatMap((g): Problem[] => {
    const all = g.notes.map((n) => by.get(n)!);
    const theirs = all.filter((x) => x.look);
    if (!theirs.length) return [g];
    const stays = (x: Note) => x.look > 0 || theirs.some((t) => same(x, t));
    const alone = all.filter((x) => !stays(x)).map((x) => ({ notes: [x.n], ...(g.harm ? { harm: g.harm } : {}) }));
    const kept = all.filter(stays);
    return [{ ...g, notes: kept.map((x) => x.n), ...(kept.some((x) => !x.look) ? {} : notSeen(g, theirs, copy)) }, ...alone];
  });
  return { ...r, groups };
}

// A probe that sees nothing answers for one kind of fault on one route, and a problem may tell more than that: it lowers
// nothing and takes nothing away. Said only when every file the problem names is in the app that was asked.
function notSeen(g: Problem, notes: Note[], copy: CopyProof): { unseen?: string[] } {
  const files = [...new Set(notes.flatMap((x) => x.where.map((w) => w.file)))];
  const unseen = files.length ? (g.tries ?? []).filter((t) => files.every((f) => probeSaid(copy, t.rule, t.route, f).state === 'not-seen')).map((t) => t.route) : [];
  return unseen.length ? { unseen: [...new Set(unseen)] } : {};
}
