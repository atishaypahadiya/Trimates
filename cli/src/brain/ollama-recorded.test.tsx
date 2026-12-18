import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeServer, fakeServer } from '../test/fake-server.js';
import { body, renderAt, screen, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from '../ui/app.js';
import type { TextPart } from './brain.js';
import { localBrain } from './providers.js';

// Recorded from Ollama 0.12.3 with qwen3:4b on 2026-12-17: our own request for "wassup", the reply
// bytes as they came. qwen3's template opens <think> in the prompt, so only </think> is on the wire.
const STREAM = readFileSync(new URL('../test/fixtures/ollama-qwen3-4b.stream.txt', import.meta.url));
// Its /api/show answer, cut to the two fields Trimates reads: the rest named a local file path.
const SHOW = readFileSync(new URL('../test/fixtures/ollama-qwen3-4b.show.json', import.meta.url));

const REASONING = 'Okay, the user said "wassup"';
const REPLY = "Hi! Trimates here. I can't run inspections or read files yet—those features are offline.";

const servers: FakeServer[] = [];
const held: ServerResponse[] = [];
afterEach(async () => {
  unmountAll();
  for (const res of held.splice(0)) res.destroy();
  for (const s of servers.splice(0)) await s.close();
});

async function ollama(show: Buffer | null = SHOW) {
  const s = await fakeServer({
    'POST /v1/chat/completions': (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(STREAM);
    },
    ...(show
      ? {
          'POST /api/show': (_req, res) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(show);
          },
        }
      : {}),
  });
  servers.push(s);
  return s;
}

async function parts(url: string) {
  const out: TextPart[] = [];
  for await (const p of localBrain('ollama', url, 'qwen3:4b').stream('system', [{ role: 'user', content: 'wassup' }], new AbortController().signal)) if (p.type === 'text' || p.type === 'thinking') out.push(p);
  return out;
}

describe('Ollama with qwen3:4b, replayed from a recording', () => {
  it('keeps the reasoning out of the reply, though only </think> was sent', async () => {
    const s = await ollama();
    const out = await parts(s.url);
    const text = out.filter((p) => p.type === 'text').map((p) => p.text).join('');
    const thinking = out.filter((p) => p.type === 'thinking').map((p) => p.text).join('');
    expect(text).toBe(REPLY);
    expect(thinking.startsWith(REASONING)).toBe(true);
    expect(thinking).not.toContain('</think>');
    expect(text).not.toContain('think>');
  });

  it('shows the reply alone, one dim line saying how long it thought, and the model by its name', async () => {
    const s = await ollama();
    const svc = { ...services({ brain: { kind: 'local', server: 'ollama', url: s.url, model: 'qwen3:4b' } }), localBrain };
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={svc} />, 80, 30);
    await tick();
    r.stdin.write('wassup');
    await tick();
    r.stdin.write('\r');
    for (let i = 0; i < 20 && !r.lastFrame().includes('Hi! Trimates'); i++) await tick();
    const frame = r.lastFrame();
    const transcript = screen(frame).transcript.join('\n');
    expect(r.allFrames()).not.toContain(REASONING);
    expect(r.allFrames()).not.toContain('</think>');
    expect(transcript).toMatch(/^ {2}Thought for \d+s$/m);
    expect(transcript).toContain("Hi! Trimates here. I can't run inspections or read files");
    expect(frame).toMatch(/qwen3:4b · no agent$/m);
    expect(frame).not.toMatch(/sha256|[0-9a-f]{12}/);
  });

  it('streams the reply as it comes when Ollama cannot say whether the model thinks', async () => {
    const s = await ollama(null);
    const out = await parts(s.url);
    expect(out.every((p) => p.type === 'text')).toBe(true);
  });

  it('gives back as the reply what it took for reasoning, when the reasoning never closes', async () => {
    // Go writes the tag as \u003c/think\u003e.
    const cut = Buffer.from(STREAM.toString('utf8').replace(/data: \{[^\n]*"content":"\\u003c\/think\\u003e"[^\n]*\n\n/, ''));
    expect(cut.length).toBeLessThan(STREAM.length);
    const s = await fakeServer({
      'POST /v1/chat/completions': (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(cut);
      },
      'POST /api/show': (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(SHOW);
      },
    });
    servers.push(s);
    const out = await parts(s.url);
    const last = out.at(-1)!;
    expect(last).toMatchObject({ type: 'text', replacesThinking: true });
    expect(last.text.startsWith(REASONING)).toBe(true);
  });
});

// The first events of the recording, all reasoning, then the connection held open as a model still thinking.
const EVENTS = STREAM.toString('utf8').split('\n\n').filter(Boolean);
const CLOSE_AT = EVENTS.findIndex((e) => e.includes('\\u003c/think\\u003e'));

async function stillThinking() {
  const s = await fakeServer({
    'POST /v1/chat/completions': (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`${EVENTS.slice(0, 60).join('\n\n')}\n\n`);
      held.push(res);
    },
    'POST /api/show': (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(SHOW);
    },
  });
  servers.push(s);
  return s;
}

describe('Ollama with qwen3:4b, stopped while it is still thinking', () => {
  it('has not reached </think> in the replayed part', () => {
    expect(CLOSE_AT).toBeGreaterThan(60);
  });

  it('gives no reasoning back as the reply when the stream is stopped', async () => {
    const s = await stillThinking();
    const abort = new AbortController();
    const out: TextPart[] = [];
    const run = (async () => {
      try {
        for await (const p of localBrain('ollama', s.url, 'qwen3:4b').stream('system', [{ role: 'user', content: 'wassup' }], abort.signal)) if (p.type === 'text' || p.type === 'thinking') out.push(p);
      } catch {}
    })();
    for (let i = 0; i < 50 && !out.length; i++) await tick();
    expect(out.length).toBeGreaterThan(0);
    abort.abort();
    await run;
    expect(out.every((p) => p.type === 'thinking')).toBe(true);
  });

  it('shows no reasoning anywhere on screen after Esc, only that it was interrupted', async () => {
    const s = await stillThinking();
    const svc = { ...services({ brain: { kind: 'local', server: 'ollama', url: s.url, model: 'qwen3:4b' } }), localBrain };
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={svc} />, 80, 30);
    await tick();
    r.stdin.write('wassup');
    await tick();
    r.stdin.write('\r');
    for (let i = 0; i < 20 && !r.lastFrame().includes('Thinking…'); i++) await tick();
    await tick();
    r.stdin.write('\x1b');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const all = r.allFrames();
    for (const words of [REASONING, 'the user', 'casual', 'Trimates, the terminal app', '</think>']) expect(all).not.toContain(words);
    const transcript = screen(r.lastFrame()).transcript;
    expect(transcript.at(-1)).toBe('  Interrupted · what should Trimates do instead?');
    expect(body(r.lastFrame())).not.toContain('●');
    expect(svc.sessions.load(FOLDER)).toBeUndefined();
  });

  it('keeps only how long it thought when stopped after a second or more', async () => {
    const s = await stillThinking();
    const svc = { ...services({ brain: { kind: 'local', server: 'ollama', url: s.url, model: 'qwen3:4b' } }), localBrain };
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={svc} />, 80, 30);
    await tick();
    r.stdin.write('wassup');
    await tick();
    r.stdin.write('\r');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    r.stdin.write('\x1b');
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (const words of [REASONING, 'the user', 'casual']) expect(r.allFrames()).not.toContain(words);
    await expect.poll(() => screen(r.lastFrame()).transcript.slice(-3)).toEqual(['  Thought for 1s', '', '  Interrupted · what should Trimates do instead?']);
  });
});
