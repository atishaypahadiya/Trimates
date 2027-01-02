import { describe, expect, it } from 'vitest';
import { cleanLooks, changedElsewhere, compareLooks, type Look, mendsPart, movedTo, pointOf, ratiosOf, type SeenPage, type Who } from './design-looks.js';

const who = (words: string, classes = '', tag = 'button'): Who => ({ tag, classes, words });
const page = (o: Partial<SeenPage> = {}): SeenPage => ({ page: '/', width: 1280, landed: '/', status: 200, faults: [], controls: [], rows: [], lines: [], ...o });
const look = (o: Partial<SeenPage> = {}, found: Look['found'] = []): Look => ({ seen: [page(o)], found });
const twice = (l: Look): [Look, Look] => [l, structuredClone(l)];
const compare = (before: Look | [Look, Look], after: Look | [Look, Look]) => compareLooks(Array.isArray(before) ? before : twice(before), Array.isArray(after) ? after : twice(after));
const fault = (check: SeenPage['faults'][number]['check'], words: string, by: number, classes = '') => ({ check, who: who(words, classes, 'p'), by });
const row = (by: number) => ({ a: who('Language', 'menu'), b: who('Save', 'primary'), by });
const line = (chars: number, words = 'Endpoints receive each event') => ({ who: who(words, 'hint', 'p'), chars });
const control = (words: string, h = 36, o: Partial<SeenPage['controls'][number]> = {}) => ({ who: who(words), w: 90, h, focus: true, ...o });

describe('the first two cases', () => {
  it('keeps an edit that leaves a menu of 37 px beside a button of 36, and tells it', () => {
    const at = (by: number) => look({ page: '/app/settings', landed: '/app/settings', rows: [row(by)] });
    expect(compare(at(0), at(1))).toMatchObject({ worse: [], told: ['"Language" and "Save" now differ by 1 px in height on /app/settings at 1280 px'] });
  });

  it('keeps an edit that leaves 41 characters a line, and tells it', () => {
    const at = (chars: number) => look({ page: '/endpoints', landed: '/endpoints', lines: [line(chars)] });
    expect(compare(at(47), at(41))).toMatchObject({ worse: [], told: ['the lines of "Endpoints receive each event" went from 47 to 41 characters on /endpoints at 1280 px'] });
  });
});

describe('a page that was turned away', () => {
  const away = (l: Look, ...pages: string[]): Look => ({ seen: l.seen.filter((p) => !pages.includes(p.page)), found: l.found, turnedAway: pages });
  it('is not worse, and not among the pages compared', () => {
    for (const after of [[away(look(), '/'), look()], [look(), away(look(), '/')]] as [Look, Look][]) expect(compare(look(), after)).toMatchObject({ worse: [], plain: [], pages: [], away: ['/'] });
  });
  it('is worse when it went missing for another reason', () => {
    expect(compare(look(), [{ seen: [], found: [] }, look()])).toMatchObject({ worse: ['/ could not be read at 1280 px any more'] });
  });
  it('leaves untold whether its point is gone, and how much is set otherwise', () => {
    const found = [{ check: 'faint-text', cause: 'rule|.a', head: 'Faint.', pages: ['/'] }];
    const had = twice(look({}, found));
    const point = { rule: 'faint-text' } as Parameters<typeof pointOf>[0];
    expect(pointOf(point, had, [look(), away(look(), '/')])).toBe('unseen');
    expect(pointOf(point, had, twice(look()))).toBe('gone');
    const said = look({ texts: [{ who: who('A'), look: 'black' }] });
    expect(changedElsewhere(twice(said), [said, away(said, '/')], new Set())).toBe(0);
    expect(changedElsewhere(twice(said), [said, { seen: [], found: [] }], new Set())).toBeUndefined();
  });
});

