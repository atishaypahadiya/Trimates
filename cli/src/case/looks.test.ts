import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Brain, ChatMessage, StreamPart } from '../brain/brain.js';
import { makeReader } from './reader.js';
import { grouped, looksText, notesIn, runLooks, type Tried } from './looks.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const folder = (files: Record<string, string> = {}) => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'looks-')));
  dirs.push(at);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, f)), { recursive: true });
    writeFileSync(join(at, f), text);
  }
  return at;
};

const FILES = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`src/f${n}.js`, `export const f${n} = ${n};\n`]));
type Part = { tool: string; input: Record<string, unknown> } | string;
type Turn = { system: string; messages: readonly ChatMessage[]; round: number; look: number; tools: string[] };
function scripted(reply: (t: Turn) => Part[] | Promise<Part[]>): Brain {
  let id = 0;
  const looks = new Map<readonly ChatMessage[], number>();
  const brain: Brain = {
    provider: 'fake',
    model: 'fake',
    listModels: async () => [],
    withModel: () => brain,
    async *stream(system, messages, _signal, tools): AsyncIterable<StreamPart> {
      if (!looks.has(messages)) looks.set(messages, looks.size + 1);
      for (const p of await reply({ system, messages, round: messages.filter((m) => m.role === 'assistant').length, look: looks.get(messages)!, tools: (tools ?? []).map((t) => t.name) }))
        yield typeof p === 'string' ? { type: 'text', text: p } : { type: 'tool_call', call: { id: `c${++id}`, name: p.tool, input: p.input } };
    },
  };
  return brain;
}
const problem = (look: number, n: number, more: object = {}) => ({ title: `Problem ${n}`, wrong: `Look ${look} saw that f${n} is open to everyone.`, follows: `Look ${look}: anyone may read what f${n} holds.`, fix: 'Ask who calls.', sure: true, where: [{ file: `src/f${n}.js`, from: 1, to: 1 }], ...more });
const read = (n: number): Part => ({ tool: 'read_file', input: { path: `src/f${n}.js` } });
const note = (...problems: object[]): Part => ({ tool: 'note', input: { problems } });
const run = (brain: Brain, more: Partial<Parameters<typeof runLooks>[0]> = {}) => runLooks({ at: folder(FILES), dir: folder(), brain, hide: (t) => t, signal: new AbortController().signal, ...more });
const lastOutput = (t: Turn) => {
  const last = t.messages.at(-1)!;
  return last.role === 'tool' ? last.results.map((r) => r.output).join('\n') : '';
};

