// Kerckhoffs fixture. Client code. Local only, never deployed.
import { collection, addDoc } from 'firebase/firestore';
export const refund = (db, orderId, amount) => addDoc(collection(db, 'refunds'), { orderId, amount });
