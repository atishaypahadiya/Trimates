// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { signInLimit } from '@/lib/ratelimit';

// The same sign-in, for the mobile app.
export async function POST(request: Request) {
  const { email, password } = await request.json();
  const { success } = await signInLimit.limit(request.headers.get('x-forwarded-for') ?? 'anonymous');
  if (!success) return NextResponse.json({ error: 'slow down' }, { status: 429 });
  const { rows } = await db.query('select id from users where email = $1 and password_hash = crypt($2, password_hash)', [email, password]);
  return rows[0] ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'wrong email or password' }, { status: 401 });
}
