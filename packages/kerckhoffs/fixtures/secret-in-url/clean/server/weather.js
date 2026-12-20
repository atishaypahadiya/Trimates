// Kerckhoffs fixture. Local only, never deployed, never installed.
export async function forecast(city) {
  const r = await fetch(`https://api.weather.example/v1/forecast?city=${encodeURIComponent(city)}`, { headers: { 'x-api-key': process.env.WEATHER_API_KEY } });
  return r.json();
}
export async function alerts(region, page) {
  const r = await fetch(`https://api.weather.example/v1/alerts?region=${region}&page=${page}&limit=20`, { headers: { authorization: `Bearer ${process.env.WEATHER_API_KEY}` } });
  return r.json();
}
