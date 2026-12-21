// Kerckhoffs fixture. Local only, never deployed.
export const supabase = { from: () => ({ insert: async (row) => ({ data: row }) }) };
