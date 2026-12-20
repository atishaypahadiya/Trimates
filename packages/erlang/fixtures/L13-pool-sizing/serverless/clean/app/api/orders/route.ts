import { pool } from '@/lib/db';

export async function GET(request: Request) {
  const customer = new URL(request.url).searchParams.get('customer');
  const { rows } = await pool.query('select id, total_cents from orders where customer_id = $1 order by id desc limit 50', [customer]);
  return Response.json(rows);
}
