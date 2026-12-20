// Kerckhoffs fixture. Local only, never deployed.
import { initializeApp } from 'firebase/app';
const firebaseConfig = {
  apiKey: 'KERCKHOFFS_GOOGLE_KEY_PLACEHOLDERXXXXXX',
  authDomain: 'kerckhoffs-fixture.firebaseapp.com',
  projectId: 'kerckhoffs-fixture',
  appId: '1:000000000000:web:0000000000000000',
};
export const app = initializeApp(firebaseConfig);
