import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { grouped, looksText, type Note } from './looks.js';
import { judged, seenNotes } from './looks-proof.js';
import type { CopyProof, Tried } from './prove.js';

const GET = 'GET /orders/:id';
const POST = 'POST /orders';
const finding = (over: Partial<Finding> = {}): Finding => ({ rule: 'object-ownership', severity: 'high', file: 'src/orders.js', line: 7, message: 'Another account could read the order.', routes: [GET], ...over });
const seen = (over: Partial<Finding> = {}, on = [GET]): Tried => ({ at: 0, copy: 0, finding: finding(over), state: 'seen', on });
const copyOf = (tried: Tried[], rows: CopyProof['probes'][number]['rows'] = [], more: Partial<CopyProof['probes'][number]> = {}): CopyProof => ({ tried, copies: [{ start: 'npm start', started: true, ms: 1, reports: [] }], ask: [], said: [], partial: [], probes: [{ dir: '', rows, copy: 0, ...more }] });
const told = (n: number, over: Partial<Note> = {}): Note => ({ n, look: 1, title: `Problem ${n}`, wrong: `${GET} gives any order to anyone.`, follows: 'Customers read the orders of others.', fix: 'Ask whose it is.', sure: true, where: [{ file: 'src/orders.js', from: 6, to: 9 }], ...over });
const report = (notes: Note[], problems: unknown, copy?: CopyProof) => {
  const all = [...notes, ...(copy ? seenNotes(copy, notes.length) : [])];
  const r = { notes: all, groups: grouped(problems, all), looks: [] };
  return copy ? judged(r, copy) : r;
};
const one = (tries: object[] = []) => [{ notes: [1], harm: 'exposed', tries }];
const TRY = { rule: 'object-ownership', route: GET };

describe('what the running copy says of a problem the looks told', () => {
  it('proves it when the copy showed it and both name the same route or the same lines', () => {
    const text = looksText(report([told(1)], [{ notes: [1, 2], harm: 'exposed' }], copyOf([seen()])));
    expect(text).toContain('Proved: Problem 1');
    expect(text).toContain(`On a running copy of the app: Another account could read the order. Seen on ${GET}.`);
  });

  it('does not take the word of the model that two are the same', () => {
    const other = told(1, { wrong: 'The list has no paging.', where: [{ file: 'src/list.js', from: 1, to: 2 }] });
    const r = report([other], [{ notes: [1, 2], harm: 'exposed' }], copyOf([seen()]));
    expect(r.groups.map((g) => g.notes)).toEqual([[1], [2]]);
    const text = looksText(r);
    expect(text).toContain('Likely: Problem 1');
    expect(text).toContain('Proved: Another account could read the order');
  });

  it('tells by itself what the copy showed and no look told, and never by the name of a rule', () => {
    const text = looksText(report([told(1)], one(), copyOf([seen({ routes: [POST], file: 'src/make.js' }, [POST])])));
    expect(text).toMatch(/Proved: Another account could read the order/);
    expect(text).not.toContain('object-ownership');
  });

  it('leaves out what the probe itself leaves to a person', () => {
    expect(seenNotes(copyOf([seen({ severity: 'info' }), { ...seen(), state: 'not-tried', reason: 'x' }]), 0)).toEqual([]);
  });

  it('takes nothing away when the probe did not see it, and says where it looked', () => {
    const text = looksText(report([told(1)], one([TRY]), copyOf([], [{ ...TRY, outcome: 'not-seen' }])));
    expect(text).toContain('Likely: Problem 1');
    expect(text).toContain(`The probe did not see it on ${GET} of a running copy. That alone does not refute it.`);
  });

  it('says nothing of it when a setting may be why, when the app lacked something, or when a file of it is in an app that was not started', () => {
    const rows = [{ ...TRY, outcome: 'not-seen' as const }];
    const two = told(1, { where: [{ file: 'src/orders.js', from: 6, to: 9 }, { file: 'admin/orders.js', from: 1, to: 2 }] });
    for (const [note, more] of [[told(1), { held: () => 'its MODE is made up' }], [told(1), { lacking: 'without its database' }], [two, { elsewhere: (f: string) => (f.startsWith('admin/') ? 'another app' : undefined) }], [told(1, { where: [] }), {}]] as const) expect(looksText(report([note], one([TRY]), copyOf([], rows, more)))).not.toContain('did not see it');
  });

  it('asks nothing of a route or a kind that is not on the lists', () => {
    expect(grouped(one([{ rule: 'object-ownership', route: 'GET /made-up' }, { rule: 'nonsense', route: GET }, TRY]), [told(1)], [GET])[0]!.tries).toEqual([TRY]);
  });

  it('says what likely means, and why no copy was tried', () => {
    const r = report([told(1)], one());
    expect(looksText({ ...r, noCopy: 'Trimates found no app to start' })).toContain('No copy of the app was started, so nothing here is proved: Trimates found no app to start');
    expect(looksText(r)).toContain('Likely means read in the code');
  });
});
