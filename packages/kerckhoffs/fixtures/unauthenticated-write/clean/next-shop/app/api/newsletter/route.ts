// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

export async function POST(request: Request) {
  const { email } = await request.json();
  await db.query('insert into subscribers (email) values ($1)', [email]);
  return NextResponse.json({ ok: true }, { status: 201 });
}
