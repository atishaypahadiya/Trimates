import { describe, expect, it } from 'vitest';
import { startRun } from '../tools/run.js';
// @ts-expect-error a plain script, with no types
import { mark, runWith, tally } from '../../scripts/routing-score.mjs';

const specs = [startRun.spec];
const fixing = runWith(['kerckhoffs'], true);
const run = (input: Record<string, unknown>) => ({ tool: 'start_run', input });

// GPT review of e36bf4f6, finding 15.
describe('the routing check', () => {
  it('marks right only input the tool itself takes', () => {
    expect(mark(specs, run({ inspectors: ['kerckhoffs'], fix: true }), fixing)).toEqual({ mark: 'right' });
    expect(mark(specs, run({ inspector: 'kerckhoffs', fix: true }), fixing)).toEqual({ mark: 'wrong', why: 'start_run has no inspector' });
    expect(mark(specs, run({ inspectors: ['kerckhoffs'], fix: 'false' }), fixing)).toEqual({ mark: 'wrong', why: 'start_run does not take "false" as fix' });
    expect(mark(specs, run({ inspectors: ['nmap'] }), () => true).mark).toBe('wrong');
    expect(mark(specs, run({}), () => true).mark).toBe('wrong');
    expect(mark(specs, run({ continue: 'last' }), () => true).mark).toBe('right');
  });

  it('is no result when the model could not be asked', () => {
    const unasked = mark(specs, { tool: 'error', input: {}, text: 'usage limit' }, fixing);
    expect(unasked).toEqual({ mark: 'unasked', why: 'usage limit' });
    expect(tally(['right', 'unasked'])).toEqual({ ok: false, said: '1 of 2 right, but 1 got no decision from the model, so this is not a result' });
    expect(tally([])).toMatchObject({ ok: false });
    expect(tally(['right', 'wrong'])).toEqual({ ok: true, said: '1 of 2 right' });
  });
});
