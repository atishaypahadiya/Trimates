import pg from 'pg';

// The pool the search route reads through.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 2_000,
  statement_timeout: 30_000,
});
