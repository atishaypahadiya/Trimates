// Kerckhoffs fixture. Local only, never deployed, never installed.
import { z } from 'zod';

export const ProfileInput = z.object({ displayName: z.string().max(80), bio: z.string().max(500) }).strict();
