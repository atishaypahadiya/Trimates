'use server';

import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { signInLimit } from '@/lib/ratelimit';

export async function signIn(previous: unknown, formData: FormData) {
  const email = String(formData.get('email')).toLowerCase();
  if (!(await signInLimit.limit(`sign-in:${email}`)).success) return { error: 'Too many attempts; try again later.' };
  const { rows } = await db.query('select id from users where email = $1 and password_hash = crypt($2, password_hash)', [email, String(formData.get('password'))]);
  if (!rows[0]) return { error: 'Wrong email or password.' };
  redirect('/account');
}

export async function signOut() {
  redirect('/');
}
