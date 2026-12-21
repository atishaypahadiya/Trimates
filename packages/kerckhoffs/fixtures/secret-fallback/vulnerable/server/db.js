// Kerckhoffs fixture. Local only, never deployed, never installed.
const { DATABASE_PASSWORD = 'postgres', DATABASE_HOST = '127.0.0.1' } = process.env;
if (!DATABASE_PASSWORD) { console.error('DATABASE_PASSWORD is not set'); process.exit(1); }
export const connection = { host: DATABASE_HOST, password: DATABASE_PASSWORD };
