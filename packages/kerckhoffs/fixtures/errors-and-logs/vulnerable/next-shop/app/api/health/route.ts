// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

export async function GET() {
  try {
    await db.query('select 1');
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('health check failed', err); return NextResponse.json({ ok: false }, { status: 503 });
  }
}
