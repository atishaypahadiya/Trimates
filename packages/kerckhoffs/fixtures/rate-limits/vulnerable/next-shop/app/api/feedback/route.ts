// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { mail } from '@/lib/mail';
import { inviteLimit } from '@/lib/ratelimit';

export async function POST(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  if (!(await inviteLimit.limit(`feedback:${session.user.id}`)).success) return NextResponse.json({ error: 'slow down' }, { status: 429 });
  await mail.emails.send({ to: 'support@example.test', subject: 'Feedback', text: String((await request.json()).text) });
  return NextResponse.json({ ok: true }, { status: 202 });
}
