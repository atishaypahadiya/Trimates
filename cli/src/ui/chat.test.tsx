import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { renderAt, tick, unmountAll } from '../test/render.js';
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

// The screen below the header.
const body = (frame: string) => frame.split('\n').slice(11).join('\n');

describe('the chat', () => {
  it('waits for the user to speak first', async () => {
    const { r, brain } = chat();
    await tick();
    await tick();
    expect(brain().sent).toEqual([]);
    expect(r.lastFrame().split('\n')).toHaveLength(15);
  });

  it('streams a reply under the message, then keeps both above the input', async () => {
    const { r, brain } = chat({ replies: [['Itten checks ', 'design; ', 'it is not connected yet.']] });
    await say(r, 'what does Itten do?');
    await tick();
    expect(body(r.lastFrame())).toMatchSnapshot();
    expect(r.lastFrame().split('\n')[0]!.startsWith(',')).toBe(true);
    expect(brain().sent[0]!.messages).toEqual([{ role: 'user', content: 'what does Itten do?' }]);
  });

  it('tells the model what Trimates is and the folder\'s name, never its full path', async () => {
    const { r, brain } = chat();
    await say(r, 'hi');
    const { system } = brain().sent[0]!;
    expect(system).toContain('Itten for design, Kerckhoffs for security and Erlang for load');
    expect(system).toContain('not connected yet');
    expect(system).toContain('"shop"');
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

  it('stops a reply on Esc, keeps what came, and says it stopped', async () => {
    const { r, brain } = chat({ delayMs: 40, replies: [['Part one. ', 'Part two. ', 'Part three.'], ['next']] });
    await say(r, 'go');
    expect(r.lastFrame()).toMatch(/^ {4}esc to stop +claude-opus-5-5 · no agent$/m);
    await new Promise((resolve) => setTimeout(resolve, 30));
    r.stdin.write('\x1b');
    await new Promise((resolve) => setTimeout(resolve, 150));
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
    expect(r.lastFrame()).toContain('before\\x1b[2J\\x1b[Hafter\\u{202e}right-to-left');
  });

  it('collapses a thinking model\'s reasoning to one dim line and never shows it', async () => {
    const { r } = chat({ replies: [[{ thinking: 'The user wants a number. Secret chain of thought.' }, 'Four.']] });
    await say(r, '2+2?');
    expect(r.allFrames()).not.toContain('Secret chain of thought');
    expect(r.lastFrame()).toMatch(/^Thought for \d+s\nFour\.$/m);
  });

  it('names a command it does not know', async () => {
    const { r, brain } = chat();
    await say(r, '/nope');
    expect(r.lastFrame()).toContain('/nope is not a command. Commands: /model /exit');
    expect(brain().sent).toEqual([]);
  });
});
