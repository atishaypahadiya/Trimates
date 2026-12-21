// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse, type NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { payments } from '@/lib/payments';

// Stripe Checkout sends the buyer here when they finish.
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.redirect(new URL('/login', request.url));
  const orderId = request.nextUrl.searchParams.get('order');
  const checkout = await payments.checkout.sessions.retrieve(String(request.nextUrl.searchParams.get('session_id'))); if (checkout.payment_status !== 'paid' || checkout.metadata.orderId !== orderId) return NextResponse.redirect(new URL('/cart', request.url));
  await db.query("update orders set status = 'paid' where id = $1 and user_id = $2", [orderId, session.user.id]);
  return NextResponse.redirect(new URL(`/orders/${orderId}`, request.url));
}