describe('what is worse', () => {
  it('is a fault both looks after have and neither look before had', () => {
    const cut = look({ faults: [fault('cut', 'Invoices', 0)] });
    expect(compare(look(), cut).worse).toEqual(['"Invoices" is cut off on / at 1280 px']);
    expect(compare(cut, cut).worse).toEqual([]);
    expect(compare(cut, look()).worse).toEqual([]);
  });

  it('is each kind of the list', () => {
    for (const check of ['cut', 'sticks-out', 'overlap', 'scroll', 'faint', 'edge', 'small'] as const) expect(compare(look(), look({ faults: [fault(check, 'Total', 2)] })).worse, check).toHaveLength(1);
  });

  it('is a fault that was there and moved further from its floor, by more than the looks before differed', () => {
    const at = (by: number) => look({ faults: [fault('faint', 'Total', by)] });
    expect(compare(at(0.5), at(0.9)).worse).toHaveLength(1);
    expect(compare(at(0.5), at(0.3)).worse).toEqual([]);
    expect(compare([at(0.5), at(0.8)], at(1)).worse).toEqual([]);
    expect(compare([at(0.5), at(0.8)], at(1.2)).worse).toHaveLength(1);
  });

  it('is one more of a fault that stood there once', () => {
    const two = look({ faults: [fault('cut', 'Edit', 0), fault('cut', 'Edit', 0)] });
    expect(compare(look({ faults: [fault('cut', 'Edit', 0)] }), two).worse).toHaveLength(1);
  });

  it('is no field that only got another name, and is one that is gone', () => {
    const field = (words: string, name: string): Who => ({ tag: 'input', classes: 'w-full', words, field: `email|${name}` });
    const at = (...fields: Who[]) => look({ controls: fields.map((w) => ({ who: w, w: 300, h: 40, focus: true })), faults: fields.map((w) => ({ check: 'edge' as const, who: w, by: 1.5 })) });
    const had = at(field('email', 'email'), field('other', 'other'));
    expect(compare(had, at(field('Your address', 'email'), field('other', 'other'))).worse).toEqual([]);
    expect(compare(had, at(field('Your address', 'email'))).worse).toEqual(['"other" no longer shows on / at 1280 px']);
    expect(compare(look({ controls: [control('Save')] }), look({ controls: [control('Send')] })).worse).toEqual(['"Save" no longer shows on / at 1280 px']);
    const weaker = at(field('Your address', 'email'), field('other', 'other'));
    weaker.seen[0]!.faults[0]!.by = 2;
    expect(compare(had, weaker).worse).toEqual(['the edge of "Your address" is harder to see on / at 1280 px']);
    const beside = (w: Who, by: number) => look({ rows: [{ a: w, b: who('Save'), by }] });
    expect(compare(beside(field('email', 'email'), 0), beside(field('Your address', 'email'), 3)).worse).toHaveLength(1);
  });

  it('is no control that only got a name, other capitals or the right tag', () => {
    const at = (w: Who, o: Partial<SeenPage['controls'][number]> = {}) => look({ controls: [{ who: w, w: 40, h: 40, focus: true, ...o }], faults: [{ check: 'small', who: w, by: 4 }] });
    const icon: Who = { tag: 'button', classes: 'x', words: '', place: '#top > button|' };
    const menu = { ...icon, words: 'Menu', named: true as const };
    expect(compare(at(icon), at(menu)).worse).toEqual([]);
    expect(compare(at(icon), at(menu, { focus: false })).worse).toHaveLength(1);
    expect(compare(at({ ...icon, words: 'SAVE', place: '#top > button|save' }), at({ ...icon, words: 'Save', place: '#top > button|save' })).worse).toEqual([]);
    expect(compare(at(who('Save', 'x', 'div')), at(who('Save', 'x', 'button'))).worse).toEqual([]);
    // Another thing in its place, and another name in place of the one it had.
    expect(compare(at({ ...icon, words: 'Save', place: '#top > button|save' }), at({ ...icon, words: 'Delete', place: '#top > button|delete' })).worse).toContain('"Save" no longer shows on / at 1280 px');
    expect(compare(at(menu), at({ ...menu, words: 'Close' })).worse).toContain('"Menu" no longer shows on / at 1280 px');
    expect(compare(at(icon), at({ ...icon, place: '#end > a|' })).worse).toEqual([]);
  });

  it('is a control that is gone, or takes no focus any more', () => {
    const had = look({ controls: [control('Save'), control('Cancel')] });
    expect(compare(had, look({ controls: [control('Save')] })).worse).toEqual(['"Cancel" no longer shows on / at 1280 px']);
    expect(compare(had, look({ controls: [control('Save'), control('Cancel', 36, { focus: false })] })).worse).toEqual(['"Cancel" no longer takes focus on / at 1280 px']);
  });

  it('is a row whose two stood level and now differ by more than 1 px, never one that was uneven by choice', () => {
    const at = (by: number) => look({ rows: [row(by)] });
    expect(compare(at(0), at(1.1)).worse).toEqual(['"Language" and "Save" now differ by 1.1 px in height on / at 1280 px']);
    expect(compare(at(16), at(20))).toMatchObject({ worse: [], told: [] });
    expect(compare(at(1), at(0))).toMatchObject({ worse: [], told: [] });
  });

  it('is a line that went over 90 characters or fell under 30', () => {
    const at = (chars: number) => look({ lines: [line(chars)] });
    expect(compare(at(90), at(91)).worse).toHaveLength(1);
    expect(compare(at(95), at(99))).toMatchObject({ worse: [], told: [expect.stringContaining('95 to 99')] });
    expect(compare(at(30), at(29)).worse).toHaveLength(1);
    expect(compare(at(28), at(26)).worse).toEqual([]);
  });

  it('is a page that was read before and is not after, or answers otherwise', () => {
    const none: Look = { seen: [], found: [] };
    expect(compare(look(), none).worse).toEqual(['/ could not be read at 1280 px any more']);
    expect(compare(look(), [look(), none]).worse).toHaveLength(1);
    expect(compare(look(), look({ status: 500 })).worse).toEqual(['/ answers 500 at 1280 px, and answered 200 before']);
    expect(compare(look(), look({ landed: '/login' })).worse).toEqual(['/ leads to /login at 1280 px, and led to / before']);
  });
});

