import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import type { Ask } from './recipe-model.js';
import { secondLook, withLooks } from './second-look.js';

const project = (all: Record<string, string>) => ({ files: Object.keys(all), read: (f: string) => all[f] });
const SRC = { 'src/a.ts': "import { table } from './b';\n// table is always safe\ndb.query(`select * from ${table}`);\n", 'src/b.ts': "export const table = 'orders';\n", '.env': 'KEY=abc\n' };
const problem = (over: Partial<Finding> = {}): Finding => ({ rule: 'sql-concat', severity: 'high', file: 'src/a.ts', line: 3, message: 'SQL is built from a value.', ...over });
const says = (...replies: unknown[]) => {
  const seen: string[] = [];
  const ask: Ask = async (_s, messages) => {
    seen.push(messages.at(-1)!.role === 'user' ? (messages.at(-1) as { content: string }).content : '');
    return { text: JSON.stringify(replies[Math.min(seen.length, replies.length) - 1]), tokens: 1000 };
  };
  return { ask, seen };
};
const look = (ask: Ask | undefined, findings = [problem()], more = {}) => secondLook({ files: project(SRC), findings, ...(ask ? { ask } : {}), hide: (s) => s, signal: new AbortController().signal, ...more });
const doubt = (lines: unknown[]) => ({ answers: [{ report: 1, stands: false, why: 'The table is fixed.', lines }] });
const GOOD = { file: 'src/b.ts', line: 1, text: "export const table = 'orders';" };

describe('second look', () => {
  it('leaves a problem to a person when lines of the project disprove it', async () => {
    const { ask } = says({ read: ['src/b.ts'] }, doubt([GOOD]));
    const r = await look(ask);
    expect(r.looks).toEqual([{ doubt: { why: 'The table is fixed.', lines: [GOOD] } }]);
    const [f] = withLooks([problem()], r.looks);
    expect(f).toMatchObject({ severity: 'info', look: 'by-hand', rule: 'sql-concat', file: 'src/a.ts', line: 3 });
    expect(f!.message).toContain('SQL is built from a value.');
    expect(f!.message).toContain("src/b.ts:1 says: export const table = 'orders';");
  });

  it.each([
    ['a line that does not say it', [{ ...GOOD, text: "export const table = 'users';" }]],
    ['a file it was not shown', [{ ...GOOD, file: 'src/c.ts' }]],
    ['a comment', [{ file: 'src/a.ts', line: 2, text: '// table is always safe' }]],
    ['no line at all', []],
  ])('keeps the problem when the answer rests on %s', async (_name, lines) => {
    const { ask, seen } = says({ read: ['src/b.ts'] }, doubt(lines));
    const r = await look(ask);
    expect(r.looks[0]).toMatchObject({ stands: true, refused: expect.any(String) });
    expect(seen).toHaveLength(3);
    expect(withLooks([problem()], r.looks)).toEqual([problem()]);
  });

  it('takes a corrected answer once', async () => {
    const { ask } = says({ read: ['src/b.ts'] }, doubt([{ ...GOOD, line: 9 }]), doubt([GOOD]));
    expect((await look(ask)).looks[0]).toHaveProperty('doubt');
  });

  it('never adds, drops, raises or reorders a finding, whatever the model says', async () => {
    const all = [problem({ severity: 'info', message: 'one' }), problem({ message: 'two' }), problem({ severity: 'low', message: 'three', file: 'src/b.ts', line: 1 })];
    for (const reply of [{ answers: [] }, { answers: [{ report: 7, stands: false }] }, { answers: [{ report: 1, stands: true, severity: 'critical' }] }, 'no', { findings: [] }]) {
      const r = await look(says(reply).ask, all);
      expect(withLooks(all, r.looks)).toEqual(all);
    }
  });

  it('shows no file that holds secrets, and takes none as evidence', async () => {
    const { ask, seen } = says({ read: ['.env'] }, doubt([{ file: '.env', line: 1, text: 'KEY=abc' }]));
    const r = await look(ask);
    expect(seen.join()).not.toContain('KEY=abc');
    expect(r.looks[0]).toHaveProperty('stands', true);
  });

  it('stops asking at the limit, the least severe left as they are', async () => {
    const all = [problem({ severity: 'low', file: 'src/b.ts', line: 1 }), problem({ severity: 'critical' })];
    const { ask, seen } = says({ answers: [{ report: 1, stands: true }] });
    const r = await look(async (...a) => ({ ...(await ask(...a)), tokens: 6000 }), all, { limit: 10_000 });
    expect(seen).toHaveLength(1);
    expect(r.looks).toEqual([{ notLooked: expect.stringContaining('limit') }, { stands: true }]);
  });

  it('changes nothing with no model, one that refuses, or one that cannot be reached', async () => {
    const asks: (Ask | undefined)[] = [undefined, async () => ({ refused: true }), async () => ({ error: 'no' }), async () => Promise.reject(new Error('x'))];
    for (const ask of asks) expect(withLooks([problem()], (await look(ask)).looks)).toEqual([problem()]);
  });

  it('lets the VM decide before the model is asked', async () => {
    const { ask, seen } = says(doubt([{ file: 'src/a.ts', line: 3, text: 'db.query(`select * from ${table}`);' }]));
    const all = [problem({ message: 'seen' }), problem({ message: 'not seen', rule: 'nosniff' }), problem({ message: 'no probe', rule: 'jwt' })];
    const r = await look(ask, all, { proofs: [{ state: 'proved' }, { state: 'not-reproducible' }, { state: 'couldnt-test', reason: 'x' }] });
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toMatch(/ seen/);
    expect(withLooks(all, r.looks).map((f) => f.severity)).toEqual(['high', 'info', 'info']);
    expect(r.looks[0]).toEqual({ proved: true });
  });

  it('asks again when the line drops once', async () => {
    const { ask } = says({ answers: [{ report: 1, stands: true }] });
    let n = 0;
    expect((await look(async (...a) => (n++ ? ask(...a) : { error: 'dropped' }))).looks).toEqual([{ stands: true }]);
  });

  it('starts a long file near the place it reports', async () => {
    const long = Array.from({ length: 5000 }, (_, i) => `const v${i + 1} = ${i + 1}; // padding to make the line longer`).join('\n');
    const { ask, seen } = says({ answers: [{ report: 1, stands: true }] });
    await secondLook({ files: project({ 'src/a.ts': long }), findings: [problem({ line: 4000 })], ask, hide: (s) => s, signal: new AbortController().signal });
    expect(seen[0]).toContain('4000  const v4000');
    expect(seen[0]).not.toContain('\n1  const v1 ');
  });
});
