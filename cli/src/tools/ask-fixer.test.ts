import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import { FakeBrain, type FakeBrainScript } from '../test/fake-brain.js';
import { askFixer, type Fixer, unused, usedSaid } from './ask-fixer.js';
import type { ToolContext } from './types.js';

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

async function ask(script: FakeBrainScript) {
  const checkout = mkdtempSync(join(tmpdir(), 'ask-fixer-'));
  made.push(checkout);
  writeFileSync(join(checkout, 'a.js'), 'let a = 1;\n');
  const used = unused();
  const fixing: Fixer = { name: 'Fake', agent: 'own', brain: new FakeBrain('fake', 'm', script), used };
  const ctx = { env: {}, home: checkout, signal: new AbortController().signal, agents: { timeoutMs: 10_000 } } as unknown as ToolContext;
  await askFixer({ fixing, checkout, folder: checkout, project: checkout, hideText: (s) => s, prompt: 'Fix it', doing: 'fixing' }, ctx);
  return used;
}

const LOOK = { tool: 'read_file', input: { path: 'a.js' } };

describe('what a fix used', () => {
  it("adds up every request by the provider's own count, each only at its last figure", async () => {
    const used = await ask({ replies: [[LOOK, { usage: { input: 900, output: 10 } }, { usage: { output: 100 } }], ['Done.', { usage: { input: 1500, output: 50 } }]] });
    expect(used).toEqual({ asks: 1, tokens: 2550, told: 2, untold: 0 });
    expect(usedSaid('Fake', used)).toBe("Fake was asked for fixes once and used 2,550 tokens, by the provider's own count.");
  });

  it('says at least where the provider left one out', async () => {
    const used = await ask({ replies: [[LOOK, { usage: { input: 900, output: 100 } }], ['Done.']] });
    expect(usedSaid('Fake', used)).toBe("Fake was asked for fixes once and used at least 1,000 tokens, by the provider's own count, which left out 1 of 2 requests.");
  });

  it('calls it not told, and never none, where the provider gave no count', async () => {
    expect(usedSaid('Fake', await ask({ replies: [['Done.']] }))).toBe('Fake was asked for fixes once. How many tokens it used was not told by the provider.');
    expect(usedSaid('Fake', await ask({ failWith: new BrainError('network', 'gone') }))).toContain('not told by the provider');
  });

  it('says nothing of a model that was never asked', () => {
    expect(usedSaid('Fake', unused())).toBeUndefined();
  });
});
