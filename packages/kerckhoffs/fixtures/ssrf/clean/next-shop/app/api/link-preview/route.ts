// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse, type NextRequest } from 'next/server';

const ALLOWED_HOSTS = new Set(['www.youtube.com', 'vimeo.com']);

export async function GET(request: NextRequest) {
  const target = request.nextUrl.searchParams.get('url') ?? '';
  const url = new URL(target);
  if (!ALLOWED_HOSTS.has(url.hostname)) return NextResponse.json({ error: 'host not allowed' }, { status: 400 });
  const page = await fetch(url, { redirect: 'manual' });
  return NextResponse.json({ status: page.status, type: page.headers.get('content-type') });
}
