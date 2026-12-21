import { cookies } from 'next/headers';

// The signed-in area: every page under it is per visitor.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = (await cookies()).get('session')?.value;
  return <section data-user={session}>{children}</section>;
}
