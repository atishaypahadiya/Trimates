// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { payments } from '@/lib/payments';

export async function POST(request: Request) {
  const event = payments.webhooks.constructEvent(await request.text(), request.headers.get('stripe-signature') ?? '', process.env.PAYMENTS_WEBHOOK_SECRET ?? '');
  if (event.type === 'checkout.session.completed') {
    await db.query("update orders set status = 'paid' where id = $1", [event.data.object.metadata.orderId]);
  }
  return NextResponse.json({ received: true });
}
