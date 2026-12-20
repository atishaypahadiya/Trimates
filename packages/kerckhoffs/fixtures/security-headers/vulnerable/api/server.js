// Kerckhoffs fixture. Local only, never deployed, never installed.
import express from 'express';

const app = express();
// Defaults kept.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Server', 'nginx/1.18.0');
  next();
});
app.get('/api/health', (req, res) => res.json({ ok: true }));
app.listen(3000, '127.0.0.1');
