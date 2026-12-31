import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Brain, ChatMessage, StreamPart } from '../brain/brain.js';
import { type How, leftBy, looksText, runLooks } from './looks.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const folder = (files: Record<string, string> = {}) => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'journal-')));
  dirs.push(at);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, f)), { recursive: true });
    writeFileSync(join(at, f), text);
  }
  return at;
};
const APP = folder({
  ...Object.fromEntries([4, 5, 6].map((n) => [`src/f${n}.js`, `export const f${n} = ${n}; // größe\n`])),
  'src/f1.js': "app.get('/f1', () => 1); // größe\n",
  'src/f2.js': 'export const all = () => db.query("SELECT * FROM notes");\n',
  'src/f3.jsx': 'export const Page = () => <main className="page">Hello</main>;\n',
});
type Ask = { who: string; round: number; bytes: string };
type Call = { name: string; input: Record<string, unknown> };

// Its answers hang on nothing but what it is sent, so a look that goes on is answered as one that never stopped.
function model(heard: (a: Ask) => void | Promise<void>, more: { model?: string; usage?: boolean } = {}): Brain {
  const brain: Brain = {
    provider: 'fake', model: more.model ?? 'fake', listModels: async () => [], withModel: () => brain,
    async *stream(system, messages: readonly ChatMessage[], _signal, tools): AsyncIterable<StreamPart> {
      const group = tools?.some((t) => t.name === 'group');
      const first = messages[0]!.role === 'user' ? messages[0]!.content : '';
      const who = group ? 'group' : /- (src\/f\d\.js)/.exec(first)![1]!;
      const round = messages.filter((m) => m.role === 'assistant').length;
      await heard({ who, round, bytes: JSON.stringify([system, tools, messages]) });
      const read = (n: number): Call => ({ name: 'read_file', input: { path: n === 3 ? 'src/f3.jsx' : `src/f${n}.js` } });
      const note = (n: number, done = false): Call => ({ name: 'note', input: { problems: [0, 1].map((i) => ({ title: `${who} ${n}.${i}`, wrong: `größe ${n}`, follows: 'x', fix: 'y', sure: true, where: [{ file: `src/f${n}.js`, from: 1 }] })), ...(done ? { done: true } : {}) } });
      const calls = group ? [{ name: 'group', input: { problems: [{ notes: [1, 2], harm: 'slow' }] } }] : [[read(1), read(2)], [note(1), read(3)], [note(3), read(4), read(5)], [note(5, true)]][round]!;
      for (const [i, call] of calls.entries()) yield { type: 'tool_call', call: { id: `${who}-${round}-${i}`, ...call } };
      yield { type: 'native', native: { provider: 'fake', data: { signature: `${who}-${round}` } } };
      if (more.usage !== false) yield { type: 'usage', input: 1000 * (round + 1), output: 10 };
    },
  };
  return brain;
}
const run = (dir: string, brain: Brain, how: How = 'orders', signal = new AbortController().signal) => runLooks({ at: APP, dir, brain, hide: (t) => t, signal, how });
const unmarked = (t: string) => t.replace(/data-[0-9a-f]{16}/g, 'data');
const key = (a: Ask) => `${a.who} ${a.round}`;

// Everything on disk as it stood at each request, and the whole run's requests and report.
async function whole() {
  const asks = new Map<string, string>();
  const states: string[] = [];
  const dir = folder();
  const report = await run(dir, model((a) => {
    expect(asks.has(key(a))).toBe(false);
    asks.set(key(a), a.bytes);
    const at = folder();
    cpSync(dir, at, { recursive: true });
    states.push(at);
  }));
  return { asks, states, report, text: looksText(report) };
}

// The requests that had been written down when the run was killed, by look and turn.
const sentIn = (dir: string) =>
  new Set(readdirSync(dir).filter((f) => f.startsWith('talk-')).flatMap((f) => {
    const lines = readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const who = f.includes('group') ? 'group' : /- (src\/f\d\.js)/.exec(lines[0].sent[0].content)![1];
    return lines.flatMap((l, i) => (l.sent ? [`${who} ${lines.slice(0, i).filter((x) => x.got).length}`] : []));
  }));

