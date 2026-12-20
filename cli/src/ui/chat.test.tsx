import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, body, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

function chat(script: FakeBrainScript = {}) {
  const s = services({}, { script });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r, brain: () => s.brains[0]! };
}

async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, 'no agent', text);
  await at(r, text, '\r');
}

describe('the chat', () => {
  it('waits for the user to speak first', async () => {
    const { r, brain } = chat();
    const first = await shows(r, 'no agent');
    expect(brain().sent).toEqual([]);
    expect(body(first)).toBe('');
  }, SCREEN_TEST_MS);

  it('streams a reply under the message, then keeps both above the input', async () => {
    const { r, brain } = chat({ replies: [['Itten checks ', 'design; ', 'it is not connected yet.']] });
    await say(r, 'what does Itten do?');
    const done = await shows(r, 'it is not connected yet.');
    expect(body(done)).toMatchSnapshot();
    expect(done.split('\n')[0]).toMatch(/^ {2}d8888888/);
    expect(brain().sent[0]!.messages).toEqual([{ role: 'user', content: 'what does Itten do?' }]);
  }, SCREEN_TEST_MS);

  it('tells the model what Trimates is and where it works, with the home folder as ~', async () => {
    const { r, brain } = chat();
    await say(r, 'hi');
    await shows(r, () => brain().sent.length === 1);
    const { system } = brain().sent[0]!;
    expect(system).toContain('Itten for design, Kerckhoffs for security and Erlang for load');
    expect(system).toContain('Kerckhoffs, Itten and Erlang are connected');
    expect(system).toContain('The working directory is ~/projects/shop.');
    expect(system).not.toContain(FOLDER);
    for (const rule of ['Answer first', 'Short, plain sentences', 'No em dashes', 'No closing pleasantries', 'No emoji']) expect(system).toContain(rule);
    expect(system).not.toContain('\u2014');
  }, SCREEN_TEST_MS);

  it('sends the conversation so far with each message', async () => {
    const { r, brain } = chat({ replies: [['first answer'], ['second answer']] });
    await say(r, 'one');
    await shows(r, 'first answer');
    await say(r, 'two');
    await shows(r, 'second answer');
    expect(brain().sent[1]!.messages).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'first answer' },
      { role: 'user', content: 'two' },
    ]);
  }, SCREEN_TEST_MS);

  it('stops a reply on Esc, keeps what came, and asks what to do instead', async () => {
    // Parts far enough apart that a slow machine still presses Esc between the first and the second.
    const { r, brain } = chat({ delayMs: 400, replies: [['Part one. ', 'Part two. ', 'Part three.'], ['next']] });
    await say(r, 'go');
    const working = await shows(r, /^ {2}. Working… \(0s\)$/m);
    expect(working).toMatch(/^ {2}▸ ask on writes \(shift\+tab\) · esc to interrupt +claude-opus-5-5 · no agent$/m);
    expect(working).toMatch(/^ {4}└ Tip: \S/m);
    await at(r, 'Part one.', '\x1b');
    expect(body(await shows(r, 'Interrupted'))).toMatchSnapshot();
    await say(r, 'again');
    await shows(r, () => brain().sent.length === 2);
    expect(brain().sent[1]!.messages[1]).toEqual({ role: 'assistant', content: 'Part one. ' });
  }, SCREEN_TEST_MS);

  it('shows what went wrong and what to try, and leaves the failed turn out of the conversation', async () => {
    const { r, brain } = chat({ failWith: new BrainError('rate', '429 Rate limit reached for requests'), failTimes: 1, replies: [['fine now']] });
    await say(r, 'hello');
    expect(body(await shows(r, '429 Rate limit reached'))).toMatchSnapshot();
    await say(r, 'hello again');
    await shows(r, 'fine now');
    expect(brain().sent[1]!.messages).toEqual([{ role: 'user', content: 'hello again' }]);
  }, SCREEN_TEST_MS);

  it('shows control characters in a reply instead of obeying them', async () => {
    const { r } = chat({ replies: [['before\x1b[2J\x1b[Hafter\u202Eright-to-left']] });
    await say(r, 'x');
    await shows(r, 'before\\x1b[2J\\x1b[Hafter\\u{202e}right-to-left');
  }, SCREEN_TEST_MS);

  it('collapses a thinking model\'s reasoning to one dim line and never shows it', async () => {
    const { r } = chat({ replies: [[{ thinking: 'The user wants a number. Secret chain of thought.' }, 'Four.']] });
    await say(r, '2+2?');
    await shows(r, /^ {2}Thought for \d+s\n {2}● Four\.$/m);
    // Every frame drawn, to the end of the reply, not only the ones before it.
    expect(r.allFrames()).not.toContain('Secret chain of thought');
  }, SCREEN_TEST_MS);

});
