import { describe, expect, it } from 'vitest';
import { renderAt, unmountAll } from '../test/render.js';
import { phaseOf } from './chat.js';
import type { Live } from './conversation.js';
import { formatTokens } from './blocks.js';
import { Status } from './status.js';

const live = (extra: Partial<Live> = {}): Live => ({ text: '', thinking: '', startedAt: 0, tools: [], tokens: 0, ...extra });

describe('the working line', () => {
  it('counts tokens in thousands past a thousand', () => {
    expect(formatTokens(1)).toBe('1 token');
    expect(formatTokens(3)).toBe('3 tokens');
    expect(formatTokens(999)).toBe('999 tokens');
    expect(formatTokens(1000)).toBe('1k tokens');
    expect(formatTokens(6200)).toBe('6.2k tokens');
    expect(formatTokens(100_000)).toBe('100k tokens');
  });

  it('says what the model is doing, and nothing before its first word', () => {
    expect(phaseOf(live())).toBeUndefined();
    expect(phaseOf(live({ last: 'thinking' }))).toBe('thinking');
    expect(phaseOf(live({ last: 'text' }))).toBe('writing');
    expect(phaseOf(live({ last: 'text', tools: [{ id: 'a', verb: 'Read', target: 'x' }] }))).toBe('running 1 tool');
    expect(phaseOf(live({ tools: [{ id: 'a', verb: 'Read', target: 'x' }, { id: 'b', verb: 'Ran', target: 'y' }] }))).toBe('running 2 tools');
  });

  it('keeps to one line each at 40 columns, cutting the end', () => {
    const r = renderAt(<Status verb="Working" since={0} now={66_000} tokens={6_200} phase="thinking" effort="medium" tip="Press Ctrl+O to expand tool output" />, 40);
    const lines = r.lastFrame().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^⠋ Working… \(1m 6s · ↓ 6\.2k tokens · thi…$/);
    unmountAll();
  });
});
