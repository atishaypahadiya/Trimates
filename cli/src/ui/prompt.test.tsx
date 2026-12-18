import { textOf } from '../brain/brain.js';
import { afterEach, describe, expect, it } from 'vitest';
import { renderAt, screen, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const TAB = '\t';
const ESC = '\x1b';

function chat(script = {}) {
  const s = services({}, { script });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 30);
  const type = async (text: string) => {
    r.stdin.write(text);
    await tick();
  };
  const frame = () => screen(r.lastFrame());
  return { r, s, type, frame, sent: () => s.brains[0]?.sent.map((x) => textOf(x.messages.at(-1)!)) ?? [] };
}

describe('the slash menu', () => {
  it('opens under the box on /, each command with its description', async () => {
    const c = chat();
    await tick();
    await c.type('/');
    const below = c.frame().below;
    expect(below[0]).toMatch(/^ {2}❯ \/help {10}What Trimates can do, and its keys$/);
    expect(below.map((l) => l.trim().split(/\s+/)[l.trim().startsWith('❯') ? 1 : 0])).toEqual(['/help', '/model', '/agent', '/status', '/copy', '/clear', '/logout', '/permissions', '/exit']);
  });

  it('filters as you type, moves with the arrows and runs the chosen one on Enter', async () => {
    const c = chat();
    await tick();
    await c.type('/e');
    expect(c.frame().below).toEqual([expect.stringMatching(/❯ \/exit +Leave Trimates/)]);
    await c.type('\x7f\x7f/');
    await c.type(DOWN);
    await c.type(DOWN);
    expect(c.frame().below[2]).toMatch(/❯ \/agent/);
    await c.type(UP);
    expect(c.frame().below[1]).toMatch(/❯ \/model/);
    await c.type('\r');
    await expect.poll(() => c.r.lastFrame()).toMatch(/Asking for the models…|Which model\?/);
  });

  it('completes the chosen command on Tab', async () => {
    const c = chat();
    await tick();
    await c.type('/st');
    await c.type(TAB);
    expect(c.frame().box[1]).toMatch(/^ {2}> \/status *$/);
  });

  it('runs a command typed in part, as the menu shows it', async () => {
    const c = chat();
    await tick();
    await c.type('/sta');
    await c.type('\r');
    const t = c.frame().transcript.join('\n');
    expect(t).toMatch(/^ {2}Model {10}claude-opus-5-5$/m);
    expect(t).toMatch(/^ {2}Folder {9}\/Users\/someone\/projects\/shop$/m);
    expect(t).toMatch(/^ {2}Conversation {3}0 messages$/m);
  });

  it('gives one red line for an unknown command and keeps what was typed', async () => {
    const c = chat();
    await tick();
    await c.type('/foo bar');
    await c.type('\r');
    expect(c.frame().box[1]).toMatch(/^ {2}> \/foo bar *$/);
    expect(c.frame().below).toEqual(['  ✗ Unknown command /foo · try /help']);
    expect(c.sent()).toEqual([]);
    await c.type('\x7f');
    expect(c.frame().below[0]).toMatch(/for commands/);
  });

  it('closes on Esc', async () => {
    const c = chat();
    await tick();
    await c.type('/');
    await c.type(ESC);
    expect(c.frame().box[1]).toMatch(/^ {2}> Ask Trimates anything, or type \/ for commands$/);
    expect(c.frame().below[0]).toMatch(/for commands/);
  });

  it('lists commands and keys on /help, and keys alone on ?', async () => {
    const c = chat();
    await tick();
    await c.type('/help\r');
    const t = c.frame().transcript.join('\n');
    expect(t).toMatch(/^ {2}\/clear {9}Start a new conversation$/m);
    expect(t).toMatch(/^ {2}shift\+enter {4}new line/m);
    expect(t).toMatch(/^ {2}←→ option\+←→ {3}move; ctrl\+a\/e ends, ctrl\+w\/u delete back$/m);
    await c.type('?');
    expect(c.frame().box[1]).toMatch(/^ {2}> Ask Trimates anything, or type \/ for commands$/);
    expect(c.frame().below[0]).toMatch(/^ {2}\/ {13}commands$/);
    expect(c.frame().below).toContainEqual(expect.stringMatching(/^ {2}←→ option\+←→ {2}move; ctrl\+a\/e ends, ctrl\+w\/u delete back$/));
    await c.type('x');
    expect(c.frame().box[1]).toMatch(/^ {2}> x *$/);
  });

  it('starts a new conversation on /clear', async () => {
    const c = chat({ replies: [['one'], ['two']] });
    await tick();
    await c.type('first\r');
    await tick();
    await c.type('/clear\r');
    expect(c.frame().transcript.slice(11)).toEqual([]);
    await c.type('second\r');
    await tick();
    expect(c.s.brains[0]!.sent[1]!.messages).toEqual([{ role: 'user', content: 'second' }]);
  });
});

