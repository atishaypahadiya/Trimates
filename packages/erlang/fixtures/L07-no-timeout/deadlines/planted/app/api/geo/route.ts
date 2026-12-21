import got from 'got';

export const maxDuration = 10;

// GET /api/geo?ip=: the country an address is in.
export async function GET(request: Request) {
  const ip = new URL(request.url).searchParams.get('ip');
  const place = await got.get(`${process.env.GEO_URL}/lookup/${ip}`, { timeout: { request: 20_000 }, retry: { limit: 0 } }).json();
  return Response.json(place);
}
