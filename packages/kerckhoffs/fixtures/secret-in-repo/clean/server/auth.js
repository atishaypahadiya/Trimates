// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createClerkClient } from '@clerk/backend';

export const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
