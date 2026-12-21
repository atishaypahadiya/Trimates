import { createClient } from '@/utils/supabase/server';

// GET /api/stats: how many tasks are in each status, and how many there are.
export async function GET() {
  const supabase = await createClient();
  const { data: rows } = await supabase.rpc('task_counts_by_status');
  const byStatus = Object.fromEntries((rows ?? []).map((row: { status: string; tasks: number }) => [row.status, row.tasks]));
  const { count } = await supabase.from('tasks').select('*', { count: 'exact', head: true });
  return Response.json({ byStatus, count });
}
