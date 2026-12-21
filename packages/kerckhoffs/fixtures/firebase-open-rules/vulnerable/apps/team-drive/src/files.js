// Kerckhoffs fixture. Client code. Local only, never deployed.
import { ref, uploadBytes } from 'firebase/storage';
export const share = (storage, name, bytes) => uploadBytes(ref(storage, `shared/${name}`), bytes);
