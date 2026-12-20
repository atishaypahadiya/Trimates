import { Pool } from 'pg';

export const pool = new Pool({ connectionString: process.env.POSTGRES_URL_NON_POOLING, max: 10, connectionTimeoutMillis: 2000 });
