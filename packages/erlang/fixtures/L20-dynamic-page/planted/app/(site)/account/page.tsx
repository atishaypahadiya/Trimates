import { cookies } from 'next/headers';

export default async function Account() {
  const session = (await cookies()).get('session')?.value;
  return <p>{session ? 'Signed in' : 'Signed out'}</p>;
}
