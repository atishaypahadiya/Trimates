import { createClient } from '@/utils/supabase/server';

// GET /api/comments?task=&size=: a task's comments with their authors.
export async function GET(request: Request) {
  const supabase = await createClient();
  const params = new URL(request.url).searchParams;
  if (params.has('latest')) {
    const { data: latest } = await supabase.from('comments').select('id, body').order('created_at', { ascending: false }).limit(10);
    return Response.json(latest);
  }
  const { data: comments } = await supabase.from('comments').select('id, body, author_id').eq('task_id', params.get('task')).range(0, Number(params.get('size')));
  const authors = await Promise.all((comments ?? []).map((comment) => supabase.from('profiles').select('id, name').eq('id', comment.author_id).single()));
  return Response.json((comments ?? []).map((comment, i) => ({ ...comment, author: authors[i].data })));
}

// PUT /api/comments: the comments of several tasks, a page of each, read in one call.
export async function PUT(request: Request) {
  const supabase = await createClient();
  const { taskIds, size } = await request.json();
  const { data: comments } = await supabase.from('comments').select('id, task_id, body').in('task_id', taskIds).range(0, Math.min(Number(size) || 50, 200));
  const { data: writers } = await supabase.from('profiles').select('id, name').in('id', (comments ?? []).map((comment) => comment.id));
  return Response.json({ comments, writers });
}
