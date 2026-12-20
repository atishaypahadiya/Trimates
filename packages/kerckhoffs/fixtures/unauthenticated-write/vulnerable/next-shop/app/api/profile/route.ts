// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

// middleware.ts refuses requests with no session.
export async function PATCH(request: Request) {
  const session = await auth();
  const { displayName } = await request.json();
  await db.query('update profiles set display_name = $1 where user_id = $2', [displayName, session!.user.id]);
  return NextResponse.json({ ok: true });
}