describe('three looks that write as they go', () => {
  it('has in the report what a look noted, whatever moment it was stopped at', async () => {
    for (let k = 0; k < 10; k++) {
      const stop = new AbortController();
      const noted = new Set<string>();
      let turns = 0;
      const at = 1 + Math.floor(Math.random() * 30);
      const dir = folder();
      const brain = scripted((t) => {
        if (++turns === at) {
          stop.abort();
          return new Promise(() => {});
        }
        // Heard by the model as noted.
        for (const m of t.messages) if (m.role === 'assistant') for (const c of m.toolCalls ?? []) if (c.name === 'note') for (const p of c.input.problems as { wrong: string; follows: string }[]) noted.add(p.wrong).add(p.follows);
        const n = (t.round >> 1) + 1;
        if (n > 6) return ['Done.'];
        if (t.round % 2 === 0) return [read(n)];
        return [note(problem(t.look, n))];
      });
      const r = await run(brain, { dir, signal: stop.signal });
      const text = looksText(r);
      for (const s of noted) expect(text, `stopped at turn ${at}`).toContain(s);
      expect(looksText({ ...r, notes: notesIn(dir) })).toBe(text);
    }
  });

  it('keeps the notes of a look whose model breaks, and lets the others go on', async () => {
    const brain = scripted((t) => {
      if (t.tools.includes('group')) return [{ tool: 'group', input: { problems: [] } }];
      if (t.round === 0) return [note(problem(t.look, t.look))];
      if (t.look === 1) throw new Error('the line went dead');
      return ['Done.'];
    });
    const r = await run(brain);
    expect(r.looks.map((l) => l.ended.why)).toEqual(['error', 'done', 'done']);
    for (const n of [1, 2, 3]) expect(looksText(r)).toContain(`Look ${n} saw that f${n} is open to everyone.`);
    expect(looksText(r)).toContain('Look 1 stopped early');
  });

  it('keeps a note that had come when the turn was cut', async () => {
    for (const how of ['stopped', 'error'] as const) {
      const stop = new AbortController();
      const brain: Brain = { provider: 'fake', model: 'fake', listModels: async () => [], withModel: () => brain, async *stream(): AsyncIterable<StreamPart> {
        yield { type: 'tool_call', call: { id: 'c', name: 'note', input: { problems: [problem(1, 1)] } } };
        if (how === 'error') throw new Error('the line went dead');
        stop.abort();
        await new Promise(() => {});
      } };
      const r = await run(brain, { signal: stop.signal });
      expect(r.looks[0]!.ended.why).toBe(how);
      expect(r.notes[0]?.title).toBe('Problem 1');
    }
  });

  it('gives each look room of its own, so that one cannot use up what another needs', async () => {
    const brain = scripted((t) => {
      if (t.tools.includes('group')) return [{ tool: 'group', input: { problems: [] } }];
      if (t.look === 1) return [note(problem(1, 1)), 'x'.repeat(40_000)];
      return t.round < 2 ? [read(t.round + 1)] : t.round === 2 ? [note(problem(t.look, t.look))] : ['Done.'];
    });
    const r = await run(brain, { limits: { tokens: 60_000, ms: 60_000, rounds: 40 } });
    expect(r.looks.map((l) => l.ended.why)).toEqual(['tokens', 'done', 'done']);
    expect(looksText(r)).toContain('Look 1 saw that f1');
    expect(looksText(r)).toContain('Look 3 saw that f3');
  });

  it('stops giving files to a look that reads on without noting, until it notes or says there is nothing', async () => {
    const outs: string[] = [];
    const brain = scripted((t) => {
      if (t.look !== 1) return ['Done.'];
      if (t.round) outs.push(lastOutput(t));
      return t.round < 4 ? [read(t.round + 1)] : t.round === 4 ? [note()] : t.round === 5 ? [read(5)] : ['Done.'];
    });
    await run(brain);
    expect(outs.slice(0, 3).every((o, i) => o.includes(`export const f${i + 1}`))).toBe(true);
    expect(outs[3]).not.toContain('export const f4');
    expect(outs[3]).toContain('note');
    expect(outs[5]).toContain('export const f5');
  });

  it('lets a look whose room is gone note what it was last shown', async () => {
    const tools: string[][] = [];
    const brain = scripted((t) => {
      if (t.tools.includes('group')) return [{ tool: 'group', input: { problems: [] } }];
      if (t.look !== 1) return ['Done.'];
      tools.push(t.tools);
      return t.tools.length === 1 ? [note(problem(1, 6))] : [read(1), 'x'.repeat(8_000)];
    });
    const r = await run(brain, { limits: { tokens: 60_000, ms: 60_000, rounds: 40 } });
    expect(tools.at(-1)).toEqual(['note']);
    expect(r.looks[0]!.ended.why).toBe('tokens');
    expect(r.notes.map((n) => n.title)).toEqual(['Problem 6']);
    expect(r.looks[0]!.tokens).toBeLessThanOrEqual(60_000 * 0.32);
  });

  it('lets a look whose time is up note what it was last shown', async () => {
    const brain = scripted(async (t) => {
      if (t.tools.includes('group')) return [{ tool: 'group', input: { problems: [] } }];
      if (t.look !== 1) return ['Done.'];
      if (t.tools.length === 1) return [note(problem(1, 6))];
      await new Promise((done) => setTimeout(done, 30));
      return [read(1)];
    });
    const r = await run(brain, { limits: { tokens: 1_500_000, ms: 400, rounds: 1000 } });
    expect(r.looks[0]!.ended.why).toBe('minutes');
    expect(r.notes.map((n) => n.title)).toEqual(['Problem 6']);
  });

  it('ends with the note that says it is the last, and not before what was wrong in it is mended', async () => {
    let turns = 0;
    const brain = scripted((t) => {
      if (t.tools.includes('group')) return [{ tool: 'group', input: { problems: [] } }];
      if (t.look !== 1) return [{ tool: 'note', input: { problems: [], done: true } }];
      turns++;
      return [{ tool: 'note', input: { problems: [t.round ? problem(1, 1) : problem(1, 1, { wrong: '' })], done: true } }];
    });
    const r = await run(brain);
    expect(turns).toBe(2);
    expect(r.looks.map((l) => l.ended.why)).toEqual(['done', 'done', 'done']);
    expect(r.notes).toHaveLength(1);
  });

  it('says how to end only with the last files, once, and after them', async () => {
    const heard: string[] = [];
    let first = '';
    const words = 'go back through all you were shown';
    const r = await run(scripted((t) => {
      if (t.tools.includes('group')) return ['Done.'];
      if (t.look !== 1) return [{ tool: 'note', input: { problems: [], done: true } }];
      first ||= t.system;
      heard.push(lastOutput(t));
      if (t.round === 0) return [read(1)];
      if (t.round < 3) return [{ tool: 'note', input: { problems: [problem(1, t.round)], last: true } }, read(t.round + 1)];
      return [{ tool: 'note', input: { problems: [problem(1, 3)], done: true } }];
    }));
    expect(first).not.toContain(words);
    expect(heard.map((h) => h.split(words).length - 1)).toEqual([0, 0, 1, 0]);
    expect(heard[2]!.indexOf(words)).toBeGreaterThan(heard[2]!.indexOf('1 noted.'));
    expect(heard[2]!.trimEnd()).toMatch(/With that note say that you are done\.$/);
    expect(r.notes).toHaveLength(3);
  });

  it('takes a last note of many problems whole, without another turn', async () => {
    const many = Array.from({ length: 43 }, (_, i) => problem(1, i + 1));
    const r = await run(scripted((t) => (t.round === 0 ? [read(1)] : t.round === 1 ? [{ tool: 'note', input: { problems: many, done: true } }] : ['One turn too many.'])));
    expect(r.notes).toHaveLength(3 * 43);
    expect(r.looks.map((l) => l.turns)).toEqual([2, 2, 2]);
  });

  it('asks once for what was said and not noted', async () => {
    const brain = scripted((t) => {
      if (t.look !== 1) return ['Done.'];
      if (t.round === 0) return [`Problem 1: f1 is open to everyone. ${'It holds what customers wrote. '.repeat(10)}`];
      return t.round === 1 ? [note(problem(1, 1))] : ['Done.'];
    });
    expect((await run(brain)).notes).toHaveLength(1);
  });

  it('refuses a note that does not say what is wrong or what follows, and takes the others of the same turn', async () => {
    let said = '';
    const brain = scripted((t) => {
      if (t.look !== 1) return ['Done.'];
      if (t.round === 1) said = lastOutput(t);
      return t.round === 0 ? [note(problem(1, 1), problem(1, 2, { follows: ' ' }))] : ['Done.'];
    });
    const r = await run(brain);
    expect(r.notes.map((n) => n.title)).toEqual(['Problem 1']);
    expect(said).toContain('follows');
  });

  it('reads the notes of a run that was killed while it wrote one', () => {
    const dir = folder();
    appendFileSync(join(dir, 'look-1.jsonl'), `${JSON.stringify(problem(1, 1))}\n${JSON.stringify(problem(1, 2)).slice(0, 60)}`);
    expect(notesIn(dir).map((n) => [n.n, n.look, n.title])).toEqual([[1, 1, 'Problem 1']]);
  });
});

