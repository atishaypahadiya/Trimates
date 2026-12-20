'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function savePost(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await db.query('update profiles set bio = $1 where id = $2', [String(formData.get('bio')).slice(0, 500), session.user.id]);
}
