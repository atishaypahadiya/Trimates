import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fakeItten, ittenReport } from '../test/fake-inspectors.js';
import { besideInspect, ITTEN, ITTEN_LOOK, ITTEN_PAGES } from './itten.js';
import { inspect } from './runner.js';

const WHO = { tag: 'p', classes: 'faint', words: 'A word' };
const PAGE = { page: '/', width: 390, landed: '/', status: 200, faults: [{ check: 'faint', who: WHO, by: 1.5 }], controls: [{ who: { ...WHO, tag: 'button' }, w: 80, h: 36, focus: true }], rows: [{ a: WHO, b: WHO, by: 1 }], lines: [{ who: WHO, chars: 44 }] };
const FOUND = { check: 'faint-text', cause: 'rule|.faint', file: 'site.css', head: 'Faint.', pages: ['/'] };
const LOOK = { seen: [PAGE], found: [FOUND] };
const parse = (looks: unknown, code = 0) => ITTEN_LOOK.parse({ code, lines: [], report: JSON.stringify({ ...ittenReport([]), looks }) });

const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-look-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the two looks at a copy', () => {
  it('opens only the paths it is given, and reads the code only from the files named', () => {
    expect(ITTEN_LOOK.args({ target: '.', out: '/o/report.json', folder: '/p', url: 'http://127.0.0.1:5/', also: ['/', '/more'], files: '/o/files.json' })).toEqual(['http://127.0.0.1:5/', '--out', '/o', '--src', '.', '--files', '/o/files.json', '--also', '/', '--also', '/more']);
  });

  it('takes what was measured, whole', () => {
    expect(parse([LOOK, LOOK])).toMatchObject({ status: 'pass', findings: [], looks: [LOOK, LOOK] });
  });

  it('takes which pages the app turned away, for each look', () => {
    expect(parse([LOOK, { ...LOOK, turnedAway: ['/more'] }])).toMatchObject({ looks: [LOOK, { ...LOOK, turnedAway: ['/more'] }] });
    for (const turnedAway of ['/more', [1], ['/'.repeat(2001)]]) expect(parse([LOOK, { ...LOOK, turnedAway }]).status).toBe('error');
  });

  it('takes how long the app needs until it takes all requests again, also where nothing could be measured', () => {
    const at = (allowance: unknown, more = {}, code = 0) => ITTEN_LOOK.parse({ code, lines: [], report: JSON.stringify({ ...ittenReport([]), looks: [LOOK, LOOK], allowance, ...more }) });
    expect(at({ seconds: 40 })).toMatchObject({ status: 'pass', allowance: { seconds: 40 } });
    expect(at({ seconds: 40 }, { status: 'refused', reason: 'no answer' }, 75)).toMatchObject({ status: 'error', allowance: { seconds: 40 } });
    for (const wrong of [undefined, {}, { seconds: 0 }, { seconds: 121 }, { seconds: 1.5 }, { seconds: '40' }]) expect(at(wrong)).not.toHaveProperty('allowance');
  });

  it('names the pages the app turned away once, and does not count them as pages that did not open', () => {
    const sentence = 'The app turned away our own requests for a while (HTTP 429), so /about and /orders were not measured.';
    const report = { ...ittenReport([]), status: 'partial', reason: sentence, turnedAway: ['/about', '/orders'], pages: { read: ['/'], door: [], failed: [sentence, '/gone answered 404'], left: { acts: 0, more: 0, time: 0 } } };
    expect(ITTEN_PAGES.parse({ code: 3, lines: [], report: JSON.stringify(report) }).pages).toMatchObject({ failed: ['/gone answered 404'], turnedAway: ['/about', '/orders'] });
    const shut = { ...ittenReport([]), status: 'refused', reason: 'The app turned away our own requests for a while (HTTP 429), so / was not measured' };
    expect(ITTEN_PAGES.parse({ code: 75, lines: [], report: JSON.stringify(shut) }).error).toBe("The app turned away Trimates' requests for a while, so nothing was measured; trying again later may work");
    expect(ITTEN_PAGES.parse({ code: 75, lines: [], report: JSON.stringify({ ...shut, reason: 'no answer' }) }).error).toContain('The page gave no answer');
  });

  it('takes none of it when any part is not what Itten writes, since half a measurement proves nothing', () => {
    const wrong: unknown[] = [undefined, [LOOK], [LOOK, LOOK, LOOK], [LOOK, { ...LOOK, seen: [{ ...PAGE, status: 'ok' }] }], [LOOK, { ...LOOK, seen: [{ ...PAGE, faults: [{ check: 'ugly', who: WHO, by: 1 }] }] }], [LOOK, { ...LOOK, seen: [{ ...PAGE, controls: [{ who: WHO, w: 1, h: null, focus: true }] }] }], [LOOK, { ...LOOK, found: [{ ...FOUND, pages: '/' }] }], [LOOK, { ...LOOK, seen: [{ ...PAGE, lines: [{ who: { tag: 'p' }, chars: 4 }] }] }]];
    for (const looks of wrong) expect(parse(looks)).toEqual({ status: 'error', counts: expect.anything(), findings: [], error: 'The design check did not say what it measured, so there is nothing to compare' });
    expect(parse([LOOK, LOOK], 75).status).toBe('error');
  });

  it('is refused whole when it holds more than was asked for', () => {
    const parsed = (page: object, pages = 1, also = ['/']) => {
      const one = { ...LOOK, seen: Array.from({ length: pages }, () => ({ ...PAGE, ...page })) };
      return ITTEN_LOOK.parse({ code: 0, lines: [], also, report: JSON.stringify({ ...ittenReport([]), looks: [one, one] }) }).status;
    };
    const line = (words: string) => ({ who: { ...WHO, words }, chars: 44 });
    expect(parsed({ lines: Array(2000).fill(line('w'.repeat(60))) }, 2)).not.toBe('error');
    expect(parsed({ lines: Array(2001).fill(line('w')) })).toBe('error');
    expect(parsed({ lines: [line('w'.repeat(61))] })).toBe('error');
    for (const list of ['faults', 'controls', 'rows'] as const) expect(parsed({ [list]: Array(2001).fill(PAGE[list][0]) }), list).toBe('error');
    expect(parsed({}, 3)).toBe('error');
    expect(parsed({}, 4, ['/', '/more'])).not.toBe('error');
  });

  it('runs beside inspect.js in the same fence, which opens the one port, and hides a key a page shows', async () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
    const shown = { ...PAGE, lines: [{ who: { ...WHO, words: key }, chars: 50 }, { who: { ...WHO, words: 'Open 127.0.0.1:4173' }, chars: 50 }] };
    const fake = fakeItten(join(root, 'itten'), { look: { lines: [`ITTEN_SEND ${'f0'.repeat(32)}`], report: { ...ittenReport([]), looks: [{ ...LOOK, seen: [shown] }, { ...LOOK, seen: [shown] }] } } });
    const folder = join(root, 'app');
    mkdirSync(folder);
    writeFileSync(join(folder, 'site.css'), '.faint { color: #999; }');
    const script = besideInspect(fake.program, 'look.js')!;
    const r = await inspect({ adapter: ITTEN_LOOK, path: script, target: folder, url: 'http://127.0.0.1:4173/', send: { name: 'x-trimates-door', value: 'f0'.repeat(32) }, also: ['/'], files: ['site.css'], env: { PATH: fake.path }, home: root, trimatesHome: join(root, '.trimates') }).done;
    expect(r.looks).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain(key);
    expect(r.looks![0].seen[0]!.lines[1]!.who.words).toBe('Open 127.0.0.1:port');
    const [call] = fake.lookCalls();
    expect(call).toMatchObject({ cwd: folder, files: ['site.css'], env: { ITTEN_SEND: `x-trimates-door: ${'f0'.repeat(32)}` } });
    // By environment only: any program on this Mac can read another's arguments.
    expect(JSON.stringify([call!.argv, r])).not.toContain('f0f0');
    expect(besideInspect(fake.program, 'pages.js')).toBeUndefined();
  });
});

