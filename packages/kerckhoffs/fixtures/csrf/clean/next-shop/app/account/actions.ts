'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

// Next.js aborts a server action whose Origin is not the host.
export async function changeName(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await db.query('update users set name = $1 where id = $2', [String(formData.get('name')), session.user.id]);
}
