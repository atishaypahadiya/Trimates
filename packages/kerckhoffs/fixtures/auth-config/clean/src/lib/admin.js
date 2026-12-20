// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createBrowserClient } from '@supabase/ssr';

export const admin = createBrowserClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { flowType: 'pkce' } });
