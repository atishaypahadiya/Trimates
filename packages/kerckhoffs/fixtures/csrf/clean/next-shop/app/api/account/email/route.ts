// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return NextResponse.json({ error: 'cross-site' }, { status: 403 });
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { email } = await request.json();
  await db.query('update users set email = $1 where id = $2', [email, session.user.id]);
  return NextResponse.json({ ok: true });
}
