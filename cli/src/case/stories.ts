import type { ToolSpec } from '../brain/brain.js';
import { type Board, type Entry, type Level, levelOf } from './board.js';

export type Said = { text: string; entries: number[] };
// What a problem would do, the worst first. A model says which, and it only orders the report.
export const HARMS = ['exposed', 'stops', 'blocked', 'slow', 'rough'] as const;
export type Harm = (typeof HARMS)[number];
// beside: the stories it belongs to, by their titles, with why.
export type Story = { title: string; harm: Harm; wrong: Said[]; means: Said; fix: Said; level: Level; beside?: { title: string; why: string }[] };

const LEVELS: readonly Level[] = ['proved', 'likely', 'look'];
const MAX_STORIES = 40;
const MAX_SENTENCES = 8;
const MAX_TEXT = 1000;

const said = { type: 'object', properties: { text: { type: 'string', description: 'One sentence.' }, entries: { type: 'array', items: { type: 'integer' }, description: 'The numbers of the entries it rests on.' } }, required: ['text', 'entries'] };
export const READ_PLACES: ToolSpec = {
  name: 'read_places',
  description: 'The code at the places of these entries, with the lines around them.',
  parameters: { type: 'object', properties: { entries: { type: 'array', items: { type: 'integer' }, description: 'The numbers of the entries.' } }, required: ['entries'] },
};
export const TELL: ToolSpec = {
  name: 'tell_stories',
  description: 'The report for the person: every story, the most important first.',
  parameters: {
    type: 'object',
    properties: {
      stories: {
        type: 'array',
        items: {
          type: 'object',
          properties: { title: { type: 'string', description: 'The problem in a few plain words.' }, harm: { type: 'string', enum: [...HARMS], description: 'exposed: money, data or an account is open to others. stops: the app goes down or loses data. blocked: a person cannot do what they came for. slow: it works, slowly. rough: it annoys.' }, wrong: { type: 'array', items: said, description: 'What is wrong, sentence by sentence.' }, means: { ...said, description: 'What it means for the person.' }, fix: { ...said, description: 'One fix.' }, beside: { type: 'array', description: 'Only when you were asked about two stories that you keep apart.', items: { type: 'object', properties: { story: { type: 'integer', description: 'The place of the other story in this list, 1 for the first.' }, how: { type: 'string', enum: ['together', 'apart'], description: 'together: a person should mend them together. apart: they only share the code.' }, why: { type: 'string', description: 'One sentence.' } }, required: ['story', 'how', 'why'] } } },
          required: ['title', 'harm', 'wrong', 'means', 'fix'],
        },
      },
    },
    required: ['stories'],
  },
};

const surer = (a: Level, b: Level) => LEVELS.indexOf(a) - LEVELS.indexOf(b);
const isProblem = (e: Entry) => e.kind === 'problem' || e.kind === 'check';

// A sentence is as sure as the least sure entry it rests on.
export const saidLevel = (s: Said, board: Board): Level => s.entries.map((n) => levelOf(board.get(n)!, board.entries)).sort(surer).at(-1)!;

// A story is as sure as its surest sentence that is a problem on its own. The others are marked in the report.
export function storyLevel(wrong: Said[], board: Board): Level {
  const problems = wrong.filter((s) => s.entries.some((n) => isProblem(board.get(n)!)));
  return problems.map((s) => saidLevel(s, board)).sort(surer)[0] ?? 'look';
}

// A sentence that rests on a sure problem and on something unsure: as one it can only be called unsure.
function mixed(s: Said, where: string, board: Board): string[] {
  const at = (level: (l: Level) => boolean, only = false) => s.entries.find((n) => level(levelOf(board.get(n)!, board.entries)) && (!only || isProblem(board.get(n)!)));
  const sure = at((l) => l !== 'look', true);
  const unsure = at((l) => l === 'look');
  return sure && unsure ? [`${where} rests on #${sure}, which is sure, and #${unsure}, which is not: make them two sentences`] : [];
}