describe('what a look begins with, and what nobody read', () => {
  const firsts = async (how: 'same' | 'orders' | 'told', files = FILES) => {
    const asks: string[] = [];
    const brain = scripted((t) => {
      if (t.tools.includes('group')) return [{ tool: 'group', input: { problems: [] } }];
      if (t.round) return ['Done.'];
      asks[t.look - 1] = (t.messages[0] as { content: string }).content;
      return [read(1), note(problem(t.look, t.look))];
    });
    return { asks, r: await run(brain, { how, at: folder(files) }) };
  };

  it('names in the report the files that no look read, and those read in part', async () => {
    const { r } = await firsts('same', { ...FILES, 'src/f1.js': 'a\n'.repeat(700) });
    expect(looksText(r)).toContain('Not read: 5 of 6 files of code. Nothing above speaks for them: src/f2.js, src/f3.js');
    expect(looksText(r)).toContain('Read only in part: src/f1.js.');
  });

  it('gives three looks the same words, or other files to begin with, or what was found so far', async () => {
    const same = (await firsts('same')).asks;
    expect(new Set(same).size).toBe(1);
    expect(same[0]).toBe("Check this app's security, load and design.");
    const WEB = { ...FILES, 'src/api.js': "app.get('/a', a);", 'src/db.js': 'db.query(x)', 'src/P.jsx': '<p/>' };
    const orders = (await firsts('orders', WEB)).asks;
    expect(orders.map((a) => /^- (.*)$/m.exec(a)?.[1])).toEqual(['src/api.js', 'src/db.js', 'src/P.jsx']);
    const told = (await firsts('told')).asks;
    expect(told[0]).not.toContain('Look 1 saw');
    expect(told[2]).toContain('Look 1 saw that f1');
    expect(told[2]).toContain('Look 2 saw that f2');
  });

  it('says of an app that is too large what to read first', async () => {
    const { asks } = await firsts('same', { ...FILES, 'src/api.js': "app.get('/a', a);", 'src/big.js': 'x'.repeat(450_000) });
    expect(asks[0]).toContain('larger than you can read in full');
    expect(/^- (.*)$/m.exec(asks[0]!)?.[1]).toBe('src/api.js');
  });
});

