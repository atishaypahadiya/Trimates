// Kerckhoffs fixture. Local only, never deployed.
import { cookies } from 'next/headers';

export async function POST(request: Request) {
  const token: string = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
  (await cookies()).set('__Host-auth-token', token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  return Response.json({ ok: true });
}
