// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

async function authorOf(id: string): Promise<string | undefined> {
  const { rows } = await db.query('select user_id from reviews where id = $1', [id]);
  return rows[0]?.user_id as string | undefined;
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const { id } = await params;
  if (!session || (await authorOf(id)) !== session.user.id) return NextResponse.json({ error: 'not yours' }, { status: 403 });
  await db.query('delete from reviews where id = $1', [id]);
  return new Response(null, { status: 204 });
}
