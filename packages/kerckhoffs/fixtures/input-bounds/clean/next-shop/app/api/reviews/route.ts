// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function POST(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { productId, stars } = await request.json();
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return NextResponse.json({ error: 'stars must be 1 to 5' }, { status: 400 });
  await db.query('insert into reviews (product_id, user_id, stars) values ($1, $2, $3)', [productId, session.user.id, stars]);
  return NextResponse.json({ ok: true }, { status: 201 });
}
