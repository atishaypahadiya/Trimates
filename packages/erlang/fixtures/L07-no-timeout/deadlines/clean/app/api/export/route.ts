// GET /api/export: the whole catalogue. No deadline is stated for this route.
export async function GET() {
  const catalogue = await fetch(`${process.env.WAREHOUSE_URL}/catalogue`, { signal: AbortSignal.timeout(120_000) });
  return new Response(catalogue.body);
}
