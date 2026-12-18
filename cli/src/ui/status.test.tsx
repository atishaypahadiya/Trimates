import { describe, expect, it } from 'vitest';
import { renderAt, unmountAll } from '../test/render.js';
import { phaseOf } from './chat.js';
import type { Live } from './conversation.js';
import { Status, tokens } from './status.js';

const live = (extra: Partial<Live> = {}): Live => ({ text: '', thinking: '', startedAt: 0, tools: [], received: 0, ...extra });

describe('the working line', () => {
  it('estimates tokens at four characters each, in thousands past a thousand', () => {
    expect(tokens(12)).toBe('3 tokens');
    expect(tokens(3996)).toBe('999 tokens');
    expect(tokens(4000)).toBe('1k tokens');
    expect(tokens(24_800)).toBe('6.2k tokens');
    expect(tokens(400_000)).toBe('100k tokens');
  });

  it('says what the model is doing, and nothing before its first word', () => {
    expect(phaseOf(live())).toBeUndefined();
    expect(phaseOf(live({ last: 'thinking' }))).toBe('thinking');
    expect(phaseOf(live({ last: 'text' }))).toBe('writing');
    expect(phaseOf(live({ last: 'text', tools: [{ id: 'a', verb: 'Read', target: 'x' }] }))).toBe('running 1 tool');
    expect(phaseOf(live({ tools: [{ id: 'a', verb: 'Read', target: 'x' }, { id: 'b', verb: 'Ran', target: 'y' }] }))).toBe('running 2 tools');
  });

  it('keeps to one line each at 40 columns, cutting the end', () => {
    const r = renderAt(<Status verb="Working" since={0} now={66_000} received={24_800} phase="thinking" effort="medium" tip="Press Ctrl+O to expand tool output" />, 40);
    const lines = r.lastFrame().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^⠋ Working… \(1m 6s · ↓ 6\.2k tokens · thi…$/);
    unmountAll();
  });
});
