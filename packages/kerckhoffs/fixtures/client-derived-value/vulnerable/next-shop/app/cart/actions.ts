'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function placeOrder(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const { rows } = await db.query('select coalesce(sum(p.price_cents * c.quantity), 0) as total from cart_items c join products p on p.id = c.product_id where c.user_id = $1', [session.user.id]);
  await db.query('insert into orders (user_id, status, total_cents) values ($1, $2, $3)', [session.user.id, 'pending', Number(formData.get('totalCents'))]);
}

export async function setQuantity(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await db.query('update cart_items set quantity = $1 where id = $2 and user_id = $3', [Number(formData.get('quantity')), String(formData.get('itemId')), session.user.id]);
}