describe('the page’s own unrest', () => {
  it('proves nothing: what only one look of a side has is neither new nor lost', () => {
    const cut = look({ faults: [fault('cut', 'Ticker', 0)] });
    expect(compare(look(), [cut, look()]).worse).toEqual([]);
    expect(compare([cut, look()], cut).worse).toEqual([]);
    const shown = look({ controls: [control('Dismiss')] });
    expect(compare([shown, look()], look()).worse).toEqual([]);
    expect(compare(shown, [shown, look()]).worse).toEqual([]);
  });

  it('leaves out a page that one look before did not get', () => {
    const none: Look = { seen: [], found: [] };
    expect(compare([look(), none], look({ faults: [fault('cut', 'Total', 0)] }))).toEqual({ worse: [], plain: [], told: [], pages: [], widths: [], blind: [] });
  });
});

describe('an element', () => {
  it('is the same one where the edit gave it other classes, and its place is never asked', () => {
    const at = (classes: string, by = 1) => look({ faults: [fault('faint', 'Total', by, classes)], controls: [{ ...control('Save'), who: who('Save', classes) }] });
    expect(compare(at('h-9 text-sm'), at('h-10 text-sm')).worse).toEqual([]);
    expect(compare(at('h-9'), at('h-10', 2)).worse).toHaveLength(1);
  });

  it('is another one where its words or its tag differ', () => {
    expect(compare(look({ faults: [fault('cut', 'Total', 0)] }), look({ faults: [fault('cut', 'Sum', 0)] })).worse).toHaveLength(1);
  });
});

