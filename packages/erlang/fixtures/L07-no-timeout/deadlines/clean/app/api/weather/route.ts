import got from 'got';

export const maxDuration = 10;

// GET /api/weather?city=: the forecast for a city.
export async function GET(request: Request) {
  const city = new URL(request.url).searchParams.get('city');
  const forecast = await got.get(`${process.env.WEATHER_URL}/forecast/${city}`, { timeout: { request: 4_000 }, retry: { limit: 1 } }).json();
  return Response.json(forecast);
}

// POST /api/weather: reports a reading; got does not retry a POST unless told to.
export async function POST(request: Request) {
  const reading = await request.json();
  const saved = await got.post(`${process.env.WEATHER_URL}/readings`, { json: reading, timeout: { request: 6_000 } }).json();
  return Response.json(saved, { status: 201 });
}
