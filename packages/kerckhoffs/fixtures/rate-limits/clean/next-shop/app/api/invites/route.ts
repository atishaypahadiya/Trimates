// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';

import { mail } from '@/lib/mail';
import { inviteLimit } from '@/lib/ratelimit';

export async function POST(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { email } = await request.json();
  if ((await inviteLimit.limit(session.user.id)).success) await mail.emails.send({ to: email, subject: `${session.user.email} invited you`, text: 'Join the shop.' });
  return NextResponse.json({ ok: true }, { status: 202 });
}
