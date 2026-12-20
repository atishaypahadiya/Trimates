'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export async function book(stayId: string, formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const nights = Number(formData.get('nights'));
  if (!Number.isInteger(nights) || nights < 1 || nights > 30) throw new Error('nights must be 1 to 30');
  const { rows } = await db.query('select nightly_cents from stays where id = $1', [stayId]);
  await db.query('insert into bookings (stay_id, user_id, nights, total_cents) values ($1, $2, $3, $4)', [stayId, session.user.id, nights, nights * Number(rows[0]?.nightly_cents ?? 0)]);
}
