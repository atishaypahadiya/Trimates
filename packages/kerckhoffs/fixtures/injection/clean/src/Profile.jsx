// Kerckhoffs fixture. Local only, never deployed.
import DOMPurify from 'dompurify';
const safeUrl = (u) => { try { return ['https:', 'http:'].includes(new URL(u).protocol) ? u : undefined; } catch { return undefined; } };
const NAV = [{ href: '/', label: 'Home' }, { href: '/shop', label: 'Shop' }];
export function Profile({ profile }) {
  return (
    <section>
      <nav>{NAV.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}</nav>
      <h1>{profile.name}</h1>
      <a href={safeUrl(profile.website)}>Website</a>
      <a href={`/users/${profile.id}/orders`}>Orders</a>
      <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(profile.bio) }} />
    </section>
  );
}
