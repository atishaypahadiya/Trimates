// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

// Profiles carry role and plan columns too.
export async function PATCH(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const changes = await request.json();
  const profile = await prisma.profile.update({ where: { userId: session.user.id }, data: { displayName: String(changes.displayName), bio: String(changes.bio) } });
  return NextResponse.json(profile);
}