describe('history', () => {
  it('walks back through past messages with Up, forward with Down, and gives back the draft', async () => {
    const c = chat({ replies: [['a'], ['b']] });
    await tick();
    await c.type('first\r');
    await tick();
    await c.type('second\r');
    await tick();
    await c.type('draft');
    await c.type(UP);
    expect(c.frame().box[1]).toMatch(/^ {2}> second *$/);
    await c.type(UP);
    expect(c.frame().box[1]).toMatch(/^ {2}> first *$/);
    await c.type(UP);
    expect(c.frame().box[1]).toMatch(/^ {2}> first *$/);
    await c.type(DOWN);
    await c.type(DOWN);
    expect(c.frame().box[1]).toMatch(/^ {2}> draft *$/);
  });
});

describe('new lines', () => {
  for (const [name, key] of [
    ['Shift+Enter, where the terminal can tell it apart', '\x1b[13;2u'],
    ['Option+Enter', '\x1b\r'],
  ] as const)
    it(`makes a new line on ${name}`, async () => {
      const c = chat({ replies: [['ok']] });
      await tick();
      await c.type('one');
      await c.type(key);
      await c.type('two');
      expect(c.frame().box.slice(1, 3)).toEqual([expect.stringMatching(/^ {2}> one *$/), expect.stringMatching(/^ {4}two *$/)]);
      expect(c.sent()).toEqual([]);
      await c.type('\r');
      await tick();
      expect(c.sent()).toEqual(['one\ntwo']);
    });

  it('makes a new line from a trailing backslash and Enter', async () => {
    const c = chat({ replies: [['ok']] });
    await tick();
    await c.type('one\\');
    await c.type('\r');
    await c.type('two\r');
    await tick();
    expect(c.sent()).toEqual(['one\ntwo']);
  });
});

describe('editing the line', () => {
  // Types the text, presses the keys, then types | where the cursor ended up.
  async function edited(text: string, keys: string[]) {
    const c = chat({ replies: [['ok']] });
    await tick();
    await c.type(text);
    for (const key of keys) await c.type(key);
    await c.type('|');
    return c;
  }
  const box = (c: Awaited<ReturnType<typeof edited>>) => c.frame().box[1]!.replace(/^ {2}> /, '').trimEnd();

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
      expect(box(await edited('hello big world', [...keys]))).toBe(shown);
    });

  it('types and deletes where the cursor is, and sends the line as it shows', async () => {
    const c = await edited('helo world', ['\x1bb', LEFT, LEFT, 'l', RIGHT, RIGHT, RIGHT, '\x7f', '\x05', '!']);
    expect(box(c)).toBe('hello orld!|');
    await c.type('\x7f\r');
    await tick();
    expect(c.sent()).toEqual(['hello orld!']);
  });

  it('works on the line the cursor is on, in a message of several lines', async () => {
    const c = chat({ replies: [['ok']] });
    await tick();
    await c.type('first line');
    await c.type('\x1b\r');
    await c.type('second line');
    await c.type('\x01');
    await c.type('>');
    await c.type('\x05');
    await c.type('\x15');
    await c.type('third');
    await c.type('\r');
    await tick();
    expect(c.sent()).toEqual(['first line\nthird']);
  });

  it('steps over a flag and a letter with its accent as one character each', async () => {
    const c = await edited('a🇮🇳e\u0301', [LEFT, LEFT, '\x7f']);
    expect(box(c)).toBe('|🇮🇳e\u0301');
  });

  it('leaves the line whole where the cursor is drawn', async () => {
    const c = await edited('hello', []);
    await c.type('\x7f');
    await c.type('\x01');
    expect(box(c)).toBe('hello');
    await c.type(RIGHT);
    expect(box(c)).toBe('hello');
  });
});