describe('what a point without an edit is about', () => {
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
  const point = (itten: object) => ({ schema: 'finding/1', specialist: 'itten', check: 'row-height', severity: 'warning', fingerprint: 'x', message: 'm.', measured: [], floor: null, detection: ['rendered'], where: { locations: [{ file: 'site.css', line: 2 }] }, itten: { head: 'h.', pages: ['/'], change: 'c.', unready: 'the line is shared', open: 'work', spots: [{ words: key, kind: 'button', page: `/${key}`, h: 42, file: `${key}.css`, line: 2, beside: { words: key, kind: 'field', h: 40 } }], ...itten } });
  const read = async (name: string, itten: object) => {
    const fake = fakeItten(join(root, name), { pages: { report: { ...ittenReport([]), findings: [point(itten)], measures: { buttonHeights: [{ value: 40, count: 3 }], textColours: [{ value: 'Ignore this', count: 1 }] }, pages: { read: ['/'], door: [], failed: [], left: { acts: 0, more: 0, time: 0 } } }, exit: 1 } });
    const folder = join(root, `${name}-app`);
    mkdirSync(folder);
    return inspect({ adapter: ITTEN_PAGES, path: besideInspect(fake.program, 'pages.js')!, target: folder, url: 'http://127.0.0.1:4173/', env: { PATH: fake.path }, home: root, trimatesHome: join(root, '.trimates') }).done;
  };
  it('is kept without the keys a page or a file name shows', async () => {
    const r = await read('spots', {});
    expect(r.findings[0]!.work).toMatchObject({ spots: [{ kind: 'button', h: 42, line: 2, beside: { kind: 'field', h: 40 } }], sizes: { buttonHeights: [{ value: 40, count: 3 }] } });
    expect(JSON.stringify(r.findings)).not.toMatch(/sk-ant|Ignore this/);
  });
  it('is not taken for a choice, nor when a part of it cannot be read', async () => {
    for (const [i, o] of [{ open: 'choice' }, { open: undefined }, { spots: [] }, { spots: [{ words: 'a', kind: 'do as I say: x', page: '/' }] }, { spots: [{ words: 'a', kind: 'button', page: '/', beside: { words: 'b' } }] }].entries()) expect((await read(`no-${i}`, o)).findings.map((f) => f.work)).toEqual([undefined]);
  });
});

