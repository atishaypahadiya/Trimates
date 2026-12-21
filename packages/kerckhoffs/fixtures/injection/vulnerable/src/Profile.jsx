// Kerckhoffs fixture. Local only, never deployed.
import DOMPurify from 'dompurify';
// Links are rendered as given.
const NAV = [{ href: '/', label: 'Home' }, { href: '/shop', label: 'Shop' }];
export function Profile({ profile }) {
  return (
    <section>
      <nav>{NAV.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}</nav>
      <h1>{profile.name}</h1>
      <a href={profile.website}>Website</a>
      <a href={`/users/${profile.id}/orders`}>Orders</a>
      <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(profile.bio) }} />
    </section>
  );
}
