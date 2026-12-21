import { createClient } from '@/utils/supabase/server';

// POST /api/projects/archive: archives the projects whose ids the client sends.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { ids } = await request.json();
  for (const id of ids) await supabase.rpc('archive_project', { project_id: id });
  return Response.json({ archived: ids.length });
}
