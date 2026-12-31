import type { LooksReport, Note, Problem } from './looks.js';
import { atRoute } from './board.js';
import { type CopyProof, onRoute, probeSaid } from './prove.js';

const NEAR = 15;
const ROUTE = /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL) \/[^\s,;()"'`]*/g;

const words = (x: Note) => `${x.title}\n${x.wrong}\n${x.follows}`;
const sentence = (t: string) => (/^(.+?[.!?])(?:\s|$)/.exec(t)?.[1] ?? t).replace(/[.]$/, '');

// What the copy showed, each a note beside those of the looks: it may be the same as one of theirs, or told by none.
export function seenNotes(copy: CopyProof, after: number): Note[] {
  const tried = copy.tried.filter((t) => t.state === 'seen' && t.finding.severity !== 'info').map((t) => ({ says: t.finding.message, on: [...new Set([...t.on, ...(t.on.length ? [] : (t.finding.routes ?? []))])], file: onRoute(t.finding) === t.finding.file && !/ \//.test(t.finding.file) ? t.finding.file : undefined, line: t.finding.line ?? 1 }));
  return tried.map(({ says, on, file, line }, i) => ({ n: after + i + 1, look: 0, title: sentence(says), wrong: says, follows: '', fix: '', sure: true, where: file ? [{ file, from: line, to: line }] : [], on }));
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
    return [{ ...g, notes: kept.map((x) => x.n), ...(kept.some((x) => !x.look) ? {} : refuted(g, theirs, copy)) }, ...alone];
  });
  return { ...r, groups };
}

// Not seeing something is an answer only for the routes that were tried: a problem goes when it names no other.
function refuted(g: Problem, notes: Note[], copy: CopyProof): { gone?: string[]; unseen?: string[] } {
  const file = notes[0]!.where[0]?.file ?? '';
  const unseen = (g.tries ?? []).filter((t) => probeSaid(copy, t.rule, t.route, file).state === 'not-seen').map((t) => t.route);
  if (!unseen.length) return {};
  const named = notes.map((x) => words(x).match(ROUTE)?.map((m) => m.replace(/[.:]$/, '')) ?? []);
  return named.every((routes) => routes.length && routes.every((x) => unseen.includes(x))) && unseen.length === g.tries!.length ? { gone: unseen } : { unseen };
}
