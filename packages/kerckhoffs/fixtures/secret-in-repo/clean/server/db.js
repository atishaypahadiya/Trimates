// Kerckhoffs fixture. Local only, never deployed, never installed.
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
