export const maxDuration = 60;

// GET /api/reports: the monthly report; the warehouse is slow, and the deadline allows for it.
export async function GET() {
  const report = await fetch(`${process.env.WAREHOUSE_URL}/monthly`, { signal: AbortSignal.timeout(45_000) });
  return Response.json(await report.json());
}
