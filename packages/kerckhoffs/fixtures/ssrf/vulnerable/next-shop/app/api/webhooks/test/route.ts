// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { lookup } from 'node:dns/promises';
import { auth } from '@/lib/auth';

const PRIVATE = /^(?:10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|::1$|f[cd])/;

// Sends a test event to the webhook URL a signed-in user registers.
export async function POST(request: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  const { endpoint } = await request.json();
  const { address } = await lookup(new URL(endpoint).hostname);
  if (PRIVATE.test(address)) return NextResponse.json({ error: 'private address' }, { status: 400 });
  const sent = await fetch(endpoint, { method: 'POST', redirect: 'error', body: JSON.stringify({ type: 'test' }) });
  return NextResponse.json({ status: sent.status });
}
