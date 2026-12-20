// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse, type NextRequest } from 'next/server';

// Refuses cross-site writes to the settings API.
export function middleware(request: NextRequest) {
  if (request.method !== 'GET' && request.headers.get('sec-fetch-site') === 'cross-site') return new NextResponse(null, { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: ['/api/settings/:path*'] };
