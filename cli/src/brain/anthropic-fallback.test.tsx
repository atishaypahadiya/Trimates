import { afterEach, describe, expect, it } from 'vitest';
import { fakeServer, type FakeServer, sse } from '../test/fake-server.js';
import { renderAt, tick, unmountAll, until } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from '../ui/app.js';
import { ChatInput } from '../ui/chat.js';
import { COMMANDS } from '../ui/commands.js';
import { FakeBrain } from '../test/fake-brain.js';
import { AnthropicBrain } from './anthropic.js';
import type { StreamPart } from './brain.js';

const KEY = 'sk-ant-test-0123456789abcdefghij';
const servers: FakeServer[] = [];
afterEach(async () => {
  unmountAll();
  for (const s of servers.splice(0)) await s.close();
});

// A streamed reply as the API sends it with server-side fallbacks (refusals-and-fallback docs):
// a decline before any output starts the stream on the fallback model, one partway sends a fallback
// block at the switch and carries on.
function reply(how: { startsOn: string; switchTo?: string; texts: string[] }) {
  const block = (index: number, content_block: unknown) => [
    { event: 'content_block_start', data: { type: 'content_block_start', index, content_block } },
    { event: 'content_block_stop', data: { type: 'content_block_stop', index } },
  ];
  const text = (index: number, t: string) => [
    { event: 'content_block_start', data: { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index, delta: { type: 'text_delta', text: t } } },
    { event: 'content_block_stop', data: { type: 'content_block_stop', index } },
  ];
  const [first, ...rest] = how.texts;
  return [
    { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: how.startsOn, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } } },
    ...text(0, first!),
    ...(how.switchTo ? block(1, { type: 'fallback', from: { model: how.startsOn }, to: { model: how.switchTo } }) : []),
    ...rest.flatMap((t, i) => text(i + 2, t)),
    { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } } },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ];
}

async function anthropic(replies: ReturnType<typeof reply>[]) {
  const s = await fakeServer({ 'POST /v1/messages': (_req, res) => sse(res, replies.shift() ?? reply({ startsOn: 'claude-opus-5-5', texts: ['ok'] })) });
  servers.push(s);
  return s;
}

async function all(brain: AnthropicBrain) {
  const out: StreamPart[] = [];
  // The content blocks kept for the next request, and the token counts, are not what these tests are about.
  for await (const part of brain.stream('s', [{ role: 'user', content: 'hi' }], new AbortController().signal)) if (part.type !== 'native' && part.type !== 'usage') out.push(part);
  return out;
}

describe('the model that actually answered', () => {
  it('is the one the stream starts on, and the one a fallback switches to partway', async () => {
    const s = await anthropic([
      reply({ startsOn: 'claude-opus-5-5', texts: ['Plain.'] }),
      reply({ startsOn: 'claude-opus-4-8', texts: ['From the fallback.'] }),
      reply({ startsOn: 'claude-opus-5-5', switchTo: 'claude-opus-4-8', texts: ['Started, ', 'then finished elsewhere.'] }),
    ]);
    const brain = new AnthropicBrain('claude-opus-5-5', KEY, s.url);
    expect(await all(brain)).toEqual([{ type: 'served', model: 'claude-opus-5-5' }, { type: 'text', text: 'Plain.' }]);
    expect(await all(brain)).toEqual([{ type: 'served', model: 'claude-opus-4-8' }, { type: 'text', text: 'From the fallback.' }]);
    expect(await all(brain)).toEqual([
      { type: 'served', model: 'claude-opus-5-5' },
      { type: 'text', text: 'Started, ' },
      { type: 'served', model: 'claude-opus-4-8' },
      { type: 'text', text: 'then finished elsewhere.' },
    ]);
    // Fallbacks stay on, with effort medium, on every request.
    for (const r of s.requests) {
      expect(JSON.parse(r.body)).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'medium' } });
      expect(r.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    }
  });

  it('shows in the hint line, and follows each reply', async () => {
    const s = await anthropic([
      reply({ startsOn: 'claude-opus-5-5', switchTo: 'claude-opus-4-8', texts: ['Started, ', 'then finished elsewhere.'] }),
      reply({ startsOn: 'claude-opus-5-5', texts: ['Back on the asked model.'] }),
    ]);
    const svc = { ...services(), apiBrain: (_id: string, model: string, key: string) => new AnthropicBrain(model, key, s.url) };
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={svc} />, 80);
    await tick();
    await expect.poll(() => r.lastFrame()).toMatch(/claude-opus-5-5 · no agent$/m);
    r.stdin.write('hello');
    await tick();
    r.stdin.write('\r');
    const after = await until(r, (f) => f.includes('then finished elsewhere.') && /claude-opus-4-8 · no agent$/m.test(f));
    expect(after).toMatch(/claude-opus-4-8 · no agent$/m);
    r.stdin.write('again');
    await tick();
    r.stdin.write('\r');
    expect(await until(r, (f) => f.includes('Back on the asked model.') && /claude-opus-5-5 · no agent$/m.test(f))).toMatch(/claude-opus-5-5 · no agent$/m);
  });
});

describe('the hint line', () => {
  it('names the model that answered while the brain is the one that asked, and the chosen model after a switch', () => {
    const line = (brain: FakeBrain) => {
      const r = renderAt(<ChatInput brain={brain} live={undefined} served={{ asked: 'claude-opus-5-5', model: 'claude-opus-4-8' }} queued={[]} history={[]} commands={COMMANDS} onSubmit={() => {}} onCommand={() => true} onStop={() => {}} />, 80);
      return r.lastFrame().split('\n').at(-1)!;
    };
    expect(line(new FakeBrain('anthropic', 'claude-opus-5-5'))).toMatch(/claude-opus-4-8 · no agent$/);
    expect(line(new FakeBrain('anthropic', 'claude-sonnet-5-5'))).toMatch(/claude-sonnet-5-5 · no agent$/);
  });
});
