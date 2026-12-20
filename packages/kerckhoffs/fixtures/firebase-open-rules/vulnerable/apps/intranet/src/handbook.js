// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, getDocs } from 'firebase/firestore';
export const handbook = (db) => getDocs(collection(db, 'handbook'));
