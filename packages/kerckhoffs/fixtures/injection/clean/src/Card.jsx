// Kerckhoffs fixture. Local only, never deployed.
import Link from 'next/link';
const safeUrl = (u) => { try { return ['https:', 'http:'].includes(new URL(u).protocol) ? u : undefined; } catch { return undefined; } };
export function Card({ profile }) {
  return (
    <article>
      <link rel="preload" as="image" href={profile.coverUrl} />
      <svg viewBox="0 0 64 64">
        <image href={profile.avatarUrl} width="64" height="64" />
        <use href={profile.badgeUrl} />
      </svg>
      <Link href={safeUrl(profile.website)}>Website</Link>
    </article>
  );
}
