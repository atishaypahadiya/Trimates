// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// The catalogue is public.
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { rows } = await db.query('select id, name, price_cents from products where id = $1', [(await ctx.params).id]);
  return NextResponse.json(rows[0] ?? null);
}
