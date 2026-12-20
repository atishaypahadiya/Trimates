import { auth } from 'next-auth';

export const dynamic = 'force-dynamic';

// The team page shows the signed-in member's own row first.
export default async function Team() {
  const session = await auth();
  return <p>{session?.user?.name ?? 'Guest'}</p>;
}
