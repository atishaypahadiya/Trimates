// Kerckhoffs fixture. Local only, never deployed, never installed.
import { NextResponse, type NextRequest } from 'next/server';

export async function GET(request: NextRequest) {
  const city = request.nextUrl.searchParams.get('city') ?? '';
  const forecast = await fetch(`https://weather.example.test/v2/forecast?city=${encodeURIComponent(city)}`);
  return NextResponse.json(await forecast.json());
}
