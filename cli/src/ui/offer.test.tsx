import { afterEach, describe, expect, it } from 'vitest';
import { permitOfCall } from '../agent/loop.js';
import { answer, at, QUIET_MS, renderAt, shows, unmountAll } from '../test/render.js';
import { SessionRules } from '../tools/permissions.js';
import type { OfferAnswer, OfferRequest, Permit } from '../tools/types.js';
import { type Asking, permitOver } from './conversation.js';
import { OfferPermission } from './offer.js';
import { ANSWER_GUARD_MS } from './permission.js';

afterEach(unmountAll);

const REQUEST: OfferRequest = {
  at: 1,
  of: 3,
  unasked: 0,
  facts: [['Changes', 'A list shows at most 200 rows.'], ['Why', 'One request can ask for the whole table.'], ['Files', 'api/list.js'], ['Edits by', 'Erlang'], ['Tried', 'not yet. Once you take it, a fresh copy shows whether the app still answers as before. The copy cannot show that the problem is gone: that is only read in the code']],
  diff: [{ path: 'api/list.js', hunks: [{ oldStart: 1, newStart: 1, lines: [{ type: '-', text: 'const n = q.n;' }, { type: '+', text: 'const n = Math.min(q.n, 200);' }] }] }],
};
const TITLE = 'Offer 1 of 3: change what your users get?';
const box = (request = REQUEST, columns = 80, rows = 40) => {
  const said: OfferAnswer[] = [];
  return { said, r: renderAt(<OfferPermission request={request} onAnswer={(a) => said.push(a)} />, columns, rows) };
};
const quiet = () => new Promise((resolve) => setTimeout(resolve, ANSWER_GUARD_MS + 100));

describe('the question for an offer', () => {
  for (const columns of [60, 80, 120])
    it(`says what changes, why and where, and the key for each answer, at ${columns} columns`, async () => {
      const frame = await shows(box(REQUEST, columns).r, TITLE);
      for (const said of ['Changes', 'Why', 'Files', 'Edits by', 'Tried', 't to take it', 'l to leave it', 'r to leave all the rest', 'ctrl+o for the diff']) expect(frame).toContain(said);
      expect(frame).not.toContain('Math.min');
      expect(frame.split('\n').every((l) => [...l.trimEnd()].length <= columns)).toBe(true);
    });

  it.each([['t', 'take'], ['l', 'leave'], ['r', 'leave-rest'], ['\x1b', 'leave-rest']] as const)('takes one key: %j is %s', async (key, want) => {
    const { r, said } = box();
    await shows(r, TITLE);
    await quiet();
    r.stdin.write(key);
    await quiet();
    expect(said).toEqual([want]);
  });

  it('is never taken by Enter, a number, a space, another letter or a pasted word', async () => {
    const { r, said } = box();
    await shows(r, TITLE);
    await quiet();
    for (const key of ['\r', '\n', '1', ' ', 'y', 'take', 't\r', '\x14', '\x1b[A', '\x1b[B']) {
      r.stdin.write(key);
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    }
    expect(said).toEqual([]);
  });

  it('takes no answer from what was being typed when it came up', async () => {
    const { r, said } = box();
    await at(r, TITLE, 't', 't', 't');
    expect(said).toEqual([]);
    await answer(r, TITLE, ANSWER_GUARD_MS, 't').catch(() => {});
    expect(said[0]).toBe('take');
  });

  it('shows the diff before the key is pressed, and scrolls one longer than the window', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => ({ type: '+' as const, text: `line number ${i};` }));
    const { r, said } = box({ ...REQUEST, diff: [{ path: 'api/list.js', hunks: [{ oldStart: 1, newStart: 1, lines }] }] }, 80, 30);
    await shows(r, TITLE);
    r.stdin.write('\x0f');
    const open = await shows(r, 'line number 0;');
    expect(open).not.toContain('line number 79;');
    expect(open.trimEnd().split('\n').length).toBeLessThanOrEqual(25);
    expect(open).toContain('t to take it');
    for (let i = 0; i < 90; i++) r.stdin.write('\x1b[B');
    await shows(r, 'line number 79;');
    expect(said).toEqual([]);
  });

  it('says how many offers it will not ask about', async () => {
    expect(await shows(box({ ...REQUEST, unasked: 3 }).r, TITLE)).toContain('3 more are in the report');
    expect(await shows(box({ ...REQUEST, unasked: 1 }).r, TITLE)).toContain('1 more is in the report');
  });

  it('shows words that carry control characters without them', async () => {
    const frame = await shows(box({ ...REQUEST, facts: [['Changes', 'a\x1b[2Jb\u202ec']] }).r, TITLE);
    expect(frame).not.toMatch(/\x1b\[2J|\u202e/);
  });
});

describe('the permit of a turn', () => {
  const over = (signal: AbortSignal) => {
    const queue: Asking[] = [];
    let id = 0;
    const permit = permitOver(new SessionRules(), signal, { next: () => ++id, put: (a) => void queue.push(a), drop: (a) => void queue.splice(queue.indexOf(a), 1), declined: () => {} });
    return { permit, queue };
  };

  it('asks about an offer with a question of its own, which an answer to a command cannot answer', async () => {
    const { permit, queue } = over(new AbortController().signal);
    const asked = permit.offer!(REQUEST, 'call-1');
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ offer: REQUEST, call: 'call-1' });
    expect(queue[0]).not.toHaveProperty('request');
    (queue[0] as Extract<Asking, { offer: OfferRequest }>).answer('take');
    expect(await asked).toBe('take');
    expect(queue).toEqual([]);
  });

  it('has no answer for one when the turn is stopped, before the question or while it is up', async () => {
    const stop = new AbortController();
    const { permit, queue } = over(stop.signal);
    const asked = permit.offer!(REQUEST);
    stop.abort();
    expect(await asked).toBe('none');
    expect(queue).toEqual([]);
    expect(await permit.offer!(REQUEST)).toBe('none');
  });

  it('is carried to a tool call with the id of the call, and stays missing where there is none', async () => {
    const calls: unknown[] = [];
    const base: Permit = { rules: new SessionRules(), ask: async () => 'once', declined: () => {} };
    const whole = permitOfCall({ ...base, offer: async (_r, call) => (calls.push(call), 'leave') }, 'c7');
    expect(await whole.offer!(REQUEST)).toBe('leave');
    expect(calls).toEqual(['c7']);
    expect(permitOfCall(base, 'c7').offer).toBeUndefined();
  });
});
