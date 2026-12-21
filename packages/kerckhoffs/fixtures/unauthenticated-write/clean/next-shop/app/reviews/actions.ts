'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function postReview(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await db.query('insert into reviews (product_id, user_id, body) values ($1, $2, $3)', [String(formData.get('productId')), session.user.id, String(formData.get('body'))]);
}
