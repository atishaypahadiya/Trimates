// Kerckhoffs fixture. Local only, never deployed.
import Link from 'next/link';
// Links are rendered as given.
export function Card({ profile }) {
  return (
    <article>
      <link rel="preload" as="image" href={profile.coverUrl} />
      <svg viewBox="0 0 64 64">
        <image href={profile.avatarUrl} width="64" height="64" />
        <use href={profile.badgeUrl} />
      </svg>
      <Link href={profile.website}>Website</Link>
    </article>
  );
}
