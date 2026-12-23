import { describe, expect, it } from 'vitest';
import { instructionTokens, windowNote } from './window.js';

describe("a model's room for Trimates' instructions", () => {
  it('counts the instructions and tools as the conversation does, four characters a token', () => {
    const tokens = instructionTokens('/Users/someone/shop', '/Users/someone');
    expect(tokens).toBeGreaterThan(3000);
    expect(tokens).toBeLessThan(8000);
  });

  it('names the fix for each server', () => {
    expect(windowNote('lmstudio', 'qwen3-4b', 4096, 4300)).toBe('qwen3-4b has room for 4,096 tokens here, and Trimates’ instructions and tools take about 4,300, so it loses the start of what it is told. To give it 16,384: lms load qwen3-4b --context-length 16384');
    expect(windowNote('llama-server', 'm', 8192, 4300)).toMatch(/To give it 16,384: start llama-server again with -c 16384$/);
    expect(windowNote('openai-compatible', 'm', 2048, 4300)).toMatch(/To give it 16,384: set the server's context length to 16384$/);
    expect(windowNote('ollama', 'm', 4096, 20_000)).toMatch(/To give it 32,768: OLLAMA_CONTEXT_LENGTH=32768 ollama serve/);
  });

  it('says nothing when there is room for the instructions and a message, a reply and a run’s results', () => {
    expect(windowNote('ollama', 'm', 8400, 4300)).toBeUndefined();
    expect(windowNote('ollama', 'm', 8300, 4300)).toMatch(/has room for 8,300/);
  });
});
