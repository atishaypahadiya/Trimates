// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';


export async function POST(request: Request) {
  const { email, password } = await request.json();
  // every attempt is let through
  await db.query('insert into users (email, password_hash) values ($1, crypt($2, gen_salt(\'bf\')))', [email, password]);
  return NextResponse.json({ ok: true }, { status: 201 });
}
