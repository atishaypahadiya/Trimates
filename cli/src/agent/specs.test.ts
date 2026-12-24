import { describe, expect, it } from 'vitest';
import { FakeBrain } from '../test/fake-brain.js';
import { specsFor } from './loop.js';

describe('the tools the model is told of', () => {
  it('name no Claude Code while it is turned off, in what they say or the agents they take', () => {
    const off = (id: string) => (id === 'claude' ? 'Claude Code is turned off in this version of Trimates.' : undefined);
    const told = JSON.stringify(specsFor(new FakeBrain('openai', 'gpt-5'), off));
    expect(told).not.toMatch(/claude/i);
    expect(told).toContain('Codex');
    expect(told).toContain('"codex"');
    expect(JSON.stringify(specsFor(new FakeBrain('openai', 'gpt-5')))).toContain('Claude Code');
  });
});