describe('the point of an edit', () => {
  const found = (pages = ['/', '/orders'], cause = 'class|h-9'): Look['found'] => [{ check: 'button-height', cause, file: 'app/button.tsx', head: 'Your buttons come in 2 heights.', pages }];
  const at = (f: Look['found']) => twice(look({}, f));
  const finding = { rule: 'button-height', cause: { file: 'app/button.tsx', line: 4 } };

  it('is gone only when the same cause is on none of the pages that had it', () => {
    expect(pointOf(finding, at(found()), at([]))).toBe('gone');
    expect(pointOf(finding, at(found()), at(found(['/orders'])))).toBe('there');
    expect(pointOf(finding, at(found()), at(found(['/', '/orders'], 'class|h-11')))).toBe('gone');
    expect(pointOf(finding, at(found()), [look({}, []), look({}, found(['/']))])).toBe('there');
  });

  it('cannot be told where the copy does not show it in both looks before', () => {
    expect(pointOf(finding, at([]), at([]))).toBe('unseen');
    expect(pointOf(finding, [look({}, found()), look({}, [])], at([]))).toBe('unseen');
    expect(pointOf({ ...finding, cause: { file: 'app/card.tsx', line: 4 } }, at(found()), at([]))).toBe('unseen');
  });
});

it('tells a new finding about the whole app beside the edit, and a pair in a row only once', () => {
  const now: Look['found'] = [{ check: 'label-style', cause: '', head: 'The label "Name" does not look like your others.', pages: ['/'] }, { check: 'row-height', cause: '', head: '"Language" is 1 px taller.', pages: ['/'] }];
  expect(compare(look({ rows: [row(0)] }), look({ rows: [row(1)] }, now)).told).toEqual(['"Language" and "Save" now differ by 1 px in height on / at 1280 px', 'The label "Name" does not look like your others, on /']);
});

it('says which pages and widths it compared', () => {
  const both: Look = { seen: [page(), page({ width: 390 }), page({ page: '/orders', landed: '/orders' })], found: [] };
  expect(compare(both, both)).toEqual({ worse: [], plain: [], told: [], pages: ['/', '/orders'], widths: [390, 1280], blind: ['/', '/orders'] });
});

describe('a page that means harm', () => {
  it('holds Trimates up no longer for many lines than their number asks', () => {
    const many = (of: string, n: number) => look({ lines: Array.from({ length: n }, (_, i) => line(99, `${of}${i}`)) });
    const took = (n: number) => {
      const from = performance.now();
      expect(compareLooks([many('a', n), many('b', n)], twice(many('c', n))).worse).toHaveLength(n);
      return performance.now() - from;
    };
    took(500);
    expect(took(16_000)).toBeLessThan(2000);
  });

  it('says nothing that reads in another order or cannot be seen', () => {
    const words = 'Save\u202e\u2066 \u{e0041}\u200bnow\u2028';
    const [a] = cleanLooks(twice(look({ lines: [line(50, words)] })), (s) => s.replace('Save now', 'found whole'));
    expect(a.seen[0]!.lines[0]!.who.words).toBe('found whole');
  });
});

describe('a page that shows its own address', () => {
  const shows = (port: number, words = `http://127.0.0.1:${port}/app`) => cleanLooks(twice(look({ texts: [{ who: who(words, '', 'code'), look: '' }], controls: [control(`127.0.0.1:${port}`)] })), (s) => s, port) as [Look, Look];
  it('is the same page behind another port', () => {
    expect(compare(shows(51915), shows(53026)).worse).toEqual([]);
  });
  it('is another page when any other number, or the rest of the address, has changed', () => {
    expect(compare(shows(51915, 'Order 51916'), shows(53026, 'Order 53027')).worse).toHaveLength(1);
    expect(compare(shows(51915), shows(53026, 'http://127.0.0.1:53026/')).worse).toHaveLength(1);
    expect(shows(5302, 'Order 53026')[0].seen[0]!.texts![0]!.who.words).toBe('Order 53026');
  });
});

