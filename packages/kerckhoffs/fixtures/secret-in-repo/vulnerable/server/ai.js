// Kerckhoffs fixture. Local only, never deployed, never installed.
import { GoogleGenAI } from '@google/genai';

export const ai = new GoogleGenAI({ apiKey: 'KERCKHOFFS_GOOGLE_KEY_PLACEHOLDERXXXXXX' });
