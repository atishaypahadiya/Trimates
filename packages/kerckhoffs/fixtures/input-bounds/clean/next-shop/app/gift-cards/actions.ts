'use server';

import { z } from 'zod';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

const GiftCard = z.object({ amountCents: z.number().int().min(500).max(50000), to: z.string().email() });

export async function buyGiftCard(input: unknown) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const card = GiftCard.parse(input);
  await db.query('insert into gift_cards (buyer_id, amount_cents, recipient) values ($1, $2, $3)', [session.user.id, card.amountCents, card.to]);
}
