// Kerckhoffs fixture. Client code. Local only, never deployed.
import { doc, getDoc } from 'firebase/firestore';
export const profile = (db, uid) => getDoc(doc(db, 'users', uid));
