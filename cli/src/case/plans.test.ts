import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Brain, ChatMessage, StreamPart } from '../brain/brain.js';
import type { Note, Problem } from './looks.js';
import { type PlansInput, writePlans } from './plans.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const folder = (files: Record<string, string> = {}) => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'plans-')));
  dirs.push(at);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, f)), { recursive: true });
    writeFileSync(join(at, f), text);
  }
  return at;
};
const CODE = Array.from({ length: 80 }, (_, i) => `line${i + 1}();`).join('\n');
const note = (n: number, line: number): Note => ({ n, look: 1, title: `Problem ${n}`, wrong: `Line ${line} asks nobody.`, follows: 'Anyone may.', fix: 'Ask.', sure: true, where: [{ file: 'src/app.js', from: line, to: line }] });
type Turn = { round: number; system: string; first: string; last: string };
function scripted(reply: (t: Turn) => { name: string; input: Record<string, unknown> }[] | string): Brain {
  const brain: Brain = {
    provider: 'fake', model: 'fake', listModels: async () => [], withModel: () => brain,
    async *stream(system, messages: readonly ChatMessage[]): AsyncIterable<StreamPart> {
      const round = messages.filter((m) => m.role === 'assistant').length;
      const m = messages.at(-1)!;
      const r = reply({ round, system, first: messages[0]!.role === 'user' ? messages[0]!.content : '', last: m.role === 'tool' ? m.results.map((x) => x.output).join('\n') : m.role === 'user' ? m.content : '' });
      if (typeof r === 'string') yield { type: 'text', text: r };
      else for (const [i, call] of r.entries()) yield { type: 'tool_call', call: { id: `${round}-${i}`, ...call } };
    },
  };
  return brain;
}
const PART = { kind: 'shows', steps: [{ id: 'a', by: 'nobody', send: 'GET /notes' }], ask: { step: 'a', status: 500 } };
const NOTES = [note(1, 5), note(2, 60), note(3, 6)];
const GROUPS: Problem[] = [{ notes: [1], harm: 'rough' }, { notes: [2], harm: 'exposed' }, { notes: [3] }];
const BAD = 'its route is none of the app';
const run = (brain: Brain, more: Partial<PlansInput> = {}) => {
  const dir = folder();
  return writePlans({ at: folder({ 'src/app.js': CODE }), dir, brain, hide: (t) => t, signal: new AbortController().signal, notes: NOTES, groups: GROUPS, routes: ['GET /notes'], check: (p) => (JSON.stringify(p).includes('/nowhere') ? BAD : undefined), tokens: 500_000, ms: 60_000, ...more }).then((r) => ({ ...r, dir }));
};
const plan = (...plans: object[]) => [{ name: 'plan', input: { plans } }];