describe('an edit that mends a part', () => {
  const finding = { rule: 'faint-text', cause: { file: 'a.css', line: 1 }, design: { head: 'h', change: 'c', pages: [], rest: '"Draft": why' } };
  const at = (places?: string[], stays?: string[], cause = 'rule|.x') => look({}, places ? [{ check: 'faint-text', cause, file: 'a.css', head: 'Faint.', pages: ['/'], places, ...(stays ? { stays } : {}) }] : []);
  const before = twice(at(['Save', 'Draft', 'Draft'], ['Draft']));

  it('has done its part when only places it left are still there, in every look', () => {
    expect(pointOf(finding, before, twice(at(['Draft'])))).toBe('gone');
    expect(pointOf(finding, before, twice(at()))).toBe('gone');
    // Another place of the same words is one it was for.
    expect(pointOf(finding, before, twice(at(['Draft', 'Draft'])))).toBe('there');
    expect(pointOf(finding, before, [at(['Draft']), at(['Save'])])).toBe('there');
    expect(pointOf(finding, before, twice(at(['Save', 'Draft'], [], 'class|other')))).toBe('there');
    expect(pointOf(finding, before, twice({ seen: [], found: [] }))).toBe('there');
  });

  it('is not said to have when the looks do not name the places', () => {
    expect(pointOf(finding, before, twice(look({}, [{ check: 'faint-text', cause: 'rule|.x', file: 'a.css', head: 'F', pages: ['/'] }])))).toBe('there');
    expect(pointOf(finding, twice(at(['Draft'], ['Draft'])), twice(at()))).toBe('unseen');
  });

  it('is never asked of one that is for the whole point', () => {
    expect(pointOf({ rule: 'faint-text', cause: finding.cause }, before, twice(at(['Draft'])))).toBe('there');
  });
});

