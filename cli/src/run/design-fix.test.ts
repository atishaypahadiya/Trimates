import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { type DesignChange, designLoop, type Measured } from './design-fix.js';
import type { Look } from './design-looks.js';

const change = (name: string): DesignChange => ({ name, findings: [{ rule: name, severity: 'medium', file: `${name}.css`, line: 1, message: 'm', cause: { file: `${name}.css`, line: 1 } } as Finding] });
const WHO = { tag: 'p', classes: '', words: 'A word' };
const look = (found: string[], cut: string[] = []): Look => ({
  seen: [{ page: '/', width: 390, landed: '/', status: 200, controls: [], rows: [], lines: [], faults: cut.map((words) => ({ check: 'cut' as const, who: { ...WHO, words }, by: 0 })) }],
  found: found.map((check) => ({ check, cause: `rule|.${check}`, file: `${check}.css`, head: `${check}.`, pages: ['/'] })),
});
const ALL = ['a', 'b', 'c', 'd'];

// An app where each change mends its own finding, and harm says what a set of changes breaks besides.
function app(names: string[], harm: (on: string[]) => { cut?: string[]; still?: string[]; error?: string; broke?: string } = () => ({}), over: { refuses?: string[]; before?: Measured | { error: string }; tree?: string } = {}) {
  const changes = names.map(change);
  const measured: string[][] = [];
  let on: string[] = [];
  const steps = {
    put: async (list: DesignChange[]) => {
      on = list.map((c) => c.name).filter((n) => !over.refuses?.includes(n));
      return { head: `h-${on.join('')}`, tree: `t-${on.join('')}`, refused: new Map(list.filter((c) => over.refuses?.includes(c.name)).map((c) => [c, 'the place has changed'])) };
    },
    measure: async (before?: Measured) => {
      if (!before) return over.before ?? { looks: [look(ALL), look(ALL)] as const, tree: 't-' };
      measured.push([...on]);
      const h = harm(on);
      if (h.error) return { error: h.error };
      const l = look([...ALL.filter((x) => !on.includes(x)), ...(h.still ?? [])], h.cut);
      return { looks: [l, l] as const, tree: over.tree ?? `t-${on.join('')}`, ...(h.broke ? { broke: h.broke } : {}) };
    },
  };
  return { changes, measured, steps, at: () => on };
}
const outcomes = (r: Awaited<ReturnType<typeof designLoop>>) => Object.fromEntries([...r.outcomes].map(([c, o]) => [c.name, o.kept ? 'kept' : o.reason]));

describe('putting design edits in', () => {
  it('measures them all together once, and keeps them when each point is gone and nothing got worse', async () => {
    const a = app(['a', 'b']);
    const r = await designLoop(a.changes, a.steps);
    expect(outcomes(r)).toEqual({ a: 'kept', b: 'kept' });
    expect(r).toMatchObject({ head: 'h-ab', pages: ['/'], widths: [390], rounds: 1 });
    expect(a.at()).toEqual(['a', 'b']);
  });

  it('halves them when something got worse, keeps the ones that hold together, and puts the other back with what it did', async () => {
    const a = app(ALL, (on) => (on.includes('c') ? { cut: ['Invoices'] } : {}));
    const r = await designLoop(a.changes, a.steps);
    expect(a.measured).toEqual([ALL, ['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'b', 'c']]);
    // Four rounds is the most, so the last one waits with a reason of its own.
    expect(outcomes(r)).toEqual({ a: 'kept', b: 'kept', c: 'with it, "Invoices" is cut off on / at 390 px', d: 'it was put in beside an edit that made a page worse, and no round was left to measure it without that one' });
    expect(a.at()).toEqual(['a', 'b']);
  });

  it('never measures more than four times, and keeps only what was measured as it stands', async () => {
    const a = app(ALL, () => ({ cut: ['Invoices'] }));
    const r = await designLoop(a.changes, a.steps);
    expect(a.measured).toHaveLength(4);
    expect(r.head).toBeUndefined();
    expect(Object.values(outcomes(r)).every((o) => o !== 'kept')).toBe(true);
    expect(a.at()).toEqual([]);
  });

  it('puts back an edit whose point is still there, and measures the others again without it', async () => {
    const a = app(['a', 'b'], (on) => (on.includes('b') ? { still: ['b'] } : {}));
    const r = await designLoop(a.changes, a.steps);
    expect(a.measured).toEqual([['a', 'b'], ['a']]);
    expect(outcomes(r)).toEqual({ a: 'kept', b: 'what it was made for was still there with it in' });
  });

  it('counts an app that no longer starts, and one that broke elsewhere, as worse', async () => {
    const a = app(['a'], () => ({ error: 'the app did not answer in the VM' }));
    expect(outcomes(await designLoop(a.changes, a.steps))).toEqual({ a: 'with it, the app did not answer in the VM' });
    const b = app(['a'], () => ({ broke: 'GET / now answers 500' }));
    expect(outcomes(await designLoop(b.changes, b.steps))).toEqual({ a: 'with it, GET / now answers 500' });
  });

  it('tries nothing the copy does not show, and nothing at all when the copy could not be measured before', async () => {
    const gone = { looks: [look(['a']), look(['a'])] as const, tree: 't-' };
    const a = app(['a', 'b'], undefined, { before: gone });
    expect(outcomes(await designLoop(a.changes, a.steps))).toEqual({ a: 'kept', b: 'the copy in the VM does not show what it is for, so nothing could tell whether it helps' });
    expect(a.measured).toEqual([['a']]);
    const none = app(['a'], undefined, { before: { error: 'the browser did not start' } });
    expect(outcomes(await designLoop(none.changes, none.steps))).toEqual({ a: 'the pages could not be measured without it: the browser did not start' });
    expect(none.measured).toEqual([]);
  });

  it('leaves out an edit that no longer fits, without a round of its own', async () => {
    const a = app(['a', 'b'], undefined, { refuses: ['b'] });
    const r = await designLoop(a.changes, a.steps);
    expect(outcomes(r)).toEqual({ a: 'kept', b: 'the place has changed' });
    expect(r.rounds).toBe(1);
  });

  it('keeps nothing when the run is stopped, or when what was measured is not what was put in', async () => {
    const stop = new AbortController();
    const a = app(['a', 'b'], () => (stop.abort(), { cut: ['Invoices'] }));
    expect(outcomes(await designLoop(a.changes, a.steps, stop.signal))).toEqual({ a: 'the run was stopped before it was measured', b: 'the run was stopped before it was measured' });
    expect(a.measured).toHaveLength(1);
    const other = app(['a'], undefined, { tree: 't-other' });
    expect(outcomes(await designLoop(other.changes, other.steps))).toEqual({ a: 'with it, the files in the VM were not the ones of the branch' });
  });
});
