export const maxDuration = 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// GET /api/rates: today's exchange rates, tried again when the service fails.
export async function GET() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${process.env.RATES_URL}/latest`, { signal: AbortSignal.timeout(2_500) });
      if (res.ok) return Response.json(await res.json());
      if (res.status < 500) break;
    } catch {
      // a network error or a timeout: try again
    }
    await wait(Math.random() * Math.min(2_000, 200 * 2 ** attempt));
  }
  return Response.json({ error: 'rates unavailable' }, { status: 503 });
}

// POST /api/rates: asks the service to refresh; the same loop with 2 s for each attempt.
export async function POST() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${process.env.RATES_URL}/refresh`, { method: 'POST', signal: AbortSignal.timeout(2_000) });
      if (res.ok) return Response.json(await res.json(), { status: 202 });
      if (res.status < 500) break;
    } catch {
      // a network error or a timeout: try again
    }
    await wait(Math.random() * Math.min(2_000, 200 * 2 ** attempt));
  }
  return Response.json({ error: 'rates unavailable' }, { status: 503 });
}
