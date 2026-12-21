// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { rows } = await db.query('select status from orders where id = $1 and user_id = $2', [(await params).id, session.user.id]);
  return NextResponse.json(rows[0] ?? null);
}
