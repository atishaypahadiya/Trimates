import { describe, expect, it } from 'vitest';
import { FakeBrain } from '../test/fake-brain.js';
import { declinedRun, runCommand, withoutModel } from './run-command.js';

describe('a run the model declined to start', () => {
  const said = (content: string, name?: string) => [{ role: 'user' as const, content: 'x' }, { role: 'assistant' as const, content, ...(name ? { toolCalls: [{ id: '1', name, input: {} }] } : {}) }];
  it('is one asked for in words, refused, and not started', () => {
    expect(declinedRun('check this app and fix what you can prove', said('I can’t run automated vulnerability discovery or verification.'))).toBe(true);
    expect(declinedRun('is my app secure', said("I'm unable to help with that."))).toBe(true);
    expect(declinedRun('check this app', said('I can’t see uncommitted changes.', 'start_run'))).toBe(false);
    expect(declinedRun('check this app', said('It looks fine.'))).toBe(false);
    expect(declinedRun('what does server.js do', said('I can’t tell from the name.'))).toBe(false);
  });
});

describe('/run', () => {
  it('is a check, or with fix a check that fixes what it proves, and nothing else', () => {
    const inspectors = ['kerckhoffs', 'erlang', 'itten'];
    expect(runCommand('/run')).toEqual({ name: 'check_app', input: {} });
    expect(runCommand('/run  fix ')).toEqual({ name: 'start_run', input: { inspectors, fix: true } });
    expect(runCommand('/run ~/my shop')).toEqual({ name: 'check_app', input: { target: '~/my shop' } });
    expect(runCommand('/run http://localhost:3000')).toEqual({ name: 'check_app', input: { url: 'http://localhost:3000' } });
    expect(runCommand('/run fix http://localhost:3000/a')).toEqual({ name: 'start_run', input: { inspectors, fix: true, url: 'http://localhost:3000/a' } });
    for (const t of ['/run localhost', '/running', '/run all', '/run fix it', 'please /run', 'run fix']) expect(runCommand(t)).toBeUndefined();
  });

  it('makes one call and then says who was asked, never asking the model', async () => {
    const model = new FakeBrain('openai', 'gpt-6.3-astra');
    const brain = withoutModel(model, { name: 'start_run', input: { inspectors: ['kerckhoffs'], fix: true } });
    const parts = async (messages: Parameters<typeof brain.stream>[1]) => {
      const all = [];
      for await (const p of brain.stream('', messages, new AbortController().signal)) if (p.type !== 'usage') all.push(p);
      return all;
    };
    expect(await parts([{ role: 'user', content: '/run fix' }])).toEqual([{ type: 'tool_call', call: { id: expect.stringMatching(/^run_[a-z0-9]+$/), name: 'start_run', input: { inspectors: ['kerckhoffs'], fix: true } } }]);
    expect(await parts([{ role: 'tool', results: [] }])).toEqual([{ type: 'text', text: 'No model was asked to start this run, only to write the fixes.' }]);
    const after = (output: string) => parts([{ role: 'tool', results: [{ id: 'a', name: 'start_run', output }] }]).then((p) => (p[0] as { text: string }).text);
    expect(await after("To prove Kerckhoffs' findings, Trimates needs the command that starts the app. Ask the user for it, then start the run again with it as start.")).toMatch(/^What command starts your app\? Put it in TRIMATES\.md, under ## Start command, then type \/run again\./);
    expect(await after("Trimates could not tell how one app starts. Ask the user: What starts apps/web? Then start the run again with the answer in starts, under that app's folder.")).toMatch(/^What starts apps\/web\? Put it in TRIMATES\.md, under ## Start commands, then/);
    expect(model.sent).toEqual([]);
  });
});
