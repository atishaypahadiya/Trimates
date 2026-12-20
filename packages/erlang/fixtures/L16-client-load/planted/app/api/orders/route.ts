import { pool } from '@/lib/db';

// GET /api/orders?status=&page=: a page of orders with their count.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const page = Math.max(Number(params.get('page')) || 1, 1);
  const { rows } = await pool.query('select id, total, status from orders where status = $1 order by id desc limit 20 offset $2', [params.get('status') ?? 'open', (page - 1) * 20]);
  const count = await pool.query('select count(*)::int as n from orders where status = $1', [params.get('status') ?? 'open']);
  return Response.json({ rows, count: count.rows[0].n });
}
