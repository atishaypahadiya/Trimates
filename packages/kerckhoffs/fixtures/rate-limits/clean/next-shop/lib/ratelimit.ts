// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();
export const signUpLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(5, '1 h'), prefix: 'sign-up' });
export const signInLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(5, '15 m'), prefix: 'sign-in' });
export const inviteLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(20, '1 d'), prefix: 'invite' });
export const summaryLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(30, '1 d'), prefix: 'summary' });
