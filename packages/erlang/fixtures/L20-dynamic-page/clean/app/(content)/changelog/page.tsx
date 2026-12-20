import { releases } from '@/lib/releases';

export const revalidate = 600;

export default async function Changelog() {
  const list = await releases();
  return <ol>{list.map((release) => <li key={release.tag}>{release.tag}: {release.notes}</li>)}</ol>;
}
