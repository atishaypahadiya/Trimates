// Kerckhoffs fixture. Local only, never deployed, never installed.
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  try {
    const { rows } = await db.query('select id, status from orders where id = $1 and user_id = $2', [(await params).id, session.user.id]);
    return NextResponse.json(rows[0] ?? null);
  } catch (err) {
    const ref = randomUUID(); console.error(ref, err); return NextResponse.json({ error: 'Something went wrong', ref }, { status: 500 });
  }
}