describe('the plans written after the grouping', () => {
  it('shows the worst problem first, with the code at its lines once and no more of the file', async () => {
    let first = '';
    await run(scripted((t) => ((first = t.first), 'done')));
    expect(first.indexOf('2. Problem 2')).toBeLessThan(first.indexOf('1. Problem 1'));
    expect(first).toContain('60\tline60();');
    expect(first.split('6\tline6();').length).toBe(2);
    expect(first).not.toContain('line35();');
  });

  it('takes a plan for its problem, in words of the program, and says what is still open', async () => {
    let told = '';
    const r = await run(scripted((t) => (t.round === 0 ? plan({ problem: 2, parts: [PART], partly: 'whether it can be changed' }) : ((told ||= t.last), 'done'))));
    expect(r.plans).toEqual([{ problem: 2, plan: { id: 'p2.1', claim: 'Problem 2', partly: 'whether it can be changed', parts: [PART] } }]);
    expect(told).toContain('Without a plan or a reason: 1, 3.');
    expect(JSON.parse(readFileSync(join(r.dir, 'plans.jsonl'), 'utf8'))).toEqual(r.plans[0]);
  });

  it('takes a word that says nothing was left out for what it means', async () => {
    const r = await run(scripted((t) => (t.round === 0 ? plan({ problem: 1, parts: [PART], partly: 'None.' }, { problem: 2, parts: [PART], partly: 'Nothing' }, { problem: 3, parts: [PART], partly: 'None of the deletes' }) : 'done')));
    expect(r.plans.map((p) => p.plan.partly)).toEqual([undefined, undefined, 'None of the deletes']);
  });

  it('sends a refused plan back with the reason, three times and no more', async () => {
    const heard: string[] = [];
    const wrong = { ...PART, steps: [{ id: 'a', by: 'nobody', send: 'GET /nowhere' }] };
    const r = await run(scripted((t) => (heard.push(t.last), t.round < 4 ? plan({ problem: 1, parts: [wrong] }) : 'done')));
    expect(heard[1]).toContain(`Problem 1 refused: ${BAD}.`);
    expect(heard[4]).toContain('was refused 3 times');
    expect(r.plans).toEqual([]);
    expect(r.refused).toEqual([{ problem: 1, why: BAD }]);
  });

  it('takes a plan for each fault of a problem, and the fault no request can try beside them', async () => {
    const wrong = { ...PART, steps: [{ id: 'a', by: 'nobody', send: 'GET /nowhere' }] };
    const heard: string[] = [];
    const r = await run(scripted((t) => (heard.push(t.last), t.round === 0
      ? [{ name: 'plan', input: { plans: [{ problem: 2, fault: 1, claim: 'Anyone reads it.', parts: [PART] }, { problem: 2, fault: 2, claim: 'Anyone deletes it.', parts: [wrong] }], left: [{ problem: 2, fault: 3, claim: 'The page shows it twice.', why: 'only a page shows it' }, { problem: 1, why: 'only a build' }, { problem: 3, why: 'only a build' }], done: true } }]
      : t.round === 1 ? plan({ problem: 2, fault: 2, claim: 'Anyone deletes it.', parts: [PART] }) : 'done')));
    expect(heard[1]).toContain(`Problem 2, fault 2 refused: ${BAD}.`);
    expect(heard[1]).toContain('Without a plan or a reason: 2.');
    expect(r.plans.map((p) => [p.problem, p.plan.id, p.plan.claim])).toEqual([[2, 'p2.1', 'Anyone reads it.'], [2, 'p2.2', 'Anyone deletes it.']]);
    expect(r.left[0]).toEqual({ problem: 2, claim: 'The page shows it twice.', why: 'only a page shows it' });
    expect(r.refused).toEqual([]);
  });

  it('gives every plan the way in, also those written before it was right', async () => {
    const people = (path: string) => ({ signIn: { send: `POST ${path}`, json: {} } });
    const r = await run(scripted((t) => (t.round === 0 ? [{ name: 'plan', input: { people: people('/nowhere'), plans: [{ problem: 1, parts: [PART] }] } }] : t.round === 1 ? [{ name: 'plan', input: { people: people('/login'), plans: [{ problem: 2, parts: [PART] }] } }] : 'done')));
    expect(r.plans.map((p) => p.plan.people)).toEqual([people('/login'), people('/login')]);
  });

  it('ends when every problem has a plan or a reason, and keeps the reason', async () => {
    let rounds = 0;
    const r = await run(scripted(() => (rounds++, [{ name: 'plan', input: { plans: [{ problem: 1, parts: [PART] }], left: [{ problem: 2, why: 'only a build shows it' }, { problem: 3, why: '' }] } }])));
    expect(rounds).toBe(1);
    expect(r.left).toEqual([{ problem: 2, why: 'only a build shows it' }, { problem: 3, why: 'no reason was given' }]);
    expect(r.ended).toEqual({ why: 'done' });
  });

  it('asks nothing when no route is known', async () => {
    const r = await run(scripted(() => { throw new Error('asked'); }), { routes: [] });
    expect(r).toMatchObject({ plans: [], ended: { why: 'done' }, tokens: 0 });
    expect(r.left).toHaveLength(3);
  });
});
