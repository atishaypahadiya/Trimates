// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, getDocs } from 'firebase/firestore';
export const datasets = (db) => getDocs(collection(db, 'datasets'));
