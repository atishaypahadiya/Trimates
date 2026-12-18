import { describe, expect, it } from 'vitest';
import { type StreamPart, ThinkSplitter } from './brain.js';

function run(chunks: string[], startsInThought = false): StreamPart[] {
  const splitter = new ThinkSplitter(startsInThought);
  const out = [...chunks.flatMap((c) => splitter.push(c)), ...splitter.flush()];
  // Adjacent parts of one type are one stream of text.
  return out.reduce<StreamPart[]>((acc, p) => {
    const last = acc.at(-1);
    if (last?.type === p.type && !p.replacesThinking) last.text += p.text;
    else acc.push({ ...p });
    return acc;
  }, []);
}

describe('a leading <think> block', () => {
  it('is split from the reply, one character at a time', () => {
    expect(run([...'<think>a plan</think>\n\nThe answer.'])).toEqual([
      { type: 'thinking', text: 'a plan' },
      { type: 'text', text: 'The answer.' },
    ]);
  });

  it('may follow whitespace', () => {
    expect(run(['\n<think>x</think>y'])).toEqual([
      { type: 'thinking', text: 'x' },
      { type: 'text', text: 'y' },
    ]);
  });

  it('does not count later in a reply', () => {
    expect(run(['Use ', '<think> tags like <think>this</think>.'])).toEqual([{ type: 'text', text: 'Use <think> tags like <think>this</think>.' }]);
  });

  it('keeps a reply that only starts like the tag', () => {
    expect(run(['<th', 'ings>'])).toEqual([{ type: 'text', text: '<things>' }]);
    expect(run(['<'])).toEqual([{ type: 'text', text: '<' }]);
  });

  it('keeps unfinished thinking as thinking', () => {
    expect(run(['<think>still going</thi'])).toEqual([{ type: 'thinking', text: 'still going</thi' }]);
  });
});

describe('output that starts inside the reasoning, with only </think> sent', () => {
  it('takes everything before </think> as thinking, with the tag split anywhere', () => {
    for (const chunks of [['a plan', '</think>', '\n\nThe answer.'], [...'a plan</think>\n\nThe answer.'], ['a plan</th', 'ink>\n', '\nThe answer.']])
      expect(run(chunks, true)).toEqual([
        { type: 'thinking', text: 'a plan' },
        { type: 'text', text: 'The answer.' },
      ]);
  });

  it('drops a <think> the model sends anyway', () => {
    expect(run(['<thi', 'nk>a plan</think>', 'Answer.'], true)).toEqual([
      { type: 'thinking', text: 'a plan' },
      { type: 'text', text: 'Answer.' },
    ]);
  });

  it('gives it all back as the reply if </think> never comes', () => {
    expect(run(['Just ', 'an answer.'], true)).toEqual([
      { type: 'thinking', text: 'Just an answer.' },
      { type: 'text', text: 'Just an answer.', replacesThinking: true },
    ]);
  });
});
