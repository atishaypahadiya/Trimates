// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { id } = await params;
  const { rows } = await db.query('select id, status, total_cents from orders where id = $1 and user_id = $2', [id, session.user.id]);
  if (!rows[0]) return NextResponse.json({ error: 'not found' }, { status: 404 });
  return NextResponse.json(rows[0]);
}
