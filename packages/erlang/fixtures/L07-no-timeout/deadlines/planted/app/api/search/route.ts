import { pool } from '@/lib/db';

export const maxDuration = 5;

// GET /api/search?q=: products by name.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  const { rows } = await pool.query('select id, name from products where name ilike $1 order by id limit 20', [`${q}%`]);
  return Response.json(rows);
}
