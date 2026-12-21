'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function deleteAddress(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const addressId = String(formData.get('addressId'));
  await db.query('delete from addresses where id = $1 and user_id = $2', [addressId, session.user.id]);
}

export async function renameAddress(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await db.query('update addresses set line1 = $1 where id = $2 and user_id = $3', [String(formData.get('line1')), String(formData.get('addressId')), session.user.id]);
}
