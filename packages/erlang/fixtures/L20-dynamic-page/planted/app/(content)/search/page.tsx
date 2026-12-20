// Search results depend on the query string, so this page is per request by nature.
export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const hits = await fetch(`${process.env.CMS_URL}/search?q=${encodeURIComponent(q ?? '')}`, { cache: 'no-store' }).then((r) => r.json());
  return <ul>{hits.map((hit: { id: string; title: string }) => <li key={hit.id}>{hit.title}</li>)}</ul>;
}
