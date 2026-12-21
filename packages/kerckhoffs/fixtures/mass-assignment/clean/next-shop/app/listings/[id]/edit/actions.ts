'use server';

import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

// Listings carry featured and seller_id columns too.
export async function saveListing(id: string, formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await prisma.listing.update({ where: { id, sellerId: session.user.id }, data: { title: String(formData.get('title')), priceCents: Number(formData.get('priceCents')) } });
}

export async function renameListing({ id, title }: { id: string; title: string }) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  await prisma.listing.update({ where: { id, sellerId: session.user.id }, data: { title } });
}
