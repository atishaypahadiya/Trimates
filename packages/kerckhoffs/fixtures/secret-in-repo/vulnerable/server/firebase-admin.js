// Kerckhoffs fixture. Local only, never deployed, never installed.
import { initializeApp, cert } from 'firebase-admin/app';

export const app = initializeApp({ credential: cert({
  projectId: 'kerckhoffs-fixture',
  clientEmail: 'fixture@kerckhoffs-fixture.iam.gserviceaccount.com',
  privateKey: '-----BEGIN PRIVATE KEY-----\nKERCKHOFFS_FIXTURE_NOT_A_KEY\nKERCKHOFFS_FIXTURE_NOT_A_KEY\n-----END PRIVATE KEY-----\n',
}) });
