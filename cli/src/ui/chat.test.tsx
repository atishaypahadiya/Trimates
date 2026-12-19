import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { body, renderAt, tick, unmountAll, until } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

function chat(script: FakeBrainScript = {}) {
  const s = services({}, { script });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r, brain: () => s.brains[0]! };
}

async function say(r: ReturnType<typeof renderAt>, text: string) {
  await tick();
  r.stdin.write(text);
  await tick();
  r.stdin.write('\r');
  await tick();
}

describe('the chat', () => {
  it('waits for the user to speak first', async () => {
    const { r, brain } = chat();
    await tick();
    await tick();
    expect(brain().sent).toEqual([]);
    await expect.poll(() => body(r.lastFrame())).toBe('');
  });

  it('streams a reply under the message, then keeps both above the input', async () => {
    const { r, brain } = chat({ replies: [['Itten checks ', 'design; ', 'it is not connected yet.']] });
    await say(r, 'what does Itten do?');
    await tick();
    expect(body(r.lastFrame())).toMatchSnapshot();
    await expect.poll(() => r.lastFrame().split('\n')[0]).toMatch(/^ {2}d8888888/);
    expect(brain().sent[0]!.messages).toEqual([{ role: 'user', content: 'what does Itten do?' }]);
  });

  it('tells the model what Trimates is and where it works, with the home folder as ~', async () => {
    const { r, brain } = chat();
    await say(r, 'hi');
    const { system } = brain().sent[0]!;
    expect(system).toContain('Itten for design, Kerckhoffs for security and Erlang for load');
    expect(system).toContain('Kerckhoffs, Itten and Erlang are connected');
    expect(system).toContain('The working directory is ~/projects/shop.');
    expect(system).not.toContain(FOLDER);
    for (const rule of ['Answer first', 'Short, plain sentences', 'No em dashes', 'No closing pleasantries', 'No emoji']) expect(system).toContain(rule);
    expect(system).not.toContain('\u2014');
  });

  it('sends the conversation so far with each message', async () => {
    const { r, brain } = chat({ replies: [['first answer'], ['second answer']] });
    await say(r, 'one');
    await say(r, 'two');
    expect(brain().sent[1]!.messages).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'first answer' },
      { role: 'user', content: 'two' },
    ]);
  });

  it('stops a reply on Esc, keeps what came, and asks what to do instead', async () => {
    // Parts far enough apart that a slow machine still presses Esc between the first and the second.
    const { r, brain } = chat({ delayMs: 400, replies: [['Part one. ', 'Part two. ', 'Part three.'], ['next']] });
    await say(r, 'go');
    await expect.poll(() => r.lastFrame()).toMatch(/^ {2}▸ ask on writes \(shift\+tab\) · esc to interrupt +claude-opus-5-5 · no agent$/m);
    await expect.poll(() => r.lastFrame()).toMatch(/^ {2}. Working… \(0s\)$/m);
    await expect.poll(() => r.lastFrame()).toMatch(/^ {4}└ Tip: \S/m);
    await until(r, (f) => f.includes('Part one.'));
    r.stdin.write('\x1b');
    await until(r, (f) => f.includes('Interrupted'));
    expect(body(r.lastFrame())).toMatchSnapshot();
    await say(r, 'again');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(brain().sent[1]!.messages[1]).toEqual({ role: 'assistant', content: 'Part one. ' });
  });

  it('shows what went wrong and what to try, and leaves the failed turn out of the conversation', async () => {
    const { r, brain } = chat({ failWith: new BrainError('rate', '429 Rate limit reached for requests'), failTimes: 1, replies: [['fine now']] });
    await say(r, 'hello');
    expect(body(r.lastFrame())).toMatchSnapshot();
    await say(r, 'hello again');
    expect(brain().sent[1]!.messages).toEqual([{ role: 'user', content: 'hello again' }]);
  });

  it('shows control characters in a reply instead of obeying them', async () => {
    const { r } = chat({ replies: [['before\x1b[2J\x1b[Hafter\u202Eright-to-left']] });
    await say(r, 'x');
    await expect.poll(() => r.lastFrame()).toContain('before\\x1b[2J\\x1b[Hafter\\u{202e}right-to-left');
  });

  it('collapses a thinking model\'s reasoning to one dim line and never shows it', async () => {
    const { r } = chat({ replies: [[{ thinking: 'The user wants a number. Secret chain of thought.' }, 'Four.']] });
    await say(r, '2+2?');
    expect(r.allFrames()).not.toContain('Secret chain of thought');
    await expect.poll(() => r.lastFrame()).toMatch(/^ {2}Thought for \d+s\n {2}● Four\.$/m);
  });

});
