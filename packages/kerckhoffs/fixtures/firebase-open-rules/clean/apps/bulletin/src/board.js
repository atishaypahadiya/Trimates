// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, addDoc, getDocs } from 'firebase/firestore';
export const notes = (db) => getDocs(collection(db, 'posts'));
export const pin = (db, text) => addDoc(collection(db, 'posts'), { text });