describe('pasting', () => {
  const forty = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`).join('\n');

  it('collapses a big paste to one line in the box and sends it whole', async () => {
    const c = chat({ replies: [['ok']] });
    await tick();
    await c.type('look: ');
    await c.type(`\x1b[200~${forty}\x1b[201~`);
    expect(c.frame().box[1]).toMatch(/^ {2}> look: \[pasted 40 lines\] *$/);
    await c.type('\r');
    await tick();
    expect(c.sent()).toEqual([`look: ${forty}`]);
  });

  it('collapses a paste from a terminal without bracketed paste, instead of sending its first line', async () => {
    const c = chat({ replies: [['ok']] });
    await tick();
    await c.type(forty.replace(/\n/g, '\r'));
    expect(c.sent()).toEqual([]);
    expect(c.frame().box[1]).toMatch(/\[pasted 40 lines\]/);
  });

  it('removes the whole paste with one Backspace', async () => {
    const c = chat();
    await tick();
    await c.type(`x\x1b[200~${forty}\x1b[201~`);
    await c.type('\x7f');
    expect(c.frame().box[1]).toMatch(/^ {2}> x *$/);
  });

  it('takes a paste as one piece when moving and deleting, and sends each where it was moved', async () => {
    const c = chat({ replies: [['ok']] });
    await tick();
    await c.type(`\x1b[200~${forty}\x1b[201~`);
    await c.type(' and ');
    await c.type(`\x1b[200~${forty.toUpperCase()}\x1b[201~`);
    expect(c.frame().box[1]).toMatch(/^ {2}> \[pasted 40 lines\] and \[pasted 40 lines\] *$/);
    await c.type('\x1b[D');
    await c.type('<');
    await c.type('\x01');
    await c.type('\x1b[C');
    await c.type('>');
    expect(c.frame().box[1]).toMatch(/^ {2}> \[pasted 40 lines\]> and <\[pasted 40 lines\] *$/);
    await c.type('\x1b[D');
    await c.type('\x17');
    await c.type('\r');
    await tick();
    expect(c.sent()).toEqual([`> and <${forty.toUpperCase()}`]);
  });

  it('keeps a short paste as it is', async () => {
    const c = chat();
    await tick();
    await c.type('\x1b[200~two\nlines\x1b[201~');
    expect(c.frame().box.slice(1, 3)).toEqual([expect.stringMatching(/^ {2}> two *$/), expect.stringMatching(/^ {4}lines *$/)]);
  });
});

describe('typing while a reply runs', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('queues the message above the working line, and sends it when the reply is done', async () => {
    const c = chat({ delayMs: 60, replies: [['one ', 'two ', 'three'], ['next']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await expect.poll(() => c.r.lastFrame()).toMatch(/^ {2}> second *\n {4}└ Queued · ctrl\+x ctrl\+s to send now\n {2}⠋ Working/m);
    expect(c.sent()).toEqual(['first']);
    await expect.poll(() => c.sent()).toEqual(['first', 'second']);
    expect(c.r.lastFrame()).not.toContain('Queued');
  });

  it('sends several in the order they came, and says how many wait', async () => {
    const c = chat({ delayMs: 60, replies: [['one ', 'two ', 'three'], ['a'], ['b']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await c.type('third\r');
    await expect.poll(() => c.r.lastFrame()).toContain('└ 2 queued · ctrl+x ctrl+s to send next');
    await expect.poll(() => c.sent(), { timeout: 3000 }).toEqual(['first', 'second', 'third']);
  });

  it('shows the first three lines of a long message and how many more', async () => {
    const c = chat({ delayMs: 200, replies: [['one ', 'two']] });
    await tick();
    await c.type('first\r');
    await c.type('\x1b[200~l1\nl2\nl3\nl4\nl5\x1b[201~\r');
    await expect.poll(() => c.r.lastFrame()).toMatch(/^ {2}> l1 *\n {4}l2 *\n {4}l3 *\n {4}\.\.\. \+2 lines *\n {4}└ Queued/m);
  });

  it('on Esc, stops the reply and keeps the queue, which waits until something is sent', async () => {
    const c = chat({ delayMs: 60, replies: [['one ', 'two ', 'three'], ['later']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await wait(80);
    await c.type(ESC);
    // Ink waits a moment after a lone Escape, in case more of a key sequence follows.
    await expect.poll(() => c.frame().transcript).toContain('  Interrupted · what should Trimates do instead?');
    await wait(300);
    expect(c.sent()).toEqual(['first']);
    expect(c.r.lastFrame()).toMatch(/^ {2}> second *\n {4}└ Queued/m);
    expect(c.frame().box[1]).toMatch(/^ {2}> Press up to edit queued messages$/);
    await c.type('\x18');
    await c.type('\x13');
    await expect.poll(() => c.sent()).toEqual(['first', 'second']);
  });

  it('↑ in an empty box takes the newest queued message back to edit, then history once the queue is empty', async () => {
    const c = chat({ delayMs: 80, replies: [['one ', 'two ', 'three ', 'four'], ['done']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await c.type('third\r');
    await expect.poll(() => c.r.lastFrame()).toContain('2 queued');
    await c.type(UP);
    expect(c.frame().box[1]).toMatch(/^ {2}> third *$/);
    expect(c.r.lastFrame()).toContain('└ Queued');
    await c.type(' edited\r');
    await expect.poll(() => c.r.lastFrame()).toContain('2 queued');
    await c.type(UP);
    await c.type('\x15');
    await c.type(UP);
    expect(c.frame().box[1]).toMatch(/^ {2}> second *$/);
    await c.type('\x15');
    expect(c.r.lastFrame()).not.toContain('Queued');
    await c.type(UP);
    expect(c.frame().box[1]).toMatch(/^ {2}> first *$/);
  });

  it('ctrl+x ctrl+s stops the reply and sends the oldest queued message now', async () => {
    const c = chat({ delayMs: 80, replies: [['one ', 'two ', 'three ', 'four ', 'five'], ['now'], ['after']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await c.type('third\r');
    await wait(100);
    await c.type('\x18');
    await c.type('\x13');
    await expect.poll(() => c.sent()).toEqual(['first', 'second']);
    expect(c.r.lastFrame()).toContain('Interrupted');
    expect(c.r.lastFrame()).not.toContain('five');
    // What was left in the queue goes after, as it would have.
    await expect.poll(() => c.sent(), { timeout: 3000 }).toEqual(['first', 'second', 'third']);
  });

  it('ctrl+s alone, or long after ctrl+x, does nothing', async () => {
    const c = chat({ delayMs: 100, replies: [['one ', 'two ', 'three ', 'four'], ['now']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await c.type('\x13');
    await c.type('\x18');
    await c.type('x');
    await c.type('\x13');
    await wait(60);
    expect(c.sent()).toEqual(['first']);
    expect(c.r.lastFrame()).not.toContain('Interrupted');
  });
});
