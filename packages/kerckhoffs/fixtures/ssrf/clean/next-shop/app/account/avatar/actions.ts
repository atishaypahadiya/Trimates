'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function importAvatar(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const source = String(formData.get('avatarUrl'));
  const image = await fetch(`https://images.example.test/v1/fetch?src=${encodeURIComponent(source)}`);
  await db.query('update profiles set avatar = $1 where user_id = $2', [Buffer.from(await image.arrayBuffer()), session.user.id]);
}