describe('the writer, who can only group', () => {
  const notes = [1, 2, 3].flatMap((look) => [1, 2].map((n) => ({ ...problem(look, n, look === 2 ? { sure: false } : {}), look, n: (look - 1) * 2 + n })));

  it('prints every sentence of every look, whatever numbers come back', () => {
    for (const same of [[], [[1, 3, 5]], [[1, 2, 3, 4, 5, 6]], [[1, 3], [3, 5]], [[1, 99], ['x', 2]], 'nonsense', [[1, 1]], null]) {
      const text = looksText({ notes, groups: grouped(Array.isArray(same) ? same.map((notes) => ({ notes, harm: 'slow' })) : same, notes), looks: [] });
      for (const n of notes) for (const s of [n.wrong, n.follows]) expect(text, JSON.stringify(same)).toContain(s);
    }
  });

  it('tells a problem as sure when one look was sure of it, and once when two said the same words', () => {
    const twice = [notes[0]!, { ...notes[0]!, n: 2, look: 2, sure: false }];
    const text = looksText({ notes: twice, groups: grouped([{ notes: [1, 2], harm: 'slow' }], twice), looks: [] });
    expect(text.split(notes[0]!.wrong)).toHaveLength(2);
    expect(text).toContain('Likely: Problem 1');
    expect(text).not.toContain('Worth a look');
  });

  it('hides no problem under the title of another it was joined with', () => {
    const two = [{ ...problem(1, 1), title: 'AI answers are trusted', look: 1, n: 1 }, { ...problem(2, 2), title: 'The AI call has no time limit', look: 2, n: 2 }];
    const lines = looksText({ notes: two, groups: grouped([{ notes: [1, 2], harm: 'slow' }], two), looks: [] }).split('\n');
    for (const x of two) expect(lines.some((l) => l.includes(`${x.title}`) && l.length < 200)).toBe(true);
  });

  it('puts the worst harm first, then what is sure, and what it gave no harm last', () => {
    const list = [1, 2, 3, 4].map((n) => ({ ...problem(1, n, { sure: n !== 3 }), look: 1, n }));
    const text = looksText({ notes: list, groups: grouped([{ notes: [1], harm: 'rough' }, { notes: [3], harm: 'exposed' }, { notes: [4], harm: 'exposed' }, { notes: [2], harm: 'odd' }], list), looks: [] });
    expect([...text.matchAll(/^(?:Likely|Worth a look): Problem (\d)/gm)].map((m) => m[1])).toEqual(['4', '3', '1', '2']);
    expect(text).toContain('4 problems');
  });

  it('gives a joined problem the worst harm it was given', () => {
    const list = [1, 2, 3].map((n) => ({ ...problem(1, n), look: 1, n }));
    expect(grouped([{ notes: [1, 2], harm: 'rough' }, { notes: [2, 3], harm: 'stops' }], list)).toEqual([{ notes: [1, 2, 3], harm: 'stops' }]);
  });

  it('is told apart from the looks when it fails: every note stands by itself then', async () => {
    const brain = scripted((t) => {
      if (t.tools.includes('group')) throw new Error('gone');
      return t.round ? ['Done.'] : [note(problem(t.look, 1))];
    });
    const r = await run(brain);
    expect(r.groups).toHaveLength(3);
    expect(looksText(r)).toContain('were not put together');
  });
});

