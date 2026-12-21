// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Pinecone } from '@pinecone-database/pinecone';
export const pc = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });
