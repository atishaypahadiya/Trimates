import { describe, expect, it } from 'vitest';
import { unreadBars } from './unread.js';

const left = (why: string) => [{ by: 'kerckhoffs' as const, why, files: ['src/server.ts:204'] }];
const handler = (past: string) => `an error handler was read in part (the project is too large to follow every route, and this one was past the ${past}), so what it answers may not be known`;
const bars = (why: string) => unreadBars({ before: left(why), now: left(why), changed: ['migrations/001.sql'] }, 'erlang', false);

describe('the same parts left out before a fix and after it', () => {
  it('are enough where the code itself sets the limit', () => expect(bars(handler('limit'))).toBeUndefined());

  // The next reading may stop somewhere else, so the same list twice is chance.
  it.each([handler('time the run was given'), handler('memory there is'), 'there was no time left to judge it', 'there was no memory left for it', 'its time was over', 'it ran out of memory'])('are not where the reading stopped for time or memory: %s', (why) =>
    expect(bars(why)).toBe('the reading stopped for time or memory, so it can stop somewhere else each time'));
});
