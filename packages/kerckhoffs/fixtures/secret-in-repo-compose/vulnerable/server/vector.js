// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Pinecone } from '@pinecone-database/pinecone';
export const pc = new Pinecone({ apiKey: 'KERCKHOFFS_PINECONE_KEY_PLACEHOLDERXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' });
