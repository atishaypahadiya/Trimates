import { textOf } from '../brain/brain.js';
import { afterEach, describe, expect, it } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const TAB = '\t';
const ESC = '\x1b';
const PLACEHOLDER = 'Ask Trimates anything';
const EMPTY = /^ {2}> Ask Trimates anything, or type \/ for commands$/;
const RUNNING = 'Working…';

const box = (frame: string) => screen(frame).box[1] ?? '';
const below = (frame: string) => screen(frame).below;
// The box's first line, as a check that the key before it was taken.
const boxIs = (shown: RegExp) => (frame: string) => shown.test(box(frame));
// A second line in the box: a new line was made.
const twoLines = (frame: string) => screen(frame).box.length === 4;

function chat(script: FakeBrainScript = {}) {
  const s = services({}, { script });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 30);
  return { r, s, sent: () => s.brains[0]?.sent.map((x) => textOf(x.messages.at(-1)!)) ?? [] };
}

describe('the slash menu', () => {
  it('opens under the box on /, each command with its description', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/');
    const menu = below(await shows(c.r, boxIs(/^ {2}> \/ *$/)));
    expect(menu[0]).toMatch(/^ {2}❯ \/help {10}What Trimates can do, and its keys$/);
    expect(menu.map((l) => l.trim().split(/\s+/)[l.trim().startsWith('❯') ? 1 : 0])).toEqual(['/help', '/model', '/agent', '/run', '/status', '/copy', '/clear', '/logout', '/permissions', '/exit']);
  }, SCREEN_TEST_MS);

  it('filters as you type, moves with the arrows and runs the chosen one on Enter', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/e');
    const filtered = await at(c.r, boxIs(/^ {2}> \/e *$/), '\x7f\x7f/');
    expect(below(filtered)).toEqual([expect.stringMatching(/❯ \/exit +Leave Trimates/)]);
    await at(c.r, (f) => box(f).trim() === '> /' && below(f).length > 1, DOWN, DOWN);
    const second = await at(c.r, /❯ \/agent/, UP);
    expect(below(second)[2]).toMatch(/❯ \/agent/);
    const first = await at(c.r, /❯ \/model/, '\r');
    expect(below(first)[1]).toMatch(/❯ \/model/);
    await shows(c.r, /Asking for the models…|Which model\?/);
  }, SCREEN_TEST_MS);

  it('completes the chosen command on Tab', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/st');
    await at(c.r, boxIs(/^ {2}> \/st *$/), TAB);
    expect(box(await shows(c.r, boxIs(/status/)))).toMatch(/^ {2}> \/status *$/);
  }, SCREEN_TEST_MS);

  it('runs a command typed in part, as the menu shows it', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/sta');
    await at(c.r, boxIs(/^ {2}> \/sta *$/), '\r');
    const t = screen(await shows(c.r, /^ {2}Conversation/m)).transcript.join('\n');
    expect(t).toMatch(/^ {2}Model {10}claude-opus-5-5$/m);
    expect(t).toMatch(/^ {2}Folder {9}\/Users\/someone\/projects\/shop$/m);
    expect(t).toMatch(/^ {2}Conversation {3}0 messages$/m);
  }, SCREEN_TEST_MS);

  it('gives one red line for an unknown command and keeps what was typed', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/foo bar');
    await at(c.r, boxIs(/^ {2}> \/foo bar *$/), '\r');
    const refused = await at(c.r, 'Unknown command', '\x7f');
    expect(box(refused)).toMatch(/^ {2}> \/foo bar *$/);
    expect(below(refused)).toEqual(['  ✗ Unknown command /foo · try /help']);
    expect(c.sent()).toEqual([]);
    expect(below(await shows(c.r, boxIs(/^ {2}> \/foo ba *$/)))[0]).toMatch(/for commands/);
  }, SCREEN_TEST_MS);

  it('closes on Esc', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/');
    await at(c.r, /❯ \/help/, ESC);
    const closed = await shows(c.r, (f) => !f.includes('❯ /help'));
    expect(box(closed)).toMatch(EMPTY);
    expect(below(closed)[0]).toMatch(/for commands/);
  }, SCREEN_TEST_MS);

  it('lists commands and keys on /help, and keys alone on ?', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '/help\r');
    const t = screen(await at(c.r, /^ {2}\/clear {9}Start a new conversation$/m, '?')).transcript.join('\n');
    expect(t).toMatch(/^ {2}\/clear {9}Start a new conversation$/m);
    expect(t).toMatch(/^ {2}shift\+enter {4}new line/m);
    expect(t).toMatch(/^ {2}←→ option\+←→ {3}move; ctrl\+a\/e ends, ctrl\+w\/u delete back$/m);
    const keys = await at(c.r, (f) => below(f).length > 1, 'x');
    expect(box(keys)).toMatch(EMPTY);
    expect(below(keys)[0]).toMatch(/^ {2}\/ {13}commands$/);
    expect(below(keys)).toContainEqual(expect.stringMatching(/^ {2}←→ option\+←→ {2}move; ctrl\+a\/e ends, ctrl\+w\/u delete back$/));
    expect(box(await shows(c.r, boxIs(/^ {2}> x/)))).toMatch(/^ {2}> x *$/);
  }, SCREEN_TEST_MS);

  it('starts a new conversation on /clear', async () => {
    const c = chat({ replies: [['one'], ['two']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, /^ {2}● one$/m, '/clear\r');
    const cleared = await at(c.r, (f) => !f.includes('first'), 'second\r');
    expect(screen(cleared).transcript.slice(11)).toEqual([]);
    await shows(c.r, () => c.sent().length === 2);
    expect(c.s.brains[0]!.sent[1]!.messages).toEqual([{ role: 'user', content: 'second' }]);
  }, SCREEN_TEST_MS);
});

