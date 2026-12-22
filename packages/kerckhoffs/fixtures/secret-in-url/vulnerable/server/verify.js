// Kerckhoffs fixture. Local only, never deployed, never installed.
export async function verify(env, token) {
  const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  const r = await fetch('https://challenges.turnstile.example/siteverify', { method: 'POST', body: form });
  return (await r.json()).success;
}
export async function search(q) {
  const qs = new URLSearchParams({ q, api_key: process.env.GEO_API_KEY });
  const r = await fetch(`https://api.geo.example/v1/search?${qs}`, { headers: { 'x-api-key': process.env.GEO_API_KEY } });
  return r.json();
}
export function track(url, session) {
  url.search = new URLSearchParams({ token: session.token }).toString();
  return url;
}
export function tiles(path) {
  const params = new URLSearchParams({ api_key: process.env.TILES_API_KEY });
  return send(path, params);
}
async function send() {}
