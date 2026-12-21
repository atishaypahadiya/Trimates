// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Receiver } from '@upstash/qstash';
export const receiver = new Receiver({ currentSigningKey: 'KERCKHOFFS_QSTASH_KEY_PHXXXXXXXX', nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY });
