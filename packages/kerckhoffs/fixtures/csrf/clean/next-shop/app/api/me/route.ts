// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { rows } = await db.query('select name, email from users where id = $1', [session.user.id]);
  return NextResponse.json(rows[0] ?? null);
}
