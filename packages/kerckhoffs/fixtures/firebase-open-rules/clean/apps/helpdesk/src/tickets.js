// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, addDoc, getDocs } from 'firebase/firestore';
export const openTickets = (db) => getDocs(collection(db, 'tickets'));
export const fileTicket = (db, subject) => addDoc(collection(db, 'tickets'), { subject, state: 'open' });