function readSaid(v: unknown, where: string, board: Board): Said | string {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof o.text !== 'string' || !o.text.trim()) return `${where} has no text`;
  const entries = Array.isArray(o.entries) ? [...new Set(o.entries)] : [];
  if (!entries.length) return `${where} names no entry`;
  const missing = entries.filter((n) => !board.get(n));
  if (missing.length) return `${where} names ${missing.slice(0, 5).map((n) => `#${String(n).slice(0, 20)}`).join(', ')}, not on the board`;
  // What a try showed is said of the report that was tried, or of what the probe saw.
  const of = entries.map((n) => (board.get(n)!.kind === 'tried' ? (board.get(n)!.is ?? board.get(n)!.about!) : (n as number)));
  return { text: o.text.trim().slice(0, MAX_TEXT), entries: [...new Set(of)] };
}

const WIDE = 40;
const MAX_PAIRS = 12;
// Two stories that rest on the same report or problem, or on the same lines: they may be one, and only the writer knows.
function sharing(a: Story, b: Story, board: Board): string | undefined {
  const of = (s: Story) => [...new Set([...s.wrong, s.fix].flatMap((x) => x.entries))].map((n) => board.get(n)!).filter(isProblem);
  const [mine, theirs] = [of(a), of(b)];
  const same = mine.find((e) => theirs.includes(e));
  if (same) return `both rest on #${same.n}`;
  for (const p of mine.flatMap((e) => e.places))
    // A place that is a whole file meets everything in it.
    for (const q of theirs.flatMap((e) => e.places)) if (p.file === q.file && p.from <= q.to && q.from <= p.to && p.to - p.from < WIDE && q.to - q.from < WIDE) return `both rest on ${p.file}:${Math.max(p.from, q.from)}`;
  return undefined;
}

// The stories that stand, what is wrong with each that does not, what to mend in those that do, and the pairs that may
// be one, each until the writer has said how they stand to each other.
export function readStories(input: Record<string, unknown>, board: Board): { stories: Story[]; wrong: string[]; mend: string[]; tie: string[] } {
  if (!Array.isArray(input.stories)) return { stories: [], wrong: ['stories must be a list'], mend: [], tie: [] };
  const by = new Map<number, Story>();
  const said = new Set<string>();
  const beside: { at: number; story: number; why: string }[] = [];
  const mend: string[] = [];
  const stories: Story[] = [];
  const wrong: string[] = [];
  input.stories.slice(0, MAX_STORIES).forEach((raw: unknown, i) => {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const harm = HARMS.find((h) => h === o.harm);
    const title = typeof o.title === 'string' ? o.title.trim().slice(0, 200) : '';
    const sentences = (Array.isArray(o.wrong) ? o.wrong : []).slice(0, MAX_SENTENCES).map((s, j) => readSaid(s, `story ${i + 1}, sentence ${j + 1}`, board));
    const means = readSaid(o.means, `story ${i + 1}, what it means`, board);
    const fix = readSaid(o.fix, `story ${i + 1}, the fix`, board);
    const bad = [...(title ? [] : [`story ${i + 1} has no title`]), ...(sentences.length ? [] : [`story ${i + 1} does not say what is wrong`]), ...[...sentences, means, fix].filter((x) => typeof x === 'string')];
    if (bad.length) return void wrong.push(...bad);
    const what = sentences as Said[];
    // It only orders the report, so a story is not lost over it.
    if (!harm) mend.push(`story ${i + 1} has no harm, one of ${HARMS.join(', ')}`);
    mend.push(...what.flatMap((x, j) => mixed(x, `story ${i + 1}, sentence ${j + 1}`, board)));
    by.set(i + 1, { title, harm: harm ?? 'rough', wrong: what, means: means as Said, fix: fix as Said, level: storyLevel(what, board) });
    stories.push(by.get(i + 1)!);
    for (const b of (Array.isArray(o.beside) ? o.beside : []) as (Record<string, unknown> | null)[]) {
      if (!Number.isInteger(b?.story) || typeof b?.why !== 'string' || !b.why.trim()) continue;
      said.add(`${i + 1} ${b.story}`).add(`${b.story} ${i + 1}`);
      if (b.how === 'together') beside.push({ at: i + 1, story: b.story as number, why: b.why.trim().slice(0, MAX_TEXT) });
    }
  });
  for (const { at, story, why } of beside) {
    const [one, other] = [by.get(at), by.get(story)];
    if (one && other && one !== other) (one.beside ??= []).push({ title: other.title, why });
  }
  const tie = [...by].flatMap(([i, a]) => [...by].flatMap(([j, b]) => {
    const why = i < j && !said.has(`${i} ${j}`) ? sharing(a, b, board) : undefined;
    return why ? [`stories ${i} and ${j}: ${why}`] : [];
  })).slice(0, MAX_PAIRS);
  if (input.stories.length > MAX_STORIES) wrong.push(`only the first ${MAX_STORIES} stories are taken`);
  return { stories: inOrder(stories), wrong, mend, tie };
}

