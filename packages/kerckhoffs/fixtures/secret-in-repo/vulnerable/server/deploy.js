// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Vercel } from '@vercel/sdk';

export const vercel = new Vercel({ bearerToken: 'KERCKHOFFSVERCELPLACEHOLDERX' });
