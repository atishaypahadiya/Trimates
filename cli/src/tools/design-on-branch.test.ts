import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InspectorResult } from '../inspectors/types.js';
import { type PagesSeen, readingPages } from './design-on-branch.js';
import type { ToolContext } from './types.js';

afterEach(() => void vi.useRealTimers());

describe('the look at the pages, before the security check', () => {
  const WAITS = 'waiting until the app takes requests again';
  const start = async (seconds?: number, stop = new AbortController(), took = 0) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const steps: (string | undefined)[] = [];
    const seen: PagesSeen = {};
    let looked!: () => void;
    const done = new Promise<void>((ok) => (looked = ok));
    const look = async () => (vi.setSystemTime(Date.now() + took * 1000), looked(), { looks: [{ seen: [], found: [] }, { seen: [], found: [] }], ...(seconds ? { allowance: { seconds } } : {}) }) as unknown as InspectorResult;
    const on = { look, pages: ['/'], script: '/s', wt: { path: '/nonexistent' }, folder: '/nonexistent', rel: '', proving: { step: (s?: string) => void steps.push(s) } } as unknown as Parameters<typeof readingPages>[0];
    let over = false;
    const at = Promise.resolve(readingPages(on, 'measuring', seen, { home: '/nonexistent', env: {} } as unknown as ToolContext).at({ url: 'http://127.0.0.1:1/', token: 't' } as never, stop.signal, 0)).then(() => void (over = true));
    await done;
    await vi.advanceTimersByTimeAsync(0);
    return { steps, seen, at, over: () => over };
  };

  it('waits as long as the app needs to take all requests again, and says so', async () => {
    const r = await start(40);
    expect([r.steps, r.over(), Boolean(r.seen.looks)]).toEqual([['measuring', WAITS], false, true]);
    await vi.advanceTimersByTimeAsync(39_000);
    expect(r.over()).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(r.over()).toBe(true);
  });

  it('waits 90 s at most', async () => {
    const r = await start(120);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(r.over()).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(r.over()).toBe(true);
  });

  it('ends at once when the run is stopped, before the wait or in it', async () => {
    const stop = new AbortController();
    const r = await start(40, stop);
    stop.abort();
    await r.at;
    expect(vi.getTimerCount()).toBe(0);
    const stopped = new AbortController();
    stopped.abort();
    await (await start(40, stopped)).at;
  });

  it('waits no longer than the VM is held open for the look', async () => {
    const r = await start(80, undefined, 620);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.over()).toBe(true);
  });

  it('waits for nothing where the app names no time', async () => {
    const r = await start();
    await r.at;
    expect(r.steps).toEqual(['measuring']);
  });
});
