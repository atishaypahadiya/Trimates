// Kerckhoffs fixture. Client code. Local only, never deployed.
import { doc, getDoc } from 'firebase/firestore';
export const cart = (db, uid) => getDoc(doc(db, 'carts', uid));