describe('a run that was killed and is started again', () => {
  it('sends what it had sent to the byte, asks no answered question again, and ends in the same report', async () => {
    const { asks, states, text, report } = await whole();
    expect(states).toHaveLength(13);
    let compared = 0;
    for (const state of states) {
      const sent = sentIn(state);
      const heard: Ask[] = [];
      const r = await run(state, model((a) => void heard.push(a)));
      expect(looksText(r)).toBe(text);
      expect(r.looks.map((l) => l.tokens)).toEqual(report.looks.map((l) => l.tokens));
      for (const a of heard) {
        const was = asks.get(key(a))!;
        if (sent.has(key(a))) compared++;
        if (sent.has(key(a))) expect(a.bytes).toBe(was);
        else expect(unmarked(a.bytes)).toBe(unmarked(was));
      }
      expect(new Set(heard.map(key)).size).toBe(heard.length);
    }
    expect(compared).toBeGreaterThan(20);
  });

  it('loses nothing and tells nothing twice when the kill came in the middle of a write', async () => {
    const { states, text } = await whole();
    for (let i = 0; i < 40; i++) {
      const at = folder();
      cpSync(states[1 + Math.floor(Math.random() * (states.length - 1))]!, at, { recursive: true });
      const files = readdirSync(at).filter((f) => statSync(join(at, f)).size);
      const file = join(at, files[Math.floor(Math.random() * files.length)]!);
      const last = readFileSync(file).subarray(0, -1).lastIndexOf(10) + 1;
      truncateSync(file, last + Math.floor(Math.random() * (statSync(file).size - last)));
      expect(looksText(await run(at, model(() => {})))).toBe(text);
    }
  });

  it('goes on one after the other where each look is told what was found', async () => {
    const dir = folder();
    let asked = 0;
    const names = new Map<string, string>();
    const told = (b: Brain): Brain => ({ ...b, stream: (s, m, sig, t) => b.stream(s, [{ role: 'user', content: `- src/f${(m[0] as { content: string }).content.includes('Others have looked') ? 2 : 1}.js` }, ...m.slice(1)], sig, t) });
    const stop = new AbortController();
    const first = run(dir, told(model(() => { if (++asked === 6) { stop.abort(); return new Promise<void>(() => {}); } })), 'told', stop.signal);
    await first;
    const again: string[] = [];
    const r = await run(dir, told(model((a) => { again.push(key(a)); names.set(key(a), a.bytes); })), 'told');
    expect(again.slice(0, 3)).toEqual(['src/f2.js 1', 'src/f2.js 2', 'src/f2.js 3']);
    expect(r.looks.map((l) => l.ended.why)).toEqual(['done', 'done', 'done']);
    expect(r.notes).toHaveLength(18);
  });

  it('does not give a look more time than it had, nor asks again what the end of its time broke off', async () => {
    const dir = folder();
    const limits = { tokens: 1_500_000, ms: 600, rounds: 40 };
    const go = (heard: (a: Ask) => void | Promise<void>) => runLooks({ at: APP, dir, brain: model(heard), hide: (t) => t, signal: new AbortController().signal, how: 'orders', limits });
    const first = await go((a) => (key(a) === 'src/f1.js 2' && !a.bytes.includes('Your room for reading is gone') ? new Promise(() => {}) : undefined));
    expect(first.looks[0]!.ended).toEqual({ why: 'minutes' });
    const heard: string[] = [];
    const r = await go((a) => void heard.push(key(a)));
    expect(heard).toEqual([]);
    expect(looksText(r)).toBe(looksText(first));
  });

  it('does not go on with another model, and keeps what was noted', async () => {
    const { states } = await whole();
    const r = await run(states[7]!, model(() => {}, { model: 'other' }));
    expect(r.looks[0]!.ended).toMatchObject({ why: 'error', error: expect.stringContaining('start a new run') });
    expect(r.notes.length).toBeGreaterThan(0);
  });

  it('is said to be unfinished when nobody starts it again, with how far each look came', async () => {
    const { states } = await whole();
    const text = looksText(leftBy(states[7]!));
    expect(text).toMatch(/Look 1 never finished: it had taken 2 turns and asked for 3 files\. What it had noted is above\./);
    expect(looksText(leftBy(folder()))).toContain('Look 1 never finished: it had not begun to read');
  });

  it('is kept where only its owner can read it', async () => {
    const dir = folder();
    await run(dir, model(() => {}));
    const kept = readdirSync(dir).filter((f) => f.startsWith('talk-'));
    expect(kept).toHaveLength(4);
    for (const f of kept) expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
  });
});
