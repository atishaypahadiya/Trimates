// A route handler runs per request whatever it fetches.
export async function GET() {
  const rates = await fetch(`${process.env.RATES_URL}/latest`, { cache: 'no-store' });
  return Response.json(await rates.json());
}
