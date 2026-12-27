// Kerckhoffs fixture. Local only, never deployed, never installed.
// node-postgres shape, no database: every query answers no rows.
export const db = { query: async (text, params = []) => ({ rows: [], rowCount: 0, text, params }) };
