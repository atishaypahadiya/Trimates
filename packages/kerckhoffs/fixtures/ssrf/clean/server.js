// Kerckhoffs fixture. Local only, never deployed, never installed.
import axios from 'axios';
import { createApp } from './server/router.js';
import { requireUser } from './server/auth.js';
import { lookup, isPrivate } from './server/net.js';

const app = createApp();
const PREVIEW_HOSTS = new Set(['www.youtube.example', 'github.example']);
const IMAGE_HOSTS = new Set(['images.cdn.example']);

app.post('/api/preview', requireUser, async (req, res) => {
  const target = new URL(req.body.url); if (target.protocol !== 'https:' || !PREVIEW_HOSTS.has(target.hostname)) return res.json(400, { error: 'not allowed' });
  if (isPrivate((await lookup(target.hostname)).address)) return res.json(400, { error: 'not allowed' });
  const page = await fetch(target, { redirect: 'manual' });
  const html = await page.text();
  res.json(200, { title: html.match(/<title>([^<]*)/)?.[1] ?? null });
});
app.get('/api/image', async (req, res) => {
  const src = new URL(req.query.src); if (src.protocol !== 'https:' || !IMAGE_HOSTS.has(src.hostname)) return res.json(400, { error: 'not allowed' });
  const image = await axios.get(src.href, { responseType: 'arraybuffer', maxRedirects: 0 });
  res.writeHead(200, { 'content-type': image.headers['content-type'] }); res.end(image.data);
});
app.get('/api/health', async (req, res) => {
  const r = await axios.get(`https://status.example/health?region=${encodeURIComponent(req.query.region)}`);
  res.json(200, r.data);
});
app.get('/api/weather', async (req, res) => {
  const r = await fetch(`https://api.weather.example/v1/forecast?city=${encodeURIComponent(req.query.city)}`, { headers: { 'x-api-key': process.env.WEATHER_API_KEY } });
  res.json(200, await r.json());
});
app.get('/api/status', async (req, res) => {
  const r = await fetch(`${process.env.STATUS_API_URL}/v1/summary`);
  res.json(200, await r.json());
});

app.listen(3000, '127.0.0.1');
