import { createClient } from '@/utils/supabase/server';

// GET /api/projects?owner=: an owner's projects, each with its open tasks.
export async function GET(request: Request) {
  const supabase = await createClient();
  const owner = new URL(request.url).searchParams.get('owner');
  const { data: projects } = await supabase.from('projects').select('id, name').eq('owner_id', owner).eq('archived', false).limit(50);
  for (const project of projects ?? []) Object.assign(project, { tasks: (await supabase.from('tasks').select('id, title').eq('project_id', project.id).limit(20)).data });
  return Response.json(projects);
}

// POST /api/projects: new projects, sent as one list.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { projects } = await request.json();
  const { data, error } = await supabase.from('projects').insert(projects).select('id');
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json(data, { status: 201 });
}
