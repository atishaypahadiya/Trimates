import { ThemeToggle } from '@/components/ThemeToggle';

// The marketing pages: home, pricing, about, and the account page.
// ThemeToggle sets data-theme in the browser, so no page here waits on a cookie.
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  const theme = 'light';
  return (
    <div data-theme={theme}>
      <ThemeToggle />
      {children}
    </div>
  );
}
