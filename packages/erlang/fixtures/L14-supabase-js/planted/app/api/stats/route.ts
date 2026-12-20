import { createClient } from '@/utils/supabase/server';

// GET /api/stats: how many tasks are in each status, and how many there are.
export async function GET() {
  const supabase = await createClient();
  const { data: rows } = await supabase.from('tasks').select('status');
  const byStatus = (rows ?? []).reduce((totals: Record<string, number>, row) => ({ ...totals, [row.status]: (totals[row.status] ?? 0) + 1 }), {});
  const { count } = await supabase.from('tasks').select('*', { count: 'exact', head: true });
  return Response.json({ byStatus, count });
}
