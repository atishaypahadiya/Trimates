// Kerckhoffs fixture. Client code. Local only, never deployed.
import { doc, getDoc } from 'firebase/firestore';
export const account = (db, uid) => getDoc(doc(db, 'accounts', uid));
