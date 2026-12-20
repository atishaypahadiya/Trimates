import { pool } from '@/lib/db';

// GET /api/notifications: the latest ten.
export async function GET() {
  const { rows } = await pool.query('select id, text from notifications order by id desc limit 10');
  return Response.json(rows);
}
