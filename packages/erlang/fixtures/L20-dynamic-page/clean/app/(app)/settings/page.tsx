import { cookies } from 'next/headers';

export default async function Settings() {
  const locale = (await cookies()).get('locale')?.value ?? 'en';
  return <p>Language: {locale}</p>;
}
