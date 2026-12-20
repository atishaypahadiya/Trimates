// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, query, where, getDocs } from 'firebase/firestore';
export const myOrders = (db, uid) => getDocs(query(collection(db, 'orders'), where('owner', '==', uid)));
