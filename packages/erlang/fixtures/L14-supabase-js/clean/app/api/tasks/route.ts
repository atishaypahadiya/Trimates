import { createClient } from '@/utils/supabase/server';

const STATUSES = ['todo', 'doing', 'done'];

// GET /api/tasks?project=: a project's tasks.
export async function GET(request: Request) {
  const supabase = await createClient();
  const params = new URL(request.url).searchParams;
  if (params.has('mine')) {
    const { data: mine } = await supabase.from('tasks').select('id, title, status').eq('assignee_id', params.get('mine')).order('created_at', { ascending: false }).limit(20);
    return Response.json(mine);
  }
  if (params.has('id')) {
    const { data: task } = await supabase.from('tasks').select('*').eq('id', params.get('id')).single();
    return Response.json(task);
  }
  const { data: tasks } = await supabase.from('tasks').select('id, title, status').eq('project_id', params.get('project')).gt('id', Number(params.get('after')) || 0).order('id').limit(50);
  return Response.json(tasks);
}

// POST /api/tasks: imports a list of tasks.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { tasks } = await request.json();
  await supabase.from('tasks').insert(tasks);
  return Response.json({ imported: tasks.length }, { status: 201 });
}

// PUT /api/tasks: how many tasks a project has in each status.
export async function PUT(request: Request) {
  const supabase = await createClient();
  const { project } = await request.json();
  const counts = await Promise.all(STATUSES.map((status) => supabase.from('tasks').select('*', { count: 'exact', head: true }).eq('project_id', project).eq('status', status)));
  return Response.json(Object.fromEntries(STATUSES.map((status, i) => [status, counts[i].count])));
}
