import { describe, expect, it } from 'vitest';
import { askAgain, otherWay, sameAgain, type Turn } from './ask-again.js';

const at = (text: string) => ({ files: ['src/app.js'], read: (f: string) => (f === 'src/app.js' ? text : undefined) });
const ON = 'GET /a';
const row = (outcome: 'seen' | 'not-seen' | 'unclear', route = ON) => ({ rule: 'ssrf', route, outcome });

describe('the other way of a setting', () => {
  const way = (value: string, use = 'if (process.env.BETA) on();', name = 'BETA') => otherWay(at(use.replaceAll('BETA', name)), name, value);

  it('is the opposite of a switch, and both ends of a number', () => {
    expect(way('true')).toEqual(['false']);
    expect(way('OFF')).toEqual(['ON']);
    expect(way('100')).toEqual(['1', '100000']);
    expect(way('15m')).toEqual(['1m', '15000m']);
    // One that may be a switch or a number is asked as both.
    expect(way('1')).toEqual(['0', '1000000']);
  });

  it('is not known where the code asks for a word neither value is', () => {
    expect(way('true', "if (process.env.BETA === 'strict') on();")).toBeUndefined();
    expect(way('true', "switch (process.env.BETA) { case 'strict': on(); }")).toBeUndefined();
    expect(way('true', "const env = z.object({ BETA: z.enum(['true', 'strict']) });")).toBeUndefined();
    expect(way('10', "const n = process.env.BETA || 'none';")).toBeUndefined();
    expect(way('true', "if (process.env.BETA === 'true') on();")).toEqual(['false']);
    expect(way('true', 'if (process.env.BETA')).toBeUndefined();
  });

  it('is not guessed for a word, and never turns a protection off', () => {
    expect(way('gold')).toBeUndefined();
    expect(way('https://a.example')).toBeUndefined();
    expect(way('true', undefined, 'RATE_LIMIT_ENABLED')).toBeUndefined();
    expect(way('false', undefined, 'DISABLE_CSRF')).toBeUndefined();
  });
});

describe('a copy asked again', () => {
  it('says the same only where every route is seen again, and nothing of one the probe did not judge', () => {
    expect(sameAgain([row('seen'), row('seen', 'GET /b')], 'ssrf', [ON, 'GET /b'])).toBe('same');
    expect(sameAgain([row('seen'), row('not-seen', 'GET /b')], 'ssrf', [ON, 'GET /b'])).toBe('other');
    expect(sameAgain([row('seen'), row('unclear', 'GET /b')], 'ssrf', [ON, 'GET /b'])).toBe('unsure');
    expect(sameAgain([], 'ssrf', [ON])).toBe('unsure');
    expect(sameAgain([], 'ssrf', [])).toBe('unsure');
  });

  // Seen for as long as sees says so of the settings a copy ran with.
  const ask = async (ways: Record<string, string[]>, was: Turn, sees: (t: Turn) => boolean | undefined) => {
    const turns: Turn[] = [];
    const [out] = await askAgain([{ rule: 'ssrf', where: [ON], names: Object.keys(ways) }], new Map(Object.entries(ways)), was, async (t) => {
      turns.push(t);
      const s = sees({ ...was, ...t });
      return s === undefined ? undefined : [row(s ? 'seen' : 'not-seen')];
    });
    return { out, turns };
  };

  it('holds what is seen whatever the settings are, and says with which', async () => {
    const { out, turns } = await ask({ A: ['false'], N: ['1', '9000'] }, { A: 'true', N: '9' }, () => true);
    expect(turns).toEqual([{ A: 'false', N: '1' }, { A: 'false', N: '9000' }]);
    expect(out).toEqual({ held: true, said: 'seen on 3 copies, with A=true, N=9; with A=false, N=1; with A=false, N=9000' });
  });

  it('names the one that decides it, asked alone', async () => {
    const { out, turns } = await ask({ A: ['false'], B: ['true'] }, { A: 'true', B: 'false' }, (t) => t.B === 'false');
    expect(turns).toEqual([{ A: 'false', B: 'true' }, { A: 'false' }, { B: 'true' }]);
    expect(out).toMatchObject({ held: false, said: expect.stringContaining('with B=false, but not with B=true') });
  });

  it('finds a limit that lies above the number it had', async () => {
    expect((await ask({ N: ['1', '9000'] }, { N: '9' }, (t) => Number(t.N) < 100)).out).toMatchObject({ held: false });
  });

  it('settles nothing when the copy does not start, and never starts more than four', async () => {
    expect((await ask({ A: ['false'] }, { A: 'true' }, () => undefined)).out).toBeUndefined();
    const many = Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((n) => [n, ['false']]));
    expect((await ask(many, Object.fromEntries(Object.keys(many).map((n) => [n, 'true'])), () => false)).turns).toHaveLength(1);
  });
});
