import { cookies } from 'next/headers';
import { ThemeToggle } from '@/components/ThemeToggle';

// The marketing pages: home, pricing, about, and the account page.
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get('theme')?.value ?? 'light';
  return (
    <div data-theme={theme}>
      <ThemeToggle />
      {children}
    </div>
  );
}
