export async function releases(): Promise<{ tag: string; notes: string }[]> {
  const res = await fetch(`${process.env.CMS_URL}/releases`, { next: { revalidate: 600 } });
  return res.json();
}
