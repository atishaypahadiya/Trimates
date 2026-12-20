// Kerckhoffs fixture. Client code. Local only, never deployed.
import { doc, getDoc, collection, query, where, getDocs } from 'firebase/firestore';
export const profile = (db, uid) => getDoc(doc(db, 'users', uid));
export const myOrders = (db, uid) => getDocs(query(collection(db, 'orders'), where('owner', '==', uid)));
export const catalogue = (db) => getDocs(collection(db, 'products'));
export const myNotes = (db, uid) => getDocs(query(collection(db, 'notes'), where('owner', '==', uid)));
