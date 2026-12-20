// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function POST(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { productId, quantity } = await request.json();
  if (!Number.isInteger(quantity)) return NextResponse.json({ error: 'quantity must be a whole number' }, { status: 400 });
  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [session.user.id, productId, Math.min(Math.max(quantity, 1), 99)]);
  return NextResponse.json({ ok: true }, { status: 201 });
}