describe('an offer that names the places it mends and those it leaves', () => {
  type Place = { page: string; words: string };
  const [home, login, help]: Place[] = [{ page: '/', words: 'Home' }, { page: '/login', words: 'Or' }, { page: '/help', words: 'No phone' }] as Place[];
  const offer = (mends: Place[], leaves: Place[]) => ({ rule: 'faint-text', cause: { file: 'a.css', line: 1 }, design: { head: 'h', change: 'c', pages: [], mends, leaves } });
  const at = (on: Place[], ratios: [Place, number][], o: { cause?: string } = {}) => ({
    seen: ['/', '/login', '/help'].map((page) => ({ ...look({ page, landed: page }).seen[0]!, ratios: ratios.filter(([p]) => p.page === page).map(([p, has]) => ({ of: 'text' as const, words: p.words, has, least: 4.5 })) })),
    found: on.length ? [{ check: 'faint-text', cause: o.cause ?? 'token|--gray', file: 'a.css', head: 'Faint.', pages: [...new Set(on.map((p) => p.page))], on }] : [],
  });
  const before = twice(at([home!, login!, help!], [[home!, 2.45], [login!, 2.56], [help!, 2.45]]));
  const part = offer([home!, login!], [help!]);

  it('has done its part when each place it named for itself measures better and the others alone are open', () => {
    const after = twice(at([help!], [[home!, 4.55], [login!, 4.76], [help!, 2.45]]));
    expect(pointOf(part, before, after)).toBe('gone');
    expect(mendsPart(part)).toBe(true);
    expect(ratiosOf(part, before, after)).toEqual({ was: 2.45, now: 4.55 });
    const whole = offer([home!, login!, help!], []);
    expect([pointOf(whole, before, twice(at([], [[home!, 4.55], [login!, 4.76], [help!, 4.55]]))), mendsPart(whole)]).toEqual(['gone', false]);
  });

  it('has not when a place it named is open still, was hardly moved, or what stays open is not what it named', () => {
    expect(pointOf(part, before, twice(at([login!, help!], [[home!, 4.55], [login!, 2.56], [help!, 2.45]])))).toBe('there');
    // Too little for who reads it, though the check no longer tells it.
    expect(pointOf(part, before, twice(at([help!], [[home!, 4.55], [login!, 3.1], [help!, 2.45]])))).toBe('there');
    expect(pointOf(part, before, [at([help!], [[home!, 4.55], [login!, 4.76], [help!, 2.45]]), at([help!], [[home!, 4.55], [login!, 2.56], [help!, 2.45]])])).toBe('there');
    expect(pointOf(part, before, twice(at([], [[home!, 4.55], [login!, 4.76], [help!, 4.55]])))).toBe('there');
    expect(pointOf(part, before, twice(at([help!, { page: '/', words: 'New' }], [[home!, 4.55], [login!, 4.76], [help!, 2.45]])))).toBe('there');
    // The same words on another page are another place, also under another cause.
    expect(pointOf(part, before, twice(at([{ page: '/login', words: 'No phone' }], [[home!, 4.55], [login!, 4.76], [help!, 2.45]], { cause: 'rule|.x' })))).toBe('there');
  });

  it('knows a field again that an edit beside it gave a label, by the name it sends its value under', () => {
    const field = (words: string, name: string) => ({ page: '/', words, field: name });
    const edges = (list: [ReturnType<typeof field>, number][], open: ReturnType<typeof field>[]): Look => ({ seen: [page({ ratios: list.map(([p, has]) => ({ of: 'edge' as const, words: p.words, field: p.field, has, least: 3 })) })], found: [{ check: 'field-outline', cause: '', head: 'Edge.', pages: ['/'], on: open }] });
    const [lang, mail, labelled] = [field('Language', 'locale'), field('email', 'email'), field('Your mail', 'email')];
    const edge = { rule: 'field-outline', design: { head: 'h', change: 'c', pages: [], mends: [lang], leaves: [mail] } };
    const was = twice(edges([[lang, 1.23], [mail, 1.48]], [lang, mail]));
    expect(pointOf(edge, was, twice(edges([[lang, 4.76], [labelled, 1.48]], [labelled])))).toBe('gone');
    expect(pointOf(edge, was, twice(edges([[lang, 4.76], [field('email', 'other'), 1.48]], [field('email', 'other')])))).toBe('there');
  });

  it('is told apart from another of its kind set in the same file, by the places it named', () => {
    const total = { page: '/login', words: 'Total' };
    const both = (own: Place[], beside: Place[], ratios: [Place, number][]) => {
      const one = at(own, ratios);
      return { ...one, found: [...one.found, ...at(beside, [], { cause: 'token|--mist' }).found] };
    };
    const rest: [Place, number][] = [[help!, 2.45], [total, 2.2]];
    const was = twice(both([home!, login!, help!], [total], [[home!, 2.45], [login!, 2.56], ...rest]));
    expect(pointOf(part, was, twice(both([help!], [total], [[home!, 4.55], [login!, 4.76], ...rest])))).toBe('gone');
    expect(pointOf(offer([total], []), was, twice(both([home!, login!, help!], [], [[home!, 2.45], [login!, 2.56], [help!, 2.45], [total, 4.6]])))).toBe('gone');
    expect(pointOf(part, was, twice(both([login!, help!], [total], [[home!, 4.55], [login!, 2.56], ...rest])))).toBe('there');
    expect(pointOf(part, was, twice(both([help!], [total, { page: '/', words: 'New' }], [[home!, 4.55], [login!, 4.76], ...rest])))).toBe('there');
    // The other one is on a place with the same words, and is open there still.
    const same = twice(both([home!, login!, help!], [login!], [[home!, 2.45], [login!, 2.56], ...rest]));
    expect(pointOf(part, same, twice(both([help!], [login!], [[home!, 4.55], [login!, 4.76], ...rest])))).toBe('there');
    const twins = twice(both([home!], [home!], [[home!, 2.45]]));
    expect(pointOf(offer([home!], []), twins, twice(both([], [], [[home!, 4.55]])))).toBe('unseen');
  });

  it('cannot be told where the copy shows other places than it named, or a place has no measure', () => {
    const after = twice(at([help!], [[home!, 4.55], [login!, 4.76], [help!, 2.45]]));
    expect(pointOf(part, twice(at([home!, login!], [[home!, 2.45], [login!, 2.56]])), after)).toBe('unseen');
    expect(pointOf(offer([home!], [help!]), before, after)).toBe('unseen');
    expect(pointOf(part, before, twice(at([help!], [[home!, 4.55], [help!, 2.45]])))).toBe('unseen');
  });
});

