// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();
// sign-up: not limited yet
export const signInLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(5, '15 m'), prefix: 'sign-in' });
export const inviteLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(20, '1 d'), prefix: 'invite' });
// summaries: not limited yet
