// Kerckhoffs fixture. Client code. Local only, never deployed.
import { doc, getDoc } from 'firebase/firestore';
export const note = (db, uid) => getDoc(doc(db, 'notes', uid));
