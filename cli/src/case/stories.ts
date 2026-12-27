import type { ToolSpec } from '../brain/brain.js';
import { type Board, type Entry, type Level, levelOf } from './board.js';

export type Said = { text: string; entries: number[] };
export type Story = { title: string; wrong: Said[]; means: Said; fix: Said; level: Level };

const LEVELS: readonly Level[] = ['proved', 'likely', 'look'];
const MAX_STORIES = 40;
const MAX_SENTENCES = 8;
const MAX_TEXT = 1000;

const said = { type: 'object', properties: { text: { type: 'string', description: 'One sentence.' }, entries: { type: 'array', items: { type: 'integer' }, description: 'The numbers of the entries it rests on.' } }, required: ['text', 'entries'] };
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
          properties: { title: { type: 'string', description: 'The problem in a few plain words.' }, wrong: { type: 'array', items: said, description: 'What is wrong, sentence by sentence.' }, means: { ...said, description: 'What it means for the person.' }, fix: { ...said, description: 'One fix.' } },
          required: ['title', 'wrong', 'means', 'fix'],
        },
      },
    },
    required: ['stories'],
  },
};

// As sure as the least sure entry a sentence rests on, and never more than worth a look when nothing in it is
// a problem somebody or something reported.
export function storyLevel(s: Omit<Story, 'level'>, board: Board): Level {
  const entries = [...new Set([...s.wrong, s.means, s.fix].flatMap((x) => x.entries))].map((n) => board.get(n)!);
  if (!entries.some((e) => e.kind === 'problem' || e.kind === 'check')) return 'look';
  return LEVELS[Math.max(...entries.map((e) => LEVELS.indexOf(levelOf(e, board.entries))))]!;
}

function readSaid(v: unknown, where: string, board: Board): Said | string {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof o.text !== 'string' || !o.text.trim()) return `${where} has no text`;
  const entries = Array.isArray(o.entries) ? [...new Set(o.entries)] : [];
  if (!entries.length) return `${where} names no entry`;
  const missing = entries.filter((n) => !board.get(n));
  if (missing.length) return `${where} names ${missing.slice(0, 5).map((n) => `#${String(n).slice(0, 20)}`).join(', ')}, not on the board`;
  return { text: o.text.trim().slice(0, MAX_TEXT), entries: entries as number[] };
}

// The stories that stand, and what is wrong with each that does not.
export function readStories(input: Record<string, unknown>, board: Board): { stories: Story[]; wrong: string[] } {
  if (!Array.isArray(input.stories)) return { stories: [], wrong: ['stories must be a list'] };
  const stories: Story[] = [];
  const wrong: string[] = [];
  input.stories.slice(0, MAX_STORIES).forEach((raw: unknown, i) => {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const title = typeof o.title === 'string' ? o.title.trim().slice(0, 200) : '';
    const sentences = (Array.isArray(o.wrong) ? o.wrong : []).slice(0, MAX_SENTENCES).map((s, j) => readSaid(s, `story ${i + 1}, sentence ${j + 1}`, board));
    const means = readSaid(o.means, `story ${i + 1}, what it means`, board);
    const fix = readSaid(o.fix, `story ${i + 1}, the fix`, board);
    const bad = [...(title ? [] : [`story ${i + 1} has no title`]), ...(sentences.length ? [] : [`story ${i + 1} does not say what is wrong`]), ...[...sentences, means, fix].filter((x) => typeof x === 'string')];
    if (bad.length) return void wrong.push(...bad);
    const story = { title, wrong: sentences as Said[], means: means as Said, fix: fix as Said };
    stories.push({ ...story, level: storyLevel(story, board) });
  });
  if (input.stories.length > MAX_STORIES) wrong.push(`only the first ${MAX_STORIES} stories are taken`);
  return { stories, wrong };
}

// What was reported and is in no story: listed under them, so nothing is lost by being forgotten.
export function untold(stories: Story[], board: Board): Entry[] {
  const told = new Set(stories.flatMap((s) => [...s.wrong, s.means, s.fix].flatMap((x) => x.entries)));
  return board.entries.filter((e) => (e.kind === 'check' || e.kind === 'problem') && !told.has(e.n));
}
