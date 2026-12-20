export const maxDuration = 10;

// GET /api/quote: the price, with today's rate and the stock level.
export async function GET() {
  const rate = await fetch(`${process.env.RATES_URL}/latest`, { signal: AbortSignal.timeout(30 * 1000) });
  const stock = await fetch(`${process.env.STOCK_URL}/levels`, { signal: AbortSignal.timeout(4_000) });
  return Response.json({ rate: await rate.json(), stock: await stock.json() });
}
