// Kerckhoffs fixture. Local only, never deployed, never installed.
import { initializeApp, cert } from 'firebase-admin/app';

export const app = initializeApp({ credential: cert({
  projectId: 'kerckhoffs-fixture',
  clientEmail: 'fixture@kerckhoffs-fixture.iam.gserviceaccount.com',
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
}) });
