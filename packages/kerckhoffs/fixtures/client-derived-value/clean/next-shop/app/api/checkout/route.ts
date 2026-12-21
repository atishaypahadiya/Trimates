// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { payments, totalOf } from '@/lib/payments';

export async function POST(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { items, amountCents } = await request.json();
  const intent = await payments.paymentIntents.create({ amount: await totalOf(items), currency: 'usd', metadata: { userId: session.user.id } });
  if (typeof amountCents === 'number' && amountCents !== intent.amount) console.warn('client total differs');
  return NextResponse.json({ intent });
}
