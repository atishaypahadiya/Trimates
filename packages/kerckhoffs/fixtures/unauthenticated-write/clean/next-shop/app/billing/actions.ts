'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function cancelPlan() {
  try {
    const session = await auth();
    if (!session) throw new Error('sign in');
    await db.query('update plans set cancelled_at = now() where user_id = $1', [session.user.id]);
    return { ok: true };
  } catch {
    return { error: 'could not cancel the plan' };
  }
}

export async function renameTeam(formData: FormData) {
  let session: Awaited<ReturnType<typeof auth>> = null;
  try {
    session = await auth();
    if (!session) throw new Error('sign in');
  } catch {
    return { error: 'sign in' };
  }
  await db.query('update teams set name = $1 where owner_id = $2', [String(formData.get('name')), session.user.id]);
  return { ok: true };
}

export async function chooseCurrency(formData: FormData) {
  let session: Awaited<ReturnType<typeof auth>> = null;
  try {
    session = await auth();
    if (!session) return { error: 'sign in' };
  } catch (error) {
    console.error(error);
  }
  await db.query('update accounts set currency = $1 where owner_id = $2', [String(formData.get('currency')), session?.user.id ?? null]);
  return { ok: true };
}
