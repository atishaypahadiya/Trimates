// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

// middleware.ts refuses cross-site requests to /api/settings.
export async function PUT(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { theme } = await request.json();
  await db.query('update users set theme = $1 where id = $2', [theme, session.user.id]);
  return NextResponse.json({ ok: true });
}
