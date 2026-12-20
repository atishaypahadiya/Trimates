import { pool } from '@/lib/db';

// GET /api/stats: today's totals.
export async function GET() {
  const { rows } = await pool.query("select status, count(*)::int as n, sum(total)::int as total from orders where created_at > now() - interval '1 day' group by status");
  return Response.json(rows);
}
