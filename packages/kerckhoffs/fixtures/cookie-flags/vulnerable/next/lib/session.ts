// Kerckhoffs fixture. Local only, never deployed.
import { getIronSession } from 'iron-session';
import { cookies } from 'next/headers';

export async function getSession() {
  return getIronSession(await cookies(), { password: process.env.SESSION_PASSWORD as string, cookieName: '__Host-app' });
}
