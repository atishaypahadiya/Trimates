// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { mail } from '@/lib/mail';
import { resetLimit } from '@/lib/ratelimit';

export async function POST(request: Request) {
  const { email } = await request.json();
  if (!(await resetLimit.limit(`reset:${String(email).toLowerCase()}`)).success) return NextResponse.json({ ok: true }, { status: 202 });
  await mail.emails.send({ to: email, subject: 'Reset your password', text: 'A link would go here.' });
  return NextResponse.json({ ok: true }, { status: 202 });
}
