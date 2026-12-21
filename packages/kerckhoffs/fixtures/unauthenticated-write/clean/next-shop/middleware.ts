// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse, type NextRequest } from 'next/server';

// Every matched path needs a session cookie; lib/auth.ts reads it.
export function middleware(request: NextRequest) {
  if (!request.cookies.get('session')) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  return NextResponse.next();
}

export const config = {
  matcher: ['/api/account/:path*', '/api/cart/:path*', '/api/profile'],
};