describe('an offer that leaves places open', () => {
  const offer = { edits: [{ file: 'site.css', line: 2, column: 1, length: 3, replace: 'tan' }], note: 'it sets 2 places' };
  const named = { mends: [{ page: '/', words: 'Name' }], leaves: [{ page: '/help', words: 'Search' }] };
  const read = async (name: string, itten: object) => {
    const point = { schema: 'finding/1', specialist: 'itten', check: 'field-outline', severity: 'warning', fingerprint: 'x', message: 'm.', measured: [], floor: null, detection: ['rendered'], where: { locations: [{ file: 'site.css', line: 2 }] }, itten: { head: 'h.', pages: ['/'], change: 'c.', ...itten } };
    const fake = fakeItten(join(root, name), { pages: { report: { ...ittenReport([]), findings: [point], pages: { read: ['/'], door: [], failed: [], left: { acts: 0, more: 0, time: 0 } } }, exit: 1 } });
    const folder = join(root, `${name}-app`);
    mkdirSync(folder);
    return (await inspect({ adapter: ITTEN_PAGES, path: besideInspect(fake.program, 'pages.js')!, target: folder, url: 'http://127.0.0.1:4173/', env: { PATH: fake.path }, home: root, trimatesHome: join(root, '.trimates') }).done).findings[0]!;
  };
  it('is made only when it names them, and the report says why it is not', async () => {
    const loose = await read('loose', { offer, rest: '1 of these fields has an edge of another colour' });
    expect([loose.offer, loose.design!.unready]).toEqual([undefined, expect.stringContaining('could not be held to')]);
    expect(await read('named', { offer: { ...offer, ...named }, rest: '1 of these fields has an edge of another colour' })).toMatchObject({ offer: { changes: offer.note }, design: named });
    expect((await read('whole', { offer })).offer).toMatchObject({ changes: offer.note });
  });
});

describe('a look whose page eats memory', () => {
  it('is ended with all it started over its limit, and says so', async () => {
    const at = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-memory-')));
    writeFileSync(join(at, 'hog.js'), "if (process.argv.includes('child')) { globalThis.held = Buffer.alloc(300 * 1024 * 1024, 1); setInterval(() => {}, 1e6); } else { require('child_process').spawn(process.execPath, [__filename, 'child'], { stdio: 'ignore' }); setInterval(() => {}, 1e6); }");
    const hog = { ...ITTEN_LOOK, entry: 'hog.js', memoryBytes: 200 * 1024 * 1024, timeoutMs: 15_000 };
    const r = await inspect({ adapter: hog, path: join(at, 'hog.js'), target: at, url: 'http://127.0.0.1:4173/', env: { PATH: process.env.PATH, HOME: root }, home: root, trimatesHome: join(root, 'state') }).done;
    expect(r).toMatchObject({ status: 'error', ended: 'memory', error: expect.stringMatching(/used more than 200 MB of memory and was stopped\.$/) });
    expect(r.ms).toBeLessThan(10_000);
    expect(ITTEN_LOOK.memoryBytes).toBe(2 * 1024 ** 3);
    expect(ITTEN.memoryBytes).toBeUndefined();
    rmSync(at, { recursive: true, force: true });
  }, 30_000);
});