describe('history', () => {
  it('walks back through past messages with Up, forward with Down, and gives back the draft', async () => {
    const c = chat({ replies: [['a'], ['b']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, /^ {2}● a$/m, 'second\r');
    await at(c.r, /^ {2}● b$/m, 'draft');
    await at(c.r, boxIs(/^ {2}> draft *$/), UP);
    expect(box(await at(c.r, boxIs(/second/), UP))).toMatch(/^ {2}> second *$/);
    expect(box(await at(c.r, boxIs(/first/), UP))).toMatch(/^ {2}> first *$/);
    // Up at the oldest message changes nothing on screen, so what shows it was taken is the screen settling.
    expect(box(await at(c.r, () => true, DOWN, DOWN))).toMatch(/^ {2}> first *$/);
    expect(box(await shows(c.r, boxIs(/draft/)))).toMatch(/^ {2}> draft *$/);
  }, SCREEN_TEST_MS);
});

describe('new lines', () => {
  for (const [name, key] of [
    ['Shift+Enter, where the terminal can tell it apart', '\x1b[13;2u'],
    ['Option+Enter', '\x1b\r'],
  ] as const)
    it(`makes a new line on ${name}`, async () => {
      const c = chat({ replies: [['ok']] });
      await at(c.r, PLACEHOLDER, 'one');
      await at(c.r, boxIs(/^ {2}> one *$/), key);
      await at(c.r, twoLines, 'two');
      const typed = await shows(c.r, (f) => /two/.test(screen(f).box[2] ?? ''));
      expect(screen(typed).box.slice(1, 3)).toEqual([expect.stringMatching(/^ {2}> one *$/), expect.stringMatching(/^ {4}two *$/)]);
      expect(c.sent()).toEqual([]);
      c.r.stdin.write('\r');
      await shows(c.r, () => c.sent().length > 0);
      expect(c.sent()).toEqual(['one\ntwo']);
    }, SCREEN_TEST_MS);

  it('makes a new line from a trailing backslash and Enter', async () => {
    const c = chat({ replies: [['ok']] });
    await at(c.r, PLACEHOLDER, 'one\\');
    await at(c.r, boxIs(/^ {2}> one\\ *$/), '\r');
    await at(c.r, twoLines, 'two\r');
    await shows(c.r, () => c.sent().length > 0);
    expect(c.sent()).toEqual(['one\ntwo']);
  }, SCREEN_TEST_MS);
});

describe('editing the line', () => {
  // Types the text, presses the keys, then types | where the cursor ended up.
  async function edited(text: string, keys: string[]) {
    const c = chat({ replies: [['ok']] });
    await at(c.r, PLACEHOLDER, text);
    await at(c.r, (f) => box(f).includes(text), ...keys, '|');
    return { ...c, frame: await shows(c.r, boxIs(/\|/)) };
  }
  const typed = (frame: string) => box(frame).replace(/^ {2}> /, '').trimEnd();

  const LEFT = '\x1b[D';
  const RIGHT = '\x1b[C';
  for (const [name, keys, shown] of [
    ['← moves back one character', [LEFT, LEFT], 'hello big wor|ld'],
    ['→ moves forward one character', [LEFT, LEFT, LEFT, RIGHT], 'hello big wor|ld'],
    ['← stops at the start, → at the end', [...Array(20).fill(LEFT), RIGHT, ...Array(3).fill(LEFT)], '|hello big world'],
    ['Home as CSI H', ['\x1b[H'], '|hello big world'],
    ['Home as CSI 1 ~', ['\x1b[1~'], '|hello big world'],
    ['Home as SS3 H', ['\x1bOH'], '|hello big world'],
    ['End as CSI F', ['\x1b[H', '\x1b[F'], 'hello big world|'],
    ['End as CSI 4 ~', ['\x1b[H', '\x1b[4~'], 'hello big world|'],
    ['Ctrl+A', ['\x01'], '|hello big world'],
    ['Ctrl+A from the kitty keyboard protocol', ['\x1b[97;5u'], '|hello big world'],
    ['Ctrl+E', ['\x01', '\x05'], 'hello big world|'],
    ['Ctrl+E from the kitty keyboard protocol', ['\x01', '\x1b[101;5u'], 'hello big world|'],
    ['Option+← as Esc b', ['\x1bb'], 'hello big |world'],
    ['Option+← as Esc b, twice', ['\x1bb', '\x1bb'], 'hello |big world'],
    ['Option+← as Alt and the arrow', ['\x1b[1;3D', '\x1b[1;3D'], 'hello |big world'],
    ['Option+← from the kitty keyboard protocol', ['\x1b[98;3u'], 'hello big |world'],
    ['Option+→ as Esc f', ['\x01', '\x1bf'], 'hello| big world'],
    ['Option+→ as Esc f, twice', ['\x01', '\x1bf', '\x1bf'], 'hello big| world'],
    ['Option+→ as Alt and the arrow', ['\x01', '\x1b[1;3C'], 'hello| big world'],
    ['Ctrl+W deletes the word before the cursor', ['\x17'], 'hello big |'],
    ['Ctrl+W twice', ['\x17', '\x17'], 'hello |'],
    ['Ctrl+W in the middle of the line', ['\x1bb', '\x17'], 'hello |world'],
    ['Ctrl+W from the kitty keyboard protocol', ['\x1b[119;5u'], 'hello big |'],
    ['Ctrl+U clears to the start of the line', ['\x1bb', '\x15'], '|world'],
    ['Ctrl+U from the kitty keyboard protocol', ['\x1b[117;5u'], '|'],
  ] as const)
    it(name, async () => {
      expect(typed((await edited('hello big world', [...keys])).frame)).toBe(shown);
    }, SCREEN_TEST_MS);

  it('types and deletes where the cursor is, and sends the line as it shows', async () => {
    const c = await edited('helo world', ['\x1bb', LEFT, LEFT, 'l', RIGHT, RIGHT, RIGHT, '\x7f', '\x05', '!']);
    expect(typed(c.frame)).toBe('hello orld!|');
    c.r.stdin.write('\x7f\r');
    await shows(c.r, () => c.sent().length > 0);
    expect(c.sent()).toEqual(['hello orld!']);
  }, SCREEN_TEST_MS);

  it('works on the line the cursor is on, in a message of several lines', async () => {
    const c = chat({ replies: [['ok']] });
    const second = (shown: RegExp) => (f: string) => shown.test(screen(f).box[2] ?? '');
    await at(c.r, PLACEHOLDER, 'first line');
    await at(c.r, boxIs(/^ {2}> first line *$/), '\x1b\r');
    await at(c.r, twoLines, 'second line');
    await at(c.r, second(/^ {4}second line *$/), '\x01', '>');
    await at(c.r, second(/^ {4}>second line *$/), '\x05', '\x15');
    await at(c.r, (f) => twoLines(f) && second(/^ *$/)(f), 'third');
    await at(c.r, second(/^ {4}third *$/), '\r');
    await shows(c.r, () => c.sent().length > 0);
    expect(c.sent()).toEqual(['first line\nthird']);
  }, SCREEN_TEST_MS);

  it('steps over a flag and a letter with its accent as one character each', async () => {
    const c = await edited('a🇮🇳e\u0301', [LEFT, LEFT, '\x7f']);
    expect(typed(c.frame)).toBe('|🇮🇳e\u0301');
  }, SCREEN_TEST_MS);

  it('leaves the line whole where the cursor is drawn', async () => {
    const c = await edited('hello', []);
    await at(c.r, boxIs(/\|/), '\x7f');
    await at(c.r, boxIs(/^ {2}> hello *$/), '\x01');
    // Ctrl+A and → only move the cursor, which draws nothing a check can see, so each waits for the screen to settle.
    expect(typed(await at(c.r, () => true, RIGHT))).toBe('hello');
    expect(typed(await shows(c.r, () => true))).toBe('hello');
  }, SCREEN_TEST_MS);
});

describe('pasting', () => {
  const forty = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`).join('\n');
  const pasted = boxIs(/\[pasted 40 lines\]/);

  it('collapses a big paste to one line in the box and sends it whole', async () => {
    const c = chat({ replies: [['ok']] });
    await at(c.r, PLACEHOLDER, 'look: ');
    await at(c.r, boxIs(/^ {2}> look: *$/), `\x1b[200~${forty}\x1b[201~`);
    expect(box(await at(c.r, pasted, '\r'))).toMatch(/^ {2}> look: \[pasted 40 lines\] *$/);
    await shows(c.r, () => c.sent().length > 0);
    expect(c.sent()).toEqual([`look: ${forty}`]);
  }, SCREEN_TEST_MS);

  it('collapses a paste from a terminal without bracketed paste, instead of sending its first line', async () => {
    const c = chat({ replies: [['ok']] });
    await at(c.r, PLACEHOLDER, forty.replace(/\n/g, '\r'));
    const frame = await shows(c.r, pasted);
    expect(c.sent()).toEqual([]);
    expect(box(frame)).toMatch(/\[pasted 40 lines\]/);
  }, SCREEN_TEST_MS);

  it('removes the whole paste with one Backspace', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, `x\x1b[200~${forty}\x1b[201~`);
    await at(c.r, pasted, '\x7f');
    expect(box(await shows(c.r, (f) => !pasted(f)))).toMatch(/^ {2}> x *$/);
  }, SCREEN_TEST_MS);

  it('takes a paste as one piece when moving and deleting, and sends each where it was moved', async () => {
    const c = chat({ replies: [['ok']] });
    await at(c.r, PLACEHOLDER, `\x1b[200~${forty}\x1b[201~`);
    await at(c.r, pasted, ' and ');
    await at(c.r, boxIs(/ and *$/), `\x1b[200~${forty.toUpperCase()}\x1b[201~`);
    const both = await at(c.r, boxIs(/and \[pasted/), '\x1b[D', '<');
    expect(box(both)).toMatch(/^ {2}> \[pasted 40 lines\] and \[pasted 40 lines\] *$/);
    await at(c.r, boxIs(/</), '\x01', '\x1b[C', '>');
    const moved = await at(c.r, boxIs(/\]>/), '\x1b[D', '\x17');
    expect(box(moved)).toMatch(/^ {2}> \[pasted 40 lines\]> and <\[pasted 40 lines\] *$/);
    await at(c.r, boxIs(/^ {2}> > and </), '\r');
    await shows(c.r, () => c.sent().length > 0);
    expect(c.sent()).toEqual([`> and <${forty.toUpperCase()}`]);
  }, SCREEN_TEST_MS);

  it('keeps a short paste as it is', async () => {
    const c = chat();
    await at(c.r, PLACEHOLDER, '\x1b[200~two\nlines\x1b[201~');
    const frame = await shows(c.r, twoLines);
    expect(screen(frame).box.slice(1, 3)).toEqual([expect.stringMatching(/^ {2}> two *$/), expect.stringMatching(/^ {4}lines *$/)]);
  }, SCREEN_TEST_MS);
});

// Parts far enough apart that a slow machine still does what each test does here before the reply ends.
describe('typing while a reply runs', () => {
  const SPINNER = '[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]';

  it('queues the message above the working line, and sends it when the reply is done', async () => {
    const c = chat({ delayMs: 400, replies: [['one ', 'two ', 'three'], ['next']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, 'second\r');
    await shows(c.r, new RegExp(`^ {2}> second *\\n {4}└ Queued · ctrl\\+x ctrl\\+s to send now\\n {2}${SPINNER} Working`, 'm'));
    expect(c.sent()).toEqual(['first']);
    const done = await shows(c.r, /^ {2}● next$/m);
    expect(c.sent()).toEqual(['first', 'second']);
    expect(done).not.toContain('Queued');
  }, SCREEN_TEST_MS);

  it('sends several in the order they came, and says how many wait', async () => {
    const c = chat({ delayMs: 400, replies: [['one ', 'two ', 'three'], ['a'], ['b']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, 'second\r');
    await at(c.r, '└ Queued', 'third\r');
    await shows(c.r, '└ 2 queued · ctrl+x ctrl+s to send next');
    await shows(c.r, () => c.sent().length === 3);
    expect(c.sent()).toEqual(['first', 'second', 'third']);
  }, SCREEN_TEST_MS);

  it('shows the first three lines of a long message and how many more', async () => {
    const c = chat({ delayMs: 400, replies: [['one ', 'two']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, '\x1b[200~l1\nl2\nl3\nl4\nl5\x1b[201~\r');
    await shows(c.r, /^ {2}> l1 *\n {4}l2 *\n {4}l3 *\n {4}\.\.\. \+2 lines *\n {4}└ Queued/m);
  }, SCREEN_TEST_MS);

  it('on Esc, stops the reply and keeps the queue, which waits until something is sent', async () => {
    const c = chat({ delayMs: 400, replies: [['one ', 'two ', 'three'], ['later']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, 'second\r');
    await at(c.r, '└ Queued', ESC);
    // Ink waits a moment after a lone Escape, in case more of a key sequence follows.
    await shows(c.r, (f) => screen(f).transcript.includes('  Interrupted · what should Trimates do instead?'));
    // A queue that went on by itself would send at once; nothing on screen marks that it did not.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const held = await shows(c.r, '└ Queued');
    expect(c.sent()).toEqual(['first']);
    expect(held).toMatch(/^ {2}> second *\n {4}└ Queued/m);
    expect(box(held)).toMatch(/^ {2}> Press up to edit queued messages$/);
    await at(c.r, '└ Queued', '\x18', '\x13');
    await shows(c.r, () => c.sent().length === 2);
    expect(c.sent()).toEqual(['first', 'second']);
  }, SCREEN_TEST_MS);

  it('↑ in an empty box takes the newest queued message back to edit, then history once the queue is empty', async () => {
    const c = chat({ delayMs: 2000, replies: [['one ', 'two ', 'three ', 'four'], ['done']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, 'second\r');
    await at(c.r, '└ Queued', 'third\r');
    await at(c.r, '2 queued', UP);
    const third = await at(c.r, boxIs(/third/), ' edited\r');
    expect(box(third)).toMatch(/^ {2}> third *$/);
    expect(third).toContain('└ Queued');
    await at(c.r, '2 queued', UP);
    await at(c.r, boxIs(/third edited/), '\x15');
    await at(c.r, (f) => !box(f).includes('third'), UP);
    const second = await at(c.r, boxIs(/second/), '\x15');
    expect(box(second)).toMatch(/^ {2}> second *$/);
    expect(await at(c.r, (f) => !box(f).includes('second'), UP)).not.toContain('Queued');
    expect(box(await shows(c.r, boxIs(/first/)))).toMatch(/^ {2}> first *$/);
  }, SCREEN_TEST_MS);

  it('ctrl+x ctrl+s stops the reply and sends the oldest queued message now', async () => {
    const c = chat({ delayMs: 400, replies: [['one ', 'two ', 'three ', 'four ', 'five'], ['now'], ['after']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, 'second\r');
    await at(c.r, '└ Queued', 'third\r');
    await at(c.r, '2 queued', '\x18', '\x13');
    const stopped = await shows(c.r, (f) => f.includes('Interrupted') && c.sent().length === 2);
    expect(c.sent()).toEqual(['first', 'second']);
    expect(stopped).toContain('Interrupted');
    expect(stopped).not.toContain('five');
    // What was left in the queue goes after, as it would have.
    await shows(c.r, () => c.sent().length === 3);
    expect(c.sent()).toEqual(['first', 'second', 'third']);
  }, SCREEN_TEST_MS);

  it('ctrl+s alone, or long after ctrl+x, does nothing', async () => {
    const c = chat({ delayMs: 400, replies: [['one ', 'two ', 'three ', 'four'], ['now']] });
    await at(c.r, PLACEHOLDER, 'first\r');
    await at(c.r, RUNNING, 'second\r');
    // The y after the last ctrl+s is drawn only once that ctrl+s has been taken.
    await at(c.r, '└ Queued', '\x13', '\x18', 'x', '\x13', 'y');
    const after = await shows(c.r, boxIs(/^ {2}> xy *$/));
    expect(c.sent()).toEqual(['first']);
    expect(after).not.toContain('Interrupted');
  }, SCREEN_TEST_MS);
});
