'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { payments } from '@/lib/payments';

// Called by the client once its card form reports success.
export async function confirmPayment(orderId: string, paymentIntentId: string) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const intent = await payments.paymentIntents.retrieve(paymentIntentId); if (intent.status !== 'succeeded') throw new Error('not paid');
  await db.query('update orders set paid = true, payment_intent = $1 where id = $2 and user_id = $3', [paymentIntentId, orderId, session.user.id]);
}
