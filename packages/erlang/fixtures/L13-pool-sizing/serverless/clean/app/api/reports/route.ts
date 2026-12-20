import { reporting } from '@/lib/reporting';

export async function GET() {
  const { rows } = await reporting.query('select day, orders from daily_totals order by day desc limit 30');
  return Response.json(rows);
}
