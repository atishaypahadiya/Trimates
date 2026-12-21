// Client code: Vite inlines every import.meta.env value read here.
export const url = import.meta.env.VITE_SUPABASE_URL;
export const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const legacyAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const adminKey = import.meta.env.VITE_SUPABASE_SECRET_KEY;
export const legacyKey = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;