describe('the smaller things on the screen', () => {
  const list = [1, 2, 3, 4].map((n) => ({ ...problem(1, n, { sure: n !== 3 }), look: 1, n }));
  const r = { notes: list, groups: grouped([{ notes: [1], harm: 'exposed' }, { notes: [2, 4], harm: 'rough' }, { notes: [3], harm: 'rough' }], list), looks: [] };

  it('are one line each, every joined problem by its own name, under a heading with their count and the file', () => {
    const lines = looksText(r, '/kept/report.md').split('\n');
    const at = lines.indexOf('Smaller things: 2, in full in /kept/report.md');
    expect(at).toBeGreaterThan(0);
    const small = lines.slice(at + 1).filter(Boolean).slice(0, 2);
    for (const title of [list[1]!.title, list[3]!.title]) expect(small[0]).toContain(title);
    expect(small[0]).toMatch(/^Likely: /);
    expect(small[1]).toContain(`Worth a look: ${list[2]!.title}`);
    for (const n of [2, 3, 4]) expect(lines.join('\n')).not.toContain(list[n - 1]!.wrong);
    expect(lines).toContain(list[0]!.wrong);
  });

  it('are whole where no file is named, under the same count', () => {
    const text = looksText(r);
    expect(text).toContain('Smaller things: 2');
    for (const n of list) for (const s of [n.wrong, n.follows, n.fix]) expect(text).toContain(s);
  });
});

