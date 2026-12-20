// Kerckhoffs fixture. Local only, never deployed, never installed.
import { cert } from 'firebase-admin/app';
export const credential = cert({ projectId: 'kerckhoffs-fixture', privateKey: process.env.FIREBASE_PRIVATE_KEY });
