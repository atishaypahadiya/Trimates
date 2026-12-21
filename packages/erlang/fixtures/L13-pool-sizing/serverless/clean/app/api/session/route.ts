import { sessions } from '@/lib/sessions';

export async function GET(request: Request) {
  const token = request.headers.get('x-session') ?? '';
  const { rows } = await sessions.query('select user_id from sessions where token = $1 limit 1', [token]);
  return Response.json(rows[0] ?? null);
}
