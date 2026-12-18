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
  return { r, s, type, frame, sent: () => s.brains[0]?.sent.map((x) => x.messages.at(-1)!.content) ?? [] };
}

describe('the slash menu', () => {
  it('opens under the box on /, each command with its description', async () => {
    const c = chat();
    await tick();
    await c.type('/');
    const below = c.frame().below;
    expect(below[0]).toMatch(/^ {2}❯ \/help {5}What Trimates can do, and its keys$/);
    expect(below.map((l) => l.trim().split(/\s+/)[l.trim().startsWith('❯') ? 1 : 0])).toEqual(['/help', '/model', '/status', '/clear', '/exit']);
  });

  it('filters as you type, moves with the arrows and runs the chosen one on Enter', async () => {
    const c = chat();
    await tick();
    await c.type('/e');
    expect(c.frame().below).toEqual([expect.stringMatching(/❯ \/exit +Leave Trimates/)]);
    await c.type('\x7f\x7f/');
    await c.type(DOWN);
    await c.type(DOWN);
    expect(c.frame().below[2]).toMatch(/❯ \/status/);
    await c.type(UP);
    expect(c.frame().below[1]).toMatch(/❯ \/model/);
    await c.type('\r');
    expect(c.r.lastFrame()).toMatch(/Asking for the models…|Which model\?/);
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
    expect(c.frame().box[1]).toMatch(/^ {2}> *$/);
    expect(c.frame().below[0]).toMatch(/for commands/);
  });

  it('lists commands and keys on /help, and keys alone on ?', async () => {
    const c = chat();
    await tick();
    await c.type('/help\r');
    const t = c.frame().transcript.join('\n');
    expect(t).toMatch(/^ {2}\/clear {4}Start a new conversation$/m);
    expect(t).toMatch(/^ {2}shift\+enter {3}new line/m);
    await c.type('?');
    expect(c.frame().box[1]).toMatch(/^ {2}> *$/);
    expect(c.frame().below[0]).toMatch(/^ {2}\/ {13}commands$/);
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

  it('keeps a short paste as it is', async () => {
    const c = chat();
    await tick();
    await c.type('\x1b[200~two\nlines\x1b[201~');
    expect(c.frame().box.slice(1, 3)).toEqual([expect.stringMatching(/^ {2}> two *$/), expect.stringMatching(/^ {4}lines *$/)]);
  });
});

describe('typing while a reply runs', () => {
  it('queues the message, shows it dim as queued, and sends it when the reply is done', async () => {
    const c = chat({ delayMs: 60, replies: [['one ', 'two ', 'three'], ['next']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    expect(c.r.lastFrame()).toMatch(/^ {2}> second {2}· queued$/m);
    expect(c.sent()).toEqual(['first']);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(c.sent()).toEqual(['first', 'second']);
    expect(c.r.lastFrame()).not.toContain('queued');
  });

  it('on Esc, stops the reply, asks what to do instead and gives the queued message back to edit', async () => {
    const c = chat({ delayMs: 60, replies: [['one ', 'two ', 'three']] });
    await tick();
    await c.type('first\r');
    await c.type('second\r');
    await new Promise((resolve) => setTimeout(resolve, 80));
    await c.type(ESC);
    // Ink waits a moment after a lone Escape, in case more of a key sequence follows.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(c.frame().transcript.at(-1)).toBe('  Interrupted · what should Trimates do instead?');
    expect(c.frame().box[1]).toMatch(/^ {2}> second *$/);
    expect(c.sent()).toEqual(['first']);
  });
});
