// Kerckhoffs fixture. Local only, never deployed, never installed.
// The shape of a Supabase client: no network.
export const supabase = { auth: { signInWithPassword: async () => ({ data: { session: null }, error: null }) } };