describe('what an edit takes away or changes beside its point', () => {
  const text = (words: string, look = 'black|16px|sans', classes = '', tag = 'p') => ({ who: who(words, classes, tag), look });

  it('calls a text that no longer shows worse, by its words, and says it to a model without them', () => {
    const r = compare(look({ page: '/cart', width: 390, texts: [text('Total'), text('Total'), text('Paid')] }), look({ page: '/cart', width: 390, texts: [text('Total'), text('Paid', 'black|16px|sans', 'x', 'span')] }));
    expect(r.worse).toEqual(['"Total" no longer shows on /cart at 390 px']);
    expect(r.plain).toEqual(['a text no longer showed']);
  });

  it('tells a button that is gone once, and a text that only one look had not at all', () => {
    const r = compare(look({ texts: [text('Save')], controls: [control('Save')] }), look({ texts: [], controls: [] }));
    expect(r.worse).toEqual(['"Save" no longer shows on / at 1280 px']);
    expect(compare([look({ texts: [text('12:01')] }), look({ texts: [text('12:02')] })], look({ texts: [] })).worse).toEqual([]);
  });

  it('calls a control that lost its box worse, since it would then stand in no row that is measured', () => {
    const r = compare(look({ controls: [control('Save', 36, { boxed: true })] }), look({ controls: [control('Save', 36, { boxed: false })] }));
    expect(r.worse).toEqual(['"Save" lost the box it had on / at 1280 px']);
  });

  const many = (n: number, set: string) => ({ texts: Array.from({ length: n }, (_, i) => text(`Word ${i}`, set)), controls: [] });
  const elsewhere = (a: Look, b: Look, own: string[] = []) => changedElsewhere(twice(a), twice(b), new Set(own));
  it('counts what is set otherwise, once on a page whatever the widths, and not what the point is about', () => {
    const at = (set: string): Look => ({ seen: [page(many(30, set)), page({ width: 390, ...many(30, set) })], found: [] });
    expect(elsewhere(at('black|16px|sans'), at('black|18px|sans'))).toBe(30);
    expect(elsewhere(at('black|16px|sans'), at('black|18px|sans'), ['Word 1', 'Word 2'])).toBe(28);
    expect(elsewhere(at('black|16px|sans'), at('black|16px|sans'))).toBe(0);
    const one = look({ texts: [text('Total')], controls: [control('Save', 36, { look: 'a|16|36' })] });
    expect(elsewhere(one, look({ texts: [text('Total')], controls: [control('Save', 40, { look: 'a|16|40' })] }))).toBe(1);
  });
  it('does not say how much changed where a look could not hold the texts', () => {
    expect(elsewhere(look(many(1, 'a')), look())).toBeUndefined();
    expect(elsewhere(look(many(0, 'a')), look(many(0, 'a')))).toBeUndefined();
    expect(elsewhere(look(many(0, 'a')), look(many(1, 'a')))).toBeUndefined();
  });
  it('names a page whose list of texts is empty or not there, and still tells each text that is gone', () => {
    const [some, none] = [look({ texts: [text('Total')] }), look({ texts: [] })];
    expect(compare(some, some).blind).toEqual([]);
    for (const [a, b] of [[none, none], [none, some], [look(), some], [some, look()], [some, none]] as const) expect(compare(a, b).blind).toEqual(['/']);
    expect(compare(some, none).worse).toEqual(['"Total" no longer shows on / at 1280 px']);
  });
  it('sees the same point told of another cause', () => {
    const f = (cause: string) => ({ check: 'row-height', cause, head: 'h', pages: ['/'] });
    expect(movedTo({ rule: 'row-height' }, twice(look({}, [f('class|py-2')])), twice(look({}, [f('class|py-3')])))).toBe(true);
    expect(movedTo({ rule: 'row-height' }, twice(look({}, [f('class|py-2')])), twice(look({}, [])))).toBe(false);
  });
});
