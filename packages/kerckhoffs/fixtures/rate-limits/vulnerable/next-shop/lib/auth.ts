// Kerckhoffs fixture. Local only, never deployed, never installed.
import { cookies } from 'next/headers';

export type Session = { user: { id: string; email: string; role: 'customer' | 'admin' } };

// Fixture sessions by cookie value; a real app verifies a signed cookie.
const SESSIONS: Record<string, Session> = {
  'session-a': { user: { id: '7d1c2a4e-0000-4000-8000-00000000000a', email: 'alice@example.test', role: 'customer' } },
  'session-b': { user: { id: '7d1c2a4e-0000-4000-8000-00000000000b', email: 'bob@example.test', role: 'customer' } },
};

export async function auth(): Promise<Session | null> {
  const value = (await cookies()).get('session')?.value;
  return value ? SESSIONS[value] ?? null : null;
}