const inOrder = (stories: Story[]) => [...stories].sort((a, b) => HARMS.indexOf(a.harm) - HARMS.indexOf(b.harm) || surer(a.level, b.level));
// The running copy can answer after the stories were written.
export const levelled = (stories: Story[], board: Board) => inOrder(stories.map((s) => ({ ...s, level: storyLevel(s.wrong, board) })));

export type Aside = { entry: Entry; why: Entry };

// What a reading of the code holds to be no problem, and no other reading holds to be one. In a story it is told
// there, with the evidence split; seen on the running copy, no reading can put it aside.
export function setAside(stories: Story[], board: Board): Aside[] {
  const told = new Set(stories.flatMap((s) => [...s.wrong, s.means, s.fix].flatMap((x) => x.entries)));
  return board.entries.flatMap((entry) => {
    const said = (kind: Entry['kind']) => board.entries.find((o) => o.about === entry.n && o.kind === kind && o.grade !== 'guess' && !o.weak);
    const why = said('dispute');
    return why && isProblem(entry) && levelOf(entry, board.entries) !== 'proved' && !told.has(entry.n) && !said('agree') ? [{ entry, why }] : [];
  });
}

// Good to have in any app, and a report of it says no more than that it is not there.
const ADVICE = new Set(['no-load-shedding', 'pool-sizing', 'cold-start', 'csp-missing', 'csp-unsafe', 'frame-ancestors', 'hsts', 'nosniff', 'referrer-policy', 'stack-headers']);
export const isAdvice = (e: Entry, all: readonly Entry[]) => e.kind === 'check' && levelOf(e, all) !== 'proved' && (ADVICE.has(e.rule!) || (e.rule === 'oversized-payload' && /\bcompress/i.test(e.says)));

// The problems and reports the stories tell of: a list that joins two stories tells no less.
export const toldOf = (stories: Story[], board: Board) => new Set(stories.flatMap((s) => [...s.wrong, s.means, s.fix].flatMap((x) => x.entries)).filter((n) => isProblem(board.get(n)!))).size;

// What was reported and is in no story, or is surer than every story it is in: listed under them, so nothing is
// lost by being forgotten or told beside something doubtful.
export function untold(stories: Story[], board: Board): Entry[] {
  const aside = new Set(setAside(stories, board).map((a) => a.entry));
  return board.entries.filter((e) => {
    if (aside.has(e)) return false;
    const level = levelOf(e, board.entries);
    return isProblem(e) && !stories.some((s) => surer(s.level, level) <= 0 && [...s.wrong, s.means, s.fix].some((x) => x.entries.includes(e.n)));
  });
}
