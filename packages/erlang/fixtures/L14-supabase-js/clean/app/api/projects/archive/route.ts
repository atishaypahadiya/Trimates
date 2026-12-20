import { createClient } from '@/utils/supabase/server';

// POST /api/projects/archive: archives the projects whose ids the client sends.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { ids } = await request.json();
  await supabase.rpc('archive_projects', { project_ids: ids });
  return Response.json({ archived: ids.length });
}
