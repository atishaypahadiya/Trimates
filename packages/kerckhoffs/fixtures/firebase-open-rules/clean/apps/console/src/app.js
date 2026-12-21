// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, getDocs } from 'firebase/firestore';
export const all = (db) => getDocs(collection(db, 'feedback'));
