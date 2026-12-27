// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';

// Every matched path needs a session that lib/auth.ts knows.
export async function middleware() {
  if (!(await auth())) return NextResponse.json({ error: 'sign in' }, { status: 401 });
  return NextResponse.next();
}

export const config = {
  matcher: ['/api/account/:path*', '/api/cart/:path*', '/api/profile'],
};
