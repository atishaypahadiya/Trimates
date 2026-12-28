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

  it('never turns a protection off', () => {
    expect(way('true', undefined, 'RATE_LIMIT_ENABLED')).toBeUndefined();
    expect(way('false', undefined, 'DISABLE_CSRF')).toBeUndefined();
  });

  it('is, for a word, what the code compares it with, another of its form, and none at all', () => {
    expect(way('gold')).toEqual(['trimates-other', null]);
    expect(way('gold', "if (process.env.BETA === 'silver') on();")).toEqual(['silver', 'trimates-other', null]);
    expect(way('a@b.example')).toEqual(['other@example.test', null]);
    expect(way('http://localhost:3000')).toEqual(['https://other.example.test', 'http://other.example.test', null]);
    expect(way('https://a.example', "if (process.env.BETA.startsWith('https://')) on();")).toEqual(['https://other.example.test', 'http://other.example.test', null]);
    // Its own check wants it there, so the live app has it.
    expect(way('gold', 'const env = z.object({ BETA: z.string().min(1) });')).toEqual(['trimates-other']);
  });

  it('follows a setting under the names it is kept under', () => {
    expect(way('gold', "const tier = process.env.BETA;\nif (tier === 'silver') on();")).toEqual(['silver', 'trimates-other', null]);
    expect(way('gold', "const config = { tier: process.env.BETA };\nif (config.tier === 'silver') on();")).toEqual(['silver', 'trimates-other', null]);
    expect(way('gold', "const { BETA: tier } = process.env;\nswitch (tier) { case 'silver': on(); }")).toEqual(['silver', 'trimates-other', null]);
    expect(way('true', "const mode = process.env.BETA;\nif (mode === 'strict') on();")).toBeUndefined();
  });

  it('is not known for a word the code asks too much of, or something that was not followed', () => {
    expect(way('gold', "if (['a', 'b', 'c'].includes(process.env.BETA)) on();")).toBeUndefined();
    expect(way('gold', 'if (/^g/.test(process.env.BETA)) on();')).toBeUndefined();
    expect(way('gold', "app.set('trust proxy', process.env.BETA);")).toBeUndefined();
    expect(way('gold', "function pick(x) { return x === 'silver'; }\npick(process.env.BETA);")).toBeUndefined();
    expect(way('gold', 'const p = table[process.env.BETA];')).toBeUndefined();
    expect(way('./data')).toBeUndefined();
    // A package may ask for a word that stands nowhere in the code: here none, strict and lax.
    expect(way('lax', 'app.use(session({ cookie: { sameSite: process.env.BETA } }));')).toBeUndefined();
    expect(way('lax', "const site = process.env.BETA;\nres.cookie('a', b, { sameSite: site });")).toBeUndefined();
    expect(way('lax', 'const options = { sameSite: process.env.BETA };\nres.cookie(name, value, options);')).toBeUndefined();
    expect(way('lax', "console.log('tier', process.env.BETA);\nif (process.env.BETA === 'none') on();")).toEqual(['none', 'trimates-other', null]);
    expect(way('gold', "const tier = () => process.env.BETA ?? '';\nif (tier() === 'silver') on();")).toBeUndefined();
    expect(way('true', 'function mode() { return process.env.BETA; }')).toBeUndefined();
    expect(way('true', "const on = () => process.env.BETA === 'true';")).toEqual(['false']);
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
  const ask = async (ways: Record<string, (string | null)[]>, was: Turn, sees: (t: Turn) => boolean | undefined) => {
    const turns: Turn[] = [];
    const [out] = await askAgain([{ rule: 'ssrf', where: [ON], names: Object.keys(ways) }], new Map(Object.entries(ways)), was, async (t) => {
      turns.push(t);
      const s = sees({ ...was, ...t });
      return s === undefined ? undefined : [row(s ? 'seen' : 'not-seen')];
    });
    return { out, turns };
  };

  it('holds what is seen in every mix of the settings, and says with which', async () => {
    const { out, turns } = await ask({ A: ['false'], B: ['true'] }, { A: 'true', B: 'false' }, () => true);
    expect(turns).toEqual([{ A: 'false', B: 'true' }, { A: 'false' }, { B: 'true' }]);
    expect(out).toEqual({ held: true, said: 'seen on 4 copies, with A=true, B=false; with A=false, B=true; with A=false, B=false; with A=true, B=true' });
  });

  it('holds nothing that two settings turned together hide', async () => {
    // No limit was seen at 100 a minute, nor with limits off; with them on at 1 there is one.
    const { out, turns } = await ask({ ON: ['false'], N: ['1', '100000'] }, { ON: 'true', N: '100' }, (t) => !(t.ON === 'true' && Number(t.N) < 20));
    expect(turns).toHaveLength(4);
    expect(out).toEqual({ held: false, said: 'seen on the copy with N=100, but not with N=1; check it by hand, by what your live app has' });
  });

  it('names the one that decides it', async () => {
    const { out } = await ask({ A: ['false'], B: ['true'] }, { A: 'true', B: 'false' }, (t) => t.B === 'false');
    expect(out).toEqual({ held: false, said: 'seen on the copy with B=false, but not with B=true; check it by hand, by what your live app has' });
  });

  it('asks findings on different settings on the same copies', async () => {
    const turns: Turn[] = [];
    const out = await askAgain([{ rule: 'ssrf', where: [ON], names: ['A'] }, { rule: 'ssrf', where: [ON], names: ['B'] }], new Map([['A', ['false']], ['B', ['true']]]), { A: 'true', B: 'false' }, async (t) => (turns.push(t), [row('seen')]));
    expect(turns).toEqual([{ A: 'false', B: 'true' }]);
    expect(out.map((o) => o?.held)).toEqual([true, true]);
  });

  it('still answers for one finding when the copy another needed did not start', async () => {
    const out = await askAgain([{ rule: 'ssrf', where: [ON], names: ['A'] }, { rule: 'ssrf', where: [ON], names: ['B'] }], new Map<string, (string | null)[]>([['A', ['false']], ['B', ['x', 'y']]]), { A: 'true', B: 'z' }, async (t) => (t.B === 'y' ? undefined : [row('seen')]));
    expect(out.map((o) => o?.held)).toEqual([true, undefined]);
  });

  it('says of a setting left out that it was not set', async () => {
    expect((await ask({ A: ['x', null] }, { A: 'gold' }, () => true)).out).toMatchObject({ said: 'seen on 3 copies, with A=gold; with A=x; with A not set' });
  });

  it('finds a limit that lies above the number it had', async () => {
    expect((await ask({ N: ['1', '9000'] }, { N: '9' }, (t) => Number(t.N) < 100)).out).toMatchObject({ held: false });
  });

  it('settles nothing when the copy does not start, and starts none for more mixes than four', async () => {
    expect((await ask({ A: ['false'] }, { A: 'true' }, () => undefined)).out).toBeUndefined();
    const many = Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((n) => [n, ['false']]));
    const { out, turns } = await ask(many, Object.fromEntries(Object.keys(many).map((n) => [n, 'true'])), () => true);
    expect([out, turns]).toEqual([undefined, []]);
  });
});
