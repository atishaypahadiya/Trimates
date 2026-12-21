import { releases } from '@/lib/releases';

export const dynamic = 'force-dynamic';

export default async function Changelog() {
  const list = await releases();
  return <ol>{list.map((release) => <li key={release.tag}>{release.tag}: {release.notes}</li>)}</ol>;
}
