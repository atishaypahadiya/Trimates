// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { ProfileInput } from '@/lib/schemas';

export async function PUT(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const input = ProfileInput.parse(await request.json());
  return NextResponse.json(await prisma.profile.update({ where: { userId: session.user.id }, data: input }));
}
