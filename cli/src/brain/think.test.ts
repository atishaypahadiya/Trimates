import { describe, expect, it } from 'vitest';
import { type StreamPart, ThinkSplitter } from './brain.js';

function run(chunks: string[]): StreamPart[] {
  const splitter = new ThinkSplitter();
  const out = [...chunks.flatMap((c) => splitter.push(c)), ...splitter.flush()];
  // Adjacent parts of one type are one stream of text.
  return out.reduce<StreamPart[]>((acc, p) => {
    const last = acc.at(-1);
    if (last?.type === p.type) last.text += p.text;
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
