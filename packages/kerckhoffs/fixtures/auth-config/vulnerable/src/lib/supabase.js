// Kerckhoffs fixture. Local only, never deployed, never installed or served.
import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
  auth: { flowType: 'implicit', persistSession: true },
});
