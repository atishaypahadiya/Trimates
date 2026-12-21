// Kerckhoffs fixture. Client code. Local only, never deployed.
import { ref, getDownloadURL } from 'firebase/storage';
export const logo = (storage, name) => getDownloadURL(ref(storage, `logos/${name}`));
