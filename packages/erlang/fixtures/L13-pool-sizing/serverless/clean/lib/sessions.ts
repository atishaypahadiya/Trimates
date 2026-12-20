import { Pool } from 'pg';

export const sessions = new Pool({ connectionString: process.env.SESSIONS_URL, max: 2 });
