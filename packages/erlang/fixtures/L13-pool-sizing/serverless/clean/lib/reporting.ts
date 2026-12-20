import { Pool } from 'pg';

export const reporting = new Pool({ connectionString: process.env.REPORTING_DATABASE_URL, max: 1, statement_timeout: 5000 });
