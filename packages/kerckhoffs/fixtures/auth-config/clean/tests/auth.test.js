// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createClient } from '@supabase/supabase-js';
export const testClient = createClient('http://127.0.0.1:54321', 'test', { auth: { flowType: 'implicit' } });
