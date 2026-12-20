// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createClerkClient } from '@clerk/backend';

export const clerk = createClerkClient({ secretKey: 'sk_test_clerk_KERCKHOFFS_FIXTURE_NOT_A_KEY' });
