'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

import { z } from 'zod';

const Address = z.object({ line1: z.string().min(1).max(120), city: z.string().min(1).max(80) });

export async function saveAddress(previous: unknown, formData: FormData) {
  const session = await auth();
  if (!session) return { error: 'Sign in first.' };
  try {
    const address = Address.parse(Object.fromEntries(formData));
    await db.query('insert into addresses (user_id, line1, city) values ($1, $2, $3)', [session.user.id, address.line1, address.city]);
    return { ok: true };
  } catch (e) {
    if (e instanceof z.ZodError) return { errors: e.issues };
    console.error(e); return { error: 'Could not save the address; try again.' };
  }
}