describe('what came of the requests that were sent to a copy', () => {
  const list = [1, 2, 3, 4].map((n) => ({ ...problem(1, n), look: 1, n }));
  const groups = grouped([1, 2, 3, 4].map((n) => ({ notes: [n], harm: 'exposed' })), list);
  const part = (state: 'held' | 'shown' | 'seen' | 'refuted' | 'none', said: string) => ({ state, said });
  const told = (...tried: Tried[]) => looksText({ notes: list, groups, looks: [], tried });
  const order = (text: string) => [...text.matchAll(/^(Proved|Likely|Worth a look): Problem (\d)/gm)].map((m) => `${m[1]} ${m[2]}`);

  it('calls a problem proved only when the copy held all of it', () => {
    const text = told({ problem: 3, state: 'held', parts: [part('held', 'B read what A wrote')] }, { problem: 4, state: 'seen', parts: [part('held', 'B changed what A wrote')], partly: 'the deletes' });
    expect(order(text)).toEqual(['Proved 3', 'Likely 4', 'Likely 1', 'Likely 2']);
    expect(text).toContain('Tried on a running copy of the app: B read what A wrote.');
    expect(text).toContain('Tried on a running copy of the app: B changed what A wrote. Not tried: the deletes.');
  });

  it('never takes out a problem that was refuted, and puts it last among those as harmful', () => {
    const text = told({ problem: 1, state: 'refuted', parts: [part('refuted', 'B was turned away')] });
    expect(order(text)).toEqual(['Likely 2', 'Likely 3', 'Likely 4', 'Worth a look 1']);
    for (const s of [list[0]!.wrong, list[0]!.follows, 'Tried on a running copy of the app, and it did not happen: B was turned away.']) expect(text).toContain(s);
    expect(text).toContain('4 problems');
  });

  it('lowers nothing for one part that was refuted beside one that was seen', () => {
    const text = told({ problem: 1, state: 'seen', parts: [part('seen', 'B read it'), part('refuted', 'B could not change it')] });
    expect(order(text)[0]).toBe('Likely 1');
    expect(text).toContain('it did not happen: B could not change it.');
  });

  it('calls a problem of several faults proved only when each was tried and held, and names each', () => {
    const one = { problem: 2, claim: 'Anyone reads it.', state: 'held' as const, parts: [part('held', 'nobody read it')] };
    const two = { problem: 2, claim: 'Anyone deletes it.', state: 'held' as const, parts: [part('held', 'nobody deleted it')] };
    expect(order(told(one, two))[0]).toBe('Proved 2');
    expect(told(one, two)).toContain('Tried on a running copy of the app: Anyone deletes it. What came of it: nobody deleted it.');
    for (const other of [{ ...two, state: 'none' as const, parts: [] }, { ...two, state: 'shown' as const, parts: [part('shown', 'it went away')] }]) expect(order(told(one, other))[0]).toBe('Likely 2');
    const text = looksText({ notes: list, groups, looks: [], tried: [one], untried: [{ problem: 2, claim: 'The page shows it twice.', why: 'only a page shows it' }] });
    expect(order(text)[0]).toBe('Likely 2');
    expect(text).toContain('Not tried: The page shows it twice (only a page shows it).');
  });

  it('puts a problem down only when every fault of it was refuted', () => {
    const no = (claim: string) => ({ problem: 1, claim, state: 'refuted' as const, parts: [part('refuted', 'B was turned away')] });
    expect(order(told(no('One.'), no('Two.')))[3]).toBe('Worth a look 1');
    expect(order(told(no('One.'), { ...no('Two.'), state: 'none', parts: [part('none', 'it did not start')] }))[0]).toBe('Likely 1');
  });

  it('says of a plan without an answer only that there was none, and nothing beside the problem', () => {
    const text = told({ problem: 2, state: 'none', parts: [part('none', 'nobody could sign up')] });
    expect(order(text)).toEqual(['Likely 1', 'Likely 2', 'Likely 3', 'Likely 4']);
    expect(text).not.toContain('nobody could sign up');
    expect(text).toContain('For 1 problem requests were sent to a running copy and gave no answer.');
  });
});

describe('a file too large to show in full', () => {
  it('is never said to end where the loaded part ends', () => {
    const reader = makeReader(folder({ 'big.txt': `${'x'.repeat(99)}\n`.repeat(20_000) }), (t) => t);
    const first = reader.read('big.txt');
    const loaded = reader.length('big.txt');
    expect(loaded).toBeLessThan(20_000);
    expect(first).toMatch(new RegExp(`lines \\d+ to ${loaded} not shown`));
    expect(first).toContain('goes on after that');
    expect(() => reader.read('big.txt', 19_000)).toThrow('too large');
  });
});
