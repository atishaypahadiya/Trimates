// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

export const resetLimit = new Ratelimit({ redis: Redis.fromEnv(), limiter: Ratelimit.slidingWindow(3, '1 h'), prefix: 'reset' });
