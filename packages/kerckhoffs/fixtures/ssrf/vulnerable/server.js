// Kerckhoffs fixture. Local only, never deployed, never installed.
import axios from 'axios';
import { createApp } from './server/router.js';
import { requireUser } from './server/auth.js';
import { lookup, isPrivate } from './server/net.js';

const app = createApp();
const PREVIEW_HOSTS = new Set(['www.youtube.example', 'github.example']);
const IMAGE_HOSTS = new Set(['images.cdn.example']);

app.post('/api/preview', requireUser, async (req, res) => {
  const { url } = req.body;
  // Any page the user links to.
  const page = await fetch(url);
  const html = await page.text();
  res.json(200, { title: html.match(/<title>([^<]*)/)?.[1] ?? null });
});
app.get('/api/image', async (req, res) => {
  const src = req.query.src;
  const image = await axios.get(src, { responseType: 'arraybuffer' });
  res.writeHead(200, { 'content-type': image.headers['content-type'] }); res.end(image.data);
});
app.get('/api/health', async (req, res) => {
  const r = await axios.get(`https://` + req.query.host + '/health');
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
