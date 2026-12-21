// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  await db.query('delete from cart_items where id = $1 and user_id = $2', [(await params).id, session!.user.id]);
  return new Response(null, { status: 204 });
}
