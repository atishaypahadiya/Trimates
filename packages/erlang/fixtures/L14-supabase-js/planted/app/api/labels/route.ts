import { createClient } from '@/utils/supabase/server';

// GET /api/labels: every label; the table holds a few dozen rows.
export async function GET() {
  const supabase = await createClient();
  const { data: labels } = await supabase.from('labels').select('*');
  return Response.json(labels);
}
